//! Abre um terminal a pedido do `hc run`: acha o `sh` do Git, monta a linha e o ambiente, e pede ao segurador do pai
//! quando o Windows não deixa sair do grupo de quem chamou.

use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use super::comando::{Recusa, ligar, pedir_por, vivo};
use super::ficha::{self, Ficha};
use super::segurador::{self, Pedido};
use super::sistema;

/// Leva o programa e os argumentos ao `sh`, que a apaga antes de o programa começar.
const ABRIR: &str = "DUX_ABRIR";

pub struct Opcoes {
    pub name: Option<String>,
    pub cwd: Option<String>,
    pub labels: Vec<(String, String)>,
    /// Abre sem pai: não aparece como filho e não termina com ele.
    pub sem_pai: bool,
    /// Tem pai, mas continua quando ele termina.
    pub sobrevive: bool,
}

pub fn abrir(o: Opcoes, programa: &[String]) -> Result<Ficha, Recusa> {
    let sh = achar_sh(|n| env::var_os(n)).ok_or_else(|| {
        let falta = "Não achei o Git para Windows. Instale-o e tente de novo.";
        ("sh_missing".to_owned(), falta.to_owned())
    })?;
    // Aqui, e não no segurador, que roda na pasta da versão.
    let cwd = std::path::absolute(o.cwd.as_deref().unwrap_or("."))
        .ok()
        .filter(|p| p.is_dir())
        .ok_or_else(|| {
            let falta = "A pasta de trabalho não existe.";
            ("invalid_params".to_owned(), falta.to_owned())
        })?;
    // O terminal de onde o `hc` foi chamado. O de outro motor não conta. O programa já roda enquanto a ficha ainda diz
    // que ele está abrindo.
    let daqui = env::var("HC_TERMINAL_ID")
        .ok()
        .and_then(|a| ficha::ler_todas().into_iter().find(|f| f.address == a))
        .filter(vivo)
        .map(|f| f.address);
    let mut ambiente = segurador::ambiente_daqui();
    ambiente.push((ABRIR.into(), roteiro(programa)));
    let pedido = Pedido {
        name: o.name,
        labels: o.labels.into_iter().collect(),
        parent: daqui.clone().filter(|_| !o.sem_pai),
        sobrevive: o.sobrevive,
        ambiente,
        ..Pedido::novo(
            format!(r#""{}" -c "eval \"${ABRIR}\"""#, sh.display()),
            cwd.to_string_lossy().into_owned(),
        )
    };
    // A ferramenta de terminal de um agente pode prender tudo num grupo que acaba com ela. O segurador do pai está
    // fora dele.
    if let Some(d) = daqui
        && !sistema::fora_do_grupo().unwrap_or(true)
        // Se nem deu para ligar, nada foi pedido, e o terminal abre daqui.
        && let Ok(canal) = ligar(&d)
    {
        // Daqui em diante ele pode ter aberto, mesmo sem responder: abrir outro poria dois no mesmo trabalho.
        let feito = pedir_por(canal, &json!({"op": "abrir", "pedido": pedido}));
        let (r, _) = feito.map_err(|_| {
            let perdida = "A resposta se perdeu, e o agente pode ter aberto. Confira com hc ls antes de tentar de novo.";
            ("internal".to_owned(), perdida.to_owned())
        })?;
        return ficha_ou_recusa(r);
    }
    segurador::abrir(pedido).map_err(|e| segurador::recusa(&e))
}

fn ficha_ou_recusa(r: Value) -> Result<Ficha, Recusa> {
    if let Some(e) = r.get("error") {
        let campo = |c: &str| e[c].as_str().unwrap_or_default().to_owned();
        return Err((campo("kind"), campo("message")));
    }
    serde_json::from_value(r).map_err(|e| ("internal".to_owned(), e.to_string()))
}

/// Pela linha de comando, o `sh` do Git corta calado um argumento depois de 8 mil letras. Por uma variável, não.
/// shortcut: o que parece caminho do Linux chega trocado a um programa do Windows, como em qualquer `sh -c` do Git:
/// `/resume`, `rota=/api/login`, `--add-dir=/tmp/x`, `a/b:/c`, `(/api/x) texto`, `"/x"`, `@/x`. Uma frase com `/api` no
/// meio, um endereço da web e um texto de várias linhas chegam iguais. Desligar a troca valeria também para os comandos
/// do agente. Rever se um modelo da etapa dos modelos precisar mandar um texto assim direto.
fn roteiro(programa: &[String]) -> String {
    let mut r = format!("unset {ABRIR}; exec");
    for a in programa {
        // Dentro de aspas simples o `sh` não troca nada, mas o do Git joga fora o retorno de carro.
        let a = a.replace('\'', r"'\''").replace('\r', r"'$'\r''");
        r.push_str(&format!(" '{a}'"));
    }
    r
}

/// Só o `sh.exe`, nunca o `bash.exe`: o de `System32` é o do Linux.
fn achar_sh(var: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    let path = var("PATH").unwrap_or_default();
    // Uma pasta relativa seria a de quem chamou, e um projeto não escolhe o nosso `sh`.
    let pastas: Vec<PathBuf> = env::split_paths(&path)
        .filter(|p| p.is_absolute())
        .collect();
    let no_path = pastas.iter().map(|p| p.join("sh.exe"));
    let do_git = pastas
        .iter()
        .filter(|p| p.join("git.exe").is_file())
        // `cmd`, `bin` e `mingw64\bin`.
        .flat_map(|p| p.ancestors().skip(1).take(2))
        .map(|p: &Path| p.join(r"bin\sh.exe"));
    let instalado = [
        ("ProgramFiles", r"Git\bin\sh.exe"),
        ("LOCALAPPDATA", r"Programs\Git\bin\sh.exe"),
    ];
    let instalado = instalado
        .iter()
        .filter_map(|(v, resto)| Some(Path::new(&var(v)?).join(resto)));
    no_path.chain(do_git).chain(instalado).find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn acha_o_git() {
        let base = env::temp_dir().join(format!("dux git José {}", std::process::id()));
        let criar = |arquivo: &str| {
            let caminho = base.join(arquivo);
            fs::create_dir_all(caminho.parent().unwrap()).unwrap();
            fs::write(&caminho, "").unwrap();
            caminho
        };
        criar(r"System32\bash.exe");
        let no_path = criar(r"solto\sh.exe");
        criar(r"Meu Git\cmd\git.exe");
        criar(r"Meu Git\mingw64\bin\git.exe");
        let do_git = criar(r"Meu Git\bin\sh.exe");
        let todos = criar(r"Programas\Git\bin\sh.exe");
        let da_pessoa = criar(r"Local\Programs\Git\bin\sh.exe");
        let achar = |pastas: &[&str], vars: &[&str]| {
            let path = env::join_paths(pastas.iter().map(|p| base.join(p))).unwrap();
            achar_sh(|n| match n {
                "PATH" => Some(path.clone()),
                "ProgramFiles" if vars.contains(&n) => Some(base.join("Programas").into()),
                "LOCALAPPDATA" if vars.contains(&n) => Some(base.join("Local").into()),
                _ => None,
            })
        };
        let vars = ["ProgramFiles", "LOCALAPPDATA"];
        assert_eq!(
            achar(&["System32", r"Meu Git\cmd", "solto"], &vars),
            Some(no_path)
        );
        for git in [r"Meu Git\cmd", r"Meu Git\mingw64\bin"] {
            assert_eq!(achar(&["System32", git], &vars), Some(do_git.clone()));
        }
        assert_eq!(achar(&["System32"], &vars), Some(todos));
        assert_eq!(achar(&["System32"], &vars[1..]), Some(da_pessoa));
        assert_eq!(achar(&["System32"], &[]), None);
        assert_eq!(achar_sh(|_| None), None);
        fs::remove_dir_all(base).unwrap();
    }
}
