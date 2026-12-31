//! O fim de um terminal: sempre chega, não deixa ninguém preso e não leva quem se soltou.
#![cfg(windows)]

use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::json;

#[allow(dead_code)] // `motor_terminal` usa o resto.
#[path = "comum/motor.rs"]
mod motor;

use motor::ficha::{Estado, Ficha};
use motor::sistema::prova;
use motor::{BancaMotor, ate, matar};

/// Um agente com estes filhos, e o número de cada um.
fn familia<const N: usize>(b: &BancaMotor, filhos: [&str; N]) -> (Ficha, [u32; N]) {
    let variaveis = [
        ("AGENTE_FALSO", "familia"),
        ("AGENTE_FAMILIA", &filhos.join(" ")),
    ];
    let f = b.abrir(&b.linha_do_agente(), &variaveis);
    let numero = |nome: &str, tela: &str| {
        let (_, resto) = tela.split_once(&format!("{nome}="))?;
        resto.split_once('.')?.0.parse().ok()
    };
    // Cada filho que começa diz `PRONTO`, e o agente também.
    let prontos = 1 + filhos.iter().filter(|n| comeca(n)).count();
    let tela = ate("todos prontos", || {
        let tela = b.saida(&f.address).texto();
        (tela.matches("PRONTO").count() >= prontos).then_some(tela)
    });
    (f, filhos.map(|nome| numero(nome, &tela).expect(nome)))
}

fn comeca(filho: &str) -> bool {
    !filho.starts_with("solto") && !filho.contains("parado") && filho != "proprio"
}

/// Encerra e diz quanto o segurador levou para sair.
fn encerrar(b: &BancaMotor, f: &Ficha) -> Duration {
    let desde = Instant::now();
    b.pedir(&f.address, json!({"op": "encerrar"}));
    assert_eq!(b.ate_terminar(f).state, Estado::Finished);
    desde.elapsed()
}

#[test]
fn quem_se_soltou_continua() {
    let levou = continua("solto");
    assert!(levou < Duration::from_secs(10), "{levou:?}");
}

#[test]
fn quem_tem_outro_terminal_continua() {
    continua("proprio");
}

/// Diz quanto o fim levou.
fn continua(filho: &str) -> Duration {
    let b = BancaMotor::nova();
    // Dois que não querem sair gastam o prazo todo: o Windows espera uns 5 s por cada um.
    let (f, [solto, lento, preso]) = familia(&b, [filho, "lento", "lento-2"]);
    let levou = encerrar(&b, &f);
    let (soltos, lentos) = (prova::vivo(solto), [lento, preso].map(prova::vivo));
    matar(solto);
    assert!(soltos, "o que se soltou morreu junto");
    assert_eq!(lentos, [false; 2]);
    levou
}

#[test]
fn ninguem_fica_sem_comecar() {
    let b = BancaMotor::nova();
    // Um segura o terminal; o outro, não, e só a pasta dele diz que ficou.
    let (f, presos) = familia(&b, ["parado", "solto-parado"]);
    let levou = encerrar(&b, &f);
    let sobraram = presos.map(prova::vivo);
    presos.into_iter().for_each(matar);
    assert_eq!(sobraram, [false; 2]);
    // Ninguém mais vai soltá-los: não há por que esperar o prazo.
    assert!(levou < Duration::from_secs(5), "{levou:?}");
}

#[test]
fn quem_chega_depois_do_aviso_sai() {
    let b = BancaMotor::nova();
    let f = b.agente("atrasado");
    let tela = b.ate_mostrar(&f.address, "PRONTO").texto();
    let (_, resto) = tela.split_once("tardio=").unwrap();
    let tardio: u32 = resto.split_once('.').unwrap().0.parse().unwrap();
    encerrar(&b, &f);
    let sobrou = prova::vivo(tardio);
    matar(tardio);
    assert!(!sobrou);
}

#[test]
fn um_programa_de_fora_nao_segura_o_fim() {
    let b = BancaMotor::nova();
    let (f, [lento]) = familia(&b, ["lento"]);
    let nota = b.pasta.join("ligado");
    b.pedir(&f.address, json!({"op": "encerrar"}));
    // Depois do aviso, enquanto o `lento` ainda segura o terminal.
    std::thread::sleep(Duration::from_secs(1));
    let mut intruso = Command::new(b.pasta.join("agente.exe"));
    intruso
        .env("AGENTE_FALSO", "intruso")
        .env("AGENTE_ALVO", lento.to_string())
        .env("AGENTE_NOTA", &nota)
        .stdout(Stdio::null());
    let mut intruso = intruso.spawn().unwrap();
    ate("o de fora se ligar", || nota.exists().then_some(()));
    let fim = b.ate_terminar(&f);
    let vivo = intruso.try_wait().unwrap().is_none();
    intruso.kill().unwrap();
    intruso.wait().unwrap();
    assert!(vivo, "não é deste terminal, e não cabe a ele encerrar");
    assert_eq!(fim.state, Estado::Finished);
}
