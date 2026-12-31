//! Uma raiz do motor só do teste: pasta, ambiente e agentes próprios. Ao sair, encerra o que abriu nela.

use std::ffi::OsString;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

#[allow(dead_code)]
#[path = "../../src/motor/ficha.rs"]
pub mod ficha;
#[allow(dead_code)]
#[path = "../../src/hc/quadro.rs"]
pub mod quadro;
#[allow(dead_code)]
#[path = "../../src/motor/sistema.rs"]
pub mod sistema;

use ficha::{Estado, Ficha};
use quadro::{Decodificador, Quadro, Tipo, codificar};
use sistema::Canal;

const VERSAO: &str = "0.7.1-teste";
/// Folgado de propósito: o PC pode estar compilando ao lado.
pub const PRAZO: Duration = Duration::from_secs(30);

pub struct BancaMotor {
    /// Tudo do teste: a raiz do motor, a casa do agente e o que ele registrou.
    pub pasta: PathBuf,
    pub raiz: PathBuf,
    /// A pasta de onde vem o `hc` do teste. Ele não pode sair antes da banca: é quem diz o que há para encerrar.
    pub versao: &'static str,
    ambiente: Vec<(&'static str, OsString)>,
}

pub struct Saida {
    pub cabeca: Value,
    /// A tela no ponto em que `bytes` começa.
    #[allow(dead_code)] // Só `motor_tela` a refaz.
    pub partida: Vec<u8>,
    pub bytes: Vec<u8>,
}

impl Saida {
    pub fn texto(&self) -> String {
        String::from_utf8_lossy(&self.bytes).into_owned()
    }

    /// Os números das linhas que o agente falso escreve em `rajada`.
    pub fn numeros(&self) -> Vec<u32> {
        self.texto()
            .lines()
            .filter_map(|l| l.split_once("linha ")?.1.get(..6)?.parse().ok())
            .collect()
    }
}

pub fn ate<T>(o_que: &str, mut tentar: impl FnMut() -> Option<T>) -> T {
    let limite = Instant::now() + PRAZO;
    loop {
        if let Some(t) = tentar() {
            return t;
        }
        assert!(Instant::now() < limite, "não aconteceu: {o_que}");
        thread::sleep(Duration::from_millis(20));
    }
}

/// A pasta do Git deste PC, a mesma pergunta que os testes do app fazem.
#[allow(dead_code)]
pub fn git() -> PathBuf {
    let saida = Command::new("git").arg("--exec-path").output().unwrap();
    let dentro = String::from_utf8(saida.stdout).unwrap();
    let dentro = Path::new(dentro.trim());
    let achado = dentro.ancestors().find(|p| p.join("bin/sh.exe").is_file());
    achado.expect("o Git para Windows").components().collect()
}

#[allow(dead_code)]
pub fn resposta(saida: &Output) -> Value {
    let erro = String::from_utf8_lossy(&saida.stderr);
    assert!(saida.status.success(), "{:?}: {erro}", saida.status);
    serde_json::from_slice(&saida.stdout).expect("um JSON")
}

/// O tipo e a mensagem de um `hc` recusado: na saída de erro, com código 1 e nada na outra.
#[allow(dead_code)]
pub fn recusa(saida: &Output) -> (String, String) {
    let erro = String::from_utf8_lossy(&saida.stderr);
    assert_eq!(
        (saida.status.code(), &*saida.stdout),
        (Some(1), &b""[..]),
        "{erro}"
    );
    let v: Value = serde_json::from_str(&erro).expect(&erro);
    let campo = |c: &str| v["error"][c].as_str().unwrap().to_owned();
    (campo("kind"), campo("message"))
}

impl BancaMotor {
    pub fn nova() -> Self {
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        // Espaço e acento, como no nome de muita pessoa.
        let pasta = std::env::temp_dir().join(format!("dux motor José {}-{n}", std::process::id()));
        let raiz = pasta.join("motor");
        let programa = raiz.join(VERSAO);
        let casa = pasta.join("casa");
        fs::create_dir_all(&programa).unwrap();
        fs::create_dir_all(&casa).unwrap();
        for copia in [
            programa.join("hc.exe"),
            programa.join("dux-motor.exe"),
            pasta.join("agente.exe"),
        ] {
            fs::copy(env!("CARGO_BIN_EXE_dux-motor"), copia).unwrap();
        }
        let sistema = PathBuf::from(std::env::var_os("SystemRoot").unwrap());
        let mut ambiente = vec![
            ("SystemRoot", sistema.clone().into_os_string()),
            ("ComSpec", sistema.join(r"System32\cmd.exe").into()),
            ("PATH", sistema.join("System32").into()),
        ];
        for nome in [
            "HOME",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "HERDR_CORE_DIR",
            "TEMP",
            "TMP",
        ] {
            ambiente.push((nome, casa.clone().into_os_string()));
        }
        BancaMotor {
            pasta,
            raiz,
            versao: VERSAO,
            ambiente,
        }
    }

    pub fn casa(&self) -> PathBuf {
        self.pasta.join("casa")
    }

    pub fn registro(&self) -> PathBuf {
        self.pasta.join("registro.txt")
    }

    pub fn hc_exe(&self) -> PathBuf {
        self.raiz.join(self.versao).join("hc.exe")
    }

    /// Só o ambiente da banca: nada do da pessoa chega ao motor.
    pub fn comando(&self, programa: impl AsRef<Path>) -> Command {
        let mut c = Command::new(programa.as_ref());
        c.env_clear()
            .envs(self.ambiente.iter().cloned())
            .env("AGENTE_REGISTRO", self.registro())
            .current_dir(self.casa());
        c
    }

    /// Por meio do `cmd`, como os agentes de verdade, que nunca são o primeiro processo do terminal.
    pub fn linha_do_agente(&self) -> String {
        format!(
            r#"cmd.exe /d /s /c ""{}"""#,
            self.pasta.join("agente.exe").display()
        )
    }

    pub fn pedido(&self, linha: &str) -> Vec<u8> {
        json!({"linha": linha, "cwd": self.casa()})
            .to_string()
            .into_bytes()
    }

    /// O `hc` como um script o chamaria. O Git deste PC está ao alcance pelo `git.exe`, como numa instalação comum.
    #[allow(dead_code)]
    pub fn hc(&self, args: &[&str]) -> Command {
        let sistema = std::env::var_os("SystemRoot").unwrap();
        let path = [git().join("cmd"), PathBuf::from(sistema).join("System32")];
        let mut c = self.comando(self.hc_exe());
        c.args(args)
            .env("PATH", std::env::join_paths(path).unwrap())
            .stdin(Stdio::null());
        c
    }

    /// A resposta de um `hc` que tem de dar certo, e logo: um que não volta não pode prender a suíte.
    #[allow(dead_code)]
    pub fn hc_json(&self, args: &[&str]) -> Value {
        let mut hc = self.hc(args);
        let hc = hc.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut hc = hc.spawn().unwrap();
        ate(&format!("hc {args:?}"), || hc.try_wait().unwrap());
        resposta(&hc.wait_with_output().unwrap())
    }

    pub fn abrir_por(&self, mut hc: Command, pedido: &[u8]) -> Output {
        let mut filho = hc
            .arg("abrir")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        // Quem termina sem ler o pedido fecha a entrada; a saída é que diz o que houve.
        let _ = filho.stdin.take().unwrap().write_all(pedido);
        filho.wait_with_output().unwrap()
    }

    pub fn abrir(&self, linha: &str, variaveis: &[(&str, &str)]) -> Ficha {
        let mut hc = self.comando(self.hc_exe());
        hc.envs(variaveis.iter().copied());
        let saida = self.abrir_por(hc, &self.pedido(linha));
        assert!(
            saida.status.success(),
            "abrir: {}",
            String::from_utf8_lossy(&saida.stderr)
        );
        serde_json::from_slice(&saida.stdout).expect("a ficha de quem abriu")
    }

    pub fn agente(&self, modo: &str) -> Ficha {
        self.abrir(&self.linha_do_agente(), &[("AGENTE_FALSO", modo)])
    }

    pub fn fichas(&self) -> Vec<Ficha> {
        let saida = self
            .comando(self.hc_exe())
            .arg("fichas")
            .output()
            .expect("hc fichas");
        serde_json::from_slice(&saida.stdout).expect("a lista de fichas")
    }

    pub fn ficha(&self, address: &str) -> Ficha {
        self.fichas()
            .into_iter()
            .find(|f| f.address == address)
            .expect("a ficha")
    }

    pub fn canal(&self, address: &str) -> String {
        ficha::canal(&self.raiz, address).unwrap()
    }

    pub fn pedir(&self, address: &str, pedido: Value) -> Value {
        self.pedir_com_bytes(address, pedido).cabeca
    }

    pub fn saida(&self, address: &str) -> Saida {
        self.pedir_com_bytes(address, json!({"op": "saida"}))
    }

    fn pedir_com_bytes(&self, address: &str, pedido: Value) -> Saida {
        let mut canal = Canal::ligar(&self.canal(address), PRAZO).expect("ligar no segurador");
        canal
            .write_all(&codificar(&Quadro {
                canal: 0,
                tipo: Tipo::Data,
                dados: pedido.to_string().into_bytes(),
            }))
            .unwrap();
        let mut decodificador = Decodificador::default();
        let mut pedaco = vec![0; 65536];
        let mut cabeca = None;
        let mut bytes = Vec::new();
        loop {
            let n = canal.read(&mut pedaco).unwrap();
            assert!(n > 0, "o segurador fechou o canal sem responder");
            for q in decodificador.alimentar(&pedaco[..n]).unwrap() {
                if q.canal == 0 {
                    cabeca = Some(serde_json::from_slice::<Value>(&q.dados).unwrap());
                } else {
                    bytes.extend(q.dados);
                }
            }
            if let Some(c) = &cabeca
                && bytes.len() as u64 == c["bytes"].as_u64().unwrap_or(0)
            {
                let partida = c["partida"].as_u64().unwrap_or(0) as usize;
                return Saida {
                    partida: bytes.drain(..partida).collect(),
                    cabeca: cabeca.unwrap(),
                    bytes,
                };
            }
        }
    }

    pub fn digitar(&self, address: &str, texto: &str) {
        assert_eq!(
            self.pedir(address, json!({"op": "digitar", "texto": texto})),
            json!({})
        );
    }

    pub fn ate_mostrar(&self, address: &str, trecho: &str) -> Saida {
        ate(trecho, || {
            Some(self.saida(address)).filter(|s| s.texto().contains(trecho))
        })
    }

    /// Espera o segurador sair: a ficha fica pronta antes, e o canal some junto com ele.
    pub fn ate_terminar(&self, f: &Ficha) -> Ficha {
        ate("o segurador sair", || {
            (!sistema::prova::vivo(f.processo)).then_some(())
        });
        self.ficha(&f.address)
    }
}

/// À força e só aquele processo, por número.
pub fn matar(processo: u32) {
    let _ = Command::new("taskkill")
        .args(["/F", "/PID", &processo.to_string()])
        .output();
}

impl Drop for BancaMotor {
    fn drop(&mut self) {
        let mut sobrou = Vec::new();
        for f in self.fichas() {
            if !matches!(f.state, Estado::Starting | Estado::Live) {
                continue;
            }
            if let Ok(mut canal) = Canal::ligar(&self.canal(&f.address), PRAZO) {
                let _ = canal.write_all(&codificar(&Quadro {
                    canal: 0,
                    tipo: Tipo::Data,
                    dados: br#"{"op":"encerrar"}"#.to_vec(),
                }));
            }
            let limite = Instant::now() + PRAZO;
            while sistema::prova::vivo(f.processo) {
                if Instant::now() > limite {
                    matar(f.processo);
                    sobrou.push(f.address);
                    break;
                }
                thread::sleep(Duration::from_millis(20));
            }
        }
        // O Windows solta o executável um instante depois de o processo sair.
        let limite = Instant::now() + PRAZO;
        while fs::remove_dir_all(&self.pasta).is_err() && self.pasta.exists() {
            if Instant::now() > limite {
                sobrou.push(format!("a pasta {}", self.pasta.display()));
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        if !thread::panicking() {
            assert!(sobrou.is_empty(), "não encerrou: {sobrou:?}");
        }
    }
}
