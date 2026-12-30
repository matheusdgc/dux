//! O que o agente diz de si, visto por quem pergunta ao segurador.
#![cfg(windows)]

use std::io::Write;
use std::os::windows::fs::OpenOptionsExt;
use std::time::{Duration, Instant};
use std::{fs, thread};

use serde_json::{Value, json};

#[allow(dead_code)] // `motor_terminal` usa o resto.
#[path = "comum/motor.rs"]
mod motor;

use motor::ficha::Ficha;
use motor::quadro::{Quadro, Tipo, codificar};
use motor::sistema::{Canal, prova};
use motor::{BancaMotor, PRAZO, ate};

/// Um agente que manda os avisos que o teste digita, já parado.
fn mandado(b: &BancaMotor) -> Ficha {
    let f = b.agente("mandado");
    ate("o primeiro aviso", || {
        (b.ficha(&f.address).status.as_deref() == Some("idle")).then_some(())
    });
    f
}

fn esperar(b: &BancaMotor, address: &str, depois_do_turno: Option<u64>, prazo_ms: u64) -> Value {
    let pedido = json!({"op": "esperar", "depois_do_turno": depois_do_turno, "prazo_ms": prazo_ms});
    b.pedir(address, pedido)
}

const FOLGA: u64 = 30_000;

#[test]
fn responde_a_pergunta() {
    let b = BancaMotor::nova();
    let f = b.agente("curioso");
    let resposta =
        "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";
    let lido = || fs::read_to_string(b.registro()).unwrap_or_default();
    ate("a resposta", || {
        (lido().len() >= resposta.len()).then_some(())
    });
    b.digitar(&f.address, "olá\r");
    ate("o Enter", || lido().ends_with('\r').then_some(()));
    assert_eq!(lido(), format!("{resposta}olá\r"));
}

#[test]
fn ficha_presa_nao_para_a_leitura() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let disco = b.raiz.join("terminais").join(format!("{}.json", f.address));
    // Como o `open` do Python: lê sem deixar ninguém trocar. Cada gravação insiste por 2 s.
    let leitor = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&disco)
        .unwrap();
    let muitas = "state=working\rstate=done\r".repeat(20);
    b.digitar(&f.address, &format!("{muitas}linhas\r"));
    b.ate_mostrar(&f.address, "fim 40");
    ate("os 20 turnos", || {
        (b.pedir(&f.address, json!({"op": "ficha"}))["turn"] == 20).then_some(())
    });
    drop(leitor);
    // Solta, o disco alcança.
    ate("gravar", || {
        let f = b.ficha(&f.address);
        (f.turn == 20 && f.status.as_deref() == Some("done")).then_some(())
    });
}

#[test]
fn turnos() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    assert_eq!(b.ficha(&f.address).turn, 0);
    b.digitar(
        &f.address,
        "state=idle\rstate=working\rstate=blocked:kind=permission\rstate=working\rstate=done\rstate=working\r",
    );
    // Pela ficha no disco, que é o que o `ls` e o app leem.
    let agora = ate("o segundo turno", || {
        Some(b.ficha(&f.address)).filter(|f| f.turn == 2)
    });
    assert_eq!(agora.status.as_deref(), Some("working"));
    assert_eq!(agora.status_kind, None);
    assert!(agora.status_ms >= Some(agora.created_ms));
}

#[test]
fn espera_a_mudanca() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let a = &f.address;

    // Parado, mas o turno pedido ainda não veio.
    let r = esperar(&b, a, Some(0), 200);
    assert_eq!(
        (&r["esgotou"], &r["status"]),
        (&json!(true), &json!("idle"))
    );
    // Sem turno, parado já basta.
    let r = esperar(&b, a, None, FOLGA);
    assert_eq!((&r["esgotou"], &r["turn"]), (&Value::Null, &json!(0)));

    b.digitar(a, "state=working\r");
    ate("trabalhar", || (b.ficha(a).turn == 1).then_some(()));
    let r = esperar(&b, a, None, 200);
    assert_eq!(
        (&r["esgotou"], &r["status"]),
        (&json!(true), &json!("working"))
    );

    // Quem já esperava volta quando muda. O OpenCode termina assim, sem `done`.
    let r = thread::scope(|s| {
        let espera = s.spawn(|| esperar(&b, a, Some(0), FOLGA));
        ate_ligar(&b, a, 1);
        b.digitar(a, "state=clear\rstate=idle\r");
        espera.join().unwrap()
    });
    assert_eq!(
        (&r["esgotou"], &r["status"]),
        (&Value::Null, &json!("idle"))
    );
    assert_eq!(r["turn"], 1);

    // O turno inteiro passou antes de a espera chegar: ela não o perde.
    b.digitar(a, "state=working\rstate=done\r");
    ate("terminar", || {
        (b.ficha(a).status.as_deref() == Some("done")).then_some(())
    });
    let antes = Instant::now();
    let r = esperar(&b, a, Some(1), FOLGA);
    assert_eq!((&r["turn"], &r["status"]), (&json!(2), &json!("done")));
    assert!(antes.elapsed() < Duration::from_secs(FOLGA / 2000));
}

/// Espera `n` pedidos presos no segurador, além de quem conta e da ponta livre.
fn ate_ligar(b: &BancaMotor, address: &str, n: u32) {
    ate("os pedidos chegarem", || {
        (pontas(b, address) >= n + 2).then_some(())
    });
}

fn pontas(b: &BancaMotor, address: &str) -> u32 {
    prova::pontas(&Canal::ligar(&b.canal(address), PRAZO).unwrap()).unwrap()
}

#[test]
fn em_pergunta_volta_na_hora() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    // "answer: Posso? (Sim · Não)"
    b.digitar(
        &f.address,
        "state=blocked:kind=question:msg=YW5zd2VyOiBQb3Nzbz8gKFNpbSDCtyBOw6NvKQ==\r",
    );
    // Mesmo sem o turno pedido: ele não vem enquanto ninguém responde.
    let r = esperar(&b, &f.address, Some(7), FOLGA);
    assert_eq!(r["esgotou"], Value::Null);
    assert_eq!(
        (&r["status"], &r["status_kind"], &r["status_msg"]),
        (
            &json!("blocked"),
            &json!("question"),
            &json!("answer: Posso? (Sim · Não)")
        )
    );
    // O que a espera disse já está no disco, menos a mensagem, que nunca vai para lá.
    assert_eq!(b.ficha(&f.address).status.as_deref(), Some("blocked"));
    let disco = b.raiz.join("terminais").join(format!("{}.json", f.address));
    let disco = fs::read_to_string(disco).unwrap();
    assert!(!disco.contains("Posso"), "{disco}");
}

#[test]
fn ajudante_nao_muda_o_terminal() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    b.digitar(
        &f.address,
        "state=working:id=a\rstate=blocked:kind=auth:id=a/b\rstate=done:id=c\r",
    );
    let ver = || b.pedir(&f.address, json!({"op": "ficha"}));
    let r = ate("os ajudantes", || {
        Some(ver()).filter(|r| r["records"]["c"]["state"] == "done")
    });
    assert_eq!((&r["status"], &r["turn"]), (&json!("idle"), &json!(0)));
    assert_eq!(
        r["records"]["a/b"],
        json!({"state": "blocked", "kind": "auth", "msg": null})
    );
    // Apagar um leva os que estão dentro dele, e só eles.
    b.digitar(&f.address, "state=clear:id=a\rstate=done\r");
    let r = ate("apagar", || Some(ver()).filter(|r| r["status"] == "done"));
    let sobrou: Vec<_> = r["records"].as_object().unwrap().keys().collect();
    assert_eq!(sobrou, ["c"]);
}

#[test]
fn terminou_espera_a_tela() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    b.digitar(&f.address, "state=working\rstate=done\rlinhas\r");
    let r = esperar(&b, &f.address, Some(0), FOLGA);
    assert_eq!(
        (&r["esgotou"], &r["status"]),
        (&Value::Null, &json!("done"))
    );
    let tela = b.saida(&f.address).texto();
    assert!(tela.contains("fim 40"), "voltou antes da tela");
}

#[test]
fn o_fim_do_terminal_acorda_quem_espera() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    b.digitar(&f.address, "state=working\r");
    ate("trabalhar", || {
        (b.ficha(&f.address).turn == 1).then_some(())
    });
    thread::scope(|s| {
        let esperas: Vec<_> = (0..5)
            .map(|_| s.spawn(|| esperar(&b, &f.address, None, FOLGA)))
            .collect();
        ate_ligar(&b, &f.address, 5);
        b.pedir(&f.address, json!({"op": "encerrar"}));
        for e in esperas {
            let r = e.join().unwrap();
            assert_eq!(
                (&r["state"], &r["esgotou"]),
                (&json!("finished"), &Value::Null)
            );
            // Quem caiu no meio não está trabalhando.
            assert_eq!(r["status"], Value::Null);
        }
    });
    assert_eq!(b.ate_terminar(&f).status, None);
}

#[test]
fn quem_desiste_da_espera_nao_deixa_nada() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let pedido = codificar(&Quadro {
        canal: 0,
        tipo: Tipo::Data,
        dados: json!({"op": "esperar", "depois_do_turno": 9, "prazo_ms": u64::MAX})
            .to_string()
            .into_bytes(),
    });
    let desistem: Vec<_> = (0..20)
        .map(|_| {
            let mut c = Canal::ligar(&b.canal(&f.address), PRAZO).unwrap();
            c.write_all(&pedido).unwrap();
            c
        })
        .collect();
    ate_ligar(&b, &f.address, 20);
    // Os que esperam não atrapalham os outros.
    b.digitar(&f.address, "state=working\r");
    ate("trabalhar", || {
        (b.ficha(&f.address).turn == 1).then_some(())
    });
    drop(desistem);
    // Ficam a livre, a de quem conta e talvez a do último pedido, ainda saindo.
    ate("soltar todos", || {
        (pontas(&b, &f.address) <= 3).then_some(())
    });
}
