//! As pastas de projeto que o Dux conhece.

use std::path::Path;

use serde_json::Value;

use crate::dados::estado::EstadoDux;
use crate::hc::terminais::Terminal;

const LIDERES: [&str; 3] = ["cto", "cmo", "lider"];
/// shortcut: só os agentes de fábrica do painel; ler o `models.json` do herdr-core se o papel de um
/// agente cadastrado, numa tarefa chamada `cto-...`, aparecer como projeto.
const AGENTES: [&str; 3] = ["claude", "deepseek", "antigravity"];

/// O caminho para comparar, igual ao `norm` do painel (`team.js`).
pub fn norm(p: &str) -> String {
    p.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

/// Põe a pasta na lista, se ela já não está lá escrita de outro jeito.
pub fn acrescentar(lista: &mut Vec<String>, pasta: &str) {
    let chave = norm(pasta);
    if !chave.is_empty() && lista.iter().all(|p| norm(p) != chave) {
        lista.push(pasta.to_owned());
    }
}

/// Acrescenta as pastas dos espaços do Herdr. `doc_herdr_app` é a resposta do `doc.get`:
/// `{"value": ..., "version": n}`.
pub fn semear(estado: &mut EstadoDux, doc_herdr_app: &Value) {
    let espacos = doc_herdr_app["value"]["spaces"].as_array();
    for espaco in espacos.into_iter().flatten() {
        let pasta = espaco["folder"].as_str().unwrap_or_default();
        if !estado.tirados.contains_key(&norm(pasta)) {
            acrescentar(&mut estado.projetos, pasta);
        }
    }
}

/// Se `p` é a `pasta` ou está dentro dela, as duas por `norm`.
pub fn dentro(p: &str, pasta: &str) -> bool {
    let resto = p.strip_prefix(pasta);
    resto.is_some_and(|r| r.is_empty() || r.starts_with('/'))
}

/// Se `p`, por `norm`, é uma subpasta direta de `pasta`, onde ficam as frentes dela.
fn e_subpasta(p: &str, pasta: &str) -> bool {
    p.rsplit_once('/').is_some_and(|(acima, _)| acima == pasta)
}

/// Tira o projeto e as frentes dele da lista: as subpastas diretas com um `team.md`, as que o herdr-runs lê junto com
/// ele. Só voltam com `devolver` ou com um líder aberto depois.
pub fn tirar(estado: &mut EstadoDux, pasta: &str, agora_ms: u64) {
    let chave = norm(pasta);
    if chave.is_empty() {
        return;
    }
    estado.projetos.retain(|p| {
        let dele = norm(p);
        let frente = e_subpasta(&dele, &chave) && Path::new(p).join(".herdr/team.md").is_file();
        let sai = dele == chave || frente;
        if sai {
            estado.tirados.insert(dele.clone(), agora_ms);
            estado.tirados_escritos.insert(dele, p.clone());
        }
        !sai
    });
    estado.tirados.insert(chave, agora_ms);
}

/// Devolve o projeto e as frentes que saíram com ele, escritos como estavam: o `dir` das tarefas sai daí.
pub fn devolver(estado: &mut EstadoDux, pasta: &str) {
    let chave = norm(pasta);
    let tirado = estado.tirados.remove(&chave);
    let escrito = estado.tirados_escritos.remove(&chave);
    acrescentar(&mut estado.projetos, escrito.as_deref().unwrap_or(pasta));
    let juntas = |p: &String, quando: &u64| Some(*quando) == tirado && e_subpasta(p, &chave);
    let voltam = estado
        .tirados
        .iter()
        .filter(|(p, quando)| juntas(p, quando));
    for frente in voltam.map(|(p, _)| p.clone()).collect::<Vec<_>>() {
        estado.tirados.remove(&frente);
        let escrito = estado.tirados_escritos.remove(&frente);
        acrescentar(&mut estado.projetos, &escrito.unwrap_or(frente));
    }
}

/// As pastas fora da lista, escritas como estavam nela. Sem isso guardado, por `norm`.
pub fn tirados(estado: &EstadoDux) -> Vec<String> {
    let escrito = |p: &String| estado.tirados_escritos.get(p).unwrap_or(p).clone();
    estado.tirados.keys().map(escrito).collect()
}

/// O `leaderType` do painel: pelo template ou, se o Herdr reiniciou e o perdeu, pelo nome `cto-...`
/// que não seja de um papel (`<tarefa>-<papel>-<agente>`).
pub fn tipo_do_lider(t: &Terminal) -> Option<&str> {
    let template = t.template.as_deref().filter(|m| LIDERES.contains(m));
    template.or_else(|| tipo_pelo_nome(t.name.as_deref()?))
}

pub fn tipo_pelo_nome(nome: &str) -> Option<&str> {
    let partes: Vec<_> = nome.split('-').collect();
    match partes[..] {
        [_, _, .., agente] if AGENTES.contains(&agente) => None,
        [tipo, _, ..] => Some(tipo).filter(|t| LIDERES.contains(t)),
        _ => None,
    }
}

pub fn e_lider(t: &Terminal) -> bool {
    tipo_do_lider(t).is_some()
}

/// O rótulo `herdr.project` ou, num líder sem ele, a pasta onde roda.
pub fn projeto_de(t: &Terminal) -> &str {
    let rotulo = t.labels.get("herdr.project").filter(|r| !r.is_empty());
    let pasta = rotulo.or(t.cwd.as_ref().filter(|_| e_lider(t)));
    pasta.map_or("", String::as_str)
}

/// Se há um líder vivo no projeto ou numa subpasta direta dele, mesmo ainda sem o `team.md`: a tela, que não vê o disco,
/// decide igual (`podeTirar`).
pub fn tem_lider(terminais: &[Terminal], pasta: &str) -> bool {
    let chave = norm(pasta);
    lideres_vivos(terminais).any(|dele| dele == chave || e_subpasta(&dele, &chave))
}

/// Como o `tem_lider`, em qualquer profundidade.
pub fn lider_dentro(terminais: &[Terminal], pasta: &str) -> bool {
    let chave = norm(pasta);
    lideres_vivos(terminais).any(|dele| dentro(&dele, &chave))
}

/// Se há alguém nele. O motor do Dux mostra também quem ainda está abrindo.
pub fn aberto(t: &Terminal) -> bool {
    ["starting", "live"].contains(&&*t.state)
}

/// O projeto de cada líder vivo, por `norm`.
fn lideres_vivos(terminais: &[Terminal]) -> impl Iterator<Item = String> {
    let lideres = terminais.iter().filter(|t| aberto(t) && e_lider(t));
    lideres.map(|t| norm(projeto_de(t)))
}

/// Acrescenta os projetos dos terminais vivos. Um que a pessoa tirou da lista só volta com um líder
/// aberto depois.
pub fn juntar(estado: &mut EstadoDux, terminais: &[Terminal]) {
    for t in terminais.iter().filter(|t| aberto(t)) {
        let pasta = projeto_de(t);
        match estado.tirados.get(&norm(pasta)) {
            Some(&tirado) if !e_lider(t) || t.created_ms.is_none_or(|criado| criado <= tirado) => {}
            _ => devolver(estado, pasta),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::fs;

    use serde_json::json;

    use super::*;
    use crate::dados::estado::{carregar_estado as carregar, salvar};
    use crate::dados::teste::{Pasta, terminal};

    #[test]
    fn norm_iguala() {
        assert_eq!(norm("C:\\x\\Padaria Ção\\"), norm("c:/x/padaria ção"));
        assert_eq!(norm("C:\\x\\Padaria Ção\\"), "c:/x/padaria ção");
        assert_eq!(norm("C:/x//"), "c:/x");
        assert_eq!(norm(""), "");
    }

    #[test]
    fn semear_espacos() {
        let doc = json!({"version": 3, "value": {"spaces": [
            {"folder": "C:\\a"}, {"name": "sem pasta"}, {"folder": 7}, {"folder": ""}, {"folder": "c:/a/"}]}});
        let mut estado = EstadoDux::default();
        semear(&mut estado, &doc);
        assert_eq!(estado.projetos, ["C:\\a"]);
        for estranho in [
            json!({"value": 7}),
            json!(null),
            json!({"value": {"spaces": {}}}),
        ] {
            let mut estado = EstadoDux::default();
            semear(&mut estado, &estranho);
            assert!(estado.projetos.is_empty(), "{estranho}");
        }
    }

    #[test]
    fn juntar_sem_repetir() {
        let mut estado = EstadoDux {
            projetos: vec!["C:\\a".to_owned()],
            ..Default::default()
        };
        let dev = terminal(json!({"cwd": "C:/outra", "labels": {"herdr.project": "C:/a/"}}));
        juntar(&mut estado, &[dev]);
        assert_eq!(estado.projetos, ["C:\\a"]);
        let cmo = terminal(json!({"template": "cmo", "cwd": "C:/a/marketing"}));
        juntar(&mut estado, &[cmo.clone(), cmo]);
        assert_eq!(estado.projetos, ["C:\\a", "C:/a/marketing"]);
    }

    #[test]
    fn tirado_so_volta_com_um_lider_novo() {
        let mut estado = EstadoDux::default();
        for pasta in ["C:\\loja", "c:/Loja/", "C:/padaria"] {
            estado.projetos.push(pasta.into());
        }
        tirar(&mut estado, "C:/loja", 5000);
        assert_eq!(estado.projetos, ["C:/padaria"]);
        assert_eq!(estado.tirados, BTreeMap::from([("c:/loja".into(), 5000)]));

        // Os espaços do Herdr chegam de novo a cada conexão.
        let espacos = json!({"value": {"spaces": [{"folder": "C:\\Loja"}, {"folder": "C:/doca"}]}});
        semear(&mut estado, &espacos);
        assert_eq!(estado.projetos, ["C:/padaria", "C:/doca"]);
        let velhos = [
            json!({"template": "cto", "cwd": "C:/loja", "created_ms": 5000}),
            json!({"template": "cto", "cwd": "C:/loja"}),
            json!({"template": "cto", "cwd": "C:/loja", "created_ms": 5001, "state": "finished"}),
            json!({"name": "login-back-claude", "labels": {"herdr.project": "C:/loja"}, "created_ms": 5001}),
        ];
        for velho in velhos {
            juntar(&mut estado, &[terminal(velho.clone())]);
            assert_eq!(estado.projetos.len(), 2, "{velho}");
        }
        let novo = terminal(json!({"template": "cto", "cwd": "C:/loja", "created_ms": 5001}));
        juntar(&mut estado, &[novo]);
        // Escrito como estava na lista, e não como o líder o escreve.
        assert_eq!(estado.projetos, ["C:/padaria", "C:/doca", "c:/Loja/"]);
        assert!(estado.tirados.is_empty() && estado.tirados_escritos.is_empty());
    }

    fn com_projetos<const N: usize>(projetos: [&str; N]) -> EstadoDux {
        EstadoDux {
            projetos: projetos.map(str::to_owned).into(),
            ..Default::default()
        }
    }

    /// `raiz/caminho`, com um time próprio: uma pasta que o herdr-runs lê como frente da de cima.
    fn com_time(raiz: &Path, caminho: &str) -> String {
        let pasta = raiz.join(caminho);
        fs::create_dir_all(pasta.join(".herdr")).unwrap();
        fs::write(pasta.join(".herdr/team.md"), "").unwrap();
        pasta.to_str().unwrap().to_owned()
    }

    #[test]
    fn as_frentes_saem_e_voltam_com_o_projeto() {
        let raiz = Pasta::nova();
        let [loja, marketing, site, outra] =
            ["Loja", "Loja/Marketing", "Loja/site", "Loja-2"].map(|p| com_time(&raiz, p));
        let mut estado = com_projetos([&loja, &marketing, &site, &outra]);
        // A que já tinha saído sozinha não volta junto.
        tirar(&mut estado, &site, 4000);
        tirar(&mut estado, &loja, 5000);
        assert_eq!(estado.projetos, [outra.as_str()]);
        assert_eq!(estado.tirados[&norm(&marketing)], 5000);
        devolver(&mut estado, &loja);
        assert_eq!(estado.projetos, [outra, loja, marketing]);
        assert_eq!(estado.tirados, BTreeMap::from([(norm(&site), 4000)]));
    }

    #[test]
    fn desfazer_deixa_os_nomes_como_estavam_mesmo_depois_de_reabrir() {
        let raiz = Pasta::nova();
        let [loja, marketing] = ["Loja", "Loja/Marketing"].map(|p| com_time(&raiz, p));
        // O `dir` do herdr-runs sai da pasta como ela está escrita na lista, e a tela o compara letra por letra.
        let dir = |projeto: &String| {
            let dir = Path::new(projeto).join(".herdr/runs/vitrine");
            dir.to_str().unwrap().to_owned()
        };
        let antes = EstadoDux {
            em_andamento: vec![dir(&loja), dir(&marketing)],
            projetos: vec![loja.clone(), marketing.clone()],
            ..Default::default()
        };
        // A tela e um líder novo podem escrever a pasta de outro jeito.
        for escrita in [loja.clone(), loja.to_uppercase()] {
            let mut estado = antes.clone();
            tirar(&mut estado, &escrita, 5000);
            assert!(estado.projetos.is_empty());
            let arquivo = raiz.join("estado.json");
            salvar(&arquivo, &estado).unwrap();
            let mut estado = carregar(&arquivo).unwrap();
            devolver(&mut estado, &escrita);
            assert_eq!(estado, antes);
            let dirs: Vec<_> = estado.projetos.iter().map(dir).collect();
            assert_eq!(dirs, estado.em_andamento);
        }
    }

    #[test]
    fn so_a_subpasta_direta_com_time_e_uma_frente() {
        let raiz = Pasta::nova();
        let [projetos, loja, site] =
            ["projetos", "projetos/loja", "projetos/loja/site"].map(|p| com_time(&raiz, p));
        // Sem o `team.md`, o herdr-runs não a lê junto com a de cima.
        let padaria = raiz.join("projetos/padaria").to_str().unwrap().to_owned();
        fs::create_dir(&padaria).unwrap();
        let mut estado = com_projetos([&projetos, &loja, &site, &padaria]);
        tirar(&mut estado, &projetos, 5000);
        assert_eq!(estado.projetos, [site, padaria]);

        let mut estado = com_projetos(["C:/projetos", "C:/projetos/loja/site"]);
        tirar(&mut estado, "C:/projetos", 5000);
        assert_eq!(estado.projetos, ["C:/projetos/loja/site"]);
        let lideres = [terminal(
            json!({"template": "cto", "cwd": "C:/projetos/loja/site"}),
        )];
        assert!(!tem_lider(&lideres, "C:/projetos"));
        assert!(tem_lider(&lideres, "C:/projetos/loja"));
    }

    #[test]
    fn um_lider_que_ainda_esta_abrindo_conta() {
        let abrindo = json!({"template": "cto", "cwd": "C:/loja", "state": "starting"});
        let abrindo = [terminal(abrindo)];
        assert!(tem_lider(&abrindo, "C:/loja") && lider_dentro(&abrindo, "C:/loja"));
        let mut estado = EstadoDux::default();
        juntar(&mut estado, &abrindo);
        assert_eq!(estado.projetos, ["C:/loja"]);
    }

    #[test]
    fn devolver_desfaz() {
        let mut estado = EstadoDux::default();
        tirar(&mut estado, "C:\\loja\\", 5000);
        devolver(&mut estado, "C:/loja");
        assert_eq!(estado.projetos, ["C:/loja"]);
        assert!(estado.tirados.is_empty());
        tirar(&mut estado, "", 5000);
        devolver(&mut estado, "");
        assert_eq!(estado.projetos, ["C:/loja"]);
        assert!(estado.tirados.is_empty());
    }

    #[test]
    fn os_tirados_aparecem_escritos_como_estavam() {
        let mut estado = com_projetos(["C:\\Loja", "C:/Padaria/"]);
        assert!(tirados(&estado).is_empty());
        tirar(&mut estado, "c:/loja", 5000);
        tirar(&mut estado, "C:/padaria", 6000);
        // Uma que não estava na lista, ou que saiu antes de o Dux guardar como ela era.
        tirar(&mut estado, "C:\\Jardim", 7000);
        assert_eq!(tirados(&estado), ["c:/jardim", "C:\\Loja", "C:/Padaria/"]);
    }

    #[test]
    fn juntar_so_lideres_vivos_pela_cwd() {
        let casos = [
            (json!({"template": "lider"}), true),
            // Depois de reiniciar o Herdr, o líder volta sem o template.
            (json!({"name": "cto-loja"}), true),
            (
                json!({"name": "cto-loja", "labels": {"herdr.project": ""}}),
                true,
            ),
            (json!({"name": "cto-loja", "state": "finished"}), false),
            (json!({"name": "loja-dev", "template": "claude-dev"}), false),
            // O papel de uma tarefa cujo nome começa com `cto-`.
            (json!({"name": "cto-novo-back-claude"}), false),
            (json!({}), false),
        ];
        for (mut campos, entra) in casos {
            campos["cwd"] = json!("C:/projetos/loja");
            let mut estado = EstadoDux::default();
            juntar(&mut estado, &[terminal(campos.clone())]);
            assert_eq!(!estado.projetos.is_empty(), entra, "{campos}");
        }
    }
}
