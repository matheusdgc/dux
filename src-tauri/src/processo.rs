use std::ffi::OsStr;

use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Um processo filho do Dux: morre com quem o espera e não pisca uma janela de console.
pub fn comando(programa: impl AsRef<OsStr>) -> Command {
    let mut comando = solto(programa);
    comando.kill_on_drop(true);
    comando
}

/// Como o `comando`, mas continua se ninguém mais o espera, e depois que o Dux fecha.
pub fn solto(programa: impl AsRef<OsStr>) -> Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut comando = Command::new(programa);
    #[cfg(windows)]
    comando.creation_flags(CREATE_NO_WINDOW);
    comando
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// Sem a opção, o filho herda o console do teste ou, num app de janela, abre um visível.
    #[tokio::test]
    async fn filho_sem_janela() {
        let codigo = "import ctypes, os
k = ctypes.windll.kernel32
pids = (ctypes.c_uint * 64)()
n = k.GetConsoleProcessList(pids, 64)
print(k.GetConsoleWindow(), os.getppid() in pids[:n])";
        let saida = comando("python").args(["-c", codigo]).output().await;
        assert_eq!(saida.unwrap().stdout.trim_ascii(), b"0 False");
    }
}
