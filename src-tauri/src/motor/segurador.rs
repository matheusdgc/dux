//! O segurador: um processo por terminal. Roda o agente, guarda a saída e atende o canal até o agente terminar.

use std::collections::{BTreeMap, VecDeque};
use std::ffi::OsString;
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
use super::tela;

#[path = "entrega.rs"]
mod entrega;
use entrega::{Caixa, Colagem, Quem, Recado, SEM_TECLA};

/// Muda quando um lado deixa de entender o outro.
pub const PROTOCOLO: u32 = 1;
/// Passa de qualquer tela, e fica longe do que derruba o terminal do Windows.
const MAIOR_LADO: u16 = 1000;
/// O "terminou" pode chegar antes das últimas linhas: quem espera só volta com a saída parada por este tempo.
const QUIETA: Duration = Duration::from_millis(150);
/// Há quem redesenhe a tela sem parar, mesmo sem trabalhar.
const TETO_DA_QUIETA: Duration = Duration::from_secs(1);
/// O Windows dá 5 segundos a quem quer se despedir quando o terminal fecha. Depois disto, quem sobrou não vai sair.
const PRAZO_DO_FIM: Duration = Duration::from_secs(6);
/// De quanto em quanto tempo se confere se quem espera ainda está lá.
const RONDA: Duration = Duration::from_secs(1);
/// Quem espera dá ao disco esta chance de alcançar a resposta, para o `ls` seguinte dizer o mesmo.
const ESPERA_DO_DISCO: Duration = Duration::from_millis(200);
/// Quanto o fim aguarda um arquivo preso por outro programa.
const ULTIMA_GRAVACAO: Duration = Duration::from_secs(5);
/// Um ano. O relógio não aceita somar qualquer número.
const MAIOR_PRAZO_MS: u64 = 365 * 24 * 60 * 60 * 1000;
/// Quantas linhas do fim ficam no disco por um dia.
const LINHAS_DO_FIM: usize = 200;
/// Quanto da saída se copia de cada vez para quem a pede.
const PEDACO: usize = 256 * 1024;
const MAIS_AJUDANTES: usize = 256;
const ENTENDO: &str =
    "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";
const TAMANHO_RUIM: &str = "Tamanho fora do que o terminal aceita.";
const NOME_RUIM: &str =
    "O nome leva de 1 a 32 letras de a-z, números, - e _, e não pode parecer um endereço, como d7.";
/// O número do Windows para "já existe". O segurador sai com ele quando o nome tem dono.
const NOME_EM_USO: i32 = 183;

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
    #[serde(default)]
    pub labels: BTreeMap<String, String>,
    /// O modelo de onde ele veio.
    #[serde(default)]
    pub template: Option<String>,
    #[serde(default)]
    pub parent: Option<String>,
    /// Continua quando o pai termina.
    #[serde(default)]
    pub sobrevive: bool,
    /// Vazio: o de quem chama `abrir`.
    #[serde(default)]
    pub ambiente: Vec<(String, String)>,
    /// Quem preenche é `abrir`.
    #[serde(default)]
    pub address: String,
}

impl Pedido {
    pub fn novo(linha: String, cwd: String) -> Self {
        Pedido {
            linha,
            cwd,
            name: None,
            cols: colunas(),
            rows: fileiras(),
            labels: BTreeMap::new(),
            template: None,
            parent: None,
            sobrevive: false,
            ambiente: Vec::new(),
            address: String::new(),
        }
    }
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

pub fn agora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// Um nome igual a um endereço deixaria o `hc` sem saber de qual se fala.
fn nome_serve(nome: &str) -> bool {
    let letra = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_';
    let numero = nome.strip_prefix('d');
    (1..=32).contains(&nome.len())
        && nome.bytes().all(letra)
        && !numero.is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

pub fn ambiente_daqui() -> Vec<(String, String)> {
    let texto = |t: OsString| t.to_string_lossy().into_owned();
    env::vars_os().map(|(n, v)| (texto(n), texto(v))).collect()
}

/// Nada de outro motor chega ao agente, e o `hc` que ele chama é o desta pasta.
fn preparar(ambiente: &mut Vec<(String, String)>, address: &str) -> io::Result<()> {
    ambiente.retain(|(n, _)| !n.to_ascii_uppercase().starts_with("HC_"));
    ambiente.push(("HC_TERMINAL_ID".into(), address.into()));
    let programa = env::current_exe()?;
    let pasta = programa.parent().unwrap_or(&programa).display();
    match ambiente
        .iter_mut()
        .find(|(n, _)| n.eq_ignore_ascii_case("PATH"))
    {
        Some((_, path)) => *path = format!("{pasta};{path}"),
        None => ambiente.push(("PATH".into(), pasta.to_string())),
    }
    Ok(())
}

/// O tipo e a mensagem de um `abrir` que não deu.
pub fn recusa(e: &io::Error) -> (String, String) {
    let (kind, mensagem) = match e.kind() {
        io::ErrorKind::InvalidInput => ("invalid_params", e.to_string()),
        io::ErrorKind::AlreadyExists => (
            "name_taken",
            "Já há um terminal aberto com este nome.".to_owned(),
        ),
        _ => ("open_failed", e.to_string()),
    };
    (kind.to_owned(), mensagem)
}

/// Solta um segurador, espera o terminal abrir e devolve a ficha. Quem chama é um processo que sai logo depois ou o
/// segurador do pai, nunca o agente.
pub fn abrir(mut pedido: Pedido) -> io::Result<Ficha> {
    if !cabe(pedido.cols, pedido.rows) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, TAMANHO_RUIM));
    }
    if !pedido.name.as_deref().is_none_or(nome_serve) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, NOME_RUIM));
    }
    if pedido.ambiente.is_empty() {
        pedido.ambiente = ambiente_daqui();
    }
    pedido.address = ficha::novo_id()?;
    preparar(&mut pedido.ambiente, &pedido.address)?;
    let processo = sistema::soltar(
        &env::current_exe()?,
        &["segurar"],
        &serde_json::to_vec(&pedido)?,
    )?;
    let (avisar, saiu) = channel();
    thread::spawn(move || avisar.send(sistema::esperar(&processo)));
    loop {
        let fim = saiu.recv_timeout(Duration::from_millis(10));
        if let Some(f) = ficha::ler(&pedido.address)
            && f.state != Estado::Starting
        {
            return Ok(f);
        }
        match fim {
            Err(RecvTimeoutError::Timeout) => {}
            // O segurador que não abre sai com o número do erro do Windows.
            Ok(codigo) => return Err(io::Error::from_raw_os_error(codigo as i32)),
            Err(e) => return Err(io::Error::other(e)),
        }
    }
}

struct Terminal {
    console: Console,
    /// Quem precisa das duas travas pega esta antes de `agora`.
    guardado: Mutex<Guardado>,
    /// Só por instantes: quem lê a saída do agente passa por aqui a cada pedaço.
    agora: Mutex<Agora>,
    /// Quem digita. Um recado fica com ela do texto ao Enter. Vem antes de `agora`.
    escrita: Mutex<()>,
    /// O estado mudou, o disco alcançou a ficha, a fila andou ou ninguém mais espera.
    mudou: Condvar,
    /// Para quem assiste. Quem está com esta não pega outra trava.
    novidade: Mutex<Novidade>,
    novidades: Condvar,
    /// O nome tem um canal só para ele, que ninguém atende: o Windows recusa um segundo dono.
    nome: Mutex<Option<Canal>>,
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
    /// Quantos pedidos demorados ainda não foram respondidos.
    esperando: usize,
    /// O programa saiu, mesmo que a ficha ainda não diga.
    saiu: bool,
    /// O agente pediu as marcas em volta de um texto colado.
    colagem: bool,
    caixa: Caixa,
    /// Os recados que esperam, na ordem de chegada, e o último número dado.
    fila: VecDeque<u64>,
    senha: u64,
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
            saiu: false,
            colagem: false,
            caixa: Caixa::default(),
            fila: VecDeque::new(),
            senha: 0,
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
            // Quem acabou de responder já resolveu este pedido, e o agente ainda não disse. Se continua, é outro.
            "blocked" => Some(match self.caixa.tecla {
                Some(tecla) if tecla > self.desde => tecla + SEM_TECLA,
                _ => self.desde,
            }),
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
    let raiz = ficha::raiz();
    let canal = Canal::criar(&ficha::canal(&raiz, &p.address)?)?;
    let nome = match &p.name {
        None => None,
        Some(n) => match Canal::criar(&ficha::canal(&raiz, &format!("nome-{n}"))?) {
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied => {
                return Err(io::Error::from_raw_os_error(NOME_EM_USO));
            }
            c => Some(c?),
        },
    };
    let mut f = Ficha {
        address: p.address,
        name: p.name,
        state: Estado::Starting,
        status: None,
        status_kind: None,
        status_ms: None,
        turn: 0,
        template: p.template,
        parent: p.parent,
        cwd: p.cwd,
        labels: p.labels,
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
    let pai = f.parent.clone().filter(|_| !p.sobrevive);
    let terminal = Arc::new(Terminal {
        console,
        guardado: Mutex::new(Guardado::novo(f.cols, f.rows)),
        agora: Mutex::new(Agora::novo(f)),
        escrita: Mutex::new(()),
        mudou: Condvar::new(),
        novidade: Mutex::default(),
        novidades: Condvar::new(),
        nome: Mutex::new(nome),
    });
    if let Some(pai) = pai {
        let t = terminal.clone();
        thread::spawn(move || {
            ate_o_pai_sair(&pai);
            t.console.encerrar();
        });
    }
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
        t.agora.lock().unwrap().saiu = true;
        t.mudou.notify_all();
        // O que o agente escreveu por último ainda está a caminho.
        thread::sleep(Duration::from_millis(100));
        // Fechar enquanto um programa nasce esconde o aviso dele. Nascer leva um instante.
        let ninguem_nascendo = || {
            let limite = Instant::now() + RONDA;
            while t.console.recolher(false) && Instant::now() < limite {
                thread::sleep(Duration::from_millis(10));
            }
        };
        ninguem_nascendo();
        // À parte: em alguns Windows, fechar também espera por quem sobrou.
        let quem_fecha = t.clone();
        thread::spawn(move || quem_fecha.console.fechar());
        let limite = Instant::now() + PRAZO_DO_FIM;
        // Com prazo também depois: um programa que não nasceu aqui pode ter se ligado a este terminal, e ele fica.
        while !leitor.is_finished() && Instant::now() < limite + PRAZO_DO_FIM {
            t.console.recolher(Instant::now() > limite);
            thread::sleep(Duration::from_millis(10));
        }
        // Quem não segurava o terminal.
        ninguem_nascendo();
        t.terminar(codigo)
    });
    Ok((canal, terminal))
}

/// Fica ligado no canal do pai, que só fecha quando o segurador dele sai, por bem ou por mal.
fn ate_o_pai_sair(pai: &str) {
    loop {
        let ligado = ficha::canal(&ficha::raiz(), pai).and_then(|c| Canal::ligar(&c, RONDA));
        match ligado {
            Ok(mut canal) => {
                let _ = canal.read(&mut [0]);
                // A conversa também acaba com o pai vivo. Se ele saiu, a próxima volta não acha o canal.
                drop(canal);
                thread::sleep(Duration::from_millis(100));
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => return,
            Err(_) => thread::sleep(RONDA),
        }
    }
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
    /// Fica com o canal até o terminal terminar: a ficha a cada mudança e, com `tela`, o que `saida` manda seguido de
    /// tudo o que o agente escrever, com cada mudança de tamanho no ponto em que ela aconteceu.
    Assistir {
        #[serde(default)]
        tela: bool,
    },
    Digitar {
        texto: String,
        #[serde(default)]
        quem: Quem,
    },
    Entregar(Recado),
    /// Responde à pergunta que está na tela.
    Teclas {
        teclas: Vec<String>,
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
    /// Abre outro terminal, para quem está preso num grupo que não deixa sair.
    Abrir {
        pedido: Pedido,
    },
    Rotular {
        labels: BTreeMap<String, String>,
    },
}

fn erro(kind: &str, message: &str) -> Value {
    json!({"error": {"kind": kind, "message": message}})
}

impl Terminal {
    fn guardar_tudo(&self, mut saida: impl Read, perguntou: &SyncSender<()>) {
        let mut pedaco = vec![0; 16 * 1024];
        let mut avisos = Avisos::default();
        let mut colagem = Colagem::default();
        while let Ok(n @ 1..) = saida.read(&mut pedaco) {
            // Antes do aviso: quem o vê já encontra guardado o que veio com ele.
            self.guardado.lock().unwrap().guardar(&pedaco[..n]);
            let achados = avisos.ler(&pedaco[..n]);
            colagem.ler(&pedaco[..n]);
            let mut agora = self.agora.lock().unwrap();
            agora.colagem = colagem.ligada;
            agora.ultima_saida = Instant::now();
            let mut contou = false;
            for achado in achados {
                match achado {
                    Achado::Estado(aviso) => {
                        agora.aplicar(aviso);
                        contou = true;
                    }
                    // Fila cheia: já há respostas a caminho, e esta não pode parar a leitura.
                    Achado::Pergunta => drop(perguntou.try_send(())),
                }
            }
            // Um aviso repetido não acorda ninguém.
            if agora.por_gravar {
                self.mudou.notify_all();
            }
            drop(agora);
            self.avisar_quem_assiste(contou);
        }
        // Sem terminal não há como seguir. No caminho normal o agente já saiu.
        self.console.encerrar();
    }

    fn avisar_quem_assiste(&self, ficha: bool) {
        let mut novidade = self.novidade.lock().unwrap();
        novidade.saidas += 1;
        novidade.fichas += u64::from(ficha);
        drop(novidade);
        self.novidades.notify_all();
    }

    fn terminar(&self, codigo: u32) -> ! {
        // Antes da ficha: quem a vê terminada já encontra o texto. Sem ele o fim segue igual.
        let texto = tela::texto(&self.guardado.lock().unwrap(), LINHAS_DO_FIM);
        let address = self.agora.lock().unwrap().ficha.address.clone();
        let _ = ficha::gravar_fim(&address, tela::ultimas(&texto, LINHAS_DO_FIM));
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
        self.avisar_quem_assiste(true);
        // Se não der, a ficha se lê como `lost`, que ainda é verdade.
        let (agora, _) = self
            .mudou
            .wait_timeout_while(agora, ULTIMA_GRAVACAO, |a| a.por_gravar)
            .unwrap();
        // Antes de sair: quem vê este processo acabar já pode abrir outro com o mesmo nome.
        self.nome.lock().unwrap().take();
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

    /// Um pedido que demora: o fim do terminal espera por esta resposta. O erro é de quem pediu e já saiu.
    fn demorar(
        &self,
        quem: &mut File,
        pensar: impl FnOnce(&File) -> io::Result<Value>,
    ) -> io::Result<()> {
        self.agora.lock().unwrap().esperando += 1;
        let resposta = pensar(quem);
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
        let encerra = matches!(op, Ok(Op::Encerrar));
        let resposta = match op {
            Ok(Op::Oi) => json!({"protocolo": PROTOCOLO, "versao": ficha::versao()}),
            Ok(Op::Ficha) => self.agora.lock().unwrap().contar()?,
            Ok(Op::Saida) => {
                return Self::mandar_saida(&self.guardado, quem, json!({})).map(drop);
            }
            Ok(Op::Assistir { tela }) => {
                return self.demorar(quem, |quem| self.contar_sempre(quem, tela));
            }
            Ok(Op::Digitar { texto, quem }) => self.digitar(&texto, quem),
            Ok(Op::Entregar(recado)) => {
                return self.demorar(quem, |quem| Ok(self.entregar(&recado, quem)));
            }
            Ok(Op::Teclas { teclas }) => {
                return self.demorar(quem, |quem| Ok(self.teclar(&teclas, quem)));
            }
            Ok(Op::Tamanho { cols, rows }) => self.mudar_tamanho(cols, rows),
            Ok(Op::Encerrar) => json!({}),
            Ok(Op::Esperar {
                depois_do_turno,
                prazo_ms,
            }) => {
                return self.demorar(quem, |quem| self.ate_parar(depois_do_turno, prazo_ms, quem));
            }
            Ok(Op::Abrir { pedido }) => match abrir(pedido) {
                Ok(f) => json!(f),
                Err(e) => {
                    let (kind, mensagem) = recusa(&e);
                    erro(&kind, &mensagem)
                }
            },
            Ok(Op::Rotular { labels }) => self.rotular(labels),
            Err(_) => erro("invalid_params", "Pedido desconhecido ou incompleto."),
        };
        let mandou = mandar(quem, 0, resposta.to_string().into_bytes());
        if encerra {
            // Depois da resposta, que assim chega antes de o canal fechar; e mesmo que quem pediu já tenha saído.
            self.console.encerrar();
        }
        mandou
    }

    fn rotular(&self, labels: BTreeMap<String, String>) -> Value {
        let mut agora = self.agora.lock().unwrap();
        // Depois do fim a ficha pode já ter sido tirada, e gravar a traria de volta.
        if agora.ficha.state == Estado::Finished {
            return erro("finished", "Este agente já terminou.");
        }
        agora.ficha.labels.extend(labels);
        agora.por_gravar = true;
        self.mudou.notify_all();
        self.avisar_quem_assiste(true);
        drop(
            self.mudou
                .wait_timeout_while(agora, ESPERA_DO_DISCO, |a| a.por_gravar),
        );
        json!({})
    }

    /// Só volta com o terminal terminado, com a ficha do fim. Quem não acompanha perde a vez, e pede de novo.
    fn contar_sempre(&self, mut quem: &File, com_tela: bool) -> io::Result<Value> {
        let contar = || self.agora.lock().unwrap().contar();
        let mut vista = *self.novidade.lock().unwrap();
        let mut ficha = contar()?;
        let mut onde = None;
        if com_tela {
            let cabeca = json!({"ficha": ficha});
            onde = Some(Self::mandar_saida(&self.guardado, &mut quem, cabeca)?);
        } else {
            mandar(&mut quem, 0, json!({"ficha": ficha}).to_string().into())?;
        }
        // A primeira já foi, mas o tamanho pode ter mudado depois dela.
        let mut mudou = true;
        loop {
            // Antes da saída: se o terminal já terminou, o que ainda falta mandar é tudo.
            let nova = if mudou { contar()? } else { ficha.clone() };
            if let Some(onde) = &mut onde {
                Self::mandar_o_resto(&self.guardado, &mut quem, onde)?;
            }
            if nova["state"] == json!(Estado::Finished) {
                return Ok(json!({"ficha": nova}));
            }
            if nova != ficha {
                mandar(&mut quem, 0, json!({"ficha": nova}).to_string().into())?;
                ficha = nova;
            }
            let novidade = self.novidade.lock().unwrap();
            // Quem não vê a tela não acorda a cada linha.
            let nada = |n: &mut Novidade| n.fichas == vista.fichas && (!com_tela || *n == vista);
            let esperou = self.novidades.wait_timeout_while(novidade, RONDA, nada);
            let nova = *esperou.unwrap().0;
            mudou = nova.fichas != vista.fichas;
            vista = nova;
            if !Canal::ligado(quem) {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
        }
    }

    /// O que veio depois de `onde`: bytes no canal 1 e, no meio deles, cada tamanho no canal 0.
    fn mandar_o_resto(
        guardado: &Mutex<Guardado>,
        quem: &mut impl Write,
        (aqui, tamanho): &mut Onde,
    ) -> io::Result<()> {
        loop {
            let (agora, pedaco) = {
                let g = guardado.lock().unwrap();
                let (agora, ate) = g.tamanho_em(*aqui);
                (agora, copiar(&g, *aqui, ate)?)
            };
            if agora != *tamanho {
                mandar(quem, 0, json!({"tamanho": agora}).to_string().into())?;
                *tamanho = agora;
            }
            if pedaco.is_empty() {
                return Ok(());
            }
            for parte in pedaco.chunks(64 * 1024) {
                mandar(quem, 1, parte.to_vec())?;
            }
            *aqui += pedaco.len() as u64;
        }
    }

    /// Um quadro no canal 0 com as contas, e depois, no canal 1, a tela de partida seguida dos bytes. Devolve até onde
    /// foi.
    fn mandar_saida(
        guardado: &Mutex<Guardado>,
        quem: &mut impl Write,
        mut cabeca: Value,
    ) -> io::Result<Onde> {
        let (partida, mut pedaco, mut aqui, ate, tamanho) = {
            let g = guardado.lock().unwrap();
            let partida = g.partida();
            let (aqui, ate) = (g.descartados, g.descartados + g.bytes.len() as u64);
            cabeca["cols"] = json!(g.cols);
            cabeca["rows"] = json!(g.rows);
            cabeca["tamanhos"] = json!(g.tamanhos());
            cabeca["descartados"] = json!(g.descartados);
            cabeca["partida"] = json!(partida.len());
            cabeca["bytes"] = json!(partida.len() + g.bytes.len());
            let tamanho = g.tamanho_em(ate).0;
            (partida, copiar(&g, aqui, ate)?, aqui, ate, tamanho)
        };
        mandar(quem, 0, cabeca.to_string().into_bytes())?;
        for parte in partida.chunks(64 * 1024) {
            mandar(quem, 1, parte.to_vec())?;
        }
        while aqui < ate {
            for parte in pedaco.chunks(64 * 1024) {
                mandar(quem, 1, parte.to_vec())?;
            }
            aqui += pedaco.len() as u64;
            // Com tudo mandado, não importa se o começo já saiu.
            if aqui < ate {
                pedaco = copiar(&guardado.lock().unwrap(), aqui, ate)?;
            }
        }
        Ok((ate, tamanho))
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
        self.avisar_quem_assiste(true);
        json!({})
    }
}

/// Quantas vezes o agente escreveu, e quantas a ficha mudou.
#[derive(Clone, Copy, Default, PartialEq)]
struct Novidade {
    saidas: u64,
    fichas: u64,
}

/// Até que byte da saída alguém já recebeu, e o tamanho do terminal ali.
type Onde = (u64, (u16, u16));

/// Aos pedaços, para copiar com a trava e mandar sem ela: quem lê não para o agente nem dobra a memória daqui.
fn copiar(g: &Guardado, de: u64, ate: u64) -> io::Result<Vec<u8>> {
    // Já saiu do começo: quem lê ficou para trás, e pede de novo.
    let de = de.checked_sub(g.descartados);
    let de = de.ok_or(io::ErrorKind::BrokenPipe)? as usize;
    let ate = ((ate - g.descartados) as usize).min(de + PEDACO);
    // Em blocos: byte a byte, a trava ficaria presa muito mais tempo.
    let (a, b) = g.bytes.as_slices();
    let corte = |n: usize| n.saturating_sub(a.len());
    let mut copia = Vec::with_capacity(ate - de);
    copia.extend_from_slice(&a[de.min(a.len())..ate.min(a.len())]);
    copia.extend_from_slice(&b[corte(de)..corte(ate)]);
    Ok(copia)
}

fn mandar(quem: &mut impl Write, canal: u32, dados: Vec<u8>) -> io::Result<()> {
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
        // Respondida, só vale se o agente não disser mais nada; e uma tecla de antes não a responde.
        a.caixa.tecla = Some(a.desde + ms(10));
        assert_eq!(a.pronta(None), Some(a.desde + ms(10) + SEM_TECLA));
        a.caixa.tecla = Some(a.desde - ms(10));
        assert_eq!(a.pronta(None), Some(a.desde));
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

    /// Enquanto este lê, o agente escreve mais do que cabe.
    struct Devagar<'a>(&'a Mutex<Guardado>);

    impl Write for Devagar<'_> {
        fn write(&mut self, dados: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().guardar(&vec![b'a'; 5 << 20]);
            Ok(dados.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn so_quem_perdeu_algo_pede_de_novo() {
        let mandar = |bytes: usize| {
            let g = Mutex::new(Guardado::novo(120, 40));
            g.lock().unwrap().guardar(&vec![b'a'; bytes]);
            let saida = Terminal::mandar_saida(&g, &mut Devagar(&g), json!({}));
            saida.map(drop).map_err(|e| e.kind())
        };
        assert_eq!(mandar(PEDACO), Ok(()));
        assert_eq!(mandar(PEDACO + 1), Err(io::ErrorKind::BrokenPipe));
    }

    #[test]
    fn resposta_como_teclas() {
        assert_eq!(
            como_teclas("\x1b]a"),
            "\x1b[0;0;27;1;0;1_\x1b[0;0;93;1;0;1_\x1b[0;0;97;1;0;1_"
        );
    }
}
