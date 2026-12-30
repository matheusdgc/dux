//! A fila de modelos de um papel, trocada no arquivo que o `herdr-role` abriria.

use std::fs;
use std::io::{self, ErrorKind};
use std::ops::Range;
use std::path::{Path, PathBuf};

use tokio::sync::Mutex;
use tokio::time::timeout;

use super::estado::trocar;
use super::existe_modelo;
use super::papeis::{
    LIMITE, a_dos_globais, existe, fila, nomes_dos_papeis, ou_vazio, pasta_do_projeto,
};
use super::scripts::template_valido;

const SUMIU: &str = "Não achei o arquivo deste papel.";
const DEMOROU: &str = "O disco não respondeu. Confira a fila antes de tentar de novo.";

/// Uma gravação por vez: entre conferir a fila e trocar o arquivo, nenhuma outra passa.
static VEZ: Mutex<()> = Mutex::const_new(());

pub struct Mudanca {
    /// A do time.
    pub pasta: String,
    pub papel: String,
    /// O alcance e a fila que a tela mostrava.
    pub comum: bool,
    pub de: Option<Vec<String>>,
    /// `None` tira a linha.
    pub para: Option<Vec<String>>,
}

/// `false`: a fila ou o alcance não é mais o que a tela mostrava, e nada foi gravado.
pub async fn mudar(mudanca: Mudanca, globais: Vec<PathBuf>, core: PathBuf) -> Result<bool, String> {
    let gravar = move || trocar_fila(&mudanca, &globais, &core);
    na_vez(&VEZ, DEMOROU, gravar).await
}

/// Quem não conseguiu a vez no prazo desiste sem começar. O que já começou pode ainda terminar depois dele.
pub(super) async fn na_vez<T: Send + 'static>(
    vez: &'static Mutex<()>,
    demorou: &str,
    gravar: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let gravacao = async {
        let minha = vez.lock().await;
        let gravar = move || {
            let _minha = minha;
            gravar()
        };
        tauri::async_runtime::spawn_blocking(gravar).await
    };
    match timeout(LIMITE, gravacao).await {
        Ok(Ok(fim)) => fim,
        _ => Err(demorou.into()),
    }
}

fn trocar_fila(mudanca: &Mudanca, globais: &[PathBuf], core: &Path) -> Result<bool, String> {
    let Mudanca {
        pasta, de, para, ..
    } = mudanca;
    if let Some(para) = para {
        conferir(para)?;
    }
    if !existe(Path::new(pasta)) {
        return Err("Não achei a pasta deste time.".into());
    }
    let falhou = |e: io::Error| match e.kind() {
        ErrorKind::NotFound => SUMIU.to_owned(),
        _ => format!("Não deu para ler o arquivo deste papel: {e}."),
    };
    let projeto = pasta_do_projeto(Path::new(pasta));
    // O nome vem da listagem, nunca do que a tela mandou. O Windows não separa maiúsculas de minúsculas nele.
    let achar = |pasta: &Path| {
        let mut nomes = ou_vazio(nomes_dos_papeis(pasta).map(Vec::from_iter))?.into_iter();
        let achado = nomes.find(|n| n.eq_ignore_ascii_case(&mudanca.papel));
        Ok(achado.map(|nome| format!("{nome}.md")))
    };
    let do_projeto = achar(&projeto.join(".herdr").join("roles")).map_err(falhou)?;
    let comum = do_projeto.is_none();
    let (base, dentro) = match do_projeto {
        Some(nome) => (&*projeto, Path::new(".herdr").join("roles").join(nome)),
        None => {
            let base = a_dos_globais(globais);
            (base, achar(base).map_err(falhou)?.ok_or(SUMIU)?.into())
        }
    };
    if comum != mudanca.comum {
        return Ok(false);
    }

    let arquivo = base.join(&dentro);
    // Pega também a junção no meio do caminho: a pasta de papéis do projeto pode ser a comum.
    let real = arquivo.canonicalize().map_err(falhou)?;
    if real != base.canonicalize().map_err(falhou)?.join(dentro) {
        return Err("O arquivo deste papel é um atalho para outro lugar.".into());
    }
    let permissoes = fs::metadata(&arquivo).map_err(falhou)?.permissions();
    if permissoes.readonly() {
        return Err("O arquivo deste papel é só de leitura.".into());
    }
    let bytes = fs::read(&arquivo).map_err(falhou)?;
    let cabecalho = Cabecalho::ler(&bytes).ok_or("O arquivo deste papel não tem cabeçalho.")?;
    if cabecalho.filas.len() > 1 {
        return Err("O arquivo deste papel tem duas filas. Corrija no arquivo.".into());
    }
    if fila(&String::from_utf8_lossy(&bytes)) != *de {
        return Ok(false);
    }
    let mut novos = para.iter().flatten();
    let sumido = |m: &&String| !de.iter().flatten().any(|d| d == *m) && !existe_modelo(core, m);
    if let Some(modelo) = novos.find(sumido) {
        return Err(format!("O modelo {modelo} não existe mais."));
    }

    let (trecho, novo) = cabecalho.troca(&bytes, para.as_deref());
    let bytes = [
        &bytes[..trecho.start],
        novo.as_bytes(),
        &bytes[trecho.end..],
    ]
    .concat();
    // shortcut: outro programa ainda pode mudar o arquivo entre a leitura e esta troca; só fecha se todos usarem uma trava.
    trocar(&arquivo, &bytes)
        .map_err(|e| format!("Não deu para gravar o arquivo deste papel: {e}."))?;
    Ok(true)
}

fn conferir(para: &[String]) -> Result<(), String> {
    if para.is_empty() {
        return Err("A fila precisa de ao menos um modelo.".into());
    }
    if let Some(torto) = para.iter().find(|m| !template_valido(m)) {
        // O arquivo pode vir de um repositório baixado, com qualquer coisa no nome.
        let nome: String = torto.chars().filter(|c| !c.is_control()).take(61).collect();
        return Err(format!(
            "O nome \"{nome}\" na fila não é válido. Corrija no arquivo do papel."
        ));
    }
    if (1..para.len()).any(|i| para[..i].contains(&para[i])) {
        return Err("A fila tem um modelo repetido.".into());
    }
    Ok(())
}

/// Em bytes, porque o arquivo pode não ser UTF-8, com as mesmas regras de `papeis::campo`.
struct Cabecalho {
    /// As linhas `chain:`, com o fim de linha.
    filas: Vec<Range<usize>>,
    /// Onde começa o `---` que fecha.
    fecho: usize,
    fim_de_linha: &'static str,
}

impl Cabecalho {
    /// `None` se não começa na primeira linha ou não fecha.
    fn ler(bytes: &[u8]) -> Option<Cabecalho> {
        let mut inicio = 0;
        while bytes[inicio..].starts_with("\u{feff}".as_bytes()) {
            inicio += 3;
        }
        let abre = [("---\r\n", "\r\n"), ("---\n", "\n")].into_iter();
        let mut abre = abre.filter(|(linha, _)| bytes[inicio..].starts_with(linha.as_bytes()));
        let (linha, fim_de_linha) = abre.next()?;
        inicio += linha.len();
        let mut filas = Vec::new();
        for linha in bytes[inicio..].split_inclusive(|b| *b == b'\n') {
            if matches!(linha, b"---" | b"---\n" | b"---\r\n") {
                return Some(Cabecalho {
                    filas,
                    fecho: inicio,
                    fim_de_linha,
                });
            }
            let fim = inicio + linha.len();
            if linha.starts_with(b"chain:") {
                filas.push(inicio..fim);
            }
            inicio = fim;
        }
        None
    }

    /// Que trecho dos `bytes` sai, e o que entra no lugar.
    fn troca(&self, bytes: &[u8], para: Option<&[String]>) -> (Range<usize>, String) {
        let Some(linha) = self.filas.first() else {
            let fim = self.fim_de_linha;
            let nova = para.map(|p| format!("chain: {}{fim}", p.join(" ")));
            return (self.fecho..self.fecho, nova.unwrap_or_default());
        };
        let Some(para) = para else {
            return (linha.clone(), String::new());
        };
        let ate_o_valor = bytes[linha.clone()].trim_ascii_end();
        let valor = ate_o_valor["chain:".len()..].trim_ascii_start();
        let fim = linha.start + ate_o_valor.len();
        let espaco = if valor.is_empty() { " " } else { "" };
        (
            fim - valor.len()..fim,
            format!("{espaco}{}", para.join(" ")),
        )
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use super::*;
    use crate::dados::teste::{Pasta, gravar};

    const FILA: &str = "chain: codex-dev claude-dev\n";

    fn papel(resto: &str) -> String {
        format!("---\nlabel: Front\n{resto}---\nFaça.\n")
    }

    /// O Front comum, uma loja sem papéis e os modelos: o `deepseek` foi removido, e o `gemini` nunca existiu.
    fn com_front(texto: impl AsRef<[u8]>) -> Pasta {
        let raiz = Pasta::nova();
        gravar(raiz.join("globais/front.md"), texto);
        gravar(raiz.join("globais/workflows.md"), papel(FILA));
        fs::create_dir(raiz.join("loja")).unwrap();
        for modelo in ["claude", "codex", "deepseek", "qwen"] {
            gravar(raiz.join(format!("core/templates/{modelo}-dev.md")), "");
        }
        let removidos = r#"{"removidos": ["deepseek"]}"#;
        gravar(raiz.join("core/models.json"), removidos);
        raiz
    }

    /// Sem nenhum modelo, `None`.
    fn lista(modelos: &str) -> Option<Vec<String>> {
        let modelos: Vec<_> = modelos.split_whitespace().map(Into::into).collect();
        (!modelos.is_empty()).then_some(modelos)
    }

    /// No Front comum, visto da loja.
    fn mudanca(raiz: &Path, de: &str, para: &str) -> Mudanca {
        Mudanca {
            pasta: raiz.join("loja").to_str().unwrap().into(),
            papel: "front".into(),
            comum: true,
            de: lista(de),
            para: lista(para),
        }
    }

    fn trocar_em(raiz: &Path, mudanca: &Mudanca) -> Result<bool, String> {
        trocar_fila(mudanca, &[raiz.join("globais")], &raiz.join("core"))
    }

    fn global(raiz: &Path) -> Vec<u8> {
        fs::read(raiz.join("globais/front.md")).unwrap()
    }

    #[test]
    fn so_o_valor_da_linha_muda() {
        let antes = b"\xef\xbb\xbf---\r\nlabel: T\xffo\r\nchain:  codex-dev claude-dev \r\nmodels: codex-dev=x:high\r\n---\r\nFa\xe7a.\r\nchain: x\n\xfe";
        let depois = b"\xef\xbb\xbf---\r\nlabel: T\xffo\r\nchain:  claude-dev codex-dev \r\nmodels: codex-dev=x:high\r\n---\r\nFa\xe7a.\r\nchain: x\n\xfe";
        let raiz = com_front(antes);
        let ida = mudanca(&raiz, "codex-dev claude-dev", "claude-dev codex-dev");
        assert_eq!(trocar_em(&raiz, &ida), Ok(true));
        assert_eq!(global(&raiz), depois);
        let volta = mudanca(&raiz, "claude-dev codex-dev", "codex-dev claude-dev");
        assert_eq!(trocar_em(&raiz, &volta), Ok(true));
        assert_eq!(global(&raiz), antes);
        assert_eq!(fs::read_dir(raiz.join("globais")).unwrap().count(), 2);
    }

    #[test]
    fn sem_a_linha_ela_entra_no_cabecalho_e_desfazer_a_tira() {
        for (antes, depois) in [
            (
                "---\nlabel: Front\n---\nchain: x\n",
                "---\nlabel: Front\nchain: qwen-dev claude-dev\n---\nchain: x\n",
            ),
            (
                "\u{feff}---\r\nlabel: Front\r\n---\r\nFaça.",
                "\u{feff}---\r\nlabel: Front\r\nchain: qwen-dev claude-dev\r\n---\r\nFaça.",
            ),
            ("---\n---", "---\nchain: qwen-dev claude-dev\n---"),
        ] {
            let raiz = com_front(antes);
            let ida = mudanca(&raiz, "", "qwen-dev claude-dev");
            assert_eq!(trocar_em(&raiz, &ida), Ok(true));
            assert_eq!(global(&raiz), depois.as_bytes());
            let volta = mudanca(&raiz, "qwen-dev claude-dev", "");
            assert_eq!(trocar_em(&raiz, &volta), Ok(true));
            assert_eq!(global(&raiz), antes.as_bytes());
        }
    }

    #[test]
    fn a_linha_vazia_ou_colada_continua_no_lugar() {
        for (linha, de, depois) in [
            ("chain:\n", "", "chain: qwen-dev\n"),
            ("chain: \n", "", "chain: qwen-dev \n"),
            ("chain:codex-dev\n", "codex-dev", "chain:qwen-dev\n"),
        ] {
            let resto = "phase: Construção\n";
            let raiz = com_front(papel(&format!("{linha}{resto}")));
            let ida = mudanca(&raiz, de, "qwen-dev");
            assert_eq!(trocar_em(&raiz, &ida), Ok(true), "{linha:?}");
            let espera = papel(&format!("{depois}{resto}"));
            assert_eq!(global(&raiz), espera.as_bytes(), "{linha:?}");
        }
    }

    #[test]
    fn muda_so_o_arquivo_que_o_herdr_abre() {
        let raiz = com_front(papel(FILA));
        let loja = raiz.join("loja");
        let wt = raiz.join("wt");
        fs::create_dir(loja.join(".git")).unwrap();
        gravar(wt.join(".git"), "gitdir: ../loja/.git/worktrees/wt\n");
        // De um time de outro tipo: o Herdr usa o papel dela assim mesmo.
        gravar(loja.join(".herdr/team.md"), "---\narea: marketing\n---\n");
        let da_loja = loja.join(".herdr/roles/front.md");
        gravar(da_loja.clone(), papel(FILA));
        // Uma worktree antiga pode ter uma cópia, que não vale.
        let da_wt = wt.join(".herdr/roles/front.md");
        gravar(da_wt.clone(), papel(FILA));

        let mut troca = mudanca(&raiz, "codex-dev claude-dev", "claude-dev codex-dev");
        troca.comum = false;
        troca.pasta = wt.to_str().unwrap().into();
        assert_eq!(trocar_em(&raiz, &troca), Ok(true));
        let (antes, trocado) = (papel(FILA), papel("chain: claude-dev codex-dev\n"));
        assert_eq!(fs::read_to_string(&da_loja).unwrap(), trocado);
        assert_eq!(fs::read_to_string(&da_wt).unwrap(), antes);
        assert_eq!(global(&raiz), antes.as_bytes());

        fs::remove_file(&da_loja).unwrap();
        troca.comum = true;
        assert_eq!(trocar_em(&raiz, &troca), Ok(true));
        assert_eq!(global(&raiz), trocado.as_bytes());
        assert!(!da_loja.exists());
    }

    #[test]
    fn o_que_mudou_desde_a_leitura_nao_e_gravado() {
        let raiz = com_front(papel(FILA));
        for de in ["claude-dev codex-dev", "codex-dev", ""] {
            let troca = mudanca(&raiz, de, "qwen-dev codex-dev");
            assert_eq!(trocar_em(&raiz, &troca), Ok(false), "{de}");
        }
        let mut troca = mudanca(&raiz, "codex-dev claude-dev", "claude-dev codex-dev");
        troca.comum = false;
        assert_eq!(trocar_em(&raiz, &troca), Ok(false));
        // O projeto acabou de ganhar o dele, com a mesma fila.
        let da_loja = raiz.join("loja/.herdr/roles/Front.md");
        gravar(da_loja.clone(), papel(FILA));
        troca.comum = true;
        assert_eq!(trocar_em(&raiz, &troca), Ok(false));
        assert_eq!(fs::read_to_string(da_loja).unwrap(), papel(FILA));
        assert_eq!(global(&raiz), papel(FILA).as_bytes());
    }

    #[track_caller]
    fn recusou(raiz: &Path, troca: &Mudanca, motivo: &str) {
        let antes = global(raiz);
        assert_eq!(trocar_em(raiz, troca), Err(motivo.into()));
        assert_eq!(global(raiz), antes);
        assert_eq!(fs::read_dir(raiz.join("globais")).unwrap().count(), 2);
    }

    #[test]
    fn arquivo_que_nao_serve_e_recusado() {
        let sem = "O arquivo deste papel não tem cabeçalho.";
        let duas = "O arquivo deste papel tem duas filas. Corrija no arquivo.";
        for (texto, motivo) in [
            ("", sem),
            ("Faça.\n", sem),
            ("\n---\nchain: codex-dev\n---\n", sem),
            ("---\nchain: codex-dev\nFaça.\n", sem),
            ("---\nchain: codex-dev\nchain: codex-dev\n---\n", duas),
            ("---\nchain:\nchain: codex-dev\n---\n", duas),
        ] {
            let raiz = com_front(texto);
            let troca = mudanca(&raiz, "codex-dev", "claude-dev");
            recusou(&raiz, &troca, motivo);
        }
    }

    #[test]
    fn so_de_leitura_e_recusado() {
        let raiz = com_front(papel(FILA));
        let caminho = raiz.join("globais/front.md");
        let livre = fs::metadata(&caminho).unwrap().permissions();
        let mut preso = livre.clone();
        preso.set_readonly(true);
        fs::set_permissions(&caminho, preso).unwrap();
        let troca = mudanca(&raiz, "codex-dev claude-dev", "claude-dev");
        recusou(&raiz, &troca, "O arquivo deste papel é só de leitura.");
        fs::set_permissions(&caminho, livre).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn atalho_e_recusado() {
        let raiz = com_front(papel(FILA));
        let motivo = "O arquivo deste papel é um atalho para outro lugar.";
        let mut troca = mudanca(&raiz, "codex-dev claude-dev", "claude-dev");
        troca.comum = false;
        let roles = raiz.join("loja").join(".herdr").join("roles");
        fs::create_dir_all(&roles).unwrap();
        // Só um administrador, ou o modo de desenvolvedor, cria um atalho de arquivo.
        let front = raiz.join("globais/front.md");
        if std::os::windows::fs::symlink_file(&front, roles.join("front.md")).is_ok() {
            recusou(&raiz, &troca, motivo);
        }
        // A pasta do projeto que é a comum: mudaria todos os times dizendo que é só este.
        fs::remove_dir_all(&roles).unwrap();
        let mut mklink = std::process::Command::new("cmd");
        let mklink = mklink.args(["/c", "mklink", "/J"]);
        let mklink = mklink.args([&roles, &raiz.join("globais")]).output();
        assert!(mklink.unwrap().status.success());
        recusou(&raiz, &troca, motivo);
    }

    #[test]
    fn papel_que_nao_esta_na_lista_e_recusado() {
        let raiz = com_front(papel(FILA));
        // Existem no disco, mas não são papéis destas pastas.
        gravar(raiz.join("back.md"), papel(FILA));
        gravar(raiz.join("loja/.herdr/back.md"), papel(FILA));
        let fora = raiz.join("back").to_str().unwrap().to_owned();
        let sumiu = "Não achei o arquivo deste papel.";
        for nome in [
            "../back",
            "..\\back",
            "workflows",
            "a/front",
            "",
            "qa",
            &fora,
        ] {
            let mut troca = mudanca(&raiz, "codex-dev claude-dev", "claude-dev");
            troca.papel = nome.into();
            recusou(&raiz, &troca, sumiu);
        }
        let mut troca = mudanca(&raiz, "codex-dev claude-dev", "claude-dev");
        troca.pasta = "loja".into();
        recusou(&raiz, &troca, "Não achei a pasta deste time.");
    }

    #[test]
    fn so_entra_modelo_que_existe() {
        let raiz = com_front(papel("chain: deepseek-dev gemini-dev codex-dev\n"));
        let de = "deepseek-dev gemini-dev codex-dev";
        // Já estavam na fila: podem mudar de lugar.
        let troca = mudanca(&raiz, de, "codex-dev gemini-dev deepseek-dev qwen-dev");
        assert_eq!(trocar_em(&raiz, &troca), Ok(true));
        let raiz = com_front(papel(FILA));
        let de = "codex-dev claude-dev";
        for novo in ["gemini-dev", "deepseek-dev"] {
            let troca = mudanca(&raiz, de, &format!("{de} {novo}"));
            let motivo = format!("O modelo {novo} não existe mais.");
            recusou(&raiz, &troca, &motivo);
        }
        let comprido = "é".repeat(200);
        for (torto, dito) in [
            ("claude-dev,", "claude-dev,"),
            ("../core/x", "../core/x"),
            ("Codex-dev", "Codex-dev"),
            // O que um terminal ou um leitor de tela obedeceria não volta.
            ("a\n\u{1b}[31mmodels:", "a[31mmodels:"),
            (&comprido, &"é".repeat(61)),
        ] {
            let mut troca = mudanca(&raiz, de, "");
            troca.para = Some(vec!["codex-dev".into(), torto.into()]);
            let motivo =
                format!("O nome \"{dito}\" na fila não é válido. Corrija no arquivo do papel.");
            recusou(&raiz, &troca, &motivo);
        }
    }

    #[test]
    fn vazia_ou_repetida_e_recusada() {
        let raiz = com_front(papel(FILA));
        let mut troca = mudanca(&raiz, "codex-dev claude-dev", "");
        troca.para = Some(vec![]);
        recusou(&raiz, &troca, "A fila precisa de ao menos um modelo.");
        troca.para = lista("claude-dev codex-dev claude-dev");
        recusou(&raiz, &troca, "A fila tem um modelo repetido.");
    }

    #[tokio::test]
    async fn de_duas_ao_mesmo_tempo_so_uma_grava() {
        let raiz = com_front(papel(FILA));
        let mudar = |para| {
            let troca = mudanca(&raiz, "codex-dev claude-dev", para);
            mudar(troca, vec![raiz.join("globais")], raiz.join("core"))
        };
        let (uma, outra) = tokio::join!(mudar("claude-dev"), mudar("qwen-dev"));
        assert_ne!(uma, outra);
        let ficou = if uma == Ok(true) { "claude" } else { "qwen" };
        let espera = papel(&format!("chain: {ficou}-dev\n"));
        assert_eq!(global(&raiz), espera.as_bytes());
        assert_eq!([uma, outra].iter().filter(|f| **f == Ok(false)).count(), 1);
    }

    /// Quem desistiu de esperar a vez não grava depois, quando a pessoa já não espera isso.
    #[tokio::test(start_paused = true)]
    async fn disco_preso_diz_isso_e_nao_acumula() {
        static VEZ_DO_TESTE: Mutex<()> = Mutex::const_new(());
        let (soltar, preso) = mpsc::channel::<()>();
        let presa = na_vez(&VEZ_DO_TESTE, DEMOROU, move || {
            _ = preso.recv();
            Ok(true)
        });
        assert_eq!(presa.await, Err(DEMOROU.into()));
        let (avisar, rodou) = mpsc::channel();
        let seguinte = na_vez(&VEZ_DO_TESTE, DEMOROU, move || {
            avisar.send(()).unwrap();
            Ok(true)
        });
        assert_eq!(seguinte.await, Err(DEMOROU.into()));
        drop(soltar);
        drop(VEZ_DO_TESTE.lock().await);
        assert!(rodou.recv().is_err(), "gravou depois do prazo");
    }
}
