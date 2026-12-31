//! A única divisa com o Windows: terminal, canal e processos. Outro sistema troca só este arquivo.

use std::ffi::{OsStr, c_void};
use std::fs::{File, OpenOptions};
use std::io::{self, PipeReader, Write};
use std::mem;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsHandle, AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::ptr::{null, null_mut};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use windows_sys::Wdk::System::Threading::{NtQueryInformationProcess, PROCESSINFOCLASS};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::Authorization::*;
use windows_sys::Win32::Security::*;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::Console::*;
use windows_sys::Win32::System::Diagnostics::ToolHelp::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Pipes::*;
use windows_sys::Win32::System::Threading::*;
use windows_sys::core::BOOL;

/// Texto como o Windows pede. Um zero no meio cortaria o resto calado.
fn largo(texto: impl AsRef<OsStr>) -> io::Result<Vec<u16>> {
    let mut v: Vec<u16> = texto.as_ref().encode_wide().collect();
    if v.contains(&0) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    v.push(0);
    Ok(v)
}

fn conferir(deu: BOOL) -> io::Result<()> {
    if deu == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

// ---- Terminal

/// O máximo de cada mensagem para o Windows. Ele lê até 4096 bytes por vez, e nas versões antigas 256: uma mensagem que
/// não coubesse na leitura fecharia o terminal.
const POR_LEITURA: usize = 256;

/// Onde cortar um texto grande sem partir uma letra nem uma sequência ESC: antes da última que começa no pedaço.
pub fn corte(texto: &str, limite: usize) -> usize {
    let fim = texto.floor_char_boundary(limite);
    if fim == texto.len() {
        return fim;
    }
    texto[..fim].rfind('\x1b').filter(|&i| i > 0).unwrap_or(fim)
}

/// O cano do que se digita. O Windows desiste de uma sequência ESC que não termina na mesma leitura, e o agente recebe
/// só o resto dela. Num cano comum ele lê o que houver; neste, cada leitura é uma escrita, nem menos nem mais.
fn cano_de_mensagens() -> io::Result<(OwnedHandle, File)> {
    let hora = SystemTime::UNIX_EPOCH.elapsed().unwrap_or_default();
    let nome = format!(
        r"\\.\pipe\dux-teclas-{}-{}",
        std::process::id(),
        hora.as_nanos()
    );
    let modo = PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE;
    // Pequeno como o comum: num maior, o Enter de um recado alcançaria o texto que ainda espera.
    let le = ponta(&largo(&nome)?, FILE_FLAG_FIRST_PIPE_INSTANCE, modo, 4096)?;
    Ok((le, OpenOptions::new().write(true).open(nome)?))
}

struct Pseudo(HPCON);

impl Drop for Pseudo {
    fn drop(&mut self) {
        // SAFETY: o valor veio de CreatePseudoConsole e só este dono o fecha, uma vez.
        unsafe { ClosePseudoConsole(self.0) }
    }
}

pub struct Console {
    /// Vazio depois de `fechar`: mudar o tamanho de um terminal fechado leria memória solta.
    pseudo: Mutex<Option<Pseudo>>,
    entrada: Mutex<File>,
    agente: OwnedHandle,
    /// O agente e tudo o que ele abriu. Só serve para `recolher` saber quem são.
    grupo: OwnedHandle,
}

impl Console {
    /// O terminal com o programa dentro, e a saída dele, que alguém precisa ler até o fim.
    pub fn abrir(
        linha: &str,
        pasta: &Path,
        ambiente: &[(String, String)],
        cols: u16,
        rows: u16,
    ) -> io::Result<(Console, PipeReader)> {
        let bloco = bloco_do_ambiente(ambiente)?;
        let (entra, entrada) = cano_de_mensagens()?;
        let (saida, sai) = io::pipe()?;
        let mut hpc = 0;
        // SAFETY: os dois canos estão abertos, e `hpc` recebe o resultado.
        let r = unsafe {
            // Quem nasceu ignorando o Ctrl+C passaria isso ao agente.
            SetConsoleCtrlHandler(None, 0);
            CreatePseudoConsole(
                tamanho(cols, rows),
                entra.as_raw_handle(),
                sai.as_raw_handle(),
                0,
                &mut hpc,
            )
        };
        if r < 0 {
            return Err(io::Error::from_raw_os_error(r));
        }
        let pseudo = Pseudo(hpc);
        // Sem marca nenhuma. Encerrar o grupo levaria um servidor que o agente deixou rodando, e deixar sair o
        // esvaziaria: o `sh` do Git tira do grupo tudo o que abre, sempre que pode.
        let grupo = novo_grupo(0)?;
        let herda = Herda::Terminal(pseudo.0, &grupo);
        let (agente, _) = criar_processo(linha, pasta, Some(&bloco), 0, herda)?;
        let console = Console {
            pseudo: Mutex::new(Some(pseudo)),
            entrada: Mutex::new(entrada),
            agente,
            grupo,
        };
        Ok((console, saida))
    }

    /// Inteiro, sem se misturar com o de outro.
    pub fn escrever(&self, mut texto: &str) -> io::Result<()> {
        let mut entrada = self.entrada.lock().unwrap();
        while !texto.is_empty() {
            let (parte, resto) = texto.split_at(corte(texto, POR_LEITURA));
            entrada.write_all(parte.as_bytes())?;
            texto = resto;
        }
        Ok(())
    }

    pub fn redimensionar(&self, cols: u16, rows: u16) -> io::Result<()> {
        if let Some(p) = &*self.pseudo.lock().unwrap() {
            // SAFETY: a trava garante que o terminal segue aberto durante a chamada.
            let r = unsafe { ResizePseudoConsole(p.0, tamanho(cols, rows)) };
            if r < 0 {
                return Err(io::Error::from_raw_os_error(r));
            }
        }
        Ok(())
    }

    /// Encerra o programa à força. Se ele já saiu, não faz nada.
    pub fn encerrar(&self) {
        // SAFETY: `agente` é nosso e está aberto.
        unsafe { TerminateProcess(self.agente.as_raw_handle(), 1) };
    }

    /// Espera o programa sair e diz o código dele.
    pub fn esperar(&self) -> u32 {
        esperar(&self.agente)
    }

    /// Encerra quem mais estiver no terminal. A saída chega ao fim depois que todos saem.
    pub fn fechar(&self) {
        esvaziar(&self.pseudo);
    }

    /// Encerra quem ficou preso no fim. Sempre, quem nasceu e não começou: todo programa nasce parado, e se quem o
    /// abriu morre antes de soltá-lo, ninguém mais o solta. Com `ligados`, também quem segue neste terminal: o aviso
    /// de fim só chega a quem já se ligou. Quem se soltou do terminal continua.
    /// Diz se ainda há alguém nascendo.
    pub fn recolher(&self, ligados: bool) -> bool {
        let daqui = ligacao(&self.agente);
        let mut nascendo = false;
        for numero in membros(&self.grupo).unwrap_or_default() {
            let acesso =
                PROCESS_TERMINATE | PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION;
            let Ok(p) = abrir_processo(numero, acesso) else {
                continue;
            };
            let sai = match ligacao(&p) {
                Ligacao::Nenhuma => false,
                Ligacao::Terminal(t) => ligados && daqui == Ligacao::Terminal(t),
                Ligacao::Nascendo(criador) => {
                    let sozinho = !vive_desde_antes(criador, &p) && parado(numero);
                    nascendo |= !sozinho;
                    sozinho
                }
            };
            let mut nosso = 0;
            // SAFETY: os dois estão abertos. O número pode ter mudado de dono desde a lista, e por isso a pergunta.
            unsafe {
                if sai
                    && IsProcessInJob(p.as_raw_handle(), self.grupo.as_raw_handle(), &mut nosso)
                        != 0
                    && nosso != 0
                {
                    TerminateProcess(p.as_raw_handle(), 1);
                    // Só depois de sair ele solta a pasta.
                    WaitForSingleObject(p.as_raw_handle(), 1000);
                }
            }
        }
        nascendo
    }
}

/// Solta a trava antes de fechar. Até o Windows 11 23H2, fechar o terminal espera alguém ler a saída toda, e quem lê
/// pode estar esperando uma mudança de tamanho, que espera esta trava.
fn esvaziar<T>(guardado: &Mutex<Option<T>>) {
    let tirado = guardado.lock().unwrap().take();
    drop(tirado);
}

fn tamanho(cols: u16, rows: u16) -> COORD {
    COORD {
        X: cols as i16,
        Y: rows as i16,
    }
}

/// `NOME=valor`, cada um com seu zero, em ordem de nome como o Windows pede, e um zero no fim.
fn bloco_do_ambiente(ambiente: &[(String, String)]) -> io::Result<Vec<u16>> {
    let mut em_ordem: Vec<_> = ambiente.iter().collect();
    em_ordem.sort_by_cached_key(|(nome, _)| nome.to_uppercase());
    let mut bloco = Vec::new();
    for (nome, valor) in em_ordem {
        bloco.extend(largo(format!("{nome}={valor}"))?);
    }
    if bloco.is_empty() {
        bloco.push(0);
    }
    bloco.push(0);
    Ok(bloco)
}

// ---- Processos

fn novo_grupo(marcas: JOB_OBJECT_LIMIT) -> io::Result<OwnedHandle> {
    let mut limites = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limites.BasicLimitInformation.LimitFlags = marcas;
    // SAFETY: o grupo é novo e tem um dono só; `limites` tem o tipo e o tamanho ditos.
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
        Ok(grupo)
    }
}

enum Herda<'a> {
    /// O terminal, e o grupo em que o filho já nasce.
    Terminal(HPCON, &'a OwnedHandle),
    /// Só este cano vira a entrada do filho. Nenhum outro aberto por nós vai junto: um deles pode ser a saída que
    /// alguém lê até o fim, e o filho a seguraria aberta.
    Entrada(&'a PipeReader),
}

fn criar_processo(
    linha: &str,
    pasta: &Path,
    ambiente: Option<&[u16]>,
    marcas: PROCESS_CREATION_FLAGS,
    herda: Herda,
) -> io::Result<(OwnedHandle, u32)> {
    let mut linha = largo(linha)?;
    let pasta = largo(pasta)?;
    let (entrada, grupo) = match &herda {
        Herda::Terminal(_, grupo) => (null_mut(), grupo.as_raw_handle()),
        Herda::Entrada(cano) => (cano.as_raw_handle(), null_mut()),
    };
    let atributos: &[(u32, *const c_void, usize)] = match &herda {
        Herda::Terminal(hpc, _) => &[
            (
                PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
                *hpc as *const c_void,
                size_of::<HPCON>(),
            ),
            (
                PROC_THREAD_ATTRIBUTE_JOB_LIST,
                (&raw const grupo).cast(),
                size_of::<HANDLE>(),
            ),
        ],
        Herda::Entrada(_) => &[(
            PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
            (&raw const entrada).cast(),
            size_of::<HANDLE>(),
        )],
    };
    let quantos = atributos.len() as u32;
    let mut quanto = 0;
    // SAFETY: sem lista, a chamada só diz quantos bytes ela ocupa.
    unsafe { InitializeProcThreadAttributeList(null_mut(), quantos, 0, &mut quanto) };
    let mut espaco = vec![0usize; quanto.div_ceil(size_of::<usize>())];
    let lista: LPPROC_THREAD_ATTRIBUTE_LIST = espaco.as_mut_ptr().cast();
    // SAFETY: `espaco` tem o tamanho pedido, alinhado, e vive até o fim da função.
    conferir(unsafe { InitializeProcThreadAttributeList(lista, quantos, 0, &mut quanto) })?;

    let inicio = STARTUPINFOEXW {
        StartupInfo: STARTUPINFOW {
            cb: size_of::<STARTUPINFOEXW>() as u32,
            // Sem isto, o filho herdaria a saída redirecionada de quem nos abriu.
            dwFlags: STARTF_USESTDHANDLES,
            hStdInput: entrada,
            ..Default::default()
        },
        lpAttributeList: lista,
    };
    let mut novo = PROCESS_INFORMATION::default();
    // SAFETY: a lista foi iniciada; `entrada`, `grupo`, `linha`, `pasta` e o ambiente vivem até o fim da função, e os textos
    // terminam em zero. DeleteProcThreadAttributeList roda uma vez, depois do último uso.
    let deu = unsafe {
        let deu = atributos.iter().try_for_each(|&(atributo, valor, bytes)| {
            conferir(UpdateProcThreadAttribute(
                lista,
                0,
                atributo as usize,
                valor,
                bytes,
                null_mut(),
                null(),
            ))
        });
        let deu = deu.and_then(|()| {
            conferir(CreateProcessW(
                null(),
                linha.as_mut_ptr(),
                null(),
                null(),
                matches!(herda, Herda::Entrada(_)).into(),
                marcas | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                ambiente.map_or(null(), |a| a.as_ptr().cast()),
                pasta.as_ptr(),
                &inicio.StartupInfo,
                &mut novo,
            ))
        });
        DeleteProcThreadAttributeList(lista);
        deu
    };
    deu?;
    // SAFETY: CreateProcessW acabou de entregar os dois, e ninguém mais os fecha.
    let (processo, _linha) = unsafe {
        (
            OwnedHandle::from_raw_handle(novo.hProcess),
            OwnedHandle::from_raw_handle(novo.hThread),
        )
    };
    Ok((processo, novo.dwProcessId))
}

/// Abre um processo que segue vivo quando quem o abriu termina, e entrega `entrada` a ele. Quem chama deve sair logo:
/// encerrar uma árvore de processos alcança os filhos de quem ainda vive.
/// `args` são palavras simples: aparecem na lista de processos e não levam nada da pessoa.
/// Devolve o processo, e não o número: por um número não se acha quem já terminou.
pub fn soltar(exe: &Path, args: &[&str], entrada: &[u8]) -> io::Result<OwnedHandle> {
    let (cano, mut nosso) = io::pipe()?;
    // SAFETY: `cano` está aberto e é nosso.
    conferir(unsafe {
        SetHandleInformation(
            cano.as_raw_handle(),
            HANDLE_FLAG_INHERIT,
            HANDLE_FLAG_INHERIT,
        )
    })?;
    let linha = format!("\"{}\" {}", exe.display(), args.join(" "));
    // A pasta do programa: a de quem chamou ficaria presa enquanto o terminal vivesse.
    let pasta = exe.parent().unwrap_or(exe);
    let criar = |marcas| {
        criar_processo(
            &linha,
            pasta,
            None,
            marcas | DETACHED_PROCESS,
            Herda::Entrada(&cano),
        )
    };
    let (processo, _) = match criar(CREATE_BREAKAWAY_FROM_JOB) {
        // O grupo não deixa sair. Abre assim mesmo, e o novo processo diz isso em `fora_do_grupo`.
        Err(e) if e.raw_os_error() == Some(ERROR_ACCESS_DENIED as i32) => criar(0),
        r => r,
    }?;
    drop(cano);
    nosso.write_all(entrada)?;
    Ok(processo)
}

/// Quem lê a saída deste programa ainda está lá. Um pedaço vazio não chega a quem lê, e o Windows recusa se não há mais
/// ninguém.
#[allow(dead_code)] // Os testes incluem este arquivo sem o comando `hc`.
pub fn saida_aberta() -> bool {
    let saida = io::stdout().as_handle().try_clone_to_owned();
    saida.is_ok_and(|s| File::from(s).write(&[]).is_ok())
}

/// Este processo não cai com o grupo de ninguém. Sair do grupo mais próximo pode não bastar: pode haver outro por fora.
pub fn fora_do_grupo() -> io::Result<bool> {
    let mut em_grupo = 0;
    // SAFETY: o apelido deste processo não se fecha, e `em_grupo` recebe o resultado.
    conferir(unsafe { IsProcessInJob(GetCurrentProcess(), null_mut(), &mut em_grupo) })?;
    Ok(em_grupo == 0)
}

/// Espera o processo terminar e diz o código dele.
pub fn esperar(processo: &OwnedHandle) -> u32 {
    let mut codigo = 0;
    // SAFETY: `processo` está aberto durante as duas chamadas, e `codigo` recebe o resultado.
    unsafe {
        WaitForSingleObject(processo.as_raw_handle(), INFINITE);
        GetExitCodeProcess(processo.as_raw_handle(), &mut codigo);
    }
    codigo
}

fn abrir_processo(numero: u32, acesso: PROCESS_ACCESS_RIGHTS) -> io::Result<OwnedHandle> {
    // SAFETY: a chamada só lê números, e quem recebe é o único dono.
    unsafe {
        let h = OpenProcess(acesso, 0, numero);
        if h.is_null() {
            return Err(io::Error::last_os_error());
        }
        Ok(OwnedHandle::from_raw_handle(h))
    }
}

/// Os processos vivos de um grupo.
fn membros(grupo: &OwnedHandle) -> io::Result<Vec<u32>> {
    const COMECO: usize =
        mem::offset_of!(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList) / size_of::<usize>();
    let mut lista = vec![0usize; 256];
    loop {
        // SAFETY: `lista` tem o tamanho dito, e o alinhamento da estrutura.
        let deu = conferir(unsafe {
            QueryInformationJobObject(
                grupo.as_raw_handle(),
                JobObjectBasicProcessIdList,
                lista.as_mut_ptr().cast(),
                size_of_val(&*lista) as u32,
                null_mut(),
            )
        });
        match deu {
            Err(e) if e.raw_os_error() == Some(ERROR_MORE_DATA as i32) => {
                lista = vec![0; lista.len() * 2];
            }
            Err(e) => return Err(e),
            Ok(()) => {
                // SAFETY: a chamada preencheu o começo, que cabe em `lista`.
                let cabeca = unsafe { &*lista.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>() };
                let quantos = cabeca.NumberOfProcessIdsInList as usize;
                return Ok(lista[COMECO..][..quantos]
                    .iter()
                    .map(|n| *n as u32)
                    .collect());
            }
        }
    }
}

#[derive(PartialEq)]
enum Ligacao {
    /// O número de quem cuida do terminal dele.
    Terminal(usize),
    /// Ainda não chegou a se ligar. O número é o de quem o abriu.
    Nascendo(u32),
    /// Não tem terminal, ou o Windows não diz.
    Nenhuma,
}

/// A que terminal um processo está ligado. A outra forma, `AttachConsole`, pode ficar presa a um terminal que fecha.
fn ligacao(processo: &OwnedHandle) -> Ligacao {
    // Fora da documentação; conferido no Windows 11 25H2. Onde for outro, ninguém é encerrado aqui, e o fim ainda chega.
    const PROCESS_CONSOLE_HOST_PROCESS: PROCESSINFOCLASS = 49;
    let mut resposta = 0usize;
    // SAFETY: `processo` está aberto, e `resposta` tem o tamanho dito.
    let r = unsafe {
        NtQueryInformationProcess(
            processo.as_raw_handle(),
            PROCESS_CONSOLE_HOST_PROCESS,
            (&raw mut resposta).cast(),
            size_of_val(&resposta) as u32,
            null_mut(),
        )
    };
    // Os dois bits de baixo dizem de quem é o número.
    match (r, resposta & !3, resposta & 3) {
        (0, 1.., 1) => Ligacao::Terminal(resposta),
        (0, criador @ 1.., 2) => Ligacao::Nascendo(criador as u32),
        _ => Ligacao::Nenhuma,
    }
}

/// O processo não começou, ou alguém o parou: nenhuma linha dele anda.
fn parado(processo: u32) -> bool {
    let linhas = linhas_de(processo).unwrap_or_default();
    !linhas.is_empty()
        && linhas.iter().all(|linha| {
            // SAFETY: a linha está aberta. A conta de paradas volta ao que era logo em seguida.
            unsafe {
                match SuspendThread(linha.as_raw_handle()) {
                    u32::MAX => false,
                    antes => {
                        ResumeThread(linha.as_raw_handle());
                        antes > 0
                    }
                }
            }
        })
}

/// `numero` ainda é de quem abriu `filho`, e não de outro que o herdou depois.
fn vive_desde_antes(numero: u32, filho: &OwnedHandle) -> bool {
    let acesso = PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION;
    match abrir_processo(numero, acesso) {
        Ok(p) => {
            // SAFETY: `p` está aberto.
            let vive = unsafe { WaitForSingleObject(p.as_raw_handle(), 0) } == WAIT_TIMEOUT;
            vive && nascimento(&p) <= nascimento(filho)
        }
        // Existe, só não é nosso.
        Err(e) => e.raw_os_error() == Some(ERROR_ACCESS_DENIED as i32),
    }
}

fn nascimento(processo: &OwnedHandle) -> u64 {
    let [mut nasceu, mut resto @ ..] = [FILETIME::default(); 4];
    let [saiu, nucleo, programa] = &mut resto;
    // SAFETY: `processo` está aberto, e os quatro recebem o resultado.
    unsafe {
        GetProcessTimes(
            processo.as_raw_handle(),
            &mut nasceu,
            saiu,
            nucleo,
            programa,
        )
    };
    u64::from(nasceu.dwHighDateTime) << 32 | u64::from(nasceu.dwLowDateTime)
}

/// As linhas de execução de um processo.
fn linhas_de(processo: u32) -> io::Result<Vec<OwnedHandle>> {
    let mut linhas = Vec::new();
    // SAFETY: a foto e cada linha têm um dono só, que as fecha; `uma` tem o tamanho dito em `dwSize`.
    unsafe {
        let h = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if h == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let foto = OwnedHandle::from_raw_handle(h);
        let mut uma = THREADENTRY32 {
            dwSize: size_of::<THREADENTRY32>() as u32,
            ..Default::default()
        };
        let mut ha = Thread32First(foto.as_raw_handle(), &mut uma);
        while ha != 0 {
            if uma.th32OwnerProcessID == processo {
                let linha = OpenThread(THREAD_SUSPEND_RESUME, 0, uma.th32ThreadID);
                if !linha.is_null() {
                    linhas.push(OwnedHandle::from_raw_handle(linha));
                }
            }
            ha = Thread32Next(foto.as_raw_handle(), &mut uma);
        }
    }
    Ok(linhas)
}

// ---- Canal

/// O lado do dono. O Windows recusa um segundo dono do mesmo nome, e solta o nome se este processo cair.
pub struct Canal {
    nome: Vec<u16>,
    espera: OwnedHandle,
}

impl Canal {
    pub fn criar(nome: &str) -> io::Result<Canal> {
        let nome = largo(nome)?;
        let espera = ponta(&nome, FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_TYPE_BYTE, 65536)?;
        Ok(Canal { nome, espera })
    }

    /// Espera alguém ligar. Se falhar, pode ser chamado de novo sem perder quem já ligou.
    pub fn aceitar(&mut self) -> io::Result<File> {
        // SAFETY: `espera` está aberta e é síncrona, por isso não leva OVERLAPPED.
        if let Err(e) =
            conferir(unsafe { ConnectNamedPipe(self.espera.as_raw_handle(), null_mut()) })
        {
            // Ligou antes da chamada, ou ligou e já saiu: a leitura dirá.
            let ligou = [ERROR_PIPE_CONNECTED, ERROR_NO_DATA].map(|c| Some(c as i32));
            if !ligou.contains(&e.raw_os_error()) {
                return Err(e);
            }
        }
        // A próxima ponta nasce antes de soltar esta: o nome nunca fica sem dono.
        let proxima = ponta(&self.nome, 0, PIPE_TYPE_BYTE, 65536)?;
        Ok(mem::replace(&mut self.espera, proxima).into())
    }

    /// O lado de quem pede. Se todas as pontas estão ocupadas, insiste até o prazo.
    pub fn ligar(nome: &str, prazo: Duration) -> io::Result<File> {
        let limite = Instant::now() + prazo;
        let canal = loop {
            match OpenOptions::new()
                .read(true)
                .write(true)
                // O dono do canal sabe quem ligou, mas não pode agir em nome dele.
                .security_qos_flags(SECURITY_IDENTIFICATION)
                .open(nome)
            {
                Err(e)
                    if e.raw_os_error() == Some(ERROR_PIPE_BUSY as i32)
                        && Instant::now() < limite =>
                {
                    thread::sleep(Duration::from_millis(5));
                }
                r => break r?,
            }
        };
        // Sem segurador vivo, outra conta deste PC poderia criar o nome e receber o que se digita.
        if !e_do_usuario(&canal)? {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(canal)
    }

    /// Quem ligou ainda está do outro lado. Só olha: não tira nada do canal.
    pub fn ligado(quem: &File) -> bool {
        // SAFETY: `quem` está aberto, e tudo o que a chamada poderia preencher vai nulo.
        let deu = unsafe {
            PeekNamedPipe(
                quem.as_raw_handle(),
                null_mut(),
                0,
                null_mut(),
                null_mut(),
                null_mut(),
            )
        };
        deu != 0
    }

    /// Pergunta só pelo nome, sem ligar.
    pub fn existe(nome: &str) -> bool {
        let Ok(nome) = largo(nome) else { return false };
        // SAFETY: `nome` termina em zero e vive durante a chamada.
        let deu = conferir(unsafe { WaitNamedPipeW(nome.as_ptr(), 1) });
        // Ocupado também existe.
        !matches!(deu, Err(e) if e.kind() == io::ErrorKind::NotFound)
    }
}

/// Só o usuário atual entra. Sem lista, o padrão do Windows deixa Todos lerem. A última parte recusa programas de
/// baixa confiança do mesmo usuário, como um navegador.
fn ponta(
    nome: &[u16],
    marca: FILE_FLAGS_AND_ATTRIBUTES,
    modo: NAMED_PIPE_MODE,
    espaco: u32,
) -> io::Result<OwnedHandle> {
    let eu = Usuario::atual()?.texto()?;
    let regra = largo(format!("O:{eu}D:P(A;;GA;;;{eu})S:(ML;;NWNR;;;ME)"))?;
    let mut descritor = null_mut();
    // SAFETY: `regra` termina em zero, e `descritor` recebe um bloco que LocalFree devolve abaixo.
    conferir(unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            regra.as_ptr(),
            SDDL_REVISION_1,
            &mut descritor,
            null_mut(),
        )
    })?;
    let seguranca = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: descritor,
        bInheritHandle: 0,
    };
    // SAFETY: `nome` termina em zero (só `largo` o faz), e `seguranca` vive durante a chamada. O erro é lido antes de
    // LocalFree, que roda uma vez.
    unsafe {
        let h = CreateNamedPipeW(
            nome.as_ptr(),
            PIPE_ACCESS_DUPLEX | marca,
            modo | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            PIPE_UNLIMITED_INSTANCES,
            espaco,
            espaco,
            0,
            &seguranca,
        );
        let r = if h == INVALID_HANDLE_VALUE {
            Err(io::Error::last_os_error())
        } else {
            Ok(OwnedHandle::from_raw_handle(h))
        };
        LocalFree(descritor);
        r
    }
}

/// Um TOKEN_USER e, logo depois dele, a conta para onde ele aponta.
struct Usuario(Vec<u64>);

impl Usuario {
    fn atual() -> io::Result<Usuario> {
        let mut cracha = null_mut();
        // SAFETY: `cracha` recebe um valor novo, que passa a ter um dono só.
        let cracha = unsafe {
            conferir(OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_QUERY,
                &mut cracha,
            ))?;
            OwnedHandle::from_raw_handle(cracha)
        };
        // 256 bytes: sobra para a estrutura e a maior conta possível, de 68.
        let mut espaco = vec![0u64; 32];
        let mut usado = 0;
        // SAFETY: o tamanho dito é o de `espaco`, que tem o alinhamento de ponteiro que a estrutura pede.
        conferir(unsafe {
            GetTokenInformation(
                cracha.as_raw_handle(),
                TokenUser,
                espaco.as_mut_ptr().cast(),
                256,
                &mut usado,
            )
        })?;
        Ok(Usuario(espaco))
    }

    fn conta(&self) -> PSID {
        // SAFETY: `atual` preencheu o começo do espaço com um TOKEN_USER.
        unsafe { (*self.0.as_ptr().cast::<TOKEN_USER>()).User.Sid }
    }

    fn texto(&self) -> io::Result<String> {
        let mut texto = null_mut();
        // SAFETY: a conta vive em `self`, e `texto` recebe um bloco que `do_windows` devolve.
        unsafe {
            conferir(ConvertSidToStringSidW(self.conta(), &mut texto))?;
            Ok(do_windows(texto))
        }
    }
}

/// # Safety
/// `texto` termina em zero e foi reservado pelo Windows com LocalAlloc. Fica solto depois da chamada.
unsafe fn do_windows(texto: *mut u16) -> String {
    // SAFETY: quem chama garante o zero no fim e que ninguém mais usa o bloco.
    unsafe {
        let tamanho = (0..).take_while(|i| *texto.add(*i) != 0).count();
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(texto, tamanho));
        LocalFree(texto.cast());
        s
    }
}

fn e_do_usuario(canal: &File) -> io::Result<bool> {
    let eu = Usuario::atual()?;
    let (mut dono, mut descritor) = (null_mut(), null_mut());
    // SAFETY: `canal` está aberto; `dono` aponta para dentro de `descritor`, solto depois da comparação.
    unsafe {
        let erro = GetSecurityInfo(
            canal.as_raw_handle(),
            SE_KERNEL_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &mut dono,
            null_mut(),
            null_mut(),
            null_mut(),
            &mut descritor,
        );
        if erro != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(erro as i32));
        }
        let igual = EqualSid(dono, eu.conta()) != 0;
        LocalFree(descritor);
        Ok(igual)
    }
}

/// Para o agente falso: ler o teclado tecla a tecla e escrever cores, como os agentes de verdade.
#[cfg(debug_assertions)]
#[allow(dead_code)] // Os testes incluem este arquivo sem o agente falso.
pub fn terminal_cru() {
    // SAFETY: só mudam o modo do terminal deste processo; sem terminal, falham sem efeito.
    unsafe {
        SetConsoleMode(
            GetStdHandle(STD_INPUT_HANDLE),
            ENABLE_VIRTUAL_TERMINAL_INPUT,
        );
        SetConsoleMode(
            GetStdHandle(STD_OUTPUT_HANDLE),
            ENABLE_PROCESSED_OUTPUT
                | ENABLE_WRAP_AT_EOL_OUTPUT
                | ENABLE_VIRTUAL_TERMINAL_PROCESSING,
        );
    }
}

/// Para o agente falso: o que o Windows tem na memória do terminal deste processo, fileira por fileira. Cada célula é um
/// símbolo e a cor; a segunda metade de um símbolo largo vem vazia.
#[cfg(debug_assertions)]
#[allow(dead_code)] // Os testes incluem este arquivo sem o agente falso.
pub fn foto() -> io::Result<Vec<Vec<(String, u16)>>> {
    let mut conta = CONSOLE_SCREEN_BUFFER_INFO::default();
    // SAFETY: o valor é o da saída deste processo, e `conta` recebe o resultado.
    let tela = unsafe {
        let tela = GetStdHandle(STD_OUTPUT_HANDLE);
        conferir(GetConsoleScreenBufferInfo(tela, &mut conta))?;
        tela
    };
    let cols = conta.dwSize.X as usize;
    let fileira = |y| {
        let (mut letras, mut cores) = (vec![0_u16; cols], vec![0_u16; cols]);
        let (mut lidas, comeco) = (0, COORD { X: 0, Y: y });
        // SAFETY: os dois blocos têm uma posição por coluna, e é esse o tamanho dito.
        unsafe {
            let n = cols as u32;
            conferir(ReadConsoleOutputAttribute(
                tela,
                cores.as_mut_ptr(),
                n,
                comeco,
                &mut lidas,
            ))?;
            conferir(ReadConsoleOutputCharacterW(
                tela,
                letras.as_mut_ptr(),
                n,
                comeco,
                &mut lidas,
            ))?;
        }
        let mut letras = letras.into_iter();
        let celula = |cor: u16| {
            let segunda = cor & COMMON_LVB_TRAILING_BYTE != 0;
            let letra = if segunda { None } else { letras.next() };
            let texto = String::from_utf16_lossy(letra.as_slice());
            (texto, cor & 0xFF)
        };
        Ok(cores.into_iter().map(celula).collect())
    };
    (0..conta.dwSize.Y).map(fileira).collect()
}

/// Para o agente falso: um filho que nasceu no terminal e não começou.
#[cfg(debug_assertions)]
#[allow(dead_code)] // Os testes incluem este arquivo sem o agente falso.
pub fn abrir_parado(programa: &Path) -> io::Result<()> {
    use std::os::windows::process::CommandExt;
    let mut c = std::process::Command::new(programa);
    c.creation_flags(CREATE_SUSPENDED).spawn().map(drop)
}

/// O que o agente falso pede ao Windows para os testes do fim de um terminal.
#[cfg(debug_assertions)]
#[allow(dead_code)] // Os testes incluem este arquivo sem o agente falso.
pub mod falso {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicU32, Ordering};

    /// `solto` não tem terminal, `proprio` tem um só dele, sem janela, e `parado` não começa. O resto do nome é o modo
    /// dele.
    pub fn abrir_filho(programa: &Path, nome: &str) -> io::Result<u32> {
        let mut c = Command::new(programa);
        let mut marcas = 0;
        if nome.starts_with("solto") || nome == "proprio" {
            marcas |= if nome == "proprio" {
                CREATE_NO_WINDOW
            } else {
                DETACHED_PROCESS
            };
            c.stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
        }
        if nome.contains("parado") {
            marcas |= CREATE_SUSPENDED;
        }
        c.env("AGENTE_FALSO", nome).creation_flags(marcas);
        Ok(c.spawn()?.id())
    }

    static TARDIO: AtomicU32 = AtomicU32::new(0);

    /// Sem filho, não sai enquanto o Windows deixar. Com filho, solta-o um pouco depois do aviso e sai.
    pub fn ao_fechar(filho: u32) {
        unsafe extern "system" fn aviso(_: u32) -> BOOL {
            let filho = TARDIO.load(Ordering::Relaxed);
            if filho == 0 {
                thread::sleep(Duration::from_secs(60));
            }
            thread::sleep(Duration::from_millis(500));
            for linha in linhas_de(filho).unwrap_or_default() {
                // SAFETY: a linha está aberta.
                unsafe { ResumeThread(linha.as_raw_handle()) };
            }
            0
        }
        TARDIO.store(filho, Ordering::Relaxed);
        // SAFETY: `aviso` existe enquanto o programa existir.
        unsafe { SetConsoleCtrlHandler(Some(aviso), 1) };
    }

    pub fn ligar_ao_de(processo: u32) -> io::Result<()> {
        // SAFETY: as duas só mexem no terminal deste processo.
        unsafe {
            FreeConsole();
            conferir(AttachConsole(processo))
        }
    }
}

/// O que os testes perguntam ao Windows.
#[cfg(test)]
#[allow(dead_code)] // Os testes de dentro do programa não usam; os de `tests/`, sim.
pub mod prova {
    use super::*;

    pub fn vivo(processo: u32) -> bool {
        // SAFETY: a chamada só lê números, e o valor aberto tem um dono só, que o fecha.
        unsafe {
            let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, processo);
            if h.is_null() {
                return false;
            }
            let h = OwnedHandle::from_raw_handle(h);
            WaitForSingleObject(h.as_raw_handle(), 0) == WAIT_TIMEOUT
        }
    }

    /// Quantas pontas o canal tem abertas do lado do dono, contando a que espera o próximo.
    pub fn pontas(canal: &File) -> io::Result<u32> {
        let mut quantas = 0;
        // SAFETY: `canal` está aberto, `quantas` recebe o resultado, e o que não se quer saber vai nulo.
        conferir(unsafe {
            GetNamedPipeHandleStateW(
                canal.as_raw_handle(),
                null_mut(),
                &mut quantas,
                null_mut(),
                null_mut(),
                null_mut(),
                0,
            )
        })?;
        Ok(quantas)
    }

    pub fn usuario() -> io::Result<String> {
        Usuario::atual()?.texto()
    }

    /// Dono, lista e nível de confiança, na escrita do Windows.
    pub fn lista_de_acesso(canal: &File) -> io::Result<String> {
        let quais =
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION;
        let (mut descritor, mut texto) = (null_mut(), null_mut());
        // SAFETY: `canal` está aberto; os dois blocos recebidos são soltos uma vez, depois do uso.
        unsafe {
            let erro = GetSecurityInfo(
                canal.as_raw_handle(),
                SE_KERNEL_OBJECT,
                quais,
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
                &mut descritor,
            );
            if erro != ERROR_SUCCESS {
                return Err(io::Error::from_raw_os_error(erro as i32));
            }
            let deu = conferir(ConvertSecurityDescriptorToStringSecurityDescriptorW(
                descritor,
                SDDL_REVISION_1,
                quais,
                &mut texto,
                null_mut(),
            ));
            LocalFree(descritor);
            deu?;
            Ok(do_windows(texto))
        }
    }

    /// Um grupo que, ao fechar, encerra todos dentro dele.
    pub struct Grupo(OwnedHandle);

    impl Grupo {
        pub fn prender(filho: &std::process::Child, deixa_sair: bool) -> io::Result<Grupo> {
            let mut marcas = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if deixa_sair {
                marcas |= JOB_OBJECT_LIMIT_BREAKAWAY_OK;
            }
            let grupo = novo_grupo(marcas)?;
            // SAFETY: os dois estão abertos durante a chamada.
            conferir(unsafe {
                AssignProcessToJobObject(grupo.as_raw_handle(), filho.as_raw_handle())
            })?;
            Ok(Grupo(grupo))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    static TRAVA: Mutex<Option<Espia>> = Mutex::new(None);

    struct Espia;

    impl Drop for Espia {
        fn drop(&mut self) {
            assert!(TRAVA.try_lock().is_ok(), "fechou com a trava presa");
        }
    }

    #[test]
    fn corta_entre_letras_e_sequencias() {
        assert_eq!(corte("olá", 9), 4);
        assert_eq!(corte("olá", 3), 2);
        assert_eq!(corte("um\x1b[201~", 5), 2);
        assert_eq!(corte("\x1b[200~um", 7), 7);
        assert_eq!(corte("\x1b[A\x1b[B\x1b[C", 8), 6);
    }

    #[test]
    fn fecha_sem_segurar_a_trava() {
        *TRAVA.lock().unwrap() = Some(Espia);
        esvaziar(&TRAVA);
        assert!(TRAVA.lock().unwrap().is_none());
    }
}
