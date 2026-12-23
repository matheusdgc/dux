//! A versão nova do Dux, que vem das releases do GitHub. O plugin confere a assinatura antes de instalar.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::comandos::Guarda;
use crate::dados::agora;
use crate::hc::sessao::Sessoes;

const PRAZO_PROCURAR: Duration = Duration::from_secs(30);
/// Uma rede que parou no meio não pode deixar o botão em "Baixando…" para sempre.
const PRAZO_BAIXAR: Duration = Duration::from_secs(600);

/// A última que o `procurar_atualizacao` achou.
#[derive(Default)]
pub struct Achada(Mutex<Option<Update>>);

#[derive(Serialize)]
pub struct Versoes {
    atual: String,
    nova: Option<String>,
    erro: Option<String>,
}

#[tauri::command]
pub async fn procurar_atualizacao(
    app: AppHandle,
    achada: State<'_, Achada>,
) -> Result<Versoes, String> {
    let lido = match app.updater_builder().timeout(PRAZO_PROCURAR).build() {
        Ok(updater) => updater.check().await,
        Err(e) => Err(e),
    };
    let (nova, erro) = match lido {
        Ok(update) => {
            let nova = update.as_ref().map(|u| u.version.clone());
            *achada.0.lock().unwrap() = update;
            (nova, None)
        }
        Err(e) => (None, Some(e.to_string())),
    };
    Ok(Versoes {
        atual: app.package_info().version.to_string(),
        nova,
        erro,
    })
}

/// Baixa e instala: a tela só chama a partir de um clique. Se der certo, não volta: o instalador fecha o Dux e
/// o abre de novo.
#[tauri::command]
pub async fn atualizar(
    achada: State<'_, Achada>,
    guarda: State<'_, Guarda>,
    sessoes: State<'_, Sessoes>,
) -> Result<(), String> {
    let achada = achada.0.lock().unwrap().clone();
    let mut update = achada.ok_or("Procure a atualização de novo.")?;
    update.timeout = Some(PRAZO_BAIXAR);
    let baixado = update.download(|_, _| {}, || {}).await;
    let bytes = baixado.map_err(|e| e.to_string())?;
    // O `install` encerra o processo sem passar pelo `RunEvent::Exit`.
    if let Err(e) = guarda.fechar(agora()) {
        eprintln!("{e}");
    }
    sessoes.fechar_todas().await;
    update.install(bytes).map_err(|e| e.to_string())
}
