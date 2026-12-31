//! O `estado.json` e como o Dux lê e grava os arquivos dele, em `%APPDATA%\dux`.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::dados::organizacoes::{self, Organizacoes};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct EstadoDux {
    pub arranjo: Option<Value>,
    /// Em segundos, como o `mtime` das tarefas.
    pub ultima_visita: Option<f64>,
    /// O `dir` das tarefas que não estavam entregues na tela quando a pessoa marcou como visto.
    #[serde(deserialize_with = "ler_textos")]
    pub em_andamento: Vec<String>,
    pub projetos: Vec<String>,
    /// Os que a pessoa tirou da lista: o `norm` da pasta e quando, em ms.
    pub tirados: BTreeMap<String, u64>,
    /// Como a pasta de cada um dos `tirados` estava escrita em `projetos`, para voltar igual.
    pub tirados_escritos: BTreeMap<String, String>,
    pub responder_depois: BTreeMap<String, u64>,
    /// Do jeito que a tela mandou: é ela que sabe o que cada valor quer dizer.
    pub aparencia: Option<Value>,
    #[serde(deserialize_with = "organizacoes::ler")]
    pub organizacoes: Organizacoes,
    /// Os líderes novos abrem no motor do Dux.
    #[serde(deserialize_with = "ler_ligado")]
    pub motor_dux: bool,
    /// A recomendação do ai-memory já foi respondida, e não volta.
    #[serde(deserialize_with = "ler_ligado")]
    pub memoria_respondida: bool,
    /// O arquivo estava danificado e virou `.ruim`: isto começou do padrão. Não vai para o disco.
    #[serde(skip)]
    pub recomecou: bool,
}

const MAXIMO_EM_ANDAMENTO: usize = 200;

/// Os textos de uma lista, sem o que não for texto. Outra coisa no lugar da lista é uma lista vazia.
pub fn textos(lista: &Value) -> Vec<String> {
    let itens = lista.as_array().into_iter().flatten();
    let itens = itens.filter_map(Value::as_str).map(str::to_owned);
    itens.take(MAXIMO_EM_ANDAMENTO).collect()
}

/// Um valor estranho aqui não pode custar o arquivo inteiro.
fn ler_textos<'de, D: Deserializer<'de>>(de: D) -> Result<Vec<String>, D::Error> {
    Value::deserialize(de).map(|lista| textos(&lista))
}

/// Só um `true` liga: na dúvida, tudo fica como sempre foi.
fn ler_ligado<'de, D: Deserializer<'de>>(de: D) -> Result<bool, D::Error> {
    Value::deserialize(de).map(|v| v == true)
}

/// O arquivo vizinho: o mesmo nome com uma terminação a mais.
fn vizinho(caminho: &Path, terminacao: &str) -> PathBuf {
    let mut nome = caminho.as_os_str().to_owned();
    nome.push(terminacao);
    nome.into()
}

/// Insiste por meio segundo: antivírus e indexadores prendem um arquivo só por instantes.
pub fn insistir<T>(tentar: impl Fn() -> io::Result<T>) -> io::Result<T> {
    for _ in 0..5 {
        match tentar() {
            Err(e) if e.kind() != ErrorKind::NotFound => sleep(Duration::from_millis(100)),
            fim => return fim,
        }
    }
    tentar()
}

/// O `estado.json` gravado, com o `recomecou` do `carregar`.
pub fn carregar_estado(caminho: &Path) -> io::Result<EstadoDux> {
    let (estado, copia) = carregar(caminho)?;
    Ok(EstadoDux {
        recomecou: copia.is_some(),
        ..estado
    })
}

/// O que está gravado. Um JSON inválido vira `<arquivo>.ruim` (o seguinte, `.ruim2`), para o próximo
/// `salvar` não apagar o que havia nele: recomeça do padrão e devolve também essa cópia. Com erro, o arquivo segue lá e pode estar bom:
/// quem chama não deve salvar por cima.
pub fn carregar<T: DeserializeOwned + Default>(caminho: &Path) -> io::Result<(T, Option<PathBuf>)> {
    let bytes = match insistir(|| fs::read(caminho)) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Default::default()),
        lido => lido?,
    };
    if let Ok(lido) = serde_json::from_slice(&bytes) {
        return Ok((lido, None));
    }
    let mut backup = vizinho(caminho, ".ruim");
    let mut n = 1;
    while backup.exists() {
        n += 1;
        backup = vizinho(caminho, &format!(".ruim{n}"));
    }
    insistir(|| fs::rename(caminho, &backup))?;
    Ok((T::default(), Some(backup)))
}

pub fn salvar<T: Serialize>(caminho: &Path, valor: &T) -> io::Result<()> {
    trocar(caminho, &serde_json::to_vec_pretty(valor)?)
}

/// Grava num `.tmp` e renomeia: uma queda no meio não deixa um arquivo pela metade. Se falhar, não
/// sobra o `.tmp`. Um chamador por vez, porque ele é um só.
pub fn trocar(caminho: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(pasta) = caminho.parent() {
        fs::create_dir_all(pasta)?;
    }
    let tmp = vizinho(caminho, ".tmp");
    let gravar = || {
        // Num repositório baixado, o `.tmp` pode ser um atalho para outro arquivo da pessoa: abri-lo gravaria lá.
        match fs::remove_file(&tmp) {
            Err(e) if e.kind() != ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        let mut arquivo = File::options().write(true).create_new(true).open(&tmp)?;
        arquivo.write_all(bytes)?;
        arquivo.sync_all()?;
        drop(arquivo);
        insistir(|| fs::rename(&tmp, caminho))
    };
    gravar().inspect_err(|_| _ = fs::remove_file(&tmp))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::carregar_estado as carregar;
    use super::*;
    use crate::dados::organizacoes::Organizacao;
    use crate::dados::teste::Pasta;

    fn pessoal() -> Organizacao {
        Organizacao {
            id: "pessoal".into(),
            nome: "Pessoal".into(),
            cor: 0,
        }
    }

    fn exemplo() -> EstadoDux {
        EstadoDux {
            arranjo: Some(json!({"grid": [1, 2]})),
            ultima_visita: Some(1_790_000_000.75),
            em_andamento: vec!["C:\\projetos\\loja\\.herdr\\runs\\login".into()],
            projetos: vec!["C:\\projetos\\Padaria Ção".into()],
            tirados: BTreeMap::from([("c:/projetos/doca".into(), 1_790_000_000_000)]),
            tirados_escritos: BTreeMap::from([(
                "c:/projetos/doca".into(),
                "C:\\projetos\\Doca".into(),
            )]),
            responder_depois: BTreeMap::from([("t1".into(), 4)]),
            aparencia: Some(json!({"tema": "escuro", "cor": "#12ab9f"})),
            organizacoes: Organizacoes {
                lista: vec![
                    pessoal(),
                    Organizacao {
                        id: "empresa".into(),
                        nome: "Empresa".into(),
                        cor: 1,
                    },
                ],
                projetos: BTreeMap::from([("c:/projetos/padaria ção".into(), "empresa".into())]),
                na_tela: Some("empresa".into()),
            },
            motor_dux: true,
            memoria_respondida: true,
            recomecou: false,
        }
    }

    #[test]
    fn estado_ida_e_volta() {
        let pasta = Pasta::nova();
        // A pasta `dux` ainda não existe na primeira vez.
        let caminho = pasta.join("dux/estado.json");
        salvar(&caminho, &EstadoDux::default()).unwrap();
        salvar(&caminho, &exemplo()).unwrap();
        assert_eq!(carregar(&caminho).unwrap(), exemplo());
        let arquivos = fs::read_dir(caminho.parent().unwrap()).unwrap();
        assert_eq!(arquivos.count(), 1, "sobrou o .tmp");
    }

    #[test]
    fn estado_ausente_da_padrao() {
        let pasta = Pasta::nova();
        let lido = carregar(&pasta.join("estado.json")).unwrap();
        assert_eq!(lido, EstadoDux::default());
        assert_eq!(fs::read_dir(&*pasta).unwrap().count(), 0);
    }

    #[test]
    fn estado_ruim_vira_backup() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let ruins = [&b"{\"projetos\": ["[..], b"{\"projetos\": 7}", b"\xff"];
        for ruim in ruins {
            fs::write(&caminho, ruim).unwrap();
            let recomecado = EstadoDux {
                recomecou: true,
                ..Default::default()
            };
            assert_eq!(carregar(&caminho).unwrap(), recomecado);
            assert!(!caminho.exists());
        }
        // Cada um tem o seu: o primeiro costuma ser o que vale recuperar.
        for (ruim, fim) in ruins.iter().zip(["", "2", "3"]) {
            let backup = pasta.join(format!("estado.json.ruim{fim}"));
            assert_eq!(fs::read(backup).unwrap(), *ruim);
        }
    }

    #[test]
    fn estado_ilegivel_da_erro_e_fica_onde_esta() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        // Uma pasta com o nome do arquivo não se lê em sistema nenhum.
        fs::create_dir(&caminho).unwrap();
        assert!(carregar(&caminho).is_err());
        assert!(caminho.is_dir());
        assert_eq!(fs::read_dir(&*pasta).unwrap().count(), 1);
    }

    /// Abre como um programa que não deixa os outros ler (0) ou renomear (`FILE_SHARE_READ`, 1).
    #[cfg(windows)]
    fn prender(caminho: &Path, permite: u32) -> File {
        use std::os::windows::fs::OpenOptionsExt;
        let mut abrir = File::options();
        abrir.read(true).share_mode(permite).open(caminho).unwrap()
    }

    #[cfg(windows)]
    #[test]
    fn estado_preso_por_um_instante() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        salvar(&caminho, &exemplo()).unwrap();
        let soltar = |preso: File| {
            std::thread::spawn(move || {
                sleep(Duration::from_millis(150));
                drop(preso);
            })
        };
        let solto = soltar(prender(&caminho, 0));
        assert_eq!(carregar(&caminho).unwrap(), exemplo());
        solto.join().unwrap();
        let solto = soltar(prender(&caminho, 1));
        salvar(&caminho, &EstadoDux::default()).unwrap();
        solto.join().unwrap();
        assert_eq!(carregar(&caminho).unwrap(), EstadoDux::default());
    }

    #[cfg(windows)]
    #[test]
    fn estado_ruim_sem_backup_da_erro() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        fs::write(&caminho, "{").unwrap();
        let _preso = prender(&caminho, 1);
        assert!(carregar(&caminho).is_err());
        assert_eq!(fs::read(&caminho).unwrap(), b"{");
    }

    #[cfg(windows)]
    #[test]
    fn gravar_que_falha_nao_deixa_rastro() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        fs::write(&caminho, "antes").unwrap();
        let _preso = prender(&caminho, 1);
        assert!(trocar(&caminho, b"depois").is_err());
        assert_eq!(fs::read(&caminho).unwrap(), b"antes");
        assert_eq!(fs::read_dir(&*pasta).unwrap().count(), 1, "sobrou o .tmp");
    }

    #[test]
    fn um_tmp_que_ja_estava_la_nao_leva_a_outro_arquivo() {
        let pasta = Pasta::nova();
        let (caminho, outro) = (pasta.join("front.md"), pasta.join("outro.txt"));
        let tmp = pasta.join("front.md.tmp");
        fs::write(&outro, "da pessoa").unwrap();
        fs::hard_link(&outro, &tmp).unwrap();
        trocar(&caminho, b"novo").unwrap();
        assert_eq!(fs::read(&outro).unwrap(), b"da pessoa");
        assert_eq!(fs::read(&caminho).unwrap(), b"novo");
        // O que sobrou de uma queda no meio de outra gravação.
        fs::write(&tmp, "pela metade, e mais comprido").unwrap();
        trocar(&caminho, b"depois").unwrap();
        assert_eq!(fs::read(&caminho).unwrap(), b"depois");
        assert_eq!(fs::read_dir(&*pasta).unwrap().count(), 2, "sobrou o .tmp");
    }

    #[test]
    fn ultima_visita_inteira_de_uma_versao_antiga() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        fs::write(&caminho, r#"{"ultima_visita": 1790000000}"#).unwrap();
        let lido = carregar(&caminho).unwrap();
        assert_eq!(lido.ultima_visita, Some(1_790_000_000.0));
        assert!(lido.em_andamento.is_empty());
    }

    #[test]
    fn em_andamento_estranho_nao_perde_o_resto() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        for (gravado, lido) in [
            ("7", &[][..]),
            ("null", &[]),
            (r#"["a", 7, null, "b"]"#, &["a", "b"]),
        ] {
            let json = format!(r#"{{"projetos": ["C:/a"], "em_andamento": {gravado}}}"#);
            fs::write(&caminho, json).unwrap();
            let estado = carregar(&caminho).unwrap();
            assert_eq!(estado.projetos, ["C:/a"], "{gravado}");
            assert_eq!(estado.em_andamento, lido);
        }
    }

    #[test]
    fn a_aparencia_que_falta_ou_e_estranha_nao_perde_o_resto() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        fs::write(&caminho, r#"{"projetos": ["C:/a"], "ultima_visita": 7}"#).unwrap();
        let antigo = carregar(&caminho).unwrap();
        assert_eq!((antigo.aparencia, antigo.recomecou), (None, false));
        for estranha in [json!(7), json!("escuro"), json!([1]), json!({"tema": 7})] {
            let json = json!({"projetos": ["C:/a"], "aparencia": estranha});
            fs::write(&caminho, json.to_string()).unwrap();
            let estado = carregar(&caminho).unwrap();
            assert_eq!(estado.projetos, ["C:/a"]);
            assert_eq!(estado.aparencia, Some(estranha));
        }
    }

    #[test]
    fn um_estado_da_0_6_so_tem_pessoal() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let mut antigo = json!(exemplo());
        antigo.as_object_mut().unwrap().remove("organizacoes");
        fs::write(&caminho, antigo.to_string()).unwrap();
        let esperado = EstadoDux {
            organizacoes: Organizacoes {
                lista: vec![pessoal()],
                projetos: BTreeMap::new(),
                na_tela: None,
            },
            ..exemplo()
        };
        assert_eq!(carregar(&caminho).unwrap(), esperado);
    }

    #[test]
    fn um_estado_da_0_7_0_abre_com_o_motor_desligado() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let desligado = EstadoDux {
            motor_dux: false,
            ..exemplo()
        };
        let mut antigo = json!(exemplo());
        antigo.as_object_mut().unwrap().remove("motor_dux");
        fs::write(&caminho, antigo.to_string()).unwrap();
        assert_eq!(carregar(&caminho).unwrap(), desligado);
        for estranho in [
            json!(1),
            json!("true"),
            json!(null),
            json!({"ligado": true}),
        ] {
            antigo["motor_dux"] = estranho.clone();
            fs::write(&caminho, antigo.to_string()).unwrap();
            assert_eq!(carregar(&caminho).unwrap(), desligado, "{estranho}");
        }
    }

    #[test]
    fn um_estado_da_0_7_1_abre_igual_e_sem_a_memoria_respondida() {
        assert!(!EstadoDux::default().memoria_respondida);
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        let sem_resposta = EstadoDux {
            memoria_respondida: false,
            ..exemplo()
        };
        let mut antigo = json!(exemplo());
        let campos = antigo.as_object_mut().unwrap();
        campos.remove("memoria_respondida");
        fs::write(&caminho, antigo.to_string()).unwrap();
        assert_eq!(carregar(&caminho).unwrap(), sem_resposta);
        antigo["memoria_respondida"] = json!("sim");
        fs::write(&caminho, antigo.to_string()).unwrap();
        assert_eq!(carregar(&caminho).unwrap(), sem_resposta);
    }

    #[test]
    fn um_valor_estranho_nao_custa_o_arquivo() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        for estranho in [
            json!(7),
            json!(null),
            json!([]),
            json!({"lista": 3}),
            json!({"lista": [{"id": 1}]}),
        ] {
            let json = json!({"projetos": ["C:/a"], "organizacoes": estranho});
            fs::write(&caminho, json.to_string()).unwrap();
            let estado = carregar(&caminho).unwrap();
            assert_eq!(
                (estado.projetos, estado.recomecou),
                (vec!["C:/a".into()], false)
            );
            assert_eq!(estado.organizacoes.lista, [pessoal()], "{estranho}");
            assert!(estado.organizacoes.projetos.is_empty());
            assert_eq!(estado.organizacoes.na_tela, None);
        }
    }

    #[test]
    fn estado_de_outra_versao() {
        let pasta = Pasta::nova();
        let caminho = pasta.join("estado.json");
        fs::write(&caminho, r#"{"projetos": ["C:/a"], "campo_novo": 1}"#).unwrap();
        assert_eq!(carregar(&caminho).unwrap().projetos, ["C:/a"]);
    }
}
