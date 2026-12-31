//! O que os testes com o hc falso e com o de verdade dividem.

use std::process::{Command, Stdio};

pub mod registro;

pub const FALSO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/falso_hc.py");

/// Remove o terminal de teste mesmo quando o teste falha.
pub struct Limpeza(pub String);

impl Drop for Limpeza {
    fn drop(&mut self) {
        for acao in ["kill", "rm"] {
            let _ = Command::new("hc")
                .args([acao, &self.0])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
}
