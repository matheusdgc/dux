//! O app com o motor do Dux de verdade, do instalador ao fim do agente. O Herdr e o agente são falsos.
#![cfg(windows)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use dux_lib::comandos::Guarda;
use dux_lib::dados::pedidos::Caixa;
use dux_lib::hc::ligacao::Nucleo;
use dux_lib::lider::NovoLider;
use dux_lib::motores::MotorDux;
use dux_lib::painel::{Fontes, Painel};
use serde_json::{Value, json};
use tokio::time::sleep;

/// Se o teste cair no meio, nada do que ele abriu continua.
struct Limpeza(PathBuf);

impl Drop for Limpeza {
    fn drop(&mut self) {
        let fichas = fs::read_dir(self.0.join("motor/terminais"));
        for ficha in fichas.into_iter().flatten().flatten() {
            let ficha = ficha.path();
            if ficha.extension().is_some_and(|e| e == "json") {
                let mut hc = Command::new(self.0.join("motor/0.7.1/hc.exe"));
                _ = hc.arg("kill").arg(ficha.file_stem().unwrap()).output();
            }
        }
        _ = fs::remove_dir_all(&self.0);
    }
}

async fn ate(o_que: &str, mut serve: impl AsyncFnMut() -> bool) {
    let limite = Instant::now() + Duration::from_secs(60);
    while !serve().await {
        assert!(Instant::now() < limite, "não aconteceu: {o_que}");
        sleep(Duration::from_millis(50)).await;
    }
}

fn versoes(raiz: &Path) -> Vec<String> {
    let pastas = fs::read_dir(raiz).unwrap().flatten();
    let nomes = pastas.map(|p| p.file_name().into_string().unwrap());
    let mut nomes: Vec<_> = nomes.filter(|n| n != "terminais").collect();
    nomes.sort();
    nomes
}

#[test]
fn um_lider_do_comeco_ao_fim() {
    let pasta = std::env::temp_dir().join(format!("dux no app José {}", std::process::id()));
    let casa = pasta.join("casa");
    fs::create_dir_all(&casa).unwrap();
    let _limpeza = Limpeza(pasta.clone());
    for var in [
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "HERDR_CORE_DIR",
    ] {
        // SAFETY: é o único teste deste programa, e ainda não há outra thread que leia o ambiente.
        unsafe { std::env::set_var(var, &casa) };
    }
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(do_comeco_ao_fim(&pasta));
}

async fn do_comeco_ao_fim(pasta: &Path) {
    let (loja, core, raiz) = (pasta.join("loja"), pasta.join("core"), pasta.join("motor"));
    fs::create_dir_all(&loja).unwrap();
    fs::create_dir_all(core.join("templates")).unwrap();
    // O motor com outro nome é o agente falso dos testes dele.
    let origem = PathBuf::from(env!("CARGO_BIN_EXE_dux-motor"));
    let agente = pasta.join("agente.exe");
    fs::copy(&origem, &agente).unwrap();
    let agente = agente.to_str().unwrap().replace('\\', "/");
    let modelo = format!("---\ncommand: \"{agente}\"\n---\n");
    fs::write(core.join("templates/cto.md"), modelo).unwrap();
    fs::write(
        pasta.join("estado.json"),
        json!({"projetos": [loja]}).to_string(),
    )
    .unwrap();
    let foto = json!({"channel": 5, "seq": 1, "terminals": []});
    let doc = json!({"version": 1, "value": null});
    let roteiro =
        json!({"respostas": {"events.subscribe": {"result": foto}, "doc.get": {"result": doc}}});
    let falso = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/falso_hc.py");
    let herdr = Nucleo::novo("python", vec![falso.into(), roteiro.to_string()]);
    // O de um Dux que ainda não preparou a pasta dele.
    let mais_novo = MotorDux::novo(
        raiz.clone(),
        origem.clone(),
        "0.7.2".into(),
        pasta.join("casa"),
    );
    let motor = MotorDux::novo(raiz.clone(), origem, "0.7.1".into(), pasta.join("casa"));
    let painel = Painel::novo(herdr, motor);
    let guarda = Guarda::abrir(pasta.join("estado.json"));
    let caixa = Caixa::abrir(pasta.join("pedidos.json"), pasta.join("pedidos.md"));
    let nenhum = pasta.join("nenhum.py");
    let fontes = Fontes {
        herdr_runs: nenhum.clone(),
        herdr_uso: nenhum.clone(),
        herdr_retomar: nenhum,
        core: core.clone(),
    };
    let passos = async {
        ate("o Herdr", async || {
            painel.atual().conexao["ok"] == true && painel.atual().volta["rodando"] == false
        })
        .await;
        assert!(!raiz.exists(), "mexeu na pasta com a chave desligada");
        painel.ligar_motor(&guarda, &|_, _| {}, true).await.unwrap();
        assert_eq!(versoes(&raiz), ["0.7.1"]);

        let abrir = || {
            let pedido = json!({"pasta": loja, "sub": null, "tipo": "cto", "frente": "", "nome": "cto-loja",
                "mensagem": "Oi"});
            let pedido: NovoLider = serde_json::from_value(pedido).unwrap();
            painel.abrir_lider(&guarda, &core, pedido)
        };
        let aberto = abrir().await.unwrap();
        assert!(aberto.terminal.starts_with('d') && !aberto.ja_aberto);
        assert_eq!(abrir().await.unwrap().terminal, aberto.terminal);
        let na_lista = |state: &str| {
            let lista = painel.atual().terminais;
            let mut lista = lista.as_array().into_iter().flatten().cloned();
            lista.any(|t: Value| t["address"] == *aberto.terminal && t["state"] == state)
        };
        assert!(na_lista("live"));
        let ligacao = painel.ligacao_de(&aberto.terminal);
        ate("a tela", async || {
            let tela = ligacao.ler_tela(&aberto.terminal, 10).await.unwrap();
            tela.contains("agente ")
        })
        .await;

        // Um Dux mais novo só tira a versão que ninguém usa.
        painel
            .ligar_motor(&guarda, &|_, _| {}, false)
            .await
            .unwrap();
        fs::create_dir(raiz.join("0.7.0")).unwrap();
        for nome in ["hc.exe", "dux-motor.exe"] {
            fs::copy(raiz.join("0.7.1/hc.exe"), raiz.join("0.7.0").join(nome)).unwrap();
        }
        ate("a limpeza da que ninguém usa", async || {
            mais_novo.arrumar().await;
            versoes(&raiz) == ["0.7.1"]
        })
        .await;
        assert!(na_lista("live"));

        let encerrar = async |ms| painel.encerrar_terminal(&aberto.terminal, ms).await;
        let outro = aberto.created_ms.map(|ms| ms + 1);
        assert!(encerrar(outro).await.is_err());
        assert!(na_lista("live"));
        assert_eq!(encerrar(aberto.created_ms).await, Ok(()));
        assert_eq!(encerrar(aberto.created_ms).await, Ok(()));
        ate("o fim na lista", async || na_lista("finished")).await;
    };
    tokio::select! {
        _ = painel.acompanhar(&guarda, &caixa, &fontes, |_, _| {}) => panic!("parou"),
        () = passos => {}
    }
    drop(painel);
    // Com a ligação do Dux fechada e sem agente, a versão velha sai.
    ate("a limpeza", async || {
        mais_novo.arrumar().await;
        versoes(&raiz).is_empty()
    })
    .await;
}
