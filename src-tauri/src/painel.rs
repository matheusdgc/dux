//! O que alimenta a tela: liga os laços na abertura e guarda o último valor de cada um.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::{Notify, watch};
use tokio::time::{sleep, timeout};

use crate::comandos::Guarda;
use crate::dados::arquivo::{self, Falha, Sabido};
use crate::dados::estado::EstadoDux;
use crate::dados::observador::observar_pasta;
use crate::dados::organizacoes::{Organizacoes, apagar, desfazer, mover, registrar_nova};
use crate::dados::pedidos::{
    AProcurar, Caixa, Leituras, Lidas, Pedidos, Saida, ler_respostas, so_do_disco,
};
use crate::dados::projetos::{
    aberto, devolver, juntar, lider_dentro, norm, semear, tem_lider, tirar,
};
use crate::dados::{agora, scripts, seguir_limites, seguir_tarefas};
use crate::hc::conexao::ErroHc;
use crate::hc::ligacao::{Ligacao, Nucleo, PRAZO};
use crate::hc::terminais::{Novidade, Terminal, vigiar};
use crate::lider::{self, LiderAberto, Motores, NovoLider};
use crate::motores::{Motor, MotorDux, VIGIA, dito, motor_de, ninguem_no_herdr};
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
    /// O motor do Dux: `{ligado, erro, lido, herdr_lido}`. Com `lido` falso, os terminais dele ainda não estão em
    /// `terminais`; com `herdr_lido`, os do Herdr.
    pub motor: Value,
}

/// O que cada motor contou por último. Um que caiu continua com a lista de antes.
#[derive(Default)]
struct Contado {
    herdr: Option<Vec<Terminal>>,
    dux: Option<Vec<Terminal>>,
    /// Se o Dux fala com o motor dele. Desligado e sem agente, não fala, e não há lista a esperar.
    seguindo: bool,
    /// A ligação com o motor do Dux está de pé.
    de_pe: bool,
    /// Por que o motor do Dux não liga ou caiu.
    erro: Option<String>,
}

impl Contado {
    fn leu_o_motor(&self) -> bool {
        !self.seguindo || self.dux.is_some()
    }

    fn soma(&self) -> Vec<Terminal> {
        let listas = [&self.herdr, &self.dux].into_iter().flatten();
        listas.flatten().cloned().collect()
    }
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
    herdr: Ligacao,
    motor: MotorDux,
    contado: Mutex<Contado>,
    atual: Mutex<EstadoAtual>,
    pastas: Mutex<Vec<String>>,
    /// Os projetos para quem lê as tarefas: cada mudança roda o herdr-runs.
    projetos: watch::Sender<Vec<String>>,
    /// Os da última lista que chegou de cada motor.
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
    pub fn novo(herdr: Nucleo, motor: MotorDux) -> Painel {
        Painel {
            herdr: Ligacao::nova(herdr),
            motor,
            contado: Default::default(),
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

    /// A ligação com o motor em que este terminal vive.
    pub fn ligacao_de(&self, terminal: &str) -> &Ligacao {
        match motor_de(terminal) {
            Motor::Herdr => &self.herdr,
            Motor::Dux => self.motor.ligacao(),
        }
    }

    /// A chave dos líderes novos. Só liga com o motor pronto; os terminais abertos ficam onde estão. O erro vai para
    /// a tela, e também no `dux://motor` se o Dux não fala com ele agora: senão, ali o erro é só o da ligação.
    pub async fn ligar_motor(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        ligado: bool,
    ) -> Result<(), String> {
        // Um líder que está abrindo termina no motor em que começou.
        let _vez = self.abrindo.lock().await;
        let antes = guarda.estado().motor_dux;
        let pronto = match ligado {
            true => self.motor_para_abrir().await.map(|_| ()),
            false => Ok(()),
        };
        let fim = pronto.and_then(|()| {
            let gravou = guarda.alterar(|e| e.motor_dux = ligado);
            // O que não foi para o disco não vale: ao abrir de novo, a chave estaria como antes.
            gravou.inspect_err(|_| _ = guarda.alterar(|e| e.motor_dux = antes))
        });
        if fim.is_ok() {
            self.motor.ligado.send_replace(ligado);
        }
        let mudar = |c: &mut Contado| {
            if !c.seguindo {
                c.erro = fim.clone().err();
            }
            c.seguindo |= ligado && fim.is_ok();
        };
        self.mudar_motor(mudar, emitir);
        fim
    }

    /// O motor do Dux, pronto para abrir um líder.
    async fn motor_para_abrir(&self) -> Result<&Ligacao, String> {
        self.motor.sem_outro_hc()?;
        self.motor.pronta().await
    }

    /// Encerra um agente do motor do Dux: só com um clique. `created_ms` é o do `Terminal` que a pessoa via. Um que já
    /// terminou não é erro.
    pub async fn encerrar_terminal(
        &self,
        terminal: &str,
        created_ms: Option<u64>,
    ) -> Result<(), String> {
        if motor_de(terminal) != Motor::Dux {
            return Err(NAO_ENCERRA.into());
        }
        let motivo = |e: ErroHc| match &e {
            ErroHc::Rpc { kind, .. } if kind == "not_found" => SUMIU.to_owned(),
            _ => dito(Motor::Dux, e.to_string()),
        };
        let ligacao = self.ligacao_de(terminal);
        let alvo = json!({"terminal": terminal});
        let agora = ligacao.chamar("terminal.get", alvo.clone(), PRAZO).await;
        let agora = agora.map_err(motivo)?;
        if created_ms.is_none() || agora["created_ms"].as_u64() != created_ms {
            return Err(SUMIU.into());
        }
        let fim = ligacao.chamar("terminal.kill", alvo, PRAZO_ENCERRAR).await;
        fim.map(|_| ()).map_err(motivo)
    }

    /// Muda o que se sabe do motor do Dux e, se a tela vê diferença, avisa.
    fn mudar_motor(&self, mudar: impl FnOnce(&mut Contado), emitir: &impl Fn(&str, &Value)) {
        // Preso até o fim: a chave e a ligação mudam ao mesmo tempo, e o aviso mais velho não pode sair por último.
        let mut contado = self.contado.lock().unwrap();
        mudar(&mut contado);
        let ligado = *self.motor.ligado.borrow();
        let valor = json!({
            "ligado": ligado,
            "erro": contado.erro,
            "lido": contado.leu_o_motor(),
            "herdr_lido": contado.herdr.is_some(),
        });
        if self.atual().motor != valor {
            self.publicar("dux://motor", valor, |a| &mut a.motor, emitir);
        }
    }

    /// Uma lista nova de um dos motores: vale a soma das duas.
    fn chegou(
        &self,
        motor: Motor,
        lista: Vec<Terminal>,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
    ) {
        let (soma, todos) = {
            let mut contado = self.contado.lock().unwrap();
            match motor {
                Motor::Herdr => contado.herdr = Some(lista),
                Motor::Dux => contado.dux = Some(lista),
            }
            let todos = contado.herdr.is_some() && contado.leu_o_motor();
            (contado.soma(), todos)
        };
        let valor = json!(soma);
        // Antes das gravações: com a conexão de volta, a de antes da queda não vale mais.
        self.terminais.send_replace(soma.clone());
        self.incluir(guarda, emitir, |estado| juntar(estado, &soma));
        // Sem ouvir os dois, os adiados do outro pareceriam de quem não existe mais.
        if todos && let Err(e) = guarda.esquecer_adiados(&soma) {
            eprintln!("{e}");
        }
        self.publicar("dux://terminais", valor, |a| &mut a.terminais, emitir);
    }

    /// Um `mudar_projetos` que ninguém pediu: o erro não tem a quem ir.
    fn incluir(
        &self,
        guarda: &Guarda,
        emitir: &impl Fn(&str, &Value),
        mudar: impl Fn(&mut EstadoDux),
    ) {
        if let Err(e) = self.mudar_projetos(guarda, emitir, mudar) {
            eprintln!("{e}");
        }
    }

    /// Fala com o motor do Dux enquanto a chave está ligada ou há um agente nele. Fora isso, não abre processo nenhum.
    async fn seguir_motor(&self, guarda: &Guarda, emitir: &impl Fn(&str, &Value)) {
        let mut ligado = self.motor.ligado.subscribe();
        // Depois de o próprio motor dizer que não há ninguém nele, só a chave o traz de volta: o `hc` do Dux que ainda
        // roda faria valer uma ficha velha.
        let mut dispensado = false;
        loop {
            let chave = *ligado.borrow_and_update();
            if !chave && (dispensado || !self.motor.em_uso()) {
                let largar = |c: &mut Contado| (c.seguindo, c.erro) = (false, None);
                self.mudar_motor(largar, emitir);
                // Quem encerrou o último agente ainda pode esperar a resposta dela.
                if timeout(DE_NOVO, ligado.changed()).await.is_err() {
                    self.motor.ligacao().largar().await;
                    // O outro lado é do próprio painel: nunca fecha.
                    _ = ligado.changed().await;
                }
                continue;
            }
            dispensado = false;
            self.mudar_motor(|c| c.seguindo = true, emitir);
            let ligacao = match self.motor.pronta().await {
                Ok(ligacao) => ligacao,
                Err(e) => {
                    self.mudar_motor(|c| c.erro = Some(e), emitir);
                    _ = timeout(DE_NOVO, ligado.changed()).await;
                    continue;
                }
            };
            let ao_mudar = |novidade| match novidade {
                Novidade::Conexao(estado) => {
                    let mudar = |c: &mut Contado| {
                        c.de_pe = estado.ok;
                        c.erro = estado.erro.map(|e| dito(Motor::Dux, e));
                    };
                    self.mudar_motor(mudar, emitir);
                }
                Novidade::Terminais(lista) => {
                    self.chegou(Motor::Dux, lista, guarda, emitir);
                    self.mudar_motor(|_| {}, emitir);
                }
            };
            let nunca = Notify::new();
            tokio::select! {
                () = vigiar(|ligar| ligacao.nucleo.conectar(ligar), &nunca, ao_mudar) => {}
                () = self.motor_dispensado(&mut ligado) => dispensado = true,
            }
            let caiu = !self.contado.lock().unwrap().de_pe;
            if caiu {
                // A lista é a de antes da queda, e ninguém mais diria que os agentes dela terminaram.
                self.chegou(Motor::Dux, vec![], guarda, emitir);
            }
            let largar = |c: &mut Contado| (c.de_pe, c.erro) = (false, None);
            self.mudar_motor(largar, emitir);
        }
    }

    /// Espera a chave estar desligada e o último agente do motor do Dux terminar.
    async fn motor_dispensado(&self, ligado: &mut watch::Receiver<bool>) {
        let mut lista = self.terminais.subscribe();
        // Com a ligação de pé, a lista sabe mais que as fichas. Sem ela, a lista é a de antes.
        let na_lista = || {
            let contado = self.contado.lock().unwrap();
            let dux = contado.dux.as_ref().filter(|_| contado.de_pe);
            let agente = |t: &Terminal| aberto(t) && t.name.as_deref() != Some(VIGIA);
            dux.map(|l| l.iter().any(agente))
        };
        loop {
            lista.borrow_and_update();
            if !*ligado.borrow_and_update() {
                let em_uso = self.motor.em_uso();
                if em_uso && na_lista() == Some(false) {
                    // Uma ficha velha, a do vigia, ou a de quem acabou de abrir e a lista ainda não mostra.
                    sleep(DE_NOVO).await;
                    if !*ligado.borrow_and_update() && na_lista() == Some(false) {
                        // Encerra o vigia, que ficou sozinho.
                        self.motor.arrumar().await;
                    }
                }
                if !*ligado.borrow_and_update() && !na_lista().unwrap_or(em_uso) {
                    return;
                }
            }
            tokio::select! {
                _ = ligado.changed() => {}
                _ = lista.changed() => {}
                // Ninguém avisa que a ligação caiu, nem que uma ficha mudou.
                () = sleep(DE_NOVO) => {}
            }
        }
    }

    /// Ao abrir e a cada hora, sem segurar mais nada.
    async fn arrumar_o_motor(&self) {
        loop {
            self.motor.arrumar().await;
            sleep(UMA_HORA).await;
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
        if motor_de(terminal) == Motor::Dux {
            return Err(NAO_VOLTA.into());
        }
        let lista = self.terminais.subscribe();
        let pode = || self.pode_agir();
        let (ligacao, trazendo) = (&self.herdr, &self.trazendo);
        volta::retomar(ligacao, trazendo, pode, lista, script, terminal, created_ms).await
    }

    /// Com a chave ligada, um Herdr que não está instalado não faz falta.
    fn sem_herdr(&self) -> bool {
        let falta = self.atual().conexao["falta"] == true;
        falta && *self.motor.ligado.borrow() && ninguem_no_herdr(&self.terminais.borrow())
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
        let pode = || match self.sem_herdr() {
            true => Ok(()),
            false => self.pode_agir(),
        };
        // Antes do motor do Dux: é o motivo do Herdr que a pessoa pode resolver.
        pode()?;
        let ligado = *self.motor.ligado.borrow();
        let dux = match (ligado, self.motor.em_uso()) {
            (true, _) => Some(self.motor_para_abrir().await?),
            // Com um agente nele, o líder pedido pode já estar aberto lá.
            (false, true) => Some(self.motor.pronta().await?),
            (false, false) => None,
        };
        let motores = Motores {
            herdr: &self.herdr,
            dux,
            novo: if ligado { Motor::Dux } else { Motor::Herdr },
        };
        lider::abrir(motores, pode, lista, &conhecidos, core, pedido).await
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
        let (leu_o_herdr, sabe_do_motor) = {
            let contado = self.contado.lock().unwrap();
            let do_motor = !contado.seguindo || contado.de_pe && contado.dux.is_some();
            (contado.herdr.is_some(), do_motor)
        };
        if !(atual.conexao["ok"] == true && leu_o_herdr || self.sem_herdr()) {
            return Err(arquivo::SEM_SABER.into());
        }
        if !sabe_do_motor {
            return Err(dito(Motor::Dux, arquivo::SEM_SABER.into()));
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
        let ligacao = self.ligacao_de(&saida.terminal);
        let envio = ligacao.mandar(&saida.terminal, saida.created_ms, &saida.texto);
        let mut envio = envio.await;
        let motor = motor_de(&saida.terminal);
        envio.motivo = envio.motivo.map(|m| dito(motor, m));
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
            self.motor.ligado.send_replace(estado.motor_dux);
            // Depois da lista: assim a primeira leitura já a tem, e não há uma segunda.
            self.projetos.subscribe()
        };
        let ouvir_terminais = self.terminais.subscribe();
        let (conectou, ligou) = (Notify::new(), Notify::new());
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
                self.chegou(Motor::Herdr, lista, guarda, &emitir);
                self.mudar_motor(|_| {}, &emitir);
            }
        };
        let espacos = async {
            loop {
                conectou.notified().await;
                let nome = json!({"name": "herdr-app"});
                match self.herdr.chamar("doc.get", nome, PRAZO).await {
                    Ok(doc) => self.incluir(guarda, &emitir, |estado| semear(estado, &doc)),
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
                |ligar| self.herdr.nucleo.conectar(ligar),
                &self.conexao,
                ao_mudar
            ),
            self.seguir_motor(guarda, &emitir),
            self.arrumar_o_motor(),
            espacos,
            volta::seguir(
                &ligou,
                || self.atual().conexao["ok"] == true,
                || self.herdr.nucleo.idade(),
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

/// Entre uma tentativa e outra de preparar o motor do Dux, como a de reconectar.
const DE_NOVO: Duration = Duration::from_secs(5);
/// O agente ainda grava o fim dele.
const PRAZO_ENCERRAR: Duration = Duration::from_secs(30);
const UMA_HORA: Duration = Duration::from_secs(60 * 60);

const NAO_VOLTA: &str = "O Dux ainda não traz de volta um líder do motor dele.";
const NAO_ENCERRA: &str = "Só um agente do motor do Dux se encerra por aqui.";
const SUMIU: &str = "Este agente não existe mais.";

fn lista(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::dados::agora_ms;
    use crate::dados::estado::salvar;
    use crate::dados::organizacoes::{criar, escolher, mudar};
    use crate::dados::pedidos::Vivo;
    use crate::dados::pedidos::teste::{caixa, copia, lider, marcas, na_tela};
    use crate::dados::projetos::acrescentar;
    use crate::dados::teste::{Pasta, gravar, terminal};
    use crate::hc::ligacao::teste::{falso, registro};
    use crate::motores::teste::{motor, rodando_em};
    use crate::volta::teste::{chamadas, falso as falso_retomar, mandar};
    use std::cell::RefCell;
    use std::collections::BTreeMap;
    use std::fs::{self, File};
    use std::io::Write;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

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
        com_motor(pasta, roteiro, motor(pasta, None), passos).await;
    }

    /// Como o `com_falsos`, com este motor do Dux ao lado do Herdr falso.
    pub(crate) async fn com_motor(
        pasta: &Path,
        roteiro: Value,
        motor: MotorDux,
        passos: impl AsyncFn(&Painel, &Guarda, &RefCell<Vec<(String, Value)>>),
    ) {
        com_falsos_e(pasta, falso(pasta, roteiro), motor, |_, _, _| {}, passos).await;
    }

    /// Como o `com_falsos`; `ao_emitir` roda dentro de cada evento.
    async fn com_falsos_e(
        pasta: &Path,
        herdr: Nucleo,
        motor: MotorDux,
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
        let painel = Painel::novo(herdr, motor);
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

    fn so_herdr(herdr: Nucleo) -> Painel {
        Painel::novo(herdr, motor(Path::new("nao-existe"), None))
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
            assert_eq!(atual.conexao, json!({"ok": true, "erro": null, "falta": false}));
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
        com_falsos_e(
            &pasta,
            falso(&pasta, roteiro),
            motor(&pasta, None),
            ao_emitir,
            async |painel, _, _| {
                ate("a lista", || !painel.atual().terminais.is_null()).await;
            },
        )
        .await;
        assert_eq!(*vivos.borrow(), [1]);
    }

    #[test]
    fn um_erro_nao_esquece_as_pastas_das_tarefas() {
        let painel = so_herdr(Nucleo::do_sistema());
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
        let painel = so_herdr(falso(&pasta, json!({"terminais": {}, "telas": {"": "$ "}})));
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
        let painel = so_herdr(falso(&pasta, json!({"terminais": {}, "telas": {"": "$ "}})));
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
        let ligado = json!({"ok": true, "erro": null, "falta": false});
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
            let painel = so_herdr(falso(&pasta, roteiro));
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
        let painel = so_herdr(Nucleo::do_sistema());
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
            let painel = so_herdr(Nucleo::do_sistema());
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
        so_herdr(falso(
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
        let pedido = na_tela(&caixa.para_a_tela(), &id);
        assert_eq!(estados(&pedido), ["recusado", "enviado"], "{pedido}");
        assert_eq!(receberam(&pasta), ["t2"]);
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
        let painel = so_herdr(falso(&pasta, json!({})));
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
            exige_send(painel.ligar_motor(guarda, &|_, _| {}, true));
            exige_send(painel.encerrar_terminal("d1", None));
        };
    }

    /// Um painel conectado, que já leu tudo, com estas tarefas.
    fn com_tarefas(runs: Value) -> Painel {
        let painel = so_herdr(Nucleo::do_sistema());
        *painel.atual.lock().unwrap() = EstadoAtual {
            conexao: json!({"ok": true}),
            terminais: json!([]),
            tarefas: json!({"runs": runs}),
            limites: json!({"pendentes": []}),
            ..Default::default()
        };
        painel.contado.lock().unwrap().herdr = Some(vec![]);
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
        for falta in ["conexao", "herdr", "tarefas", "limites"] {
            let painel = com_tarefas(json!([run]));
            {
                let mut atual = painel.atual.lock().unwrap();
                match falta {
                    "conexao" => atual.conexao = json!({"ok": false, "erro": "Caiu."}),
                    // A lista que está na tela pode ser só a do motor do Dux.
                    "herdr" => painel.contado.lock().unwrap().herdr = None,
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

    /// O roteiro de um motor com estes terminais na lista.
    fn com_vivos(terminais: &[Value]) -> Value {
        let mut roteiro = ligado_ha(3_600_000);
        roteiro["respostas"]["events.subscribe"]["result"]["terminals"] = json!(terminais);
        roteiro
    }

    fn vivo(address: &str) -> Value {
        json!({"address": address, "name": address, "state": "live", "cwd": "C:/loja", "created_ms": 5})
    }

    /// O motor do Dux, falso, na pasta `dux`. As `fichas` são os terminais que ficaram de antes.
    pub(crate) fn no_dux(pasta: &Path, mut roteiro: Value, fichas: &[&str]) -> MotorDux {
        let dux = pasta.join("dux");
        fs::create_dir_all(&dux).unwrap();
        for d in fichas {
            let ficha = dux.join(format!("motor/terminais/{d}.json"));
            gravar(ficha, r#"{"state": "live", "versao": "0.7.1"}"#);
        }
        roteiro["endereco"] = json!("d");
        motor(&dux, Some(falso(&dux, roteiro)))
    }

    fn enderecos(painel: &Painel) -> Vec<String> {
        let terminais = painel.atual().terminais;
        let lista = lista(&terminais).iter();
        lista
            .map(|t| t["address"].as_str().unwrap().to_owned())
            .collect()
    }

    #[tokio::test]
    async fn a_lista_e_a_soma_dos_dois_motores() {
        let pasta = Pasta::nova();
        let dux = pasta.join("dux");
        let motor = no_dux(&pasta, com_vivos(&[vivo("d1")]), &["d1"]);
        let _rodando = rodando_em(&motor.raiz, "0.7.1");
        let roteiro = com_vivos(&[vivo("t1")]);
        com_motor(&pasta, roteiro, motor, async |painel, _, _| {
            let de_pe = json!({"ligado": false, "erro": null, "lido": true, "herdr_lido": true});
            let os_dois = || enderecos(painel) == ["t1", "d1"];
            ate("os dois", || os_dois() && painel.atual().motor == de_pe).await;
            assert_eq!(
                painel.atual().conexao,
                json!({"ok": true, "erro": null, "falta": false})
            );

            // Com texto, ele não volta sozinho.
            fs::write(dux.join("parado"), "x").unwrap();
            let erro = || painel.atual().motor["erro"].as_str().map(str::to_owned);
            ate("a queda do motor do Dux", || erro().is_some()).await;
            assert!(!erro().unwrap().contains("Herdr"), "{:?}", erro());
            assert!(os_dois() && painel.atual().motor["lido"] == true);
            assert_eq!(painel.atual().conexao["ok"], true);
            let arquivar = || painel.mover_tarefas(&["C:/r".into()], true).unwrap_err();
            assert_eq!(arquivar(), dito(Motor::Dux, arquivo::SEM_SABER.into()));
            fs::remove_file(dux.join("parado")).unwrap();
            ate("a volta dele", || painel.atual().motor == de_pe).await;
            assert_ne!(arquivar(), dito(Motor::Dux, arquivo::SEM_SABER.into()));

            fs::write(pasta.join("parado"), "x").unwrap();
            ate("a queda do Herdr", || painel.atual().conexao["ok"] == false).await;
            assert!(os_dois() && painel.atual().motor == de_pe);
        })
        .await;
    }

    /// O que a pessoa deixou para depois só sai da lista quando os dois motores já disseram quem existe.
    #[tokio::test]
    async fn um_motor_lento_nao_segura_nem_apaga_os_do_outro() {
        for lento in ["", "dux"] {
            let pasta = Pasta::nova();
            let espera = pasta.join("espera");
            fs::write(&espera, "").unwrap();
            let adiados = |quais: &[&str]| -> BTreeMap<String, u64> {
                quais.iter().map(|a| (a.to_string(), 1)).collect()
            };
            let estado = EstadoDux {
                responder_depois: adiados(&["t1", "t9", "d1", "d9"]),
                ..Default::default()
            };
            salvar(&pasta.join("estado.json"), &estado).unwrap();
            let mut herdr = com_vivos(&[vivo("t1")]);
            let mut dux = com_vivos(&[vivo("d1")]);
            let (qual, primeiro) = match lento {
                "" => (&mut herdr, "d1"),
                _ => (&mut dux, "t1"),
            };
            qual["segura"] = json!(espera);
            let motor = no_dux(&pasta, dux, &["d1"]);
            let _rodando = rodando_em(&motor.raiz, "0.7.1");
            com_motor(&pasta, herdr, motor, async |painel, guarda, _| {
                ate("o que respondeu", || enderecos(painel) == [primeiro]).await;
                ate("quem já foi lido", || {
                    let motor = painel.atual().motor;
                    motor["lido"] == lento.is_empty() && motor["herdr_lido"] != lento.is_empty()
                })
                .await;
                assert_eq!(guarda.estado().responder_depois.len(), 4);
                fs::remove_file(&espera).unwrap();
                ate("os dois", || enderecos(painel) == ["t1", "d1"]).await;
                assert_eq!(guarda.estado().responder_depois, adiados(&["d1", "t1"]));
                ate("o fim", || {
                    let motor = painel.atual().motor;
                    motor["lido"] == true && motor["herdr_lido"] == true
                })
                .await;
            })
            .await;
        }
    }

    #[tokio::test]
    async fn cada_um_para_o_seu_motor() {
        let pasta = Pasta::nova();
        let roteiro = |a: &str| {
            let registro = json!({"address": a, "state": "live", "created_ms": 5, "status": {"state": "idle"}});
            json!({"terminais": {a: registro}, "telas": {"": a}, "envios": [{"result": {}}]})
        };
        let motor = no_dux(&pasta, roteiro("d1"), &[]);
        let painel = Painel::novo(falso(&pasta, roteiro("t1")), motor);
        let caixa = caixa(&pasta);
        let pastas = [("t1", pasta.to_path_buf()), ("d1", pasta.join("dux"))];
        let dois = vec![lider("t1", &pasta), lider("d1", &pasta)];
        let criar = painel.escrever_pedido(&caixa, &|_, _| {}, |p| p.criar("Oi", dois, 1000));
        let (id, saidas) = criar.await.unwrap();
        for saida in saidas {
            painel.entregar(&caixa, &|_, _| {}, saida).await;
        }
        assert_eq!(estados(&na_tela(&caixa.para_a_tela(), &id)), ["enviado"; 2]);
        for (terminal, pasta) in &pastas {
            assert_eq!(receberam(pasta), [*terminal]);
            let ligacao = painel.ligacao_de(terminal);
            assert_eq!(ligacao.ler_tela(terminal, 1).await.unwrap(), *terminal);
        }
        // Os líderes do motor do Dux não são os que o Herdr perde ao reiniciar.
        *painel.atual.lock().unwrap() = EstadoAtual {
            conexao: json!({"ok": true}),
            volta: json!({"rodando": false, "ate_ms": 0, "erro": null}),
            ..Default::default()
        };
        let antes = registro(&pasta).len();
        let script = pasta.join("nao-roda.py");
        let voltar = painel.retomar_lider(&script, "d1", Some(5));
        assert_eq!(voltar.await.unwrap_err(), NAO_VOLTA);
        assert_eq!(registro(&pasta).len(), antes);
    }

    #[tokio::test]
    async fn so_se_encerra_um_do_motor_do_dux() {
        let pasta = Pasta::nova();
        let roteiro = json!({"terminais": {"d1": vivo("d1"), "t1": vivo("t1")},
            "respostas": {"terminal.kill": {"result": vivo("d1")}}});
        let motor = no_dux(&pasta, roteiro.clone(), &[]);
        let painel = Painel::novo(falso(&pasta, roteiro), motor);
        let encerrar = async |t: &str, ms| painel.encerrar_terminal(t, ms).await;
        for t in ["t1", "", "d", "dux"] {
            assert_eq!(encerrar(t, Some(5)).await.unwrap_err(), NAO_ENCERRA, "{t}");
        }
        for (t, ms) in [("d1", Some(6)), ("d1", None), ("d2", Some(5))] {
            assert_eq!(encerrar(t, ms).await.unwrap_err(), SUMIU, "{t} {ms:?}");
        }
        assert_eq!(encerrar("d1", Some(5)).await, Ok(()));
        let recebidos = registro(&pasta.join("dux"));
        let fins = recebidos.iter().filter(|l| l.starts_with("terminal.kill"));
        let fins: Vec<_> = fins.collect();
        assert_eq!(fins, [r#"terminal.kill {"terminal": "d1"}"#]);
        assert!(registro(&pasta).is_empty(), "foi ao Herdr");
    }

    #[tokio::test]
    async fn um_hc_na_frente_ou_um_motor_que_nao_se_prepara_deixa_a_chave_desligada() {
        for (na_frente, hc, motivo) in [
            (
                Some("hc"),
                true,
                "Há um hc na pasta bin do seu usuário, e ele passaria na frente do motor do Dux.",
            ),
            (
                Some("hc.exe"),
                true,
                "Há um hc na pasta bin do seu usuário, e ele passaria na frente do motor do Dux.",
            ),
            (
                None,
                false,
                "Não achei o motor do Dux. Instale o Dux de novo.",
            ),
        ] {
            let pasta = Pasta::nova();
            if let Some(nome) = na_frente {
                gravar(pasta.join("casa/bin").join(nome), "");
            }
            let hc = hc.then(|| falso(&pasta, json!({})));
            let painel = Painel::novo(falso(&pasta, json!({})), motor(&pasta, hc));
            let guarda = Guarda::abrir(pasta.join("estado.json"));
            let emitidos = RefCell::new(vec![]);
            let emitir = |evento: &str, v: &Value| {
                assert_eq!((evento, v), ("dux://motor", &painel.atual().motor));
                emitidos.borrow_mut().push(v.clone());
            };
            let fim = painel.ligar_motor(&guarda, &emitir, true).await;
            assert_eq!(fim.unwrap_err(), motivo);
            let desligada =
                json!({"ligado": false, "erro": motivo, "lido": true, "herdr_lido": false});
            assert_eq!(*emitidos.borrow(), [desligada]);
            assert!(!guarda.estado().motor_dux);
            assert!(!pasta.join("motor").exists() && registro(&pasta).is_empty());
            // Desligar sempre pode, e o motivo de antes não fica na tela.
            painel.ligar_motor(&guarda, &emitir, false).await.unwrap();
            assert_eq!(painel.atual().motor["erro"], json!(null));
        }
    }

    #[tokio::test]
    async fn desligada_e_sem_ninguem_nada_do_motor_abre() {
        let pasta = Pasta::nova();
        let dux = pasta.join("dux");
        let motor = no_dux(&pasta, com_vivos(&[]), &[]);
        com_motor(
            &pasta,
            ligado_ha(3_600_000),
            motor,
            async |painel, guarda, _| {
                ate_sossegar(painel, &pasta).await;
                let desligada =
                    json!({"ligado": false, "erro": null, "lido": true, "herdr_lido": true});
                assert_eq!(painel.atual().motor, desligada);
                assert!(
                    fs::read_dir(&dux).unwrap().next().is_none(),
                    "mexeu na pasta"
                );

                // Ligada, ele abre na hora; desligada de novo e sem ninguém, a ligação cai.
                painel.ligar_motor(guarda, &|_, _| {}, true).await.unwrap();
                ate("a ligação", || {
                    painel.atual().motor
                        == json!({"ligado": true, "erro": null, "lido": true, "herdr_lido": true})
                })
                .await;
                assert!(Guarda::abrir(pasta.join("estado.json")).estado().motor_dux);
                painel.ligar_motor(guarda, &|_, _| {}, false).await.unwrap();
                assert_eq!(painel.atual().motor, desligada);
                sleep(Duration::from_millis(300)).await;
                let abertos = registro(&dux).len();
                fs::write(dux.join("parado"), "").unwrap();
                // Mais que a espera de uma ligação que caiu.
                sleep(Duration::from_secs(6)).await;
                assert_eq!(registro(&dux).len(), abertos, "abriu de novo");
                assert_eq!(painel.atual().motor, desligada);
            },
        )
        .await;
    }

    /// Ele fica ligado até o último agente terminar, e o que terminou continua na lista. Os que morrem com o próprio
    /// motor saem dela: ninguém mais diria que terminaram, e a pasta ficaria presa a um líder que não existe.
    #[tokio::test]
    async fn desligada_com_um_agente_ele_continua_na_lista() {
        for caiu in [false, true] {
            let pasta = Pasta::nova();
            let dux = pasta.join("dux");
            // Cada `hc connect` fica com uma destas aberta enquanto vive.
            let vigia = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let loja = pasta.to_str().unwrap();
            let mut lider = vivo("d1");
            lider["template"] = json!("cto");
            lider["cwd"] = json!(loja);
            let mut roteiro = com_vivos(&[lider]);
            roteiro["vigia"] = json!(vigia.local_addr().unwrap().port());
            gravar(
                pasta.join("estado.json"),
                r#"{"responder_depois": {"d1": 1}}"#,
            );
            gravar(
                pasta.join("core/templates/cto.md"),
                "---\ncommand: claude\n---\n",
            );
            let motor = no_dux(&pasta, roteiro, &["d1"]);
            let rodando = rodando_em(&motor.raiz, "0.7.1");
            let mut herdr = com_vivos(&[]);
            herdr["run"] = json!({});
            com_motor(&pasta, herdr, motor, async |painel, guarda, _| {
                ate("o agente", || enderecos(painel) == ["d1"]).await;
                let (ligacao, _) = vigia.accept().await.unwrap();
                painel.ligar_motor(guarda, &|_, _| {}, true).await.unwrap();
                painel.ligar_motor(guarda, &|_, _| {}, false).await.unwrap();
                assert_eq!(enderecos(painel), ["d1"]);
                let conexoes = || {
                    let linhas = registro(&dux);
                    linhas.iter().filter(|l| *l == "connect").count()
                };
                assert_eq!(conexoes(), 1, "mexeu na ligação");

                let tirar = || painel.tirar_projeto(guarda, &|_, _| {}, loja, 9);
                assert!(tirar().is_err());
                let depois = if caiu {
                    // A última lista diz que ele vive, e nada mais vai desmenti-la.
                    fs::write(dux.join("parado"), "x").unwrap();
                    let erro = || painel.atual().motor["erro"].is_string();
                    ate("a queda", erro).await;
                    // Pode voltar: até as fichas dizerem que não há ninguém, ele fica.
                    assert_eq!(enderecos(painel), ["d1"]);
                    json!([])
                } else {
                    // A lista chega antes de o fim estar na ficha.
                    let mut fim = vivo("d1");
                    fim["state"] = json!("finished");
                    painel.chegou(Motor::Dux, vec![terminal(fim)], guarda, &|_, _| {});
                    json!([["d1", "finished"]])
                };
                sleep(Duration::from_millis(300)).await;
                let mut ficha = File::options()
                    .write(true)
                    .truncate(true)
                    .open(dux.join("motor/terminais/d1.json"))
                    .unwrap();
                ficha.write_all(br#"{"state": "finished"}"#).unwrap();
                assert!(fechou(&ligacao, 20).await, "a ligação continua aberta");
                let desligada =
                    json!({"ligado": false, "erro": null, "lido": true, "herdr_lido": true});
                ate("o descanso", || painel.atual().motor == desligada).await;
                let vezes = conexoes();
                sleep(DE_NOVO + Duration::from_secs(1)).await;
                assert_eq!(conexoes(), vezes, "abriu de novo");
                let atual = painel.atual().terminais;
                let na_lista = atual.as_array().unwrap().iter();
                let na_lista: Vec<_> = na_lista.map(|t| [&t["address"], &t["state"]]).collect();
                assert_eq!(json!(na_lista), depois);
                assert_eq!(guarda.estado().responder_depois.is_empty(), caiu);
                tirar().unwrap();
                let novo = abrir_cto(painel, guarda, &pasta).await.unwrap();
                assert_eq!((&*novo.terminal, novo.ja_aberto), ("novo-0", false));
            })
            .await;
            drop(rodando);
        }
    }

    /// Se o processo do outro lado saiu neste prazo.
    async fn fechou(ligacao: &tokio::net::TcpStream, segundos: u64) -> bool {
        let fim = async {
            // O falso cai sem se despedir: pode ser o fim ou um erro.
            let aberta = |e: std::io::Error| e.kind() == std::io::ErrorKind::WouldBlock;
            while ligacao.try_read(&mut [0]).is_err_and(aberta) {
                ligacao.readable().await.unwrap();
            }
        };
        timeout(Duration::from_secs(segundos), fim).await.is_ok()
    }

    /// O vigia que os scripts do time abrem não é um agente: sozinho, ele não segura as ligações do Dux.
    #[tokio::test]
    async fn so_o_vigia_no_motor_nao_prende_as_ligacoes() {
        for papel in [false, true] {
            let pasta = Pasta::nova();
            let porta = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let mut watch = vivo("d4");
            watch["name"] = json!("herdr-watch");
            let mut lista = vec![vivo("d1"), watch];
            lista.extend(papel.then(|| vivo("d5")));
            let mut roteiro = com_vivos(&lista);
            roteiro["vigia"] = json!(porta.local_addr().unwrap().port());
            let motor = no_dux(&pasta, roteiro, &["d1", "d4"]);
            let _rodando = rodando_em(&motor.raiz, "0.7.1");
            com_motor(&pasta, com_vivos(&[]), motor, async |painel, guarda, _| {
                ate("os agentes", || enderecos(painel).len() == lista.len()).await;
                painel.ligacao_de("d1").conexao().await.unwrap();
                let (eventos, _) = porta.accept().await.unwrap();
                let (comandos, _) = porta.accept().await.unwrap();
                let mut lista = lista.clone();
                lista[0]["state"] = json!("finished");
                let lista = lista.into_iter().map(terminal).collect();
                painel.chegou(Motor::Dux, lista, guarda, &|_, _| {});
                if papel {
                    assert!(!fechou(&eventos, 12).await && !fechou(&comandos, 1).await);
                    return;
                }
                assert!(fechou(&eventos, 20).await, "a dos eventos continua aberta");
                assert!(
                    fechou(&comandos, 20).await,
                    "a dos comandos continua aberta"
                );
                // A ficha dele ainda o diz vivo.
                let nova = timeout(DE_NOVO + Duration::from_secs(1), porta.accept()).await;
                assert!(nova.is_err(), "abriu de novo");
            })
            .await;
        }
    }

    /// A ficha de quem acabou de abrir vem antes de a lista o mostrar.
    #[tokio::test]
    async fn desligada_antes_de_a_lista_mostrar_o_agente_ele_fica() {
        let pasta = Pasta::nova();
        let motor = no_dux(&pasta, com_vivos(&[]), &["d1"]);
        let _rodando = rodando_em(&motor.raiz, "0.7.1");
        com_motor(&pasta, com_vivos(&[]), motor, async |painel, guarda, _| {
            painel.ligar_motor(guarda, &|_, _| {}, true).await.unwrap();
            ate("a lista", || painel.contado.lock().unwrap().dux.is_some()).await;
            painel.ligar_motor(guarda, &|_, _| {}, false).await.unwrap();
            sleep(Duration::from_millis(500)).await;
            painel.chegou(Motor::Dux, vec![terminal(vivo("d1"))], guarda, &|_, _| {});
            sleep(DE_NOVO + Duration::from_secs(1)).await;
            assert!(painel.contado.lock().unwrap().seguindo);
        })
        .await;
    }

    /// O próprio `hc connect` do Dux segura o programa: a ficha velha não pode valer por causa dele.
    #[tokio::test]
    async fn uma_ficha_velha_nao_prende_a_ligacao() {
        let pasta = Pasta::nova();
        let mut caido = vivo("d1");
        caido["state"] = json!("lost");
        let motor = no_dux(&pasta, com_vivos(&[caido]), &["d1"]);
        let _rodando = rodando_em(&motor.raiz, "0.7.1");
        com_motor(&pasta, com_vivos(&[]), motor, async |painel, guarda, _| {
            ate("a lista", || enderecos(painel) == ["d1"]).await;
            painel.ligar_motor(guarda, &|_, _| {}, true).await.unwrap();
            painel.ligar_motor(guarda, &|_, _| {}, false).await.unwrap();
            ate("o descanso", || !painel.contado.lock().unwrap().seguindo).await;
            let antes = registro(&pasta.join("dux")).len();
            sleep(DE_NOVO + Duration::from_secs(1)).await;
            assert_eq!(registro(&pasta.join("dux")).len(), antes, "abriu de novo");
        })
        .await;
    }

    /// O PC reiniciou com um agente vivo, e o antivírus tirou o motor.
    #[tokio::test]
    async fn uma_ficha_velha_sem_o_motor_nao_trava_o_herdr() {
        for ficha in [r#"{"state": "live", "versao": "0.7.1"}"#, "{"] {
            let pasta = Pasta::nova();
            gravar(pasta.join("motor/terminais/d7.json"), ficha);
            gravar(
                pasta.join("core/templates/cto.md"),
                "---\ncommand: claude\n---\n",
            );
            let mut roteiro = com_vivos(&[]);
            roteiro["run"] = json!({});
            com_falsos(&pasta, roteiro, async |painel, guarda, _| {
                ate_sossegar(painel, &pasta).await;
                let fim = abrir_cto(painel, guarda, &pasta).await;
                assert_eq!(fim.unwrap().terminal, "novo-0", "{ficha}");
                assert_eq!(arquivar_estranha(painel).await, FORA_DA_LISTA, "{ficha}");
            })
            .await;
        }
    }

    const FORA_DA_LISTA: &str = "Esta tarefa não está na lista do Dux.";

    /// Só chega a este motivo quem já sabe que ninguém trabalha.
    async fn arquivar_estranha(painel: &Painel) -> String {
        ate("as leituras", || {
            let atual = painel.atual();
            atual.tarefas["runs"].is_array() && atual.limites["pendentes"].is_array()
        })
        .await;
        let fim = painel.mover_tarefas(&["C:/r/.herdr/runs/x".into()], true);
        fim.unwrap_err()
    }

    /// O CTO da própria pasta do teste.
    async fn abrir_cto(
        painel: &Painel,
        guarda: &Guarda,
        pasta: &Path,
    ) -> Result<LiderAberto, String> {
        let loja = pasta.to_str().unwrap();
        let mudar = |e: &mut EstadoDux| acrescentar(&mut e.projetos, loja);
        painel.mudar_projetos(guarda, &|_, _| {}, mudar).unwrap();
        let pedido = json!({"pasta": loja, "sub": null, "tipo": "cto", "frente": "", "nome": "cto-loja", "mensagem": "Oi"});
        let pedido = serde_json::from_value(pedido).unwrap();
        painel
            .abrir_lider(guarda, &pasta.join("core"), pedido)
            .await
    }

    #[tokio::test]
    async fn sem_o_herdr_instalado_a_chave_ligada_basta() {
        let pasta = Pasta::nova();
        gravar(pasta.join("estado.json"), r#"{"motor_dux": true}"#);
        let mut roteiro = com_vivos(&[]);
        roteiro["run"] = json!({});
        let motor = no_dux(&pasta, roteiro, &[]);
        let herdr = Nucleo::novo("nao-existe-nenhum-hc", vec![]);
        com_falsos_e(&pasta, herdr, motor, |_, _, _| {}, async |painel, guarda, _| {
            let falta = ErroHc::NaoEncontrado.to_string();
            let conexao = json!({"ok": false, "erro": falta, "falta": true});
            ate("a falta do Herdr", || painel.atual().conexao == conexao).await;
            ate("o motor", || painel.atual().terminais.is_array()).await;
            // A lista na tela é só a do motor do Dux.
            let so_o_dux = json!({"ligado": true, "erro": null, "lido": true, "herdr_lido": false});
            assert_eq!(painel.atual().motor, so_o_dux);
            let sem_modelos = "Os modelos de líder vêm da pasta de dados do Herdr, e ela não existe neste computador. Instale o Dux Herdr.";
            let abrir = || abrir_cto(painel, guarda, &pasta);
            assert_eq!(abrir().await.unwrap_err(), sem_modelos);
            gravar(pasta.join("core/templates/cto.md"), "---\ncommand: claude\n---\n");

            // O arquivo pode ter saído só por um instante, numa atualização: os líderes do Herdr continuam.
            for state in ["live", "starting"] {
                let mut do_herdr = vivo("t1");
                do_herdr["state"] = json!(state);
                painel.chegou(Motor::Herdr, vec![terminal(do_herdr)], guarda, &|_, _| {});
                assert_eq!(abrir().await.unwrap_err(), falta, "{state}");
                assert_eq!(arquivar_estranha(painel).await, arquivo::SEM_SABER, "{state}");
            }
            painel.chegou(Motor::Herdr, vec![], guarda, &|_, _| {});
            assert_eq!(abrir().await.unwrap().terminal, "d0");
            assert!(abrir().await.unwrap().ja_aberto);
            assert_eq!(arquivar_estranha(painel).await, FORA_DA_LISTA);
            // Sem nunca ter ouvido o Herdr também.
            painel.contado.lock().unwrap().herdr = None;
            assert_eq!(arquivar_estranha(painel).await, FORA_DA_LISTA);

            painel.ligar_motor(guarda, &|_, _| {}, false).await.unwrap();
            assert_eq!(abrir().await.unwrap_err(), falta);
            assert_eq!(arquivar_estranha(painel).await, arquivo::SEM_SABER);
        })
        .await;
    }

    /// Com ele de pé, `erro` só fala da ligação: quem clicou já recebe o motivo.
    #[tokio::test]
    async fn um_clique_recusado_nao_parece_queda() {
        let pasta = Pasta::nova();
        let dux = pasta.join("dux");
        gravar(dux.join("casa/bin/hc"), "");
        let motor = no_dux(&pasta, com_vivos(&[vivo("d1")]), &["d1"]);
        let _rodando = rodando_em(&motor.raiz, "0.7.1");
        com_motor(&pasta, com_vivos(&[]), motor, async |painel, guarda, _| {
            let de_pe = json!({"ligado": false, "erro": null, "lido": true, "herdr_lido": true});
            ate("o motor", || {
                enderecos(painel) == ["d1"] && painel.atual().motor == de_pe
            })
            .await;
            assert!(painel.ligar_motor(guarda, &|_, _| {}, true).await.is_err());
            assert_eq!(painel.atual().motor, de_pe);

            // E um clique que dá certo não esconde uma queda.
            fs::write(dux.join("parado"), "x").unwrap();
            ate("a queda", || painel.atual().motor["erro"].is_string()).await;
            painel.ligar_motor(guarda, &|_, _| {}, false).await.unwrap();
            assert!(painel.atual().motor["erro"].is_string());
        })
        .await;
    }

    #[tokio::test]
    async fn desligar_tira_o_motivo_de_um_motor_que_nao_se_prepara() {
        let pasta = Pasta::nova();
        gravar(pasta.join("estado.json"), r#"{"motor_dux": true}"#);
        com_falsos(&pasta, com_vivos(&[]), async |painel, guarda, _| {
            ate("o motivo", || painel.atual().motor["erro"].is_string()).await;
            painel.ligar_motor(guarda, &|_, _| {}, false).await.unwrap();
            let desligada =
                json!({"ligado": false, "erro": null, "lido": true, "herdr_lido": true});
            ate("o descanso", || painel.atual().motor == desligada).await;
        })
        .await;
    }
}
