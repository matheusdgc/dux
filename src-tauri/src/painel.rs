//! O que alimenta a tela: liga os laços na abertura e guarda o último valor de cada um.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::{Notify, watch};

use crate::comandos::Guarda;
use crate::dados::arquivo::{self, Falha, Sabido};
use crate::dados::estado::EstadoDux;
use crate::dados::observador::observar_pasta;
use crate::dados::organizacoes::{Organizacoes, apagar, desfazer, mover, registrar_nova};
use crate::dados::pedidos::{
    AProcurar, Caixa, Leituras, Lidas, Pedidos, Saida, ler_respostas, so_do_disco,
};
use crate::dados::projetos::{devolver, juntar, lider_dentro, norm, semear, tem_lider, tirar};
use crate::dados::{agora, scripts, seguir_limites, seguir_tarefas};
use crate::hc::ligacao::{Ligacao, Nucleo, PRAZO};
use crate::hc::terminais::{Novidade, Terminal, vigiar};
use crate::lider::{self, LiderAberto, NovoLider};
use crate::volta::{self, ESPERE, TODOS, Trazendo, Volta};

/// O último valor de cada evento, `null` antes do primeiro.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct EstadoAtual {
    pub conexao: Value,
    pub terminais: Value,
    pub tarefas: Value,
    pub limites: Value,
    /// Os projetos que a pessoa tirou da lista.
    pub tirados: Value,
    /// As pastas da lista do Dux, na ordem em que ele as conheceu.
    pub projetos: Value,
    /// As organizações, de qual é cada projeto e a escolhida: ver `Organizacoes`.
    pub organizacoes: Value,
    /// Os pedidos da pessoa aos líderes: `{lista, rascunho, erro}`.
    pub pedidos: Value,
    /// Os líderes que voltam depois de o núcleo ligar: ver `Volta`.
    pub volta: Value,
}

/// Um laço que a pessoa pode acordar.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Laco {
    Conexao,
    Tarefas,
    Limites,
    Pausas,
}

/// De onde vêm as tarefas e os limites, e quem traz os líderes de volta.
pub struct Fontes {
    pub herdr_runs: PathBuf,
    pub herdr_uso: PathBuf,
    pub herdr_retomar: PathBuf,
    /// A pasta de dados do herdr-core.
    pub core: PathBuf,
}

pub struct Painel {
    pub ligacao: Ligacao,
    atual: Mutex<EstadoAtual>,
    pastas: Mutex<Vec<String>>,
    /// Os projetos para quem lê as tarefas: cada mudança roda o herdr-runs.
    projetos: watch::Sender<Vec<String>>,
    /// Os da última lista que chegou.
    terminais: watch::Sender<Vec<Terminal>>,
    /// Um `mudar_projetos` por vez: senão o aviso mais velho poderia sair por último.
    mudando: Mutex<()>,
    /// Um líder novo por vez: o segundo clique já encontra o do primeiro na lista.
    abrindo: tokio::sync::Mutex<()>,
    trazendo: Trazendo,
    /// Os lugares para onde o Dux moveu tarefas desde que abriu, por `norm`: o "Desfazer" vale mesmo que a leitura não
    /// as traga mais.
    movidas: Mutex<HashSet<String>>,
    conexao: Notify,
    tarefas: Notify,
    limites: Notify,
    pausas: Notify,
}

impl Painel {
    pub fn novo(nucleo: Nucleo) -> Painel {
        Painel {
            ligacao: Ligacao::nova(nucleo),
            atual: Default::default(),
            pastas: Default::default(),
            projetos: Default::default(),
            terminais: Default::default(),
            mudando: Default::default(),
            abrindo: Default::default(),
            trazendo: Default::default(),
            movidas: Default::default(),
            conexao: Default::default(),
            tarefas: Default::default(),
            limites: Default::default(),
            pausas: Default::default(),
        }
    }

    /// Onde ficam as tarefas da última leitura que deu certo: os projetos e as worktrees deles.
    pub fn pastas_das_tarefas(&self) -> Vec<String> {
        self.pastas.lock().unwrap().clone()
    }

    pub fn atual(&self) -> EstadoAtual {
        self.atual.lock().unwrap().clone()
    }

    /// Acorda o laço na hora. Em `Conexao`, a tentativa pode ligar um core parado.
    pub fn tentar_de_novo(&self, qual: Laco) {
        let laco = match qual {
            Laco::Conexao => &self.conexao,
            Laco::Tarefas => &self.tarefas,
            Laco::Limites => &self.limites,
            Laco::Pausas => &self.pausas,
        };
        laco.notify_one();
    }

    /// Guarda o valor e só depois o emite: quem perdeu o evento o acha no `atual`.
    fn publicar(
        &self,
        evento: &str,
        valor: Value,
        campo: impl Fn(&mut EstadoAtual) -> &mut Value,
        emitir: &impl Fn(&str, &Value),
    ) {
        *campo(&mut self.atual.lock().unwrap()) = valor.clone();
        emitir(evento, &valor);
    }

    fn publicar_tarefas(&self, valor: Value, emitir: &impl Fn(&str, &Value)) {
        // Num erro a tela segue com as tarefas de antes, e os relatórios delas ainda têm de abrir.
        if let Some(runs) = valor["runs"].as_array() {
            let pastas = runs.iter().filter_map(|r| r["folder"].as_str());
            *self.pastas.lock().unwrap() = pastas.map(str::to_owned).collect();
        }
        self.publicar("dux://tarefas", valor, |a| &mut a.tarefas, emitir);
    }

    /// Muda os projetos, conhecidos e tirados, e as organizações. Só grava e só avisa se algo mudou.
    pub fn mudar_projetos(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        mudar: impl Fn(&mut EstadoDux),
    ) -> Result<(), String> {
        self.tentar_mudar(guarda, emitir, |e| {
            mudar(e);
            Ok(())
        })
    }

    /// Como o `mudar_projetos`, para o que pode ser recusado: com erro, nada muda.
    fn tentar_mudar<T>(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        mudar: impl Fn(&mut EstadoDux) -> Result<T, String>,
    ) -> Result<T, String> {
        let _vez = self.mudando.lock().unwrap();
        let antes = guarda.estado();
        let mut depois = antes.clone();
        let fim = mudar(&mut depois)?;
        let mudou_orgs = antes.organizacoes != depois.organizacoes;
        if !mudou_orgs && (&antes.projetos, &antes.tirados) == (&depois.projetos, &depois.tirados) {
            return Ok(fim);
        }
        let salvou = guarda.alterar(|e| _ = mudar(e));
        // Antes dos projetos: um novo apareceria um instante em Pessoal.
        if mudou_orgs {
            self.publicar_organizacoes(json!(depois.organizacoes), emitir);
        }
        if antes.projetos != depois.projetos {
            self.publicar_projetos(json!(depois.projetos), emitir);
        }
        self.projetos.send_if_modified(|atuais| {
            let mudou = *atuais != depois.projetos;
            *atuais = depois.projetos;
            mudou
        });
        if antes.tirados != depois.tirados {
            self.publicar_tirados(json!(depois.tirados), emitir);
        }
        salvou.map(|()| fim)
    }

    /// O "Tirar da lista". Recusa com um líder vivo, mesmo que a tela ainda não saiba dele.
    pub fn tirar_projeto(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        pasta: &str,
        agora_ms: u64,
    ) -> Result<(), String> {
        if tem_lider(&self.terminais.borrow(), pasta) {
            return Err("Há um líder aberto neste projeto ou numa frente dele. Feche-o antes de tirar o projeto da lista.".into());
        }
        self.mudar_projetos(guarda, emitir, |e| tirar(e, pasta, agora_ms))
    }

    /// A pasta que a pessoa escolheu entra nos projetos conhecidos e, se é nova, na `organizacao`. Devolve como ela está
    /// escrita na lista, ou `None` se a pessoa desistiu.
    pub fn conhecer_pasta(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        escolhida: Option<PathBuf>,
        organizacao: Option<&str>,
    ) -> Result<Option<String>, String> {
        let Some(pasta) = escolhida else {
            return Ok(None);
        };
        let sem_texto = |_| "O Dux não consegue usar uma pasta com este nome.";
        let pasta = pasta.into_os_string().into_string().map_err(sem_texto)?;
        self.mudar_projetos(guarda, emitir, |e| {
            registrar_nova(e, &pasta, organizacao);
            devolver(e, &pasta);
        })?;
        // Ela pode já estar na lista escrita de outro jeito, e é por esse que a tela a acha.
        let mut projetos = guarda.estado().projetos.into_iter();
        Ok(projetos.find(|p| norm(p) == norm(&pasta)))
    }

    /// Cria, muda ou escolhe uma organização.
    pub fn mudar_organizacoes<T>(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        mudar: impl Fn(&mut Organizacoes) -> Result<T, String>,
    ) -> Result<T, String> {
        self.tentar_mudar(guarda, emitir, |e| mudar(&mut e.organizacoes))
    }

    /// Recusa com um líder vivo no projeto ou em qualquer pasta dentro dele: `mover` e `desfazer` mexem em todas.
    fn sem_lider_dentro(&self, pasta: &str) -> Result<(), String> {
        if lider_dentro(&self.terminais.borrow(), pasta) {
            return Err("Feche o líder deste projeto antes de mover.".into());
        }
        Ok(())
    }

    pub fn mover_projeto(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        pasta: &str,
        id: &str,
    ) -> Result<(), String> {
        self.sem_lider_dentro(pasta)?;
        self.mudar_organizacoes(guarda, emitir, |o| mover(o, pasta, id))
    }

    /// O "Desfazer" do `mover_projeto`, com a mesma recusa e numa gravação só.
    pub fn desfazer_mover(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        pasta: &str,
        antes: &BTreeMap<String, String>,
    ) -> Result<(), String> {
        self.sem_lider_dentro(pasta)?;
        self.mudar_organizacoes(guarda, emitir, |o| {
            desfazer(o, pasta, antes);
            Ok(())
        })
    }

    pub fn apagar_organizacao(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        id: &str,
    ) -> Result<(), String> {
        self.tentar_mudar(guarda, emitir, |e| apagar(e, id))
    }

    /// Se os líderes ainda podem estar voltando. Numa conexão nova ainda não se sabe, e conta que sim.
    fn voltando(&self) -> bool {
        serde_json::from_value(self.atual().volta).map_or(true, |v: Volta| v.voltando())
    }

    /// O "Trazer de volta" de um líder só.
    pub async fn retomar_lider(
        &self,
        script: &Path,
        terminal: &str,
        created_ms: Option<u64>,
    ) -> Result<(), String> {
        let lista = self.terminais.subscribe();
        let pode = || self.pode_agir();
        let (ligacao, trazendo) = (&self.ligacao, &self.trazendo);
        volta::retomar(ligacao, trazendo, pode, lista, script, terminal, created_ms).await
    }

    /// Se dá para abrir um líder, ou trazer um de volta, agora. O erro vai para a tela.
    fn pode_agir(&self) -> Result<(), String> {
        let conexao = self.atual().conexao;
        // Sem a conexão, a lista de terminais é a de antes, e pode faltar nela um líder que já está aberto.
        if conexao["ok"] != true {
            let erro = conexao["erro"].as_str();
            return Err(erro.unwrap_or("Sem conexão com o Herdr.").into());
        }
        // Digitariam no mesmo terminal.
        if self.voltando() || self.trazendo.todos() {
            return Err(ESPERE.into());
        }
        Ok(())
    }

    /// Abre o líder de um projeto conhecido, ou devolve o que já está aberto ali.
    pub async fn abrir_lider(
        &self,
        guarda: &Guarda,
        core: &Path,
        pedido: NovoLider,
    ) -> Result<LiderAberto, String> {
        let _vez = self.abrindo.lock().await;
        let conhecidos = guarda.estado().projetos;
        let lista = self.terminais.subscribe();
        let pode = || self.pode_agir();
        lider::abrir(&self.ligacao, pode, lista, &conhecidos, core, pedido).await
    }

    /// Arquiva as tarefas destas pastas, ou as restaura: todas ou nenhuma. Devolve os lugares novos, na mesma ordem.
    /// Espera pelo disco: só por `arquivo::na_vez`.
    pub fn mover_tarefas(&self, dirs: &[String], arquivar: bool) -> Result<Vec<String>, String> {
        let fim = self.tentar_mover(dirs, arquivar);
        // Mesmo com um erro: a lista da tela pode ser a de antes.
        self.tarefas.notify_one();
        fim
    }

    fn tentar_mover(&self, dirs: &[String], arquivar: bool) -> Result<Vec<String>, String> {
        let atual = match arquivar {
            true => self.sabendo_quem_trabalha()?,
            false => self.atual(),
        };
        let runs = lista(&atual.tarefas["runs"]);
        let pastas = arquivo::conhecidas(dirs, runs, &self.movidas.lock().unwrap());
        // Sem a leitura, não estar na lista não quer dizer nada: a tela segue com a de antes.
        let leu = atual.tarefas["runs"].is_array();
        let pastas = pastas.map_err(|e| if leu { e } else { arquivo::SEM_TAREFAS.into() })?;
        let fim = if arquivar {
            pastas.iter().try_for_each(|p| self.ninguem_em(p))?;
            arquivo::arquivar(&pastas, |p| self.ninguem_em(p))
        } else {
            arquivo::restaurar(&pastas)
        };
        self.anotar_movidas(fim)
    }

    /// O estado de agora, se dá para confiar nele.
    fn sabendo_quem_trabalha(&self) -> Result<EstadoAtual, String> {
        let atual = self.atual();
        if atual.conexao["ok"] != true || !atual.terminais.is_array() {
            return Err(arquivo::SEM_SABER.into());
        }
        if !atual.tarefas["runs"].is_array() {
            return Err(arquivo::SEM_TAREFAS.into());
        }
        if !atual.limites["pendentes"].is_array() {
            return Err(arquivo::SEM_PERGUNTAS.into());
        }
        Ok(atual)
    }

    fn ninguem_em(&self, pasta: &Path) -> Result<(), String> {
        let atual = self.sabendo_quem_trabalha()?;
        let sabido = Sabido {
            runs: lista(&atual.tarefas["runs"]),
            terminais: &self.terminais.borrow().clone(),
            pendentes: lista(&atual.limites["pendentes"]),
            agora: agora(),
        };
        let dir = pasta.to_string_lossy();
        let e_ela = |r: &&Value| r["dir"].as_str().is_some_and(|d| norm(d) == norm(&dir));
        // A que acabou de voltar pode ainda não estar na leitura.
        let nome = pasta.file_name().unwrap_or_default().to_string_lossy();
        let so_a_pasta = json!({"dir": dir, "run": nome});
        let run = sabido.runs.iter().find(e_ela).unwrap_or(&so_a_pasta);
        arquivo::quem_trabalha(run, &sabido).map_or(Ok(()), Err)
    }

    /// Guarda onde cada uma ficou, também as que não voltaram depois de um erro.
    fn anotar_movidas(&self, fim: Result<Vec<PathBuf>, Falha>) -> Result<Vec<String>, String> {
        let (Ok(foram) | Err(Falha { ficaram: foram, .. })) = &fim;
        let foram: Vec<_> = foram.iter().map(|p| p.display().to_string()).collect();
        let mut movidas = self.movidas.lock().unwrap();
        movidas.extend(foram.iter().map(|p| norm(p)));
        fim.map(|_| foram).map_err(|falha| falha.motivo)
    }

    fn publicar_projetos(&self, projetos: Value, emitir: &impl Fn(&str, &Value)) {
        self.publicar("dux://projetos", projetos, |a| &mut a.projetos, emitir);
    }

    fn publicar_organizacoes(&self, orgs: Value, emitir: &impl Fn(&str, &Value)) {
        self.publicar("dux://organizacoes", orgs, |a| &mut a.organizacoes, emitir);
    }

    fn publicar_tirados(&self, tirados: Value, emitir: &impl Fn(&str, &Value)) {
        self.publicar("dux://tirados", tirados, |a| &mut a.tirados, emitir);
    }

    /// Muda os pedidos, grava e emite. O que não deu para gravar não vale.
    pub async fn mudar_pedidos<T: Send + 'static>(
        &self,
        caixa: &Caixa,
        emitir: &impl Fn(&str, &Value),
        mudar: impl FnOnce(&mut Pedidos) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let publicar = |v| self.publicar_pedidos(v, emitir);
        caixa.mudar(publicar, mudar).await
    }

    /// Como `mudar_pedidos`, para o que vai sair: cada `Saida` do resultado já está gravada como
    /// `Enviando`, e ainda falta o `entregar` dela. Só a partir de um clique ou Enter da pessoa.
    pub async fn escrever_pedido<T: Send + 'static>(
        &self,
        caixa: &Caixa,
        emitir: &impl Fn(&str, &Value),
        mudar: impl FnOnce(&mut Pedidos) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        // Antes de tudo: sem elas, o líder não saberia onde responder.
        caixa.escrever_regras().await?;
        let fim = self.mudar_pedidos(caixa, emitir, mudar).await?;
        self.tarefas.notify_one();
        Ok(fim)
    }

    /// Manda a mensagem ao líder e guarda como terminou.
    pub async fn entregar(&self, caixa: &Caixa, emitir: &impl Fn(&str, &Value), saida: Saida) {
        let ligacao = &self.ligacao;
        let envio = ligacao.mandar(&saida.terminal, saida.created_ms, &saida.texto);
        let envio = envio.await;
        let publicar = |v| self.publicar_pedidos(v, emitir);
        let resultado =
            move |p: &mut Pedidos| p.resultado(&saida.id, saida.n, &saida.codigo, envio);
        caixa.anotar(publicar, resultado).await;
    }

    /// A cada leitura das tarefas, copia para os pedidos os resumos delas e as respostas no disco.
    async fn seguir_respostas(
        &self,
        caixa: &Caixa,
        leu_tarefas: &Notify,
        ler: impl Fn(&AProcurar) -> Lidas + Clone + Send + 'static,
        emitir: &impl Fn(&str, &Value),
    ) {
        let publicar = |v| self.publicar_pedidos(v, emitir);
        let mut leituras = Leituras::default();
        loop {
            tokio::select! {
                _ = leu_tarefas.notified() => {
                    let runs = self.atual.lock().unwrap().tarefas["runs"].clone();
                    let anotar = move |p: &mut Pedidos| p.anotar_resumos(&runs);
                    caixa.anotar(publicar, anotar).await;
                    leituras.comecar(caixa.a_procurar().await, &ler);
                }
                Some((lidas, de_novo)) = leituras.proxima() => {
                    let anotar = |p: &mut Pedidos| p.anotar_respostas(lidas);
                    caixa.anotar(publicar, anotar).await;
                    if let Some(disco) = de_novo {
                        leituras.comecar(so_do_disco(caixa.a_procurar().await, &disco), &ler);
                    }
                }
            }
        }
    }

    fn publicar_pedidos(&self, pedidos: Value, emitir: &impl Fn(&str, &Value)) {
        self.publicar("dux://pedidos", pedidos, |a| &mut a.pedidos, emitir);
    }

    /// Roda todos os laços, para sempre. `emitir` recebe o nome do evento e o valor.
    pub async fn acompanhar(
        &self,
        guarda: &Guarda,
        caixa: &Caixa,
        fontes: &Fontes,
        emitir: impl Fn(&str, &Value),
    ) {
        caixa.mostrar(|v| self.publicar_pedidos(v, &emitir)).await;
        let ouvir_pastas = {
            let _vez = self.mudando.lock().unwrap();
            let estado = guarda.estado();
            self.publicar_organizacoes(json!(estado.organizacoes), &emitir);
            self.publicar_projetos(json!(estado.projetos), &emitir);
            self.projetos.send_replace(estado.projetos);
            self.publicar_tirados(json!(estado.tirados), &emitir);
            // Depois da lista: assim a primeira leitura já a tem, e não há uma segunda.
            self.projetos.subscribe()
        };
        let ouvir_terminais = self.terminais.subscribe();
        let (conectou, ligou) = (Notify::new(), Notify::new());
        let incluir = |mudar: &dyn Fn(&mut EstadoDux)| {
            if let Err(e) = self.mudar_projetos(guarda, &emitir, mudar) {
                eprintln!("{e}");
            }
        };

        let ao_mudar = |novidade| match novidade {
            Novidade::Conexao(estado) => {
                if estado.ok {
                    conectou.notify_one();
                    ligou.notify_one();
                }
                let valor = json!(estado);
                // Com o core parado, cada tentativa dá o mesmo erro.
                if self.atual().conexao != valor {
                    self.publicar("dux://conexao", valor, |a| &mut a.conexao, &emitir);
                }
            }
            Novidade::Terminais(lista) => {
                let valor = json!(lista);
                // Antes das gravações: com a conexão de volta, a de antes da queda não vale mais.
                self.terminais.send_replace(lista.clone());
                incluir(&|estado| juntar(estado, &lista));
                // A lista só chega com a conexão de pé.
                if let Err(e) = guarda.esquecer_adiados(&lista) {
                    eprintln!("{e}");
                }
                self.publicar("dux://terminais", valor, |a| &mut a.terminais, &emitir);
            }
        };
        let espacos = async {
            loop {
                conectou.notified().await;
                let nome = json!({"name": "herdr-app"});
                match self.ligacao.chamar("doc.get", nome, PRAZO).await {
                    Ok(doc) => incluir(&|estado| semear(estado, &doc)),
                    Err(e) => eprintln!("Não deu para ler os espaços do Herdr: {e}"),
                }
            }
        };
        let vez = &scripts::VezDeDatar::default();
        let ler_runs = |pastas: Vec<String>| async move {
            let pedidos = caixa.codigos().await;
            scripts::runs_por(&fontes.herdr_runs, &pastas, &pedidos, vez).await
        };
        let leu_tarefas = Notify::new();
        tokio::join!(
            vigiar(
                |ligar| self.ligacao.nucleo.conectar(ligar),
                &self.conexao,
                ao_mudar
            ),
            espacos,
            volta::seguir(
                &ligou,
                || self.atual().conexao["ok"] == true,
                || self.ligacao.nucleo.idade(),
                || async {
                    let _marca = self.trazendo.marcar(TODOS);
                    volta::rodar(&fontes.herdr_retomar, &[]).await
                },
                |v| self.publicar("dux://volta", json!(v), |a| &mut a.volta, &emitir),
            ),
            seguir_tarefas(
                ouvir_pastas,
                ouvir_terminais,
                &self.tarefas,
                ler_runs,
                |v| {
                    self.publicar_tarefas(v, &emitir);
                    leu_tarefas.notify_one();
                },
            ),
            self.seguir_respostas(caixa, &leu_tarefas, ler_respostas, &emitir),
            seguir_limites(
                observar_pasta(fontes.core.join("pausas")),
                &self.limites,
                &self.pausas,
                || scripts::uso_por(&fontes.herdr_uso),
                || scripts::pendentes_por(&fontes.herdr_uso),
                || scripts::pausas_por(&fontes.herdr_uso),
                |v| self.publicar("dux://limites", v, |a| &mut a.limites, &emitir),
            ),
        );
    }
}

fn lista(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

#[cfg(test)]
pub(crate) mod tests {
    use std::cell::RefCell;
    use std::collections::BTreeMap;
    use std::fs;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
    use std::time::Duration;

    use tokio::time::{sleep, timeout};

    use super::*;
    use crate::dados::agora_ms;
    use crate::dados::estado::salvar;
    use crate::dados::organizacoes::{criar, escolher, mudar};
    use crate::dados::pedidos::Vivo;
    use crate::dados::pedidos::teste::{caixa, copia, lider, marcas, na_tela};
    use crate::dados::projetos::acrescentar;
    use crate::dados::teste::{Pasta, gravar, terminal};
    use crate::hc::ligacao::teste::{falso, registro};
    use crate::volta::teste::{chamadas, falso as falso_retomar, mandar};

    /// O `runs.json` da pasta ou, sem ele, as pastas que recebeu. Anota os códigos dos pedidos.
    const RUNS: &str = "
pasta = os.path.dirname(sys.argv[0])
open(pasta + '/codigos', 'w').write(os.environ['HERDR_RUNS_PEDIDOS'])
runs = pasta + '/runs.json'
print(open(runs).read() if os.path.exists(runs) else json.dumps(sys.argv[1:]))";

    /// Roda o painel inteiro com o hc e os scripts falsos até `passos` acabar. Os `passos` recebem
    /// os eventos emitidos até agora.
    pub(crate) async fn com_falsos(
        pasta: &Path,
        roteiro: Value,
        passos: impl AsyncFn(&Painel, &Guarda, &RefCell<Vec<(String, Value)>>),
    ) {
        com_falsos_e(pasta, roteiro, |_, _, _| {}, passos).await;
    }

    /// Como o `com_falsos`; `ao_emitir` roda dentro de cada evento.
    async fn com_falsos_e(
        pasta: &Path,
        roteiro: Value,
        ao_emitir: impl Fn(&Painel, &str, &Value),
        passos: impl AsyncFn(&Painel, &Guarda, &RefCell<Vec<(String, Value)>>),
    ) {
        let script = |nome: &str, codigo: &str| {
            let caminho = pasta.join(nome);
            let codigo = format!(
                "import json, os, sys\nopen(sys.argv[0] + '.vezes', 'a').write('x')\n{codigo}"
            );
            fs::write(&caminho, codigo).unwrap();
            caminho
        };
        let fontes = Fontes {
            herdr_runs: script("runs.py", RUNS),
            herdr_uso: script(
                "uso.py",
                "print('{}' if sys.argv[1:] == ['pausas'] else '[]')",
            ),
            herdr_retomar: falso_retomar(pasta),
            core: pasta.join("core"),
        };
        let painel = Painel::novo(falso(pasta, roteiro));
        let guarda = Guarda::abrir(pasta.join("estado.json"));
        let caixa = caixa(pasta);
        assert_eq!(painel.atual(), EstadoAtual::default());
        let vistos = RefCell::new(Vec::new());
        let emitir = |evento: &str, valor: &Value| {
            // Quem ouve o evento e pergunta o estado atual já o encontra lá.
            let atual = json!(painel.atual());
            assert_eq!(&atual[&evento["dux://".len()..]], valor, "{evento}");
            ao_emitir(&painel, evento, valor);
            vistos.borrow_mut().push((evento.to_owned(), valor.clone()));
        };
        tokio::select! {
            _ = painel.acompanhar(&guarda, &caixa, &fontes, emitir) => panic!("parou"),
            _ = passos(&painel, &guarda, &vistos) => {}
        }
    }

    pub(crate) async fn ate(o_que: &str, serve: impl Fn() -> bool) {
        let espera = async {
            while !serve() {
                sleep(Duration::from_millis(20)).await;
            }
        };
        // Folga para o Python dos falsos numa máquina ocupada.
        let fim = timeout(Duration::from_secs(30), espera).await;
        assert!(fim.is_ok(), "não aconteceu: {o_que}");
    }

    fn conexoes(vistos: &RefCell<Vec<(String, Value)>>) -> Vec<Value> {
        let vistos = vistos.borrow();
        let so = vistos.iter().filter(|(e, _)| e == "dux://conexao");
        so.map(|(_, v)| v["ok"].clone()).collect()
    }

    fn vezes(pasta: &Path) -> usize {
        fs::read(pasta.join("runs.py.vezes")).map_or(0, |v| v.len())
    }

    #[tokio::test]
    async fn abre_com_tudo_ligado() {
        let pasta = Pasta::nova();
        let [loja, padaria] = ["loja", "padaria"].map(|nome| {
            let projeto = pasta.join(nome);
            fs::create_dir(&projeto).unwrap();
            projeto.to_str().unwrap().to_owned()
        });
        let lider = json!({"address": "t1", "name": "cto-loja", "state": "live", "cwd": loja});
        let foto = json!({"channel": 5, "seq": 1, "terminals": [lider]});
        let sumiu = "C:/projetos/nao-existe";
        let espacos = json!([{"folder": padaria}, {"folder": sumiu}]);
        let doc = json!({"version": 1, "value": {"spaces": espacos}});
        let roteiro = json!({"respostas": {"events.subscribe": {"result": foto}, "doc.get": {"result": doc}}});
        com_falsos(&pasta, roteiro, async |painel, guarda, vistos| {
            ate("os dois projetos nas tarefas", || {
                let runs = &painel.atual().tarefas["runs"];
                runs.as_array().is_some_and(|r| r.len() == 2)
            })
            .await;
            assert!(painel.atual().tarefas["lido_em"].is_f64());
            assert_eq!(painel.atual().tarefas["ausentes"], json!([sumiu]));
            let limites = || {
                let vistos = vistos.borrow();
                vistos.iter().filter(|(e, _)| e == "dux://limites").count()
            };
            ate("os limites", || limites() == 3).await;
            let mut lidos = painel.atual().limites;
            assert!(lidos["pausas_em"].take().is_u64());
            let vazios = json!({"uso": [], "pendentes": [], "pausas": {}, "pausas_em": null, "erro": null, "erro_pausas": null});
            assert_eq!(lidos, vazios);
            painel.tentar_de_novo(Laco::Pausas);
            ate("a leitura só das pausas", || limites() == 4).await;
            let atual = painel.atual();
            assert_eq!(atual.conexao, json!({"ok": true, "erro": null}));
            assert_eq!(atual.terminais[0]["name"], "cto-loja");
            assert_eq!(guarda.estado().projetos, [&loja, &padaria, sumiu]);
            assert_eq!(conexoes(vistos), [true]);

            sleep(Duration::from_millis(500)).await;
            let antes = vezes(&pasta);
            painel.tentar_de_novo(Laco::Tarefas);
            ate("a leitura pedida", || vezes(&pasta) == antes + 1).await;
        })
        .await;
        // A conexão dos comandos é outra, e só pergunta o que precisa.
        let linhas = registro(&pasta);
        assert_eq!(linhas.iter().filter(|l| *l == "connect").count(), 2);
        let pedidos = linhas.iter().filter(|l| l.contains('{'));
        let mut pedidos: Vec<_> = pedidos.map(String::as_str).collect();
        pedidos.sort();
        assert_eq!(
            pedidos,
            [r#"doc.get {"name": "herdr-app"}"#, "events.subscribe {}"]
        );
    }

    /// Com a conexão de volta, a lista de antes da queda não pode dizer quem trabalha enquanto o disco grava.
    #[tokio::test]
    async fn a_lista_nova_vale_antes_das_gravacoes() {
        let pasta = Pasta::nova();
        let lider = json!({"address": "t1", "name": "cto-loja", "state": "live", "cwd": *pasta});
        let mut roteiro = ligado_ha(3_600_000);
        roteiro["respostas"]["events.subscribe"]["result"]["terminals"] = json!([lider]);
        let vivos = RefCell::new(Vec::new());
        let ao_emitir = |painel: &Painel, evento: &str, valor: &Value| {
            // O projeto do líder acaba de ir para o disco.
            if evento == "dux://projetos" && valor != &json!([]) {
                vivos.borrow_mut().push(painel.terminais.borrow().len());
            }
        };
        com_falsos_e(&pasta, roteiro, ao_emitir, async |painel, _, _| {
            ate("a lista", || !painel.atual().terminais.is_null()).await;
        })
        .await;
        assert_eq!(*vivos.borrow(), [1]);
    }

    #[test]
    fn um_erro_nao_esquece_as_pastas_das_tarefas() {
        let painel = Painel::novo(Nucleo::do_sistema());
        assert!(painel.pastas_das_tarefas().is_empty());
        let runs = json!([
            {"run": "login", "folder": "C:/projetos/loja"},
            {"run": "login-2", "folder": "C:/worktrees/loja-2"},
            {"run": "sem-pasta"},
        ]);
        painel.publicar_tarefas(json!({"runs": runs}), &|_, _| {});
        painel.publicar_tarefas(json!({"erro": "sem Python"}), &|_, _| {});
        assert_eq!(
            painel.pastas_das_tarefas(),
            ["C:/projetos/loja", "C:/worktrees/loja-2"]
        );
        assert_eq!(painel.atual().tarefas, json!({"erro": "sem Python"}));
        painel.publicar_tarefas(json!({"runs": []}), &|_, _| {});
        assert!(painel.pastas_das_tarefas().is_empty());
    }

    /// Um hc sem terminais nem espaços, ligado há tanto tempo.
    fn ligado_ha(uptime_ms: u64) -> Value {
        let foto = json!({"channel": 5, "seq": 1, "terminals": []});
        let doc = json!({"version": 1, "value": null});
        json!({"respostas": {"events.subscribe": {"result": foto}, "doc.get": {"result": doc}},
            "nucleo": {"pid": 1, "uptime_ms": uptime_ms}})
    }

    /// Tudo o que uma conexão nova pergunta já foi respondido: nada mais chama o hc.
    pub(crate) async fn ate_sossegar(painel: &Painel, pasta: &Path) {
        ate("a primeira leitura", || {
            let leu_espacos = registro(pasta).iter().any(|l| l.starts_with("doc.get"));
            leu_espacos && painel.atual().volta.is_object()
        })
        .await;
    }

    /// Os `rodando` do `dux://volta`, em ordem; `null` é cada conexão nova.
    fn voltas(vistos: &RefCell<Vec<(String, Value)>>) -> Vec<Value> {
        let vistos = vistos.borrow();
        let so = vistos.iter().filter(|(e, _)| e == "dux://volta");
        so.map(|(_, v)| v["rodando"].clone()).collect()
    }

    #[tokio::test]
    async fn abrir_liga_um_core_parado() {
        let pasta = Pasta::nova();
        fs::write(pasta.join("parado"), "").unwrap();
        com_falsos(&pasta, ligado_ha(3_600_000), async |painel, _, vistos| {
            ate("a conexão", || painel.atual().conexao["ok"] == true).await;
            assert_eq!(registro(&pasta)[0], "connect");
            assert_eq!(conexoes(vistos), [true]);
        })
        .await;
    }

    #[tokio::test]
    async fn core_parado_com_o_dux_aberto_espera_o_clique() {
        let pasta = Pasta::nova();
        com_falsos(&pasta, ligado_ha(3_600_000), async |painel, _, vistos| {
            ate_sossegar(painel, &pasta).await;
            let antes = registro(&pasta).len();
            fs::write(pasta.join("parado"), "").unwrap();
            for vez in 1..=3 {
                ate("outra tentativa", || registro(&pasta).len() == antes + vez).await;
            }
            sleep(Duration::from_millis(500)).await;
            assert_eq!(registro(&pasta)[antes..], ["server status"; 3]);
            let erro = painel.atual().conexao["erro"].clone();
            let parado = "O Herdr core está parado.";
            assert!(erro.as_str().unwrap().starts_with(parado), "{erro}");

            painel.tentar_de_novo(Laco::Conexao);
            ate("a conexão", || painel.atual().conexao["ok"] == true).await;
            assert_eq!(registro(&pasta)[antes + 3], "connect");
            assert_eq!(conexoes(vistos).last(), Some(&json!(true)));
        })
        .await;
    }

    #[tokio::test]
    async fn um_nucleo_novo_traz_os_lideres_uma_vez() {
        let trouxe = [json!(null), json!(true), json!(false)];
        let pasta = Pasta::nova();
        com_falsos(&pasta, ligado_ha(60_000), async |painel, _, vistos| {
            ate("o fim da volta", || voltas(vistos) == trouxe).await;
            assert_eq!(chamadas(&pasta), (vec![json!([])], 1));
            assert_eq!(painel.atual().volta["erro"], json!(null));
        })
        .await;

        let pasta = Pasta::nova();
        let antes = agora_ms();
        com_falsos(&pasta, ligado_ha(660_000), async |painel, _, vistos| {
            ate_sossegar(painel, &pasta).await;
            let mut volta = painel.atual().volta;
            let comecou = volta["nucleo_ms"].take().as_u64();
            let nada = json!({"rodando": false, "ate_ms": 0, "erro": null, "nucleo_ms": null});
            assert_eq!(volta, nada);
            let certo = antes - 660_000..=agora_ms() - 660_000;
            assert!(comecou.is_some_and(|c| certo.contains(&c)), "{comecou:?}");
            assert_eq!(voltas(vistos), [json!(null), json!(false)]);
            assert_eq!(chamadas(&pasta), (vec![], 0));
        })
        .await;
    }

    #[tokio::test]
    async fn a_conexao_refeita_com_o_script_rodando_nao_chama_outro() {
        let pasta = Pasta::nova();
        mandar(&pasta, Some("esperar"));
        com_falsos(&pasta, ligado_ha(60_000), async |painel, _, vistos| {
            ate("a chamada", || chamadas(&pasta).0.len() == 1).await;
            let script = pasta.join("retomar.py");
            let um_so = painel.retomar_lider(&script, "t1", Some(5)).await;
            assert_eq!(um_so.unwrap_err(), "Espere os líderes voltarem.");
            ate_sossegar(painel, &pasta).await;

            fs::write(pasta.join("parado"), "").unwrap();
            ate("a queda", || painel.atual().conexao["ok"] == false).await;
            painel.tentar_de_novo(Laco::Conexao);
            ate("a volta", || conexoes(vistos).last() == Some(&json!(true))).await;
            sleep(Duration::from_millis(500)).await;
            let comeco = [json!(null), json!(true)];
            assert_eq!(voltas(vistos), comeco);
            mandar(&pasta, None);
            // O fim, e a conexão que veio no meio.
            let fim = [json!(false), json!(null), json!(false)];
            let tudo = [&comeco[..], &fim].concat();
            ate("o fim da volta", || voltas(vistos).len() >= tudo.len()).await;
            sleep(Duration::from_secs(1)).await;
            assert_eq!(voltas(vistos), tudo);
            assert_eq!(chamadas(&pasta), (vec![json!([])], 1));
        })
        .await;
    }

    /// De uma pasta que o Dux não conhece: passando da guarda, não abre nada.
    fn um_cto() -> NovoLider {
        let pedido = json!({"pasta": "C:/loja", "sub": null, "tipo": "cto", "frente": "",
            "nome": "cto-loja", "mensagem": "Oi"});
        serde_json::from_value(pedido).unwrap()
    }

    #[tokio::test]
    async fn com_os_lideres_voltando_nao_se_retoma_nem_se_abre_um() {
        let pasta = Pasta::nova();
        let painel = Painel::novo(falso(&pasta, json!({"terminais": {}, "telas": {"": "$ "}})));
        let guarda = Guarda::abrir(pasta.join("estado.json"));
        let com = async |volta: Value| {
            *painel.atual.lock().unwrap() = EstadoAtual {
                conexao: json!({"ok": true}),
                volta,
                ..Default::default()
            };
            let script = pasta.join("retomar.py");
            let retomou = painel.retomar_lider(&script, "t1", Some(5)).await;
            let abriu = painel.abrir_lider(&guarda, &pasta, um_cto()).await;
            [retomou.unwrap_err(), abriu.unwrap_err()]
        };
        let parada = |ate_ms| json!({"rodando": false, "ate_ms": ate_ms, "erro": null});
        let rodando = json!({"rodando": true, "ate_ms": 0, "erro": null});
        // O segundo é o de quando outro chamou o script antes do Dux.
        for volta in [rodando, parada(agora_ms() + 60_000), json!(null)] {
            assert_eq!(com(volta.clone()).await, [ESPERE; 2], "{volta}");
        }
        assert!(registro(&pasta).is_empty());
        let depois = com(parada(agora_ms())).await;
        assert!(!depois.contains(&ESPERE.to_owned()), "{depois:?}");
    }

    #[tokio::test]
    async fn sem_a_conexao_nao_se_retoma_um() {
        let pasta = Pasta::nova();
        let painel = Painel::novo(falso(&pasta, json!({"terminais": {}, "telas": {"": "$ "}})));
        let volta = json!({"rodando": false, "ate_ms": 0, "erro": null});
        for (conexao, motivo) in [
            (json!(null), "Sem conexão com o Herdr."),
            (json!({"ok": false, "erro": "caiu"}), "caiu"),
        ] {
            *painel.atual.lock().unwrap() = EstadoAtual {
                conexao,
                volta: volta.clone(),
                ..Default::default()
            };
            let script = pasta.join("retomar.py");
            let fim = painel.retomar_lider(&script, "t1", Some(5));
            assert_eq!(fim.await.unwrap_err(), motivo);
        }
        assert!(registro(&pasta).is_empty());
    }

    /// Depois dos 5 minutos a tela já não diz que voltam, mas o script ainda pode digitar.
    #[tokio::test]
    async fn com_o_script_vivo_nao_se_retoma_nem_se_abre_um() {
        let pasta = Pasta::nova();
        mandar(&pasta, Some("esperar"));
        let mut roteiro = ligado_ha(60_000);
        roteiro["terminais"] = json!({});
        roteiro["telas"] = json!({"": "$ "});
        com_falsos(&pasta, roteiro, async |painel, guarda, vistos| {
            ate("a chamada", || chamadas(&pasta).0.len() == 1).await;
            let script = pasta.join("retomar.py");
            let pedir = async || {
                let demorou = json!({"rodando": false, "ate_ms": 0, "erro": "demorou"});
                painel.atual.lock().unwrap().volta = demorou;
                let retomou = painel.retomar_lider(&script, "t1", Some(5)).await;
                let abriu = painel.abrir_lider(guarda, &pasta, um_cto()).await;
                [retomou.unwrap_err(), abriu.unwrap_err()]
            };
            assert_eq!(pedir().await, [ESPERE; 2]);
            mandar(&pasta, None);
            ate("o fim", || voltas(vistos).last() == Some(&json!(false))).await;
            let depois = pedir().await;
            assert!(!depois.contains(&ESPERE.to_owned()), "{depois:?}");
        })
        .await;
    }

    /// O núcleo reinicia enquanto o `abrir_lider` espera pelos espaços: antes de o Dux saber, com ele perguntando a
    /// idade, com o script rodando, e depois dos 5 minutos dele.
    #[tokio::test]
    async fn com_os_lideres_voltando_na_espera_nao_se_abre_um() {
        let ligado = json!({"ok": true, "erro": null});
        let parada = json!({"rodando": false, "ate_ms": 0, "erro": null});
        let rodando = json!({"rodando": true, "ate_ms": 0, "erro": null});
        let mut fins = vec![];
        for (conexao, volta, vivo) in [
            (json!({"ok": false, "erro": "caiu"}), &parada, false),
            (ligado.clone(), &json!(null), false),
            (ligado.clone(), &rodando, false),
            (ligado.clone(), &parada, true),
        ] {
            let pasta = Pasta::nova();
            gravar(
                pasta.join("core/templates/cto.md"),
                "---\ncommand: claude\n---\n",
            );
            let mut roteiro = ligado_ha(3_600_000);
            roteiro["mudo"] = json!("doc.get");
            let painel = Painel::novo(falso(&pasta, roteiro));
            let guarda = Guarda::abrir(pasta.join("estado.json"));
            let loja = pasta.to_str().unwrap();
            let conhecer = |e: &mut EstadoDux| acrescentar(&mut e.projetos, loja);
            painel
                .mudar_projetos(&guarda, &|_, _| {}, conhecer)
                .unwrap();
            let por = |conexao: &Value, volta: &Value| {
                let mut atual = painel.atual.lock().unwrap();
                (atual.conexao, atual.volta) = (conexao.clone(), volta.clone());
            };
            por(&ligado, &parada);
            let reiniciar = async {
                let espera = || registro(&pasta).iter().any(|l| l.starts_with("doc.get"));
                ate("a espera pelos espaços", espera).await;
                por(&conexao, volta);
                let marca = vivo.then(|| painel.trazendo.marcar(TODOS));
                tokio::time::pause();
                tokio::time::advance(PRAZO + Duration::from_millis(1)).await;
                tokio::time::resume();
                marca
            };
            let pedido = NovoLider {
                pasta: loja.into(),
                ..um_cto()
            };
            let core = pasta.join("core");
            let abrir = painel.abrir_lider(&guarda, &core, pedido);
            let (fim, _marca) = tokio::join!(abrir, reiniciar);
            let abriu = registro(&pasta).iter().any(|l| l.starts_with("run "));
            fins.push((fim.map(|l| l.nome), abriu));
        }
        let recusa = |motivo: &str| (Err(motivo.to_owned()), false);
        assert_eq!(fins, ["caiu", ESPERE, ESPERE, ESPERE].map(recusa));
    }

    /// O script só tenta uma vez: fechar o Dux no meio não pode pará-lo.
    #[tokio::test]
    async fn largar_o_painel_nao_para_o_script() {
        let pasta = Pasta::nova();
        mandar(&pasta, Some("esperar"));
        com_falsos(&pasta, ligado_ha(60_000), async |_, _, _| {
            ate("a chamada", || chamadas(&pasta).0.len() == 1).await;
        })
        .await;
        sleep(Duration::from_millis(500)).await;
        assert_eq!(chamadas(&pasta).1, 0);
        mandar(&pasta, None);
        ate("o fim do script", || chamadas(&pasta).1 == 1).await;
    }

    #[test]
    fn so_avisa_e_grava_se_a_lista_mudou() {
        let pasta = Pasta::nova();
        let arquivo = pasta.join("estado.json");
        let guarda = Guarda::abrir(arquivo.clone());
        let painel = Painel::novo(Nucleo::do_sistema());
        let mut ouvir = painel.projetos.subscribe();
        let emitidos = RefCell::new(Vec::new());
        // Se avisou quem lê as tarefas, com quantos projetos, e o que foi emitido.
        let mut mudar = |mudar: &dyn Fn(&mut EstadoDux)| {
            let emitir = |evento: &str, valor: &Value| {
                let evento = evento.strip_prefix("dux://").unwrap();
                assert_eq!(&json!(painel.atual())[evento], valor);
                emitidos.borrow_mut().push(json!({evento: valor}));
            };
            painel.mudar_projetos(&guarda, &emitir, mudar).unwrap();
            let avisou = ouvir.has_changed().unwrap();
            let quantos = ouvir.borrow_and_update().len();
            (avisou, quantos, emitidos.take())
        };
        let somar =
            |pasta: &'static str| move |e: &mut EstadoDux| acrescentar(&mut e.projetos, pasta);
        let projetos = |lista: &[&str]| json!({"projetos": lista});
        assert_eq!(
            mudar(&somar("C:/loja")),
            (true, 1, vec![projetos(&["C:/loja"])])
        );
        fs::remove_file(&arquivo).unwrap();
        assert_eq!(mudar(&somar("c:\\Loja\\")), (false, 1, vec![]));
        assert!(!arquivo.exists(), "gravou sem mudança");
        assert_eq!(
            mudar(&somar("C:/padaria")),
            (true, 2, vec![projetos(&["C:/loja", "C:/padaria"])])
        );

        let tirados = json!({"tirados": {"c:/loja": 5000}});
        let tirou = mudar(&|e| tirar(e, "C:/loja", 5000));
        assert_eq!(
            tirou,
            (true, 1, vec![projetos(&["C:/padaria"]), tirados.clone()])
        );
        // Um que só aparece pelas worktrees nunca esteve na lista.
        let tirou = mudar(&|e| tirar(e, "C:/doca", 6000));
        assert_eq!(
            tirou,
            (
                false,
                1,
                vec![json!({"tirados": {"c:/doca": 6000, "c:/loja": 5000}})]
            )
        );
        assert_eq!(
            mudar(&|e| devolver(e, "C:/loja")),
            (
                true,
                2,
                vec![
                    projetos(&["C:/padaria", "C:/loja"]),
                    json!({"tirados": {"c:/doca": 6000}})
                ]
            )
        );
        let gravado = Guarda::abrir(arquivo).estado();
        assert_eq!(gravado.projetos, ["C:/padaria", "C:/loja"]);
        assert_eq!(gravado.tirados, BTreeMap::from([("c:/doca".into(), 6000)]));
    }

    /// Um Dux com `loja` em Pessoal, `padaria` em Empresa e estes terminais. Cada passo devolve o que respondeu e os
    /// eventos que saíram, já conferidos com o `atual`.
    struct ComOrganizacoes {
        painel: Painel,
        guarda: Guarda,
        eventos: RefCell<Vec<(String, Value)>>,
        pasta: Pasta,
    }

    impl ComOrganizacoes {
        fn com(terminais: Vec<Value>) -> ComOrganizacoes {
            let pasta = Pasta::nova();
            let projetos = ["C:/projetos/loja", "C:/projetos/padaria"];
            let mut estado = EstadoDux {
                projetos: projetos.map(str::to_owned).into(),
                ..Default::default()
            };
            criar(&mut estado.organizacoes, "Empresa").unwrap();
            mover(&mut estado.organizacoes, projetos[1], "empresa").unwrap();
            salvar(&pasta.join("estado.json"), &estado).unwrap();
            let painel = Painel::novo(Nucleo::do_sistema());
            let terminais = terminais.into_iter().map(terminal);
            painel.terminais.send_replace(terminais.collect());
            ComOrganizacoes {
                painel,
                guarda: Guarda::abrir(pasta.join("estado.json")),
                eventos: Default::default(),
                pasta,
            }
        }

        fn emitir(&self) -> impl Fn(&str, &Value) {
            |evento, valor| {
                let evento = evento.strip_prefix("dux://").unwrap();
                assert_eq!(&json!(self.painel.atual())[evento], valor);
                let visto = (evento.to_owned(), valor.clone());
                self.eventos.borrow_mut().push(visto);
            }
        }

        fn eventos(&self) -> Vec<String> {
            self.eventos.take().into_iter().map(|(e, _)| e).collect()
        }

        /// O que está no disco, que é o mesmo da memória.
        fn gravado(&self) -> EstadoDux {
            let gravado = Guarda::abrir(self.pasta.join("estado.json")).estado();
            assert_eq!(gravado, self.guarda.estado());
            gravado
        }

        fn de(&self, pasta: &str) -> Option<String> {
            self.gravado().organizacoes.projetos.get(pasta).cloned()
        }

        fn conhecer(&self, pasta: Option<&str>, org: Option<&str>) -> Option<String> {
            let escolhida = pasta.map(PathBuf::from);
            let conhecer = |org| {
                self.painel
                    .conhecer_pasta(&self.guarda, &self.emitir(), escolhida, org)
            };
            conhecer(org).unwrap()
        }

        fn mover(&self, pasta: &str, id: &str) -> Result<(), String> {
            self.painel
                .mover_projeto(&self.guarda, &self.emitir(), pasta, id)
        }

        fn desfazer(&self, pasta: &str, antes: &BTreeMap<String, String>) -> Result<(), String> {
            self.painel
                .desfazer_mover(&self.guarda, &self.emitir(), pasta, antes)
        }

        fn apagar(&self, id: &str) -> Result<(), String> {
            self.painel
                .apagar_organizacao(&self.guarda, &self.emitir(), id)
        }

        fn mudar<T>(
            &self,
            f: impl Fn(&mut Organizacoes) -> Result<T, String>,
        ) -> Result<T, String> {
            self.painel
                .mudar_organizacoes(&self.guarda, &self.emitir(), f)
        }
    }

    #[test]
    fn cada_mudanca_de_organizacao_grava_e_avisa_uma_vez() {
        let dux = ComOrganizacoes::com(vec![]);
        let antes = dux.gravado();
        assert_eq!(dux.mudar(|o| criar(o, "Doca")).unwrap(), "doca");
        assert_eq!(dux.eventos(), ["organizacoes"]);
        dux.mudar(|o| mudar(o, "doca", "Horta", 7)).unwrap();
        dux.mudar(|o| {
            escolher(o, Some("doca".into()));
            Ok(())
        })
        .unwrap();
        let publicado = dux.eventos.borrow().last().unwrap().1.clone();
        assert_eq!(
            publicado,
            json!({"lista": [{"id": "pessoal", "nome": "Pessoal", "cor": 0},
                {"id": "empresa", "nome": "Empresa", "cor": 1}, {"id": "doca", "nome": "Horta", "cor": 7}],
                "projetos": {"c:/projetos/padaria": "empresa"}, "na_tela": "doca"})
        );
        assert_eq!(dux.eventos().len(), 2);
        assert_eq!(json!(dux.gravado().organizacoes), publicado);
        // O que não muda nada, ou é recusado, não grava nem avisa.
        dux.mudar(|o| mudar(o, "doca", "Horta", 7)).unwrap();
        assert!(dux.mudar(|o| criar(o, "horta")).is_err());
        assert!(dux.eventos().is_empty());
        dux.apagar("doca").unwrap();
        assert_eq!(dux.eventos(), ["organizacoes"]);
        assert_eq!(dux.gravado(), antes);
    }

    #[test]
    fn um_projeto_com_lider_aberto_nao_muda_de_organizacao() {
        let lider =
            |pasta: &str| json!({"address": pasta, "state": "live", "name": "cto-x", "cwd": pasta});
        let dux = ComOrganizacoes::com(vec![
            lider("C:\\Projetos\\Loja\\marketing"),
            lider("C:/doca/a/b"),
            lider("C:/projetos/padaria2"),
            json!({"address": "t4", "state": "finished", "name": "cto-x", "cwd": "C:/projetos/padaria"}),
            json!({"address": "t5", "state": "live", "name": "login-dev-claude", "cwd": "C:/projetos/padaria"}),
        ]);
        let antes = dux.gravado();
        // Numa frente, e bem mais fundo.
        for pasta in [
            "C:/projetos/loja",
            "c:\\projetos\\loja\\Marketing\\",
            "C:/doca",
            "C:/",
        ] {
            let erro = dux.mover(pasta, "empresa").unwrap_err();
            assert_eq!(
                erro, "Feche o líder deste projeto antes de mover.",
                "{pasta}"
            );
        }
        let sumiu = dux.mover("C:/projetos/padaria", "x").unwrap_err();
        assert_eq!(sumiu, "Esta organização não existe mais.");
        assert!(dux.eventos().is_empty());
        assert_eq!(dux.gravado(), antes);

        dux.mover("C:/projetos/padaria", "pessoal").unwrap();
        assert_eq!(dux.eventos(), ["organizacoes"]);
        assert_eq!(dux.de("c:/projetos/padaria").unwrap(), "pessoal");
    }

    #[test]
    fn desfazer_grava_e_avisa_uma_vez_e_nao_com_um_lider_aberto() {
        let dux = ComOrganizacoes::com(vec![]);
        for dentro in ["C:/projetos/loja/site", "C:/projetos/loja/a/b"] {
            dux.mover(dentro, "empresa").unwrap();
        }
        let antes = dux.gravado();
        dux.mover("C:/projetos/loja", "empresa").unwrap();
        let movido = dux.gravado();
        dux.eventos();
        let registros = &antes.organizacoes.projetos;
        // Um que abriu depois, bem no fundo.
        let lider = json!({"address": "t1", "state": "live", "name": "cto-x", "cwd": "C:/projetos/loja/a/b"});
        dux.painel.terminais.send_replace(vec![terminal(lider)]);
        let erro = dux.desfazer("C:/projetos/loja", registros).unwrap_err();
        assert_eq!(erro, "Feche o líder deste projeto antes de mover.");
        assert!(dux.eventos().is_empty());
        assert_eq!(dux.gravado(), movido);

        dux.painel.terminais.send_replace(vec![]);
        dux.desfazer("C:/projetos/loja", registros).unwrap();
        assert_eq!(dux.eventos(), ["organizacoes"]);
        assert_eq!(dux.gravado(), antes);
    }

    #[test]
    fn apagar_nao_conta_os_projetos_que_sairam_da_lista() {
        let dux = ComOrganizacoes::com(vec![]);
        let recusa = "Mova os projetos dela antes.";
        assert_eq!(dux.apagar("empresa").unwrap_err(), recusa);
        dux.mover("C:/projetos/loja", "empresa").unwrap();
        let padaria = "C:/projetos/padaria";
        let mudar = |f: &dyn Fn(&mut EstadoDux)| {
            dux.painel
                .mudar_projetos(&dux.guarda, &dux.emitir(), f)
                .unwrap();
        };
        mudar(&|e| tirar(e, padaria, 5000));
        // Ainda há a loja, e a padaria não perde o registro à toa.
        assert_eq!(dux.apagar("empresa").unwrap_err(), recusa);
        assert_eq!(dux.de("c:/projetos/padaria").unwrap(), "empresa");
        dux.mover("C:/projetos/loja", "pessoal").unwrap();
        dux.apagar("empresa").unwrap();
        mudar(&|e| devolver(e, padaria));
        assert_eq!(dux.gravado().organizacoes.lista.len(), 1);
        assert_eq!(dux.de("c:/projetos/padaria").unwrap(), "pessoal");
    }

    #[test]
    fn a_pasta_escolhida_entra_na_organizacao_so_se_e_nova() {
        let dux = ComOrganizacoes::com(vec![]);
        let antes = dux.gravado();
        assert_eq!(dux.conhecer(None, Some("empresa")), None);
        // Uma conhecida volta escrita como na lista.
        let conhecida = dux.conhecer(Some("c:\\projetos\\Loja"), Some("empresa"));
        assert_eq!(conhecida.unwrap(), "C:/projetos/loja");
        assert!(dux.eventos().is_empty());
        assert_eq!(dux.gravado(), antes);

        // A organização antes: senão, o projeto apareceria um instante em Pessoal.
        let nova = dux.conhecer(Some("C:/projetos/Doca"), Some("empresa"));
        assert_eq!(nova.unwrap(), "C:/projetos/Doca");
        assert_eq!(dux.eventos(), ["organizacoes", "projetos"]);
        assert_eq!(dux.de("c:/projetos/doca").unwrap(), "empresa");

        // Dentro de uma conhecida, sem organização, ou com uma que não existe.
        for (pasta, org) in [
            ("C:/projetos/loja/site", Some("empresa")),
            ("C:/projetos/horta", None),
            ("C:/projetos/jardim", Some("x")),
        ] {
            dux.conhecer(Some(pasta), org).unwrap();
            assert_eq!(dux.eventos(), ["projetos"], "{pasta}");
            assert_eq!(dux.de(pasta), None);
        }
    }

    #[test]
    fn uma_pasta_tirada_da_lista_volta_na_organizacao_dela() {
        let dux = ComOrganizacoes::com(vec![]);
        dux.mudar(|o| criar(o, "Doca")).unwrap();
        let tirar = |e: &mut EstadoDux| tirar(e, "C:/projetos/padaria", 5000);
        dux.painel
            .mudar_projetos(&dux.guarda, &dux.emitir(), tirar)
            .unwrap();
        dux.conhecer(Some("C:/projetos/padaria"), Some("doca"));
        assert_eq!(dux.de("c:/projetos/padaria").unwrap(), "empresa");
        assert_eq!(dux.gravado().projetos.len(), 2);
    }

    #[tokio::test]
    async fn os_projetos_saem_ao_abrir_e_quando_um_lider_traz_uma_pasta() {
        let pasta = Pasta::nova();
        let mut estado = EstadoDux {
            projetos: vec!["C:/padaria".into()],
            ..Default::default()
        };
        criar(&mut estado.organizacoes, "Empresa").unwrap();
        mover(&mut estado.organizacoes, "C:/padaria", "empresa").unwrap();
        escolher(&mut estado.organizacoes, Some("empresa".into()));
        salvar(&pasta.join("estado.json"), &estado).unwrap();
        let lider = json!({"address": "t1", "name": "cto-loja", "state": "live", "cwd": "C:/loja"});
        let foto = json!({"channel": 5, "seq": 1, "terminals": [lider]});
        // Os espaços chegam por último, e não trazem nada que o Dux já não conheça.
        let espacos = json!([{"folder": "c:\\Loja\\"}, {"folder": "C:/padaria"}]);
        let doc = json!({"version": 1, "value": {"spaces": espacos}});
        let roteiro = json!({"respostas": {"events.subscribe": {"result": foto}, "doc.get": {"result": doc}}});
        com_falsos(&pasta, roteiro, async |painel, _, vistos| {
            ate("os terminais", || painel.atual().terminais.is_array()).await;
            ate("os espaços", || {
                registro(&pasta).iter().any(|l| l.starts_with("doc.get"))
            })
            .await;
            sleep(Duration::from_millis(500)).await;
            let vistos = vistos.borrow();
            let projetos = vistos.iter().filter(|(e, _)| e == "dux://projetos");
            let projetos: Vec<_> = projetos.map(|(_, v)| v.clone()).collect();
            assert_eq!(
                projetos,
                [json!(["C:/padaria"]), json!(["C:/padaria", "C:/loja"])]
            );
            let orgs = vistos.iter().filter(|(e, _)| e == "dux://organizacoes");
            let orgs: Vec<_> = orgs.map(|(_, v)| v.clone()).collect();
            assert_eq!(orgs, [json!(estado.organizacoes)]);
        })
        .await;
    }

    #[tokio::test]
    async fn um_tirado_nao_volta_com_os_espacos_ao_abrir() {
        let pasta = Pasta::nova();
        let projeto = pasta.join("loja");
        fs::create_dir(&projeto).unwrap();
        let projeto = projeto.to_str().unwrap();
        let mut estado = EstadoDux::default();
        tirar(&mut estado, projeto, 5000);
        salvar(&pasta.join("estado.json"), &estado).unwrap();
        let foto = json!({"channel": 5, "seq": 1, "terminals": []});
        let doc = json!({"version": 1, "value": {"spaces": [{"folder": projeto}]}});
        let roteiro = json!({"respostas": {"events.subscribe": {"result": foto}, "doc.get": {"result": doc}}});
        com_falsos(&pasta, roteiro, async |painel, guarda, _| {
            let tirados = json!(estado.tirados);
            ate("os tirados", || painel.atual().tirados == tirados).await;
            ate("os espaços", || {
                registro(&pasta).iter().any(|l| l.starts_with("doc.get"))
            })
            .await;
            sleep(Duration::from_millis(500)).await;
            assert!(guarda.estado().projetos.is_empty());
        })
        .await;
    }

    #[tokio::test]
    async fn um_projeto_com_lider_vivo_nao_sai() {
        let pasta = Pasta::nova();
        let estado = EstadoDux {
            projetos: vec!["C:/loja".into(), "C:/padaria".into(), "C:/doca".into()],
            ..Default::default()
        };
        salvar(&pasta.join("estado.json"), &estado).unwrap();
        let terminais = json!([
            {"address": "t1", "state": "live", "name": "cmo-loja", "cwd": "C:\\Loja\\marketing"},
            {"address": "t2", "state": "finished", "name": "cto-padaria", "cwd": "C:/padaria"},
            // Só a pasta dela começa igual.
            {"address": "t3", "state": "live", "name": "cto-doca", "cwd": "C:/x", "labels": {"herdr.project": "C:/doca-2"}},
        ]);
        let foto = json!({"channel": 5, "seq": 1, "terminals": terminais});
        let roteiro = json!({"respostas": {"events.subscribe": {"result": foto}}});
        com_falsos(&pasta, roteiro, async |painel, guarda, _| {
            ate("os terminais", || painel.atual().terminais.is_array()).await;
            let tirar = |pasta| painel.tirar_projeto(guarda, &|_, _| {}, pasta, 5000);
            for recusado in ["C:/loja", "c:\\loja\\Marketing\\", "C:/doca-2"] {
                let erro = tirar(recusado).unwrap_err();
                assert!(erro.contains("líder"), "{erro}");
            }
            assert!(guarda.estado().tirados.is_empty());
            for sai in ["C:/padaria", "C:/doca"] {
                tirar(sai).unwrap();
            }
            assert_eq!(guarda.estado().tirados.len(), 2);
        })
        .await;
    }

    #[tokio::test]
    async fn esquece_os_adiados_de_quem_nao_existe_mais() {
        let pasta = Pasta::nova();
        let depois = [("t1", 1), ("t2", 2), ("t9", 9), ("modelo:login-back", 3)];
        let estado = EstadoDux {
            responder_depois: depois.map(|(c, n)| (c.to_owned(), n)).into(),
            ..Default::default()
        };
        salvar(&pasta.join("estado.json"), &estado).unwrap();
        let terminais = json!([
            {"address": "t1", "state": "live"},
            {"address": "t2", "state": "finished"},
        ]);
        let foto = json!({"channel": 5, "seq": 1, "terminals": terminais});
        let roteiro = json!({"respostas": {"events.subscribe": {"result": foto}}});
        fs::write(pasta.join("parado"), "não liga").unwrap();
        com_falsos(&pasta, roteiro, async |painel, guarda, _| {
            // Sem conexão ninguém sabe quem existe.
            ate("a falha", || painel.atual().conexao["ok"] == false).await;
            assert_eq!(guarda.estado(), estado);
            fs::write(pasta.join("parado"), "").unwrap();
            painel.tentar_de_novo(Laco::Conexao);
            ate("a lista", || painel.atual().terminais.is_array()).await;
            let ficam: Vec<_> = guarda.estado().responder_depois.into_keys().collect();
            assert_eq!(ficam, ["modelo:login-back", "t1", "t2"]);
        })
        .await;
        let gravado = Guarda::abrir(pasta.join("estado.json")).estado();
        assert_eq!(gravado.responder_depois.len(), 3);
    }

    /// Dois líderes, `t1` e `t2`, com estes status, e um hc que aceita tudo.
    fn com_lideres(pasta: &Path, status: [&str; 2]) -> Painel {
        let [a, b] = status.map(|s| json!({"state": s}));
        let terminais = json!({
            "t1": {"address": "t1", "state": "live", "created_ms": 5, "status": a},
            "t2": {"address": "t2", "state": "live", "created_ms": 5, "status": b},
        });
        let envios = json!([{"result": {"started": true}}]);
        Painel::novo(falso(
            pasta,
            json!({"terminais": terminais, "envios": envios}),
        ))
    }

    fn vivo_em(terminal: &str) -> Vivo {
        Vivo {
            terminal: terminal.into(),
            created_ms: Some(5),
        }
    }

    /// Os terminais que receberam um texto, em ordem.
    fn receberam(pasta: &Path) -> Vec<String> {
        let linhas = registro(pasta);
        let envios = linhas
            .iter()
            .filter_map(|l| l.strip_prefix("terminal.send "));
        let mut quem: Vec<_> = envios
            .map(|e| {
                let envio: Value = serde_json::from_str(e).unwrap();
                assert!(envio.get("force").is_none(), "{envio}");
                envio["terminal"].as_str().unwrap().to_owned()
            })
            .collect();
        quem.sort();
        quem
    }

    fn estados(pedido: &Value) -> Vec<&str> {
        let envios = pedido["mensagens"][0]["envios"].as_object().unwrap();
        let codigos = pedido["destinos"].as_array().unwrap().iter();
        let codigos = codigos.map(|d| d["codigo"].as_str().unwrap());
        codigos
            .map(|c| envios[c]["estado"].as_str().unwrap())
            .collect()
    }

    #[tokio::test]
    async fn um_lider_recusa_e_o_outro_recebe() {
        let pasta = Pasta::nova();
        let painel = com_lideres(&pasta, ["blocked", "working"]);
        let caixa = caixa(&pasta);
        let vistos = RefCell::new(Vec::new());
        let emitir = |evento: &str, valor: &Value| {
            assert_eq!((evento, &painel.atual().pedidos), ("dux://pedidos", valor));
            // O disco já sabe o que a tela mostra.
            let gravado = fs::read(pasta.join("pedidos.json")).unwrap();
            let gravado: Value = serde_json::from_slice(&gravado).unwrap();
            assert_eq!(gravado["lista"], valor["lista"]);
            vistos.borrow_mut().push(valor["lista"][0].clone());
        };
        let dois = vec![lider("t1", &pasta), lider("t2", &pasta)];
        let criar = painel.escrever_pedido(&caixa, &emitir, |p| p.criar("Oi", dois, 1000));
        let (id, saidas) = criar.await.unwrap();
        assert_eq!(estados(&vistos.borrow()[0]), ["enviando", "enviando"]);
        assert!(registro(&pasta).is_empty(), "mandou antes da hora");
        assert!(pasta.join("regras/pedidos.md").exists());
        let releu = timeout(Duration::ZERO, painel.tarefas.notified()).await;
        assert!(releu.is_ok(), "não pediu as tarefas");

        let [a, b] = <[Saida; 2]>::try_from(saidas).unwrap();
        tokio::join!(
            painel.entregar(&caixa, &emitir, a),
            painel.entregar(&caixa, &emitir, b)
        );
        assert_eq!(receberam(&pasta), ["t2"]);
        let pedido = na_tela(&caixa.para_a_tela(), &id);
        assert_eq!(estados(&pedido), ["recusado", "enviado"]);
        assert_eq!(vistos.borrow().len(), 3);
        assert_eq!(vistos.borrow()[2], pedido);
    }

    #[tokio::test]
    async fn sem_gravar_nada_e_enviado() {
        for preso in ["pedidos.json", "regras"] {
            let pasta = Pasta::nova();
            let painel = com_lideres(&pasta, ["idle", "idle"]);
            let caixa = caixa(&pasta);
            // Uma pasta no lugar do arquivo, ou um arquivo no lugar da pasta.
            match preso {
                "regras" => fs::write(pasta.join(preso), "").unwrap(),
                _ => fs::create_dir(pasta.join(preso)).unwrap(),
            }
            let emitir = |_: &str, _: &Value| panic!("emitiu");
            let um = vec![lider("t1", &pasta)];
            let fim = painel.escrever_pedido(&caixa, &emitir, |p| p.criar("Oi", um, 1000));
            assert!(fim.await.unwrap_err().contains(preso), "{preso}");
            assert_eq!(caixa.para_a_tela()["lista"], json!([]));
            assert!(registro(&pasta).is_empty());
        }
    }

    #[tokio::test]
    async fn dois_cliques_em_tentar_de_novo_mandam_um() {
        let pasta = Pasta::nova();
        let painel = com_lideres(&pasta, ["blocked", "idle"]);
        let caixa = caixa(&pasta);
        let emitir = |_: &str, _: &Value| {};
        let um = vec![lider("t1", &pasta)];
        let criar = painel.escrever_pedido(&caixa, &emitir, |p| p.criar("Oi", um, 1000));
        let (id, mut saidas) = criar.await.unwrap();
        painel.entregar(&caixa, &emitir, saidas.remove(0)).await;
        // O líder foi reaberto em outro terminal.
        let vivo = vivo_em("t2");
        let clique = async || {
            let (id, vivo) = (id.clone(), vivo.clone());
            let tentar = move |p: &mut Pedidos| p.tentar(&id, 1, &id, &vivo, 2000);
            let saidas = painel.escrever_pedido(&caixa, &emitir, tentar).await?;
            for saida in saidas {
                painel.entregar(&caixa, &emitir, saida).await;
            }
            Ok::<_, String>(())
        };
        let (a, b) = tokio::join!(clique(), clique());
        assert!(a.is_ok() && b.is_err(), "{a:?} {b:?}");
        assert!(clique().await.is_err(), "mandou de novo o que chegou");
        assert_eq!(receberam(&pasta), ["t2"]);
        assert_eq!(estados(&na_tela(&caixa.para_a_tela(), &id)), ["enviado"]);
    }

    /// Do disco à tela: a resposta gravada antes de abrir, a que chega depois e o resumo da tarefa.
    #[tokio::test]
    async fn as_respostas_chegam_com_a_leitura_das_tarefas() {
        let pasta = Pasta::nova();
        let loja = pasta.join("Padaria Ção");
        let respostas = loja.join(".herdr").join("pedidos");
        fs::create_dir_all(&respostas).unwrap();
        let estado = EstadoDux {
            projetos: vec![loja.to_str().unwrap().into()],
            ..Default::default()
        };
        salvar(&pasta.join("estado.json"), &estado).unwrap();
        let nela = lider("t1", &loja);
        let criar = |p: &mut Pedidos| {
            let (id, _) = p.criar("Oi", vec![nela], 1000)?;
            p.falar(&id, "E aí?", &[(id.clone(), vivo_em("t1"))].into(), 9000)?;
            Ok(id)
        };
        let id = caixa(&pasta).mudar(|_| {}, criar).await.unwrap();
        fs::write(respostas.join(format!("{id}-1.md")), "São 3.").unwrap();

        let foto = json!({"channel": 5, "seq": 1, "terminals": []});
        let roteiro = json!({"respostas": {"events.subscribe": {"result": foto}}});
        com_falsos(&pasta, roteiro, async |painel, _, _| {
            let texto = |n: u32| {
                let pedido = &painel.atual().pedidos["lista"][0];
                pedido["respostas"][format!("{id}-{n}")]["texto"].clone()
            };
            ate("a primeira resposta", || texto(1) == "São 3.").await;
            assert_eq!(fs::read_to_string(pasta.join("codigos")).unwrap(), id);
            let runs = json!([{"run": "vitrine", "dir": "C:/r", "folder": loja, "pedidos": [id],
                "resumo": {"arquivo": "r", "texto": "Pronto.", "em": 1766000000.5}}]);
            fs::write(pasta.join("runs.json"), runs.to_string()).unwrap();
            fs::write(respostas.join(format!("{id}-2.md")), "Falta pouco.").unwrap();
            ate("a segunda resposta e o resumo", || {
                let resumos = &painel.atual().pedidos["lista"][0]["resumos"];
                texto(2) == "Falta pouco." && resumos["C:/r"]["texto"] == "Pronto."
            })
            .await;
        })
        .await;
        // Nada saiu sozinho: as duas mensagens que estavam saindo ficaram como estão.
        assert!(receberam(&pasta).is_empty());
        let pedido = na_tela(&caixa(&pasta).para_a_tela(), &id);
        assert_eq!(estados(&pedido), ["incerto"]);
        assert_eq!(pedido["respostas"].as_object().unwrap().len(), 2);
    }

    /// Um disco de rede que caiu: as respostas dos outros chegam, e ele não prende uma thread por leitura.
    /// Quando ele volta, a resposta dele entra sem esperar por outro evento.
    #[tokio::test]
    async fn um_disco_preso_nao_prende_as_outras_respostas() {
        let pasta = Pasta::nova();
        let painel = Painel::novo(falso(&pasta, json!({})));
        let caixa = caixa(&pasta);
        const LOJA: &str = "C:/projetos/loja";
        const REDE: &str = "//servidor/times/loja";
        let destinos = [LOJA, REDE, "//servidor/times/doca"].map(|p| lider(p, Path::new(p)));
        let criar = |p: &mut Pedidos| p.criar("Oi", destinos.into(), 1000);
        caixa.mudar(|_| {}, criar).await.unwrap();

        let (soltar, preso) = std::sync::mpsc::channel::<()>();
        let preso = Arc::new(Mutex::new(preso));
        let lidos = Arc::new([const { AtomicUsize::new(0) }; 2]);
        let contar = lidos.clone();
        let ler = move |procurar: &AProcurar| {
            let na_rede = procurar.contains_key(REDE);
            contar[usize::from(na_rede)].fetch_add(1, SeqCst);
            if na_rede {
                _ = preso.lock().unwrap().recv();
            }
            let marcas = procurar.values().flat_map(marcas);
            marcas.map(|m| (m.clone(), copia("Sim."))).collect()
        };
        let quantas = || {
            let respostas = &painel.atual().pedidos["lista"][0]["respostas"];
            respostas.as_object().map_or(0, |r| r.len())
        };
        let vezes = |disco: usize| lidos[disco].load(SeqCst);
        let leu_tarefas = Notify::new();
        let passos = async {
            leu_tarefas.notify_one();
            ate("a resposta do disco bom", || quantas() == 1).await;
            tokio::time::pause();
            tokio::time::advance(Duration::from_secs(60)).await;
            tokio::time::resume();
            for vez in 2..5 {
                leu_tarefas.notify_one();
                ate("outra leitura do disco bom", || vezes(0) == vez).await;
            }
            assert_eq!(vezes(1), 1, "prendeu mais uma thread");
            // O disco voltou, e nenhum evento chega.
            drop(soltar);
            ate("a resposta atrasada", || quantas() == 3).await;
            // Mais uma leitura só nele, pelo que foi gravado enquanto isso.
            ate("a leitura que ele perdeu", || vezes(1) == 2).await;
            sleep(Duration::from_millis(200)).await;
            assert_eq!((vezes(0), vezes(1)), (4, 2));
        };
        tokio::select! {
            _ = painel.seguir_respostas(&caixa, &leu_tarefas, ler, &|_, _| {}) => panic!("parou"),
            _ = passos => {}
        }
    }

    /// O runtime do Tauri exige `Send`.
    #[test]
    fn acompanhar_e_send() {
        fn exige_send(_: impl Future + Send) {}
        let _ = |painel: &Painel, guarda: &Guarda, caixa: &Caixa, fontes: &Fontes, saida: Saida| {
            exige_send(painel.acompanhar(guarda, caixa, fontes, |_, _| {}));
            exige_send(painel.entregar(caixa, &|_, _| {}, saida));
            exige_send(painel.retomar_lider(&fontes.herdr_retomar, "t1", None));
        };
    }

    /// Um painel conectado, que já leu tudo, com estas tarefas.
    fn com_tarefas(runs: Value) -> Painel {
        let painel = Painel::novo(Nucleo::do_sistema());
        *painel.atual.lock().unwrap() = EstadoAtual {
            conexao: json!({"ok": true}),
            terminais: json!([]),
            tarefas: json!({"runs": runs}),
            limites: json!({"pendentes": []}),
            ..Default::default()
        };
        painel
    }

    /// Uma tarefa entregue na pasta, e como a leitura a dá.
    fn entregue(pasta: &Path, nome: &str) -> (String, Value) {
        let dir = pasta.join(".herdr").join("runs").join(nome);
        gravar(dir.join("back.md"), "Pronto.");
        let roles = json!([{"role": "back", "label": "Back"}]);
        let run =
            json!({"run": nome, "dir": dir, "folder": pasta, "project": pasta, "roles": roles});
        (dir.to_str().unwrap().to_owned(), run)
    }

    #[test]
    fn sem_saber_quem_trabalha_nao_arquiva() {
        let pasta = Pasta::nova();
        let (login, run) = entregue(&pasta, "login");
        let dirs = [login.clone()];
        for falta in ["conexao", "terminais", "tarefas", "limites"] {
            let painel = com_tarefas(json!([run]));
            {
                let mut atual = painel.atual.lock().unwrap();
                match falta {
                    "conexao" => atual.conexao = json!({"ok": false, "erro": "Caiu."}),
                    "terminais" => atual.terminais = json!(null),
                    "tarefas" => atual.tarefas = json!({"erro": "sem Python"}),
                    _ => atual.limites = json!({"pendentes": null}),
                }
            }
            let motivo = match falta {
                "limites" => "Não deu para ler as perguntas de modelo. Atualize o Dux Herdr.",
                "tarefas" => "Não deu para ler as tarefas. Espere um instante e tente de novo.",
                _ => "Sem conexão com o Herdr, não dá para saber se alguém trabalha nela.",
            };
            let fim = painel.mover_tarefas(&dirs, true);
            assert_eq!(fim, Err(motivo.into()), "{falta}");
            assert!(Path::new(&login).is_dir());
        }
    }

    #[test]
    fn arquivar_confere_todas_antes_de_mover_uma() {
        let pasta = Pasta::nova();
        let (login, run) = entregue(&pasta, "login");
        let (login2, run2) = entregue(&pasta, "login2");
        let painel = com_tarefas(json!([run, run2]));
        let status = json!({"name": "login2-back-claude", "status": {"state": "working"}});
        painel.terminais.send_replace(vec![terminal(status)]);
        let dirs = [login, login2];
        let fim = painel.mover_tarefas(&dirs, true);
        assert_eq!(fim, Err("Back está trabalhando nela.".into()));
        assert!(dirs.iter().all(|d| Path::new(d).is_dir()));

        painel.terminais.send_replace(vec![]);
        let foram = painel.mover_tarefas(&dirs, true).unwrap();
        assert_eq!(foram.len(), 2);
        assert!(foram.iter().all(|d| Path::new(d).is_dir()));
        assert!(dirs.iter().all(|d| !Path::new(d).exists()));
    }

    /// Com muitas arquivadas, a leitura não traz todas. Restaurar também não depende da conexão.
    #[test]
    fn desfazer_vale_fora_da_lista_do_arquivo() {
        let pasta = Pasta::nova();
        let (login, run) = entregue(&pasta, "login");
        let dirs = [login];
        let painel = com_tarefas(json!([run]));
        let foi = painel.mover_tarefas(&dirs, true).unwrap();
        painel.publicar_tarefas(json!({"runs": []}), &|_, _| {});
        let fora = Err("Esta tarefa não está na lista do Dux.".to_owned());
        assert_eq!(com_tarefas(json!([])).mover_tarefas(&foi, false), fora);
        painel.atual.lock().unwrap().conexao = json!({"ok": false});
        assert_eq!(painel.mover_tarefas(&foi, false), Ok(dirs.to_vec()));

        // Desfazer o restaurar: ela ainda não voltou à leitura, e quem trabalha nela impede assim mesmo.
        painel.atual.lock().unwrap().conexao = json!({"ok": true});
        gravar(Path::new(&dirs[0]).join("qa.task.md"), "Teste.");
        let motivo = "Um papel acabou de ser chamado. Espere um minuto.";
        assert_eq!(painel.mover_tarefas(&dirs, true), Err(motivo.into()));
        fs::remove_file(Path::new(&dirs[0]).join("qa.task.md")).unwrap();
        assert_eq!(painel.mover_tarefas(&dirs, true), Ok(foi));
    }

    /// A tela segue com as tarefas de antes, e "não está na lista" seria falso.
    #[test]
    fn restaurar_depois_de_uma_leitura_que_falhou_diz_isso() {
        let pasta = Pasta::nova();
        let (login, run) = entregue(&pasta, "_arquivo/login");
        let painel = com_tarefas(json!([run]));
        painel.publicar_tarefas(json!({"erro": "Falhou."}), &|_, _| {});
        let motivo = "Não deu para ler as tarefas. Espere um instante e tente de novo.";
        assert_eq!(
            painel.mover_tarefas(std::slice::from_ref(&login), false),
            Err(motivo.into())
        );
        assert!(Path::new(&login).is_dir());
    }

    #[test]
    fn a_que_nao_voltou_ao_lugar_continua_conhecida() {
        let pasta = Pasta::nova();
        let (login, _) = entregue(&pasta, "_arquivo/login");
        let painel = com_tarefas(json!([]));
        let falha = Falha {
            motivo: "Não voltou.".into(),
            ficaram: vec![PathBuf::from(&login)],
        };
        assert_eq!(painel.anotar_movidas(Err(falha)), Err("Não voltou.".into()));
        assert!(painel.mover_tarefas(&[login], false).is_ok());
    }

    /// Mesmo recusada: a lista da tela pode ser a de antes.
    #[tokio::test]
    async fn mover_uma_tarefa_do_arquivo_acorda_a_leitura() {
        let painel = com_tarefas(json!([]));
        for arquivar in [true, false] {
            let fim = painel.mover_tarefas(&["C:/loja/.herdr/runs/login".into()], arquivar);
            assert!(fim.is_err());
            let acordou = timeout(Duration::from_secs(5), painel.tarefas.notified()).await;
            assert!(acordou.is_ok());
        }
    }

    #[test]
    fn nomes_dos_lacos() {
        for nome in ["conexao", "tarefas", "limites", "pausas"] {
            assert!(
                serde_json::from_value::<Laco>(json!(nome)).is_ok(),
                "{nome}"
            );
        }
        assert!(serde_json::from_value::<Laco>(json!("terminais")).is_err());
    }
}
