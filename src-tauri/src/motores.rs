//! Os dois motores com que o app fala ao mesmo tempo: o Herdr da pessoa e o do próprio Dux, em teste.

use std::ffi::OsStr;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use tokio::sync::{OnceCell, watch};
use tokio::time::timeout;

use crate::dados::estado::insistir;
use crate::hc::ligacao::{Ligacao, Nucleo};
use crate::processo::comando;

/// O `hc` é o que os agentes e os scripts chamam. O instalador só traz o outro.
const PROGRAMAS: [&str; 2] = ["dux-motor.exe", "hc.exe"];
/// Onde a pasta de uma versão nasce, antes de ter o nome dela.
const NOVA: &str = "novo";
const PRAZO: Duration = Duration::from_secs(30);

const HC_NA_FRENTE: &str =
    "Há um hc na pasta bin do seu usuário, e ele passaria na frente do motor do Dux.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Motor {
    Herdr,
    Dux,
}

/// O motor do Dux numera os terminais dele `d1`, `d2`..., e o Herdr nunca usa esse começo.
pub fn motor_de(address: &str) -> Motor {
    match address.strip_prefix('d') {
        Some(n) if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => Motor::Dux,
        _ => Motor::Herdr,
    }
}

/// O motivo como a pessoa o lê: os textos do `hc` falam no Herdr, e o deste terminal pode ser o do Dux.
pub fn dito(motor: Motor, motivo: String) -> String {
    match motor {
        Motor::Herdr => motivo,
        Motor::Dux => motivo.replace("Herdr", "motor do Dux"),
    }
}

/// Deixa o programa desta versão na pasta dela e devolve o `hc.exe`. A pasta aparece inteira ou não aparece, e uma que
/// já existe nunca é regravada: pode haver um agente rodando nela.
pub fn preparar(raiz: &Path, origem: &Path, versao: &str) -> Result<PathBuf, String> {
    let programa = fs::read(origem).map_err(|e| match e.kind() {
        io::ErrorKind::NotFound => "Não achei o motor do Dux. Instale o Dux de novo.".to_owned(),
        _ => nao_preparou(e),
    })?;
    // Só no desenvolvimento a mesma versão muda de conteúdo.
    let nomes = (2..).map(|n| format!("{versao}-{n}"));
    for nome in [versao.to_owned()].into_iter().chain(nomes) {
        let pasta = raiz.join(nome);
        let igual = |p: &str| fs::read(pasta.join(p)).is_ok_and(|b| b == programa);
        if !pasta.exists() {
            criar(&raiz.join(NOVA), &pasta, &programa).map_err(nao_preparou)?;
        } else if !PROGRAMAS.into_iter().all(igual) {
            continue;
        }
        return Ok(pasta.join("hc.exe"));
    }
    unreachable!("os nomes não acabam")
}

fn nao_preparou(e: io::Error) -> String {
    format!("Não deu para preparar o motor do Dux: {e}")
}

fn criar(nova: &Path, pasta: &Path, programa: &[u8]) -> io::Result<()> {
    let tentar = || {
        fs::create_dir_all(nova)?;
        for nome in PROGRAMAS {
            fs::write(nova.join(nome), programa)?;
        }
        insistir(|| fs::rename(nova, pasta))
    };
    let fim = tentar();
    if fim.is_err() {
        // Num disco cheio, a metade gravada só atrapalharia.
        _ = apagar(nova);
    }
    fim
}

/// Só o que é nosso: com qualquer outro arquivo dentro, a pasta fica.
fn apagar(pasta: &Path) -> io::Result<()> {
    for nome in PROGRAMAS {
        _ = fs::remove_file(pasta.join(nome));
    }
    fs::remove_dir(pasta)
}

/// As fichas dos terminais do motor do Dux, sem abrir processo nenhum.
fn fichas(raiz: &Path) -> Vec<PathBuf> {
    let arquivos = fs::read_dir(raiz.join("terminais"));
    let arquivos = arquivos.into_iter().flatten().flatten().map(|a| a.path());
    let e_ficha = |a: &PathBuf| {
        let nome = a.file_stem().and_then(OsStr::to_str).unwrap_or_default();
        a.extension() == Some(OsStr::new("json")) && motor_de(nome) == Motor::Dux
    };
    arquivos.filter(e_ficha).collect()
}

/// Limpa o que os agentes que já terminaram deixaram: as fichas velhas, e as versões que ninguém mais usa. Sem ficha
/// nenhuma, não abre processo.
pub async fn arrumar(raiz: &Path, versao: &str) {
    let mut hc = raiz.join(versao).join("hc.exe");
    if !hc.exists() {
        // Com a opção desligada, o Dux novo não prepara a pasta dele só para limpar.
        let outra = versoes(raiz).into_iter().next();
        hc = outra.map_or(hc, |v| raiz.join(v).join("hc.exe"));
    }
    arrumar_com(raiz, versao, &[hc.as_os_str()]).await;
}

/// `hc` é o programa e o que vem antes do subcomando.
async fn arrumar_com(raiz: &Path, versao: &str, hc: &[&OsStr]) {
    let lista;
    let mut em_uso = Vec::new();
    if !fichas(raiz).is_empty() {
        rodar(hc, &["arrumar"]).await;
        lista = rodar(hc, &["ls"]).await;
        // Sem saber quem está vivo, nada sai.
        let Some(vivos) = lista.as_ref().and_then(|l| l["terminals"].as_array()) else {
            return;
        };
        let campo =
            |c: &str| -> Option<Vec<&str>> { vivos.iter().map(|t| t[c].as_str()).collect() };
        let (Some(enderecos), Some(versoes)) = (campo("address"), campo("versao")) else {
            return;
        };
        if vivos.iter().all(|t| t["name"] == "herdr-watch") {
            // Sem mais ninguém, ele não tem o que vigiar.
            for endereco in enderecos {
                if rodar(hc, &["kill", endereco]).await.is_none() {
                    return;
                }
            }
        } else {
            em_uso = versoes;
        }
    }
    // As `-2` desta versão também ficam: uma delas pode ser a de agora.
    let atual = |v: &str| {
        v.strip_prefix(versao)
            .is_some_and(|r| r.is_empty() || r.starts_with('-'))
    };
    for v in versoes(raiz) {
        let pasta = raiz.join(&v);
        // O Windows não deixa escrever num programa que está rodando.
        let livre = |p: &str| File::options().write(true).open(pasta.join(p)).is_ok();
        if !atual(&v) && !em_uso.contains(&&*v) && PROGRAMAS.into_iter().all(livre) {
            _ = apagar(&pasta);
        }
    }
}

/// As pastas que só têm os nossos dois programas.
fn versoes(raiz: &Path) -> Vec<String> {
    let nomes = |pasta: &Path| -> Vec<String> {
        let dentro = fs::read_dir(pasta).into_iter().flatten().flatten();
        let mut nomes: Vec<_> = dentro
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        nomes.sort();
        nomes
    };
    let mut pastas = nomes(raiz);
    pastas.retain(|v| v != NOVA && nomes(&raiz.join(v)) == PROGRAMAS);
    pastas
}

async fn rodar(hc: &[&OsStr], args: &[&str]) -> Option<Value> {
    let mut comando = comando(hc[0]);
    comando.args(&hc[1..]).args(args).stdin(Stdio::null());
    let saida = timeout(PRAZO, comando.output()).await.ok()?.ok()?;
    let resposta = serde_json::from_slice(&saida.stdout).ok()?;
    saida.status.success().then_some(resposta)
}

/// O motor do Dux: onde ele fica, e a ligação com ele depois de pronto.
pub struct MotorDux {
    pub raiz: PathBuf,
    /// O programa que veio no instalador.
    origem: PathBuf,
    pub versao: String,
    /// A pasta da pessoa.
    casa: PathBuf,
    pronto: OnceCell<Ligacao>,
    /// Vale até a pasta ficar pronta. Sem o programa ali, tudo o que passa por ela dá erro.
    antes: Ligacao,
    /// Se os líderes novos abrem nele.
    pub ligado: watch::Sender<bool>,
}

impl MotorDux {
    pub fn novo(raiz: PathBuf, origem: PathBuf, versao: String, casa: PathBuf) -> MotorDux {
        let hc = raiz.join(&versao).join("hc.exe");
        MotorDux {
            raiz,
            origem,
            versao,
            casa,
            pronto: OnceCell::new(),
            antes: Ligacao::nova(Nucleo::do_motor(hc)),
            ligado: Default::default(),
        }
    }

    pub fn ligacao(&self) -> &Ligacao {
        self.pronto.get().unwrap_or(&self.antes)
    }

    /// A ligação com a pasta desta versão já preparada.
    pub async fn pronta(&self) -> Result<&Ligacao, String> {
        let preparada = || async {
            let (raiz, origem) = (self.raiz.clone(), self.origem.clone());
            let versao = self.versao.clone();
            let preparar = move || preparar(&raiz, &origem, &versao);
            let hc = tauri::async_runtime::spawn_blocking(preparar).await;
            let hc = hc.map_err(|e| e.to_string())??;
            Ok(Ligacao::nova(Nucleo::do_motor(hc)))
        };
        self.pronto.get_or_try_init(preparada).await
    }

    /// O `~/bin` vem antes de tudo no bash dos agentes, e um `hc` ali falaria com o Herdr.
    pub fn sem_outro_hc(&self) -> Result<(), String> {
        let outro = |nome| self.casa.join("bin").join(nome).exists();
        match ["hc", "hc.exe"].into_iter().any(outro) {
            true => Err(HC_NA_FRENTE.into()),
            false => Ok(()),
        }
    }

    /// Se é preciso falar com ele: ligado, ou com um agente que ficou de antes.
    pub fn em_uso(&self) -> bool {
        let terminou = |f: &PathBuf| {
            let ficha: Value = serde_json::from_slice(&fs::read(f).ok()?).ok()?;
            Some(ficha["state"] == "finished")
        };
        *self.ligado.borrow() || fichas(&self.raiz).iter().any(|f| terminou(f) != Some(true))
    }
}

#[cfg(test)]
pub(crate) mod teste {
    use super::*;

    /// O motor numa raiz só do teste, com este hc no lugar do dele. Sem nenhum, ele não tem de onde se copiar.
    pub fn motor(pasta: &Path, hc: Option<Nucleo>) -> MotorDux {
        let (raiz, origem) = (pasta.join("motor"), pasta.join("nao-existe.exe"));
        MotorDux {
            pronto: OnceCell::new_with(hc.map(Ligacao::nova)),
            ..MotorDux::novo(raiz, origem, "0.7.1".into(), pasta.join("casa"))
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::dados::teste::{Pasta, gravar};
    use crate::hc::ligacao::teste::registro;

    #[test]
    fn o_endereco_diz_o_motor() {
        for dux in ["d1", "d12", "d0"] {
            assert_eq!(motor_de(dux), Motor::Dux, "{dux}");
        }
        for herdr in [
            "t1", "", "d", "dux", "d1a", "d-1", "D1", "novo-0", "1", "d１",
        ] {
            assert_eq!(motor_de(herdr), Motor::Herdr, "{herdr}");
        }
    }

    fn nomes(pasta: &Path) -> Vec<String> {
        let nomes = fs::read_dir(pasta).into_iter().flatten().flatten();
        let mut nomes: Vec<_> = nomes
            .map(|e| e.file_name().into_string().unwrap())
            .collect();
        nomes.sort();
        nomes
    }

    #[test]
    fn preparar_a_pasta_da_versao() {
        let pasta = Pasta::nova();
        let (raiz, origem) = (pasta.join("José 1/motor"), pasta.join("dux-motor.exe"));
        fs::write(&origem, "um").unwrap();
        let hc = preparar(&raiz, &origem, "0.7.1").unwrap();
        assert_eq!(hc, raiz.join("0.7.1").join("hc.exe"));
        assert_eq!(nomes(&raiz.join("0.7.1")), ["dux-motor.exe", "hc.exe"]);
        for nome in ["dux-motor.exe", "hc.exe"] {
            assert_eq!(fs::read(raiz.join("0.7.1").join(nome)).unwrap(), b"um");
        }
        // De novo, não regrava: ela pode estar em uso.
        let quando = || fs::metadata(&hc).unwrap().modified().unwrap();
        let (antes, preso) = (quando(), File::open(&hc).unwrap());
        assert_eq!(preparar(&raiz, &origem, "0.7.1").unwrap(), hc);
        assert_eq!(quando(), antes);
        drop(preso);
        // Outra compilação da mesma versão.
        fs::write(&origem, "dois").unwrap();
        let outra = raiz.join("0.7.1-2").join("hc.exe");
        for _ in 0..2 {
            assert_eq!(preparar(&raiz, &origem, "0.7.1").unwrap(), outra);
        }
        assert_eq!(fs::read(&hc).unwrap(), b"um");
        assert_eq!(nomes(&raiz), ["0.7.1", "0.7.1-2"]);
    }

    /// Ou a pasta aparece inteira, ou não aparece.
    #[test]
    fn preparar_que_falha_nao_deixa_metade() {
        let pasta = Pasta::nova();
        let (raiz, origem) = (pasta.join("motor"), pasta.join("dux-motor.exe"));
        let falta = preparar(&raiz, &origem, "0.7.1").unwrap_err();
        assert_eq!(falta, "Não achei o motor do Dux. Instale o Dux de novo.");
        fs::write(&origem, "um").unwrap();
        // Como num disco cheio: o primeiro programa entra, e o segundo não.
        fs::create_dir_all(raiz.join("novo/dux-motor.exe")).unwrap();
        let falha = preparar(&raiz, &origem, "0.7.1").unwrap_err();
        let comeco = "Não deu para preparar o motor do Dux: ";
        assert!(falha.starts_with(comeco), "{falha}");
        assert!(!raiz.join("0.7.1").exists());
        // O que sobrou de uma queda no meio não atrapalha a próxima.
        fs::remove_dir(raiz.join("novo/dux-motor.exe")).unwrap();
        fs::write(raiz.join("novo/hc.exe"), "metade").unwrap();
        let hc = preparar(&raiz, &origem, "0.7.1").unwrap();
        assert_eq!(fs::read(hc).unwrap(), b"um");
        assert_eq!(nomes(&raiz), ["0.7.1"]);
    }

    /// Arruma com o hc falso, e devolve o que ele recebeu.
    async fn arrumar_com_falso(pasta: &Path, vivos: Value) -> Vec<String> {
        let comandos = json!({"arrumar": {}, "kill": {}, "ls": vivos});
        let roteiro = json!({"registro": pasta.join("registro"), "comandos": comandos}).to_string();
        let script = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/falso_hc.py");
        let hc = ["python", script, &roteiro].map(OsStr::new);
        arrumar_com(&pasta.join("motor"), "0.7.2", &hc).await;
        registro(pasta)
    }

    fn versoes(pasta: &Path, quais: &[&str]) {
        for v in quais {
            for nome in ["hc.exe", "dux-motor.exe"] {
                gravar(pasta.join("motor").join(v).join(nome), "x");
            }
        }
    }

    #[tokio::test]
    async fn arrumar_sem_terminal_nao_abre_processo() {
        let pasta = Pasta::nova();
        assert!(arrumar_com_falso(&pasta, json!(null)).await.is_empty());
        assert!(!pasta.join("motor").exists(), "criou a pasta");

        versoes(&pasta, &["0.7.1", "0.7.2", "novo"]);
        let raiz = pasta.join("motor");
        gravar(raiz.join("terminais/d3.id"), "");
        gravar(raiz.join("terminais/d3.fim.txt"), "");
        // Nada disto é uma versão nossa.
        gravar(raiz.join("0.6.0/hc.exe"), "x");
        gravar(raiz.join("0.6.0/notas.txt"), "da pessoa");
        gravar(raiz.join("solto.txt"), "da pessoa");
        fs::create_dir(raiz.join("vazia")).unwrap();
        assert!(arrumar_com_falso(&pasta, json!(null)).await.is_empty());
        let ficam = ["0.6.0", "0.7.2", "novo", "solto.txt", "terminais", "vazia"];
        assert_eq!(nomes(&raiz), ficam);
        assert_eq!(nomes(&raiz.join("0.6.0")), ["hc.exe", "notas.txt"]);
    }

    #[tokio::test]
    async fn arrumar_deixa_as_versoes_em_uso() {
        let pasta = Pasta::nova();
        versoes(&pasta, &["0.7.0", "0.7.1", "0.7.2"]);
        let raiz = pasta.join("motor");
        gravar(raiz.join("terminais/d3.json"), "{}");
        let watch = json!({"address": "d4", "name": "herdr-watch", "versao": "0.7.2"});
        let lider = json!({"address": "d3", "name": "cto-loja", "versao": "0.7.1"});
        // Sem saber quem está vivo, nada sai.
        for estranho in [json!(null), json!({"terminals": [{"address": "d3"}]})] {
            arrumar_com_falso(&pasta, estranho).await;
            assert_eq!(nomes(&raiz).len(), 4);
        }
        fs::remove_file(pasta.join("registro")).unwrap();
        let recebeu = arrumar_com_falso(&pasta, json!({"terminals": [lider, watch]})).await;
        assert_eq!(recebeu, ["arrumar", "ls"]);
        assert_eq!(nomes(&raiz), ["0.7.1", "0.7.2", "terminais"]);
        // O vigia sozinho não tem o que vigiar.
        fs::remove_file(pasta.join("registro")).unwrap();
        let recebeu = arrumar_com_falso(&pasta, json!({"terminals": [watch]})).await;
        assert_eq!(recebeu, ["arrumar", "ls", "kill d4"]);
        assert_eq!(nomes(&raiz), ["0.7.2", "terminais"]);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn um_programa_preso_deixa_a_versao_inteira() {
        use std::os::windows::fs::OpenOptionsExt;
        let pasta = Pasta::nova();
        versoes(&pasta, &["0.7.1", "0.7.2"]);
        let velha = pasta.join("motor/0.7.1");
        for nome in ["hc.exe", "dux-motor.exe"] {
            let mut abrir = File::options();
            let preso = abrir.read(true).share_mode(1).open(velha.join(nome));
            arrumar_com_falso(&pasta, json!(null)).await;
            assert_eq!(nomes(&velha), ["dux-motor.exe", "hc.exe"], "{nome}");
            drop(preso);
        }
        arrumar_com_falso(&pasta, json!(null)).await;
        assert!(!velha.exists());
    }
}
