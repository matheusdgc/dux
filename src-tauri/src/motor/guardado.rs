//! O que o segurador guarda da saída: os bytes crus do fim, e o que é preciso para refazer a tela a partir deles.

use std::collections::VecDeque;
use std::io;

use serde::Deserialize;
use serde_json::Value;
use vt100::Parser;

use super::tela;

const LINHAS: usize = 10_000;
const TETO: usize = 4 * 1024 * 1024;
/// Cabem 10 mil linhas comuns. Passou disto, reserva o teto de uma vez: o Windows demora a devolver cada cópia velha, e
/// crescer aos poucos somaria todas.
const COMECO: usize = 1536 * 1024;
const FOLGA: usize = 256 * 1024;

pub struct Guardado {
    pub bytes: VecDeque<u8>,
    linhas: usize,
    /// Quantos bytes já saíram do começo.
    pub descartados: u64,
    /// A tela no ponto em que `bytes` começa, sem histórico. Nada: o começo ainda está todo aqui.
    comeco: Option<Parser>,
    /// O começo do aviso que estava pela metade nesse ponto, para o resto dele não virar texto.
    aberto: Vec<u8>,
    /// O tamanho do terminal nesse ponto.
    pub cols: u16,
    pub rows: u16,
    /// Cada mudança de tamanho, com a posição contada desde o primeiro byte de todos.
    mudancas: VecDeque<(u64, u16, u16)>,
}

/// Uma tela inteira redesenhada pelo Windows.
pub struct Redesenho {
    pub aqui: usize,
    /// O que vem depois já não é ela.
    pub fim: usize,
    pub cols: u16,
    pub rows: u16,
    /// Quantas mudanças de tamanho ela encerra.
    usadas: usize,
}

impl Guardado {
    pub fn novo(cols: u16, rows: u16) -> Self {
        Guardado {
            bytes: VecDeque::new(),
            linhas: 0,
            descartados: 0,
            comeco: None,
            aberto: Vec::new(),
            cols,
            rows,
            mudancas: VecDeque::new(),
        }
    }

    /// O que veio de um segurador, para ler aqui sem ocupar o de lá.
    pub fn recebido(cabeca: &Value, bytes: &[u8]) -> io::Result<Self> {
        let falta = || io::Error::from(io::ErrorKind::InvalidData);
        let numero = |campo: &str| cabeca[campo].as_u64().ok_or_else(falta);
        let lado = |campo: &str| u16::try_from(numero(campo)?).map_err(|_| falta());
        let (cols, rows) = (lado("cols")?, lado("rows")?);
        let partida = numero("partida")? as usize;
        let (partida, bytes) = bytes.split_at_checked(partida).ok_or_else(falta)?;
        let descartados = numero("descartados")?;
        let tamanhos: Vec<(u64, u16, u16)> = Deserialize::deserialize(&cabeca["tamanhos"])?;
        let mut comeco = tela::novo(cols, rows, 0);
        tela::alimentar(&mut comeco, partida);
        Ok(Guardado {
            bytes: bytes.to_vec().into(),
            linhas: bytes.iter().filter(|b| **b == b'\n').count(),
            descartados,
            comeco: (!partida.is_empty()).then_some(comeco),
            aberto: aberto(partida.iter().copied()),
            cols,
            rows,
            mudancas: tamanhos
                .into_iter()
                .map(|(p, c, r)| (p.saturating_add(descartados), c, r))
                .collect(),
        })
    }

    pub fn guardar(&mut self, novos: &[u8]) {
        if self.bytes.len() + novos.len() > self.bytes.capacity() {
            let passo = if self.bytes.capacity() == 0 {
                COMECO
            } else {
                TETO + FOLGA - self.bytes.len()
            };
            self.bytes.reserve_exact(passo.max(novos.len()));
        }
        self.bytes.extend(novos);
        self.linhas += novos.iter().filter(|b| **b == b'\n').count();
        self.descartar();
    }

    /// Tira do começo o que passa do limite, sem começar no meio de uma sequência ou de uma letra.
    fn descartar(&mut self) {
        let mut corte = 0;
        let mut linhas = self.linhas;
        let mut ultimo = b'\n';
        let mut bytes = self.bytes.iter().copied();
        while linhas > LINHAS || self.bytes.len() - corte > TETO {
            ultimo = bytes.next().unwrap_or(b'\n');
            corte += 1;
            linhas -= usize::from(ultimo == b'\n');
        }
        if ultimo != b'\n' {
            // Uma sequência tem no máximo 4 KB; se não há outra por perto, não há onde cortar melhor.
            let mut perto = self.bytes.range(corte..).take(8192);
            corte += perto
                .clone()
                .position(|b| *b == 0x1b)
                // Sem ela, ao menos pula o resto de uma letra cortada.
                .or_else(|| perto.position(|b| b & 0xC0 != 0x80))
                .unwrap_or(0);
        }
        if corte > 0 {
            self.tirar(corte);
        }
    }

    /// O que sai passa pelo emulador: é ele que sabe a tela em que o resto começa.
    fn tirar(&mut self, corte: usize) {
        let redesenhos = self.redesenhos(corte);
        let saem: Vec<u8> = self.bytes.drain(..corte).collect();
        self.linhas -= saem.iter().filter(|b| **b == b'\n').count();
        let mut tela = self
            .comeco
            .take()
            .unwrap_or_else(|| tela::novo(self.cols, self.rows, 0));
        let mut feito = 0;
        for r in redesenhos {
            tela::alimentar(&mut tela, &saem[feito..r.aqui]);
            // No mesmo tamanho, o redesenho só passa por cima.
            if (self.cols, self.rows) != (r.cols, r.rows) {
                tela = tela::recomecar(&tela, r.cols, r.rows, 0);
                (self.cols, self.rows) = (r.cols, r.rows);
            }
            feito = r.aqui;
            self.mudancas.drain(..r.usadas);
        }
        tela::alimentar(&mut tela, &saem[feito..]);
        self.comeco = Some(tela);
        self.aberto = aberto(self.aberto.iter().chain(&saem).copied());
        self.descartados += corte as u64;
    }

    /// As sequências que refazem a tela do ponto em que `bytes` começa. Vazio se nada foi descartado.
    pub fn partida(&self) -> Vec<u8> {
        let mut r = self.comeco.as_ref().map_or_else(Vec::new, tela::desenhar);
        r.extend(&self.aberto);
        r
    }

    /// O começo do aviso que ainda está chegando.
    pub fn aberto_no_fim(&self) -> Vec<u8> {
        aberto(self.aberto.iter().chain(&self.bytes).copied())
    }

    /// Onde, antes de `ate`, o Windows redesenha a tela toda. Ele o faz um pouco depois de cada mudança de tamanho, e
    /// quando um programa sai da tela cheia; começa indo ao primeiro canto.
    ///
    /// Mudanças coladas dão um redesenho só ou mais de um, com muita saída no meio, e um pedaço do que o agente já
    /// mandara também pode começar no primeiro canto. Quem diz de que tamanho é cada um são as fileiras dele.
    pub fn redesenhos(&self, ate: usize) -> Vec<Redesenho> {
        const CANTO: u64 = 0x1b_5b_48;
        const SAIU_DA_CHEIA: u64 = u64::from_be_bytes(*b"\x1b[?1049l");
        let mut agora = (self.cols, self.rows);
        let mut mudancas = self.tamanhos().into_iter().peekable();
        let mut pendentes: Vec<(u16, u16)> = Vec::new();
        // Quantas idas ao canto ainda podem ser um redesenho.
        let mut chances = 0;
        let mut ultimos = 0_u64;
        let mut achados = Vec::new();
        for (i, b) in self.bytes.range(..ate).enumerate() {
            ultimos = ultimos << 8 | u64::from(*b);
            if ultimos == SAIU_DA_CHEIA {
                chances = chances.max(1);
            }
            if ultimos & 0xFF_FF_FF != CANTO {
                continue;
            }
            let aqui = i - 2;
            let antes = pendentes.len();
            while let Some((_, c, r)) = mudancas.next_if(|m| m.0 <= aqui as u64) {
                pendentes.push((c, r));
            }
            if pendentes.len() > antes {
                chances = pendentes.len() + 1;
            }
            if chances == 0 {
                continue;
            }
            chances -= 1;
            let (corpo, inteiro) = tela::corpo(self.bytes.range(aqui..).copied());
            let mudou = pendentes
                .iter()
                .rposition(|(c, r)| tela::enche(&corpo, *c, *r))
                // Ainda chegando, ou de um jeito que não se conhece: vale o último tamanho pedido.
                .or_else(|| (!inteiro || chances == 0).then(|| pendentes.len().checked_sub(1))?);
            let usadas = mudou.map_or(0, |n| n + 1);
            let resolvida = pendentes.drain(..usadas).next_back();
            if let Some(tamanho) = resolvida {
                agora = tamanho;
                chances = pendentes.len() + 1;
            } else if !tela::enche(&corpo, agora.0, agora.1) {
                continue;
            }
            achados.push(Redesenho {
                aqui,
                fim: aqui + corpo.len(),
                cols: agora.0,
                rows: agora.1,
                usadas,
            });
        }
        achados
    }

    /// O tamanho na posição `aqui`, contada desde o primeiro byte de todos, e até onde ele vale.
    pub fn tamanho_em(&self, aqui: u64) -> ((u16, u16), u64) {
        let proxima = self.mudancas.partition_point(|m| m.0 <= aqui);
        let tamanho = proxima.checked_sub(1).map(|n| self.mudancas[n]);
        let fim = self.descartados + self.bytes.len() as u64;
        (
            tamanho.map_or((self.cols, self.rows), |(_, c, r)| (c, r)),
            self.mudancas.get(proxima).map_or(fim, |m| m.0),
        )
    }

    /// O Windows já redesenhou a tela no último tamanho pedido.
    pub fn redesenhado(&self) -> bool {
        if self.mudancas.is_empty() {
            return true;
        }
        let redesenhos = self.redesenhos(self.bytes.len());
        redesenhos.iter().map(|r| r.usadas).sum::<usize>() == self.mudancas.len()
    }

    pub fn mudar_tamanho(&mut self, cols: u16, rows: u16) {
        let ultimo = self.mudancas.back().map(|m| (m.1, m.2));
        if ultimo.unwrap_or((self.cols, self.rows)) == (cols, rows) {
            return;
        }
        let aqui = self.descartados + self.bytes.len() as u64;
        self.mudancas.push_back((aqui, cols, rows));
    }

    /// As mudanças de tamanho, com a posição contada a partir do começo de `bytes`.
    pub fn tamanhos(&self) -> Vec<(u64, u16, u16)> {
        self.mudancas
            .iter()
            .map(|(p, c, r)| (p.saturating_sub(self.descartados), *c, *r))
            .collect()
    }
}

/// Se `bytes` acaba no meio de uma sequência ou de uma letra, um começo ao qual o resto se emenda. Uma cor, uma posição e
/// uma letra vão como vieram. De um aviso (OSC, DCS e parecidos) vai só o que faz o emulador engolir o resto: o `x`
/// troca o que ele pedia por algo que ninguém atende, e um pedaço de cópia não vai para a área de transferência.
fn aberto(bytes: impl DoubleEndedIterator<Item = u8>) -> Vec<u8> {
    // Um ESC encerra qualquer sequência: só importa o que veio depois do último.
    let (mut tipo, mut sino, mut st, mut cancelado) = (None, false, false, false);
    // Os últimos bytes, de trás para a frente, e se depois do `tipo` só há o que não encerra uma cor ou posição.
    let (mut fim, mut curta) = (Vec::new(), true);
    for b in bytes.rev() {
        match b {
            0x1b => {
                let acabou = match tipo {
                    None => return vec![0x1b],
                    Some(b']') => sino,
                    Some(b'P') => st,
                    Some(b'X' | b'^' | b'_') => false,
                    Some(b'[' | 0x20..=0x2f) if curta && !cancelado => {
                        fim.push(0x1b);
                        fim.reverse();
                        // Um Enter no meio dela já foi feito.
                        fim.retain(|b| *b == 0x1b || *b >= 0x20);
                        let letras = fim[1] == b'[' || fim[1..].iter().all(|b| *b < 0x30);
                        return if letras { fim } else { Vec::new() };
                    }
                    _ => true,
                };
                return match tipo {
                    Some(tipo) if !acabou && !cancelado => vec![0x1b, tipo, b'x'],
                    _ => letra_cortada(fim),
                };
            }
            0x07 => sino = true,
            0x9c => st = true,
            0x18 | 0x1a => cancelado = true,
            _ => {}
        }
        curta &= tipo.is_none_or(|t| t < 0x40);
        if curta || fim.len() < 4 {
            fim.push(b);
        }
        tipo = Some(b);
    }
    letra_cortada(fim)
}

/// O começo da letra que ficou pela metade no fim de `fim`, que vem de trás para a frente.
fn letra_cortada(mut fim: Vec<u8>) -> Vec<u8> {
    fim.truncate(4);
    fim.reverse();
    fim.split_off(letras_inteiras(&fim))
}

/// Até onde vão as letras inteiras: o que passa daí é o começo de uma, e o resto dela ainda vai chegar.
pub fn letras_inteiras(bytes: &[u8]) -> usize {
    let primeiro = bytes.iter().rposition(|b| b & 0xC0 != 0x80).unwrap_or(0);
    match std::str::from_utf8(&bytes[primeiro..]) {
        Err(e) if e.error_len().is_none() => primeiro,
        _ => bytes.len(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Como o Windows redesenha: todas as fileiras, da primeira à última, e o cursor de volta ao lugar.
    fn redesenho(primeira: &str, ultima: &str, rows: usize) -> Vec<u8> {
        let meio = "\x1b[K\r\n".repeat(rows - 1);
        format!("\x1b[?25l\x1b[H{primeira}{meio}{ultima}\x1b[K\x1b[2;1H\x1b[?25h").into()
    }

    fn tudo(g: &Guardado) -> Vec<u8> {
        g.bytes.iter().copied().collect()
    }

    #[test]
    fn as_ultimas_linhas_iguais_ao_fim() {
        let saida: Vec<u8> = (0..12_345)
            .flat_map(|n| format!("\x1b[32mlinha {n}\x1b[0m ação\r\n").into_bytes())
            .collect();
        let mut g = Guardado::novo(120, 40);
        for pedaco in saida.chunks(16_381) {
            g.guardar(pedaco);
        }
        let guardado = tudo(&g);
        assert!(guardado.starts_with(b"\x1b[32mlinha 2345\x1b"));
        assert!(saida.ends_with(&guardado));
        assert_eq!(g.descartados as usize + guardado.len(), saida.len());
    }

    #[test]
    fn nunca_passa_do_teto() {
        // Tela cheia: nenhuma quebra de linha, só posições. O corte não pode cair no meio de uma nem de uma letra.
        let peca = "\x1b[12;34Hação 🚀 ".as_bytes();
        let mut g = Guardado::novo(120, 40);
        for pedaco in peca.repeat(300_000).chunks(16_384) {
            g.guardar(pedaco);
            assert!(g.bytes.len() <= TETO);
            assert!(g.bytes.capacity() <= TETO + FOLGA);
        }
        assert!(tudo(&g).starts_with(peca));
        assert!(g.bytes.len() > TETO - 2 * peca.len());

        // Sem nenhum lugar bom para cortar, ainda sobra o fim.
        for _ in 0..600 {
            g.guardar(&[b'a'; 16_384]);
        }
        assert_eq!(g.bytes.len(), TETO);
    }

    #[test]
    fn nao_corta_uma_letra() {
        // Uma linha enorme sem cor nem posição: não há sequência onde cortar.
        let mut g = Guardado::novo(120, 40);
        for pedaco in "ação🚀".repeat(500_000).as_bytes().chunks(16_381) {
            g.guardar(pedaco);
            assert_ne!(g.bytes[0] & 0xC0, 0x80, "começa no meio de uma letra");
        }
        assert!(g.descartados > 0 && g.bytes.len() > TETO - 4);
    }

    #[test]
    fn um_aviso_enorme_nao_vira_texto() {
        let casos: [(&str, &[u8]); 4] = [
            ("\x1b]52;c;", b"\x07"),
            ("\x1b]52;c;", b"\x1b\\"),
            ("\x1bP+q\x07", b"\x1b\\"),
            ("\x1b_G", b"\x1b\\"),
        ];
        for (abre, fecha) in casos {
            // O corte cai no meio do aviso, ou logo depois do ESC dele.
            for passa in [100_000, 0] {
                let mut g = Guardado::novo(120, 40);
                g.guardar(b"antes\r\n");
                let miolo = TETO + 1 - abre.len() + passa;
                g.guardar(&[abre.as_bytes(), &vec![b'A'; miolo]].concat());
                assert_eq!(g.descartados, 8 + passa as u64);
                let lido = |g: &Guardado| {
                    let cabeca = serde_json::json!({
                        "cols": g.cols, "rows": g.rows, "tamanhos": g.tamanhos(), "descartados": g.descartados,
                        "partida": g.partida().len(),
                    });
                    Guardado::recebido(&cabeca, &[g.partida(), tudo(g)].concat()).unwrap()
                };
                assert_eq!(tela::texto(&g, 50), "antes\n", "{abre:?} {passa}");
                assert_eq!(tela::texto(&lido(&g), 50), "antes\n");

                // Um terminal refeito agora também engole o resto, que ainda vai chegar.
                let resto = [b"AAAA", fecha, b"depois"].concat();
                let mut refeito = Guardado::novo(120, 40);
                refeito.guardar(&tela::refazer(&g, 50));
                refeito.guardar(&resto);
                g.guardar(&resto);
                for g in [&refeito, &g, &lido(&g)] {
                    assert_eq!(tela::texto(g, 50), "antes\ndepois\n", "{abre:?} {passa}");
                }
            }
        }
    }

    #[test]
    fn emenda_em_qualquer_ponto() {
        // Cores, posição, tabela de letras, modo, letras de 2, 3 e 4 bytes e um título, com um Enter no meio de uma cor.
        let saida = "a\x1b[1;31mção\x1b[0m\r\n\x1b[3\r;44m─🚀\x1b[m\x1b(0q\x1b(B\x1b]0;tí\x07b\x1b[?25l\x1b[3;5Hfim\x1b7\x1b[4mx"
            .as_bytes();
        let tela = |pedacos: &[&[u8]]| {
            let mut p = tela::novo(40, 10, 100);
            pedacos.iter().for_each(|b| tela::alimentar(&mut p, b));
            p.screen().state_formatted()
        };
        for corte in 0..=saida.len() {
            let (antes, depois) = saida.split_at(corte);
            let mut g = Guardado::novo(40, 10);
            g.guardar(antes);
            let refeita = tela(&[&tela::refazer(&g, 50), depois]);
            assert_eq!(
                refeita,
                tela(&[saida]),
                "{:?}",
                String::from_utf8_lossy(antes)
            );
        }
    }

    #[test]
    fn o_tamanho_em_cada_ponto() {
        let mut g = Guardado::novo(120, 40);
        assert_eq!(g.tamanho_em(0), ((120, 40), 0));
        g.guardar(b"antes");
        g.mudar_tamanho(100, 30);
        g.mudar_tamanho(90, 20);
        g.guardar(b"depois");
        assert_eq!(g.tamanho_em(0), ((120, 40), 5));
        assert_eq!(g.tamanho_em(5), ((90, 20), 11));
        assert_eq!(g.tamanho_em(11), ((90, 20), 11));
        assert!(!g.redesenhado());
        g.guardar(&redesenho("depois", "", 20));
        assert!(g.redesenhado());
    }

    #[test]
    fn tamanhos_acompanham_o_corte() {
        let mut g = Guardado::novo(120, 40);
        g.guardar(b"antes\n");
        g.mudar_tamanho(100, 30);
        g.guardar(b"meio\n");
        g.mudar_tamanho(90, 20);
        assert_eq!(g.tamanhos(), [(6, 100, 30), (11, 90, 20)]);
        assert_eq!((g.cols, g.rows), (120, 40));

        g.guardar(&b"\n".repeat(LINHAS - 1));
        // "antes" saiu, mas o Windows ainda não tinha redesenhado: o que resta começa no tamanho velho.
        assert_eq!((g.cols, g.rows), (120, 40));
        assert_eq!(g.tamanhos(), [(0, 100, 30), (5, 90, 20)]);

        g.guardar(&redesenho("meio", "", 20));
        g.guardar(&b"\n".repeat(LINHAS));
        assert_eq!((g.cols, g.rows), (90, 20));
        assert_eq!(g.tamanhos(), []);
    }

    #[test]
    fn a_partida_e_a_tela_do_corte() {
        // Uma tela cheia que muda de tamanho e nunca quebra linha: o cabeçalho, escrito uma vez, já foi descartado.
        let mut g = Guardado::novo(120, 40);
        g.guardar(b"antes\r\n\x1b[?1049h\x1b[2J");
        g.mudar_tamanho(100, 30);
        g.guardar(&redesenho("\x1b[31mCABEÇALHO\x1b[m", "rodapé", 30));
        let quadro = |n: usize| format!("\x1b[15;3Hquadro {n:06}");
        for n in 0..TETO / 10 {
            g.guardar(quadro(n).as_bytes());
        }
        assert!(g.descartados > 0);
        assert_eq!((g.cols, g.rows, g.tamanhos()), (100, 30, vec![]));
        let cabeca = serde_json::json!({
            "cols": g.cols, "rows": g.rows, "tamanhos": g.tamanhos(), "descartados": g.descartados,
            "partida": g.partida().len(),
        });
        let tudo = [g.partida(), tudo(&g)].concat();
        let g = Guardado::recebido(&cabeca, &tudo).unwrap();
        let texto = tela::texto(&g, 50);
        let linhas: Vec<&str> = texto.lines().collect();
        assert_eq!(linhas.len(), 30);
        assert_eq!((linhas[0], linhas[29]), ("CABEÇALHO", "rodapé"));
        assert_eq!(linhas[14], format!("  quadro {:06}", TETO / 10 - 1));

        assert!(Guardado::recebido(&cabeca, &tudo[..3]).is_err());
        assert!(Guardado::recebido(&serde_json::json!({}), &tudo).is_err());
    }
}
