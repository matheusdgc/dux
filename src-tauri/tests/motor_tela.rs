//! O que uma pessoa veria no terminal de um agente, e o que fica no disco depois que ele termina.
#![cfg(windows)]

use std::fs;
use std::io::Read;
use std::process::Command;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

#[allow(dead_code)] // Os outros testes do motor usam o resto.
#[path = "comum/motor.rs"]
mod motor;

#[allow(dead_code)]
#[path = "../src/motor/guardado.rs"]
mod guardado;
#[allow(dead_code)]
#[path = "../src/motor/tela.rs"]
mod tela;

use guardado::Guardado;
use motor::ficha::{Estado, Ficha};
use motor::sistema::Canal;
use motor::{BancaMotor, ate, matar, recusa};

const DIA: u64 = 24 * 60 * 60 * 1000;
const HORA: u64 = 60 * 60 * 1000;

fn agora_ms() -> u64 {
    let hora = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    hora.as_millis() as u64
}

/// Um agente que mostra o que o teste manda, já parado.
fn mandado(b: &BancaMotor) -> Ficha {
    let f = b.agente("mandado");
    b.ate_mostrar(&f.address, "PRONTO");
    f
}

fn mostrar(b: &BancaMotor, f: &Ficha, texto: &str) {
    let arquivo = b.pasta.join("peca.txt");
    fs::write(&arquivo, texto).unwrap();
    b.digitar(&f.address, &format!("mostrar {}\r", arquivo.display()));
    // O registro diz que o agente leu a ordem; a foto, que é a seguinte, que ele a cumpriu.
    foto(b, f);
}

fn foto(b: &BancaMotor, f: &Ficha) -> Vec<Vec<(String, u16)>> {
    let arquivo = b.pasta.join("foto.json");
    let _ = fs::remove_file(&arquivo);
    b.digitar(&f.address, &format!("foto {}\r", arquivo.display()));
    ate("a foto", || {
        serde_json::from_slice(&fs::read(&arquivo).ok()?).ok()
    })
}

fn guardado(b: &BancaMotor, f: &Ficha) -> Guardado {
    let s = b.saida(&f.address);
    Guardado::recebido(&s.cabeca, &[s.partida, s.bytes].concat()).unwrap()
}

fn tamanho(b: &BancaMotor, f: &Ficha, cols: u16, rows: u16) {
    let r = b.pedir(
        &f.address,
        json!({"op": "tamanho", "cols": cols, "rows": rows}),
    );
    assert_eq!(r, json!({}));
}

/// `hc read`, que tem de dar certo.
fn ler(b: &BancaMotor, args: &[&str]) -> String {
    let saida = b.hc(&[&["read"], args].concat()).output().unwrap();
    let erro = String::from_utf8_lossy(&saida.stderr);
    assert!(saida.status.success(), "{erro}");
    String::from_utf8(saida.stdout).unwrap()
}

/// A tela refeita num terminal vazio, na escrita do Windows: cada célula com seu símbolo e sua cor.
fn refeita(g: &Guardado, cols: u16, rows: u16) -> Vec<Vec<(String, u16)>> {
    let mut p = tela::novo(cols, rows, 1000);
    p.process(&tela::refazer(g, 1000));
    let cor = |c: vt100::Color, padrao: u16| match c {
        vt100::Color::Default => padrao,
        // O Windows guarda azul, verde e vermelho na ordem contrária.
        vt100::Color::Idx(n) => {
            let n = u16::from(n);
            (n & 0b1010) | (n & 1) << 2 | (n & 0b100) >> 2
        }
        vt100::Color::Rgb(..) => panic!("fora desta prova"),
    };
    let celula = |r, c| {
        let celula = p.screen().cell(r, c).unwrap();
        let mut frente = cor(celula.fgcolor(), 7);
        if celula.bold() {
            frente |= 8;
        }
        let texto = match celula.contents() {
            "" if !celula.is_wide_continuation() => " ",
            t => t,
        };
        // O Windows só diz que ali há um símbolo que não cabe em 16 bits.
        let texto = if texto.chars().any(|c| c.len_utf16() > 1) {
            "\u{FFFD}"
        } else {
            texto
        };
        (texto.to_owned(), cor(celula.bgcolor(), 0) << 4 | frente)
    };
    (0..rows)
        .map(|r| (0..cols).map(|c| celula(r, c)).collect())
        .collect()
}

/// A cor da letra num espaço não se vê, e o Windows a manda como for mais curto.
fn visivel(fileiras: &mut [Vec<(String, u16)>]) {
    for (_, cor) in fileiras.iter_mut().flatten().filter(|c| c.0 == " ") {
        *cor &= 0xF0;
    }
}

fn conferir(b: &BancaMotor, f: &Ficha, o_que: &str) {
    let limite = Instant::now() + motor::PRAZO;
    let ultimas = loop {
        let mut certa = foto(b, f);
        let (cols, rows) = (certa[0].len() as u16, certa.len() as u16);
        let g = guardado(b, f);
        let mut nossa = refeita(&g, cols, rows);
        visivel(&mut certa);
        visivel(&mut nossa);
        let texto = tela::texto(&g, 0);
        let linhas: Vec<String> = certa
            .iter()
            .map(|l| l.iter().map(|c| &*c.0).collect::<String>())
            .map(|l| l.trim_end().to_owned())
            .collect();
        let igual = certa == nossa;
        if igual {
            // Refeita, ela tem também as mesmas linhas acima, só que quebradas nesta largura.
            let mut de_novo = Guardado::novo(cols, rows);
            de_novo.guardar(&tela::refazer(&g, 1000));
            let letras = |g| tela::texto(g, 1000).split_whitespace().collect::<String>();
            assert_eq!(letras(&de_novo), letras(&g), "{o_que}");
            // O mesmo em texto, tirando os símbolos que o Windows não diz quais são.
            let mut vistas: Vec<&str> = texto.lines().collect();
            vistas.resize(linhas.len(), "");
            for (vista, linha) in vistas.iter().zip(&linhas) {
                assert!(
                    *vista == linha || linha.contains('\u{FFFD}'),
                    "{o_que}: {vista:?} {linha:?}"
                );
            }
            return;
        }
        if Instant::now() > limite {
            break (certa, nossa);
        }
    };
    for (y, (a, b)) in ultimas.0.iter().zip(&ultimas.1).enumerate() {
        for (x, (a, b)) in a.iter().zip(b).enumerate() {
            assert_eq!(a, b, "{o_que}: fileira {y}, coluna {x} (Windows, nós)");
        }
    }
    panic!("{o_que}: tamanhos diferentes");
}

#[test]
fn igual_a_tela() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let mostrar = |o_que: &str, texto: &str| {
        mostrar(&b, &f, texto);
        conferir(&b, &f, o_que);
    };
    mostrar(
        "cores e letras",
        "\x1b[31mvermelho\x1b[m ação \x1b[1;32;44mforte\x1b[m 🚀 e 日本語 \x1b[93mclaro\x1b[m fim\r\n",
    );
    let borda = format!("{}日本語\r\n{}\r\n", "b".repeat(119), "ção ".repeat(80));
    mostrar("quebra na borda", &borda);
    mostrar(
        "região de rolagem",
        &format!(
            "\x1b[5;10r\x1b[10;1H{}\x1b[r\x1b[20;1Hdepois\r\n",
            (0..9).map(|n| format!("\r\nrola {n}")).collect::<String>()
        ),
    );
    tamanho(&b, &f, 100, 30);
    conferir(&b, &f, "menor");
    mostrar(
        "tela cheia",
        "\x1b[?1049h\x1b[2J\x1b[H\x1b[7mcabeçalho\x1b[m\x1b[12;40Hno meio 🚀\x1b[30;1Hrodapé",
    );
    tamanho(&b, &f, 110, 36);
    conferir(&b, &f, "tela cheia maior");
    mostrar("primeiro canto", "\x1b[Hcanto");
    let texto = ler(&b, &[&f.address, "--lines", "50"]);
    assert!(texto.starts_with("cantoalho\n"), "{texto}");
    assert!(
        !texto.contains("vermelho"),
        "a tela cheia não tem nada acima"
    );
    mostrar("volta", "\x1b[?1049l");
    mostrar("segue", "e segue\r\n");
}

/// Os números das linhas `linha 000`, na ordem.
fn numeros(texto: &str) -> Vec<u32> {
    texto
        .lines()
        .filter_map(|l| l.strip_prefix("linha ")?.get(..3)?.parse().ok())
        .collect()
}

#[test]
fn mudar_o_tamanho_nao_perde() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let escrever = |f: &Ficha, de: u32, ate: u32| {
        let linha = |n| format!("linha {n:03} {}\r\n", "x".repeat(n as usize * 37 % 110));
        mostrar(&b, f, &(de..ate).map(linha).collect::<String>());
    };
    escrever(&f, 0, 60);
    let sete = [
        (100, 30),
        (140, 50),
        (80, 20),
        (81, 20),
        (81, 45),
        (60, 10),
        (120, 40),
    ];
    for (cols, rows) in sete {
        tamanho(&b, &f, cols, rows);
        conferir(&b, &f, &format!("{cols}x{rows}"));
    }
    let texto = ler(&b, &[&f.address, "--lines", "500"]);
    assert_eq!(numeros(&texto), Vec::from_iter(0..60), "{texto}");

    // O mesmo com o agente escrevendo e as mudanças onde caírem.
    let mut semente = 12_345_u32;
    let mut sorteio = |de: u32, ate: u32| {
        semente = semente.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        de + (semente >> 16) % (ate - de)
    };
    for rodada in 0..12 {
        let f = mandado(&b);
        let mut feitas = 0;
        for _ in 0..4 {
            let mais = sorteio(5, 40);
            escrever(&f, feitas, feitas + mais);
            feitas += mais;
            tamanho(&b, &f, sorteio(60, 140) as u16, sorteio(10, 55) as u16);
        }
        conferir(&b, &f, &format!("sorteio {rodada}"));
        let texto = ler(&b, &[&f.address, "--lines", "500"]);
        let vistas = numeros(&texto);
        let faltam: Vec<u32> = (0..feitas).filter(|n| !vistas.contains(n)).collect();
        assert!(faltam.is_empty(), "sorteio {rodada}: {faltam:?}\n{texto}");
        let repetidas = vistas.len() - feitas as usize;
        assert!(repetidas <= 4, "sorteio {rodada}: {repetidas}\n{texto}");
        b.pedir(&f.address, json!({"op": "encerrar"}));
        b.ate_terminar(&f);
    }
}

#[test]
fn comeco_descartado() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    // Só posições, como quem redesenha um pedaço sem parar: o cabeçalho e o rodapé, escritos uma vez, passam do teto.
    mostrar(
        &b,
        &f,
        "\x1b[?1049h\x1b[2J\x1b[HCABEÇALHO 🚀\x1b[40;1Hrodapé\x1b[?25l",
    );
    // Cada letra de uma cor: o Windows só manda o que mudou de um quadro ao outro.
    let fundo: String = (0..50 * 36 * 110)
        .map(|n| {
            let (quadro, fileira, coluna) = (n / (36 * 110), n / 110 % 36, n % 110);
            let posicao = format!("\x1b[{};3H", fileira + 3);
            let letra = char::from(b'a' + ((quadro + coluna) % 26) as u8);
            format!(
                "{}\x1b[3{}m{letra}",
                if coluna == 0 { &*posicao } else { "" },
                (quadro + fileira + coluna) % 7 + 1
            )
        })
        .collect();
    ate("o começo sair", || {
        mostrar(&b, &f, &fundo);
        let s = b.saida(&f.address);
        (s.cabeca["descartados"].as_u64() > Some(0)).then_some(())
    });
    conferir(&b, &f, "começo cortado");
    let texto = ler(&b, &[&f.address]);
    let linhas: Vec<&str> = texto.lines().collect();
    assert_eq!(linhas.len(), 40, "{texto}");
    assert_eq!((linhas[0], linhas[39]), ("CABEÇALHO 🚀", "rodapé"));
    // Com os 4 MB todos e o emulador do começo.
    pequeno(f.processo);
}

#[test]
fn depois_do_fim() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    let linhas: String = (0..300)
        .map(|n| format!("linha {n:03} ação 🚀\r\n"))
        .collect();
    mostrar(&b, &f, &linhas);
    conferir(&b, &f, "as 300");
    assert_eq!(
        numeros(&ler(&b, &[&f.address, "--lines", "10"])),
        Vec::from_iter(251..300),
        "a tela, com a linha vazia do cursor, e dez acima"
    );
    b.digitar(&f.address, "sair\r");
    let f = b.ate_terminar(&f);
    assert_eq!(f.state, Estado::Finished);
    let no_disco = fs::read_to_string(b.raiz.join(format!("terminais/{}.fim.txt", f.address)));
    let no_disco = no_disco.unwrap();
    assert_eq!(numeros(&no_disco), Vec::from_iter(100..300));
    assert_eq!(no_disco.lines().count(), 200);
    assert!(no_disco.ends_with("linha 299 ação 🚀\n"));
    let texto = ler(&b, &["--lines", "120", &f.address]);
    assert_eq!(numeros(&texto), Vec::from_iter(140..300));
    assert_eq!(numeros(&ler(&b, &[&f.address])), Vec::from_iter(260..300));

    // `rm` leva o texto junto, na hora.
    b.hc_json(&["rm", &f.address]);
    assert_eq!(sobras(&b), ["d1.id", "marcas.trava"]);

    let f = mandado(&b);
    matar(f.processo);
    b.ate_terminar(&f);
    let (kind, mensagem) = recusa(&b.hc(&["read", &f.address]).output().unwrap());
    assert_eq!(
        (&*kind, &*mensagem),
        (
            "lost",
            "Este agente caiu, e a tela dele não ficou guardada."
        )
    );
    // Caiu logo depois de guardar a tela.
    let fim = b.raiz.join(format!("terminais/{}.fim.txt", f.address));
    fs::write(&fim, "guardada\n").unwrap();
    assert_eq!(ler(&b, &[&f.address]), "guardada\n");
    for args in [&["read"][..], &["read", &f.address, "--lines", "x"]] {
        assert_eq!(recusa(&b.hc(args).output().unwrap()).0, "invalid_params");
    }
}

#[test]
fn sem_o_que_ler() {
    let b = BancaMotor::nova();
    let recusado = |address: &str| recusa(&b.hc(&["read", address]).output().unwrap());
    let f = mandado(&b);

    // Um segurador que sempre larga a resposta no meio, como quando o agente escreve mais depressa do que se lê.
    let mut correndo = json!(f);
    correndo["address"] = json!("d9");
    fs::write(b.raiz.join("terminais/d9.json"), correndo.to_string()).unwrap();
    let mut canal = Canal::criar(&b.canal("d9")).unwrap();
    let larga = std::thread::spawn(move || {
        for _ in 0..3 {
            let _ = canal.aceitar().unwrap().read(&mut [0; 100]);
        }
        canal
    });
    let r = recusado("d9");
    assert_eq!(r.1, "Ele escreve depressa demais. Tente de novo.");
    drop(larga.join().unwrap());
    fs::remove_file(b.raiz.join("terminais/d9.json")).unwrap();

    b.digitar(&f.address, "sair\r");
    b.ate_terminar(&f);
    fs::remove_file(b.raiz.join("terminais/d1.fim.txt")).unwrap();
    assert_eq!(recusado("d1").1, "A tela dele não ficou guardada.");
}

fn sobras(b: &BancaMotor) -> Vec<String> {
    let pasta = fs::read_dir(b.raiz.join("terminais")).unwrap();
    let mut nomes: Vec<String> = pasta
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    nomes.sort_unstable();
    nomes
}

#[test]
fn arrumar() {
    let b = BancaMotor::nova();
    let vivo = mandado(&b);
    let pasta = b.raiz.join("terminais");
    // Uma ficha como a deste vivo, terminada quando o teste disser.
    let inventar = |n: u32, terminou: Option<u64>| {
        let mut v = json!(vivo);
        v["address"] = json!(format!("d{n}"));
        if let Some(t) = terminou {
            v["state"] = json!("finished");
            v["finished_ms"] = json!(t);
            fs::write(pasta.join(format!("d{n}.fim.txt")), "segredo").unwrap();
        }
        fs::write(pasta.join(format!("d{n}.json")), v.to_string()).unwrap();
        fs::write(pasta.join(format!("d{n}.id")), "").unwrap();
    };
    let terminou = |n: u32| -> Value {
        let ficha = fs::read(pasta.join(format!("d{n}.json"))).unwrap();
        serde_json::from_slice::<Value>(&ficha).unwrap()["finished_ms"].clone()
    };
    let agora = agora_ms();
    inventar(2, Some(agora - 23 * HORA));
    inventar(3, Some(agora - 25 * HORA));
    // O relógio andou para trás depois do fim: nem some agora, nem fica para sempre.
    inventar(4, Some(agora + 400 * DIA));
    // Um que caiu: a ficha ainda diz vivo, e ninguém atende.
    inventar(5, None);
    // Texto sem ficha, o que sobrou de uma gravação interrompida, e o que não é nosso.
    fs::write(pasta.join("d6.fim.txt"), "segredo").unwrap();
    fs::write(pasta.join("d6.fim.novo"), "segredo").unwrap();
    fs::write(pasta.join("d6.id"), "").unwrap();
    fs::write(pasta.join("anotações.txt"), "da pessoa").unwrap();
    // De uma versão que esta não entende.
    fs::write(pasta.join("d2000.json"), "{}").unwrap();
    // O vivo diz ter nascido há muito: a idade dele não conta.
    assert_eq!(b.hc_json(&["arrumar"]), json!({}));
    assert_eq!(terminou(1), Value::Null, "o vivo não tem fim");
    let certas = [
        "anotações.txt",
        "d1.json",
        "d2.fim.txt",
        "d2.json",
        "d2000.json",
        "d4.fim.txt",
        "d4.json",
        "d5.json",
        "d6.id",
        "marcas.trava",
    ];
    let mut certas = certas.map(str::to_owned);
    certas.sort_unstable();
    assert_eq!(sobras(&b), certas);
    assert_eq!(b.ficha("d5").state, Estado::Lost);
    for n in [4, 5] {
        let t = terminou(n).as_u64().expect("a hora em que se soube do fim");
        assert!((agora..agora + HORA).contains(&t), "d{n}: {t}");
    }
    // A segunda vez não recomeça a conta.
    let antes = (terminou(4), terminou(5));
    b.hc_json(&["arrumar"]);
    assert_eq!((terminou(4), terminou(5)), antes);

    // Com tudo apagado, o número seguinte ainda é novo; e cada `run` arruma.
    for n in [2, 4, 5] {
        inventar(n, Some(agora - 25 * HORA));
    }
    fs::remove_file(pasta.join("d2000.json")).unwrap();
    fs::remove_file(pasta.join("anotações.txt")).unwrap();
    b.pedir("d1", json!({"op": "encerrar"}));
    b.ate_terminar(&vivo);
    b.hc_json(&["rm", "d1"]);
    let agente = b.pasta.join("agente.exe");
    let novo = b.hc_json(&["run", "--bg", agente.to_str().unwrap()]);
    assert_eq!(novo["address"], "d7");
    let restam = sobras(&b);
    assert!(restam.contains(&"d7.id".to_owned()));
    assert!(!restam.iter().any(|n| n.contains(".fim.")), "{restam:?}");
    assert!(!restam.contains(&"d5.json".to_owned()), "{restam:?}");
}

/// O máximo de memória só dele que este segurador já usou cabe no combinado. As páginas do Windows que todo programa
/// divide, uns 5 MB, ficam de fora, como em `docs/conferido.md`.
fn pequeno(processo: u32) {
    let pergunta = format!("(Get-Process -Id {processo}).PeakPagedMemorySize64");
    let saida = Command::new("powershell")
        .args(["-NoProfile", "-Command", &pergunta])
        .output()
        .unwrap();
    let bytes: u64 = String::from_utf8_lossy(&saida.stdout)
        .trim()
        .parse()
        .unwrap();
    let kb = bytes / 1024;
    println!("segurador: {kb} KB");
    assert!(kb < 10 * 1024, "{kb} KB");
}

#[test]
fn memoria() {
    let b = BancaMotor::nova();
    let f = b.abrir(
        &b.linha_do_agente(),
        &[("AGENTE_FALSO", "rajada"), ("AGENTE_LINHAS", "15000")],
    );
    b.ate_mostrar(&f.address, "PRONTO");
    for _ in 0..3 {
        assert_eq!(
            ler(&b, &[&f.address, "--lines", "9000"]).lines().count(),
            9039
        );
    }
    pequeno(f.processo);
}

#[test]
fn um_aviso_enorme() {
    let b = BancaMotor::nova();
    let f = mandado(&b);
    mostrar(&b, &f, "antes\r\n");
    // Como um agente que copia 24 MB para a área de transferência.
    mostrar(
        &b,
        &f,
        &format!("\x1b]52;c;{}\x07depois\r\n", "A".repeat(24 << 20)),
    );
    let texto = ate("o depois", || {
        let texto = ler(&b, &[&f.address, "--lines", "100"]);
        texto.contains("depois").then_some(texto)
    });
    assert!(
        texto.ends_with("PRONTO\nantes\ndepois\n"),
        "{}",
        texto.len()
    );
    pequeno(f.processo);
    b.digitar(&f.address, "sair\r");
    b.ate_terminar(&f);
    assert_eq!(ler(&b, &[&f.address]), texto);
}
