//! Um terminal do motor, do começo ao fim, com agente falso e raiz própria.
#![cfg(windows)]

use std::collections::HashSet;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Barrier;
use std::sync::mpsc::channel;
use std::thread;
use std::time::Duration;

use serde_json::json;

#[path = "comum/motor.rs"]
mod motor;

use motor::ficha::{self, Estado};
use motor::sistema::{self, Canal, prova};
use motor::{BancaMotor, PRAZO, ate, matar};

/// Até a ficha no disco dizer este estado.
fn ate_avisar(b: &BancaMotor, address: &str, estado: &str) {
    ate(estado, || {
        (b.ficha(address).status.as_deref() == Some(estado)).then_some(())
    });
}

fn em_sequencia(numeros: &[u32]) -> bool {
    numeros.windows(2).all(|par| par[1] == par[0] + 1)
}

/// Encerra o processo e tudo o que nasceu dele, também se o teste falhar.
struct Arvore(Child);

impl Drop for Arvore {
    fn drop(&mut self) {
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &self.0.id().to_string()])
            .output();
        let fim = self.0.wait().unwrap();
        assert!(
            !fim.success() || thread::panicking(),
            "saiu sozinho antes da hora"
        );
    }
}

#[test]
fn sobrevive_a_quem_abriu() {
    let b = BancaMotor::nova();
    fs::write(b.pasta.join("pedido.json"), b.pedido(&b.linha_do_agente())).unwrap();
    // Quem abriu continua vivo depois de abrir, como o app.
    let quem_abriu = b
        .comando("cmd.exe")
        .raw_arg(format!(
            r#"/d /s /c ""{}" abrir < ..\pedido.json > ..\abriu.json & echo pronto > ..\pronto.txt & ping -n 600 127.0.0.1 > nul""#,
            b.hc_exe().display()
        ))
        .envs([
            ("AGENTE_FALSO", "rajada"),
            ("AGENTE_LINHAS", "100000"),
            ("AGENTE_PAUSA_MS", "5"),
        ])
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let quem_abriu = Arvore(quem_abriu);
    ate("abrir", || {
        b.pasta.join("pronto.txt").exists().then_some(())
    });
    let antes = b.fichas().remove(0);
    assert_eq!(antes.state, Estado::Live);
    // O cargo e outros programas prendem os testes num grupo; fora de um, tem de estar solto.
    assert!(antes.solto || !sistema::fora_do_grupo().unwrap());
    let escritas = b
        .ate_mostrar(&antes.address, "linha 000020")
        .numeros()
        .len();

    drop(quem_abriu);

    let numeros = ate("seguir escrevendo", || {
        Some(b.saida(&antes.address).numeros()).filter(|n| n.len() > escritas + 50)
    });
    assert_eq!(numeros[0], 0);
    assert!(em_sequencia(&numeros));
    let depois = b.ficha(&antes.address);
    assert_eq!(
        (depois.state, depois.processo),
        (Estado::Live, antes.processo)
    );
}

/// Abre a partir de um processo preso num grupo, e diz também o que quem abriu leu de aviso.
fn abrir_num_grupo(b: &BancaMotor, deixa_sair: bool) -> (ficha::Ficha, String, prova::Grupo) {
    let mut hc = b.comando("cmd.exe");
    // Espera uma linha antes de abrir, para já estar no grupo.
    hc.raw_arg(format!(
        r#"/d /s /c "set /p x= & "{}" abrir < ..\pedido.json""#,
        b.hc_exe().display()
    ))
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    fs::write(b.pasta.join("pedido.json"), b.pedido(&b.linha_do_agente())).unwrap();
    let mut preso = hc.spawn().unwrap();
    let grupo = prova::Grupo::prender(&preso, deixa_sair).unwrap();
    std::io::Write::write_all(&mut preso.stdin.take().unwrap(), b"\r\n").unwrap();
    let saida = preso.wait_with_output().unwrap();
    let f = serde_json::from_slice(&saida.stdout).unwrap();
    (
        f,
        String::from_utf8_lossy(&saida.stderr).into_owned(),
        grupo,
    )
}

#[test]
fn sai_do_grupo_que_deixa() {
    let b = BancaMotor::nova();
    let (f, _, grupo) = abrir_num_grupo(&b, true);
    b.ate_mostrar(&f.address, "PRONTO");
    drop(grupo);
    // O agente responde depois de o grupo fechar.
    b.digitar(&f.address, "oi\r");
    b.ate_mostrar(&f.address, "RECEBI");
    assert_eq!(b.ficha(&f.address).state, Estado::Live);
}

#[test]
fn sem_saida_do_grupo_avisa() {
    let b = BancaMotor::nova();
    let (f, aviso, grupo) = abrir_num_grupo(&b, false);
    assert!(!f.solto);
    assert!(!b.ficha(&f.address).solto);
    assert!(aviso.contains("fecha junto"), "quem abriu precisa saber");

    // O aviso diz a verdade: fechado o grupo, o terminal cai.
    drop(grupo);
    ate("cair com o grupo", || {
        (b.ficha(&f.address).state == Estado::Lost).then_some(())
    });
}

#[test]
fn canal_so_do_usuario() {
    let b = BancaMotor::nova();
    let nome = b.canal(&b.agente("normal").address);
    let canal = Canal::ligar(&nome, motor::PRAZO).unwrap();
    let eu = prova::usuario().unwrap();
    // Dono e lista: só o usuário atual, sem herdar nada. O resto recusa quem tem menos confiança, como um navegador.
    assert_eq!(
        prova::lista_de_acesso(&canal).unwrap(),
        format!("O:{eu}D:P(A;;FA;;;{eu})S:AI(ML;;NWNR;;;ME)")
    );
    let segundo = Canal::criar(&nome).err().expect("um segundo dono");
    assert_eq!(segundo.kind(), std::io::ErrorKind::PermissionDenied);
}

#[test]
fn texto_chega_inteiro() {
    let b = BancaMotor::nova();
    let f = b.agente("normal");
    b.ate_mostrar(&f.address, "PRONTO");
    let mut grande = String::new();
    while grande.len() < 100 * 1024 {
        grande += &format!("{} ação não é ção; 👩‍💻🚀 日本語 | ", grande.len());
    }
    let mut esperado = String::new();
    for texto in ["olá, José: é ü ñ €", "👍🏽 e 🇧🇷", &grande] {
        b.digitar(&f.address, &format!("{texto}\r"));
        esperado += texto;
        esperado += "\r";
        ate("o agente ler", || {
            let lido = fs::read(b.registro()).unwrap_or_default();
            (lido.len() >= esperado.len()).then_some(())
        });
    }
    let lido = String::from_utf8(fs::read(b.registro()).unwrap()).unwrap();
    assert!(lido == esperado, "chegou diferente");
}

#[test]
fn guarda_o_fim() {
    let b = BancaMotor::nova();
    let f = b.abrir(
        &b.linha_do_agente(),
        &[("AGENTE_FALSO", "rajada"), ("AGENTE_LINHAS", "25000")],
    );
    let saida = ate("as 25 mil linhas", || {
        let s = b.saida(&f.address);
        assert!(s.bytes.len() <= 4 * 1024 * 1024);
        s.texto().contains("PRONTO").then_some(s)
    });
    let numeros = saida.numeros();
    assert_eq!(numeros.last(), Some(&24_999));
    assert!(em_sequencia(&numeros));
    // A linha do PRONTO e o que o Windows põe em volta dela também contam.
    assert!(
        (9_990..=10_000).contains(&numeros.len()),
        "{}",
        numeros.len()
    );
    assert_eq!(saida.bytes.iter().filter(|b| **b == b'\n').count(), 10_000);
    assert!(saida.cabeca["descartados"].as_u64().unwrap() > 1_000_000);
}

#[test]
fn matar_o_segurador_nao_deixa_sobra() {
    let b = BancaMotor::nova();
    let f = b.agente("normal");
    let tela = b.ate_mostrar(&f.address, "PRONTO").texto();
    let agente: u32 = tela
        .split_once("agente ")
        .and_then(|(_, r)| r.split_whitespace().next()?.parse().ok())
        .expect("o número do agente na tela");
    assert!(prova::vivo(agente));
    matar(f.processo);
    ate("o agente terminar", || (!prova::vivo(agente)).then_some(()));
    assert_eq!(b.ficha(&f.address).state, Estado::Lost);
}

#[test]
fn ids_nao_repetem() {
    let b = BancaMotor::nova();
    let largada = Barrier::new(20);
    let ids: HashSet<String> = thread::scope(|s| {
        let todos: Vec<_> = (0..20)
            .map(|_| {
                s.spawn(|| {
                    largada.wait();
                    ficha::novo_id_em(&b.raiz).unwrap()
                })
            })
            .collect();
        todos.into_iter().map(|t| t.join().unwrap()).collect()
    });
    assert_eq!(ids, (1..=20).map(|n| format!("d{n}")).collect());

    // Pelo programa: encerrado e com a ficha apagada, o número não volta.
    let f = b.agente("normal");
    assert_eq!(f.address, "d21");
    b.pedir("d21", json!({"op": "encerrar"}));
    b.ate_terminar(&f);
    fs::remove_file(b.raiz.join("terminais").join("d21.json")).unwrap();
    assert_eq!(b.agente("normal").address, "d22");
}

#[test]
fn id_novo_espera_quem_arruma() {
    let b = BancaMotor::nova();
    let pasta = b.raiz.join("terminais");
    fs::create_dir_all(&pasta).unwrap();
    let trava = fs::File::create(pasta.join("marcas.trava")).unwrap();
    trava.lock().unwrap();
    thread::scope(|s| {
        let (mandar, id) = channel();
        let raiz = &b.raiz;
        s.spawn(move || mandar.send(ficha::novo_id_em(raiz).unwrap()));
        let cedo = id.recv_timeout(Duration::from_millis(300));
        drop(trava);
        assert!(cedo.is_err(), "{cedo:?}");
        assert_eq!(id.recv_timeout(PRAZO).unwrap(), "d1");
    });
}

fn arquivos(pasta: &Path) -> Vec<PathBuf> {
    fs::read_dir(pasta)
        .unwrap()
        .flat_map(|e| {
            let caminho = e.unwrap().path();
            if caminho.is_dir() {
                arquivos(&caminho)
            } else {
                vec![caminho]
            }
        })
        .collect()
}

#[test]
fn ficha_sem_segredo() {
    let b = BancaMotor::nova();
    let linha = format!("{} abc123", b.linha_do_agente());
    let f = b.abrir(
        &linha,
        &[("SEGREDO", "so-no-ambiente"), ("AGENTE_FALSO", "normal")],
    );
    // O agente mostra os argumentos: o segredo está mesmo na linha e na tela.
    b.ate_mostrar(&f.address, "abc123");
    b.digitar(&f.address, "abc123 no teclado\r");
    b.ate_mostrar(&f.address, "RECEBI");
    // O último aviso já gravado: durante uma gravação há um arquivo que logo some.
    ate_avisar(&b, &f.address, "done");
    let conferir = || {
        let todos = arquivos(&b.raiz);
        assert!(todos.iter().any(|a| a.ends_with("d1.json")));
        let com = |segredo: &str| -> Vec<_> {
            let tem = |a: &&PathBuf| {
                let bytes = fs::read(a).unwrap();
                bytes
                    .windows(segredo.len())
                    .any(|w| w == segredo.as_bytes())
            };
            let nome = |a: &PathBuf| a.file_name().unwrap().to_str().unwrap().to_owned();
            todos.iter().filter(tem).map(nome).collect()
        };
        assert!(com("so-no-ambiente").is_empty());
        assert!(com("so-na-linha").is_empty());
        com("abc123")
    };
    assert!(conferir().is_empty(), "nada, enquanto o terminal vive");
    b.pedir(&f.address, json!({"op": "encerrar"}));
    b.ate_terminar(&f);
    // O fim da tela, que a pessoa aceitou guardar por um dia, e só ele.
    assert_eq!(conferir(), ["d1.fim.txt"]);

    // A linha de comando que o programa não mostra não vai nem para lá.
    let f = b.abrir("cmd.exe /d /q /k rem so-na-linha", &[]);
    b.ate_mostrar(&f.address, ">");
    assert_eq!(conferir(), ["d1.fim.txt"]);
    b.pedir(&f.address, json!({"op": "encerrar"}));
    b.ate_terminar(&f);
    assert_eq!(conferir(), ["d1.fim.txt"]);
}

#[test]
fn tamanho_e_codigo_de_saida() {
    let b = BancaMotor::nova();
    let f = b.abrir("cmd.exe /d /q", &[]);
    assert_eq!((f.cols, f.rows), (120, 40));
    b.ate_mostrar(&f.address, ">");
    assert_eq!(
        b.pedir(&f.address, json!({"op": "tamanho", "cols": 97, "rows": 31})),
        json!({})
    );
    b.digitar(&f.address, "mode con\r");
    b.ate_mostrar(&f.address, " 97");
    ate("o tamanho no disco", || {
        let agora = b.ficha(&f.address);
        ((agora.cols, agora.rows) == (97, 31)).then_some(())
    });
    let cabeca = b.saida(&f.address).cabeca;
    assert_eq!(
        (&cabeca["cols"], &cabeca["rows"]),
        (&json!(120), &json!(40))
    );
    assert_eq!(cabeca["tamanhos"][0][1], 97);
    for (cols, rows) in [(0, 31), (97, 0), (60_000, 31)] {
        let r = b.pedir(
            &f.address,
            json!({"op": "tamanho", "cols": cols, "rows": rows}),
        );
        assert_eq!(r["error"]["kind"], "invalid_params");
    }

    b.digitar(&f.address, "exit 7\r");
    let fim = b.ate_terminar(&f);
    assert_eq!((fim.state, fim.exit_code), (Estado::Finished, Some(7)));
    assert!(fim.finished_ms >= Some(fim.created_ms));
}

#[test]
fn ctrl_c_interrompe() {
    let b = BancaMotor::nova();
    let mut hc = b.comando(b.hc_exe());
    // Quem nasce num grupo de processos novo ignora o Ctrl+C, e os filhos herdam isso.
    hc.creation_flags(0x200);
    let saida = b.abrir_por(hc, &b.pedido("cmd.exe /d /q"));
    let f: ficha::Ficha = serde_json::from_slice(&saida.stdout).unwrap();
    b.digitar(&f.address, "ping -n 600 127.0.0.1\r");
    b.ate_mostrar(&f.address, "TTL=");
    b.digitar(&f.address, "\u{3}");
    b.digitar(&f.address, "echo de%x%volta\r");
    b.ate_mostrar(&f.address, "volta");
    b.digitar(&f.address, "exit 0\r");
    b.ate_terminar(&f);
}

#[test]
fn conversa_do_canal() {
    let b = BancaMotor::nova();
    let f = b.agente("normal");
    assert_eq!(
        b.pedir(&f.address, json!({"op": "oi"})),
        json!({"protocolo": 1, "versao": "0.7.1-teste"})
    );
    ate_avisar(&b, &f.address, "idle");
    let pelo_canal: ficha::Ficha =
        serde_json::from_value(b.pedir(&f.address, json!({"op": "ficha"}))).unwrap();
    assert_eq!(pelo_canal, b.ficha(&f.address));
    let r = b.pedir(&f.address, json!({"op": "voar"}));
    assert_eq!(r["error"]["kind"], "invalid_params");
    // Quem liga e não fala não segura os outros.
    let _mudo = Canal::ligar(&b.canal(&f.address), motor::PRAZO).unwrap();
    b.pedir(&f.address, json!({"op": "oi"}));
}

#[test]
fn programa_que_nao_existe() {
    let b = BancaMotor::nova();
    let saida = b.abrir_por(b.comando(b.hc_exe()), &b.pedido("nao-existe-mesmo.exe"));
    assert_eq!(saida.status.code(), Some(1));
    let erro: serde_json::Value = serde_json::from_slice(&saida.stderr).unwrap();
    assert_eq!(erro["error"]["kind"], "open_failed");
    assert!(b.fichas().is_empty());
}

#[test]
fn modos_do_agente_falso() {
    let b = BancaMotor::nova();
    // O que cada um mostra ao abrir, o que mostra depois de um Enter, e se avisa o estado.
    for (modo, abre, depois, avisa) in [
        ("normal", "PRONTO", "RECEBI", true),
        ("mudo", "PRONTO", "RECEBI", false),
        ("limite", "PRONTO", "hit your limit", true),
        ("confianca", "Do you trust", "PRONTO", true),
        ("pergunta", "PRONTO", "1. sim", true),
    ] {
        let f = b.agente(modo);
        b.ate_mostrar(&f.address, abre);
        b.digitar(&f.address, "\r");
        let tela = b.ate_mostrar(&f.address, depois).texto();
        assert_eq!(tela.contains("\u{1b}]7501;state="), avisa, "{modo}");
    }
}
