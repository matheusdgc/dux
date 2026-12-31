//! Os comandos que a interface chama, e o estado do Dux que eles dividem.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::webview::Color;
use tauri::{AppHandle, Emitter, Manager, State, Theme, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;
use tokio::time::sleep;

use crate::dados::arquivo;
use crate::dados::estado::{EstadoDux, carregar_estado, salvar, textos};
use crate::dados::fila::{self, Mudanca};
use crate::dados::memoria::{self, Fila, Memoria};
use crate::dados::modelos::{self, Conferidos};
use crate::dados::organizacoes::{self, Organizacoes};
use crate::dados::papeis::{self, PapeisLidos, TimePedido};
use crate::dados::pausa::{self, MudancaDaPausa};
use crate::dados::pedidos::{Caixa, NovoDestino, Pedidos, Rascunho, Saida, Vivo};
use crate::dados::projetos::{devolver, tirados};
use crate::dados::scripts::{self, Escolha};
use crate::dados::{agora, agora_ms, pasta_core};
use crate::hc::ligacao::{Pedido, Resposta};
use crate::hc::sessao::{Alvo, Fim, Sessoes};
use crate::hc::terminais::Terminal;
use crate::lider::{self, Equipe, LiderAberto, NovoLider};
use crate::motores::{dito, motor_de};
use crate::painel::{EstadoAtual, Laco, Painel};

/// Quanto um `Adiado` espera parado antes de ir para o disco.
const ATRASO: Duration = Duration::from_secs(1);
const RECOMECOU: &str = "O arquivo do Dux estava danificado. Guardei uma cópia e comecei de novo.";
const LIMITE_RELATORIO: u64 = 2 * 1024 * 1024;

/// O único dono do `EstadoDux` e do arquivo dele. Todo comando que muda um campo passa por aqui e
/// grava o estado inteiro, para um não apagar o que o outro gravou.
pub struct Guarda {
    caminho: PathBuf,
    dentro: Mutex<Dentro>,
    /// O `ate` e o `em_andamento` do último `times_na_tela`.
    na_tela: Mutex<Option<(f64, Value)>>,
}

struct Dentro {
    estado: EstadoDux,
    /// O arquivo existe mas não deu para ler: gravar por cima perderia o que há nele.
    ilegivel: bool,
    /// Há mudança que ainda não chegou ao disco.
    pendente: bool,
    /// Conta as mudanças de cada `Adiado`: só a última de uma sequência grava.
    vezes: [u64; 2],
    /// Como terminou a última gravação, ou a leitura se o arquivo está ilegível.
    resultado: Result<(), String>,
}

/// O que muda muitas vezes seguidas, ao arrastar uma divisória ou uma cor.
#[derive(Clone, Copy)]
enum Adiado {
    Arranjo,
    Aparencia,
}

#[derive(Serialize)]
pub struct EstadoInicial {
    #[serde(flatten)]
    estado: EstadoDux,
    erro: Option<String>,
}

impl Guarda {
    /// Lê o arquivo. Se não der, o app funciona com o padrão e todo pedido de gravação devolve o erro.
    pub fn abrir(caminho: PathBuf) -> Guarda {
        let lido = carregar_estado(&caminho).map_err(|e| {
            let onde = caminho.display();
            format!("Não deu para ler {onde}: {e}. Nada será salvo até o Dux ser aberto de novo.")
        });
        let dentro = Dentro {
            ilegivel: lido.is_err(),
            pendente: false,
            vezes: [0; 2],
            resultado: lido.as_ref().map(|_| ()).map_err(String::clone),
            estado: lido.unwrap_or_default(),
        };
        Guarda {
            caminho,
            dentro: Mutex::new(dentro),
            na_tela: Default::default(),
        }
    }

    pub fn estado(&self) -> EstadoDux {
        self.dentro.lock().unwrap().estado.clone()
    }

    /// O estado e o que houve com o arquivo: não deu para ler, ou estava danificado.
    pub fn inicial(&self) -> EstadoInicial {
        let dentro = self.dentro.lock().unwrap();
        let leitura = dentro.resultado.as_ref().err();
        let recomecou = dentro.estado.recomecou.then(|| RECOMECOU.to_owned());
        EstadoInicial {
            estado: dentro.estado.clone(),
            erro: leitura.filter(|_| dentro.ilegivel).cloned().or(recomecou),
        }
    }

    /// Muda o estado e grava na hora.
    pub fn alterar(&self, mudar: impl FnOnce(&mut EstadoDux)) -> Result<(), String> {
        let mut dentro = self.dentro.lock().unwrap();
        mudar(&mut dentro.estado);
        self.gravar(&mut dentro)
    }

    /// Tira os "Responder depois" dos terminais que não existem mais. Só grava se algum saiu.
    pub fn esquecer_adiados(&self, existem: &[Terminal]) -> Result<(), String> {
        let mut dentro = self.dentro.lock().unwrap();
        let depois = &mut dentro.estado.responder_depois;
        let antes = depois.len();
        // As das tarefas seguradas (`modelo:...`) ainda não têm terminal.
        depois.retain(|c, _| c.starts_with("modelo:") || existem.iter().any(|t| t.address == *c));
        if depois.len() == antes {
            return Ok(());
        }
        self.gravar(&mut dentro)
    }

    /// Vale na hora, na memória. Vai para o disco com o `gravar_parado`, ou ao fechar.
    fn anotar(&self, qual: Adiado, valor: Value) -> u64 {
        let mut dentro = self.dentro.lock().unwrap();
        match qual {
            Adiado::Arranjo => dentro.estado.arranjo = Some(valor),
            Adiado::Aparencia => dentro.estado.aparencia = Some(valor),
        }
        dentro.pendente = true;
        let vez = &mut dentro.vezes[qual as usize];
        *vez += 1;
        *vez
    }

    /// Grava depois de 1 s sem outra mudança do mesmo. Um pedido que outro substituiu não grava nada.
    async fn adiar(&self, qual: Adiado, valor: Value) -> Result<(), String> {
        let vez = self.anotar(qual, valor);
        sleep(ATRASO).await;
        let mut dentro = self.dentro.lock().unwrap();
        if dentro.pendente && dentro.vezes[qual as usize] == vez {
            return self.gravar(&mut dentro);
        }
        dentro.resultado.clone()
    }

    /// O que a pessoa está vendo, até a próxima vez. Só na memória.
    fn na_tela(&self, ate: Option<f64>, em_andamento: Value) {
        if let Some(ate) = ate {
            *self.na_tela.lock().unwrap() = Some((ate, em_andamento));
        }
    }

    /// O clique em "Marcar como visto".
    fn marcar(&self, ate: Option<f64>, em_andamento: Value, agora: f64) -> Result<f64, String> {
        let visto = ver(self, ate, em_andamento, agora)?;
        // Senão, ao fechar, o que a tela mostrava antes do clique valeria por cima dele.
        *self.na_tela.lock().unwrap() = None;
        Ok(visto)
    }

    /// O app está fechando: o último que a tela mostrou conta como visto. Sem nada mostrado, a última
    /// visita fica como estava.
    pub fn fechar(&self, agora: f64) -> Result<(), String> {
        let visto = self.na_tela.lock().unwrap().take();
        if let Some((ate, em_andamento)) = visto {
            ver(self, Some(ate), em_andamento, agora)?;
        }
        self.gravar_pendente()
    }

    /// Grava já o que ainda esperava.
    fn gravar_pendente(&self) -> Result<(), String> {
        let mut dentro = self.dentro.lock().unwrap();
        if dentro.pendente {
            return self.gravar(&mut dentro);
        }
        Ok(())
    }

    fn gravar(&self, dentro: &mut Dentro) -> Result<(), String> {
        if !dentro.ilegivel {
            dentro.resultado = salvar(&self.caminho, &dentro.estado)
                .map_err(|e| format!("Não deu para salvar {}: {e}.", self.caminho.display()));
        }
        dentro.pendente = dentro.resultado.is_err();
        dentro.resultado.clone()
    }
}

#[tauri::command]
pub fn estado_inicial(guarda: State<Guarda>) -> EstadoInicial {
    guarda.inicial()
}

#[tauri::command]
pub fn estado_atual(painel: State<Painel>) -> EstadoAtual {
    painel.atual()
}

/// O botão "Tentar de novo".
#[tauri::command]
pub fn tentar_de_novo(painel: State<Painel>, qual: Laco) {
    painel.tentar_de_novo(qual);
}

/// Abre um terminal num bloco, por `sessao`: o número que os comandos abaixo recebem. `saida` leva os
/// bytes crus e os avisos (ver `Sessoes::abrir`).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn abrir_terminal(
    painel: State<'_, Painel>,
    sessoes: State<'_, Sessoes>,
    terminal: String,
    criado_ms: u64,
    cols: u16,
    rows: u16,
    observar: bool,
    saida: Channel<InvokeResponseBody>,
) -> Result<u32, Fim> {
    let nucleo = &painel.ligacao_de(&terminal).nucleo;
    let alvo = Alvo {
        terminal,
        criado_ms,
    };
    let motor = motor_de(&alvo.terminal);
    let abriu = sessoes.abrir(nucleo, alvo, (cols, rows), observar, saida);
    abriu.await.map_err(|fim| Fim {
        mensagem: dito(motor, fim.mensagem),
        ..fim
    })
}

/// Só a partir de um clique ou de uma tecla no bloco.
#[tauri::command]
pub async fn ativar(
    sessoes: State<'_, Sessoes>,
    sessao: u32,
    cols: u16,
    rows: u16,
) -> Result<(), Fim> {
    sessoes.ativar(sessao, cols, rows).await
}

#[tauri::command]
pub async fn digitar(
    sessoes: State<'_, Sessoes>,
    sessao: u32,
    bytes: Vec<u8>,
) -> Result<(), String> {
    sessoes.digitar(sessao, bytes).await
}

/// O que o xterm respondeu sozinho, sem ninguém digitar.
#[tauri::command]
pub async fn responder_automatico(
    sessoes: State<'_, Sessoes>,
    sessao: u32,
    bytes: Vec<u8>,
) -> Result<(), String> {
    sessoes.responder(sessao, bytes).await
}

#[tauri::command]
pub async fn confirmar(sessoes: State<'_, Sessoes>, sessao: u32, bytes: u32) -> Result<(), String> {
    sessoes.confirmar(sessao, bytes).await;
    Ok(())
}

#[tauri::command]
pub async fn redimensionar(
    sessoes: State<'_, Sessoes>,
    sessao: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    sessoes.redimensionar(sessao, cols, rows).await
}

#[tauri::command]
pub async fn focar(sessoes: State<'_, Sessoes>, sessao: u32, ganhou: bool) -> Result<(), String> {
    sessoes.focar(sessao, ganhou).await
}

#[tauri::command]
pub async fn fechar_terminal(sessoes: State<'_, Sessoes>, sessao: u32) -> Result<(), String> {
    sessoes.fechar(sessao).await;
    Ok(())
}

/// A tela do terminal e até `linhas` (1 a 200) do histórico acima dela.
#[tauri::command]
pub async fn ler_tela(
    painel: State<'_, Painel>,
    terminal: String,
    linhas: u32,
) -> Result<String, String> {
    let lido = painel
        .ligacao_de(&terminal)
        .ler_tela(&terminal, linhas)
        .await;
    lido.map_err(|e| dito(motor_de(&terminal), e.to_string()))
}

/// Escreve no terminal de um agente: a tela só chama a partir de um clique, e só para perguntas.
/// `terminal` é o endereço (`address`), não o nome, e `pedido` são os campos do `Terminal` que a pessoa
/// via. O que não foi enviado vem na `Resposta`, nunca como erro.
///
/// O hc segura a tecla até a pessoa passar 3 s sem digitar naquele terminal, e não dá para cancelar:
/// se ela estiver digitando lá, a tecla chega 3 s ou mais depois da conferência.
#[tauri::command]
pub async fn responder_opcao(
    painel: State<'_, Painel>,
    terminal: String,
    numero: usize,
    rotulo: String,
    pedido: Pedido,
) -> Result<Resposta, String> {
    let ligacao = painel.ligacao_de(&terminal);
    let fim = ligacao.responder(&terminal, numero, &rotulo, &pedido).await;
    let motor = motor_de(&terminal);
    Ok(Resposta {
        motivo: fim.motivo.map(|m| dito(motor, m)),
        ..fim
    })
}

/// Solta uma tarefa segurada: a tela só chama a partir de um clique. `em` é o do pedido que a pessoa via. O
/// que não foi escrito vem na `Resposta`, nunca como erro.
#[tauri::command]
pub async fn escolher_modelo(
    terminal: String,
    em: f64,
    escolha: String,
) -> Result<Resposta, String> {
    let escolha = Escolha::ler(&escolha).ok_or("Essa escolha de modelo não existe.")?;
    Ok(scripts::escolher(&terminal, em, escolha).await)
}

#[tauri::command]
pub async fn modelos() -> Result<Value, String> {
    scripts::modelos().await.map_err(|e| e.to_string())
}

/// Esconde um pedido até ele mudar: `chave` e `numero` são a `chave` e a `vez` do item.
#[tauri::command]
pub async fn responder_depois(
    guarda: State<'_, Guarda>,
    chave: String,
    numero: u64,
) -> Result<(), String> {
    guarda.alterar(|e| {
        e.responder_depois.insert(chave, numero);
    })
}

/// O "Trazer de volta" do `responder_depois`.
#[tauri::command]
pub async fn trazer_de_volta(guarda: State<'_, Guarda>, chave: String) -> Result<(), String> {
    guarda.alterar(|e| {
        e.responder_depois.remove(&chave);
    })
}

/// O "Trazer de volta" de um líder que não voltou: a tela só chama a partir de um clique. `Ok` só com o agente à
/// vista, o que leva até 2 minutos. `created_ms` é o do `Terminal` que a pessoa via.
#[tauri::command]
pub async fn retomar_lider(
    painel: State<'_, Painel>,
    terminal: String,
    created_ms: Option<u64>,
) -> Result<(), String> {
    let script = scripts::herdr_retomar();
    painel.retomar_lider(&script, &terminal, created_ms).await
}

/// Os projetos conhecidos, com o time de cada um. Leva até 5 s se um disco não responde.
#[tauri::command]
pub async fn equipes(guarda: State<'_, Guarda>) -> Result<Vec<Equipe>, String> {
    Ok(lider::equipes(guarda.estado().projetos).await)
}

/// A janela do sistema para escolher uma pasta, que entra nos projetos conhecidos. `None` se a pessoa desistiu.
/// `organizacao`: a de uma pasta nova. Sem ela, ou com uma que não existe, é Pessoal; uma conhecida fica onde está.
#[tauri::command]
pub async fn escolher_pasta(
    app: AppHandle,
    janela: WebviewWindow,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    organizacao: Option<String>,
) -> Result<Option<String>, String> {
    let (escolheu, escolhida) = oneshot::channel();
    let dialogo = app.dialog().file().set_parent(&janela);
    let dialogo = dialogo.set_title("Escolha a pasta do projeto");
    dialogo.pick_folder(|pasta| _ = escolheu.send(pasta));
    let escolhida = escolhida.await.ok().flatten().map(|p| p.into_path());
    let escolhida = escolhida.transpose().map_err(|e| e.to_string())?;
    painel.conhecer_pasta(&guarda, &emissor(&app), escolhida, organizacao.as_deref())
}

/// Abre um líder: a tela só chama a partir de um clique. Leva até uns 100 s, mais a espera pelo clique anterior.
/// `ja_aberto`: já havia um daquela frente ali, e é ele que volta.
#[tauri::command]
pub async fn abrir_lider(
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    pedido: NovoLider,
) -> Result<LiderAberto, String> {
    let core = pasta_core(|v| std::env::var_os(v), None).unwrap_or_default();
    painel.abrir_lider(&guarda, &core, pedido).await
}

/// A chave "Abrir líderes novos no motor do Dux". Ligar pode levar alguns segundos, e com um líder abrindo espera por
/// ele. Os agentes abertos ficam onde estão. Recusada, ela continua como estava.
#[tauri::command]
pub async fn ligar_motor(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    ligado: bool,
) -> Result<(), String> {
    painel.ligar_motor(&guarda, &emissor(&app), ligado).await
}

/// Encerra um agente do motor do Dux: a tela só chama a partir de um clique. `created_ms` é o do `Terminal` que a
/// pessoa via.
#[tauri::command]
pub async fn encerrar_terminal(
    painel: State<'_, Painel>,
    terminal: String,
    created_ms: Option<u64>,
) -> Result<(), String> {
    painel.encerrar_terminal(&terminal, created_ms).await
}

/// Tira o projeto da lista: só com um clique, e só um sem líder vivo. Nada muda no disco dele nem nos agentes.
#[tauri::command]
pub async fn tirar_projeto(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    pasta: String,
) -> Result<(), String> {
    painel.tirar_projeto(&guarda, &emissor(&app), &pasta, agora_ms())
}

/// O "Desfazer" do `tirar_projeto`.
#[tauri::command]
pub async fn devolver_projeto(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    pasta: String,
) -> Result<(), String> {
    painel.mudar_projetos(&guarda, &emissor(&app), |e| devolver(e, &pasta))
}

/// As pastas fora da lista, para a tela mostrar e devolver.
#[tauri::command]
pub async fn projetos_tirados(guarda: State<'_, Guarda>) -> Result<Vec<String>, String> {
    Ok(tirados(&guarda.estado()))
}

/// Devolve o id da nova.
#[tauri::command]
pub async fn criar_organizacao(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    nome: String,
) -> Result<String, String> {
    painel.mudar_organizacoes(&guarda, &emissor(&app), |o| organizacoes::criar(o, &nome))
}

/// O nome e a `cor`, de 0 a 7.
#[tauri::command]
pub async fn mudar_organizacao(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    id: String,
    nome: String,
    cor: u8,
) -> Result<(), String> {
    let mudar = |o: &mut Organizacoes| organizacoes::mudar(o, &id, &nome, cor);
    painel.mudar_organizacoes(&guarda, &emissor(&app), mudar)
}

/// Só uma sem projetos na lista, e nunca Pessoal.
#[tauri::command]
pub async fn apagar_organizacao(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    id: String,
) -> Result<(), String> {
    painel.apagar_organizacao(&guarda, &emissor(&app), &id)
}

/// A que a tela mostra. Sem `id`, ou com um que não existe, são todas.
#[tauri::command]
pub async fn escolher_organizacao(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    id: Option<String>,
) -> Result<(), String> {
    painel.mudar_organizacoes(&guarda, &emissor(&app), |o| {
        organizacoes::escolher(o, id.clone());
        Ok(())
    })
}

/// Leva o projeto, e o que há dentro dele, para a organização `id`. Só sem líder vivo.
#[tauri::command]
pub async fn mover_projeto(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    pasta: String,
    id: String,
) -> Result<(), String> {
    painel.mover_projeto(&guarda, &emissor(&app), &pasta, &id)
}

/// O "Desfazer" do `mover_projeto`. `antes`: os registros que havia na pasta e dentro dela.
#[tauri::command]
pub async fn desfazer_mover(
    app: AppHandle,
    painel: State<'_, Painel>,
    guarda: State<'_, Guarda>,
    pasta: String,
    antes: BTreeMap<String, String>,
) -> Result<(), String> {
    painel.desfazer_mover(&guarda, &emissor(&app), &pasta, &antes)
}

/// Um pedido novo aos líderes marcados: a tela só chama a partir de um clique ou Enter. Devolve o `id`
/// assim que ele está gravado; cada envio aparece depois em `dux://pedidos`. Com erro, nada saiu.
#[tauri::command]
pub async fn enviar_pedido(
    app: AppHandle,
    texto: String,
    destinos: Vec<NovoDestino>,
) -> Result<String, String> {
    escrever_pedido(app, move |p| p.criar(&texto, destinos, agora_ms())).await
}

/// "Falar deste pedido": a mensagem seguinte, só para os líderes em `vivos`, por código. Só a partir de
/// um clique ou Enter. Responde como o `enviar_pedido`.
#[tauri::command]
pub async fn falar_do_pedido(
    app: AppHandle,
    id: String,
    texto: String,
    vivos: BTreeMap<String, Vivo>,
) -> Result<(), String> {
    let falar = move |p: &mut Pedidos| p.falar(&id, &texto, &vivos, agora_ms()).map(|s| ((), s));
    escrever_pedido(app, falar).await
}

/// O "Tentar de novo" de uma mensagem recusada. Só a partir de um clique.
#[tauri::command]
pub async fn tentar_envio(
    app: AppHandle,
    id: String,
    n: u32,
    codigo: String,
    vivo: Vivo,
) -> Result<(), String> {
    let tentar = move |p: &mut Pedidos| {
        p.tentar(&id, n, &codigo, &vivo, agora_ms())
            .map(|s| ((), s))
    };
    escrever_pedido(app, tentar).await
}

#[tauri::command]
pub async fn concluir_pedido(app: AppHandle, id: String, concluido: bool) -> Result<(), String> {
    mudar_pedidos(app, move |p| p.concluir(&id, concluido, agora_ms())).await
}

/// A pessoa abriu o cartão, com tudo até `ate`: o maior `em` das respostas e dos resumos nele.
#[tauri::command]
pub async fn ver_pedido(app: AppHandle, id: String, ate: f64) -> Result<(), String> {
    mudar_pedidos(app, move |p| p.ver(&id, ate)).await
}

#[tauri::command]
pub async fn salvar_rascunho(
    app: AppHandle,
    texto: String,
    para: Vec<String>,
) -> Result<(), String> {
    let guardar = move |p: &mut Pedidos| {
        p.rascunho = Rascunho { texto, para };
        Ok(())
    };
    mudar_pedidos(app, guardar).await
}

async fn mudar_pedidos(
    app: AppHandle,
    mudar: impl FnOnce(&mut Pedidos) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    let (painel, caixa) = (app.state::<Painel>(), app.state::<Caixa>());
    painel.mudar_pedidos(&caixa, &emissor(&app), mudar).await
}

/// Grava o que vai sair e começa os envios, um por líder e ao mesmo tempo, sem esperar por eles.
async fn escrever_pedido<T: Send + 'static>(
    app: AppHandle,
    mudar: impl FnOnce(&mut Pedidos) -> Result<(T, Vec<Saida>), String> + Send + 'static,
) -> Result<T, String> {
    let (painel, caixa) = (app.state::<Painel>(), app.state::<Caixa>());
    let emitir = emissor(&app);
    let (fim, saidas) = painel.escrever_pedido(&caixa, &emitir, mudar).await?;
    for saida in saidas {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let (painel, caixa) = (app.state::<Painel>(), app.state::<Caixa>());
            painel.entregar(&caixa, &emissor(&app), saida).await;
        });
    }
    Ok(fim)
}

/// Como o painel fala com a tela.
pub fn emissor(app: &AppHandle) -> impl Fn(&str, &Value) {
    // Só falha se a janela já fechou.
    |evento, valor| {
        let _ = app.emit(evento, valor);
    }
}

/// Responde só depois de gravar (ou de outro arranjo tomar a vez), para o erro chegar a quem pediu.
#[tauri::command]
pub async fn salvar_arranjo(guarda: State<'_, Guarda>, arranjo: Value) -> Result<(), String> {
    guarda.adiar(Adiado::Arranjo, arranjo).await
}

/// O que a pessoa escolheu em "Aparência". A tela já mudou; a barra da janela muda aqui.
#[tauri::command]
pub async fn salvar_aparencia(
    janela: WebviewWindow,
    guarda: State<'_, Guarda>,
    aparencia: Value,
) -> Result<(), String> {
    // Sem isto, só a barra fica no tema de antes: não é motivo para não guardar a escolha.
    let _ = vestir(&janela, tema_de(Some(&aparencia)));
    guarda.adiar(Adiado::Aparencia, aparencia).await
}

/// A barra, e o fundo que aparece onde a página ainda não pintou: ao abrir e ao aumentar a janela.
pub fn vestir(janela: &WebviewWindow, tema: Option<Theme>) -> tauri::Result<()> {
    janela.set_theme(tema)?;
    // Os dois lados do `--fundo`.
    let fundo = match janela.theme()? {
        Theme::Dark => Color(0x08, 0x09, 0x0c, 0xff),
        _ => Color(0xff, 0xff, 0xff, 0xff),
    };
    janela.set_background_color(Some(fundo))
}

/// O tema da janela na aparência guardada. `None` é o do Windows.
pub fn tema_de(aparencia: Option<&Value>) -> Option<Theme> {
    match aparencia?.get("tema")?.as_str()? {
        "claro" => Some(Theme::Light),
        "escuro" => Some(Theme::Dark),
        _ => None,
    }
}

/// O Markdown do relatório de um papel, dos projetos conhecidos ou das worktrees com tarefas.
#[tauri::command]
pub async fn ler_relatorio(
    guarda: State<'_, Guarda>,
    painel: State<'_, Painel>,
    caminho: String,
) -> Result<String, String> {
    let mut pastas = guarda.estado().projetos;
    pastas.extend(painel.pastas_das_tarefas());
    // Um disco que não responde prende só esta leitura, e não quem cuida dos agentes.
    let lido =
        tauri::async_runtime::spawn_blocking(move || relatorio(&pastas, Path::new(&caminho)));
    lido.await.map_err(|e| e.to_string())?
}

/// O texto do relatório, só se ele é um `.md` dentro de `<pasta>/.herdr/runs/` de uma das `pastas`.
fn relatorio(pastas: &[String], caminho: &Path) -> Result<String, String> {
    let falhou = |e: io::Error| match e.kind() {
        ErrorKind::NotFound => "Este relatório não existe mais.".to_owned(),
        _ => format!("Não deu para ler o relatório: {e}."),
    };
    // Sem `..`, links nem junções, dos dois lados. O `.herdr/runs` entra depois: ele também pode ser um link.
    let real = caminho.canonicalize().map_err(falhou)?;
    let dentro = pastas.iter().any(|pasta| {
        let pasta = Path::new(pasta).canonicalize();
        pasta.is_ok_and(|p| real.starts_with(p.join(".herdr").join("runs")))
    });
    if !dentro || real.extension().is_none_or(|e| e != "md") {
        return Err("Este arquivo não é um relatório de um time que o Dux conhece.".into());
    }
    let mut bytes = Vec::new();
    let arquivo = File::open(&real).map_err(falhou)?;
    let mut ate_o_limite = arquivo.take(LIMITE_RELATORIO + 1);
    ate_o_limite.read_to_end(&mut bytes).map_err(falhou)?;
    if bytes.len() as u64 > LIMITE_RELATORIO {
        return Err("Este relatório tem mais de 2 MiB, e o Dux não abre um tão grande.".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Os papéis do time de cada líder, e o projeto a que pertence cada uma das `pastas`. Leva até 5 s se um
/// disco não responde.
#[tauri::command]
pub async fn papeis_dos_times(times: Vec<TimePedido>, pastas: Vec<String>) -> PapeisLidos {
    let globais = papeis::pastas_dos_globais(|v| std::env::var_os(v));
    papeis::ler(times, pastas, globais).await
}

/// Troca a fila de modelos de um papel, em todos os projetos se ele é `comum`: a tela só chama a partir de um
/// clique. `de` e `comum` são o que ela mostrava: se não é mais assim, nada é gravado, e a resposta é `false`.
/// Sem `para`, o papel volta a não ter fila.
#[tauri::command]
pub async fn mudar_fila(
    pasta: String,
    papel: String,
    comum: bool,
    de: Option<Vec<String>>,
    para: Option<Vec<String>>,
) -> Result<bool, String> {
    let globais = papeis::pastas_dos_globais(|v| std::env::var_os(v));
    let core = pasta_core(|v| std::env::var_os(v), None).unwrap_or_default();
    let mudanca = Mudanca {
        pasta,
        papel,
        comum,
        de,
        para,
    };
    fila::mudar(mudanca, globais, core).await
}

/// O que o Herdr confere em cada modelo antes de abri-lo, além da cota. Leva até 35 s se o disco ou o `opencode`
/// não respondem.
#[tauri::command]
pub async fn conferir_modelos(templates: Vec<String>) -> Conferidos {
    let var = |v: &str| std::env::var_os(v);
    let core = pasta_core(var, None).unwrap_or_default();
    modelos::conferir(templates, core, var, modelos::opencode()).await
}

/// Se o ai-memory está no computador. Só procura: não diz se ele funciona. Leva até 20 s se um disco não responde, e
/// aí diz que sim.
#[tauri::command]
pub async fn tem_memoria() -> bool {
    memoria::tem(memoria::programa, scripts::LIMITE).await
}

/// Como está o ai-memory. Leva até 20 s. Há uma conferida por vez, e quem chega no meio recebe o resultado dela.
#[tauri::command]
pub async fn ler_memoria() -> Memoria {
    static FILA: Fila = Fila::nova();
    let conferida = memoria::conferir(memoria::programa, scripts::LIMITE);
    FILA.conferir(conferida).await
}

/// A pessoa respondeu à recomendação do ai-memory. Mesmo com um erro ao gravar, vale até o Dux fechar.
#[tauri::command]
pub async fn responder_memoria(guarda: State<'_, Guarda>) -> Result<(), String> {
    guarda.alterar(|e| e.memoria_respondida = true)
}

/// Muda um campo da pausa de um modelo, neste computador: a tela só chama a partir de um clique. `campo` é `on`,
/// `5h` ou `semana`, e `de` é o que ela mostrava: se não é mais assim, nada é gravado, e a resposta é `false`.
#[tauri::command]
pub async fn mudar_pausa(
    app: AppHandle,
    painel: State<'_, Painel>,
    modelo: String,
    campo: String,
    de: Value,
    para: Value,
) -> Result<bool, String> {
    let config = app.path().config_dir().ok();
    // Sem ela, o arquivo das pausas passaria por um que não existe, e ninguém veria que está estragado.
    let core = pasta_core(|v| std::env::var_os(v), config);
    let core = core.ok_or("Não deu para achar a pasta do Herdr.")?;
    let mudanca = MudancaDaPausa {
        modelo,
        campo,
        de,
        para,
    };
    let fim = pausa::mudar(mudanca, &scripts::herdr_uso(), &core).await;
    // Mesmo com um erro: a tela tem de mostrar o que ficou.
    painel.tentar_de_novo(Laco::Pausas);
    fim
}

/// Arquiva as tarefas nestas pastas, o `dir` de cada uma: a tela só chama a partir de um clique. Todas ou nenhuma, e
/// nunca com alguém trabalhando numa delas. Devolve os lugares novos, na mesma ordem, que são o que o "Desfazer" passa ao
/// `restaurar_tarefa`.
#[tauri::command]
pub async fn arquivar_tarefa(app: AppHandle, dirs: Vec<String>) -> Result<Vec<String>, String> {
    arquivo::na_vez(move || app.state::<Painel>().mover_tarefas(&dirs, true)).await
}

/// O caminho de volta do `arquivar_tarefa`, com o `dir` das arquivadas.
#[tauri::command]
pub async fn restaurar_tarefa(app: AppHandle, dirs: Vec<String>) -> Result<Vec<String>, String> {
    arquivo::na_vez(move || app.state::<Painel>().mover_tarefas(&dirs, false)).await
}

/// "Marcar como visto": a tela só chama a partir de um clique. `ate` é o `lido_em` das tarefas à
/// vista, e não a hora do clique: o que chegou entre os dois a pessoa ainda não viu. `em_andamento`
/// é o `dir` das que não estavam entregues na tela: ao terminar, elas ainda têm de aparecer, mesmo
/// com um relatório mais velho que `ate`. Devolve a hora que ficou guardada.
#[tauri::command]
pub async fn marcar_visto(
    guarda: State<'_, Guarda>,
    ate: Option<f64>,
    em_andamento: Value,
) -> Result<f64, String> {
    guarda.marcar(ate, em_andamento, agora())
}

/// O que a pessoa está vendo nos Times, com os mesmos dados do `marcar_visto`. A tela só chama com o
/// bloco à vista e a janela em foco. Nada é gravado até o app fechar.
#[tauri::command]
pub fn times_na_tela(guarda: State<Guarda>, ate: Option<f64>, em_andamento: Value) {
    guarda.na_tela(ate, em_andamento);
}

fn ver(guarda: &Guarda, ate: Option<f64>, em_andamento: Value, agora: f64) -> Result<f64, String> {
    // Um NaN chega da tela como `null`.
    let Some(ate) = ate.filter(|a| a.is_finite()) else {
        return Err("Não deu para saber de quando são as tarefas na tela.".into());
    };
    let mut visto = ate.min(agora);
    guarda.alterar(|e| {
        // Nunca para trás, menos de uma hora no futuro: ela esconderia entregas que ninguém viu.
        if let Some(antes) = e.ultima_visita.filter(|a| *a <= agora) {
            visto = visto.max(antes);
        }
        e.ultima_visita = Some(visto);
        e.em_andamento = textos(&em_andamento);
    })?;
    Ok(visto)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use serde_json::json;

    use super::*;
    use crate::dados::estado::carregar_estado as carregar;
    use crate::dados::teste::Pasta;

    const DECIMO: Duration = Duration::from_millis(100);

    #[tokio::test(start_paused = true)]
    async fn mudancas_seguidas_viram_uma_gravacao() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("dux/estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        let segunda = async {
            sleep(DECIMO * 6).await;
            guarda.adiar(Adiado::Arranjo, json!(2)).await
        };
        let espiar = async {
            sleep(DECIMO * 15).await;
            assert!(!caminho.exists(), "gravou antes de 1 s sem mudança");
        };
        let (a, b, ()) = tokio::join!(guarda.adiar(Adiado::Arranjo, json!(1)), segunda, espiar);
        assert_eq!((a, b), (Ok(()), Ok(())));
        assert_eq!(carregar(&caminho).unwrap().arranjo, Some(json!(2)));
    }

    /// Para em meio segundo, com o arranjo ainda por gravar.
    async fn mudar_e_nao_esperar(guarda: &Guarda, arranjo: Value) {
        tokio::select! {
            _ = guarda.adiar(Adiado::Arranjo, arranjo) => panic!("não esperou"),
            _ = sleep(DECIMO * 5) => {}
        }
    }

    #[tokio::test(start_paused = true)]
    async fn um_comando_nao_apaga_o_campo_do_outro() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        mudar_e_nao_esperar(&guarda, json!(1)).await;
        guarda.alterar(|e| e.ultima_visita = Some(7.0)).unwrap();
        guarda.alterar(|e| e.projetos.push("C:/a".into())).unwrap();
        let gravado = carregar(&caminho).unwrap();
        assert_eq!(gravado.arranjo, Some(json!(1)));
        assert_eq!(gravado.ultima_visita, Some(7.0));
        assert_eq!(gravado.projetos, ["C:/a"]);
        assert_eq!(gravado, guarda.estado());
    }

    #[tokio::test(start_paused = true)]
    async fn fechar_grava_o_que_esperava() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        guarda.gravar_pendente().unwrap();
        assert!(!caminho.exists(), "nada mudou");
        mudar_e_nao_esperar(&guarda, json!(1)).await;
        guarda.fechar(105.0).unwrap();
        let gravado = carregar(&caminho).unwrap();
        assert_eq!(gravado.arranjo, Some(json!(1)));
        assert_eq!(gravado.ultima_visita, None);
    }

    /// A cor muda muitas vezes enquanto a pessoa arrasta, e o arranjo pode mudar no meio.
    #[tokio::test(start_paused = true)]
    async fn a_aparencia_espera_e_nao_atrapalha_o_arranjo() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        let cor = |n: u8| guarda.adiar(Adiado::Aparencia, json!({"cor": n}));
        let segunda = async {
            sleep(DECIMO * 5).await;
            cor(2).await
        };
        let arranjo = async {
            sleep(DECIMO * 9).await;
            guarda.adiar(Adiado::Arranjo, json!(7)).await
        };
        let espiar = async {
            sleep(DECIMO * 14).await;
            assert!(!caminho.exists(), "gravou antes de 1 s sem mudança");
            sleep(DECIMO * 2).await;
            // Nem o arranjo, que veio depois, adia a gravação da última cor.
            carregar(&caminho).unwrap().aparencia
        };
        let (a, b, c, gravada) = tokio::join!(cor(1), segunda, arranjo, espiar);
        assert_eq!((a, b, c), (Ok(()), Ok(()), Ok(())));
        assert_eq!(gravada, Some(json!({"cor": 2})));
        assert_eq!(carregar(&caminho).unwrap().arranjo, Some(json!(7)));
    }

    #[tokio::test(start_paused = true)]
    async fn fechar_grava_a_ultima_aparencia() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        for tema in ["claro", "escuro"] {
            // Quem fecha não espera a gravação: só o pedido foi feito.
            guarda.anotar(Adiado::Aparencia, json!({ "tema": tema }));
        }
        assert!(!caminho.exists());
        guarda.fechar(105.0).unwrap();
        let gravado = carregar(&caminho).unwrap();
        assert_eq!(gravado.aparencia, Some(json!({"tema": "escuro"})));
    }

    #[test]
    fn o_tema_da_janela() {
        for (aparencia, tema) in [
            (json!({"tema": "claro"}), Some(Theme::Light)),
            (json!({"tema": "escuro"}), Some(Theme::Dark)),
            (json!({"tema": "sistema"}), None),
            (json!({"tema": "neon"}), None),
            (json!({"tema": 7}), None),
            (json!("escuro"), None),
        ] {
            assert_eq!(tema_de(Some(&aparencia)), tema, "{aparencia}");
        }
        assert_eq!(tema_de(None), None);
    }

    #[tokio::test(start_paused = true)]
    async fn arquivo_ilegivel_nao_e_sobrescrito() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        fs::create_dir(&caminho).unwrap();
        let guarda = Guarda::abrir(caminho.clone());
        assert_eq!(guarda.estado(), EstadoDux::default());
        let inicial = serde_json::to_value(guarda.inicial()).unwrap();
        assert_eq!(inicial["projetos"], json!([]));
        // O arquivo volta a dar para ler: continua valendo o que está nele, não o padrão.
        fs::remove_dir(&caminho).unwrap();
        fs::write(&caminho, r#"{"ultima_visita": 7}"#).unwrap();
        let erro = guarda.adiar(Adiado::Arranjo, json!(1)).await.unwrap_err();
        assert!(
            erro.contains("ler") && erro.contains("estado.json"),
            "{erro}"
        );
        assert_eq!(inicial["erro"], erro.as_str(), "não avisou ao abrir");
        assert_eq!(
            guarda.alterar(|e| e.ultima_visita = None),
            Err(erro.clone())
        );
        assert_eq!(guarda.gravar_pendente(), Err(erro));
        assert_eq!(carregar(&caminho).unwrap().ultima_visita, Some(7.0));
    }

    #[test]
    fn arquivo_danificado_e_dito_ao_abrir() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        fs::write(&caminho, "{").unwrap();
        let erro =
            |guarda: &Guarda| serde_json::to_value(guarda.inicial()).unwrap()["erro"].clone();
        let guarda = Guarda::abrir(caminho.clone());
        let aviso = "O arquivo do Dux estava danificado. Guardei uma cópia e comecei de novo.";
        assert_eq!(erro(&guarda), aviso);
        // Daqui em diante ele grava, e a próxima abertura não tem o que dizer.
        guarda.alterar(|e| e.ultima_visita = Some(7.0)).unwrap();
        assert_eq!(erro(&Guarda::abrir(caminho)), Value::Null);
    }

    #[tokio::test(start_paused = true)]
    async fn gravacao_que_falha_tenta_de_novo() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("dux/estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        // Um arquivo no lugar da pasta `dux`.
        fs::write(pasta.join("dux"), "").unwrap();
        let erro = guarda.adiar(Adiado::Arranjo, json!(1)).await.unwrap_err();
        assert!(erro.contains("salvar"), "{erro}");
        assert!(guarda.inicial().erro.is_none(), "a leitura deu certo");
        fs::remove_file(pasta.join("dux")).unwrap();
        guarda.gravar_pendente().unwrap();
        assert_eq!(carregar(&caminho).unwrap().arranjo, Some(json!(1)));
    }

    /// A recomendação do ai-memory não volta nesta sessão, nem com um F5.
    #[test]
    fn a_resposta_da_memoria_vale_mesmo_sem_gravar() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        fs::create_dir(&caminho).unwrap();
        let guarda = Guarda::abrir(caminho);
        let na_tela =
            || serde_json::to_value(guarda.inicial()).unwrap()["memoria_respondida"].clone();
        assert_eq!(na_tela(), false);
        assert!(guarda.alterar(|e| e.memoria_respondida = true).is_err());
        assert_eq!(na_tela(), true);
    }

    /// Uma pasta com `projeto/.herdr/runs/r1/qa.md`, e o caminho dela.
    fn com_relatorio(pasta: &Path, projeto: &str) -> PathBuf {
        let run = pasta.join(projeto).join(".herdr").join("runs").join("r1");
        fs::create_dir_all(&run).unwrap();
        fs::write(run.join("qa.md"), format!("# QA de {projeto}")).unwrap();
        run
    }

    fn ler_em(pastas: &[PathBuf], caminho: &Path) -> Result<String, String> {
        let pastas: Vec<_> = pastas.iter().map(|p| p.display().to_string()).collect();
        relatorio(&pastas, caminho)
    }

    #[test]
    fn relatorio_de_projeto_e_de_worktree() {
        let pasta = Pasta::nova();
        let pastas = [pasta.join("Padaria Ção"), pasta.join("worktrees/loja-1")];
        for (projeto, lido) in ["Padaria Ção", "worktrees/loja-1"].iter().zip(&pastas) {
            let run = com_relatorio(&pasta, projeto);
            let texto = format!("# QA de {projeto}");
            assert_eq!(ler_em(&pastas, &run.join("qa.md")), Ok(texto.clone()));
            // O mesmo arquivo escrito de outro jeito.
            let torto = lido.join(".herdr/runs/r1/../r1/qa.md");
            assert_eq!(ler_em(&pastas, &torto), Ok(texto));
        }
        assert!(ler_em(&pastas[..1], &pastas[1].join(".herdr/runs/r1/qa.md")).is_err());
    }

    #[test]
    fn relatorio_so_md_dentro_de_runs() {
        let pasta = Pasta::nova();
        let loja = pasta.join("loja");
        let run = com_relatorio(&pasta, "loja");
        let outra = com_relatorio(&pasta, "outra");
        let vizinha = loja.join(".herdr").join("runs-x");
        fs::create_dir_all(&vizinha).unwrap();
        fs::create_dir(run.join("pasta.md")).unwrap();
        for fora in [
            loja.join("x.md"),
            loja.join(".herdr/team.md"),
            vizinha.join("qa.md"),
            run.join("qa.txt"),
            run.join("sem-terminacao"),
        ] {
            fs::write(fora, "segredo").unwrap();
        }
        for recusado in [
            PathBuf::from(r"C:\Windows\win.ini"),
            loja.join("x.md"),
            run.join("../../../x.md"),
            loja.join(".herdr/team.md"),
            vizinha.join("qa.md"),
            outra.join("qa.md"),
            run.join("qa.txt"),
            run.join("sem-terminacao"),
            run.join("pasta.md"),
            PathBuf::new(),
            PathBuf::from("qa.md"),
        ] {
            let lido = ler_em(std::slice::from_ref(&loja), &recusado);
            assert!(lido.is_err(), "leu {}", recusado.display());
        }
        // Uma pasta vazia na lista não vale por todas.
        assert!(ler_em(&[PathBuf::new()], &run.join("qa.md")).is_err());
    }

    #[test]
    fn relatorio_que_sumiu_diz_isso() {
        let pasta = Pasta::nova();
        let run = com_relatorio(&pasta, "loja");
        let erro = ler_em(&[pasta.join("loja")], &run.join("back.md")).unwrap_err();
        assert!(erro.contains("não existe mais"), "{erro}");
    }

    #[test]
    fn relatorio_grande_ou_com_bytes_estranhos() {
        let pasta = Pasta::nova();
        let run = com_relatorio(&pasta, "loja");
        let caminho = run.join("qa.md");
        let ler = || ler_em(&[pasta.join("loja")], &caminho);
        fs::write(&caminho, vec![b'a'; 2 * 1024 * 1024]).unwrap();
        assert_eq!(ler().unwrap().len(), 2 * 1024 * 1024);
        fs::write(&caminho, vec![b'a'; 2 * 1024 * 1024 + 1]).unwrap();
        assert!(ler().unwrap_err().contains("2 MiB"));
        fs::write(&caminho, b"a\xffb").unwrap();
        assert_eq!(ler().unwrap(), "a\u{fffd}b");
    }

    /// Uma junção, que qualquer pessoa cria sem ser administrador.
    #[cfg(windows)]
    #[test]
    fn relatorio_nao_segue_juncao_para_fora() {
        let pasta = Pasta::nova();
        let run = com_relatorio(&pasta, "loja");
        let fora = pasta.join("fora");
        fs::create_dir_all(fora.join("r1")).unwrap();
        fs::write(fora.join("r1").join("qa.md"), "segredo").unwrap();
        let ligar = |de: &Path, para: &Path| {
            let mut mklink = std::process::Command::new("cmd");
            let mklink = mklink.args(["/c", "mklink", "/J"]).args([de, para]);
            assert!(mklink.output().unwrap().status.success());
        };
        ligar(&run.join("atalho"), &fora.join("r1"));
        // Nem se a própria `runs` é a junção.
        let padaria = pasta.join("padaria");
        fs::create_dir_all(padaria.join(".herdr")).unwrap();
        ligar(&padaria.join(".herdr").join("runs"), &fora);
        let pastas = [pasta.join("loja"), padaria.clone()];
        for caminho in [
            run.join("atalho").join("qa.md"),
            padaria.join(".herdr").join("runs").join("r1").join("qa.md"),
        ] {
            assert!(caminho.exists(), "a junção não funcionou");
            let lido = ler_em(&pastas, &caminho);
            assert!(lido.is_err(), "leu {}", caminho.display());
        }
    }

    #[test]
    fn visto_vai_ate_a_leitura_da_tela() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let abrir = || Guarda::abrir(caminho.clone());
        let guarda = abrir();
        assert_eq!(ver(&guarda, Some(100.9), json!([]), 105.0), Ok(100.9));
        // Uma entrega de 100,5 foi vista; uma de 103, entre a leitura e o clique, não. Também ao reabrir.
        assert_eq!(abrir().estado().ultima_visita, Some(100.9));
        // Uma leitura mais velha não volta atrás.
        assert_eq!(ver(&guarda, Some(100.2), json!([]), 106.0), Ok(100.9));
        // Uma hora no futuro esconderia o que ainda não aconteceu.
        assert_eq!(ver(&guarda, Some(9e9), json!([]), 107.5), Ok(107.5));
        assert_eq!(abrir().estado().ultima_visita, Some(107.5));
    }

    #[test]
    fn visto_guarda_o_que_ainda_nao_terminou() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        let marcar = |lista: Value| {
            ver(&guarda, Some(100.9), lista, 105.0).unwrap();
            let gravado = carregar(&caminho).unwrap();
            assert_eq!(gravado.ultima_visita, Some(100.9));
            gravado.em_andamento
        };
        assert_eq!(
            marcar(json!(["login", 7, null, "caixa"])),
            ["login", "caixa"]
        );
        // Cada clique troca a lista inteira.
        assert_eq!(marcar(json!(["vitrine"])), ["vitrine"]);
        assert_eq!(marcar(json!(vec!["x"; 300])).len(), 200);
        assert!(marcar(json!([])).is_empty());
        marcar(json!(["login"]));
        assert!(ver(&guarda, None, json!([]), 105.0).is_err());
        assert_eq!(guarda.estado().em_andamento, ["login"]);
    }

    #[test]
    fn visto_sem_uma_hora_que_preste_nao_muda_nada() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        for ate in [
            None,
            Some(f64::NAN),
            Some(f64::INFINITY),
            Some(-f64::INFINITY),
        ] {
            assert!(
                ver(&guarda, ate, json!([]), 105.0).is_err(),
                "aceitou {ate:?}"
            );
        }
        assert_eq!(guarda.estado().ultima_visita, None);
        assert!(!caminho.exists());
    }

    #[test]
    fn fechar_grava_o_ultimo_que_a_tela_mostrou() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        guarda.fechar(105.0).unwrap();
        assert!(!caminho.exists(), "ninguém viu nada");

        guarda.na_tela(Some(100.5), json!(["login"]));
        guarda.na_tela(Some(101.5), json!(["caixa", 7]));
        // Sem hora não diz nada, e não apaga o que já se sabia.
        guarda.na_tela(None, json!([]));
        assert!(!caminho.exists(), "gravou antes de fechar");
        assert_eq!(guarda.estado(), EstadoDux::default());
        guarda.fechar(105.0).unwrap();
        let gravado = carregar(&caminho).unwrap();
        assert_eq!(gravado.ultima_visita, Some(101.5));
        assert_eq!(gravado.em_andamento, ["caixa"]);
    }

    #[test]
    fn fechar_nao_desfaz_o_clique() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        guarda.na_tela(Some(100.5), json!(["login"]));
        guarda.marcar(Some(101.5), json!(["caixa"]), 105.0).unwrap();
        guarda.fechar(106.0).unwrap();
        assert_eq!(carregar(&caminho).unwrap().em_andamento, ["caixa"]);
        // Um clique que não valeu não apaga o que a tela mostrou.
        guarda.na_tela(Some(102.5), json!(["vitrine"]));
        assert!(guarda.marcar(None, json!([]), 106.0).is_err());
        guarda.fechar(106.0).unwrap();
        assert_eq!(carregar(&caminho).unwrap().em_andamento, ["vitrine"]);
    }

    #[test]
    fn fechar_segue_as_regras_do_clique() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let guarda = Guarda::abrir(caminho.clone());
        ver(&guarda, Some(100.9), json!([]), 105.0).unwrap();
        for (ate, fica) in [(100.2, 100.9), (9e9, 107.5)] {
            guarda.na_tela(Some(ate), json!([]));
            guarda.fechar(107.5).unwrap();
            assert_eq!(carregar(&caminho).unwrap().ultima_visita, Some(fica));
        }
    }

    #[test]
    fn visto_corrige_uma_hora_guardada_no_futuro() {
        let pasta = Pasta::nova();
        let guarda = Guarda::abrir(pasta.join("estado.json"));
        guarda.alterar(|e| e.ultima_visita = Some(9e9)).unwrap();
        assert_eq!(ver(&guarda, Some(100.9), json!([]), 105.0), Ok(100.9));
    }
}
