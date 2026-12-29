//! Os líderes que voltam na conversa em que pararam. Quem os traz é o `herdr-retomar`, do Dux Herdr: aqui se
//! decide quando chamá-lo e o que dizer à tela.

use std::future::pending;
use std::path::Path;
use std::pin::pin;
use std::process::Stdio;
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
/// Quanto um líder só tem para aparecer.
const APARECER: Duration = Duration::from_secs(2 * 60);

const DEMORANDO: &str = "O Herdr está demorando para trazer os líderes.";
const NAO_VOLTOU: &str = "O líder não voltou. Abra o terminal para ver o que houve.";
const JA_VOLTANDO: &str = "Este líder já está voltando.";

/// O `dux://volta`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Volta {
    /// O script do Dux está trazendo os líderes.
    pub rodando: bool,
    /// Até quando um líder sem agente ainda pode estar voltando, mesmo com o script parado.
    pub ate_ms: u64,
    /// Por que não deu para trazê-los.
    pub erro: Option<String>,
}

impl Volta {
    /// Se um líder sem agente ainda pode estar voltando.
    pub fn voltando(&self) -> bool {
        self.rodando || agora_ms() < self.ate_ms
    }

    fn parada(ate_ms: u64, erro: Option<String>) -> Volta {
        Volta {
            rodando: false,
            ate_ms,
            erro,
        }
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
/// `idade` é a do núcleo, e `rodar`, o script sem argumentos.
pub async fn seguir<Idade, Script>(
    conectou: &Notify,
    idade: impl Fn() -> Idade,
    rodar: impl Fn() -> Script,
    publicar: impl Fn(Volta),
) where
    Idade: Future<Output = Result<Duration, ErroHc>>,
    Script: Future<Output = Result<(), ErroScript>>,
{
    // Quando começou a última chamada que deu certo: para o mesmo núcleo, outra não faria nada.
    let mut chamou = None;
    loop {
        conectou.notified().await;
        let inicio = match idade().await {
            Ok(idade) if idade >= NOVO => {
                publicar(Volta::parada(0, None));
                continue;
            }
            Ok(idade) => agora_ms().saturating_sub(ms(idade)),
            Err(e) => {
                chamou = None;
                publicar(Volta::parada(0, Some(e.to_string())));
                continue;
            }
        };
        if chamou.is_some_and(|quando| inicio <= quando) {
            continue;
        }
        let (agora, comeco) = (agora_ms(), Instant::now());
        publicar(Volta {
            rodando: true,
            ate_ms: agora + ms(VOLTAM),
            erro: None,
        });
        let mut script = pin!(rodar());
        let fim = match timeout(DEMORA, &mut script).await {
            Ok(fim) => fim,
            Err(_) => {
                publicar(Volta::parada(0, Some(DEMORANDO.into())));
                script.await
            }
        };
        chamou = fim.is_ok().then_some(agora);
        publicar(match fim {
            Ok(()) if comeco.elapsed() < RAPIDO => Volta::parada(inicio + ms(VOLTAM), None),
            Ok(()) => Volta::parada(agora_ms() + ms(ABRINDO), None),
            Err(e) => Volta::parada(0, Some(e.to_string())),
        });
    }
}

/// Traz de volta um líder só, a partir de um clique da pessoa. `Ok` só com o agente dele na `lista`: o script
/// não diz se deu certo. `terminal` é o endereço, não o nome.
pub async fn retomar(
    ligacao: &Ligacao,
    mut lista: watch::Receiver<Vec<Terminal>>,
    script: &Path,
    terminal: &str,
    created_ms: Option<u64>,
) -> Result<(), String> {
    let _vez = ligacao.vez(terminal).ok_or(JA_VOLTANDO)?;
    ligacao.conferir_vazio(terminal, created_ms).await?;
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
    let falhou = async {
        match rodar(script, &["agora", terminal]).await {
            Ok(()) => pending().await,
            Err(e) => e.to_string(),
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
    use crate::hc::ligacao::teste::{falso as hc_falso, registro};

    const MINUTO: Duration = Duration::from_secs(60);

    fn saiu_com_erro() -> ErroScript {
        ErroScript::Saida {
            codigo: 1,
            stderr: String::new(),
        }
    }

    /// O que `seguir` publica com um núcleo desta idade e um script que leva estes segundos: quando, em segundos
    /// do relógio parado, `rodando`, daqui a quantos segundos vence o `ate_ms`, e o erro.
    async fn publica(
        idade: Duration,
        segundos: u64,
        fim: fn() -> Result<(), ErroScript>,
    ) -> Vec<(u64, bool, Option<i64>, Option<String>)> {
        let (inicio, vistos) = (Instant::now(), RefCell::new(Vec::new()));
        let publicar = |v: Volta| {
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
        let seguir = seguir(&conectou, || async { Ok(idade) }, script, publicar);
        assert!(timeout(60 * MINUTO, seguir).await.is_err(), "parou");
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
        for segundos in [10, 90, 299] {
            let fim = (segundos, false, Some(30), None);
            let visto = publica(MINUTO, segundos, ok).await;
            assert_eq!(visto, [comeca.clone(), fim]);
        }
        for (segundos, falhou) in [
            (0, (|| Err(ErroScript::NaoEncontrado)) as fn() -> _),
            (20, || Err(saiu_com_erro())),
        ] {
            let motivo = falhou().unwrap_err().to_string();
            let fim = (segundos, false, None, Some(motivo));
            let visto = publica(MINUTO, segundos, falhou).await;
            assert_eq!(visto, [comeca.clone(), fim]);
        }
        // Ele continua depois do aviso, e o fim dele ainda vale.
        let demorando = "O Herdr está demorando para trazer os líderes.".to_owned();
        let demora = (300, false, None, Some(demorando));
        let fim = (400, false, Some(30), None);
        assert_eq!(publica(MINUTO, 400, ok).await, [comeca, demora, fim]);
    }

    #[tokio::test(start_paused = true)]
    async fn um_nucleo_de_10_minutos_nao_chama() {
        let ultimo = NOVO - Duration::from_secs(1);
        let visto = publica(ultimo, 0, || Ok(())).await;
        assert_eq!(visto[1..], [(0, false, Some(180 - 599), None)]);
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
            let sem_idade = Volta::parada(0, Some(ErroHc::Parado.to_string()));
            assert_eq!(publicados.borrow().last(), Some(&sem_idade));
            idade.set(Some(MINUTO));
            conectar().await;
            assert_eq!(quantas.get(), 5);
        };
        let publicar = |v| publicados.borrow_mut().push(v);
        tokio::select! {
            _ = seguir(&conectou, ler_idade, script, publicar) => panic!("parou"),
            () = passos => {}
        }
    }

    /// Um Git Bash que voltou sem agente.
    const VAZIO: &str = "voce@pc MINGW64 ~/loja (main)\n$ \n\n";

    struct Banca {
        ligacao: Ligacao,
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
                lista: watch::Sender::new(vec![terminal(lider())]),
                pasta,
            }
        }

        async fn retomar(&self) -> Result<(), String> {
            let script = self.pasta.join("retomar.py");
            let lista = self.lista.subscribe();
            retomar(&self.ligacao, lista, &script, "t1", Some(5)).await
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

    #[tokio::test]
    async fn volta_quando_o_agente_aparece() {
        for tela in [VAZIO, "PS C:\\loja> ", "root@pc:~#", "pc%"] {
            let banca = Banca::nova(json!({}), tela);
            mandar(&banca.pasta, Some("esperar"));
            let passos = async {
                banca.ate_chamar().await;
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
    async fn sem_o_agente_em_2_minutos_nao_voltou() {
        let banca = Banca::nova(json!({}), VAZIO);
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
        assert_eq!(chamadas(&banca.pasta).0.len(), 1);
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
