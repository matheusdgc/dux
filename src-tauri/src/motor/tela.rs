//! Da saída guardada à tela que uma pessoa veria, em texto ou em sequências para outro terminal.

use std::num::NonZeroU16;

use vt100::Parser;

use super::guardado::Guardado;

/// Quantas linhas iguais bastam para dizer que é o mesmo trecho, quando ele não vai até o fim. Uma só pode ser um traço
/// de fora a fora, que se repete.
const PARECIDAS: usize = 2;

/// Uma fileira que já não muda.
struct Linha {
    texto: String,
    /// A mesma, com as cores em sequências.
    cor: String,
    /// Segue na fileira de baixo: quebrou só porque chegou à borda.
    continua: bool,
}

/// A tela e até `linhas` fileiras acima dela. Um programa de tela cheia não tem nada acima.
pub fn texto(g: &Guardado, linhas: usize) -> String {
    let (acima, mut p) = ler(g, linhas);
    let (_, cols) = p.screen().size();
    let mut todas: Vec<String> = if p.screen().alternate_screen() {
        p.screen().rows(0, cols.get()).collect()
    } else {
        let (daqui, visiveis) = principal(&mut p);
        let topo = acima.len() + daqui.len() - visiveis;
        let todas = acima.into_iter().chain(daqui);
        todas
            .skip(topo.saturating_sub(linhas))
            .map(|l| l.texto)
            .collect()
    };
    while todas.last().is_some_and(|l| l.trim_end().is_empty()) {
        todas.pop();
    }
    todas
        .iter()
        .map(|l| format!("{}\n", l.trim_end()))
        .collect()
}

pub fn ultimas(texto: &str, linhas: usize) -> &str {
    let sobra = texto.lines().count().saturating_sub(linhas);
    let corte = texto.split_inclusive('\n').take(sobra).map(str::len).sum();
    &texto[corte..]
}

/// O mesmo que `texto`, para um terminal vazio e do mesmo tamanho: as linhas de cima ficam no histórico dele.
#[allow(dead_code)] // Quem usa é o app.
pub fn refazer(g: &Guardado, linhas: usize) -> Vec<u8> {
    let (mut acima, mut p) = ler(g, linhas);
    let (daqui, visiveis) = principal(&mut p);
    let passou = daqui.len() - visiveis;
    acima.extend(daqui.into_iter().take(passou));
    let sobra = acima.len().saturating_sub(linhas);
    let mut r = String::new();
    for l in &acima[sobra..] {
        r += "\x1b[m";
        r += &l.cor;
        if !l.continua {
            r += "\r\n";
        }
    }
    if !r.is_empty() {
        // Empurra tudo para o histórico: o desenho começa limpando a tela.
        r += &"\r\n".repeat(p.screen().size().0.get().into());
    }
    let mut r = r.into_bytes();
    r.extend(desenhar(&p));
    r.extend(g.aberto_no_fim());
    r
}

pub fn novo(cols: u16, rows: u16, linhas: usize) -> Parser {
    let lado = |n| NonZeroU16::new(n).unwrap_or(NonZeroU16::MIN);
    Parser::new(lado(rows), lado(cols), linhas)
}

/// Toda saída de um agente entra no emulador por aqui.
///
/// U+FE0F alarga a letra anterior, como em ⚠️. Quando ela está na última coluna da última fileira, o vt100 0.18.1 deixa
/// uma célula quebrada, e a letra seguinte ali derrubaria o segurador com o agente. Na última coluna, a letra fica
/// estreita. Rever se a versão mudar.
pub fn alimentar(p: &mut Parser, bytes: &[u8]) {
    const ALARGA: &[u8] = "\u{FE0F}".as_bytes();
    let mut feito = 0;
    while let Some(i) = bytes[feito..].windows(3).position(|w| w == ALARGA) {
        p.process(&bytes[feito..feito + i]);
        feito += i + ALARGA.len();
        let tela = p.screen();
        if tela.cursor_position().1 < tela.size().1.get() {
            p.process(ALARGA);
        }
    }
    p.process(&bytes[feito..]);
}

/// As sequências que levam um terminal vazio a esta tela, com a principal por baixo de um programa de tela cheia.
pub fn desenhar(p: &Parser) -> Vec<u8> {
    let tela = p.screen();
    let mut r = String::new();
    if tela.alternate_screen() {
        let mut debaixo = Parser::default();
        *debaixo.screen_mut() = tela.clone();
        debaixo.process(b"\x1b[?47l");
        r = debaixo.screen().contents_formatted() + "\x1b[?1049h";
    }
    (r + &tela.state_formatted()).into_bytes()
}

/// Uma tela vazia para o Windows redesenhar, com o que ele supõe já ligado: cores, modos e tela cheia.
pub fn recomecar(p: &Parser, cols: u16, rows: u16, linhas: usize) -> Parser {
    let tela = p.screen();
    let mut n = novo(cols, rows, linhas);
    if tela.alternate_screen() {
        n.process(b"\x1b[?1049h");
    }
    if tela.hide_cursor() {
        n.process(b"\x1b[?25l");
    }
    n.process(tela.input_mode_formatted().as_bytes());
    n.process(tela.attributes_formatted().as_bytes());
    n
}

/// Do primeiro canto até onde o Windows leva o cursor ao lugar dele, e se esse fim já chegou. No meio de um redesenho
/// ele só desce de fileira em fileira.
pub fn corpo(bytes: impl Iterator<Item = u8>) -> (Vec<u8>, bool) {
    let mut corpo = Vec::new();
    let mut sequencia = None;
    for b in bytes {
        corpo.push(b);
        match sequencia {
            _ if b == 0x1b => sequencia = Some(corpo.len() - 1),
            Some(de) if corpo.len() - de > 2 && (0x40..0x7f).contains(&b) => {
                let fim = corpo[de + 1] == b'[' && matches!(b, b'H' | b'C');
                if (fim || &corpo[de..] == b"\x1b[?25h") && de > 0 {
                    corpo.truncate(de);
                    return (corpo, true);
                }
                sequencia = None;
            }
            _ => {}
        }
    }
    (corpo, false)
}

/// Este redesenho vai até a última fileira de uma tela deste tamanho, sem passar dela.
pub fn enche(corpo: &[u8], cols: u16, rows: u16) -> bool {
    let mut p = novo(cols, rows, 1);
    alimentar(&mut p, corpo);
    let tela = p.screen();
    tela.scrollback_len() == 0 && tela.cursor_position().0 + 1 == rows
}

/// O que ficou para trás de cada redesenho, e o emulador com o que veio depois do último.
///
/// Ao mudar de tamanho, o Windows redesenha a tela toda por cima da que havia, e o que não coube nela se perderia. Por
/// isso o redesenho começa numa tela vazia, e a anterior vai para as linhas de cima, menos o pedaço que ele repetiu.
fn ler(g: &Guardado, linhas: usize) -> (Vec<Linha>, Parser) {
    let bytes: Vec<u8> = g.bytes.iter().copied().collect();
    let mut p = novo(g.cols, g.rows, linhas);
    alimentar(&mut p, &g.partida());
    let mut acima: Vec<Linha> = Vec::new();
    // Quantas das últimas de `acima` podem aparecer de novo.
    let mut na_tela = 0;
    let mut feito = 0;
    for r in g.redesenhos(bytes.len()) {
        alimentar(&mut p, &bytes[feito..r.aqui]);
        feito = r.aqui;
        let mudou = p.screen().size() != novo(r.cols, r.rows, 0).screen().size();
        if !mudou && p.screen().alternate_screen() {
            continue;
        }
        let mut nova = recomecar(&p, r.cols, r.rows, linhas);
        // Só até o fim do redesenho: depois dele o programa já pode ter mudado as linhas repetidas.
        alimentar(&mut nova, &bytes[r.aqui..r.fim]);
        feito = r.fim;
        let (antes, visiveis) = principal(&mut p);
        if !mudou {
            // As de antes ainda contam: na tela cheia, foi para lá que a principal foi.
            na_tela += antes.len();
        } else if !antes.is_empty() {
            // Vazia, ela já foi para `acima`, com um programa de tela cheia na frente. O dobro: a que se vê aqui pode
            // ter rolado algumas fileiras que a do Windows, já noutro tamanho, não rolou.
            na_tela = 2 * visiveis;
        }
        acima.extend(antes);
        na_tela = na_tela.min(acima.len());
        p = nova;
        let (repetidas, _) = principal(&mut p);
        tirar_repetidas(&mut acima, &mut na_tela, &repetidas);
        let sobra = acima.len().saturating_sub(linhas.max(na_tela));
        acima.drain(..sobra);
    }
    alimentar(&mut p, &bytes[feito..]);
    (acima, p)
}

/// As fileiras da tela principal com o histórico, mesmo com outra na frente, e quantas delas estão à vista. As vazias do
/// cursor para baixo não contam.
fn principal(p: &mut Parser) -> (Vec<Linha>, usize) {
    let cheia = p.screen().alternate_screen();
    if cheia {
        p.process(b"\x1b[?47l");
    }
    let tela = p.screen_mut();
    let (rows, cols) = tela.size();
    let (rows, cols) = (usize::from(rows.get()), cols.get());
    let historico = tela.scrollback_len();
    let mut todas = Vec::new();
    let mut pagina = |tela: &vt100::Screen, quantas: usize| {
        let cores = tela.rows_formatted(0, cols);
        let fileiras = tela.rows(0, cols).zip(cores).zip(0..);
        todas.extend(fileiras.take(quantas).map(|((texto, cor), n)| Linha {
            texto,
            cor,
            continua: tela.row_wrapped(n),
        }));
    };
    for i in (0..historico).step_by(rows) {
        tela.set_scrollback(historico - i);
        pagina(tela, rows.min(historico - i));
    }
    tela.set_scrollback(0);
    pagina(tela, rows);
    let cursor = historico + usize::from(tela.cursor_position().0);
    while todas.len() > cursor && todas.last().is_some_and(|l| l.texto.is_empty()) {
        todas.pop();
    }
    if cheia {
        p.process(b"\x1b[?47h");
    }
    let visiveis = todas.len().saturating_sub(historico);
    (todas, visiveis)
}

/// Os símbolos em linhas inteiras, sem as quebras da borda, que mudam com o tamanho; e onde cada um estava.
fn corrido(linhas: &[Linha]) -> (Vec<char>, Vec<(usize, usize)>) {
    let (mut simbolos, mut onde) = (Vec::new(), Vec::new());
    for (n, l) in linhas.iter().enumerate() {
        let texto = if l.continua {
            &l.texto[..]
        } else {
            l.texto.trim_end()
        };
        for (i, c) in texto.char_indices() {
            simbolos.push(c);
            onde.push((n, i));
        }
        // A última pode ainda estar pela metade.
        if !l.continua && n + 1 < linhas.len() {
            simbolos.push('\n');
            onde.push((n, l.texto.len()));
        }
    }
    (simbolos, onde)
}

/// Tira do fim de `acima` o que o redesenho mostrou de novo. Na dúvida, fica: uma linha repetida é melhor que uma
/// perdida.
fn tirar_repetidas(acima: &mut Vec<Linha>, na_tela: &mut usize, nova: &[Linha]) {
    let comeco = acima.len().saturating_sub(*na_tela);
    let (velhos, onde) = corrido(&acima[comeco..]);
    let (mut juntos, _) = corrido(nova);
    let novos = juntos.len();
    juntos.extend(&velhos);
    let iguais = iguais_ao_comeco(&juntos);
    let achado = (0..velhos.len())
        .filter_map(|i| {
            let quanto = iguais[novos + i].min(novos);
            let trecho = &velhos[i..i + quanto];
            // O fim de uma linha não é uma linha vazia.
            if quanto == 0 || trecho[0] == '\n' && onde[i].1 > 0 {
                return None;
            }
            let inteiras = || {
                let linhas = trecho.split(|c| *c == '\n');
                linhas.filter(|l| !l.is_empty()).count() - usize::from(trecho[quanto - 1] != '\n')
            };
            let e_ele = i + quanto == velhos.len() || inteiras() >= PARECIDAS;
            e_ele.then_some((quanto, i))
        })
        .max();
    let Some((_, i)) = achado else { return };
    let (fileira, byte) = onde[i];
    let antes = acima.len();
    if byte == 0 {
        acima.truncate(comeco + fileira);
    } else {
        // O redesenho começa no meio de uma linha que quebrou em outro lugar.
        acima.truncate(comeco + fileira + 1);
        let l = &mut acima[comeco + fileira];
        l.texto.truncate(byte);
        l.cor.clone_from(&l.texto);
        l.continua = true;
    }
    *na_tela -= antes - acima.len();
}

/// Para cada posição, quantos símbolos dali em diante repetem o começo (a "função Z").
fn iguais_ao_comeco(s: &[char]) -> Vec<usize> {
    let mut z = vec![0; s.len()];
    let (mut de, mut ate) = (0, 0);
    for i in 1..s.len() {
        if i < ate {
            z[i] = z[i - de].min(ate - i);
        }
        while i + z[i] < s.len() && s[z[i]] == s[i + z[i]] {
            z[i] += 1;
        }
        if i + z[i] > ate {
            (de, ate) = (i, i + z[i]);
        }
    }
    z
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letra_larga_na_ponta_nao_derruba() {
        for cols in 1..6 {
            let mut p = novo(cols, 2, 0);
            for _ in 0..3 {
                let cheia = "x".repeat(usize::from(2 * cols) - 1);
                alimentar(&mut p, format!("{cheia}⚠\u{FE0F}\x1b[H").as_bytes());
            }
            alimentar(&mut p, "y".repeat(40).as_bytes());
        }
    }
}
