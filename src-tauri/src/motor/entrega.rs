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
const RESPIRO: Duration = Duration::from_secs(3);
/// O app desiste de um recado em 90 s e de uma tecla em 20: a resposta chega antes.
const LIMITE_DO_RECADO: Duration = Duration::from_secs(85);
const LIMITE_DA_TECLA: Duration = Duration::from_secs(15);
/// Quanto um recado espera um agente que ainda não avisou nada: pode haver uma pergunta na tela.
const PRIMEIRO_AVISO: Duration = Duration::from_secs(60);

#[derive(Deserialize, Clone)]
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
    /// O agente não tinha avisado nada quando este recado chegou.
    #[serde(skip)]
    abrindo: bool,
    /// Para os testes, no lugar de `RASCUNHO`, de `PAUSA` e de `PRIMEIRO_AVISO`.
    #[cfg(debug_assertions)]
    #[serde(default)]
    rascunho_ms: Option<u64>,
    #[cfg(debug_assertions)]
    #[serde(default)]
    pausa_ms: Option<u64>,
    #[cfg(debug_assertions)]
    #[serde(default)]
    aviso_ms: Option<u64>,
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

    fn primeiro_aviso(&self) -> Duration {
        #[cfg(debug_assertions)]
        if let Some(ms) = self.aviso_ms {
            return Duration::from_millis(ms);
        }
        PRIMEIRO_AVISO
    }

    /// O mesmo recado, mandado de novo: a marca de quem manda e os espaços nas pontas podem mudar.
    fn chave(&self) -> String {
        limpar(&self.texto).trim().to_owned()
    }

    /// O que o agente vai ler. Nada se não sobrou texto.
    fn montar(&self) -> Option<String> {
        let texto = limpar(&self.texto);
        if texto.trim().is_empty() {
            return None;
        }
        let Some(de) = &self.de else {
            // Uma barra no fim faria do Enter uma quebra de linha.
            let barra = if texto.ends_with('\\') { " " } else { "" };
            return Some(texto + barra);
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
    /// Há, ou pode haver, algo sem Enter: um texto, uma linha do histórico ou um menu.
    rascunho: bool,
    /// A última tecla foi texto. Só então um Enter no lugar da pessoa envia o que ela escreveu.
    texto: bool,
    /// O texto acaba numa barra, que faz do Enter uma quebra de linha.
    barra: bool,
    /// Quantas letras há, se cada uma foi vista entrar.
    letras: Option<usize>,
    /// A última tecla da pessoa, e se foi para responder a uma pergunta: essa não deixa texto na caixa.
    pub tecla: Option<Instant>,
    na_pergunta: bool,
    enter: Option<Enter>,
    /// A pessoa cola um texto, e um Enter dentro dele é só uma quebra de linha.
    colando: bool,
    /// Uma tecla que chega em várias letras, e pode vir cortada.
    aberta: String,
    /// O recado que ficou na caixa sem o Enter.
    sobra: Option<String>,
}

/// O último Enter, e o turno de então.
#[derive(Clone, Copy)]
struct Enter {
    hora: Instant,
    turno: u64,
    da_pessoa: bool,
}

impl Caixa {
    fn digitou(&mut self, texto: &str, hora: Instant, turno: u64, na_pergunta: bool) {
        self.tecla = Some(hora);
        self.na_pergunta = na_pergunta;
        if na_pergunta {
            return;
        }
        if !self.rascunho && self.enter.is_none_or(|e| turno > e.turno) {
            self.letras = Some(0);
        }
        let enter = Enter {
            hora,
            turno,
            da_pessoa: true,
        };
        for c in texto.chars() {
            if c == '\x1b' {
                if !self.aberta.is_empty() {
                    self.outra();
                }
                self.aberta = c.into();
            } else if self.aberta.is_empty() {
                self.letra(c, enter);
            } else if self.aberta.len() > 1 && c.is_control() {
                // A sequência não era uma.
                self.aberta.clear();
                self.talvez_menu();
                self.letra(c, enter);
            } else {
                self.aberta.push(c);
                let acabou = match self.aberta.as_bytes() {
                    [_, b'[' | b'O'] => false,
                    [_, b'[', .., fim] => (b'@'..=b'~').contains(fim),
                    _ => true,
                };
                if acabou {
                    let tecla = std::mem::take(&mut self.aberta);
                    self.sequencia(&tecla);
                }
            }
        }
        // Sozinho no fim, é a tecla Esc. O Alt+Enter chega junto.
        if self.aberta == "\x1b" {
            self.aberta.clear();
            self.outra();
        }
    }

    fn letra(&mut self, c: char, enter: Enter) {
        match c {
            _ if self.colando => self.escreveu(c),
            '\r' if self.barra => self.escreveu('\n'),
            '\r' => self.enviou(enter),
            // Ctrl+C.
            '\x03' => self.esvaziou(),
            '\x7f' => {
                let sobram = self.letras.map(|n| n.saturating_sub(1));
                self.outra();
                self.letras = sobram;
                if sobram == Some(0) {
                    self.esvaziou();
                }
            }
            // Ctrl com A, B, D, E, F, H, K, L, O, T, U e W: só andam, apagam ou mudam o que se vê.
            '\x01'
            | '\x02'
            | '\x04'..='\x06'
            | '\x08'
            | '\x0b'
            | '\x0c'
            | '\x0f'
            | '\x14'
            | '\x15'
            | '\x17' => self.outra(),
            c if c.is_control() && c != '\n' => self.talvez_menu(),
            c => self.escreveu(c),
        }
    }

    fn sequencia(&mut self, tecla: &str) {
        match tecla {
            "\x1b[201~" => self.colando = false,
            _ if self.colando => self.escreveu(' '),
            "\x1b[200~" => {
                self.escreveu(' ');
                self.colando = true;
            }
            "\x1b\r" => self.escreveu('\n'),
            // A janela ganhou ou perdeu o foco, e o mouse.
            "\x1b[I" | "\x1b[O" => {}
            t if t.starts_with("\x1b[<") => {}
            // Shift+Tab, Delete, e o Alt que anda ou apaga por palavra.
            "\x1b[Z" | "\x1b[3~" | "\x1bb" | "\x1bf" | "\x1bd" | "\x1b\x7f" => self.outra(),
            // Direita, esquerda, End e Home.
            t if t.len() > 2 && t.ends_with(['C', 'D', 'F', 'H']) => self.outra(),
            _ => self.talvez_menu(),
        }
    }

    fn escreveu(&mut self, c: char) {
        self.rascunho = true;
        self.texto = true;
        self.barra = c == '\\';
        self.letras = self.letras.map(|n| n + 1);
        self.sobra = None;
    }

    /// Uma tecla que não deixa texto. O cursor pode ter andado.
    fn outra(&mut self) {
        self.texto = false;
        self.barra = false;
        self.letras = None;
        self.sobra = None;
    }

    /// Cima, baixo, Tab e o que não se conhece podem trazer um texto ou andar num menu.
    fn talvez_menu(&mut self) {
        self.outra();
        self.rascunho = true;
    }

    fn esvaziou(&mut self) {
        self.outra();
        self.rascunho = false;
        self.letras = Some(0);
    }

    fn enviou(&mut self, enter: Enter) {
        self.outra();
        self.rascunho = false;
        self.enter = Some(enter);
    }

    /// Um Enter do motor aqui poderia aprovar a opção de um menu, ou não enviar nada.
    fn presa(&self) -> bool {
        self.rascunho && (!self.texto || self.barra || self.colando)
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
        // `ultimo`, e não o estado: o OpenCode o limpa antes de cada aviso.
        if self.ultimo.is_some() && r.se.is_some() && r.se != self.ficha.status {
            let motivo = "O agente mudou de estado. Nada foi digitado.";
            return Some(erro("status_mismatch", motivo));
        }
        None
    }

    /// O recado espera o agente dizer que ficou pronto. Quem já abre trabalhando recebe como sempre.
    fn espera_abrir(&self, r: &Recado) -> bool {
        r.pronto_ms.is_some() || r.abrindo && self.ficha.status.as_deref() != Some("working")
    }

    /// A partir de quando dá para digitar este recado. Nada: o agente ainda não está pronto.
    fn livre(&self, r: &Recado) -> Option<Instant> {
        let c = &self.caixa;
        let mut livre = self.desde;
        if self.espera_abrir(r) {
            livre = self.pronta(None).filter(|_| self.pronto())?;
        }
        // Um Enter que não abriu turno.
        let parado = c
            .enter
            .filter(|e| !self.turno_aberto && self.ficha.turn <= e.turno);
        if let Some(tecla) = c.tecla {
            // O Enter da pessoa pode só ter completado um nome ou aberto um menu: a caixa ainda é dela.
            if c.rascunho && !self.sobrou(r) || parado.is_some_and(|e| e.da_pessoa) {
                livre = livre.max(tecla + r.rascunho());
            } else if c.na_pergunta {
                livre = livre.max(tecla + SEM_TECLA);
            }
        }
        if let Some(e) = c.enter {
            let espera = if parado.is_some() {
                RESPIRO
            } else if e.da_pessoa {
                // Com o agente trabalhando não se vê se este Enter enviou, e ela pode ainda estar no meio do texto.
                SEM_TECLA
            } else {
                PAUSA
            };
            livre = livre.max(e.hora + espera);
        }
        Some(livre)
    }

    fn enter_do_motor(&mut self) {
        self.caixa.enviou(Enter {
            hora: Instant::now(),
            turno: self.ficha.turn,
            da_pessoa: false,
        });
    }

    /// Este recado já está na caixa, e só falta o Enter.
    fn sobrou(&self, r: &Recado) -> bool {
        self.caixa.sobra.as_ref() == Some(&r.chave())
    }

    /// O prazo acabou sem nada digitado.
    fn desistir(&self, r: &Recado) -> Value {
        if r.pronto_ms.is_some() && self.pergunta().is_some() {
            return erro(
                "blocked",
                "O agente está esperando a resposta de uma pergunta.",
            );
        }
        if self.espera_abrir(r) && !self.pronto() {
            let motivo = format!(
                "O agente não avisou que ficou pronto, e pode haver uma pergunta na tela. Nada foi digitado. Confira \
                 com hc read {}.",
                self.ficha.address
            );
            return erro("not_ready", &motivo);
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
            let abrindo = agora.ultimo.is_none();
            let caixa = &mut agora.caixa;
            caixa.digitou(texto, Instant::now(), turno, na_pergunta);
            // Antes do primeiro aviso, o Enter respondeu ao que o agente pergunta ao abrir, e não ficou texto na caixa.
            if let Some(e) = caixa.enter.as_mut().filter(|_| abrindo) {
                e.da_pessoa = false;
            }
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
        let mut r = r.clone();
        let vez = {
            let mut agora = self.agora.lock().unwrap();
            r.abrindo = agora.ultimo.is_none();
            agora.senha += 1;
            let senha = agora.senha;
            agora.fila.push_back(senha);
            senha
        };
        let resposta = self.na_vez(vez, &r, &texto, quem);
        self.agora.lock().unwrap().fila.retain(|v| *v != vez);
        self.mudou.notify_all();
        resposta
    }

    fn na_vez(&self, vez: u64, r: &Recado, texto: &str, quem: &File) -> Value {
        let prazo = match r.pronto_ms {
            Some(ms) => Duration::from_millis(ms.min(MAIOR_PRAZO_MS)),
            None if r.abrindo => r.primeiro_aviso(),
            None => LIMITE_DO_RECADO,
        };
        let limite = Instant::now() + prazo;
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
                if agora.caixa.presa() {
                    let motivo = "Há um menu ou um texto aberto neste terminal. Nada foi digitado.";
                    return erro("blocked", motivo);
                }
            }
            let _vez = self.escrita.lock().unwrap();
            // Tudo de novo, já com a vez de escrever: a pessoa pode ter digitado, e o agente, perguntado. A trava do
            // estado não fica na mão durante a escrita, porque quem lê a saída passa por ela.
            let ligado = Canal::ligado(quem);
            let marcas = {
                let mut agora = self.agora.lock().unwrap();
                let livre = agora.livre(r).is_some_and(|l| l <= Instant::now());
                if !livre || agora.recusar(r).is_some() || agora.caixa.presa() || !ligado {
                    continue;
                }
                if agora.sobrou(r) {
                    drop(agora);
                    return self.enviar(r);
                }
                if agora.caixa.rascunho {
                    // Esquecido há um minuto. Vai sozinho, para não virar uma mensagem só com o recado.
                    agora.enter_do_motor();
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
            return self.enviar(r);
        }
    }

    /// O Enter de um recado já na caixa. Com a `escrita` na mão.
    fn enviar(&self, r: &Recado) -> Value {
        let (turno, estado) = {
            let mut agora = self.agora.lock().unwrap();
            if agora.saiu {
                return terminou();
            }
            if agora.pergunta().is_some() {
                // O texto ficou na caixa: o próximo recado não pode se juntar a ele.
                agora.caixa.talvez_menu();
                agora.caixa.texto = true;
                agora.caixa.sobra = Some(r.chave());
                agora.caixa.tecla = Some(Instant::now());
                let motivo = "O agente fez uma pergunta no meio da entrega. O texto pode ter ficado na tela, sem ser \
                              enviado. Confira antes de mandar de novo.";
                return erro("uncertain", motivo);
            }
            agora.enter_do_motor();
            (agora.ficha.turn, agora.ficha.status.clone())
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
        let vazia = (false, false);
        let texto = (true, false);
        // Há algo na caixa, e um Enter do motor poderia responder a um menu.
        let presa = (true, true);
        let mut erradas = Vec::new();
        for (teclas, esperada) in [
            (&["olá"][..], texto),
            (&["olá\r"], vazia),
            (&["olá", "\r"], vazia),
            (&["um\rdois"], texto),
            // A marca pode chegar cortada, e o Enter dentro dela é só uma linha.
            (&["\x1b[20", "0~um\r", "dois\r"], presa),
            (&["\x1b[200~um\rdois\x1b[2", "01~"], texto),
            (&["\x1b[200~um\rdois\x1b[2", "01~", "\r"], vazia),
            // Alt+Enter chega junto; Esc e depois Enter, não.
            (&["um\x1b\r"], texto),
            (&["um\x1b", "\r"], vazia),
            // Com a barra, o Enter é só uma linha.
            (&["um\\"], presa),
            (&["um\\", "\r"], texto),
            (&["um\\\r", "\r"], vazia),
            // Teclas que não deixam texto.
            (&["\x1b"], vazia),
            (&["\x1b[Z", "\x1b[C", "\x1bOD", "\x1b[1;5C"], vazia),
            (&["\x1b[I", "\x1b[<0;10;5M", "\x1b[<0;10;5m"], vazia),
            (&["olá", "\x1b[O"], texto),
            (&["olá", "\x1b"], presa),
            (&["olá", "\x1b[D"], presa),
            (&["olá", "\x03"], vazia),
            // O histórico, ou um menu que o agente não avisou.
            (&["\x1b[A"], presa),
            (&["\x1bOB"], presa),
            (&["\t"], presa),
            (&["\x1b[B", "\x1b[C"], presa),
            (&["\x1b[B", "x"], texto),
            (&["\x1b[B", "\r"], vazia),
            (&["\x1b[B", "\x03"], vazia),
            // O texto que veio do histórico continua lá.
            (&["\x1b[A", "\x1b"], presa),
            // Só se sabe que esvaziou quando se viu cada letra entrar.
            (&["ab", "\x7f"], presa),
            (&["ab", "\x7f", "\x7f"], vazia),
            (&["ab", "\x1b[D", "\x7f", "\x7f"], presa),
            (&["@a\r", "b", "\x7f"], presa),
        ] {
            let mut c = Caixa::default();
            for t in teclas {
                c.digitou(t, Instant::now(), 0, false);
            }
            if (c.rascunho, c.presa()) != esperada {
                erradas.push((teclas, c.rascunho, c.presa()));
            }
        }
        assert!(erradas.is_empty(), "{erradas:#?}");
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
