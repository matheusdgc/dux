//! Os scripts do time, os mesmos que a pessoa usa com o Herdr, rodando no motor sem mudar uma linha.
//!
//! `DUX_SCRIPTS` diz onde eles estão, e daqui só saem cópias. Antes de qualquer um rodar, `provar_isolamento` confere que
//! nada alcança o `hc`, os agentes, os avisos ou as pastas da pessoa.
#![cfg(windows)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

#[allow(dead_code)] // `motor_terminal` usa o resto.
#[path = "comum/motor.rs"]
mod motor;

use motor::{BancaMotor, git, resposta};

/// O que os scripts chamam e nunca pode ser o da pessoa.
const SO_FALSOS: &str = "hc claude codex opencode agy powershell.exe herdr-app herdr-role herdr-delegate herdr-watch \
                         herdr-uso herdr-models herdr-runs herdr-ctos herdr-retomar";
/// O que eles usam de verdade, do Git e do Python deste PC.
const DO_PC: &str = "sh bash python git env cygpath sed awk grep head tail cut tr cat cp cmp rm mkdir mktemp basename \
                     dirname date sleep seq printenv";
/// Ficam de fora: nenhum teste os chama, e abririam janelas, mexeriam na instalação ou iriam à internet. O `codex` acha o
/// programa instalado, e aqui quem responde é o falso.
const DE_FORA: [&str; 5] = [
    "codex",
    "herdr-atualizar",
    "herdr-preflight",
    "herdr-statusline",
    "herdr-telas.ps1",
];

/// Um time inventado, com os scripts copiados, num motor só dele.
struct Time {
    banca: BancaMotor,
    scripts: PathBuf,
    /// O nome e o conteúdo de cada script da pessoa, para provar no fim que são os mesmos.
    originais: Vec<(PathBuf, Vec<u8>)>,
    python: PathBuf,
    projeto: PathBuf,
    /// Quem foge do comum entre os agentes, como `claude=confianca`.
    agentes: &'static str,
    lider: String,
}

/// Espera o que os scripts levam dezenas de segundos para fazer.
fn esperar<T>(o_que: &str, segundos: u64, mut tentar: impl FnMut() -> Option<T>) -> T {
    let limite = Instant::now() + Duration::from_secs(segundos);
    loop {
        if let Some(t) = tentar() {
            return t;
        }
        assert!(Instant::now() < limite, "não aconteceu: {o_que}");
        thread::sleep(Duration::from_millis(100));
    }
}

fn ler_pasta(pasta: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let entradas = fs::read_dir(pasta).unwrap().map(|e| e.unwrap().path());
    let mut lidos: Vec<_> = entradas
        .filter(|p| p.is_file())
        .map(|p| (p.clone(), fs::read(p).unwrap()))
        .collect();
    lidos.sort();
    lidos
}

fn copiar(de: &Path, para: &Path) {
    fs::create_dir_all(para).unwrap();
    for e in fs::read_dir(de).unwrap() {
        let e = e.unwrap();
        let novo = para.join(e.file_name());
        if e.path().is_dir() {
            copiar(&e.path(), &novo);
        } else {
            fs::copy(e.path(), novo).unwrap();
        }
    }
}

fn barras(caminho: &Path) -> String {
    caminho.to_str().unwrap().replace('\\', "/")
}

impl Time {
    fn novo(agentes: &'static str) -> Self {
        let scripts = std::env::var_os("DUX_SCRIPTS").expect("DUX_SCRIPTS, a pasta dos scripts");
        let scripts = PathBuf::from(scripts);
        let originais = ler_pasta(&scripts);
        // O de verdade, e não o atalho da loja da Microsoft, que mora na pasta da pessoa.
        let python = Command::new("python")
            .args(["-c", "import sys; print(sys.base_prefix)"])
            .output()
            .expect("o Python");
        let python = PathBuf::from(String::from_utf8(python.stdout).unwrap().trim());
        let banca = BancaMotor::nova();
        let time = Time {
            projeto: banca.casa().join("projetos").join("loja da Ana"),
            banca,
            scripts,
            originais,
            python,
            agentes,
            lider: String::new(),
        };
        let bin = time.banca.pasta.join("bin");
        fs::create_dir(&bin).unwrap();
        for (caminho, conteudo) in &time.originais {
            let nome = caminho.file_name().unwrap();
            if !DE_FORA.iter().any(|n| nome == *n) {
                fs::write(bin.join(nome), conteudo).unwrap();
            }
        }
        // O aviso do Windows vira nada, e o `powershell.exe` que o abriria é um que só anota.
        fs::write(bin.join("herdr-notify.ps1"), "exit\n").unwrap();
        for nome in [
            "claude",
            "codex",
            "opencode",
            "agy",
            "powershell",
            "herdr-app",
        ] {
            fs::copy(time.banca.hc_exe(), bin.join(format!("{nome}.exe"))).unwrap();
        }
        let inventado = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/time");
        copiar(&inventado.join("core"), &time.core());
        copiar(&inventado.join("projeto"), &time.projeto);
        let sh = time.comando(git().join(r"bin\sh.exe"));
        time.provar_isolamento("fora do motor", &time.sonda_por(sh));
        time.abrir_lider()
    }

    fn core(&self) -> PathBuf {
        self.banca.casa().join("herdr-core")
    }

    /// Só o ambiente do teste: nada do da pessoa chega aos scripts.
    fn comando(&self, programa: impl AsRef<Path>) -> Command {
        let mut c = self.banca.comando(programa);
        let motor = self.banca.hc_exe().parent().unwrap().to_owned();
        let sistema = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
        let path = [
            motor,
            self.banca.pasta.join("bin"),
            self.python.clone(),
            git().join("cmd"),
            sistema,
        ];
        c.env("PATH", std::env::join_paths(path).unwrap())
            .env("HERDR_CORE_DIR", self.core())
            .env("AGENTE_TIME", self.agentes)
            .env("AGENTE_AVISOS", self.banca.pasta.join("avisos.txt"))
            // O `/tmp` do Git é um só para todos os `sh` do PC, e fica na pasta temporária da pessoa.
            .env("TMPDIR", self.banca.casa())
            // Mais que os 2 s entre duas olhadas do `herdr-delegate`, como qualquer tarefa de verdade.
            .env("AGENTE_TRABALHO_MS", "5000")
            // Quanto o `herdr-delegate` confere que uma parada é parada. O normal são 15 s.
            .env("SETTLE", "1")
            // Se algum fosse à internet, não chegaria.
            .env("HTTP_PROXY", "http://127.0.0.1:9")
            .env("HTTPS_PROXY", "http://127.0.0.1:9")
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::null());
        c
    }

    /// O que o `sh` e o Python enxergam: onde está cada programa, em todas as pastas do PATH, e o ambiente.
    fn sonda() -> String {
        format!(
            r#"for n in {SO_FALSOS} {DO_PC}; do type -ap "$n" | while read -r p; do echo "$n=$(cygpath -am "$p")"; done; done
echo "tmp=$(cygpath -am "$(mktemp -u)")"
python -c "
import os, shutil, sys, tempfile
from pathlib import Path
for n in 'hc claude codex opencode agy powershell.exe herdr-app'.split(): print(f'{{n}}={{shutil.which(n)}}')
print(f'python={{sys.executable}}')
print(f'casa={{Path.home()}}')
print(f'tmp={{tempfile.gettempdir()}}')
for n, v in os.environ.items(): print(f'{{n.upper()}}={{v}}')
"
"#
        )
    }

    fn sonda_por(&self, mut sh: Command) -> String {
        let saida = sh.args(["-c", &Self::sonda()]).output().unwrap();
        let erro = String::from_utf8_lossy(&saida.stderr);
        assert!(saida.status.success(), "{erro}");
        String::from_utf8(saida.stdout).unwrap()
    }

    /// Para o teste antes de qualquer script se algo da pessoa estiver ao alcance dele.
    fn provar_isolamento(&self, onde: &str, relato: &str) {
        // Só aparece quando o teste falha.
        println!("{onde}:\n{relato}");
        let igual = |p: &Path| barras(p).to_lowercase();
        let raiz = igual(&self.banca.pasta) + "/";
        let do_pc = [igual(&git()) + "/", igual(&self.python) + "/"];
        let pares: Vec<_> = relato.lines().filter_map(|l| l.split_once('=')).collect();
        let de = |nome: &str| -> Vec<String> {
            let dele = pares.iter().filter(|(n, _)| *n == nome);
            let achados: Vec<_> = dele.map(|(_, v)| igual(Path::new(v))).collect();
            assert!(!achados.is_empty(), "{onde}: não sei onde fica {nome}");
            achados
        };
        let pastas = "casa tmp HOME USERPROFILE APPDATA LOCALAPPDATA HERDR_CORE_DIR TEMP TMP TMPDIR AGENTE_AVISOS AGENTE_REGISTRO";
        for nome in SO_FALSOS.split_whitespace().chain(pastas.split(' ')) {
            for achado in de(nome) {
                assert!(achado.starts_with(&raiz), "{onde}: {nome} é {achado}");
            }
        }
        for nome in DO_PC.split_whitespace() {
            // O que se roda é o primeiro.
            let achado = &de(nome)[0];
            let serve = do_pc.iter().any(|p| achado.starts_with(p));
            assert!(serve, "{onde}: {nome} é {achado}");
        }
        for (nome, valor) in &pares {
            let do_motor = *nome == "HC_TERMINAL_ID" && valor.starts_with('d');
            assert!(
                !nome.starts_with("HC_") || do_motor,
                "{onde}: {nome}={valor}"
            );
            assert!(!nome.ends_with("_API_KEY"), "{onde}: {nome}");
        }
        let aviso = fs::read(self.banca.pasta.join("bin/herdr-notify.ps1")).unwrap();
        assert_eq!(aviso, b"exit\n");
    }

    /// O líder falso, aberto pelo modelo como o painel faria, parado e com o isolamento provado também lá dentro.
    fn abrir_lider(mut self) -> Self {
        let mut init = self.comando(git().join(r"cmd\git.exe"));
        let feito = init
            .args(["init", "-q"])
            .current_dir(&self.projeto)
            .status();
        assert!(feito.unwrap().success());
        let projeto = barras(&self.projeto);
        let espaco = "herdr.space=esp1";
        let f = self.hc(&[
            "run", "--json", "--name", "cto-loja", "--cwd", &projeto, "--label", espaco, "cto",
        ]);
        self.lider = f["address"].as_str().unwrap().to_owned();
        self.ate_estado("cto-loja", "idle");
        fs::write(self.banca.casa().join("sonda.sh"), Self::sonda()).unwrap();
        self.mandar("sonda", ". ~/sonda.sh");
        let (codigo, relato) = self.fim("sonda", 60);
        assert_eq!(codigo, 0, "{relato}");
        self.provar_isolamento("no terminal do líder", &relato);
        self
    }

    fn hc(&self, args: &[&str]) -> Value {
        let hc = self.comando(self.banca.hc_exe()).args(args).output();
        resposta(&hc.unwrap())
    }

    fn ate_estado(&self, alvo: &str, estado: &str) -> Value {
        esperar(&format!("{alvo} {estado}"), 60, || {
            Some(self.hc(&["get", alvo])).filter(|f| f["status"]["state"] == estado)
        })
    }

    fn tela(&self, alvo: &str) -> String {
        let mut hc = self.comando(self.banca.hc_exe());
        String::from_utf8(hc.args(["read", alvo]).output().unwrap().stdout).unwrap()
    }

    /// O líder roda um comando, como a ferramenta de terminal de um agente.
    fn mandar(&self, nome: &str, comando: &str) {
        self.hc(&["send", &self.lider, &format!("rodar {nome} {comando}")]);
    }

    fn da_casa(&self, arquivo: &str) -> String {
        let bytes = fs::read(self.banca.casa().join(arquivo)).unwrap_or_default();
        String::from_utf8_lossy(&bytes).into_owned()
    }

    /// O código e a saída do comando `nome` do líder.
    fn fim(&self, nome: &str, segundos: u64) -> (i32, String) {
        let limite = Instant::now() + Duration::from_secs(segundos);
        loop {
            let codigo = self.da_casa(&format!("rodar-{nome}.codigo"));
            let saida = self.da_casa(&format!("rodar-{nome}.txt"));
            if !codigo.is_empty() {
                return (codigo.parse().unwrap(), saida);
            }
            let no_prazo = Instant::now() < limite;
            assert!(
                no_prazo,
                "{nome} passou de {segundos} s:\n{saida}\n{:#?}",
                self.terminais()
            );
            thread::sleep(Duration::from_millis(100));
        }
    }

    /// A linha que o líder usa para chamar um papel.
    fn papel(&self, papel: &str, tarefa: &str) -> String {
        let projeto = barras(&self.projeto);
        format!(r#"herdr-role {papel} loja "{projeto}" "{tarefa}""#)
    }

    /// Um arquivo da tarefa `loja`; vazio se não existe.
    fn da_tarefa(&self, arquivo: &str) -> String {
        let caminho = self.projeto.join(".herdr/runs/loja").join(arquivo);
        fs::read_to_string(caminho).unwrap_or_default()
    }

    fn terminais(&self) -> Vec<Value> {
        let todos = self.hc(&["ls", "--all", "--json"]);
        todos["terminals"].as_array().unwrap().clone()
    }

    fn existe(&self, nome: &str) -> bool {
        self.terminais().iter().any(|t| t["name"] == nome)
    }

    fn vigias(&self) -> usize {
        let todos = self.terminais();
        let vivo = |t: &&Value| t["name"] == "herdr-watch" && t["state"] == "live";
        todos.iter().filter(vivo).count()
    }

    fn avisos(&self) -> String {
        fs::read_to_string(self.banca.pasta.join("avisos.txt")).unwrap_or_default()
    }

    /// Tudo o que os agentes leram do teclado.
    fn lido(&self) -> String {
        String::from_utf8_lossy(&fs::read(self.banca.registro()).unwrap_or_default()).into_owned()
    }
}

impl Drop for Time {
    fn drop(&mut self) {
        let iguais = ler_pasta(&self.scripts) == self.originais;
        if !thread::panicking() {
            assert!(iguais, "os scripts da pessoa mudaram");
        }
    }
}

#[test]
#[ignore = "usa os scripts de verdade"]
fn papel_inteiro() {
    let t = Time::novo("");
    t.mandar("papel", &t.papel("vitrine", "Pinte a vitrine de açaí."));
    let (codigo, saida) = t.fim("papel", 120);
    assert_eq!(codigo, 0, "{saida}");
    // A tarefa inteira chegou ao agente, na pasta certa: o relatório a repete.
    let relatorio = t.da_tarefa("vitrine.md");
    for trecho in [
        "Feito por claude.",
        "Você é o Vitrine",
        "Pinte a vitrine de açaí.",
    ] {
        assert!(relatorio.contains(trecho), "{relatorio}");
    }
    let papel = t.hc(&["get", "--json", "loja-vitrine-claude"]);
    assert_eq!(papel["parent"], json!(t.lider));
    assert_eq!(papel["template"], "claude-dev");
    assert_eq!(papel["labels"], json!({"herdr.space": "esp1"}));
    assert_eq!(papel["turn"], 1);
    let lider = t.hc(&["get", "--json", &t.lider]);
    assert_eq!(lider["labels"]["herdr.run"], "loja");
    let cto: Value = serde_json::from_str(&t.da_tarefa("cto.json")).unwrap();
    assert_eq!(cto, json!({"address": t.lider, "name": "cto-loja"}));
    let agente: Value = serde_json::from_str(&t.da_tarefa("vitrine.agent.json")).unwrap();
    assert_eq!(agente["terminal"], "loja-vitrine-claude");
    // O papel avisou o líder, que lê assim que o comando dele volta.
    let recado = format!(
        r#"<hc from="{} loja-vitrine-claude">Relatório em .herdr/runs/loja/vitrine.md</hc>"#,
        papel["address"].as_str().unwrap()
    );
    esperar("o recado do papel", 30, || {
        t.lido().contains(&recado).then_some(())
    });
    assert_eq!(t.vigias(), 1);
}

#[test]
#[ignore = "usa os scripts de verdade"]
fn troca_por_limite() {
    let t = Time::novo("codex=limite");
    t.mandar("papel", &t.papel("front", "Arrume o menu."));
    let (codigo, saida) = t.fim("papel", 120);
    assert_eq!(codigo, 0, "{saida}");
    let trocou = saida.contains("loja-front-codex: atingiu o limite");
    assert!(trocou, "{saida}");
    assert!(t.da_tarefa("front.md").contains("Feito por claude."));
    assert!(t.existe("loja-front-claude") && !t.existe("loja-front-codex"));
    let agente: Value = serde_json::from_str(&t.da_tarefa("front.agent.json")).unwrap();
    assert_eq!(agente["agent"], "claude");
    assert_eq!(agente["first"], "codex");
    // Quem assume sabe de quem, e o fim da tela do outro foi junto, sem as palavras do limite.
    let lido = t.lido();
    let (_, passagem) = lido.split_once("Você está ASSUMINDO a tarefa").unwrap();
    assert!(passagem.contains("o agente codex-dev ficou sem limite"));
    assert!(!passagem.contains("hit your limit"), "{passagem}");
    let log = fs::read_to_string(t.core().join("uso.log")).unwrap();
    let anotado = |l: &str| log.contains(&l.replace(' ', "\t"));
    assert!(
        anotado("codex-dev limite") && anotado("claude-dev ok"),
        "{log}"
    );
}

/// Dois papéis param numa pergunta de confiança. Um avisa que espera e é respondido logo, com o `hc run` ainda na linha.
/// O outro não avisa estado nenhum, e a pessoa só chega depois de o script desistir de entregar.
#[test]
#[ignore = "usa os scripts de verdade"]
fn confianca() {
    let t = Time::novo("codex=confianca claude=confianca-calada");
    let (logo, tarde) = (t.papel("front", "Arrume."), t.papel("vitrine", "Pinte."));
    let dois = format!("{logo} > ~/logo.txt 2>&1 & {tarde} > ~/tarde.txt 2>&1; echo $?; wait $!");
    t.mandar("dois", &dois);
    let pergunta = "Do you trust the files in this folder?";
    for nome in ["loja-front-codex", "loja-vitrine-claude"] {
        esperar(nome, 60, || {
            (t.existe(nome) && t.tela(nome).contains(pergunta)).then_some(())
        });
    }
    t.ate_estado("loja-front-codex", "blocked");
    let chamadas = |papel: &str| {
        let chamada = format!("Você é o papel {papel} do time.");
        t.lido().matches(&chamada).count()
    };
    let responder = |nome: &str| {
        // Nada foi digitado até aqui, e a pergunta continua na tela.
        assert_eq!(chamadas(nome.split('-').nth(1).unwrap()), 0);
        assert!(t.tela(nome).contains(pergunta), "{}", t.tela(nome));
        let f = t.hc(&["get", nome]);
        let pedido = json!({"op": "digitar", "texto": "1\r", "quem": "pessoa"});
        let r = t.banca.pedir(f["address"].as_str().unwrap(), pedido);
        assert_eq!(r, json!({}));
    };
    responder("loja-front-codex");
    esperar("o relatório do primeiro", 60, || {
        (!t.da_tarefa("front.md").is_empty()).then_some(())
    });
    esperar("o script passar a esperar a pessoa", 90, || {
        let espera = t.da_casa("tarde.txt").contains("pergunta na tela");
        espera.then_some(())
    });
    esperar("o aviso do Windows", 30, || {
        t.avisos().contains("precisa de você").then_some(())
    });
    assert_eq!(t.hc(&["get", "loja-vitrine-claude"])["status"], Value::Null);
    responder("loja-vitrine-claude");
    // O script leva até 9 s para ver a resposta. O motor não pode segurar a tarefa por mais um minuto.
    esperar("a tarefa chegar", 45, || {
        (chamadas("vitrine") > 0).then_some(())
    });
    let (codigo, tarde) = t.fim("dois", 120);
    let textos = t.da_casa("logo.txt") + &t.da_casa("tarde.txt");
    assert_eq!((codigo, tarde.trim()), (0, "0"), "{textos}");
    assert!(t.da_tarefa("vitrine.md").contains("Pinte."));
    // Uma vez só, mesmo com a pergunta no meio.
    assert_eq!((chamadas("front"), chamadas("vitrine")), (1, 1));
    assert!(!t.da_casa("logo.txt").contains("pergunta na tela"));
}

#[test]
#[ignore = "usa os scripts de verdade"]
fn opencode_e_antigravity() {
    let t = Time::novo("");
    let comeco = Instant::now();
    t.mandar("agy", &t.papel("qa", "Confira a loja."));
    let (codigo, saida) = t.fim("agy", 120);
    assert_eq!(codigo, 0, "{saida}");
    // Sem ver que ele começou, o script esperaria 90 s.
    let levou = comeco.elapsed();
    assert!(levou < Duration::from_secs(60), "{levou:?}");
    assert!(t.da_tarefa("qa.md").contains("Feito por agy."));

    t.mandar("opencode", &t.papel("uiux", "Desenhe a caneca."));
    let (codigo, saida) = t.fim("opencode", 120);
    assert_eq!(codigo, 0, "{saida}");
    assert!(!saida.contains("tentativa"), "{saida}");
    assert!(t.da_tarefa("uiux.md").contains("Feito por opencode."));

    // O OpenCode abre com outro modelo, calado, e o script vê pelo rodapé.
    t.mandar("trocado", &t.papel("devops", "Publique."));
    let (codigo, saida) = t.fim("trocado", 120);
    assert_eq!(codigo, 0, "{saida}");
    let viu = saida.contains(r#"abriu com "Estrela Clara Free ", não com opencode/lua-nova"#);
    assert!(viu, "{saida}");
    assert!(t.da_tarefa("devops.md").contains("Feito por claude."));
}

#[test]
#[ignore = "usa os scripts de verdade"]
fn seis_juntos() {
    let t = Time::novo("");
    let papeis = ["front", "back", "qa", "uiux", "devops", "vitrine"];
    let linhas = papeis.map(|p| {
        let chamada = t.papel(p, &format!("Faça a parte de {p}."));
        format!("({chamada} > ~/{p}.txt 2>&1; echo $? > ~/{p}.codigo) & ")
    });
    t.mandar("seis", &format!("{}wait", linhas.concat()));
    t.fim("seis", 240);
    for p in papeis {
        let codigo = t.da_casa(&format!("{p}.codigo"));
        assert_eq!(
            codigo.trim(),
            "0",
            "{p}: {}",
            t.da_casa(&format!("{p}.txt"))
        );
        let relatorio = t.da_tarefa(&format!("{p}.md"));
        assert!(relatorio.contains(&format!("Faça a parte de {p}.")), "{p}");
    }
    assert_eq!(t.vigias(), 1);
}

#[test]
#[ignore = "usa os scripts de verdade"]
fn vigia() {
    let t = Time::novo("claude=limite-depois");
    let mut abertos = Vec::new();
    for papel in ["vitrine", "back"] {
        t.mandar(papel, &t.papel(papel, "Pinte."));
        let (codigo, saida) = t.fim(papel, 120);
        assert_eq!(codigo, 0, "{saida}");
        assert_eq!(t.vigias(), 1);
        abertos.push(t.hc(&["get", "herdr-watch"])["address"].clone());
    }
    assert_eq!(abertos[0], abertos[1]);
    esperar("o aviso de que o líder parou", 120, || {
        let avisou = t.avisos().contains("Herdr: cto-loja parou");
        avisou.then_some(())
    });
    // O líder manda mais trabalho ao papel, que bate no limite sem ninguém para trocar o modelo.
    let limites = json!({"em": 1_767_000_000, "five_hour": {"usado": 100}}).to_string();
    fs::write(t.core().join("claude-limites.json"), limites).unwrap();
    t.hc(&["send", "loja-vitrine-claude", "Agora a porta."]);
    let pergunta = t.core().join("pausas/loja-vitrine.json");
    esperar("a pergunta sobre o limite", 120, || {
        pergunta.is_file().then_some(())
    });
    esperar("o aviso do limite", 30, || {
        t.avisos().contains("chegou a 100%").then_some(())
    });
    // A pessoa escolhe no painel.
    let uso = barras(&t.banca.pasta.join("bin/herdr-uso"));
    let mut painel = t.comando(t.python.join("python.exe"));
    let escolha = painel.args([&uso, "escolher", "loja-vitrine", "usar", "codex-dev"]);
    assert!(escolha.status().unwrap().success());
    let recado = "O papel vitrine do run loja parou no limite do modelo (loja-vitrine-claude)";
    esperar("o recado ao líder", 90, || {
        t.lido().contains(recado).then_some(())
    });
    let manda = r#"HERDR_CHAIN_FIXA=1 CHAIN="codex-dev" herdr-role vitrine loja"#;
    assert!(t.lido().contains(manda));
    esperar("a pergunta sair", 30, || {
        (!pergunta.is_file()).then_some(())
    });
    assert_eq!(t.vigias(), 1);
}

#[test]
#[ignore = "usa os scripts de verdade"]
fn ctos_e_gravar() {
    let t = Time::novo("");
    let sessao = r#"echo '{"session_id":"sessao-1"}' | herdr-retomar gravar cto"#;
    t.mandar("gravar", sessao);
    assert_eq!(t.fim("gravar", 60), (0, String::new()));
    let lider = t.hc(&["get", &t.lider]);
    let rotulos =
        json!({"herdr.leader": "cto", "herdr.session": "sessao-1", "herdr.space": "esp1"});
    assert_eq!(lider["labels"], rotulos);

    t.mandar("ctos", "herdr-ctos");
    let (codigo, saida) = t.fim("ctos", 60);
    assert_eq!(codigo, 0, "{saida}");
    for trecho in [
        "# Líderes vivos (1)",
        &format!("## cto-loja ({}) · CTO — você", t.lider),
        "- Estado: working",
        "Vende canecas que não existem.",
    ] {
        assert!(saida.contains(trecho), "{trecho}\n{saida}");
    }

    let antes = t.terminais().len();
    t.mandar("retomar", "herdr-retomar");
    assert_eq!(t.fim("retomar", 60), (0, String::new()));
    assert_eq!(t.terminais().len(), antes);
    assert!(!t.core().join("retomar").exists());
}
