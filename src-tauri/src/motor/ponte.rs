//! A ponte: `hc connect`, por onde o app fala com os terminais do motor do mesmo jeito que fala com o Herdr. Uma linha
//! de apresentação e depois quadros nos dois sentidos: os pedidos no canal 0, e um fluxo em cada um dos outros.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs::File;
use std::io::{self, BufRead, Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel, sync_channel};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};
use std::{process, thread};

use serde_json::{Value, json};

use super::comando::{
    self, Recusa, conversar, interno, ligar as ligar_em, pedir_por, recusa, registro,
};
use super::ficha::{self, Estado, Ficha};
use super::guardado::{Guardado, letras_inteiras};
use super::quadro::{MAX_DADOS, Quadro, Tipo, codificar};
use super::segurador::PROTOCOLO;
use super::sistema::Canal;
use super::tela;

const RECURSOS: [&str; 4] = ["framed", "attach", "events", "automatic_input"];
/// Quanto cada fluxo pode mandar antes de o app dizer que leu.
const CREDITO: usize = 256 * 1024;
/// Um fluxo parte a saída nisto, para um não segurar os outros.
const PARTE: usize = 32 * 1024;
/// Quanto da saída espera por uma tela lenta. Passou disto, ela pede de novo, e volta já no fim.
const ATRASO: usize = 2 * 1024 * 1024;
/// As linhas acima da tela, se o app não disser quantas.
const HISTORICO: u64 = 5000;
/// Quanto do que se cola vai de cada vez ao segurador. Cada byte pode virar seis no pedido.
const COLADO: usize = 1024 * 1024;
/// Quanto o Windows tem para redesenhar uma tela que acabou de mudar de tamanho.
const ESPERA_DO_REDESENHO: Duration = Duration::from_millis(500);
const RONDA_DA_PASTA: Duration = Duration::from_millis(300);
/// Quanto a primeira lista espera por um segurador que não responde. A ficha dele entra do mesmo jeito.
const ESPERA_DA_LISTA: Duration = Duration::from_secs(2);
/// O app dá a conexão por morta com 45 s de silêncio.
const BATIDA: Duration = Duration::from_secs(15);
const MAIS_NOVO: &str = "Este agente foi aberto por um Dux mais novo. Atualize o Dux.";

/// Fala com o app até ele fechar a entrada, e sai com ele.
pub fn ligar() -> ! {
    let mut entrada = io::stdin().lock();
    if apresentar(&mut entrada).is_ok() {
        let ponte = Arc::new(Ponte {
            saida: Arc::new(Saida(Mutex::new(Box::new(io::stdout())))),
            fluxos: Mutex::default(),
            ultimo: AtomicU32::new(0),
            lista: OnceLock::new(),
        });
        while ponte.receber(&mut entrada).is_ok() {}
    }
    process::exit(0)
}

fn apresentar(entrada: &mut impl BufRead) -> io::Result<()> {
    let mut linha = Vec::new();
    entrada.take(64 * 1024).read_until(b'\n', &mut linha)?;
    let p: Value = serde_json::from_slice(&linha).unwrap_or_default();
    let serve =
        p["method"] == "hello" && p["params"]["generation"] == 1 && p["params"]["framed"] == true;
    let r = match serve {
        true => Ok(
            json!({"generation": 1, "framed": true, "features": RECURSOS, "version": ficha::versao()}),
        ),
        false => recusa(
            "unsupported",
            "O motor do Dux só fala a geração 1, em quadros.",
        ),
    };
    let mut saida = io::stdout();
    writeln!(saida, "{}", resposta(&p["id"], r))?;
    saida.flush()?;
    serve.then_some(()).ok_or(io::ErrorKind::InvalidData.into())
}

fn resposta(id: &Value, r: Result<Value, Recusa>) -> Value {
    match r {
        Ok(v) => json!({"jsonrpc": "2.0", "id": id, "result": v}),
        Err((kind, message)) => {
            json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32000, "message": message, "data": {"kind": kind}}})
        }
    }
}

struct Saida(Mutex<Box<dyn Write + Send>>);

impl Saida {
    fn mandar(&self, canal: u32, tipo: Tipo, dados: Vec<u8>) {
        let q = codificar(&Quadro { canal, tipo, dados });
        let mut saida = self.0.lock().unwrap();
        if saida.write_all(&q).and_then(|()| saida.flush()).is_err() {
            // O app se foi.
            process::exit(0);
        }
    }
}

/// Por onde vai o que a pessoa digita, até quem escreve no terminal.
type Mao = Sender<(Tipo, Vec<u8>)>;

/// Um canal do app. O que ainda não cabe no crédito dele espera aqui, na ordem.
struct Fluxo {
    canal: u32,
    saida: Arc<Saida>,
    fila: Mutex<Fila>,
    andou: Condvar,
    /// Nada para quem só vê.
    mao: Mutex<Option<Mao>>,
}

struct Fila {
    credito: usize,
    quadros: VecDeque<(Tipo, Vec<u8>)>,
    bytes: usize,
    /// O fim já foi dito ou está na fila: nada mais entra.
    fechada: bool,
}

impl Fluxo {
    fn novo(canal: u32, saida: Arc<Saida>, mao: Option<Mao>) -> Fluxo {
        Fluxo {
            canal,
            saida,
            fila: Mutex::new(Fila {
                credito: CREDITO,
                quadros: VecDeque::new(),
                bytes: 0,
                fechada: false,
            }),
            andou: Condvar::new(),
            mao: Mutex::new(mao),
        }
    }

    /// Quantos bytes ainda esperam por crédito. Nada: o fluxo acabou.
    fn por(&self, tipo: Tipo, dados: &[u8]) -> Option<usize> {
        let mut f = self.fila.lock().unwrap();
        if f.fechada {
            return None;
        }
        if tipo == Tipo::Data {
            f.bytes += dados.len();
            let partes = dados.chunks(PARTE).map(|p| (tipo, p.to_vec()));
            f.quadros.extend(partes);
        } else {
            f.quadros.push_back((tipo, dados.to_vec()));
        }
        self.escoar(&mut f);
        Some(f.bytes)
    }

    fn escoar(&self, f: &mut Fila) {
        while let Some((tipo, dados)) = f.quadros.front() {
            let custo = if *tipo == Tipo::Data { dados.len() } else { 0 };
            if custo > f.credito {
                return;
            }
            f.credito -= custo;
            f.bytes -= custo;
            let (tipo, dados) = f.quadros.pop_front().expect("há um na frente");
            self.saida.mandar(self.canal, tipo, dados);
        }
        self.andou.notify_all();
    }

    fn creditar(&self, bytes: usize) {
        let mut f = self.fila.lock().unwrap();
        f.credito = f.credito.saturating_add(bytes);
        self.escoar(&mut f);
    }

    /// O fim, depois do que ainda espera.
    fn terminar(&self, razao: &Value) {
        let mut f = self.fila.lock().unwrap();
        if !f.fechada {
            f.quadros
                .push_back((Tipo::Close, razao.to_string().into_bytes()));
            f.fechada = true;
            self.escoar(&mut f);
        }
    }

    /// O fim agora: o que esperava já não interessa.
    fn cortar(&self, razao: &[u8]) {
        let mut f = self.fila.lock().unwrap();
        if f.fechada && f.quadros.is_empty() {
            return;
        }
        f.quadros.clear();
        (f.bytes, f.fechada) = (0, true);
        self.saida.mandar(self.canal, Tipo::Close, razao.to_vec());
        self.andou.notify_all();
    }

    /// Não falta mandar mais nada, nem o fim.
    fn acabou(&self) -> bool {
        let f = self.fila.lock().unwrap();
        f.fechada && f.quadros.is_empty()
    }

    /// Espera o app receber tudo o que há na fila. Falso: o fluxo acabou.
    fn esvaziar(&self) -> bool {
        let f = self.fila.lock().unwrap();
        let espera = |f: &mut Fila| !f.fechada && !f.quadros.is_empty();
        !self.andou.wait_while(f, espera).unwrap().fechada
    }
}

struct Ponte {
    saida: Arc<Saida>,
    fluxos: Mutex<HashMap<u32, Arc<Fluxo>>>,
    ultimo: AtomicU32,
    /// Só de quem pede os eventos.
    lista: OnceLock<Arc<Lista>>,
}

impl Ponte {
    /// Um quadro do app. O cabeçalho é lido à parte: um tipo que não se conhece ou um tamanho absurdo não desalinha o resto.
    fn receber(self: &Arc<Self>, entrada: &mut impl Read) -> io::Result<()> {
        let mut cabeca = [0; 9];
        entrada.read_exact(&mut cabeca)?;
        let [c0, c1, c2, c3, tipo, t0, t1, t2, t3] = cabeca;
        let canal = u32::from_le_bytes([c0, c1, c2, c3]);
        let tamanho = u32::from_le_bytes([t0, t1, t2, t3]);
        let ruim = |mensagem| {
            let r = resposta(&Value::Null, recusa("invalid_params", mensagem));
            self.saida.mandar(0, Tipo::Data, r.to_string().into());
        };
        if tamanho > MAX_DADOS {
            io::copy(&mut entrada.take(tamanho.into()), &mut io::sink())?;
            ruim("Quadro grande demais.");
            return Ok(());
        }
        let mut dados = vec![0; tamanho as usize];
        entrada.read_exact(&mut dados)?;
        let Ok(tipo) = Tipo::try_from(tipo) else {
            ruim("Quadro de um tipo desconhecido.");
            return Ok(());
        };
        if canal == 0 {
            match serde_json::from_slice(&dados) {
                Ok(pedido) => {
                    // À parte: um terminal que demora a responder não segura os outros.
                    let ponte = self.clone();
                    thread::spawn(move || ponte.atender(&pedido));
                }
                Err(_) => ruim("Pedido ilegível."),
            }
            return Ok(());
        }
        // Um que já acabou: o app ainda não sabia.
        let Some(fluxo) = self.fluxos.lock().unwrap().get(&canal).cloned() else {
            return Ok(());
        };
        match (tipo, <[u8; 4]>::try_from(&dados[..])) {
            (Tipo::Credit, Ok(bytes)) => fluxo.creditar(u32::from_le_bytes(bytes) as usize),
            (Tipo::Close, _) => fluxo.cortar(b""),
            (Tipo::Data | Tipo::AutomaticInput | Tipo::Resize | Tipo::Focus, _) => {
                if let Some(mao) = &*fluxo.mao.lock().unwrap() {
                    let _ = mao.send((tipo, dados));
                }
            }
            _ => {}
        }
        self.soltar(&fluxo);
        Ok(())
    }

    /// Esquece um fluxo a que não falta mais nada.
    fn soltar(&self, fluxo: &Fluxo) {
        if fluxo.acabou() {
            self.fluxos.lock().unwrap().remove(&fluxo.canal);
        }
    }

    fn abrir_fluxo(&self, mao: Option<Mao>) -> Arc<Fluxo> {
        let canal = self.ultimo.fetch_add(1, Ordering::Relaxed) + 1;
        let fluxo = Arc::new(Fluxo::novo(canal, self.saida.clone(), mao));
        self.fluxos.lock().unwrap().insert(canal, fluxo.clone());
        fluxo
    }

    fn atender(&self, pedido: &Value) {
        let (id, p) = (&pedido["id"], &pedido["params"]);
        let r = match pedido["method"].as_str().unwrap_or_default() {
            "events.subscribe" => return self.contar_eventos(id),
            "terminal.attach" => match self.ligar_tela(p) {
                Ok(tela) => return self.repassar(id, tela),
                Err(e) => Err(e),
            },
            "terminal.get" => alvo(p).and_then(|f| comando::mostrar(&f)),
            "terminal.read" => ler(p),
            "terminal.send" => mandar(p),
            "terminal.keys" => teclar(p),
            "terminal.kill" => encerrar(p),
            _ => recusa("unknown_method", "O motor do Dux não conhece este pedido."),
        };
        self.responder(id, r);
    }

    fn responder(&self, id: &Value, r: Result<Value, Recusa>) {
        self.saida
            .mandar(0, Tipo::Data, resposta(id, r).to_string().into());
    }

    /// Liga no segurador e refaz a tela. Quem usa manda no tamanho; quem só vê nunca mexe nele.
    fn ligar_tela(&self, p: &Value) -> Result<Tela, Recusa> {
        let f = alvo(p)?;
        let caiu = |e: io::Error| match comando::acabou(&e) {
            true => fim_de(&f.address),
            false => interno(e),
        };
        if !comando::vivo(&f) {
            return Err(fim_de(&f.address));
        }
        let mut mao = None;
        if p["observe"] != true {
            let tamanho = json!({"op": "tamanho", "cols": p["cols"], "rows": p["rows"]});
            let (r, canal) = ligar_em(&f.address)
                .and_then(|c| pedir_por(c, &tamanho))
                .map_err(caiu)?;
            comando::ou_recusa(r)?;
            mao = Some(canal);
        }
        let canal = ligar_em(&f.address).map_err(caiu)?;
        // Guarda o que chega enquanto a tela é refeita. Cheia, quem para é o segurador, que corta quem não acompanha: nada
        // cresce sem limite dos dois lados.
        // shortcut: um fluxo que o app largou só solta o segurador na próxima saída do agente. O app abre uma ponte por
        // tela, e ela sai junto; se um dia uma ponte servir a muitas telas, avisar o segurador ao largar.
        let (tx, quadros) = sync_channel(512);
        thread::spawn(move || {
            let ao_app = |q| tx.send(q).map(|()| false).map_err(io::Error::other);
            conversar(canal, &json!({"op": "assistir", "tela": true}), ao_app)
        });
        let sumiu = || caiu(io::ErrorKind::BrokenPipe.into());
        let primeiro: Quadro = quadros.recv().map_err(|_| sumiu())?;
        let cabeca: Value = serde_json::from_slice(&primeiro.dados).unwrap_or_default();
        let cabeca = comando::ou_recusa(cabeca)?;
        let mut bytes = Vec::new();
        while (bytes.len() as u64) < cabeca["bytes"].as_u64().unwrap_or(0) {
            bytes.extend(quadros.recv().map_err(|_| sumiu())?.dados);
        }
        let mut g = Guardado::recebido(&cabeca, &bytes).map_err(interno)?;
        drop(bytes);
        // Refeita antes de o Windows redesenhar, ela viria no tamanho velho, e o redesenho apagaria parte dela.
        let limite = Instant::now() + ESPERA_DO_REDESENHO;
        let mut depois = None;
        while depois.is_none() && !g.redesenhado() {
            let falta = limite.saturating_duration_since(Instant::now());
            let Ok(q) = quadros.recv_timeout(falta) else {
                break;
            };
            match novidade(&q) {
                Novo::Bytes => g.guardar(&q.dados),
                Novo::Tamanho(cols, rows) => g.mudar_tamanho(cols, rows),
                Novo::Ficha(f) if f["state"] == json!(Estado::Finished) => depois = Some(q),
                Novo::Ficha(_) => {}
            }
        }
        let linhas = p["history"].as_u64().unwrap_or(HISTORICO).min(HISTORICO);
        let mut registro = registro(cabeca["ficha"].clone());
        let ultimo = g.tamanho_em(u64::MAX).0;
        (registro["cols"], registro["rows"]) = (json!(ultimo.0), json!(ultimo.1));
        Ok(Tela {
            address: f.address,
            registro,
            tamanho: (p["resize_notifications"] == true).then_some(ultimo),
            refeita: tela::refazer(&g, linhas as usize),
            depois,
            quadros,
            mao: mao.map(digitador),
        })
    }

    /// Manda ao app a tela e tudo o que vier depois, até o terminal terminar ou o app largar.
    fn repassar(&self, id: &Value, t: Tela) {
        let fluxo = self.abrir_fluxo(t.mao);
        let r = json!({"channel": fluxo.canal, "terminal": t.registro, "automatic_input": true});
        self.responder(id, Ok(r));
        let mandar_tamanho = |(cols, rows): (u16, u16)| {
            let lados = [cols.to_le_bytes(), rows.to_le_bytes()].concat();
            fluxo.por(Tipo::Resize, &lados)
        };
        let avisa = t.tamanho.is_some();
        if let Some(tamanho) = t.tamanho {
            mandar_tamanho(tamanho);
        }
        fluxo.por(Tipo::Data, &t.refeita);
        let teto = t.refeita.len() + ATRASO;
        let mut fim = None;
        for q in t.depois.into_iter().chain(&t.quadros) {
            let espera = match novidade(&q) {
                Novo::Bytes => fluxo.por(Tipo::Data, &q.dados),
                Novo::Tamanho(cols, rows) if avisa => mandar_tamanho((cols, rows)),
                Novo::Ficha(f) if f["state"] == json!(Estado::Finished) => {
                    fim = Some(json!({"reason": "exited", "exit_code": f["exit_code"]}));
                    break;
                }
                _ => continue,
            };
            match espera {
                Some(bytes) if bytes <= teto => {}
                Some(_) => fluxo.cortar(ATRASOU),
                None => break,
            }
        }
        // Antes da pergunta, que pode levar meio segundo: até lá ninguém mais lê nem digita por aqui.
        drop(t.quadros);
        fluxo.mao.lock().unwrap().take();
        if !fluxo.acabou() {
            match fim.or_else(|| como_acabou(&t.address)) {
                Some(fim) => fluxo.terminar(&fim),
                None => fluxo.cortar(ATRASOU),
            }
        }
        self.soltar(&fluxo);
    }

    /// A lista de agora e, no canal, um aviso por terminal que mudou. Só o último estado de cada um: um app lento recebe
    /// menos avisos, nunca avisos velhos.
    fn contar_eventos(&self, id: &Value) {
        let lista = self.lista.get_or_init(Lista::nova);
        let (mut versao, mut mandados) = lista.foto();
        let fluxo = self.abrir_fluxo(None);
        let mut seq = 1;
        let foto: Vec<&Value> = mandados.values().collect();
        self.responder(
            id,
            Ok(json!({"channel": fluxo.canal, "seq": seq, "terminals": foto})),
        );
        let mut batida = Instant::now() + BATIDA;
        while fluxo.esvaziar() {
            let (nova, agora) = lista.depois_de(versao, batida);
            let mut avisos = String::new();
            let mut avisar = |tipo: &str, address: &str, dados: &Value| {
                seq += 1;
                let params = json!({"seq": seq, "type": tipo, "terminal": address, "data": dados});
                avisos += &format!(
                    "{}\n",
                    json!({"jsonrpc": "2.0", "method": "event", "params": params})
                );
            };
            for (address, r) in agora.iter().filter(|(a, r)| mandados.get(*a) != Some(r)) {
                avisar("created", address, r);
            }
            for address in mandados.keys().filter(|a| !agora.contains_key(*a)) {
                avisar("removed", address, &json!({}));
            }
            (versao, mandados) = (nova, agora);
            if avisos.is_empty() && Instant::now() >= batida {
                let params = json!({"seq": seq});
                avisos = format!(
                    "{}\n",
                    json!({"jsonrpc": "2.0", "method": "heartbeat", "params": params})
                );
            }
            if !avisos.is_empty() {
                fluxo.por(Tipo::Data, avisos.as_bytes());
                batida = Instant::now() + BATIDA;
            }
        }
    }
}

/// O motivo de um fluxo que a tela não acompanhou.
const ATRASOU: &[u8] = br#"{"reason":"lagged"}"#;

/// Um terminal pronto para passar ao app.
struct Tela {
    address: String,
    registro: Value,
    /// Só para quem quer saber dele.
    tamanho: Option<(u16, u16)>,
    refeita: Vec<u8>,
    /// Um quadro lido cedo demais.
    depois: Option<Quadro>,
    quadros: Receiver<Quadro>,
    mao: Option<Mao>,
}

/// O que `assistir` conta.
enum Novo {
    Bytes,
    Tamanho(u16, u16),
    Ficha(Value),
}

fn novidade(q: &Quadro) -> Novo {
    if q.canal != 0 {
        return Novo::Bytes;
    }
    let mut v: Value = serde_json::from_slice(&q.dados).unwrap_or_default();
    match serde_json::from_value(v["tamanho"].take()) {
        Ok((cols, rows)) => Novo::Tamanho(cols, rows),
        Err(_) => Novo::Ficha(v["ficha"].take()),
    }
}

/// O terminal do pedido, pelo endereço ou pelo nome, se o segurador dele fala como este programa.
fn alvo(p: &Value) -> Result<Ficha, Recusa> {
    let Some(alvo) = p["terminal"].as_str() else {
        return recusa("invalid_params", "Falta dizer de qual terminal.");
    };
    let f = comando::achar(alvo)?;
    if comando::vivo(&f)
        && let Ok(oi) = comando::pedir(&f.address, &json!({"op": "oi"}))
        && mais_novo(&oi)
    {
        return recusa("newer", MAIS_NOVO);
    }
    Ok(f)
}

fn mais_novo(oi: &Value) -> bool {
    oi["protocolo"].as_u64() > Some(PROTOCOLO.into())
}

/// A resposta do segurador a um pedido que não demora, ou que ele mesmo limita.
fn pedir(f: &Ficha, pedido: &Value) -> Result<Value, Recusa> {
    match comando::pedir(&f.address, pedido) {
        Err(e) if comando::acabou(&e) => recusa("finished", "Este agente já terminou."),
        r => comando::ou_recusa(r.map_err(interno)?),
    }
}

fn ler(p: &Value) -> Result<Value, Recusa> {
    let linhas = p["lines"].as_u64().unwrap_or(0).min(HISTORICO);
    let texto = comando::ler(&alvo(p)?, linhas as usize)?;
    Ok(json!({"text": texto, "complete": true, "how": "screen"}))
}

fn mandar(p: &Value) -> Result<Value, Recusa> {
    let f = alvo(p)?;
    let pedido = json!({"op": "entregar", "texto": p["text"], "se": p["if"]});
    comando::entregar(&f.address, pedido, comando::PRAZO_DO_RECADO)
}

fn teclar(p: &Value) -> Result<Value, Recusa> {
    pedir(&alvo(p)?, &json!({"op": "teclas", "teclas": p["keys"]}))
}

/// Só pelo endereço: um nome pode ter passado para outro terminal.
fn encerrar(p: &Value) -> Result<Value, Recusa> {
    let f = comando::achar(p["terminal"].as_str().unwrap_or_default())?;
    if p["terminal"] != f.address {
        return recusa("not_found", "Um terminal se encerra pelo endereço dele.");
    }
    comando::encerrar(&f)
}

/// Por que não dá para abrir um terminal que já não roda.
fn fim_de(address: &str) -> Recusa {
    let (kind, mensagem) = match como_acabou(address) {
        Some(fim) if fim["reason"] == "exited" => ("finished", "Este agente já terminou."),
        Some(_) => ("unavailable", "O terminal deste agente caiu."),
        None => (
            "lagged",
            "O agente escreveu mais depressa do que a tela leu.",
        ),
    };
    (kind.to_owned(), mensagem.to_owned())
}

/// O que houve com um terminal cujo canal fechou. Nada: ele continua lá, e quem fechou foi o segurador.
pub fn como_acabou(address: &str) -> Option<Value> {
    let lost = json!({"reason": "lost"});
    // O canal some um instante depois de fechar, e uma ficha que agora não se lê pode logo dizer como foi.
    let limite = Instant::now() + Duration::from_millis(500);
    loop {
        // Antes de ler: num PC ocupado, a última leitura ainda vem depois do prazo.
        let ultima = Instant::now() > limite;
        match ficha::conferida(address) {
            Some(f) if f.state == Estado::Finished => {
                return Some(json!({"reason": "exited", "exit_code": f.exit_code}));
            }
            Some(f) if f.state == Estado::Lost => return Some(lost),
            _ => {}
        }
        if ultima {
            let la = ficha::canal(&ficha::raiz(), address).is_ok_and(|c| Canal::existe(&c));
            return (!la).then_some(lost);
        }
        thread::sleep(Duration::from_millis(20));
    }
}

/// O que a pessoa digita vai por uma conexão só dela, na ordem, sem segurar o que o app manda aos outros terminais.
fn digitador(mut mao: File) -> Mao {
    let (tx, rx) = channel::<(Tipo, Vec<u8>)>();
    thread::spawn(move || {
        // O começo de uma letra cujo resto ainda não chegou.
        let mut meia = Vec::new();
        for (tipo, mut dados) in rx {
            let mut pedidos = Vec::new();
            if tipo == Tipo::Focus {
                // O Windows só o entrega ao programa que o pediu.
                let foco = if dados == [1] { b"\x1b[I" } else { b"\x1b[O" };
                dados = foco.to_vec();
            }
            if let (Tipo::Resize, &[c0, c1, r0, r1]) = (tipo, &dados[..]) {
                let (cols, rows) = (u16::from_le_bytes([c0, c1]), u16::from_le_bytes([r0, r1]));
                pedidos.push(json!({"op": "tamanho", "cols": cols, "rows": rows}));
            } else if tipo != Tipo::Resize {
                let pessoa = tipo == Tipo::Data;
                if pessoa {
                    meia.append(&mut dados);
                    dados = meia;
                    meia = dados.split_off(letras_inteiras(&dados));
                }
                let quem = if pessoa { "pessoa" } else { "xterm" };
                let texto = String::from_utf8_lossy(&dados);
                let mut resto = &*texto;
                while !resto.is_empty() {
                    let (parte, depois) = resto.split_at(resto.floor_char_boundary(COLADO));
                    pedidos.push(json!({"op": "digitar", "texto": parte, "quem": quem}));
                    resto = depois;
                }
            }
            for p in pedidos {
                // Fechou: quem lê a saída conta ao app.
                let Ok((_, canal)) = pedir_por(mao, &p) else {
                    return;
                };
                mao = canal;
            }
        }
    });
    tx
}

/// Todos os terminais, como o app os lê. Os vivos contam de si por um canal, que fecha no instante em que o segurador
/// cai; a pasta diz quem abriu e quem saiu.
#[derive(Default)]
struct Lista {
    dentro: Mutex<Vista>,
    mudou: Condvar,
}

#[derive(Clone, Copy, PartialEq)]
enum Escuta {
    /// Ainda não respondeu.
    Calado,
    /// Conta tudo de si, antes e mais do que a ficha.
    Conta,
    /// De um Dux mais novo: dele só se sabe o que está na ficha, e quando cai.
    SoFicha,
}

#[derive(Default)]
struct Vista {
    versao: u64,
    registros: BTreeMap<String, Value>,
    marcas: BTreeMap<String, (SystemTime, u64)>,
    /// Os que têm um canal aberto daqui.
    ouvidos: HashMap<String, Escuta>,
    /// A pasta já foi lida uma vez.
    leu: bool,
}

impl Vista {
    fn por(&mut self, r: Value) {
        let address = r["address"].as_str().unwrap_or_default().to_owned();
        let antes = self.registros.get(&address);
        // A ficha no disco pode ainda não dizer que terminou, e nunca diz que caiu.
        let fim = |r: &Value| ["lost", "finished"].iter().position(|s| r["state"] == *s);
        let voltou = antes.is_some_and(|a| fim(&r) < fim(a));
        if antes != Some(&r) && !voltou {
            self.registros.insert(address, r);
            self.versao += 1;
        }
    }
}

impl Lista {
    fn nova() -> Arc<Lista> {
        let lista = Arc::new(Lista::default());
        let l = lista.clone();
        thread::spawn(move || {
            loop {
                // Uma leitura que falhou não esvazia a lista.
                if let Ok(marcas) = ficha::marcas() {
                    l.olhar(marcas);
                }
                thread::sleep(RONDA_DA_PASTA);
            }
        });
        lista
    }

    /// Só abre as fichas que mudaram. Uma que não se lê fica para a próxima volta, como estava.
    fn olhar(self: &Arc<Self>, marcas: BTreeMap<String, (SystemTime, u64)>) {
        let mudou = |a: &String, m| self.dentro.lock().unwrap().marcas.get(a) != Some(m);
        let mudadas = marcas.iter().filter(|(a, m)| mudou(a, m));
        let lidas: Vec<_> = mudadas
            .filter_map(|(a, m)| {
                let mut f = ficha::ler(a)?;
                // Quem caiu ainda diz `live` no disco. Um `starting` não entra na lista, e fica para quem o ouve.
                if f.state == Estado::Live {
                    f = ficha::conferida(a)?;
                }
                Some((a, *m, f))
            })
            .collect();
        let mut v = self.dentro.lock().unwrap();
        for (address, marca, f) in lidas {
            v.marcas.insert(address.clone(), marca);
            let escuta = v.ouvidos.get(address).copied();
            if escuta == Some(Escuta::Conta) {
                continue;
            }
            if f.state != Estado::Starting {
                v.por(da_ficha(&f));
            }
            if escuta.is_none() && comando::vivo(&f) {
                v.ouvidos.insert(address.clone(), Escuta::Calado);
                let (lista, address) = (self.clone(), address.clone());
                thread::spawn(move || lista.ouvir(&address));
            }
        }
        let Vista {
            registros, ouvidos, ..
        } = &mut *v;
        let antes = registros.len();
        registros.retain(|a, _| marcas.contains_key(a) || ouvidos.contains_key(a));
        if registros.len() != antes {
            v.versao += 1;
        }
        v.marcas.retain(|a, _| marcas.contains_key(a));
        v.leu = true;
        drop(v);
        self.mudou.notify_all();
    }

    /// Fica no canal de um terminal até ele fechar, e então diz como acabou.
    fn ouvir(&self, address: &str) {
        let _ = self.seguir(address);
        let fim = como_acabou(address).and_then(|_| ficha::conferida(address));
        let mut v = self.dentro.lock().unwrap();
        match fim {
            Some(f) => v.por(da_ficha(&f)),
            // Continua lá, ou a ficha já saiu: a próxima volta confere.
            None => drop(v.marcas.remove(address)),
        }
        v.ouvidos.remove(address);
        drop(v);
        self.mudou.notify_all();
    }

    fn seguir(&self, address: &str) -> io::Result<()> {
        let canal = Canal::ligar(&ficha::canal(&ficha::raiz(), address)?, RONDA_DA_PASTA)?;
        let (oi, mut canal) = pedir_por(canal, &json!({"op": "oi"}))?;
        if mais_novo(&oi) {
            self.ouvi(address, Escuta::SoFicha, None);
            return io::copy(&mut canal, &mut io::sink()).map(drop);
        }
        conversar(canal, &json!({"op": "assistir"}), |q| {
            if let Novo::Ficha(f) = novidade(&q) {
                let r = f.is_object().then(|| registro(f));
                self.ouvi(address, Escuta::Conta, r);
            }
            Ok(false)
        })
        .map(drop)
    }

    fn ouvi(&self, address: &str, escuta: Escuta, r: Option<Value>) {
        let mut v = self.dentro.lock().unwrap();
        v.ouvidos.insert(address.to_owned(), escuta);
        r.into_iter().for_each(|r| v.por(r));
        drop(v);
        self.mudou.notify_all();
    }

    /// A primeira lista, já com o que cada segurador conta de si.
    fn foto(&self) -> (u64, BTreeMap<String, Value>) {
        let v = self.dentro.lock().unwrap();
        let falta = |v: &mut Vista| !v.leu || v.ouvidos.values().any(|e| *e == Escuta::Calado);
        let (v, _) = self
            .mudou
            .wait_timeout_while(v, ESPERA_DA_LISTA, falta)
            .unwrap();
        (v.versao, v.registros.clone())
    }

    /// A lista quando ela for outra, ou a mesma em `limite`.
    fn depois_de(&self, versao: u64, limite: Instant) -> (u64, BTreeMap<String, Value>) {
        let v = self.dentro.lock().unwrap();
        let espera = limite.saturating_duration_since(Instant::now());
        let igual = |v: &mut Vista| v.versao == versao;
        let (v, _) = self.mudou.wait_timeout_while(v, espera, igual).unwrap();
        (v.versao, v.registros.clone())
    }
}

/// Sem a mensagem nem os ajudantes, que não vão para o disco.
fn da_ficha(f: &Ficha) -> Value {
    let mut v = json!(f);
    v["records"] = json!({});
    registro(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quem_acabou_nao_volta() {
        let mut v = Vista::default();
        let mut por = |state: &str| {
            v.por(json!({"address": "d1", "state": state}));
            v.registros["d1"]["state"].clone()
        };
        assert_eq!(por("live"), "live");
        assert_eq!(por("lost"), "lost");
        assert_eq!(por("live"), "lost");
        // Caiu ao gravar o fim, e a ficha ainda chegou ao disco.
        assert_eq!(por("finished"), "finished");
        assert_eq!(por("lost"), "finished");
        assert_eq!(por("live"), "finished");
    }
}
