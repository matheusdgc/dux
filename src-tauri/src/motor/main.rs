//! O motor do Dux: um programa à parte, que segura os terminais dos agentes e continua quando o Dux fecha.

use std::process::ExitCode;

#[cfg(windows)]
mod abrir;
#[cfg(all(windows, debug_assertions))]
mod agente_falso;
#[cfg(windows)]
mod avisos;
#[cfg(windows)]
mod comando;
#[cfg(windows)]
mod ficha;
#[cfg(windows)]
mod guardado;
#[cfg(windows)]
mod ponte;
#[cfg(windows)]
#[path = "../hc/quadro.rs"]
mod quadro;
#[cfg(windows)]
mod segurador;
#[cfg(windows)]
mod sistema;
#[cfg(windows)]
mod tela;

#[cfg(not(windows))]
fn main() -> ExitCode {
    eprintln!("O motor do Dux ainda só roda no Windows.");
    ExitCode::FAILURE
}

#[cfg(windows)]
fn main() -> ExitCode {
    #[cfg(debug_assertions)]
    if !nome_do_motor() {
        return match agente_falso::rodar() {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => ExitCode::FAILURE,
        };
    }
    // Um argumento que não é texto inteiro chegaria trocado ao programa.
    let args: Result<Vec<String>, _> = std::env::args_os()
        .skip(1)
        .map(std::ffi::OsString::into_string)
        .collect();
    let args = args.unwrap_or_default();
    let verbo = args.first().map_or("", String::as_str);
    let feito = match verbo {
        // Interno: o processo que fica com o terminal.
        "segurar" => {
            let e = segurador::segurar();
            std::process::exit(e.raw_os_error().unwrap_or(1));
        }
        "connect" => ponte::ligar(),
        "abrir" => serde_json::from_reader(std::io::stdin())
            .map_err(|e| ("invalid_params".to_string(), e.to_string()))
            .and_then(|p| segurador::abrir(p).map_err(|e| segurador::recusa(&e)))
            .map(|f| {
                comando::avisar_se_preso(&f);
                (serde_json::json!(f), 0)
            }),
        "fichas" => Ok((serde_json::json!(ficha::ler_todas()), 0)),
        _ => comando::rodar(verbo, args.get(1..).unwrap_or_default()),
    };
    match feito {
        Ok((v, codigo)) => {
            comando::escrever(&v);
            // O código de um programa do Windows não cabe no `ExitCode`.
            std::process::exit(codigo)
        }
        Err((kind, message)) => {
            let e = serde_json::json!({"error": {"kind": kind, "message": message}});
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(all(windows, debug_assertions))]
fn nome_do_motor() -> bool {
    std::env::current_exe().is_ok_and(|e| {
        e.file_stem()
            .is_some_and(|n| n.eq_ignore_ascii_case("hc") || n.eq_ignore_ascii_case("dux-motor"))
    })
}

#[cfg(test)]
mod tests {
    /// Levar o motor a outro sistema é trocar um arquivo só.
    #[test]
    fn sistema_e_a_unica_divisa() {
        let pasta = concat!(env!("CARGO_MANIFEST_DIR"), "/src/motor");
        let mut lidos = 0;
        for e in std::fs::read_dir(pasta).unwrap() {
            let caminho = e.unwrap().path();
            if caminho.ends_with("sistema.rs") {
                continue;
            }
            let texto = std::fs::read_to_string(&caminho).unwrap();
            // Montados aqui para este arquivo não se acusar.
            for proibido in [concat!("windows", "_sys"), concat!("unsafe", " ")] {
                assert!(!texto.contains(proibido), "{caminho:?}: {proibido}");
            }
            lidos += 1;
        }
        assert!(lidos >= 5);
    }
}
