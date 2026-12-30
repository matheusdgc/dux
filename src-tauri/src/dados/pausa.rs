//! A pausa de um modelo: a porcentagem do limite em que o Herdr pergunta antes de usá-lo. Quem grava é o `herdr-uso`.

use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use serde_json::{Map, Value};
use tokio::sync::Mutex;

use super::scripts::{ErroScript, LIMITE, pausas_por, rodar};

const INCERTO: &str = "Não deu para saber se gravou. Confira o número antes de tentar de novo.";

/// Uma mudança por vez: entre conferir, gravar e reler, nenhuma outra passa.
static VEZ: Mutex<()> = Mutex::const_new(());

pub struct MudancaDaPausa {
    pub modelo: String,
    /// `on`, `5h` ou `semana`.
    pub campo: String,
    /// O que a tela mostrava.
    pub de: Value,
    pub para: Value,
}

/// `core`: a pasta de dados do Herdr, onde o `script` grava. `false`: o campo não é mais o que a tela mostrava, e
/// nada foi gravado.
pub async fn mudar(m: MudancaDaPausa, script: &Path, core: &Path) -> Result<bool, String> {
    let para = m.para.to_string();
    // O nome do campo no arquivo, e o que o script recebe.
    let (campo, args) = match (&*m.campo, &m.para) {
        ("on", Value::Bool(ligada)) => ("on", vec![if *ligada { "on" } else { "off" }]),
        ("5h" | "semana", p) if !p.as_u64().is_some_and(|p| (1..=99).contains(&p)) => {
            return Err("A porcentagem é um número inteiro de 1 a 99.".into());
        }
        ("5h", _) => ("5 horas", vec!["5h", &para]),
        ("semana", _) => ("semana", vec!["semana", &para]),
        _ => return Err("Esta mudança na pausa não existe.".into()),
    };
    let _minha = VEZ.lock().await;
    let lidas = pausas_por(script).await;
    conferir_arquivo(&core.join("pausas.json"))?;
    let lidas = lidas.map_err(|e| format!("Não deu para conferir a pausa. {e}"))?;
    let pausa = lidas.get(&m.modelo).ok_or("Este modelo não tem pausa.")?;
    if pausa[campo] != m.de {
        return Ok(false);
    }
    // shortcut: o script não tem trava. Se o painel do Herdr gravar neste mesmo instante, vale a última gravação; só
    // fecha quando o herdr-uso usar uma.
    let args = [&["pausa", &m.modelo], &args[..]].concat();
    let gravou = rodar(script, &args, &[], LIMITE).await;
    if let Err(ErroScript::Tempo) = gravou {
        return Err(INCERTO.into());
    }
    let agora = pausas_por(script).await.map_err(|_| INCERTO)?;
    if agora[&m.modelo][campo] == m.para {
        return Ok(true);
    }
    let nao_guardou = "O Herdr não guardou a mudança. Tente de novo.";
    Err(gravou.map_or_else(|e| e.to_string(), |_| nao_guardou.into()))
}

/// O script lê como vazio o arquivo que não entende ou não consegue abrir, e gravaria por cima só o modelo mudado.
fn conferir_arquivo(arquivo: &Path) -> Result<(), String> {
    match fs::read(arquivo) {
        Ok(bytes) => serde_json::from_slice::<Map<String, Value>>(&bytes)
            .map(drop)
            .map_err(|_| "O arquivo das pausas está estragado, e gravar apagaria as dos outros modelos. Abra o Herdr e confira.".into()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Não deu para ler o arquivo das pausas: {e}.")),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::time::Duration;

    use serde_json::json;
    use tokio::time::sleep;

    use super::*;
    use crate::dados::scripts::herdr_uso;
    use crate::dados::teste::{Pasta, gravar};

    /// Um `herdr-uso` com o `pausas.json` ao lado. Anota o que recebe para gravar e, antes de gravar, faz o `antes`.
    fn falso(pausas: Option<&str>, antes: &str) -> Pasta {
        let pasta = Pasta::nova();
        let codigo = format!(
            "import json, os, sys, time
pasta = os.path.dirname(sys.argv[0])
arquivo = pasta + '/pausas.json'
try:
    pausas = json.load(open(arquivo, encoding='utf-8'))
except (OSError, ValueError):
    pausas = {{}}
args = sys.argv[1:]
if args == ['pausas']:
    padrao = {{'on': True, '5 horas': 80, 'semana': 80}}
    print(json.dumps({{m: {{**padrao, **pausas.get(m, {{}})}} for m in ['claude', 'codex']}}))
    sys.exit()
open(pasta + '/chamadas', 'a').write(' '.join(args) + ';')
{antes}
pausa = pausas.setdefault(args[1], {{}})
if len(args) == 3:
    pausa['on'] = args[2] == 'on'
else:
    pausa[{{'5h': '5 horas', 'semana': 'semana'}}[args[2]]] = int(args[3])
json.dump(pausas, open(arquivo, 'w', encoding='utf-8'))"
        );
        gravar(pasta.join("herdr-uso"), codigo);
        if let Some(pausas) = pausas {
            gravar(pasta.join("pausas.json"), pausas);
        }
        pasta
    }

    const DOIS: &str = r#"{"claude": {"on": true, "5 horas": 80, "semana": 75}, "codex": {"on": false, "semana": 60}}"#;

    async fn mudar_em(pasta: &Pasta, campo: &str, de: Value, para: Value) -> Result<bool, String> {
        let mudanca = MudancaDaPausa {
            modelo: "claude".into(),
            campo: campo.into(),
            de,
            para,
        };
        mudar(mudanca, &pasta.join("herdr-uso"), pasta).await
    }

    fn chamadas(pasta: &Path) -> String {
        fs::read_to_string(pasta.join("chamadas")).unwrap_or_default()
    }

    fn guardado(pasta: &Path) -> Value {
        serde_json::from_slice(&fs::read(pasta.join("pausas.json")).unwrap()).unwrap()
    }

    #[tokio::test]
    async fn grava_um_campo_so() {
        let pasta = falso(Some(DOIS), "");
        let mut espera = guardado(&pasta);
        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        assert_eq!(fim, Ok(true));
        assert_eq!(chamadas(&pasta), "pausa claude 5h 90;");
        espera["claude"]["5 horas"] = json!(90);
        assert_eq!(guardado(&pasta), espera);

        let fim = mudar_em(&pasta, "on", json!(true), json!(false)).await;
        assert_eq!(fim, Ok(true));
        assert_eq!(chamadas(&pasta), "pausa claude 5h 90;pausa claude off;");
        espera["claude"]["on"] = json!(false);
        assert_eq!(guardado(&pasta), espera);
    }

    #[tokio::test]
    async fn o_que_mudou_no_herdr_nao_e_pisado() {
        let pasta = falso(Some(r#"{"claude": {"5 horas": 70}}"#), "");
        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        assert_eq!(fim, Ok(false));
        assert_eq!(chamadas(&pasta), "");
    }

    #[tokio::test]
    async fn outro_campo_mudou_no_herdr() {
        let pasta = falso(Some(DOIS), "");
        // Depois de a tela ler 75.
        gravar(
            pasta.join("pausas.json"),
            DOIS.replace(r#""semana": 75"#, r#""semana": 60"#),
        );
        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        assert_eq!(fim, Ok(true));
        let claude = json!({"on": true, "5 horas": 90, "semana": 60});
        assert_eq!(guardado(&pasta)["claude"], claude);
    }

    #[tokio::test]
    async fn sem_o_arquivo_vale_o_padrao() {
        let pasta = falso(None, "");
        let fim = mudar_em(&pasta, "semana", json!(80), json!(65)).await;
        assert_eq!(fim, Ok(true));
        assert_eq!(guardado(&pasta), json!({"claude": {"semana": 65}}));
    }

    #[tokio::test]
    async fn arquivo_estragado_nao_e_gravado() {
        for estragado in [r#"{"claude": "#, "[]", ""] {
            let pasta = falso(Some(estragado), "");
            let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
            let motivo = "O arquivo das pausas está estragado, e gravar apagaria as dos outros modelos. Abra o Herdr e confira.";
            assert_eq!(fim, Err(motivo.into()), "{estragado:?}");
            assert_eq!(chamadas(&pasta), "");
            let ficou = fs::read(pasta.join("pausas.json")).unwrap();
            assert_eq!(ficou, estragado.as_bytes());
        }
        // Um que não dá para ler também: o script o leria como vazio.
        let pasta = falso(None, "");
        fs::create_dir(pasta.join("pausas.json")).unwrap();
        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        assert!(fim.is_err(), "{fim:?}");
        assert_eq!(chamadas(&pasta), "");
    }

    #[tokio::test]
    async fn recusa_o_que_nao_existe() {
        let pasta = falso(Some(DOIS), "");
        for (campo, para) in [
            ("mes", json!(90)),
            ("5 horas", json!(90)),
            ("5h", json!(0)),
            ("5h", json!(100)),
            ("semana", json!(80.5)),
            ("5h", json!("80")),
            ("5h", json!(true)),
            ("on", json!(90)),
        ] {
            let fim = mudar_em(&pasta, campo, json!(80), para.clone()).await;
            assert!(fim.is_err(), "{campo} {para}: {fim:?}");
        }
        let outro = MudancaDaPausa {
            modelo: "gemini".into(),
            campo: "5h".into(),
            de: json!(80),
            para: json!(90),
        };
        let fim = mudar(outro, &pasta.join("herdr-uso"), &pasta).await;
        assert!(fim.is_err(), "{fim:?}");
        assert_eq!(chamadas(&pasta), "");
    }

    #[tokio::test]
    async fn confere_depois_de_gravar() {
        let pasta = falso(Some(DOIS), "sys.exit()");
        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        let motivo = "O Herdr não guardou a mudança. Tente de novo.";
        assert_eq!(fim, Err(motivo.into()));
        // Se ele disse por quê, é isso que a tela mostra.
        let pasta = falso(Some(DOIS), "sys.exit('disco cheio')");
        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        assert!(fim.clone().unwrap_err().contains("disco cheio"), "{fim:?}");
    }

    #[tokio::test]
    async fn demora_nao_e_certeza() {
        let motivo =
            "Não deu para saber se gravou. Confira o número antes de tentar de novo.".to_owned();
        // Gravou, e a leitura de depois falhou.
        let pasta = falso(Some(DOIS), "open(arquivo, 'w').write('[]'); sys.exit()");
        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        assert_eq!(fim, Err(motivo.clone()));

        let pasta = falso(Some(DOIS), "time.sleep(60)");
        // O relógio só anda sozinho depois de o script começar a gravar.
        let adiantar = async {
            while chamadas(&pasta).is_empty() {
                sleep(Duration::from_millis(10)).await;
            }
            tokio::time::pause();
            tokio::time::advance(Duration::from_secs(21)).await;
        };
        let mudanca = mudar_em(&pasta, "5h", json!(80), json!(90));
        tokio::select! {
            fim = mudanca => assert_eq!(fim, Err(motivo)),
            _ = async { adiantar.await; std::future::pending::<()>().await } => {}
        }
    }

    #[tokio::test]
    async fn dois_cliques_gravam_um_por_vez() {
        let pasta = falso(Some(DOIS), "time.sleep(0.3)");
        let (a, b) = tokio::join!(
            mudar_em(&pasta, "5h", json!(80), json!(90)),
            mudar_em(&pasta, "5h", json!(80), json!(70)),
        );
        assert_eq!((a, b), (Ok(true), Ok(false)));
        assert_eq!(chamadas(&pasta), "pausa claude 5h 90;");
    }

    /// O Dux e o painel do Herdr, cada um mudando um campo do mesmo modelo. Só a cópia roda, e na pasta do teste.
    #[tokio::test]
    #[ignore = "usa uma cópia do script de verdade"]
    async fn a_pausa_com_uma_copia_do_script() {
        let pasta = Pasta::nova();
        fs::copy(herdr_uso(), pasta.join("copia.py")).unwrap();
        // O `mudar` não troca variáveis: quem põe a cópia nesta pasta é este script.
        let codigo = "import os, runpy, sys
pasta = os.path.dirname(os.path.abspath(sys.argv[0]))
for v in ['HERDR_CORE_DIR', 'APPDATA', 'USERPROFILE', 'HOME']:
    os.environ[v] = pasta
runpy.run_path(pasta + '/copia.py', run_name='__main__')";
        let script: PathBuf = pasta.join("herdr-uso");
        gravar(script.clone(), codigo);

        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        assert_eq!(fim, Ok(true));
        let pelo_herdr = crate::processo::comando("python")
            .arg(&script)
            .args(["pausa", "claude", "semana", "60"])
            .status()
            .await;
        assert!(pelo_herdr.unwrap().success());
        let fim = mudar_em(&pasta, "5h", json!(90), json!(80)).await;
        assert_eq!(fim, Ok(true));
        let claude = json!({"5 horas": 80, "semana": 60});
        assert_eq!(guardado(&pasta), json!({"claude": claude}));

        // O que o Dux chama de estragado é o que ele leria como vazio.
        gravar(pasta.join("pausas.json"), "{\"claude\": ");
        let fim = mudar_em(&pasta, "5h", json!(80), json!(90)).await;
        assert!(fim.unwrap_err().contains("estragado"));
    }
}
