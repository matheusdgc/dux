mod comum;

use std::fs;
use std::io::{ErrorKind, Read};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use comum::{FALSO, Limpeza};
use dux_lib::hc::ligacao::Nucleo;
use dux_lib::hc::sessao::{Alvo, Fim, Motivo, Sessoes};
use serde_json::{Value, json};
use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use tokio::task::JoinHandle;
use tokio::time::{Instant, sleep, timeout};

/// Só para um teste não esperar para sempre. Cobre os 10 s que o app dá ao `status` e os 10 s do `connect`: cada um
/// abre um Python, que num PC ocupado leva segundos.
const PRAZO: Duration = Duration::from_secs(20);
const CREDITO: usize = 256 * 1024;

/// O que a tela recebe, na ordem.
#[derive(Debug, PartialEq)]
enum Visto {
    Bytes(Vec<u8>),
    Aviso(Value),
}

fn visto(corpo: InvokeResponseBody) -> Visto {
    match corpo {
        InvokeResponseBody::Raw(b) => Visto::Bytes(b),
        InvokeResponseBody::Json(j) => Visto::Aviso(serde_json::from_str(&j).unwrap()),
    }
}

fn nova_tela() -> (Channel<InvokeResponseBody>, UnboundedReceiver<Visto>) {
    let (tx, rx) = unbounded_channel();
    let saida = Channel::new(move |corpo| {
        let _ = tx.send(visto(corpo));
        Ok(())
    });
    (saida, rx)
}

async fn proximo(tela: &mut UnboundedReceiver<Visto>) -> Visto {
    timeout(PRAZO, tela.recv())
        .await
        .expect("a tela não recebeu nada")
        .expect("a sessão largou a tela")
}

/// Um hc falso com o que ele recebeu, e as sessões que falam com ele.
struct Banca {
    pasta: PathBuf,
    nucleo: Nucleo,
    sessoes: Sessoes,
    /// Cada `hc connect` fica ligado aqui enquanto vive.
    vigia: TcpListener,
}

impl Drop for Banca {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.pasta);
    }
}

impl Banca {
    fn nova(mut roteiro: Value) -> Banca {
        static PROXIMA: AtomicU32 = AtomicU32::new(0);
        let n = PROXIMA.fetch_add(1, Ordering::Relaxed);
        let pasta = std::env::temp_dir().join(format!("dux-sessao-{}-{n}", std::process::id()));
        fs::create_dir_all(&pasta).unwrap();
        roteiro["registro"] = json!(pasta.join("registro"));
        roteiro["parado"] = json!(pasta.join("parado"));
        let vigia = TcpListener::bind("127.0.0.1:0").unwrap();
        roteiro["vigia"] = json!(vigia.local_addr().unwrap().port());
        Banca {
            nucleo: Nucleo::novo("python", vec![FALSO.into(), roteiro.to_string()]),
            sessoes: Sessoes::default(),
            pasta,
            vigia,
        }
    }

    async fn abrir(&self, saida: Channel<InvokeResponseBody>) -> Result<u32, Fim> {
        let alvo = Alvo {
            terminal: "t7".into(),
            criado_ms: 1,
        };
        let abrir = self
            .sessoes
            .abrir(&self.nucleo, alvo, (80, 24), true, saida);
        timeout(PRAZO, abrir).await.expect("abrir demorou")
    }

    fn registro(&self) -> Vec<String> {
        let texto = fs::read_to_string(self.pasta.join("registro")).unwrap_or_default();
        texto.lines().map(str::to_owned).collect()
    }

    /// Os quadros que o hc recebeu fora do canal 0, quando `ultimo` chegar.
    async fn quadros(&self, ultimo: &str) -> Vec<String> {
        self.esperar(ultimo).await;
        let linhas = self.registro().into_iter();
        linhas.filter(|l| l.starts_with("quadro")).collect()
    }

    async fn esperar(&self, linha: &str) {
        timeout(PRAZO, async {
            while !self.registro().iter().any(|l| l == linha) {
                sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("não veio {linha}: {:?}", self.registro()));
    }

    async fn esperar_attaches(&self, quantos: usize) {
        timeout(PRAZO, async {
            while self.attaches().len() < quantos {
                sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("o attach não chegou ao hc");
    }

    /// Se o primeiro `hc connect` acabou. O app já o matou, mas o Windows ainda leva um tempo para encerrá-lo.
    fn acabou(&self) -> bool {
        let (mut ligado, _) = self.vigia.accept().unwrap();
        ligado.set_read_timeout(Some(PRAZO)).unwrap();
        match ligado.read(&mut [0]) {
            Ok(n) => n == 0,
            Err(e) => e.kind() == ErrorKind::ConnectionReset,
        }
    }

    fn attaches(&self) -> Vec<Value> {
        let linhas = self.registro();
        let pedidos = linhas
            .iter()
            .filter_map(|l| l.strip_prefix("terminal.attach "));
        pedidos.map(|p| serde_json::from_str(p).unwrap()).collect()
    }
}

fn attach(canal: u32, depois: Value) -> Value {
    let resultado = json!({
        "channel": canal, "terminal": {"address": "t7", "created_ms": 1},
        "resize_notifications": true, "automatic_input": true,
    });
    json!({"resposta": {"result": resultado}, "depois": depois})
}

fn com_automatico(attaches: Value) -> Value {
    let recursos = ["framed", "attach", "events", "automatic_input"];
    json!({"hello": {"generation": 1, "framed": true, "features": recursos}, "attaches": attaches})
}

/// 80 × 24 num RESIZE.
const OITENTA: &str = "P\0\x18\0";

#[tokio::test]
async fn observando_nada_sai() {
    let depois = json!([[9, 3, OITENTA], [9, 0, "oi"]]);
    let banca = Banca::nova(com_automatico(json!([attach(9, depois)])));
    let (saida, mut tela) = nova_tela();
    let s = banca.abrir(saida).await.unwrap();
    let tamanho = json!({"tipo": "tamanho", "cols": 80, "rows": 24});
    assert_eq!(proximo(&mut tela).await, Visto::Aviso(tamanho));
    assert_eq!(proximo(&mut tela).await, Visto::Bytes(b"oi".to_vec()));

    let sessoes = &banca.sessoes;
    assert!(sessoes.digitar(s, b"x".to_vec()).await.is_err());
    assert!(sessoes.responder(s, b"\x1b[1;1R".to_vec()).await.is_err());
    assert!(sessoes.redimensionar(s, 100, 30).await.is_err());
    assert!(sessoes.focar(s, true).await.is_err());
    sessoes.confirmar(s, 2).await;
    assert_eq!(banca.quadros("quadro 9 1 02000000").await.len(), 1);

    let pedidos = banca.attaches();
    assert_eq!(pedidos.len(), 1);
    assert_eq!(pedidos[0]["terminal"], "t7");
    assert_eq!(pedidos[0]["observe"], true);
    assert_eq!(pedidos[0]["resize_notifications"], true);
    // Abrir nunca liga o core: pergunta antes.
    assert_eq!(banca.registro()[..2], ["server status", "connect"]);
}

#[tokio::test]
async fn ativa_manda_cada_coisa_no_seu_tipo() {
    let attaches = json!([
        attach(9, json!([[9, 0, "velho"]])),
        attach(10, json!([[9, 0, "atrasado"], [10, 0, "novo"]])),
    ]);
    let banca = Banca::nova(com_automatico(attaches));
    let (saida, mut tela) = nova_tela();
    let s = banca.abrir(saida).await.unwrap();
    assert_eq!(proximo(&mut tela).await, Visto::Bytes(b"velho".to_vec()));

    let sessoes = &banca.sessoes;
    sessoes.ativar(s, 100, 30).await.unwrap();
    // O que ainda vier da observação não se mistura depois do aviso.
    let mut antes = proximo(&mut tela).await;
    if antes == Visto::Bytes(b"atrasado".to_vec()) {
        antes = proximo(&mut tela).await;
    }
    assert_eq!(antes, Visto::Aviso(json!({"tipo": "ativa"})));
    assert_eq!(proximo(&mut tela).await, Visto::Bytes(b"novo".to_vec()));

    sessoes.digitar(s, b"a\r".to_vec()).await.unwrap();
    sessoes.responder(s, b"R".to_vec()).await.unwrap();
    sessoes.redimensionar(s, 120, 40).await.unwrap();
    // Um bloco escondido mede 0.
    sessoes.redimensionar(s, 0, 40).await.unwrap();
    sessoes.focar(s, true).await.unwrap();
    sessoes.focar(s, false).await.unwrap();
    // Ativar de novo não abre outro fluxo.
    sessoes.ativar(s, 100, 30).await.unwrap();
    let esperado = [
        "quadro 9 2 ",
        "quadro 10 0 610d",
        "quadro 10 6 52",
        "quadro 10 3 78002800",
        "quadro 10 4 01",
        "quadro 10 4 00",
    ];
    assert_eq!(banca.quadros("quadro 10 4 00").await, esperado);
    let pedidos = banca.attaches();
    assert_eq!(pedidos.len(), 2);
    assert_eq!(pedidos[1]["observe"], false);
    assert_eq!(
        (&pedidos[1]["cols"], &pedidos[1]["rows"]),
        (&json!(100), &json!(30))
    );
}

#[tokio::test]
async fn resposta_automatica_so_com_as_duas_confirmacoes() {
    let mut sem_attach = attach(10, json!([]));
    sem_attach["resposta"]["result"]["automatic_input"] = json!(false);
    let sem_hello = json!({"attaches": [attach(9, json!([])), attach(10, json!([]))]});
    for roteiro in [
        com_automatico(json!([attach(9, json!([])), sem_attach])),
        sem_hello,
    ] {
        let banca = Banca::nova(roteiro);
        let s = banca.abrir(nova_tela().0).await.unwrap();
        banca.sessoes.ativar(s, 80, 24).await.unwrap();
        banca.sessoes.responder(s, b"R".to_vec()).await.unwrap();
        banca.sessoes.digitar(s, b"a".to_vec()).await.unwrap();
        let quadros = banca.quadros("quadro 10 0 61").await;
        assert_eq!(quadros, ["quadro 9 2 ", "quadro 10 0 61"]);
    }
}

#[tokio::test]
async fn inundacao() {
    const TOTAL: usize = 8 * 1024 * 1024;
    let mut roteiro = com_automatico(json!([attach(9, json!([]))]));
    roteiro["inundar"] = json!([9, TOTAL]);
    let banca = Banca::nova(roteiro);
    let (saida, mut tela) = nova_tela();
    let s = banca.abrir(saida).await.unwrap();

    let mut recebidos = 0;
    let mut confirmados = 0;
    let mut fim = Vec::new();
    while !fim.ends_with(b"fim") {
        let Visto::Bytes(b) = proximo(&mut tela).await else {
            panic!("a inundação virou aviso");
        };
        recebidos += b.len();
        fim = b;
        assert!(recebidos <= CREDITO + confirmados + 3);
        if recebidos == CREDITO {
            // Sem confirmar, nada mais vem.
            sleep(Duration::from_millis(200)).await;
            assert!(tela.try_recv().is_err());
            // Mais que o pendente é cortado.
            banca.sessoes.confirmar(s, u32::MAX).await;
            confirmados += CREDITO;
        } else if recebidos > CREDITO {
            banca.sessoes.confirmar(s, fim.len() as u32).await;
            confirmados += fim.len();
        }
    }
    assert_eq!(recebidos, TOTAL + 3);
    let creditos: Vec<_> = banca.registro();
    let creditos: Vec<_> = creditos
        .iter()
        .filter_map(|l| l.strip_prefix("quadro 9 1 "))
        .map(|h| u32::from_str_radix(h, 16).unwrap().swap_bytes() as usize)
        .collect();
    assert_eq!(creditos[0], CREDITO);
    assert!(creditos.iter().sum::<usize>() <= recebidos);
}

#[tokio::test]
async fn fechar_manda_close_e_nao_avisa_fim() {
    let banca = Banca::nova(com_automatico(json!([attach(9, json!([]))])));
    let (saida, mut tela) = nova_tela();
    let s = banca.abrir(saida).await.unwrap();
    timeout(Duration::from_secs(1), banca.sessoes.fechar(s))
        .await
        .expect("o CLOSE vazio chegou e o fechar continuou esperando");
    assert_eq!(banca.quadros("quadro 9 2 ").await, ["quadro 9 2 "]);
    // A sessão largou a tela sem mais nada.
    assert_eq!(timeout(PRAZO, tela.recv()).await.unwrap(), None);
    assert!(banca.sessoes.digitar(s, b"x".to_vec()).await.is_err());

    // Um hc que não responde não segura o fechar.
    let mut roteiro = com_automatico(json!([attach(9, json!([]))]));
    roteiro["surdo"] = json!(true);
    let banca = Banca::nova(roteiro);
    let s = banca.abrir(nova_tela().0).await.unwrap();
    let inicio = Instant::now();
    timeout(Duration::from_secs(4), banca.sessoes.fechar(s))
        .await
        .unwrap();
    assert!(inicio.elapsed() >= Duration::from_secs(2));
}

#[tokio::test]
async fn fim_com_motivo() {
    for (razao, motivo) in [
        (r#"{"reason":"exited","exit_code":0}"#, "terminou"),
        (r#"{"reason":"killed"}"#, "terminou"),
        // Se o terminal for dos que o hc recupera, volta; a lista é quem diz.
        (r#"{"reason":"holder_lost"}"#, "perdido"),
        ("", "perdido"),
    ] {
        let depois = json!([[9, 0, "tchau"], [9, 2, razao]]);
        let banca = Banca::nova(com_automatico(json!([attach(9, depois)])));
        let (saida, mut tela) = nova_tela();
        let s = banca.abrir(saida).await.unwrap();
        assert_eq!(proximo(&mut tela).await, Visto::Bytes(b"tchau".to_vec()));
        let Visto::Aviso(fim) = proximo(&mut tela).await else {
            panic!("bytes depois do fim");
        };
        assert_eq!(
            (&fim["tipo"], &fim["motivo"]),
            (&json!("fim"), &json!(motivo)),
            "{razao}"
        );
        assert!(!fim["mensagem"].as_str().unwrap().is_empty());
        assert!(banca.sessoes.digitar(s, b"x".to_vec()).await.is_err());
    }
}

#[tokio::test]
async fn queda_com_a_sessao_ativa() {
    let mut roteiro = com_automatico(json!([attach(9, json!([])), attach(10, json!([]))]));
    roteiro["cair_com"] = json!("cai");
    let banca = Banca::nova(roteiro);
    let (saida, mut vista) = nova_tela();
    let s = banca.abrir(saida).await.unwrap();
    banca.sessoes.ativar(s, 80, 24).await.unwrap();
    assert_eq!(
        proximo(&mut vista).await,
        Visto::Aviso(json!({"tipo": "ativa"}))
    );
    banca.sessoes.digitar(s, b"cai".to_vec()).await.unwrap();
    let Visto::Aviso(fim) = proximo(&mut vista).await else {
        panic!("bytes depois da queda");
    };
    assert_eq!(fim["motivo"], "caiu");
    assert!(banca.sessoes.digitar(s, b"x".to_vec()).await.is_err());

    // A que a tela abre no lugar só observa.
    let nova = banca.abrir(nova_tela().0).await.unwrap();
    assert_ne!(nova, s);
    assert!(banca.sessoes.digitar(nova, b"x".to_vec()).await.is_err());
    assert_eq!(banca.attaches()[2]["observe"], true);
    let quadros = banca.quadros("quadro 10 0 636169").await;
    assert_eq!(quadros, ["quadro 9 2 ", "quadro 10 0 636169"]);
}

/// Uma tela parada, que volta a receber quando isto sai de cena. Também se o teste falhar antes: ela prende uma
/// thread do runtime, que não acabaria nunca.
struct Parada(Arc<OnceLock<()>>);

impl Drop for Parada {
    fn drop(&mut self) {
        let _ = self.0.set(());
    }
}

/// A tela parou de receber e o canal do hc estourou: não é o fim do agente nem uma queda.
#[tokio::test(flavor = "multi_thread")]
async fn tela_ficou_para_tras() {
    // Passa da capacidade com folga para o que ainda estiver no pipe quando o falso termina de mandar.
    let depois = json!([[9, 0, "x"], [9, 0, "x", CREDITO + 60_000]]);
    let banca = Banca::nova(com_automatico(json!([attach(9, depois)])));
    let parada = Parada(Default::default());
    let (tx, mut tela) = unbounded_channel();
    let saida = Channel::new({
        let solta = parada.0.clone();
        move |corpo| {
            solta.wait();
            let _ = tx.send(visto(corpo));
            Ok(())
        }
    });
    let s = banca.abrir(saida).await.unwrap();
    banca.esperar("depois mandado").await;
    drop(parada);
    let fim = loop {
        if let Visto::Aviso(fim) = proximo(&mut tela).await {
            break fim;
        }
    };
    assert_eq!(fim["motivo"], "atrasou");
    assert!(banca.sessoes.digitar(s, b"x".to_vec()).await.is_err());
}

#[tokio::test]
async fn attach_recusado() {
    for (kind, motivo) in [
        ("not_found", Motivo::Sumiu),
        ("finished", Motivo::Terminou),
        ("unavailable", Motivo::Perdido),
        ("busy", Motivo::Falhou),
    ] {
        let erro = json!({"resposta": {"error": {"code": -32000, "message": "no", "data": {"kind": kind}}}});
        let banca = Banca::nova(com_automatico(json!([erro])));
        let fim = banca.abrir(nova_tela().0).await.unwrap_err();
        assert_eq!(fim.motivo, motivo, "{kind}");

        // Ao ativar, a sessão acaba: a tela abre outra, em observação.
        let banca = Banca::nova(com_automatico(json!([attach(9, json!([])), erro])));
        let s = banca.abrir(nova_tela().0).await.unwrap();
        let fim = banca.sessoes.ativar(s, 80, 24).await.unwrap_err();
        assert_eq!(fim.motivo, motivo, "{kind}");
        assert!(banca.sessoes.digitar(s, b"x".to_vec()).await.is_err());
    }
}

#[tokio::test]
async fn endereco_de_outro_agente() {
    let mut outro = attach(9, json!([[9, 0, "segredo"]]));
    outro["resposta"]["result"]["terminal"]["created_ms"] = json!(2);
    let banca = Banca::nova(com_automatico(json!([outro])));
    let (saida, mut tela) = nova_tela();
    let fim = banca.abrir(saida).await.unwrap_err();
    assert_eq!(fim.motivo, Motivo::Sumiu);
    assert_eq!(fim.mensagem, "Este agente não existe mais.");
    assert_eq!(timeout(PRAZO, tela.recv()).await.unwrap(), None);
}

#[tokio::test]
async fn core_parado_continua_parado() {
    let banca = Banca::nova(json!({}));
    fs::write(banca.pasta.join("parado"), "").unwrap();
    let fim = banca.abrir(nova_tela().0).await.unwrap_err();
    assert_eq!(fim.motivo, Motivo::Caiu);
    assert_eq!(banca.registro(), ["server status"]);
}

#[tokio::test]
async fn fechar_tudo_alcanca_a_que_ainda_abre() {
    let banca = Banca::nova(com_automatico(json!([attach(9, json!([]))])));
    let (aberta, ()) = tokio::join!(banca.abrir(nova_tela().0), async {
        banca.sessoes.fechar_todas().await
    });
    assert!(aberta.is_err());
    assert!(banca.attaches().is_empty());

    // As abertas também, e depois disso ainda dá para abrir (a página recarregou).
    let s = banca.abrir(nova_tela().0).await.unwrap();
    banca.sessoes.fechar_todas().await;
    assert!(banca.sessoes.digitar(s, b"x".to_vec()).await.is_err());
}

/// O fechar inteiro cabe no prazo dele, com folga para um PC ocupado.
async fn no_prazo(fechar: impl Future<Output = ()>) {
    let inicio = Instant::now();
    timeout(Duration::from_millis(3500), fechar)
        .await
        .expect("o fechar passou do prazo");
    assert!(inicio.elapsed() >= Duration::from_secs(2));
}

/// Uma sessão ativa cujo hc parou de ler no meio de uma colagem, e a colagem.
async fn colando(sessoes: &Sessoes) -> (Banca, u32, JoinHandle<Result<(), String>>) {
    let mut roteiro = com_automatico(json!([attach(9, json!([])), attach(10, json!([]))]));
    roteiro["parar_em"] = json!(1024 * 1024);
    let mut banca = Banca::nova(roteiro);
    banca.sessoes = sessoes.clone();
    let s = banca.abrir(nova_tela().0).await.unwrap();
    sessoes.ativar(s, 80, 24).await.unwrap();
    let dona = sessoes.clone();
    let colagem = b"cola".repeat(2 * 1024 * 1024);
    let colagem = tokio::spawn(async move { dona.digitar(s, colagem).await });
    banca.esperar("parou").await;
    (banca, s, colagem)
}

#[tokio::test]
async fn fechar_enquanto_ativa() {
    // O segundo attach fica sem resposta.
    let banca = Banca::nova(com_automatico(json!([attach(9, json!([]))])));
    let s = banca.abrir(nova_tela().0).await.unwrap();
    let sessoes = banca.sessoes.clone();
    let ativando = tokio::spawn(async move { sessoes.ativar(s, 80, 24).await });
    banca.esperar_attaches(2).await;
    no_prazo(banca.sessoes.fechar(s)).await;
    assert!(banca.acabou());
    let ativada = timeout(PRAZO, ativando).await.unwrap().unwrap();
    assert_eq!(ativada.unwrap_err().motivo, Motivo::Caiu);
    assert!(banca.sessoes.digitar(s, b"x".to_vec()).await.is_err());
}

#[tokio::test]
async fn fechar_com_o_hc_sem_ler() {
    let outra = Banca::nova(com_automatico(json!([
        attach(9, json!([])),
        attach(10, json!([]))
    ])));
    let o = outra.abrir(nova_tela().0).await.unwrap();
    outra.sessoes.ativar(o, 80, 24).await.unwrap();
    let (banca, s, colagem) = colando(&outra.sessoes).await;
    outra.sessoes.digitar(o, b"a".to_vec()).await.unwrap();
    no_prazo(outra.sessoes.fechar(s)).await;
    assert!(banca.acabou());
    let colado = timeout(PRAZO, colagem).await.unwrap().unwrap();
    assert!(colado.is_err());
    // A outra nem percebeu.
    outra.sessoes.digitar(o, b"b".to_vec()).await.unwrap();
    outra.esperar("quadro 10 0 62").await;
}

/// O app saindo: o prazo é um só, de todas juntas.
#[tokio::test]
async fn fechar_todas_com_todas_presas() {
    let sessoes = Sessoes::default();
    let (uma, _, _) = colando(&sessoes).await;
    let (duas, _, _) = colando(&sessoes).await;
    // Esta ainda abre: o attach fica sem resposta.
    let mut abrindo = Banca::nova(com_automatico(json!([])));
    abrindo.sessoes = sessoes.clone();
    let (aberta, ()) = tokio::join!(abrindo.abrir(nova_tela().0), async {
        abrindo.esperar_attaches(1).await;
        no_prazo(sessoes.fechar_todas()).await;
    });
    assert_eq!(aberta.unwrap_err().motivo, Motivo::Caiu);
    for banca in [&uma, &duas, &abrindo] {
        assert!(banca.acabou());
    }
}

/// Um hc preso não lê a entrada fechar: sem derrubá-lo, o processo ficaria.
#[tokio::test]
async fn attach_que_estoura_o_prazo_derruba_o_hc() {
    let mut roteiro = com_automatico(json!([]));
    roteiro["parar_em"] = json!(10);
    let banca = Banca::nova(roteiro);
    let alvo = Alvo {
        terminal: "t7".into(),
        criado_ms: 1,
    };
    // Sem o prazo do `Banca::abrir`, que o relógio adiantado gastaria.
    let sessoes = &banca.sessoes;
    let abrir = sessoes.abrir(&banca.nucleo, alvo, (80, 24), true, nova_tela().0);
    let estourar = async {
        banca.esperar("parou").await;
        tokio::time::pause();
        tokio::time::advance(Duration::from_millis(10_001)).await;
        tokio::time::resume();
    };
    let (fim, ()) = tokio::join!(abrir, estourar);
    assert_eq!(fim.unwrap_err().motivo, Motivo::Falhou);
    assert!(banca.acabou());
}

/// O argv de um shell: o Git Bash pelo caminho, que o core acha o do WSL antes.
fn bash() -> Value {
    if cfg!(windows) {
        json!(["C:/Program Files/Git/bin/bash.exe", "--norc", "--noprofile"])
    } else {
        json!(["bash", "--norc", "--noprofile"])
    }
}

#[tokio::test]
#[ignore = "usa o hc de verdade"]
async fn hc_real_digitar() {
    let nome = format!("duxteste-{}", std::process::id());
    let _limpeza = Limpeza(nome.clone());
    let nucleo = Nucleo::do_sistema();
    let hc = nucleo.conectar(false).await.unwrap();
    let run = json!({"argv": bash(), "name": nome, "no_parent": true, "no_notify": true});
    hc.chamar("terminal.run", run).await.unwrap();
    let registro = async || {
        let r = hc.chamar("terminal.get", json!({"terminal": nome})).await;
        r.unwrap()
    };
    let antes = registro().await;
    let alvo = Alvo {
        terminal: antes["address"].as_str().unwrap().into(),
        criado_ms: antes["created_ms"].as_u64().unwrap(),
    };

    let sessoes = Sessoes::default();
    let (saida, mut tela) = nova_tela();
    let s = sessoes
        .abrir(&nucleo, alvo, (50, 10), true, saida)
        .await
        .unwrap();
    let tamanho = json!({"tipo": "tamanho", "cols": antes["cols"], "rows": antes["rows"]});
    assert_eq!(proximo(&mut tela).await, Visto::Aviso(tamanho));
    let mut texto = String::new();
    while !texto.contains("$ ") {
        if let Visto::Bytes(b) = proximo(&mut tela).await {
            texto += &String::from_utf8_lossy(&b);
        }
    }
    assert!(sessoes.digitar(s, b"echo nao\r".to_vec()).await.is_err());
    sleep(Duration::from_millis(500)).await;
    let vendo = registro().await;
    for campo in ["cols", "rows", "state", "status", "turn"] {
        assert_eq!(vendo[campo], antes[campo], "ver mudou {campo}");
    }

    sessoes.ativar(s, 90, 20).await.unwrap();
    // O enter antes: o bash às vezes perde a primeira tecla logo depois de mudar de tamanho.
    sessoes
        .digitar(s, b"\recho dux-$((40+2))\r".to_vec())
        .await
        .unwrap();
    timeout(Duration::from_secs(3), async {
        while !texto.contains("dux-42") {
            if let Visto::Bytes(b) = proximo(&mut tela).await {
                sessoes.confirmar(s, b.len() as u32).await;
                texto += &String::from_utf8_lossy(&b);
            }
        }
    })
    .await
    .expect("dux-42 não apareceu em 3 s");
    assert!(!texto.contains("echo nao"));
    let ativa = registro().await;
    assert_eq!((&ativa["cols"], &ativa["rows"]), (&json!(90), &json!(20)));
    sessoes.fechar(s).await;
}
