pub mod atualizacao;
pub mod comandos;
pub mod dados;
pub mod hc;
pub mod lider;
pub mod motores;
pub mod painel;
pub mod processo;
pub mod volta;

use comandos::Guarda;
use dados::pedidos::{Caixa, caminho_das_regras};
use dados::{agora, pasta_core, pasta_dux, scripts};
use hc::ligacao::Nucleo;
use hc::sessao::Sessoes;
use motores::MotorDux;
use painel::{Fontes, Painel};
use tauri::webview::PageLoadEvent;
use tauri::{App, Manager, RunEvent, Theme, WebviewWindowBuilder};

/// A janela do tauri.conf.json, já no tema da pessoa: criada por lá, ela abriria no do Windows e trocaria
/// depois. Só aparece com o fundo certo, que fica à vista até a página pintar.
fn abrir_janela(app: &App, tema: Option<Theme>) -> tauri::Result<()> {
    let janela = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
        .theme(tema)
        .visible(false)
        .build()?;
    // Só a aparência: a falha dela não pode deixar a pessoa sem a janela.
    let _ = comandos::vestir(&janela, tema);
    janela.show()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // O primeiro: num segundo Dux, ele encerra o processo aqui, antes de o `setup` abrir o estado.json.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(janela) = app.get_webview_window("main") {
                let _ = janela.unminimize();
                let _ = janela.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config = app.path().config_dir()?;
            let dados = pasta_dux(|v| std::env::var_os(v), config.clone());
            let guarda = Guarda::abrir(dados.join("estado.json"));
            let tema = comandos::tema_de(guarda.estado().aparencia.as_ref());
            app.manage(guarda);
            let caixa = Caixa::abrir(dados.join("pedidos.json"), caminho_das_regras());
            app.manage(caixa);
            // O instalador põe o motor ao lado do Dux.
            let motor = MotorDux::novo(
                pasta_dux(|v| std::env::var_os(v), app.path().local_data_dir()?).join("motor"),
                std::env::current_exe()?.with_file_name("dux-motor.exe"),
                app.package_info().version.to_string(),
                std::env::home_dir().unwrap_or_default(),
            );
            app.manage(Painel::novo(Nucleo::do_sistema(), motor));
            app.manage(Sessoes::default());
            app.manage(atualizacao::Achada::default());
            let core = pasta_core(|v| std::env::var_os(v), Some(config));
            let fontes = Fontes {
                herdr_runs: scripts::herdr_runs(),
                herdr_uso: scripts::herdr_uso(),
                herdr_retomar: scripts::herdr_retomar(),
                core: core.unwrap_or_default(),
            };
            abrir_janela(app, tema)?;
            let app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let (painel, guarda) = (app.state::<Painel>(), app.state::<Guarda>());
                let caixa = app.state::<Caixa>();
                let emitir = comandos::emissor(&app);
                painel.acompanhar(&guarda, &caixa, &fontes, emitir).await;
            });
            Ok(())
        })
        .on_page_load(|webview, carga| {
            // Um F5 esquece os números das sessões: sem isto, uma ativa continuaria aberta.
            if carga.event() == PageLoadEvent::Started
                && let Some(sessoes) = webview.try_state::<Sessoes>()
            {
                tauri::async_runtime::spawn(sessoes.fechar_todas());
            }
        })
        .invoke_handler(tauri::generate_handler![
            comandos::estado_inicial,
            comandos::salvar_arranjo,
            comandos::salvar_aparencia,
            comandos::estado_atual,
            comandos::tentar_de_novo,
            comandos::ler_tela,
            comandos::responder_opcao,
            comandos::escolher_modelo,
            comandos::modelos,
            comandos::responder_depois,
            comandos::trazer_de_volta,
            comandos::retomar_lider,
            comandos::equipes,
            comandos::escolher_pasta,
            comandos::abrir_lider,
            comandos::ligar_motor,
            comandos::encerrar_terminal,
            comandos::ler_relatorio,
            comandos::papeis_dos_times,
            comandos::mudar_fila,
            comandos::mudar_pausa,
            comandos::arquivar_tarefa,
            comandos::restaurar_tarefa,
            comandos::conferir_modelos,
            comandos::tem_memoria,
            comandos::ler_memoria,
            comandos::responder_memoria,
            comandos::marcar_visto,
            comandos::times_na_tela,
            comandos::tirar_projeto,
            comandos::devolver_projeto,
            comandos::projetos_tirados,
            comandos::criar_organizacao,
            comandos::mudar_organizacao,
            comandos::apagar_organizacao,
            comandos::escolher_organizacao,
            comandos::mover_projeto,
            comandos::desfazer_mover,
            comandos::enviar_pedido,
            comandos::falar_do_pedido,
            comandos::tentar_envio,
            comandos::concluir_pedido,
            comandos::ver_pedido,
            comandos::salvar_rascunho,
            comandos::abrir_terminal,
            comandos::ativar,
            comandos::digitar,
            comandos::responder_automatico,
            comandos::confirmar,
            comandos::redimensionar,
            comandos::focar,
            comandos::fechar_terminal,
            atualizacao::procurar_atualizacao,
            atualizacao::atualizar
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, evento| {
            // Fechar a janela termina aqui, e um `app.exit()` também.
            if let RunEvent::Exit = evento {
                if let Err(e) = app.state::<Guarda>().fechar(agora()) {
                    eprintln!("{e}");
                }
                tauri::async_runtime::block_on(app.state::<Sessoes>().fechar_todas());
            }
        });
}
