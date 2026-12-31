//! Os scripts do Herdr que dão os dados: `herdr-runs` (tarefas) e `herdr-uso` (limites).

use std::fmt;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};

use serde_json::{Value, json};
use tokio::sync::Mutex;
use tokio::time::timeout;

use crate::hc::ligacao::Resposta;
use crate::processo::comando;

pub(super) const LIMITE: Duration = Duration::from_secs(20);
/// A primeira leitura do dia leva uns 30 s, e parar no meio perde tudo: o cache só é gravado no fim.
const LIMITE_USO: Duration = Duration::from_secs(120);

#[derive(Debug)]
pub enum ErroScript {
    NaoEncontrado,
    NaoAbriu(String),
    Saida { codigo: i32, stderr: String },
    Json(String),
    Tempo,
}

/// O texto vai para a tela.
impl fmt::Display for ErroScript {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            ErroScript::NaoEncontrado => {
                write!(f, "O Python ou o script do Herdr não foi encontrado.")
            }
            ErroScript::NaoAbriu(m) => write!(f, "O script do Herdr não abriu: {m}"),
            ErroScript::Saida { codigo, stderr } => {
                // A última linha de um erro do Python diz o que houve; o resto é o caminho até ele.
                let motivo = stderr.lines().last().unwrap_or("sem explicação");
                write!(f, "O script do Herdr falhou (código {codigo}): {motivo}")
            }
            ErroScript::Json(m) => write!(f, "Não deu para ler a resposta do script do Herdr: {m}"),
            ErroScript::Tempo => write!(f, "O script do Herdr demorou demais e foi parado."),
        }
    }
}

/// A resposta da pessoa a uma tarefa segurada antes do limite do modelo.
#[derive(Debug, Clone, PartialEq)]
pub enum Escolha {
    Continuar,
    Proximo,
    Esperar,
    Usar(String),
}

impl Escolha {
    /// `continuar`, `proximo`, `esperar` ou `usar:<template>`, como a tela e as pausas escrevem.
    pub fn ler(texto: &str) -> Option<Escolha> {
        match texto {
            "continuar" => Some(Escolha::Continuar),
            "proximo" => Some(Escolha::Proximo),
            "esperar" => Some(Escolha::Esperar),
            _ => Some(Escolha::Usar(texto.strip_prefix("usar:")?.to_owned())),
        }
    }
}

/// O script em `~/.local/bin`; a variável troca o caminho nos testes.
fn caminho(variavel: &str, nome: &str) -> PathBuf {
    let padrao = || {
        let casa = std::env::home_dir().unwrap_or_default();
        casa.join(".local/bin").join(nome)
    };
    std::env::var_os(variavel).map_or_else(padrao, PathBuf::from)
}

pub fn herdr_runs() -> PathBuf {
    caminho("HERDR_RUNS_CMD", "herdr-runs")
}

pub fn herdr_uso() -> PathBuf {
    caminho("HERDR_USO_CMD", "herdr-uso")
}

/// O que traz os líderes de volta: ver `volta`.
pub fn herdr_retomar() -> PathBuf {
    caminho("HERDR_RETOMAR_CMD", "herdr-retomar")
}

/// Os modelos que os times podem usar, como o `herdr-models list --json` os dá.
pub async fn modelos() -> Result<Value, ErroScript> {
    let script = caminho("HERDR_MODELS_CMD", "herdr-models");
    ler_json(&script, &["list", "--json"], &[], LIMITE).await
}

/// Responde a uma tarefa segurada. Só a partir de um clique da pessoa.
pub async fn escolher(terminal: &str, em: f64, escolha: Escolha) -> Resposta {
    escolher_por(&herdr_uso(), terminal, em, escolha).await
}

/// O uso e os limites de cada modelo.
pub async fn uso_por(script: &Path) -> Result<Value, ErroScript> {
    ler_json(script, &[], &[], LIMITE_USO).await
}

/// As tarefas seguradas antes do limite do modelo.
pub async fn pendentes_por(script: &Path) -> Result<Value, ErroScript> {
    ler_json(script, &["pendentes"], &[], LIMITE).await
}

/// A pausa de cada modelo que tem uma, já com o padrão no que a pessoa não mudou.
pub async fn pausas_por(script: &Path) -> Result<Value, ErroScript> {
    let lidas = ler_json(script, &["pausas"], &[], LIMITE).await?;
    match lidas.as_object() {
        Some(modelos) if modelos.values().all(Value::is_object) => Ok(lidas),
        _ => Err(ErroScript::Json(
            "as pausas vieram em outro formato.".into(),
        )),
    }
}

/// Quem está datando os relatórios. Uma leitura presa num disco que caiu não solta a vez.
pub type VezDeDatar = Arc<Mutex<()>>;

/// `runs`: as tarefas dos times, como o `herdr-runs` as dá, com as destes `pedidos` mesmo que antigas.
/// `ausentes`: as `pastas` que não existem.
pub async fn runs_por(
    script: &Path,
    pastas: &[String],
    pedidos: &[String],
    vez: &VezDeDatar,
) -> Result<Value, ErroScript> {
    // O herdr-runs lê `--archive` e `--restore` como ordens de mover pastas: só passa pasta que existe.
    let (existem, ausentes): (Vec<&str>, Vec<&str>) = pastas
        .iter()
        .map(String::as_str)
        .filter(|p| !p.is_empty())
        .partition(|p| Path::new(p).is_absolute() && Path::new(p).is_dir());
    // Mesmo sem nenhuma: ele lê sempre as worktrees.
    let variaveis = [("HERDR_RUNS_PEDIDOS", &*pedidos.join(","))];
    let runs = ler_json(script, &existem, &variaveis, LIMITE).await?;
    let runs = datar(runs, vez, datar_relatorios).await;
    Ok(json!({"runs": runs, "ausentes": ausentes}))
}

/// Um relatório num disco de rede que caiu pode prender a leitura para sempre, e nada a interrompe: passado o
/// prazo, as tarefas vêm sem as horas. Enquanto ela não soltar a `vez`, nenhuma outra começa.
async fn datar(runs: Value, vez: &VezDeDatar, um: impl Fn(&mut Value) + Send + 'static) -> Value {
    let Ok(minha) = vez.clone().try_lock_owned() else {
        return runs;
    };
    let mut datadas = runs.clone();
    let leitura = tauri::async_runtime::spawn_blocking(move || {
        let _minha = minha;
        datadas.as_array_mut().into_iter().flatten().for_each(um);
        datadas
    });
    match timeout(LIMITE, leitura).await {
        Ok(Ok(datadas)) => datadas,
        _ => runs,
    }
}

/// Cada papel ganha `report_em`: quando o relatório dele foi gravado, em segundos. Só de um arquivo
/// dentro da pasta do run, sem `..`, links nem junções; falta se não der para ler.
fn datar_relatorios(run: &mut Value) {
    let Some(pasta) = run["dir"]
        .as_str()
        .and_then(|d| Path::new(d).canonicalize().ok())
    else {
        return;
    };
    let hora = |report: &str| {
        let real = Path::new(report).canonicalize().ok()?;
        let dados = real.starts_with(&pasta).then(|| real.metadata().ok())??;
        let gravado = dados.is_file().then(|| dados.modified().ok())??;
        Some(gravado.duration_since(UNIX_EPOCH).ok()?.as_secs_f64())
    };
    let papeis = run.get_mut("roles").and_then(Value::as_array_mut);
    for papel in papeis.into_iter().flatten() {
        if let Some(em) = papel["report"].as_str().and_then(hora) {
            papel["report_em"] = json!(em);
        }
    }
}

async fn escolher_por(script: &Path, terminal: &str, em: f64, escolha: Escolha) -> Resposta {
    tentar_escolher(script, terminal, em, escolha)
        .await
        .unwrap_or_else(|motivo| Resposta {
            enviado: false,
            incerto: false,
            motivo: Some(motivo),
        })
}

/// `Err` é uma recusa: nada foi escrito.
async fn tentar_escolher(
    script: &Path,
    terminal: &str,
    em: f64,
    escolha: Escolha,
) -> Result<Resposta, String> {
    if !terminal_valido(terminal) {
        return Err("O nome do terminal não é válido.".into());
    }
    let resposta = match &escolha {
        Escolha::Continuar => vec!["continuar"],
        Escolha::Proximo => vec!["proximo"],
        Escolha::Esperar => vec!["esperar"],
        Escolha::Usar(template) if template_valido(template) => vec!["usar", template],
        Escolha::Usar(_) => return Err("O nome do modelo não é válido.".into()),
    };
    let pendentes = pendentes_por(script).await;
    let pendentes = pendentes.map_err(|e| format!("Não deu para conferir o pedido. {e}"))?;
    let e_este = |p: &Value| {
        p["terminal"] == terminal
            && p["em"].as_f64() == Some(em)
            && (p["escolha"].is_null() || p["escolha"] == "")
    };
    if !pendentes.as_array().is_some_and(|p| p.iter().any(e_este)) {
        return Err("O pedido mudou. Confira a lista.".into());
    }
    // shortcut: o pedido ainda pode mudar entre esta leitura e a gravação; só fecha quando o herdr-uso conferir o `em`.
    let args = [&["escolher", terminal], &resposta[..]].concat();
    desfecho(rodar(script, &args, &[], LIMITE).await.map(drop))
}

/// O que se sabe depois de chamar o script que grava.
fn desfecho(fim: Result<(), ErroScript>) -> Result<Resposta, String> {
    match fim {
        // Não chegou a começar.
        Err(e @ (ErroScript::NaoEncontrado | ErroScript::NaoAbriu(_))) => Err(e.to_string()),
        fim => Ok(Resposta {
            enviado: fim.is_ok(),
            incerto: fim.is_err(),
            motivo: fim.err().map(|e| e.to_string()),
        }),
    }
}

/// `^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$`: o herdr-uso faz um nome de arquivo com ele.
fn terminal_valido(nome: &str) -> bool {
    nome.len() <= 121
        && nome.starts_with(|c: char| c.is_ascii_alphanumeric())
        && nome
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

/// `^[a-z0-9][a-z0-9-]{0,60}$`
pub(crate) fn template_valido(nome: &str) -> bool {
    let minuscula = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit();
    nome.len() <= 61
        && nome.starts_with(minuscula)
        && nome.chars().all(|c| minuscula(c) || c == '-')
}

async fn ler_json(
    script: &Path,
    args: &[&str],
    variaveis: &[(&str, &str)],
    limite: Duration,
) -> Result<Value, ErroScript> {
    let saida = rodar(script, args, variaveis, limite).await?;
    serde_json::from_slice(&saida).map_err(|e| ErroScript::Json(e.to_string()))
}

/// O Python não abriu.
pub(crate) fn nao_abriu(e: io::Error) -> ErroScript {
    match e.kind() {
        ErrorKind::NotFound => ErroScript::NaoEncontrado,
        _ => ErroScript::NaoAbriu(e.to_string()),
    }
}

/// Roda o script e devolve o que ele escreveu no stdout.
pub(super) async fn rodar(
    script: &Path,
    args: &[&str],
    variaveis: &[(&str, &str)],
    limite: Duration,
) -> Result<Vec<u8>, ErroScript> {
    if !script.is_file() {
        return Err(ErroScript::NaoEncontrado);
    }
    let mut python = comando("python");
    python
        .arg(script)
        .args(args)
        .env("PYTHONUTF8", "1")
        .envs(variaveis.iter().copied())
        .stdin(Stdio::null());
    // No estouro, o `output` é largado e leva o processo junto (`kill_on_drop`).
    let saida = timeout(limite, python.output())
        .await
        .map_err(|_| ErroScript::Tempo)?
        .map_err(nao_abriu)?;
    if !saida.status.success() {
        return Err(ErroScript::Saida {
            codigo: saida.status.code().unwrap_or(-1),
            stderr: String::from_utf8_lossy(&saida.stderr)
                .replace("\r\n", "\n")
                .trim()
                .to_owned(),
        });
    }
    Ok(saida.stdout)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

    use super::*;
    use crate::dados::teste::Pasta;

    /// Um script falso na pasta.
    fn falso(pasta: &Pasta, codigo: &str) -> PathBuf {
        let caminho = pasta.join("falso.py");
        fs::write(&caminho, codigo).unwrap();
        caminho
    }

    /// Devolve os argumentos que recebeu e deixa um rastro de que rodou.
    const ECO: &str = "import json, sys
open(sys.argv[0] + '.rodou', 'w').close()
print(json.dumps(sys.argv[1:], ensure_ascii=False))";

    fn rodou(script: &Path) -> bool {
        script.with_extension("py.rodou").exists()
    }

    #[tokio::test]
    async fn runs_so_com_pastas_que_existem() {
        let pasta = Pasta::nova();
        let script = falso(&pasta, ECO);
        let boa = pasta.join("Padaria Ção");
        fs::create_dir(&boa).unwrap();
        let boa = boa.to_str().unwrap().to_owned();
        let arquivo = script.to_str().unwrap().to_owned();
        let ruins = ["--archive", "--restore", "", ".", "C:/projetos/nao-existe"].map(String::from);
        let ruins = [&ruins[..], &[arquivo]].concat();

        let vez = VezDeDatar::default();
        // Sem nenhuma, ele roda assim mesmo: o herdr-runs lê sempre as worktrees.
        let lido = runs_por(&script, &ruins, &[], &vez).await.unwrap();
        assert!(rodou(&script));
        // As que ficaram de fora vão junto, para a tela dizer.
        let faltam: Vec<_> = ruins.iter().filter(|p| !p.is_empty()).collect();
        assert_eq!(lido, json!({"runs": [], "ausentes": faltam}));
        let todas = [&ruins[..], std::slice::from_ref(&boa)].concat();
        let lido = runs_por(&script, &todas, &[], &vez).await.unwrap();
        assert_eq!(lido, json!({"runs": [boa], "ausentes": faltam}));
    }

    #[tokio::test]
    async fn os_codigos_dos_pedidos_vao_ao_herdr_runs() {
        let pasta = Pasta::nova();
        let codigo = "import json, os\nprint(json.dumps([os.environ['HERDR_RUNS_PEDIDOS']]))";
        let script = falso(&pasta, codigo);
        for (pedidos, visto) in [(&["p7k2", "m4x9"][..], "p7k2,m4x9"), (&[], "")] {
            let pedidos: Vec<_> = pedidos.iter().map(|p| p.to_string()).collect();
            let lido = runs_por(&script, &[], &pedidos, &VezDeDatar::default()).await;
            assert_eq!(lido.unwrap()["runs"], json!([visto]));
        }
    }

    #[tokio::test]
    async fn cada_relatorio_do_run_ganha_a_hora_dele() {
        let pasta = Pasta::nova();
        let dir = pasta.join("Padaria Ção/.herdr/runs/vitrine");
        fs::create_dir_all(&dir).unwrap();
        let hora = UNIX_EPOCH + Duration::from_millis(1_766_000_000_250);
        for caminho in [dir.join("front.md"), pasta.join("fora.md")] {
            fs::write(&caminho, "feito").unwrap();
            let arquivo = fs::File::options().write(true).open(&caminho).unwrap();
            arquivo.set_modified(hora).unwrap();
        }
        let papel = |r: Value| json!({"role": "x", "report": r});
        let runs = json!([
            {"dir": dir, "roles": [
                papel(json!(dir.join("front.md"))),
                papel(json!(dir.join("sumiu.md"))),
                papel(json!(dir.join("../../../../fora.md"))),
                papel(json!(pasta.join("fora.md"))),
                papel(json!(dir)),
                papel(json!(null)),
                "estranho",
            ]},
            {"dir": pasta.join("nao-existe"), "roles": [papel(json!(dir.join("front.md")))]},
            {"roles": [papel(json!(dir.join("front.md")))]},
            {"dir": dir, "roles": 1},
        ]);
        let script = falso(&pasta, &format!("print(r'''{runs}''')"));

        let lido = runs_por(&script, &[], &[], &VezDeDatar::default())
            .await
            .unwrap();
        let mut espera = runs.clone();
        espera[0]["roles"][0]["report_em"] = json!(1_766_000_000.25);
        assert_eq!(lido["runs"], espera);
    }

    #[tokio::test(start_paused = true)]
    async fn um_disco_preso_nao_prende_as_tarefas() {
        let runs = json!([{"run": "vitrine"}]);
        let vez = VezDeDatar::default();
        let (soltar, preso) = std::sync::mpsc::channel::<()>();
        let preso = Arc::new(std::sync::Mutex::new(preso));
        let comecaram = Arc::new(AtomicUsize::new(0));
        let presa = || {
            let (preso, comecaram) = (preso.clone(), comecaram.clone());
            move |run: &mut Value| {
                comecaram.fetch_add(1, SeqCst);
                _ = preso.lock().unwrap().recv();
                run["report_em"] = json!(1);
            }
        };
        let inicio = tokio::time::Instant::now();
        assert_eq!(datar(runs.clone(), &vez, presa()).await, runs);
        assert_eq!(inicio.elapsed(), LIMITE);
        // O relógio parado não esperou a outra thread.
        while comecaram.load(SeqCst) == 0 {
            std::thread::sleep(Duration::from_millis(5));
        }
        // Cada evento seguinte não espera de novo nem prende mais uma.
        for _ in 0..5 {
            assert_eq!(datar(runs.clone(), &vez, presa()).await, runs);
        }
        assert_eq!(inicio.elapsed(), LIMITE);
        // O disco voltou, e as horas também.
        drop(soltar);
        tokio::time::resume();
        drop(vez.lock().await);
        assert_eq!(comecaram.load(SeqCst), 1);
        let datadas = datar(runs, &vez, presa()).await;
        assert_eq!(datadas, json!([{"run": "vitrine", "report_em": 1}]));
    }

    async fn erro_de(codigo: &str) -> ErroScript {
        let pasta = Pasta::nova();
        let script = falso(&pasta, codigo);
        let pastas = [pasta.to_str().unwrap().to_owned()];
        runs_por(&script, &pastas, &[], &VezDeDatar::default())
            .await
            .unwrap_err()
    }

    #[tokio::test]
    async fn runs_json_ruim() {
        let erro = erro_de("print('x')").await;
        assert!(matches!(erro, ErroScript::Json(_)), "{erro:?}");
    }

    #[tokio::test]
    async fn runs_que_falha() {
        let erro = erro_de("import sys; sys.exit('linha 1\\nnão deu\\n')").await;
        let ErroScript::Saida { codigo: 1, stderr } = &erro else {
            panic!("{erro:?}");
        };
        assert_eq!(stderr, "linha 1\nnão deu");
        // Na tela, só a última linha: o resto de um erro do Python é o caminho até ele.
        let texto = erro.to_string();
        assert!(texto.ends_with("(código 1): não deu"), "{texto}");
    }

    #[tokio::test]
    async fn pausas_de_cada_modelo() {
        let pasta = Pasta::nova();
        let claude = json!({"claude": {"on": true, "5 horas": 80, "semana": 80}});
        let codigo = format!("import sys; print(r'{claude}' if sys.argv[1:] == ['pausas'] else 1)");
        let lidas = pausas_por(&falso(&pasta, &codigo)).await.unwrap();
        assert_eq!(lidas, claude);
        for torto in ["[]", r#"{"claude": 80}"#, "null"] {
            let script = falso(&pasta, &format!("print('{torto}')"));
            let erro = pausas_por(&script).await.unwrap_err();
            assert!(matches!(erro, ErroScript::Json(_)), "{torto}: {erro:?}");
        }
    }

    #[tokio::test]
    async fn script_ausente() {
        let pasta = Pasta::nova();
        let pastas = [pasta.to_str().unwrap().to_owned()];
        let erro = runs_por(&pasta.join("nada.py"), &pastas, &[], &VezDeDatar::default()).await;
        assert!(matches!(erro, Err(ErroScript::NaoEncontrado)), "{erro:?}");
    }

    const DEMORA: &str = "import sys, time
open(sys.argv[0] + '.rodou', 'w').close()
time.sleep(3)
open(sys.argv[0] + '.terminou', 'w').close()";

    /// Com o relógio do tokio parado, o tempo passa na hora; o processo é de verdade. Falha se a
    /// `leitura` acaba antes ou depois de `limite` segundos.
    async fn para_em(
        limite: u64,
        script: &Path,
        leitura: impl Future<Output = Result<Value, ErroScript>>,
    ) {
        let espera = async {
            tokio::task::yield_now().await;
            while !rodou(script) {
                std::thread::sleep(Duration::from_millis(10));
            }
            tokio::time::advance(Duration::from_secs(limite - 1)).await;
            tokio::time::advance(Duration::from_secs(2)).await;
        };
        let inicio = tokio::time::Instant::now();
        let leitura = async { (leitura.await, inicio.elapsed().as_secs()) };
        let ((fim, passou), ()) = tokio::join!(leitura, espera);
        assert!(matches!(fim, Err(ErroScript::Tempo)), "{fim:?}");
        assert_eq!(passou, limite + 1);
    }

    #[tokio::test(start_paused = true)]
    async fn runs_demora() {
        let pasta = Pasta::nova();
        let script = falso(&pasta, DEMORA);
        let pastas = [pasta.to_str().unwrap().to_owned()];
        para_em(
            20,
            &script,
            runs_por(&script, &pastas, &[], &VezDeDatar::default()),
        )
        .await;
        std::thread::sleep(Duration::from_secs(4));
        let terminou = script.with_extension("py.terminou");
        assert!(!terminou.exists(), "seguiu vivo");
    }

    #[tokio::test(start_paused = true)]
    async fn uso_tem_limite_proprio() {
        let pasta = Pasta::nova();
        let script = falso(&pasta, DEMORA);
        para_em(120, &script, uso_por(&script)).await;
        fs::remove_file(script.with_extension("py.rodou")).unwrap();
        para_em(20, &script, pendentes_por(&script)).await;
    }

    #[test]
    fn escolha_da_tela() {
        let casos = [
            ("continuar", Some(Escolha::Continuar)),
            ("proximo", Some(Escolha::Proximo)),
            ("esperar", Some(Escolha::Esperar)),
            ("usar:codex-dev", Some(Escolha::Usar("codex-dev".into()))),
            ("usar", None),
            ("Continuar", None),
            ("", None),
        ];
        for (texto, escolha) in casos {
            assert_eq!(Escolha::ler(texto), escolha, "{texto}");
        }
    }

    /// Um `herdr-uso` com um pedido do `t1`, feito em 800 e sem escolha. O que ele recebe para gravar fica no
    /// `.gravou`; `escolher` é o que ele faz com isso.
    fn uso_falso(pasta: &Pasta, pedido: &str, escolher: &str) -> PathBuf {
        let codigo = format!(
            "import json, os, sys, time
if sys.argv[1:] == ['pendentes']:
    print('{pedido}')
    sys.exit()
open(sys.argv[0] + '.gravou', 'a').write(' '.join(sys.argv[1:]) + ';')
{escolher}"
        );
        falso(pasta, &codigo)
    }
    const PEDIDO: &str =
        r#"[{"terminal": "outro", "em": 1}, {"terminal": "t1", "em": 800, "escolha": null}]"#;

    fn gravou(script: &Path) -> String {
        fs::read_to_string(script.with_extension("py.gravou")).unwrap_or_default()
    }

    #[tokio::test]
    async fn escolher_passa_o_pedido() {
        let casos = [
            (Escolha::Continuar, "continuar"),
            (Escolha::Proximo, "proximo"),
            (Escolha::Esperar, "esperar"),
            (Escolha::Usar("codex-dev".into()), "usar codex-dev"),
        ];
        for (escolha, args) in casos {
            let pasta = Pasta::nova();
            let script = uso_falso(&pasta, PEDIDO, "");
            let fim = escolher_por(&script, "t1", 800.0, escolha).await;
            assert_eq!(
                fim,
                Resposta {
                    enviado: true,
                    incerto: false,
                    motivo: None
                }
            );
            assert_eq!(gravou(&script), format!("escolher t1 {args};"));
        }
    }

    /// Nada foi escrito, e a pessoa pode tentar de novo.
    fn recusou(fim: &Resposta, script: &Path) {
        assert!(
            !fim.enviado && !fim.incerto && fim.motivo.is_some(),
            "{fim:?}"
        );
        assert_eq!(gravou(script), "");
    }

    #[tokio::test]
    async fn escolher_so_para_o_pedido_que_a_pessoa_viu() {
        let trocados = [
            "[]",
            // Outro pedido do mesmo terminal.
            r#"[{"terminal": "t1", "em": 900, "escolha": null}]"#,
            // Já respondido no painel.
            r#"[{"terminal": "t1", "em": 800, "escolha": "esperar"}]"#,
            r#"[{"terminal": "outro", "em": 800, "escolha": null}]"#,
            r#"[{"terminal": "t1"}, null, 3]"#,
            "null",
        ];
        for pedido in trocados {
            let pasta = Pasta::nova();
            let script = uso_falso(&pasta, pedido, "");
            let fim = escolher_por(&script, "t1", 800.0, Escolha::Continuar).await;
            recusou(&fim, &script);
            let motivo = fim.motivo.unwrap();
            assert_eq!(motivo, "O pedido mudou. Confira a lista.", "{pedido}");
        }
        // Sem conseguir conferir, também não escreve.
        let pasta = Pasta::nova();
        let script = uso_falso(&pasta, "quebrado", "");
        let fim = escolher_por(&script, "t1", 800.0, Escolha::Continuar).await;
        recusou(&fim, &script);
    }

    /// Depois de começar, ele pode ter escrito antes de falhar.
    #[tokio::test]
    async fn escolher_que_falha_no_meio_fica_incerto() {
        let pasta = Pasta::nova();
        let script = uso_falso(&pasta, PEDIDO, "sys.exit('disco cheio')");
        let fim = escolher_por(&script, "t1", 800.0, Escolha::Continuar).await;
        assert!(!fim.enviado && fim.incerto, "{fim:?}");
        let motivo = fim.motivo.unwrap();
        assert!(motivo.contains("disco cheio"), "{motivo}");
    }

    #[test]
    fn escolher_que_nem_comecou_nao_escreveu() {
        for erro in [
            ErroScript::NaoEncontrado,
            ErroScript::NaoAbriu("não".into()),
        ] {
            assert!(desfecho(Err(erro)).is_err());
        }
        // No estouro, já podia ter escrito.
        assert!(desfecho(Err(ErroScript::Tempo)).unwrap().incerto);
    }

    #[tokio::test]
    async fn escolher_template_invalido() {
        let pasta = Pasta::nova();
        let script = uso_falso(&pasta, PEDIDO, "");
        let usar = |t: &str| Escolha::Usar(t.into());
        let longo = "a".repeat(62);
        for t in ["../x", "", "-x", "Codex", "a_b", "a\n", &longo] {
            recusou(&escolher_por(&script, "t1", 800.0, usar(t)).await, &script);
        }
        let fim = escolher_por(&script, "t1", 800.0, usar(&longo[..61])).await;
        assert!(fim.enviado, "{fim:?}");
    }

    #[tokio::test]
    async fn escolher_terminal_invalido() {
        let longo = "a".repeat(122);
        for t in ["../x", "", ".x", "a/b", "a\\b", "C:x", "não", "a\n", &longo] {
            // Mesmo que a lista tenha um com esse nome.
            let pasta = Pasta::nova();
            let pedido = json!([{ "terminal": t, "em": 800 }]).to_string();
            let script = uso_falso(&pasta, &pedido.replace('\\', "\\\\"), "");
            recusou(
                &escolher_por(&script, t, 800.0, Escolha::Esperar).await,
                &script,
            );
        }
        let pasta = Pasta::nova();
        let pedido = json!([{ "terminal": &longo[..121], "em": 800 }]).to_string();
        let script = uso_falso(&pasta, &pedido, "");
        let fim = escolher_por(&script, &longo[..121], 800.0, Escolha::Esperar).await;
        assert!(fim.enviado, "{fim:?}");
    }

    /// Só os pedidos de leitura.
    #[tokio::test]
    #[ignore = "usa os scripts de verdade"]
    async fn scripts_reais() {
        let pastas = [env!("CARGO_MANIFEST_DIR").to_owned()];
        for pastas in [&pastas[..], &[]] {
            let lido = runs_por(&herdr_runs(), pastas, &[], &VezDeDatar::default())
                .await
                .unwrap();
            assert!(lido["runs"].is_array());
        }
        assert!(uso_por(&herdr_uso()).await.unwrap().is_array());
        assert!(pendentes_por(&herdr_uso()).await.unwrap().is_array());
        let modelos = modelos().await.unwrap();
        assert!(modelos[0]["template"].is_string(), "{modelos}");
    }
}
