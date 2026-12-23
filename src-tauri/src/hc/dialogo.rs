//! O diálogo que um agente mostra no fim da tela: a pergunta e as opções numeradas.
//! Na dúvida, não é um diálogo: responder ao que não se entendeu pode aprovar outra coisa.

/// O marcador da opção escolhida: `❯` no Claude Code, `›` no Codex.
const MARCAS: [char; 2] = ['❯', '›'];

pub const OUTRA_PERGUNTA: &str = "A pergunta na tela não é mais esta. Confira no terminal.";

#[derive(Debug)]
pub struct Dialogo {
    /// As linhas acima das opções.
    acima: Vec<String>,
    /// Cada opção, com as linhas que continuam a dela: o resto do texto ou uma descrição.
    opcoes: Vec<Vec<String>>,
}

/// Uma linha como `❯ 1. Sim` ou `  2. Não`.
struct Opcao<'a> {
    marcada: bool,
    /// Onde o número começa: as opções de um diálogo ficam alinhadas.
    coluna: usize,
    numero: usize,
    texto: &'a str,
}

fn opcao(linha: &str) -> Option<Opcao<'_>> {
    let conteudo = linha.trim();
    let sem_marca = conteudo.strip_prefix(MARCAS);
    let resto = sem_marca.unwrap_or(conteudo).trim_start();
    let (numero, texto) = resto.split_once(". ")?;
    if !numero.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(Opcao {
        marcada: sem_marca.is_some(),
        coluna: linha.trim_end().chars().count() - resto.chars().count(),
        numero: numero.parse().ok()?,
        texto: texto.trim(),
    })
}

fn tem_letra(linha: &str) -> bool {
    linha.contains(char::is_alphanumeric)
}

/// O texto sem espaços, porque a linha pode quebrar em qualquer lugar, e sem as marcas de formatação.
/// O resto conta: um sinal separa "C++" de "C#".
pub(super) fn limpo(texto: &str) -> String {
    let conta = |c: &char| !c.is_whitespace() && !matches!(c, '*' | '_' | '`');
    texto.chars().filter(conta).collect()
}

/// A linha sem a barra do começo, se ela tem uma.
fn sem_barra(linha: &str) -> Option<&str> {
    linha.trim_start().strip_prefix('│')
}

/// Se a caixa do diálogo começa logo abaixo destas linhas: numa régua, ou no cabeçalho colado nela,
/// que é `Ask · Título` com uma pergunta e `Ask  Título   Título   Submit` com várias.
/// Com outro texto, ou sem o topo na tela, a pergunta pode depender do que a pessoa não viu.
fn topo_da_caixa(acima: &[String]) -> bool {
    let regua = |l: &str| !l.trim().is_empty() && l.trim().chars().all(|c| c == '─');
    let Some(ultima) = acima.iter().rposition(|l| !l.trim().is_empty()) else {
        return false;
    };
    let linha = acima[ultima].trim_start();
    let cabecalho = linha.starts_with("Ask  ") || linha.starts_with("Ask · ");
    regua(linha) || (cabecalho && ultima > 0 && regua(&acima[ultima - 1]))
}

/// Uma ajuda de tecla, como `Tab/Arrow keys to navigate`. Uma frase que cita uma tecla não é.
fn e_ajuda(trecho: &str) -> bool {
    const TECLAS: [&str; 14] = [
        "esc", "enter", "tab", "space", "shift", "ctrl", "alt", "cmd", "arrow", "keys", "↑", "↓",
        "←", "→",
    ];
    let Some((teclas, acao)) = trecho.split_once(" to ") else {
        return false;
    };
    let mut teclas = teclas.split(['/', '+', ' ']);
    let acao: Vec<&str> = acao.split(' ').collect();
    teclas.all(|t| TECLAS.contains(&t) || (t.len() == 1 && tem_letra(t)))
        && acao.len() <= 3
        && acao
            .iter()
            .all(|p| *p != "to" && p.chars().all(char::is_alphabetic))
}

/// As linhas que fecham um diálogo: só ajudas de tecla, num bloco, e uma delas é `Esc to cancel`.
fn e_rodape(linhas: &[&str]) -> bool {
    let fim = linhas.iter().rposition(|l| tem_letra(l));
    let linhas = &linhas[..fim.map_or(0, |f| f + 1)];
    // Num terminal estreito, a ajuda quebra em qualquer espaço.
    let texto = linhas.join(" ").to_lowercase();
    let texto = texto.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut ajudas = texto.split('·').map(str::trim);
    linhas.iter().all(|l| tem_letra(l))
        && ajudas.clone().all(e_ajuda)
        && ajudas.any(|a| a == "esc to cancel")
}

/// O diálogo no fim da tela. Depois das opções vem a ajuda das teclas, e mais nada: sem ela, ou com
/// outro texto embaixo, ele pode ser um que já foi respondido.
pub fn ler(tela: &str) -> Option<Dialogo> {
    let linhas: Vec<&str> = tela.lines().collect();
    // A caixa de texto do agente também começa com a marca: se ela vem depois, não há diálogo.
    let ultima = linhas
        .iter()
        .rposition(|l| l.trim_start().starts_with(MARCAS))?;
    let marcada = opcao(linhas[ultima])?;
    let primeira = |l: &str| opcao(l).is_some_and(|o| o.numero == 1 && o.coluna == marcada.coluna);
    let inicio = linhas[..=ultima].iter().rposition(|l| primeira(l))?;
    let acima = &linhas[..inicio];
    // Colada numa régua, é a caixa de texto com uma lista escrita dentro.
    if acima
        .last()
        .is_some_and(|l| !l.trim().is_empty() && !tem_letra(l))
    {
        return None;
    }
    let mut opcoes: Vec<Vec<String>> = Vec::new();
    // A continuação de uma opção vem colada nela.
    let mut continua = false;
    let mut rodape: &[&str] = &[];
    for (i, linha) in linhas.iter().enumerate().skip(inicio) {
        if let Some(o) = opcao(linha).filter(|o| o.coluna == marcada.coluna) {
            let numero = opcoes.len() + 1;
            if o.numero != numero || o.marcada != (numero == marcada.numero) {
                return None;
            }
            opcoes.push(vec![o.texto.to_owned()]);
            continua = true;
        } else if !tem_letra(linha) {
            continua = false;
        } else if continua && linha.chars().take_while(|c| *c == ' ').count() > marcada.coluna {
            opcoes.last_mut()?.push(linha.trim().to_owned());
        } else {
            rodape = &linhas[i..];
            break;
        }
    }
    (opcoes.len() > 1 && e_rodape(rodape)).then(|| Dialogo {
        acima: acima.iter().map(|l| l.to_string()).collect(),
        opcoes,
    })
}

impl Dialogo {
    /// Se `pergunta`, inteira, é tudo o que o diálogo diz acima das opções.
    pub fn pergunta_e(&self, pergunta: &str) -> bool {
        let pergunta = limpo(pergunta);
        // Com mais de uma linha, cada uma começa com uma barra. Se falta em alguma, a barra é do texto.
        let de_baixo = self.acima.iter().rev();
        let bloco = de_baixo.skip_while(|l| l.trim().is_empty());
        let mut bloco = bloco.take_while(|l| !l.trim().is_empty());
        let com_barra = bloco.all(|l| sem_barra(l).is_some());
        let mut lida = String::new();
        for (i, linha) in self.acima.iter().enumerate().rev() {
            let texto = sem_barra(linha).filter(|_| com_barra);
            lida.insert_str(0, &limpo(texto.unwrap_or(linha)));
            if lida.len() >= pergunta.len() {
                return tem_letra(&pergunta) && lida == pergunta && topo_da_caixa(&self.acima[..i]);
            }
        }
        false
    }

    /// `Ok` se a opção `numero` da tela tem o texto `rotulo`. O erro vai para a tela do Dux.
    pub fn conferir(&self, numero: usize, rotulo: &str) -> Result<(), &'static str> {
        // `[ ] Sim`: a tecla só marca a opção, e a resposta depende das outras.
        let caixa = |o: &Vec<String>| {
            let mut letras = o[0].chars();
            matches!(letras.next(), Some('☐' | '☑' | '☒' | '◯' | '◉'))
                || (o[0].starts_with('[') && letras.nth(1) == Some(']'))
        };
        if self.opcoes.iter().any(caixa) {
            return Err("Esta pergunta aceita mais de uma resposta. Responda no terminal.");
        }
        let rotulo = limpo(rotulo);
        // A opção pode continuar na linha seguinte, que também pode ser só a descrição, na mesma coluna:
        // o texto tem de acabar no fim de uma linha.
        let serve = |o: &Vec<String>| (1..=o.len()).any(|n| limpo(&o[..n].concat()) == rotulo);
        let numeradas = (1..).zip(&self.opcoes);
        let achadas: Vec<usize> = numeradas
            .filter(|(_, o)| serve(o))
            .map(|(n, _)| n)
            .collect();
        // Se o texto serve em duas, não dá para saber qual a pessoa viu. E uma tecla só: `10` seriam duas.
        match !rotulo.is_empty() && achadas == [numero] && numero <= 9 {
            true => Ok(()),
            false => Err(OUTRA_PERGUNTA),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIMPLES: &str = "● Terminei a página.

────────────────────────────────

 Posso publicar?

 ❯ 1. Sim
   2. Não

 Esc to cancel · Tab to amend";

    const PERMISSAO: &str = "────────────────────────────────
 Bash command

   npm test
   Roda os testes

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don’t ask again for: npm test:*
   3. No

 Esc to cancel · Tab to amend · ctrl+e to explain";

    const COM_DESCRICAO: &str = "────────────────────────────────
  Ask  Publicar ✔   Apagar   Submit

Onde publicar o site?

  1. Servidor de teste (Recommended)
     Só o time vê:
     1. abre a página
❯ 2. Servidor de verdade
     Todo mundo vê
  3. Type something.
────────────────────────────────
  4. Chat about this

Enter to select · Tab/Arrow keys to navigate · Esc to cancel";

    const QUEBRADA: &str = "Como seguir?

❯ 1. Publicar agora e avisar a
     equipe da padaria
  2. Esperar

Enter to select · Esc to cancel";

    const MULTIPLA: &str = "Quais páginas?

❯ 1. [ ] Início
  2. [✔] Contato
  3. [ ] Type something

Enter to select · Esc to cancel";

    fn confere(tela: &str, numero: usize, rotulo: &str) -> bool {
        ler(tela).unwrap().conferir(numero, rotulo).is_ok()
    }

    #[test]
    fn pergunta_simples() {
        let d = ler(SIMPLES).unwrap();
        assert_eq!(d.opcoes.len(), 2);
        assert!(confere(SIMPLES, 1, "Sim") && confere(SIMPLES, 2, " Não "));
        for (numero, rotulo) in [
            (1, "Não"),
            (2, "Sim"),
            (0, "Sim"),
            (3, "Sim"),
            (1, ""),
            (1, "Si"),
            (1, "Sim, publicar"),
        ] {
            assert!(!confere(SIMPLES, numero, rotulo), "{numero} {rotulo}");
        }
    }

    #[test]
    fn permissao() {
        let d = ler(PERMISSAO).unwrap();
        assert_eq!(d.opcoes.len(), 3);
        assert!(confere(PERMISSAO, 1, "Yes") && confere(PERMISSAO, 3, "No"));
        assert!(confere(
            PERMISSAO,
            2,
            "Yes, and don’t ask  again for: npm test:*"
        ));
        assert!(!confere(PERMISSAO, 2, "Yes"));
    }

    #[test]
    fn opcoes_com_descricao() {
        let d = ler(COM_DESCRICAO).unwrap();
        assert_eq!(d.opcoes.len(), 4);
        assert!(confere(COM_DESCRICAO, 1, "Servidor de teste (Recommended)"));
        assert!(confere(COM_DESCRICAO, 2, "Servidor de verdade"));
        assert!(!confere(
            COM_DESCRICAO,
            2,
            "Servidor de teste (Recommended)"
        ));
    }

    #[test]
    fn opcao_quebrada_em_duas_linhas() {
        let inteira = "Publicar agora e avisar a equipe da padaria";
        assert!(confere(QUEBRADA, 1, inteira));
        assert!(confere(QUEBRADA, 2, "Esperar"));
        assert!(!confere(QUEBRADA, 1, "Publicar amanhã e avisar a equipe"));
    }

    /// Cortado, na tela ou no pedido, o texto pode ser o de outra opção.
    #[test]
    fn so_o_texto_inteiro_da_opcao() {
        let tela = |a: &str, b: &str| format!("Como?\n\n❯ 1. {a}\n  2. {b}\n\nEsc to cancel");
        let inteiras = tela("Publicar tudo agora", "Publicar tudo");
        let na_tela = tela("Publicar tudo a…", "Esperar");
        let quebradas = tela("Publicar tudo\n     agora", "Publicar tudo\n     amanhã");
        for (tela, rotulo) in [
            (&inteiras, "Publicar tudo a"),
            (&inteiras, "Publicar tudo ag…"),
            (&na_tela, "Publicar tudo agora"),
            // Serve nas duas, se o resto for só a descrição.
            (&quebradas, "Publicar tudo"),
        ] {
            assert!(!confere(tela, 1, rotulo) && !confere(tela, 2, rotulo));
        }
        assert!(!confere(&inteiras, 1, "Publicar tudo") && confere(&inteiras, 2, "Publicar tudo"));
        assert!(confere(&inteiras, 1, "**Publicar** `tudo` agora"));
    }

    /// Só o espaço e as marcas de formatação não contam: um sinal muda a pergunta e a opção.
    #[test]
    fn um_sinal_muda_tudo() {
        for (a, b) in [
            ("Usar C++?", "Usar C#?"),
            ("Dar desconto de 1,5%?", "Dar desconto de 15%?"),
            ("Apagar pedidos > 30 dias?", "Apagar pedidos < 30 dias?"),
            ("Publicar?", "Publicar"),
            ("Publicar?", "publicar?"),
        ] {
            for (na_tela, pedida) in [(a, b), (b, a)] {
                let tela = format!("────\n\n{na_tela}\n❯ 1. {na_tela}\n  2. Não\n\nEsc to cancel");
                let d = ler(&tela).unwrap();
                assert!(d.pergunta_e(na_tela) && !d.pergunta_e(pedida), "{pedida}");
                assert!(d.conferir(1, na_tela).is_ok() && d.conferir(1, pedida).is_err());
            }
        }
    }

    /// Uma pergunta de mais de uma linha tem uma barra no começo de cada uma.
    #[test]
    fn barra_da_pergunta() {
        let e = |pergunta: &str| {
            let tela =
                format!("────\n  Ask · Seguir\n\n{pergunta}\n❯ 1. Sim\n  2. Não\n\nEsc to cancel");
            ler(&tela)
                .unwrap()
                .pergunta_e("Apago o banco?\n\nContinuar?")
        };
        assert!(e("  │ Apago o banco?\n  │\n  │ Continuar?") && e("Apago o banco?\n\nContinuar?"));
        for outra in [
            "  │ Apago o banco?\n  Continuar?",
            "  Apago o banco?\n  │ Continuar?",
            "  │ Apago │ o banco?\n  │ Continuar?",
            "  │ │ Apago o banco?\n  │ Continuar?",
            "  Não faça isto.\n\n  │ Apago o banco?\n  │ Continuar?",
        ] {
            assert!(!e(outra), "{outra}");
        }
    }

    /// O que está em cima da pergunta, no mesmo diálogo, muda o sentido dela.
    #[test]
    fn pergunta_no_topo_da_caixa() {
        let e = |acima: &str| {
            let tela = format!("{acima}Continuar?\n❯ 1. Sim\n  2. Não\n\nEsc to cancel");
            ler(&tela).unwrap().pergunta_e("Continuar?")
        };
        for acima in [
            "────\n",
            "● Pronto.\n\n────\n\n",
            "────\n  Ask  Seguir   Submit\n\n",
            "● Pronto.\n────\n  Ask  Um ✔   Dois   Submit\n\n\n",
            "────\n  Ask · Seguir\n\n",
        ] {
            assert!(e(acima), "{acima}");
        }
        for acima in [
            // Sem o topo na tela, a caixa pode ter mais texto.
            "",
            "\n\n",
            "  Ask  Seguir   Submit\n\n",
            "  Ask · Seguir\n\n",
            "────\nAsk me later.\n\n",
            "────\n  Ask · Seguir\n\nVou apagar o banco.\n\n",
            "Vou apagar o banco.\n",
            "Vou apagar o banco.\n\n",
            "────\nVou apagar o banco.\n\n",
            "────\n  Ask  Seguir   Submit\n\nVou apagar o banco.\n\n",
            "────\n Bash command\n\n",
        ] {
            assert!(!e(acima), "{acima}");
        }
    }

    #[test]
    fn pergunta_logo_acima() {
        let e = |tela: &str, pergunta: &str| ler(tela).unwrap().pergunta_e(pergunta);
        assert!(e(SIMPLES, "Posso publicar?") && e(COM_DESCRICAO, "Onde publicar o site?"));
        let quebrada = "────\n  Ask  Site   Submit\n\nPosso publicar o site da pa\ndaria,\n\n com `npm`?\n\n❯ 1. Sim\n  2. Não\n\nEsc to cancel";
        assert!(e(quebrada, "Posso publicar  o site da padaria,\ncom npm?"));
        for pergunta in [
            "",
            "?",
            "Posso apagar?",
            "publicar?",
            // Está na tela, mas não logo acima das opções.
            "Terminei a página.",
            "Terminei a página. Posso publicar? Agora?",
            // Cortada: o hc guarda o texto inteiro, então é outra pergunta.
            "Posso publ…",
        ] {
            assert!(!e(SIMPLES, pergunta), "{pergunta}");
        }
        assert!(!e(PERMISSAO, "Posso publicar?"));
        // O começo da frase está na linha de cima.
        let maior =
            "────\nVocê acha que eu não\nposso publicar?\n\n❯ 1. Sim\n  2. Não\n\nEsc to cancel";
        assert!(!e(maior, "Posso publicar?") && !e(maior, "posso publicar?"));
        assert!(e(maior, "Você acha que eu não posso publicar?"));
    }

    /// Sem a ajuda das teclas no fim, ou com outra coisa depois dela, não é o diálogo de agora.
    #[test]
    fn dialogo_antigo_com_texto_embaixo() {
        let sem_ajuda = SIMPLES.split("\n\n Esc").next().unwrap();
        for antigo in [SIMPLES, sem_ajuda] {
            for depois in [
                "",
                "    saída recuada\n    outra linha",
                "   Posso apagar tudo?\n\n     1. Sim\n     2. Não",
                "   Posso apagar tudo?\n\n     1. Sim\n     2. Não\n\n   Esc to cancel",
                "Now press enter to publish the site.",
                "Press enter to continue",
                "Digite enter para seguir",
                "I pressed Esc to cancel the deploy.",
                "Enter to select",
                "Esc to interrupt",
            ] {
                if antigo == SIMPLES && depois.is_empty() {
                    continue;
                }
                for junta in ["\n", "\n\n"] {
                    let tela = format!("{antigo}{junta}{depois}");
                    assert!(ler(&tela).is_none(), "{tela}");
                }
            }
        }
    }

    #[test]
    fn ajuda_das_teclas() {
        for ajuda in [
            "Esc to cancel",
            "Enter to select · ↑/↓ to navigate · Esc to cancel",
            "Enter to select · ↑/↓ to navigate · n to add notes · Esc to cancel\n\n",
            "Enter to select · Tab/Arrow keys to\nnavigate ·\nEsc to cancel",
            " Esc to cancel · Tab to amend · ctrl+e to explain",
        ] {
            let tela = QUEBRADA.replace("Enter to select · Esc to cancel", ajuda);
            assert!(ler(&tela).is_some(), "{tela}");
        }
    }

    #[test]
    fn selecao_multipla() {
        for rotulo in ["Início", "[ ] Início"] {
            let erro = ler(MULTIPLA).unwrap().conferir(1, rotulo).unwrap_err();
            assert!(erro.contains("mais de uma"), "{erro}");
        }
    }

    #[test]
    fn nao_e_dialogo() {
        let casos = [
            "",
            "Fiz assim:\n\n1. Abri a página\n2. Publiquei\n\nPronto.",
            // A caixa de texto do agente parado, e o que a pessoa mandou ou escreve nela.
            "1. Sim\n2. Não\n\n────\n❯ \n────\n  ? for shortcuts",
            "❯ 1. Sim\n  2. Não\n\n● Certo.\n\n────\n❯ \n────",
            "● Pronto.\n\n────\n❯ 1. Sim\n  2. Não\n────\n  Esc to cancel",
            // Uma opção só, ou números fora de ordem.
            "Pode?\n\n❯ 1. Sim\n\nEsc to cancel",
            "Pode?\n\n❯ 1. Sim\n  3. Não\n\nEsc to cancel",
            "Pode?\n\n❯ 2. Sim\n  3. Não\n\nEsc to cancel",
            "Pode?\n\n❯ 1. Sim\n❯ 2. Não\n\nEsc to cancel",
            "Pode?\n\n❯ Sim\n  Não\n\nEsc to cancel",
        ];
        for tela in casos {
            assert!(ler(tela).is_none(), "{tela}");
        }
    }

    #[test]
    fn dialogo_antigo_mais_acima() {
        let respondido = format!("{SIMPLES}\n\n● Publicado.");
        assert!(ler(&respondido).is_none());
        let outro = format!("{SIMPLES}\n\n● Publicado.\n\n{PERMISSAO}");
        assert_eq!(ler(&outro).unwrap().opcoes.len(), 3);
        assert!(!confere(&outro, 1, "Sim"));
    }
}
