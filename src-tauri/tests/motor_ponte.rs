//! O app falando com o motor pela ponte, com os mesmos clientes que falam com o Herdr.
#![cfg(windows)]

use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use dux_lib::hc::conexao::conectar;
use dux_lib::hc::ligacao::{Ligacao, Nucleo, Pedido};
use dux_lib::hc::sessao::{Alvo, Fim, Motivo, Sessoes};
use dux_lib::hc::terminais::{Novidade, Terminal, vigiar};
use serde_json::{Value, json};
use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::sync::Notify;
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use tokio::time::{sleep, timeout};

#[allow(dead_code)] // `motor_terminal` usa o resto.
#[path = "comum/motor.rs"]
mod motor;

use motor::ficha::{Estado, Ficha};
use motor::quadro::{Decodificador, Quadro, Tipo, codificar};
use motor::sistema::{Canal, prova};
use motor::{BancaMotor, PRAZO, ate, matar};

/// `answer: Pode? (Sim · Não)`
const MSG: &str = "YW5zd2VyOiBQb2RlPyAoU2ltIMK3IE7Do28p";

/// O que a tela recebe, na ordem.
#[derive(Debug, PartialEq)]
enum Visto {
    Bytes(Vec<u8>),
    Aviso(Value),
}

fn nova_tela() -> (Channel<InvokeResponseBody>, UnboundedReceiver<Visto>) {
    let (tx, rx) = unbounded_channel();
    let saida = Channel::new(move |corpo| {
        let _ = tx.send(match corpo {
            InvokeResponseBody::Raw(b) => Visto::Bytes(b),
            InvokeResponseBody::Json(j) => Visto::Aviso(serde_json::from_str(&j).unwrap()),
        });
        Ok(())
    });
    (saida, rx)
}

/// Um bloco de terminal aberto, que devolve o crédito do que lê.
struct Bloco {
    sessoes: Arc<Sessoes>,
    id: u32,
    tela: UnboundedReceiver<Visto>,
    bytes: Vec<u8>,
    avisos: Vec<Value>,
}

impl Bloco {
    async fn tentar(sessoes: &Arc<Sessoes>, nucleo: &Nucleo, f: &Ficha) -> Result<Bloco, Fim> {
        let alvo = Alvo {
            terminal: f.address.clone(),
            criado_ms: f.created_ms,
        };
        let (saida, tela) = nova_tela();
        let abrir = sessoes.abrir(nucleo, alvo, (50, 10), true, saida);
        let id = timeout(PRAZO, abrir).await.expect("abrir demorou")?;
        Ok(Bloco {
            sessoes: sessoes.clone(),
            id,
            tela,
            bytes: Vec::new(),
            avisos: Vec::new(),
        })
    }

    async fn abrir(sessoes: &Arc<Sessoes>, nucleo: &Nucleo, f: &Ficha) -> Bloco {
        Bloco::tentar(sessoes, nucleo, f).await.unwrap()
    }

    async fn ler(&mut self) {
        let visto = timeout(PRAZO, self.tela.recv()).await;
        let visto = visto.expect("a tela parou");
        match visto.unwrap_or_else(|| panic!("a sessão acabou: {:?}", self.avisos)) {
            Visto::Bytes(b) => {
                self.sessoes.confirmar(self.id, b.len() as u32).await;
                self.bytes.extend(b);
            }
            Visto::Aviso(a) => self.avisos.push(a),
        }
    }

    /// Lê até o fim da rajada, à parte: quem não lê fica para trás. Quem fica para trás abre de novo, como a tela do app.
    /// Devolve as linhas da última vez que abriu e quantas vezes foi.
    fn ler_a_rajada(mut self, hc: PathBuf, f: Ficha) -> tokio::task::JoinHandle<(Vec<u32>, u32)> {
        tokio::spawn(async move {
            let nucleo = Nucleo::do_motor(hc);
            for vez in 1..10 {
                let mut de = 0;
                loop {
                    if String::from_utf8_lossy(&self.bytes[de..]).contains("PRONTO") {
                        return (self.numeros(), vez);
                    }
                    if self.avisos.iter().any(|a| a["tipo"] == "fim") {
                        break;
                    }
                    de = self.bytes.len().saturating_sub(6);
                    self.ler().await;
                }
                assert_eq!(self.ate_o_fim().await, "atrasou");
                // Até o corte também não faltou nada.
                seguidas(&self.numeros());
                self = Bloco::abrir(&self.sessoes.clone(), &nucleo, &f).await;
            }
            panic!("ficou para trás vezes demais");
        })
    }

    async fn ate_mostrar(&mut self, trecho: &str) {
        let mut de = 0;
        while !String::from_utf8_lossy(&self.bytes[de..]).contains(trecho) {
            de = self.bytes.len().saturating_sub(trecho.len());
            self.ler().await;
        }
    }

    /// Lê até o fim da sessão, e diz o motivo dele.
    async fn ate_o_fim(&mut self) -> String {
        loop {
            if let Some(fim) = self.avisos.iter().find(|a| a["tipo"] == "fim") {
                return fim["motivo"].as_str().unwrap().to_owned();
            }
            self.ler().await;
        }
    }

    /// Os números das linhas da `rajada`, na ordem em que chegaram.
    fn numeros(&self) -> Vec<u32> {
        numeros_em(&self.bytes)
    }
}

/// Cada linha uma vez, na ordem.
fn seguidas(numeros: &[u32]) {
    let erro = numeros.windows(2).find(|n| n[1] != n[0] + 1);
    assert_eq!(
        erro,
        None,
        "de {:?}, {} linhas",
        numeros.first(),
        numeros.len()
    );
}

fn numeros_em(bytes: &[u8]) -> Vec<u32> {
    let texto = String::from_utf8_lossy(bytes);
    let partes = texto.split("linha ").skip(1);
    partes.filter_map(|p| p.get(..6)?.parse().ok()).collect()
}

fn nucleo(b: &BancaMotor) -> Nucleo {
    Nucleo::do_motor(b.hc_exe())
}

/// Um agente que manda os avisos que o teste digita, já parado.
fn mandado(b: &BancaMotor) -> Ficha {
    let f = b.agente("mandado");
    ate("o primeiro aviso", || {
        (b.ficha(&f.address).status.as_deref() == Some("idle")).then_some(())
    });
    f
}

fn rajada(b: &BancaMotor, linhas: &str) -> Ficha {
    let variaveis = [("AGENTE_FALSO", "rajada"), ("AGENTE_LINHAS", linhas)];
    b.abrir(&b.linha_do_agente(), &variaveis)
}

/// A lista que o app mantém, seguida pela ponte de `hc`.
struct Vigia {
    novidades: UnboundedReceiver<Novidade>,
    laco: tokio::task::JoinHandle<()>,
    lista: Vec<Terminal>,
}

impl Drop for Vigia {
    fn drop(&mut self) {
        self.laco.abort();
    }
}

impl Vigia {
    fn nova(hc: PathBuf) -> Vigia {
        let (tx, novidades) = unbounded_channel();
        let laco = tokio::spawn(async move {
            let nucleo = Nucleo::do_motor(hc);
            let emitir = move |n| drop(tx.send(n));
            vigiar(|ligar| nucleo.conectar(ligar), &Notify::new(), emitir).await;
        });
        Vigia {
            novidades,
            laco,
            lista: Vec::new(),
        }
    }

    /// A próxima novidade. Uma lista que já esteve em `lost` nunca volta a dizer `live`.
    async fn proxima(&mut self) {
        let novidade = timeout(PRAZO, self.novidades.recv()).await;
        match novidade.expect("nada mudou").expect("vigiar parou") {
            Novidade::Terminais(lista) => {
                for velho in self.lista.iter().filter(|t| t.state != "live") {
                    let novo = lista.iter().find(|t| t.address == velho.address);
                    let state = novo.map_or(&*velho.state, |t| &t.state);
                    assert_ne!(state, "live", "{} voltou", velho.address);
                }
                self.lista = lista;
            }
            Novidade::Conexao(c) => assert!(c.ok, "{:?}", c.erro),
        }
    }

    async fn ate_lista(&mut self, o_que: &str, certa: impl Fn(&[Terminal]) -> bool) {
        let esperar = async {
            while !certa(&self.lista) {
                self.proxima().await;
            }
        };
        let deu = timeout(PRAZO, esperar).await.is_ok();
        assert!(deu, "não aconteceu: {o_que}: {:?}", self.lista);
    }

    async fn ate_ser(&mut self, o_que: &str, f: &Ficha, certo: impl Fn(&Terminal) -> bool) {
        let achar = |l: &[Terminal]| l.iter().any(|t| t.address == f.address && certo(t));
        self.ate_lista(o_que, achar).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn lista_e_eventos() {
    let b = BancaMotor::nova();
    let antigo = mandado(&b);
    // O pedido de antes também tem a mensagem, que não vai para o disco.
    b.digitar(
        &antigo.address,
        &format!("state=blocked:kind=question:msg={MSG}\r"),
    );
    ate("o pedido", || {
        (b.ficha(&antigo.address).status.as_deref() == Some("blocked")).then_some(())
    });
    let foto = nucleo(&b).terminais().await.unwrap();
    assert_eq!(foto.len(), 1);
    assert_eq!(
        foto[0].status_msg.as_deref(),
        Some("answer: Pode? (Sim · Não)")
    );
    assert_eq!(foto[0].created_ms, Some(antigo.created_ms));

    let mut v = Vigia::nova(b.hc_exe());
    v.ate_ser("o que já estava aberto", &antigo, |t| t.state == "live")
        .await;
    let f = b.agente("mandado");
    v.ate_ser("abrir", &f, |t| {
        t.state == "live" && t.status.as_deref() == Some("idle")
    })
    .await;
    let estado = |t: &Terminal, e: &str| t.status.as_deref() == Some(e);
    b.digitar(&f.address, "state=working\r");
    v.ate_ser("trabalhar", &f, |t| estado(t, "working") && t.turn == 1)
        .await;
    b.digitar(
        &f.address,
        &format!("state=blocked:kind=question:msg={MSG}\r"),
    );
    v.ate_ser("esperar", &f, |t| {
        estado(t, "blocked")
            && t.status_kind.as_deref() == Some("question")
            && t.status_msg.as_deref() == Some("answer: Pode? (Sim · Não)")
    })
    .await;
    // Um ajudante não muda a ficha no disco: só o segurador conta que ele espera.
    b.digitar(&f.address, "state=done\r");
    v.ate_ser("parar", &f, |t| estado(t, "done")).await;
    b.digitar(
        &f.address,
        &format!("state=blocked:kind=permission:id=a1:msg={MSG}\r"),
    );
    v.ate_ser("o ajudante esperar", &f, |t| {
        estado(t, "blocked") && t.status_kind.as_deref() == Some("permission")
    })
    .await;
    b.digitar(&f.address, "state=done:id=a1\r");
    v.ate_ser("o ajudante parar", &f, |t| estado(t, "done"))
        .await;
    b.hc_json(&["label", &f.address, "etapa=2"]);
    v.ate_ser("o rótulo", &f, |t| {
        t.labels.get("etapa").is_some_and(|e| e == "2")
    })
    .await;
    b.digitar(&f.address, "sair\r");
    v.ate_ser("terminar", &f, |t| t.state == "finished" && !t.lost)
        .await;
    b.ate_terminar(&f);
    b.hc_json(&["rm", &f.address]);
    v.ate_lista("sair da lista", |l| {
        l.iter().all(|t| t.address != f.address)
    })
    .await;

    matar(antigo.processo);
    // Num PC ocupado, o Windows leva segundos para acabar com ele.
    let canal = b.canal(&antigo.address);
    ate("o segurador cair", || {
        (!Canal::existe(&canal)).then_some(())
    });
    let morreu = Instant::now();
    v.ate_ser("cair", &antigo, |t| t.state == "lost" && t.status.is_none())
        .await;
    let levou = morreu.elapsed();
    assert!(levou < Duration::from_secs(1), "{levou:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn ver_e_digitar() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let mut bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
    bloco.ate_mostrar("PRONTO").await;
    // Ver não muda nada: quem se ajusta é a tela.
    let tamanho = json!({"tipo": "tamanho", "cols": 120, "rows": 40});
    assert_eq!(bloco.avisos, [tamanho]);
    let s = bloco.id;
    assert!(sessoes.digitar(s, b"nao".to_vec()).await.is_err());
    assert_eq!(b.ficha(&f.address).cols, 120);

    // Outro muda o tamanho: quem só vê fica sabendo.
    b.pedir(
        &f.address,
        json!({"op": "tamanho", "cols": 100, "rows": 30}),
    );
    while bloco.avisos.len() < 2 {
        bloco.ler().await;
    }
    let tamanho = json!({"tipo": "tamanho", "cols": 100, "rows": 30});
    assert_eq!(bloco.avisos[1], tamanho);

    sessoes.ativar(s, 90, 20).await.unwrap();
    ate("o tamanho", || {
        let f = b.ficha(&f.address);
        ((f.cols, f.rows) == (90, 20)).then_some(())
    });
    sessoes.redimensionar(s, 91, 21).await.unwrap();
    ate("o outro tamanho", || {
        let f = b.ficha(&f.address);
        ((f.cols, f.rows) == (91, 21)).then_some(())
    });
    let partes = ["olá, ação 🚀", "\x1b[200~", "uma\nduas ç", "\x1b[201~\r"];
    let digitado = partes.concat();
    for p in partes {
        // Um byte por vez: uma letra nunca chega inteira. As marcas, sim: a tela manda cada colagem de uma vez.
        let passo = if p.starts_with('\x1b') { p.len() } else { 1 };
        for b in p.as_bytes().chunks(passo) {
            sessoes.digitar(s, b.to_vec()).await.unwrap();
        }
    }
    let lido = || fs::read_to_string(b.registro()).unwrap();
    ate("o que se digitou", || lido().ends_with('\r').then_some(()));
    assert_eq!(lido(), digitado);

    // O Enter dela só solta uma mensagem quando o agente começa a trabalhar.
    sessoes
        .digitar(s, b"state=working\r".to_vec())
        .await
        .unwrap();
    ate("trabalhar", || {
        (b.ficha(&f.address).status.as_deref() == Some("working")).then_some(())
    });

    // O que o xterm responde sozinho não é um rascunho da pessoa: a mensagem não espera por ele.
    let resposta = b"\x1b[?1;2c".to_vec();
    sessoes.responder(s, resposta).await.unwrap();
    let ligacao = Ligacao::nova(Nucleo::do_motor(b.hc_exe()));
    let antes = Instant::now();
    let envio = ligacao
        .mandar(&f.address, Some(f.created_ms), "state=done")
        .await;
    assert_eq!(envio.motivo, None);
    assert!(antes.elapsed() < Duration::from_secs(20));

    sessoes.digitar(s, b"sair\r".to_vec()).await.unwrap();
    assert_eq!(bloco.ate_o_fim().await, "terminou");
    // Já terminado, não abre mais.
    b.ate_terminar(&f);
    let fim = Bloco::tentar(&sessoes, &nucleo, &f).await.err().unwrap();
    assert_eq!(fim.motivo, Motivo::Terminou);
}

/// Os números das linhas da `rajada` que a pessoa vê num terminal deste tamanho, com o histórico dele.
fn no_xterm(bytes: &[u8], cols: u16, rows: u16) -> Vec<u32> {
    let lado = |n: u16| n.try_into().unwrap();
    let mut p = vt100::Parser::new(lado(rows), lado(cols), 5000);
    p.process(bytes);
    let tela = p.screen_mut();
    let mut texto = String::new();
    let historico = tela.scrollback_len();
    for i in 0..historico {
        tela.set_scrollback(historico - i);
        texto += &(tela.rows(0, cols).next().unwrap() + "\n");
    }
    tela.set_scrollback(0);
    texto += &tela.contents();
    numeros_em(texto.as_bytes())
}

/// Ativar no meio da saída não perde nem repete uma linha, com a tela crescendo ou encolhendo.
#[tokio::test(flavor = "multi_thread")]
async fn ativar_no_meio_da_rajada() {
    let b = BancaMotor::nova();
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let variaveis = [
        ("AGENTE_FALSO", "rajada"),
        ("AGENTE_LINHAS", "400"),
        ("AGENTE_PAUSA_MS", "2"),
    ];
    let mut erros = Vec::new();
    for vez in 0..4 {
        let (cols, rows) = [(110, 60), (110, 12)][vez % 2];
        let f = b.abrir(&b.linha_do_agente(), &variaveis);
        let mut bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
        bloco
            .ate_mostrar(&format!("linha {:06}", 100 + 7 * vez))
            .await;
        sessoes.ativar(bloco.id, cols, rows).await.unwrap();
        while !bloco.avisos.contains(&json!({"tipo": "ativa"})) {
            bloco.ler().await;
        }
        bloco.bytes.clear();
        bloco.ate_mostrar("PRONTO").await;
        let numeros = no_xterm(&bloco.bytes, cols, rows);
        if numeros != (0..400).collect::<Vec<_>>() {
            let pulos: Vec<_> = numeros.windows(2).filter(|n| n[1] != n[0] + 1).collect();
            erros.push(format!(
                "{cols}x{rows}: {} linhas, {pulos:?}",
                numeros.len()
            ));
        }
    }
    assert!(erros.is_empty(), "{erros:#?}");
}

/// O programa que pediu o foco sabe dele, e quem não pediu não recebe nada.
#[tokio::test(flavor = "multi_thread")]
async fn foco() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
    let s = bloco.id;
    assert!(sessoes.focar(s, true).await.is_err());
    sessoes.ativar(s, 120, 40).await.unwrap();
    let lido = || fs::read_to_string(b.registro()).unwrap_or_default();
    sessoes.focar(s, false).await.unwrap();
    sessoes.focar(s, true).await.unwrap();
    let pedir = b.pasta.join("foco.txt");
    fs::write(&pedir, "\x1b[?1004hCOM FOCO").unwrap();
    let ordem = format!("mostrar {}\r", pedir.display());
    sessoes.digitar(s, ordem.clone().into()).await.unwrap();
    b.ate_mostrar(&f.address, "COM FOCO");
    let antes = lido();
    assert!(antes.starts_with(&ordem), "{antes:?}");
    // O Enter dela só solta uma mensagem quando o agente começa a trabalhar.
    let trabalhar = b"state=working\r".to_vec();
    sessoes.digitar(s, trabalhar).await.unwrap();
    ate("trabalhar", || {
        (b.ficha(&f.address).status.as_deref() == Some("working")).then_some(())
    });
    sessoes.focar(s, false).await.unwrap();
    sessoes.focar(s, true).await.unwrap();
    ate("o foco", || lido().ends_with("\x1b[O\x1b[I").then_some(()));
    // Não é um rascunho da pessoa: uma mensagem não espera por ele.
    let ligacao = Ligacao::nova(Nucleo::do_motor(b.hc_exe()));
    let antes = Instant::now();
    let envio = ligacao.mandar(&f.address, Some(f.created_ms), "state=done");
    assert_eq!(envio.await.motivo, None);
    assert!(antes.elapsed() < Duration::from_secs(20));
}

/// O que sobra na tela depois de ativar: o Windows redesenha tudo no tamanho novo, e nada pode aparecer duas vezes.
#[tokio::test(flavor = "multi_thread")]
async fn ativar_nao_repete() {
    let b = BancaMotor::nova();
    let f = rajada(&b, "300");
    b.ate_mostrar(&f.address, "PRONTO");
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let mut bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
    sessoes.ativar(bloco.id, 110, 12).await.unwrap();
    while !bloco.avisos.contains(&json!({"tipo": "ativa"})) {
        bloco.ler().await;
    }
    bloco.bytes.clear();
    bloco.ate_mostrar("PRONTO").await;
    sessoes.digitar(bloco.id, b"x\r".to_vec()).await.unwrap();
    bloco.ate_mostrar("RECEBI 2").await;
    let numeros = no_xterm(&bloco.bytes, 110, 12);
    assert_eq!(numeros, (0..300).collect::<Vec<_>>());
}

#[tokio::test(flavor = "multi_thread")]
async fn sem_buraco() {
    let b = BancaMotor::nova();
    let linhas = 50_000;
    let f = rajada(&b, "50000");
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let (mut blocos, mut no_meio) = (Vec::new(), 0);
    // Um atrás do outro, cada um aberto noutro ponto da saída. O último, já com tudo escrito.
    for vez in 0..5 {
        let mut bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
        let acabou = |b: &Bloco| b.bytes.ends_with(b"PRONTO\r\n");
        while vez < 3 && bloco.bytes.len() < 500_000 && !acabou(&bloco) {
            bloco.ler().await;
        }
        no_meio += usize::from(bloco.numeros().last().is_none_or(|n| *n < linhas - 1));
        if vez == 3 {
            ate_parar(&b, &f);
        }
        blocos.push(bloco.ler_a_rajada(b.hc_exe(), f.clone()));
    }
    assert!(no_meio > 2, "a rajada acabou antes das telas");
    let mut sem_corte = 0;
    for (vez, bloco) in blocos.into_iter().enumerate() {
        let (numeros, aberturas) = bloco.await.unwrap();
        println!("bloco {vez}: de {}, {aberturas} aberturas", numeros[0]);
        seguidas(&numeros);
        assert_eq!(numeros.last(), Some(&(linhas - 1)), "bloco {vez}");
        // A tela e as 5000 linhas acima dela.
        assert!(numeros[0] == 0 || numeros.len() > 4900, "bloco {vez}");
        sem_corte += usize::from(vez < 4 && aberturas == 1);
    }
    assert!(sem_corte > 0, "nenhuma tela aguentou a rajada");
}

/// Quanto o agente levou do começo ao fim, pelo relógio do próprio segurador.
fn ate_parar(b: &BancaMotor, f: &Ficha) -> u64 {
    ate("o fim da rajada", || {
        let f = b.ficha(&f.address);
        (f.status.as_deref() == Some("idle")).then(|| f.status_ms.unwrap() - f.created_ms)
    })
}

#[tokio::test(flavor = "multi_thread")]
async fn tela_lenta() {
    let b = BancaMotor::nova();
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let (mut sozinho, mut visto) = (u64::MAX, u64::MAX);
    // Em pares, e vale o melhor de cada: o PC pode estar compilando ao lado.
    let (mut vezes, mut tarde) = (0, 0);
    while vezes < 4 {
        let f = rajada(&b, "50000");
        sozinho = sozinho.min(ate_parar(&b, &f));
        b.pedir(&f.address, json!({"op": "encerrar"}));

        let f = rajada(&b, "50000");
        let alvo = Alvo {
            terminal: f.address.clone(),
            criado_ms: f.created_ms,
        };
        // Este nunca diz que leu.
        let (saida, mut parada) = nova_tela();
        let id = sessoes.abrir(&nucleo, alvo, (50, 10), true, saida).await;
        assert!(id.is_ok(), "{id:?}");
        let boa = Bloco::abrir(&sessoes, &nucleo, &f)
            .await
            .ler_a_rajada(b.hc_exe(), f.clone());
        visto = visto.min(ate_parar(&b, &f));
        // A outra tela nem percebe.
        let (numeros, _) = boa.await.unwrap();
        seguidas(&numeros);
        assert_eq!(numeros.last(), Some(&49_999));

        let mut mandados = Vec::new();
        let fim = loop {
            match timeout(Duration::from_secs(5), parada.recv()).await {
                Ok(Some(Visto::Bytes(bytes))) => mandados.extend(bytes),
                Ok(Some(Visto::Aviso(a))) if a["tipo"] == "fim" => break Some(a),
                Ok(Some(Visto::Aviso(_))) => {}
                Ok(None) => panic!("a sessão largou a tela"),
                Err(_) => break None,
            }
        };
        assert!(
            mandados.len() <= 256 * 1024,
            "sem crédito: {}",
            mandados.len()
        );
        if let Some(fim) = fim {
            assert_eq!(fim["motivo"], "atrasou");
            vezes += 1;
        } else {
            // Só pode não ter ficado para trás se abriu com menos de 2 MB pela frente.
            let primeiro = numeros_em(&mandados)[0];
            assert!(primeiro > 20_000, "nunca foi cortada: abriu em {primeiro}");
            tarde += 1;
            assert!(tarde < 10, "o PC está ocupado demais para medir");
        }
        let mut outra = Bloco::abrir(&sessoes, &nucleo, &f).await;
        outra.ate_mostrar("PRONTO").await;
        assert_eq!(outra.numeros().last(), Some(&49_999));
        sessoes.fechar_todas().await;
        b.pedir(&f.address, json!({"op": "encerrar"}));
        b.ate_terminar(&f);
    }
    println!("5 MB: {sozinho} ms sem ninguém, {visto} ms com uma tela parada");
    assert!(visto * 5 <= sozinho * 6, "{visto} ms contra {sozinho} ms");
}

/// Mostra uma pergunta e depois as teclas que recebeu. Com `permission`, o pedido é uma permissão.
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

#[tokio::test(flavor = "multi_thread")]
async fn mandar_e_responder() {
    let b = BancaMotor::nova();
    let script = b.pasta.join("pergunta.py");
    fs::write(&script, PERGUNTA).unwrap();
    let python = Command::new("python")
        .args(["-c", "import sys; print(sys.executable)"])
        .output()
        .unwrap();
    let python = String::from_utf8(python.stdout).unwrap();
    let ligacao = Ligacao::nova(nucleo(&b));
    for (modo, esperado) in [("question", Some("teclas: ['2']")), ("permission", None)] {
        let linha = format!(
            r#""{}" -I "{}" {modo}"#,
            python.trim(),
            script.to_string_lossy()
        );
        let f = b.abrir(&linha, &[]);
        let tela_com = async |texto: &str| {
            let olhar = async {
                while !ligacao
                    .ler_tela(&f.address, 1)
                    .await
                    .unwrap()
                    .contains(texto)
                {
                    sleep(Duration::from_millis(50)).await;
                }
            };
            let deu = timeout(PRAZO, olhar).await.is_ok();
            assert!(deu, "{modo}: não apareceu {texto}");
        };
        tela_com("esc to cancel").await;
        let alvo = json!({"terminal": f.address});
        let registro = ligacao.chamar("terminal.get", alvo, PRAZO).await.unwrap();
        assert_eq!(registro["status"]["state"], "blocked", "{modo}");
        assert_eq!(registro["status"]["kind"], modo);
        let pedido = Pedido {
            status_ms: registro["status_ms"].as_u64(),
            turn: registro["turn"].as_u64().unwrap(),
            status_msg: registro["status"]["msg"].as_str().map(str::to_owned),
        };
        // Quem espera a pessoa não recebe mensagem.
        let envio = ligacao.mandar(&f.address, Some(f.created_ms), "oi").await;
        assert_eq!(
            envio.motivo.as_deref(),
            Some("O líder está esperando você.")
        );
        let mut velho = pedido.clone();
        velho.status_ms = velho.status_ms.map(|ms| ms - 1);
        for (rotulo, pedido) in [("Sim", &pedido), ("Não", &velho)] {
            let errada = ligacao.responder(&f.address, 2, rotulo, pedido).await;
            assert!(!errada.enviado && !errada.incerto, "{modo}: {errada:?}");
        }
        let certa = ligacao.responder(&f.address, 2, "Não", &pedido).await;
        assert_eq!(certa.enviado, esperado.is_some(), "{modo}: {certa:?}");
        match esperado {
            Some(teclas) => {
                assert_eq!(certa.motivo, None, "{modo}");
                tela_com(teclas).await;
            }
            None => tela_com("esc to cancel").await,
        }
    }

    let f = mandado(&b);
    let mandar = |texto| ligacao.mandar(&f.address, Some(f.created_ms), texto);
    let envio = mandar("state=done").await;
    assert_eq!(
        (json!(envio.estado), envio.motivo),
        (json!("enviado"), None)
    );
    ate("a mensagem", || {
        (b.ficha(&f.address).status.as_deref() == Some("done")).then_some(())
    });
    assert_eq!(fs::read_to_string(b.registro()).unwrap(), "state=done\r");
    b.digitar(&f.address, "sair\r");
    b.ate_terminar(&f);
    let envio = mandar("oi").await;
    assert_eq!(json!(envio.estado), "recusado");
    assert_eq!(envio.motivo.as_deref(), Some("Este líder fechou."));
}

/// Uma ficha viva escrita à mão. Sai antes de a banca encerrar o que está aberto.
struct FichaFalsa(PathBuf);

impl FichaFalsa {
    fn nova(b: &BancaMotor, modelo: &Ficha, address: &str) -> FichaFalsa {
        let mut f = modelo.clone();
        (f.address, f.processo) = (address.to_owned(), 0);
        let caminho = b.raiz.join(format!("terminais/{address}.json"));
        fs::write(&caminho, serde_json::to_vec(&f).unwrap()).unwrap();
        FichaFalsa(caminho)
    }
}

impl Drop for FichaFalsa {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Um segurador escrito à mão, que atende cada pedido como o teste mandar. Falso: ele fecha aquele canal, e continua lá.
fn segurador_falso(
    b: &BancaMotor,
    address: &str,
    atender: impl Fn(&Value, &mut File) -> bool + Send + Sync + 'static,
) {
    let mut dono = Canal::criar(&b.canal(address)).unwrap();
    let atender = Arc::new(atender);
    std::thread::spawn(move || {
        while let Ok(mut quem) = dono.aceitar() {
            let atender = atender.clone();
            std::thread::spawn(move || {
                let mut decodificador = Decodificador::default();
                let mut pedaco = [0; 4096];
                while let Ok(n @ 1..) = quem.read(&mut pedaco) {
                    for q in decodificador.alimentar(&pedaco[..n]).unwrap() {
                        let pedido = serde_json::from_slice(&q.dados).unwrap();
                        if !atender(&pedido, &mut quem) {
                            return;
                        }
                    }
                }
            });
        }
    });
}

/// Um quadro do segurador escrito à mão. Quem pediu pode já ter saído.
fn contar(quem: &mut File, canal: u32, dados: impl Into<Vec<u8>>) {
    let (tipo, dados) = (Tipo::Data, dados.into());
    let _ = quem.write_all(&codificar(&Quadro { canal, tipo, dados }));
}

/// Cortado pelo segurador, o terminal continua vivo: a tela abre de novo, em vez de dizer que ele caiu.
#[tokio::test(flavor = "multi_thread")]
async fn cortado_nao_e_caido() {
    let b = BancaMotor::nova();
    let modelo = mandado(&b);
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    for (address, caso) in [
        ("d901", "na copia"),
        ("d902", "ficha ilegivel"),
        ("d903", "terminou"),
    ] {
        let falsa = FichaFalsa::nova(&b, &modelo, address);
        let caminho = falsa.0.clone();
        let mut f = modelo.clone();
        f.address = address.to_owned();
        let ficha = f.clone();
        segurador_falso(&b, address, move |pedido, quem| {
            if pedido["op"] == "oi" {
                contar(quem, 0, r#"{"protocolo":1}"#);
                return true;
            }
            let cabeca = json!({"ficha": ficha, "cols": 120, "rows": 40, "tamanhos": [], "descartados": 0,
                "partida": 0, "bytes": 6});
            contar(quem, 0, cabeca.to_string());
            if caso == "na copia" {
                contar(quem, 1, "PRO");
                return false;
            }
            contar(quem, 1, "PRONTO");
            // Quem pergunta como acabou encontra a ficha pela metade.
            fs::write(&caminho, "{").unwrap();
            if caso == "terminou" {
                let (mut fim, caminho) = (ficha.clone(), caminho.clone());
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(50));
                    (fim.state, fim.exit_code) = (Estado::Finished, Some(0));
                    fs::write(caminho, serde_json::to_vec(&fim).unwrap()).unwrap();
                });
            }
            false
        });
        match Bloco::tentar(&sessoes, &nucleo, &f).await {
            Err(fim) => assert_eq!((caso, fim.motivo), ("na copia", Motivo::Atrasou)),
            Ok(mut bloco) => {
                let esperado = if caso == "terminou" { caso } else { "atrasou" };
                assert_eq!(bloco.ate_o_fim().await, esperado, "{caso}");
            }
        }
    }
}

/// Outro muda o tamanho enquanto a tela ainda está sendo copiada: ela já vem no último.
#[tokio::test(flavor = "multi_thread")]
async fn tamanho_no_meio_da_copia() {
    let b = BancaMotor::nova();
    let mut f = mandado(&b);
    f.address = "d904".into();
    let _falsa = FichaFalsa::nova(&b, &f, "d904");
    let ficha = f.clone();
    segurador_falso(&b, "d904", move |pedido, quem| {
        if pedido["op"] == "oi" {
            contar(quem, 0, r#"{"protocolo":1}"#);
            return true;
        }
        let linhas = |de: u32, ate: u32| -> String {
            let linhas: Vec<_> = (de..ate).map(|n| format!("linha {n:06}")).collect();
            linhas.join("\r\n")
        };
        let tela = linhas(0, 40);
        let cabeca = json!({"ficha": ficha, "cols": 120, "rows": 40, "tamanhos": [[tela.len(), 110, 30]],
            "descartados": 0, "partida": 0, "bytes": tela.len()});
        contar(quem, 0, cabeca.to_string());
        contar(quem, 1, tela);
        contar(quem, 0, r#"{"tamanho":[100,20]}"#);
        // O Windows redesenha uma vez só, no último.
        contar(quem, 1, format!("\x1b[H{}\x1b[?25h", linhas(20, 40)));
        contar(quem, 1, "\r\nPRONTO");
        true
    });
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let mut bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
    bloco.ate_mostrar("PRONTO").await;
    let tamanho = json!({"tipo": "tamanho", "cols": 100, "rows": 20});
    assert_eq!(bloco.avisos, [tamanho]);
    let numeros = no_xterm(&bloco.bytes, 100, 20);
    assert_eq!(numeros, (0..40).collect::<Vec<_>>());
    // O segurador escrito à mão nunca termina: quem larga é a tela.
    sessoes.fechar_todas().await;
}

/// Quem já caiu nunca aparece como vivo, nem por um instante: a ficha dele no disco ainda diz que sim.
#[tokio::test(flavor = "multi_thread")]
async fn um_caido_nunca_volta() {
    let b = BancaMotor::nova();
    let modelo = mandado(&b);
    let mut v = Vigia::nova(b.hc_exe());
    v.ate_ser("o vivo", &modelo, |t| t.state == "live").await;
    let mut falsas = Vec::new();
    for n in 910..925 {
        let address = format!("d{n}");
        falsas.push(FichaFalsa::nova(&b, &modelo, &address));
        let caiu = |t: &Terminal| t.address == address;
        while !v.lista.iter().any(caiu) {
            v.proxima().await;
        }
        let deste = v.lista.iter().find(|t| caiu(t)).unwrap();
        assert_eq!(deste.state, "lost", "{address}");
        // Como `hc arrumar`, que anota nela quando caiu.
        let mut f = modelo.clone();
        (f.address, f.finished_ms) = (address.clone(), Some(n));
        fs::write(&falsas.last().unwrap().0, serde_json::to_vec(&f).unwrap()).unwrap();
    }
    // Um que muda por último: até aqui, a lista já viu todos os outros.
    b.digitar(&modelo.address, "state=working\r");
    while !v
        .lista
        .iter()
        .any(|t| t.status.as_deref() == Some("working"))
    {
        v.proxima().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn versao_anterior() {
    let b = BancaMotor::nova();
    let versao = |v: &str| {
        let pasta = b.raiz.join(v);
        fs::create_dir_all(&pasta).unwrap();
        fs::copy(b.hc_exe(), pasta.join("hc.exe")).unwrap();
        pasta.join("hc.exe")
    };
    let (a, nova) = (versao("0.7.1-a"), versao("0.7.1-b"));
    let mut abrir = b.comando(&a);
    abrir.env("AGENTE_FALSO", "eco");
    let aberto = b.abrir_por(abrir, &b.pedido(&b.linha_do_agente()));
    let f: Ficha = serde_json::from_slice(&aberto.stdout).unwrap();
    assert_eq!(f.versao, "0.7.1-a");
    b.ate_mostrar(&f.address, "PRONTO");

    // Um segurador de amanhã.
    let _falsa = FichaFalsa::nova(&b, &f, "d900");
    segurador_falso(&b, "d900", |_, quem| {
        contar(quem, 0, r#"{"protocolo":2,"versao":"9.9.9"}"#);
        true
    });

    let mut v = Vigia::nova(nova.clone());
    let vivo = |t: &Terminal| t.state == "live";
    v.ate_ser("o de antes", &f, vivo).await;
    let mut de_amanha = f.clone();
    de_amanha.address = "d900".into();
    v.ate_ser("o de amanhã", &de_amanha, vivo).await;

    let (nucleo, sessoes) = (Nucleo::do_motor(nova.clone()), Arc::<Sessoes>::default());
    let fim = Bloco::tentar(&sessoes, &nucleo, &de_amanha).await;
    let fim = fim.err().expect("abriu um que não entende");
    let mais_novo = "Este agente foi aberto por um Dux mais novo. Atualize o Dux.";
    assert_eq!((fim.motivo, &*fim.mensagem), (Motivo::Falhou, mais_novo));

    let mut bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
    bloco.ate_mostrar("PRONTO").await;
    sessoes.ativar(bloco.id, 120, 40).await.unwrap();
    sessoes.digitar(bloco.id, b"oi\r".to_vec()).await.unwrap();
    bloco.ate_mostrar("RECEBI 3").await;
    let ligacao = Ligacao::nova(Nucleo::do_motor(nova));
    let tela = ligacao.ler_tela(&f.address, 50).await.unwrap();
    assert!(tela.contains("RECEBI 3"), "{tela}");
    let alvo = json!({"terminal": f.address});
    let fim = ligacao.chamar("terminal.kill", alvo, PRAZO).await.unwrap();
    assert_eq!(fim["state"], "finished");
    assert_eq!(bloco.ate_o_fim().await, "terminou");
    v.ate_ser("o fim", &f, |t| t.state == "finished").await;
    v.ate_ser("o de amanhã ainda", &de_amanha, vivo).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn uma_ficha_estragada() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let terminais = b.raiz.join("terminais");
    let inteira = fs::read(terminais.join(format!("{}.json", f.address))).unwrap();
    fs::write(terminais.join("d9.json"), &inteira[..inteira.len() / 2]).unwrap();
    fs::write(terminais.join("d8.json"), "").unwrap();
    let mut v = Vigia::nova(b.hc_exe());
    v.ate_ser("o bom", &f, |t| t.state == "live").await;
    let outro = mandado(&b);
    v.ate_ser("o novo", &outro, |t| t.state == "live").await;
    assert_eq!(v.lista.len(), 2);
    b.digitar(&f.address, "state=working\r");
    v.ate_ser("mudar", &f, |t| t.status.as_deref() == Some("working"))
        .await;

    // Uma ficha boa que estraga não derruba o terminal, que continua lá.
    let caminho = terminais.join(format!("{}.json", f.address));
    fs::write(&caminho, "{").unwrap();
    b.digitar(&f.address, "state=done\r");
    v.ate_ser("ainda contar", &f, |t| t.status.as_deref() == Some("done"))
        .await;
    // E o segurador a grava de novo, inteira. Antes disso a banca não o acharia para encerrar.
    ate("a ficha de novo", || (b.fichas().len() == 2).then_some(()));
}

/// A ponte sem o cliente do app, para mandar o que ele nunca mandaria.
struct Crua {
    filho: Child,
    entrada: Option<ChildStdin>,
    quadros: Receiver<Quadro>,
}

impl Drop for Crua {
    fn drop(&mut self) {
        let _ = self.filho.kill();
        let _ = self.filho.wait();
    }
}

impl Crua {
    fn nova(hc: &Path) -> Crua {
        let mut filho = Command::new(hc)
            .arg("connect")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut entrada = filho.stdin.take().unwrap();
        let hello = json!({"jsonrpc": "2.0", "id": 1, "method": "hello", "params": {"generation": 1, "framed": true}});
        entrada.write_all(format!("{hello}\n").as_bytes()).unwrap();
        let mut saida = filho.stdout.take().unwrap();
        let (tx, quadros) = channel();
        std::thread::spawn(move || {
            let mut linha = Vec::new();
            while linha.last() != Some(&b'\n') {
                let mut b = [0];
                saida.read_exact(&mut b).unwrap();
                linha.push(b[0]);
            }
            let r: Value = serde_json::from_slice(&linha).unwrap();
            assert_eq!(r["result"]["generation"], 1);
            let mut decodificador = Decodificador::default();
            let mut pedaco = vec![0; 65536];
            while let Ok(n @ 1..) = saida.read(&mut pedaco) {
                for q in decodificador.alimentar(&pedaco[..n]).unwrap() {
                    let _ = tx.send(q);
                }
            }
        });
        Crua {
            filho,
            entrada: Some(entrada),
            quadros,
        }
    }

    fn escrever(&mut self, bytes: &[u8]) {
        let entrada = self.entrada.as_mut().unwrap();
        entrada.write_all(bytes).unwrap();
        entrada.flush().unwrap();
    }

    fn mandar(&mut self, canal: u32, tipo: Tipo, dados: impl Into<Vec<u8>>) {
        let dados = dados.into();
        self.escrever(&codificar(&Quadro { canal, tipo, dados }));
    }

    fn quadro(&self) -> Quadro {
        self.quadros.recv_timeout(PRAZO).expect("a ponte calou")
    }

    fn resposta(&self) -> Value {
        loop {
            let q = self.quadro();
            if q.canal == 0 {
                return serde_json::from_slice(&q.dados).unwrap();
            }
        }
    }

    fn pedir(&mut self, id: u64, metodo: &str, params: Value) -> Value {
        let p = json!({"jsonrpc": "2.0", "id": id, "method": metodo, "params": params});
        self.mandar(0, Tipo::Data, p.to_string());
        let r = self.resposta();
        assert_eq!(r["id"], id);
        r
    }

    fn sair(mut self) {
        self.entrada = None;
        ate("a ponte sair", || self.filho.try_wait().unwrap());
    }
}

#[test]
fn um_pedido_ruim_nao_derruba() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let mut p = Crua::nova(&b.hc_exe());
    let kind = |r: &Value| r["error"]["data"]["kind"].as_str().unwrap().to_owned();
    let r = p.pedir(2, "server.stop", json!({}));
    assert_eq!(kind(&r), "unknown_method");
    assert!(!r["error"]["message"].as_str().unwrap().is_empty());
    assert_eq!(
        kind(&p.pedir(3, "terminal.get", json!({}))),
        "invalid_params"
    );
    let r = p.pedir(4, "terminal.get", json!({"terminal": "d77"}));
    assert_eq!(kind(&r), "not_found");
    // Um JSON pela metade, um tipo de quadro que não existe, e um quadro grande demais.
    p.mandar(0, Tipo::Data, "{\"id\":");
    assert_eq!(kind(&p.resposta()), "invalid_params");
    p.escrever(&[0, 0, 0, 0, 99, 3, 0, 0, 0, b'a', b'b', b'c']);
    assert_eq!(kind(&p.resposta()), "invalid_params");
    let grande = 17 * 1024 * 1024_u32;
    p.escrever(&[&[0, 0, 0, 0, 0][..], &grande.to_le_bytes()].concat());
    p.escrever(&vec![b'x'; grande as usize]);
    assert_eq!(kind(&p.resposta()), "invalid_params");
    // Um canal que não existe não é de ninguém.
    p.mandar(77, Tipo::Data, "x");
    p.mandar(77, Tipo::Close, "");
    let r = p.pedir(5, "terminal.get", json!({"terminal": f.address}));
    assert_eq!(r["result"]["address"], f.address);

    // O fim, como a ponte o diz.
    let ver = json!({"terminal": f.address, "observe": true, "resize_notifications": true, "history": 5000});
    let r = p.pedir(6, "terminal.attach", ver.clone());
    assert_eq!(r["result"]["automatic_input"], true);
    let canal = r["result"]["channel"].as_u64().unwrap() as u32;
    let outro = p.pedir(7, "terminal.attach", ver)["result"]["channel"].clone();
    let outro = outro.as_u64().unwrap() as u32;
    // Largar um fluxo é confirmado, e não toca no outro.
    p.mandar(outro, Tipo::Close, "");
    let mut fechou = None;
    while fechou.is_none() {
        let q = p.quadro();
        fechou = (q.canal == outro && q.tipo == Tipo::Close).then_some(q.dados);
    }
    assert_eq!(fechou.unwrap(), b"");
    b.digitar(&f.address, "sair\r");
    let fim = loop {
        let q = p.quadro();
        assert_ne!(q.canal, outro);
        if q.canal == canal && q.tipo == Tipo::Close {
            break serde_json::from_slice::<Value>(&q.dados).unwrap();
        }
    };
    assert_eq!(fim["reason"], "exited");
    p.sair();
}

/// O app fechou: a ponte sai, e nem o agente nem quem mais assiste percebem.
#[tokio::test(flavor = "multi_thread")]
async fn a_ponte_sai_com_o_app() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let mut p = Crua::nova(&b.hc_exe());
    let r = p.pedir(2, "events.subscribe", json!({}));
    assert_eq!(r["result"]["terminals"][0]["address"], f.address);
    let ver = json!({"terminal": f.address, "cols": 100, "rows": 30, "history": 5000});
    let r = p.pedir(3, "terminal.attach", ver);
    assert_eq!(r["result"]["terminal"]["cols"], 100);
    let processo = p.filho.id();
    p.sair();
    assert!(!prova::vivo(processo));

    // Derrubada à força no meio de uma leitura, o segurador solta a ponta dela.
    let mut p = Crua::nova(&b.hc_exe());
    p.pedir(2, "events.subscribe", json!({}));
    drop(p);
    let canal = Canal::ligar(&b.canal(&f.address), PRAZO).unwrap();
    ate("o segurador soltar", || {
        // Esta e a que espera a próxima.
        (prova::pontas(&canal).unwrap() <= 2).then_some(())
    });
    drop(canal);
    b.digitar(&f.address, "state=working\r");
    ate("o agente seguir", || {
        (b.ficha(&f.address).status.as_deref() == Some("working")).then_some(())
    });
}

/// Uma tela fechada não deixa nada para trás, nem com o agente parado.
#[tokio::test(flavor = "multi_thread")]
async fn fechar_a_tela_solta_o_segurador() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let canal = Canal::ligar(&b.canal(&f.address), PRAZO).unwrap();
    let pontas = || prova::pontas(&canal).unwrap();
    let mut blocos = Vec::new();
    for _ in 0..5 {
        let mut bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
        bloco.ate_mostrar("PRONTO").await;
        sessoes.ativar(bloco.id, 120, 40).await.unwrap();
        blocos.push(bloco);
    }
    assert!(pontas() > 5, "{}", pontas());
    // Fica uma aberta: a ponte continua lá.
    for bloco in &blocos[1..] {
        sessoes.fechar(bloco.id).await;
    }
    // Esta, a que espera a próxima, e as duas da tela que ficou.
    ate("o segurador soltar", || (pontas() <= 4).then_some(()));
}

#[tokio::test(flavor = "multi_thread")]
async fn encerra_so_o_pedido() {
    let b = BancaMotor::nova();
    let mut pedido: Value = serde_json::from_slice(&b.pedido(&b.linha_do_agente())).unwrap();
    pedido["name"] = json!("com-nome");
    let aberto = b.abrir_por(b.comando(b.hc_exe()), pedido.to_string().as_bytes());
    let um: Ficha = serde_json::from_slice(&aberto.stdout).unwrap();
    let outro = b.agente("eco");
    let hc = conectar(OsStr::new(&b.hc_exe()), &["connect"], PRAZO)
        .await
        .unwrap();
    // Um nome pode passar para outro terminal: só o endereço vale.
    let nome = hc.chamar("terminal.kill", json!({"terminal": "com-nome"}));
    assert!(nome.await.is_err());
    let fim = hc.chamar("terminal.kill", json!({"terminal": um.address}));
    assert_eq!(fim.await.unwrap()["state"], "finished");
    assert_eq!(b.ficha(&um.address).state, Estado::Finished);
    assert_eq!(b.ficha(&outro.address).state, Estado::Live);
    // De novo não é um erro: ele já está como se pediu.
    let fim = hc.chamar("terminal.kill", json!({"terminal": um.address}));
    assert_eq!(fim.await.unwrap()["state"], "finished");
}

/// Quem cai no meio de uma sessão aberta: a tela diz, e não fica esperando.
#[tokio::test(flavor = "multi_thread")]
async fn cair_com_a_tela_aberta() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let (nucleo, sessoes) = (nucleo(&b), Arc::<Sessoes>::default());
    let mut bloco = Bloco::abrir(&sessoes, &nucleo, &f).await;
    sessoes.ativar(bloco.id, 120, 40).await.unwrap();
    let canal = b.canal(&f.address);
    let antes = Instant::now();
    matar(f.processo);
    let sumir = tokio::task::spawn_blocking(move || {
        ate("o canal sumir", || (!Canal::existe(&canal)).then_some(()));
        antes.elapsed()
    });
    assert_eq!(bloco.ate_o_fim().await, "perdido");
    let (soube, sumiu) = (antes.elapsed(), sumir.await.unwrap());
    let tempos = format!("depois de matar: o canal sumiu em {sumiu:?}, a tela soube em {soube:?}");
    // Folgado: num PC ocupado, o Windows leva segundos para acabar com ele. Um caso lento que passa também aparece, e por
    // isso não vai por `println!`, que o teste esconde.
    if soube > Duration::from_secs(2) {
        writeln!(io::stderr(), "cair_com_a_tela_aberta: {tempos}").unwrap();
    }
    assert!(soube < Duration::from_secs(10), "{tempos}");
    let fim = Bloco::tentar(&sessoes, &nucleo, &f).await.err().unwrap();
    assert_eq!(fim.motivo, Motivo::Perdido, "{}", fim.mensagem);
}
