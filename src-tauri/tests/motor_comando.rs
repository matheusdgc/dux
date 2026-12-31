//! O `hc` do motor, chamado como os scripts do time o chamam, de fora e de dentro dos terminais.
#![cfg(windows)]

use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, Command, Output, Stdio};
use std::sync::Barrier;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

#[allow(dead_code)] // `motor_terminal` usa o resto.
#[path = "comum/motor.rs"]
mod motor;

use motor::ficha::{Estado, Ficha};
use motor::quadro::{Decodificador, Quadro, Tipo, codificar};
use motor::sistema::{self, Canal, prova};
use motor::{BancaMotor, PRAZO, ate, git, recusa, resposta};

fn agente(b: &BancaMotor) -> String {
    b.pasta.join("agente.exe").to_str().unwrap().to_owned()
}

/// Um agente que manda os avisos que o teste digita, já parado.
fn mandado(b: &BancaMotor, nome: &str) -> Ficha {
    let mut hc = b.hc(&["run", "--bg", "--json", "--name", nome, &agente(b)]);
    let r = resposta(&hc.env("AGENTE_FALSO", "mandado").output().unwrap());
    ate_estado(b, r["address"].as_str().unwrap(), "idle")
}

fn ate_estado(b: &BancaMotor, address: &str, estado: &str) -> Ficha {
    ate(estado, || {
        Some(b.ficha(address)).filter(|f| f.status.as_deref() == Some(estado))
    })
}

/// Um roteiro de `sh` na casa do agente: assim os testes não dependem de aspas para montar a cena.
fn roteiro(b: &BancaMotor, texto: &str) {
    fs::write(b.casa().join("roteiro.sh"), texto).unwrap();
}

/// O que um roteiro deixou num arquivo da casa, quando o seguinte dele já existe.
fn deixou(b: &BancaMotor, arquivo: &str) -> String {
    let caminho = b.casa().join(arquivo);
    ate(arquivo, || caminho.exists().then_some(()));
    fs::read_to_string(caminho).unwrap()
}

fn python() -> String {
    let codigo = "import sys;sys.stdout.reconfigure(encoding='utf-8');print(sys.executable)";
    let saida = Command::new("python")
        .args(["-c", codigo])
        .output()
        .unwrap();
    String::from_utf8(saida.stdout).unwrap().trim().to_owned()
}

/// O PATH de um `hc` da banca, com mais uma pasta na frente.
fn com_pasta(hc: &mut Command, pasta: &Path) {
    let antes = hc.get_envs().find(|(n, _)| *n == "PATH").unwrap().1;
    let mut path = pasta.as_os_str().to_owned();
    path.push(";");
    path.push(antes.unwrap());
    hc.env("PATH", path);
}

#[test]
fn o_hc_de_dentro_e_o_nosso() {
    let b = BancaMotor::nova();
    // Outro `hc` na frente de tudo no PATH de quem chama, como o do Herdr.
    let outro = b.pasta.join("outro");
    fs::create_dir(&outro).unwrap();
    fs::copy(agente(&b), outro.join("hc.exe")).unwrap();
    let python = python();
    roteiro(
        &b,
        "command -v hc > por-sh\n\
         bash -lc 'command -v hc' > por-bash\n\
         python dentro.py\n\
         \"$SYSTEMROOT/System32/WindowsPowerShell/v1.0/powershell.exe\" -NoProfile -Command \
         \"[IO.File]::WriteAllText('por-powershell', (Get-Command hc).Source)\"\n\
         echo > pronto\n",
    );
    fs::write(
        b.casa().join("dentro.py"),
        "import json, os, shutil, subprocess\n\
         r = subprocess.run(['hc', 'get', '--json', os.environ['HC_TERMINAL_ID']], capture_output=True)\n\
         json.dump([shutil.which('hc'), json.loads(r.stdout), dict(os.environ)], open('por-python', 'w'))\n",
    )
    .unwrap();
    let mut hc = b.hc(&["run", "--name", "dentro", "sh", "roteiro.sh"]);
    com_pasta(&mut hc, Path::new(&python).parent().unwrap());
    com_pasta(&mut hc, &outro);
    let path = hc.get_envs().find(|(n, _)| *n == "PATH").unwrap().1;
    let path = path.unwrap().to_str().unwrap().to_owned();
    // De outro motor: nada disso pode chegar ao agente.
    hc.envs([
        ("HC_TERMINAL_ID", "t9"),
        ("HC_SESSION", "do-outro"),
        ("hc_socket", "do-outro"),
        ("SEGREDO", "meu"),
        // Todo Windows tem, e sem ela o PowerShell não acha programa nenhum.
        ("PATHEXT", ".COM;.EXE;.BAT;.CMD"),
    ]);
    let f = resposta(&hc.output().unwrap());
    deixou(&b, "pronto");

    for quem in ["por-sh", "por-bash"] {
        let achado = deixou(&b, quem);
        let de_windows = Command::new(git().join("usr/bin/cygpath.exe"))
            .args(["-w", achado.trim()])
            .output()
            .unwrap();
        let de_windows = String::from_utf8(de_windows.stdout).unwrap();
        // O `sh` diz `hc`, sem o `.exe`.
        assert_eq!(
            Path::new(de_windows.trim()).with_extension("exe"),
            b.hc_exe(),
            "{quem}: {achado}"
        );
    }
    let v: Value = serde_json::from_str(&deixou(&b, "por-python")).unwrap();
    for achado in [v[0].as_str().unwrap(), &deixou(&b, "por-powershell")] {
        assert_eq!(
            achado.to_lowercase(),
            b.hc_exe().to_str().unwrap().to_lowercase()
        );
    }
    assert_eq!(v[1]["address"], f["address"]);
    assert_eq!(v[1]["name"], "dentro");
    let ambiente = v[2].as_object().unwrap();
    let do_motor: Vec<_> = ambiente
        .iter()
        .filter(|(n, _)| n.to_uppercase().starts_with("HC_") || n.starts_with("DUX_"))
        .collect();
    assert_eq!(do_motor, [(&"HC_TERMINAL_ID".to_owned(), &f["address"])]);
    assert_eq!(ambiente["SEGREDO"], "meu");
    // O de quem chamou, inteiro, com a nossa pasta logo antes.
    let versao = b.hc_exe().parent().unwrap().display().to_string();
    let de_dentro = ambiente["PATH"].as_str().unwrap();
    assert!(
        de_dentro.ends_with(&format!("{versao};{path}")),
        "{de_dentro}"
    );
}

#[test]
fn argumentos_iguais() {
    let b = BancaMotor::nova();
    // O Windows aceita 32 mil letras na linha inteira.
    let longo = "ção \"x\" \\ $HOME 'y' 🚀 ".repeat(1000);
    let casos = [
        r"C:\Users\João da Silva\projeto novo\",
        "",
        "aspas \" e \\\" e \\\\\" e 'simples' e '",
        "$HOME `id` $(touch injetou) ${PATH} !! \\",
        "%PATH% & echo x | more > injetou < y ^ ; touch injetou",
        "'; touch injetou; '",
        "linha 1\nlinha 2\r\nlinha 3\r",
        "ação é ñ ü € 👩‍💻🚀 日本語",
        "*.py ? [a-z]* {a,b} ~ (x) #y",
        "*",
        "@roteiro.sh",
        "~",
        "-c",
        "--name",
        "--",
        "\"\"",
        " ",
        "\t",
        &longo,
        "fim",
    ];
    let (agente, registro) = (agente(&b), b.casa().join("argumentos.json"));
    // Os agentes instalados pelo npm são um roteiro de `sh` sem extensão: o Windows sozinho não os abre.
    let npm = b.pasta.join("npm");
    fs::create_dir(&npm).unwrap();
    fs::write(
        npm.join("claude"),
        "#!/bin/sh\nexec \"$(dirname \"$0\")/../agente.exe\" \"$@\"\n",
    )
    .unwrap();
    for antes in [
        &[&*agente][..],
        &["claude"],
        &["sh", "-c", "\"$0\" \"$@\"", &agente],
    ] {
        let args = [&["run", "--json"], antes, &casos].concat();
        let mut hc = b.hc(&args);
        com_pasta(&mut hc, &npm);
        let saida = hc.env("AGENTE_ARGUMENTOS", &registro).output().unwrap();
        resposta(&saida);
        ate("os argumentos", || registro.exists().then_some(()));
        let lidos: Vec<String> = serde_json::from_slice(&fs::read(&registro).unwrap()).unwrap();
        assert_eq!(lidos.len(), casos.len(), "{antes:?}");
        for (lido, dado) in lidos.iter().zip(casos) {
            assert!(lido == dado, "{antes:?}: {dado:.80?} virou {lido:.80?}");
        }
        fs::remove_file(&registro).unwrap();
    }
    assert!(!b.casa().join("injetou").exists());
}

#[test]
fn sem_o_git() {
    let b = BancaMotor::nova();
    // O PATH da banca só tem a pasta do Windows, onde o `bash.exe` é o do Linux.
    let mut hc = b.comando(b.hc_exe());
    let saida = hc
        .args(["run", "sh", "-c", "echo abc123"])
        .output()
        .unwrap();
    let (kind, mensagem) = recusa(&saida);
    assert_eq!(kind, "sh_missing");
    assert_eq!(
        mensagem,
        "Não achei o Git para Windows. Instale-o e tente de novo."
    );
    assert!(b.fichas().is_empty());
}

#[test]
fn nome_unico() {
    let b = BancaMotor::nova();
    let agente = agente(&b);
    let abrir = || {
        let mut hc = b.hc(&["run", "--bg", "--json", "--name", "vitrine-front", &agente]);
        hc.output().unwrap()
    };
    let largada = Barrier::new(3);
    let saidas: Vec<_> = thread::scope(|s| {
        let todos: Vec<_> = (0..3)
            .map(|_| {
                s.spawn(|| {
                    largada.wait();
                    abrir()
                })
            })
            .collect();
        todos.into_iter().map(|t| t.join().unwrap()).collect()
    });
    let (abriu, nao): (Vec<_>, Vec<_>) = saidas.iter().partition(|s| s.status.success());
    assert_eq!((abriu.len(), nao.len()), (1, 2));
    for s in nao {
        assert_eq!(recusa(s).0, "name_taken");
    }
    // Quem não abriu não deixa ficha.
    assert_eq!(b.fichas().len(), 1);
    assert_eq!(resposta(abriu[0])["name"], "vitrine-front");

    // `kill` só volta com o nome livre.
    for _ in 0..3 {
        b.hc_json(&["kill", "vitrine-front"]);
        resposta(&abrir());
    }

    for ruim in ["", "Maiúsculo abc123", "com espaço", "d7", &"a".repeat(33)] {
        let (kind, mensagem) = recusa(&b.hc(&["run", "--name", ruim, &agente]).output().unwrap());
        assert_eq!(kind, "invalid_params", "{ruim}");
        assert!(!mensagem.contains("abc123"));
    }
    b.hc_json(&["run", "--name", &"a_-9".repeat(8), &agente]);
}

#[test]
fn filho_termina_com_o_pai() {
    let b = BancaMotor::nova();
    let agente = agente(&b).replace('\\', "/");
    roteiro(
        &b,
        &format!(
            "hc run --name filho '{agente}'\n\
             hc run --name solto --outlive-parent '{agente}'\n\
             hc run --name sem-pai --no-parent '{agente}'\n\
             echo > pronto\n\
             read x\n"
        ),
    );
    let pai = b.hc_json(&["run", "--name", "pai", "sh", "roteiro.sh"]);
    let pai = pai["address"].as_str().unwrap().to_owned();
    deixou(&b, "pronto");
    let por_nome = |nome: &str| {
        let todas = b.fichas();
        todas.into_iter().find(|f| f.name.as_deref() == Some(nome))
    };
    let [filho, solto, sem_pai] = ["filho", "solto", "sem-pai"].map(|n| por_nome(n).expect(n));
    assert_eq!(filho.parent.as_ref(), Some(&pai));
    assert_eq!(solto.parent.as_ref(), Some(&pai));
    assert_eq!(sem_pai.parent, None);

    b.hc_json(&["kill", "pai"]);
    assert_eq!(b.ate_terminar(&filho).state, Estado::Finished);
    for f in [solto, sem_pai] {
        assert_eq!(b.ficha(&f.address).state, Estado::Live);
        assert!(prova::vivo(f.processo));
    }
}

#[test]
fn filho_de_quem_ainda_abre() {
    let b = BancaMotor::nova();
    // O programa pode chamar o `hc` antes de a ficha do terminal dele dizer que abriu.
    let pai = mandado(&b, "pai");
    let mut abrindo = pai.clone();
    abrindo.state = Estado::Starting;
    let ficha = b.raiz.join("terminais/d1.json");
    fs::write(ficha, serde_json::to_vec(&abrindo).unwrap()).unwrap();
    let mut hc = b.hc(&["run", &agente(&b)]);
    let r = resposta(&hc.env("HC_TERMINAL_ID", "d1").output().unwrap());
    let filho = b.ficha(r["address"].as_str().unwrap());
    assert_eq!(filho.parent.as_deref(), Some("d1"));
}

#[test]
fn filho_cai_com_o_pai_que_caiu() {
    let b = BancaMotor::nova();
    let pai = mandado(&b, "pai");
    let agente = agente(&b);
    let mut hc = b.hc(&["run", "--name", "filho", &agente]);
    resposta(&hc.env("HC_TERMINAL_ID", &pai.address).output().unwrap());
    let filho = b.fichas().remove(1);
    assert_eq!(filho.parent.as_ref(), Some(&pai.address));
    motor::matar(pai.processo);
    b.ate_terminar(&filho);
}

#[test]
fn canal_que_fecha_nao_e_o_fim_do_pai() {
    let b = BancaMotor::nova();
    let mut canal = Canal::criar(&b.canal("d99")).unwrap();
    let mut pedido: Value = serde_json::from_slice(&b.pedido(&b.linha_do_agente())).unwrap();
    pedido["parent"] = json!("d99");
    let saida = b.abrir_por(b.comando(b.hc_exe()), pedido.to_string().as_bytes());
    let filho: Ficha = serde_json::from_value(resposta(&saida)).unwrap();
    // O pai larga a conversa duas vezes e continua lá. Só o filho liga aqui, e ele volta.
    let voltou = thread::spawn(move || {
        drop(canal.aceitar().unwrap());
        drop(canal.aceitar().unwrap());
        (canal.aceitar().unwrap(), canal)
    });
    ate("o filho voltar", || {
        assert!(prova::vivo(filho.processo), "o pai não saiu");
        voltou.is_finished().then_some(())
    });
    assert_eq!(b.ficha(&filho.address).state, Estado::Live);
    drop(voltou.join().unwrap());
    b.ate_terminar(&filho);
}

/// Chama o `hc` como a ferramenta de terminal de um agente: um processo dele, num grupo que acaba com ela.
fn numa_ferramenta(b: &BancaMotor, hc: &Command) -> (Output, prova::Grupo) {
    let mut preso = Command::new(git().join("bin/sh.exe"))
        .env_clear()
        .envs(hc.get_envs().filter_map(|(n, v)| Some((n, v?))))
        .current_dir(b.casa())
        .args(["-c", "read x; \"$0\" \"$@\""])
        .arg(hc.get_program())
        .args(hc.get_args())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let grupo = prova::Grupo::prender(&preso, false).unwrap();
    preso.stdin.take().unwrap().write_all(b"\n").unwrap();
    (preso.wait_with_output().unwrap(), grupo)
}

#[test]
fn grupo_que_nao_deixa_sair() {
    let b = BancaMotor::nova();
    let pai = mandado(&b, "pai");
    let mut hc = b.hc(&["run", "--name", "filho", &agente(&b)]);
    hc.env("HC_TERMINAL_ID", &pai.address)
        // Só a ferramenta sabe dele: o filho abre com o ambiente de quem pediu, e não com o do pai.
        .env("AGENTE_ARGUMENTOS", b.casa().join("argumentos.json"));
    let (saida, grupo) = numa_ferramenta(&b, &hc);
    let r = resposta(&saida);
    assert_eq!(r["name"], "filho");
    let filho = b.ficha(r["address"].as_str().unwrap());
    // O cargo e outros programas prendem os próprios testes num grupo; fora de um, tem de estar solto.
    let livre = sistema::fora_do_grupo().unwrap();
    assert!(filho.solto || !livre);
    let avisou = String::from_utf8_lossy(&saida.stderr).contains("fecha junto");
    assert_eq!(avisou, !filho.solto);
    assert_eq!(filho.parent, Some(pai.address));

    drop(grupo);
    deixou(&b, "argumentos.json");
    b.ate_mostrar(&filho.address, "PRONTO");
    b.digitar(&filho.address, "oi\r");
    b.ate_mostrar(&filho.address, "RECEBI");
    assert_eq!(b.ficha(&filho.address).state, Estado::Live);

    // Uma recusa atravessa o segurador do pai igual.
    let mut hc = b.hc(&["run", "--name", "filho", &agente(&b)]);
    let saida = hc.env("HC_TERMINAL_ID", "d1").output().unwrap();
    assert_eq!(recusa(&saida).0, "name_taken");
}

#[test]
fn um_pedido_perdido_nao_abre_dois() {
    let b = BancaMotor::nova();
    let pai = mandado(&b, "pai");
    motor::matar(pai.processo);
    // No lugar do segurador do pai, um que aceita o pedido e cai antes de responder.
    let mut canal = ate("o canal livre", || {
        Canal::criar(&b.canal(&pai.address)).ok()
    });
    let mut hc = b.hc(&["run", &agente(&b)]);
    hc.env("HC_TERMINAL_ID", &pai.address);
    let _canal = thread::scope(|s| {
        let segurador = s.spawn(move || {
            let mut quem = canal.aceitar().unwrap();
            assert!(quem.read(&mut [0; 4096]).unwrap() > 0);
            canal
        });
        let (saida, _grupo) = numa_ferramenta(&b, &hc);
        assert_eq!(recusa(&saida).0, "internal");
        segurador.join().unwrap()
    });
    // Ele pode ter aberto: quem chamou é que confere.
    assert_eq!(b.fichas().len(), 1);

    // A que nem deu para ligar, nada foi pedido: o `hc` abre ele mesmo.
    let _vaga = Canal::ligar(&b.canal(&pai.address), PRAZO).unwrap();
    let (saida, _grupo) = numa_ferramenta(&b, &hc);
    resposta(&saida);
    assert_eq!(b.fichas().len(), 2);
}

#[test]
fn quem_ja_saiu_ainda_diz_o_codigo() {
    let cmd = std::env::var_os("ComSpec").unwrap();
    let processo = sistema::soltar(Path::new(&cmd), &["/c", "exit", "183"], b"").unwrap();
    thread::sleep(Duration::from_millis(500));
    assert_eq!(sistema::esperar(&processo), 183);
}

/// O trecho do `state_of` do `herdr-delegate`, igual.
const STATE_OF: &str = "import sys,json;d=json.load(sys.stdin);s=d.get('status');print(s.get('state','') if isinstance(s,dict) else '')";

#[test]
fn formas_do_json() {
    let b = BancaMotor::nova();
    let f = mandado(&b, "cto-loja");
    let a = &f.address;
    let texto = |args: &[&str]| {
        let saida = b.hc(args).output().unwrap();
        assert!(saida.status.success());
        String::from_utf8(saida.stdout)
            .unwrap()
            .trim_end()
            .to_owned()
    };
    // Sem os rótulos, que o `ls` não mostra.
    b.hc_json(&[
        "label",
        "cto-loja",
        "herdr.run=vitrine",
        "herdr.frente=Área = 1",
    ]);
    // "Quer “Área”?"
    b.digitar(
        a,
        "state=working\rstate=blocked:kind=question:msg=UXVlciDigJzDgXJlYeKAnT8=\r",
    );
    let f = ate_estado(&b, a, "blocked");
    let (casa, criado, desde) = (
        json!(b.casa()).to_string().replace('é', "\\u00e9"),
        f.created_ms,
        f.status_ms.unwrap(),
    );
    let (processo, solto) = (f.processo, f.solto);
    assert_eq!(
        texto(&["get", "--json", "cto-loja"]),
        format!(
            r#"{{"address":"d1","agent":{{"status":"blocked"}},"cols":120,"created_ms":{criado},"cwd":{casa},"exit_code":null,"finished_ms":null,"labels":{{"herdr.frente":"\u00c1rea = 1","herdr.run":"vitrine"}},"name":"cto-loja","parent":null,"processo":{processo},"records":{{}},"rows":40,"solto":{solto},"state":"live","status":{{"kind":"question","msg":"Quer \u201c\u00c1rea\u201d?","state":"blocked"}},"status_ms":{desde},"template":null,"turn":1,"versao":"0.7.1-teste"}}"#
        )
    );
    assert_eq!(
        texto(&["ls", "--json"]),
        format!(
            r#"{{"terminals":[{{"address":"d1","cols":120,"created_ms":{criado},"cwd":{casa},"exit_code":null,"finished_ms":null,"name":"cto-loja","parent":null,"processo":{processo},"rows":40,"solto":{solto},"state":"live","status":"blocked","status_kind":"question","status_ms":{desde},"template":null,"turn":1,"versao":"0.7.1-teste"}}]}}"#
        )
    );
    assert_eq!(
        texto(&["wait", "cto-loja", "--timeout", "60"]),
        r#"{"reason":"status","status":"blocked","terminal":"d1","turn":1}"#
    );
    // O Python do script lê a entrada na escrita do Windows, e `Á` e `”` em UTF-8 o derrubariam.
    let state_of = || {
        let mut py = Command::new(python())
            .args(["-c", STATE_OF])
            .env_remove("PYTHONUTF8")
            .env_remove("PYTHONIOENCODING")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let get = b.hc(&["get", "--json", a]).output().unwrap().stdout;
        py.stdin.take().unwrap().write_all(&get).unwrap();
        String::from_utf8(py.wait_with_output().unwrap().stdout).unwrap()
    };
    assert_eq!(state_of().trim(), "blocked");
    b.digitar(a, "state=working\r");
    ate_estado(&b, a, "working");
    assert_eq!(state_of().trim(), "working");
    // O que a espera do Antigravity procura, e o que o `herdr-ctos` manda, com a opção no fim.
    assert!(texto(&["get", a, "--json"]).contains(r#""status":"working""#));
    // Sem estado não há agente: um terminal comum.
    b.digitar(a, "state=clear\r");
    let v = ate("limpar", || {
        Some(b.hc_json(&["get", a])).filter(|v| v["status"].is_null())
    });
    assert_eq!(v["agent"], json!({"status": null}));
}

#[test]
fn esperar_de_cada_jeito() {
    let b = BancaMotor::nova();
    let f = mandado(&b, "papel");
    let a = &f.address;
    let esperar = |alvo: &str, prazo: &str| {
        let saida = b.hc(&["wait", alvo, "--timeout", prazo]).output().unwrap();
        let texto = String::from_utf8(saida.stdout).unwrap();
        (texto.trim_end().to_owned(), saida.status.code())
    };
    // O que o `not_started` do script procura: ele abriu parado, e o turno ainda não veio.
    assert_eq!(
        esperar("papel", "60"),
        (
            r#"{"reason":"status","status":"idle","terminal":"d1","turn":0}"#.into(),
            Some(0)
        )
    );
    b.digitar(a, "state=working\r");
    ate_estado(&b, a, "working");
    // Prazo vencido é notícia, não erro.
    assert_eq!(
        esperar(a, "1"),
        (
            r#"{"reason":"timeout","status":"working","terminal":"d1","turn":1}"#.into(),
            Some(0)
        )
    );
    b.digitar(a, "state=done\r");
    assert_eq!(
        esperar(a, "60"),
        (
            r#"{"reason":"status","status":"done","terminal":"d1","turn":1}"#.into(),
            Some(0)
        )
    );

    // Quem termina no meio da espera, com o código do programa.
    b.hc_json(&["run", "--name", "conta", "sh", "-c", "read x; exit 7"]);
    let fim = (
        r#"{"reason":"exit","status":null,"terminal":"d2","turn":0}"#.to_owned(),
        Some(7),
    );
    thread::scope(|s| {
        let espera = s.spawn(|| esperar("conta", "60"));
        b.digitar("d2", "\r");
        assert_eq!(espera.join().unwrap(), fim);
    });
    // E quem já tinha terminado.
    assert_eq!(esperar("conta", "60"), fim);
    // O segurador que caiu também acabou.
    motor::matar(f.processo);
    ate("cair", || (b.ficha(a).state == Estado::Lost).then_some(()));
    // `"status":"working"` faria o script esperar para sempre.
    assert_eq!(
        esperar(a, "60"),
        (
            r#"{"reason":"exit","status":null,"terminal":"d1","turn":1}"#.into(),
            Some(1)
        )
    );

    for alvo in ["ninguem", "d99", "", r"d1\..\d1", "t9"] {
        let saida = b.hc(&["wait", alvo, "--timeout", "60"]).output().unwrap();
        assert_eq!(recusa(&saida).0, "not_found", "{alvo}");
    }
    let saida = b.hc(&["wait", "conta", "--timeout", "logo"]).output();
    assert_eq!(recusa(&saida.unwrap()).0, "invalid_params");
}

/// Um `hc wait` de 3 s cujo segurador caiu. No lugar dele, um canal que fecha cada conversa depois de `atender`, e some
/// um instante depois da última.
fn esperar_por_quem_caiu(
    mut atender: impl FnMut(&mut File) -> bool + Send,
) -> (String, Option<i32>) {
    let b = BancaMotor::nova();
    let f = mandado(&b, "papel");
    motor::matar(f.processo);
    let nome = b.canal(&f.address);
    let canal = ate("o canal livre", || Canal::criar(&nome).ok());
    let basta = AtomicBool::new(false);
    thread::scope(|s| {
        s.spawn(|| {
            // Aqui dentro, para o nome sumir no fim.
            let mut canal = canal;
            loop {
                let seguir = atender(&mut canal.aceitar().unwrap());
                if !seguir || basta.load(Ordering::Relaxed) {
                    break;
                }
            }
            thread::sleep(Duration::from_millis(200));
        });
        let mut hc = b.hc(&["wait", "papel", "--timeout", "3"]);
        let saida = hc.output().unwrap();
        basta.store(true, Ordering::Relaxed);
        // Solta quem ainda espera uma conversa.
        let _ = Canal::ligar(&nome, PRAZO);
        let texto = String::from_utf8(saida.stdout).unwrap();
        (texto.trim_end().to_owned(), saida.status.code())
    })
}

#[test]
fn espera_cortada_nao_e_turno_acabado() {
    let caiu = r#"{"reason":"exit","status":null,"terminal":"d1","turn":0}"#;
    assert_eq!(esperar_por_quem_caiu(|_| false), (caiu.into(), Some(1)));

    // Continua lá: a espera segue, com o que falta do prazo.
    let mut vezes = 0;
    let r = esperar_por_quem_caiu(|quem| {
        vezes += 1;
        if vezes == 1 {
            return true;
        }
        let mut pedaco = [0; 4096];
        let n = quem.read(&mut pedaco).unwrap();
        let mut pedido = Decodificador::default();
        let pedido = pedido.alimentar(&pedaco[..n]).unwrap().remove(0);
        let pedido: Value = serde_json::from_slice(&pedido.dados).unwrap();
        assert!(pedido["prazo_ms"].as_u64().unwrap() < 3000, "{pedido}");
        let resposta = Quadro {
            canal: 0,
            tipo: Tipo::Data,
            dados: br#"{"state":"live","status":"done","turn":4}"#.to_vec(),
        };
        quem.write_all(&codificar(&resposta)).unwrap();
        // Até ele ler e sair.
        let _ = quem.read(&mut pedaco);
        false
    });
    let parou = r#"{"reason":"status","status":"done","terminal":"d1","turn":4}"#;
    assert_eq!(r, (parou.into(), Some(0)));

    // Quem sempre fecha não segura a espera além do prazo.
    let venceu = r#"{"reason":"timeout","status":"idle","terminal":"d1","turn":0}"#;
    assert_eq!(esperar_por_quem_caiu(|_| true), (venceu.into(), Some(0)));
}

#[test]
fn listar_encerrar_e_tirar() {
    let b = BancaMotor::nova();
    let (um, dois) = (mandado(&b, "um"), mandado(&b, "dois"));
    let nomes = |args: &[&str]| -> Vec<String> {
        let v = b.hc_json(args);
        let todos = v["terminals"].as_array().unwrap().iter();
        todos.map(|t| t["name"].as_str().unwrap().into()).collect()
    };
    assert_eq!(nomes(&["ls"]), ["um", "dois"]);
    // Vivo não sai da lista.
    assert_eq!(recusa(&b.hc(&["rm", "um"]).output().unwrap()).0, "live");
    b.hc_json(&["kill", "um"]);
    // Só volta com tudo gravado, e repetir não é erro.
    assert_eq!(b.ficha(&um.address).state, Estado::Finished);
    b.hc_json(&["kill", "um"]);
    assert_eq!(nomes(&["ls", "--json"]), ["dois"]);
    assert_eq!(nomes(&["ls", "--all", "--json"]), ["um", "dois"]);
    let r = b.hc(&["label", "um", "a=b"]).output().unwrap();
    assert_eq!(recusa(&r).0, "finished");

    // Com dois do mesmo nome, vale o vivo.
    let outro = mandado(&b, "um");
    assert_eq!(b.hc_json(&["get", "um"])["address"], *outro.address);
    b.hc_json(&["kill", "um"]);
    // E entre os terminados, o último.
    b.hc_json(&["rm", "um"]);
    assert_eq!(b.hc_json(&["get", "um"])["address"], *um.address);

    motor::matar(dois.processo);
    ate("cair", || nomes(&["ls"]).is_empty().then_some(()));
    assert_eq!(b.hc_json(&["get", "dois"])["state"], "lost");
    b.hc_json(&["rm", "dois"]);
    assert_eq!(nomes(&["ls", "--all"]), ["um"]);

    for (args, kind) in [
        (&["label", "um", "sem-igual"][..], "invalid_params"),
        (&["label", "um", "=x"], "invalid_params"),
        (&["label", "um"], "invalid_params"),
        (&["get"], "invalid_params"),
        (&["kill", "ninguem"], "not_found"),
    ] {
        assert_eq!(recusa(&b.hc(args).output().unwrap()).0, kind, "{args:?}");
    }
}

#[test]
fn a_pasta_e_a_de_quem_chamou() {
    let b = BancaMotor::nova();
    let loja = b.casa().join("Loja Área");
    fs::create_dir(&loja).unwrap();
    let dizer = "cygpath -w \"$PWD\" > onde.novo && mv onde.novo onde";
    for (args, pasta) in [
        (&["run", "--cwd", "Loja Área", "sh", "-c", dizer][..], &loja),
        (&["run", "sh", "-c", dizer], &b.casa()),
    ] {
        let r = b.hc_json(args);
        assert_eq!(r["cwd"], json!(pasta));
        let onde = pasta.join("onde");
        ate("a pasta", || onde.exists().then_some(()));
        let onde = fs::read_to_string(onde).unwrap();
        assert_eq!(Path::new(onde.trim()), pasta);
    }
    for ruim in ["nao-existe", "Loja Área/onde", ""] {
        let saida = b.hc(&["run", "--cwd", ruim, "sh"]).output().unwrap();
        assert_eq!(recusa(&saida).0, "invalid_params", "{ruim}");
    }
    assert_eq!(b.fichas().len(), 2);
}

#[test]
fn rotulos_e_segredos() {
    let b = BancaMotor::nova();
    let agente = agente(&b);
    let mut hc = b.hc(&[
        "run",
        "--bg",
        "--json",
        "--no-notify",
        "--no-parent",
        "--keep",
        "--label",
        "herdr.space=e1",
        "--label",
        "herdr.project=C:/loja nova=2",
        "--name",
        "cto",
        "--cwd",
        ".",
        &agente,
        "abc123",
        "--label",
        "do=programa",
    ]);
    let r = resposta(&hc.env("SENHA", "so-no-ambiente").output().unwrap());
    assert_eq!(
        r,
        json!({"address": "d1", "name": "cto", "state": "live", "cwd": b.casa()})
    );
    b.ate_mostrar("d1", "abc123 --label do=programa");
    b.hc_json(&["label", "d1", "herdr.space=e2", "herdr.session=S1"]);
    let v = b.hc_json(&["get", "cto"]);
    assert_eq!(
        v["labels"],
        json!({"herdr.space": "e2", "herdr.project": "C:/loja nova=2", "herdr.session": "S1"})
    );
    let pasta = b.raiz.join("terminais");
    let com_segredo = || -> Vec<String> {
        let arquivos = fs::read_dir(&pasta).unwrap().map(|e| e.unwrap());
        arquivos
            .filter(|e| {
                let bytes = fs::read(e.path()).unwrap();
                assert!(!bytes.windows(14).any(|w| w == b"so-no-ambiente"));
                bytes.windows(6).any(|w| w == b"abc123")
            })
            .map(|e| e.file_name().into_string().unwrap())
            .collect()
    };
    assert!(com_segredo().is_empty(), "nada, enquanto o terminal vive");
    let (mut hc, linhas, _) = escutar(&b);
    ate("a primeira linha", || {
        b.hc_json(&["label", "cto", &format!("n={:?}", Instant::now())]);
        linhas.try_recv().ok()
    });
    b.hc_json(&["kill", "cto"]);
    loop {
        let evento = linhas.recv_timeout(PRAZO).expect("o fim nos eventos");
        assert!(!evento.to_string().contains("abc123"));
        if evento["state"] == "finished" {
            break;
        }
    }
    hc.kill().unwrap();
    hc.wait().unwrap();
    // Só o fim da tela, que a pessoa aceitou guardar por um dia. Ficha, lista e erros não.
    assert_eq!(com_segredo(), ["d1.fim.txt"]);
    for args in [
        &["get", "cto"][..],
        &["ls", "--all"],
        &["read", "cto", "--lines", "abc123"],
        &["run", "--bg", "nao-existe.exe", "abc123"],
    ] {
        let r = b.hc(args).output().unwrap();
        let tudo = [r.stdout, r.stderr].concat();
        assert!(!tudo.is_empty(), "{args:?}");
        assert!(
            !String::from_utf8_lossy(&tudo).contains("abc123"),
            "{args:?}"
        );
    }
    // Um dia depois, `arrumar` o leva; `rm`, na hora.
    let ficha = pasta.join("d1.json");
    let mut velha: Value = serde_json::from_slice(&fs::read(&ficha).unwrap()).unwrap();
    velha["finished_ms"] = json!(velha["finished_ms"].as_u64().unwrap() - 25 * 60 * 60 * 1000);
    fs::write(&ficha, velha.to_string()).unwrap();
    b.hc_json(&["arrumar"]);
    assert!(com_segredo().is_empty());
    let novo = b.hc_json(&["run", "--bg", &agente, "abc123"]);
    let novo = novo["address"].as_str().unwrap();
    b.ate_mostrar(novo, "abc123");
    b.hc_json(&["kill", novo]);
    assert_eq!(com_segredo(), [format!("{novo}.fim.txt")]);
    b.hc_json(&["rm", novo]);
    assert!(com_segredo().is_empty());
}

/// `hc events`, e o que ele escreve. Soltar as linhas o encerra.
fn escutar(b: &BancaMotor) -> (Child, Receiver<Value>, JoinHandle<()>) {
    let mut hc = b.hc(&["events"]).stdout(Stdio::piped()).spawn().unwrap();
    let saida = BufReader::new(hc.stdout.take().unwrap());
    let (mandar, linhas) = channel();
    let leitor = thread::spawn(move || {
        for l in saida.lines() {
            let l: Value = serde_json::from_str(&l.unwrap()).unwrap();
            // Quem escuta foi embora: a saída fecha aqui.
            if mandar.send(l).is_err() {
                return;
            }
        }
    });
    (hc, linhas, leitor)
}

#[test]
fn eventos() {
    let b = BancaMotor::nova();
    let f = mandado(&b, "cto");
    let (mut hc, linhas, leitor) = escutar(&b);
    // Até ele começar a olhar.
    let mut n = 0;
    ate("a primeira linha", || {
        n += 1;
        b.hc_json(&["label", "cto", &format!("n={n}")]);
        linhas.try_recv().ok()
    });
    b.hc_json(&["label", "cto", "n=fim"]);
    while b.hc_json(&["get", "cto"])["labels"]["n"] != "fim" {}
    b.digitar(&f.address, "state=working\r");
    let ate_dizer = |campo: &str, valor: &str| loop {
        let l = linhas.recv_timeout(PRAZO).expect(valor);
        if l[campo] == valor {
            return l;
        }
    };
    assert_eq!(ate_dizer("status", "working")["address"], "d1");
    let novo = mandado(&b, "novo");
    let nasceu = ate_dizer("name", "novo");
    assert_eq!(nasceu["address"], *novo.address);
    // Se ele parou logo, nascer e parar vêm juntos.
    if nasceu["status"] != "idle" {
        ate_dizer("status", "idle");
    }
    b.hc_json(&["kill", "novo"]);
    assert_eq!(ate_dizer("state", "finished")["address"], *novo.address);
    // Sem mudança, silêncio.
    let calado = linhas.recv_timeout(Duration::from_secs(1));
    assert!(calado.is_err(), "{calado:?}");

    // Quem para de ler solta o comando, mesmo que nada mude.
    let mut outro = b.hc(&["events"]).stdout(Stdio::piped()).spawn().unwrap();
    drop(outro.stdout.take());
    assert!(ate("sair sozinho", || outro.try_wait().unwrap()).success());

    drop(linhas);
    let mut n = 0;
    ate("terminar com a saída", || {
        n += 1;
        b.hc_json(&["label", "cto", &format!("m={n}")]);
        hc.try_wait().unwrap()
    });
    leitor.join().unwrap();
}

#[test]
fn o_que_nao_existe() {
    let b = BancaMotor::nova();
    for args in [
        &["server", "status", "--json"][..],
        &["voar"],
        &[],
        &["run"],
        &["run", "--rm", "sh"],
        &["run", "--name"],
        &["run", "--label", "sem-igual", "sh"],
        &["ls", "--table"],
    ] {
        let (kind, _) = recusa(&b.hc(args).output().unwrap());
        assert_eq!(kind, "invalid_params", "{args:?}");
    }
    assert!(!b.raiz.join("terminais").exists());
}

#[test]
fn encerrar_com_um_agente_nascendo() {
    let b = BancaMotor::nova();
    let agente = agente(&b);
    let mut hc = b.hc(&["run", "--name", "ninho", &agente]);
    resposta(&hc.env("AGENTE_FALSO", "parado").output().unwrap());
    b.ate_mostrar("d1", "PRONTO");
    // Quem ainda não começou não recebe o aviso de fim do Windows, e o terminal o esperaria para sempre.
    b.hc_json(&["kill", "ninho"]);
    assert_eq!(b.ficha("d1").state, Estado::Finished);
    // Só dá para apagar o programa quando ninguém mais o roda.
    ate("todos saírem", || fs::remove_file(&agente).ok());
}
