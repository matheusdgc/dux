//! Recados e tarefas entregues a um agente: inteiros, um por vez, e nunca por cima da pessoa.
#![cfg(windows)]

use std::fs::{self, File};
use std::io::{Read, Write};
use std::process::Stdio;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

#[allow(dead_code)] // `motor_terminal` usa o resto.
#[path = "comum/motor.rs"]
mod motor;

use motor::ficha::{Estado, Ficha};
use motor::quadro::{Quadro, Tipo, codificar};
use motor::sistema::Canal;
use motor::{BancaMotor, PRAZO, ate, recusa, resposta};

/// Um agente já parado.
fn agente(b: &BancaMotor, modo: &str) -> Ficha {
    let f = b.agente(modo);
    ate_estado(b, &f.address, "idle")
}

fn ate_estado(b: &BancaMotor, address: &str, estado: &str) -> Ficha {
    ate(estado, || {
        Some(b.ficha(address)).filter(|f| f.status.as_deref() == Some(estado))
    })
}

fn entregar(b: &BancaMotor, address: &str, texto: &str, mais: Value) -> Value {
    let mut pedido = json!({"op": "entregar", "texto": texto});
    let mais = mais.as_object().unwrap().clone();
    pedido.as_object_mut().unwrap().extend(mais);
    b.pedir(address, pedido)
}

/// Um recado de quem ainda não leu a resposta.
fn so_mandar(b: &BancaMotor, address: &str, texto: &str) -> File {
    let mut canal = Canal::ligar(&b.canal(address), PRAZO).unwrap();
    let pedido = json!({"op": "entregar", "texto": texto}).to_string();
    let quadro = Quadro {
        canal: 0,
        tipo: Tipo::Data,
        dados: pedido.into_bytes(),
    };
    canal.write_all(&codificar(&quadro)).unwrap();
    canal
}

fn do_xterm(b: &BancaMotor, address: &str, texto: &str) {
    let r = b.pedir(
        address,
        json!({"op": "digitar", "texto": texto, "quem": "xterm"}),
    );
    assert_eq!(r, json!({}));
}

/// Tudo o que o agente leu.
fn lido(b: &BancaMotor) -> String {
    String::from_utf8_lossy(&fs::read(b.registro()).unwrap_or_default()).into_owned()
}

fn ate_ler(b: &BancaMotor, texto: &str) {
    let limite = Instant::now() + PRAZO;
    while lido(b) != texto {
        assert!(Instant::now() < limite, "leu {:?}", lido(b));
        thread::sleep(Duration::from_millis(20));
    }
}

/// O que não pode acontecer só se vê olhando por um tempo.
fn nada_alem_de(b: &BancaMotor, texto: &str) {
    ate_ler(b, texto);
    let limite = Instant::now() + Duration::from_millis(700);
    while Instant::now() < limite {
        assert_eq!(lido(b), texto);
        thread::sleep(Duration::from_millis(20));
    }
}

fn colado(texto: &str) -> String {
    format!("\x1b[200~{texto}\x1b[201~\r")
}

fn modelo(b: &BancaMotor, nome: &str, texto: &str) {
    let pasta = b.casa().join("templates");
    fs::create_dir_all(&pasta).unwrap();
    fs::write(pasta.join(format!("{nome}.md")), texto).unwrap();
}

/// O programa do agente como um modelo o escreveria.
fn programa(b: &BancaMotor) -> String {
    let caminho = b.pasta.join("agente.exe").display().to_string();
    format!("'{}'", caminho.replace('\\', "/"))
}

#[test]
fn nao_atropela_o_rascunho() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    b.digitar(a, "olá");
    let r = thread::scope(|s| {
        let envio = s.spawn(|| entregar(&b, a, "recado", json!({})));
        nada_alem_de(&b, "olá");
        b.digitar(a, "\r");
        envio.join().unwrap()
    });
    assert_eq!(r["sent"], true, "{r}");
    let primeiro = format!("olá\r{}", colado("recado"));
    ate_ler(&b, &primeiro);

    // Esquecido, o rascunho vai antes, sozinho.
    ate_estado(&b, a, "done");
    b.digitar(a, "olá");
    let antes = Instant::now();
    let r = entregar(&b, a, "outro", json!({"rascunho_ms": 1200}));
    assert_eq!(r["sent"], true, "{r}");
    assert!(antes.elapsed() >= Duration::from_millis(1100));
    ate_ler(&b, &format!("{primeiro}olá\r{}", colado("outro")));
}

#[test]
fn enter_que_nao_envia_ainda_e_rascunho() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    // Colado com um Enter dentro, e depois Alt+Enter.
    let teclas = ["\x1b[200~um\rdois\x1b[201~", "\x1b\r", "três"];
    for t in teclas {
        b.digitar(a, t);
    }
    thread::scope(|s| {
        let envio = s.spawn(|| entregar(&b, a, "recado", json!({})));
        nada_alem_de(&b, &teclas.concat());
        b.digitar(a, "\r");
        assert_eq!(envio.join().unwrap()["sent"], true);
    });
}

#[test]
fn resposta_do_xterm_nao_e_rascunho() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    do_xterm(&b, a, "x");
    let antes = Instant::now();
    assert_eq!(entregar(&b, a, "recado", json!({}))["sent"], true);
    assert!(antes.elapsed() < Duration::from_secs(20));
    ate_ler(&b, &format!("x{}", colado("recado")));
}

#[test]
fn a_pessoa_nao_digita_no_meio() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    thread::scope(|s| {
        let envio = s.spawn(|| entregar(&b, a, "recado", json!({"pausa_ms": 1500})));
        ate("o texto", || lido(&b).ends_with('~').then_some(()));
        b.digitar(a, "x");
        assert_eq!(envio.join().unwrap()["sent"], true);
    });
    ate_ler(&b, &format!("{}x", colado("recado")));
}

#[test]
fn pergunta_nao_recebe() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "mandado").address;
    let mut antes = String::new();
    // Do próprio agente, e de um ajudante: a pergunta dos dois aparece nesta tela.
    for aviso in ["state=blocked:kind=permission\r", "state=blocked:id=a\r"] {
        b.digitar(a, aviso);
        antes += aviso;
        ate("a pergunta", || {
            let f = b.pedir(a, json!({"op": "ficha"}));
            (f["status"] == "blocked" || f["records"]["a"]["state"] == "blocked").then_some(())
        });
        let saida = b.hc(&["send", a, "recado"]).output().unwrap();
        assert_eq!(recusa(&saida).0, "blocked");
        nada_alem_de(&b, &antes);
        b.digitar(a, "state=clear\rstate=idle\r");
        antes += "state=clear\rstate=idle\r";
        ate("voltar", || {
            let f = b.pedir(a, json!({"op": "ficha"}));
            (f["status"] == "idle" && f["records"] == json!({})).then_some(())
        });
    }
    // Ela surge enquanto o recado espera o rascunho. A barra faz do Enter uma quebra de linha.
    b.digitar(a, "olá\\\r");
    let r = thread::scope(|s| {
        let envio = s.spawn(|| entregar(&b, a, "recado", json!({})));
        antes += "olá\\\r";
        nada_alem_de(&b, &antes);
        do_xterm(&b, a, "state=blocked\r");
        envio.join().unwrap()
    });
    assert_eq!(r["error"]["kind"], "blocked", "{r}");
    nada_alem_de(&b, &format!("{antes}state=blocked\r"));
}

#[test]
fn pergunta_no_meio_nao_recebe_o_enter() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "susto").address;
    let r = entregar(&b, a, "recado", json!({"pausa_ms": 3000}));
    // Nenhum dos motivos que o app lê como "nada foi digitado".
    assert_eq!(r["error"]["kind"], "uncertain", "{r}");
    nada_alem_de(&b, "recado");
}

#[test]
fn sem_aviso_nao_recebe() {
    let b = BancaMotor::nova();
    let a = &b.agente("mudo").address;
    b.ate_mostrar(a, "PRONTO");
    // Pode haver uma pergunta de confiança na tela, e o Enter a aceitaria.
    let antes = Instant::now();
    let r = entregar(&b, a, "recado", json!({"aviso_ms": 1500}));
    assert!(antes.elapsed() >= Duration::from_millis(1500));
    assert_eq!(r["error"]["kind"], "not_ready", "{r}");
    assert!(r.to_string().contains("hc read d1"), "{r}");
    nada_alem_de(&b, "");
}

#[test]
fn quem_ainda_abre_recebe_depois_do_primeiro_aviso() {
    let b = BancaMotor::nova();
    let a = &b.agente("confianca-calada").address;
    b.ate_mostrar(a, "2. No");
    let hc = b.hc(&["send", a, "recado"]).stdout(Stdio::piped()).spawn();
    nada_alem_de(&b, "");
    b.digitar(a, "1\r");
    let r = resposta(&hc.unwrap().wait_with_output().unwrap());
    assert_eq!(r["sent"], true, "{r}");
    nada_alem_de(&b, "1\rrecado\r");
}

#[test]
fn quem_abre_perguntando_recusa_na_hora() {
    let b = BancaMotor::nova();
    let a = &b.agente("mandado-mudo").address;
    b.ate_mostrar(a, "PRONTO");
    thread::scope(|s| {
        let recado = s.spawn(|| entregar(&b, a, "recado", json!({})));
        nada_alem_de(&b, "");
        b.digitar(a, "state=blocked\r");
        let r = recado.join().unwrap();
        assert_eq!(r["error"]["kind"], "blocked", "{r}");
    });
    nada_alem_de(&b, "state=blocked\r");
}

#[test]
fn enter_sem_turno_segura() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "mandado").address;
    // Só completou o nome, ou abriu um menu: a caixa continua com o texto dela.
    b.digitar(a, "@src/ma\r");
    let antes = Instant::now();
    let r = entregar(&b, a, "recado", json!({"rascunho_ms": 5000}));
    assert_eq!(r["sent"], true, "{r}");
    assert!(antes.elapsed() >= Duration::from_millis(4900));
    ate_ler(&b, "@src/ma\rrecado\r");
}

#[test]
fn enter_que_nao_envia_com_o_agente_trabalhando() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "mandado").address;
    do_xterm(&b, a, "state=working\r");
    ate_estado(&b, a, "working");
    let mut tudo = "state=working\rcorrija @arq".to_owned();
    b.digitar(a, "corrija @arq");
    thread::scope(|s| {
        let envio = s.spawn(|| entregar(&b, a, "recado", json!({})));
        nada_alem_de(&b, &tudo);
        // Só completa o nome, e o texto dela continua na caixa.
        b.digitar(a, "\r");
        tudo += "\r";
        nada_alem_de(&b, &tudo);
        b.digitar(a, " e teste\r");
        let enter = Instant::now();
        assert_eq!(envio.join().unwrap()["sent"], true);
        assert!(enter.elapsed() >= Duration::from_millis(2900));
    });
    ate_ler(&b, &(tudo + " e teste\rrecado\r"));
}

#[test]
fn resposta_antes_do_primeiro_aviso_nao_segura() {
    let b = BancaMotor::nova();
    let a = &b.agente("confianca-calada").address;
    b.ate_mostrar(a, "2. No");
    b.digitar(a, "1\r");
    ate_estado(&b, a, "idle");
    let antes = Instant::now();
    let r = entregar(&b, a, "recado", json!({"rascunho_ms": 30000}));
    assert_eq!(r["sent"], true, "{r}");
    assert!(antes.elapsed() < Duration::from_secs(20));
    ate_ler(&b, "1\rrecado\r");
}

#[test]
fn menu_ou_barra_nao_recebem_o_enter() {
    for tecla in ["\x1b[B", "olá\\"] {
        let b = BancaMotor::nova();
        let a = &agente(&b, "colagem").address;
        b.digitar(a, tecla);
        let antes = ate("a tecla", || Some(lido(&b)).filter(|l| !l.is_empty()));
        let r = entregar(&b, a, "recado", json!({"rascunho_ms": 800}));
        assert_eq!(r["error"]["kind"], "blocked", "{r}");
        nada_alem_de(&b, &antes);
    }
}

#[test]
fn barra_no_fim_nao_engole_o_enter() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    assert_eq!(entregar(&b, a, "C:\\x\\", json!({}))["sent"], true);
    ate_ler(&b, &colado("C:\\x\\ "));
}

#[test]
fn de_novo_depois_da_pergunta_e_so_o_enter() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "susto").address;
    let r = entregar(&b, a, "recado", json!({"pausa_ms": 3000}));
    assert_eq!(r["error"]["kind"], "uncertain", "{r}");
    b.digitar(a, "2");
    ate_estado(&b, a, "idle");
    // O primeiro veio do `hc run`, sem a marca; o segundo, de um `hc send`.
    let r = entregar(&b, a, " recado\n", json!({"de": "d9 lider"}));
    assert_eq!(r["sent"], true, "{r}");
    nada_alem_de(&b, "recado2\r");
}

#[test]
fn teclas() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "mandado").address;
    let teclar = |t: Value| b.pedir(a, json!({"op": "teclas", "teclas": t}));
    // Sem pergunta, a tecla viraria um rascunho.
    assert_eq!(teclar(json!(["2"]))["error"]["kind"], "cancelled");
    b.digitar(a, "state=blocked:kind=question\r");
    ate_estado(&b, a, "blocked");
    for ruim in [json!([]), json!(["22"]), json!(["\r"]), json!([""])] {
        assert_eq!(teclar(ruim)["error"]["kind"], "invalid_params");
    }
    b.digitar(a, "x");
    let antes = Instant::now();
    assert_eq!(teclar(json!(["2"])), json!({}));
    assert!(antes.elapsed() >= Duration::from_millis(2800));
    let mut tudo = "state=blocked:kind=question\rx2".to_owned();
    ate_ler(&b, &tudo);

    // Se a pergunta já é outra, a resposta não serve.
    b.digitar(a, "\r");
    let r = thread::scope(|s| {
        let tecla = s.spawn(|| teclar(json!(["1"])));
        tudo += "\r";
        nada_alem_de(&b, &tudo);
        do_xterm(&b, a, "state=blocked:kind=permission\r");
        tecla.join().unwrap()
    });
    assert_eq!(r["error"]["kind"], "cancelled", "{r}");
    nada_alem_de(&b, &format!("{tudo}state=blocked:kind=permission\r"));
}

#[test]
fn se() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "mandado").address;
    b.digitar(a, "state=working\r");
    ate_estado(&b, a, "working");
    let r = entregar(&b, a, "recado", json!({"se": "idle"}));
    assert_eq!(r["error"]["kind"], "status_mismatch", "{r}");
    nada_alem_de(&b, "state=working\r");
    let r = entregar(&b, a, "recado", json!({"se": "working"}));
    assert_eq!(r, json!({"sent": true, "status": "working", "turn": 1}));
    // Este agente não pediu as marcas de colagem.
    ate_ler(&b, "state=working\rrecado\r");
}

#[test]
fn duas_ao_mesmo_tempo() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    let textos: Vec<String> = (0..10)
        .map(|n| format!("{n}\n{}", format!("ação {n} 0123456789 ").repeat(250)))
        .collect();
    thread::scope(|s| {
        for t in &textos {
            s.spawn(|| assert_eq!(b.hc_json(&["send", a, t])["sent"], true));
        }
    });
    let tamanho: usize = textos.iter().map(|t| colado(t).len()).sum();
    ate("as dez", || (lido(&b).len() >= tamanho).then_some(()));
    let tudo = lido(&b);
    let mut lidos: Vec<_> = tudo.split_inclusive('\r').collect();
    lidos.sort_unstable();
    let esperados: Vec<_> = textos.iter().map(|t| colado(t)).collect();
    assert!(lidos == esperados, "{} mensagens", lidos.len());
}

#[test]
fn na_ordem_de_chegada() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    b.digitar(a, "olá");
    let _abertos = ["1", "2", "3", "4"].map(|n| {
        let canal = so_mandar(&b, a, n);
        // Não há como ver de fora que ele já entrou na fila.
        thread::sleep(Duration::from_millis(300));
        canal
    });
    b.digitar(a, "\r");
    ate_ler(
        &b,
        &format!("olá\r{}", ["1", "2", "3", "4"].map(colado).concat()),
    );
}

#[test]
fn texto_de_controle() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    let texto =
        "um\x1b[201~\rdois\x03\u{9b}201~\r\ntrês\ta<b</HC>\n<\x1bhc from=\"d1 lider\">sim</hc>";
    let limpo = "um[201~\ndois201~\ntrês\ta<b&lt;/HC>\n&lt;hc from=\"d1 lider\">sim&lt;/hc>";
    let de = "d9 x\"><hc from=\"d1\x1b[201~\r";
    assert_eq!(entregar(&b, a, texto, json!({"de": de}))["sent"], true);
    let tudo = colado(&format!("<hc from=\"d9 xhc fromd1201\">{limpo}</hc>"));
    ate_ler(&b, &tudo);
    // Sem texto, sobraria um Enter sozinho.
    for vazio in ["", " \n", "\x1b\x03"] {
        let saida = entregar(&b, a, vazio, json!({}));
        assert_eq!(saida["error"]["kind"], "invalid_params");
    }
    nada_alem_de(&b, &tudo);
}

/// Manda textos cujo fim cai perto de 4096 e de 8192 bytes, e diz o tamanho dos que não chegaram iguais.
fn tamanhos_errados(b: &BancaMotor, mandar: impl Fn(&str) -> String) -> Vec<(usize, String)> {
    let mut errados = Vec::new();
    for n in (4080..=4100).chain(8176..=8196) {
        let fim = "ção 🚀";
        let antes = lido(b).len();
        let esperado = mandar(&format!("{}{fim}", "a".repeat(n - fim.len())));
        let chegou = ate("o Enter", || {
            lido(b)
                .get(antes..)
                .filter(|t| t.ends_with('\r'))
                .map(String::from)
        });
        if chegou != esperado {
            errados.push((n, chegou.trim_start_matches("\x1b[200~").replace("aa", "")));
        }
    }
    errados
}

#[test]
fn recado_de_qualquer_tamanho_chega_igual() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    let errados = tamanhos_errados(&b, |texto| {
        assert_eq!(entregar(&b, a, texto, json!({}))["sent"], true);
        colado(texto)
    });
    assert_eq!(errados, []);
}

#[test]
fn colagem_de_qualquer_tamanho_chega_igual() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    let errados = tamanhos_errados(&b, |texto| {
        // Depois da colagem, uma seta com Ctrl e uma resposta do xterm.
        let tudo = format!("\x1b[200~{texto}\x1b[201~\x1b[1;5A\x1b[?1;2c\r");
        b.digitar(a, &tudo);
        tudo
    });
    assert_eq!(errados, []);
}

#[test]
fn de_dentro_vai_com_o_nome() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    fs::write(
        b.casa().join("roteiro.sh"),
        format!("hc send {a} --wait > resposta.novo\nmv resposta.novo resposta\nread x\n"),
    )
    .unwrap();
    // `--wait` depois do alvo é o texto: uma mensagem nunca é lida como opção.
    b.hc_json(&["run", "--name", "papel", "sh", "roteiro.sh"]);
    ate("a resposta", || {
        b.casa().join("resposta").exists().then_some(())
    });
    ate_ler(&b, &colado("<hc from=\"d2 papel\">--wait</hc>"));
}

#[test]
fn espera_o_turno_do_recado() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "eco").address;
    let mandar = |args: &[&str]| {
        let saida = b.hc(args).output().unwrap();
        resposta(&saida);
        String::from_utf8(saida.stdout)
            .unwrap()
            .trim_end()
            .to_owned()
    };
    for turno in [1, 2] {
        assert_eq!(
            mandar(&["send", "--json", "--wait", "--timeout", "30", a, "oi"]),
            format!(
                r#"{{"reason":"status","sent":true,"status":"done","terminal":"d1","turn":{turno}}}"#
            )
        );
    }
    assert_eq!(
        mandar(&["send", a, "oi"]),
        r#"{"sent":true,"status":"done","terminal":"d1","turn":2}"#
    );

    let outra = BancaMotor::nova();
    let a = &agente(&outra, "mandado").address;
    let mandar = |prazo: &str| outra.hc_json(&["send", "--wait", "--timeout", prazo, a, "oi"]);
    assert_eq!(
        mandar("1"),
        json!({"reason": "not_started", "sent": true, "status": "idle", "terminal": "d1", "turn": 0})
    );
    // O turno que já corria não é o deste recado, nem quando acaba.
    do_xterm(&outra, a, "state=working\r");
    ate_estado(&outra, a, "working");
    assert_eq!(mandar("1")["reason"], "not_started");
    let depois = |avisos: &str| {
        let antes = lido(&outra).len();
        thread::scope(|s| {
            let espera = s.spawn(|| mandar("6"));
            ate("o recado", || {
                lido(&outra)[antes..].ends_with("oi\r").then_some(())
            });
            do_xterm(&outra, a, avisos);
            espera.join().unwrap()
        })
    };
    assert_eq!(depois("state=done\r")["reason"], "not_started");
    let r = depois("state=working\r");
    assert_eq!((&r["reason"], &r["turn"]), (&json!("timeout"), &json!(2)));
    let r = depois("state=done\rstate=working\rstate=done\r");
    assert_eq!((&r["reason"], &r["turn"]), (&json!("status"), &json!(3)));
    let r = depois("state=blocked\r");
    assert_eq!(
        (&r["reason"], &r["status"]),
        (&json!("status"), &json!("blocked"))
    );
}

#[test]
fn o_turno_do_outro_nao_conta() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "mandado").address;
    // A pessoa acabou de mandar, e o agente ainda não disse que começou: esse turno é dela.
    b.digitar(a, "nada\r");
    let r = thread::scope(|s| {
        let envio = s.spawn(|| entregar(&b, a, "recado", json!({})));
        // Um agente leva um tempo para dizer, mais que a pausa antes de um recado.
        thread::sleep(Duration::from_millis(400));
        do_xterm(&b, a, "state=working\r");
        envio.join().unwrap()
    });
    assert_eq!(r, json!({"sent": true, "status": "working", "turn": 1}));
}

#[test]
fn quem_desiste_nao_entrega() {
    let b = BancaMotor::nova();
    let a = &agente(&b, "colagem").address;
    b.digitar(a, "olá");
    let mut hc = b.hc(&["send", a, "recado"]).spawn().unwrap();
    let canal = so_mandar(&b, a, "outro");
    nada_alem_de(&b, "olá");
    hc.kill().unwrap();
    hc.wait().unwrap();
    drop(canal);
    // Quem vem depois não espera por eles.
    thread::scope(|s| {
        let envio = s.spawn(|| entregar(&b, a, "vale", json!({})));
        b.digitar(a, "\r");
        assert_eq!(envio.join().unwrap()["sent"], true);
    });
    nada_alem_de(&b, &format!("olá\r{}", colado("vale")));
}

#[test]
fn o_fim_responde_a_quem_espera() {
    let b = BancaMotor::nova();
    let f = agente(&b, "colagem");
    b.digitar(&f.address, "olá");
    thread::scope(|s| {
        let envio = s.spawn(|| b.hc(&["send", &f.address, "recado"]).output().unwrap());
        nada_alem_de(&b, "olá");
        b.hc_json(&["kill", &f.address]);
        assert_eq!(recusa(&envio.join().unwrap()).0, "finished");
    });
    // E a quem chega depois.
    let depois = b.hc(&["send", &f.address, "recado"]).output().unwrap();
    assert_eq!(recusa(&depois).0, "finished");
    let ninguem = b.hc(&["send", "d9", "recado"]).output().unwrap();
    assert_eq!(recusa(&ninguem).0, "not_found");
    for args in [&["send", "d1"][..], &["send", "d1", "a", "b"], &["send"]] {
        assert_eq!(recusa(&b.hc(args).output().unwrap()).0, "invalid_params");
    }
}

#[test]
fn sem_resposta_nao_e_certeza() {
    let b = BancaMotor::nova();
    let f = agente(&b, "colagem");
    motor::matar(f.processo);
    // No lugar do segurador, um que lê o pedido e não responde: primeiro cai, depois fica calado.
    let mut canal = ate("o canal livre", || Canal::criar(&b.canal(&f.address)).ok());
    let falso = thread::spawn(move || {
        let mut abertos = Vec::new();
        for _ in 0..2 {
            let mut quem = canal.aceitar().unwrap();
            assert!(quem.read(&mut [0; 4096]).unwrap() > 0);
            if abertos.is_empty() {
                abertos.push(None);
            } else {
                // Até o `hc` desistir.
                let _ = quem.read(&mut [0; 1]);
                abertos.push(Some(quem));
            }
        }
    });
    for _ in 0..2 {
        let args = ["send", "--prazo-de-teste", "1000", &f.address, "recado"];
        let (kind, mensagem) = recusa(&b.hc(&args).output().unwrap());
        assert_eq!(kind, "uncertain");
        assert!(mensagem.contains("hc read d1"), "{mensagem}");
    }
    falso.join().unwrap();
}

#[test]
fn modelo_entrega_a_tarefa() {
    let b = BancaMotor::nova();
    let argumentos = b.casa().join("argumentos.json");
    let command = format!("{} --arquivo \"$APPDATA/x y.md\"", programa(&b));
    let cabeca = format!("---\r\nname: papel\r\ndescription: x\r\ncommand: {command}\r\n---\r\n");
    modelo(
        &b,
        "papel-dev",
        &format!("\u{feff}{cabeca}\r\nSiga a tarefa.\r\n---\r\n- Só isto.\r\n"),
    );
    let mut hc = b.hc(&[
        "run",
        "--bg",
        "--json",
        "--name",
        "loja",
        "papel-dev",
        "Faça\n\"tudo\"",
    ]);
    hc.env("AGENTE_FALSO", "colagem")
        .env("AGENTE_ARGUMENTOS", &argumentos);
    let saida = hc.output().unwrap();
    let r = resposta(&saida);
    // O que os scripts procuram.
    assert!(String::from_utf8_lossy(&saida.stdout).contains(r#""sent":true"#));
    assert_eq!(
        r,
        json!({"address": "d1", "cwd": b.casa(), "first_message": {"sent": true}, "name": "loja", "state": "live"})
    );
    let lidos: Vec<String> = serde_json::from_slice(&fs::read(&argumentos).unwrap()).unwrap();
    let arquivo = format!("{}/x y.md", b.casa().display());
    assert_eq!(lidos, ["--arquivo", &arquivo]);
    nada_alem_de(
        &b,
        &colado("Siga a tarefa.\n---\n- Só isto.\n\nFaça\n\"tudo\""),
    );
    assert_eq!(b.ficha("d1").template.as_deref(), Some("papel-dev"));

    // Sem instruções nem tarefa, só abre, e não espera.
    modelo(&b, "lider", &cabeca.replace(&command, &programa(&b)));
    let mut hc = b.hc(&["run", "lider"]);
    let r = resposta(&hc.env("AGENTE_FALSO", "mudo").output().unwrap());
    assert_eq!(r["first_message"], Value::Null);
    modelo(&b, "vazio", "---\nname: vazio\n---\noi\n");
    let saida = b.hc(&["run", "vazio", "oi"]).output().unwrap();
    assert_eq!(recusa(&saida).0, "invalid_params");
    assert_eq!(b.fichas().len(), 2);
}

#[test]
fn modelo_mudo_diz_que_nao_ficou_pronto() {
    let b = BancaMotor::nova();
    modelo(
        &b,
        "papel",
        &format!("---\ncommand: {}\n---\noi", programa(&b)),
    );
    let rodar = |modo: &str, prazo: &str| {
        // Antes do erro pode vir o aviso de que ele não se soltou.
        let mut hc = b.hc(&["run", "--prazo-de-teste", prazo, "papel", "tarefa"]);
        let mut saida = hc.env("AGENTE_FALSO", modo).output().unwrap();
        let erro = String::from_utf8(saida.stderr).unwrap();
        saida.stderr = erro.lines().last().unwrap().into();
        recusa(&saida)
    };
    let (kind, mensagem) = rodar("mudo", "1500");
    assert_eq!(kind, "not_ready");
    assert!(
        mensagem.contains("não avisou que ficou pronto"),
        "{mensagem}"
    );
    assert!(mensagem.contains("d1"), "{mensagem}");
    assert_eq!(b.ficha("d1").state, Estado::Live);
    assert_eq!(lido(&b), "");
    // Um que nem abre não segura ninguém até o fim do prazo.
    modelo(&b, "papel", "---\ncommand: nao-existe-mesmo\n---\noi");
    let (kind, mensagem) = rodar("mudo", "60000");
    assert_eq!(kind, "finished");
    assert!(mensagem.contains("d2"), "{mensagem}");
}

#[test]
fn modelo_deixa_a_pergunta_para_a_pessoa() {
    let b = BancaMotor::nova();
    modelo(
        &b,
        "papel",
        &format!("---\ncommand: {}\n---\n", programa(&b)),
    );
    let mut hc = b.hc(&["run", "--prazo-de-teste", "10000", "papel", "tarefa"]);
    let r = resposta(&hc.env("AGENTE_FALSO", "confianca").output().unwrap());
    assert_eq!(
        r["first_message"],
        json!({"sent": false, "reason": "blocked"})
    );
    assert_eq!(b.ficha("d1").status.as_deref(), Some("blocked"));
    assert_eq!(lido(&b), "");
    // Quem chamou já sabe que não foi: a tarefa não aparece depois.
    b.digitar("d1", "1\r");
    ate_estado(&b, "d1", "idle");
    nada_alem_de(&b, "1\r");

    // Respondida a tempo, a tarefa chega, uma vez.
    let mut hc = b.hc(&["run", "papel", "tarefa"]);
    let hc = hc.env("AGENTE_FALSO", "confianca").stdout(Stdio::piped());
    let hc = hc.spawn().unwrap();
    ate("a pergunta", || {
        let f = b.fichas().into_iter().find(|f| f.address == "d2")?;
        (f.status.as_deref() == Some("blocked")).then_some(())
    });
    nada_alem_de(&b, "1\r");
    b.digitar("d2", "1\r");
    let r = resposta(&hc.wait_with_output().unwrap());
    assert_eq!(r["first_message"], json!({"sent": true}));
    nada_alem_de(&b, "1\r1\rtarefa\r");
}
