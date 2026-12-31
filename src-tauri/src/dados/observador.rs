//! Avisa quando as tarefas dos times ou as pausas mudam no disco.

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tokio::sync::mpsc;

/// O maior ritmo dos avisos.
const INTERVALO: Duration = Duration::from_millis(500);
/// O que os times gravam em cada projeto: as tarefas e as respostas aos pedidos.
const VIGIADAS: [&str; 2] = [".herdr/runs", ".herdr/pedidos"];
/// De quanto em quanto tempo `observar` procura uma das `VIGIADAS` que nasceu, sumiu ou voltou. Só olha se as
/// pastas existem: vigiar os pais delas traria os eventos do projeto inteiro.
const REVISAO: Duration = Duration::from_secs(5);

/// Avisa quando algo muda nas `VIGIADAS` de uma das pastas ou de uma frente dela (subpasta com
/// `.herdr/team.md`). Ao voltar, já está vigiando. Para quando o `Receiver` é largado.
pub fn observar(pastas: Vec<PathBuf>) -> mpsc::Receiver<()> {
    observar_a_cada(REVISAO, move || alvos(&pastas))
}

/// Avisa quando algo muda dentro de `pasta`, que pode ainda não existir.
pub fn observar_pasta(pasta: PathBuf) -> mpsc::Receiver<()> {
    observar_a_cada(INTERVALO, move || {
        let existe = pasta.is_dir().then(|| pasta.clone());
        existe.into_iter().collect()
    })
}

fn observar_a_cada(
    revisao: Duration,
    alvos: impl Fn() -> BTreeSet<PathBuf> + Send + 'static,
) -> mpsc::Receiver<()> {
    let (avisos, rx) = mpsc::channel(1);
    let (tx, eventos) = std::sync::mpsc::channel();
    // Sem vigia, o canal nasce fechado: quem ouve segue só com os outros gatilhos.
    let Ok(mut vigia) = notify::recommended_watcher(tx) else {
        return rx;
    };
    revisar(&mut vigia, alvos());
    std::thread::spawn(move || {
        let mut proxima_revisao = Instant::now() + revisao;
        let mut proximo_aviso = Instant::now();
        let mut mudou = false;
        while !avisos.is_closed() {
            let agora = Instant::now();
            if agora >= proxima_revisao {
                mudou |= revisar(&mut vigia, alvos());
                proxima_revisao = agora + revisao;
            }
            if mudou && agora >= proximo_aviso {
                // Se o canal está cheio, o aviso que ainda não leram vale por este.
                let _ = avisos.try_send(());
                mudou = false;
                proximo_aviso = agora + INTERVALO;
            }
            let ate = match mudou {
                true => proximo_aviso.min(proxima_revisao),
                false => proxima_revisao,
            };
            let espera = ate.saturating_duration_since(Instant::now());
            if let Ok(Ok(evento)) = eventos.recv_timeout(espera) {
                mudou |= !evento.kind.is_access();
            }
        }
    });
    rx
}

/// As `VIGIADAS` que existem agora.
fn alvos(pastas: &[PathBuf]) -> BTreeSet<PathBuf> {
    let mut alvos = BTreeSet::new();
    for pasta in pastas.iter().filter(|p| p.is_absolute()) {
        let filhas = std::fs::read_dir(pasta).into_iter().flatten().flatten();
        let frentes = filhas
            .map(|f| f.path())
            .filter(|f| f.join(".herdr/team.md").is_file());
        for projeto in frentes.chain([pasta.clone()]) {
            alvos.extend(VIGIADAS.map(|v| projeto.join(v)));
        }
    }
    alvos.retain(|a| a.is_dir());
    alvos
}

/// Acerta o que é vigiado com o que existe. Uma pasta apagada já saiu sozinha do `vigia`, e volta
/// aqui se for criada de novo. Diz se algo mudou.
fn revisar(vigia: &mut RecommendedWatcher, alvos: BTreeSet<PathBuf>) -> bool {
    let vigiados = vigia.watched_paths().unwrap_or_default();
    let vigiados: BTreeSet<_> = vigiados.into_iter().map(|v| v.path).collect();
    let mut mudou = false;
    for velho in vigiados.difference(&alvos) {
        mudou |= vigia.unwatch(velho).is_ok();
    }
    for novo in alvos.difference(&vigiados) {
        mudou |= vigia.watch(novo, RecursiveMode::Recursive).is_ok();
    }
    mudou
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use tokio::time::{sleep, timeout};

    use super::*;
    use crate::dados::arquivo::{arquivar, restaurar};
    use crate::dados::teste::Pasta;

    const RAPIDA: Duration = Duration::from_millis(100);

    fn observar_rapido(pastas: Vec<PathBuf>) -> mpsc::Receiver<()> {
        observar_a_cada(RAPIDA, move || alvos(&pastas))
    }

    /// Com folga: logo depois de compilar, a máquina atrasa. Quem mede o prazo é `pausa_nova_avisa_em_2_s`.
    async fn avisou(rx: &mut mpsc::Receiver<()>) -> bool {
        avisou_em(Duration::from_secs(15), rx).await
    }

    async fn quieto(rx: &mut mpsc::Receiver<()>) -> bool {
        !avisou_em(Duration::from_secs(3), rx).await
    }

    /// Se chega um aviso a tempo. Depois dele, espera os avisos da mesma mudança acabarem.
    async fn avisou_em(prazo: Duration, rx: &mut mpsc::Receiver<()>) -> bool {
        let chegou = timeout(prazo, rx.recv()).await == Ok(Some(()));
        while let Ok(Some(())) = timeout(INTERVALO * 2, rx.recv()).await {}
        chegou
    }

    fn criar_runs(pasta: &Path) {
        fs::create_dir_all(pasta.join(".herdr/runs/r1")).unwrap();
    }

    fn mudar(pasta: &Path) {
        fs::write(pasta.join(".herdr/runs/r1/back.md"), "x").unwrap();
    }

    #[tokio::test]
    async fn avisa_no_maximo_a_cada_500_ms() {
        let loja = Pasta::nova();
        criar_runs(&loja);
        let inicio = Instant::now();
        let mut rx = observar(vec![loja.to_path_buf()]);
        let escrita = async {
            for _ in 0..60 {
                mudar(&loja);
                sleep(Duration::from_millis(20)).await;
            }
            Instant::now()
        };
        let leitura = async {
            let mut vezes = Vec::new();
            while let Ok(Some(())) = timeout(Duration::from_secs(2), rx.recv()).await {
                vezes.push(Instant::now());
            }
            vezes
        };
        let (fim, vezes) = tokio::join!(escrita, leitura);
        // Conta em vez de medir cada intervalo: uma pausa da máquina junta dois avisos na leitura.
        let ultimo = *vezes.last().unwrap();
        let cabem = (ultimo - inicio).as_millis() / INTERVALO.as_millis() + 1;
        assert!(
            (3..=cabem).contains(&(vezes.len() as u128)),
            "{}",
            vezes.len()
        );
        assert!(ultimo + RAPIDA >= fim, "a última mudança ficou sem aviso");
    }

    #[tokio::test]
    async fn so_as_tarefas_do_projeto_e_das_frentes() {
        let loja = Pasta::nova();
        let marketing = loja.join("marketing");
        criar_runs(&loja);
        criar_runs(&marketing);
        fs::write(marketing.join(".herdr/team.md"), "area: marketing").unwrap();
        // Sem team.md não é uma frente.
        let solta = loja.join("node_modules");
        criar_runs(&solta);
        let mut rx = observar_rapido(vec![loja.to_path_buf()]);
        mudar(&marketing);
        assert!(avisou(&mut rx).await);
        // Um aviso atrasado da mudança anterior pode cair na primeira vez, não em todas.
        let mut calado = false;
        for _ in 0..3 {
            mudar(&solta);
            fs::write(loja.join("index.js"), "x").unwrap();
            calado = quieto(&mut rx).await;
            if calado {
                break;
            }
        }
        assert!(calado, "avisou de fora das tarefas");
        fs::write(solta.join(".herdr/team.md"), "area: x").unwrap();
        assert!(avisou(&mut rx).await, "a frente nova");
    }

    #[tokio::test]
    async fn a_resposta_a_um_pedido_avisa() {
        let loja = Pasta::nova();
        let marketing = loja.join("marketing");
        for projeto in [&*loja, &marketing] {
            fs::create_dir_all(projeto.join(".herdr/pedidos")).unwrap();
        }
        fs::write(marketing.join(".herdr/team.md"), "area: marketing").unwrap();
        let mut rx = observar_rapido(vec![loja.to_path_buf()]);
        for projeto in [&*loja, &marketing] {
            fs::write(projeto.join(".herdr/pedidos/p7k2-1.md"), "x").unwrap();
            assert!(avisou(&mut rx).await, "{}", projeto.display());
        }
    }

    /// A pasta das pausas: do disco ao aviso em até 2 s, exista ela ou não quando o Dux abre.
    #[tokio::test]
    async fn pausa_nova_avisa_em_2_s() {
        let core = Pasta::nova();
        let pausas = core.join("pausas");
        let mut rx = observar_pasta(pausas.clone());
        let prazo = Duration::from_secs(2);
        for _ in 0..2 {
            fs::create_dir(&pausas).unwrap();
            assert!(avisou_em(prazo, &mut rx).await, "a pasta nasceu");
            for nome in ["t1.json", "t2.json"] {
                fs::write(pausas.join(nome), "{}").unwrap();
                assert!(avisou_em(prazo, &mut rx).await, "{nome}");
            }
            fs::remove_dir_all(&pausas).unwrap();
            assert!(avisou_em(prazo, &mut rx).await, "a pasta sumiu");
        }
    }

    #[tokio::test]
    async fn pasta_que_nasce_some_e_volta() {
        let raiz = Pasta::nova();
        let (loja, padaria, vazia) = (raiz.join("loja"), raiz.join("padaria"), raiz.join("vazia"));
        criar_runs(&loja);
        fs::create_dir(&vazia).unwrap();
        let mut rx = observar_rapido(vec![padaria.clone(), vazia.clone(), loja.clone()]);
        assert!(quieto(&mut rx).await, "nada mudou");
        for nova in [&padaria, &vazia] {
            criar_runs(nova);
            assert!(avisou(&mut rx).await);
            mudar(nova);
            assert!(avisou(&mut rx).await);
        }
        fs::remove_dir_all(&padaria).unwrap();
        assert!(avisou(&mut rx).await);
        mudar(&loja);
        assert!(avisou(&mut rx).await, "a outra pasta segue");
        criar_runs(&padaria);
        assert!(avisou(&mut rx).await);
        mudar(&padaria);
        assert!(avisou(&mut rx).await, "a mesma pasta de volta");
    }

    #[tokio::test]
    async fn mover_para_o_arquivo_avisa_e_nao_prende() {
        let loja = Pasta::nova();
        criar_runs(&loja);
        mudar(&loja);
        let mut rx = observar(vec![loja.to_path_buf()]);
        let r1 = [loja.join(".herdr/runs/r1")];
        let guardada = arquivar(&r1, |_| Ok(())).unwrap();
        assert!(avisou(&mut rx).await, "arquivar");
        assert_eq!(restaurar(&guardada).unwrap(), r1);
        assert!(avisou(&mut rx).await, "restaurar");
        // A mesma pasta segue vigiada.
        mudar(&loja);
        assert!(avisou(&mut rx).await, "depois de voltar");
    }
}
