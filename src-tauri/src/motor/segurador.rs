//! O segurador: um processo por terminal. Roda o agente, guarda a saída e atende o canal até o agente terminar.

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::mpsc::{RecvTimeoutError, SyncSender, channel, sync_channel};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use std::{env, process, thread};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::avisos::{Achado, Aviso, Avisos};
use super::ficha::{self, Estado, Ficha};
use super::guardado::Guardado;
use super::quadro::{Decodificador, Quadro, Tipo, codificar};
use super::sistema::{self, Canal, Console};

/// Muda quando um lado deixa de entender o outro.
const PROTOCOLO: u32 = 1;
/// Passa de qualquer tela, e fica longe do que derruba o terminal do Windows.
const MAIOR_LADO: u16 = 1000;
/// O "terminou" pode chegar antes das últimas linhas: quem espera só volta com a saída parada por este tempo.
const QUIETA: Duration = Duration::from_millis(150);
/// Há quem redesenhe a tela sem parar, mesmo sem trabalhar.
const TETO_DA_QUIETA: Duration = Duration::from_secs(1);
/// De quanto em quanto tempo se confere se quem espera ainda está lá.
const RONDA: Duration = Duration::from_secs(1);
/// Quem espera dá ao disco esta chance de alcançar a resposta, para o `ls` seguinte dizer o mesmo.
const ESPERA_DO_DISCO: Duration = Duration::from_millis(200);
/// Quanto o fim aguarda um arquivo preso por outro programa.
const ULTIMA_GRAVACAO: Duration = Duration::from_secs(5);
/// Um ano. O relógio não aceita somar qualquer número.
const MAIOR_PRAZO_MS: u64 = 365 * 24 * 60 * 60 * 1000;
const MAIS_AJUDANTES: usize = 256;
const ENTENDO: &str =
    "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";
const TAMANHO_RUIM: &str = "Tamanho fora do que o terminal aceita.";

/// O que abrir. Vai pela entrada do segurador, nunca pelos argumentos, que qualquer programa lê.
#[derive(Serialize, Deserialize)]
pub struct Pedido {
    pub linha: String,
    pub cwd: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default = "colunas")]
    pub cols: u16,
    #[serde(default = "fileiras")]
    pub rows: u16,
    /// Quem preenche estes dois é `abrir`.
    #[serde(default)]
    address: String,
    #[serde(default)]
    ambiente: Vec<(String, String)>,
}

fn colunas() -> u16 {
    120
}

fn fileiras() -> u16 {
    40
}

fn cabe(cols: u16, rows: u16) -> bool {
    [cols, rows]
        .iter()
        .all(|lado| (1..=MAIOR_LADO).contains(lado))
}

fn agora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// O intermediário: solta um segurador, espera o terminal abrir e devolve a ficha. O processo que chama deve sair
/// logo depois. O agente recebe o ambiente dele.
pub fn abrir(mut pedido: Pedido) -> io::Result<Ficha> {
    if !cabe(pedido.cols, pedido.rows) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, TAMANHO_RUIM));
    }
    pedido.address = ficha::novo_id()?;
    pedido.ambiente = env::vars_os()
        .map(|(n, v)| {
            (
                n.to_string_lossy().into_owned(),
                v.to_string_lossy().into_owned(),
            )
        })
        .collect();
    let solto = sistema::soltar(
        &env::current_exe()?,
        &["segurar"],
        &serde_json::to_vec(&pedido)?,
    )?;
    let (avisar, saiu) = channel();
    thread::spawn(move || avisar.send(sistema::esperar_fim(solto.processo)));
    loop {
        let fim = saiu.recv_timeout(Duration::from_millis(10));
        if let Some(f) = ficha::ler(&pedido.address)
            && f.state != Estado::Starting
        {
            if !solto.fora_do_grupo {
                eprintln!(
                    "O Windows não deixou este agente se soltar: ele fecha junto com quem o abriu."
                );
            }
            return Ok(f);
        }
        match fim {
            Err(RecvTimeoutError::Timeout) => {}
            // O segurador que não abre sai com o número do erro do Windows.
            Ok(Some(codigo)) => return Err(io::Error::from_raw_os_error(codigo as i32)),
            _ => return Err(io::Error::other("o terminal não abriu")),
        }
    }
}

struct Terminal {
    console: Console,
    /// Quem precisa das duas travas pega esta antes de `agora`.
    guardado: Mutex<Guardado>,
    /// Só por instantes: quem lê a saída do agente passa por aqui a cada pedaço.
    agora: Mutex<Agora>,
    /// O estado mudou, o disco alcançou a ficha ou ninguém mais espera.
    mudou: Condvar,
}

/// O que se sabe do terminal neste instante.
struct Agora {
    ficha: Ficha,
    /// O disco ainda não tem esta ficha. Quem a muda liga isto e avisa `mudou`; só `gravar_sempre` grava e desliga.
    por_gravar: bool,
    /// O último aviso do próprio terminal. Um `clear` não o esquece: o OpenCode o manda antes de repetir o estado, e
    /// isso não é um turno novo nem outro pedido.
    ultimo: Option<Aviso>,
    /// De `working` até `idle`, `done` ou `error`. Uma pergunta no meio não o fecha.
    turno_aberto: bool,
    desde: Instant,
    ultima_saida: Instant,
    /// Do que falou há mais tempo ao mais recente.
    ajudantes: Vec<Aviso>,
    /// Quantos pedidos `esperar` ainda não foram respondidos.
    esperando: usize,
}

impl Agora {
    fn novo(ficha: Ficha) -> Self {
        let hora = Instant::now();
        Agora {
            ficha,
            por_gravar: false,
            ultimo: None,
            turno_aberto: false,
            desde: hora,
            ultima_saida: hora,
            ajudantes: Vec::new(),
            esperando: 0,
        }
    }

    fn aplicar(&mut self, aviso: Aviso) {
        let limpa = aviso.estado == "clear";
        if let Some(id) = &aviso.id {
            self.ajudantes.retain(|a| {
                let dele = a.id.as_deref().and_then(|a| a.strip_prefix(id.as_str()));
                !dele.is_some_and(|resto| resto.is_empty() || limpa && resto.starts_with('/'))
            });
            if !limpa {
                if self.ajudantes.len() == MAIS_AJUDANTES {
                    self.ajudantes.remove(0);
                }
                self.ajudantes.push(aviso);
            }
            return;
        }
        if limpa {
            self.ajudantes.clear();
            self.por_gravar |= self.ficha.status.is_some();
            self.sem_status();
            return;
        }
        if aviso.estado != "blocked" {
            let trabalha = aviso.estado == "working";
            self.ficha.turn += u64::from(trabalha && !self.turno_aberto);
            self.turno_aberto = trabalha;
        }
        // Repetir não é mudar. Só num pedido outra mensagem é outro pedido; no resto, é o agente narrando.
        let igual = self.ultimo.as_ref().is_some_and(|u| {
            (u.estado, &u.tipo) == (aviso.estado, &aviso.tipo)
                && (u.mensagem == aviso.mensagem || aviso.estado != "blocked")
        });
        if !igual {
            self.ficha.status_ms = Some(agora_ms());
            self.desde = Instant::now();
        }
        // Depois de um `clear`, o mesmo aviso volta a valer.
        self.por_gravar |= !igual || self.ficha.status.is_none();
        self.ficha.status = Some(aviso.estado.to_owned());
        self.ficha.status_kind.clone_from(&aviso.tipo);
        self.ultimo = Some(aviso);
    }

    fn sem_status(&mut self) {
        self.ficha.status = None;
        self.ficha.status_kind = None;
    }

    /// A partir de quando a espera por um turno depois de `depois` pode voltar. Nada: ainda falta o agente parar.
    fn pronta(&self, depois: Option<u64>) -> Option<Instant> {
        if self.ficha.state == Estado::Finished {
            return Some(self.desde);
        }
        match self.ficha.status.as_deref()? {
            "blocked" => Some(self.desde),
            "working" => None,
            _ if depois.is_some_and(|turno| self.ficha.turn <= turno) => None,
            _ => Some((self.ultima_saida + QUIETA).min(self.desde + TETO_DA_QUIETA)),
        }
    }

    /// A ficha e o que ela nunca guarda: a mensagem e os ajudantes.
    fn contar(&self) -> io::Result<Value> {
        let mut v = serde_json::to_value(&self.ficha)?;
        let mensagem = self.ultimo.as_ref().and_then(|u| u.mensagem.as_deref());
        v["status_msg"] = json!(mensagem.filter(|_| self.ficha.status.is_some()));
        let ajudantes = self.ajudantes.iter().filter_map(|a| {
            let conta = json!({"state": a.estado, "kind": a.tipo, "msg": a.mensagem});
            Some((a.id.clone()?, conta))
        });
        v["records"] = Value::Object(ajudantes.collect());
        Ok(v)
    }
}

/// O segurador inteiro. Só volta se não conseguiu abrir.
pub fn segurar() -> io::Error {
    match montar() {
        Ok((canal, terminal)) => atender_todos(canal, &terminal),
        Err(e) => e,
    }
}

fn montar() -> io::Result<(Canal, Arc<Terminal>)> {
    let mut entrada = Vec::new();
    io::stdin().read_to_end(&mut entrada)?;
    let p: Pedido = serde_json::from_slice(&entrada)?;
    // O canal vem antes da ficha: uma ficha viva sem canal é a de um segurador que caiu.
    let canal = Canal::criar(&ficha::canal(&ficha::raiz(), &p.address)?)?;
    let mut f = Ficha {
        address: p.address,
        name: p.name,
        state: Estado::Starting,
        status: None,
        status_kind: None,
        status_ms: None,
        turn: 0,
        template: None,
        parent: None,
        cwd: p.cwd,
        labels: Default::default(),
        created_ms: agora_ms(),
        finished_ms: None,
        exit_code: None,
        cols: p.cols,
        rows: p.rows,
        versao: ficha::versao(),
        processo: process::id(),
        solto: sistema::fora_do_grupo()?,
    };
    ficha::gravar(&f)?;
    let pronto = Console::abrir(&p.linha, Path::new(&f.cwd), &p.ambiente, f.cols, f.rows).and_then(
        |(console, saida)| {
            f.state = Estado::Live;
            if let Err(e) = ficha::gravar(&f) {
                // Antes do console: fechar o terminal pode esperar por quem leia a saída, e aqui ninguém lê.
                drop(saida);
                return Err(e);
            }
            Ok((console, saida))
        },
    );
    let (console, saida) = match pronto {
        Ok(aberto) => aberto,
        Err(e) => {
            let _ = ficha::apagar(&f.address);
            return Err(e);
        }
    };
    let terminal = Arc::new(Terminal {
        console,
        guardado: Mutex::new(Guardado::novo(f.cols, f.rows)),
        agora: Mutex::new(Agora::novo(f)),
        mudou: Condvar::new(),
    });
    // Gravar e responder podem demorar, e quem lê a saída não pode: o agente pararia junto.
    let t = terminal.clone();
    thread::spawn(move || t.gravar_sempre());
    let (perguntou, perguntas) = sync_channel(8);
    let t = terminal.clone();
    thread::spawn(move || {
        let resposta = como_teclas(ENTENDO);
        for () in perguntas {
            let _ = t.console.escrever(resposta.as_bytes());
        }
    });
    let t = terminal.clone();
    let leitor = thread::spawn(move || t.guardar_tudo(saida, &perguntou));
    let t = terminal.clone();
    thread::spawn(move || {
        let codigo = t.console.esperar();
        // O que o agente escreveu por último ainda está a caminho.
        thread::sleep(Duration::from_millis(100));
        t.console.fechar();
        let _ = leitor.join();
        t.terminar(codigo)
    });
    Ok((canal, terminal))
}

fn atender_todos(mut canal: Canal, terminal: &Arc<Terminal>) -> ! {
    loop {
        let t = terminal.clone();
        let atendido = canal
            .aceitar()
            .and_then(|quem| thread::Builder::new().spawn(move || t.atender(quem)));
        // Falta de recurso no Windows passa; o agente não pode cair por isso.
        if atendido.is_err() {
            thread::sleep(Duration::from_millis(100));
        }
    }
}

/// Uma tecla por letra, no formato que o terminal do Windows pede ao abrir. Escrita direto, ele engole a resposta.
fn como_teclas(texto: &str) -> String {
    texto
        .encode_utf16()
        .map(|u| format!("\x1b[0;0;{u};1;0;1_"))
        .collect()
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Op {
    Oi,
    Ficha,
    Saida,
    Digitar {
        texto: String,
    },
    Tamanho {
        cols: u16,
        rows: u16,
    },
    Encerrar,
    /// Volta quando o agente para (com um turno depois de `depois_do_turno`, se dito), quando ele espera a pessoa,
    /// quando o terminal termina ou quando o prazo vence.
    Esperar {
        depois_do_turno: Option<u64>,
        prazo_ms: u64,
    },
}

fn erro(kind: &str, message: &str) -> Value {
    json!({"error": {"kind": kind, "message": message}})
}

impl Terminal {
    fn guardar_tudo(&self, mut saida: impl Read, perguntou: &SyncSender<()>) {
        let mut pedaco = vec![0; 16 * 1024];
        let mut avisos = Avisos::default();
        while let Ok(n @ 1..) = saida.read(&mut pedaco) {
            // Antes do aviso: quem o vê já encontra guardado o que veio com ele.
            self.guardado.lock().unwrap().guardar(&pedaco[..n]);
            let achados = avisos.ler(&pedaco[..n]);
            let mut agora = self.agora.lock().unwrap();
            agora.ultima_saida = Instant::now();
            for achado in achados {
                match achado {
                    Achado::Estado(aviso) => agora.aplicar(aviso),
                    // Fila cheia: já há respostas a caminho, e esta não pode parar a leitura.
                    Achado::Pergunta => drop(perguntou.try_send(())),
                }
            }
            // Um aviso repetido não acorda ninguém.
            if agora.por_gravar {
                self.mudou.notify_all();
            }
        }
        // Sem terminal não há como seguir. No caminho normal o agente já saiu.
        self.console.encerrar();
    }

    fn terminar(&self, codigo: u32) -> ! {
        let mut agora = self.agora.lock().unwrap();
        agora.ficha.state = Estado::Finished;
        agora.ficha.exit_code = Some(codigo);
        agora.ficha.finished_ms = Some(agora_ms());
        let em_curso = |estado: &str| ["working", "blocked"].contains(&estado);
        if agora.ficha.status.as_deref().is_some_and(em_curso) {
            agora.sem_status();
        }
        agora.ajudantes.retain(|a| !em_curso(a.estado));
        agora.por_gravar = true;
        self.mudou.notify_all();
        // Se não der, a ficha se lê como `lost`, que ainda é verdade.
        let (agora, _) = self
            .mudou
            .wait_timeout_while(agora, ULTIMA_GRAVACAO, |a| a.por_gravar)
            .unwrap();
        // Quem esperava recebe a resposta, mas quem não a lê não segura o fim.
        let _fim = self
            .mudou
            .wait_timeout_while(agora, RONDA, |a| a.esperando > 0);
        process::exit(0)
    }

    /// O único que grava: insistir com um arquivo preso não para mais ninguém.
    fn gravar_sempre(&self) {
        let mut agora = self.agora.lock().unwrap();
        loop {
            agora = self.mudou.wait_while(agora, |a| !a.por_gravar).unwrap();
            let nova = agora.ficha.clone();
            drop(agora);
            let gravou = ficha::gravar(&nova).is_ok();
            if !gravou {
                thread::sleep(RONDA);
            }
            agora = self.agora.lock().unwrap();
            if gravou && agora.ficha == nova {
                agora.por_gravar = false;
                self.mudou.notify_all();
            }
        }
    }

    /// Responde quando a espera acaba. O erro é de quem pediu e já saiu.
    fn esperar(&self, depois: Option<u64>, prazo_ms: u64, quem: &mut File) -> io::Result<()> {
        self.agora.lock().unwrap().esperando += 1;
        let resposta = self.ate_parar(depois, prazo_ms, quem);
        let mandou = resposta.and_then(|r| mandar(quem, 0, r.to_string().into_bytes()));
        let mut agora = self.agora.lock().unwrap();
        agora.esperando -= 1;
        if agora.esperando == 0 {
            self.mudou.notify_all();
        }
        mandou
    }

    fn ate_parar(&self, depois: Option<u64>, prazo_ms: u64, quem: &File) -> io::Result<Value> {
        let limite = Instant::now() + Duration::from_millis(prazo_ms.min(MAIOR_PRAZO_MS));
        loop {
            // Sem a trava: é uma pergunta ao Windows.
            if !Canal::ligado(quem) {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            let agora = self.agora.lock().unwrap();
            let hora = Instant::now();
            let pronta = agora.pronta(depois);
            if pronta.is_some_and(|p| p <= hora) {
                let r = agora.contar();
                let chance = ESPERA_DO_DISCO.min(limite.saturating_duration_since(hora));
                drop(
                    self.mudou
                        .wait_timeout_while(agora, chance, |a| a.por_gravar),
                );
                return r;
            }
            if limite <= hora {
                let mut r = agora.contar()?;
                r["esgotou"] = json!(true);
                return Ok(r);
            }
            let acorda = pronta.unwrap_or(limite).min(limite).min(hora + RONDA);
            drop(self.mudou.wait_timeout(agora, acorda - hora).unwrap());
        }
    }

    fn atender(&self, mut quem: File) {
        let mut decodificador = Decodificador::default();
        let mut pedaco = vec![0; 16 * 1024];
        while let Ok(n @ 1..) = quem.read(&mut pedaco) {
            let Ok(quadros) = decodificador.alimentar(&pedaco[..n]) else {
                return;
            };
            for q in quadros {
                if self.responder(&q, &mut quem).is_err() {
                    return;
                }
            }
        }
    }

    fn responder(&self, q: &Quadro, quem: &mut File) -> io::Result<()> {
        let op = serde_json::from_slice(&q.dados);
        let resposta = match &op {
            Ok(Op::Oi) => json!({"protocolo": PROTOCOLO, "versao": ficha::versao()}),
            Ok(Op::Ficha) => self.agora.lock().unwrap().contar()?,
            Ok(Op::Saida) => return self.mandar_saida(quem),
            Ok(Op::Digitar { texto }) => match self.console.escrever(texto.as_bytes()) {
                Ok(()) => json!({}),
                Err(_) => erro("finished", "Este agente já terminou."),
            },
            Ok(Op::Tamanho { cols, rows }) => self.mudar_tamanho(*cols, *rows),
            Ok(Op::Encerrar) => json!({}),
            Ok(Op::Esperar {
                depois_do_turno,
                prazo_ms,
            }) => return self.esperar(*depois_do_turno, *prazo_ms, quem),
            Err(_) => erro("invalid_params", "Pedido desconhecido ou incompleto."),
        };
        let mandou = mandar(quem, 0, resposta.to_string().into_bytes());
        if let Ok(Op::Encerrar) = op {
            // Depois da resposta, que assim chega antes de o canal fechar; e mesmo que quem pediu já tenha saído.
            self.console.encerrar();
        }
        mandou
    }

    /// Um quadro no canal 0 com as contas, e depois, no canal 1, a tela de partida seguida dos bytes.
    fn mandar_saida(&self, quem: &mut File) -> io::Result<()> {
        // Copia e solta: quem lê devagar não pode parar o agente.
        // shortcut: quem pede e não lê prende uma cópia (até 4 MB) enquanto ficar ligado, pôr prazo na etapa do `assistir`.
        let (cabeca, tudo) = {
            let g = self.guardado.lock().unwrap();
            let (a, b) = g.bytes.as_slices();
            let tudo = [&g.partida, a, b].concat();
            let cabeca = json!({
                "cols": g.cols,
                "rows": g.rows,
                "tamanhos": g.tamanhos(),
                "descartados": g.descartados,
                "partida": g.partida.len(),
                "bytes": tudo.len(),
            });
            (cabeca, tudo)
        };
        mandar(quem, 0, cabeca.to_string().into_bytes())?;
        for pedaco in tudo.chunks(64 * 1024) {
            mandar(quem, 1, pedaco.to_vec())?;
        }
        Ok(())
    }

    fn mudar_tamanho(&self, cols: u16, rows: u16) -> Value {
        if !cabe(cols, rows) {
            return erro("invalid_params", TAMANHO_RUIM);
        }
        {
            // Juntos: o redesenho que o Windows manda só entra depois da marca.
            let mut g = self.guardado.lock().unwrap();
            if self.console.redimensionar(cols, rows).is_err() {
                return erro("internal", "O Windows não mudou o tamanho.");
            }
            g.mudar_tamanho(cols, rows);
            let mut agora = self.agora.lock().unwrap();
            (agora.ficha.cols, agora.ficha.rows) = (cols, rows);
            agora.por_gravar = true;
        }
        self.mudou.notify_all();
        json!({})
    }
}

fn mandar(quem: &mut File, canal: u32, dados: Vec<u8>) -> io::Result<()> {
    quem.write_all(&codificar(&Quadro {
        canal,
        tipo: Tipo::Data,
        dados,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agora() -> Agora {
        Agora::novo(
            serde_json::from_value(json!({
                "address": "d1", "state": "live", "turn": 0, "cwd": "", "labels": {}, "created_ms": 1,
                "cols": 80, "rows": 24, "versao": "", "processo": 1, "solto": true,
            }))
            .unwrap(),
        )
    }

    fn avisar(a: &mut Agora, corpo: &str) {
        for achado in Avisos::default().ler(format!("\x1b]7501;{corpo}\x07").as_bytes()) {
            let Achado::Estado(aviso) = achado else {
                panic!("{achado:?}")
            };
            a.aplicar(aviso);
        }
    }

    #[test]
    fn conta_os_turnos() {
        for (avisos, turnos) in [
            ("idle working blocked working done working", 2),
            ("working", 1),
            ("idle working working idle working", 2),
            // O OpenCode, e se ele limpar antes de cada aviso.
            ("idle working clear idle clear idle working", 2),
            ("working clear blocked clear working clear working", 1),
            ("working error working", 2),
            // Uma pergunta antes do trabalho, como a de confiança na pasta.
            ("idle blocked working done", 1),
            (
                "idle blocked working blocked working done blocked working",
                2,
            ),
        ] {
            let mut a = agora();
            for estado in avisos.split(' ') {
                avisar(&mut a, &format!("state={estado}"));
            }
            assert_eq!(a.ficha.turn, turnos, "{avisos}");
        }
    }

    #[test]
    fn repetir_nao_e_mudar() {
        let mut a = agora();
        // A hora guardada denuncia quem a troca.
        let mut mudou = |corpo: &str| {
            a.ficha.status_ms = Some(1);
            avisar(&mut a, corpo);
            a.ficha.status_ms != Some(1)
        };
        assert!(mudou("state=working:msg=YQ"));
        assert!(!mudou("state=working:msg=YWI"), "só narrou outra coisa");
        assert!(mudou("state=blocked:kind=question:msg=YQ"));
        assert!(!mudou("state=blocked:kind=question:msg=YQ"));
        assert!(!mudou("state=clear"));
        assert!(!mudou("state=blocked:kind=question:msg=YQ"));
        assert!(
            mudou("state=blocked:kind=question:msg=YWI"),
            "outra pergunta"
        );
        assert!(mudou("state=blocked:kind=permission:msg=YWI"));
    }

    #[test]
    fn repetir_nao_acorda_ninguem() {
        let mut a = agora();
        let mut grava = |corpo: &str| {
            a.por_gravar = false;
            avisar(&mut a, corpo);
            a.por_gravar
        };
        assert!(grava("state=working"));
        assert!(!grava("state=working:msg=YQ"));
        assert!(!grava("state=blocked:id=a"));
        assert!(grava("state=clear"));
        assert!(!grava("state=clear"));
        assert!(grava("state=working"), "o clear tinha apagado");
    }

    #[test]
    fn quando_a_espera_volta() {
        let mut a = agora();
        assert_eq!(a.pronta(None), None);
        avisar(&mut a, "state=working");
        assert_eq!(a.pronta(None), None);
        avisar(&mut a, "state=done");
        assert_eq!(a.pronta(Some(1)), None, "este turno já era conhecido");
        assert_eq!(a.pronta(Some(0)), a.pronta(None));
        // Logo depois da última saída, e nunca além de 1 s do aviso.
        let ms = Duration::from_millis;
        for (saida, volta) in [(0, 150), (300, 450), (900, 1000), (5000, 1000)] {
            a.ultima_saida = a.desde + ms(saida);
            assert_eq!(a.pronta(Some(0)), Some(a.desde + ms(volta)));
        }
        avisar(&mut a, "state=blocked");
        a.ultima_saida = a.desde + ms(5000);
        assert_eq!(a.pronta(Some(9)), Some(a.desde));
        avisar(&mut a, "state=clear");
        assert_eq!(a.pronta(None), None);
        a.ficha.state = Estado::Finished;
        assert_eq!(a.pronta(Some(9)), Some(a.desde));
    }

    #[test]
    fn ajudantes_tem_teto() {
        let mut a = agora();
        for n in 0..300 {
            avisar(&mut a, &format!("state=working:id=a{n}"));
        }
        avisar(&mut a, "state=done:id=a44");
        assert_eq!(a.ajudantes.len(), 256);
        assert_eq!(a.ajudantes[0].id.as_deref(), Some("a45"));
        assert_eq!((a.ficha.status.as_deref(), a.ficha.turn), (None, 0));
        // `a4` não leva `a45`.
        avisar(&mut a, "state=clear:id=a4");
        assert_eq!(a.ajudantes.len(), 256);
        avisar(&mut a, "state=clear");
        assert!(a.ajudantes.is_empty());
    }

    #[test]
    fn resposta_como_teclas() {
        assert_eq!(
            como_teclas("\x1b]a"),
            "\x1b[0;0;27;1;0;1_\x1b[0;0;93;1;0;1_\x1b[0;0;97;1;0;1_"
        );
    }
}
