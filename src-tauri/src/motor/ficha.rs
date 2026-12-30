//! A ficha de cada terminal, em `terminais/d12.json`. Só o segurador dono escreve; qualquer um lê.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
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
            Err(_) if tentativas < 400 => {
                tentativas += 1;
                thread::sleep(Duration::from_millis(5));
            }
            r => return r,
        }
    }
}

pub fn apagar(address: &str) -> io::Result<()> {
    fs::remove_file(arquivo(address))
}

/// A ficha como está no disco. Nada se não existe ou se está estragada.
pub fn ler(address: &str) -> Option<Ficha> {
    serde_json::from_slice(&fs::read(arquivo(address)).ok()?).ok()
}

/// Todas as fichas inteiras, na ordem dos números.
pub fn ler_todas() -> Vec<Ficha> {
    let raiz = raiz();
    let mut todos: Vec<u64> = numeros(&terminais(&raiz), "json")
        .map(Iterator::collect)
        .unwrap_or_default();
    todos.sort_unstable();
    todos
        .into_iter()
        .filter_map(|n| {
            let address = format!("d{n}");
            let f = ler(&address)?;
            if !matches!(f.state, Estado::Starting | Estado::Live)
                || Canal::existe(&canal(&raiz, &address).ok()?)
            {
                return Some(f);
            }
            // Pode ter terminado entre as duas perguntas: a ficha é gravada antes de o canal sumir.
            let mut f = ler(&address)?;
            if matches!(f.state, Estado::Starting | Estado::Live) {
                f.state = Estado::Lost;
                // Ninguém mais trabalha nem espera ali.
                (f.status, f.status_kind) = (None, None);
            }
            Some(f)
        })
        .collect()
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
