mod comum;

use std::ffi::OsStr;
use std::time::Duration;

use comum::{FALSO, Limpeza};
use dux_lib::hc::conexao::{ErroHc, HcConexao, conectar};
#[cfg(windows)]
use dux_lib::hc::ligacao::{Ligacao, Nucleo, Pedido};
use dux_lib::hc::quadro::{Quadro, Tipo};
use dux_lib::hc::terminais::{Novidade, vigiar};
use serde_json::{Value, json};
use tokio::sync::Notify;
use tokio::time::timeout;

const PRAZO: Duration = Duration::from_secs(5);

async fn falso(roteiro: Value) -> Result<HcConexao, ErroHc> {
    let roteiro = roteiro.to_string();
    timeout(
        PRAZO,
        conectar(OsStr::new("python"), &[FALSO, &roteiro], PRAZO),
    )
    .await
    .expect("conectar demorou")
}

#[tokio::test]
async fn hello_e_chamada() {
    let lista = json!({"terminals": [{"id": "t1"}]});
    let hc = falso(json!({
        "respostas": {"terminal.list": {"result": lista}},
        "antes": [{"jsonrpc": "2.0", "method": "terminal.changed", "params": {"id": "t1"}}, [7, 0, "ola"]],
    }))
    .await
    .unwrap();
    let mut avisos = hc.notificacoes();

    let r = timeout(PRAZO, hc.chamar("terminal.list", json!({})))
        .await
        .unwrap();
    assert_eq!(r.unwrap(), lista);
    let aviso = timeout(PRAZO, avisos.recv()).await.unwrap().unwrap();
    assert_eq!(aviso["method"], "terminal.changed");

    // O quadro chegou antes de o canal ser aberto: fica guardado até lá.
    let mut canal = hc.abrir_canal(7);
    let ola = timeout(PRAZO, canal.recv()).await.unwrap().unwrap();
    assert_eq!(ola.dados, b"ola");

    let eco = Quadro {
        canal: 7,
        tipo: Tipo::Data,
        dados: b"eco".to_vec(),
    };
    hc.enviar(eco).await.unwrap();
    let volta = timeout(PRAZO, canal.recv()).await.unwrap().unwrap();
    assert_eq!((volta.tipo, volta.dados), (Tipo::Data, b"eco".to_vec()));
}

#[tokio::test]
async fn geracao_errada() {
    let r = falso(json!({"hello": {"generation": 2, "framed": true, "features": ["framed", "attach", "events"]}})).await;
    match r {
        Err(ErroHc::Protocolo(m)) => assert!(m.contains("geração"), "{m}"),
        Err(e) => panic!("erro inesperado: {e:?}"),
        Ok(_) => panic!("aceitou a geração 2"),
    }
}

#[tokio::test]
async fn erro_rpc() {
    let erro = json!({"code": -32000, "message": "x", "data": {"kind": "not_found"}});
    let hc = falso(json!({"respostas": {"terminal.get": {"error": erro}}}))
        .await
        .unwrap();
    let r = timeout(PRAZO, hc.chamar("terminal.get", json!({"terminal": "t9"})))
        .await
        .unwrap();
    match r {
        Err(ErroHc::Rpc { kind, mensagem }) => {
            assert_eq!((kind.as_str(), mensagem.as_str()), ("not_found", "x"))
        }
        r => panic!("esperava Rpc, veio {r:?}"),
    }
}

#[tokio::test]
async fn fim_do_processo() {
    let hc = falso(json!({"sair_apos": 0.3})).await.unwrap();
    let mut fechada = hc.fechada();
    let pendente = tokio::spawn({
        let hc = hc.clone();
        async move { hc.chamar("terminal.list", json!({})).await }
    });
    timeout(Duration::from_secs(1), fechada.wait_for(|f| *f))
        .await
        .expect("não fechou em 1 s")
        .unwrap();
    let r = timeout(PRAZO, pendente).await.unwrap().unwrap();
    assert!(matches!(r, Err(ErroHc::Fechada)), "{r:?}");
}

#[tokio::test]
async fn fim_com_neto_no_stdout() {
    // O processo sai, mas um neto segura o stdout aberto por 3 s.
    let hc = falso(json!({"sair_apos": 0.3, "neto": 3})).await.unwrap();
    let mut fechada = hc.fechada();
    timeout(Duration::from_secs(1), fechada.wait_for(|f| *f))
        .await
        .expect("não fechou em 1 s com o neto vivo")
        .unwrap();
}

#[tokio::test]
async fn canal_nao_lido_nao_trava() {
    // A capacidade de um canal: o crédito inicial do hc (256 KiB) em quadros.
    const CAPACIDADE: usize = 256 * 1024;
    let hc = falso(json!({
        "respostas": {"terminal.list": {"result": []}},
        "antes": [[7, 0, "x", 2000]],
    }))
    .await
    .unwrap();
    let mut canal = hc.abrir_canal(7);
    // Mais de 1024 quadros parados no canal 7 não seguram o canal 0.
    timeout(PRAZO, hc.chamar("terminal.list", json!({})))
        .await
        .expect("chamar travou atrás do canal 7")
        .unwrap();
    let mut parados = 0;
    while canal.try_recv().is_ok() {
        parados += 1;
    }
    assert_eq!(parados, 2000);

    // Quem estoura a capacidade quebrou as regras de crédito: o canal fecha.
    let hc = falso(json!({
        "respostas": {"terminal.list": {"result": []}},
        "antes": [[8, 0, "x", CAPACIDADE + 1]],
    }))
    .await
    .unwrap();
    let mut estourado = hc.abrir_canal(8);
    timeout(PRAZO, hc.chamar("terminal.list", json!({})))
        .await
        .expect("chamar travou atrás do canal 8")
        .unwrap();
    let mut recebidos = 0;
    while timeout(PRAZO, estourado.recv()).await.unwrap().is_some() {
        recebidos += 1;
    }
    assert_eq!(recebidos, CAPACIDADE);
}

#[tokio::test]
async fn hc_inexistente() {
    let r = conectar(OsStr::new("nao-existe-dux"), &["connect"], PRAZO).await;
    assert!(matches!(r, Err(ErroHc::NaoEncontrado)), "{:?}", r.err());
}

#[tokio::test]
#[ignore = "usa o hc de verdade"]
async fn hc_real_attach() {
    let nome = format!("duxteste-{}", std::process::id());
    let _limpeza = Limpeza(nome.clone());
    let hc = timeout(PRAZO, conectar(OsStr::new("hc"), &["connect"], PRAZO))
        .await
        .unwrap()
        .unwrap();

    // No Windows o core acha o bash do WSL antes do Git Bash; o cmd está sempre lá.
    let argv = if cfg!(windows) {
        json!(["cmd", "/c", "echo oi-dux& ping -n 20 127.0.0.1 >nul"])
    } else {
        json!(["bash", "-c", "echo oi-dux; sleep 20"])
    };
    let run = json!({
        "argv": argv,
        "name": nome,
        "no_parent": true,
        "no_notify": true,
    });
    timeout(PRAZO, hc.chamar("terminal.run", run))
        .await
        .unwrap()
        .unwrap();
    let attach = json!({"terminal": nome, "observe": true, "cols": 80, "rows": 10});
    let r = timeout(PRAZO, hc.chamar("terminal.attach", attach))
        .await
        .unwrap()
        .unwrap();
    let canal = r["channel"].as_u64().expect("attach sem channel") as u32;

    let mut quadros = hc.abrir_canal(canal);
    let mut visto = Vec::new();
    timeout(Duration::from_secs(3), async {
        while !String::from_utf8_lossy(&visto).contains("oi-dux") {
            let q = quadros.recv().await.expect("canal fechou");
            if q.tipo == Tipo::Data {
                visto.extend(q.dados);
            }
        }
    })
    .await
    .expect("oi-dux não chegou em 3 s");

    let alvo = json!({"terminal": nome});
    timeout(PRAZO, hc.chamar("terminal.kill", alvo.clone()))
        .await
        .unwrap()
        .unwrap();
    timeout(PRAZO, hc.chamar("terminal.rm", alvo))
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
#[ignore = "usa o hc de verdade"]
async fn hc_real_terminais() {
    let nome = format!("duxteste-vivo-{}", std::process::id());
    let _limpeza = Limpeza(nome.clone());
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let vigia = tokio::spawn(async move {
        let fabrica = |_| conectar(OsStr::new("hc"), &["connect"], PRAZO);
        let emitir = move |n| {
            let _ = tx.send(n);
        };
        vigiar(fabrica, &Notify::new(), emitir).await;
    });
    // Só diz se o terminal de teste está na lista: os outros são de quem roda.
    let mut ate = async |presente: bool| {
        timeout(PRAZO, async {
            loop {
                if let Novidade::Terminais(lista) = rx.recv().await.expect("vigiar parou")
                    && lista.iter().any(|t| t.name.as_deref() == Some(&nome)) == presente
                {
                    return;
                }
            }
        })
        .await
        .expect("a lista não mudou a tempo");
    };
    ate(false).await;

    let hc = conectar(OsStr::new("hc"), &["connect"], PRAZO)
        .await
        .unwrap();
    let argv = if cfg!(windows) {
        json!(["cmd", "/c", "ping -n 20 127.0.0.1 >nul"])
    } else {
        json!(["sleep", "20"])
    };
    let run = json!({"argv": argv, "name": nome, "no_parent": true, "no_notify": true});
    hc.chamar("terminal.run", run).await.unwrap();
    ate(true).await;
    for metodo in ["terminal.kill", "terminal.rm"] {
        hc.chamar(metodo, json!({"terminal": nome})).await.unwrap();
    }
    ate(false).await;
    vigia.abort();
}

/// Mostra uma pergunta e depois as teclas que recebeu, e conta o status por OSC 7501. Com `permission`,
/// o pedido é uma permissão.
#[cfg(windows)]
const PERGUNTA: &str = r"
import base64, msvcrt, os, sys
os.system('')
sys.stdout.reconfigure(encoding='utf-8')
modo = sys.argv[1]
msg = base64.b64encode('answer: Posso publicar? (Sim · Não)'.encode()).decode()
tipo = 'permission' if modo == 'permission' else 'question'
print(f'\x1b]7501;state=blocked:kind={tipo}:msg={msg}\x1b\\', end='', flush=True)
print('\x1b[2J\x1b[H' + '─' * 20 + '\n  Ask  Site   Submit\n\n  Posso publicar?')
print('  ❯ 1. Sim\n    2. Não\n\n  enter to select · esc to cancel', flush=True)
teclas = [msvcrt.getwch()]
print('\x1b]7501;state=done\x1b\\', end='', flush=True)
while True:
    print('\x1b[2J\x1b[Hteclas:', teclas, flush=True)
    teclas.append(msvcrt.getwch())
";

#[cfg(windows)]
#[tokio::test]
#[ignore = "usa o hc de verdade"]
async fn hc_real_responder() {
    let ligacao = Ligacao::nova(Nucleo::do_sistema());
    let casos = [("confirma", Some("['2']")), ("permission", None)];
    for (modo, esperado) in casos {
        let nome = format!("duxteste-{modo}-{}", std::process::id());
        let _limpeza = Limpeza(nome.clone());
        let run = json!({
            "argv": ["python", "-c", PERGUNTA, modo],
            "name": nome,
            "no_parent": true,
            "no_notify": true,
        });
        ligacao.chamar("terminal.run", run, PRAZO).await.unwrap();
        let tela_com = async |texto: &str| {
            timeout(PRAZO, async {
                while !ligacao.ler_tela(&nome, 1).await.unwrap().contains(texto) {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            })
            .await
            .unwrap_or_else(|_| panic!("{modo}: não apareceu {texto}"));
        };
        tela_com("esc to cancel").await;
        let alvo = json!({"terminal": nome});
        let registro = ligacao.chamar("terminal.get", alvo, PRAZO).await.unwrap();
        assert_eq!(registro["status"]["state"], "blocked", "{modo}");
        let pedido = Pedido {
            status_ms: registro["status_ms"].as_u64(),
            turn: registro["turn"].as_u64().unwrap(),
            status_msg: registro["status"]["msg"].as_str().map(str::to_owned),
        };
        let endereco = registro["address"].as_str().unwrap();
        let mut velho = pedido.clone();
        velho.status_ms = velho.status_ms.map(|ms| ms - 1);
        for (alvo, rotulo, pedido) in [
            (endereco, "Sim", &pedido),
            (endereco, "Não", &velho),
            // Só o endereço vale: o nome pode passar para outro terminal.
            (&nome, "Não", &pedido),
        ] {
            let errada = ligacao.responder(alvo, 2, rotulo, pedido).await;
            assert!(!errada.enviado, "{modo}: {errada:?}");
        }
        let certa = ligacao.responder(endereco, 2, "Não", &pedido).await;
        assert_eq!(certa.enviado, esperado.is_some(), "{modo}: {certa:?}");
        // Uma tecla a mais apareceria aqui.
        tokio::time::sleep(Duration::from_millis(500)).await;
        match esperado {
            Some(teclas) => {
                assert_eq!(certa.motivo, None, "{modo}");
                tela_com(&format!("teclas: {teclas}")).await;
            }
            None => tela_com("esc to cancel").await,
        }
    }
}
