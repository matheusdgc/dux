//! O que a interface mostra além dos terminais: projetos, tarefas dos times e limites dos modelos.

pub mod arquivo;
pub mod estado;
pub mod fila;
pub mod memoria;
pub mod modelos;
pub mod observador;
pub mod organizacoes;
pub mod papeis;
pub mod pausa;
pub mod pedidos;
pub mod projetos;
pub mod scripts;

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};

use serde_json::{Value, json};
use tokio::sync::{Notify, mpsc, watch};
use tokio::time::{MissedTickBehavior, interval, sleep};

use crate::hc::terminais::Terminal;
use observador::observar;
use scripts::ErroScript;

const RELER_LIMITES: Duration = Duration::from_secs(5 * 60);
/// Entre a leitura das tarefas que falhou e a segunda tentativa.
const UM_INSTANTE: Duration = Duration::from_millis(300);

/// Em segundos, com a fração: o `mtime` das tarefas também a tem.
pub fn agora() -> f64 {
    UNIX_EPOCH.elapsed().unwrap_or_default().as_secs_f64()
}

/// Em ms, como o `created_ms` dos terminais.
pub fn agora_ms() -> u64 {
    (agora() * 1000.0) as u64
}

fn ou_erro(lido: Result<Value, ErroScript>) -> Value {
    lido.unwrap_or_else(|e| json!({"erro": e.to_string()}))
}

/// O que, nos terminais, indica que uma tarefa pode ter andado: `turn`, `finished` e `status`.
fn andamento(terminais: &[Terminal]) -> BTreeMap<String, (String, Option<String>, u64)> {
    let chave = |t: &Terminal| (t.state.clone(), t.status.clone(), t.turn);
    terminais
        .iter()
        .map(|t| (t.address.clone(), chave(t)))
        .collect()
}

/// Lê as tarefas ao abrir e depois só quando algo indica mudança: um arquivo dos times, um terminal,
/// a lista de pastas ou o `gatilho`. Emite o objeto que o `rodar` deu, com a hora em `lido_em`. Termina
/// quando some quem manda as pastas ou os terminais.
pub async fn seguir_tarefas<Fut>(
    mut pastas: watch::Receiver<Vec<String>>,
    mut terminais: watch::Receiver<Vec<Terminal>>,
    gatilho: &Notify,
    rodar: impl Fn(Vec<String>) -> Fut,
    emitir: impl Fn(Value),
) where
    Fut: Future<Output = Result<Value, ErroScript>>,
{
    let atuais = pastas.clone();
    let vigiar = |pastas: &[String]| observar(pastas.iter().map(Into::into).collect());
    let mudancas = async {
        let mut arquivos = vigiar(&pastas.borrow_and_update());
        let mut antes = andamento(&terminais.borrow_and_update());
        loop {
            tokio::select! {
                Some(()) = arquivos.recv() => {}
                viva = pastas.changed() => {
                    if viva.is_err() {
                        return;
                    }
                    arquivos = vigiar(&pastas.borrow_and_update());
                }
                viva = terminais.changed() => {
                    if viva.is_err() {
                        return;
                    }
                    let depois = andamento(&terminais.borrow_and_update());
                    if depois == antes {
                        continue;
                    }
                    antes = depois;
                }
            }
            gatilho.notify_one();
        }
    };
    let leituras = async {
        loop {
            let ler = async || {
                let pastas = atuais.borrow().clone();
                // Antes de rodar: o que for entregue daí em diante pode não estar no resultado.
                (agora(), rodar(pastas).await)
            };
            let (mut lido_em, mut lido) = ler().await;
            // O `herdr-runs` quebra se uma pasta muda de lugar no meio da leitura, como ao arquivar.
            if matches!(lido, Err(ErroScript::Saida { .. })) {
                sleep(UM_INSTANTE).await;
                (lido_em, lido) = ler().await;
            }
            emitir(ou_erro(lido.map(|mut tarefas| {
                tarefas["lido_em"] = json!(lido_em);
                tarefas
            })));
            // O `Notify` guarda no máximo um aviso: uma rajada durante a leitura vira uma só a mais.
            gatilho.notified().await;
        }
    };
    // `biased`: já vigia as pastas antes da primeira leitura, para nada mudar entre as duas.
    tokio::select! {
        biased;
        _ = mudancas => {}
        _ = leituras => {}
    }
}

/// O último valor de um script e o erro da última leitura, se falhou.
#[derive(Default)]
struct Lido {
    valor: Value,
    erro: Option<String>,
}

impl Lido {
    /// Um erro não apaga o que já se sabia.
    fn guardar(&mut self, lido: Result<Value, ErroScript>) {
        match lido {
            Ok(valor) => (self.valor, self.erro) = (valor, None),
            Err(e) => self.erro = Some(e.to_string()),
        }
    }
}

/// Lê o uso, as pendências e as pausas ao abrir, a cada 5 min e quando o `gatilho` pede; um dos `avisos` de
/// pendência nova relê tudo menos o uso, e o `reler_pausas`, só as pausas. Cada um chega por si: o uso demora e
/// pode falhar sem segurar os outros. O erro das pausas vem à parte: sem elas, os limites continuam certos.
pub async fn seguir_limites<Uso, Pendentes, Pausas>(
    mut avisos: mpsc::Receiver<()>,
    gatilho: &Notify,
    reler_pausas: &Notify,
    uso: impl Fn() -> Uso,
    pendentes: impl Fn() -> Pendentes,
    pausas: impl Fn() -> Pausas,
    emitir: impl Fn(Value),
) where
    Uso: Future<Output = Result<Value, ErroScript>>,
    Pendentes: Future<Output = Result<Value, ErroScript>>,
    Pausas: Future<Output = Result<Value, ErroScript>>,
{
    let (ler_uso, ler_pendentes) = (Notify::new(), Notify::new());
    let lidos = Mutex::new([(); 3].map(|()| Lido::default()));
    // Quando começou a última leitura boa das pausas: antes de uma gravação, ela ainda traz o que havia.
    let pausas_em = Mutex::new(None);
    let contar = |qual: usize, lido| {
        let mut lidos = lidos.lock().unwrap();
        lidos[qual].guardar(lido);
        let [uso, pendentes, pausas] = &*lidos;
        let mut erros: Vec<&str> = [uso, pendentes]
            .into_iter()
            .filter_map(|l| l.erro.as_deref())
            .collect();
        erros.dedup();
        let erro = (!erros.is_empty()).then(|| erros.join(" "));
        emitir(json!({
            "uso": uso.valor,
            "pendentes": pendentes.valor,
            "pausas": pausas.valor,
            "pausas_em": *pausas_em.lock().unwrap(),
            "erro": erro,
            "erro_pausas": pausas.erro,
        }));
    };
    let pedidos = async {
        // O primeiro toque vem na hora: é a leitura ao abrir.
        let mut relogio = interval(RELER_LIMITES);
        relogio.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                Some(()) = avisos.recv() => {}
                _ = relogio.tick() => ler_uso.notify_one(),
                _ = gatilho.notified() => ler_uso.notify_one(),
            }
            ler_pendentes.notify_one();
            reler_pausas.notify_one();
        }
    };
    let leituras_uso = async {
        loop {
            ler_uso.notified().await;
            contar(0, uso().await);
        }
    };
    let leituras_pendentes = async {
        loop {
            ler_pendentes.notified().await;
            contar(1, pendentes().await);
        }
    };
    let leituras_pausas = async {
        loop {
            reler_pausas.notified().await;
            let comecou = agora_ms();
            let lidas = pausas().await;
            if lidas.is_ok() {
                *pausas_em.lock().unwrap() = Some(comecou);
            }
            contar(2, lidas);
        }
    };
    tokio::join!(pedidos, leituras_uso, leituras_pendentes, leituras_pausas);
}

/// A pasta de dados do herdr-core, pela regra do `herdr-uso`: `HERDR_CORE_DIR` ou `herdr-core` na
/// pasta de configuração da pessoa.
pub fn pasta_core(
    var: impl Fn(&str) -> Option<OsString>,
    config: Option<PathBuf>,
) -> Option<PathBuf> {
    let core = var("HERDR_CORE_DIR").filter(|c| !c.is_empty());
    let padrao = || {
        Some(
            var("APPDATA")
                .map(PathBuf::from)
                .or(config)?
                .join("herdr-core"),
        )
    };
    core.map(PathBuf::from).or_else(padrao)
}

/// Se este é um modelo que uma fila pode ter: termina em `-dev`, tem o arquivo dele e não foi removido em Modelos
/// do time, como no `herdr-models`. O `template` vira um caminho: quem chama já passou pelo `template_valido`.
pub fn existe_modelo(core: &Path, template: &str) -> bool {
    let Some(nome) = template.strip_suffix("-dev") else {
        return false;
    };
    let lidos = fs::read(core.join("models.json")).unwrap_or_default();
    let modelos: Value = serde_json::from_slice(&lidos).unwrap_or_default();
    let mut removidos = modelos["removidos"].as_array().into_iter().flatten();
    core.join(format!("templates/{template}.md")).is_file() && removidos.all(|r| r != nome)
}

/// Onde ficam os arquivos do Dux. Numa versão de desenvolvimento, `DUX_DADOS` troca a pasta, para um
/// teste não mexer nos da pessoa.
pub fn pasta_dux(var: impl Fn(&str) -> Option<OsString>, config: PathBuf) -> PathBuf {
    let outra = var("DUX_DADOS").filter(|d| cfg!(debug_assertions) && !d.is_empty());
    outra.map_or_else(|| config.join("dux"), PathBuf::from)
}

#[cfg(test)]
pub(crate) mod teste {
    use std::fs;
    use std::ops::Deref;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};

    use serde_json::{Value, json};

    use crate::hc::terminais::{Terminais, Terminal};
    use crate::processo::comando;

    /// Uma pasta temporária só do teste, apagada no fim.
    pub struct Pasta(PathBuf);

    impl Pasta {
        pub fn nova() -> Pasta {
            static PROXIMA: AtomicU32 = AtomicU32::new(0);
            let n = PROXIMA.fetch_add(1, Ordering::Relaxed);
            let pasta = std::env::temp_dir().join(format!("dux-teste-{}-{n}", std::process::id()));
            fs::create_dir_all(&pasta).unwrap();
            Pasta(pasta)
        }
    }

    impl Deref for Pasta {
        type Target = Path;
        fn deref(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for Pasta {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    pub fn gravar(caminho: PathBuf, texto: impl AsRef<[u8]>) {
        fs::create_dir_all(caminho.parent().unwrap()).unwrap();
        fs::write(caminho, texto).unwrap();
    }

    /// O `bash` do PATH pode ser o do WSL: vale o que veio com o git.
    pub async fn bash() -> PathBuf {
        let do_git = comando("git").arg("--exec-path").output().await.unwrap();
        let do_git = String::from_utf8(do_git.stdout).unwrap();
        let bash = Path::new(do_git.trim()).ancestors();
        let bash = bash.map(|p| p.join("bin/bash.exe")).find(|b| b.is_file());
        bash.unwrap_or("bash".into())
    }

    /// Um terminal vivo com os campos dados por cima.
    pub fn terminal(campos: Value) -> Terminal {
        let mut registro = json!({"address": "t1", "state": "live"});
        let campos = campos.as_object().unwrap().clone();
        registro.as_object_mut().unwrap().extend(campos);
        Terminais::da_foto(&json!({"terminals": [registro]}))
            .lista()
            .remove(0)
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::time::Duration;

    use serde_json::json;
    use tokio::time::{Instant, timeout};

    use super::observador::observar_pasta;
    use super::teste::{Pasta, gravar, terminal};
    use super::*;

    const SEGUNDO: Duration = Duration::from_secs(1);

    #[tokio::test(start_paused = true)]
    async fn rajada_vira_uma_leitura_a_mais() {
        let (_pastas, pastas) = watch::channel(vec![]);
        let (terminais, ouvir) = watch::channel(vec![]);
        let gatilho = Notify::new();
        let (vezes, juntas) = (Cell::new(0), Cell::new(0));
        let rodar = |_| async {
            vezes.set(vezes.get() + 1);
            juntas.set(juntas.get() + 1);
            assert_eq!(juntas.get(), 1, "duas leituras ao mesmo tempo");
            sleep(SEGUNDO).await;
            juntas.set(juntas.get() - 1);
            Ok(json!({"runs": []}))
        };
        let rajada = async {
            sleep(SEGUNDO / 10).await;
            for turn in 1..=20 {
                terminais.send_replace(vec![terminal(json!({"turn": turn}))]);
                gatilho.notify_one();
                sleep(SEGUNDO / 100).await;
            }
            assert_eq!(vezes.get(), 1);
            // Bem depois, para mostrar que não há laço fixo.
            sleep(SEGUNDO * 3600).await;
        };
        tokio::select! {
            _ = seguir_tarefas(pastas, ouvir, &gatilho, rodar, |_| {}) => panic!("parou"),
            _ = rajada => {}
        }
        assert_eq!(vezes.get(), 2);
    }

    #[tokio::test]
    async fn as_tarefas_dizem_quando_a_leitura_comecou() {
        let (_pastas, pastas) = watch::channel(vec![]);
        let (_terminais, terminais) = watch::channel(vec![]);
        let gatilho = Notify::new();
        let comecos = RefCell::new(Vec::new());
        let rodar = |_| {
            comecos.borrow_mut().push(agora());
            let primeira = comecos.borrow().len() == 1;
            async move {
                sleep(SEGUNDO / 5).await;
                if primeira {
                    return Ok(json!({"runs": []}));
                }
                Err(ErroScript::Tempo)
            }
        };
        let emitidos = RefCell::new(Vec::new());
        let antes = agora();
        let duas = async {
            while emitidos.borrow().len() < 2 {
                gatilho.notify_one();
                sleep(SEGUNDO / 50).await;
            }
        };
        tokio::select! {
            _ = seguir_tarefas(pastas, terminais, &gatilho, rodar, |v| emitidos.borrow_mut().push(v)) => panic!("parou"),
            _ = duas => {}
        }
        let emitidos = emitidos.borrow();
        let lido_em = emitidos[0]["lido_em"].as_f64().expect("falta a hora");
        assert!(
            antes <= lido_em && lido_em <= comecos.borrow()[0],
            "{lido_em}"
        );
        // Uma falha não traz hora: vale a da leitura que está na tela.
        assert!(emitidos[1]["erro"].is_string());
        assert_eq!(emitidos[1].get("lido_em"), None);
    }

    /// Uma pasta que muda de lugar no meio da leitura derruba o script, e o próprio Dux as muda ao arquivar.
    #[tokio::test(start_paused = true)]
    async fn a_falha_do_script_e_relida_antes_de_ir_para_a_tela() {
        let saida = || ErroScript::Saida {
            codigo: 1,
            stderr: "FileNotFoundError".into(),
        };
        let casos = [
            (vec![Some(saida()), None], 2, true),
            (vec![Some(saida()), Some(saida()), None], 2, false),
            (vec![Some(ErroScript::Tempo), None], 1, false),
            (vec![Some(ErroScript::NaoEncontrado), None], 1, false),
            (vec![Some(ErroScript::NaoAbriu("x".into())), None], 1, false),
        ];
        for (respostas, leituras, deu_certo) in casos {
            let caso = format!("{respostas:?}");
            let (_pastas, pastas) = watch::channel(vec![]);
            let (_terminais, terminais) = watch::channel(vec![]);
            let gatilho = Notify::new();
            let respostas = RefCell::new(respostas.into_iter());
            let (comecos, emitidos) = (RefCell::new(vec![]), RefCell::new(vec![]));
            let rodar = |_| {
                comecos.borrow_mut().push(agora());
                std::thread::sleep(Duration::from_millis(5));
                let erro = respostas.borrow_mut().next().unwrap();
                async { erro.map_or_else(|| Ok(json!({"runs": []})), Err) }
            };
            let emitir = |v| emitidos.borrow_mut().push(v);
            tokio::select! {
                _ = seguir_tarefas(pastas, terminais, &gatilho, rodar, emitir) => panic!("parou"),
                _ = sleep(SEGUNDO * 60) => {}
            }
            let (comecos, emitidos) = (comecos.borrow(), emitidos.borrow());
            assert_eq!((comecos.len(), emitidos.len()), (leituras, 1), "{caso}");
            assert_eq!(emitidos[0]["runs"].is_array(), deu_certo, "{caso}");
            if deu_certo {
                // A hora é a da leitura que valeu.
                assert!(emitidos[0]["lido_em"].as_f64().unwrap() > comecos[0]);
            }
        }
    }

    #[tokio::test(start_paused = true)]
    async fn o_que_pede_leitura() {
        let (mudar_pastas, pastas) = watch::channel(vec!["C:/projetos/loja".to_owned()]);
        let (terminais, ouvir) = watch::channel(vec![terminal(json!({}))]);
        let gatilho = Notify::new();
        let lidas = RefCell::new(Vec::new());
        let rodar = |pastas: Vec<String>| {
            lidas.borrow_mut().push(pastas.len());
            async { Ok(json!({"runs": []})) }
        };
        let passos = async {
            let mudar = async |campos: Value| {
                terminais.send_replace(vec![terminal(campos)]);
                sleep(SEGUNDO).await;
                lidas.borrow().len()
            };
            sleep(SEGUNDO).await;
            assert_eq!(lidas.borrow().len(), 1, "ao abrir");
            assert_eq!(mudar(json!({"cols": 90, "name": "x"})).await, 1);
            assert_eq!(mudar(json!({"turn": 1})).await, 2);
            let status = json!({"turn": 1, "status": {"state": "working"}});
            assert_eq!(mudar(status).await, 3);
            assert_eq!(mudar(json!({"turn": 1, "state": "finished"})).await, 4);
            mudar_pastas.send_modify(|p| p.push("C:/projetos/padaria".into()));
            sleep(SEGUNDO).await;
        };
        tokio::select! {
            _ = seguir_tarefas(pastas, ouvir, &gatilho, rodar, |_| {}) => panic!("parou"),
            _ = passos => {}
        }
        assert_eq!(*lidas.borrow(), [1, 1, 1, 1, 2]);
    }

    #[tokio::test]
    async fn arquivo_novo_pede_leitura() {
        let loja = Pasta::nova();
        fs::create_dir_all(loja.join(".herdr/runs")).unwrap();
        let (_pastas, pastas) = watch::channel(vec![loja.to_str().unwrap().to_owned()]);
        let (_terminais, terminais) = watch::channel(vec![]);
        let gatilho = Notify::new();
        let vezes = Cell::new(0);
        let emitir = |_| {
            vezes.set(vezes.get() + 1);
            if vezes.get() == 1 {
                fs::write(loja.join(".herdr/runs/a.md"), "x").unwrap();
            }
        };
        let rodar = |_| async { Ok(json!({"runs": []})) };
        let ate_a_segunda = async {
            while vezes.get() < 2 {
                sleep(SEGUNDO / 50).await;
            }
        };
        timeout(SEGUNDO * 5, async {
            tokio::select! {
                _ = seguir_tarefas(pastas, terminais, &gatilho, rodar, emitir) => panic!("parou"),
                _ = ate_a_segunda => {}
            }
        })
        .await
        .expect("o arquivo novo não pediu leitura");
    }

    #[tokio::test(start_paused = true)]
    async fn tarefas_com_erro_e_de_novo() {
        let (fechar, pastas) = watch::channel(vec![]);
        let (_terminais, terminais) = watch::channel(vec![]);
        let gatilho = Notify::new();
        let vistos = RefCell::new(Vec::new());
        let rodar = |_| {
            let primeira = vistos.borrow().is_empty();
            async move {
                match primeira {
                    true => Err(ErroScript::Tempo),
                    false => Ok(json!({"runs": [{"run": "r1"}]})),
                }
            }
        };
        let de_novo = async {
            sleep(SEGUNDO).await;
            gatilho.notify_one();
            sleep(SEGUNDO).await;
            drop(fechar);
        };
        let emitir = |v| vistos.borrow_mut().push(v);
        // Sem quem mande as pastas, o app está fechando: termina em vez de girar em falso.
        tokio::join!(
            seguir_tarefas(pastas, terminais, &gatilho, rodar, emitir),
            de_novo
        );
        let erro = ErroScript::Tempo.to_string();
        let vistos = vistos.borrow();
        assert_eq!(vistos.len(), 2);
        assert_eq!(vistos[0], json!({"erro": erro}));
        assert_eq!(vistos[1]["runs"], json!([{"run": "r1"}]));
    }

    #[tokio::test(start_paused = true)]
    async fn limites_ao_abrir_e_a_cada_5_min() {
        let inicio = Instant::now();
        let (avisar, avisos) = mpsc::channel(1);
        let (gatilho, reler) = (Notify::new(), Notify::new());
        let [usos, pendencias, pausas] = [(); 3].map(|()| RefCell::new(Vec::new()));
        let anotar = |onde: &RefCell<Vec<u64>>| {
            onde.borrow_mut().push(inicio.elapsed().as_secs());
            async { Ok(json!([])) }
        };
        let passos = async {
            sleep(SEGUNDO * 100).await;
            avisar.send(()).await.unwrap();
            sleep(SEGUNDO * 210).await;
            gatilho.notify_one();
            sleep(SEGUNDO * 400).await;
        };
        tokio::select! {
            _ = seguir_limites(avisos, &gatilho, &reler, || anotar(&usos), || anotar(&pendencias), || anotar(&pausas), |_| {}) => panic!("parou"),
            _ = passos => {}
        }
        // A mudança nas pausas não adia nem adianta o uso.
        assert_eq!(*usos.borrow(), [0, 300, 310, 600]);
        assert_eq!(*pendencias.borrow(), [0, 100, 300, 310, 600]);
        assert_eq!(*pausas.borrow(), [0, 100, 300, 310, 600]);
    }

    /// O `pausas_em` muda a cada vez, e tem um teste só dele.
    fn sem_hora(mut limites: Value) -> Value {
        limites.as_object_mut().unwrap().remove("pausas_em");
        limites
    }

    #[tokio::test(start_paused = true)]
    async fn a_pausa_chega_sem_reler_o_uso() {
        let (_avisar, avisos) = mpsc::channel(1);
        let (gatilho, reler) = (Notify::new(), Notify::new());
        let lidas = [(); 3].map(|()| Cell::new(0));
        // Cada leitura dá quantas já foram; a segunda das pausas falha.
        let ler = |qual: usize| {
            let n = lidas[qual].get() + 1;
            lidas[qual].set(n);
            async move {
                match (qual, n) {
                    (2, 2) => Err(ErroScript::Tempo),
                    _ => Ok(json!({"claude": {"5 horas": n}})),
                }
            }
        };
        let vistos = RefCell::new(Vec::new());
        let ver = |v| vistos.borrow_mut().push(sem_hora(v));
        let passos = async {
            sleep(SEGUNDO).await;
            for _ in 0..2 {
                reler.notify_one();
                sleep(SEGUNDO).await;
            }
        };
        tokio::select! {
            _ = seguir_limites(avisos, &gatilho, &reler, || ler(0), || ler(1), || ler(2), ver) => panic!("parou"),
            _ = passos => {}
        }
        assert_eq!([0, 1, 2].map(|qual| lidas[qual].get()), [1, 1, 3]);
        let com = |pausa: u32, erro: Option<String>| {
            let [uso, pausas] = [1, pausa].map(|n| json!({"claude": {"5 horas": n}}));
            json!({"uso": uso, "pendentes": uso, "pausas": pausas, "erro": null, "erro_pausas": erro})
        };
        // A falha guarda o último valor, com o erro do lado.
        let tempo = ErroScript::Tempo.to_string();
        assert_eq!(
            vistos.borrow()[2..],
            [com(1, None), com(1, Some(tempo)), com(3, None)]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn erro_de_um_nao_esconde_o_outro() {
        let (avisar, avisos) = mpsc::channel(1);
        let (gatilho, reler) = (Notify::new(), Notify::new());
        let (usos, pendencias, lidas) = (Cell::new(0), Cell::new(0), Cell::new(0));
        let vistos = RefCell::new(Vec::new());
        let ver = |v| vistos.borrow_mut().push(sem_hora(v));
        // Cada leitura dá o próximo da lista.
        let uso = || {
            usos.set(usos.get() + 1);
            let n = usos.get();
            async move {
                sleep(SEGUNDO).await;
                if n == 1 {
                    Err(ErroScript::Tempo)
                } else {
                    Ok(json!(["uso"]))
                }
            }
        };
        let pendentes = || {
            pendencias.set(pendencias.get() + 1);
            let n = pendencias.get();
            async move {
                if n == 3 {
                    Err(ErroScript::NaoEncontrado)
                } else {
                    Ok(json!([n]))
                }
            }
        };
        // A última falha como o uso, e o erro dela vem à parte.
        let pausas = || {
            lidas.set(lidas.get() + 1);
            let n = lidas.get();
            async move {
                // Sempre depois dos pendentes pedidos junto.
                sleep(SEGUNDO / 2).await;
                if n == 3 {
                    Err(ErroScript::Tempo)
                } else {
                    Ok(json!({"n": n}))
                }
            }
        };
        let passos = async {
            sleep(SEGUNDO * 2).await;
            avisar.send(()).await.unwrap();
            sleep(SEGUNDO).await;
            gatilho.notify_one();
            sleep(SEGUNDO * 2).await;
        };
        tokio::select! {
            _ = seguir_limites(avisos, &gatilho, &reler, uso, pendentes, pausas, ver) => panic!("parou"),
            _ = passos => {}
        }
        let (tempo, ausente) = (
            ErroScript::Tempo.to_string(),
            ErroScript::NaoEncontrado.to_string(),
        );
        let esperado = [
            json!({"uso": null, "pendentes": [1], "pausas": null, "erro": null, "erro_pausas": null}),
            json!({"uso": null, "pendentes": [1], "pausas": {"n": 1}, "erro": null, "erro_pausas": null}),
            json!({"uso": null, "pendentes": [1], "pausas": {"n": 1}, "erro": tempo, "erro_pausas": null}),
            json!({"uso": null, "pendentes": [2], "pausas": {"n": 1}, "erro": tempo, "erro_pausas": null}),
            json!({"uso": null, "pendentes": [2], "pausas": {"n": 2}, "erro": tempo, "erro_pausas": null}),
            // O que já se sabia continua na tela, com o erro do lado.
            json!({"uso": null, "pendentes": [2], "pausas": {"n": 2}, "erro": format!("{tempo} {ausente}"), "erro_pausas": null}),
            json!({"uso": null, "pendentes": [2], "pausas": {"n": 2}, "erro": format!("{tempo} {ausente}"), "erro_pausas": tempo}),
            json!({"uso": ["uso"], "pendentes": [2], "pausas": {"n": 2}, "erro": ausente, "erro_pausas": tempo}),
        ];
        assert_eq!(*vistos.borrow(), esperado);
    }

    /// O mesmo erro no uso e nas pendências, como a falta do Python, é dito uma vez só.
    #[tokio::test(start_paused = true)]
    async fn o_mesmo_erro_uma_vez_so() {
        let (_avisar, avisos) = mpsc::channel(1);
        let (gatilho, reler) = (Notify::new(), Notify::new());
        let vistos = RefCell::new(Vec::new());
        let falha = || async { Err(ErroScript::Tempo) };
        tokio::select! {
            _ = seguir_limites(avisos, &gatilho, &reler, falha, falha, falha, |v| vistos.borrow_mut().push(sem_hora(v))) => panic!("parou"),
            _ = sleep(SEGUNDO) => {}
        }
        let tempo = ErroScript::Tempo.to_string();
        assert_eq!(
            vistos.borrow()[2],
            json!({"uso": null, "pendentes": null, "pausas": null, "erro": tempo, "erro_pausas": tempo})
        );
    }

    /// A tela só troca o que a pessoa gravou por uma leitura que começou depois: a hora é a do começo, e só a das
    /// pausas, e só a de uma que deu certo.
    #[tokio::test(start_paused = true)]
    async fn as_pausas_dizem_quando_a_leitura_comecou() {
        let (_avisar, avisos) = mpsc::channel(1);
        let (gatilho, reler) = (Notify::new(), Notify::new());
        let comecos = RefCell::new(Vec::new());
        let vistos = RefCell::new(Vec::new());
        let vazio = || async { Ok(json!([])) };
        // O relógio do teste está parado, e a hora é a de verdade.
        let demorar = || std::thread::sleep(Duration::from_millis(20));
        let pausas = || {
            demorar();
            comecos.borrow_mut().push(agora_ms());
            let n = comecos.borrow().len();
            async move {
                demorar();
                match n {
                    2 => Err(ErroScript::Tempo),
                    _ => Ok(json!({"n": n})),
                }
            }
        };
        let antes = agora_ms();
        let passos = async {
            sleep(SEGUNDO).await;
            for _ in 0..2 {
                reler.notify_one();
                sleep(SEGUNDO).await;
            }
        };
        tokio::select! {
            _ = seguir_limites(avisos, &gatilho, &reler, vazio, vazio, pausas, |v| vistos.borrow_mut().push(v)) => panic!("parou"),
            _ = passos => {}
        }
        let vistos = vistos.borrow();
        assert_eq!(vistos[0]["pausas_em"], Value::Null);
        let em: Vec<u64> = vistos[2..]
            .iter()
            .map(|v| v["pausas_em"].as_u64().unwrap())
            .collect();
        let comecos = comecos.borrow();
        assert!(antes <= em[0] && em[0] < comecos[0], "{em:?} {comecos:?}");
        assert_eq!(em[1], em[0]);
        assert!(
            comecos[1] <= em[2] && em[2] < comecos[2],
            "{em:?} {comecos:?}"
        );
    }

    /// `pendentes` lista os arquivos de `pausas`, ao lado dele; sem argumento, roda `uso`.
    fn herdr_uso_falso(core: &Pasta, uso: &str) -> PathBuf {
        let caminho = core.join("falso.py");
        let codigo = format!(
            "import json, sys, time
from pathlib import Path
core = Path(sys.argv[0]).parent
if sys.argv[1:] == ['pendentes']:
    print(json.dumps(sorted(f.stem for f in (core / 'pausas').glob('*.json'))))
elif sys.argv[1:] == ['pausas']:
    print('{{}}')
else:
    open(core / 'usos', 'a').write('x')
    {uso}"
        );
        fs::write(&caminho, codigo).unwrap();
        caminho
    }

    /// Segue os limites de `core` com scripts de verdade até `passos` acabar.
    async fn com_falso(
        core: &Pasta,
        uso: &str,
        passos: impl AsyncFn(&mut mpsc::UnboundedReceiver<Value>),
    ) {
        let script = herdr_uso_falso(core, uso);
        let (tx, mut vistos) = mpsc::unbounded_channel();
        let (gatilho, reler) = (Notify::new(), Notify::new());
        let seguir = seguir_limites(
            observar_pasta(core.join("pausas")),
            &gatilho,
            &reler,
            || scripts::uso_por(&script),
            || scripts::pendentes_por(&script),
            || scripts::pausas_por(&script),
            |v| tx.send(v).unwrap(),
        );
        tokio::select! {
            _ = seguir => panic!("parou"),
            _ = passos(&mut vistos) => {}
        }
    }

    /// Espera a emissão que `serve`, até `prazo`.
    async fn ate(
        vistos: &mut mpsc::UnboundedReceiver<Value>,
        prazo: Duration,
        serve: impl Fn(&Value) -> bool,
    ) -> Value {
        timeout(prazo, async {
            loop {
                let v = vistos.recv().await.unwrap();
                if serve(&v) {
                    return v;
                }
            }
        })
        .await
        .expect("não emitiu a tempo")
    }

    /// Quanto o Python dos scripts falsos pode demorar numa máquina ocupada. Os 2 s do aviso são
    /// medidos em `observador.rs`, sem ele.
    const FOLGA: Duration = Duration::from_secs(30);

    #[tokio::test]
    async fn pausa_nova_chega_aos_pendentes() {
        let core = Pasta::nova();
        let pausas = core.join("pausas");
        com_falso(&core, "print('[]')", async |vistos| {
            ate(vistos, FOLGA, |v| {
                v["uso"].is_array() && v["pendentes"] == json!([])
            })
            .await;
            // A pasta nem existia, e depois some e volta.
            for _ in 0..2 {
                fs::create_dir(&pausas).unwrap();
                for nome in ["t1", "t2"] {
                    fs::write(pausas.join(format!("{nome}.json")), "{}").unwrap();
                    let achou =
                        |v: &Value| v["pendentes"].as_array().unwrap().contains(&json!(nome));
                    let v = ate(vistos, FOLGA, achou).await;
                    assert!(v["uso"].is_array(), "perdeu o uso: {v}");
                }
                fs::remove_dir_all(&pausas).unwrap();
                ate(vistos, FOLGA, |v| v["pendentes"] == json!([])).await;
            }
        })
        .await;
        assert_eq!(fs::read_to_string(core.join("usos")).unwrap(), "x");
    }

    #[tokio::test]
    async fn pendentes_nao_esperam_o_uso() {
        let core = Pasta::nova();
        fs::create_dir(core.join("pausas")).unwrap();
        fs::write(core.join("pausas/t1.json"), "{}").unwrap();
        com_falso(&core, "time.sleep(60)", async |vistos| {
            let v = ate(vistos, FOLGA, |v| {
                v["pendentes"].is_array() && v["pausas"].is_object()
            })
            .await;
            assert_eq!(
                sem_hora(v),
                json!({"uso": null, "pendentes": ["t1"], "pausas": {}, "erro": null, "erro_pausas": null})
            );
            fs::write(core.join("pausas/t2.json"), "{}").unwrap();
            ate(vistos, FOLGA, |v| v["pendentes"] == json!(["t1", "t2"])).await;
        })
        .await;
    }

    #[tokio::test]
    async fn uso_que_falha_entrega_pendentes() {
        let core = Pasta::nova();
        fs::create_dir(core.join("pausas")).unwrap();
        fs::write(core.join("pausas/t1.json"), "{}").unwrap();
        com_falso(&core, "sys.exit('sem uso')", async |vistos| {
            let completo = |v: &Value| v["erro"].is_string() && v["pendentes"].is_array();
            let v = ate(vistos, FOLGA, completo).await;
            assert_eq!(v["pendentes"], json!(["t1"]));
            assert_eq!(v["uso"], Value::Null);
            assert!(v["erro"].as_str().unwrap().ends_with("sem uso"), "{v}");
        })
        .await;
    }

    #[test]
    fn onde_fica_o_core() {
        let com = |pares: &[(&str, &str)], config: Option<&str>| {
            let var = |nome: &str| {
                let par = pares.iter().find(|(n, _)| *n == nome);
                par.map(|(_, valor)| OsString::from(valor))
            };
            pasta_core(var, config.map(PathBuf::from))
        };
        let (core, appdata) = (("HERDR_CORE_DIR", "/core"), ("APPDATA", "/roaming"));
        assert_eq!(com(&[core, appdata], None), Some("/core".into()));
        // Vazia vale como ausente, como no herdr-uso.
        let vazia = ("HERDR_CORE_DIR", "");
        assert_eq!(
            com(&[vazia, appdata], Some("/config")),
            Some("/roaming/herdr-core".into())
        );
        assert_eq!(com(&[], Some("/config")), Some("/config/herdr-core".into()));
        assert_eq!(com(&[], None), None);
    }

    #[test]
    fn que_modelo_existe() {
        let core = Pasta::nova();
        // O líder e as cópias que o Herdr faz de um modelo não são modelos.
        let outros = ["cto", "var-claude-opus-high"];
        for template in ["claude-dev", "deepseek-dev", "deepseek-pro-dev"]
            .iter()
            .chain(&outros)
        {
            gravar(core.join(format!("templates/{template}.md")), "");
        }
        let existem = || {
            assert_eq!(outros.map(|m| existe_modelo(&core, m)), [false, false]);
            let modelos = ["claude-dev", "deepseek-dev", "deepseek-pro-dev", "qwen-dev"];
            modelos.map(|m| existe_modelo(&core, m))
        };
        // Sem o models.json, ou com ele estragado, nenhum foi removido, como no herdr-models.
        assert_eq!(existem(), [true, true, true, false]);
        gravar(core.join("models.json"), "{");
        assert_eq!(existem(), [true, true, true, false]);
        gravar(core.join("models.json"), r#"{"removidos": ["deepseek"]}"#);
        assert_eq!(existem(), [true, false, true, false]);
    }

    #[test]
    fn onde_ficam_os_dados() {
        let com = |valor: Option<&str>| {
            let var = |nome: &str| valor.filter(|_| nome == "DUX_DADOS").map(OsString::from);
            pasta_dux(var, "/roaming".into())
        };
        for normal in [None, Some("")] {
            assert_eq!(com(normal), PathBuf::from("/roaming/dux"));
        }
        // O app publicado nunca sai da pasta da pessoa.
        let outra = match cfg!(debug_assertions) {
            true => "/teste",
            false => "/roaming/dux",
        };
        assert_eq!(com(Some("/teste")), PathBuf::from(outra));
    }
}
