//! O que o Herdr confere num modelo antes de abri-lo, além da cota: se ele existe e se o provedor tem login.

use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use tokio::process::Command;
use tokio::time::timeout;

use super::existe_modelo;
use super::papeis::{LIMITE, campo, ler_comeco};
use super::scripts::template_valido;
use crate::processo::comando;

/// Na primeira vez do dia, só abrir o `opencode` já passou de 10 s.
const LIMITE_LOGIN: Duration = Duration::from_secs(30);

#[derive(Default, Serialize)]
pub struct Conferidos {
    /// Por template. Vazio se o disco não respondeu.
    modelos: HashMap<String, Conferido>,
    /// Até quando vale o "Continuar" de cada modelo, em segundos.
    continuar: HashMap<String, f64>,
    /// A porcentagem em que cada modelo vai para o fim da fila, se a pessoa mudou a dele.
    reservas: HashMap<String, f64>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Conferido {
    existe: bool,
    /// `None`: não deu para saber.
    login: Option<bool>,
}

/// O `opencode` do PATH, o que o npm põe nele no Windows e o da pasta em que ele se instala.
pub fn opencode() -> Vec<Command> {
    let casa = std::env::home_dir().unwrap_or_default();
    vec![
        comando("opencode"),
        // shortcut: no estouro só o `cmd` morre, e o node dele pode ficar; trocar se isso acontecer.
        comando("opencode.cmd"),
        comando(casa.join(".opencode/bin/opencode")),
    ]
}

/// Leva até 35 s: o disco e, só se há um provedor por conferir, o primeiro dos `programas` que existir.
pub async fn conferir(
    templates: Vec<String>,
    core: PathBuf,
    var: impl Fn(&str) -> Option<OsString>,
    programas: Vec<Command>,
) -> Conferidos {
    let leitura = tauri::async_runtime::spawn_blocking(move || {
        let ler = |template: String| {
            let existe = template_valido(&template) && existe_modelo(&core, &template);
            let provedor = existe.then(|| provedor(&core, &template)).flatten();
            (template, existe, provedor)
        };
        let lidos: Vec<_> = templates.into_iter().map(ler).collect();
        let continuar = numeros(&core.join("pausa-continuar.json"));
        (lidos, continuar, numeros(&core.join("reservas.json")))
    });
    let Ok(Ok((lidos, continuar, reservas))) = timeout(LIMITE, leitura).await else {
        return Conferidos::default();
    };
    // O `provider_ready` do `herdr-delegate`: os locais e quem tem a chave não precisam de login.
    let sem_chave = |p: &String| {
        let chave = p.to_ascii_uppercase().replace('-', "_") + "_API_KEY";
        !matches!(&**p, "opencode" | "ollama" | "lmstudio")
            && var(&chave).is_none_or(|v| v.is_empty())
    };
    let lidos = lidos.into_iter();
    let lidos: Vec<_> = lidos
        .map(|(template, existe, p)| (template, existe, p.filter(sem_chave)))
        .collect();
    let com_login = match lidos.iter().any(|(_, _, p)| p.is_some()) {
        true => com_login(programas).await,
        false => None,
    };
    let modelos = lidos.into_iter().map(|(template, existe, por_conferir)| {
        let login = match (por_conferir, &com_login) {
            (None, _) => Some(true),
            (Some(p), Some(com_login)) => Some(com_login.contains(&p.to_ascii_lowercase())),
            (Some(_), None) => None,
        };
        (template, Conferido { existe, login })
    });
    Conferidos {
        modelos: modelos.collect(),
        continuar,
        reservas,
    }
}

/// O provedor de um template que o OpenCode abre, achado como no `herdr-delegate`.
fn provedor(core: &Path, template: &str) -> Option<String> {
    let texto = ler_comeco(&core.join(format!("templates/{template}.md"))).ok()?;
    let comando = campo(&texto, "command").filter(|c| c.contains("opencode"))?;
    let (_, modelo) = comando.split_once(r#""model":""#)?;
    let provedor = modelo.split(['"', '/']).next()?;
    (!provedor.is_empty()).then(|| provedor.to_owned())
}

/// Os provedores do `opencode auth list`, em minúsculas. `None` se ele falhou ou não voltou, sem dizer por quê:
/// nada do que ele escreve sai daqui.
async fn com_login(programas: Vec<Command>) -> Option<HashSet<String>> {
    let rodar = async {
        for mut opencode in programas {
            let lista = opencode.args(["auth", "list"]).stdin(Stdio::null());
            match lista.output().await {
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                saida => return saida.ok().filter(|s| s.status.success()),
            }
        }
        None
    };
    // No estouro, o `output` é largado e leva o processo junto (`kill_on_drop`).
    let saida = timeout(LIMITE_LOGIN, rodar).await.ok()??;
    let lista = sem_cores(&String::from_utf8_lossy(&saida.stdout));
    let nomes = lista.lines().filter_map(|l| l.split_whitespace().next());
    Some(nomes.map(str::to_ascii_lowercase).collect())
}

/// Sem as sequências `ESC [ ... letra`.
pub(super) fn sem_cores(texto: &str) -> String {
    let mut partes = texto.split("\u{1b}[");
    let comeco = partes.next().unwrap_or_default().to_owned();
    partes.fold(comeco, |junto, parte| {
        let depois = parte.split_once(|c: char| c.is_ascii_alphabetic());
        junto + depois.map_or("", |(_, texto)| texto)
    })
}

/// Um número por modelo. Ausente ou estragado, vazio, como no `herdr-uso`.
fn numeros(arquivo: &Path) -> HashMap<String, f64> {
    let lido = std::fs::read(arquivo).unwrap_or_default();
    serde_json::from_slice(&lido).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use serde_json::json;

    use super::*;
    use crate::dados::teste::{Pasta, bash, gravar};

    const PELO_OPENCODE: &str = "opencode --standalone";

    fn com_modelo(modelo: &str) -> String {
        format!(r#"OPENCODE_CONFIG_CONTENT='{{"model":"{modelo}"}}' {PELO_OPENCODE}"#)
    }

    /// O `herdr-core` com estes templates e o `command:` de cada um.
    fn core(templates: &[(&str, &str)]) -> Pasta {
        let core = Pasta::nova();
        for (template, comando) in templates {
            let texto = format!("---\nname: {template}\ncommand: {comando}\n---\n\nFaça.\n");
            gravar(core.join(format!("templates/{template}.md")), texto);
        }
        core
    }

    /// Um `opencode` falso, que anota como foi chamado.
    fn opencode_falso(pasta: &Path, codigo: &str) -> PathBuf {
        let caminho = pasta.join("opencode");
        let anotar = "open(sys.argv[0] + '.rodou', 'a').write(' '.join(sys.argv[1:]) + ';')";
        let codigo = format!("#!/usr/bin/env python\nimport sys, time\n{anotar}\n{codigo}\n");
        gravar(caminho.clone(), codigo);
        caminho
    }

    fn chamadas(opencode: &Path) -> String {
        fs::read_to_string(opencode.with_extension("rodou")).unwrap_or_default()
    }

    fn rodar(opencode: &Path) -> Vec<Command> {
        let mut python = comando("python");
        python.arg(opencode);
        vec![python]
    }

    /// Com cores e o fim de linha do Windows.
    const LISTA: &str = r"print('\x1b[90mProvedor  Tipo\x1b[0m\r\n\x1b[1mOpenRouter\x1b[0m api\r\n\r\ngroq\x1b[90m oauth')";

    async fn conferir_com(
        core: &Path,
        templates: &[&str],
        chave: Option<(&str, &str)>,
        programas: Vec<Command>,
    ) -> Conferidos {
        let templates = templates.iter().map(|t| t.to_string()).collect();
        let var = |nome: &str| chave.filter(|(n, _)| *n == nome).map(|(_, v)| v.into());
        conferir(templates, core.to_owned(), var, programas).await
    }

    fn conferido(existe: bool, login: Option<bool>) -> Conferido {
        Conferido { existe, login }
    }

    #[tokio::test]
    async fn so_o_modelo_que_o_herdr_abre_existe() {
        let qwen = com_modelo("openrouter/qwen/qwen3-coder");
        let core = core(&[
            ("claude-dev", "claude"),
            ("qwen-dev", &qwen),
            ("deepseek-dev", PELO_OPENCODE),
            ("cto", "claude"),
        ]);
        gravar(core.join("models.json"), r#"{"removidos": ["deepseek"]}"#);
        gravar(core.join("fora-dev.md"), "");
        let opencode = opencode_falso(&core, LISTA);
        let templates = [
            ("claude-dev", true),
            ("qwen-dev", true),
            ("deepseek-dev", false),
            ("groq-dev", false),
            ("cto", false),
            // Existe, mas o nome vira um caminho.
            ("../fora-dev", false),
            ("", false),
        ];
        let nomes = templates.map(|(t, _)| t);
        let lidos = conferir_com(&core, &nomes, None, rodar(&opencode)).await;
        assert_eq!(lidos.modelos.len(), templates.len());
        for (template, existe) in templates {
            let espera = conferido(existe, Some(true));
            assert_eq!(lidos.modelos[template], espera, "{template}");
        }
    }

    #[tokio::test]
    async fn o_login_e_a_chave_ou_o_provedor_na_lista() {
        let qwen = com_modelo("openrouter/qwen/qwen3-coder");
        let (grande, com_traco) = (com_modelo("Groq/x"), com_modelo("meu-provedor/x"));
        let core = core(&[
            ("qwen-dev", &qwen),
            ("grande-dev", &grande),
            ("traco-dev", &com_traco),
        ]);
        let todos = ["qwen-dev", "grande-dev", "traco-dev"];
        let casos = [
            (None, LISTA, [true, true, false]),
            (Some(("MEU_PROVEDOR_API_KEY", "x")), LISTA, [true; 3]),
            // Vazia vale como ausente.
            (
                Some(("MEU_PROVEDOR_API_KEY", "")),
                LISTA,
                [true, true, false],
            ),
            // Só a primeira palavra, e inteira.
            (
                None,
                "print('x openrouter\\nopenrouter-2\\ngroq2')",
                [false; 3],
            ),
            (Some(("OPENROUTER_API_KEY", "x")), "", [true, false, false]),
        ];
        for (chave, codigo, espera) in casos {
            let pasta = Pasta::nova();
            let opencode = opencode_falso(&pasta, codigo);
            let lidos = conferir_com(&core, &todos, chave, rodar(&opencode)).await;
            let logins = todos.map(|t| lidos.modelos[t].login);
            assert_eq!(logins, espera.map(Some), "{chave:?} {codigo}");
            // Uma vez, e não uma por modelo.
            assert_eq!(chamadas(&opencode), "auth list;");
        }
    }

    #[tokio::test]
    async fn sem_provedor_por_conferir_o_opencode_nao_roda() {
        let (gratis, ollama) = (com_modelo("opencode/x"), com_modelo("ollama/x"));
        let (local, qwen) = (com_modelo("lmstudio/x"), com_modelo("openrouter/x"));
        let core = core(&[
            ("claude-dev", "claude"),
            // Quem abre não é o OpenCode.
            ("codex-dev", r#"codex -c '{"model":"openai/x"}'"#),
            ("deepseek-dev", PELO_OPENCODE),
            ("gratis-dev", &gratis),
            ("ollama-dev", &ollama),
            ("local-dev", &local),
            ("qwen-dev", &qwen),
        ]);
        let opencode = opencode_falso(&core, "sys.exit(1)");
        let chave = Some(("OPENROUTER_API_KEY", "x"));
        let todos = [
            "claude-dev",
            "codex-dev",
            "deepseek-dev",
            "gratis-dev",
            "ollama-dev",
            "local-dev",
            "qwen-dev",
        ];
        let lidos = conferir_com(&core, &todos, chave, rodar(&opencode)).await;
        for template in todos {
            let espera = conferido(true, Some(true));
            assert_eq!(lidos.modelos[template], espera, "{template}");
        }
        assert_eq!(chamadas(&opencode), "");
    }

    #[tokio::test]
    async fn opencode_que_falha_nao_diz_nada_do_login() {
        let qwen = com_modelo("openrouter/x");
        let core = core(&[("qwen-dev", &qwen), ("claude-dev", "claude")]);
        let falha = opencode_falso(&core, &format!("{LISTA}\nsys.exit(1)"));
        let ausente = || comando(core.join("nao-existe"));
        for programas in [rodar(&falha), vec![ausente(), ausente()], vec![]] {
            let lidos = conferir_com(&core, &["qwen-dev", "claude-dev"], None, programas).await;
            assert_eq!(lidos.modelos["qwen-dev"], conferido(true, None));
            assert_eq!(lidos.modelos["claude-dev"], conferido(true, Some(true)));
        }
        // Fora do PATH, vale o da pasta dele.
        let pasta = Pasta::nova();
        let mut programas = rodar(&opencode_falso(&pasta, LISTA));
        programas.insert(0, ausente());
        let lidos = conferir_com(&core, &["qwen-dev"], None, programas).await;
        assert_eq!(lidos.modelos["qwen-dev"], conferido(true, Some(true)));
    }

    #[test]
    fn onde_procurar_o_opencode() {
        let programas = opencode();
        let programas = programas.iter().map(|p| p.as_std().get_program());
        let casa = std::env::home_dir().unwrap().join(".opencode/bin/opencode");
        let espera = ["opencode".into(), "opencode.cmd".into(), casa];
        assert_eq!(programas.map(PathBuf::from).collect::<Vec<_>>(), espera);
    }

    /// Só o `.cmd`: os outros dois poderiam achar o `opencode` de verdade.
    #[cfg(windows)]
    #[tokio::test]
    async fn o_opencode_do_npm_e_achado_no_path() {
        let core = core(&[("qwen-dev", &com_modelo("openrouter/x"))]);
        let falso = "@if not \"%1 %2\"==\"auth list\" exit /b 1\r\n@echo openrouter api\r\n";
        gravar(core.join("opencode.cmd"), falso);
        let mut npm = opencode().remove(1);
        npm.env("PATH", &*core);
        let lidos = conferir_com(&core, &["qwen-dev"], None, vec![npm]).await;
        assert_eq!(lidos.modelos["qwen-dev"], conferido(true, Some(true)));
    }

    /// Com o relógio do tokio parado, o tempo passa na hora; o processo é de verdade.
    #[tokio::test(start_paused = true)]
    async fn opencode_que_nao_volta_para_em_30_s() {
        let pasta = Pasta::nova();
        let opencode = opencode_falso(&pasta, "time.sleep(60)");
        let inicio = tokio::time::Instant::now();
        let espera = async {
            tokio::task::yield_now().await;
            while chamadas(&opencode).is_empty() {
                std::thread::sleep(Duration::from_millis(10));
            }
            tokio::time::advance(Duration::from_secs(29)).await;
            tokio::time::advance(Duration::from_secs(2)).await;
        };
        let leitura = async { (com_login(rodar(&opencode)).await, inicio.elapsed()) };
        let ((lidos, passou), ()) = tokio::join!(leitura, espera);
        assert_eq!(lidos, None);
        assert_eq!(passou, Duration::from_secs(31));
    }

    #[tokio::test]
    async fn continuar_e_reservas_ausentes_ou_estragados_ficam_vazios() {
        let core = core(&[]);
        let ler = async || {
            let lidos = conferir_com(&core, &[], None, vec![]).await;
            json!([lidos.continuar, lidos.reservas])
        };
        assert_eq!(ler().await, json!([{}, {}]));
        for estragado in ["{", "[]", r#"{"claude": "x"}"#] {
            gravar(core.join("pausa-continuar.json"), estragado);
            gravar(core.join("reservas.json"), estragado);
            assert_eq!(ler().await, json!([{}, {}]), "{estragado}");
        }
        gravar(
            core.join("pausa-continuar.json"),
            r#"{"claude": 1790000000}"#,
        );
        gravar(core.join("reservas.json"), r#"{"codex": 70}"#);
        assert_eq!(
            ler().await,
            json!([{"claude": 1_790_000_000.0}, {"codex": 70.0}])
        );
    }

    /// O `herdr-delegate` desta máquina e o Dux, com os mesmos templates e o mesmo `opencode` falso.
    #[tokio::test]
    #[ignore = "usa os scripts de verdade"]
    async fn login_igual_ao_do_herdr_delegate() {
        let comandos = [
            ("claude-dev", "claude".to_owned()),
            ("codex-dev", r#"codex -c '{"model":"openai/x"}'"#.to_owned()),
            ("deepseek-dev", PELO_OPENCODE.to_owned()),
            ("gratis-dev", com_modelo("opencode/x")),
            ("ollama-dev", com_modelo("ollama/x")),
            ("local-dev", com_modelo("lmstudio/x")),
            ("qwen-dev", com_modelo("openrouter/qwen/qwen3-coder")),
            ("grande-dev", com_modelo("Groq/x")),
            ("traco-dev", com_modelo("dux-teste/x")),
            ("sem-dev", com_modelo("dux-sem-login/x")),
        ];
        let com_comando = comandos.each_ref().map(|(t, c)| (*t, &**c));
        let todos = comandos.each_ref().map(|(t, _)| *t);
        let core = core(&com_comando);
        let lista = "print('Provedor Tipo\\r\\nOpenRouter api\\r\\ngroq oauth')";
        let opencode = opencode_falso(&core, lista);
        let chave = ("DUX_TESTE_API_KEY", "x");
        let lidos = conferir_com(&core, &todos, Some(chave), rodar(&opencode)).await;

        // Só a função e as linhas que acham o provedor: o script inteiro abriria um agente.
        let codigo = r#"
d=$1 pasta=$2; shift 2
PATH="$(cygpath -u "$pasta" 2>/dev/null || echo "$pasta"):$PATH"
eval "$(sed -n '/^provider_ready()/,/^}/p' "$d")"
for tpl in "$@"; do
  tfile="$pasta/templates/$tpl.md" prov=
  if grep -q '^command:.*opencode' "$tfile"; then
    eval "$(grep -m1 '^ *cmd=\$(sed' "$d")"
    eval "$(grep -m1 '^ *prov=' "$d")"
  fi
  provider_ready "$prov" && echo "$tpl true" || echo "$tpl false"
done"#;
        let casa = std::env::home_dir().unwrap();
        let saida = comando(bash().await)
            .args(["-c", codigo, "teste"])
            .arg(casa.join(".local/bin/herdr-delegate"))
            .arg(&*core)
            .args(todos)
            .env(chave.0, chave.1)
            .env_remove("OPENROUTER_API_KEY")
            .env_remove("GROQ_API_KEY")
            .output();
        let saida = String::from_utf8(saida.await.unwrap().stdout).unwrap();
        let do_dux = todos.map(|t| format!("{t} {}", lidos.modelos[t].login.unwrap()));
        assert_eq!(saida.lines().collect::<Vec<_>>(), do_dux);
        assert!(do_dux.contains(&"sem-dev false".to_owned()));
        assert!(do_dux.contains(&"qwen-dev true".to_owned()));
    }
}
