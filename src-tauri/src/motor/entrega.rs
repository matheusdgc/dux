//! Entregar texto ao agente: um recado por vez, inteiro, sem se misturar com o que a pessoa escreve e sem responder a
//! uma pergunta por engano.

use super::*;

/// Entre o texto e o Enter, e entre um Enter e o texto seguinte: há agente que só reconhece um Enter que chega sozinho.
const PAUSA: Duration = Duration::from_millis(150);
/// Quanto um rascunho parado segura um recado.
const RASCUNHO: Duration = Duration::from_secs(60);
/// Quanto a pessoa fica sem digitar antes de alguém responder no lugar dela.
pub const SEM_TECLA: Duration = Duration::from_secs(3);
/// Quanto o agente tem para abrir o turno do último Enter. Sem isto, o turno de um recado seria contado como do outro.
const RESPIRO: Duration = Duration::from_secs(1);
/// O app desiste de um recado em 90 s e de uma tecla em 20: a resposta chega antes.
const LIMITE_DO_RECADO: Duration = Duration::from_secs(85);
const LIMITE_DA_TECLA: Duration = Duration::from_secs(15);

#[derive(Deserialize)]
pub struct Recado {
    texto: String,
    /// Quem manda, se é um agente: o endereço e o nome do terminal dele.
    #[serde(default)]
    de: Option<String>,
    /// Só entrega se o agente estiver neste estado.
    #[serde(default)]
    se: Option<String>,
    /// A primeira mensagem de um agente que ainda abre: espera até isto ele ficar pronto, também se há uma pergunta.
    #[serde(default)]
    pronto_ms: Option<u64>,
    /// Para os testes, no lugar de `RASCUNHO` e de `PAUSA`.
    #[cfg(debug_assertions)]
    #[serde(default)]
    rascunho_ms: Option<u64>,
    #[cfg(debug_assertions)]
    #[serde(default)]
    pausa_ms: Option<u64>,
}

#[derive(Deserialize, Default, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Quem {
    #[default]
    Pessoa,
    /// O próprio leitor de terminal, que responde ao agente: foco, cor, posição do cursor.
    Xterm,
}

impl Recado {
    fn rascunho(&self) -> Duration {
        #[cfg(debug_assertions)]
        if let Some(ms) = self.rascunho_ms {
            return Duration::from_millis(ms);
        }
        RASCUNHO
    }

    fn pausa(&self) -> Duration {
        #[cfg(debug_assertions)]
        if let Some(ms) = self.pausa_ms {
            return Duration::from_millis(ms);
        }
        PAUSA
    }

    /// O que o agente vai ler. Nada se não sobrou texto.
    fn montar(&self) -> Option<String> {
        let texto = limpar(&self.texto);
        if texto.trim().is_empty() {
            return None;
        }
        let Some(de) = &self.de else {
            return Some(texto);
        };
        let serve = |c: &char| c.is_ascii_alphanumeric() || " -_".contains(*c);
        let de: String = de.chars().filter(serve).collect();
        Some(format!("<hc from=\"{de}\">{texto}</hc>"))
    }
}

/// Só texto. Um ESC fecharia a colagem, e outra letra de controle seria uma tecla. A quebra de linha vai como `\n`, que
/// nenhum agente confunde com o Enter. A marca de quem mandou só vale se foi o motor que a pôs.
fn limpar(texto: &str) -> String {
    let texto = texto.replace("\r\n", "\n").replace('\r', "\n");
    let so_texto = |c: &char| !c.is_control() || matches!(c, '\n' | '\t');
    let texto: String = texto.chars().filter(so_texto).collect();
    let mut partes = texto.split('<');
    let mut r = partes.next().unwrap_or_default().to_owned();
    for parte in partes {
        let nome = parte.strip_prefix('/').unwrap_or(parte).as_bytes();
        let marca = nome.get(..2).is_some_and(|n| n.eq_ignore_ascii_case(b"hc"))
            && !nome.get(2).is_some_and(|b| b.is_ascii_alphanumeric());
        r += if marca { "&lt;" } else { "<" };
        r += parte;
    }
    r
}

/// Se o agente pediu as marcas de colagem (`ESC[?2004h`), lido no meio da saída dele.
#[derive(Default)]
pub struct Colagem {
    aberta: Vec<u8>,
    pub ligada: bool,
}

impl Colagem {
    /// O pedaço pode começar e acabar em qualquer ponto.
    pub fn ler(&mut self, bytes: &[u8]) {
        for &b in bytes {
            match b {
                0x1b => self.aberta = vec![b],
                _ if self.aberta.is_empty() => {}
                b'[' | b'?' | b';' | b'0'..=b'9' if self.aberta.len() < 64 => self.aberta.push(b),
                _ => {
                    let modos = self.aberta.strip_prefix(b"\x1b[?").unwrap_or_default();
                    if b"hl".contains(&b) && modos.split(|b| *b == b';').any(|m| m == b"2004") {
                        self.ligada = b == b'h';
                    }
                    self.aberta.clear();
                }
            }
        }
    }
}

/// O que se sabe da caixa de texto do agente pelas teclas que passaram por aqui.
#[derive(Default)]
pub struct Caixa {
    /// Há texto sem Enter.
    rascunho: bool,
    /// A última tecla da pessoa, e se foi para responder a uma pergunta: essa não deixa texto na caixa.
    pub tecla: Option<Instant>,
    na_pergunta: bool,
    /// O último Enter, de quem for, e o turno de então.
    enter: Option<(Instant, u64)>,
    /// A pessoa cola um texto, e um Enter dentro dele é só uma quebra de linha.
    colando: bool,
    /// As últimas letras: as marcas de colagem podem vir cortadas.
    fim: String,
}

impl Caixa {
    fn digitou(&mut self, texto: &str, hora: Instant, turno: u64, na_pergunta: bool) {
        self.tecla = Some(hora);
        self.na_pergunta = na_pergunta;
        if na_pergunta {
            return;
        }
        for c in texto.chars() {
            // Depois de um ESC ou de uma barra, os agentes leem o Enter como quebra de linha.
            if c == '\r' && !self.colando && !self.fim.ends_with(['\x1b', '\\']) {
                self.enviou(hora, turno);
            } else {
                self.rascunho = true;
            }
            self.fim.push(c);
            if self.fim.ends_with("\x1b[200~") {
                self.colando = true;
            } else if self.fim.ends_with("\x1b[201~") {
                self.colando = false;
            }
            if self.fim.chars().count() > 6 {
                self.fim.remove(0);
            }
        }
    }

    fn enviou(&mut self, hora: Instant, turno: u64) {
        self.rascunho = false;
        self.enter = Some((hora, turno));
    }
}

fn terminou() -> Value {
    erro("finished", "Este agente já terminou.")
}

impl Agora {
    /// Os pedidos na tela, do agente ou de um ajudante dele: o que se digitasse agora poderia respondê-los.
    fn pergunta(&self) -> Option<(Option<u64>, Vec<Aviso>)> {
        let blocked = |a: &&Aviso| a.estado == "blocked";
        let ajudantes: Vec<_> = self.ajudantes.iter().filter(blocked).cloned().collect();
        let dele = self.ficha.status.as_deref() == Some("blocked");
        (dele || !ajudantes.is_empty())
            .then_some((self.ficha.status_ms.filter(|_| dele), ajudantes))
    }

    fn pronto(&self) -> bool {
        matches!(self.ficha.status.as_deref(), Some("idle" | "done")) && self.pergunta().is_none()
    }

    /// Por que este recado não entra, nem esperando.
    fn recusar(&self, r: &Recado) -> Option<Value> {
        if self.saiu {
            return Some(terminou());
        }
        if r.pronto_ms.is_some() {
            return None;
        }
        if self.pergunta().is_some() {
            let motivo = "O agente está esperando a resposta de uma pergunta. Nada foi digitado.";
            return Some(erro("blocked", motivo));
        }
        if r.se.is_some() && r.se != self.ficha.status {
            let motivo = "O agente mudou de estado. Nada foi digitado.";
            return Some(erro("status_mismatch", motivo));
        }
        None
    }

    /// A partir de quando dá para digitar este recado. Nada: o agente ainda não está pronto.
    fn livre(&self, r: &Recado) -> Option<Instant> {
        let c = &self.caixa;
        let mut livre = self.desde;
        if r.pronto_ms.is_some() {
            livre = self.pronta(None).filter(|_| self.pronto())?;
        }
        if let Some(tecla) = c.tecla {
            if c.rascunho {
                livre = livre.max(tecla + r.rascunho());
            } else if c.na_pergunta {
                livre = livre.max(tecla + SEM_TECLA);
            }
        }
        if let Some((enter, turno)) = c.enter {
            // Quem não diz o estado não tem turno para esperar.
            let abriu = self.turno_aberto || self.ficha.turn > turno || self.ficha.status.is_none();
            livre = livre.max(enter + if abriu { PAUSA } else { RESPIRO });
        }
        Some(livre)
    }

    /// O prazo acabou sem nada digitado.
    fn desistir(&self, r: &Recado) -> Value {
        if r.pronto_ms.is_some() && self.pergunta().is_some() {
            return erro(
                "blocked",
                "O agente está esperando a resposta de uma pergunta.",
            );
        }
        if r.pronto_ms.is_some() && !self.pronto() {
            return erro("not_ready", "O agente não avisou que ficou pronto.");
        }
        let motivo = "Alguém está digitando neste terminal. Nada foi entregue. Tente de novo.";
        erro("cancelled", motivo)
    }
}

impl Terminal {
    pub fn digitar(&self, texto: &str, quem: Quem) -> Value {
        // Espera um recado que já começou: a tecla cairia no meio dele.
        let _vez = self.escrita.lock().unwrap();
        if quem == Quem::Pessoa && !texto.is_empty() {
            let mut agora = self.agora.lock().unwrap();
            let (turno, na_pergunta) = (agora.ficha.turn, agora.pergunta().is_some());
            let caixa = &mut agora.caixa;
            caixa.digitou(texto, Instant::now(), turno, na_pergunta);
        }
        let deu = self.console.escrever(texto.as_bytes());
        // O Enter dela pode soltar um recado.
        self.mudou.notify_all();
        deu.map_or_else(|_| terminou(), |()| json!({}))
    }

    /// Um por vez, na ordem de chegada. O erro diz se algo foi digitado: só depois de `uncertain` pode ter sido.
    pub fn entregar(&self, r: &Recado, quem: &File) -> Value {
        let Some(texto) = r.montar() else {
            return erro("invalid_params", "Falta o texto da mensagem.");
        };
        let vez = {
            let mut agora = self.agora.lock().unwrap();
            agora.senha += 1;
            let senha = agora.senha;
            agora.fila.push_back(senha);
            senha
        };
        let resposta = self.na_vez(vez, r, &texto, quem);
        self.agora.lock().unwrap().fila.retain(|v| *v != vez);
        self.mudou.notify_all();
        resposta
    }

    fn na_vez(&self, vez: u64, r: &Recado, texto: &str, quem: &File) -> Value {
        let prazo = r.pronto_ms.map(|ms| ms.min(MAIOR_PRAZO_MS));
        let limite = Instant::now() + prazo.map_or(LIMITE_DO_RECADO, Duration::from_millis);
        loop {
            // Quem mandou foi embora, e vai achar que nada chegou.
            if !Canal::ligado(quem) {
                return erro("cancelled", "Quem mandou desistiu.");
            }
            {
                let agora = self.agora.lock().unwrap();
                if let Some(e) = agora.recusar(r) {
                    return e;
                }
                let hora = Instant::now();
                let minha = agora.fila.front() == Some(&vez);
                let livre = agora.livre(r).filter(|_| minha);
                if livre.is_none_or(|l| l > hora) {
                    if limite <= hora {
                        return agora.desistir(r);
                    }
                    let acorda = livre.unwrap_or(limite).min(limite).min(hora + RONDA);
                    drop(self.mudou.wait_timeout(agora, acorda - hora).unwrap());
                    continue;
                }
            }
            let _vez = self.escrita.lock().unwrap();
            // Tudo de novo, já com a vez de escrever: a pessoa pode ter digitado, e o agente, perguntado. A trava do
            // estado não fica na mão durante a escrita, porque quem lê a saída passa por ela.
            let ligado = Canal::ligado(quem);
            let marcas = {
                let mut agora = self.agora.lock().unwrap();
                let livre = agora.livre(r).is_some_and(|l| l <= Instant::now());
                if !livre || agora.recusar(r).is_some() || !ligado {
                    continue;
                }
                if agora.caixa.rascunho {
                    // Esquecido há um minuto. Vai sozinho, para não virar uma mensagem só com o recado.
                    let turno = agora.ficha.turn;
                    agora.caixa.enviou(Instant::now(), turno);
                    drop(agora);
                    let _ = self.console.escrever(b"\r");
                    continue;
                }
                agora.colagem
            };
            let colado = if marcas {
                format!("\x1b[200~{texto}\x1b[201~")
            } else {
                // Fora de uma colagem, um Tab completaria uma palavra.
                texto.replace('\t', "    ")
            };
            if self.console.escrever(colado.as_bytes()).is_err() {
                return terminou();
            }
            thread::sleep(r.pausa());
            return self.enviar();
        }
    }

    /// O Enter de um recado já na caixa. Com a `escrita` na mão.
    fn enviar(&self) -> Value {
        let (turno, estado) = {
            let mut agora = self.agora.lock().unwrap();
            if agora.saiu {
                return terminou();
            }
            if agora.pergunta().is_some() {
                // O texto ficou na caixa: o próximo recado não pode se juntar a ele.
                agora.caixa.rascunho = true;
                agora.caixa.tecla = Some(Instant::now());
                let motivo = "O agente fez uma pergunta no meio da entrega. O texto pode ter ficado na tela, sem ser \
                              enviado. Confira antes de mandar de novo.";
                return erro("uncertain", motivo);
            }
            let turno = agora.ficha.turn;
            agora.caixa.enviou(Instant::now(), turno);
            (turno, agora.ficha.status.clone())
        };
        match self.console.escrever(b"\r") {
            Ok(()) => json!({"sent": true, "status": estado, "turn": turno}),
            Err(_) => terminou(),
        }
    }

    /// Responde à pergunta que está na tela, e só a ela. `teclas` são letras ou números sozinhos.
    pub fn teclar(&self, teclas: &[String], quem: &File) -> Value {
        let uma = |t: &String| t.chars().count() == 1 && !t.chars().any(char::is_control);
        if teclas.is_empty() || !teclas.iter().all(uma) {
            return erro("invalid_params", "Só letras e números, um por tecla.");
        }
        let mudou = || {
            let motivo = "O agente não espera mais esta resposta. Nada foi digitado.";
            erro("cancelled", motivo)
        };
        let limite = Instant::now() + LIMITE_DA_TECLA;
        let (saiu, pergunta) = {
            let agora = self.agora.lock().unwrap();
            (agora.saiu, agora.pergunta())
        };
        let Some(pergunta) = pergunta else {
            return if saiu { terminou() } else { mudou() };
        };
        loop {
            if !Canal::ligado(quem) {
                return erro("cancelled", "Quem mandou desistiu.");
            }
            let vez = self.escrita.lock().unwrap();
            let mut agora = self.agora.lock().unwrap();
            if agora.saiu {
                return terminou();
            }
            if agora.pergunta().as_ref() != Some(&pergunta) {
                return mudou();
            }
            let hora = Instant::now();
            let livre = agora.caixa.tecla.map_or(hora, |t| t + SEM_TECLA);
            if livre <= hora {
                // Conta como tecla: a próxima resposta espera o agente dizer se já é outra pergunta.
                agora.caixa.digitou("", hora, 0, true);
                drop(agora);
                let deu = self.console.escrever(teclas.concat().as_bytes());
                return deu.map_or_else(|_| terminou(), |()| json!({}));
            }
            drop(vez);
            if limite <= hora {
                let motivo = "Alguém está digitando neste terminal. Nada foi digitado por aqui.";
                return erro("cancelled", motivo);
            }
            let acorda = livre.min(limite).min(hora + RONDA);
            drop(self.mudou.wait_timeout(agora, acorda - hora).unwrap());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enter_que_nao_envia() {
        for (teclas, rascunho) in [
            (&["olá"][..], true),
            (&["olá\r"], false),
            (&["olá", "\r"], false),
            (&["um\rdois"], true),
            // A marca pode chegar cortada, e o Enter dentro dela é só uma linha.
            (&["\x1b[20", "0~um\r", "dois\r"], true),
            (&["\x1b[200~um\rdois\x1b[2", "01~", "\r"], false),
            // Alt+Enter, e a barra antes do Enter.
            (&["um\x1b\r"], true),
            (&["um\\", "\r"], true),
            (&["um\\\r", "\r"], false),
        ] {
            let mut c = Caixa::default();
            for t in teclas {
                c.digitou(t, Instant::now(), 0, false);
            }
            assert_eq!(c.rascunho, rascunho, "{teclas:?}");
        }
        let mut c = Caixa::default();
        c.digitou("1", Instant::now(), 0, true);
        assert!(!c.rascunho, "respondeu a uma pergunta");
    }

    #[test]
    fn pede_as_marcas() {
        for (saida, ligada) in [
            (&["\x1b[?2004h"][..], true),
            (&["a\x1b[?20", "04hb"], true),
            (&["\x1b[?1;2004;25h"], true),
            (&["\x1b[?2004h\x1b[?2004l"], false),
            (&["\x1b[?12004h", "\x1b[2004h", "?2004h"], false),
            (&["\x1b[?2004h", "\x1b[?25l\x1b[0mtexto"], true),
        ] {
            let mut c = Colagem::default();
            for s in saida {
                c.ler(s.as_bytes());
            }
            assert_eq!(c.ligada, ligada, "{saida:?}");
        }
    }
}
