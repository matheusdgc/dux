//! O comando `hc` que os agentes e os scripts do time chamam de dentro dos terminais do motor.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, Read, Write};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use super::abrir::{Opcoes, abrir};
use super::ficha::{self, Estado, Ficha};
use super::guardado::Guardado;
use super::quadro::{Decodificador, Quadro, Tipo, codificar};
use super::sistema::{self, Canal};
use super::{segurador, tela};

/// O tipo e a mensagem, em português, para `{"error":{…}}`.
pub type Recusa = (String, String);

/// Quanto esperar por uma vaga no canal de um segurador ocupado.
const PRAZO: Duration = Duration::from_secs(10);
/// shortcut: olha as fichas de tempos em tempos, trocar por um aviso do Windows se passar de umas centenas delas.
const RONDA_DOS_EVENTOS: Duration = Duration::from_millis(300);

fn recusa<T>(kind: &str, mensagem: &str) -> Result<T, Recusa> {
    Err((kind.to_owned(), mensagem.to_owned()))
}

fn interno(e: io::Error) -> Recusa {
    ("internal".to_owned(), e.to_string())
}

/// A resposta e o código de saída.
pub fn rodar(verbo: &str, args: &[String]) -> Result<(Value, i32), Recusa> {
    if verbo == "run" {
        return run(args).map(|v| (v, 0));
    }
    // Nos outros verbos os scripts põem as opções em qualquer lugar.
    let (mut todos, mut prazo, mut linhas, mut alvos) = (false, 180, 0, Vec::new());
    let mut resto = args.iter();
    while let Some(a) = resto.next() {
        match (verbo, a.as_str()) {
            // A resposta é sempre JSON.
            (_, "--json") => {}
            ("ls", "--all") => todos = true,
            ("wait", "--timeout") => match resto.next().and_then(|s| s.parse::<u64>().ok()) {
                Some(s) => prazo = s,
                None => return recusa("invalid_params", "O prazo é um número de segundos."),
            },
            ("read", "--lines") => match resto.next().and_then(|s| s.parse().ok()) {
                Some(n) => linhas = n,
                None => return recusa("invalid_params", "O número de linhas é um número."),
            },
            (_, o) if o.starts_with("--") => {
                return recusa("invalid_params", "Opção desconhecida.");
            }
            _ => alvos.push(a.as_str()),
        }
    }
    let v = match (verbo, &alvos[..]) {
        ("ls", []) => listar(todos),
        ("events", []) => eventos(),
        ("arrumar", []) => {
            ficha::arrumar(segurador::agora_ms());
            json!({})
        }
        ("read", [alvo]) => {
            // Texto puro: quem chama procura palavras nele. Quem fechou a saída não o quer.
            let _ = io::stdout().write_all(ler(&achar(alvo)?, linhas)?.as_bytes());
            let _ = io::stdout().flush();
            std::process::exit(0)
        }
        ("get", [alvo]) => mostrar(&achar(alvo)?)?,
        ("wait", [alvo]) => return esperar(&achar(alvo)?, prazo),
        ("kill", [alvo]) => encerrar(&achar(alvo)?)?,
        ("rm", [alvo]) => tirar(&achar(alvo)?)?,
        ("label", [alvo, pares @ ..]) if !pares.is_empty() => rotular(alvo, pares)?,
        ("ls" | "events" | "arrumar" | "read" | "get" | "wait" | "kill" | "rm" | "label", _) => {
            return recusa("invalid_params", "Falta ou sobra algo neste comando.");
        }
        _ => return recusa("invalid_params", "Comando desconhecido."),
    };
    Ok((v, 0))
}

/// Volta assim que o terminal abre, com ou sem `--bg`.
/// shortcut: `--no-notify` e `--keep` só são aceitos, o aviso ao pai e a limpeza chegam na 0.8.
fn run(args: &[String]) -> Result<Value, Recusa> {
    let mut o = Opcoes {
        name: None,
        cwd: None,
        labels: Vec::new(),
        sem_pai: false,
        sobrevive: false,
    };
    let mut i = 0;
    while let Some(a) = args.get(i).filter(|a| a.starts_with('-')) {
        i += 1;
        match a.as_str() {
            "--" => break,
            "--bg" | "--json" | "--no-notify" | "--keep" => {}
            "--no-parent" => o.sem_pai = true,
            "--outlive-parent" => o.sobrevive = true,
            "--name" | "--cwd" | "--label" => {
                let Some(valor) = args.get(i) else {
                    return recusa("invalid_params", "Falta o valor da última opção.");
                };
                i += 1;
                match a.as_str() {
                    "--name" => o.name = Some(valor.clone()),
                    "--cwd" => o.cwd = Some(valor.clone()),
                    _ => o.labels.push(par(valor)?),
                }
            }
            // Nunca vira programa: quem chamou queria outra coisa.
            _ => return recusa("invalid_params", "Opção desconhecida."),
        }
    }
    let programa = &args[i..];
    if programa.is_empty() {
        return recusa("invalid_params", "Falta o programa.");
    }
    ficha::arrumar(segurador::agora_ms());
    let f = abrir(o, programa)?;
    avisar_se_preso(&f);
    Ok(json!({"address": f.address, "name": f.name, "state": f.state, "cwd": f.cwd}))
}

pub fn avisar_se_preso(f: &Ficha) {
    if !f.solto {
        eprintln!("O Windows não deixou este agente se soltar: ele fecha junto com quem o abriu.");
    }
}

fn par(texto: &str) -> Result<(String, String), Recusa> {
    match texto.split_once('=') {
        Some((nome, valor)) if !nome.is_empty() => Ok((nome.to_owned(), valor.to_owned())),
        _ => recusa("invalid_params", "Um rótulo é nome=valor."),
    }
}

/// Por endereço ou por nome. Com vários do mesmo nome, o vivo, que é um só; depois, o último.
fn achar(alvo: &str) -> Result<Ficha, Recusa> {
    let achado = ficha::ler_todas()
        .into_iter()
        .filter(|f| f.address == alvo || f.name.as_deref() == Some(alvo))
        .max_by_key(vivo);
    achado.ok_or_else(|| {
        (
            "not_found".to_owned(),
            "Não achei este terminal.".to_owned(),
        )
    })
}

pub fn vivo(f: &Ficha) -> bool {
    matches!(f.state, Estado::Starting | Estado::Live)
}

/// O segurador não está mais lá: o terminal acabou, e a ficha diz como.
fn acabou(e: &io::Error) -> bool {
    use io::ErrorKind::*;
    matches!(e.kind(), NotFound | BrokenPipe | UnexpectedEof)
}

pub fn pedir(address: &str, pedido: &Value) -> io::Result<Value> {
    pedir_por(ligar(address)?, pedido).map(|(resposta, _)| resposta)
}

pub fn ligar(address: &str) -> io::Result<File> {
    Canal::ligar(&ficha::canal(&ficha::raiz(), address)?, PRAZO)
}

pub fn pedir_por(canal: File, pedido: &Value) -> io::Result<(Value, File)> {
    let mut resposta = Value::Null;
    let canal = conversar(canal, pedido, |q| {
        resposta = serde_json::from_slice(&q.dados)?;
        Ok(true)
    })?;
    Ok((resposta, canal))
}

/// O que o segurador guardou da saída de um terminal vivo.
pub fn pedir_saida(address: &str) -> io::Result<Guardado> {
    let (mut cabeca, mut bytes) = (Value::Null, Vec::new());
    conversar(ligar(address)?, &json!({"op": "saida"}), |q| {
        if q.canal == 0 {
            cabeca = serde_json::from_slice(&q.dados)?;
        } else {
            bytes.extend(q.dados);
        }
        Ok(bytes.len() as u64 >= cabeca["bytes"].as_u64().unwrap_or(0))
    })?;
    Guardado::recebido(&cabeca, &bytes)
}

/// Manda um pedido e entrega cada quadro da resposta a `chegou`, até ele dizer que veio tudo.
fn conversar(
    mut canal: File,
    pedido: &Value,
    mut chegou: impl FnMut(Quadro) -> io::Result<bool>,
) -> io::Result<File> {
    canal.write_all(&codificar(&Quadro {
        canal: 0,
        tipo: Tipo::Data,
        dados: serde_json::to_vec(pedido)?,
    }))?;
    let mut decodificador = Decodificador::default();
    let mut pedaco = [0; 16 * 1024];
    loop {
        let n = canal.read(&mut pedaco)?;
        if n == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        let quadros = decodificador
            .alimentar(&pedaco[..n])
            .map_err(|_| io::Error::other("resposta grande demais"))?;
        for q in quadros {
            if chegou(q)? {
                return Ok(canal);
            }
        }
    }
}

/// A ficha pelo segurador, que sabe também a mensagem e os ajudantes; se ele acabou, a do disco.
fn mostrar(f: &Ficha) -> Result<Value, Recusa> {
    let mut v = match pedir(&f.address, &json!({"op": "ficha"})) {
        Err(e) if acabou(&e) => {
            let mut v = json!(achar(&f.address)?);
            v["records"] = json!({});
            v
        }
        r => r.map_err(interno)?,
    };
    let campos = v.as_object_mut().expect("a ficha é um objeto");
    let estado = campos.remove("status").unwrap_or_default();
    let tipo = campos.remove("status_kind").unwrap_or_default();
    let mensagem = campos.remove("status_msg").unwrap_or_default();
    // O texto `"status":"working"` é o que a espera do Antigravity procura.
    campos.insert("agent".into(), json!({"status": estado}));
    let status = if estado.is_null() {
        Value::Null
    } else {
        json!({"state": estado, "kind": tipo, "msg": mensagem})
    };
    campos.insert("status".into(), status);
    Ok(v)
}

/// A tela e até `linhas` acima dela; de quem terminou, o mesmo tanto do que ficou guardado.
fn ler(f: &Ficha, linhas: usize) -> Result<String, Recusa> {
    let mut f = f.clone();
    // De novo se ele terminou no meio, ou se escreveu mais depressa do que se leu.
    for _ in 0..3 {
        if !vivo(&f) {
            break;
        }
        match pedir_saida(&f.address) {
            Err(e) if acabou(&e) => f = achar(&f.address)?,
            r => return r.map(|g| tela::texto(&g, linhas)).map_err(interno),
        }
    }
    if f.state == Estado::Lost {
        let mensagem = "Este agente caiu, e a tela dele não ficou guardada.";
        return recusa("lost", mensagem);
    }
    let texto = ficha::ler_fim(&f.address).map_err(interno)?;
    Ok(tela::ultimas(&texto, linhas.saturating_add(f.rows.into())).to_owned())
}

fn resumo(f: &Ficha) -> Value {
    let mut v = json!(f);
    v.as_object_mut()
        .expect("a ficha é um objeto")
        .remove("labels");
    v
}

fn listar(todos: bool) -> Value {
    let fichas = ficha::ler_todas().into_iter();
    let quais: Vec<_> = fichas
        .filter(|f| todos || vivo(f))
        .map(|f| resumo(&f))
        .collect();
    json!({"terminals": quais})
}

/// Prazo vencido não é erro: o agente segue trabalhando. Quem terminou devolve o código do programa.
fn esperar(f: &Ficha, prazo: u64) -> Result<(Value, i32), Recusa> {
    let pedido = json!({"op": "esperar", "prazo_ms": prazo.saturating_mul(1000)});
    let v = match pedir(&f.address, &pedido) {
        Err(e) if acabou(&e) => json!(achar(&f.address)?),
        r => r.map_err(interno)?,
    };
    let (motivo, codigo) = if v["state"] == "finished" || v["state"] == "lost" {
        (
            "exit",
            v["exit_code"].as_u64().map_or(1, |c| c as u32 as i32),
        )
    } else if v["esgotou"] == true {
        ("timeout", 0)
    } else {
        ("status", 0)
    };
    let r = json!({
        "terminal": f.address,
        "status": v["status"],
        "turn": v["turn"],
        "reason": motivo,
    });
    Ok((r, codigo))
}

/// Só volta com o terminal terminado e o nome livre: os scripts abrem outro igual logo depois.
fn encerrar(f: &Ficha) -> Result<Value, Recusa> {
    let feito = ligar(&f.address).and_then(|c| pedir_por(c, &json!({"op": "encerrar"})));
    match feito {
        // O canal fecha quando o segurador sai, o que pode aparecer como erro.
        Ok((_, mut canal)) => drop(io::copy(&mut canal, &mut io::sink())),
        Err(e) if acabou(&e) => {}
        Err(e) => return Err(interno(e)),
    }
    let f = achar(&f.address)?;
    Ok(json!({"address": f.address, "state": f.state}))
}

fn tirar(f: &Ficha) -> Result<Value, Recusa> {
    if vivo(f) {
        return recusa("live", "Este terminal ainda está aberto. Encerre-o antes.");
    }
    ficha::apagar(&f.address).map_err(interno)?;
    Ok(json!({"address": f.address}))
}

fn rotular(alvo: &str, pares: &[&str]) -> Result<Value, Recusa> {
    let labels: BTreeMap<_, _> = pares.iter().map(|p| par(p)).collect::<Result<_, _>>()?;
    let f = achar(alvo)?;
    let pedido = json!({"op": "rotular", "labels": labels});
    match pedir(&f.address, &pedido) {
        Err(e) if acabou(&e) => return recusa("finished", "Este agente já terminou."),
        r => r.map_err(interno)?,
    };
    Ok(json!({"address": f.address}))
}

/// Uma linha por mudança de ficha, até quem lê ir embora.
fn eventos() -> ! {
    let fichas = || {
        let todas = ficha::ler_todas().into_iter();
        todas
            .map(|f| (f.address.clone(), f))
            .collect::<BTreeMap<_, _>>()
    };
    let mut antes = fichas();
    while sistema::saida_aberta() {
        thread::sleep(RONDA_DOS_EVENTOS);
        let agora = fichas();
        for (address, f) in &agora {
            if antes.get(address) != Some(f) {
                escrever(&json!(f));
            }
        }
        antes = agora;
    }
    std::process::exit(0)
}

/// Sem espaços, que os scripts não esperam, e só com letras simples: o Python do Windows lê a entrada na escrita do
/// país e quebraria num acento. Quem fechou a saída não quer a resposta.
pub fn escrever(v: &Value) {
    let _ = writeln!(io::stdout(), "{}", so_ascii(&v.to_string()));
}

fn so_ascii(json: &str) -> String {
    let mut r = String::new();
    for c in json.chars() {
        if c.is_ascii() {
            r.push(c);
        } else {
            for u in c.encode_utf16(&mut [0; 2]) {
                r.push_str(&format!("\\u{u:04x}"));
            }
        }
    }
    r
}
