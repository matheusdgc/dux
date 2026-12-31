//! A ficha de cada terminal, em `terminais/d12.json`. Só o segurador dono escreve; qualquer um lê.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use std::{env, fs, io, thread, time::Duration};

use serde::{Deserialize, Serialize};

use super::sistema::Canal;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Estado {
    Starting,
    Live,
    Finished,
    /// A ficha diz viva e o canal não existe: o segurador caiu. Nunca é gravado, só lido.
    Lost,
}

/// Nunca guarda linha de comando, variável, mensagem de estado nem texto da tela.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ficha {
    pub address: String,
    pub name: Option<String>,
    pub state: Estado,
    pub status: Option<String>,
    pub status_kind: Option<String>,
    pub status_ms: Option<u64>,
    pub turn: u64,
    pub template: Option<String>,
    pub parent: Option<String>,
    pub cwd: String,
    pub labels: BTreeMap<String, String>,
    pub created_ms: u64,
    pub finished_ms: Option<u64>,
    pub exit_code: Option<u32>,
    pub cols: u16,
    pub rows: u16,
    pub versao: String,
    /// O número do segurador no Windows.
    pub processo: u32,
    /// Falso: o Windows não deixou sair do grupo de quem abriu, e o terminal fecha junto com ele.
    pub solto: bool,
}

/// `motor\<versão>\hc.exe`: a pasta vem do próprio caminho, nunca de uma variável.
pub fn raiz() -> PathBuf {
    acima_do_programa(2)
}

pub fn versao() -> String {
    let pasta = acima_do_programa(1);
    pasta
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

fn acima_do_programa(niveis: usize) -> PathBuf {
    let programa = env::current_exe().expect("o Windows diz onde está o programa");
    programa
        .ancestors()
        .nth(niveis)
        .expect("o programa fica em motor\\<versão>")
        .to_path_buf()
}

fn terminais(raiz: &Path) -> PathBuf {
    raiz.join("terminais")
}

/// As últimas linhas de quem terminou, em texto. É o único lugar em que o motor põe no disco o que havia na tela.
const FIM: &str = "fim.txt";
const TRAVA: &str = "marcas.trava";
/// Quanto a ficha e o texto de quem terminou ficam.
const UM_DIA_MS: u64 = 24 * 60 * 60 * 1000;

fn fim(raiz: &Path, address: &str) -> PathBuf {
    terminais(raiz).join(format!("{address}.{FIM}"))
}

fn arquivo(address: &str) -> PathBuf {
    terminais(&raiz()).join(format!("{address}.json"))
}

/// O nome do canal de um terminal. Leva 8 letras tiradas do caminho da raiz, para duas raízes não se misturarem.
pub fn canal(raiz: &Path, address: &str) -> io::Result<String> {
    // O mesmo lugar pode chegar escrito de vários jeitos: maiúsculas, nome curto, barra.
    let caminho = fs::canonicalize(raiz)?.to_string_lossy().to_lowercase();
    let mut soma = caminho.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |s, b| {
        (s ^ u64::from(b)).wrapping_mul(0x100_0000_01b3)
    });
    let mut letras = String::new();
    for _ in 0..8 {
        letras.push(char::from(b'a' + (soma % 26) as u8));
        soma /= 26;
    }
    Ok(format!(r"\\.\pipe\dux-{letras}-{address}"))
}

pub fn novo_id() -> io::Result<String> {
    novo_id_em(&raiz())
}

/// Um endereço que nunca foi usado nesta raiz. A marca `d12.id` fica depois de a ficha sair.
pub fn novo_id_em(raiz: &Path) -> io::Result<String> {
    let pasta = terminais(raiz);
    fs::create_dir_all(&pasta)?;
    // Vários podem criar marcas juntos, mas não enquanto `arrumar` as tira: um número apagado entre a conta e a criação
    // voltaria a ser usado. O Windows solta a trava quando o arquivo fecha.
    let trava = fs::File::create(pasta.join(TRAVA))?;
    trava.lock_shared()?;
    let mut n = numeros(&pasta, "id")?.max().unwrap_or(0);
    loop {
        n += 1;
        // Só um consegue criar cada marca: quem perde tenta a seguinte.
        match fs::File::create_new(pasta.join(format!("d{n}.id"))) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            r => return r.map(|_| format!("d{n}")),
        }
    }
}

fn numeros(pasta: &Path, extensao: &'static str) -> io::Result<impl Iterator<Item = u64>> {
    Ok(fs::read_dir(pasta)?.filter_map(move |e| {
        let nome = e.ok()?.file_name();
        let (n, ext) = nome.to_str()?.strip_prefix('d')?.split_once('.')?;
        (ext == extensao).then(|| n.parse().ok())?
    }))
}

/// Troca a ficha por inteiro: quem lê vê a antiga ou a nova, nunca metade.
pub fn gravar(f: &Ficha) -> io::Result<()> {
    trocar(&arquivo(&f.address), &serde_json::to_vec(f)?)
}

fn trocar(destino: &Path, bytes: &[u8]) -> io::Result<()> {
    let novo = destino.with_extension("novo");
    let mut arquivo = fs::File::create(&novo)?;
    arquivo.write_all(bytes)?;
    // Sem isto, uma queda de energia logo depois da troca pode deixar a ficha vazia.
    arquivo.sync_all()?;
    drop(arquivo);
    // Um leitor que não divide o arquivo, como o Python, impede a troca enquanto lê.
    let mut tentativas = 0;
    loop {
        match fs::rename(&novo, destino) {
            // Sem o novo não há o que esperar: outro processo já fez a mesma troca.
            Err(e) if tentativas < 400 && e.kind() != io::ErrorKind::NotFound => {
                tentativas += 1;
                thread::sleep(Duration::from_millis(5));
            }
            r => return r,
        }
    }
}

/// O texto sai primeiro: se um programa o segura, a ficha fica para se tentar de novo.
pub fn apagar(address: &str) -> io::Result<()> {
    let texto = fim(&raiz(), address);
    for caminho in [texto.with_extension("novo"), texto] {
        match fs::remove_file(caminho) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    fs::remove_file(arquivo(address))
}

pub fn gravar_fim(address: &str, texto: &str) -> io::Result<()> {
    trocar(&fim(&raiz(), address), texto.as_bytes())
}

pub fn ler_fim(address: &str) -> io::Result<String> {
    fs::read_to_string(fim(&raiz(), address))
}

/// Apaga o que sobrou de quem terminou há mais de um dia. Quem ainda roda não é tocado, nem o que não é nosso. O que não
/// der agora fica para a próxima vez.
pub fn arrumar(agora_ms: u64) {
    let pasta = terminais(&raiz());
    for f in ler_todas() {
        if matches!(f.state, Estado::Starting | Estado::Live) {
            continue;
        }
        match f.finished_ms {
            Some(t) if t <= agora_ms => {
                if agora_ms - t > UM_DIA_MS {
                    let _ = apagar(&f.address);
                }
            }
            // Caiu sem dizer quando, ou o relógio andou para trás: o dia conta a partir de agora.
            _ => {
                if let Some(mut f) = ler(&f.address) {
                    f.finished_ms = Some(agora_ms);
                    let _ = gravar(&f);
                }
            }
        }
    }
    // Um texto sem ficha que o explique: só a hora do arquivo diz a idade dele.
    for extensao in [FIM, "fim.novo"] {
        for n in numeros(&pasta, extensao).into_iter().flatten() {
            let address = format!("d{n}");
            let texto = pasta.join(format!("{address}.{extensao}"));
            let velho = || {
                let mudou = fs::metadata(&texto).and_then(|m| m.modified()).ok()?;
                let mudou = mudou.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
                Some(agora_ms.abs_diff(mudou) > UM_DIA_MS)
            };
            if !arquivo(&address).exists() || ler(&address).is_none() && velho() == Some(true) {
                let _ = fs::remove_file(texto);
            }
        }
    }
    let trava = fs::File::create(pasta.join(TRAVA));
    if !trava.is_ok_and(|t| t.try_lock().is_ok()) {
        return;
    }
    let marcas: Vec<u64> = numeros(&pasta, "id").into_iter().flatten().collect();
    let maior = marcas.iter().max();
    for n in marcas.iter().filter(|n| Some(*n) != maior) {
        let _ = fs::remove_file(pasta.join(format!("d{n}.id")));
    }
}

/// A ficha como está no disco. Nada se não existe ou se está estragada.
pub fn ler(address: &str) -> Option<Ficha> {
    serde_json::from_slice(&fs::read(arquivo(address)).ok()?).ok()
}

/// A marca de cada ficha no disco, sem abrir nenhuma: muda quando a ficha é trocada.
#[allow(dead_code)] // Os testes incluem este arquivo sem a ponte.
pub fn marcas() -> io::Result<BTreeMap<String, (SystemTime, u64)>> {
    let mut marcas = BTreeMap::new();
    let pasta = match fs::read_dir(terminais(&raiz())) {
        // Nenhum terminal abriu ainda.
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(marcas),
        p => p?,
    };
    for e in pasta {
        let e = e?;
        let nome = e.file_name();
        let address = nome.to_str().and_then(|n| n.strip_suffix(".json"));
        let numero = address.and_then(|a| a.strip_prefix('d')?.parse::<u64>().ok());
        if let (Some(address), Some(_)) = (address, numero) {
            let m = e.metadata()?;
            marcas.insert(address.to_owned(), (m.modified()?, m.len()));
        }
    }
    Ok(marcas)
}

/// A ficha, conferida: `Lost` se ela diz viva e o segurador não está mais lá.
pub fn conferida(address: &str) -> Option<Ficha> {
    let aberta = |f: &Ficha| matches!(f.state, Estado::Starting | Estado::Live);
    let f = ler(address)?;
    if !aberta(&f) || Canal::existe(&canal(&raiz(), address).ok()?) {
        return Some(f);
    }
    // Pode ter terminado entre as duas perguntas: a ficha é gravada antes de o canal sumir.
    let mut f = ler(address)?;
    if aberta(&f) {
        f.state = Estado::Lost;
        // Ninguém mais trabalha nem espera ali.
        (f.status, f.status_kind) = (None, None);
    }
    Some(f)
}

/// Todas as fichas inteiras, na ordem dos números.
pub fn ler_todas() -> Vec<Ficha> {
    let mut todos: Vec<u64> = numeros(&terminais(&raiz()), "json")
        .map(Iterator::collect)
        .unwrap_or_default();
    todos.sort_unstable();
    let fichas = todos.into_iter().map(|n| conferida(&format!("d{n}")));
    fichas.flatten().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;

    #[test]
    fn troca_com_alguem_lendo() {
        let destino = env::temp_dir().join(format!("dux-ficha-{}.json", std::process::id()));
        fs::write(&destino, "antiga").unwrap();
        // Como o `open` do Python: lê sem deixar ninguém trocar.
        let leitor = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&destino)
            .unwrap();
        thread::scope(|s| {
            let troca = s.spawn(|| trocar(&destino, b"nova"));
            thread::sleep(Duration::from_millis(100));
            assert_eq!(fs::read(&destino).unwrap(), b"antiga");
            drop(leitor);
            troca.join().unwrap().unwrap();
        });
        assert_eq!(fs::read(&destino).unwrap(), b"nova");
        assert!(!destino.with_extension("novo").exists());
        fs::remove_file(destino).unwrap();
    }

    #[test]
    fn canal_diz_a_raiz() {
        let temp = env::temp_dir();
        let nome = canal(&temp, "d12").unwrap();
        let letras = nome
            .strip_prefix(r"\\.\pipe\dux-")
            .and_then(|r| r.strip_suffix("-d12"))
            .unwrap();
        assert!(letras.len() == 8 && letras.bytes().all(|b| b.is_ascii_lowercase()));
        let maiuscula = temp.to_string_lossy().to_uppercase();
        assert_eq!(canal(Path::new(&maiuscula), "d12").unwrap(), nome);
        assert_ne!(canal(temp.parent().unwrap(), "d12").unwrap(), nome);
    }
}
