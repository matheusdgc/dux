use std::ffi::OsStr;
#[cfg(windows)]
use std::io::{self, ErrorKind};
#[cfg(windows)]
use std::os::windows::io::{FromRawHandle, OwnedHandle};
#[cfg(windows)]
use std::ptr::null;

#[cfg(windows)]
use tokio::process::Child;
use tokio::process::Command;
#[cfg(windows)]
use windows_sys::Win32::System::JobObjects::*;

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

/// Prende o processo ao que devolve: largado, ou com o fim do Dux por qualquer caminho, o Windows encerra o processo.
/// O `kill_on_drop` não roda quando o app fecha, atualiza ou é morto. Só ele fica preso: os que ele abrir, não.
#[cfg(windows)]
pub fn prender(filho: &Child) -> io::Result<OwnedHandle> {
    let Some(processo) = filho.raw_handle() else {
        return Err(ErrorKind::NotFound.into());
    };
    let mut limites = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limites.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
    let conferir = |deu| match deu {
        0 => Err(io::Error::last_os_error()),
        _ => Ok(()),
    };
    // SAFETY: o grupo é novo e tem um dono só, `limites` tem o tipo e o tamanho ditos, e `filho` segura `processo` aberto.
    unsafe {
        let h = CreateJobObjectW(null(), null());
        if h.is_null() {
            return Err(io::Error::last_os_error());
        }
        let grupo = OwnedHandle::from_raw_handle(h);
        conferir(SetInformationJobObject(
            h,
            JobObjectExtendedLimitInformation,
            (&raw const limites).cast(),
            size_of_val(&limites) as u32,
        ))?;
        conferir(AssignProcessToJobObject(h, processo))?;
        Ok(grupo)
    }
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
