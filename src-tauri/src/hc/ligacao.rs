//! Como o Dux chega ao core: só o liga quem pede para ligar, e os comandos da tela têm uma conexão própria.

use std::collections::HashSet;
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::{Instant, sleep, timeout};

use super::conexao::{ErroHc, HcConexao, conectar, nao_abriu};
use super::dialogo::{self, limpo};
use super::terminais::{Terminais, Terminal, ler_terminal};
use crate::dados::agora_ms;
use crate::dados::pedidos::{Envio, EstadoEnvio};
use crate::dados::projetos::e_lider;
use crate::processo::comando;

pub const PRAZO: Duration = Duration::from_secs(10);
/// O da conexão que pode ligar um core parado: num PC que acabou de abrir, isso demora.
const PRAZO_LIGAR: Duration = Duration::from_secs(60);
/// O hc só aperta a tecla 3 s depois de a pessoa parar de digitar naquele terminal.
const PRAZO_TECLA: Duration = Duration::from_secs(20);
/// O hc espera até 60 s por um rascunho da pessoa naquele terminal.
const PRAZO_ENVIO: Duration = Duration::from_secs(90);
const PRAZO_ABRIR: Duration = Duration::from_secs(30);
/// Quantas vezes conferir o líder de novo se ele muda de estado antes de o hc digitar.
const TENTATIVAS: u32 = 3;
/// Quanto a tela tem para mudar depois da tecla, e de quanto em quanto tempo olhar.
const ESPERA_TELA: Duration = Duration::from_secs(1);
const PASSO: Duration = Duration::from_millis(200);

const NAO_CONFERIU: &str =
    "A opção foi enviada, mas a pergunta pode continuar na tela. Confira no terminal.";

const CONTINUA_ABERTA: &str =
    "Resposta enviada, mas a pergunta continua aberta. Confira no terminal.";

const MAIS_PERGUNTAS: &str = "Resposta enviada. O agente tem mais perguntas: continue no terminal.";

const PERMISSAO: &str = "Permissão se responde no terminal.";

const LIDER_FECHOU: &str = "Este líder fechou.";
const NAO_PRONTO: &str = "O líder não está pronto. Veja no terminal.";
const LIDER_ESPERA: &str = "O líder está esperando você.";
const ENVIO_INCERTO: &str = "Não deu para saber se o pedido chegou. Confira no terminal.";
const DEMOROU_A_ABRIR: &str =
    "O Herdr demorou demais para responder. Veja se o líder abriu antes de tentar de novo.";
pub const NAO_VAZIO: &str = "O terminal deste líder não está vazio. Abra para ver.";

/// O programa `hc`.
pub struct Nucleo {
    programa: OsString,
    /// O que vem antes do subcomando.
    antes: Vec<String>,
    /// O motor do Dux não tem um core que possa estar parado: não há o que perguntar antes.
    sem_core: bool,
}

impl Nucleo {
    pub fn do_sistema() -> Nucleo {
        Nucleo::novo("hc", Vec::new())
    }

    /// Outro programa no lugar do `hc`, para os testes.
    pub fn novo(programa: &str, antes: Vec<String>) -> Nucleo {
        Nucleo {
            programa: programa.into(),
            antes,
            sem_core: false,
        }
    }

    /// O motor do Dux, pelo `hc` dele.
    pub fn do_motor(hc: PathBuf) -> Nucleo {
        Nucleo {
            programa: hc.into(),
            antes: Vec::new(),
            sem_core: true,
        }
    }

    /// Uma conexão nova. O `hc connect` liga um core parado, então sem `ligar` só o chama com o
    /// core já de pé.
    pub async fn conectar(&self, ligar: bool) -> Result<HcConexao, ErroHc> {
        if !ligar {
            self.status().await?;
        }
        let antes = self.antes.iter().map(String::as_str);
        let args: Vec<&str> = antes.chain(["connect"]).collect();
        let prazo = if ligar { PRAZO_LIGAR } else { PRAZO };
        conectar(&self.programa, &args, prazo).await
    }

    /// Os terminais de agora, perguntados ao core: a lista que o Dux acompanha pode estar atrasada.
    pub async fn terminais(&self) -> Result<Vec<Terminal>, ErroHc> {
        let hc = self.conectar(false).await?;
        let foto = timeout(PRAZO, hc.chamar("events.subscribe", json!({}))).await;
        // A foto basta: ninguém leria os eventos.
        hc.derrubar().await;
        let foto = foto.unwrap_or(Err(ErroHc::Fechada))?;
        Ok(Terminais::da_foto(&foto).lista())
    }

    /// Há quanto tempo o core está ligado. Um core parado dá erro, e continua parado.
    pub async fn idade(&self) -> Result<Duration, ErroHc> {
        let ligado = self.status().await?["uptime_ms"].as_u64();
        let sem_idade = || ErroHc::Protocolo("o hc não disse há quanto tempo está ligado".into());
        ligado.map(Duration::from_millis).ok_or_else(sem_idade)
    }

    /// Abre um terminal com o `hc run`, sem esperar o programa dele, e devolve o registro. `args` são as opções e o
    /// programa. O erro vai para a tela, como o hc o escreveu.
    pub async fn abrir(&self, args: &[&str]) -> Result<Value, String> {
        // O `hc run` também ligaria um core parado.
        self.status().await.map_err(|e| e.to_string())?;
        let mut run = comando(&self.programa);
        run.args(&self.antes).args(["run", "--bg", "--json"]);
        run.args(args).stdin(Stdio::null());
        let saida = timeout(PRAZO_ABRIR, run.output())
            .await
            .map_err(|_| DEMOROU_A_ABRIR)?
            .map_err(|e| nao_abriu(e).to_string())?;
        let registro: Value = serde_json::from_slice(&saida.stdout).unwrap_or_default();
        if saida.status.success() && registro["address"].is_string() {
            return Ok(registro);
        }
        let texto = String::from_utf8_lossy(&saida.stderr);
        let erro: Value = serde_json::from_str(&texto).unwrap_or_default();
        let motivo = erro["error"]["message"].as_str().unwrap_or(texto.trim());
        Err(match motivo {
            "" => "O Herdr não abriu o líder, e não disse por quê.".into(),
            motivo => motivo.into(),
        })
    }

    /// O `hc server status` é o que pergunta pelo core sem ligá-lo.
    async fn status(&self) -> Result<Value, ErroHc> {
        if self.sem_core {
            return Ok(Value::Null);
        }
        let mut status = comando(&self.programa);
        status
            .args(&self.antes)
            .args(["server", "status", "--json"]);
        let saida = timeout(PRAZO, status.stdin(Stdio::null()).output())
            .await
            .map_err(|_| ErroHc::Protocolo("o hc não disse se o core está ligado".into()))?
            .map_err(nao_abriu)?;
        if saida.status.success() {
            return Ok(serde_json::from_slice(&saida.stdout).unwrap_or_default());
        }
        let erro: Value = serde_json::from_slice(&saida.stderr).unwrap_or_default();
        let erro = &erro["error"];
        if erro["kind"] == "unavailable" {
            return Err(ErroHc::Parado);
        }
        let mensagem = erro["message"].as_str().unwrap_or("sem explicação");
        Err(ErroHc::Protocolo(format!(
            "o status do core falhou: {mensagem}"
        )))
    }
}

/// A conexão dos comandos da tela, feita no primeiro uso e refeita quando cai. Nunca liga o core.
pub struct Ligacao {
    pub nucleo: Nucleo,
    atual: tokio::sync::Mutex<Option<HcConexao>>,
    /// Os terminais que estão recebendo uma resposta agora.
    ocupados: Mutex<HashSet<String>>,
}

/// A vez de um terminal, devolvida quando sai de cena.
struct Vez<'a> {
    ocupados: &'a Mutex<HashSet<String>>,
    terminal: &'a str,
}

impl<'a> Vez<'a> {
    fn pegar(ocupados: &'a Mutex<HashSet<String>>, terminal: &'a str) -> Option<Vez<'a>> {
        let livre = ocupados.lock().unwrap().insert(terminal.to_owned());
        livre.then(|| Vez { ocupados, terminal })
    }
}

impl Drop for Vez<'_> {
    fn drop(&mut self) {
        self.ocupados.lock().unwrap().remove(self.terminal);
    }
}

/// O pedido que a pessoa viu ao clicar, com os campos do `Terminal` que a tela recebeu.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Pedido {
    pub status_ms: Option<u64>,
    pub turn: u64,
    pub status_msg: Option<String>,
}

impl Pedido {
    /// A pergunta e as opções de `answer: <pergunta> (<opção> · <opção>)`, como o `partir` de
    /// `espera.ts`. O hc guarda a mensagem como o agente a mandou, sem cortar.
    fn partir(&self) -> (&str, &str) {
        let texto = self.status_msg.as_deref().unwrap_or_default();
        let texto = texto.strip_prefix("answer:").unwrap_or(texto).trim();
        if !texto.ends_with(')') {
            return (texto, "");
        }
        // O parêntese das opções pode ter outros dentro, como `(Recommended)`.
        let mut abertos = 0;
        let abre = texto.char_indices().rev().find(|(_, c)| {
            abertos += match c {
                ')' => 1,
                '(' => -1,
                _ => 0,
            };
            abertos == 0
        });
        match abre {
            Some((i, _)) if texto[i..].contains('·') => {
                (texto[..i].trim(), &texto[i + 1..texto.len() - 1])
            }
            _ => (texto, ""),
        }
    }

    /// Se a opção `numero` da mensagem é `rotulo`. Na tela, a descrição se confunde com a opção; aqui,
    /// não. Separa como o `separarOpcoes` de `espera.ts`: só nos `·` fora de parênteses.
    fn oferece(&self, numero: usize, rotulo: &str) -> bool {
        let mut abertos = 0;
        let mut opcoes = self.partir().1.split(|c| {
            abertos += match c {
                '(' => 1,
                ')' => -1,
                _ => 0,
            };
            c == '·' && abertos == 0
        });
        let opcao = numero.checked_sub(1).and_then(|n| opcoes.nth(n));
        opcao.is_some_and(|o| limpo(o) == limpo(rotulo))
    }

    /// `Ok` se o registro do hc é deste terminal e ainda espera a resposta a esta pergunta. O erro
    /// vai para a tela.
    fn conferir(&self, terminal: &str, registro: &Value) -> Result<(), &'static str> {
        const NAO_ESPERA: &str = "O agente não espera mais esta resposta.";
        // Um nome pode passar de um terminal para outro; o endereço, não.
        if registro["address"] != terminal {
            return Err("O Herdr respondeu por outro terminal. Confira no terminal.");
        }
        let t = ler_terminal(registro).ok_or(NAO_ESPERA)?;
        if t.state != "live" || t.status.as_deref() != Some("blocked") {
            return Err(NAO_ESPERA);
        }
        // O status efetivo mostra um bloqueio só, e o diálogo na tela pode ser o de outro.
        let filhos = registro["records"].as_object().into_iter().flatten();
        let todos = filhos.map(|(_, s)| s).chain([&registro["status"]]);
        for status in todos.filter(|s| s["state"] == "blocked") {
            // A regra do `tipoDoBloqueio`, em `espera.ts`, mas um tipo desconhecido não é pergunta.
            let msg = status["msg"].as_str().unwrap_or_default();
            match (&status["kind"], status["kind"].as_str()) {
                (_, Some("question")) => {}
                (Value::Null, _) if msg.starts_with("answer:") => {}
                (Value::Null, _) | (_, Some("permission")) => return Err(PERMISSAO),
                (_, Some("auth")) => return Err("Login se responde no terminal."),
                _ => return Err("Este pedido se responde no terminal."),
            }
        }
        let agora = Pedido {
            status_ms: t.status_ms,
            turn: t.turn,
            status_msg: t.status_msg,
        };
        match agora == *self {
            true => Ok(()),
            false => Err("O pedido mudou. Confira no terminal."),
        }
    }
}

/// O que houve com uma resposta, ou com uma escolha de modelo. O `motivo` vai para a tela.
#[derive(Debug, PartialEq, Serialize)]
pub struct Resposta {
    /// O hc confirmou a tecla.
    pub enviado: bool,
    /// A tecla pode ter ido, mas o hc não confirmou: outra cairia na pergunta seguinte.
    pub incerto: bool,
    pub motivo: Option<String>,
}

impl Ligacao {
    pub fn nova(nucleo: Nucleo) -> Ligacao {
        Ligacao {
            nucleo,
            atual: Default::default(),
            ocupados: Default::default(),
        }
    }

    /// A conexão dos comandos, nunca a do laço de eventos.
    pub async fn conexao(&self) -> Result<HcConexao, ErroHc> {
        let mut atual = self.atual.lock().await;
        if let Some(hc) = atual.as_ref().filter(|hc| !*hc.fechada().borrow()) {
            return Ok(hc.clone());
        }
        *atual = None;
        let nova = self.nucleo.conectar(false).await?;
        Ok(atual.insert(nova).clone())
    }

    /// Fecha a conexão guardada. O próximo pedido abre outra.
    pub async fn largar(&self) {
        if let Some(hc) = self.atual.lock().await.take() {
            hc.derrubar().await;
        }
    }

    pub async fn chamar(
        &self,
        metodo: &str,
        params: Value,
        prazo: Duration,
    ) -> Result<Value, ErroHc> {
        let hc = self.conexao().await?;
        self.pedir(&hc, metodo, params, prazo).await
    }

    /// Como `chamar`, só por esta conexão.
    async fn pedir(
        &self,
        hc: &HcConexao,
        metodo: &str,
        params: Value,
        prazo: Duration,
    ) -> Result<Value, ErroHc> {
        if let Ok(resposta) = timeout(prazo, hc.chamar(metodo, params)).await {
            return resposta;
        }
        // Uma conexão que não responde não serve para o próximo pedido. A que já entrou no lugar dela, sim.
        self.atual.lock().await.take_if(|atual| atual.mesma(hc));
        hc.derrubar().await;
        Err(ErroHc::Protocolo("o hc não respondeu".into()))
    }

    /// A tela e até `linhas` do histórico acima dela.
    pub async fn ler_tela(&self, terminal: &str, linhas: u32) -> Result<String, ErroHc> {
        let hc = self.conexao().await?;
        self.ler(&hc, terminal, linhas.clamp(1, 200)).await
    }

    async fn ler(&self, hc: &HcConexao, terminal: &str, linhas: u32) -> Result<String, ErroHc> {
        let params = json!({"terminal": terminal, "lines": linhas});
        let lido = self.pedir(hc, "terminal.read", params, PRAZO).await?;
        Ok(lido["text"].as_str().unwrap_or_default().to_owned())
    }

    /// O registro do terminal agora, direto do core.
    async fn registro(&self, hc: &HcConexao, terminal: &str) -> Result<Value, ErroHc> {
        let params = json!({"terminal": terminal});
        self.pedir(hc, "terminal.get", params, PRAZO).await
    }

    /// `Ok` se ali há um líder sem agente e só o prompt do terminal, onde dá para digitar um comando. O erro vai
    /// para a tela. `terminal` é o endereço, não o nome.
    pub async fn conferir_vazio(
        &self,
        terminal: &str,
        created_ms: Option<u64>,
    ) -> Result<(), String> {
        let motivo = |e: ErroHc| nao_digitou(&e).unwrap_or_else(|| e.to_string());
        let hc = &self.conexao().await.map_err(motivo)?;
        let tela = self.ler(hc, terminal, 0).await.map_err(motivo)?;
        let registro = self.registro(hc, terminal).await.map_err(motivo)?;
        let sem_agente = ler_terminal(&registro)
            .filter(|t| t.address == terminal && t.created_ms == created_ms)
            .is_some_and(|t| t.state == "live" && !t.lost && t.status.is_none() && e_lider(&t));
        let prompt = tela.trim_end().ends_with(['$', '#', '>', '%']);
        match sem_agente && prompt && dialogo::ler(&tela).is_none() {
            true => Ok(()),
            false => Err(NAO_VAZIO.into()),
        }
    }

    /// Responde ao `pedido`, uma pergunta com opções numeradas. Só a partir de um clique da pessoa,
    /// e nunca a uma permissão ou a um login. `terminal` é o endereço, não o nome.
    pub async fn responder(
        &self,
        terminal: &str,
        numero: usize,
        rotulo: &str,
        pedido: &Pedido,
    ) -> Resposta {
        self.tentar_responder(terminal, numero, rotulo, pedido)
            .await
            .unwrap_or_else(|motivo| Resposta {
                enviado: false,
                incerto: false,
                motivo: Some(motivo),
            })
    }

    /// `Err` é uma recusa: tecla nenhuma foi. No `Ok`, o motivo é o que ainda há para fazer no terminal.
    async fn tentar_responder(
        &self,
        terminal: &str,
        numero: usize,
        rotulo: &str,
        pedido: &Pedido,
    ) -> Result<Resposta, String> {
        // Um segundo clique não espera a vez: responderia ao pedido seguinte.
        let _vez = Vez::pegar(&self.ocupados, terminal)
            .ok_or("Este terminal já está recebendo uma resposta.")?;
        // Uma conexão só, do começo ao fim: se ela cai, o que foi conferido não vale mais.
        let hc = &self.conexao().await.map_err(|e| e.to_string())?;
        let tela = self.ler(hc, terminal, 0).await;
        let tela = tela.map_err(|e| e.to_string())?;
        let dialogo = dialogo::ler(&tela)
            .ok_or("Não há uma pergunta com opções na tela. Confira no terminal.")?;
        dialogo.conferir(numero, rotulo)?;
        let (pergunta, _) = pedido.partir();
        if !dialogo.pergunta_e(pergunta) || !pedido.oferece(numero, rotulo) {
            return Err(dialogo::OUTRA_PERGUNTA.into());
        }
        // Por último, colado na tecla: é o que diz se o pedido ainda é o que a pessoa viu.
        let registro = self.registro(hc, terminal).await;
        pedido.conferir(terminal, &registro.map_err(|e| e.to_string())?)?;

        // Uma tecla só, e mais nenhuma: o número já confirma, e um enter cairia na pergunta seguinte.
        let params = json!({"terminal": terminal, "keys": [numero.to_string()]});
        match self.pedir(hc, "terminal.keys", params, PRAZO_TECLA).await {
            Ok(_) => {}
            Err(e @ ErroHc::Rpc { .. }) => return Err(e.to_string()),
            Err(e) => {
                let motivo =
                    format!("Não deu para saber se a resposta chegou. Confira no terminal. {e}");
                return Ok(Resposta {
                    enviado: false,
                    incerto: true,
                    motivo: Some(motivo),
                });
            }
        }

        // Daqui em diante só se olha a tela, para dizer à pessoa o que sobrou. A mesma pergunta pode ser
        // só atraso até o fim do prazo.
        let prazo = Instant::now() + ESPERA_TELA;
        let aviso = loop {
            sleep(PASSO).await;
            let Ok(tela) = self.ler(hc, terminal, 0).await else {
                break Some(NAO_CONFERIU);
            };
            match dialogo::ler(&tela) {
                None => break None,
                Some(agora) if !agora.pergunta_e(pergunta) => break Some(MAIS_PERGUNTAS),
                Some(_) if Instant::now() >= prazo => break Some(CONTINUA_ABERTA),
                Some(_) => {}
            }
        };
        Ok(Resposta {
            enviado: true,
            incerto: false,
            motivo: aviso.map(Into::into),
        })
    }

    /// Digita o `texto` no líder e aperta Enter. Só a partir de um clique ou Enter da pessoa, e uma vez
    /// só: quem chama não repete um envio `Incerto`. Um líder num diálogo, com erro ou sem status não
    /// recebe nada, porque o texto responderia ao que está na tela. `terminal` é o endereço, não o nome.
    pub async fn mandar(&self, terminal: &str, created_ms: Option<u64>, texto: &str) -> Envio {
        let fim = self.tentar_mandar(terminal, created_ms, texto).await;
        let (estado, motivo) = match fim {
            Ok(()) => (EstadoEnvio::Enviado, None),
            Err((estado, motivo)) => (estado, Some(motivo)),
        };
        Envio {
            estado,
            motivo,
            em: agora_ms(),
        }
    }

    async fn tentar_mandar(
        &self,
        terminal: &str,
        created_ms: Option<u64>,
        texto: &str,
    ) -> Result<(), (EstadoEnvio, String)> {
        let recusar = |motivo: String| (EstadoEnvio::Recusado, motivo);
        let nada_saiu = |e: ErroHc| recusar(nao_digitou(&e).unwrap_or_else(|| e.to_string()));
        // Uma conexão só deste envio, que pode esperar mais de um minuto: a dos comandos cai quando uma
        // leitura esgota o prazo, e levaria o envio junto.
        let hc = self.nucleo.conectar(false).await.map_err(nada_saiu)?;
        for _ in 0..TENTATIVAS {
            let registro = self.registro(&hc, terminal).await.map_err(nada_saiu)?;
            let lider = ler_terminal(&registro)
                .filter(|t| t.address == terminal && t.created_ms == created_ms)
                .filter(|t| t.state == "live")
                .ok_or_else(|| recusar(LIDER_FECHOU.into()))?;
            let mut params = json!({"terminal": terminal, "text": texto});
            match lider.status.as_deref().filter(|_| !lider.lost) {
                Some(status @ ("idle" | "working")) => params["if"] = json!(status),
                // O hc não sabe conferir este, mas recusa sozinho um líder que entrou num diálogo.
                Some("done") => {}
                Some("blocked") => return Err(recusar(LIDER_ESPERA.into())),
                Some("error") => {
                    let motivo = "O líder parou com um erro. Veja no terminal.";
                    return Err(recusar(motivo.into()));
                }
                _ => {
                    return Err(recusar(NAO_PRONTO.into()));
                }
            }
            match self.pedir(&hc, "terminal.send", params, PRAZO_ENVIO).await {
                Ok(_) => return Ok(()),
                Err(ErroHc::Rpc { kind, .. }) if kind == "status_mismatch" => {}
                Err(e) => {
                    let incerto = || (EstadoEnvio::Incerto, ENVIO_INCERTO.into());
                    return Err(nao_digitou(&e).map_or_else(incerto, recusar));
                }
            }
        }
        let motivo = "O líder mudou de estado antes de receber o pedido. Tente de novo.";
        Err(recusar(motivo.into()))
    }
}

/// Por que o hc não digitou nada, se é certo que não digitou. Outro erro pode ter vindo depois do texto.
fn nao_digitou(e: &ErroHc) -> Option<String> {
    let ErroHc::Rpc { kind, .. } = e else {
        return None;
    };
    match kind.as_str() {
        "not_found" | "finished" => Some(LIDER_FECHOU.into()),
        "blocked" => Some(LIDER_ESPERA.into()),
        // Só o motor do Dux: o agente ainda não avisou nenhum estado.
        "not_ready" => Some(NAO_PRONTO.into()),
        "invalid_params" | "cancelled" | "newer" => Some(e.to_string()),
        _ => None,
    }
}

#[cfg(test)]
pub(crate) mod teste {
    use std::path::Path;

    use serde_json::{Value, json};

    use super::Nucleo;

    /// O hc falso com esse roteiro. O arquivo `parado` na pasta quer dizer core parado.
    pub fn falso(pasta: &Path, mut roteiro: Value) -> Nucleo {
        roteiro["registro"] = json!(pasta.join("registro"));
        roteiro["parado"] = json!(pasta.join("parado"));
        let script = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/falso_hc.py");
        Nucleo::novo("python", vec![script.into(), roteiro.to_string()])
    }

    include!("../../tests/comum/registro.rs");

    /// Os comandos e os pedidos que o falso recebeu.
    pub fn registro(pasta: &Path) -> Vec<String> {
        let linhas = ler_registro(&pasta.join("registro"));
        // Um enter cairia na pergunta seguinte.
        let enter = |l: &String| l.starts_with("terminal.keys") && l.contains("enter");
        assert!(!linhas.iter().any(enter), "{linhas:?}");
        linhas
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::teste::{falso, registro};
    use super::*;
    use crate::dados::teste::Pasta;

    const PERGUNTA: &str =
        "────\n  Ask  Site   Submit\n\nPosso publicar?\n\n❯ 1. Sim\n  2. Não\n\nEsc to cancel";
    const SEGUNDA: &str =
        "────\n  Ask  Site   Submit\n\nPosso publicar?\n\n  1. Sim\n❯ 2. Não\n\nEsc to cancel";
    const OUTRA: &str =
        "────\n  Ask  Site   Submit\n\nPosso apagar tudo?\n\n❯ 1. Sim\n  2. Não\n\nEsc to cancel";
    const NADA: &str = "Publicado.";

    const MSG: &str = "answer: Posso publicar? (Sim · Não)";

    /// Um AskUserQuestion do Claude Code 2.1.356 com duas perguntas de mesmas opções: a primeira, a
    /// segunda e a revisão. São as telas do `terminal.read`: a linha `[hc] only its screen` é só do CLI.
    const REAIS: [&str; 3] = [
        include_str!("../../tests/fixtures/perguntas-1.txt"),
        include_str!("../../tests/fixtures/perguntas-2.txt"),
        include_str!("../../tests/fixtures/perguntas-3.txt"),
    ];

    /// Uma pergunta só, também de verdade: a tela, a pergunta e as opções. Na última, com 64 colunas, a
    /// opção 2 quebra e a descrição dela vem na mesma coluna.
    const SOZINHAS: [(&str, &str, [&str; 2]); 3] = [
        (
            include_str!("../../tests/fixtures/pergunta-curta.txt"),
            "Posso publicar a versão nova?",
            ["Sim", "Não"],
        ),
        (
            include_str!("../../tests/fixtures/pergunta-larga.txt"),
            "A Padaria Ção pediu desconto de 1,5% no plano anual e também quer trocar a cor do botão de compra, o que muda a página inicial, a página de preços e o rodapé, além de exigir uma nova revisão do contrato antes da publicação de sexta-feira. Posso seguir com as duas mudanças juntas nesta mesma versão?",
            [
                "Sim, as duas juntas (Recomendado)",
                "Só o desconto agora, a cor do botão fica para a próxima versão",
            ],
        ),
        (
            include_str!("../../tests/fixtures/pergunta-estreita.txt"),
            "A Padaria Ção pediu desconto de 1,5% no plano anual e também quer trocar a cor do botão de compra. Posso seguir com as duas mudanças juntas nesta mesma versão?",
            [
                "Sim, as duas juntas (Recomendado)",
                "Só o desconto agora, a cor do botão fica para a próxima versão do site inteiro",
            ],
        ),
    ];

    /// O pedido do registro `esperando`.
    fn pedido() -> Pedido {
        Pedido {
            status_ms: Some(10),
            turn: 3,
            status_msg: Some(MSG.into()),
        }
    }

    /// O registro de um terminal parado numa pergunta, com os campos dados por cima.
    fn esperando(campos: Value) -> Value {
        let mut registro = json!({"address": "t1", "state": "live", "turn": 3, "status_ms": 10,
            "status": {"state": "blocked", "kind": "question", "msg": MSG}, "records": {}});
        let campos = campos.as_object().unwrap().clone();
        registro.as_object_mut().unwrap().extend(campos);
        registro
    }

    #[test]
    fn pergunta_da_mensagem() {
        let casos = [
            ("answer: Qual? (A (Recommended) · B)", "Qual?"),
            ("answer: Onde (na loja)? (A · B (x))", "Onde (na loja)?"),
            ("answer: Publicar (de novo)", "Publicar (de novo)"),
            ("Posso\n  publicar?", "Posso\n  publicar?"),
            // Sem o parêntese do fim, a mensagem está incompleta, e as opções ficam na pergunta.
            ("answer: Qual? (A · B", "Qual? (A · B"),
            ("answer: a) · b)", "a) · b)"),
            ("answer: (A · B)", ""),
            ("answer:", ""),
        ];
        for (msg, pergunta) in casos {
            let pedido = Pedido {
                status_msg: Some(msg.into()),
                ..pedido()
            };
            assert_eq!(pedido.partir().0, pergunta, "{msg}");
        }
    }

    /// Responde num terminal falso e devolve também as teclas que chegaram a ele.
    async fn responder(roteiro: Value, numero: usize, rotulo: &str) -> (Resposta, Vec<String>) {
        responder_a(&pedido(), roteiro, numero, rotulo).await
    }

    async fn responder_a(
        pedido: &Pedido,
        mut roteiro: Value,
        numero: usize,
        rotulo: &str,
    ) -> (Resposta, Vec<String>) {
        let pasta = Pasta::nova();
        if roteiro["registros"].is_null() {
            roteiro["registros"] = json!({"": esperando(json!({}))});
        }
        let ligacao = Ligacao::nova(falso(&pasta, roteiro));
        let resposta = ligacao.responder("t1", numero, rotulo, pedido).await;
        (resposta, teclas(&pasta))
    }

    fn teclas(pasta: &Pasta) -> Vec<String> {
        let linhas = registro(pasta);
        let pedidos = linhas
            .iter()
            .filter_map(|l| l.strip_prefix("terminal.keys "));
        pedidos
            .map(|p| {
                let p: Value = serde_json::from_str(p).unwrap();
                assert_eq!(p["terminal"], "t1");
                let teclas = p["keys"].as_array().unwrap().iter();
                teclas
                    .map(|t| t.as_str().unwrap())
                    .collect::<Vec<_>>()
                    .join("+")
            })
            .collect()
    }

    fn com_aviso(motivo: &str) -> Resposta {
        Resposta {
            enviado: true,
            incerto: false,
            motivo: Some(motivo.into()),
        }
    }

    fn enviado() -> Resposta {
        Resposta {
            enviado: true,
            incerto: false,
            motivo: None,
        }
    }

    #[tokio::test]
    async fn a_tecla_basta() {
        let telas = json!({"": PERGUNTA, "1": NADA});
        let (resposta, teclas) = responder(json!({"telas": telas}), 1, "Sim").await;
        assert_eq!((resposta, teclas), (enviado(), vec!["1".into()]));
    }

    /// O número confirmou e veio a pergunta seguinte da mesma lista: a primeira foi respondida.
    /// Antes do fim do prazo, a mesma pergunta na tela pode ser só atraso.
    #[tokio::test]
    async fn tela_atrasada() {
        for (depois, resposta) in [(NADA, enviado()), (OUTRA, com_aviso(MAIS_PERGUNTAS))] {
            let roteiro = json!({"telas": {"": PERGUNTA, "1": depois}, "atraso": 0.6});
            let fim = responder(roteiro, 1, "Sim").await;
            assert_eq!(fim, (resposta, vec!["1".into()]), "{depois}");
        }
    }

    /// O registro do hc fica igual nas três telas: só a comparação com a tela separa as perguntas.
    #[tokio::test]
    async fn perguntas_de_verdade() {
        let msg =
            "answer: Posso publicar a versão nova do site da Padaria Ção ainda hoje? (Sim · Não)";
        let pedido = Pedido {
            status_msg: Some(msg.into()),
            ..pedido()
        };
        let status = json!({"state": "blocked", "kind": "question", "msg": msg});
        let registro = esperando(json!({"status": status, "records": null}));
        let roteiro = |antes: &str, depois: &str| json!({"telas": {"": antes, "1": depois}, "registros": {"": registro}});
        let [primeira, segunda, revisao] = REAIS;
        for (depois, resposta) in [
            (NADA, enviado()),
            (segunda, com_aviso(MAIS_PERGUNTAS)),
            (revisao, com_aviso(MAIS_PERGUNTAS)),
        ] {
            let fim = responder_a(&pedido, roteiro(primeira, depois), 1, "Sim").await;
            assert_eq!(fim, (resposta, vec!["1".into()]), "{depois}");
        }
        for tela in [segunda, revisao] {
            for rotulo in ["Sim", "Submit answers"] {
                let (resposta, teclas) = responder_a(&pedido, roteiro(tela, NADA), 1, rotulo).await;
                assert!(!resposta.enviado && teclas.is_empty(), "{teclas:?} {tela}");
                assert_eq!(resposta.motivo.unwrap(), dialogo::OUTRA_PERGUNTA);
            }
        }
    }

    #[tokio::test]
    async fn pergunta_sozinha_de_verdade() {
        for (tela, pergunta, opcoes) in SOZINHAS {
            let msg = format!("answer: {pergunta} ({})", opcoes.join(" · "));
            let pedido = Pedido {
                status_msg: Some(msg.clone()),
                ..pedido()
            };
            let status = json!({"state": "blocked", "kind": "question", "msg": msg});
            let registro = esperando(json!({"status": status, "records": null}));
            let roteiro =
                json!({"telas": {"": tela, "1": NADA, "2": NADA}, "registros": {"": registro}});
            for (numero, rotulo) in (1..).zip(opcoes) {
                let fim = responder_a(&pedido, roteiro.clone(), numero, rotulo).await;
                assert_eq!(fim, (enviado(), vec![numero.to_string()]), "{rotulo}");
            }
            for (numero, rotulo) in [
                (1, opcoes[1]),
                (2, opcoes[0]),
                // Está na tela, mas não no pedido: a opção de escrever, e o texto com a descrição, que
                // na tela não dá para separar.
                (3, "Type something else"),
                (1, "Sim publica agora"),
                (1, "Sim, as duas juntas"),
                (2, "Só o desconto agora, a cor do botão fica"),
                (2, "Só o desconto agora, a cor do botão fica para a próxima"),
                (
                    2,
                    "Só o desconto agora, a cor do botão fica para a próxima versão do site inteiro Aplica só o desconto de 1,5% agora; a cor do botão fica",
                ),
            ] {
                let (resposta, teclas) =
                    responder_a(&pedido, roteiro.clone(), numero, rotulo).await;
                assert!(
                    !resposta.enviado && teclas.is_empty(),
                    "{rotulo}: {teclas:?}"
                );
                assert_eq!(resposta.motivo.unwrap(), dialogo::OUTRA_PERGUNTA);
            }
        }
    }

    #[test]
    fn opcoes_da_mensagem() {
        let msg = "answer: Qual (hoje)? (A (x · y) · B, com C++ ·  D )";
        let pedido = Pedido {
            status_msg: Some(msg.into()),
            ..pedido()
        };
        for (numero, rotulo) in [(1, "A (x · y)"), (2, "B, com C++"), (3, "D")] {
            assert!(pedido.oferece(numero, rotulo), "{rotulo}");
        }
        for (numero, rotulo) in [(0, "D"), (4, "D"), (1, "A"), (2, "B, com C#"), (3, "")] {
            assert!(!pedido.oferece(numero, rotulo), "{rotulo}");
        }
    }

    /// O número só marcou a opção, ou nem isso: a pessoa termina no terminal.
    #[tokio::test]
    async fn pergunta_que_continua_aberta() {
        let com_relogio = |hora: &str, tela: &str| format!("{hora}\n\n{tela}");
        for depois in [PERGUNTA, SEGUNDA] {
            let telas =
                json!({"": com_relogio("10h01", PERGUNTA), "2": com_relogio("10h02", depois)});
            let fim = responder(json!({"telas": telas}), 2, "Não").await;
            assert_eq!(fim, (com_aviso(CONTINUA_ABERTA), vec!["2".into()]));
        }
    }

    /// Só um sinal separa as duas perguntas.
    #[tokio::test]
    async fn perguntas_quase_iguais() {
        for (a, b) in [
            ("Usar C++?", "Usar C#?"),
            ("Dar desconto de 1,5%?", "Dar desconto de 15%?"),
            ("Apagar pedidos > 30 dias?", "Apagar pedidos < 30 dias?"),
        ] {
            let msg = format!("answer: {a} (Sim · Não)");
            let pedido = Pedido {
                status_msg: Some(msg.clone()),
                ..pedido()
            };
            let status = json!({"state": "blocked", "kind": "question", "msg": msg});
            let registro = esperando(json!({"status": status}));
            let tela = |pergunta| PERGUNTA.replace("Posso publicar?", pergunta);
            let roteiro = |antes, depois| json!({"telas": {"": tela(antes), "1": tela(depois)}, "registros": {"": registro}});
            let (resposta, teclas) = responder_a(&pedido, roteiro(b, b), 1, "Sim").await;
            assert!(!resposta.enviado && teclas.is_empty(), "{b}: {teclas:?}");
            assert_eq!(resposta.motivo.unwrap(), dialogo::OUTRA_PERGUNTA);
            let fim = responder_a(&pedido, roteiro(a, b), 1, "Sim").await;
            assert_eq!(fim, (com_aviso(MAIS_PERGUNTAS), vec!["1".into()]), "{b}");
        }
    }

    /// As opções são as mesmas, mas a pergunta em cima delas não é a que a pessoa viu.
    #[tokio::test]
    async fn pergunta_da_tela_tem_de_ser_a_do_pedido() {
        let permissao =
            "────\n Bash command\n\nDo you want to proceed?\n❯ 1. Sim\n  2. Não\n\nEsc to cancel";
        let citada =
            "────\nPosso publicar?\n\nPosso apagar tudo?\n\n❯ 1. Sim\n  2. Não\n\nEsc to cancel";
        let com_aviso = PERGUNTA.replace("Posso", "Vou apagar o banco.\n\nPosso");
        for tela in [OUTRA, permissao, citada, &com_aviso] {
            let roteiro = json!({"telas": {"": tela, "1": NADA}});
            let (resposta, teclas) = responder(roteiro, 1, "Sim").await;
            assert!(teclas.is_empty(), "{tela}: {teclas:?}");
            assert!(!resposta.enviado, "{tela}");
            let motivo = resposta.motivo.unwrap();
            assert!(motivo.contains("não é mais esta"), "{motivo}");
        }
    }

    /// A conexão cai no meio: outra conexão não termina o serviço. Se cai logo antes da tecla, só se
    /// descobre ao mandá-la, e não dá para dizer que ela não foi.
    #[tokio::test]
    async fn conexao_que_cai_no_meio() {
        for (cai, mudo, esperado, enviado, incerto) in [
            ("terminal.read", "", vec![], false, false),
            ("terminal.get", "", vec![], false, true),
            ("terminal.keys", "terminal.keys", vec!["2"], false, true),
            // O hc confirmou a tecla antes de cair: só faltou olhar a tela.
            ("terminal.keys", "", vec!["2"], true, false),
        ] {
            let pasta = Pasta::nova();
            let roteiro = json!({"telas": {"": PERGUNTA, "2": SEGUNDA},
                "registros": {"": esperando(json!({}))}, "fim_apos": cai, "mudo": mudo});
            let ligacao = Ligacao::nova(falso(&pasta, roteiro));
            let resposta = ligacao.responder("t1", 2, "Não", &pedido()).await;
            let fim = (resposta.enviado, resposta.incerto);
            assert_eq!(fim, (enviado, incerto), "{cai} {mudo}");
            assert!(resposta.motivo.is_some(), "{cai}");
            assert_eq!(teclas(&pasta), esperado, "{cai}");
            let conexoes = registro(&pasta).iter().filter(|l| *l == "connect").count();
            assert_eq!(conexoes, 1, "{cai}");
        }
    }

    /// O hc recebeu a tecla e não respondeu até o fim do prazo.
    #[tokio::test]
    async fn tecla_sem_resposta_e_incerta() {
        let pasta = Pasta::nova();
        let roteiro = json!({"telas": {"": PERGUNTA}, "mudo": "terminal.keys",
            "registros": {"": esperando(json!({}))}});
        let ligacao = Ligacao::nova(falso(&pasta, roteiro));
        let passar_o_prazo = async {
            while teclas(&pasta).is_empty() {
                sleep(PASSO).await;
            }
            tokio::time::pause();
            tokio::time::advance(PRAZO_TECLA).await;
        };
        let pedido = pedido();
        let (resposta, ()) =
            tokio::join!(ligacao.responder("t1", 1, "Sim", &pedido), passar_o_prazo);
        assert_eq!((resposta.enviado, resposta.incerto), (false, true));
        assert!(resposta.motivo.unwrap().contains("não respondeu"));
        assert_eq!(teclas(&pasta), ["1"]);
    }

    /// Os nomes que a tela lê.
    #[test]
    fn resposta_para_a_tela() {
        let valor = serde_json::to_value(com_aviso("a")).unwrap();
        assert_eq!(
            valor,
            json!({"enviado": true, "incerto": false, "motivo": "a"})
        );
    }

    #[tokio::test]
    async fn nao_manda_nada() {
        let multipla = "────\nPosso publicar?\n\n❯ 1. [ ] Sim\n  2. [ ] Não\n\nEnter to select · Esc to cancel";
        let casos = [
            (OUTRA, 1, "Publicar"),
            (PERGUNTA, 2, "Sim"),
            (PERGUNTA, 3, "Sim"),
            (NADA, 1, "Sim"),
            (multipla, 1, "Sim"),
        ];
        for (tela, numero, rotulo) in casos {
            let roteiro = json!({"telas": {"": tela}});
            let (resposta, teclas) = responder(roteiro, numero, rotulo).await;
            assert!(!resposta.enviado && !resposta.incerto, "{tela}");
            assert!(resposta.motivo.is_some(), "{tela}");
            assert!(teclas.is_empty(), "{tela}: {teclas:?}");
        }
    }

    #[tokio::test]
    async fn so_responde_perguntas() {
        let status = |kind: Value, msg: &str| json!({"status": {"state": "blocked", "kind": kind, "msg": msg}});
        let outro = |campo: &str, valor: Value| json!({campo: valor});
        let filho = json!({"a": {"state": "blocked", "kind": "permission", "msg": "Bash"}});
        let casos = [
            (status(json!("permission"), MSG), "Permissão"),
            (status(json!("auth"), MSG), "Login"),
            (status(Value::Null, "Posso publicar?"), "Permissão"),
            (status(json!("plan"), MSG), "no terminal"),
            (status(json!(7), MSG), "no terminal"),
            (outro("address", json!("t2")), "outro terminal"),
            (outro("address", Value::Null), "outro terminal"),
            // A pergunta é a que aparece, mas um agente filho pede permissão ao mesmo tempo.
            (outro("records", filho), "Permissão"),
            (outro("status", Value::Null), "não espera"),
            (
                outro("status", json!({"state": "working", "msg": MSG})),
                "não espera",
            ),
            (
                outro("status", json!({"state": "error", "msg": MSG})),
                "não espera",
            ),
            (outro("state", json!("finished")), "não espera"),
            (outro("status_ms", json!(11)), "mudou"),
            (outro("status_ms", Value::Null), "mudou"),
            (outro("turn", json!(4)), "mudou"),
            (
                status(json!("question"), "answer: Posso apagar? (Sim · Não)"),
                "mudou",
            ),
        ];
        for (campos, motivo) in casos {
            let roteiro = json!({"telas": {"": PERGUNTA, "1": NADA},
                "registros": {"": esperando(campos.clone())}});
            let (resposta, teclas) = responder(roteiro, 1, "Sim").await;
            assert!(teclas.is_empty(), "{campos}: {teclas:?}");
            assert!(!resposta.enviado && !resposta.incerto, "{campos}");
            assert!(resposta.motivo.unwrap().contains(motivo), "{campos}");
        }
    }

    #[tokio::test]
    async fn pergunta_sem_tipo() {
        let registro = esperando(json!({"status": {"state": "blocked", "msg": MSG}}));
        let roteiro = json!({"telas": {"": PERGUNTA, "1": NADA}, "registros": {"": registro}});
        let (resposta, teclas) = responder(roteiro, 1, "Sim").await;
        assert_eq!((resposta, teclas), (enviado(), vec!["1".into()]));
    }

    /// O estado é o último conferido antes da tecla, e depois dela só se lê a tela.
    #[tokio::test]
    async fn ordem_dos_pedidos() {
        let pasta = Pasta::nova();
        let roteiro = json!({"telas": {"": PERGUNTA, "2": SEGUNDA},
            "registros": {"": esperando(json!({}))}});
        let ligacao = Ligacao::nova(falso(&pasta, roteiro));
        assert!(ligacao.responder("t1", 2, "Não", &pedido()).await.enviado);
        let linhas = registro(&pasta);
        let metodos = linhas.iter().map(|l| l.split(' ').next().unwrap());
        let mut metodos: Vec<_> = metodos.skip(2).collect();
        metodos.dedup();
        let ordem = [
            "terminal.read",
            "terminal.get",
            "terminal.keys",
            "terminal.read",
        ];
        assert_eq!(metodos, ordem);
    }

    #[tokio::test]
    async fn terminal_que_recusa_a_tecla() {
        let erro = json!({"code": -32000, "message": "acabou", "data": {"kind": "finished"}});
        let roteiro =
            json!({"telas": {"": PERGUNTA}, "respostas": {"terminal.keys": {"error": erro}}});
        let (resposta, _) = responder(roteiro, 1, "Sim").await;
        assert!(!resposta.enviado && !resposta.incerto);
        assert!(resposta.motivo.unwrap().contains("acabou"));
    }

    #[tokio::test]
    async fn uma_resposta_por_vez() {
        let pasta = Pasta::nova();
        // O pedido seguinte tem as mesmas opções: o segundo clique o aprovaria.
        let roteiro = json!({"telas": {"": PERGUNTA, "1": OUTRA}, "atraso": 0.3,
            "registros": {"": esperando(json!({}))}});
        let ligacao = Ligacao::nova(falso(&pasta, roteiro));
        let pedido = pedido();
        let clique = || ligacao.responder("t1", 1, "Sim", &pedido);
        let (a, b, c) = tokio::join!(clique(), clique(), clique());
        assert!(a.enviado && !b.enviado && !c.enviado, "{a:?} {b:?} {c:?}");
        assert_eq!(teclas(&pasta), ["1"]);
        // Depois da primeira, a vez volta, e quem recusa é a conferência: a tela já é de outra.
        let depois = clique().await;
        assert!(!depois.enviado);
        assert!(depois.motivo.unwrap().contains("não é mais esta"));
        assert_eq!(teclas(&pasta), ["1"]);
    }

    /// O registro de um líder vivo, com este status.
    fn lider(status: Value) -> Value {
        json!({"address": "t1", "state": "live", "created_ms": 5, "status": status, "records": {}})
    }

    fn estado(nome: &str) -> Value {
        lider(json!({"state": nome}))
    }

    fn foi() -> Value {
        json!({"result": {"started": true, "status": {"state": "working"}, "turn": 4}})
    }

    fn erro_rpc(kind: &str) -> Value {
        json!({"error": {"code": -32000, "message": "não deu", "data": {"kind": kind}}})
    }

    /// Manda "Oi" ao `t1` criado em 5, e devolve também os `terminal.send` que o hc recebeu.
    async fn mandar(roteiro: Value) -> (EstadoEnvio, Option<String>, Vec<Value>) {
        let pasta = Pasta::nova();
        let ligacao = Ligacao::nova(falso(&pasta, roteiro));
        let envio = ligacao.mandar("t1", Some(5), "Oi").await;
        assert!(envio.em > 1_700_000_000_000);
        (envio.estado, envio.motivo, envios(&pasta))
    }

    fn envios(pasta: &Pasta) -> Vec<Value> {
        let linhas = registro(pasta);
        let envios = linhas
            .iter()
            .filter_map(|l| l.strip_prefix("terminal.send "));
        envios.map(|e| serde_json::from_str(e).unwrap()).collect()
    }

    #[tokio::test]
    async fn manda_uma_vez_ao_lider_pronto() {
        let base = json!({"terminal": "t1", "text": "Oi"});
        for status in ["idle", "working", "done"] {
            let mut esperado = base.clone();
            // O hc só confere estes dois.
            if status != "done" {
                esperado["if"] = json!(status);
            }
            let roteiro = json!({"terminais": {"t1": estado(status)}, "envios": [foi()]});
            let fim = mandar(roteiro).await;
            let certo = (EstadoEnvio::Enviado, None, vec![esperado]);
            assert_eq!(fim, certo, "{status}");
        }
    }

    #[tokio::test]
    async fn lider_que_nao_pode_receber_nao_recebe() {
        const NAO_PRONTO: &str = "O líder não está pronto. Veja no terminal.";
        let mudar = |campo: &str, valor: Value| {
            let mut registro = estado("idle");
            registro[campo] = valor;
            registro
        };
        let filho = json!({"a": {"state": "blocked", "kind": "permission", "msg": "Bash"}});
        let casos = [
            (estado("blocked"), LIDER_ESPERA),
            // O pedido de permissão é de um filho dele, mas o diálogo é na mesma tela.
            (mudar("records", filho), LIDER_ESPERA),
            (
                estado("error"),
                "O líder parou com um erro. Veja no terminal.",
            ),
            (lider(Value::Null), NAO_PRONTO),
            (estado("starting"), NAO_PRONTO),
            (mudar("reason", json!("lost")), NAO_PRONTO),
            (mudar("created_ms", json!(6)), LIDER_FECHOU),
            (mudar("created_ms", Value::Null), LIDER_FECHOU),
            (mudar("state", json!("finished")), LIDER_FECHOU),
            (mudar("address", json!("t2")), LIDER_FECHOU),
        ];
        for (registro, motivo) in casos {
            let roteiro = json!({"terminais": {"t1": registro}, "envios": [foi()]});
            let fim = mandar(roteiro).await;
            let certo = (EstadoEnvio::Recusado, Some(motivo.into()), vec![]);
            assert_eq!(fim, certo, "{registro}");
        }
        let (estado, motivo, envios) = mandar(json!({"terminais": {}, "envios": [foi()]})).await;
        assert_eq!((estado, envios), (EstadoEnvio::Recusado, vec![]));
        assert_eq!(motivo.unwrap(), LIDER_FECHOU);
    }

    /// Mudou de estado entre a leitura e a digitação: confere de novo, e o que vale é o estado novo.
    #[tokio::test]
    async fn lider_que_muda_antes_de_o_hc_digitar() {
        let mudou = |depois: &str| {
            let mut envio = erro_rpc("status_mismatch");
            envio["depois"] = estado(depois);
            envio
        };
        let roteiro =
            |envios: Vec<Value>| json!({"terminais": {"t1": estado("idle")}, "envios": envios});
        let vistos = |envios: &[Value]| {
            let vistos = envios.iter().map(|e| e["if"].as_str().map(str::to_owned));
            vistos.collect::<Vec<_>>()
        };
        let (idle, working) = (Some("idle".to_owned()), Some("working".to_owned()));

        let fim = mandar(roteiro(vec![mudou("working"), mudou("done"), foi()])).await;
        assert_eq!((fim.0, fim.1), (EstadoEnvio::Enviado, None));
        assert_eq!(vistos(&fim.2), [idle.clone(), working, None]);

        // Abriu um diálogo: o texto não pode cair nele.
        let fim = mandar(roteiro(vec![mudou("blocked"), foi()])).await;
        assert_eq!(fim.1.as_deref(), Some(LIDER_ESPERA));
        assert_eq!((fim.0, fim.2.len()), (EstadoEnvio::Recusado, 1));

        let fim = mandar(roteiro(vec![mudou("idle")])).await;
        assert_eq!(
            (fim.0, vistos(&fim.2)),
            (EstadoEnvio::Recusado, vec![idle; 3])
        );
        assert!(fim.1.unwrap().contains("mudou"));
    }

    /// Só é recusa se o hc não chegou a digitar. No resto, tentar de novo poderia repetir o pedido.
    #[tokio::test]
    async fn erro_do_hc_ao_mandar() {
        for (kind, estado_do_envio, motivo) in [
            ("blocked", EstadoEnvio::Recusado, LIDER_ESPERA),
            ("not_ready", EstadoEnvio::Recusado, NAO_PRONTO),
            ("uncertain", EstadoEnvio::Incerto, ENVIO_INCERTO),
            ("finished", EstadoEnvio::Recusado, LIDER_FECHOU),
            ("not_found", EstadoEnvio::Recusado, LIDER_FECHOU),
            ("cancelled", EstadoEnvio::Recusado, "não deu"),
            ("invalid_params", EstadoEnvio::Recusado, "não deu"),
            ("unavailable", EstadoEnvio::Incerto, ENVIO_INCERTO),
            ("", EstadoEnvio::Incerto, ENVIO_INCERTO),
        ] {
            let roteiro = json!({"terminais": {"t1": estado("idle")}, "envios": [erro_rpc(kind)]});
            let (fim, dito, envios) = mandar(roteiro).await;
            assert_eq!((fim, envios.len()), (estado_do_envio, 1), "{kind}");
            assert!(dito.unwrap().contains(motivo), "{kind}");
        }
    }

    #[tokio::test]
    async fn conexao_que_cai_ao_mandar() {
        for (cai, fim, envios) in [
            ("terminal.get", EstadoEnvio::Recusado, 0),
            ("terminal.send", EstadoEnvio::Incerto, 1),
        ] {
            let roteiro = json!({"terminais": {"t1": estado("idle")}, "envios": [foi()],
                "fim_apos": cai, "mudo": cai});
            let (estado, motivo, mandados) = mandar(roteiro).await;
            assert_eq!((estado, mandados.len()), (fim, envios), "{cai}");
            assert!(motivo.is_some(), "{cai}");
        }
        let pasta = Pasta::nova();
        fs::write(pasta.join("parado"), "").unwrap();
        let ligacao = Ligacao::nova(falso(&pasta, json!({})));
        let envio = ligacao.mandar("t1", Some(5), "Oi").await;
        assert_eq!(envio.estado, EstadoEnvio::Recusado);
        assert!(envio.motivo.unwrap().contains("parado"));
        assert_eq!(registro(&pasta), ["server status"], "ligou o core");
    }

    /// O hc espera a pessoa terminar o que digita lá; a conexão dos comandos segue livre enquanto isso.
    #[tokio::test]
    async fn envio_sem_resposta_e_incerto_aos_90_s() {
        let pasta = Pasta::nova();
        let roteiro = json!({"terminais": {"t1": estado("idle")}, "envios": [foi()],
            "mudo": "terminal.send", "telas": {"": NADA}});
        let ligacao = Ligacao::nova(falso(&pasta, roteiro));
        let passar_o_prazo = async {
            let saiu = async {
                while envios(&pasta).is_empty() {
                    sleep(PASSO).await;
                }
            };
            timeout(PRAZO_TECLA, saiu).await.expect("não mandou");
            let comandos = ligacao.conexao().await.unwrap();
            assert_eq!(ligacao.ler_tela("t1", 1).await.unwrap(), NADA);
            tokio::time::pause();
            let antes = Instant::now();
            // Aos poucos: o relógio parado não anda sozinho com um processo aberto.
            tokio::time::advance(Duration::from_secs(80)).await;
            tokio::time::advance(Duration::from_secs(10)).await;
            (comandos, antes)
        };
        let mandar = async { (ligacao.mandar("t1", Some(5), "Oi").await, Instant::now()) };
        let ((envio, fim), (comandos, antes)) = tokio::join!(mandar, passar_o_prazo);
        assert_eq!(envio.estado, EstadoEnvio::Incerto);
        assert_eq!(envio.motivo.as_deref(), Some(ENVIO_INCERTO));
        assert!(fim - antes > Duration::from_secs(80), "desistiu antes");
        assert_eq!(envios(&pasta).len(), 1);
        assert!(!*comandos.fechada().borrow(), "derrubou a dos comandos");
    }

    #[tokio::test]
    async fn ler_tela_so_le() {
        let pasta = Pasta::nova();
        let ligacao = Ligacao::nova(falso(&pasta, json!({"telas": {"": NADA}})));
        for linhas in [0, 30, 900] {
            assert_eq!(ligacao.ler_tela("t1", linhas).await.unwrap(), NADA);
        }
        let ler = |n| format!(r#"terminal.read {{"lines": {n}, "terminal": "t1"}}"#);
        assert_eq!(
            registro(&pasta),
            [
                "server status".into(),
                "connect".into(),
                ler(1),
                ler(30),
                ler(200)
            ]
        );
    }

    #[tokio::test]
    async fn conexao_refeita_quando_cai() {
        let pasta = Pasta::nova();
        let roteiro = json!({"respostas": {"doc.get": {"result": 1}}, "fim_apos": "doc.get"});
        let ligacao = Ligacao::nova(falso(&pasta, roteiro));
        for _ in 0..2 {
            let valor = ligacao.chamar("doc.get", json!({}), PRAZO).await;
            assert_eq!(valor.unwrap(), 1);
            let mut fechada = ligacao.conexao().await.unwrap().fechada();
            let _ = timeout(PRAZO, fechada.wait_for(|f| *f)).await.unwrap();
        }
        let conexoes = registro(&pasta).iter().filter(|l| *l == "connect").count();
        assert_eq!(conexoes, 2);
    }

    #[tokio::test]
    async fn sem_resposta_troca_a_conexao() {
        let pasta = Pasta::nova();
        let ligacao = Ligacao::nova(falso(&pasta, json!({})));
        for _ in 0..2 {
            let fim = ligacao.chamar("doc.get", json!({}), PASSO).await;
            assert!(matches!(fim, Err(ErroHc::Protocolo(_))), "{fim:?}");
        }
        let conexoes = registro(&pasta).iter().filter(|l| *l == "connect").count();
        assert_eq!(conexoes, 2);
    }

    /// A conexão velha esgota o prazo depois de trocada: a nova continua valendo.
    #[tokio::test]
    async fn prazo_da_conexao_velha_nao_solta_a_nova() {
        let pasta = Pasta::nova();
        let ligacao = Ligacao::nova(falso(&pasta, json!({})));
        let velha = ligacao.conexao().await.unwrap();
        *ligacao.atual.lock().await = None;
        let nova = ligacao.conexao().await.unwrap();
        let fim = ligacao.pedir(&velha, "doc.get", json!({}), PASSO).await;
        assert!(matches!(fim, Err(ErroHc::Protocolo(_))), "{fim:?}");
        assert!(ligacao.conexao().await.unwrap().mesma(&nova));
        assert!(
            *velha.fechada().borrow(),
            "o hc que não responde ficou aberto"
        );
    }

    #[tokio::test]
    async fn core_parado_fica_parado() {
        let pasta = Pasta::nova();
        fs::write(pasta.join("parado"), "").unwrap();
        let ligacao = Ligacao::nova(falso(&pasta, json!({"telas": {"": PERGUNTA}})));
        let erro = ligacao.ler_tela("t1", 30).await.unwrap_err().to_string();
        assert!(erro.starts_with("O Herdr core está parado."), "{erro}");
        let resposta = ligacao.responder("t1", 1, "Sim", &pedido()).await;
        assert_eq!((resposta.enviado, resposta.motivo), (false, Some(erro)));
        assert_eq!(registro(&pasta), ["server status", "server status"]);
        // Só quem pede para ligar o liga.
        ligacao.nucleo.conectar(true).await.unwrap();
        assert_eq!(registro(&pasta)[2..], ["connect"]);
        assert!(ligacao.ler_tela("t1", 30).await.is_ok());
    }

    /// Ligar o core num PC que acabou de abrir leva mais que os 10 s das outras.
    #[tokio::test]
    async fn so_a_conexao_que_liga_o_core_espera_60_s() {
        for (ligar, segundos, conecta) in [(false, 11, false), (true, 50, true), (true, 61, false)]
        {
            let pasta = Pasta::nova();
            let segura = pasta.join("segura");
            fs::write(&segura, "").unwrap();
            let nucleo = falso(&pasta, json!({"segura": segura}));
            let esperar = async {
                while registro(&pasta).last().is_none_or(|l| l != "connect") {
                    sleep(Duration::from_millis(20)).await;
                }
                tokio::time::pause();
                tokio::time::advance(Duration::from_secs(segundos)).await;
                tokio::time::resume();
                fs::remove_file(&segura).unwrap();
            };
            let (hc, ()) = tokio::join!(nucleo.conectar(ligar), esperar);
            assert_eq!(hc.is_ok(), conecta, "{ligar} {segundos}");
        }
    }

    #[tokio::test]
    async fn hc_ausente() {
        let nucleo = Nucleo {
            programa: "nao-existe-dux".into(),
            antes: Vec::new(),
            sem_core: false,
        };
        let fim = nucleo.conectar(false).await;
        assert!(matches!(fim, Err(ErroHc::NaoEncontrado)), "{:?}", fim.err());
    }
}
