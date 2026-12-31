//! Atualizar o Dux com um agente trabalhando: o motor velho fica enquanto ele vive, e só depois sai.
#![cfg(windows)]

use std::fs;
use std::path::PathBuf;

use dux_lib::motores::MotorDux;
use serde_json::Value;

#[allow(dead_code)] // `motor_terminal` usa o resto.
#[path = "comum/motor.rs"]
mod motor;

use motor::ficha::{Estado, Ficha};
use motor::{BancaMotor, Saida, ate};

const NOVA: &str = "0.7.2";

/// Os programas de cada versão que está na pasta do motor.
fn programas(b: &BancaMotor) -> Vec<String> {
    let mut achados = Vec::new();
    for pasta in fs::read_dir(&b.raiz).unwrap().flatten() {
        let versao = pasta.file_name().into_string().unwrap();
        if versao == "terminais" {
            continue;
        }
        for programa in fs::read_dir(pasta.path()).unwrap().flatten() {
            let programa = programa.file_name().into_string().unwrap();
            achados.push(format!("{versao}/{programa}"));
        }
    }
    achados.sort();
    achados
}

fn os_dois(versao: &str) -> [String; 2] {
    ["dux-motor.exe", "hc.exe"].map(|p| format!("{versao}/{p}"))
}

fn sem_buraco(numeros: &[u32]) -> bool {
    numeros.windows(2).all(|par| par[1] == par[0] + 1)
}

/// O mesmo agente, no mesmo processo, e no meio do trabalho.
fn segue_trabalhando(b: &BancaMotor, antes: &Ficha) {
    let agora = b.ficha(&antes.address);
    assert_eq!(agora.status.as_deref(), Some("working"));
    assert_eq!(
        (agora.state, agora.processo, agora.versao),
        (Estado::Live, antes.processo, antes.versao.clone())
    );
}

#[tokio::test]
async fn trocar_de_versao() {
    let mut b = BancaMotor::nova();
    let trabalho = [
        ("AGENTE_FALSO", "rajada"),
        ("AGENTE_LINHAS", "100000"),
        ("AGENTE_PAUSA_MS", "20"),
    ];
    let antigo = b.abrir(&b.linha_do_agente(), &trabalho);
    let velha = b.versao;
    assert_eq!(antigo.versao, velha);
    b.ate_mostrar(&antigo.address, "linha 000020");

    // O Dux novo abre: prepara a pasta dele e limpa.
    let origem = PathBuf::from(env!("CARGO_BIN_EXE_dux-motor"));
    let dux = MotorDux::novo(b.raiz.clone(), origem, NOVA.into(), b.casa());
    dux.pronta().await.unwrap();
    // Daqui em diante quem pergunta é o `hc` novo, como o app.
    b.versao = NOVA;
    dux.arrumar().await;
    let todos = [os_dois(velha), os_dois(NOVA)].concat();
    assert_eq!(programas(&b), todos, "tirou o motor de quem trabalha");
    segue_trabalhando(&b, &antigo);

    let novo = b.agente("normal");
    assert_eq!(novo.versao, NOVA);
    assert_ne!(novo.address, antigo.address);
    b.ate_mostrar(&novo.address, "PRONTO");
    dux.arrumar().await;
    assert_eq!(programas(&b), todos);

    // Ele escreveu antes, durante e depois da troca, e nada se perdeu.
    let ja = b.saida(&antigo.address).numeros().len();
    let linhas = ate("seguir escrevendo", || {
        Some(b.saida(&antigo.address).numeros()).filter(|n| n.len() > ja + 50)
    });
    assert_eq!(linhas[0], 0);
    assert!(sem_buraco(&linhas), "{linhas:?}");
    segue_trabalhando(&b, &antigo);

    // O `hc` novo encerra o agente do motor velho, que só então sai, e lê o fim que ele deixou.
    b.hc_json(&["kill", &antigo.address]);
    let mut ler = b.hc(&["read", &antigo.address, "--lines", "200"]);
    let fim = Saida {
        cabeca: Value::Null,
        partida: Vec::new(),
        bytes: ler.output().unwrap().stdout,
    };
    let fim = fim.numeros();
    assert!(fim.last() >= linhas.last(), "{fim:?}");
    assert!(sem_buraco(&fim), "{fim:?}");
    ate("o Windows soltar o programa velho", || {
        let programa = b.raiz.join(velha).join("hc.exe");
        fs::File::options().write(true).open(programa).ok()
    });
    dux.arrumar().await;
    assert_eq!(programas(&b), os_dois(NOVA));
    let vivos = b.hc_json(&["ls"]);
    let vivos: Vec<_> = vivos["terminals"].as_array().unwrap().iter().collect();
    assert_eq!(vivos.len(), 1);
    assert_eq!(vivos[0]["address"], novo.address);
}
