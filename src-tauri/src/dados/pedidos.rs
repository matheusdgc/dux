//! Os pedidos da pessoa aos líderes: o que foi mandado, o que eles responderam, e o `pedidos.json`.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::hash::{BuildHasher, Hasher, RandomState};
use std::io::Read;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::{Mutex, OwnedMutexGuard};
use tokio::task::JoinSet;

use crate::dados::estado::{carregar, salvar, trocar};
use crate::dados::projetos::norm;

/// Sem `i l o 0 1`, que se confundem.
const LETRAS: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
/// Quantos pedidos ficam no arquivo. Os abertos ficam sempre.
const GUARDADOS: usize = 200;
/// De quantos concluídos o Dux ainda procura respostas e tarefas.
const CONCLUIDOS_SEGUIDOS: usize = 20;
/// O mesmo texto para os mesmos líderes neste tempo é um comando repetido.
const REPETIDO_MS: u64 = 2000;
const LIMITE_RESPOSTA: u64 = 256 * 1024;
const GRANDE_DEMAIS: &str =
    "Esta resposta tem mais de 256 KiB, e o Dux não mostra uma tão grande. Veja no projeto.";
/// O que os líderes leem na primeira mensagem.
const REGRAS: &str = include_str!("../../recursos/pedidos.md");
const FECHOU_NO_MEIO: &str = "O Dux fechou antes de saber se chegou. Veja no terminal.";
const NAO_EXISTE: &str = "Este pedido não existe mais.";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Pedidos {
    /// Do mais antigo ao mais novo.
    pub lista: Vec<PedidoDaCentral>,
    pub rascunho: Rascunho,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Rascunho {
    pub texto: String,
    /// "endereço|created_ms" de cada líder.
    pub para: Vec<String>,
}

/// O que a pessoa pediu a um ou mais líderes. As horas são em ms, menos as dos arquivos deles.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PedidoDaCentral {
    pub id: String,
    pub criado: u64,
    pub destinos: Vec<Destino>,
    pub mensagens: Vec<Mensagem>,
    /// A última cópia de cada resposta, por `<código>-<n>`.
    pub respostas: BTreeMap<String, Copia>,
    /// A última cópia do resumo de cada tarefa, pelo `dir` do run.
    pub resumos: BTreeMap<String, CopiaDeResumo>,
    /// O maior `em` que a pessoa já viu.
    pub visto: f64,
    pub concluido: Option<u64>,
}

/// Um líder do pedido, no terminal em que ele está agora.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Destino {
    pub codigo: String,
    pub terminal: String,
    pub nome: String,
    pub tipo: String,
    /// Onde ele grava as respostas, em `.herdr/pedidos`.
    pub pastas: Vec<String>,
    pub created_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct NovoDestino {
    pub terminal: String,
    pub nome: String,
    pub tipo: String,
    pub pastas: Vec<String>,
    pub created_ms: Option<u64>,
}

/// O terminal em que um líder está agora: ele pode ter sido reaberto.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Vivo {
    pub terminal: String,
    pub created_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Mensagem {
    pub n: u32,
    pub texto: String,
    pub em: u64,
    /// Por código.
    pub envios: BTreeMap<String, Envio>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Envio {
    pub estado: EstadoEnvio,
    pub motivo: Option<String>,
    pub em: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EstadoEnvio {
    Enviando,
    Enviado,
    /// Não chegou ao líder: a pessoa pode tentar de novo.
    Recusado,
    /// Pode ter chegado: outro envio repetiria a mensagem.
    Incerto,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Copia {
    pub texto: String,
    #[serde(flatten)]
    pub origem: Origem,
}

/// De que arquivo veio uma cópia.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Origem {
    /// A do líder, como em `Destino::pastas`.
    #[serde(default)]
    pub pasta: String,
    /// Em segundos, como o `mtime` das tarefas.
    pub em: f64,
}

impl Origem {
    /// Na mesma pasta, qualquer outra hora: o líder pode ter gravado por cima com uma mais velha. De
    /// outra pasta, só a mais nova: a que está guardada pode ter sumido com a pasta dela.
    fn traz_novidade(&self, guardada: Option<&Origem>) -> bool {
        guardada.is_none_or(|g| match g.pasta == self.pasta {
            true => g.em != self.em,
            false => g.em < self.em,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CopiaDeResumo {
    pub codigo: String,
    pub titulo: String,
    pub texto: String,
    /// Em segundos, como o `mtime` das tarefas.
    pub em: f64,
}

/// Uma mensagem já gravada como `Enviando`, para um líder. Quem a manda a consome: não vai duas vezes.
#[derive(Debug, PartialEq)]
pub struct Saida {
    pub id: String,
    pub n: u32,
    pub codigo: String,
    pub terminal: String,
    pub created_ms: Option<u64>,
    /// Com o rodapé.
    pub texto: String,
}

/// As marcas (`p7k2-1`) a procurar em cada pasta, com a origem da cópia que já existe.
pub type AProcurar = BTreeMap<String, BTreeMap<String, Option<Origem>>>;
/// As cópias por marca.
pub type Lidas = Vec<(String, Copia)>;

fn enviando(agora_ms: u64) -> Envio {
    Envio {
        estado: EstadoEnvio::Enviando,
        motivo: None,
        em: agora_ms,
    }
}

/// O texto sem os caracteres de controle, que num terminal são teclas; só a quebra de linha fica. A
/// tabulação vira um espaço, para não grudar duas palavras.
fn limpar(texto: &str) -> Result<String, String> {
    let texto = texto.replace("\r\n", "\n");
    let texto = texto.replace('\r', "\n").replace('\t', " ");
    let texto: String = texto
        .chars()
        .filter(|c| *c == '\n' || !c.is_control())
        .collect();
    if texto.trim().is_empty() {
        return Err("Escreva o pedido antes de enviar.".into());
    }
    Ok(texto)
}

/// Um código de 4 letras fora dos `usados`. Cada `sorteio` é um número ao acaso.
fn novo_codigo(usados: &BTreeSet<String>, mut sorteio: impl FnMut() -> u64) -> String {
    loop {
        let mut n = sorteio();
        let letras = (0..4).map(|_| {
            let letra = LETRAS[(n % LETRAS.len() as u64) as usize];
            n /= LETRAS.len() as u64;
            char::from(letra)
        });
        let codigo: String = letras.collect();
        if !usados.contains(&codigo) {
            return codigo;
        }
    }
}

/// O `RandomState` da biblioteca padrão já nasce com chaves do sistema.
fn ao_acaso() -> u64 {
    RandomState::new().build_hasher().finish()
}

impl PedidoDaCentral {
    fn destino(&mut self, codigo: &str) -> Option<&mut Destino> {
        self.destinos.iter_mut().find(|d| d.codigo == codigo)
    }

    /// Acrescenta a mensagem seguinte, já em `Enviando`, para os líderes destes códigos.
    fn escrever(&mut self, texto: String, codigos: &[String], agora_ms: u64) -> Vec<Saida> {
        let n = self.mensagens.last().map_or(1, |m| m.n + 1);
        let envios = codigos.iter().map(|c| (c.clone(), enviando(agora_ms)));
        self.mensagens.push(Mensagem {
            n,
            texto,
            em: agora_ms,
            envios: envios.collect(),
        });
        codigos.iter().filter_map(|c| self.saida(n, c)).collect()
    }

    fn saida(&self, n: u32, codigo: &str) -> Option<Saida> {
        let destino = self.destinos.iter().find(|d| d.codigo == codigo)?;
        let mensagem = self.mensagens.iter().find(|m| m.n == n)?;
        let texto = &mensagem.texto;
        Some(Saida {
            id: self.id.clone(),
            n,
            codigo: codigo.to_owned(),
            terminal: destino.terminal.clone(),
            created_ms: destino.created_ms,
            texto: format!("{texto}\n\n[pedido {codigo}-{n}, regras em ~/.config/dux/pedidos.md]"),
        })
    }

    /// Se este texto é o último que saiu, agora há pouco.
    fn repetido(&self, texto: &str, agora_ms: u64) -> bool {
        // Sem `saturating_sub`: um relógio que voltou não pode segurar os pedidos.
        let ha_pouco = |m: &Mensagem| m.texto == texto && m.em.abs_diff(agora_ms) < REPETIDO_MS;
        self.mensagens.last().is_some_and(ha_pouco)
    }
}

impl Pedidos {
    fn pedido(&mut self, id: &str) -> Result<&mut PedidoDaCentral, String> {
        let pedido = self.lista.iter_mut().find(|p| p.id == id);
        pedido.ok_or_else(|| NAO_EXISTE.into())
    }

    /// Um pedido novo, com um código por líder. Devolve o `id` e o que mandar. Um comando repetido
    /// devolve o pedido que já existe, sem nada a mandar.
    pub fn criar(
        &mut self,
        texto: &str,
        destinos: Vec<NovoDestino>,
        agora_ms: u64,
    ) -> Result<(String, Vec<Saida>), String> {
        let texto = limpar(texto)?;
        let mut terminais = BTreeSet::new();
        let destinos = destinos.into_iter();
        let destinos: Vec<_> = destinos
            .filter(|d| terminais.insert(d.terminal.clone()))
            .collect();
        if destinos.is_empty() {
            return Err("Escolha pelo menos um líder.".into());
        }
        let mesmos = |p: &PedidoDaCentral| {
            terminais.len() == p.destinos.len()
                && p.destinos.iter().all(|d| terminais.contains(&d.terminal))
        };
        let mut recentes = self.lista.iter().rev();
        if let Some(p) = recentes.find(|p| p.repetido(&texto, agora_ms) && mesmos(p)) {
            return Ok((p.id.clone(), Vec::new()));
        }

        let todos = self.lista.iter().flat_map(|p| &p.destinos);
        let mut usados: BTreeSet<_> = todos.map(|d| d.codigo.clone()).collect();
        let com_codigo = destinos.into_iter().map(|d| {
            let codigo = novo_codigo(&usados, ao_acaso);
            usados.insert(codigo.clone());
            Destino {
                codigo,
                terminal: d.terminal,
                nome: d.nome,
                tipo: d.tipo,
                pastas: d.pastas,
                created_ms: d.created_ms,
            }
        });
        let destinos: Vec<_> = com_codigo.collect();
        let codigos: Vec<_> = destinos.iter().map(|d| d.codigo.clone()).collect();
        let mut pedido = PedidoDaCentral {
            // Um código nunca se repete, então o primeiro serve de `id`.
            id: codigos[0].clone(),
            criado: agora_ms,
            destinos,
            mensagens: Vec::new(),
            respostas: BTreeMap::new(),
            resumos: BTreeMap::new(),
            visto: 0.0,
            concluido: None,
        };
        let saidas = pedido.escrever(texto, &codigos, agora_ms);
        let id = pedido.id.clone();
        self.lista.push(pedido);
        self.podar();
        Ok((id, saidas))
    }

    /// Só ao criar: concluir um pedido antigo ainda tem "Desfazer".
    fn podar(&mut self) {
        let mut sobram = self.lista.len().saturating_sub(GUARDADOS);
        self.lista.retain(|p| {
            let antigo = sobram > 0;
            sobram = sobram.saturating_sub(1);
            !antigo || p.concluido.is_none()
        });
    }

    /// A mensagem seguinte de um pedido, para os líderes que estão em `vivos`, por código. Um pedido
    /// concluído volta a ficar aberto: há o que esperar dele.
    pub fn falar(
        &mut self,
        id: &str,
        texto: &str,
        vivos: &BTreeMap<String, Vivo>,
        agora_ms: u64,
    ) -> Result<Vec<Saida>, String> {
        let texto = limpar(texto)?;
        let pedido = self.pedido(id)?;
        if pedido.repetido(&texto, agora_ms) {
            return Ok(Vec::new());
        }
        let destinos = pedido.destinos.iter_mut();
        let mut abertos: Vec<_> = destinos
            .filter_map(|d| Some((vivos.get(&d.codigo)?, d)))
            .collect();
        // Dois códigos no mesmo terminal seriam a mesma mensagem duas vezes: fica o de quem já estava nele.
        abertos.sort_by_key(|(vivo, d)| !d.pode_ser(vivo));
        let mut terminais = BTreeSet::new();
        abertos.retain(|(vivo, _)| terminais.insert(&vivo.terminal));
        let mut codigos = Vec::new();
        for (vivo, destino) in abertos {
            destino.mudar_para(vivo);
            codigos.push(destino.codigo.clone());
        }
        if codigos.is_empty() {
            return Err("Nenhum líder deste pedido está aberto.".into());
        }
        pedido.concluido = None;
        Ok(pedido.escrever(texto, &codigos, agora_ms))
    }

    /// Outra tentativa de uma mensagem que foi recusada. Nunca de uma que chegou ou pode ter chegado.
    pub fn tentar(
        &mut self,
        id: &str,
        n: u32,
        codigo: &str,
        vivo: &Vivo,
        agora_ms: u64,
    ) -> Result<Vec<Saida>, String> {
        let pedido = self.pedido(id)?;
        let mensagem = pedido.mensagens.iter_mut().find(|m| m.n == n);
        let envios = &mut mensagem.ok_or(NAO_EXISTE)?.envios;
        // O líder deste código fechou, e o que está vivo pode ser o de outro código do pedido.
        let repetiria = pedido.destinos.iter().any(|d| {
            let envio = envios.get(&d.codigo).filter(|_| d.codigo != codigo);
            d.pode_ser(vivo) && envio.is_some_and(|e| e.estado != EstadoEnvio::Recusado)
        });
        let envio = envios.get_mut(codigo).ok_or(NAO_EXISTE)?;
        match envio.estado {
            EstadoEnvio::Recusado if repetiria => {
                return Err("Este líder já recebeu esta mensagem.".into());
            }
            EstadoEnvio::Recusado => *envio = enviando(agora_ms),
            EstadoEnvio::Enviando => return Err("Esta mensagem já está sendo enviada.".into()),
            EstadoEnvio::Enviado => return Err("Esta mensagem já foi enviada.".into()),
            EstadoEnvio::Incerto => {
                return Err("Esta mensagem pode já ter chegado. Confira no terminal.".into());
            }
        }
        pedido.destino(codigo).ok_or(NAO_EXISTE)?.mudar_para(vivo);
        Ok(pedido.saida(n, codigo).into_iter().collect())
    }

    /// Como terminou o envio de uma mensagem a um líder.
    pub fn resultado(&mut self, id: &str, n: u32, codigo: &str, fim: Envio) {
        let Ok(pedido) = self.pedido(id) else { return };
        let mensagem = pedido.mensagens.iter_mut().find(|m| m.n == n);
        if let Some(envio) = mensagem.and_then(|m| m.envios.get_mut(codigo)) {
            *envio = fim;
        }
    }

    pub fn concluir(&mut self, id: &str, concluido: bool, agora_ms: u64) -> Result<(), String> {
        self.pedido(id)?.concluido = concluido.then_some(agora_ms);
        Ok(())
    }

    /// A pessoa viu tudo até `ate`. Nunca volta atrás.
    pub fn ver(&mut self, id: &str, ate: f64) -> Result<(), String> {
        let pedido = self.pedido(id)?;
        if ate.is_finite() {
            pedido.visto = pedido.visto.max(ate);
        }
        Ok(())
    }

    /// Os abertos e os últimos concluídos.
    fn seguidos(&self) -> impl Iterator<Item = &PedidoDaCentral> {
        let mut concluidos: Vec<_> = self.lista.iter().filter_map(|p| p.concluido).collect();
        concluidos.sort_unstable_by(|a, b| b.cmp(a));
        let desde = concluidos.get(CONCLUIDOS_SEGUIDOS - 1).copied();
        let recente = move |quando| desde.is_none_or(|d| quando >= d);
        let lista = self.lista.iter();
        lista.filter(move |p| p.concluido.is_none_or(recente))
    }

    fn codigos(&self) -> Vec<String> {
        let destinos = self.seguidos().flat_map(|p| &p.destinos);
        destinos.map(|d| d.codigo.clone()).collect()
    }

    fn a_procurar(&self) -> AProcurar {
        let mut procurar = AProcurar::new();
        for p in self.seguidos() {
            for d in &p.destinos {
                let suas = p.mensagens.iter();
                let suas = suas.filter(|m| m.envios.contains_key(&d.codigo));
                let marcas = suas.map(|m| format!("{}-{}", d.codigo, m.n));
                let guardada = |marca: &str| p.respostas.get(marca).map(|c| c.origem.clone());
                let marcas: Vec<_> = marcas.map(|m| (m.clone(), guardada(&m))).collect();
                for pasta in &d.pastas {
                    let da_pasta = procurar.entry(pasta.clone()).or_default();
                    da_pasta.extend(marcas.iter().cloned());
                }
            }
        }
        procurar
    }

    /// Guarda uma cópia de cada resposta lida no pedido do código dela.
    pub fn anotar_respostas(&mut self, lidas: Lidas) {
        for p in &mut self.lista {
            for (marca, copia) in &lidas {
                let codigo = marca.split('-').next();
                let guardada = p.respostas.get(marca).map(|c| &c.origem);
                if p.destinos.iter().any(|d| Some(&*d.codigo) == codigo)
                    && copia.origem.traz_novidade(guardada)
                {
                    p.respostas.insert(marca.clone(), copia.clone());
                }
            }
        }
    }

    /// Guarda uma cópia do resumo de cada run no pedido do código dele. O que sumiu do disco fica como
    /// estava, menos o de um run que só mudou de lugar ao ser arquivado ou restaurado.
    pub fn anotar_resumos(&mut self, runs: &Value) {
        let todos = runs.as_array().into_iter().flatten();
        let existem: BTreeSet<_> = todos.filter_map(|r| r["dir"].as_str()).collect();
        for p in &mut self.lista {
            for run in runs.as_array().into_iter().flatten() {
                let do_run = |d: &&Destino| {
                    let codigos = run["pedidos"].as_array().into_iter().flatten();
                    codigos.into_iter().any(|c| *c == *d.codigo)
                };
                let resumo = &run["resumo"];
                if let Some(destino) = p.destinos.iter().find(do_run)
                    && let Some(dir) = run["dir"].as_str()
                    && let Some(texto) = resumo["texto"].as_str()
                    && let Some(em) = resumo["em"].as_f64()
                {
                    let titulo = ["sigla", "objetivo", "run"]
                        .iter()
                        .find_map(|c| run[*c].as_str());
                    let copia = CopiaDeResumo {
                        codigo: destino.codigo.clone(),
                        titulo: titulo.unwrap_or_default().to_owned(),
                        texto: texto.to_owned(),
                        em,
                    };
                    // Uma tarefa nova pode ter o nome da arquivada: as duas existem, e as duas ficam.
                    let mesmo = |d: &str| sem_arquivo(d) == sem_arquivo(dir);
                    p.resumos.retain(|d, _| existem.contains(&**d) || !mesmo(d));
                    p.resumos.insert(dir.to_owned(), copia);
                }
            }
        }
    }
}

/// O `dir` de um run como ele é fora do arquivo, para comparar.
fn sem_arquivo(dir: &str) -> String {
    norm(dir).replace("/.herdr/runs/_arquivo/", "/.herdr/runs/")
}

impl Destino {
    /// Se este ainda é o terminal dele. Depois de o Herdr reiniciar, o endereço pode ser de outro, com
    /// outra hora de criação. Sem a hora de um dos dois, conta como o mesmo: uma recusa a mais se resolve
    /// no terminal, uma mensagem repetida não.
    fn pode_ser(&self, vivo: &Vivo) -> bool {
        let horas = self.created_ms.zip(vivo.created_ms);
        self.terminal == vivo.terminal && horas.is_none_or(|(minha, dele)| minha == dele)
    }

    fn mudar_para(&mut self, vivo: &Vivo) {
        self.terminal = vivo.terminal.clone();
        self.created_ms = vivo.created_ms;
    }
}

fn disco(pasta: &str) -> String {
    let disco = Path::new(pasta).components().next();
    let disco = disco.map(|d| d.as_os_str().to_string_lossy().to_lowercase());
    disco.unwrap_or_default()
}

/// Uma leitura das respostas por disco, cada uma na sua thread e sem prazo. Um disco de rede que caiu
/// pode prender a dele para sempre: enquanto ela não acabar, nenhuma outra começa nele, e os outros
/// discos seguem.
#[derive(Default)]
pub struct Leituras {
    /// Os discos sendo lidos, e se pediram outra leitura de cada um enquanto isso.
    discos: BTreeMap<String, bool>,
    lendo: JoinSet<(String, Lidas)>,
}

impl Leituras {
    pub fn comecar(
        &mut self,
        procurar: AProcurar,
        ler: &(impl Fn(&AProcurar) -> Lidas + Clone + Send + 'static),
    ) {
        let mut por_disco: BTreeMap<String, AProcurar> = BTreeMap::new();
        for (pasta, marcas) in procurar {
            let do_disco = por_disco.entry(disco(&pasta)).or_default();
            do_disco.insert(pasta, marcas);
        }
        for (disco, procurar) in por_disco {
            if let Some(de_novo) = self.discos.get_mut(&disco) {
                *de_novo = true;
                continue;
            }
            self.discos.insert(disco.clone(), false);
            let ler = ler.clone();
            self.lendo.spawn_blocking(move || {
                // Um pânico aqui não pode deixar o disco marcado para sempre. Só vale em dev e nos testes: a versão final
                // usa `panic = "abort"`, e um pânico fecha o Dux.
                let lidas = catch_unwind(AssertUnwindSafe(|| ler(&procurar)));
                (disco, lidas.unwrap_or_default())
            });
        }
    }

    /// A próxima que acabar, e o disco dela se é preciso ler de novo. `None` se não há nenhuma.
    pub async fn proxima(&mut self) -> Option<(Lidas, Option<String>)> {
        let (disco, lidas) = self.lendo.join_next().await?.ok()?;
        let de_novo = self.discos.remove(&disco).unwrap_or_default();
        Some((lidas, de_novo.then_some(disco)))
    }
}

/// Só as pastas deste disco.
pub fn so_do_disco(mut procurar: AProcurar, este: &str) -> AProcurar {
    procurar.retain(|pasta, _| disco(pasta) == este);
    procurar
}

/// As respostas novas que os líderes gravaram em `<pasta>/.herdr/pedidos/<código>-<n>.md`.
pub fn ler_respostas(procurar: &AProcurar) -> Lidas {
    let mut lidas = Lidas::new();
    for (pasta, marcas) in procurar {
        let raiz = Path::new(pasta);
        let real = raiz.canonicalize().ok().filter(|_| raiz.is_absolute());
        let Some(pedidos) = real.map(|p| p.join(".herdr").join("pedidos")) else {
            continue;
        };
        for (marca, guardada) in marcas {
            if let Some(copia) = ler_resposta(&pedidos, pasta, marca, guardada.as_ref()) {
                lidas.push((marca.clone(), copia));
            }
        }
    }
    lidas
}

/// `None` se não há nada novo. A que passa do limite vira um texto que diz isso.
fn ler_resposta(
    pedidos: &Path,
    pasta: &str,
    marca: &str,
    guardada: Option<&Origem>,
) -> Option<Copia> {
    // Sem links nem junções, como nos relatórios: um deles poderia levar a qualquer arquivo da pessoa.
    let real = pedidos.join(format!("{marca}.md")).canonicalize().ok()?;
    if !real.starts_with(pedidos) {
        return None;
    }
    let arquivo = File::open(&real).ok()?;
    // A hora antes do texto: se ele mudar no meio, a leitura seguinte vê outra hora.
    let em = arquivo.metadata().ok()?.modified().ok()?;
    let origem = Origem {
        pasta: pasta.to_owned(),
        em: em.duration_since(UNIX_EPOCH).ok()?.as_secs_f64(),
    };
    if !origem.traz_novidade(guardada) {
        return None;
    }
    let mut bytes = Vec::new();
    let mut ate_o_limite = arquivo.take(LIMITE_RESPOSTA + 1);
    ate_o_limite.read_to_end(&mut bytes).ok()?;
    let texto = match bytes.len() as u64 > LIMITE_RESPOSTA {
        true => GRANDE_DEMAIS.into(),
        false => String::from_utf8_lossy(&bytes).into_owned(),
    };
    // Vazio, o líder ainda está gravando.
    (!texto.trim().is_empty()).then_some(Copia { texto, origem })
}

/// Onde os líderes acham as regras: o caminho que vai no fim de cada mensagem.
pub fn caminho_das_regras() -> PathBuf {
    let casa = std::env::home_dir().unwrap_or_default();
    casa.join(".config/dux/pedidos.md")
}

/// A única dona dos `Pedidos` e do arquivo deles. O disco é lido e gravado fora das threads do Tokio.
pub struct Caixa(Arc<Mutex<Dentro>>);

struct Dentro {
    caminho: PathBuf,
    regras: PathBuf,
    pedidos: Pedidos,
    /// Por que não dá para gravar: o arquivo existe e não deu para ler.
    ilegivel: Option<String>,
    /// O que dizer à pessoa se o arquivo estava danificado.
    recomecou: Option<String>,
    /// A última gravação de um resultado ou de uma resposta falhou: a memória sabe mais que o disco.
    falha: Option<String>,
}

impl Dentro {
    /// Lê o `pedidos.json`. O que estava saindo quando o Dux fechou fica `Incerto`: nada é reenviado.
    fn abrir(caminho: PathBuf, regras: PathBuf) -> Dentro {
        let lido = carregar::<Pedidos>(&caminho).map_err(|e| {
            let onde = caminho.display();
            format!("Não deu para ler {onde}: {e}. Nenhum pedido sai até o Dux ser aberto de novo.")
        });
        let ilegivel = lido.as_ref().err().cloned();
        let (mut pedidos, copia) = lido.unwrap_or_default();
        let recomecou = copia.map(|copia| {
            let nome = copia.file_name().unwrap_or_default().display();
            format!("O arquivo dos pedidos estava danificado. Guardei uma cópia ({nome}) e comecei de novo.")
        });
        let mensagens = pedidos.lista.iter_mut().flat_map(|p| &mut p.mensagens);
        for envio in mensagens.flat_map(|m| m.envios.values_mut()) {
            if envio.estado == EstadoEnvio::Enviando {
                envio.estado = EstadoEnvio::Incerto;
                envio.motivo = Some(FECHOU_NO_MEIO.into());
            }
        }
        Dentro {
            caminho,
            regras,
            pedidos,
            ilegivel,
            recomecou,
            falha: None,
        }
    }

    /// O valor de `dux://pedidos`.
    fn para_a_tela(&self) -> Value {
        let falha = self.falha.as_ref().or(self.ilegivel.as_ref());
        json!({
            "lista": self.pedidos.lista,
            "rascunho": self.pedidos.rascunho,
            "erro": falha.or(self.recomecou.as_ref()),
        })
    }

    /// Se não der para gravar, nada mudou. Diz também se a tela tem o que ver.
    // shortcut: cada mudança copia, grava e emite o arquivo todo; acima de uns 5 MB, um por pedido.
    fn mudar<T>(
        &mut self,
        mudar: impl FnOnce(&mut Pedidos) -> Result<T, String>,
    ) -> Result<(T, bool), String> {
        let mut depois = self.pedidos.clone();
        let fim = mudar(&mut depois)?;
        let mudou = depois != self.pedidos;
        if mudou {
            self.gravar(&depois)?;
            self.pedidos = depois;
            self.falha = None;
        }
        Ok((fim, mudou))
    }

    /// Como `mudar`, para o que já aconteceu: vale mesmo sem gravar, e a próxima vez tenta de novo.
    fn anotar(&mut self, mudar: impl FnOnce(&mut Pedidos)) -> bool {
        let mut depois = self.pedidos.clone();
        mudar(&mut depois);
        let mudou = depois != self.pedidos;
        if !mudou && self.falha.is_none() {
            return false;
        }
        let falha = self.gravar(&depois).err();
        let ver = mudou || falha != self.falha;
        (self.pedidos, self.falha) = (depois, falha);
        ver
    }

    fn gravar(&self, pedidos: &Pedidos) -> Result<(), String> {
        if let Some(erro) = &self.ilegivel {
            return Err(erro.clone());
        }
        let onde = self.caminho.display();
        salvar(&self.caminho, pedidos).map_err(|e| format!("Não deu para salvar {onde}: {e}."))
    }

    fn escrever_regras(&self) -> Result<(), String> {
        if fs::read(&self.regras).is_ok_and(|b| b == REGRAS.as_bytes()) {
            return Ok(());
        }
        let onde = self.regras.display();
        trocar(&self.regras, REGRAS.as_bytes())
            .map_err(|e| format!("Não deu para gravar as regras dos pedidos em {onde}: {e}."))
    }
}

impl Caixa {
    pub fn abrir(caminho: PathBuf, regras: PathBuf) -> Caixa {
        Caixa(Arc::new(Mutex::new(Dentro::abrir(caminho, regras))))
    }

    /// Roda `f` e devolve a vez ainda na mão: publicar com ela impede um valor mais velho de sair depois.
    async fn na_vez<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Dentro) -> T + Send + 'static,
    ) -> (OwnedMutexGuard<Dentro>, T) {
        let mut dentro = self.0.clone().lock_owned().await;
        let rodar = move || {
            let fim = f(&mut dentro);
            (dentro, fim)
        };
        let fim = tauri::async_runtime::spawn_blocking(rodar).await;
        fim.expect("a mudança dos pedidos parou no meio")
    }

    /// Publica o valor de agora.
    pub async fn mostrar(&self, publicar: impl FnOnce(Value)) {
        publicar(self.0.lock().await.para_a_tela());
    }

    #[cfg(test)]
    pub fn para_a_tela(&self) -> Value {
        self.0.try_lock().unwrap().para_a_tela()
    }

    /// Os códigos para o `HERDR_RUNS_PEDIDOS`.
    pub async fn codigos(&self) -> Vec<String> {
        self.0.lock().await.pedidos.codigos()
    }

    pub async fn a_procurar(&self) -> AProcurar {
        self.0.lock().await.pedidos.a_procurar()
    }

    /// Muda, grava e só então publica. Se não der para gravar, nada mudou.
    pub async fn mudar<T: Send + 'static>(
        &self,
        publicar: impl FnOnce(Value),
        mudar: impl FnOnce(&mut Pedidos) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let (dentro, fim) = self.na_vez(|d| d.mudar(mudar)).await;
        let (fim, mudou) = fim?;
        if mudou {
            publicar(dentro.para_a_tela());
        }
        Ok(fim)
    }

    /// Como `mudar`, para o que já aconteceu: vale mesmo sem gravar.
    pub async fn anotar(
        &self,
        publicar: impl FnOnce(Value),
        mudar: impl FnOnce(&mut Pedidos) + Send + 'static,
    ) {
        let (dentro, mudou) = self.na_vez(|d| d.anotar(mudar)).await;
        if mudou {
            publicar(dentro.para_a_tela());
        }
    }

    /// Põe as regras onde o rodapé diz, se lá não estão iguais.
    pub async fn escrever_regras(&self) -> Result<(), String> {
        self.na_vez(|d| d.escrever_regras()).await.1
    }
}

#[cfg(test)]
pub(crate) mod teste {
    use super::*;

    pub fn lider(terminal: &str, pasta: &Path) -> NovoDestino {
        NovoDestino {
            terminal: terminal.into(),
            nome: "CTO da loja".into(),
            tipo: "cto".into(),
            pastas: vec![pasta.to_str().unwrap().into()],
            created_ms: Some(5),
        }
    }

    /// A caixa da pasta, com as regras nela também.
    pub fn caixa(pasta: &Path) -> Caixa {
        Caixa::abrir(pasta.join("pedidos.json"), pasta.join("regras/pedidos.md"))
    }

    pub fn copia(texto: &str) -> Copia {
        Copia {
            texto: texto.into(),
            origem: Origem {
                pasta: "C:/loja".into(),
                em: 1.0,
            },
        }
    }

    /// As marcas procuradas em uma pasta.
    pub fn marcas(da_pasta: &BTreeMap<String, Option<Origem>>) -> impl Iterator<Item = &String> {
        da_pasta.keys()
    }

    /// O pedido no valor que vai para a tela.
    pub fn na_tela(valor: &Value, id: &str) -> Value {
        let lista = valor["lista"].as_array().unwrap();
        lista.iter().find(|p| p["id"] == id).unwrap().clone()
    }
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, SystemTime};

    use super::teste::{lider, na_tela};
    use super::*;
    use crate::dados::teste::Pasta;

    const LOJA: &str = "C:/projetos/loja";

    fn na_loja(terminal: &str) -> NovoDestino {
        lider(terminal, Path::new(LOJA))
    }

    fn vivo(terminal: &str) -> Vivo {
        Vivo {
            terminal: terminal.into(),
            created_ms: Some(9),
        }
    }

    /// Um terminal que já estava aberto quando o pedido saiu, como em `lider`.
    fn o_do_pedido(terminal: &str) -> Vivo {
        Vivo {
            created_ms: Some(5),
            ..vivo(terminal)
        }
    }

    fn fim(estado: EstadoEnvio) -> Envio {
        Envio {
            estado,
            motivo: None,
            em: 7,
        }
    }

    /// Um pedido para um líder, em 1000, e o código dele.
    fn com_um(pedidos: &mut Pedidos) -> String {
        let (id, _) = pedidos.criar("Oi", vec![na_loja("t1")], 1000).unwrap();
        assert_eq!(pedidos.lista.last().unwrap().destinos[0].codigo, id);
        id
    }

    fn caixa(pasta: &Path) -> Dentro {
        Dentro::abrir(pasta.join("pedidos.json"), pasta.join("regras/pedidos.md"))
    }

    fn criar_em(
        caixa: &mut Dentro,
        texto: &str,
        destinos: Vec<NovoDestino>,
    ) -> (String, Vec<Saida>) {
        let criar = |p: &mut Pedidos| p.criar(texto, destinos, 1000);
        caixa.mudar(criar).unwrap().0
    }

    #[test]
    fn gravar_e_abrir_devolve_o_mesmo() {
        let pasta = Pasta::nova();
        let mut antes = caixa(&pasta);
        let (id, _) = criar_em(&mut antes, "Pão de queijo\n\"já\"", vec![na_loja("t1")]);
        let runs = json!([{"dir": "C:/r", "run": "pao", "pedidos": [id],
            "resumo": {"arquivo": "x", "texto": "Feito", "em": 1766500000.1234567_f64}}]);
        // Horas de arquivo com todas as casas: uma casa a menos faria o cartão voltar a "Novo".
        let lidas = (0..200).map(|i| {
            let copia = Copia {
                texto: "Sim".into(),
                origem: Origem {
                    pasta: LOJA.into(),
                    em: 1_766_500_000.0 + f64::from(i) * 0.001_234_567_8,
                },
            };
            (format!("{id}-{i}"), copia)
        });
        let lidas = lidas.collect();
        antes.anotar(|p| {
            p.anotar_respostas(lidas);
            p.anotar_resumos(&runs);
            p.resultado(&id, 1, &id, fim(EstadoEnvio::Enviado));
            p.ver(&id, 1_766_500_000.123_456_7).unwrap();
            p.concluir(&id, true, 2000).unwrap();
            p.rascunho = Rascunho {
                texto: "mais".into(),
                para: vec!["t1".into()],
            };
        });
        let depois = caixa(&pasta);
        assert_eq!(depois.para_a_tela(), antes.para_a_tela());
        let p = na_tela(&depois.para_a_tela(), &id);
        assert_eq!(p["respostas"].as_object().unwrap().len(), 200);
        assert_eq!(p["resumos"]["C:/r"]["titulo"], "pao");
        assert_eq!(depois.para_a_tela()["erro"], Value::Null);
    }

    /// Os nomes que a tela lê.
    #[test]
    fn valor_para_a_tela() {
        let pasta = Pasta::nova();
        let mut caixa = caixa(&pasta);
        assert_eq!(
            caixa.para_a_tela(),
            json!({"lista": [], "rascunho": {"texto": "", "para": []}, "erro": null})
        );
        let (id, _) = criar_em(&mut caixa, "Oi", vec![na_loja("t1")]);
        let esperado = json!({
            "id": id, "criado": 1000,
            "destinos": [{"codigo": id, "terminal": "t1", "nome": "CTO da loja", "tipo": "cto",
                "pastas": [LOJA], "created_ms": 5}],
            "mensagens": [{"n": 1, "texto": "Oi", "em": 1000,
                "envios": {&id: {"estado": "enviando", "motivo": null, "em": 1000}}}],
            "respostas": {}, "resumos": {}, "visto": 0.0, "concluido": null,
        });
        assert_eq!(na_tela(&caixa.para_a_tela(), &id), esperado);
        for (estado, nome) in [
            (EstadoEnvio::Enviado, "enviado"),
            (EstadoEnvio::Recusado, "recusado"),
            (EstadoEnvio::Incerto, "incerto"),
        ] {
            assert_eq!(json!(estado), nome);
        }
    }

    #[test]
    fn arquivo_danificado_vira_copia_e_avisa() {
        let pasta = Pasta::nova();
        fs::write(pasta.join("pedidos.json"), "{\"lista\": [").unwrap();
        let caixa = caixa(&pasta);
        let valor = caixa.para_a_tela();
        assert_eq!(valor["lista"], json!([]));
        let erro = valor["erro"].as_str().unwrap();
        assert!(erro.contains("danificado"), "{erro}");
        let copia = fs::read_to_string(pasta.join("pedidos.json.ruim")).unwrap();
        assert_eq!(copia, "{\"lista\": [");
        assert!(erro.contains("(pedidos.json.ruim)"), "{erro}");
        // Da segunda vez, a cópia é outra.
        fs::write(pasta.join("pedidos.json"), "[").unwrap();
        let mut caixa = self::caixa(&pasta);
        let valor = caixa.para_a_tela();
        let erro = valor["erro"].as_str().unwrap();
        assert!(erro.contains("(pedidos.json.ruim2)"), "{erro}");
        // Daqui em diante, grava.
        criar_em(&mut caixa, "Oi", vec![na_loja("t1")]);
        assert!(pasta.join("pedidos.json").exists());
    }

    #[test]
    fn arquivo_que_nao_da_para_ler_nao_e_sobrescrito() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("pedidos.json");
        fs::create_dir(&caminho).unwrap();
        let mut caixa = caixa(&pasta);
        assert!(caixa.para_a_tela()["erro"].is_string());
        fs::remove_dir(&caminho).unwrap();
        let fim = caixa.mudar(|p| p.criar("Oi", vec![na_loja("t1")], 1000));
        assert!(fim.unwrap_err().contains("pedidos.json"));
        assert!(!caminho.exists());
    }

    #[test]
    fn o_que_saia_quando_o_dux_fechou_fica_incerto() {
        let pasta = Pasta::nova();
        let mut antes = caixa(&pasta);
        let (id, saidas) = criar_em(&mut antes, "Oi", vec![na_loja("t1"), na_loja("t2")]);
        let outro = &saidas[1].codigo;
        antes.anotar(|p| {
            p.resultado(&id, 1, outro, fim(EstadoEnvio::Enviado));
        });
        drop(antes);

        let mut depois = caixa(&pasta);
        let envios = na_tela(&depois.para_a_tela(), &id)["mensagens"][0]["envios"].clone();
        assert_eq!(envios[&id]["estado"], "incerto");
        assert_eq!(
            envios[&id]["motivo"],
            "O Dux fechou antes de saber se chegou. Veja no terminal."
        );
        assert_eq!(envios[outro]["estado"], "enviado");
        let de_novo = depois.mudar(|p| p.tentar(&id, 1, &id, &vivo("t1"), 2000));
        assert!(de_novo.is_err());
    }

    #[test]
    fn ficam_os_200_mais_novos_e_os_abertos() {
        let mut pedidos = Pedidos::default();
        for i in 0..210 {
            let (id, _) = pedidos
                .criar(&format!("Pedido {i}"), vec![na_loja("t1")], 1000 + i)
                .unwrap();
            // O terceiro continua aberto.
            pedidos.concluir(&id, i != 2, 5000 + i).unwrap();
        }
        let ficam: Vec<_> = pedidos.lista.iter().map(|p| p.criado - 1000).collect();
        let esperados: Vec<_> = [2].into_iter().chain(10..210).collect();
        assert_eq!(ficam, esperados);
        // Concluído, ele ainda está lá para o "Desfazer".
        let id = pedidos.lista[0].id.clone();
        pedidos.concluir(&id, true, 9000).unwrap();
        pedidos.concluir(&id, false, 9000).unwrap();
        assert_eq!(pedidos.lista[0].concluido, None);
    }

    #[test]
    fn codigo_novo_nunca_repete() {
        let letras = |c: &str| c.len() == 4 && c.bytes().all(|b| LETRAS.contains(&b));
        assert!(LETRAS.iter().all(|l| !b"ilo01".contains(l)));
        let mut usados = BTreeSet::new();
        for _ in 0..2000 {
            let codigo = novo_codigo(&usados, ao_acaso);
            assert!(letras(&codigo), "{codigo}");
            assert!(usados.insert(codigo));
        }
        // O acaso repete um que já existe, e o seguinte serve.
        let mut sorteios = [0, 0, 31, 7].into_iter();
        let usados = BTreeSet::from(["aaaa".to_owned()]);
        let codigo = novo_codigo(&usados, || sorteios.next().unwrap());
        assert_eq!(codigo, "abaa");
        assert_eq!(sorteios.next(), Some(7));
    }

    #[test]
    fn dois_lideres_na_mesma_pasta_tem_codigos_diferentes() {
        let mut pedidos = Pedidos::default();
        let dois = vec![na_loja("t1"), na_loja("t2"), na_loja("t1")];
        let (id, saidas) = pedidos.criar("Oi", dois, 1000).unwrap();
        // O mesmo terminal duas vezes receberia o pedido duas vezes.
        let terminais: Vec<_> = saidas.iter().map(|s| s.terminal.as_str()).collect();
        assert_eq!(terminais, ["t1", "t2"]);
        assert_eq!(saidas[0].codigo, id);
        assert_ne!(saidas[0].codigo, saidas[1].codigo);
        for s in &saidas {
            assert!(s.texto.contains(&format!("[pedido {}-1,", s.codigo)));
        }
    }

    #[test]
    fn texto_limpo_e_rodape_exato() {
        let mut pedidos = Pedidos::default();
        let sujo = "  Ação:\r\n\u{1b}[31mjá\u{7}\u{0}\n\u{9b}fim\r";
        let (id, saidas) = pedidos.criar(sujo, vec![na_loja("t1")], 1000).unwrap();
        assert_eq!(
            saidas[0].texto,
            format!(
                "  Ação:\n[31mjá\nfim\n\n\n[pedido {id}-1, regras em ~/.config/dux/pedidos.md]"
            )
        );
        assert_eq!(
            pedidos.lista[0].mensagens[0].texto,
            "  Ação:\n[31mjá\nfim\n"
        );
        // A tabulação e o `\r` sozinho separam palavras.
        assert_eq!(limpar("a\tb\rc\r\nd").unwrap(), "a b\nc\nd");
        for vazio in ["", " \r\n\t", "\u{1b}"] {
            assert!(pedidos.criar(vazio, vec![na_loja("t1")], 1000).is_err());
            assert!(pedidos.falar(&id, vazio, &BTreeMap::new(), 1000).is_err());
        }
        assert!(pedidos.criar("Oi", vec![], 1000).is_err());
        assert_eq!(pedidos.lista.len(), 1);
    }

    #[test]
    fn comando_repetido_nao_manda_de_novo() {
        let mut pedidos = Pedidos::default();
        let id = com_um(&mut pedidos);
        let mut criar = |texto: &str, terminal: &str, em| {
            let (id, saidas) = pedidos.criar(texto, vec![na_loja(terminal)], em).unwrap();
            (id, saidas.len())
        };
        assert_eq!(criar("Oi", "t1", 1900), (id.clone(), 0));
        assert_eq!(criar("Oi, loja", "t1", 1900).1, 1);
        assert_eq!(criar("Oi", "t2", 1900).1, 1);
        assert_eq!(criar("Oi", "t1", 9000).1, 1);
        let vivos = BTreeMap::from([(id.clone(), vivo("t1"))]);
        for (em, saem) in [(9000, 1), (9100, 0), (12_000, 1)] {
            let saidas = pedidos.falar(&id, "E aí?", &vivos, em).unwrap();
            assert_eq!(saidas.len(), saem, "{em}");
        }
    }

    #[test]
    fn falar_de_novo_usa_os_mesmos_codigos() {
        let mut pedidos = Pedidos::default();
        let tres = vec![na_loja("t1"), na_loja("t2"), na_loja("t3")];
        let (id, saidas) = pedidos.criar("Oi", tres, 1000).unwrap();
        let [a, b, c] = [0, 1, 2].map(|i: usize| saidas[i].codigo.clone());
        pedidos.concluir(&id, true, 1500).unwrap();

        // O primeiro foi reaberto em outro terminal; o segundo fechou; o terceiro é o mesmo do primeiro.
        let vivos = BTreeMap::from([
            (a.clone(), vivo("t8")),
            (c.clone(), vivo("t8")),
            ("zzzz".into(), vivo("t9")),
        ]);
        let saidas = pedidos.falar(&id, "E a cor?", &vivos, 2000).unwrap();
        let [saida] = &saidas[..] else {
            panic!("{saidas:?}");
        };
        assert_eq!((&saida.codigo, saida.n), (&a, 2));
        assert_eq!((&*saida.terminal, saida.created_ms), ("t8", Some(9)));
        let rodape = format!("E a cor?\n\n[pedido {a}-2, regras em ~/.config/dux/pedidos.md]");
        assert_eq!(saida.texto, rodape);
        let p = &pedidos.lista[0];
        assert_eq!(p.destinos[0].terminal, "t8");
        assert_eq!(p.destinos[1].terminal, "t2");
        assert_eq!(p.mensagens[1].envios.keys().collect::<Vec<_>>(), [&a]);
        assert_eq!(p.concluido, None, "voltou a ficar aberto");

        let so_fechados = BTreeMap::from([("zzzz".into(), vivo("t9"))]);
        assert!(pedidos.falar(&id, "Oi?", &so_fechados, 9000).is_err());
        assert!(pedidos.falar("nada", "Oi?", &vivos, 9000).is_err());
        assert_eq!(pedidos.lista[0].mensagens.len(), 2);
        assert_eq!(pedidos.lista[0].destinos[1].codigo, b);
    }

    #[test]
    fn so_se_tenta_de_novo_o_que_foi_recusado() {
        let mut pedidos = Pedidos::default();
        let id = com_um(&mut pedidos);
        let mut tentar = |estado: Option<EstadoEnvio>| {
            if let Some(estado) = estado {
                pedidos.resultado(&id, 1, &id, fim(estado));
            }
            pedidos.tentar(&id, 1, &id, &vivo("t8"), 2000)
        };
        for estado in [None, Some(EstadoEnvio::Enviado), Some(EstadoEnvio::Incerto)] {
            assert!(tentar(estado).is_err(), "{estado:?}");
        }
        let saidas = tentar(Some(EstadoEnvio::Recusado)).unwrap();
        assert_eq!(saidas.len(), 1);
        assert_eq!((&*saidas[0].terminal, saidas[0].n), ("t8", 1));
        assert!(saidas[0].texto.starts_with("Oi\n\n[pedido "));
        // O segundo clique acha a mensagem saindo.
        assert!(tentar(None).is_err());
        assert!(pedidos.tentar(&id, 2, &id, &vivo("t8"), 2000).is_err());
        assert!(pedidos.tentar(&id, 1, "zzzz", &vivo("t8"), 2000).is_err());
        assert_eq!(pedidos.lista[0].destinos[0].terminal, "t8");
    }

    /// A fechou, e o líder vivo da pasta dele é o B: o "Tentar de novo" do A aponta para o terminal do B.
    #[test]
    fn tentar_nao_repete_no_lider_que_ja_recebeu() {
        for (do_b, repete) in [
            (EstadoEnvio::Enviado, true),
            (EstadoEnvio::Incerto, true),
            (EstadoEnvio::Enviando, true),
            (EstadoEnvio::Recusado, false),
        ] {
            let mut pedidos = Pedidos::default();
            let dois = vec![na_loja("t1"), na_loja("t2")];
            let (id, saidas) = pedidos.criar("Oi", dois, 1000).unwrap();
            pedidos.resultado(&id, 1, &saidas[0].codigo, fim(EstadoEnvio::Recusado));
            pedidos.resultado(&id, 1, &saidas[1].codigo, fim(do_b));
            let antes = pedidos.clone();
            let tentou = pedidos.tentar(&id, 1, &saidas[0].codigo, &o_do_pedido("t2"), 2000);
            assert_eq!(tentou.is_err(), repete, "{do_b:?}");
            if repete {
                assert_eq!(tentou.unwrap_err(), "Este líder já recebeu esta mensagem.");
                assert_eq!(pedidos, antes);
            }
        }
    }

    /// O Herdr reiniciou: o endereço do B agora é de outro terminal, que não recebeu nada.
    #[test]
    fn o_endereco_de_antes_pode_ser_de_outro_terminal() {
        let sem_hora = |terminal: &str| Vivo {
            created_ms: None,
            ..vivo(terminal)
        };
        for (do_b, de_agora, vai) in [
            (Some(5), vivo("t2"), true),
            (Some(5), o_do_pedido("t2"), false),
            // Sem a hora de um dos dois, pode ser o mesmo.
            (Some(5), sem_hora("t2"), false),
            (None, vivo("t2"), false),
            (None, sem_hora("t2"), false),
        ] {
            let mut pedidos = Pedidos::default();
            let mut dois = vec![na_loja("t1"), na_loja("t2")];
            dois[1].created_ms = do_b;
            let (id, saidas) = pedidos.criar("Oi", dois, 1000).unwrap();
            let [a, b] = [0, 1].map(|i: usize| saidas[i].codigo.clone());
            pedidos.resultado(&id, 1, &a, fim(EstadoEnvio::Recusado));
            pedidos.resultado(&id, 1, &b, fim(EstadoEnvio::Enviado));
            let tentou = pedidos.clone().tentar(&id, 1, &a, &de_agora, 2000);
            assert_eq!(tentou.is_ok(), vai, "{do_b:?} {de_agora:?}");
            // Ao falar, o B só tem a preferência se ainda é o terminal dele.
            let vivos = [&a, &b].map(|c| (c.clone(), de_agora.clone()));
            let foram = pedidos.falar(&id, "E aí?", &vivos.into(), 9000).unwrap();
            assert_eq!(foram.len(), 1);
            assert_eq!(foram[0].codigo == a, vai, "{do_b:?} {de_agora:?}");
        }
    }

    /// Os dois recusaram, só um foi reaberto, e a pessoa clica nos dois botões.
    #[test]
    fn dois_recusados_no_mesmo_lider_mandam_um() {
        let mut pedidos = Pedidos::default();
        let dois = vec![na_loja("t1"), na_loja("t2")];
        let (id, saidas) = pedidos.criar("Oi", dois, 1000).unwrap();
        let [a, b] = [0, 1].map(|i: usize| saidas[i].codigo.clone());
        for codigo in [&a, &b] {
            pedidos.resultado(&id, 1, codigo, fim(EstadoEnvio::Recusado));
        }
        let tentar = |p: &mut Pedidos, codigo: &str| p.tentar(&id, 1, codigo, &vivo("t9"), 2000);
        assert_eq!(tentar(&mut pedidos, &a).unwrap().len(), 1);
        assert!(tentar(&mut pedidos, &b).is_err());
        // Se o primeiro também não chegou, o segundo pode ir.
        pedidos.resultado(&id, 1, &a, fim(EstadoEnvio::Recusado));
        assert_eq!(tentar(&mut pedidos, &b).unwrap().len(), 1);
    }

    #[test]
    fn falar_prefere_quem_ja_esta_no_terminal() {
        let mut pedidos = Pedidos::default();
        let dois = vec![na_loja("t1"), na_loja("t2")];
        let (id, saidas) = pedidos.criar("Oi", dois, 1000).unwrap();
        let vivos = saidas.iter().map(|s| (s.codigo.clone(), o_do_pedido("t2")));
        let foram = pedidos.falar(&id, "E aí?", &vivos.collect(), 9000).unwrap();
        let foram: Vec<_> = foram.iter().map(|s| (&s.codigo, &*s.terminal)).collect();
        assert_eq!(foram, [(&saidas[1].codigo, "t2")]);
        assert_eq!(pedidos.lista[0].destinos[0].terminal, "t1");
    }

    #[test]
    fn visto_nunca_volta() {
        let mut pedidos = Pedidos::default();
        let id = com_um(&mut pedidos);
        for (ate, fica) in [(7.5, 7.5), (3.0, 7.5), (f64::INFINITY, 7.5), (8.25, 8.25)] {
            pedidos.ver(&id, ate).unwrap();
            assert_eq!(pedidos.lista[0].visto, fica);
        }
        assert!(pedidos.ver("nada", 9.0).is_err());
    }

    #[test]
    fn sem_gravar_nada_muda() {
        let pasta = Pasta::nova();
        let mut caixa = caixa(&pasta.join("dux"));
        // Um arquivo no lugar da pasta `dux`.
        fs::write(pasta.join("dux"), "").unwrap();
        let fim = caixa.mudar(|p| p.criar("Oi", vec![na_loja("t1")], 1000));
        assert!(fim.unwrap_err().contains("salvar"));
        assert_eq!(caixa.para_a_tela()["lista"], json!([]));
        assert!(caixa.escrever_regras().unwrap_err().contains("regras"));
    }

    /// O líder já recebeu: a memória não pode dizer outra coisa, e o disco alcança depois.
    #[test]
    fn um_resultado_vale_mesmo_sem_gravar() {
        let pasta = Pasta::nova();
        let dux = pasta.join("dux");
        let mut caixa = caixa(&dux);
        let (id, _) = criar_em(&mut caixa, "Oi", vec![na_loja("t1")]);
        fs::remove_dir_all(&dux).unwrap();
        fs::write(&dux, "").unwrap();
        let erro = |c: &Dentro| c.para_a_tela()["erro"].clone();
        assert!(caixa.anotar(|p| p.resultado(&id, 1, &id, fim(EstadoEnvio::Enviado))));
        assert!(erro(&caixa).as_str().unwrap().contains("salvar"));
        let envio = |c: &Dentro| {
            na_tela(&c.para_a_tela(), &id)["mensagens"][0]["envios"][&id]["estado"].clone()
        };
        assert_eq!(envio(&caixa), "enviado");
        // O mesmo erro não se repete na tela.
        assert!(!caixa.anotar(|_| {}));
        fs::remove_file(&dux).unwrap();
        assert!(caixa.anotar(|_| {}));
        assert_eq!(erro(&caixa), Value::Null);
        assert!(!caixa.anotar(|_| {}));
        assert_eq!(envio(&self::caixa(&dux)), "enviado");
    }

    #[test]
    fn regras_so_mudam_se_forem_outras() {
        let pasta = Pasta::nova();
        let caixa = caixa(&pasta);
        let regras = pasta.join("regras/pedidos.md");
        caixa.escrever_regras().unwrap();
        assert_eq!(fs::read_to_string(&regras).unwrap(), REGRAS);
        let velha = SystemTime::UNIX_EPOCH + Duration::from_secs(1000);
        let datar = || {
            let arquivo = File::options().write(true).open(&regras).unwrap();
            arquivo.set_modified(velha).unwrap();
        };
        let hora = || fs::metadata(&regras).unwrap().modified().unwrap();
        datar();
        caixa.escrever_regras().unwrap();
        assert_eq!(hora(), velha, "gravou de novo o mesmo");
        fs::write(&regras, "outra").unwrap();
        datar();
        caixa.escrever_regras().unwrap();
        assert_eq!(fs::read_to_string(&regras).unwrap(), REGRAS);
        assert!(caminho_das_regras().ends_with(".config/dux/pedidos.md"));
    }

    #[test]
    fn segue_os_abertos_e_20_concluidos() {
        let mut pedidos = Pedidos::default();
        for i in 0..30 {
            let (id, _) = pedidos
                .criar(&format!("Pedido {i}"), vec![na_loja("t1")], i)
                .unwrap();
            // Os 5 primeiros abertos; os outros, concluídos do último ao primeiro.
            pedidos.concluir(&id, i >= 5, 1000 - i).unwrap();
        }
        let seguidos: Vec<_> = pedidos.seguidos().map(|p| p.criado).collect();
        assert_eq!(seguidos, (0..25).collect::<Vec<_>>());
        let codigos: Vec<_> = pedidos.lista[..25].iter().map(|p| p.id.clone()).collect();
        assert_eq!(pedidos.codigos(), codigos);
        assert_eq!(pedidos.a_procurar()[LOJA].len(), 25);
    }

    /// Uma caixa com um pedido para um líder dessa pasta, o código dele e onde ele grava.
    fn com_projeto(pasta: &Path) -> (Dentro, String, PathBuf) {
        let mut caixa = caixa(pasta);
        let loja = pasta.join("Padaria Ção");
        let respostas = loja.join(".herdr").join("pedidos");
        fs::create_dir_all(&respostas).unwrap();
        let (id, _) = criar_em(&mut caixa, "Oi", vec![lider("t1", &loja)]);
        (caixa, id, respostas)
    }

    fn gravar(arquivo: &Path, bytes: &[u8], em: f64) {
        fs::write(arquivo, bytes).unwrap();
        let hora = UNIX_EPOCH + Duration::from_secs_f64(em);
        let arquivo = File::options().write(true).open(arquivo).unwrap();
        arquivo.set_modified(hora).unwrap();
    }

    /// Lê do disco e anota. Devolve quantas vezes publicou.
    fn ler_e_anotar(caixa: &mut Dentro, runs: &Value) -> usize {
        let lidas = ler_respostas(&caixa.pedidos.a_procurar());
        let mudou = caixa.anotar(|p| {
            p.anotar_respostas(lidas);
            p.anotar_resumos(runs);
        });
        usize::from(mudou)
    }

    #[test]
    fn a_resposta_do_lider_entra_no_pedido() {
        let pasta = Pasta::nova();
        let (mut caixa, id, respostas) = com_projeto(&pasta);
        assert_eq!(ler_e_anotar(&mut caixa, &Value::Null), 0);
        let arquivo = respostas.join(format!("{id}-1.md"));
        let gravar = |texto: &str, em: f64| gravar(&arquivo, texto.as_bytes(), em);
        gravar("São 3 páginas.", 1_766_000_000.25);
        // Um código que ninguém conhece, uma mensagem que não existe e outro nome.
        for nome in ["zzzz-1.md".into(), format!("{id}-2.md"), format!("{id}.md")] {
            fs::write(respostas.join(nome), "de outro").unwrap();
        }
        let marca = format!("{id}-1");
        let loja = pasta.join("Padaria Ção");
        let copia =
            |texto: &str, em: f64| json!({&marca: {"texto": texto, "pasta": *loja, "em": em}});
        assert_eq!(ler_e_anotar(&mut caixa, &Value::Null), 1);
        let lida = copia("São 3 páginas.", 1_766_000_000.25);
        assert_eq!(na_tela(&caixa.para_a_tela(), &id)["respostas"], lida);

        // Sem mudança, nada é gravado nem publicado.
        let json = pasta.join("pedidos.json");
        fs::remove_file(&json).unwrap();
        assert_eq!(ler_e_anotar(&mut caixa, &Value::Null), 0);
        assert!(!json.exists());

        gravar("São 4.", 1_766_000_001.5);
        assert_eq!(ler_e_anotar(&mut caixa, &Value::Null), 1);
        let nova = copia("São 4.", 1_766_000_001.5);
        assert_eq!(na_tela(&caixa.para_a_tela(), &id)["respostas"], nova);
        // Pela metade ou apagado, fica a cópia.
        gravar("", 1_766_000_002.0);
        assert_eq!(ler_e_anotar(&mut caixa, &Value::Null), 0);
        fs::remove_dir_all(pasta.join("Padaria Ção")).unwrap();
        assert_eq!(ler_e_anotar(&mut caixa, &Value::Null), 0);
        assert_eq!(na_tela(&caixa.para_a_tela(), &id)["respostas"], nova);
        assert_eq!(
            na_tela(&teste::caixa(&pasta).para_a_tela(), &id)["respostas"],
            nova
        );
    }

    #[test]
    fn resposta_grande_demais_diz_isso() {
        let pasta = Pasta::nova();
        let (mut caixa, id, respostas) = com_projeto(&pasta);
        let arquivo = respostas.join(format!("{id}-1.md"));
        let mut ler = |bytes: &[u8], em: f64| {
            gravar(&arquivo, bytes, em);
            ler_e_anotar(&mut caixa, &Value::Null);
            let pedido = na_tela(&caixa.para_a_tela(), &id);
            let lida = &pedido["respostas"][format!("{id}-1")]["texto"];
            lida.as_str().unwrap().to_owned()
        };
        assert_eq!(ler(&[b'a'; 256 * 1024], 1.0).len(), 256 * 1024);
        assert!(ler(&[b'a'; 256 * 1024 + 1], 2.0).contains("256 KiB"));
        assert_eq!(ler(b"a\xffb", 3.0), "a\u{fffd}b");
    }

    /// A mesma hora é o mesmo arquivo: não se lê de novo.
    #[test]
    fn resposta_com_a_mesma_hora_nao_e_relida() {
        let pasta = Pasta::nova();
        let (mut caixa, id, respostas) = com_projeto(&pasta);
        let arquivo = respostas.join(format!("{id}-1.md"));
        gravar(&arquivo, b"Sim.", 1_766_000_000.25);
        assert_eq!(ler_e_anotar(&mut caixa, &Value::Null), 1);
        assert!(ler_respostas(&caixa.pedidos.a_procurar()).is_empty());
        // Também depois de o Dux ser aberto de novo.
        let aberta = self::caixa(&pasta);
        assert!(ler_respostas(&aberta.pedidos.a_procurar()).is_empty());
    }

    #[test]
    fn a_resposta_mais_nova_vale_mesmo_se_a_pasta_dela_sumiu() {
        let pasta = Pasta::nova();
        let mut caixa = caixa(&pasta);
        let [loja, frente] = ["loja", "loja/frente"].map(|p| pasta.join(p));
        let mut destino = lider("t1", &loja);
        destino.pastas.push(frente.to_str().unwrap().into());
        let (id, _) = criar_em(&mut caixa, "Oi", vec![destino]);
        let escrever = |pasta: &Path, texto: &str, em: f64| {
            let respostas = pasta.join(".herdr").join("pedidos");
            fs::create_dir_all(&respostas).unwrap();
            gravar(&respostas.join(format!("{id}-1.md")), texto.as_bytes(), em);
        };
        let mut ler = || {
            ler_e_anotar(&mut caixa, &Value::Null);
            let pedido = na_tela(&caixa.para_a_tela(), &id);
            pedido["respostas"][format!("{id}-1")]["texto"].clone()
        };
        escrever(&loja, "velha", 1000.0);
        escrever(&frente, "nova", 2000.0);
        assert_eq!(ler(), "nova");
        fs::remove_dir_all(&frente).unwrap();
        assert_eq!(ler(), "nova");
        // O mesmo arquivo gravado por cima vale, até com uma hora mais velha.
        escrever(&frente, "corrigida", 1500.0);
        assert_eq!(ler(), "corrigida");
        escrever(&loja, "a última", 3000.0);
        assert_eq!(ler(), "a última");
    }

    #[cfg(windows)]
    #[test]
    fn resposta_nao_segue_juncao_para_fora() {
        let ligar = |de: &Path, para: &Path| {
            let mut mklink = std::process::Command::new("cmd");
            let mklink = mklink.args(["/c", "mklink", "/J"]).args([de, para]);
            assert!(mklink.output().unwrap().status.success());
        };
        for nivel in ["pedidos", ".herdr"] {
            let pasta = Pasta::nova();
            let (mut caixa, id, respostas) = com_projeto(&pasta);
            let fora = pasta.join("fora");
            fs::create_dir_all(fora.join("pedidos")).unwrap();
            for onde in [fora.clone(), fora.join("pedidos")] {
                fs::write(onde.join(format!("{id}-1.md")), "segredo").unwrap();
            }
            let trocada = match nivel {
                "pedidos" => respostas.clone(),
                _ => respostas.parent().unwrap().to_owned(),
            };
            fs::remove_dir_all(&trocada).unwrap();
            ligar(&trocada, &fora);
            assert!(respostas.join(format!("{id}-1.md")).exists());
            assert_eq!(ler_e_anotar(&mut caixa, &Value::Null), 0, "{nivel}");
        }
    }

    #[test]
    fn arquivar_a_tarefa_nao_deixa_dois_resumos() {
        let mut pedidos = Pedidos::default();
        let id = com_um(&mut pedidos);
        let run = |dir: &str| {
            json!({"run": "vitrine", "dir": dir, "pedidos": [id],
                "resumo": {"arquivo": "r", "texto": "Pronto.", "em": 1.5}})
        };
        let mut ficam = |runs: Value| {
            pedidos.anotar_resumos(&runs);
            let resumos = pedidos.lista[0].resumos.keys();
            resumos.cloned().collect::<Vec<_>>()
        };
        let aberta = "C:\\Loja\\.herdr\\runs\\vitrine";
        let arquivada = "c:/loja/.herdr/runs/_arquivo/Vitrine";
        assert_eq!(ficam(json!([run(aberta)])), [aberta]);
        assert_eq!(ficam(json!([run(arquivada)])), [arquivada]);
        assert_eq!(ficam(json!([run(aberta)])), [aberta]);
        // Uma tarefa nova com o nome da arquivada: são duas de verdade.
        let duas = ficam(json!([run(aberta), run(arquivada)]));
        assert_eq!(duas, [aberta, arquivada]);
        // Outra tarefa, e uma pasta que só tem o mesmo nome.
        for outra in [
            "C:/loja/.herdr/runs/caixa",
            "C:/_arquivo/loja/.herdr/runs/vitrine",
        ] {
            assert!(ficam(json!([run(outra)])).contains(&aberta.to_owned()));
        }
    }

    /// O disco e as esperas dele não podem parar uma thread do Tokio.
    #[tokio::test]
    async fn a_caixa_nao_prende_o_tokio() {
        let pasta = Pasta::nova();
        let caixa = teste::caixa(&pasta);
        let (soltar, preso) = std::sync::mpsc::channel::<()>();
        let esperar = move |_: &mut Pedidos| {
            let solto = preso.recv_timeout(Duration::from_secs(5));
            assert!(solto.is_ok(), "o teste, na mesma thread, não andou");
        };
        tokio::join!(caixa.anotar(|_| {}, esperar), async {
            soltar.send(()).unwrap()
        });
    }

    #[test]
    fn o_resumo_da_tarefa_entra_no_pedido() {
        let pasta = Pasta::nova();
        let (mut caixa, id, _) = com_projeto(&pasta);
        let run = |dir: &str, pedidos: Value, texto: &str| {
            json!({"run": "vitrine", "dir": dir, "sigla": "vitrine-R01-251217", "objetivo": "Trocar a vitrine", "pedidos": pedidos,
                "resumo": {"arquivo": "r", "texto": texto, "em": 1766000000.5}})
        };
        let runs = json!([
            run("C:/r/vitrine", json!(["zzzz", id]), "Pronto."),
            run("C:/r/outra", json!(["zzzz"]), "De outro."),
            // Ainda sem resumo, de um herdr-runs antigo, e estranhos.
            {"run": "a", "dir": "C:/r/a", "pedidos": [id], "resumo": null},
            {"run": "b", "dir": "C:/r/b"},
            {"pedidos": [id], "resumo": {"texto": "x", "em": 1.0}},
            7,
        ]);
        assert_eq!(ler_e_anotar(&mut caixa, &runs), 1);
        let esperado = json!({"C:/r/vitrine": {"codigo": id, "titulo": "vitrine-R01-251217",
            "texto": "Pronto.", "em": 1766000000.5}});
        assert_eq!(na_tela(&caixa.para_a_tela(), &id)["resumos"], esperado);
        assert_eq!(ler_e_anotar(&mut caixa, &runs), 0);
        // A worktree foi apagada.
        assert_eq!(ler_e_anotar(&mut caixa, &json!([])), 0);
        assert_eq!(na_tela(&caixa.para_a_tela(), &id)["resumos"], esperado);
    }
}
