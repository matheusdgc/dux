//! O ai-memory do computador: responde, está parado ou não existe. O Dux só lê o estado dele.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tokio::time::timeout;

use super::modelos::sem_cores;
use crate::processo::comando;

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "estado", rename_all = "snake_case")]
pub enum Memoria {
    SemPrograma,
    /// `esperando`: as anotações que ainda não entraram. `None` é o que a resposta não trouxe.
    Funcionando {
        versao: Option<String>,
        esperando: Option<u64>,
    },
    SemResposta,
    /// O `motivo` vai para a tela.
    Parada {
        motivo: String,
    },
}

pub fn programa() -> Option<PathBuf> {
    achar(|v| std::env::var_os(v))
}

/// O `AI_MEMORY_CMD` é só dos testes e troca a busca inteira: um caminho errado nele não pode cair no ai-memory da
/// pessoa. A pasta do instalador entra porque um Dux já aberto não vê o `PATH` novo.
fn achar(var: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    if let Some(trocado) = var("AI_MEMORY_CMD") {
        return Some(PathBuf::from(trocado)).filter(|p| p.is_file());
    }
    let path = var("PATH").unwrap_or_default();
    let no_path = std::env::split_paths(&path).map(|p| p.join("ai-memory.exe"));
    let instalado =
        var("LOCALAPPDATA").map(|p| PathBuf::from(p).join(r"Programs\ai-memory\ai-memory.exe"));
    // Um caminho relativo dependeria da pasta em que o Dux abriu.
    no_path
        .chain(instalado)
        .find(|p| p.is_absolute() && p.is_file())
}

/// Pergunta ao `ai-memory status`, que passa pelo banco: o endereço de saúde dele diz "ok" mesmo com o banco parado.
/// Da resposta só saem a versão e a fila, porque ela traz caminhos com o nome da pessoa.
pub async fn ler(programa: Option<&Path>, limite: Duration) -> Memoria {
    let Some(programa) = programa else {
        return Memoria::SemPrograma;
    };
    let mut status = comando(programa);
    status.args(["status", "--json"]).stdin(Stdio::null());
    // No estouro, o `output` é largado e leva o processo junto (`kill_on_drop`).
    let saida = match timeout(limite, status.output()).await {
        Err(_) => return Memoria::SemResposta,
        Ok(Err(e)) => {
            let motivo = format!("O programa não abriu: {e}.");
            return Memoria::Parada { motivo };
        }
        Ok(Ok(saida)) => saida,
    };
    if !saida.status.success() {
        let erro = sem_cores(&String::from_utf8_lossy(&saida.stderr));
        let motivo = erro.lines().find_map(|l| l.strip_prefix("Error:"));
        let motivo = motivo.map(str::trim).filter(|m| !m.is_empty());
        let codigo = saida.status.code().unwrap_or(-1);
        return Memoria::Parada {
            motivo: motivo.map_or_else(
                || format!("O programa saiu com o código {codigo}."),
                str::to_owned,
            ),
        };
    }
    // Outra versão pode responder em outro formato, e continua funcionando.
    let lido: Value = serde_json::from_slice(&saida.stdout).unwrap_or_default();
    Memoria::Funcionando {
        versao: lido["version"].as_str().map(str::to_owned),
        esperando: lido["spool"]["pending"].as_u64(),
    }
}

#[cfg(all(test, windows))]
mod tests {
    use std::env::join_paths;
    use std::fs::{self, File};
    use std::os::windows::fs::OpenOptionsExt;
    use std::thread::sleep;

    use serde_json::json;

    use super::*;
    use crate::dados::teste::{Pasta, gravar};

    const PRAZO: Duration = Duration::from_secs(20);

    /// Um `ai-memory` que só atende ao `status --json`.
    fn falso(pasta: &Path, saida: &str, erro: &str, codigo: i32) -> PathBuf {
        gravar(pasta.join("saida.txt"), saida);
        gravar(pasta.join("erro.txt"), erro);
        let caminho = pasta.join("falso.cmd");
        let roteiro = [
            "@echo off",
            r#"if not "%*"=="status --json" exit 9"#,
            r#"type "%~dp0saida.txt""#,
            r#"type "%~dp0erro.txt" 1>&2"#,
            &format!("exit {codigo}"),
        ];
        gravar(caminho.clone(), roteiro.join("\r\n"));
        caminho
    }

    async fn lida(saida: &str, erro: &str, codigo: i32) -> Memoria {
        let pasta = Pasta::nova();
        ler(Some(&falso(&pasta, saida, erro, codigo)), PRAZO).await
    }

    fn parada(motivo: &str) -> Memoria {
        Memoria::Parada {
            motivo: motivo.into(),
        }
    }

    #[tokio::test]
    async fn funcionando() {
        let completa = r#"{"version":"3.8.4","spool":{"pending":12}}"#;
        let estranha = r#"{"version":3,"spool":{"pending":"12"}}"#;
        for (saida, versao, esperando) in [
            (completa, Some("3.8.4"), Some(12)),
            ("{}", None, None),
            (estranha, None, None),
            ("tudo certo", None, None),
        ] {
            let versao = versao.map(str::to_owned);
            let esperada = Memoria::Funcionando { versao, esperando };
            assert_eq!(lida(saida, "", 0).await, esperada, "{saida}");
        }
    }

    /// Com o relógio do tokio parado, o prazo só passa depois que o programa começou.
    #[tokio::test(start_paused = true)]
    async fn banco_parado() {
        let pasta = Pasta::nova();
        let (programa, aberto) = (pasta.join("falso.cmd"), pasta.join("aberto"));
        // Uns 30 s sem abrir outro processo, que o fim do `cmd` deixaria vivo. Segura o arquivo enquanto vive.
        let roteiro = "@(\r\nfor /l %%i in (1,1,50000000) do @rem\r\n) >\"%~dp0aberto\"";
        gravar(programa.clone(), roteiro);
        let limite = Duration::from_millis(300);
        let passar = async {
            for _ in 0..1000 {
                if aberto.exists() {
                    break;
                }
                sleep(Duration::from_millis(10));
            }
            assert!(aberto.exists(), "o programa não começou");
            tokio::time::advance(limite * 2).await;
        };
        let (memoria, ()) = tokio::join!(ler(Some(&programa), limite), passar);
        assert_eq!(memoria, Memoria::SemResposta);
        // Só abre sem dividir com ninguém depois que o processo acabou.
        let morreu = || {
            let mut sozinho = File::options();
            sozinho.read(true).share_mode(0).open(&aberto).is_ok()
        };
        let acabou = (0..50).any(|_| {
            sleep(Duration::from_millis(100));
            morreu()
        });
        assert!(acabou, "seguiu vivo");
    }

    #[tokio::test]
    async fn servidor_fora() {
        let registro = "\u{1b}[2m2026-12-30\u{1b}[0m \u{1b}[31mERROR\u{1b}[0m sem Error: aqui\r\n";
        for erro in [
            "Error: connection refused\r\n\r\nCaused by:\r\n    os error 10061\r\n",
            "\u{1b}[1;31mError:\u{1b}[0m connection refused\nError: outro\n",
        ] {
            let memoria = lida("", &format!("{registro}{erro}"), 1).await;
            assert_eq!(memoria, parada("connection refused"));
        }
        for erro in ["", registro, "Error: \r\n"] {
            let memoria = lida("{}", erro, 3).await;
            assert_eq!(memoria, parada("O programa saiu com o código 3."));
        }
    }

    #[tokio::test]
    async fn sem_programa() {
        assert_eq!(ler(None, PRAZO).await, Memoria::SemPrograma);
        assert_eq!(
            json!(Memoria::SemPrograma),
            json!({"estado": "sem_programa"})
        );
    }

    #[tokio::test]
    async fn um_programa_que_nao_abre() {
        let pasta = Pasta::nova();
        let programa = pasta.join("ai-memory.exe");
        gravar(programa.clone(), "não é um programa");
        let Memoria::Parada { motivo } = ler(Some(&programa), PRAZO).await else {
            panic!("abriu");
        };
        assert!(motivo.starts_with("O programa não abriu: "), "{motivo}");
    }

    #[test]
    fn acha_depois_de_instalar() {
        let pasta = Pasta::nova();
        let [vazia, no_path, local] = ["vazia", "no path", "local"].map(|p| pasta.join(p));
        let path = join_paths([&vazia, &no_path]).unwrap();
        let achada = || {
            achar(|v| match v {
                "PATH" => Some(path.clone()),
                "LOCALAPPDATA" => Some(local.clone().into()),
                _ => None,
            })
        };
        // Nem uma pasta com o nome dele, nem um roteiro.
        fs::create_dir_all(vazia.join("ai-memory.exe")).unwrap();
        gravar(vazia.join("ai-memory.cmd"), "");
        assert_eq!(achada(), None);
        let instalado = local.join(r"Programs\ai-memory\ai-memory.exe");
        gravar(instalado.clone(), "");
        assert_eq!(achada(), Some(instalado));
        let do_path = no_path.join("ai-memory.exe");
        gravar(do_path.clone(), "");
        assert_eq!(achada(), Some(do_path.clone()));
        // Com a variável só vale o dela: uma prova nunca cai no ai-memory da pessoa.
        let falso = pasta.join("falso.cmd");
        let trocada = || {
            achar(|v| match v {
                "AI_MEMORY_CMD" => Some(falso.clone().into()),
                _ => Some(path.clone()),
            })
        };
        assert_eq!(trocada(), None);
        gravar(falso.clone(), "");
        assert_eq!(trocada(), Some(falso.clone()));
    }

    #[tokio::test]
    async fn nada_pessoal_sai() {
        let saida = r#"{"version":"3.8.4","data_dir":"C:\\Users\\Pessoa\\ai-memory",
            "db_path":"C:\\Users\\Pessoa\\ai-memory\\db.sqlite","spool":{"pending":0,"dir":"C:\\Users\\Pessoa"}}"#;
        assert_eq!(
            json!(lida(saida, "", 0).await),
            json!({"estado": "funcionando", "versao": "3.8.4", "esperando": 0})
        );
    }
}
