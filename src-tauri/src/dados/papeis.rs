//! Os papéis do time de cada líder, com as mesmas regras do `herdr-role --list`, menos duas. A área é a do
//! tipo do líder: se o `team.md` da pasta diz outra, os papéis dela são de outro time. E o que vem de fora tem
//! limite: o tamanho dos nomes, quantos arquivos por pasta e até onde um `gitdir` leva.

use std::collections::{BTreeMap, HashMap};
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::sync::watch;
use tokio::time::{Instant, timeout_at};

pub(super) const LIMITE: Duration = Duration::from_secs(5);
/// De cada arquivo só interessa o cabeçalho.
const LIMITE_ARQUIVO: u64 = 8 * 1024;
/// Quantos papéis por pasta.
const LIMITE_PAPEIS: usize = 100;
/// Quantas letras num nome de papel ou de etapa.
const LIMITE_NOME: usize = 60;

#[derive(Deserialize)]
pub struct TimePedido {
    pasta: String,
    /// "cto", "cmo" ou "lider".
    tipo: String,
}

#[derive(Serialize)]
pub struct PapeisLidos {
    /// Na ordem dos pedidos.
    times: Vec<PapeisDoTime>,
    /// A pasta do projeto de cada uma das `pastas`. Falta a que não respondeu.
    principais: HashMap<String, String>,
    erro_globais: Option<String>,
}

#[derive(Serialize)]
pub struct PapeisDoTime {
    pasta: String,
    tipo: String,
    /// Em ordem de nome de arquivo, os do projeto primeiro.
    papeis: Vec<PapelDoTime>,
    /// A ordem das etapas de uma frente livre.
    fases: Option<Vec<String>>,
    erro: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct PapelDoTime {
    role: String,
    label: String,
    phase: String,
    /// Os modelos, na ordem em que o Herdr tenta. `None` sem a linha `chain:`, ou com ela vazia.
    fila: Option<Vec<String>>,
    /// De todos os projetos, e não só do time.
    comum: bool,
}

#[derive(Clone)]
struct Arquivo {
    papel: PapelDoTime,
    marketing: bool,
}

/// O que há na pasta de um time, seja qual for o líder.
#[derive(Clone)]
struct DaPasta {
    tipo: &'static str,
    papeis: Vec<Arquivo>,
    fases: Option<Vec<String>>,
}

type Lido<T> = Result<T, String>;

static TIMES: Leituras<Lido<DaPasta>> = Leituras::novas();
static PRINCIPAIS: Leituras<String> = Leituras::novas();
static GLOBAIS: Leituras<Lido<Vec<Arquivo>>> = Leituras::novas();

/// O prazo de uma leitura e onde ela chega.
type EmCurso<T> = (Instant, watch::Receiver<Option<T>>);

/// As leituras em curso, uma por pasta, cada uma na sua thread. Um disco de rede que caiu pode prender a
/// dele para sempre: enquanto ela não voltar, quem pede a mesma pasta fica com ela, e não prende outra.
struct Leituras<T>(Mutex<BTreeMap<String, EmCurso<T>>>);

impl<T: Clone + Send + Sync + 'static> Leituras<T> {
    const fn novas() -> Leituras<T> {
        Leituras(Mutex::new(BTreeMap::new()))
    }

    /// Começa antes do primeiro `await`: as pedidas juntas correm juntas. `None` se o prazo passou.
    fn comecar<L: FnOnce(&Path) -> T + Send + 'static>(
        &self,
        pasta: &str,
        ler: L,
    ) -> impl Future<Output = Option<T>> + use<T, L> {
        let nova = || {
            let (tx, rx) = watch::channel(None);
            let pasta = PathBuf::from(pasta);
            tauri::async_runtime::spawn_blocking(move || tx.send(Some(ler(&pasta))).is_ok());
            (Instant::now() + LIMITE, rx)
        };
        let mut em_curso = self.0.lock().unwrap();
        em_curso.retain(|_, (_, rx)| !rx.is_closed() && rx.borrow().is_none());
        let (prazo, mut rx) = em_curso.entry(pasta.into()).or_insert_with(nova).clone();
        async move {
            let chegou = timeout_at(prazo, rx.wait_for(Option::is_some)).await;
            chegou.ok()?.ok()?.clone()
        }
    }
}

pub async fn ler(
    times: Vec<TimePedido>,
    pastas: Vec<String>,
    globais: Vec<PathBuf>,
) -> PapeisLidos {
    ler_com(times, pastas, globais, existe).await
}

async fn ler_com(
    times: Vec<TimePedido>,
    pastas: Vec<String>,
    globais: Vec<PathBuf>,
    existe: impl Fn(&Path) -> bool + Clone + Send + 'static,
) -> PapeisLidos {
    let primeira = globais[0].to_string_lossy().into_owned();
    let dos_globais = GLOBAIS.comecar(&primeira, move |_| ler_globais(&globais));
    let das_pastas = times.into_iter().map(|t| {
        let existe = existe.clone();
        let leitura = TIMES.comecar(&t.pasta, move |p| ler_pasta(p, existe));
        (t, leitura)
    });
    let das_pastas: Vec<_> = das_pastas.collect();
    let dos_projetos = pastas.into_iter().map(|pasta| {
        let existe = existe.clone();
        let leitura = PRINCIPAIS.comecar(&pasta, move |p| {
            let projeto = match existe(p) {
                true => pasta_do_projeto(p),
                false => p.to_owned(),
            };
            projeto.to_string_lossy().into_owned()
        });
        (pasta, leitura)
    });
    let dos_projetos: Vec<_> = dos_projetos.collect();

    let presos = || Err("O disco desses papéis não respondeu.".into());
    let (globais, erro_globais) = match dos_globais.await.unwrap_or_else(presos) {
        Ok(globais) => (globais, None),
        Err(erro) => (Vec::new(), Some(erro)),
    };
    let mut times = Vec::new();
    for (pedido, leitura) in das_pastas {
        let preso = || Err("O disco deste time não respondeu.".into());
        let lido = leitura.await.unwrap_or_else(preso);
        times.push(montar(pedido, lido, &globais));
    }
    let mut principais = HashMap::new();
    for (pasta, leitura) in dos_projetos {
        if let Some(projeto) = leitura.await {
            principais.insert(pasta, projeto);
        }
    }
    PapeisLidos {
        times,
        principais,
        erro_globais,
    }
}

fn montar(pedido: TimePedido, lido: Lido<DaPasta>, globais: &[Arquivo]) -> PapeisDoTime {
    let TimePedido { pasta, tipo } = pedido;
    let (mut papeis, mut fases, mut erro) = (Vec::new(), None, None);
    match lido {
        Ok(da_pasta) => {
            if da_pasta.tipo == tipo {
                papeis.extend(da_pasta.papeis.iter().map(|a| a.papel.clone()));
                fases = da_pasta.fases;
            }
            for global in globais {
                let da_area = match &*tipo {
                    "cto" => !global.marketing,
                    "cmo" => global.marketing,
                    _ => false,
                };
                if da_area && papeis.iter().all(|p| p.role != global.papel.role) {
                    let mut papel = global.papel.clone();
                    // Mesmo que a pasta seja de outro time, é o arquivo dela que o Herdr abre.
                    let mut da_pasta = da_pasta.papeis.iter().map(|a| &a.papel);
                    if let Some(xara) = da_pasta.find(|p| p.role.eq_ignore_ascii_case(&papel.role))
                    {
                        (papel.fila, papel.comum) = (xara.fila.clone(), false);
                    }
                    papeis.push(papel);
                }
            }
        }
        Err(e) => erro = Some(e),
    }
    PapeisDoTime {
        pasta,
        tipo,
        papeis,
        fases,
        erro,
    }
}

/// Onde o `herdr-role` procura os papéis globais: vale a primeira que existe.
pub fn pastas_dos_globais(var: impl Fn(&str) -> Option<OsString>) -> Vec<PathBuf> {
    let outra = var("HERDR_ROLES").filter(|r| !r.is_empty());
    let padrao = PathBuf::from(var("APPDATA").unwrap_or_default()).join("herdr-core/roles");
    outra
        .map(PathBuf::from)
        .into_iter()
        .chain([padrao])
        .collect()
}

/// Das `pastas_dos_globais`, a que vale.
pub(super) fn a_dos_globais(pastas: &[PathBuf]) -> &Path {
    pastas.iter().find(|p| p.is_dir()).unwrap_or(&pastas[0])
}

pub(super) fn existe(pasta: &Path) -> bool {
    pasta.is_absolute() && pasta.is_dir()
}

fn ler_globais(pastas: &[PathBuf]) -> Lido<Vec<Arquivo>> {
    listar(a_dos_globais(pastas), true).map_err(|e| match e.kind() {
        ErrorKind::NotFound => "Não achei a pasta desses papéis no Herdr.".into(),
        _ => format!("O Windows não deixou ler a pasta desses papéis: {e}."),
    })
}

fn ler_pasta(pasta: &Path, existe: impl Fn(&Path) -> bool) -> Lido<DaPasta> {
    if !existe(pasta) {
        return Err("Não achei a pasta deste time.".into());
    }
    let falhou = |e| format!("Não deu para ler os papéis deste time: {e}.");
    let herdr = pasta_do_projeto(pasta).join(".herdr");
    let team = ou_vazio(ler_comeco(&herdr.join("team.md"))).map_err(falhou)?;
    let tipo = tipo_do_time(&team);
    let fases = campo(&team, "fases").filter(|_| tipo == "lider");
    let fases = fases.map(|f| {
        let fases = sem_aspas(f).split(',').map(str::trim);
        fases.filter(|f| !f.is_empty()).map(cortar).collect()
    });
    Ok(DaPasta {
        tipo,
        papeis: ou_vazio(listar(&herdr.join("roles"), false)).map_err(falhou)?,
        fases,
    })
}

/// O que não existe vale como vazio; o que não deu para ler continua um erro.
pub(super) fn ou_vazio<T: Default>(lido: io::Result<T>) -> io::Result<T> {
    match lido {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(T::default()),
        lido => lido,
    }
}

/// A que tem o `team.md`; senão a raiz do repositório, e numa worktree a da pasta principal.
pub(super) fn pasta_do_projeto(pasta: &Path) -> PathBuf {
    if pasta.join(".herdr/team.md").is_file() {
        return pasta.to_owned();
    }
    let raiz = pasta.ancestors().find(|p| p.join(".git").exists());
    let projeto = raiz.and_then(|raiz| {
        let git = raiz.join(".git");
        if git.is_dir() {
            return Some(raiz.to_owned());
        }
        principal_da_worktree(raiz, &ler_comeco(&git).ok()?).filter(|p| p.is_dir())
    });
    projeto.unwrap_or_else(|| pasta.to_owned())
}

/// Sem ir ao disco: um repositório baixado pode apontar para outro computador, e só a tentativa já entregaria a
/// ele a senha embaralhada do Windows.
fn principal_da_worktree(raiz: &Path, git: &str) -> Option<PathBuf> {
    let git = git.replace('\\', "/");
    let gitdir = git.strip_prefix("gitdir:")?.trim();
    let (principal, _) = gitdir.split_once("/.git/worktrees/")?;
    // O caminho pode ser relativo à worktree.
    let principal = std::path::absolute(raiz.join(principal)).ok()?;
    alcance(raiz, &principal).then_some(principal)
}

/// Neste computador, ou na mesma pasta de rede da raiz.
fn alcance(raiz: &Path, principal: &Path) -> bool {
    use std::path::{Component, Prefix, Prefix::*};
    fn prefixo(p: &Path) -> Option<Prefix<'_>> {
        match p.components().next() {
            Some(Component::Prefix(p)) => Some(p.kind()),
            _ => None,
        }
    }
    match (prefixo(principal), prefixo(raiz)) {
        (None | Some(Disk(_) | VerbatimDisk(_)), _) => true,
        (
            Some(UNC(servidor, pasta) | VerbatimUNC(servidor, pasta)),
            Some(UNC(s, p) | VerbatimUNC(s, p)),
        ) => servidor.eq_ignore_ascii_case(s) && pasta.eq_ignore_ascii_case(p),
        _ => false,
    }
}

/// O tipo do líder a que o `team.md` pertence. Vazio, é o de quem não tem um.
fn tipo_do_time(team: &str) -> &'static str {
    let valor = |nome| campo(team, nome).map(sem_aspas).filter(|v| !v.is_empty());
    let area = valor("area").unwrap_or("dev").to_lowercase();
    match (valor("frente"), &*area) {
        (None, "dev") => "cto",
        (None, "marketing") => "cmo",
        _ => "lider",
    }
}

/// O nome de cada papel de uma pasta, sem o `.md`, em ordem de nome de arquivo.
pub(super) fn nomes_dos_papeis(pasta: &Path) -> io::Result<impl Iterator<Item = String>> {
    let mut nomes = Vec::new();
    for arquivo in fs::read_dir(pasta)? {
        nomes.push(arquivo?.file_name().to_string_lossy().into_owned());
    }
    nomes.sort();
    Ok(nomes.into_iter().filter_map(|nome| {
        let role = nome.strip_suffix(".md")?;
        let fora = nome.starts_with('.') || nome.starts_with("workflows");
        (!fora && pasta.join(&nome).is_file()).then(|| role.to_owned())
    }))
}

/// Os papéis de uma pasta, em ordem de nome de arquivo.
fn listar(pasta: &Path, comum: bool) -> io::Result<Vec<Arquivo>> {
    let papeis = nomes_dos_papeis(pasta)?.map(|role| {
        // Um arquivo estragado ainda é um papel: fica com o nome dele.
        let texto = ler_comeco(&pasta.join(format!("{role}.md"))).unwrap_or_default();
        let papel = PapelDoTime {
            label: cortar(campo(&texto, "label").unwrap_or(&com_maiuscula(&role))),
            phase: cortar(campo(&texto, "phase").unwrap_or("Outros")),
            fila: fila(&texto),
            comum,
            role,
        };
        let marketing = campo(&texto, "area") == Some("marketing");
        Arquivo { papel, marketing }
    });
    Ok(papeis.take(LIMITE_PAPEIS).collect())
}

pub(super) fn fila(texto: &str) -> Option<Vec<String>> {
    let modelos = campo(texto, "chain")?.split_ascii_whitespace();
    Some(modelos.map(Into::into).collect())
}

fn cortar(nome: &str) -> String {
    nome.chars().take(LIMITE_NOME).collect()
}

fn ler_comeco(caminho: &Path) -> io::Result<String> {
    let mut bytes = Vec::new();
    let mut comeco = File::open(caminho)?.take(LIMITE_ARQUIVO);
    comeco.read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Um campo do cabeçalho, que só vale começando na primeira linha. `None` se falta ou está vazio.
fn campo<'a>(texto: &'a str, nome: &str) -> Option<&'a str> {
    let mut linhas = texto.trim_start_matches('\u{feff}').lines();
    if linhas.next() != Some("---") {
        return None;
    }
    let mut cabecalho = linhas.take_while(|l| *l != "---");
    let valor = cabecalho.find_map(|l| l.strip_prefix(nome)?.strip_prefix(':'))?;
    Some(valor.trim()).filter(|v| !v.is_empty())
}

fn sem_aspas(valor: &str) -> &str {
    let mut aspas = ['"', '\''].into_iter();
    let dentro = aspas.find_map(|a| valor.strip_prefix(a)?.strip_suffix(a));
    dentro.unwrap_or(valor)
}

/// Como o `capitalize` do Python, que dá o nome no `herdr-runs`.
fn com_maiuscula(nome: &str) -> String {
    let mut letras = nome.chars();
    let primeira = letras.next().into_iter().flat_map(char::to_uppercase);
    primeira.collect::<String>() + &letras.as_str().to_lowercase()
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
    use std::sync::{Arc, mpsc};

    use tokio::time::{sleep, timeout};

    use super::*;
    use crate::dados::fila::{Mudanca, mudar};
    use crate::dados::teste::{Pasta, gravar};
    use crate::processo::comando;

    fn papel(rotulo: &str, etapa: &str, resto: &str) -> String {
        format!("---\nlabel: {rotulo}\nphase: {etapa}\n{resto}---\nFaça.\n")
    }

    /// Os papéis globais, em `globais`: dois de desenvolvimento, um de marketing e o que não é papel.
    fn com_globais() -> Pasta {
        let raiz = Pasta::nova();
        let globais = raiz.join("globais");
        gravar(globais.join("back.md"), papel("Back", "Construção", ""));
        gravar(globais.join("qa.md"), papel("QA", "Revisão", ""));
        let redator = papel("Redator", "Criação", "area: marketing\n");
        gravar(globais.join("redator.md"), redator);
        gravar(globais.join("workflows.md"), "# Workflows");
        gravar(globais.join("workflows-marketing.md"), "# Workflows");
        gravar(globais.join("leia.txt"), "x");
        raiz
    }

    fn texto(pasta: &Path) -> String {
        pasta.to_str().unwrap().to_owned()
    }

    fn pedido(pasta: &Path, tipo: &str) -> TimePedido {
        TimePedido {
            pasta: texto(pasta),
            tipo: tipo.into(),
        }
    }

    fn nomes(time: &PapeisDoTime) -> Vec<&str> {
        assert_eq!(time.erro, None, "{}", time.pasta);
        time.papeis.iter().map(|p| &*p.role).collect()
    }

    async fn ler_time(raiz: &Path, pasta: &Path, tipo: &str) -> PapeisDoTime {
        let lidos = ler(
            vec![pedido(pasta, tipo)],
            vec![],
            vec![raiz.join("globais")],
        )
        .await;
        assert_eq!(lidos.erro_globais, None);
        lidos.times.into_iter().next().unwrap()
    }

    #[tokio::test]
    async fn cada_lider_tem_os_papeis_da_area_dele() {
        let raiz = com_globais();
        let (loja, marca, vendas) = (raiz.join("loja"), raiz.join("marca"), raiz.join("vendas"));
        gravar(loja.join(".herdr/team.md"), "---\narea: dev\n---\n");
        gravar(marca.join(".herdr/team.md"), "---\narea: marketing\n---\n");
        let frente = "---\nfrente: \"Vendas: B2B\"\nfases: \"Prospecção, Proposta,\"\n---\n";
        gravar(vendas.join(".herdr/team.md"), frente);
        let prospector = papel("Prospector", "Prospecção", "");
        gravar(vendas.join(".herdr/roles/prospector.md"), prospector);

        let pedidos = vec![
            pedido(&loja, "cto"),
            pedido(&marca, "cmo"),
            pedido(&vendas, "lider"),
        ];
        let lidos = ler(pedidos, vec![], vec![raiz.join("globais")]).await;
        assert_eq!(lidos.erro_globais, None);
        let [cto, cmo, lider] = &lidos.times[..] else {
            panic!("são três times");
        };
        assert_eq!((&*cto.pasta, &*cto.tipo), (&*texto(&loja), "cto"));
        assert_eq!(nomes(cto), ["back", "qa"]);
        assert_eq!(nomes(cmo), ["redator"]);
        assert_eq!(nomes(lider), ["prospector"]);
        assert_eq!(
            (&cto.fases, &cmo.fases, &lider.fases),
            (
                &None,
                &None,
                &Some(vec!["Prospecção".into(), "Proposta".into()])
            )
        );
    }

    #[test]
    fn o_tipo_do_time() {
        for (team, tipo) in [
            ("", "cto"),
            ("---\narea:\n---", "cto"),
            ("---\narea: dev\n---", "cto"),
            ("---\narea: marketing\n---", "cmo"),
            ("---\narea: Marketing\n---", "cmo"),
            ("---\narea: \"DEV\"\n---", "cto"),
            ("---\nfrente: \"\"\narea: \"\"\n---", "cto"),
            ("---\narea: vendas\n---", "lider"),
            ("---\nfrente: Marketing\narea: marketing\n---", "lider"),
            ("\u{feff}---\r\narea: marketing\r\n---\r\n", "cmo"),
            ("# Marca\narea: marketing\n", "cto"),
            ("\n---\narea: marketing\n---\n", "cto"),
            ("---\nlabel: x\n---\narea: marketing\n", "cto"),
            ("---\r\nlabel: x\r\n---\r\narea: marketing\r\n", "cto"),
        ] {
            assert_eq!(tipo_do_time(team), tipo, "{team:?}");
        }
    }

    #[tokio::test]
    async fn o_papel_do_projeto_substitui_o_global() {
        let raiz = com_globais();
        let loja = raiz.join("loja");
        let papeis = loja.join(".herdr/roles");
        gravar(papeis.join("back.md"), papel("Servidor", "Construção", ""));
        gravar(papeis.join("vitrine.md"), papel("Vitrine", "Design", ""));
        gravar(papeis.join("workflows-loja.md"), "# Workflows");
        let time = ler_time(&raiz, &loja, "cto").await;
        // Os do projeto primeiro.
        assert_eq!(nomes(&time), ["back", "vitrine", "qa"]);
        assert_eq!(time.papeis[0].label, "Servidor");
    }

    #[tokio::test]
    async fn os_papeis_da_pasta_de_outro_time_ficam_de_fora() {
        let raiz = com_globais();
        let loja = raiz.join("loja");
        let marketing = loja.join("marketing");
        fs::create_dir_all(loja.join(".git")).unwrap();
        fs::create_dir(&marketing).unwrap();
        gravar(loja.join(".herdr/team.md"), "---\narea: dev\n---\n");
        let vitrine = papel("Vitrine", "Design", "");
        gravar(loja.join(".herdr/roles/vitrine.md"), vitrine);
        let cmo = ler_time(&raiz, &marketing, "cmo").await;
        assert_eq!(nomes(&cmo), ["redator"]);
        let lider = ler_time(&raiz, &marketing, "lider").await;
        assert_eq!((nomes(&lider), &lider.fases), (vec![], &None));
        // Com o team.md dela, valem os dela.
        let team = "---\narea: marketing\n---\n";
        gravar(marketing.join(".herdr/team.md"), team);
        let video = papel("Vídeo", "Criação", "");
        gravar(marketing.join(".herdr/roles/video.md"), video);
        let cmo = ler_time(&raiz, &marketing, "cmo").await;
        assert_eq!(nomes(&cmo), ["video", "redator"]);
    }

    /// O papel, a fila dele e se é comum.
    fn filas(time: &PapeisDoTime) -> Vec<(&str, Option<String>, bool)> {
        let papeis = time.papeis.iter();
        papeis
            .map(|p| (&*p.role, p.fila.as_ref().map(|f| f.join(" ")), p.comum))
            .collect()
    }

    #[tokio::test]
    async fn cada_papel_traz_a_fila_e_o_alcance() {
        let raiz = Pasta::nova();
        let (globais, loja) = (raiz.join("globais"), raiz.join("loja"));
        for (nome, resto) in [
            ("back", "chain: claude-dev\n"),
            ("front", "chain:  codex-dev   claude-dev \nmodels: x=y\n"),
            ("po", ""),
            ("qa", "chain: \n"),
        ] {
            let texto = papel(nome, "Outros", resto) + "chain: do-corpo\n";
            gravar(globais.join(format!("{nome}.md")), texto);
        }
        let front = "\u{feff}---\r\nchain: qwen-dev codex-dev\r\n---\r\n";
        gravar(loja.join(".herdr/roles/front.md"), front);
        let time = ler_time(&raiz, &loja, "cto").await;
        assert_eq!(
            filas(&time),
            [
                ("front", Some("qwen-dev codex-dev".into()), false),
                ("back", Some("claude-dev".into()), true),
                ("po", None, true),
                ("qa", None, true),
            ]
        );
    }

    #[tokio::test]
    async fn a_fila_e_a_do_arquivo_que_o_herdr_abre() {
        let raiz = com_globais();
        let loja = raiz.join("loja");
        let marketing = loja.join("marketing");
        fs::create_dir_all(loja.join(".git")).unwrap();
        fs::create_dir(&marketing).unwrap();
        // O NTFS não separa maiúsculas, e o Herdr também acha este.
        let redator = papel("Da loja", "Design", "chain: qwen-dev\n");
        gravar(loja.join(".herdr/roles/Redator.md"), redator);
        let cmo = ler_time(&raiz, &marketing, "cmo").await;
        assert_eq!(filas(&cmo), [("redator", Some("qwen-dev".into()), false)]);
        // O nome e a etapa continuam os do time dele.
        assert_eq!(
            (&*cmo.papeis[0].label, &*cmo.papeis[0].phase),
            ("Redator", "Criação")
        );
    }

    #[tokio::test]
    async fn a_worktree_e_da_pasta_principal() {
        let raiz = com_globais();
        let (loja, solta) = (raiz.join("Padaria Ção"), raiz.join("solta"));
        let sub = loja.join("src/telas");
        fs::create_dir_all(loja.join(".git")).unwrap();
        fs::create_dir_all(&sub).unwrap();
        fs::create_dir(&solta).unwrap();
        let vitrine = papel("Vitrine", "Design", "");
        gravar(loja.join(".herdr/roles/vitrine.md"), vitrine);
        let (wt, relativa) = (raiz.join("wt/loja-1"), raiz.join("wt/loja-2"));
        let git = format!("gitdir: {}/.git/worktrees/loja-1\n", loja.display());
        gravar(wt.join(".git"), git.replace('\\', "/"));
        // Como o git grava com `worktree.useRelativePaths`.
        let git = "gitdir: ../../Padaria Ção/.git/worktrees/loja-2\n";
        gravar(relativa.join(".git"), git);
        let modulo = loja.join("modulo");
        gravar(modulo.join(".git"), "gitdir: ../.git/modules/modulo\n");

        let time = ler_time(&raiz, &wt, "cto").await;
        assert_eq!(nomes(&time), ["vitrine", "back", "qa"]);

        // A pasta principal foi apagada, e a worktree ficou.
        let orfa = raiz.join("wt/orfa");
        gravar(
            orfa.join(".git"),
            "gitdir: ../../apagada/.git/worktrees/orfa\n",
        );
        let dela = papel("Dela", "Design", "");
        gravar(orfa.join(".herdr/roles/dela.md"), dela);
        let time = ler_time(&raiz, &orfa, "cto").await;
        assert_eq!(nomes(&time), ["dela", "back", "qa"]);

        let sumiu = loja.join("sumiu");
        let pastas = [&loja, &sub, &wt, &relativa, &modulo, &solta, &orfa, &sumiu];
        let pastas = pastas.map(|p| texto(p));
        let pastas = [&pastas[..], &["--archive".into(), ".".into()]].concat();
        let lidos = ler(vec![], pastas.clone(), vec![raiz.join("globais")]).await;
        for (i, pasta) in pastas.iter().enumerate() {
            let espera = if i < 4 { &pastas[0] } else { pasta };
            assert_eq!(&lidos.principais[pasta], espera);
        }
        assert_eq!(lidos.principais.len(), pastas.len());
    }

    #[test]
    fn o_gitdir_em_outro_computador_nao_vale() {
        let gitdir = |raiz: &str, git: &str| {
            let git = format!("gitdir: {git}/.git/worktrees/w\n");
            principal_da_worktree(Path::new(raiz), &git)
        };
        for (raiz, git) in [
            (r"C:\wt", "//outro/pasta/loja"),
            (r"C:\wt", r"\\outro\pasta\loja"),
            (r"C:\wt", "//?/UNC/outro/pasta/loja"),
            (r"C:\wt", "//./UNC/outro/pasta/loja"),
            (r"\\meu\pasta\wt", "//outro/pasta/loja"),
            (r"\\meu\pasta\wt", "//meu/outra/loja"),
        ] {
            assert_eq!(gitdir(raiz, git), None, "{raiz} {git}");
        }
        for (raiz, git, espera) in [
            (r"C:\wt", "D:/loja", r"D:\loja"),
            (r"C:\wt", "../loja", r"C:\loja"),
            (r"\\meu\pasta\wt", "//MEU/Pasta/loja", r"\\MEU\Pasta\loja"),
            (r"\\meu\pasta\wt", "../loja", r"\\meu\pasta\loja"),
            (
                r"\\?\UNC\meu\pasta\wt",
                "//meu/pasta/loja",
                r"\\meu\pasta\loja",
            ),
        ] {
            assert_eq!(gitdir(raiz, git), Some(espera.into()), "{raiz} {git}");
        }
    }

    #[tokio::test]
    async fn nomes_e_arquivos_tem_limite() {
        let raiz = com_globais();
        let loja = raiz.join("loja");
        let papeis = loja.join(".herdr/roles");
        let (longo, cortado) = ("ç".repeat(61), "ç".repeat(60));
        gravar(papeis.join("000.md"), papel(&longo, &longo, ""));
        gravar(papeis.join(format!("001{longo}.md")), "");
        for i in 2..=100 {
            gravar(papeis.join(format!("{i:03}.md")), "");
        }
        // O que não é papel não conta.
        gravar(papeis.join("000.txt"), "");
        let time = ler_time(&raiz, &loja, "cto").await;
        assert_eq!(
            (&time.papeis[0].label, &time.papeis[0].phase),
            (&cortado, &cortado)
        );
        assert_eq!(time.papeis[1].label.chars().count(), 60);
        // Cem da pasta, e os dois globais.
        assert_eq!(nomes(&time)[98..], ["098", "099", "back", "qa"]);

        // As etapas de uma frente continuam iguais às dos papéis.
        let team = format!("---\nfrente: Vendas\nfases: {longo}\n---\n");
        gravar(loja.join(".herdr/team.md"), team);
        let time = ler_time(&raiz, &loja, "lider").await;
        assert_eq!(time.fases, Some(vec![cortado]));
    }

    #[tokio::test]
    async fn um_papel_estragado_nao_derruba_os_outros() {
        let raiz = com_globais();
        let loja = raiz.join("loja");
        let papeis = loja.join(".herdr/roles");
        gravar(papeis.join("Edicao-video.md"), "Edite.");
        let longo = "a".repeat(50 * 1024);
        let longo = format!("---\nphase: Design\nx: {longo}\nlabel: Longe\n---\n");
        gravar(papeis.join("longo.md"), longo);
        gravar(papeis.join("torto.md"), b"---\nlabel: T\xffo\n---\n\xfe");
        let time = ler_time(&raiz, &loja, "cto").await;
        let lidos = time.papeis.iter().map(|p| (&*p.label, &*p.phase));
        assert_eq!(
            lidos.collect::<Vec<_>>(),
            [
                ("Edicao-video", "Outros"),
                ("Longo", "Design"),
                ("T\u{fffd}o", "Outros"),
                ("Back", "Construção"),
                ("QA", "Revisão"),
            ]
        );
    }

    #[tokio::test]
    async fn pasta_que_nao_serve_diz_isso_e_as_outras_seguem() {
        let raiz = com_globais();
        let ruins = [".", "--archive", "", &texto(&raiz.join("sumiu"))].map(PathBuf::from);
        let mut pedidos: Vec<_> = ruins.iter().map(|p| pedido(p, "cto")).collect();
        pedidos.push(pedido(&raiz, "cto"));
        let mut times = ler(pedidos, vec![], vec![raiz.join("globais")]).await.times;
        assert_eq!(nomes(&times.pop().unwrap()), ["back", "qa"]);
        assert_eq!(times.len(), ruins.len());
        for time in times {
            let erro = time.erro.as_deref();
            assert_eq!(erro, Some("Não achei a pasta deste time."));
            assert!(time.papeis.is_empty());
        }
    }

    #[tokio::test]
    async fn sem_os_globais_ficam_os_do_projeto() {
        let raiz = Pasta::nova();
        let vitrine = papel("Vitrine", "Design", "");
        gravar(raiz.join(".herdr/roles/vitrine.md"), vitrine);
        let lidos = ler(
            vec![pedido(&raiz, "cto")],
            vec![],
            vec![raiz.join("globais")],
        )
        .await;
        assert_eq!(nomes(&lidos.times[0]), ["vitrine"]);
        let erro = lidos.erro_globais.unwrap();
        assert!(erro.contains("Não achei"), "{erro}");
    }

    #[test]
    fn onde_ficam_os_globais() {
        let com = |variaveis: &[(&str, &str)]| {
            let achada = |n: &str| variaveis.iter().find(|v| v.0 == n).map(|v| v.1.into());
            pastas_dos_globais(achada)
        };
        let (papeis, appdata) = (("HERDR_ROLES", "/papeis"), ("APPDATA", "/roaming"));
        let padrao = PathBuf::from("/roaming/herdr-core/roles");
        let as_duas = [PathBuf::from("/papeis"), padrao];
        assert_eq!(com(&[papeis, appdata]), as_duas);
        assert_eq!(com(&[("HERDR_ROLES", ""), appdata]), as_duas[1..]);
        assert_eq!(com(&[appdata]), as_duas[1..]);
    }

    #[tokio::test]
    async fn sem_a_pasta_do_herdr_roles_valem_os_do_appdata() {
        let raiz = Pasta::nova();
        let ler_de = |papeis: &str| {
            let papeis = raiz.join(papeis).into_os_string();
            let appdata = raiz.join("roaming").into_os_string();
            let globais = pastas_dos_globais(|v| match v {
                "HERDR_ROLES" => Some(papeis.clone()),
                _ => Some(appdata.clone()),
            });
            ler(vec![pedido(&raiz, "cto")], vec![], globais)
        };
        let nenhuma = ler_de("sumiu").await;
        assert!(nenhuma.erro_globais.is_some());
        let padrao = raiz.join("roaming/herdr-core/roles");
        gravar(padrao.join("back.md"), papel("Back", "Construção", ""));
        gravar(raiz.join("outra/qa.md"), papel("QA", "Revisão", ""));
        for (papeis, espera) in [("sumiu", "back"), ("outra", "qa")] {
            let lidos = ler_de(papeis).await;
            assert_eq!(lidos.erro_globais, None, "{papeis}");
            assert_eq!(nomes(&lidos.times[0]), [espera], "{papeis}");
        }
    }

    /// Dois discos que nunca respondem: juntos levam um prazo só, e não prendem mais threads depois.
    #[tokio::test]
    async fn um_disco_preso_nao_prende_os_outros_times() {
        let raiz = com_globais();
        let presas = [raiz.join("presa-1"), raiz.join("presa-2")];
        let boa = raiz.join("boa");
        for pasta in presas.iter().chain([&boa]) {
            fs::create_dir(pasta).unwrap();
        }
        let (soltar, preso) = mpsc::channel::<()>();
        let preso = Arc::new(Mutex::new(preso));
        let comecaram = Arc::new(AtomicUsize::new(0));
        let existe = {
            let comecaram = comecaram.clone();
            move |pasta: &Path| {
                if pasta.to_string_lossy().contains("presa-") {
                    comecaram.fetch_add(1, SeqCst);
                    _ = preso.lock().unwrap().recv();
                }
                existe(pasta)
            }
        };
        let ler = || {
            let times = [&presas[0], &boa, &presas[1], &presas[0]].map(|p| pedido(p, "cto"));
            let pastas = [&presas[0], &boa].map(|p| texto(p));
            ler_com(
                times.into(),
                pastas.into(),
                vec![raiz.join("globais")],
                existe.clone(),
            )
        };
        let conferir = |lidos: PapeisLidos| {
            for i in [0, 2, 3] {
                let erro = lidos.times[i].erro.as_deref();
                assert_eq!(erro, Some("O disco deste time não respondeu."));
            }
            assert_eq!(nomes(&lidos.times[1]), ["back", "qa"]);
            // A que não respondeu fica fora do mapa.
            let boa = texto(&boa);
            assert_eq!(lidos.principais, HashMap::from([(boa.clone(), boa)]));
        };

        let inicio = Instant::now();
        // A segunda chega com a primeira ainda no prazo: divide as leituras dela.
        let (uma, outra) = tokio::join!(ler(), ler());
        let levou = inicio.elapsed();
        assert!(levou >= LIMITE && levou < LIMITE * 2, "{levou:?}");
        conferir(uma);
        conferir(outra);
        let inicio = Instant::now();
        for _ in 0..5 {
            conferir(ler().await);
        }
        assert!(inicio.elapsed() < LIMITE, "esperou de novo");
        // Uma por pasta presa, e a de `principais`.
        assert_eq!(comecaram.load(SeqCst), 3);

        // O disco voltou, e os papéis também.
        drop(soltar);
        let voltou = async {
            while ler().await.times.iter().any(|t| t.erro.is_some()) {
                sleep(Duration::from_millis(20)).await;
            }
        };
        timeout(LIMITE, voltou).await.unwrap();
    }

    /// Se a regra mudar num dos lados, este teste acusa.
    #[tokio::test]
    #[ignore = "usa os scripts de verdade"]
    async fn papeis_iguais_aos_do_herdr_role() {
        let raiz = com_globais();
        let pasta = |nome: &str| raiz.join(nome);
        let team = |nome: &str, texto: &str| gravar(pasta(nome).join(".herdr/team.md"), texto);
        let proprio = |nome: &str, role: &str| {
            let arquivo = format!(".herdr/roles/{role}.md");
            let texto = papel("Dela", "Design", "chain: qwen-dev claude-dev\n");
            gravar(pasta(nome).join(arquivo), texto);
        };
        let back =
            "\u{feff}---\r\nlabel: Back\r\nchain: codex-dev claude-dev\r\n---\r\nchain: x\r\n";
        gravar(raiz.join("globais/back.md"), back);
        fs::create_dir(pasta("sem-team")).unwrap();
        team("loja", "---\narea: dev\n---\n");
        proprio("loja", "back");
        proprio("loja", "vitrine");
        proprio("loja", "workflows-loja");
        team("marca", "---\narea: marketing\n---\n");
        proprio("marca", "video");
        team("vendas", "---\nfrente: Vendas\nfases: Proposta\n---\n");
        proprio("vendas", "prospector");
        team(
            "bom",
            "\u{feff}---\r\narea: marketing\r\n---\r\n# Marca\r\n",
        );
        team("corpo", "# Marca\narea: marketing\n");
        team("loja/marketing", "---\narea: marketing\n---\n");
        proprio("loja/marketing", "designer");

        let git = async |argumentos: &[&str]| {
            let saida = comando("git").args(argumentos).output().await.unwrap();
            let erro = String::from_utf8_lossy(&saida.stderr);
            assert!(saida.status.success(), "{erro}");
            String::from_utf8(saida.stdout).unwrap()
        };
        let (loja, wt) = (texto(&pasta("loja")), texto(&pasta("wt")));
        git(&["init", "-q", &loja]).await;
        git(&[
            "-C", &loja, "worktree", "add", "-q", "--orphan", "-b", "w", &wt,
        ])
        .await;
        fs::create_dir(pasta("loja/src")).unwrap();
        let principal = pasta("apagada/.git/worktrees/orfa");
        let ponteiro = format!("gitdir: {}\n", principal.display()).replace('\\', "/");
        gravar(pasta("orfa/.git"), ponteiro);
        proprio("orfa", "dela");

        // O `bash` do PATH pode ser o do WSL: vale o que veio com o git.
        let do_git = git(&["--exec-path"]).await;
        let bash = Path::new(do_git.trim()).ancestors();
        let bash = bash.map(|p| p.join("bin/bash.exe")).find(|b| b.is_file());
        let bash = bash.unwrap_or("bash".into());
        let script = std::env::home_dir().unwrap().join(".local/bin/herdr-role");
        let casos = [
            ("sem-team", "cto", &["back", "qa"][..]),
            ("loja", "cto", &["back", "vitrine", "qa"]),
            ("loja/src", "cto", &["back", "vitrine", "qa"]),
            ("wt", "cto", &["back", "vitrine", "qa"]),
            ("orfa", "cto", &["dela", "back", "qa"]),
            ("loja/marketing", "cmo", &["designer", "redator"]),
            ("marca", "cmo", &["video", "redator"]),
            ("vendas", "lider", &["prospector"]),
            ("bom", "cmo", &["redator"]),
            ("corpo", "cto", &["back", "qa"]),
        ];
        let conferir = async || {
            for (nome, tipo, espera) in casos {
                let saida = comando(&bash)
                    .arg(&script)
                    .arg("--list")
                    .arg(pasta(nome))
                    .env("HERDR_ROLES", raiz.join("globais"))
                    .output();
                let saida = String::from_utf8(saida.await.unwrap().stdout).unwrap();
                // O papel, o alcance e a fila; o rótulo, no fim, não tem espaço nestes exemplos.
                let do_script = saida.lines().map(|l| {
                    let mut partes: Vec<_> = l.split_whitespace().collect();
                    partes.pop();
                    partes.join(" ")
                });
                let time = ler_time(&raiz, &pasta(nome), tipo).await;
                assert_eq!(nomes(&time), espera, "{nome}");
                let lidos = filas(&time).into_iter().map(|(role, fila, comum)| {
                    let alcance = if comum { "global" } else { "projeto" };
                    let fila = fila.map(|f| format!(" {f}")).unwrap_or_default();
                    format!("{role} {alcance}{fila}")
                });
                assert_eq!(
                    do_script.collect::<Vec<_>>(),
                    lidos.collect::<Vec<_>>(),
                    "herdr-role, {nome}"
                );
            }
        };
        conferir().await;
        let modelos = ["claude-dev", "qwen-dev"].map(String::from);
        for modelo in &modelos {
            gravar(raiz.join(format!("core/templates/{modelo}.md")), "");
        }
        let da_loja = Some(vec!["qwen-dev".into(), "claude-dev".into()]);
        for (papel, comum, de) in [("back", false, da_loja), ("qa", true, None)] {
            let mudanca = Mudanca {
                pasta: loja.clone(),
                papel: papel.into(),
                comum,
                de,
                para: Some(modelos.to_vec()),
            };
            let mudou = mudar(mudanca, vec![raiz.join("globais")], raiz.join("core")).await;
            assert_eq!(mudou, Ok(true), "{papel}");
        }
        conferir().await;
    }
}
