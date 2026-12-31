//! As sessões dos blocos de terminal. Cada uma tem a sua conexão com o hc e só observa até a pessoa
//! agir naquele bloco: enquanto observa, daqui não sai nada para o agente, nem que a tela peça.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::sync::mpsc::Receiver;
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::timeout;

use super::conexao::{ErroHc, HcConexao};
use super::ligacao::{Nucleo, PRAZO};
use super::quadro::{Quadro, Tipo};
use crate::motores::{Motor, dito, motor_de};

/// As linhas que o xterm guarda acima da tela.
const HISTORICO: u32 = 5000;
/// Quanto esperar o hc confirmar que largou o fluxo.
const PRAZO_FECHAR: Duration = Duration::from_secs(2);

/// Por que uma sessão acabou ou não abriu. A tela decide por ele se tenta de novo.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Motivo {
    Terminou,
    /// O endereço não existe, ou já é de outro agente.
    Sumiu,
    /// O programa caiu. O hc pode abrir outro no lugar; a lista de terminais diz quando.
    Perdido,
    /// A conexão com o core.
    Caiu,
    /// A tela não acompanhou a saída, e parte dela se perdeu.
    Atrasou,
    Falhou,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Fim {
    pub motivo: Motivo,
    pub mensagem: String,
}

impl Fim {
    /// Como a pessoa o lê no bloco deste terminal: a um agente do motor do Dux que caiu, ninguém traz de volta.
    fn em(mut self, terminal: &str) -> Fim {
        let motor = motor_de(terminal);
        self.mensagem = match (motor, self.motivo) {
            (Motor::Dux, Motivo::Perdido) => {
                "Este agente caiu. Pode ter sido o computador reiniciando.".into()
            }
            _ => dito(motor, self.mensagem),
        };
        self
    }
}

impl From<Motivo> for Fim {
    fn from(motivo: Motivo) -> Fim {
        let mensagem = match motivo {
            Motivo::Terminou => "O agente terminou.",
            Motivo::Sumiu => "Este agente não existe mais.",
            Motivo::Perdido => "O terminal deste agente caiu. Esperando o Herdr recuperá-lo…",
            Motivo::Caiu => "Reconectando…",
            Motivo::Atrasou => "A tela ficou para trás. Reabrindo…",
            Motivo::Falhou => "Não deu para abrir o terminal.",
        };
        let mensagem = mensagem.into();
        Fim { motivo, mensagem }
    }
}

impl From<ErroHc> for Fim {
    fn from(erro: ErroHc) -> Fim {
        let motivo = match &erro {
            ErroHc::Fechada | ErroHc::Parado => Motivo::Caiu,
            ErroHc::Rpc { kind, .. } => match kind.as_str() {
                "not_found" | "machine_unknown" => Motivo::Sumiu,
                "finished" => Motivo::Terminou,
                "unavailable" => Motivo::Perdido,
                "lagged" => Motivo::Atrasou,
                _ => Motivo::Falhou,
            },
            _ => Motivo::Falhou,
        };
        match motivo {
            Motivo::Falhou => Fim {
                motivo,
                mensagem: erro.to_string(),
            },
            _ => motivo.into(),
        }
    }
}

/// O terminal que o bloco mostra. Depois que o core reinicia, o endereço pode ser de outro agente.
pub struct Alvo {
    pub terminal: String,
    pub criado_ms: u64,
}

struct Sessao {
    id: u32,
    hc: HcConexao,
    alvo: Alvo,
    saida: Channel<InvokeResponseBody>,
    /// `None` quando a sessão acabou.
    fluxo: tokio::sync::Mutex<Option<Fluxo>>,
}

struct Fluxo {
    canal: u32,
    ativo: bool,
    /// O hc e o caminho até o terminal aceitam resposta automática.
    automatico: bool,
    /// Bytes que a tela recebeu e ainda não confirmou.
    pendente: Arc<AtomicU32>,
    leitor: JoinHandle<()>,
}

/// O que o attach devolveu, antes de alguém ler o canal.
struct Ligado {
    canal: u32,
    automatico: bool,
}

#[derive(Default)]
struct Abertas {
    ultima: u32,
    sessoes: HashMap<u32, Arc<Sessao>>,
    /// Quantas vezes todas foram fechadas: uma que ainda se ligava ao hc não pode ficar.
    limpezas: u32,
}

#[derive(Clone, Default)]
pub struct Sessoes(Arc<Mutex<Abertas>>);

fn quadro(canal: u32, tipo: Tipo, dados: Vec<u8>) -> Quadro {
    Quadro { canal, tipo, dados }
}

impl Sessoes {
    /// Abre o terminal e passa a mandar o que ele mostra para `saida`: os bytes crus e, na mesma ordem,
    /// os avisos em JSON (`tamanho`, `ativa` e `fim`).
    pub async fn abrir(
        &self,
        nucleo: &Nucleo,
        alvo: Alvo,
        (cols, rows): (u16, u16),
        observar: bool,
        saida: Channel<InvokeResponseBody>,
    ) -> Result<u32, Fim> {
        let (id, limpezas) = {
            let mut abertas = self.0.lock().unwrap();
            abertas.ultima += 1;
            (abertas.ultima, abertas.limpezas)
        };
        let hc = nucleo.conectar(false).await;
        let sessao = Arc::new(Sessao {
            id,
            hc: hc.map_err(|e| Fim::from(e).em(&alvo.terminal))?,
            alvo,
            saida,
            fluxo: Default::default(),
        });
        let mut fluxo = sessao.fluxo.lock().await;
        // Na lista antes do attach, para quem fecha todas alcançar também esta.
        {
            let mut abertas = self.0.lock().unwrap();
            if abertas.limpezas != limpezas {
                return Err(Motivo::Caiu.into());
            }
            abertas.sessoes.insert(id, sessao.clone());
        }
        let ligado = sessao.ligar(cols, rows, observar).await;
        let ligado = ligado.map_err(|fim| fim.em(&sessao.alvo.terminal));
        let ligado = ligado.inspect_err(|_| drop(self.tirar(id)))?;
        *fluxo = Some(self.seguir(&sessao, ligado, !observar));
        // Ainda com o fluxo na mão: só quem fechou pode tê-la tirado, e espera por ele para largá-lo.
        self.pegar(id).map(|_| id).ok_or(Motivo::Caiu.into())
    }

    /// Troca a observação por um fluxo que digita e que manda no tamanho. Se não der, a sessão acaba.
    pub async fn ativar(&self, id: u32, cols: u16, rows: u16) -> Result<(), Fim> {
        let sessao = self.pegar(id).ok_or(Motivo::Caiu)?;
        let mut fluxo = sessao.fluxo.lock().await;
        if fluxo.as_ref().is_some_and(|f| f.ativo) {
            return Ok(());
        }
        let velho = fluxo.take().ok_or(Motivo::Caiu)?;
        let ligado = sessao.ligar(cols, rows, false).await;
        let ligado = ligado.map_err(|fim| fim.em(&sessao.alvo.terminal));
        velho.leitor.abort();
        let _ = velho.leitor.await;
        let ligado = ligado.inspect_err(|_| drop(self.tirar(id)))?;
        let _ = sessao
            .hc
            .enviar(quadro(velho.canal, Tipo::Close, vec![]))
            .await;
        sessao.avisar(json!({"tipo": "ativa"}));
        *fluxo = Some(self.seguir(&sessao, ligado, true));
        Ok(())
    }

    /// O que a pessoa digitou ou colou.
    pub async fn digitar(&self, id: u32, bytes: Vec<u8>) -> Result<(), String> {
        self.mandar(id, |_| Some((Tipo::Data, bytes))).await
    }

    /// O que o xterm respondeu sozinho a uma pergunta do programa. Sem o hc saber separar isso de
    /// digitação, a resposta é descartada: o core já responde a quase todas.
    pub async fn responder(&self, id: u32, bytes: Vec<u8>) -> Result<(), String> {
        self.mandar(id, |f| {
            f.automatico.then_some((Tipo::AutomaticInput, bytes))
        })
        .await
    }

    pub async fn redimensionar(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let dados = [cols.to_le_bytes(), rows.to_le_bytes()].concat();
        let cabe = cols > 0 && rows > 0;
        self.mandar(id, |_| cabe.then_some((Tipo::Resize, dados)))
            .await
    }

    pub async fn focar(&self, id: u32, ganhou: bool) -> Result<(), String> {
        self.mandar(id, |_| Some((Tipo::Focus, vec![ganhou.into()])))
            .await
    }

    /// A trava: o único caminho de um bloco até o agente, e só com a sessão ativa.
    async fn mandar(
        &self,
        id: u32,
        montar: impl FnOnce(&Fluxo) -> Option<(Tipo, Vec<u8>)>,
    ) -> Result<(), String> {
        const NADA: &str = "Este bloco está só vendo o agente. Nada foi enviado.";
        let sessao = self.pegar(id).ok_or(NADA)?;
        let fluxo = sessao.fluxo.lock().await;
        let fluxo = fluxo.as_ref().filter(|f| f.ativo).ok_or(NADA)?;
        let Some((tipo, dados)) = montar(fluxo) else {
            return Ok(());
        };
        let enviado = sessao.hc.enviar(quadro(fluxo.canal, tipo, dados)).await;
        enviado.map_err(|e| e.to_string())
    }

    /// A tela escreveu estes bytes: o hc pode mandar mais. Vale também em observação.
    pub async fn confirmar(&self, id: u32, bytes: u32) {
        let Some(sessao) = self.pegar(id) else { return };
        let fluxo = sessao.fluxo.lock().await;
        let Some(fluxo) = fluxo.as_ref() else { return };
        let bytes = bytes.min(fluxo.pendente.load(Ordering::Relaxed));
        if bytes > 0 {
            fluxo.pendente.fetch_sub(bytes, Ordering::Relaxed);
            let credito = quadro(fluxo.canal, Tipo::Credit, bytes.to_le_bytes().to_vec());
            // Se a conexão caiu, o leitor conta à tela.
            let _ = sessao.hc.enviar(credito).await;
        }
    }

    pub async fn fechar(&self, id: u32) {
        if let Some(sessao) = self.tirar(id) {
            sessao.encerrar().await;
        }
    }

    /// Fecha todas, e também as que ainda estão abrindo. Para quando o app sai ou a página recarrega.
    /// Tira da lista já na chamada: uma aberta logo depois fica. O futuro espera o hc largá-las.
    pub fn fechar_todas(&self) -> impl Future<Output = ()> + Send + use<> {
        let sessoes = {
            let mut abertas = self.0.lock().unwrap();
            abertas.limpezas += 1;
            std::mem::take(&mut abertas.sessoes)
        };
        async move {
            let fechar = |s: Arc<Sessao>| async move { s.encerrar().await };
            let fechando: JoinSet<()> = sessoes.into_values().map(fechar).collect();
            fechando.join_all().await;
        }
    }

    fn pegar(&self, id: u32) -> Option<Arc<Sessao>> {
        self.0.lock().unwrap().sessoes.get(&id).cloned()
    }

    fn tirar(&self, id: u32) -> Option<Arc<Sessao>> {
        self.0.lock().unwrap().sessoes.remove(&id)
    }

    fn seguir(&self, sessao: &Arc<Sessao>, ligado: Ligado, ativo: bool) -> Fluxo {
        let pendente = Arc::new(AtomicU32::new(0));
        let quadros = sessao.hc.abrir_canal(ligado.canal);
        let (sessoes, sessao, contados) = (self.clone(), sessao.clone(), pendente.clone());
        let leitor = tokio::spawn(async move {
            let motivo = sessao.repassar(quadros, &contados).await;
            // Se a pessoa já fechou, ou se ela está ativando, não há o que avisar.
            if sessao.fluxo.lock().await.take().is_some() {
                sessoes.tirar(sessao.id);
                let mut fim = json!(Fim::from(motivo).em(&sessao.alvo.terminal));
                fim["tipo"] = json!("fim");
                sessao.avisar(fim);
            }
        });
        Fluxo {
            canal: ligado.canal,
            ativo,
            automatico: ligado.automatico,
            pendente,
            leitor,
        }
    }
}

impl Sessao {
    async fn ligar(&self, cols: u16, rows: u16, observar: bool) -> Result<Ligado, Fim> {
        let pedido = json!({
            "terminal": self.alvo.terminal,
            "cols": cols,
            "rows": rows,
            "observe": observar,
            "resize_notifications": observar,
            "history": HISTORICO,
        });
        let Ok(ligado) = timeout(PRAZO, self.hc.chamar("terminal.attach", pedido)).await else {
            // Preso, ele pode não ver a entrada fechar e ficar para trás.
            self.hc.derrubar().await;
            return Err(ErroHc::Protocolo("o Herdr não abriu o terminal a tempo".into()).into());
        };
        let ligado = ligado?;
        if ligado["terminal"]["created_ms"] != self.alvo.criado_ms {
            return Err(Motivo::Sumiu.into());
        }
        let canal = ligado["channel"].as_u64().and_then(|c| c.try_into().ok());
        Ok(Ligado {
            canal: canal.ok_or_else(|| ErroHc::Protocolo("attach sem canal".into()))?,
            automatico: ligado["automatic_input"] == true && self.hc.tem("automatic_input"),
        })
    }

    /// Manda o fluxo para a tela até ele acabar, e diz por que acabou.
    async fn repassar(&self, mut quadros: Receiver<Quadro>, pendente: &AtomicU32) -> Motivo {
        let mut lidos = Vec::new();
        // Um agente escreve em pedaços de poucos bytes; juntos, dão menos viagens até a tela.
        while quadros.recv_many(&mut lidos, 1024).await > 0 {
            let mut bytes = Vec::new();
            for q in lidos.drain(..) {
                if q.tipo == Tipo::Data {
                    bytes.extend(q.dados);
                    continue;
                }
                self.mostrar(std::mem::take(&mut bytes), pendente);
                match (q.tipo, &q.dados[..]) {
                    (Tipo::Resize, &[c0, c1, r0, r1]) => {
                        let (cols, rows) = (u16::from_le_bytes([c0, c1]), [r0, r1]);
                        let rows = u16::from_le_bytes(rows);
                        self.avisar(json!({"tipo": "tamanho", "cols": cols, "rows": rows}));
                    }
                    (Tipo::Close, dados) => {
                        let fim: Value = serde_json::from_slice(dados).unwrap_or_default();
                        return match fim["reason"].as_str() {
                            Some("exited" | "killed") => Motivo::Terminou,
                            Some("lagged") => Motivo::Atrasou,
                            _ => Motivo::Perdido,
                        };
                    }
                    _ => {}
                }
            }
            self.mostrar(bytes, pendente);
        }
        // Sem CLOSE: ou a conexão caiu, ou o canal estourou.
        if *self.hc.fechada().borrow() {
            Motivo::Caiu
        } else {
            Motivo::Atrasou
        }
    }

    fn mostrar(&self, bytes: Vec<u8>, pendente: &AtomicU32) {
        if !bytes.is_empty() {
            pendente.fetch_add(bytes.len() as u32, Ordering::Relaxed);
            // Só falha se a janela já fechou.
            let _ = self.saida.send(InvokeResponseBody::Raw(bytes));
        }
    }

    fn avisar(&self, aviso: Value) {
        let _ = self.saida.send(InvokeResponseBody::Json(aviso.to_string()));
    }

    /// Larga o fluxo e espera o hc confirmar. A conexão cai junto com a última referência à sessão, ou
    /// à força no fim do prazo, que conta também a espera por uma ativação ou uma escrita em andamento.
    async fn encerrar(&self) {
        let largar = async {
            let Some(fluxo) = self.fluxo.lock().await.take() else {
                return;
            };
            let close = quadro(fluxo.canal, Tipo::Close, vec![]);
            if self.hc.enviar(close).await.is_ok() {
                let _ = fluxo.leitor.await;
            }
        };
        if timeout(PRAZO_FECHAR, largar).await.is_err() {
            self.hc.derrubar().await;
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn um_agente_do_motor_do_dux_nao_espera_o_herdr() {
        let dito = |motivo: Motivo, terminal| Fim::from(motivo).em(terminal).mensagem;
        assert_eq!(
            dito(Motivo::Perdido, "d3"),
            "Este agente caiu. Pode ter sido o computador reiniciando."
        );
        assert!(dito(Motivo::Perdido, "t3").contains("Herdr"));
        assert_eq!(dito(Motivo::Terminou, "d3"), "O agente terminou.");
        let demora = || Fim::from(ErroHc::Protocolo("o Herdr não abriu a tempo".into()));
        assert!(!demora().em("d3").mensagem.contains("Herdr"));
        assert_eq!(demora().em("t3"), demora());
    }
}
