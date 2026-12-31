//! A lista viva de terminais: a foto do `events.subscribe` mais os eventos do canal que ele abre.

use std::collections::BTreeMap;
use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use tokio::sync::{Notify, mpsc};
use tokio::time::{Instant, sleep, timeout, timeout_at};

use super::conexao::{ErroHc, HcConexao};
use super::quadro::{Quadro, Tipo};

const REPETIR: Duration = Duration::from_secs(5);
/// Sem evento na fila, o hc manda um heartbeat a cada 15 s: 45 s sem nada e a conexão está morta.
const SILENCIO: Duration = Duration::from_secs(45);
/// Evita um laço quente se o hc fechar o canal de eventos assim que o abre.
const REASSINAR: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Terminal {
    pub address: String,
    pub name: Option<String>,
    pub template: Option<String>,
    pub state: String,
    /// O status efetivo: ver `por_status`. `status_msg` e `status_kind` são do mesmo registro.
    pub status: Option<String>,
    pub status_msg: Option<String>,
    /// O que ele espera quando `blocked`: permission, question ou auth.
    pub status_kind: Option<String>,
    /// Quando o estado do registro raiz mudou pela última vez; o hc não conta o de um filho.
    pub status_ms: Option<u64>,
    pub turn: u64,
    pub cwd: Option<String>,
    pub labels: BTreeMap<String, String>,
    pub parent: Option<String>,
    pub created_ms: Option<u64>,
    pub cols: Option<u16>,
    pub rows: Option<u16>,
    /// Vivo mas sem programa: o hc espera poder abrir outro shell nele, e recusa o attach até lá.
    pub lost: bool,
    /// `Some(false)`: um agente do motor do Dux que fecha junto com ele. O Herdr não diz.
    pub solto: Option<bool>,
    /// O modelo do agente que roda nele: ver `por_app` e `agente_de`.
    pub agente: Option<String>,
    /// O status de agora diz quem ele é: o programa na frente pode ser um que ele mesmo abriu.
    #[serde(skip)]
    disse_quem_e: bool,
}

#[derive(Debug, PartialEq)]
pub enum Aplicado {
    Mudou,
    Igual,
    PrecisaFoto,
}

pub struct Terminais {
    seq: u64,
    por_endereco: BTreeMap<String, Terminal>,
}

/// O que `vigiar` conta para fora.
#[derive(Debug)]
pub enum Novidade {
    Terminais(Vec<Terminal>),
    Conexao(EstadoConexao),
}

#[derive(Debug, Clone, Serialize)]
pub struct EstadoConexao {
    pub ok: bool,
    pub erro: Option<String>,
    /// O `hc` não está no computador.
    pub falta: bool,
}

/// Um registro `Terminal` do hc. `None` se não tem endereço.
pub(super) fn ler_terminal(r: &Value) -> Option<Terminal> {
    let texto = |campo: &str| r[campo].as_str().map(str::to_owned);
    let tamanho = |campo: &str| r[campo].as_u64().and_then(|n| n.try_into().ok());
    let mut t = Terminal {
        address: texto("address")?,
        name: texto("name"),
        template: texto("template"),
        state: texto("state").unwrap_or_default(),
        status: None,
        status_msg: None,
        status_kind: None,
        status_ms: None,
        turn: r["turn"].as_u64().unwrap_or(0),
        cwd: texto("cwd"),
        labels: ler_rotulos(&r["labels"]),
        parent: texto("parent"),
        created_ms: r["created_ms"].as_u64(),
        cols: tamanho("cols"),
        rows: tamanho("rows"),
        lost: r["state"] == "live" && r["reason"].is_string(),
        solto: r["solto"].as_bool(),
        agente: agente_de(&r["foreground"]).or_else(|| agente_de(r)),
        disse_quem_e: false,
    };
    t.por_status(r);
    Some(t)
}

/// Os programas que só rodam o próprio modelo, e o nome dele em Limites. Na tela, um palpite não é um modelo: os outros
/// ficam sem, e o `opencode`, que roda qualquer um, também.
const AGENTES: [(&str, &str); 3] = [
    ("claude", "claude"),
    ("codex", "codex"),
    ("agy", "antigravity"),
];

/// O agente de um `argv`: o programa ou, de um `sh -c`, a primeira palavra do comando. Só o nome vai para a tela: o resto
/// traz a mensagem da pessoa.
fn agente_de(programa: &Value) -> Option<String> {
    let argv = |i: usize| programa["argv"][i].as_str();
    let do_shell = argv(2).filter(|_| argv(1) == Some("-c"));
    let do_shell = do_shell.and_then(|c| c.split_whitespace().find(|p| !p.contains('=')));
    [argv(0), do_shell].into_iter().flatten().find_map(|p| {
        let arquivo = p.trim_matches('"').rsplit(['/', '\\']).next()?;
        let nome = arquivo.split('.').next()?.to_lowercase();
        let (_, modelo) = AGENTES.iter().find(|(programa, _)| *programa == nome)?;
        Some((*modelo).to_owned())
    })
}

fn ler_rotulos(r: &Value) -> BTreeMap<String, String> {
    let pares = r.as_object().into_iter().flatten();
    pares
        .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned())))
        .collect()
}

impl Terminal {
    /// O status efetivo, de um registro ou dos dados de um evento `status`: um filho bloqueado
    /// (ex.: o aviso de confiança na abertura do agente) vence a raiz que não pede atenção.
    fn por_status(&mut self, r: &Value) {
        let raiz = &r["status"];
        let filhos = r["records"].as_object().into_iter().flatten();
        let filho = filhos
            .filter(|(_, s)| s["state"] == "blocked")
            .min_by_key(|(id, _)| *id)
            .map(|(_, s)| s);
        let status = match raiz["state"].as_str() {
            Some("blocked" | "error") => raiz,
            _ => filho.unwrap_or(raiz),
        };
        let texto = |campo: &str| status[campo].as_str().map(str::to_owned);
        self.status = texto("state");
        self.status_msg = texto("msg");
        self.status_kind = texto("kind");
        self.status_ms = r["status_ms"].as_u64();
        self.por_app(&raiz["app"]);
    }

    /// Quem voltou com o núcleo roda dentro de um shell, e só o próprio agente diz quem é. Um status sem isso, ou limpo,
    /// não apaga o que já se sabe. O de um filho não conta: pode ser de um subagente.
    fn por_app(&mut self, app: &Value) {
        let app = app.as_str();
        self.disse_quem_e = app.is_some();
        self.agente = match app {
            None => return,
            Some("claude-code") => Some("claude".into()),
            Some("codex") => Some("codex".into()),
            // O nome que o Antigravity dá ainda não foi visto: dele, vale o programa.
            Some(_) => self.agente.take().filter(|a| a == "antigravity"),
        };
    }
}

impl Terminais {
    /// `foto` é a resposta do `events.subscribe` ou o `params` de um `missed`.
    pub fn da_foto(foto: &Value) -> Terminais {
        let registros = foto["terminals"].as_array().into_iter().flatten();
        Terminais {
            seq: foto["seq"].as_u64().unwrap_or(0),
            por_endereco: registros
                .filter_map(ler_terminal)
                .map(|t| (t.address.clone(), t))
                .collect(),
        }
    }

    /// `evento` é a notificação inteira, como veio no canal. Com `PrecisaFoto`, a foto nova está
    /// no `params` dela.
    pub fn aplicar(&mut self, evento: &Value) -> Aplicado {
        let params = &evento["params"];
        match evento["method"].as_str() {
            Some("missed") => return Aplicado::PrecisaFoto,
            Some("event") => {}
            _ => return Aplicado::Igual,
        }
        if let Some(seq) = params["seq"].as_u64() {
            if seq <= self.seq {
                return Aplicado::Igual;
            }
            self.seq = seq;
        }
        // Um evento `doc` não tem terminal.
        let Some(endereco) = params["terminal"].as_str() else {
            return Aplicado::Igual;
        };
        let dados = &params["data"];
        let antes = self.por_endereco.get(endereco).cloned();
        let mut depois = antes.clone();
        match (params["type"].as_str().unwrap_or_default(), &mut depois) {
            ("created" | "restarted", t) => *t = ler_terminal(dados).or(t.take()),
            ("removed", t) => *t = None,
            ("status", Some(t)) => t.por_status(dados),
            ("turn", Some(t)) => t.turn = dados["turn"].as_u64().unwrap_or(t.turn),
            ("finished", Some(t)) => (t.state, t.lost) = ("finished".into(), false),
            ("lost", Some(t)) => t.lost = true,
            // Um comando que o agente roda passa na frente dele: o agente continua lá.
            ("foreground", Some(t)) if !t.disse_quem_e => {
                t.agente = agente_de(dados).or(t.agente.take());
            }
            ("labels", Some(t)) => t.labels = ler_rotulos(&dados["labels"]),
            ("size", Some(t)) => {
                let lado = |campo: &str| dados[campo].as_u64().and_then(|n| n.try_into().ok());
                (t.cols, t.rows) = (lado("cols"), lado("rows"));
            }
            _ => {}
        }
        if antes == depois {
            return Aplicado::Igual;
        }
        match depois {
            Some(t) => self.por_endereco.insert(endereco.to_owned(), t),
            None => self.por_endereco.remove(endereco),
        };
        Aplicado::Mudou
    }

    /// Do mais antigo ao mais novo.
    pub fn lista(&self) -> Vec<Terminal> {
        let mut lista: Vec<_> = self.por_endereco.values().cloned().collect();
        lista.sort_by_key(|t| t.created_ms);
        lista
    }
}

/// Lê o canal de eventos, um JSON por linha, emitindo a lista a cada mudança. `Ok` quando só o
/// canal acabou; `Err` quando a conexão não serve mais.
async fn ler_canal<Credito>(
    mut terminais: Terminais,
    mut quadros: mpsc::Receiver<Quadro>,
    creditar: impl Fn(usize) -> Credito,
    emitir: &impl Fn(Novidade),
) -> Result<(), ErroHc>
where
    Credito: Future<Output = Result<(), ErroHc>>,
{
    let mut resto = Vec::new();
    let mut prazo = Instant::now() + SILENCIO;
    loop {
        let Ok(quadro) = timeout_at(prazo, quadros.recv()).await else {
            return Err(ErroHc::Fechada);
        };
        let dados = match quadro {
            Some(q) if q.tipo == Tipo::Data => q.dados,
            Some(q) if q.tipo != Tipo::Close => continue,
            _ => return Ok(()),
        };
        prazo = Instant::now() + SILENCIO;
        resto.extend_from_slice(&dados);
        while let Some(fim) = resto.iter().position(|b| *b == b'\n') {
            let linha: Vec<u8> = resto.drain(..=fim).collect();
            let aviso: Value = serde_json::from_slice(&linha)
                .map_err(|e| ErroHc::Protocolo(format!("evento ilegível: {e}")))?;
            match terminais.aplicar(&aviso) {
                Aplicado::Igual => continue,
                Aplicado::Mudou => {}
                Aplicado::PrecisaFoto => terminais = Terminais::da_foto(&aviso["params"]),
            }
            emitir(Novidade::Terminais(terminais.lista()));
        }
        // Sem devolver o crédito, o hc para de mandar depois de 256 KiB.
        creditar(dados.len()).await?;
    }
}

/// Assina os eventos e segue o canal até ele acabar. Marca `assinou` assim que a assinatura vale.
async fn assinar(
    hc: &HcConexao,
    emitir: &impl Fn(Novidade),
    assinou: &mut bool,
) -> Result<(), ErroHc> {
    let foto = timeout(SILENCIO, hc.chamar("events.subscribe", json!({})))
        .await
        .unwrap_or(Err(ErroHc::Fechada))?;
    let canal = foto["channel"]
        .as_u64()
        .and_then(|c| u32::try_from(c).ok())
        .ok_or_else(|| ErroHc::Protocolo("events.subscribe sem canal".into()))?;
    let quadros = hc.abrir_canal(canal);
    let terminais = Terminais::da_foto(&foto);
    *assinou = true;
    emitir(Novidade::Conexao(EstadoConexao {
        ok: true,
        erro: None,
        falta: false,
    }));
    emitir(Novidade::Terminais(terminais.lista()));
    let creditar = |lidos: usize| async move {
        let credito = Quadro {
            canal,
            tipo: Tipo::Credit,
            dados: (lidos as u32).to_le_bytes().to_vec(),
        };
        hc.enviar(credito).await
    };
    ler_canal(terminais, quadros, creditar, emitir).await
}

/// Mantém a lista viva para sempre: assina de novo se o canal acaba, conecta de novo se a conexão
/// cai. `fabrica` tem de dar uma conexão nova a cada chamada; ela recebe `true`, e pode ligar um core
/// parado, só na primeira tentativa e nas que a pessoa pediu pelo `de_novo`.
pub async fn vigiar<Fut>(fabrica: impl Fn(bool) -> Fut, de_novo: &Notify, emitir: impl Fn(Novidade))
where
    Fut: Future<Output = Result<HcConexao, ErroHc>>,
{
    let mut pedida = true;
    loop {
        let erro = match fabrica(pedida).await {
            Ok(hc) => {
                let mut assinou = false;
                let fim = loop {
                    if let Err(e) = assinar(&hc, &emitir, &mut assinou).await {
                        break e;
                    }
                    if *hc.fechada().borrow() {
                        break ErroHc::Fechada;
                    }
                    sleep(REASSINAR).await;
                };
                // Em silêncio, ele continuaria aberto ao lado do próximo.
                hc.derrubar().await;
                // Com a lista no ar, um pedido guardado até aqui já foi atendido: não pode religar um
                // core que a pessoa parou depois.
                if assinou {
                    let _ = timeout(Duration::ZERO, de_novo.notified()).await;
                }
                fim
            }
            Err(e) => e,
        };
        emitir(Novidade::Conexao(EstadoConexao {
            ok: false,
            erro: Some(erro.to_string()),
            falta: matches!(erro, ErroHc::NaoEncontrado),
        }));
        pedida = timeout(REPETIR, de_novo.notified()).await.is_ok();
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::ffi::OsStr;
    use std::future::ready;

    use serde_json::json;

    use super::*;
    use crate::hc::conexao::conectar;

    const FIXTURE: &str = include_str!("../../tests/fixtures/eventos.jsonl");
    const FALSO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/falso_hc.py");
    /// Cabe a espera de 5 s para reconectar e o Python do hc falso abrindo numa máquina ocupada.
    const PRAZO: Duration = Duration::from_secs(30);

    fn registro(address: &str, name: &str) -> Value {
        json!({"address": address, "name": name, "argv": ["cmd"], "cwd": "C:/projetos/loja", "state": "live",
            "created_ms": 1, "screen": "exact", "cols": 80, "rows": 24, "labels": {"time": "loja"}})
    }

    fn foto(seq: u64, terminais: &[Value]) -> Value {
        json!({"channel": 5, "seq": seq, "terminals": terminais})
    }

    fn evento(seq: u64, tipo: &str, dados: Value) -> Value {
        json!({"jsonrpc": "2.0", "method": "event",
            "params": {"seq": seq, "type": tipo, "terminal": "t1", "data": dados}})
    }

    fn missed(seq: u64, terminais: &[Value]) -> Value {
        json!({"jsonrpc": "2.0", "method": "missed", "params": {"seq": seq, "terminals": terminais}})
    }

    fn nomes(lista: &[Terminal]) -> Vec<&str> {
        lista.iter().filter_map(|t| t.name.as_deref()).collect()
    }

    #[test]
    fn foto_e_eventos() {
        let mut linhas = FIXTURE
            .lines()
            .map(|l| serde_json::from_str::<Value>(l).unwrap());
        let mut terminais = Terminais::da_foto(&linhas.next().unwrap());
        assert_eq!(nomes(&terminais.lista()), ["cto-loja"]);

        let mut passos = Vec::new();
        for aviso in linhas {
            if terminais.aplicar(&aviso) == Aplicado::Mudou {
                passos.push(terminais.lista().into_iter().find(|t| t.address != "t1"));
            }
        }
        // criado, working, blocked, turn, done, labels, size, size, status some, finished, removido
        assert_eq!(passos.len(), 11);
        let bloqueado = passos[3].as_ref().unwrap();
        assert_eq!(bloqueado.name.as_deref(), Some("duxteste-grava"));
        assert_eq!(bloqueado.status.as_deref(), Some("blocked"));
        assert_eq!(bloqueado.status_kind.as_deref(), Some("question"));
        assert_eq!(
            bloqueado.status_msg.as_deref(),
            Some("answer: Pode? (Sim · Não)")
        );
        assert_eq!(bloqueado.turn, 1);
        let mudancas: Vec<_> = passos.iter().flatten().map(|t| t.status_ms).collect();
        let (nunca, trabalha, bloqueia) = (None, Some(1797969733283), Some(1797969734283));
        assert_eq!(mudancas[..4], [nunca, trabalha, bloqueia, bloqueia]);
        let fim = passos[9].as_ref().unwrap();
        assert_eq!((fim.state.as_str(), &fim.status), ("finished", &None));
        assert_eq!(fim.labels["etapa"], "2");
        assert_eq!((passos[6].as_ref().unwrap().cols), Some(100));
        assert_eq!(passos[10], None);
        assert_eq!(nomes(&terminais.lista()), ["cto-loja"]);
    }

    #[test]
    fn status_muda() {
        let mut terminais = Terminais::da_foto(&foto(10, &[registro("t1", "cto-loja")]));
        let status = json!({"status": {"state": "blocked", "kind": "permission", "msg": "answer: Pode? (Sim · Não)"}});
        assert_eq!(
            terminais.aplicar(&evento(11, "status", status.clone())),
            Aplicado::Mudou
        );
        let t = &terminais.lista()[0];
        assert_eq!(t.status.as_deref(), Some("blocked"));
        assert_eq!(t.status_msg.as_deref(), Some("answer: Pode? (Sim · Não)"));
        assert_eq!(t.status_kind.as_deref(), Some("permission"));
        assert_eq!(
            terminais.aplicar(&evento(12, "status", status.clone())),
            Aplicado::Igual
        );
        // Outro pedido igual na mesma vez: só o `status_ms` diz que é outro.
        let mut outro = status;
        outro["status_ms"] = json!(20);
        assert_eq!(
            terminais.aplicar(&evento(13, "status", outro)),
            Aplicado::Mudou
        );
        assert_eq!(terminais.lista()[0].status_ms, Some(20));
    }

    #[test]
    fn agente_pelo_programa() {
        let lider = r#"claude --settings "$APPDATA/x.json" "$1""#;
        let casos = [
            (json!(["claude"]), Some("claude")),
            (json!(["C:\\bin\\claude.EXE", "--continue"]), Some("claude")),
            // Como o Dux abre um líder: a mensagem da pessoa vem depois, e não conta.
            (
                json!(["C:/Git/bin/sh.exe", "-c", lider, "claude", "codex"]),
                Some("claude"),
            ),
            (
                json!(["sh", "-c", "A=1 B=2 codex -m x \"$1\"", "claude", "oi"]),
                Some("codex"),
            ),
            (json!(["codex", "-c", "model=x"]), Some("codex")),
            (
                json!(["agy", "--mode", "accept-edits"]),
                Some("antigravity"),
            ),
            // Quem não se conhece não tem modelo: nem um shell, nem um agente que roda o modelo de outro.
            (json!(["sh", "-c", "outro \"$1\"", "claude", "oi"]), None),
            (json!(["bash", "-i"]), None),
            (json!(["opencode", "--standalone"]), None),
            (json!([]), None),
            (Value::Null, None),
        ];
        for (argv, agente) in casos {
            let mut r = registro("t1", "cto-loja");
            r["argv"] = argv.clone();
            let t = Terminais::da_foto(&foto(10, &[r])).lista().remove(0);
            assert_eq!(t.agente.as_deref(), agente, "{argv}");
        }
    }

    #[test]
    fn agente_de_quem_voltou() {
        let na_frente = |argv: Value| json!({"argv": argv, "name": "x.exe", "pid": 7});
        let mut r = registro("t1", "cto-loja");
        r["argv"] = json!(["bash", "-i"]);
        let mut terminais = Terminais::da_foto(&foto(10, &[r.clone()]));
        let agente = |t: &Terminais| t.lista()[0].agente.clone();
        assert_eq!(agente(&terminais), None);
        let claude = na_frente(json!(["C:\\bin\\claude.exe", "--continue"]));
        let aviso = evento(11, "foreground", claude.clone());
        assert_eq!(terminais.aplicar(&aviso), Aplicado::Mudou);
        assert_eq!(agente(&terminais).as_deref(), Some("claude"));
        // Um comando que o agente roda passa na frente dele, que continua lá.
        let comando = evento(12, "foreground", na_frente(json!(["node", "teste.js"])));
        assert_eq!(terminais.aplicar(&comando), Aplicado::Igual);
        assert_eq!(
            terminais.aplicar(&evento(13, "foreground", Value::Null)),
            Aplicado::Igual
        );
        assert_eq!(agente(&terminais).as_deref(), Some("claude"));
        r["foreground"] = claude;
        assert_eq!(
            agente(&Terminais::da_foto(&foto(14, &[r]))).as_deref(),
            Some("claude")
        );
    }

    /// Quem voltou com o núcleo roda dentro de um shell, e só o status diz quem ele é.
    #[test]
    fn agente_pelo_status() {
        let agente = |t: &Terminais| t.lista()[0].agente.clone();
        let do_registro = |argv: Value, status: Value| {
            let mut r = registro("t1", "cto-loja");
            r["argv"] = argv.clone();
            r["foreground"] = json!({"argv": argv, "name": "x.exe", "pid": 7});
            r["status"] = status;
            r["records"] = json!({"a": {"app": "codex", "state": "blocked"}});
            Terminais::da_foto(&foto(10, &[r]))
        };
        let shell = json!(["C:/Git/bin/bash.exe", "--login"]);
        let diz = |app: &str| json!({"app": app, "state": "idle"});
        let casos = [
            (&shell, diz("claude-code"), Some("claude")),
            (&shell, diz("codex"), Some("codex")),
            // O de um filho não conta: pode ser um subagente.
            (&shell, Value::Null, None),
            (&shell, json!({"state": "idle"}), None),
            // Um desconhecido não vira modelo, nem deixa valer o do programa que o abriu.
            (&shell, diz("opencode"), None),
            (&json!(["claude"]), diz("opencode"), None),
            (&json!(["codex"]), diz("claude-code"), Some("claude")),
            (&json!(["claude"]), json!({"state": "idle"}), Some("claude")),
            // O nome que o Antigravity dá não se conhece: vale o programa.
            (&json!(["agy"]), diz("outro"), Some("antigravity")),
        ];
        for (argv, status, esperado) in casos {
            let visto = agente(&do_registro(argv.clone(), status.clone()));
            assert_eq!(visto.as_deref(), esperado, "{argv} {status}");
        }

        let mut terminais = do_registro(shell, Value::Null);
        let na_frente = |argv: Value| json!({"argv": argv, "name": "x.exe", "pid": 7});
        let passos = [
            (
                "status",
                json!({"status": diz("claude-code")}),
                Some("claude"),
            ),
            // O Claude abriu um codex: quem fala ainda é ele.
            ("foreground", na_frente(json!(["codex"])), Some("claude")),
            ("status", json!({"status": null}), Some("claude")),
            (
                "status",
                json!({"status": {"state": "idle"}}),
                Some("claude"),
            ),
            // Calado o Claude, o programa volta a dizer.
            ("foreground", na_frente(json!(["agy"])), Some("antigravity")),
            (
                "status",
                json!({"status": diz("outro")}),
                Some("antigravity"),
            ),
            ("status", json!({"status": diz("codex")}), Some("codex")),
            ("status", json!({"status": diz("opencode")}), None),
            ("foreground", na_frente(json!(["bash"])), None),
        ];
        for (seq, (tipo, dados, esperado)) in (11..).zip(passos) {
            terminais.aplicar(&evento(seq, tipo, dados.clone()));
            assert_eq!(agente(&terminais).as_deref(), esperado, "{tipo} {dados}");
        }
    }

    #[test]
    fn status_efetivo() {
        let filho = |msg: &str| json!({"state": "blocked", "kind": "auth", "msg": msg});
        let raiz = |state: &str| json!({"state": state, "msg": "raiz"});
        let casos = [
            (
                Value::Null,
                json!({"a": filho("a")}),
                Some("blocked"),
                Some("a"),
            ),
            (
                raiz("working"),
                json!({"a": filho("a")}),
                Some("blocked"),
                Some("a"),
            ),
            (
                raiz("error"),
                json!({"a": filho("a")}),
                Some("error"),
                Some("raiz"),
            ),
            (
                raiz("blocked"),
                json!({"a": filho("a")}),
                Some("blocked"),
                Some("raiz"),
            ),
            // Vários: o primeiro id em ordem. Filho que não está bloqueado não conta.
            (
                Value::Null,
                json!({"c": filho("c"), "b": filho("b"), "a": raiz("working")}),
                Some("blocked"),
                Some("b"),
            ),
            (
                raiz("idle"),
                json!({"a": raiz("error")}),
                Some("idle"),
                Some("raiz"),
            ),
            (Value::Null, json!({}), None, None),
        ];
        for (status, records, state, msg) in casos {
            let kind = (msg != Some("raiz"))
                .then_some("auth")
                .filter(|_| msg.is_some());
            let mut r = registro("t1", "cto-loja");
            r["status"] = status.clone();
            r["records"] = records.clone();
            r["status_ms"] = json!(20);
            let da_foto = Terminais::da_foto(&foto(10, &[r.clone()]));
            let mut criado = Terminais::da_foto(&foto(10, &[]));
            criado.aplicar(&evento(11, "created", r));
            let mut mudado = Terminais::da_foto(&foto(10, &[registro("t1", "cto-loja")]));
            let dados = json!({"status": status, "records": records, "status_ms": 20});
            mudado.aplicar(&evento(11, "status", dados.clone()));
            for terminais in [da_foto, criado, mudado] {
                let t = &terminais.lista()[0];
                let visto = (
                    t.status.as_deref(),
                    t.status_msg.as_deref(),
                    t.status_kind.as_deref(),
                );
                assert_eq!(visto, (state, msg, kind), "{dados}");
                assert_eq!(t.status_ms, Some(20), "{dados}");
            }
        }
    }

    #[test]
    fn filho_bloqueia_e_solta() {
        let mut terminais = Terminais::da_foto(&foto(10, &[registro("t1", "cto-loja")]));
        let raiz = json!({"state": "working"});
        let mut seq = 10;
        let mut passo = |records: Value| {
            seq += 1;
            let dados = json!({"status": raiz, "records": records});
            let aplicado = terminais.aplicar(&evento(seq, "status", dados));
            (aplicado, terminais.lista()[0].status.clone().unwrap())
        };
        let working = || "working".to_owned();
        assert_eq!(passo(json!({})), (Aplicado::Mudou, working()));
        let bloqueado = json!({"a": {"state": "blocked", "kind": "permission"}});
        assert_eq!(passo(bloqueado), (Aplicado::Mudou, "blocked".into()));
        assert_eq!(passo(json!({"a": raiz})), (Aplicado::Mudou, working()));
        assert_eq!(passo(json!({})), (Aplicado::Igual, working()));
    }

    #[test]
    fn missed_pede_foto() {
        let mut terminais = Terminais::da_foto(&foto(10, &[]));
        assert_eq!(terminais.aplicar(&missed(20, &[])), Aplicado::PrecisaFoto);
    }

    #[test]
    fn restarted() {
        let mut terminais = Terminais::da_foto(&foto(10, &[registro("t1", "cto-loja")]));
        terminais.aplicar(&evento(11, "finished", json!({"reason": "signaled"})));
        assert_eq!(terminais.lista()[0].state, "finished");
        let volta = evento(12, "restarted", registro("t1", "cto-loja"));
        assert_eq!(terminais.aplicar(&volta), Aplicado::Mudou);
        let lista = terminais.lista();
        assert_eq!(nomes(&lista), ["cto-loja"]);
        assert_eq!(lista[0].state, "live");
    }

    #[test]
    fn solto_so_quando_o_motor_diz() {
        let solto = |r: Value| ler_terminal(&r).unwrap().solto;
        assert_eq!(solto(json!({"address": "d1", "solto": false})), Some(false));
        assert_eq!(solto(json!({"address": "t1"})), None);
    }

    #[test]
    fn perdido_ate_voltar() {
        let mut terminais = Terminais::da_foto(&foto(10, &[registro("t1", "cto-loja")]));
        let perdido = |t: &Terminais| (t.lista()[0].state.clone(), t.lista()[0].lost);
        assert_eq!(perdido(&terminais), ("live".into(), false));
        terminais.aplicar(&evento(11, "lost", json!({"reason": "holder_lost"})));
        assert_eq!(perdido(&terminais), ("live".into(), true));
        let volta = evento(12, "restarted", registro("t1", "cto-loja"));
        terminais.aplicar(&volta);
        assert_eq!(perdido(&terminais), ("live".into(), false));

        let mut r = registro("t1", "cto-loja");
        r["reason"] = json!("holder_lost");
        assert_eq!(
            perdido(&Terminais::da_foto(&foto(10, &[r]))),
            ("live".into(), true)
        );
    }

    #[test]
    fn seq_velho_e_ignorado() {
        let mut terminais = Terminais::da_foto(&foto(20, &[registro("t1", "cto-loja")]));
        for seq in [19, 20] {
            let velho = evento(seq, "removed", json!({}));
            assert_eq!(terminais.aplicar(&velho), Aplicado::Igual);
        }
        let novo = evento(21, "removed", json!({}));
        assert_eq!(terminais.aplicar(&novo), Aplicado::Mudou);
    }

    /// Passa os quadros por `ler_canal` e devolve o fim, as listas emitidas e os créditos.
    async fn passar(
        foto: Value,
        quadros: Vec<Quadro>,
    ) -> (Result<(), ErroHc>, Vec<Vec<Terminal>>, Vec<usize>) {
        let (tx, rx) = mpsc::channel(100);
        for q in quadros {
            tx.send(q).await.unwrap();
        }
        drop(tx);
        let (listas, creditos) = (RefCell::new(Vec::new()), RefCell::new(Vec::new()));
        let creditar = |n| {
            creditos.borrow_mut().push(n);
            ready(Ok(()))
        };
        let emitir = |n| match n {
            Novidade::Terminais(l) => listas.borrow_mut().push(l),
            Novidade::Conexao(c) => panic!("não esperava {c:?}"),
        };
        let fim = ler_canal(Terminais::da_foto(&foto), rx, creditar, &emitir).await;
        (fim, listas.into_inner(), creditos.into_inner())
    }

    fn dados(dados: &[u8]) -> Quadro {
        Quadro {
            canal: 5,
            tipo: Tipo::Data,
            dados: dados.to_vec(),
        }
    }

    #[tokio::test]
    async fn linhas_partidas_e_juntas() {
        let status = |seq, msg| {
            let s = json!({"status": {"state": "blocked", "msg": msg}});
            format!("{}\n", evento(seq, "status", s)).into_bytes()
        };
        let partida = status(11, "Não");
        // Corta no meio do `ã`, que tem 2 bytes.
        let corte = partida.iter().position(|b| *b == 0xc3).unwrap() + 1;
        let juntas = [status(12, "b"), status(13, "c")].concat();
        let (fim, listas, creditos) = passar(
            foto(10, &[registro("t1", "cto-loja")]),
            vec![
                dados(&partida[..corte]),
                dados(&partida[corte..]),
                dados(&juntas),
            ],
        )
        .await;
        fim.unwrap();
        let msgs: Vec<_> = listas
            .iter()
            .map(|l| l[0].status_msg.as_deref().unwrap())
            .collect();
        assert_eq!(msgs, ["Não", "b", "c"]);
        assert_eq!(creditos, [corte, partida.len() - corte, juntas.len()]);
    }

    #[tokio::test]
    async fn missed_troca_a_foto() {
        let avisos = [
            missed(
                20,
                &[registro("t1", "cto-loja"), registro("t2", "dev-loja")],
            ),
            evento(15, "removed", json!({})),
            evento(21, "removed", json!({})),
        ];
        let linhas: String = avisos.iter().map(|a| format!("{a}\n")).collect();
        let (fim, listas, _) = passar(foto(10, &[]), vec![dados(linhas.as_bytes())]).await;
        fim.unwrap();
        // O evento 15 é mais velho que a foto e não emite nada.
        assert_eq!(listas.len(), 2);
        assert_eq!(nomes(&listas[0]), ["cto-loja", "dev-loja"]);
        assert_eq!(nomes(&listas[1]), ["dev-loja"]);
    }

    #[tokio::test]
    async fn close_e_lixo() {
        let close = Quadro {
            canal: 5,
            tipo: Tipo::Close,
            dados: Vec::new(),
        };
        let depois = format!("{}\n", missed(20, &[]));
        let (fim, listas, _) = passar(foto(10, &[]), vec![close, dados(depois.as_bytes())]).await;
        assert!(fim.is_ok() && listas.is_empty());
        let (fim, _, _) = passar(foto(10, &[]), vec![dados(b"lixo\n")]).await;
        assert!(matches!(fim, Err(ErroHc::Protocolo(_))), "{fim:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn silencio_por_45_s() {
        let (tx, rx) = mpsc::channel(10);
        let inicio = Instant::now();
        let envio = async {
            let vivo = b"{\"jsonrpc\":\"2.0\",\"method\":\"heartbeat\",\"params\":{\"seq\":10}}\n";
            let linha = format!("{}\n", evento(11, "title", json!({"title": "x"})));
            // Um evento vale tanto quanto um heartbeat: o hc só manda o heartbeat com a fila vazia.
            for quadro in [dados(linha.as_bytes()), dados(vivo)] {
                tokio::time::sleep(Duration::from_secs(40)).await;
                tx.send(quadro).await.unwrap();
            }
        };
        let terminais = Terminais::da_foto(&foto(10, &[]));
        let leitura = ler_canal(terminais, rx, |_| ready(Ok(())), &|_| {});
        let (fim, ()) = tokio::join!(leitura, envio);
        assert!(matches!(fim, Err(ErroHc::Fechada)), "{fim:?}");
        assert_eq!(inicio.elapsed().as_secs(), 40 + 40 + 45);
    }

    #[tokio::test(start_paused = true)]
    async fn tenta_a_cada_5_s() {
        let inicio = Instant::now();
        let vezes = RefCell::new(Vec::new());
        let erros = RefCell::new(Vec::new());
        let fabrica = |pedida| {
            vezes
                .borrow_mut()
                .push((inicio.elapsed().as_secs(), pedida));
            async { Err(ErroHc::NaoEncontrado) }
        };
        let emitir = |n| erros.borrow_mut().push(n);
        let de_novo = Notify::new();
        let pedir = async {
            sleep(Duration::from_secs(7)).await;
            de_novo.notify_one();
            sleep(Duration::from_secs(6)).await;
        };
        tokio::select! {
            _ = vigiar(fabrica, &de_novo, emitir) => {}
            _ = pedir => {}
        }
        // Ao abrir, o Dux liga o core; depois, só a pessoa.
        let esperado = [(0, true), (5, false), (7, true), (12, false)];
        assert_eq!(*vezes.borrow(), esperado);
        let Novidade::Conexao(c) = &erros.borrow()[0] else {
            panic!("esperava o estado da conexão");
        };
        let json = serde_json::to_value(c).unwrap();
        assert_eq!((&json["ok"], &json["falta"]), (&json!(false), &json!(true)));
        assert!(
            json["erro"]
                .as_str()
                .unwrap()
                .contains("não foi encontrado")
        );
    }

    /// Roda `vigiar` contra o hc falso até `parar` dizer que já viu o bastante.
    async fn com_falso(
        roteiro: Value,
        parar: impl Fn(&[Novidade]) -> bool,
    ) -> (Vec<Novidade>, usize) {
        let roteiro = roteiro.to_string();
        let conexoes = Cell::new(0);
        let fabrica = |pedida: bool| {
            let primeira = conexoes.get() == 0;
            assert_eq!(pedida, primeira, "um pedido velho ligaria o core");
            conexoes.set(conexoes.get() + 1);
            let roteiro = roteiro.clone();
            async move { conectar(OsStr::new("python"), &[FALSO, &roteiro], PRAZO).await }
        };
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut vistas = Vec::new();
        let coleta = async {
            while !parar(&vistas) {
                vistas.push(rx.recv().await.unwrap());
            }
        };
        let emitir = move |n| tx.send(n).unwrap();
        // Pedido com a conexão de pé, ou quase: não vale para a próxima queda.
        let de_novo = Notify::new();
        de_novo.notify_one();
        timeout(PRAZO, async {
            tokio::select! {
                _ = vigiar(fabrica, &de_novo, emitir) => {}
                _ = coleta => {}
            }
        })
        .await
        .expect("não chegou ao fim");
        (vistas, conexoes.get())
    }

    fn resumo(vistas: &[Novidade]) -> Vec<String> {
        vistas
            .iter()
            .map(|n| match n {
                Novidade::Conexao(c) => format!("ok={}", c.ok),
                Novidade::Terminais(l) => nomes(l).join(","),
            })
            .collect()
    }

    #[tokio::test]
    async fn reconecta_quando_cai() {
        let resposta = foto(10, &[registro("t1", "cto-loja")]);
        let roteiro = json!({
            "respostas": {"events.subscribe": {"result": resposta}},
            "fim_apos": "events.subscribe",
        });
        let (vistas, conexoes) = com_falso(roteiro, |v| v.len() == 5).await;
        assert_eq!(
            resumo(&vistas),
            ["ok=true", "cto-loja", "ok=false", "ok=true", "cto-loja"]
        );
        assert_eq!(conexoes, 2);
    }

    /// O hc abriu, mas a assinatura falhou: o clique ainda não foi atendido.
    #[tokio::test]
    async fn clique_vale_se_a_assinatura_falha() {
        let erro = json!({"code": -32000, "message": "ocupado", "data": {"kind": "busy"}});
        let roteiro = json!({"respostas": {"events.subscribe": {"error": erro}}}).to_string();
        let (tx, mut pedidas) = mpsc::unbounded_channel();
        let fabrica = |pedida: bool| {
            tx.send(pedida).unwrap();
            let roteiro = roteiro.clone();
            async move { conectar(OsStr::new("python"), &[FALSO, &roteiro], PRAZO).await }
        };
        let de_novo = Notify::new();
        de_novo.notify_one();
        let duas = async { [pedidas.recv().await, pedidas.recv().await] };
        let vistas = timeout(PRAZO, async {
            tokio::select! {
                _ = vigiar(fabrica, &de_novo, |_| {}) => panic!("parou"),
                vistas = duas => vistas,
            }
        });
        assert_eq!(vistas.await.unwrap(), [Some(true), Some(true)]);
    }

    /// O hc que falhou ou ficou em silêncio não fica aberto ao lado do seguinte.
    #[tokio::test]
    async fn derruba_o_hc_que_falhou() {
        let erro = json!({"code": -32000, "message": "ocupado", "data": {"kind": "busy"}});
        let roteiro = json!({"respostas": {"events.subscribe": {"error": erro}}}).to_string();
        let hc = conectar(OsStr::new("python"), &[FALSO, &roteiro], PRAZO).await;
        let hc = hc.unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let emitir = |_| tx.send(*hc.fechada().borrow()).unwrap();
        let de_novo = Notify::new();
        let fechada = timeout(PRAZO, async {
            tokio::select! {
                _ = vigiar(|_| ready(Ok(hc.clone())), &de_novo, emitir) => panic!("parou"),
                fechada = rx.recv() => fechada,
            }
        });
        assert_eq!(fechada.await.unwrap(), Some(true));
    }

    #[tokio::test]
    async fn canal_fechado_assina_de_novo() {
        let resposta = foto(10, &[registro("t1", "cto-loja")]);
        let roteiro = json!({
            "respostas": {"events.subscribe": {"result": resposta}},
            "antes": [[5, 2, ""]],
        });
        let (vistas, conexoes) = com_falso(roteiro, |v| v.len() == 4).await;
        assert_eq!(
            resumo(&vistas),
            ["ok=true", "cto-loja", "ok=true", "cto-loja"]
        );
        assert_eq!(conexoes, 1);
    }

    #[tokio::test]
    async fn devolve_o_credito() {
        let linha = format!("{}\n", evento(11, "created", registro("t1", "cto-loja")));
        let depois = format!("{}\n", evento(12, "removed", json!({})));
        let roteiro = json!({
            "respostas": {"events.subscribe": {"result": foto(10, &[])}},
            "antes": [[5, 0, linha[..20]], [5, 0, linha[20..]]],
            "credito": [5, linha.len(), depois],
        });
        // O `removed` só vem se o crédito somar exatamente os bytes lidos.
        let (vistas, _) = com_falso(roteiro, |v| v.len() == 4).await;
        assert_eq!(resumo(&vistas), ["ok=true", "", "cto-loja", ""]);
    }
}
