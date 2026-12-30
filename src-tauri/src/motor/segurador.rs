//! O segurador: um processo por terminal. Roda o agente, guarda a saída e atende o canal até o agente terminar.

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use std::{env, process, thread};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::ficha::{self, Estado, Ficha};
use super::guardado::Guardado;
use super::quadro::{Decodificador, Quadro, Tipo, codificar};
use super::sistema::{self, Canal, Console};

/// Muda quando um lado deixa de entender o outro.
const PROTOCOLO: u32 = 1;
/// Passa de qualquer tela, e fica longe do que derruba o terminal do Windows.
const MAIOR_LADO: u16 = 1000;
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
    guardado: Mutex<Guardado>,
    ficha: Mutex<Ficha>,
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
        ficha: Mutex::new(f),
    });
    let t = terminal.clone();
    let leitor = thread::spawn(move || t.guardar_tudo(saida));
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

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Op {
    Oi,
    Ficha,
    Saida,
    Digitar { texto: String },
    Tamanho { cols: u16, rows: u16 },
    Encerrar,
}

fn erro(kind: &str, message: &str) -> Value {
    json!({"error": {"kind": kind, "message": message}})
}

impl Terminal {
    fn guardar_tudo(&self, mut saida: impl Read) {
        let mut pedaco = vec![0; 16 * 1024];
        while let Ok(n @ 1..) = saida.read(&mut pedaco) {
            self.guardado.lock().unwrap().guardar(&pedaco[..n]);
        }
        // Sem terminal não há como seguir. No caminho normal o agente já saiu.
        self.console.encerrar();
    }

    fn terminar(&self, codigo: u32) -> ! {
        // A trava fica até o fim: ninguém regrava a ficha como viva.
        let mut f = self.ficha.lock().unwrap();
        f.state = Estado::Finished;
        f.exit_code = Some(codigo);
        f.finished_ms = Some(agora_ms());
        // Se não der, a ficha se lê como `lost`, que ainda é verdade.
        let _ = ficha::gravar(&f);
        process::exit(0)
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
            Ok(Op::Ficha) => serde_json::to_value(&*self.ficha.lock().unwrap())?,
            Ok(Op::Saida) => return self.mandar_saida(quem),
            Ok(Op::Digitar { texto }) => match self.console.escrever(texto.as_bytes()) {
                Ok(()) => json!({}),
                Err(_) => erro("finished", "Este agente já terminou."),
            },
            Ok(Op::Tamanho { cols, rows }) => self.mudar_tamanho(*cols, *rows),
            Ok(Op::Encerrar) => json!({}),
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
        let mut f = self.ficha.lock().unwrap();
        {
            // Juntos: o redesenho que o Windows manda só entra depois da marca.
            let mut g = self.guardado.lock().unwrap();
            if self.console.redimensionar(cols, rows).is_err() {
                return erro("internal", "O Windows não mudou o tamanho.");
            }
            g.mudar_tamanho(cols, rows);
        }
        (f.cols, f.rows) = (cols, rows);
        // O terminal já mudou; a próxima gravação leva o tamanho certo.
        let _ = ficha::gravar(&f);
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
