//! O agente dos testes: este mesmo programa com outro nome, só em compilação de desenvolvimento.
//! `AGENTE_FALSO` escolhe o modo, tudo o que ele lê vai para o arquivo `AGENTE_REGISTRO`, e os argumentos, para o
//! `AGENTE_ARGUMENTOS`. Com o nome de um programa que os scripts do time chamam, ele faz o papel desse programa.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::{env, fs, io, thread, time::Duration};

use super::sistema;

fn mostrar(texto: &str) {
    // Terminal fechado: o Windows encerra este processo logo em seguida.
    let _ = io::stdout().write_all(texto.as_bytes());
    let _ = io::stdout().flush();
}

fn numero(variavel: &str) -> u64 {
    env::var(variavel)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0)
}

/// Lê até um Enter, registrando cada pedaço na hora. No modo `susto`, um texto sem Enter faz surgir uma
/// pergunta, e um 2 a responde.
fn ler_mensagem() -> io::Result<Vec<u8>> {
    let mut registro = match env::var_os("AGENTE_REGISTRO") {
        Some(a) => Some(fs::File::options().create(true).append(true).open(a)?),
        None => None,
    };
    let mut pedaco = [0; 8192];
    let mut mensagem = Vec::new();
    loop {
        let n = io::stdin().read(&mut pedaco)?;
        if n == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        if let Some(r) = &mut registro {
            r.write_all(&pedaco[..n])?;
        }
        mensagem.extend(&pedaco[..n]);
        if mensagem.ends_with(b"\r") {
            return Ok(mensagem);
        }
        if env::var("AGENTE_FALSO").is_ok_and(|m| m == "susto") {
            let respondeu = pedaco[..n] == *b"2";
            let estado = if respondeu { "idle" } else { "blocked" };
            mostrar(&format!("\x1b]7501;state={estado}\x1b\\"));
        }
    }
}

/// O teste digita os avisos, um por Enter, e o agente os manda. `linhas` escreve 40 linhas um instante depois,
/// `mostrar` escreve um arquivo como está, e `foto` guarda noutro o que o Windows tem na tela.
fn obedecer(mensagem: &[u8]) {
    for ordem in String::from_utf8_lossy(mensagem).split_terminator('\r') {
        if ordem == "linhas" {
            thread::sleep(Duration::from_millis(40));
            // De uma vez: com o PC ocupado, 40 escritas passam de 1 s, o teto de quem espera.
            let linhas: String = (1..=40).map(|n| format!("fim {n}\r\n")).collect();
            mostrar(&linhas);
        } else if let Some(arquivo) = ordem.strip_prefix("mostrar ") {
            mostrar(&fs::read_to_string(arquivo).unwrap());
        } else if let Some(arquivo) = ordem.strip_prefix("foto ") {
            let novo = std::path::Path::new(arquivo).with_extension("novo");
            fs::write(
                &novo,
                serde_json::to_vec(&sistema::foto().unwrap()).unwrap(),
            )
            .unwrap();
            fs::rename(novo, arquivo).unwrap();
        } else if ordem == "sair" {
            std::process::exit(0);
        } else {
            mostrar(&format!("\x1b]7501;{ordem}\x1b\\"));
        }
    }
}

/// Quem espera o arquivo o encontra inteiro.
fn gravar(arquivo: &str, texto: &str) -> io::Result<()> {
    let novo = format!("{arquivo}.novo");
    fs::write(&novo, texto)?;
    fs::rename(novo, arquivo)
}

/// O que um agente do time faz com a mensagem do `herdr-role`: lê a tarefa, demora, escreve o relatório ao lado dela e
/// avisa quem chamou.
fn trabalhar(nome: &str, mensagem: &str) -> io::Result<()> {
    let caminho = |m: &str| {
        let m = &m[m.find(".herdr/runs/")?..];
        Some(m[..m.find(".task.md")?].to_owned())
    };
    let Some(caminho) = caminho(mensagem) else {
        return Ok(());
    };
    let tarefa = fs::read_to_string(format!("{caminho}.task.md"))?;
    thread::sleep(Duration::from_millis(numero("AGENTE_TRABALHO_MS")));
    let relatorio = format!("## Resumo\nFeito por {nome}.\n\n{tarefa}");
    gravar(&format!("{caminho}.md"), &relatorio)?;
    if let Some((_, pai)) = mensagem.split_once("Endereço do pai para hc send: ") {
        let pai = pai.split('.').next().unwrap_or_default();
        Command::new("hc")
            .args(["send", pai, &format!("Relatório em {caminho}.md")])
            .stdin(Stdio::null())
            .output()?;
    }
    Ok(())
}

/// O líder roda no `sh` do Git o que o teste mandar em `rodar <nome> <comando>`, como a ferramenta de terminal de um
/// agente. A saída e o código ficam na casa dele.
fn rodar_comando(ordem: &str) -> io::Result<()> {
    let (nome, comando) = ordem.split_once(' ').unwrap_or((ordem, ""));
    let arquivo = format!("{}/rodar-{nome}", env::var("HOME").unwrap_or_default());
    let saida = fs::File::create(format!("{arquivo}.txt"))?;
    let feito = Command::new("sh")
        .args(["-c", comando])
        .stdin(Stdio::null())
        .stdout(saida.try_clone()?)
        .stderr(saida)
        .status()?;
    let codigo = feito.code().unwrap_or(-1);
    gravar(&format!("{arquivo}.codigo"), &codigo.to_string())
}

/// `claude`, `codex`, `opencode` e `agy`. O que cada um mostra e avisa segue os de verdade, vistos em 30/12/2026.
/// `AGENTE_TIME` diz quem foge do comum: `claude=confianca codex=limite`. Vale para os papéis, nunca para o líder.
fn do_time(nome: &str) -> io::Result<()> {
    sistema::terminal_cru();
    let argumentos: Vec<String> = env::args().skip(1).collect();
    let lider = argumentos
        .iter()
        .any(|a| a == "--append-system-prompt-file");
    let time = env::var("AGENTE_TIME").unwrap_or_default();
    let mut modos = time.split(' ').filter_map(|m| m.split_once('='));
    let dele = modos.find(|(n, _)| *n == nome && !lider);
    let modo = dele.map_or("", |(_, m)| m);
    let avisar = |estado: &str| mostrar(&format!("\x1b]7501;state={estado}\x1b\\"));
    mostrar("\x1b[?2004h");
    if modo.starts_with("confianca") {
        mostrar(
            "Do you trust the files in this folder?\r\n\r\n❯ 1. Yes, proceed\r\n  2. No, exit\r\n",
        );
        mostrar("\r\nEnter to confirm · Esc to cancel\r\n");
        // Há quem pergunte antes de avisar qualquer estado.
        if modo == "confianca" {
            avisar("blocked:kind=permission");
        }
        ler_mensagem()?;
        mostrar("\x1b[2J\x1b[H");
        if modo == "confianca-calada" {
            // Ainda liga as ferramentas dele: o primeiro aviso vem bem depois de a pergunta sair da tela.
            thread::sleep(Duration::from_secs(15));
        }
    }
    mostrar(&format!("{nome}\r\n"));
    if nome == "opencode" {
        mostrar("Build · Estrela Clara Free · 2.5s\r\n                    ctrl+p commands\r\n");
    }
    avisar("idle");
    // O Antigravity recebe a tarefa ao abrir.
    let ao_abrir = argumentos.iter().skip_while(|a| *a != "-i").nth(1);
    let mut ao_abrir = ao_abrir.cloned();
    for vez in 0.. {
        let mensagem = match ao_abrir.take() {
            Some(m) => m,
            None => String::from_utf8_lossy(&ler_mensagem()?).into_owned(),
        };
        let mensagem = mensagem.replace("\x1b[200~", "").replace("\x1b[201~", "");
        let mensagem = mensagem.trim_end_matches('\r');
        avisar("working");
        mostrar(&format!("> {}\r\n", mensagem.replace('\n', "\r\n")));
        if modo == "limite" || modo == "limite-depois" && vez > 0 {
            mostrar("You've hit your limit · resets 6pm\r\n");
            // O Codex avisa um erro quando a cota acaba.
            avisar(if nome == "codex" { "error" } else { "idle" });
            continue;
        }
        match mensagem.strip_prefix("rodar ").filter(|_| lider) {
            Some(ordem) => rodar_comando(ordem)?,
            None => trabalhar(nome, mensagem)?,
        }
        mostrar("Pronto.\r\n");
        if nome == "opencode" {
            avisar("clear");
            avisar("idle");
        } else {
            avisar("done");
        }
    }
    Ok(())
}

pub fn rodar() -> io::Result<()> {
    let programa = env::current_exe()?;
    let programa = programa.file_stem().unwrap_or_default().to_string_lossy();
    match &*programa {
        "claude" | "codex" | "opencode" | "agy" => return do_time(&programa),
        // Os avisos do Windows e a janela do Herdr: só anota o que pediram.
        "powershell" | "herdr-app" => {
            let pedido: Vec<String> = env::args().skip(1).collect();
            let linha = format!("{programa} {}\n", serde_json::to_string(&pedido)?);
            let anotado = env::var_os("AGENTE_AVISOS").ok_or(io::ErrorKind::NotFound)?;
            let mut anotado = fs::File::options()
                .create(true)
                .append(true)
                .open(anotado)?;
            return anotado.write_all(linha.as_bytes());
        }
        _ => {}
    }
    sistema::terminal_cru();
    let modo = env::var("AGENTE_FALSO").unwrap_or_default();
    let avisar = |estado: &str| {
        if !modo.ends_with("mudo") {
            mostrar(&format!("\x1b]7501;state={estado}\x1b\\"));
        }
    };
    let argumentos: Vec<String> = env::args().skip(1).collect();
    if let Some(a) = env::var_os("AGENTE_ARGUMENTOS") {
        // Quem espera o arquivo o encontra inteiro.
        let novo = std::path::Path::new(&a).with_extension("novo");
        fs::write(&novo, serde_json::to_vec(&argumentos)?)?;
        fs::rename(novo, a)?;
    }
    mostrar(&format!(
        "agente {} {}\r\n",
        std::process::id(),
        argumentos.join(" ")
    ));
    match modo.as_str() {
        "confianca" => {
            mostrar("Do you trust the files in this folder?\r\n1. Yes\r\n2. No\r\n");
            avisar("blocked:kind=permission");
            ler_mensagem()?;
        }
        "confianca-calada" => {
            mostrar("Do you trust the files in this folder?\r\n1. Yes\r\n2. No\r\n");
            ler_mensagem()?;
        }
        // O `sh` do Git abre cada programa parado e o solta em seguida. Este fica no meio do caminho.
        "parado" => sistema::abrir_parado(&env::current_exe()?)?,
        // Um filho por palavra, cada um com o seu modo, e o número dele na tela.
        "familia" => {
            for filho in env::var("AGENTE_FAMILIA").unwrap_or_default().split(' ') {
                let numero = sistema::falso::abrir_filho(&env::current_exe()?, filho)?;
                mostrar(&format!("{filho}={numero}.\r\n"));
            }
        }
        // Quem se soltou do terminal, e quem não quer sair quando ele fecha.
        "solto" | "proprio" => loop {
            thread::sleep(Duration::from_secs(60));
        },
        "lento" | "lento-2" => sistema::falso::ao_fechar(0),
        // Está abrindo um programa quando o terminal fecha, e só depois o solta.
        "atrasado" => {
            let filho = sistema::falso::abrir_filho(&env::current_exe()?, "parado-comum")?;
            sistema::falso::ao_fechar(filho);
            mostrar(&format!("tardio={filho}.\r\n"));
        }
        // Não nasceu no terminal: liga-se ao de outro programa.
        "intruso" => {
            sistema::falso::ligar_ao_de(numero("AGENTE_ALVO") as u32)?;
            fs::write(env::var("AGENTE_NOTA").unwrap_or_default(), "ligado")?;
            thread::sleep(Duration::from_secs(60));
        }
        // A resposta chega como teclas, e fica no registro.
        "curioso" => mostrar("\x1b]7501;?\x1b\\"),
        // Quer as marcas em volta de um texto colado, como os agentes de verdade.
        "colagem" => mostrar("\x1b[?2004h"),
        "rajada" => {
            avisar("working");
            let pausa = Duration::from_millis(numero("AGENTE_PAUSA_MS"));
            let linhas: Vec<String> = (0..numero("AGENTE_LINHAS"))
                .map(|n| {
                    let resto = "ação de teste 0123456789 ".repeat(3);
                    format!("\x1b[3{}mlinha {n:06}\x1b[0m {resto}\r\n", n % 7 + 1)
                })
                .collect();
            // Sem pausa, em blocos, como quem mostra um arquivo grande.
            for bloco in linhas.chunks(if pausa.is_zero() { 100 } else { 1 }) {
                mostrar(&bloco.concat());
                thread::sleep(pausa);
            }
        }
        _ => {}
    }
    mostrar("PRONTO\r\n");
    avisar("idle");
    loop {
        let mensagem = ler_mensagem()?;
        if modo.starts_with("mandado") {
            obedecer(&mensagem);
            continue;
        }
        avisar("working");
        match modo.as_str() {
            "limite" => {
                mostrar("You've hit your limit · resets 6pm\r\n");
                avisar("idle");
            }
            "pergunta" => {
                mostrar("Qual caminho?\r\n1. sim\r\n2. não\r\n");
                avisar("blocked:kind=question");
                ler_mensagem()?;
                mostrar("RESPONDIDO\r\n");
                avisar("done");
            }
            _ => {
                mostrar(&format!("RECEBI {}\r\n", mensagem.len()));
                avisar("done");
            }
        }
    }
}
