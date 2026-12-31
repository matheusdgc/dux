//! Arquivar e restaurar uma tarefa: a pasta dela muda de lugar, inteira ou nada, no formato do `herdr-runs`. O script
//! não serve para isto: quando não consegue trocar o nome, ele copia e apaga, e pode parar no meio.

use std::collections::{BTreeMap, HashSet};
use std::ffi::OsStr;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::Value;
use tokio::sync::Mutex;

use super::fila;
use super::papeis::com_maiuscula;
use super::projetos::{aberto, dentro, norm};
use crate::hc::terminais::Terminal;

pub const SEM_SABER: &str = "Sem conexão com o Herdr, não dá para saber se alguém trabalha nela.";
pub const SEM_TAREFAS: &str = "Não deu para ler as tarefas. Espere um instante e tente de novo.";
pub const SEM_PERGUNTAS: &str = "Não deu para ler as perguntas de modelo. Atualize o Dux Herdr.";
const FORA: &str = "Esta tarefa não está na lista do Dux.";
const MUDOU: &str = "A tarefa mudou de lugar. Confira a lista.";
const ABERTO: &str =
    "Um arquivo desta tarefa está aberto em outro programa. Feche e tente de novo.";
const DEMOROU: &str = "O disco não respondeu. Confira a lista antes de tentar de novo.";
/// Entre o líder chamar um papel e o terminal dele abrir, em segundos.
const RECENTE: f64 = 60.0;
/// Chamado há mais que isto e sem terminal, o papel foi largado. Em segundos.
const LARGADO: f64 = 12.0 * 3600.0;
/// O `herdr-delegate` espera um limite voltar por no máximo 8 dias. Em segundos.
const ESPERA_MAXIMA: f64 = 8.0 * 86400.0;
/// Quanto insistir num arquivo aberto: 1 s ao todo. Os testes não esperam.
const TENTATIVAS: u32 = 20;
const PAUSA: Duration = Duration::from_millis(if cfg!(test) { 0 } else { 50 });

/// Um movimento por vez: entre conferir e mover, nenhum outro passa.
static VEZ: Mutex<()> = Mutex::const_new(());

/// Espera a vez e roda fora do laço principal.
pub async fn na_vez<T: Send + 'static>(
    mover: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    fila::na_vez(&VEZ, DEMOROU, mover).await
}

/// O que se sabe de quem trabalha, na hora do clique.
pub struct Sabido<'a> {
    pub runs: &'a [Value],
    pub terminais: &'a [Terminal],
    /// As tarefas seguradas antes do limite de um modelo.
    pub pendentes: &'a [Value],
    /// Em segundos.
    pub agora: f64,
}

/// As pastas, só se cada uma está na última leitura ou foi o Dux que a pôs ali. `movidas`: por `norm`.
pub fn conhecidas(
    dirs: &[String],
    runs: &[Value],
    movidas: &HashSet<String>,
) -> Result<Vec<PathBuf>, String> {
    let conhece = |dir: &String| {
        let chave = norm(dir);
        let lida = |r: &Value| r["dir"].as_str().is_some_and(|d| norm(d) == chave);
        let conhecida = movidas.contains(&chave) || runs.iter().any(lida);
        conhecida.then(|| PathBuf::from(dir)).ok_or(FORA.into())
    };
    dirs.iter().map(conhece).collect()
}

/// Por que não arquivar este run agora. Na dúvida, há um motivo.
pub fn quem_trabalha(run: &Value, s: &Sabido) -> Option<String> {
    let dir = Path::new(run["dir"].as_str().unwrap_or_default());
    let gravado = |nome: &str| fs::metadata(dir.join(nome)).and_then(|m| m.modified()).ok();
    let ha = |segundos: f64| UNIX_EPOCH + Duration::from_secs_f64((s.agora - segundos).max(0.0));
    // O papel que esta tarefa ainda não mostra na leitura pode estar em outra.
    let nome_do = |papel: &str| {
        let lidos = s.runs.iter().filter_map(|r| r["roles"].as_array());
        let mut lidos = lidos.flatten().filter(|x| x["role"] == papel);
        let rotulo = lidos.find_map(|x| x["label"].as_str());
        rotulo.map_or_else(|| com_maiuscula(papel), str::to_owned)
    };
    // De cada papel, o nome na tela e quando ele foi chamado.
    let mut papeis: BTreeMap<String, (String, Option<SystemTime>)> = BTreeMap::new();
    // Os do disco também: um papel pode ter sido chamado depois da última leitura.
    match fs::read_dir(dir) {
        Ok(arquivos) => {
            for arquivo in arquivos.flatten() {
                let nome = arquivo.file_name().to_string_lossy().into_owned();
                if let Some(papel) = nome.strip_suffix(".task.md") {
                    let chamado = gravado(&nome).unwrap_or(ha(0.0));
                    papeis.insert(papel.to_owned(), (nome_do(papel), Some(chamado)));
                }
            }
        }
        // Quem move diz que ela mudou de lugar.
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Some(falhou(e)),
    }
    for papel in run["roles"].as_array().into_iter().flatten() {
        if let Some(role) = papel["role"].as_str() {
            let rotulo = papel["label"].as_str().map(str::to_owned);
            papeis.entry(role.to_owned()).or_default().0 = rotulo.unwrap_or_else(|| nome_do(role));
        }
    }
    // Como o `fresh` do `herdr-runs`: a entrega mais velha que a tarefa é da rodada anterior.
    let entregou = |papel: &str, chamado: &Option<SystemTime>| {
        let entrega = gravado(&format!("{papel}.md"));
        entrega.is_some() && entrega >= *chamado
    };

    // `<run>-<papel>` ou `<run>-<papel>-<agente>`, e o agente pode ter hífen.
    let comeco = format!("{}-", run["run"].as_str().unwrap_or_default()).to_lowercase();
    let papel_de = |terminal: &str| {
        let resto = terminal.strip_prefix(&comeco)?;
        let e_dele = |papel: &str| {
            let agente = resto.strip_prefix(papel);
            agente.is_some_and(|a| a.is_empty() || a.starts_with('-'))
        };
        papeis.iter().find(|(papel, _)| e_dele(papel))
    };
    let vivos = || s.terminais.iter().filter(|t| aberto(t));
    for t in vivos() {
        let Some((papel, (rotulo, chamado))) = t.name.as_deref().and_then(papel_de) else {
            continue;
        };
        let motivo = match t.status.as_deref() {
            // Sem estado: o núcleo reiniciou, e não sabe o de quem já estava aberto.
            Some("idle" | "done") | None if entregou(papel, chamado) => continue,
            _ if de_outro_projeto(t, run, s.runs) => continue,
            // Pode estar abrindo, ou ter perguntado em texto: ainda vai escrever na pasta.
            Some("idle" | "done") => "parou sem entregar. Feche o terminal dele para arquivar.",
            Some("blocked" | "error") => "espera você nela.",
            _ => "está trabalhando nela.",
        };
        return Some(format!("{rotulo} {motivo}"));
    }
    // A pergunta já respondida pode ficar no disco para sempre, se quem perguntou fechou antes de ler.
    let aberta = |p: &&Value| match p["escolha"].as_str() {
        None | Some("") => true,
        Some("esperar") => p["em"]
            .as_f64()
            .is_none_or(|em| s.agora - em <= ESPERA_MAXIMA),
        Some(_) => false,
    };
    let abertas = s.pendentes.iter().filter(aberta);
    let mut seguradas = abertas.filter_map(|p| p["terminal"].as_str());
    if let Some((_, (rotulo, _))) = seguradas.find_map(papel_de) {
        return Some(format!("{rotulo} espera um modelo nela."));
    }

    // Entre dois terminais, só os arquivos dizem que o papel ainda vai trabalhar: o líder vivo espera por ele, e o
    // `herdr-role` grava o `.falhou` quando desiste.
    let lider = fs::read(dir.join("cto.json")).unwrap_or_default();
    let lider: Value = serde_json::from_slice(&lider).unwrap_or_default();
    let nome = lider["name"].as_str().filter(|n| !n.is_empty());
    // Depois de reiniciar o núcleo, o endereço pode ser de outro terminal.
    let mesmo_nome = |t: &Terminal| nome.is_none() || t.name.is_none() || nome == t.name.as_deref();
    if vivos().any(|t| lider["address"] == t.address && mesmo_nome(t)) {
        let largado = Some(ha(LARGADO));
        for (papel, (rotulo, chamado)) in &papeis {
            let desistiu = gravado(&format!("{papel}.falhou")) > *chamado;
            if *chamado > largado && !desistiu && !entregou(papel, chamado) {
                return Some(format!("{rotulo} foi chamado e ainda não entregou."));
            }
        }
    }
    let recente = papeis.values().any(|(_, c)| *c > Some(ha(RECENTE)));
    recente.then(|| "Um papel acabou de ser chamado. Espere um minuto.".into())
}

/// Se o terminal com certeza é da tarefa de mesmo nome em outro projeto: roda na pasta dela, e fora das deste run.
fn de_outro_projeto(t: &Terminal, run: &Value, runs: &[Value]) -> bool {
    let (Some(cwd), Some(_), Some(projeto)) = (
        t.cwd.as_deref().map(norm),
        run["folder"].as_str(),
        run["project"].as_str().map(norm),
    ) else {
        return false;
    };
    let roda_em = |r: &Value| {
        let mut pastas = ["folder", "project"].iter().filter_map(|c| r[*c].as_str());
        pastas.any(|p| dentro(&cwd, &norm(p)))
    };
    let outra = |r: &Value| {
        let outro = r["project"].as_str().is_some_and(|p| norm(p) != projeto);
        outro && r["run"] == run["run"] && r["archived"] != true
    };
    !roda_em(run) && runs.iter().any(|r| outra(r) && roda_em(r))
}

/// Nada mudou de lugar, menos as que `ficaram`: foram, e não deu para trazer de volta.
#[derive(Debug, PartialEq)]
pub struct Falha {
    pub motivo: String,
    pub ficaram: Vec<PathBuf>,
}

impl From<&str> for Falha {
    fn from(motivo: &str) -> Self {
        Self {
            motivo: motivo.into(),
            ficaram: vec![],
        }
    }
}

/// Leva cada tarefa para o `_arquivo` ao lado dela. Devolve os lugares novos, na mesma ordem; com erro, as que já
/// foram voltam. Quem chama já conferiu `conhecidas` e `quem_trabalha`; `conferir` olha de novo quem trabalha, antes
/// de cada nova tentativa.
pub fn arquivar(
    dirs: &[PathBuf],
    conferir: impl Fn(&Path) -> Result<(), String>,
) -> Result<Vec<PathBuf>, Falha> {
    mover_todas(dirs, true, renomear, conferir)
}

/// O caminho de volta do `arquivar`, com as mesmas regras.
pub fn restaurar(dirs: &[PathBuf]) -> Result<Vec<PathBuf>, Falha> {
    mover_todas(dirs, false, renomear, |_| Ok(()))
}

fn mover_todas(
    dirs: &[PathBuf],
    arquivar: bool,
    renomear: impl Fn(&Path, &Path) -> io::Result<()>,
    conferir: impl Fn(&Path) -> Result<(), String>,
) -> Result<Vec<PathBuf>, Falha> {
    let destinos = dirs.iter().map(|d| destino(d, arquivar).ok_or(FORA));
    let destinos = destinos.collect::<Result<Vec<_>, _>>()?;
    for (i, (de, para)) in dirs.iter().zip(&destinos).enumerate() {
        let Err(motivo) = mover(de, para, arquivar, &renomear, &conferir) else {
            continue;
        };
        let mut falha = Falha {
            motivo,
            ficaram: vec![],
        };
        for (de, foi) in dirs.iter().zip(&destinos).take(i).rev() {
            if !matches!(insistir(|| renomear(foi, de), || Ok(())), Ok(Ok(()))) {
                let nome = de.file_name().unwrap_or_default().display();
                let onde = foi.display();
                falha.motivo += &format!(" A tarefa {nome} não voltou ao lugar e está em {onde}.");
                falha.ficaram.push(foi.clone());
            }
        }
        return Err(falha);
    }
    Ok(destinos)
}

/// Tenta de novo enquanto um arquivo estiver aberto: um antivírus, ou o próprio líder, o segura só por um instante.
/// Quem o segurava pode ter chamado alguém, e por isso `conferir` vem antes de cada nova tentativa.
fn insistir(
    mudar: impl Fn() -> io::Result<()>,
    conferir: impl Fn() -> Result<(), String>,
) -> Result<io::Result<()>, String> {
    for _ in 0..TENTATIVAS {
        match mudar() {
            Err(e) if matches!(e.raw_os_error(), Some(5 | 32)) => sleep(PAUSA),
            fim => return Ok(fim),
        }
        conferir()?;
    }
    Ok(mudar())
}

/// `None` se `dir` não é `.herdr/runs/<run>`, ou `.herdr/runs/_arquivo/<run>` ao restaurar.
fn destino(dir: &Path, arquivar: bool) -> Option<PathBuf> {
    let chave = norm(dir.to_str()?);
    let partes: Vec<_> = chave.rsplit('/').collect();
    let serve = match partes[..] {
        [run, "runs", ".herdr", _, ..] => arquivar && run != "_arquivo",
        [_, "_arquivo", "runs", ".herdr", _, ..] => !arquivar,
        _ => false,
    };
    if !serve || partes.iter().any(|p| matches!(*p, "." | "..")) {
        return None;
    }
    let (pasta, nome) = (dir.parent()?, dir.file_name()?);
    Some(match arquivar {
        true => pasta.join("_arquivo").join(nome),
        false => pasta.parent()?.join(nome),
    })
}

fn mover(
    de: &Path,
    para: &Path,
    arquivar: bool,
    renomear: impl Fn(&Path, &Path) -> io::Result<()>,
    conferir: impl Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    // Um atalho não conta como pasta: o que há nele fica em outro lugar.
    let e_pasta = |p: &Path| fs::symlink_metadata(p).map(|m| m.is_dir());
    let ocupado = match arquivar {
        true => "Já existe uma tarefa com esse nome no arquivo.",
        false => "Já existe uma tarefa com esse nome em andamento.",
    };
    let explicar = |e: io::Error| match (e.kind(), e.raw_os_error()) {
        (ErrorKind::NotFound, _) => MUDOU.into(),
        (ErrorKind::AlreadyExists, _) => ocupado.into(),
        // 32: o Windows diz assim quando é a própria pasta que está em uso.
        (ErrorKind::PermissionDenied, _) | (_, Some(32)) => ABERTO.into(),
        _ => falhou(e),
    };
    if !e_pasta(de).map_err(explicar)? {
        return Err(FORA.into());
    }
    let arquivo = if arquivar { para } else { de }.parent().ok_or(FORA)?;
    if arquivar
        && let Err(e) = fs::create_dir(arquivo)
        && e.kind() != ErrorKind::AlreadyExists
    {
        return Err(falhou(e));
    }
    if !e_pasta(arquivo).map_err(explicar)? {
        return Err(FORA.into());
    }
    insistir(|| renomear(de, para), || conferir(de))?.map_err(explicar)
}

fn falhou(e: io::Error) -> String {
    format!("Não deu para mexer na pasta da tarefa: {e}.")
}

/// Troca o nome de uma pasta, tudo ou nada, sem copiar e sem pôr no lugar de outra. O `fs::rename` trocaria uma vazia,
/// que pode ser a de uma tarefa que o líder está começando.
#[cfg(windows)]
fn renomear(de: &Path, para: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(de: *const u16, para: *const u16, opcoes: u32) -> i32;
    }
    let largo = |p: &OsStr| p.encode_wide().chain([0]).collect::<Vec<_>>();
    let (de, para) = (largo(de.as_os_str()), largo(para.as_os_str()));
    // SAFETY: os dois textos terminam em zero e vivem até o fim da chamada.
    match unsafe { MoveFileExW(de.as_ptr(), para.as_ptr(), 0) } {
        0 => Err(io::Error::last_os_error()),
        _ => Ok(()),
    }
}

#[cfg(not(windows))]
fn renomear(de: &Path, para: &Path) -> io::Result<()> {
    if fs::symlink_metadata(para).is_ok() {
        return Err(ErrorKind::AlreadyExists.into());
    }
    fs::rename(de, para)
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::fs::{self, File};
    use std::time::{Duration, SystemTime};

    use serde_json::json;

    use super::*;
    use crate::dados::agora;
    use crate::dados::scripts::{VezDeDatar, herdr_runs, runs_por};
    use crate::dados::teste::{Pasta, gravar, terminal};

    /// Uma tarefa `nome` na loja, com três arquivos, chamada há uma hora.
    fn tarefa(raiz: &Path, nome: &str) -> PathBuf {
        let dir = raiz.join("loja").join(".herdr").join("runs").join(nome);
        gravar(dir.join("back.task.md"), format!("Faça o {nome}.\n"));
        gravar(dir.join("back.md"), b"Pronto.\r\n\xff");
        gravar(dir.join("decis\u{f5}es da a\u{e7}\u{e3}o.md"), "Não.\n");
        datar(&dir.join("back.task.md"), 3600);
        dir
    }

    /// Põe no arquivo a hora de tantos segundos atrás. O que não existe nasce vazio.
    fn datar(arquivo: &Path, segundos: u64) {
        let mut abrir = File::options();
        let abrir = abrir.write(true).create(true).truncate(false);
        let quando = SystemTime::now() - Duration::from_secs(segundos);
        abrir.open(arquivo).unwrap().set_modified(quando).unwrap();
    }

    /// Quem confere acha sempre que ninguém trabalha.
    fn arquivar(dirs: &[PathBuf]) -> Result<Vec<PathBuf>, Falha> {
        super::arquivar(dirs, |_| Ok(()))
    }

    /// Os arquivos da pasta, com os bytes, em ordem.
    fn dentro_de(dir: &Path) -> Vec<(String, Vec<u8>)> {
        let arquivos = fs::read_dir(dir).unwrap().map(|f| f.unwrap());
        let nome = |f: &fs::DirEntry| f.file_name().into_string().unwrap();
        let mut lidos: Vec<_> = arquivos
            .map(|f| (nome(&f), fs::read(f.path()).unwrap()))
            .collect();
        lidos.sort();
        lidos
    }

    fn no_arquivo(dir: &Path) -> PathBuf {
        let runs = dir.parent().unwrap();
        runs.join("_arquivo").join(dir.file_name().unwrap())
    }

    fn uma(dir: &Path) -> [PathBuf; 1] {
        [dir.to_path_buf()]
    }

    #[test]
    fn arquiva_e_restaura_inteira() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let antes = dentro_de(&login);
        assert_eq!(antes.len(), 3);
        for _ in 0..2 {
            let foi = arquivar(&uma(&login)).unwrap();
            assert_eq!(foi, [no_arquivo(&login)]);
            assert_eq!((login.exists(), dentro_de(&foi[0])), (false, antes.clone()));
            assert_eq!(restaurar(&foi).unwrap(), uma(&login));
            assert_eq!((foi[0].exists(), dentro_de(&login)), (false, antes.clone()));
        }
    }

    /// O run do disco como o `herdr-runs` o dá, com um Back.
    fn run(dir: &Path) -> Value {
        json!({"run": dir.file_name().unwrap().to_str(), "dir": dir, "archived": false,
            "folder": dir.ancestors().nth(3), "project": dir.ancestors().nth(3),
            "roles": [{"role": "back", "label": "Back"}]})
    }

    /// O que impede de arquivar o login já entregue, com estes terminais e perguntas.
    fn impede(terminais: &[Value], pendentes: Value) -> Option<String> {
        let raiz = Pasta::nova();
        impede_em(&tarefa(&raiz, "login"), terminais, pendentes)
    }

    fn impede_em(dir: &Path, terminais: &[Value], pendentes: Value) -> Option<String> {
        let terminais: Vec<_> = terminais.iter().cloned().map(terminal).collect();
        let sabido = Sabido {
            runs: &[],
            terminais: &terminais,
            pendentes: pendentes.as_array().unwrap(),
            agora: agora(),
        };
        quem_trabalha(&run(dir), &sabido)
    }

    fn com_status(nome: &str, status: Value) -> Option<String> {
        impede(&[json!({"name": nome, "status": status})], json!([]))
    }

    #[test]
    fn quem_trabalha_impede() {
        let motivo = Some("Back está trabalhando nela.".to_owned());
        // O modelo `deepseek-pro` põe mais um hífen no nome.
        for nome in ["login-back", "login-back-claude", "login-back-deepseek-pro"] {
            let trabalha = com_status(nome, json!({"state": "working"}));
            assert_eq!(trabalha, motivo, "{nome}");
        }
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        fs::remove_file(login.join("back.md")).unwrap();
        let abrindo = [json!({"name": "login-back-claude", "state": "starting"})];
        assert_eq!(impede_em(&login, &abrindo, json!([])), motivo);
    }

    /// Alguns agentes aparecem parados enquanto abrem, e outros param para perguntar e escrevem depois.
    #[test]
    fn quem_parou_sem_entregar_impede() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        for estado in ["idle", "done"] {
            let parou = [json!({"name": "login-back-claude", "status": {"state": estado}})];
            let impede = || impede_em(&login, &parou, json!([]));
            let motivo = "Back parou sem entregar. Feche o terminal dele para arquivar.";
            // O resultado da rodada anterior não conta.
            datar(&login.join("back.md"), 4000);
            assert_eq!(impede().as_deref(), Some(motivo), "{estado}");
            fs::remove_file(login.join("back.md")).unwrap();
            assert_eq!(impede().as_deref(), Some(motivo), "{estado}");
            datar(&login.join("back.md"), 3000);
            assert_eq!(impede(), None, "{estado}");
        }
    }

    /// O núcleo que reiniciou não sabe o estado de quem já estava aberto.
    #[test]
    fn sem_estado_vale_se_entregou() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let aberto = [json!({"name": "login-back-claude"})];
        assert_eq!(impede_em(&login, &aberto, json!([])), None);
        fs::remove_file(login.join("back.md")).unwrap();
        let motivo = "Back está trabalhando nela.";
        let impede = impede_em(&login, &aberto, json!([]));
        assert_eq!(impede.as_deref(), Some(motivo));
    }

    /// Ao trocar de modelo, o `herdr-delegate` tira um terminal e só abre o outro depois de ler a cota.
    #[test]
    fn um_papel_entre_dois_terminais_impede() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let [entrega, falhou, cto] = ["back.md", "back.falhou", "cto.json"].map(|n| login.join(n));
        fs::remove_file(&entrega).unwrap();
        let lider = json!({"address": "c1", "name": "cto-loja", "status": {"state": "idle"}});
        let impede = |lider: &Value| impede_em(&login, std::slice::from_ref(lider), json!([]));
        let com = |campo: &str, valor: &str| {
            let mut outro = lider.clone();
            outro[campo] = json!(valor);
            impede(&outro)
        };
        let motivo = Some("Back foi chamado e ainda não entregou.".to_owned());

        assert_eq!(impede(&lider), None, "sem saber o líder");
        gravar(cto.clone(), r#"{"address": "c1", "name": "cto-loja"}"#);
        assert_eq!(impede(&lider), motivo);
        assert_eq!(com("state", "finished"), None, "o líder acabou");
        assert_eq!(com("address", "c2"), None, "o líder saiu");
        assert_eq!(com("name", "cto-padaria"), None, "o endereço é de outro");
        gravar(cto, r#"{"address": "c1", "name": ""}"#);
        assert_eq!(com("name", "cto-padaria"), motivo, "líder sem nome");

        datar(&falhou, 4000);
        assert_eq!(impede(&lider), motivo, "falhou na chamada anterior");
        datar(&falhou, 3000);
        assert_eq!(impede(&lider), None, "a chamada acabou");
        fs::remove_file(falhou).unwrap();

        datar(&entrega, 3000);
        assert_eq!(impede(&lider), None, "entregou");
        datar(&entrega, 4000);
        assert_eq!(impede(&lider), motivo, "a entrega é da chamada anterior");
        datar(&login.join("back.task.md"), 11 * 3600);
        fs::remove_file(login.join("back.md")).unwrap();
        assert_eq!(impede(&lider), motivo, "11 h");
        datar(&login.join("back.task.md"), 13 * 3600);
        assert_eq!(impede(&lider), None, "13 h: largada");
    }

    #[test]
    fn quem_espera_a_pessoa_impede() {
        for estado in ["blocked", "error"] {
            let espera = com_status("login-back-claude", json!({"state": estado}));
            let motivo = "Back espera você nela.";
            assert_eq!(espera.as_deref(), Some(motivo), "{estado}");
        }
    }

    #[test]
    fn uma_pergunta_de_modelo_impede() {
        let motivo = Some("Back espera um modelo nela.".to_owned());
        // A tela confere os mesmos casos.
        let casos = include_str!("../../../tests/fixtures/perguntas-de-modelo.json");
        let casos: Vec<Value> = serde_json::from_str(casos).unwrap();
        assert!(!casos.is_empty());
        for caso in casos {
            let em = agora() - caso["dias"].as_f64().unwrap() * 86400.0;
            let pergunta =
                json!([{"terminal": "login-back", "escolha": caso["escolha"], "em": em}]);
            let prende = caso["prende"].as_bool().unwrap();
            let esperado = motivo.clone().filter(|_| prende);
            assert_eq!(impede(&[], pergunta), esperado, "{caso}");
        }
        let sem_hora = json!([{"terminal": "login-back", "escolha": "esperar"}]);
        assert_eq!(impede(&[], sem_hora), motivo);
        let de_outra = json!([{"terminal": "pix-back", "escolha": null}]);
        assert_eq!(impede(&[], de_outra), None);
    }

    /// Entre a resposta e o terminal abrir, o arquivo da pergunta não conta mais.
    #[test]
    fn depois_da_resposta_o_papel_que_nao_entregou_impede() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        gravar(
            login.join("cto.json"),
            r#"{"address": "c1", "name": "cto-loja"}"#,
        );
        let lider = [json!({"address": "c1", "name": "cto-loja", "status": {"state": "idle"}})];
        let resposta = json!([{"terminal": "login-back", "escolha": "continuar", "em": agora()}]);
        let impede = || impede_em(&login, &lider, resposta.clone());
        assert_eq!(impede(), None, "entregou");
        fs::remove_file(login.join("back.md")).unwrap();
        let motivo = "Back foi chamado e ainda não entregou.";
        assert_eq!(impede().as_deref(), Some(motivo));
    }

    /// Antes de o terminal abrir, só o arquivo diz que o papel foi chamado. Ele pode nem estar na última leitura.
    #[test]
    fn um_papel_recem_chamado_impede() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let sabido = |agora| Sabido {
            runs: &[],
            terminais: &[],
            pendentes: &[],
            agora,
        };
        assert_eq!(quem_trabalha(&run(&login), &sabido(agora())), None);
        gravar(login.join("qa.task.md"), "Teste.");
        let motivo = "Um papel acabou de ser chamado. Espere um minuto.";
        let agora_mesmo = quem_trabalha(&run(&login), &sabido(agora()));
        assert_eq!(agora_mesmo.as_deref(), Some(motivo));
        let depois = quem_trabalha(&run(&login), &sabido(agora() + 61.0));
        assert_eq!(depois, None);
    }

    #[test]
    fn quem_parou_ou_e_de_outra_tarefa_nao_impede() {
        for (nome, campos) in [
            ("login-back-claude", json!({"status": {"state": "idle"}})),
            ("login-back-claude", json!({"status": {"state": "done"}})),
            ("login-back-claude", json!({"state": "finished"})),
            ("login-novo-back", json!({"status": {"state": "working"}})),
            (
                "login2-back-claude",
                json!({"status": {"state": "working"}}),
            ),
            (
                "login-backup-claude",
                json!({"status": {"state": "working"}}),
            ),
            ("cto-loja", json!({"status": {"state": "working"}})),
        ] {
            let mut t = campos.clone();
            t["name"] = json!(nome);
            assert_eq!(impede(&[t], json!([])), None, "{nome} {campos}");
        }
    }

    /// Sem o papel na leitura, vale o que está no disco: é o caso de quem desfaz antes da leitura seguinte.
    #[test]
    fn o_papel_do_disco_tambem_conta() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let so_a_pasta = json!({"run": "login", "dir": login});
        let quem = |papel: &str, runs: &[Value]| {
            let nome = format!("login-{papel}-claude");
            let trabalha = json!({"name": nome, "status": {"state": "working"}});
            let sabido = Sabido {
                runs,
                terminais: &[terminal(trabalha)],
                pendentes: &[],
                agora: agora(),
            };
            quem_trabalha(&so_a_pasta, &sabido)
        };
        let motivo = |nome: &str| Some(format!("{nome} está trabalhando nela."));
        assert_eq!(quem("back", &[]), motivo("Back"));
        // O nome é o que a leitura deu a este papel em outra tarefa.
        gravar(login.join("qa.task.md"), "Teste.");
        let outra =
            [json!({"run": "pix", "roles": [{"role": "back"}, {"role": "qa", "label": "QA"}]})];
        assert_eq!(quem("qa", &outra), motivo("QA"));
        assert_eq!(quem("back", &outra), motivo("Back"));
    }

    #[test]
    fn na_duvida_entre_dois_projetos_recusa() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let padaria = raiz.join("padaria");
        let mut outra = run(&padaria.join(".herdr/runs/login"));
        let com = |cwd: Option<&Path>, outra: &Value| {
            let runs = [run(&login), outra.clone()];
            let t =
                json!({"name": "login-back-claude", "cwd": cwd, "status": {"state": "working"}});
            let sabido = Sabido {
                runs: &runs,
                terminais: &[terminal(t)],
                pendentes: &[],
                agora: agora(),
            };
            quem_trabalha(&runs[0], &sabido).is_some()
        };
        assert!(!com(Some(&padaria), &outra), "é da padaria");
        assert!(!com(Some(&padaria.join("src")), &outra), "é da padaria");
        assert!(com(None, &outra), "sem a pasta");
        assert!(com(Some(&raiz.join("loja")), &outra), "é da loja");
        assert!(
            com(Some(&raiz.join("solta")), &outra),
            "de nenhuma das duas"
        );
        outra["archived"] = json!(true);
        assert!(com(Some(&padaria), &outra), "a da padaria já foi arquivada");
        outra = run(&raiz.join("loja/marketing/.herdr/runs/login"));
        let marketing = raiz.join("loja/marketing");
        assert!(com(Some(&marketing), &outra), "a frente fica na loja");
    }

    #[test]
    fn ja_existe_no_destino() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let guardada = arquivar(&uma(&login)).unwrap().remove(0);
        tarefa(&raiz, "login");
        gravar(login.join("back.md"), "Outra.");
        let antes = (dentro_de(&login), dentro_de(&guardada));
        let motivo = "Já existe uma tarefa com esse nome no arquivo.";
        assert_eq!(arquivar(&uma(&login)), Err(motivo.into()));
        let motivo = "Já existe uma tarefa com esse nome em andamento.";
        assert_eq!(restaurar(&uma(&guardada)), Err(motivo.into()));
        assert_eq!((dentro_de(&login), dentro_de(&guardada)), antes);
    }

    /// O `herdr-role` cria a pasta vazia e só depois escreve nela, e o `fs::rename` trocaria uma pasta vazia.
    #[test]
    fn nem_uma_pasta_vazia_e_trocada() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let vazia = raiz.join("vazia");
        fs::create_dir(&vazia).unwrap();
        let erro = renomear(&login, &vazia).unwrap_err();
        assert_eq!(erro.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!((dentro_de(&login).len(), dentro_de(&vazia).len()), (3, 0));
    }

    #[test]
    fn alguem_moveu_antes() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let guardada = no_arquivo(&login);
        assert_eq!(restaurar(&uma(&guardada)), Err(MUDOU.into()));
        fs::remove_dir_all(&login).unwrap();
        assert_eq!(arquivar(&uma(&login)), Err(MUDOU.into()));
        assert_eq!(MUDOU, "A tarefa mudou de lugar. Confira a lista.");
        assert!(!login.exists() && !guardada.exists());
    }

    #[cfg(windows)]
    #[test]
    fn arquivo_aberto_nao_deixa_metade() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let antes = dentro_de(&login);
        let motivo =
            "Um arquivo desta tarefa está aberto em outro programa. Feche e tente de novo.";
        let aberto = File::open(login.join("back.md")).unwrap();
        assert_eq!(arquivar(&uma(&login)), Err(motivo.into()));
        assert_eq!(dentro_de(&login), antes);
        assert!(!no_arquivo(&login).exists());
        drop(aberto);
        let guardada = arquivar(&uma(&login)).unwrap();
        let _aberto = File::open(guardada[0].join("back.md")).unwrap();
        assert_eq!(restaurar(&guardada), Err(motivo.into()));
        assert_eq!((dentro_de(&guardada[0]), login.exists()), (antes, false));
    }

    #[test]
    fn todas_ou_nenhuma() {
        let raiz = Pasta::nova();
        let tres = ["login", "login2", "login3"].map(|nome| tarefa(&raiz, nome));
        gravar(no_arquivo(&tres[2]).join("back.md"), "A velha.");
        let antes = tres.each_ref().map(|t| dentro_de(t));
        let motivo = "Já existe uma tarefa com esse nome no arquivo.";
        assert_eq!(arquivar(&tres), Err(motivo.into()));
        assert_eq!(tres.each_ref().map(|t| dentro_de(t)), antes);
        assert!(!no_arquivo(&tres[0]).exists() && !no_arquivo(&tres[1]).exists());
        assert_eq!(dentro_de(&no_arquivo(&tres[2])).len(), 1);

        fs::remove_dir_all(no_arquivo(&tres[2])).unwrap();
        let foram = arquivar(&tres).unwrap();
        assert_eq!(foram, tres.each_ref().map(|t| no_arquivo(t)));
        assert_eq!(restaurar(&foram).unwrap(), tres);
        // A mesma duas vezes é uma que já não está no lugar.
        let duas = [tres[0].clone(), tres[0].clone()];
        assert_eq!(arquivar(&duas), Err(MUDOU.into()));
        assert_eq!(dentro_de(&tres[0]), antes[0]);
    }

    /// Entre a ida e a volta, o líder chama uma tarefa com o mesmo nome.
    #[test]
    fn se_a_volta_falha_diz_onde_ficou() {
        let raiz = Pasta::nova();
        let tres = ["login", "login2", "login3"].map(|nome| tarefa(&raiz, nome));
        gravar(no_arquivo(&tres[2]).join("back.md"), "A velha.");
        let antes = dentro_de(&tres[1]);
        let vezes = RefCell::new(0);
        let mudar = |de: &Path, para: &Path| {
            renomear(de, para)?;
            *vezes.borrow_mut() += 1;
            if *vezes.borrow() == 2 {
                gravar(tres[1].join("nova.md"), "Outra.");
            }
            Ok(())
        };
        let fim = mover_todas(&tres, true, mudar, |_| Ok(()));
        let ficou = no_arquivo(&tres[1]);
        let motivo = "Já existe uma tarefa com esse nome no arquivo.";
        let onde = ficou.display();
        let motivo = format!("{motivo} A tarefa login2 não voltou ao lugar e está em {onde}.");
        let ficaram = vec![ficou.clone()];
        assert_eq!(fim, Err(Falha { motivo, ficaram }));
        assert_eq!(dentro_de(&ficou), antes);
        assert_eq!(dentro_de(&tres[1]).len(), 1);
        assert!(tres[0].exists() && !no_arquivo(&tres[0]).exists());
    }

    /// Quem abre um arquivo de `dir` antes da mudança que `serve`, e o fecha antes da terceira tentativa dela.
    #[cfg(windows)]
    fn com_um_aberto(
        dir: &Path,
        serve: impl Fn(&Path) -> bool,
    ) -> impl Fn(&Path, &Path) -> io::Result<()> {
        let (vezes, aberto) = (RefCell::new(0), RefCell::new(None));
        let arquivo = dir.join("back.md");
        move |de, para| {
            if serve(de) {
                *vezes.borrow_mut() += 1;
                match *vezes.borrow() {
                    1 => *aberto.borrow_mut() = Some(File::open(&arquivo).unwrap()),
                    3 => *aberto.borrow_mut() = None,
                    _ => {}
                }
            }
            renomear(de, para)
        }
    }

    #[cfg(windows)]
    #[test]
    fn um_arquivo_aberto_por_um_instante_nao_impede() {
        let raiz = Pasta::nova();
        let duas = ["login", "login2"].map(|nome| tarefa(&raiz, nome));
        let antes = dentro_de(&duas[1]);
        let vezes = RefCell::new(0);
        let conferir = |dir: &Path| {
            assert_eq!(dir, duas[1]);
            *vezes.borrow_mut() += 1;
            Ok(())
        };
        let mudar = com_um_aberto(&duas[1], |de| de == duas[1]);
        let foram = mover_todas(&duas, true, mudar, conferir).unwrap();
        assert_eq!(foram, duas.each_ref().map(|t| no_arquivo(t)));
        assert_eq!(dentro_de(&foram[1]), antes);
        assert_eq!(*vezes.borrow(), 2, "confere a cada nova tentativa");
    }

    /// Quem segurava o arquivo pode ser o líder, chamando um papel.
    #[cfg(windows)]
    #[test]
    fn quem_chega_entre_duas_tentativas_impede() {
        let raiz = Pasta::nova();
        let login = tarefa(&raiz, "login");
        let antes = dentro_de(&login);
        let motivo = "Back está trabalhando nela.";
        let mudar = com_um_aberto(&login, |_| true);
        let fim = mover_todas(&uma(&login), true, mudar, |_| Err(motivo.into()));
        assert_eq!(fim, Err(motivo.into()));
        assert_eq!(dentro_de(&login), antes);
        assert!(!no_arquivo(&login).exists());
    }

    #[cfg(windows)]
    #[test]
    fn a_volta_insiste_num_arquivo_aberto() {
        let raiz = Pasta::nova();
        let duas = ["login", "login2"].map(|nome| tarefa(&raiz, nome));
        gravar(no_arquivo(&duas[1]).join("back.md"), "A velha.");
        let antes = dentro_de(&duas[0]);
        let foi = no_arquivo(&duas[0]);
        let mudar = com_um_aberto(&foi, |de| de == foi);
        let motivo = "Já existe uma tarefa com esse nome no arquivo.";
        let fim = mover_todas(&duas, true, mudar, |_| Ok(()));
        assert_eq!(fim, Err(motivo.into()));
        assert_eq!((dentro_de(&duas[0]), foi.exists()), (antes, false));
    }

    fn atalho(de: &Path, para: &Path) {
        let mut mklink = std::process::Command::new("cmd");
        let mklink = mklink.args(["/c", "mklink", "/J"]).args([de, para]);
        assert!(mklink.output().unwrap().status.success());
    }

    #[cfg(windows)]
    #[test]
    fn so_o_que_o_dux_leu() {
        let raiz = Pasta::nova();
        let [login, pix] = ["login", "pix"].map(|nome| tarefa(&raiz, nome));
        let guardada = arquivar(&uma(&pix)).unwrap().remove(0);
        let runs = login.parent().unwrap().to_path_buf();
        let torta = runs.join("pix").join("..").join("login");
        let desvio = runs.join("desvio");
        atalho(&desvio, &login);
        let antes = (dentro_de(&login), dentro_de(&guardada));
        let clicar = |dir: &Path, lidas: &[&Path], arquiva: bool| {
            let lidas: Vec<_> = lidas.iter().map(|d| json!({"dir": d})).collect();
            let dirs = [dir.to_str().unwrap().to_owned()];
            let dirs = conhecidas(&dirs, &lidas, &HashSet::new())?;
            let fim = match arquiva {
                true => arquivar(&dirs),
                false => restaurar(&dirs),
            };
            fim.map_err(|falha| falha.motivo)
        };
        let fora = Err("Esta tarefa não está na lista do Dux.".to_owned());
        for arquiva in [true, false] {
            assert_eq!(clicar(&login, &[&pix], arquiva), fora);
            // Mesmo que a leitura os trouxesse.
            for dir in [&runs, &runs.join("_arquivo"), &torta, &desvio] {
                assert_eq!(clicar(dir, &[dir], arquiva), fora, "{}", dir.display());
            }
        }
        // Uma ordem não vale pela outra.
        assert_eq!(clicar(&login, &[&login], false), fora);
        assert_eq!(clicar(&guardada, &[&guardada], true), fora);
        assert_eq!((dentro_de(&login), dentro_de(&guardada)), antes);

        // O `_arquivo` que é um atalho levaria a tarefa para outro lugar.
        let padaria = Pasta::nova();
        let pao = tarefa(&padaria, "pao");
        let fora_dali = padaria.join("fora");
        fs::create_dir(&fora_dali).unwrap();
        atalho(&pao.parent().unwrap().join("_arquivo"), &fora_dali);
        assert_eq!(clicar(&pao, &[&pao], true), fora);
        assert_eq!((pao.exists(), dentro_de(&fora_dali).len()), (true, 0));
        tarefa(&padaria, "bolo");
        fs::rename(pao.with_file_name("bolo"), fora_dali.join("bolo")).unwrap();
        let bolo = no_arquivo(&pao).with_file_name("bolo");
        assert_eq!(clicar(&bolo, &[&bolo], false), fora);

        // Escrito de outro jeito, é o mesmo.
        let outro = login.to_str().unwrap().replace('\\', "/").to_uppercase();
        let lidas = [json!({"dir": login})];
        assert!(conhecidas(&[outro], &lidas, &HashSet::new()).is_ok());
    }

    /// Só a cópia roda, e com as pastas da pessoa trocadas pela do teste.
    #[tokio::test]
    #[ignore = "usa uma cópia do script de verdade"]
    async fn o_arquivo_com_uma_copia_do_script() {
        let raiz = Pasta::nova();
        fs::copy(herdr_runs(), raiz.join("copia.py")).unwrap();
        let codigo = "import os, runpy, sys
pasta = os.path.dirname(os.path.abspath(sys.argv[0]))
for v in ['HERDR_CORE_DIR', 'APPDATA', 'USERPROFILE', 'HOME']:
    os.environ[v] = pasta
runpy.run_path(pasta + '/copia.py', run_name='__main__')";
        let script = raiz.join("herdr-runs");
        gravar(script.clone(), codigo);
        let login = tarefa(&raiz, "login");
        let loja = [raiz.join("loja").to_str().unwrap().to_owned()];
        // O que a cópia lista: o `dir` e se está arquivada. A primeira leitura guarda a sigla dentro da pasta.
        let lista = async || {
            let vez = VezDeDatar::default();
            let lido = runs_por(&script, &loja, &[], &vez).await.unwrap();
            let runs = lido["runs"].as_array().unwrap().clone();
            assert_eq!(runs.len(), 1, "{runs:?}");
            let dir = PathBuf::from(runs[0]["dir"].as_str().unwrap());
            (dir, runs[0]["archived"].as_bool().unwrap())
        };
        let pela_copia = async |ordem: &str, dir: &Path| {
            let mut python = crate::processo::comando("python");
            let python = python.arg(&script).arg(ordem).arg(dir);
            assert!(python.status().await.unwrap().success(), "{ordem}");
        };
        assert_eq!(lista().await, (login.clone(), false));
        let antes = dentro_de(&login);

        let guardada = arquivar(&uma(&login)).unwrap().remove(0);
        assert_eq!(lista().await, (guardada.clone(), true));
        pela_copia("--restore", &guardada).await;
        assert_eq!(lista().await, (login.clone(), false));

        pela_copia("--archive", &login).await;
        let (guardada, arquivada) = lista().await;
        assert!(arquivada);
        assert_eq!(restaurar(&uma(&guardada)).unwrap(), uma(&login));
        assert_eq!(lista().await, (login.clone(), false));
        assert_eq!(dentro_de(&login), antes);
    }
}
