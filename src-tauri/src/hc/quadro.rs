//! Quadros do `hc connect`: `[canal u32 LE][tipo u8][tamanho u32 LE][dados]`.

const CABECALHO: usize = 9;
pub const MAX_DADOS: u32 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tipo {
    Data = 0,
    Credit = 1,
    Close = 2,
    Resize = 3,
    Focus = 4,
    Facts = 5,
    AutomaticInput = 6,
    SizeControl = 7,
}

impl TryFrom<u8> for Tipo {
    type Error = ErroQuadro;

    fn try_from(b: u8) -> Result<Self, ErroQuadro> {
        use Tipo::*;
        [
            Data,
            Credit,
            Close,
            Resize,
            Focus,
            Facts,
            AutomaticInput,
            SizeControl,
        ]
        .get(usize::from(b))
        .copied()
        .ok_or(ErroQuadro::TipoDesconhecido(b))
    }
}

#[derive(Debug, PartialEq)]
pub struct Quadro {
    pub canal: u32,
    pub tipo: Tipo,
    pub dados: Vec<u8>,
}

#[derive(Debug, PartialEq)]
pub enum ErroQuadro {
    Grande(u32),
    TipoDesconhecido(u8),
}

pub fn codificar(q: &Quadro) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(CABECALHO + q.dados.len());
    bytes.extend(q.canal.to_le_bytes());
    bytes.push(q.tipo as u8);
    bytes.extend((q.dados.len() as u32).to_le_bytes());
    bytes.extend(&q.dados);
    bytes
}

#[derive(Default)]
pub struct Decodificador {
    pendente: Vec<u8>,
}

impl Decodificador {
    /// Após um erro o fluxo perdeu o alinhamento: descarte a conexão.
    pub fn alimentar(&mut self, bytes: &[u8]) -> Result<Vec<Quadro>, ErroQuadro> {
        self.pendente.extend_from_slice(bytes);
        let mut quadros = Vec::new();
        let mut lidos = 0;
        while let Some(&[c0, c1, c2, c3, tipo, t0, t1, t2, t3]) =
            self.pendente[lidos..].first_chunk::<CABECALHO>()
        {
            let tamanho = u32::from_le_bytes([t0, t1, t2, t3]);
            if tamanho > MAX_DADOS {
                return Err(ErroQuadro::Grande(tamanho));
            }
            let tipo = Tipo::try_from(tipo)?;
            let fim = lidos + CABECALHO + tamanho as usize;
            let Some(dados) = self.pendente.get(lidos + CABECALHO..fim) else {
                break;
            };
            quadros.push(Quadro {
                canal: u32::from_le_bytes([c0, c1, c2, c3]),
                tipo,
                dados: dados.to_vec(),
            });
            lidos = fim;
        }
        self.pendente.drain(..lidos);
        Ok(quadros)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(canal: u32, tipo: Tipo, dados: &[u8]) -> Quadro {
        Quadro {
            canal,
            tipo,
            dados: dados.to_vec(),
        }
    }

    const BYTES: [u8; 11] = [0, 0, 0, 0, 0, 2, 0, 0, 0, b'{', b'}'];

    #[test]
    fn ida_e_volta() {
        let quadro = q(0, Tipo::Data, b"{}");
        assert_eq!(codificar(&quadro), BYTES);
        assert_eq!(
            Decodificador::default().alimentar(&BYTES).unwrap(),
            [quadro]
        );
    }

    #[test]
    fn quadro_partido() {
        let mut d = Decodificador::default();
        assert!(d.alimentar(&BYTES[..4]).unwrap().is_empty());
        assert!(d.alimentar(&BYTES[4..7]).unwrap().is_empty());
        assert_eq!(d.alimentar(&BYTES[7..]).unwrap(), [q(0, Tipo::Data, b"{}")]);
    }

    #[test]
    fn dois_quadros_juntos() {
        let dois = [BYTES, BYTES].concat();
        assert_eq!(Decodificador::default().alimentar(&dois).unwrap().len(), 2);
    }

    #[test]
    fn quadro_e_meio() {
        let segundo = codificar(&q(3, Tipo::Data, b"segundo quadro"));
        let tudo = [&BYTES[..], &segundo].concat();
        let mut d = Decodificador::default();
        assert_eq!(
            d.alimentar(&tudo[..BYTES.len() + 10]).unwrap(),
            [q(0, Tipo::Data, b"{}")]
        );
        assert_eq!(
            d.alimentar(&tudo[BYTES.len() + 10..]).unwrap(),
            [q(3, Tipo::Data, b"segundo quadro")]
        );
    }

    #[test]
    fn grande_demais() {
        let mut cabecalho = vec![0, 0, 0, 0, 0];
        cabecalho.extend((16 * 1024 * 1024 + 1u32).to_le_bytes());
        assert!(matches!(
            Decodificador::default().alimentar(&cabecalho),
            Err(ErroQuadro::Grande(_))
        ));
        assert_eq!(
            Decodificador::default().alimentar(&[0, 0, 0, 0, 8, 0, 0, 0, 0]),
            Err(ErroQuadro::TipoDesconhecido(8))
        );
    }

    #[test]
    fn resize() {
        assert_eq!(codificar(&q(1, Tipo::Resize, &[80, 0, 24, 0])).len(), 13);
    }
}
