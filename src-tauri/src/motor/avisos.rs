//! O que o agente diz de si na própria saída: os avisos OSC 7501 (Program Status Protocol).
//! `ESC ] 7501 ; state=...:kind=...:id=...:msg=<base64>`, com fim em `ESC \` ou BEL.

const INICIO: &[u8] = b"\x1b]7501;";
const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;
/// Do ESC ao fim, inclusive: o limite do protocolo.
const MAIOR: usize = 4096;
/// `clear` não é um estado: apaga o que foi dito.
const ESTADOS: [&str; 6] = ["idle", "working", "done", "blocked", "error", "clear"];
const TIPOS: [&str; 3] = ["permission", "question", "auth"];

#[derive(Debug, Clone, PartialEq)]
pub enum Achado {
    Estado(Aviso),
    /// O agente quer saber se o terminal entende os avisos.
    Pergunta,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Aviso {
    /// De um ajudante do agente. Sem ele, o aviso é do próprio terminal.
    pub id: Option<String>,
    /// Um de `ESTADOS`.
    pub estado: &'static str,
    pub tipo: Option<String>,
    pub mensagem: Option<String>,
}

/// Só lê: a saída segue para quem a guarda como veio.
#[derive(Default)]
pub struct Avisos {
    /// O que já veio de uma sequência que ainda pode ser um aviso, desde o ESC. Nunca passa de `MAIOR`.
    aberto: Vec<u8>,
}

impl Avisos {
    /// O pedaço pode começar e acabar em qualquer ponto.
    pub fn ler(&mut self, mut bytes: &[u8]) -> Vec<Achado> {
        let mut achados = Vec::new();
        loop {
            if self.aberto.is_empty() {
                let Some(p) = bytes.iter().position(|b| *b == ESC) else {
                    return achados;
                };
                self.aberto.push(ESC);
                bytes = &bytes[p + 1..];
            }
            let Some((b, resto)) = bytes.split_first() else {
                return achados;
            };
            bytes = resto;
            achados.extend(self.mais_um(*b));
        }
    }

    fn mais_um(&mut self, b: u8) -> Option<Achado> {
        let depois_de_esc = self.aberto.ends_with(&[ESC]);
        if depois_de_esc && b != b'\\' {
            // O aviso ficou sem fim, e este ESC já é de outra sequência.
            self.aberto.truncate(1);
        }
        let n = self.aberto.len();
        let segue = INICIO.get(n).is_none_or(|esperado| *esperado == b);
        if !segue || n == MAIOR {
            self.aberto.clear();
            if b == ESC {
                self.aberto.push(ESC);
            }
            return None;
        }
        self.aberto.push(b);
        if n < INICIO.len() || !(b == BEL || depois_de_esc) {
            return None;
        }
        let corpo = &self.aberto[INICIO.len()..n - usize::from(depois_de_esc)];
        let achado = interpretar(corpo);
        self.aberto.clear();
        achado
    }
}

/// Nada se o aviso não vale. O que o protocolo ganhar de novo é ignorado.
fn interpretar(corpo: &[u8]) -> Option<Achado> {
    if corpo == b"?" {
        return Some(Achado::Pergunta);
    }
    let corpo = String::from_utf8_lossy(corpo);
    // Repetido, vale o último.
    let campo = |nome: &str| {
        let mut pares = corpo.rsplit(':').filter_map(|par| par.split_once('='));
        pares
            .find(|(chave, _)| chave.trim() == nome)
            .map(|(_, valor)| valor.trim())
    };
    let estado = campo("state")?;
    let estado = ESTADOS.into_iter().find(|e| *e == estado)?;
    let id = campo("id");
    if id.is_some_and(|id| !id_vale(id)) {
        return None;
    }
    let tipo = campo("kind").filter(|t| estado == "blocked" && TIPOS.contains(t));
    // Um texto que nem é base64 é só um campo estragado; um base64 que não se lê estraga o aviso.
    let mensagem = match campo("msg").filter(|m| m.bytes().all(letra_de_valor)) {
        Some(m) => Some(de_base64(m)?),
        None => None,
    };
    Some(Achado::Estado(Aviso {
        id: id.map(str::to_owned),
        estado,
        tipo: tipo.map(str::to_owned),
        mensagem,
    }))
}

fn letra_de_valor(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"_.,+/=-".contains(&b)
}

/// `a/b` é um ajudante de `a`: até 8 níveis, de 1 a 32 letras cada, 128 ao todo.
fn id_vale(id: &str) -> bool {
    let nivel = |n: &str| {
        let letra = |b: u8| b.is_ascii_alphanumeric() || b"_.+-".contains(&b);
        (1..=32).contains(&n.len()) && n.bytes().all(letra)
    };
    id.len() <= 128 && id.split('/').count() <= 8 && id.split('/').all(nivel)
}

/// Uma linha de texto, sem nada que mexa num terminal.
fn de_base64(texto: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(texto.len() * 3 / 4);
    let (mut junto, mut bits) = (0u32, 0);
    for letra in texto.trim_end_matches('=').bytes() {
        let valor = match letra {
            b'A'..=b'Z' => letra - b'A',
            b'a'..=b'z' => letra - b'a' + 26,
            b'0'..=b'9' => letra - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        junto = junto << 6 | u32::from(valor);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            bytes.push((junto >> bits) as u8);
        }
    }
    // Uma letra sozinha no fim não chega a um byte.
    let texto = String::from_utf8(bytes).ok().filter(|_| bits < 6)?;
    (!texto.contains(char::is_control)).then_some(texto)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn estado(estado: &'static str) -> Achado {
        Achado::Estado(Aviso {
            id: None,
            estado,
            tipo: None,
            mensagem: None,
        })
    }

    fn ler(bytes: impl AsRef<[u8]>) -> Vec<Achado> {
        Avisos::default().ler(bytes.as_ref())
    }

    #[test]
    fn cortado_em_cada_posicao() {
        // "Posso publicar? Não há ação 🚀", com os dois fins e outra sequência no meio.
        let saida = "olá \x1b[32mverde\x1b[0m\x1b]7501;state=working\x1b\\texto\x1b]0;título\x07\
            \x1b]7501;state=blocked:kind=question:msg=UG9zc28gcHVibGljYXI/IE7Do28gaMOhIGHDp8OjbyDwn5qA\x07fim\
            \x1b]7501;?\x1b\\\x1b]7501;id=a/b:state=done\x1b\\"
            .as_bytes();
        let esperado = [
            estado("working"),
            Achado::Estado(Aviso {
                id: None,
                estado: "blocked",
                tipo: Some("question".into()),
                mensagem: Some("Posso publicar? Não há ação 🚀".into()),
            }),
            Achado::Pergunta,
            Achado::Estado(Aviso {
                id: Some("a/b".into()),
                estado: "done",
                tipo: None,
                mensagem: None,
            }),
        ];
        for corte in 0..=saida.len() {
            let mut a = Avisos::default();
            let mut achados = a.ler(&saida[..corte]);
            achados.extend(a.ler(&saida[corte..]));
            assert_eq!(achados, esperado, "corte em {corte}");
        }
        let mut a = Avisos::default();
        let um_a_um: Vec<_> = saida.iter().flat_map(|b| a.ler(&[*b])).collect();
        assert_eq!(um_a_um, esperado);
    }

    #[test]
    fn ate_4096_bytes() {
        for fim in ["\x1b\\", "\x07"] {
            let com = |tamanho: usize| {
                let (inicio, meio) = ("\x1b]7501;state=done:x=", "\x1b]7501;state=idle\x07");
                let enchimento = "a".repeat(tamanho - inicio.len() - fim.len());
                format!("{inicio}{enchimento}{fim}{meio}")
            };
            assert_eq!(ler(com(4096)), [estado("done"), estado("idle")]);
            assert_eq!(ler(com(4097)), [estado("idle")]);
            assert_eq!(ler(com(100_000)), [estado("idle")]);
        }
    }

    #[test]
    fn sem_fim_nao_esconde_o_seguinte_nem_ocupa_memoria() {
        let bom = "\x1b]7501;state=idle\x1b\\";
        for quebrado in [
            "\x1b]7501;state=working",
            "\x1b]7501;state=working\r\numa linha\r\n",
            "\x1b]7501;state=working\x1b",
            "\x1b]7501;",
            "\x1b]75",
            "\x1b]0;um título sem fim",
            "\x1b\x1b\x1b",
        ] {
            assert_eq!(
                ler(format!("{quebrado}{bom}")),
                [estado("idle")],
                "{quebrado:?}"
            );
        }
        let mut a = Avisos::default();
        a.ler(b"\x1b]7501;state=working");
        for _ in 0..1000 {
            assert!(a.ler(&[b'a'; 1024]).is_empty());
            assert!(a.aberto.capacity() <= 2 * 4096);
        }
        assert_eq!(a.ler(bom.as_bytes()), [estado("idle")]);
    }

    #[test]
    fn o_que_nao_vale() {
        for corpo in [
            "state=dormindo",
            "state=",
            "kind=question",
            "",
            // A nossa própria resposta, se alguém a repetir na tela: responder a ela não teria fim.
            "?:states=idle,working,done,blocked,error:kinds=permission,question,auth",
            // Um ajudante com nome estranho não pode falar pelo terminal.
            "state=done:id=",
            "state=done:id=a b",
            "state=done:id=a//b",
            "state=done:id=1/2/3/4/5/6/7/8/9",
            // Não é base64; sobra uma letra; não é UTF-8; tem um ESC dentro.
            "state=done:msg=a-b_",
            "state=done:msg=YWJjZ",
            "state=done:msg=/w==",
            "state=done:msg=G1sz",
        ] {
            assert_eq!(ler(format!("\x1b]7501;{corpo}\x07")), [], "{corpo}");
        }
        // Só o aviso 7501 conta.
        assert_eq!(ler("\x1b]7502;state=done\x07\x1b]17501;state=done\x07"), []);
    }

    #[test]
    fn o_que_se_perdoa() {
        for corpo in [
            "state=done:kind=question",
            "state=working:state=done",
            " state = done :progress=50:app=claude-code:novidade=1",
            "lixo:=:state=done:msg=olá",
        ] {
            assert_eq!(
                ler(format!("\x1b]7501;{corpo}\x07")),
                [estado("done")],
                "{corpo}"
            );
        }
        let espera = ler("\x1b]7501;state=blocked:kind=outro:msg=YcOnw6Nv\x07");
        let Some(Achado::Estado(a)) = espera.first() else {
            panic!("{espera:?}");
        };
        assert_eq!(
            (a.tipo.as_deref(), a.mensagem.as_deref()),
            (None, Some("ação"))
        );
        assert_eq!(ler("\x1b]7501;state=clear\x07"), [estado("clear")]);
    }
}
