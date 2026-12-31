//! Conexão com o `hc connect`: hello em linha, depois quadros nos dois sentidos.
//! JSON-RPC anda em quadros DATA no canal 0; os outros canais são fluxos de terminal.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fmt;
use std::io::{self, ErrorKind};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{Notify, broadcast, mpsc, oneshot, watch};

use super::quadro::{Decodificador, MAX_DADOS, Quadro, Tipo, codificar};
use crate::processo::comando;

const RECURSOS: [&str; 3] = ["framed", "attach", "events"];
/// O crédito inicial de um fluxo (256 KiB) em quadros de pelo menos 1 byte: quem passa disso quebrou o crédito.
const CAPACIDADE_CANAL: usize = 256 * 1024;

#[derive(Debug)]
pub enum ErroHc {
    NaoEncontrado,
    Parado,
    Protocolo(String),
    Rpc { kind: String, mensagem: String },
    Fechada,
}

/// O texto vai para a tela.
impl fmt::Display for ErroHc {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            ErroHc::NaoEncontrado => write!(f, "O núcleo do Herdr (hc) não foi encontrado."),
            ErroHc::Parado => write!(
                f,
                "O Herdr core está parado. Clique em \"Tentar de novo\" para ligá-lo."
            ),
            ErroHc::Protocolo(m) => write!(f, "Não deu para falar com o Herdr: {m}"),
            // Aberto por um motor mais novo do Dux: a mensagem já diz o que fazer.
            ErroHc::Rpc { kind, mensagem } if kind == "newer" => write!(f, "{mensagem}"),
            ErroHc::Rpc { mensagem, .. } => write!(f, "O Herdr recusou o pedido: {mensagem}"),
            ErroHc::Fechada => write!(f, "A conexão com o Herdr caiu."),
        }
    }
}

type Resposta = Result<Value, ErroHc>;

enum Canal {
    /// Quadros que chegaram antes de `abrir_canal` (o attach responde e o fluxo já vem atrás).
    Guardado(Vec<Quadro>),
    Aberto(mpsc::Sender<Quadro>),
    /// Estourou a capacidade, ou quem lia foi embora: o resto do fluxo é jogado fora.
    Descartado,
}

/// O que a tarefa de leitura também usa; não segura o stdin, para o hc ver EOF quando a conexão some.
struct Estado {
    pendentes: Mutex<HashMap<u64, oneshot::Sender<Resposta>>>,
    canais: Mutex<HashMap<u32, Canal>>,
    avisos: broadcast::Sender<Value>,
    fechada: watch::Sender<bool>,
    /// Alguém pediu para largar o hc sem esperar por ele.
    derrubada: Notify,
}

struct Interno {
    /// O `features` do hello.
    recursos: Vec<Value>,
    escrita: tokio::sync::Mutex<ChildStdin>,
    proximo_id: AtomicU64,
    estado: Arc<Estado>,
}

#[derive(Clone)]
pub struct HcConexao(Arc<Interno>);

/// O processo do hc não abriu.
pub(super) fn nao_abriu(e: io::Error) -> ErroHc {
    match e.kind() {
        ErrorKind::NotFound => ErroHc::NaoEncontrado,
        _ => ErroHc::Protocolo(format!("não abriu o hc: {e}")),
    }
}

/// `prazo` é quanto o hc tem para responder ao hello.
pub async fn conectar(
    programa: &OsStr,
    args: &[&str],
    prazo: Duration,
) -> Result<HcConexao, ErroHc> {
    let mut filho = comando(programa)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(nao_abriu)?;
    let mut escrita = filho.stdin.take().expect("stdin piped");
    let mut leitura = BufReader::new(filho.stdout.take().expect("stdout piped"));

    let hello = json!({"jsonrpc": "2.0", "id": 1, "method": "hello", "params": {"generation": 1, "framed": true}});
    let linha = format!("{hello}\n");
    escrita
        .write_all(linha.as_bytes())
        .await
        .map_err(|_| ErroHc::Fechada)?;
    escrita.flush().await.map_err(|_| ErroHc::Fechada)?;

    let mut resposta = String::new();
    match tokio::time::timeout(prazo, leitura.read_line(&mut resposta)).await {
        Err(_) => return Err(ErroHc::Protocolo("o hc não respondeu ao hello".into())),
        Ok(Err(_) | Ok(0)) => return Err(ErroHc::Fechada),
        Ok(Ok(_)) => {}
    }
    let resposta: Value = serde_json::from_str(&resposta)
        .map_err(|e| ErroHc::Protocolo(format!("hello ilegível: {e}")))?;
    let resultado = interpretar(&resposta)?;
    if resultado["generation"] != 1 {
        return Err(ErroHc::Protocolo(format!(
            "geração {} do hc; o Dux fala a geração 1",
            resultado["generation"]
        )));
    }
    let recursos = resultado["features"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let faltam: Vec<_> = RECURSOS
        .iter()
        .filter(|r| !recursos.contains(&json!(r)))
        .collect();
    if !faltam.is_empty() || resultado["framed"] != true {
        return Err(ErroHc::Protocolo(format!(
            "o hc não tem os recursos {faltam:?} ou não passou a quadros"
        )));
    }

    let estado = Arc::new(Estado {
        pendentes: Mutex::default(),
        canais: Mutex::default(),
        avisos: broadcast::channel(256).0,
        fechada: watch::channel(false).0,
        derrubada: Notify::new(),
    });
    tokio::spawn(ler(filho, leitura, estado.clone()));
    Ok(HcConexao(Arc::new(Interno {
        recursos,
        escrita: tokio::sync::Mutex::new(escrita),
        proximo_id: AtomicU64::new(2),
        estado,
    })))
}

/// Uma resposta JSON-RPC: o `result`, ou o erro com o `data.kind` estável do hc.
fn interpretar(resposta: &Value) -> Resposta {
    match resposta.get("error") {
        Some(erro) => Err(ErroHc::Rpc {
            kind: erro["data"]["kind"].as_str().unwrap_or_default().to_owned(),
            mensagem: erro["message"].as_str().unwrap_or_default().to_owned(),
        }),
        None => Ok(resposta.get("result").cloned().unwrap_or(Value::Null)),
    }
}

/// Quadros do `enviar`: DATA acima do teto vira vários; os outros tipos não se partem.
fn partir(q: Quadro) -> Result<Vec<Quadro>, ErroHc> {
    let teto = MAX_DADOS as usize;
    if q.dados.len() <= teto {
        return Ok(vec![q]);
    }
    if q.tipo != Tipo::Data {
        return Err(ErroHc::Protocolo(format!(
            "quadro {:?} de {} bytes passa do teto",
            q.tipo,
            q.dados.len()
        )));
    }
    Ok(q.dados
        .chunks(teto)
        .map(|pedaco| Quadro {
            canal: q.canal,
            tipo: Tipo::Data,
            dados: pedaco.to_vec(),
        })
        .collect())
}

async fn ler(mut filho: Child, mut leitura: impl AsyncRead + Unpin, estado: Arc<Estado>) {
    let mut decodificador = Decodificador::default();
    let mut buf = vec![0; 64 * 1024];
    let mut terminou = false;
    loop {
        // O processo pode sair com o stdout ainda aberto (um neto herdou o pipe):
        // depois da saída, lê o que sobrou e fecha no primeiro silêncio.
        let lido = tokio::select! {
            lido = leitura.read(&mut buf) => lido,
            _ = filho.wait(), if !terminou => {
                terminou = true;
                continue;
            }
            _ = tokio::time::sleep(Duration::from_millis(100)), if terminou => break,
            _ = estado.derrubada.notified() => break,
        };
        let n = match lido {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        // Um erro aqui desalinha o fluxo: a conexão acabou.
        let Ok(quadros) = decodificador.alimentar(&buf[..n]) else {
            break;
        };
        for q in quadros {
            if q.canal == 0 {
                despachar_rpc(&estado, &q);
                continue;
            }
            let (canal, fim) = (q.canal, q.tipo == Tipo::Close);
            let mut canais = estado.canais.lock().unwrap();
            let entrada = canais
                .entry(canal)
                .or_insert_with(|| Canal::Guardado(Vec::new()));
            let remover = match entrada {
                Canal::Guardado(fila) => {
                    fila.push(q);
                    false
                }
                Canal::Descartado => fim,
                // Nunca espera o consumidor: um canal cheio não pode segurar o canal 0.
                Canal::Aberto(tx) => match tx.try_send(q) {
                    Ok(()) => fim,
                    Err(_) => {
                        *entrada = Canal::Descartado;
                        fim
                    }
                },
            };
            if remover {
                canais.remove(&canal);
            }
        }
    }
    // Antes do aviso: quem espera por ele pode ser o app saindo, e um hc preso não vê o fim do stdin.
    let _ = filho.start_kill();
    {
        let mut pendentes = estado.pendentes.lock().unwrap();
        estado.fechada.send_replace(true);
        for (_, tx) in pendentes.drain() {
            let _ = tx.send(Err(ErroHc::Fechada));
        }
    }
    estado.canais.lock().unwrap().clear();
    let _ = filho.wait().await;
}

fn despachar_rpc(estado: &Estado, q: &Quadro) {
    if q.tipo != Tipo::Data {
        return;
    }
    let Ok(msg) = serde_json::from_slice::<Value>(&q.dados) else {
        return;
    };
    match msg.get("id").and_then(Value::as_u64) {
        Some(id) => {
            if let Some(tx) = estado.pendentes.lock().unwrap().remove(&id) {
                let _ = tx.send(interpretar(&msg));
            }
        }
        None if msg.get("method").is_some() => {
            let _ = estado.avisos.send(msg);
        }
        None => {}
    }
}

impl HcConexao {
    /// Se as duas são a mesma conexão, e não só duas com o mesmo hc.
    pub fn mesma(&self, outra: &HcConexao) -> bool {
        Arc::ptr_eq(&self.0, &outra.0)
    }

    /// Se o hc anunciou este recurso no hello.
    pub fn tem(&self, recurso: &str) -> bool {
        self.0.recursos.iter().any(|r| r == recurso)
    }

    pub async fn chamar(&self, metodo: &str, params: Value) -> Result<Value, ErroHc> {
        let id = self.0.proximo_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        {
            let mut pendentes = self.0.estado.pendentes.lock().unwrap();
            if *self.0.estado.fechada.borrow() {
                return Err(ErroHc::Fechada);
            }
            pendentes.insert(id, tx);
        }
        let pedido = json!({"jsonrpc": "2.0", "id": id, "method": metodo, "params": params});
        let enviado = self
            .enviar(Quadro {
                canal: 0,
                tipo: Tipo::Data,
                dados: pedido.to_string().into_bytes(),
            })
            .await;
        if let Err(e) = enviado {
            self.0.estado.pendentes.lock().unwrap().remove(&id);
            return Err(e);
        }
        rx.await.unwrap_or(Err(ErroHc::Fechada))
    }

    pub fn notificacoes(&self) -> broadcast::Receiver<Value> {
        self.0.estado.avisos.subscribe()
    }

    /// O fluxo acaba num CLOSE. Sem ele, ou a conexão caiu (`fechada`) ou quem lê ficou para trás.
    pub fn abrir_canal(&self, canal: u32) -> mpsc::Receiver<Quadro> {
        let mut canais = self.0.estado.canais.lock().unwrap();
        let guardados = match canais.remove(&canal) {
            Some(Canal::Guardado(fila)) => fila,
            _ => Vec::new(),
        };
        let (tx, rx) = mpsc::channel(CAPACIDADE_CANAL + guardados.len());
        let fechou = guardados.iter().any(|q| q.tipo == Tipo::Close);
        for q in guardados {
            tx.try_send(q).expect("capacidade cobre os guardados");
        }
        if !fechou && !*self.0.estado.fechada.borrow() {
            canais.insert(canal, Canal::Aberto(tx));
        }
        rx
    }

    pub async fn enviar(&self, q: Quadro) -> Result<(), ErroHc> {
        let quadros = partir(q)?;
        if *self.0.estado.fechada.borrow() {
            return Err(ErroHc::Fechada);
        }
        let mut escrita = self.0.escrita.lock().await;
        for q in &quadros {
            escrita
                .write_all(&codificar(q))
                .await
                .map_err(|_| ErroHc::Fechada)?;
        }
        escrita.flush().await.map_err(|_| ErroHc::Fechada)
    }

    pub fn fechada(&self) -> watch::Receiver<bool> {
        self.0.estado.fechada.subscribe()
    }

    /// Mata o processo do hc: o que ainda espera por ele, até uma escrita no meio, falha.
    pub async fn derrubar(&self) {
        self.0.estado.derrubada.notify_one();
        let _ = self.fechada().wait_for(|f| *f).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partir_data_grande() {
        let teto = MAX_DADOS as usize;
        let q = Quadro {
            canal: 3,
            tipo: Tipo::Data,
            dados: vec![7; teto + 10],
        };
        let partes = partir(q).unwrap();
        assert_eq!(
            partes.iter().map(|p| p.dados.len()).collect::<Vec<_>>(),
            [teto, 10]
        );
        assert!(partes.iter().all(|p| p.canal == 3 && p.tipo == Tipo::Data));

        let resize = Quadro {
            canal: 3,
            tipo: Tipo::Resize,
            dados: vec![0; teto + 1],
        };
        assert!(matches!(partir(resize), Err(ErroHc::Protocolo(_))));
    }
}
