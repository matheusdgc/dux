//! O agente dos testes: este mesmo programa com outro nome, só em compilação de desenvolvimento.
//! `AGENTE_FALSO` escolhe o modo, tudo o que ele lê vai para o arquivo `AGENTE_REGISTRO`, e os argumentos, para o
//! `AGENTE_ARGUMENTOS`.

use std::io::{Read, Write};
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

pub fn rodar() -> io::Result<()> {
    sistema::terminal_cru();
    let modo = env::var("AGENTE_FALSO").unwrap_or_default();
    let avisar = |estado: &str| {
        if modo != "mudo" {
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
        "solto" => loop {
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
        if modo == "mandado" {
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
