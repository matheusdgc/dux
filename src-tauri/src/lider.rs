//! Abrir o líder de um projeto. Onde ele fica, o nome e a primeira mensagem vêm da tela, pelas regras de `painel.ts`;
//! aqui se confere tudo de novo e se garante um só por frente em cada pasta.

use std::fs::{self, File};
use std::io::{self, ErrorKind, Read};
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::watch;
use tokio::time::timeout;

use crate::dados::papeis::{LIMITE, Leituras, campo, existe, ler_comeco};
use crate::dados::projetos::{aberto, norm, projeto_de, tipo_do_lider, tipo_pelo_nome};
use crate::hc::conexao::ErroHc;
use crate::hc::ligacao::{Ligacao, PRAZO};
use crate::hc::terminais::Terminal;
use crate::motores::{Motor, dito, ninguem_no_herdr};

const LIMITE_TIME: u64 = 64 * 1024;
/// Quanto o terminal novo tem para chegar à lista, por onde o clique seguinte sabe dele.
const CHEGAR: Duration = Duration::from_secs(10);
/// O Windows não passa de 32.767 caracteres na linha de comando, contados em UTF-16.
const LIMITE_COMANDO: usize = 30_000;

const SEM_PASTA: &str = "Não achei esta pasta.";
const INVALIDO: &str = "Pedido inválido.";
const COMPRIDA: &str = "A primeira tarefa é comprida demais. Escreva um resumo e mande o resto depois que o líder abrir.";
const SEM_PASTA_DO_HERDR: &str = "Os modelos de líder vêm da pasta de dados do Herdr, e ela não existe neste computador. Instale o Dux Herdr.";
const SEM_MODELO: &str = "Falta o modelo de terminal do líder. Atualize o Dux Herdr.";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Equipe {
    pub pasta: String,
    pub existe: bool,
    /// O texto do `.herdr/team.md`.
    pub time: Option<String>,
    /// Por que não deu para lê-lo.
    pub erro: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NovoLider {
    /// Uma das conhecidas.
    pub pasta: String,
    /// O nome da subpasta, se a pasta já é de outra frente.
    pub sub: Option<String>,
    /// "cto", "cmo" ou "lider".
    pub tipo: String,
    /// O nome da frente, num "lider".
    pub frente: String,
    /// `<tipo>-<projeto>`, ou só o tipo.
    pub nome: String,
    /// A primeira.
    pub mensagem: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LiderAberto {
    /// O endereço.
    pub terminal: String,
    pub nome: String,
    pub created_ms: Option<u64>,
    /// Já havia um daquela frente ali: é ele, e nada foi aberto.
    pub ja_aberto: bool,
}

/// Se a pasta existe, o texto do time dela, e por que não deu para lê-lo.
type Projeto = (bool, Option<String>, Option<String>);

static PROJETOS: Leituras<Projeto> = Leituras::novas();

/// Os projetos, na ordem dada. Um disco que não responde conta como pasta que não existe.
pub async fn equipes(projetos: Vec<String>) -> Vec<Equipe> {
    equipes_com(projetos, ler_projeto).await
}

async fn equipes_com(
    projetos: Vec<String>,
    ler: impl Fn(&Path) -> Projeto + Clone + Send + 'static,
) -> Vec<Equipe> {
    let leituras = projetos.into_iter().map(|pasta| {
        let leitura = PROJETOS.comecar(&pasta, ler.clone());
        (pasta, leitura)
    });
    let leituras: Vec<_> = leituras.collect();
    let mut equipes = Vec::new();
    for (pasta, leitura) in leituras {
        let (existe, time, erro) = leitura.await.unwrap_or_default();
        equipes.push(Equipe {
            pasta,
            existe,
            time,
            erro,
        });
    }
    equipes
}

fn ler_projeto(pasta: &Path) -> Projeto {
    if !existe(pasta) {
        return (false, None, None);
    }
    let ler = || -> io::Result<String> {
        let mut bytes = Vec::new();
        let time = File::open(pasta.join(".herdr/team.md"))?;
        time.take(LIMITE_TIME).read_to_end(&mut bytes)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    };
    match ler() {
        Ok(time) => (true, Some(time), None),
        Err(e) if e.kind() == ErrorKind::NotFound => (true, None, None),
        Err(e) => (true, None, Some(e.to_string())),
    }
}

/// Os motores em que o líder pedido pode já estar.
pub struct Motores<'a> {
    pub herdr: &'a Ligacao,
    /// Só se ele está em uso.
    pub dux: Option<&'a Ligacao>,
    /// Onde abrir um novo. `Dux` só com o `dux`.
    pub novo: Motor,
}

impl Motores<'_> {
    /// Os terminais de agora, dos dois. Sem saber de um deles, dá erro: o líder pode estar lá. Com a chave ligada, um
    /// Herdr que não está instalado não tem ninguém, a não ser que a última `lista` diga o contrário.
    async fn terminais(
        &self,
        lista: &watch::Receiver<Vec<Terminal>>,
    ) -> Result<Vec<Terminal>, String> {
        let do_dux = async {
            match self.dux {
                Some(dux) => dux.nucleo.terminais().await,
                None => Ok(Vec::new()),
            }
        };
        let (herdr, dux) = tokio::join!(self.herdr.nucleo.terminais(), do_dux);
        let mut todos = match herdr {
            Err(ErroHc::NaoEncontrado)
                if self.novo == Motor::Dux && ninguem_no_herdr(&lista.borrow()) =>
            {
                Vec::new()
            }
            herdr => herdr.map_err(|e| e.to_string())?,
        };
        todos.extend(dux.map_err(|e| dito(Motor::Dux, e.to_string()))?);
        Ok(todos)
    }

    fn onde_abrir(&self) -> &Ligacao {
        self.dux
            .filter(|_| self.novo == Motor::Dux)
            .unwrap_or(self.herdr)
    }
}

/// Abre o líder, ou devolve o que já está aberto. Uma chamada por vez: quem chama garante. Só volta com o terminal
/// novo na `lista`, ou depois de esperar por ele. `pode` recusa sem a conexão ou com os líderes voltando.
pub async fn abrir(
    motores: Motores<'_>,
    pode: impl Fn() -> Result<(), String>,
    mut lista: watch::Receiver<Vec<Terminal>>,
    conhecidos: &[String],
    core: &Path,
    pedido: NovoLider,
) -> Result<LiderAberto, String> {
    pode()?;
    // Escrita como na lista do Dux: é dela que sai o `dir` das tarefas.
    let mut conhecidos = conhecidos.iter();
    let projeto = conhecidos.find(|p| norm(p) == norm(&pedido.pasta));
    let projeto = projeto.ok_or(SEM_PASTA)?;
    let (existe, _, erro) = PROJETOS
        .comecar(projeto, ler_projeto)
        .await
        .unwrap_or_default();
    if !existe {
        return Err(SEM_PASTA.into());
    }
    if let Some(erro) = erro {
        return Err(format!("Não consegui ler o time deste projeto: {erro}"));
    }
    let NovoLider {
        sub, tipo, nome, ..
    } = &pedido;
    let frente = pedido.frente.trim();
    // Só o tipo é o que sobra de um projeto de nome comprido.
    let resto = nome.strip_prefix(tipo);
    let nome_valido = simples(nome) && resto.is_some_and(|r| r.is_empty() || r.starts_with('-'));
    if !["cto", "cmo", "lider"].contains(&&**tipo)
        || (tipo == "lider" && frente.is_empty())
        || !nome_valido
        || !sub.as_deref().is_none_or(simples)
    {
        return Err(INVALIDO.into());
    }

    let destino = match sub {
        Some(sub) => format!("{}/{sub}", projeto.trim_end_matches(['/', '\\'])),
        None => projeto.clone(),
    };
    let ja_aberto = |lista: &[Terminal]| {
        let t = lista.iter().find(|t| e_este(t, &destino, tipo, frente))?;
        Some(LiderAberto {
            terminal: t.address.clone(),
            nome: t.name.clone().unwrap_or_default(),
            created_ms: t.created_ms,
            ja_aberto: true,
        })
    };
    if let Some(lider) = ja_aberto(&lista.borrow()) {
        return Ok(lider);
    }

    let preparar = {
        let (sub, destino) = (sub.clone(), destino.clone());
        let core = core.to_owned();
        let modelo = core.join(format!("templates/{tipo}.md"));
        move || {
            if !core.is_dir() {
                return Err(SEM_PASTA_DO_HERDR.to_owned());
            }
            if let Some(sub) = sub {
                criar(Path::new(&destino))
                    .map_err(|e| format!("Não deu para criar a pasta {sub}: {e}."))?;
            }
            let modelo = ler_comeco(&modelo).unwrap_or_default();
            let comando = campo(&modelo, "command").map(str::to_owned);
            comando.ok_or_else(|| SEM_MODELO.to_owned())
        }
    };
    let preparado = tauri::async_runtime::spawn_blocking(preparar);
    let comando = match timeout(LIMITE, preparado).await {
        Ok(Ok(comando)) => comando?,
        _ => return Err("O disco desta pasta não respondeu.".into()),
    };

    let espaco = espaco(motores.herdr, projeto).await;
    // O disco e os espaços demoram: nesse meio-tempo o núcleo pode ter reiniciado, ou o painel do Herdr, aberto o
    // mesmo líder.
    let agora = motores.terminais(&lista).await;
    pode()?;
    let agora = agora?;
    if let Some(lider) = ja_aberto(&agora) {
        return Ok(lider);
    }
    let nome = primeiro_livre(nome, &agora);
    let mut rotulos = vec![format!("herdr.project={destino}")];
    if let Some(espaco) = espaco {
        rotulos.push(format!("herdr.space={espaco}"));
    }
    if tipo == "lider" {
        rotulos.push(format!("herdr.frente={frente}"));
    }
    // Sem o `--keep`, ele não voltaria depois de desligar o PC.
    let mut args = vec!["--no-parent", "--keep", "--name", &nome, "--cwd", &destino];
    args.extend(rotulos.iter().flat_map(|r| ["--label", r]));
    // A mensagem vai como argumento: digitada, ela se perderia na pergunta de confiança de uma pasta nova.
    let comando = format!("{comando} \"$1\"");
    args.extend(["sh", "-c", &comando, "claude", &pedido.mensagem]);
    if args.iter().map(|a| a.encode_utf16().count()).sum::<usize>() > LIMITE_COMANDO {
        return Err(COMPRIDA.into());
    }
    let nucleo = &motores.onde_abrir().nucleo;
    let registro = nucleo.abrir(&args).await;
    let registro = registro.map_err(|e| dito(motores.novo, e))?;

    let terminal = registro["address"].as_str().unwrap_or_default().to_owned();
    let nasceu = |l: &[Terminal]| l.iter().find(|t| t.address == terminal)?.created_ms;
    _ = timeout(CHEGAR, lista.wait_for(|l| nasceu(l).is_some())).await;
    // O `hc run` não diz a hora em que o terminal nasceu, e sem ela o bloco não acha o agente.
    let mut created_ms = nasceu(&lista.borrow());
    if created_ms.is_none() {
        let agora = nucleo.terminais().await.ok();
        created_ms = agora.and_then(|l| nasceu(&l));
    }
    Ok(LiderAberto {
        terminal,
        nome,
        created_ms,
        ja_aberto: false,
    })
}

/// `^[a-z0-9-]+$`
fn simples(nome: &str) -> bool {
    let letra = |b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-');
    !nome.is_empty() && nome.bytes().all(letra)
}

/// Se este é o líder vivo desta frente nesta pasta, como o `leaderTarget` de `painel.ts`: um sem o nome da frente serve
/// para qualquer uma.
fn e_este(t: &Terminal, pasta: &str, tipo: &str, frente: &str) -> bool {
    let dele = t.labels.get("herdr.frente").filter(|f| !f.is_empty());
    aberto(t)
        && tipo_do_lider(t) == Some(tipo)
        && norm(projeto_de(t)) == norm(pasta)
        && (tipo != "lider" || dele.is_none_or(|f| f.to_lowercase() == frente.to_lowercase()))
}

/// `nome`, `nome-2`... Pula também o que seria lido como o de um papel: ninguém veria ali um líder, e o clique
/// seguinte abriria outro.
fn primeiro_livre(nome: &str, lista: &[Terminal]) -> String {
    let nomes = (2..).map(|n| format!("{nome}-{n}"));
    let livre = |n: &String| {
        tipo_pelo_nome(n).is_some()
            && lista
                .iter()
                .all(|t| !aberto(t) || t.name.as_ref() != Some(n))
    };
    let mut nomes = [nome.to_owned()].into_iter().chain(nomes);
    nomes.find(livre).unwrap()
}

fn criar(pasta: &Path) -> io::Result<()> {
    match fs::create_dir(pasta) {
        Err(e) if e.kind() == ErrorKind::AlreadyExists && pasta.is_dir() => Ok(()),
        fim => fim,
    }
}

/// O espaço do Herdr com esta pasta, onde o líder vira uma aba. Sem ele, o líder só não tem aba lá.
async fn espaco(ligacao: &Ligacao, pasta: &str) -> Option<String> {
    let nome = json!({"name": "herdr-app"});
    let doc = ligacao.chamar("doc.get", nome, PRAZO).await.ok()?;
    let mut espacos = doc["value"]["spaces"].as_array()?.iter();
    let dela = espacos.find(|e| {
        // Com `machine`, a pasta é de outro computador.
        let daqui = e["machine"].as_str().is_none_or(str::is_empty);
        daqui && norm(e["folder"].as_str().unwrap_or_default()) == norm(pasta)
    });
    dela?["id"].as_str().map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use serde_json::Value;
    use tokio::time::Instant;

    use super::*;
    use crate::comandos::Guarda;
    use crate::dados::estado::EstadoDux;
    use crate::dados::projetos::acrescentar;
    use crate::dados::teste::{Pasta, bash, gravar};
    use crate::hc::ligacao::teste::{falso, registro};
    use crate::motores::MotorDux;
    use crate::motores::teste::{motor, rodando_em};
    use crate::painel::Painel;
    use crate::painel::tests::{ate, ate_sossegar, com_motor, no_dux};
    use crate::volta::teste::mandar;

    /// O Dux inteiro com o hc falso, já conectado, com os três modelos de terminal e a pasta `loja` conhecida.
    /// `campos` vai por cima do roteiro, e `terminais` são os que já estavam abertos.
    async fn com_loja(
        pasta: &Path,
        campos: Value,
        terminais: Value,
        passos: impl AsyncFn(&Painel, &Guarda, &str),
    ) {
        com_loja_e(pasta, motor(pasta, None), campos, terminais, passos).await;
    }

    /// Como o `com_loja`, com este motor do Dux.
    async fn com_loja_e(
        pasta: &Path,
        motor: MotorDux,
        campos: Value,
        terminais: Value,
        passos: impl AsyncFn(&Painel, &Guarda, &str),
    ) {
        let loja = pasta.join("loja");
        fs::create_dir(&loja).unwrap();
        let loja = loja.to_str().unwrap();
        for tipo in ["cto", "cmo", "lider"] {
            let modelo = format!("---\nname: {tipo}\ncommand: claude --papel \"{tipo}\"\n---\n");
            gravar(pasta.join(format!("core/templates/{tipo}.md")), modelo);
        }
        let foto = json!({"channel": 5, "seq": 1, "terminals": terminais});
        let espacos = json!([{"id": "e1", "folder": "C:/outra"}, {"id": "e2", "folder": loja, "machine": "vps"},
            {"id": "e3", "folder": format!("{}/", loja.replace('\\', "/"))}]);
        let doc = json!({"version": 1, "value": {"spaces": espacos}});
        let mut roteiro = json!({"run": {},
            "respostas": {"events.subscribe": {"result": foto}, "doc.get": {"result": doc}}});
        let campos = campos.as_object().unwrap().clone();
        roteiro.as_object_mut().unwrap().extend(campos);
        com_motor(pasta, roteiro, motor, async |painel, guarda, _| {
            ate_sossegar(painel, pasta).await;
            conhecer(painel, guarda, loja);
            passos(painel, guarda, loja).await;
        })
        .await;
    }

    fn conhecer(painel: &Painel, guarda: &Guarda, pasta: &str) {
        let mudar = |e: &mut EstadoDux| acrescentar(&mut e.projetos, pasta);
        painel.mudar_projetos(guarda, &|_, _| {}, mudar).unwrap();
    }

    fn cto(pasta: &str) -> NovoLider {
        NovoLider {
            pasta: pasta.into(),
            sub: None,
            tipo: "cto".into(),
            frente: String::new(),
            nome: "cto-loja".into(),
            mensagem: "Oi".into(),
        }
    }

    fn frente(pasta: &str, nome: &str) -> NovoLider {
        NovoLider {
            tipo: "lider".into(),
            frente: nome.into(),
            nome: "lider-loja".into(),
            ..cto(pasta)
        }
    }

    fn em(sub: &str, pedido: NovoLider) -> NovoLider {
        NovoLider {
            sub: Some(sub.into()),
            ..pedido
        }
    }

    /// Os argumentos de cada `hc run`.
    fn abertos(pasta: &Path) -> Vec<Vec<String>> {
        let linhas = registro(pasta);
        let runs = linhas.iter().filter_map(|l| l.strip_prefix("run "));
        runs.map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    #[tokio::test]
    async fn um_pedido_estranho_nao_chega_ao_hc() {
        let pasta = Pasta::nova();
        com_loja(
            &pasta,
            json!({}),
            json!([]),
            async |painel, guarda, loja| {
                let sumiu = pasta.join("sumiu").to_str().unwrap().to_owned();
                conhecer(painel, guarda, &sumiu);
                conhecer(painel, guarda, "loja");
                let desconhecida = pasta.to_str().unwrap();
                let mut casos = vec![
                    (cto(&sumiu), SEM_PASTA),
                    (cto(desconhecida), SEM_PASTA),
                    (cto(&format!("{loja}/../loja")), SEM_PASTA),
                    (cto("loja"), SEM_PASTA),
                    (cto(""), SEM_PASTA),
                    (frente(loja, ""), INVALIDO),
                    (frente(loja, "  "), INVALIDO),
                ];
                let subs = [
                    "../x", "a/b", "a\\b", "C:", "", "..", "Dev", "ção", "a b", "dev\n",
                ];
                casos.extend(subs.map(|sub| (em(sub, cto(loja)), INVALIDO)));
                for tipo in ["", "claude", "../cto", "CTO"] {
                    let (tipo, nome) = (tipo.to_owned(), format!("{tipo}-loja"));
                    casos.push((
                        NovoLider {
                            tipo,
                            nome,
                            ..cto(loja)
                        },
                        INVALIDO,
                    ));
                }
                // Os quatro últimos nunca seriam lidos como de um CTO, nem com um número no fim.
                for nome in [
                    "",
                    "cto loja",
                    "CTO-loja",
                    "cto-loja;",
                    "--rm",
                    "loja",
                    "ctoloja",
                    "cto2",
                    "cmo",
                ] {
                    let nome = nome.to_owned();
                    casos.push((NovoLider { nome, ..cto(loja) }, INVALIDO));
                }
                for (pedido, motivo) in casos {
                    let dito = format!("{pedido:?}");
                    let fim = painel
                        .abrir_lider(guarda, &pasta.join("core"), pedido)
                        .await;
                    assert_eq!(fim.unwrap_err(), motivo, "{dito}");
                }
                assert_eq!(fs::read_dir(loja).unwrap().count(), 0);
                assert!(abertos(&pasta).is_empty());
            },
        )
        .await;
    }

    #[tokio::test]
    async fn espera_os_lideres_voltarem() {
        let pasta = Pasta::nova();
        mandar(&pasta, Some("esperar"));
        let novo = json!({"nucleo": {"pid": 1, "uptime_ms": 60_000}});
        com_loja(&pasta, novo, json!([]), async |painel, guarda, loja| {
            let abrir = || painel.abrir_lider(guarda, &pasta, cto(loja));
            assert_eq!(painel.atual().volta["rodando"], true);
            assert_eq!(abrir().await.unwrap_err(), "Espere os líderes voltarem.");
            // O script do Dux acabou logo: quem os traz é outro, e ainda há 2 minutos.
            mandar(&pasta, None);
            ate("o fim do script", || {
                painel.atual().volta["rodando"] == false
            })
            .await;
            assert_eq!(abrir().await.unwrap_err(), "Espere os líderes voltarem.");
            assert!(abertos(&pasta).is_empty());

            // Sem o núcleo, ninguém o liga: só o "Tentar de novo".
            fs::write(pasta.join("parado"), "").unwrap();
            ate("a queda", || painel.atual().conexao["ok"] == false).await;
            assert_eq!(abrir().await.unwrap_err(), painel.atual().conexao["erro"]);
            assert!(pasta.join("parado").exists() && abertos(&pasta).is_empty());
        })
        .await;
    }

    #[tokio::test]
    async fn dois_cliques_abrem_um_so() {
        let pasta = Pasta::nova();
        let marketing = pasta.join("loja/marketing");
        let cmo = json!({"address": "t1", "name": "cmo-loja", "state": "live", "cwd": marketing});
        let demora = json!({"run": {"espera": 0.5}});
        com_loja(
            &pasta,
            demora,
            json!([cmo]),
            async |painel, guarda, loja| {
                let core = pasta.join("core");
                let abrir = |p| painel.abrir_lider(guarda, &core, p);
                let mesma = cto(&format!("{}/", loja.replace('\\', "/").to_uppercase()));
                let (um, outro) = tokio::join!(abrir(cto(loja)), abrir(mesma));
                let novo = LiderAberto {
                    terminal: "novo-0".into(),
                    nome: "cto-loja".into(),
                    created_ms: Some(1000),
                    ja_aberto: false,
                };
                let ja_aberto = LiderAberto {
                    ja_aberto: true,
                    ..novo.clone()
                };
                assert_eq!((um, outro), (Ok(novo), Ok(ja_aberto)));
                assert_eq!(abertos(&pasta).len(), 1);
            },
        )
        .await;
    }

    #[tokio::test]
    async fn um_lider_aberto_pelo_herdr_conta() {
        let pasta = Pasta::nova();
        com_loja(&pasta, json!({}), json!([]), async |painel, guarda, loja| {
            let core = pasta.join("core");
            let abrir = |p| painel.abrir_lider(guarda, &core, p);
            let linhas = [
                json!({"address": "t7", "name": "lider-loja", "state": "live", "cwd": "C:/", "created_ms": 7,
                    "labels": {"herdr.project": loja, "herdr.frente": "Vendas"}}),
                json!({"address": "t8", "name": "cto-loja", "state": "finished", "cwd": loja}),
                json!({"address": "t9", "name": "login-back-claude", "state": "live", "cwd": loja,
                    "labels": {"herdr.project": loja}}),
            ];
            let linhas = linhas.map(|l| format!("{l}\n")).concat();
            fs::write(pasta.join("registro.abertos"), linhas).unwrap();
            let lista = || painel.atual().terminais.as_array().map(Vec::len);
            ate("os três na lista", || lista() == Some(3)).await;

            let fim = abrir(frente(loja, " VENDAS ")).await.unwrap();
            assert_eq!((&*fim.terminal, fim.ja_aberto), ("t7", true));
            assert_eq!((&*fim.nome, fim.created_ms), ("lider-loja", Some(7)));
            assert!(abertos(&pasta).is_empty());
            // De outra frente, de outro tipo, na subpasta, e no lugar de um que fechou.
            for pedido in [
                frente(loja, "Jurídico"),
                cto(loja),
                em("vendas", frente(loja, "Vendas")),
            ] {
                assert!(!abrir(pedido).await.unwrap().ja_aberto);
            }
            assert_eq!(abertos(&pasta).len(), 3);
        })
        .await;
    }

    #[tokio::test]
    async fn o_nome_a_subpasta_e_os_rotulos() {
        let pasta = Pasta::nova();
        let vivo =
            |nome: &str| json!({"address": nome, "name": nome, "state": "live", "cwd": "C:/outra"});
        let ocupados = json!([vivo("lider-loja"), vivo("lider-loja-2")]);
        com_loja(&pasta, json!({}), ocupados, async |painel, guarda, loja| {
            let core = pasta.join("core");
            let abrir = |p| painel.abrir_lider(guarda, &core, p);
            let vendas = format!("{loja}/vendas");
            let pedido = em("vendas", frente(loja, "Vendas = Balcão"));
            let fim = abrir(pedido).await.unwrap();
            assert_eq!(fim.nome, "lider-loja-3");
            // Sem ela, o bloco do terminal diria que o agente não existe mais.
            assert!(fim.created_ms.is_some());
            assert!(Path::new(&vendas).is_dir());
            let projeto = format!("herdr.project={vendas}");
            assert_eq!(
                abertos(&pasta)[0],
                [
                    "--bg",
                    "--json",
                    "--no-parent",
                    "--keep",
                    "--name",
                    "lider-loja-3",
                    "--cwd",
                    &vendas,
                    "--label",
                    &projeto,
                    "--label",
                    "herdr.space=e3",
                    "--label",
                    "herdr.frente=Vendas = Balcão",
                    "sh",
                    "-c",
                    "claude --papel \"lider\" \"$1\"",
                    "claude",
                    "Oi",
                ]
            );

            // Sem espaço no Herdr nem frente. E `cto-loja-claude` seria lido como o papel `loja` da tarefa `cto`.
            let outra = pasta.join("loja-claude").to_str().unwrap().to_owned();
            fs::create_dir(&outra).unwrap();
            conhecer(painel, guarda, &outra);
            let nome = "cto-loja-claude".into();
            let pedido = NovoLider {
                nome,
                ..cto(&outra)
            };
            assert_eq!(
                abrir(pedido.clone()).await.unwrap().nome,
                "cto-loja-claude-2"
            );
            let projeto = format!("herdr.project={outra}");
            assert_eq!(
                abertos(&pasta)[1][4..],
                [
                    "--name",
                    "cto-loja-claude-2",
                    "--cwd",
                    &outra,
                    "--label",
                    &projeto,
                    "sh",
                    "-c",
                    "claude --papel \"cto\" \"$1\"",
                    "claude",
                    "Oi",
                ]
            );
            assert!(abrir(pedido).await.unwrap().ja_aberto);
        })
        .await;
    }

    /// O `leaderStart` corta o nome em 29 letras, e de uma palavra só comprida sobra o tipo.
    #[tokio::test]
    async fn um_projeto_de_nome_comprido_tambem_ganha_lider() {
        let pasta = Pasta::nova();
        let (plataforma, sistema) = (
            "plataformadeatendimentoaocliente",
            "sistemadegestaodeestoque",
        );
        com_loja(&pasta, json!({}), json!([]), async |painel, guarda, _| {
            for (projeto, tipo, stem, aberto) in [
                (plataforma, "cto", "cto", "cto-2"),
                (plataforma, "cmo", "cmo", "cmo-2"),
                (plataforma, "lider", "lider", "lider-2"),
                (
                    sistema,
                    "cto",
                    "cto-sistemadegestaodeestoque",
                    "cto-sistemadegestaodeestoque",
                ),
                (
                    sistema,
                    "cmo",
                    "cmo-sistemadegestaodeestoque",
                    "cmo-sistemadegestaodeestoque",
                ),
                (sistema, "lider", "lider", "lider-3"),
            ] {
                let projeto = pasta.join(projeto);
                fs::create_dir_all(&projeto).unwrap();
                let projeto = projeto.to_str().unwrap();
                conhecer(painel, guarda, projeto);
                let pedido = NovoLider {
                    tipo: tipo.into(),
                    nome: stem.into(),
                    ..frente(projeto, "Vendas")
                };
                let core = pasta.join("core");
                let abrir = || painel.abrir_lider(guarda, &core, pedido.clone());
                let fim = abrir().await.unwrap();
                assert_eq!((&*fim.nome, fim.ja_aberto), (aberto, false));
                assert!(abrir().await.unwrap().ja_aberto, "{aberto}");
            }
        })
        .await;
    }

    /// O painel do Herdr abre o mesmo líder enquanto o Dux espera pelos espaços, que não vêm.
    #[tokio::test]
    async fn um_lider_que_aparece_na_espera_conta() {
        let pasta = Pasta::nova();
        com_loja(
            &pasta,
            json!({"mudo": "doc.get"}),
            json!([]),
            async |painel, guarda, loja| {
                let core = pasta.join("core");
                let lidos = || {
                    registro(&pasta)
                        .iter()
                        .filter(|l| l.starts_with("doc.get"))
                        .count()
                };
                let antes = lidos();
                let aparecer = async {
                    ate("a espera pelos espaços", || lidos() > antes).await;
                    let do_herdr =
                        json!({"address": "t7", "name": "cto-loja", "state": "live", "cwd": loja});
                    fs::write(pasta.join("registro.abertos"), format!("{do_herdr}\n")).unwrap();
                };
                let (fim, ()) =
                    tokio::join!(painel.abrir_lider(guarda, &core, cto(loja)), aparecer);
                let fim = fim.unwrap();
                assert_eq!((&*fim.terminal, fim.ja_aberto), ("t7", true));
                assert!(abertos(&pasta).is_empty());
            },
        )
        .await;
    }

    #[tokio::test]
    async fn a_mensagem_chega_igual() {
        let pasta = Pasta::nova();
        let sh = bash().await.to_str().unwrap().replace("bash", "sh");
        let de_verdade = json!({"run": {"sh": sh}});
        com_loja(&pasta, de_verdade, json!([]), async |painel, guarda, _| {
            let claude = pasta.join("um claude.py");
            fs::write(&claude, include_str!("../tests/falso_claude.py")).unwrap();
            let comando = format!("python \"{}\" --conta \"$((6 * 7))\"", claude.display());
            let modelo =
                format!("---\r\nname: cto\r\ncommand: {comando}\r\n---\r\nVocê é o CTO.\r\n");
            gravar(pasta.join("core/templates/cto.md"), modelo);
            let padaria = pasta.join("Padaria São João").to_str().unwrap().to_owned();
            fs::create_dir(&padaria).unwrap();
            conhecer(painel, guarda, &padaria);
            for (sub, mensagem) in [
                (
                    None,
                    "Diga \"oi\"; custa $5, não 'R$' — ação\nsegunda linha",
                ),
                (Some("dev"), "`date` $(date) %PATH% \\\"\\ *\n\n\\"),
            ] {
                let pedido = NovoLider {
                    sub: sub.map(str::to_owned),
                    mensagem: mensagem.into(),
                    ..cto(&padaria)
                };
                let core = pasta.join("core");
                painel.abrir_lider(guarda, &core, pedido).await.unwrap();
                let recebido = fs::read(pasta.join("um claude.py.recebido")).unwrap();
                let recebido: Value = serde_json::from_slice(&recebido).unwrap();
                assert_eq!(recebido["args"], json!(["--conta", "42", mensagem]));
                let onde = Path::new(recebido["pasta"].as_str().unwrap());
                let esperada = Path::new(&padaria).join(sub.unwrap_or_default());
                assert_eq!(
                    onde.canonicalize().unwrap(),
                    esperada.canonicalize().unwrap()
                );
            }
        })
        .await;
    }

    #[tokio::test]
    async fn uma_recusa_diz_o_motivo_e_solta_a_vez() {
        let pasta = Pasta::nova();
        let recusa = json!({"kind": "spawn_failed", "message": "sem memória para outro terminal"});
        let recusa = json!({"run": {"erro": recusa}});
        com_loja(&pasta, recusa, json!([]), async |painel, guarda, loja| {
            let core = pasta.join("core");
            let abrir = |p| painel.abrir_lider(guarda, &core, p);
            for _ in 0..2 {
                let fim = abrir(cto(loja)).await;
                assert_eq!(fim.unwrap_err(), "sem memória para outro terminal");
            }
            assert_eq!(abertos(&pasta).len(), 2);

            let falta = "Falta o modelo de terminal do líder. Atualize o Dux Herdr.";
            fs::remove_file(core.join("templates/cto.md")).unwrap();
            assert_eq!(abrir(cto(loja)).await.unwrap_err(), falta);
            fs::write(core.join("templates/cto.md"), "---\nname: cto\n---\n").unwrap();
            assert_eq!(abrir(cto(loja)).await.unwrap_err(), falta);

            fs::write(Path::new(loja).join("dev"), "um arquivo").unwrap();
            let fim = abrir(em("dev", cto(loja))).await.unwrap_err();
            assert!(fim.starts_with("Não deu para criar a pasta dev: "), "{fim}");
            assert_eq!(abertos(&pasta).len(), 2);
        })
        .await;
    }

    #[tokio::test]
    async fn um_hc_mudo_por_30_s_solta_a_vez() {
        let pasta = Pasta::nova();
        com_loja(&pasta, json!({"mudo": "run"}), json!([]), async |painel, guarda, loja| {
            let core = pasta.join("core");
            let abrir = |p| painel.abrir_lider(guarda, &core, p);
            let passar_o_prazo = async {
                ate("a chamada", || abertos(&pasta).len() == 1).await;
                tokio::time::pause();
                let antes = Instant::now();
                tokio::time::advance(Duration::from_secs(20)).await;
                tokio::time::advance(Duration::from_secs(11)).await;
                antes
            };
            let abrir_e_ver = async { (abrir(cto(loja)).await, Instant::now()) };
            let ((fim, quando), antes) = tokio::join!(abrir_e_ver, passar_o_prazo);
            tokio::time::resume();
            let motivo = "O Herdr demorou demais para responder. Veja se o líder abriu antes de tentar de novo.";
            assert_eq!(fim.unwrap_err(), motivo);
            assert!(quando - antes > Duration::from_secs(20), "desistiu antes");
            let seguinte = timeout(PRAZO, abrir(em("..", cto(loja)))).await;
            assert_eq!(seguinte.expect("não soltou a vez").unwrap_err(), INVALIDO);
        })
        .await;
    }

    #[tokio::test]
    async fn espera_o_terminal_na_lista_por_10_s() {
        let pasta = Pasta::nova();
        // Sem `run`, o falso abre mas não avisa.
        com_loja(
            &pasta,
            json!({"run": null}),
            json!([]),
            async |painel, guarda, loja| {
                let antes = Instant::now();
                let fim = painel
                    .abrir_lider(guarda, &pasta.join("core"), cto(loja))
                    .await;
                assert_eq!(fim.unwrap().terminal, "novo-0");
                assert!(antes.elapsed() >= CHEGAR);
            },
        )
        .await;
    }

    #[tokio::test]
    async fn o_time_de_cada_projeto() {
        let pasta = Pasta::nova();
        let caminho = |nome: &str| pasta.join(nome).to_str().unwrap().to_owned();
        let time = |nome: &str, texto: &str| gravar(pasta.join(nome).join(".herdr/team.md"), texto);
        let com_bom = "\u{feff}---\r\narea: marketing\r\n---\r\n";
        time("loja", com_bom);
        time("horta", &"é".repeat(40 * 1024));
        fs::create_dir(pasta.join("jardim")).unwrap();
        fs::create_dir_all(pasta.join("padaria/.herdr/team.md")).unwrap();
        let nomes = ["loja", "jardim", "sumiu", "horta", "padaria"].map(caminho);
        let lidas = equipes(nomes.to_vec()).await;
        assert_eq!(
            lidas.iter().map(|e| &e.pasta).collect::<Vec<_>>(),
            nomes.iter().collect::<Vec<_>>()
        );
        let existem: Vec<_> = lidas.iter().map(|e| e.existe).collect();
        assert_eq!(existem, [true, true, false, true, true]);
        let times: Vec<_> = lidas.iter().map(|e| e.time.as_deref()).collect();
        assert_eq!(times[..3], [Some(com_bom), None, None]);
        assert_eq!(times[3..], [Some(&*"é".repeat(32 * 1024)), None]);
        // Só a falta do arquivo quer dizer que não há time.
        let falhou: Vec<_> = lidas.iter().map(|e| e.erro.is_some()).collect();
        assert_eq!(falhou, [false, false, false, false, true]);
        assert_eq!(equipes(vec![]).await, []);
    }

    #[tokio::test]
    async fn com_um_time_que_nao_se_le_nao_abre() {
        let pasta = Pasta::nova();
        com_loja(
            &pasta,
            json!({}),
            json!([]),
            async |painel, guarda, loja| {
                fs::create_dir_all(pasta.join("loja/.herdr/team.md")).unwrap();
                let core = pasta.join("core");
                let fim = painel.abrir_lider(guarda, &core, cto(loja)).await;
                let fim = fim.unwrap_err();
                let motivo = fim.strip_prefix("Não consegui ler o time deste projeto: ");
                assert!(motivo.is_some_and(|m| !m.is_empty()), "{fim}");
                assert!(abertos(&pasta).is_empty());
            },
        )
        .await;
    }

    #[tokio::test]
    async fn uma_primeira_tarefa_comprida_demais_e_recusada() {
        let pasta = Pasta::nova();
        com_loja(&pasta, json!({}), json!([]), async |painel, guarda, loja| {
            let core = pasta.join("core");
            let abrir = |mensagem: String| {
                let pedido = NovoLider {
                    mensagem,
                    ..cto(loja)
                };
                painel.abrir_lider(guarda, &core, pedido)
            };
            // Com a pasta, o nome e o comando, 29.990 passam dos 30.000.
            for mensagem in ["a".repeat(29_990), "🥖".repeat(15_000)] {
                let motivo = "A primeira tarefa é comprida demais. Escreva um resumo e mande o resto depois que o líder abrir.";
                let fim = abrir(mensagem).await;
                assert_eq!(fim.map(|l| l.nome), Err(motivo.to_owned()));
            }
            assert!(abertos(&pasta).is_empty());
            assert!(!abrir("a".repeat(27_000)).await.unwrap().ja_aberto);
        })
        .await;
    }

    /// A lista que o Dux acompanha pode estar atrasada.
    #[tokio::test]
    async fn um_lider_que_so_o_nucleo_conhece_conta() {
        let pasta = Pasta::nova();
        let loja = pasta.to_str().unwrap().to_owned();
        let modelo = "---\ncommand: claude\n---\n";
        gravar(pasta.join("core/templates/cto.md"), modelo);
        let dele = json!({"address": "t7", "name": "cto-loja", "state": "live", "cwd": loja});
        let foto = json!({"channel": 5, "seq": 1, "terminals": [dele]});
        let doc = json!({"version": 1, "value": null});
        let roteiro = json!({"run": {},
            "respostas": {"events.subscribe": {"result": foto}, "doc.get": {"result": doc}}});
        let ligacao = Ligacao::nova(falso(&pasta, roteiro));
        let lista = watch::Sender::new(vec![]);
        let (conhecidos, core) = ([loja.clone()], pasta.join("core"));
        let (pode, lista) = (|| Ok(()), lista.subscribe());
        let motores = Motores {
            herdr: &ligacao,
            dux: None,
            novo: Motor::Herdr,
        };
        let abrir = abrir(motores, pode, lista, &conhecidos, &core, cto(&loja));
        let fim = abrir.await.unwrap();
        assert_eq!((&*fim.terminal, fim.ja_aberto), ("t7", true));
        assert!(abertos(&pasta).is_empty());
    }

    #[tokio::test]
    async fn uma_pasta_presa_nao_segura_as_outras() {
        let (soltar, preso) = mpsc::channel::<()>();
        let preso = std::sync::Arc::new(std::sync::Mutex::new(preso));
        let ler = move |pasta: &Path| {
            if pasta.ends_with("presa") {
                _ = preso.lock().unwrap().recv();
            }
            (true, Some("time".to_owned()), None)
        };
        let antes = Instant::now();
        let lidas = equipes_com(vec!["dux/presa".into(), "dux/livre".into()], ler).await;
        let levou = antes.elapsed();
        assert!(levou >= LIMITE && levou < 2 * LIMITE, "{levou:?}");
        let lidas = lidas.into_iter().map(|e| (e.existe, e.time.is_some()));
        assert_eq!(lidas.collect::<Vec<_>>(), [(false, false), (true, true)]);
        drop(soltar);
    }

    /// Um motor com o `run` e estes terminais.
    fn roteiro(terminais: Value) -> Value {
        let foto = json!({"channel": 5, "seq": 1, "terminals": terminais});
        json!({"run": {}, "respostas": {"events.subscribe": {"result": foto}}})
    }

    fn ligar(pasta: &Path) {
        gravar(pasta.join("estado.json"), r#"{"motor_dux": true}"#);
    }

    #[tokio::test]
    async fn um_lider_novo_abre_no_motor_da_chave() {
        let pasta = Pasta::nova();
        ligar(&pasta);
        let dux = pasta.join("dux");
        let motor = no_dux(&pasta, roteiro(json!([])), &[]);
        com_loja_e(
            &pasta,
            motor,
            json!({}),
            json!([]),
            async |painel, guarda, loja| {
                let core = pasta.join("core");
                let abrir = |p| painel.abrir_lider(guarda, &core, p);
                // Dois cliques: um só, no motor do Dux.
                let (um, outro) = tokio::join!(abrir(cto(loja)), abrir(cto(loja)));
                let (um, outro) = (um.unwrap(), outro.unwrap());
                assert_eq!((&*um.terminal, um.created_ms), ("d0", Some(1000)));
                assert_eq!((&*outro.terminal, outro.ja_aberto), ("d0", true));
                assert_eq!((abertos(&dux).len(), abertos(&pasta).len()), (1, 0));
                assert_eq!(abertos(&dux)[0][2..4], ["--no-parent", "--keep"]);

                // Trocar a chave não mexe no que está aberto, e o próximo vai ao Herdr.
                painel.ligar_motor(guarda, &|_, _| {}, false).await.unwrap();
                assert!(abrir(cto(loja)).await.unwrap().ja_aberto);
                let no_herdr = abrir(frente(loja, "Vendas")).await.unwrap();
                assert_eq!(&*no_herdr.terminal, "novo-0");
                assert_eq!((abertos(&dux).len(), abertos(&pasta).len()), (1, 1));
                let so_li = |l: &String| !l.starts_with("terminal.");
                assert!(
                    registro(&dux).iter().all(so_li),
                    "mexeu no que estava aberto"
                );
            },
        )
        .await;
    }

    /// O mesmo líder já aberto no outro motor é o que volta, com a chave de um jeito ou do outro.
    #[tokio::test]
    async fn um_lider_por_frente_nos_dois_motores() {
        for (ligado, state) in [(true, "live"), (false, "live"), (false, "starting")] {
            let pasta = Pasta::nova();
            let dux = pasta.join("dux");
            let loja = pasta.join("loja");
            let aberto = |a: &str| {
                json!([{"address": a, "name": "lider-loja", "state": state, "cwd": loja, "created_ms": 7,
                    "labels": {"herdr.frente": "Vendas"}}])
            };
            let (no_herdr, no_motor, onde) = match ligado {
                true => (aberto("t7"), json!([]), "t7"),
                false => (json!([]), aberto("d7"), "d7"),
            };
            if ligado {
                ligar(&pasta);
            }
            let motor = no_dux(&pasta, roteiro(no_motor), &["d7"]);
            let _rodando = rodando_em(&motor.raiz, "0.7.1");
            com_loja_e(
                &pasta,
                motor,
                json!({}),
                no_herdr,
                async |painel, guarda, loja| {
                    let core = pasta.join("core");
                    let abrir = |p| painel.abrir_lider(guarda, &core, p);
                    let fim = abrir(frente(loja, "vendas")).await.unwrap();
                    assert_eq!((&*fim.terminal, fim.ja_aberto), (onde, true));
                    assert!(abertos(&pasta).is_empty() && abertos(&dux).is_empty());
                    // O nome também é um só entre os dois.
                    let outra = abrir(frente(loja, "Jurídico")).await.unwrap();
                    assert_eq!((&*outra.nome, outra.ja_aberto), ("lider-loja-2", false));
                },
            )
            .await;
        }
    }

    /// Pode haver ali um líder que o Dux ainda não viu.
    #[tokio::test]
    async fn sem_a_lista_de_um_dos_motores_nao_se_abre() {
        for ligado in [true, false] {
            let pasta = Pasta::nova();
            let dux = pasta.join("dux");
            if ligado {
                ligar(&pasta);
            }
            let motor = no_dux(&pasta, roteiro(json!([])), &["d7"]);
            let _rodando = rodando_em(&motor.raiz, "0.7.1");
            fs::write(dux.join("parado"), "x").unwrap();
            com_loja_e(
                &pasta,
                motor,
                json!({}),
                json!([]),
                async |painel, guarda, loja| {
                    let core = pasta.join("core");
                    let abrir = || painel.abrir_lider(guarda, &core, cto(loja));
                    let motivo = abrir().await.unwrap_err();
                    assert!(motivo.contains("motor do Dux"), "{motivo}");
                    fs::write(pasta.join("parado"), "x").unwrap();
                    ate("a queda", || painel.atual().conexao["ok"] == false).await;
                    fs::remove_file(dux.join("parado")).unwrap();
                    let motivo = abrir().await.unwrap_err();
                    assert_eq!(motivo, painel.atual().conexao["erro"]);
                    assert!(abertos(&pasta).is_empty() && abertos(&dux).is_empty());
                },
            )
            .await;
        }
    }

    /// O motor não se prepara, ou apareceu um `hc` na frente dele: nada abre no lugar errado, e o motivo aparece.
    #[tokio::test]
    async fn com_a_chave_ligada_e_o_motor_fora_nada_vai_ao_herdr() {
        for na_frente in [false, true] {
            let pasta = Pasta::nova();
            ligar(&pasta);
            let motor = match na_frente {
                true => no_dux(&pasta, roteiro(json!([])), &[]),
                false => motor(&pasta, None),
            };
            if na_frente {
                gravar(pasta.join("dux/casa/bin/hc"), "");
            }
            com_loja_e(
                &pasta,
                motor,
                json!({}),
                json!([]),
                async |painel, guarda, loja| {
                    let core = pasta.join("core");
                    let motivo = painel.abrir_lider(guarda, &core, cto(loja)).await;
                    let motivo = motivo.unwrap_err();
                    let esperado = match na_frente {
                        true => "Há um hc na pasta bin do seu usuário",
                        false => "Não achei o motor do Dux.",
                    };
                    assert!(motivo.starts_with(esperado), "{motivo}");
                    assert!(abertos(&pasta).is_empty());
                    assert_eq!(painel.atual().motor["ligado"], true);
                    if !na_frente {
                        assert_eq!(painel.atual().motor["erro"], motivo);
                    }
                },
            )
            .await;
        }
    }
}
