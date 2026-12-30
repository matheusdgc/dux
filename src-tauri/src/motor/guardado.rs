//! O que o segurador guarda da saída: os bytes crus do fim, e o que é preciso para refazer a tela a partir deles.

use std::collections::VecDeque;

const LINHAS: usize = 10_000;
const TETO: usize = 4 * 1024 * 1024;
/// Cresce aos poucos: dobrar, como é o normal, passaria do teto.
const PASSO: usize = 256 * 1024;

pub struct Guardado {
    pub bytes: VecDeque<u8>,
    linhas: usize,
    /// Quantos bytes já saíram do começo.
    pub descartados: u64,
    /// A tela no ponto em que `bytes` começa.
    pub partida: Vec<u8>,
    /// O tamanho do terminal nesse ponto.
    pub cols: u16,
    pub rows: u16,
    /// Cada mudança de tamanho, com a posição contada desde o primeiro byte de todos.
    mudancas: VecDeque<(u64, u16, u16)>,
}

impl Guardado {
    pub fn novo(cols: u16, rows: u16) -> Self {
        Guardado {
            bytes: VecDeque::new(),
            linhas: 0,
            descartados: 0,
            partida: Vec::new(),
            cols,
            rows,
            mudancas: VecDeque::new(),
        }
    }

    pub fn guardar(&mut self, novos: &[u8]) {
        if self.bytes.len() + novos.len() > self.bytes.capacity() {
            self.bytes.reserve_exact(PASSO.max(novos.len()));
        }
        self.bytes.extend(novos);
        self.linhas += novos.iter().filter(|b| **b == b'\n').count();
        self.descartar();
    }

    /// Tira do começo o que passa do limite, sem começar no meio de uma sequência ou de uma letra.
    fn descartar(&mut self) {
        let antes = self.bytes.len();
        let mut ultimo = b'\n';
        while self.linhas > LINHAS || self.bytes.len() > TETO {
            ultimo = self.bytes.pop_front().unwrap_or(b'\n');
            self.linhas -= usize::from(ultimo == b'\n');
        }
        if ultimo != b'\n' {
            // Uma sequência tem no máximo 4 KB; se não há outra por perto, não há onde cortar melhor.
            let mut perto = self.bytes.iter().take(8192);
            let corte = perto
                .clone()
                .position(|b| *b == 0x1b)
                // Sem ela, ao menos pula o resto de uma letra cortada.
                .or_else(|| perto.position(|b| b & 0xC0 != 0x80));
            let resto = self.bytes.drain(..corte.unwrap_or(0));
            self.linhas -= resto.filter(|b| *b == b'\n').count();
        }
        self.descartados += (antes - self.bytes.len()) as u64;
        while let Some((_, cols, rows)) = self
            .mudancas
            .pop_front_if(|(posicao, ..)| *posicao <= self.descartados)
        {
            (self.cols, self.rows) = (cols, rows);
        }
    }

    pub fn mudar_tamanho(&mut self, cols: u16, rows: u16) {
        let aqui = self.descartados + self.bytes.len() as u64;
        self.mudancas.push_back((aqui, cols, rows));
    }

    /// As mudanças de tamanho, com a posição contada a partir do começo de `bytes`.
    pub fn tamanhos(&self) -> Vec<(u64, u16, u16)> {
        self.mudancas
            .iter()
            .map(|(p, c, r)| (p - self.descartados, *c, *r))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
            assert!(g.bytes.capacity() <= TETO + PASSO);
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
    fn tamanhos_acompanham_o_corte() {
        let mut g = Guardado::novo(120, 40);
        g.guardar(b"antes\n");
        g.mudar_tamanho(100, 30);
        g.guardar(b"meio\n");
        g.mudar_tamanho(90, 20);
        assert_eq!(g.tamanhos(), [(6, 100, 30), (11, 90, 20)]);
        assert_eq!((g.cols, g.rows), (120, 40));

        g.guardar(&b"\n".repeat(LINHAS - 1));
        // "antes" saiu, e com ele o tamanho em que foi escrito.
        assert_eq!((g.cols, g.rows), (100, 30));
        assert_eq!(g.tamanhos(), [(5, 90, 20)]);
    }
}
