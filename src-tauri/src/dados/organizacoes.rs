//! As organizações da pessoa, e de qual é cada projeto.

use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::dados::estado::EstadoDux;
use crate::dados::projetos::{dentro, norm};

/// A que sempre existe: é dela o projeto sem registro, ou com o de uma que não existe.
const PESSOAL: &str = "pessoal";
/// Quantos `--projeto-N` a tela tem.
const CORES: u8 = 8;
const LIMITE_NOME: usize = 40;
const SUMIU: &str = "Esta organização não existe mais.";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Organizacao {
    pub id: String,
    pub nome: String,
    /// O N de um `--projeto-N`.
    pub cor: u8,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Organizacoes {
    /// Sempre com Pessoal.
    pub lista: Vec<Organizacao>,
    /// O `norm` da pasta e o id. Uma pasta sem registro segue a registrada mais funda que a contém.
    pub projetos: BTreeMap<String, String>,
    /// A que a pessoa escolheu ver. `None` é "Todas".
    pub na_tela: Option<String>,
}

impl Default for Organizacoes {
    fn default() -> Organizacoes {
        Organizacoes {
            lista: vec![pessoal()],
            projetos: Default::default(),
            na_tela: None,
        }
    }
}

fn pessoal() -> Organizacao {
    Organizacao {
        id: PESSOAL.into(),
        nome: "Pessoal".into(),
        cor: 0,
    }
}

/// Item por item: um estranho não pode custar os outros, nem o arquivo inteiro. O registro de uma organização que se
/// perdeu fica: vale como Pessoal, e volta se ela for criada de novo com o mesmo nome.
pub fn ler<'de, D: Deserializer<'de>>(de: D) -> Result<Organizacoes, D::Error> {
    let lido = Value::deserialize(de)?;
    let mut orgs = Organizacoes {
        lista: vec![],
        ..Default::default()
    };
    let itens = lido["lista"].as_array().into_iter().flatten();
    for mut org in itens.filter_map(|o| Organizacao::deserialize(o).ok()) {
        if !existe(&orgs, &org.id) {
            org.cor %= CORES;
            orgs.lista.push(org);
        }
    }
    if !existe(&orgs, PESSOAL) {
        orgs.lista.insert(0, pessoal());
    }
    let pares = lido["projetos"].as_object().into_iter().flatten();
    let pares = pares.filter_map(|(p, id)| Some((p.clone(), id.as_str()?.to_owned())));
    orgs.projetos = pares.collect();
    escolher(&mut orgs, lido["na_tela"].as_str().map(str::to_owned));
    Ok(orgs)
}

fn existe(orgs: &Organizacoes, id: &str) -> bool {
    orgs.lista.iter().any(|o| o.id == id)
}

/// Em minúsculas e sem acento, também com o acento escrito separado da letra.
/// shortcut: só as letras das línguas daqui de perto; trocar por uma biblioteca se alguém usar outro alfabeto com acento.
fn sem_acento(nome: &str) -> String {
    let letras = nome.chars().flat_map(char::to_lowercase);
    let letras = letras.filter(|c| !('\u{300}'..='\u{36f}').contains(c));
    letras
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' | 'å' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            _ => c,
        })
        .collect()
}

fn slug(nome: &str) -> String {
    let nome = sem_acento(nome);
    let partes = nome.split(|c: char| !c.is_ascii_alphanumeric());
    let partes: Vec<_> = partes.filter(|p| !p.is_empty()).collect();
    if partes.is_empty() {
        return "organizacao".into();
    }
    partes.join("-")
}

/// O nome como fica guardado. `dela` é o id da que vai mudar de nome.
fn conferir_nome<'a>(
    orgs: &Organizacoes,
    nome: &'a str,
    dela: Option<&str>,
) -> Result<&'a str, String> {
    let nome = nome.trim();
    if nome.is_empty() {
        return Err("Escreva o nome da organização.".into());
    }
    if nome.chars().count() > LIMITE_NOME {
        return Err(format!("Use até {LIMITE_NOME} letras."));
    }
    let igual = |o: &Organizacao| sem_acento(&o.nome) == sem_acento(nome);
    let mut outras = orgs.lista.iter().filter(|o| Some(&*o.id) != dela);
    if outras.any(igual) {
        return Err("Já existe uma com esse nome.".into());
    }
    Ok(nome)
}

/// O id no registro mais fundo que contém a pasta, dada por `norm`, como o `orgDaPasta` da tela.
fn de<'a>(orgs: &'a Organizacoes, pasta: &str) -> &'a str {
    let contem = orgs.projetos.iter().filter(|(p, _)| dentro(pasta, p));
    contem
        .max_by_key(|(p, _)| p.len())
        .map_or(PESSOAL, |(_, id)| id)
}

/// Devolve o id, que não muda com o nome.
pub fn criar(orgs: &mut Organizacoes, nome: &str) -> Result<String, String> {
    let nome = conferir_nome(orgs, nome, None)?.to_owned();
    let base = slug(&nome);
    let mut ids = [base.clone()]
        .into_iter()
        .chain((2..).map(|n| format!("{base}-{n}")));
    let id = ids.find(|id| !existe(orgs, id)).unwrap();
    let livre = |cor: &u8| orgs.lista.iter().all(|o| o.cor != *cor);
    let repetida = (orgs.lista.len() % usize::from(CORES)) as u8;
    let cor = (0..CORES).find(livre).unwrap_or(repetida);
    orgs.lista.push(Organizacao {
        id: id.clone(),
        nome,
        cor,
    });
    Ok(id)
}

pub fn mudar(orgs: &mut Organizacoes, id: &str, nome: &str, cor: u8) -> Result<(), String> {
    let nome = conferir_nome(orgs, nome, Some(id))?.to_owned();
    if cor >= CORES {
        return Err("Essa cor não existe.".into());
    }
    let org = orgs.lista.iter_mut().find(|o| o.id == id).ok_or(SUMIU)?;
    (org.nome, org.cor) = (nome, cor);
    Ok(())
}

/// Recusa se a pessoa vê algum projeto nela. Os que ela tirou da lista não impedem: se voltarem, são de Pessoal.
pub fn apagar(estado: &mut EstadoDux, id: &str) -> Result<(), String> {
    let (orgs, tirados) = (&mut estado.organizacoes, &estado.tirados);
    if id == PESSOAL {
        return Err("Pessoal não pode ser apagada.".into());
    }
    if !existe(orgs, id) {
        return Err(SUMIU.into());
    }
    let registros = orgs.projetos.iter();
    let dela = registros.filter(|(r, o)| *o == id && !tirados.contains_key(*r));
    let dela: Vec<_> = dela.map(|(r, _)| r).collect();
    let mut lista = estado.projetos.iter().map(|p| norm(p));
    let tem = lista.any(|p| de(orgs, &p) == id || dela.iter().any(|r| dentro(r, &p)));
    if tem {
        return Err("Mova os projetos dela antes.".into());
    }
    // Sem o registro, um deles passaria a seguir a pasta de cima, que pode ser de outra.
    for (_, org) in orgs.projetos.iter_mut().filter(|(_, o)| *o == id) {
        *org = PESSOAL.into();
    }
    orgs.lista.retain(|o| o.id != id);
    orgs.na_tela.take_if(|na_tela| na_tela == id);
    Ok(())
}

/// Leva o projeto e tudo o que está dentro dele.
pub fn mover(orgs: &mut Organizacoes, pasta: &str, id: &str) -> Result<(), String> {
    if !existe(orgs, id) {
        return Err(SUMIU.into());
    }
    let chave = norm(pasta);
    if !chave.is_empty() {
        orgs.projetos.retain(|p, _| !dentro(p, &chave));
        orgs.projetos.insert(chave, id.to_owned());
    }
    Ok(())
}

/// O "Desfazer" do `mover`: na pasta e dentro dela, os registros voltam a ser os de `antes`.
pub fn desfazer(orgs: &mut Organizacoes, pasta: &str, antes: &BTreeMap<String, String>) {
    let chave = norm(pasta);
    if chave.is_empty() {
        return;
    }
    orgs.projetos.retain(|p, _| !dentro(p, &chave));
    for (p, id) in antes.iter().filter(|(p, _)| dentro(p, &chave)) {
        // Como no `apagar`: o que era de uma que não existe mais é de Pessoal.
        let id = if existe(orgs, id) { id } else { PESSOAL };
        orgs.projetos.insert(p.clone(), id.to_owned());
    }
}

/// O que a tela mostra. Uma que não existe é "Todas".
pub fn escolher(orgs: &mut Organizacoes, id: Option<String>) {
    orgs.na_tela = id.filter(|id| existe(orgs, id));
}

/// Registra uma pasta que o Dux ainda não conhece, nem de quando estava na lista. As conhecidas, mesmo dentro dela, ficam
/// onde estão.
pub fn registrar_nova(estado: &mut EstadoDux, pasta: &str, id: Option<&str>) {
    let (orgs, tirados) = (&mut estado.organizacoes, &estado.tirados);
    let chave = norm(pasta);
    let Some(id) = id.filter(|id| existe(orgs, id) && !chave.is_empty()) else {
        return;
    };
    let lista: Vec<_> = estado.projetos.iter().map(|p| norm(p)).collect();
    if lista.iter().any(|p| dentro(&chave, p))
        || tirados.contains_key(&chave)
        || orgs.projetos.contains_key(&chave)
    {
        return;
    }
    // Sem um registro dali para dentro, elas passariam a seguir a pasta nova.
    for p in lista.iter().chain(tirados.keys()) {
        let mut registros = orgs.projetos.keys();
        if dentro(p, &chave) && !registros.any(|r| dentro(p, r) && dentro(r, &chave)) {
            let atual = de(orgs, p).to_owned();
            orgs.projetos.insert(p.clone(), atual);
        }
    }
    orgs.projetos.insert(chave, id.to_owned());
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::dados::projetos::{devolver, tirar};
    use crate::dados::teste::Pasta;

    fn com<const N: usize>(nomes: [&str; N]) -> Organizacoes {
        let mut orgs = Organizacoes::default();
        for nome in nomes {
            criar(&mut orgs, nome).unwrap();
        }
        orgs
    }

    fn com_lista<const N: usize, const M: usize>(
        projetos: [&str; N],
        nomes: [&str; M],
    ) -> EstadoDux {
        EstadoDux {
            projetos: projetos.map(str::to_owned).into(),
            organizacoes: com(nomes),
            ..Default::default()
        }
    }

    fn registros<const N: usize>(pares: [(&str, &str); N]) -> BTreeMap<String, String> {
        pares.map(|(p, id)| (p.to_owned(), id.to_owned())).into()
    }

    fn ids(orgs: &Organizacoes) -> Vec<&str> {
        orgs.lista.iter().map(|o| &*o.id).collect()
    }

    #[test]
    fn criar_da_um_id_e_a_primeira_cor_livre() {
        let mut orgs = com(["  Padaria São João ", "Doca"]);
        assert_eq!(ids(&orgs), ["pessoal", "padaria-sao-joao", "doca"]);
        assert_eq!(orgs.lista[1].nome, "Padaria São João");
        mudar(&mut orgs, "pessoal", "Casa", 5).unwrap();
        let cores = |orgs: &Organizacoes| orgs.lista.iter().map(|o| o.cor).collect::<Vec<_>>();
        assert_eq!(cores(&orgs), [5, 1, 2]);
        // O nome de Pessoal ficou livre, e o id dela não.
        assert_eq!(criar(&mut orgs, "Pessoal").unwrap(), "pessoal-2");
        assert_eq!(criar(&mut orgs, "日本").unwrap(), "organizacao");
        for nome in ["f", "g", "h", "i"] {
            criar(&mut orgs, nome).unwrap();
        }
        assert_eq!(cores(&orgs), [5, 1, 2, 0, 3, 4, 6, 7, 0]);
    }

    #[test]
    fn um_nome_que_nao_serve_nao_muda_nada() {
        let mut orgs = com(["Ação", "Doca"]);
        let antes = orgs.clone();
        let comprido = "ã".repeat(41);
        for (nome, motivo) in [
            ("", "Escreva o nome da organização."),
            (" \n ", "Escreva o nome da organização."),
            (" ACAO ", "Já existe uma com esse nome."),
            // O acento escrito separado da letra.
            ("Ac\u{327}a\u{303}o", "Já existe uma com esse nome."),
            ("pessoal", "Já existe uma com esse nome."),
            (&*comprido, "Use até 40 letras."),
        ] {
            assert_eq!(criar(&mut orgs, nome).unwrap_err(), motivo, "{nome}");
            assert_eq!(mudar(&mut orgs, "doca", nome, 1).unwrap_err(), motivo);
        }
        assert!(mudar(&mut orgs, "doca", "Doca", 8).is_err());
        assert_eq!(mudar(&mut orgs, "x", "Outra", 1).unwrap_err(), SUMIU);
        assert_eq!(orgs, antes);
        criar(&mut orgs, &"ã".repeat(40)).unwrap();
    }

    #[test]
    fn mudar_nao_muda_o_id() {
        let mut orgs = com(["Doca"]);
        // Só a maiúscula mudou: o nome repetido é o dela mesma.
        mudar(&mut orgs, "doca", " DOCA ", 1).unwrap();
        mudar(&mut orgs, "doca", "Empresa", 7).unwrap();
        let mudada = Organizacao {
            id: "doca".into(),
            nome: "Empresa".into(),
            cor: 7,
        };
        assert_eq!(orgs.lista, [pessoal(), mudada]);
    }

    #[test]
    fn apagar_so_uma_vazia() {
        let mut estado = com_lista(["C:/projetos/loja"], ["Empresa", "Doca"]);
        mover(&mut estado.organizacoes, "C:/projetos/loja", "empresa").unwrap();
        escolher(&mut estado.organizacoes, Some("doca".into()));
        let antes = estado.clone();
        for (id, motivo) in [
            ("pessoal", "Pessoal não pode ser apagada."),
            ("empresa", "Mova os projetos dela antes."),
            ("x", SUMIU),
        ] {
            assert_eq!(apagar(&mut estado, id).unwrap_err(), motivo);
        }
        assert_eq!(estado, antes);
        mover(&mut estado.organizacoes, "C:/projetos/loja", "pessoal").unwrap();
        apagar(&mut estado, "empresa").unwrap();
        assert_eq!(estado.organizacoes.na_tela.as_deref(), Some("doca"));
        apagar(&mut estado, "doca").unwrap();
        let orgs = estado.organizacoes;
        assert_eq!((ids(&orgs), &orgs.na_tela), (vec!["pessoal"], &None));
    }

    const TEM_PROJETOS: &str = "Mova os projetos dela antes.";

    #[test]
    fn apagar_ve_o_projeto_que_segue_uma_pasta_tirada() {
        // De verdade e sem o `team.md`: com ele, o `tirar` levaria a loja junto.
        let raiz = Pasta::nova();
        let (cima, loja) = (raiz.to_str().unwrap(), raiz.join("loja"));
        let loja = loja.to_str().unwrap();
        let mut estado = com_lista([cima, loja], ["Empresa"]);
        mover(&mut estado.organizacoes, cima, "empresa").unwrap();
        tirar(&mut estado, cima, 5000);
        assert_eq!(estado.projetos, [loja]);
        assert_eq!(apagar(&mut estado, "empresa").unwrap_err(), TEM_PROJETOS);
    }

    #[test]
    fn o_projeto_tirado_de_uma_apagada_volta_em_pessoal() {
        let mut estado = com_lista(["C:/projetos", "C:/projetos/loja"], ["Empresa", "Doca"]);
        mover(&mut estado.organizacoes, "C:/projetos", "doca").unwrap();
        mover(&mut estado.organizacoes, "C:/projetos/loja", "empresa").unwrap();
        tirar(&mut estado, "C:/projetos/loja", 5000);
        apagar(&mut estado, "empresa").unwrap();
        devolver(&mut estado, "C:/projetos/loja");
        assert_eq!(de(&estado.organizacoes, "c:/projetos/loja"), "pessoal");
        assert_eq!(de(&estado.organizacoes, "c:/projetos"), "doca");
    }

    #[test]
    fn so_o_que_a_pessoa_ve_impede_apagar() {
        for (registro, tirado, impede) in [
            ("C:/projetos/loja/a/b", false, true),
            ("C:/projetos/loja/a/b", true, false),
            // Fora da lista e dos tirados: um time que só aparecia por uma worktree.
            ("C:/projetos/padaria", false, false),
            ("C:/projetos/loja2", false, false),
        ] {
            let mut estado = com_lista(["C:/projetos/loja"], ["Empresa"]);
            mover(&mut estado.organizacoes, registro, "empresa").unwrap();
            if tirado {
                tirar(&mut estado, registro, 5000);
            }
            let fim = apagar(&mut estado, "empresa");
            assert_eq!(fim.is_err(), impede, "{registro} {tirado}");
        }
    }

    #[test]
    fn mover_leva_as_subpastas() {
        let mut orgs = com(["Empresa"]);
        for pasta in [
            "C:/projetos/loja/site",
            "C:/projetos/loja/a/b",
            "C:/projetos/loja2",
        ] {
            mover(&mut orgs, pasta, "empresa").unwrap();
        }
        mover(&mut orgs, "C:\\Projetos\\Loja\\", "pessoal").unwrap();
        let movido = registros([
            ("c:/projetos/loja", "pessoal"),
            ("c:/projetos/loja2", "empresa"),
        ]);
        assert_eq!(orgs.projetos, movido);
        let erro = mover(&mut orgs, "C:/projetos/loja", "x").unwrap_err();
        assert_eq!(erro, "Esta organização não existe mais.");
        mover(&mut orgs, "", "empresa").unwrap();
        assert_eq!(orgs.projetos, movido);
    }

    #[test]
    fn desfazer_volta_tudo_o_que_havia_ali() {
        for antes in [
            registros([
                ("c:/projetos/loja/a/b", "empresa"),
                ("c:/projetos/loja/site", "doca"),
            ]),
            registros([("c:/projetos/loja", "empresa")]),
            // Sem registro, ele volta a seguir a pasta de cima.
            registros([]),
        ] {
            let mut orgs = com(["Empresa", "Doca"]);
            orgs.projetos = antes.clone();
            for vizinha in ["C:/projetos", "C:/projetos/loja2", "C:/padaria"] {
                orgs.projetos.insert(norm(vizinha), "empresa".into());
            }
            let inteiro = orgs.clone();
            mover(&mut orgs, "C:/projetos/loja", "doca").unwrap();
            assert_ne!(orgs, inteiro);
            // Sem a pasta, não toca em nada.
            let movido = orgs.clone();
            desfazer(&mut orgs, "", &registros([("c:/x", "empresa")]));
            assert_eq!(orgs, movido);
            desfazer(&mut orgs, "C:\\Projetos\\Loja\\", &antes);
            assert_eq!(orgs, inteiro);
        }
    }

    #[test]
    fn desfazer_so_mexe_na_pasta_e_o_de_uma_apagada_vai_para_pessoal() {
        let mut orgs = com(["Empresa"]);
        mover(&mut orgs, "C:/projetos/loja", "empresa").unwrap();
        mover(&mut orgs, "C:/projetos/loja2", "empresa").unwrap();
        let antes = registros([
            ("c:/projetos/loja/site", "apagada"),
            ("c:/projetos/loja/site2x", "empresa"),
            ("c:/projetos/loja2", "pessoal"),
        ]);
        desfazer(&mut orgs, "C:/projetos/loja", &antes);
        let volta = registros([
            ("c:/projetos/loja/site", "pessoal"),
            ("c:/projetos/loja/site2x", "empresa"),
            ("c:/projetos/loja2", "empresa"),
        ]);
        assert_eq!(orgs.projetos, volta);
    }

    #[test]
    fn escolher_uma_que_nao_existe_e_ver_todas() {
        let mut orgs = com(["Empresa"]);
        for (id, na_tela) in [("empresa", Some("empresa")), ("x", None)] {
            escolher(&mut orgs, Some(id.into()));
            assert_eq!(orgs.na_tela.as_deref(), na_tela);
        }
    }

    #[test]
    fn tirar_e_devolver_guarda_a_organizacao() {
        let mut estado = com_lista(["C:/projetos/Loja"], ["Empresa"]);
        mover(&mut estado.organizacoes, "C:/projetos/loja", "empresa").unwrap();
        let antes = estado.clone();
        tirar(&mut estado, "C:/projetos/loja", 5000);
        assert_eq!(estado.organizacoes, antes.organizacoes);
        devolver(&mut estado, "C:/projetos/loja");
        assert_eq!(estado, antes);
    }

    #[test]
    fn so_uma_pasta_nova_e_registrada() {
        let mut estado = com_lista(["C:/projetos/loja", "C:/projetos/doca"], ["Empresa"]);
        mover(&mut estado.organizacoes, "C:/projetos/doca", "pessoal").unwrap();
        let antes = estado.clone();
        for (pasta, id) in [
            ("c:\\projetos\\Loja\\", Some("empresa")),
            ("C:/projetos/loja/a/b", Some("empresa")),
            ("C:/projetos/doca", Some("empresa")),
            ("C:/projetos/doca/site", Some("empresa")),
            ("C:/projetos/padaria", None),
            ("C:/projetos/padaria", Some("x")),
            ("", Some("empresa")),
        ] {
            registrar_nova(&mut estado, pasta, id);
            assert_eq!(estado, antes, "{pasta} {id:?}");
        }
        registrar_nova(&mut estado, "C:\\projetos\\Loja2", Some("empresa"));
        assert_eq!(estado.organizacoes.projetos["c:/projetos/loja2"], "empresa");
    }

    #[test]
    fn a_pasta_de_cima_nao_leva_os_projetos_conhecidos() {
        let projetos = ["C:/projetos/Loja", "C:/projetos/doca/site", "C:/x"];
        let mut estado = com_lista(projetos, ["Empresa", "Doca"]);
        mover(&mut estado.organizacoes, "C:/projetos/doca", "doca").unwrap();
        registrar_nova(&mut estado, "C:/projetos", Some("empresa"));
        let ficam = registros([
            ("c:/projetos", "empresa"),
            ("c:/projetos/doca", "doca"),
            ("c:/projetos/loja", "pessoal"),
        ]);
        assert_eq!(estado.organizacoes.projetos, ficam);
    }

    #[test]
    fn a_pasta_de_cima_nao_leva_um_projeto_tirado() {
        let mut estado = com_lista(["C:/projetos/loja"], ["Empresa"]);
        tirar(&mut estado, "C:/projetos/loja", 5000);
        registrar_nova(&mut estado, "C:/projetos", Some("empresa"));
        devolver(&mut estado, "C:/projetos/loja");
        assert_eq!(de(&estado.organizacoes, "c:/projetos/loja"), "pessoal");
        assert_eq!(de(&estado.organizacoes, "c:/projetos"), "empresa");
    }

    #[test]
    fn uma_pasta_tirada_nao_contem_as_novas() {
        let mut estado = com_lista(["C:/", "C:/projetos/loja"], ["Empresa", "Doca"]);
        mover(&mut estado.organizacoes, "C:/", "doca").unwrap();
        tirar(&mut estado, "C:/", 5000);
        registrar_nova(&mut estado, "C:/horta", Some("empresa"));
        assert_eq!(de(&estado.organizacoes, "c:/horta"), "empresa");
        // A loja seguia a tirada, e continua onde a pessoa a vê.
        registrar_nova(&mut estado, "C:/projetos", Some("empresa"));
        assert_eq!(de(&estado.organizacoes, "c:/projetos"), "empresa");
        assert_eq!(de(&estado.organizacoes, "c:/projetos/loja"), "doca");
    }

    #[test]
    fn uma_tirada_escolhida_de_novo_fica_onde_estava() {
        let mut estado = com_lista(
            ["C:/projetos/loja", "C:/projetos/doca"],
            ["Empresa", "Doca"],
        );
        mover(&mut estado.organizacoes, "C:/projetos/doca", "doca").unwrap();
        for pasta in ["C:/projetos/loja", "C:/projetos/doca"] {
            tirar(&mut estado, pasta, 5000);
            let antes = estado.clone();
            registrar_nova(&mut estado, pasta, Some("empresa"));
            assert_eq!(estado, antes, "{pasta}");
        }
    }

    #[test]
    fn um_item_ruim_perde_so_o_item() {
        let org = |id: &str, cor: u32| json!({"id": id, "nome": id, "cor": cor});
        let lista = json!([org("empresa", 1), org("cara", 300), 7, {"id": "x", "cor": 1},
            org("empresa", 2), org("doca", 3)]);
        let projetos = json!({"c:/a": "empresa", "c:/b": 7, "c:/c": "cara"});
        let orgs = lido(json!({"lista": lista, "projetos": projetos, "na_tela": "doca"}));
        let mut orgs = orgs.organizacoes;
        assert_eq!(ids(&orgs), ["pessoal", "empresa", "doca"]);
        assert_eq!(
            (orgs.lista[1].cor, orgs.na_tela.as_deref()),
            (1, Some("doca"))
        );
        // O registro da que se perdeu volta a valer se ela for criada de novo.
        assert_eq!(
            orgs.projetos,
            registros([("c:/a", "empresa"), ("c:/c", "cara")])
        );
        assert_eq!(criar(&mut orgs, "Cara").unwrap(), "cara");
    }

    #[test]
    fn um_campo_ruim_perde_so_o_campo() {
        let (lista, projetos) = (json!(com(["Empresa"]).lista), json!({"c:/a": "empresa"}));
        let sem_lista = lido(json!({"lista": 3, "projetos": projetos})).organizacoes;
        assert_eq!(sem_lista.lista, [pessoal()]);
        assert_eq!(sem_lista.projetos, registros([("c:/a", "empresa")]));
        let resto = lido(json!({"lista": lista, "projetos": 7, "na_tela": 4})).organizacoes;
        assert_eq!(resto, com(["Empresa"]));
    }

    fn lido(organizacoes: Value) -> EstadoDux {
        serde_json::from_value(json!({"projetos": ["C:/a"], "organizacoes": organizacoes})).unwrap()
    }

    #[test]
    fn pessoal_e_uma_escolha_que_existe_ao_ler() {
        let empresa = json!({"id": "empresa", "nome": "Empresa", "cor": 9});
        let sem_pessoal =
            lido(json!({"lista": [empresa], "projetos": {"c:/a": "empresa"}, "na_tela": "x"}));
        let orgs = sem_pessoal.organizacoes;
        assert_eq!(ids(&orgs), ["pessoal", "empresa"]);
        assert_eq!((orgs.lista[1].cor, orgs.na_tela), (1, None));
        assert_eq!(orgs.projetos, registros([("c:/a", "empresa")]));
        // A Pessoal que a pessoa mudou continua mudada.
        let mut mudada = com(["Empresa"]);
        mudar(&mut mudada, "pessoal", "Casa", 3).unwrap();
        escolher(&mut mudada, Some("pessoal".into()));
        assert_eq!(lido(json!(mudada)).organizacoes, mudada);
    }
}
