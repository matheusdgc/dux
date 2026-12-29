//! Os líderes que voltam na conversa em que pararam. Quem os traz é o `herdr-retomar`, do Dux Herdr: aqui se
//! decide quando chamá-lo e o que dizer à tela.

use std::collections::HashSet;
use std::future::pending;
use std::path::Path;
use std::pin::pin;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::sync::{Notify, watch};
use tokio::time::{Instant, sleep, timeout};

use crate::dados::agora_ms;
use crate::dados::scripts::{ErroScript, nao_abriu};
use crate::hc::conexao::ErroHc;
use crate::hc::ligacao::{Ligacao, NAO_VAZIO};
use crate::hc::terminais::Terminal;
use crate::processo::solto;

/// Num núcleo ligado há mais que isto, o script não faz nada.
const NOVO: Duration = Duration::from_secs(10 * 60);
/// Quanto os líderes levam para voltar, desde o início do núcleo.
const VOLTAM: Duration = Duration::from_secs(3 * 60);
/// Um script que acaba antes disto não trouxe ninguém: outro já tinha chamado, ou não havia líder.
const RAPIDO: Duration = Duration::from_secs(10);
/// O agente do último líder ainda abre depois que o script acaba.
const ABRINDO: Duration = Duration::from_secs(30);
const DEMORA: Duration = Duration::from_secs(5 * 60);
/// Entre uma pergunta e outra pela idade do núcleo, quando ele não a diz.
const REPERGUNTAR: Duration = Duration::from_secs(5);
/// Quantas vezes se pergunta de novo.
const VEZES: u32 = 12;
/// Quanto um líder só tem para aparecer.
const APARECER: Duration = Duration::from_secs(2 * 60);

const DEMORANDO: &str = "O Herdr está demorando para trazer os líderes.";
const NAO_VOLTOU: &str = "O líder não voltou. Abra o terminal para ver o que houve.";
const JA_VOLTANDO: &str = "Este líder já está voltando.";
pub const ESPERE: &str = "Espere os líderes voltarem.";

/// O `dux://volta`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Volta {
    /// O script do Dux está trazendo os líderes.
    pub rodando: bool,
    /// Até quando um líder sem agente ainda pode estar voltando, mesmo com o script parado.
    pub ate_ms: u64,
    /// Por que não deu para trazê-los.
    pub erro: Option<String>,
    /// Quando o núcleo começou, se já se sabe.
    pub nucleo_ms: Option<u64>,
}

impl Volta {
    /// Se um líder sem agente ainda pode estar voltando.
    pub fn voltando(&self) -> bool {
        // Mais longe que isso, o relógio do PC foi corrigido para trás.
        let falta = self.ate_ms.saturating_sub(agora_ms());
        self.rodando || (falta > 0 && falta <= ms(VOLTAM))
    }

    fn parada(nucleo_ms: Option<u64>, ate_ms: u64, erro: Option<String>) -> Volta {
        Volta {
            rodando: false,
            ate_ms,
            erro,
            nucleo_ms,
        }
    }
}

/// Quem um script do Dux ainda traz. Só acaba com o processo: até lá ele pode digitar, mesmo que ninguém mais espere
/// por ele.
#[derive(Default)]
pub struct Trazendo(Arc<Mutex<HashSet<String>>>);

/// No lugar do endereço, a chamada que traz todos.
pub const TODOS: &str = "";

impl Trazendo {
    pub fn marcar(&self, quem: &str) -> Option<Marca> {
        let livre = self.0.lock().unwrap().insert(quem.to_owned());
        livre.then(|| Marca {
            de: self.0.clone(),
            quem: quem.to_owned(),
        })
    }

    pub fn todos(&self) -> bool {
        self.0.lock().unwrap().contains(TODOS)
    }
}

pub struct Marca {
    de: Arc<Mutex<HashSet<String>>>,
    quem: String,
}

impl Drop for Marca {
    fn drop(&mut self) {
        self.de.lock().unwrap().remove(&self.quem);
    }
}

fn ms(tempo: Duration) -> u64 {
    tempo.as_millis() as u64
}

/// Roda o `herdr-retomar`. Quem deixa de esperar não o para: ele só tenta uma vez por início do núcleo, e
/// interrompido deixaria líderes pela metade. Por isso também a saída nula: um cano morreria com o Dux.
pub async fn rodar(script: &Path, args: &[&str]) -> Result<(), ErroScript> {
    if !script.is_file() {
        return Err(ErroScript::NaoEncontrado);
    }
    let mut python = solto("python");
    python.arg(script).args(args);
    python.stdin(Stdio::null()).stdout(Stdio::null());
    let fim = python.stderr(Stdio::null()).status().await;
    let fim = fim.map_err(nao_abriu)?;
    fim.success().then_some(()).ok_or(ErroScript::Saida {
        codigo: fim.code().unwrap_or(-1),
        stderr: String::new(),
    })
}

/// A cada conexão com um núcleo ligado há pouco, traz os líderes de volta, para sempre e uma chamada por vez.
/// `idade` é a do núcleo, e `rodar`, o script sem argumentos. Cada conexão publica `None`, "ainda não se sabe", e
/// algo depois, a não ser que a conexão caia antes: aí é a próxima que publica.
pub async fn seguir<Idade, Script>(
    conectou: &Notify,
    conectado: impl Fn() -> bool,
    idade: impl Fn() -> Idade,
    rodar: impl Fn() -> Script,
    publicar: impl Fn(Option<Volta>),
) where
    Idade: Future<Output = Result<Duration, ErroHc>>,
    Script: Future<Output = Result<(), ErroScript>>,
{
    // Quando a última chamada começou, e como acabou.
    let mut ultima: Option<(u64, Volta)> = None;
    loop {
        conectou.notified().await;
        // Pode ser outro núcleo: o que se disse do anterior não vale para os terminais deste.
        publicar(None);
        let mut vezes = 0;
        let idade = loop {
            let erro = match idade().await {
                Ok(idade) => break Some(idade),
                Err(e) => e.to_string(),
            };
            if vezes == VEZES {
                publicar(Some(Volta::parada(None, 0, Some(erro))));
                break None;
            }
            vezes += 1;
            sleep(REPERGUNTAR).await;
            // A próxima conexão pergunta por si.
            if !conectado() {
                break None;
            }
        };
        let Some(idade) = idade else { continue };
        let inicio = agora_ms().saturating_sub(ms(idade));
        let parada = |ate_ms, erro| Volta::parada(Some(inicio), ate_ms, erro);
        let deste = ultima.as_ref().filter(|(quando, _)| inicio <= *quando);
        let deste = deste.map(|(_, volta)| volta.clone());
        // Depois de uma que deu certo, outra para o mesmo núcleo não faria nada.
        if idade >= NOVO || deste.as_ref().is_some_and(|v| v.erro.is_none()) {
            publicar(Some(deste.unwrap_or(parada(0, None))));
            continue;
        }
        let (agora, comeco) = (agora_ms(), Instant::now());
        publicar(Some(Volta {
            rodando: true,
            ate_ms: agora + ms(VOLTAM),
            erro: None,
            nucleo_ms: Some(inicio),
        }));
        let mut script = pin!(rodar());
        let fim = match timeout(DEMORA, &mut script).await {
            Ok(fim) => fim,
            Err(_) => {
                publicar(Some(parada(0, Some(DEMORANDO.into()))));
                script.await
            }
        };
        let abrindo = agora_ms() + ms(ABRINDO);
        // Outro pode ter chamado o script antes, e num PC lento o do Dux leva mais que `RAPIDO` só para saber disso.
        let trouxe = parada(abrindo.max(inicio + ms(VOLTAM)), None);
        let volta = match fim {
            // A segunda para o mesmo núcleo não traz quem a primeira não trouxe: a falha dela continua valendo.
            Ok(()) if comeco.elapsed() < RAPIDO => deste.unwrap_or(trouxe),
            Ok(()) => trouxe,
            // Este rodou, e já pode ter digitado em alguns.
            Err(e @ ErroScript::Saida { .. }) => parada(abrindo, Some(e.to_string())),
            Err(e) => parada(0, Some(e.to_string())),
        };
        ultima = Some((agora, volta.clone()));
        publicar(Some(volta));
    }
}

/// Traz de volta um líder só, a partir de um clique da pessoa. `Ok` só com o agente dele na `lista`: o script
/// não diz se deu certo. `pode` recusa sem a conexão ou com todos voltando: seriam dois comandos no mesmo terminal.
/// `terminal` é o endereço, não o nome.
pub async fn retomar(
    ligacao: &Ligacao,
    trazendo: &Trazendo,
    pode: impl Fn() -> Result<(), String>,
    mut lista: watch::Receiver<Vec<Terminal>>,
    script: &Path,
    terminal: &str,
    created_ms: Option<u64>,
) -> Result<(), String> {
    let marca = Arc::new(trazendo.marcar(terminal).ok_or(JA_VOLTANDO)?);
    pode()?;
    ligacao.conferir_vazio(terminal, created_ms).await?;
    // O núcleo pode ter reiniciado nesse meio-tempo.
    pode()?;
    let com_agente = |lista: &Vec<Terminal>| {
        let mut dele = lista.iter().filter(|t| t.address == terminal);
        dele.any(|t| t.created_ms == created_ms && t.status.is_some())
    };
    // Atrasada, a lista daria por voltado quem já saiu.
    if com_agente(&lista.borrow()) {
        return Err(NAO_VAZIO.into());
    }
    let voltou = async {
        _ = lista.wait_for(com_agente).await;
    };
    // A marca fica com os dois: o script passa do prazo daqui, e o agente ainda abre depois do script.
    let (script, quem, do_script) = (script.to_owned(), terminal.to_owned(), marca.clone());
    let chamada = tokio::spawn(async move {
        let _marca = do_script;
        rodar(&script, &["agora", &quem]).await
    });
    let falhou = async {
        match chamada.await {
            Ok(Err(e)) => e.to_string(),
            _ => pending().await,
        }
    };
    tokio::select! {
        () = voltou => Ok(()),
        motivo = falhou => Err(motivo),
        () = sleep(APARECER) => Err(NAO_VOLTOU.into()),
    }
}

#[cfg(test)]
pub(crate) mod teste {
    use std::fs;
    use std::path::{Path, PathBuf};

    use serde_json::Value;

    /// Uma cópia do `herdr-retomar` falso na pasta.
    pub fn falso(pasta: &Path) -> PathBuf {
        let script = pasta.join("retomar.py");
        fs::write(&script, include_str!("../tests/falso_retomar.py")).unwrap();
        script
    }

    /// Manda o falso `falhar` ou `esperar`; com `None`, ele acaba.
    pub fn mandar(pasta: &Path, ordem: Option<&str>) {
        let arquivo = pasta.join("retomar.py.ordem");
        match ordem {
            Some(ordem) => fs::write(arquivo, ordem).unwrap(),
            None => fs::remove_file(arquivo).unwrap(),
        }
    }

    /// Os argumentos de cada chamada, e quantas acabaram.
    pub fn chamadas(pasta: &Path) -> (Vec<Value>, usize) {
        let texto = fs::read_to_string(pasta.join("retomar.py.chamadas")).unwrap_or_default();
        let (fins, chamadas): (Vec<_>, Vec<_>) = texto.lines().partition(|l| *l == "fim");
        let chamadas = chamadas.iter().map(|l| serde_json::from_str(l).unwrap());
        (chamadas.collect(), fins.len())
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use serde_json::{Value, json};

    use super::teste::{chamadas, falso, mandar};
    use super::*;
    use crate::dados::teste::{Pasta, terminal};
    use crate::hc::ligacao::Pedido;
    use crate::hc::ligacao::teste::{falso as hc_falso, registro};

    const MINUTO: Duration = Duration::from_secs(60);

    fn saiu_com_erro() -> ErroScript {
        ErroScript::Saida {
            codigo: 1,
            stderr: String::new(),
        }
    }

    /// O que `seguir` publica com um núcleo desta idade e um script que leva estes segundos, depois do `null` de toda
    /// conexão: quando, em segundos do relógio parado, `rodando`, daqui a quantos segundos vence o `ate_ms`, e o erro.
    async fn publica(
        idade: Duration,
        segundos: u64,
        fim: fn() -> Result<(), ErroScript>,
    ) -> Vec<(u64, bool, Option<i64>, Option<String>)> {
        let (inicio, vistos) = (Instant::now(), RefCell::new(Vec::new()));
        let nulos = Cell::new(0);
        let publicar = |v: Option<Volta>| {
            let Some(v) = v else {
                assert!(vistos.borrow().is_empty(), "o null não veio antes");
                return nulos.set(nulos.get() + 1);
            };
            // O relógio da hora não para com o do teste, mas o teste dura menos de um segundo.
            let falta = (v.ate_ms as f64 - agora_ms() as f64) / 1000.0;
            let falta = (v.ate_ms > 0).then_some(falta.round() as i64);
            let quando = inicio.elapsed().as_secs();
            vistos.borrow_mut().push((quando, v.rodando, falta, v.erro));
        };
        let script = || async {
            sleep(Duration::from_secs(segundos)).await;
            fim()
        };
        let conectou = Notify::new();
        conectou.notify_one();
        let idade = || async { Ok(idade) };
        let seguir = seguir(&conectou, || true, idade, script, publicar);
        assert!(timeout(60 * MINUTO, seguir).await.is_err(), "parou");
        assert_eq!(nulos.get(), 1);
        vistos.into_inner()
    }

    #[tokio::test(start_paused = true)]
    async fn as_quatro_saidas() {
        let comeca = (0, true, Some(180), None);
        let ok = || Ok(());
        // Outro já tinha chamado, ou não havia ninguém.
        for segundos in [0, 9] {
            let fim = (segundos, false, Some(120), None);
            let visto = publica(MINUTO, segundos, ok).await;
            assert_eq!(visto, [comeca.clone(), fim]);
        }
        // Num PC lento, isso também leva mais de 10 s: os 3 minutos do núcleo valem do mesmo jeito.
        for segundos in [10, 90, 299] {
            let fim = (segundos, false, Some(120), None);
            let visto = publica(MINUTO, segundos, ok).await;
            assert_eq!(visto, [comeca.clone(), fim]);
        }
        // O que rodou e falhou pode ter digitado em alguns, e o agente deles ainda abre.
        for (segundos, falta, falhou) in [
            (0, None, (|| Err(ErroScript::NaoEncontrado)) as fn() -> _),
            (20, Some(30), || Err(saiu_com_erro())),
        ] {
            let motivo = falhou().unwrap_err().to_string();
            let fim = (segundos, false, falta, Some(motivo));
            let visto = publica(MINUTO, segundos, falhou).await;
            assert_eq!(visto, [comeca.clone(), fim]);
        }
        // Ele continua depois do aviso, e o fim dele ainda vale.
        let demorando = "O Herdr está demorando para trazer os líderes.".to_owned();
        let demora = (300, false, None, Some(demorando));
        let fim = (400, false, Some(120), None);
        assert_eq!(publica(MINUTO, 400, ok).await, [comeca, demora, fim]);
    }

    #[tokio::test(start_paused = true)]
    async fn um_nucleo_de_10_minutos_nao_chama() {
        // Os 3 minutos do núcleo já passaram, ou quase, e os agentes ainda abrem.
        for idade in [Duration::from_secs(155), NOVO - Duration::from_secs(1)] {
            for segundos in [5, 20] {
                let visto = publica(idade, segundos, || Ok(())).await;
                assert_eq!(visto[1..], [(segundos, false, Some(30), None)]);
            }
        }
        for idade in [NOVO, 11 * MINUTO] {
            let visto = publica(idade, 0, || panic!("chamou")).await;
            assert_eq!(visto, [(0, false, None, None)]);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn uma_chamada_por_vez_e_por_nucleo() {
        let conectou = Notify::new();
        let idade = Cell::new(Some(MINUTO));
        let falha = Cell::new(false);
        let (rodando, quantas) = (Cell::new(false), Cell::new(0));
        let publicados = RefCell::new(Vec::new());
        let ler_idade = || async { idade.get().ok_or(ErroHc::Parado) };
        let script = || async {
            assert!(!rodando.replace(true), "duas ao mesmo tempo");
            quantas.set(quantas.get() + 1);
            sleep(MINUTO).await;
            rodando.set(false);
            match falha.get() {
                true => Err(saiu_com_erro()),
                false => Ok(()),
            }
        };
        let conectar = async || {
            conectou.notify_one();
            sleep(Duration::from_secs(1)).await;
        };
        let passos = async {
            conectar().await;
            assert!(rodando.get());
            conectar().await;
            sleep(2 * MINUTO).await;
            conectar().await;
            assert_eq!(quantas.get(), 1, "chamou de novo para o mesmo núcleo");

            // Este começou depois da chamada, e a conexão com ele veio com o script anterior rodando.
            std::thread::sleep(Duration::from_millis(20));
            idade.set(Some(Duration::ZERO));
            conectar().await;
            std::thread::sleep(Duration::from_millis(20));
            conectar().await;
            assert_eq!(quantas.get(), 2);
            sleep(MINUTO).await;
            assert_eq!(quantas.get(), 3);

            // O que falhou pode ser tentado na próxima conexão.
            falha.set(true);
            sleep(2 * MINUTO).await;
            idade.set(Some(MINUTO));
            falha.set(false);
            conectar().await;
            assert_eq!(quantas.get(), 4);
            sleep(2 * MINUTO).await;
            idade.set(None);
            conectar().await;
            sleep(MINUTO).await;
            let publicados = || publicados.borrow().clone();
            let [.., como_acabou, None, sem_idade] = &publicados()[..] else {
                panic!("{:?}", publicados());
            };
            let motivo = Some(ErroHc::Parado.to_string());
            assert_eq!(sem_idade, &Some(Volta::parada(None, 0, motivo)));
            // O mesmo núcleo, de novo: o que se sabia dele volta para a tela, sem outra chamada.
            idade.set(Some(MINUTO));
            conectar().await;
            assert_eq!(quantas.get(), 4);
            assert!(como_acabou.as_ref().unwrap().erro.is_none());
            assert_eq!(publicados().last(), Some(como_acabou));
            idade.set(Some(NOVO));
            conectar().await;
            assert!(matches!(publicados()[..], [.., None, Some(_)]));
        };
        let publicar = |v| publicados.borrow_mut().push(v);
        tokio::select! {
            _ = seguir(&conectou, || true, ler_idade, script, publicar) => panic!("parou"),
            () = passos => {}
        }
    }

    /// A segunda chamada para o mesmo núcleo acaba na hora, sem trazer ninguém: não desfaz a falha da primeira.
    #[tokio::test(start_paused = true)]
    async fn uma_falha_fica_ate_o_script_trazer_alguem() {
        let conectou = Notify::new();
        let idade = Cell::new(MINUTO);
        let (leva, falha) = (Cell::new(20), Cell::new(true));
        let publicados = RefCell::new(Vec::new());
        let script = || async {
            sleep(Duration::from_secs(leva.get())).await;
            match falha.get() {
                true => Err(saiu_com_erro()),
                false => Ok(()),
            }
        };
        let passos = async {
            let erro = async || {
                conectou.notify_one();
                sleep(MINUTO).await;
                let ultimo: Option<Volta> = publicados.borrow_mut().pop().unwrap();
                let ultimo = ultimo.unwrap();
                assert!(!ultimo.rodando);
                ultimo.erro
            };
            let motivo = Some(saiu_com_erro().to_string());
            assert_eq!(erro().await, motivo);
            falha.set(false);
            leva.set(0);
            assert_eq!(erro().await, motivo);
            assert_eq!(erro().await, motivo);
            idade.set(NOVO);
            assert_eq!(erro().await, motivo);
            idade.set(MINUTO);
            leva.set(20);
            assert_eq!(erro().await, None);

            // Noutro núcleo ela não vale.
            falha.set(true);
            std::thread::sleep(Duration::from_millis(20));
            idade.set(Duration::ZERO);
            assert_eq!(erro().await, motivo);
            falha.set(false);
            leva.set(0);
            std::thread::sleep(Duration::from_millis(20));
            assert_eq!(erro().await, None);
        };
        let publicar = |v| publicados.borrow_mut().push(v);
        let idade = || async { Ok(idade.get()) };
        tokio::select! {
            _ = seguir(&conectou, || true, idade, script, publicar) => panic!("parou"),
            () = passos => {}
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_idade_que_falha_e_pedida_de_novo() {
        let parado = Some((false, Some(ErroHc::Parado.to_string())));
        let trouxe = [None, Some((true, None)), Some((false, None))];
        let um_minuto: Vec<_> = (0..=60).step_by(5).collect();
        for (falhas, cai, perguntou, publicou) in [
            (2, u64::MAX, vec![0, 5, 10], trouxe.to_vec()),
            (usize::MAX, u64::MAX, um_minuto, vec![None, parado]),
            (usize::MAX, 7, vec![0, 5], vec![None]),
        ] {
            let inicio = Instant::now();
            let segundos = || inicio.elapsed().as_secs();
            let (conectou, falhas, cai) = (Notify::new(), Cell::new(falhas), Cell::new(cai));
            let (perguntas, publicados) = (RefCell::new(vec![]), RefCell::new(vec![]));
            let idade = || async {
                perguntas.borrow_mut().push(segundos());
                match falhas.get() {
                    0 => Ok(MINUTO),
                    n => {
                        falhas.set(n - 1);
                        Err(ErroHc::Parado)
                    }
                }
            };
            let publicar = |v: Option<Volta>| {
                let v = v.map(|v| (v.rodando, v.erro));
                publicados.borrow_mut().push(v);
            };
            let passos = async {
                conectou.notify_one();
                sleep(10 * MINUTO).await;
                assert_eq!(perguntas.take(), perguntou);
                assert_eq!(publicados.take(), publicou);
                // A conexão seguinte começa de novo.
                falhas.set(0);
                cai.set(u64::MAX);
                conectou.notify_one();
                sleep(MINUTO).await;
                let publicados = publicados.take();
                assert_eq!(publicados[0], None);
                assert_eq!(publicados.last(), Some(&Some((false, None))));
            };
            let conectado = || segundos() < cai.get();
            let script = || async { Ok(()) };
            tokio::select! {
                _ = seguir(&conectou, conectado, idade, script, publicar) => panic!("parou"),
                () = passos => {}
            }
        }
    }

    #[tokio::test(start_paused = true)]
    async fn diz_quando_o_nucleo_comecou() {
        for (idade, quantas) in [(Some(MINUTO), 3), (Some(11 * MINUTO), 1), (None, 1)] {
            let publicados = RefCell::new(vec![]);
            let conectou = Notify::new();
            conectou.notify_one();
            let ler_idade = || async { idade.ok_or(ErroHc::Parado) };
            // Passa também pelo aviso dos 5 minutos.
            let script = || async {
                sleep(6 * MINUTO).await;
                Ok(())
            };
            let publicar = |v: Option<Volta>| publicados.borrow_mut().extend(v);
            let antes = agora_ms();
            let seguir = seguir(&conectou, || true, ler_idade, script, publicar);
            assert!(timeout(10 * MINUTO, seguir).await.is_err(), "parou");
            let comecou = idade.map(|i| antes - ms(i)..=agora_ms() - ms(i));
            let publicados = publicados.into_inner();
            assert_eq!(publicados.len(), quantas);
            for v in publicados {
                let certo = match (&comecou, v.nucleo_ms) {
                    (Some(comecou), Some(ms)) => comecou.contains(&ms),
                    (comecou, ms) => comecou.is_none() && ms.is_none(),
                };
                assert!(certo, "{comecou:?} {v:?}");
            }
        }
    }

    /// Com o relógio do PC corrigido para trás, o fim do prazo ficaria longe demais.
    #[test]
    fn um_prazo_longe_demais_nao_conta() {
        let agora = agora_ms();
        for (falta, conta) in [(-1, false), (60, true), (180, true), (240, false)] {
            let ate = agora.saturating_add_signed(falta * 1000);
            assert_eq!(Volta::parada(None, ate, None).voltando(), conta, "{falta}");
        }
    }

    /// Um Git Bash que voltou sem agente.
    const VAZIO: &str = "voce@pc MINGW64 ~/loja (main)\n$ \n\n";

    struct Banca {
        ligacao: Ligacao,
        trazendo: Trazendo,
        lista: watch::Sender<Vec<Terminal>>,
        pasta: Pasta,
    }

    impl Banca {
        /// O líder `t1`, com os campos dados por cima e esta tela.
        fn nova(campos: Value, tela: &str) -> Banca {
            let pasta = Pasta::nova();
            falso(&pasta);
            let mut registro = lider();
            let campos = campos.as_object().unwrap().clone();
            registro.as_object_mut().unwrap().extend(campos);
            let roteiro = json!({"terminais": {"t1": registro}, "telas": {"": tela}});
            Banca {
                ligacao: Ligacao::nova(hc_falso(&pasta, roteiro)),
                trazendo: Default::default(),
                lista: watch::Sender::new(vec![terminal(lider())]),
                pasta,
            }
        }

        async fn retomar(&self) -> Result<(), String> {
            self.retomar_se(|| Ok(())).await
        }

        async fn retomar_se(&self, pode: impl Fn() -> Result<(), String>) -> Result<(), String> {
            let script = self.pasta.join("retomar.py");
            let (ligacao, trazendo) = (&self.ligacao, &self.trazendo);
            let lista = self.lista.subscribe();
            retomar(ligacao, trazendo, pode, lista, &script, "t1", Some(5)).await
        }

        async fn responder(&self) -> Option<String> {
            let pedido = Pedido {
                status_ms: None,
                turn: 1,
                status_msg: None,
            };
            let resposta = self.ligacao.responder("t1", 1, "Sim", &pedido).await;
            resposta.motivo
        }

        async fn ate_acabar(&self) {
            let acabou = async {
                while chamadas(&self.pasta).1 == 0 {
                    sleep(Duration::from_millis(20)).await;
                }
            };
            timeout(MINUTO, acabou).await.expect("não acabou");
        }

        async fn ate_chamar(&self) {
            let chamou = async {
                while chamadas(&self.pasta).0.is_empty() {
                    sleep(Duration::from_millis(20)).await;
                }
            };
            timeout(MINUTO, chamou).await.expect("não chamou");
        }

        fn chega(&self, campos: Value) {
            let mut registro = lider();
            let campos = campos.as_object().unwrap().clone();
            registro.as_object_mut().unwrap().extend(campos);
            self.lista.send_replace(vec![terminal(registro)]);
        }
    }

    fn lider() -> Value {
        json!({"address": "t1", "state": "live", "name": "cto-loja", "created_ms": 5})
    }

    #[tokio::test]
    async fn so_retoma_num_terminal_vazio() {
        let pergunta =
            "────\nPosso publicar?\n\n❯ 1. Sim\n  2. Não\n\nEnter to select · Esc to cancel\n>";
        assert!(crate::hc::dialogo::ler(pergunta).is_some());
        let sem_mudar = json!({});
        for (campos, tela) in [
            (json!({"status": {"state": "idle"}}), VAZIO),
            (
                json!({"records": {"a": {"state": "blocked", "kind": "permission"}}}),
                VAZIO,
            ),
            (json!({"created_ms": 6}), VAZIO),
            (json!({"created_ms": null}), VAZIO),
            (json!({"state": "finished"}), VAZIO),
            (json!({"reason": "holder_lost"}), VAZIO),
            (json!({"name": "login-back-claude"}), VAZIO),
            (json!({"address": "t2"}), VAZIO),
            (sem_mudar.clone(), pergunta),
            (sem_mudar.clone(), "Atualizando o Claude Code..."),
            (sem_mudar.clone(), "$ npm install"),
            (sem_mudar, "\n\n"),
        ] {
            let banca = Banca::nova(campos.clone(), tela);
            let fim = banca.retomar().await;
            let motivo = "O terminal deste líder não está vazio. Abra para ver.";
            assert_eq!(fim.unwrap_err(), motivo, "{campos} {tela}");
            assert_eq!(chamadas(&banca.pasta), (vec![], 0), "{campos} {tela}");
        }
    }

    /// O núcleo pode reiniciar enquanto se olha o terminal.
    #[tokio::test]
    async fn se_todos_comecam_a_voltar_nao_chama() {
        let banca = Banca::nova(json!({}), VAZIO);
        let olhou = || !registro(&banca.pasta).is_empty();
        assert!(!olhou());
        let pode = || match olhou() {
            true => Err(ESPERE.to_owned()),
            false => Ok(()),
        };
        assert_eq!(banca.retomar_se(pode).await.unwrap_err(), ESPERE);
        assert!(olhou());
        assert_eq!(chamadas(&banca.pasta), (vec![], 0));
    }

    #[tokio::test]
    async fn volta_quando_o_agente_aparece() {
        for tela in [VAZIO, "PS C:\\loja> ", "root@pc:~#", "pc%"] {
            let banca = Banca::nova(json!({}), tela);
            mandar(&banca.pasta, Some("esperar"));
            let recusa = banca.responder().await;
            let passos = async {
                banca.ate_chamar().await;
                // A pergunta com que o agente abre, a pessoa pode responder.
                assert_eq!(banca.responder().await, recusa);
                let outro = banca.retomar().await;
                assert_eq!(outro.unwrap_err(), "Este líder já está voltando.");
                // Outro terminal com o endereço dele não é ele.
                banca.chega(json!({"created_ms": 9, "status": {"state": "idle"}}));
                sleep(Duration::from_millis(100)).await;
                banca.chega(json!({"status": {"state": "working"}}));
                Instant::now()
            };
            let retomar = async { (banca.retomar().await, Instant::now()) };
            let ((fim, voltou), apareceu) = tokio::join!(retomar, passos);
            assert_eq!(fim, Ok(()), "{tela}");
            assert!(voltou >= apareceu, "disse antes de ver o agente");
            // Voltou sem esperar o script, que ainda avisa os papéis que pararam.
            assert_eq!(chamadas(&banca.pasta), (vec![json!(["agora", "t1"])], 0));
            let linhas = registro(&banca.pasta);
            assert!(!linhas.iter().any(|l| l.starts_with("terminal.send")));
        }
    }

    #[tokio::test]
    async fn com_o_script_acabado_e_o_agente_abrindo_nao_chama_outro() {
        let banca = Banca::nova(json!({}), VAZIO);
        let passos = async {
            banca.ate_acabar().await;
            sleep(Duration::from_millis(500)).await;
            let outro = timeout(Duration::from_secs(5), banca.retomar()).await;
            banca.chega(json!({"status": {"state": "working"}}));
            outro
        };
        let (fim, outro) = tokio::join!(banca.retomar(), passos);
        assert_eq!(fim, Ok(()));
        let outro = outro.expect("não recusou");
        assert_eq!(outro.unwrap_err(), "Este líder já está voltando.");
        assert_eq!(chamadas(&banca.pasta).0.len(), 1);
    }

    #[tokio::test]
    async fn sem_o_agente_em_2_minutos_nao_voltou() {
        let banca = Banca::nova(json!({}), VAZIO);
        mandar(&banca.pasta, Some("esperar"));
        let passar_o_prazo = async {
            banca.ate_chamar().await;
            tokio::time::pause();
            let antes = Instant::now();
            tokio::time::advance(Duration::from_secs(80)).await;
            tokio::time::advance(Duration::from_secs(40)).await;
            antes
        };
        let retomar = async { (banca.retomar().await, Instant::now()) };
        let ((fim, quando), antes) = tokio::join!(retomar, passar_o_prazo);
        let motivo = "O líder não voltou. Abra o terminal para ver o que houve.";
        assert_eq!(fim.unwrap_err(), motivo);
        assert!(quando - antes > Duration::from_secs(80), "desistiu antes");

        // O script ainda pode digitar.
        tokio::time::resume();
        let outro = timeout(MINUTO, banca.retomar()).await.unwrap();
        assert_eq!(outro.unwrap_err(), "Este líder já está voltando.");
        assert_eq!(chamadas(&banca.pasta).0.len(), 1);
        mandar(&banca.pasta, None);
        banca.ate_acabar().await;
        mandar(&banca.pasta, Some("falhar"));
        let falhou = async {
            while banca.retomar().await.unwrap_err() == JA_VOLTANDO {
                sleep(Duration::from_millis(50)).await;
            }
        };
        timeout(MINUTO, falhou).await.expect("não soltou");
        assert_eq!(chamadas(&banca.pasta).0.len(), 2);
    }

    #[tokio::test]
    async fn um_script_que_falha_diz_na_hora() {
        let banca = Banca::nova(json!({}), VAZIO);
        mandar(&banca.pasta, Some("falhar"));
        let fim = timeout(MINUTO, banca.retomar()).await.unwrap();
        assert_eq!(fim.unwrap_err(), saiu_com_erro().to_string());
        std::fs::remove_file(banca.pasta.join("retomar.py")).unwrap();
        let fim = banca.retomar().await;
        assert_eq!(fim.unwrap_err(), ErroScript::NaoEncontrado.to_string());
        // Com o agente já na lista, o registro do hc é que está atrasado.
        falso(&banca.pasta);
        banca.chega(json!({"status": {"state": "idle"}}));
        assert_eq!(banca.retomar().await.unwrap_err(), NAO_VAZIO);
        assert_eq!(chamadas(&banca.pasta).0.len(), 1);
    }
}
