# Dux: guia visual

Aprovado em 23/12/2026 sobre a prévia, no lugar do guia das chaves. Toda cor, letra, medida e movimento do app sai daqui. O logo está em `marca/` (02A) e aparece pequeno, só no alto do menu.

## A ideia

**Tese visual:** um painel de trabalho sóbrio, quase preto ou quase branco, com menu lateral, abas finas e um cartão de linha fina por tarefa, na letra do Windows (Segoe UI Variable, feita para ler em tela), sem sombra e sem degradê; o laranja marca só o que espera a pessoa, o azul o que está rodando, o verde o que foi entregue.

**First screen:** à esquerda, o menu com quem espera, os times e os limites; no centro, o pedido que espera a pessoa com os botões que respondem e, embaixo, cada time com os cartões das tarefas dele: as fases em linha, o último retorno e quem o escreveu. Relatórios e terminais abrem numa coluna à direita. Numa janela com menos de 900 px o menu vira uma faixa de ícones. Tudo isso está à vista em repouso, sem clicar.

**Tese de interação:** respostas de 120 a 240 ms; ao passar o mouse só o fundo ou a linha muda; nada se mexe ao rolar; nada pisca, se repete ou muda de lugar sozinho.

**The one motion:** quando um papel entrega, a linha da fase dele fica verde, uma vez, em 240 ms. Se nunca rodar, a linha já está na cor certa e o estado está escrito. Com movimento reduzido, a cor troca na hora.

**Allowed patterns:** pontos e etiquetas de estado (sempre com a palavra ao lado ou num texto para leitores de tela); a linha de fases; linhas finas entre as áreas; a barra de status embaixo; as barras de uso dos limites, que medem de 0 a 100%.

**Set aside:** o painel de gráficos; a tela quase vazia; a sala de controle; o quadro de colunas. **Kept:** a linguagem do Tandrio, referência da pessoa.

## Cores

| Nome | Claro | Escuro | Trabalho |
|---|---|---|---|
| `--fundo` | `#FBFBFC` | `#0B0C0E` | O centro da janela |
| `--menu` | `#F3F4F6` | `#101113` | O menu lateral, a barra de status, a coluna de relatórios |
| `--cartao` | `#FFFFFF` | `#141518` | Cartões, pedidos, botões, o menu Blocos |
| `--sobre` | `#ECEEF1` | `#1D1F23` | Mouse em cima, item do menu escolhido, trilho |
| `--linha` | `#E3E5E9` | `#24262B` | Divisória, contorno de cartão, apertado |
| `--borda` | `#C9CDD4` | `#363940` | Contorno de botão, cartão com o mouse em cima, fase que falta |
| `--contorno` | `#848995` | `#6B707D` | Contorno de campo de digitação e de opção (3:1) |
| `--tinta` | `#17191D` | `#ECEEF1` | Texto e anel de foco |
| `--tinta-2` | `#5B616B` | `#9AA0AA` | Detalhe |
| `--destaque` | `#FD5D01` | `#FD5D01` | Só o que espera a pessoa: ponto, contagem e botões que respondem |
| `--destaque-texto` | `#B23F00` | `#FF8A47` | O destaque como texto |
| `--sobre-destaque` | `#121317` | `#121317` | Texto em cima do destaque |
| `--roda` | `#1F55CC` | `#82AAFF` | Rodando, trabalhando, refazendo, em revisão |
| `--ok` | `#1B7A43` | `#56C287` | Entregue |
| `--ruim` | `#C4123A` | `#FF7089` | Falhou e avisos de erro |

Todo texto tem 4,5:1 sobre qualquer uma das quatro superfícies. Outros destaques prontos (destaque / texto no claro / texto no escuro): azul `#4A84F5` / `#1F55CC` / `#82AAFF`, verde `#0E9E8C` / `#0A7467` / `#3CC4B1`, roxo `#9874F8` / `#6A45D6` / `#B79DFF`. Numa cor escolhida pela pessoa, o Dux a ajusta até ela servir (`src/regras/cor.ts`).

O estado sempre aparece escrito; a cor só reforça. O terminal fica sempre escuro, nos dois temas.

## Letras

`"Segoe UI Variable Text", "Segoe UI", sans-serif`: já está no Windows, não baixa nada e tem as letras acentuadas e os números alinhados. A letra do logo fica só no logo. Terminal e código usam `"Cascadia Mono", Consolas, monospace`.

| Uso | Tamanho | Peso |
|---|---|---|
| Pergunta | 18 | 600 |
| Time, título de relatório | 17 | 600 |
| Tarefa, texto | 15 | 600 / 400 |
| Menu, botões, abas | 14 | 400 |
| Detalhe, etiqueta | 13 | 400 |

Nada abaixo de 13. Altura de linha 1,5; títulos 1,35. Tudo em `rem` vezes `--tamanho` (0,9 / 1 / 1,15 / 1,3). Números com `tabular-nums`. Sem maiúsculas corridas.

## Espaço, cantos e medidas

- `--e1` / `--e2` / `--e3`: compacto 4/8/12, normal 8/12/20, folgado 12/16/28.
- `--canto`: retos 2, suaves 10, redondos 16. Botões e etiquetas usam 70%.
- `--traco` 1 px. Sem sombra.
- Controles com pelo menos 30 px de altura. Ícones de 16 px, traço 1,6, sempre ao lado de um texto ou com nome para leitores de tela.
- Menu lateral de 252 px; faixa de ícones de 56 px. Abas de 40 px. Barra de status de 28 px.
- Cartões em grade: `repeat(auto-fill, minmax(320px, 1fr))`, no máximo a largura do bloco.
- Forma: cartões (inicial) ou linhas (uma tarefa por linha, sem contorno, com divisória).

## Peso dos botões

1. **Responde** (`data-responde`): fundo `--destaque`, peso 600. Só o que responde a um pedido. A primeira opção e as outras têm o mesmo peso quando o agente não recomendou nenhuma.
2. **Comum:** fundo `--cartao`, contorno `--borda`.
3. **Quieto** (`data-quieto`): sem fundo nem contorno, `--tinta-2`, com ícone. É o normal para abrir terminal, relatório, adiar, marcar como visto.

## Movimento

- `--rapido`: 120 ms `ease-out`, fundo e linha ao passar o mouse.
- `--fase`: 240 ms `cubic-bezier(.2, .8, .2, 1)`, a cor da fase.
- Com `prefers-reduced-motion` ou "Movimento: reduzido", nenhum dos dois.

## Estados de cada controle

Normal, mouse em cima (`--sobre`, ou o destaque 14% mais longe da cor do texto), foco (anel de 2 px em `--tinta`, afastado 2 px), apertado (`--linha`, ou 24%), indisponível (`aria-disabled`, sem fundo, `--tinta-2`, contorno `--linha`).

## O que a base de estilos sugeriu

Do `ui-ux-pro-max` ficou só "sem emoji como ícone". Saíram a letra enorme, a dupla Lora e Raleway, o ciano, as entradas ao rolar e o modelo de página de loja: nada disso serve a um painel de trabalho. Ajustes: variação 3 ("menu lateral, abas finas"), movimento 2 ("nada se mexe ao rolar"), densidade 6 ("um cartão por tarefa").

## Tarefas e retornos

- Cartão fechado: nome, etiqueta do estado, linha de fases, motivo (se há), o retorno mais novo com quem o escreveu, e no pé "Novo", a hora e os botões quietos Terminal e Relatório.
- Cada fase tem um ícone, além da cor: certo para quem entregou, seta para quem trabalha, exclamação para quem espera a pessoa, X para quem falhou. Quem ainda não começou fica sem. O estado por extenso aparece com o mouse em cima.
- Central: uma coluna só, com o campo que escreve no alto e um cartão por pedido. No cartão, uma parte por líder e uma por tarefa, e o motivo sempre junto do que falhou. O alto dele e o botão quieto "Mostrar tudo", no começo do pé, abrem; o resto é texto e outros botões. Uma resposta tardia não reabre um concluído: a linha "Concluídos" e o menu dizem que há algo novo. Um cartão não sai do lugar ao ser aberto. "Enviar" não usa a cor de destaque, que é só de quem espera a pessoa.
- Tarefa aberta: o resumo do líder, o plano (objetivo e etapas) e, por papel, o que foi pedido, em três linhas com "Mostrar tudo", e o que voltou. As rodadas anteriores ficam fechadas, e os relatórios inteiros abrem ao lado. O que falta, falhou, foi cortado ou é de uma rodada anterior está sempre escrito.
- No menu, o estado de cada time está escrito embaixo do nome dele.
- "Novo" fica só ao lado do retorno que é novo.
- Dentro do time, primeiro quem espera a pessoa, depois o que tem retorno novo. Entre os times, a mesma regra.

## Mapa

Uma faixa por líder aberto, com o time inteiro dele por etapa. Quem está parado fica quieto; o que o olho acha primeiro é quem espera, trabalha ou falhou.

As seis formas de um papel:

| Estado | Forma | Ícone | Escrito |
|---|---|---|---|
| Esperando você | caixa, contorno `--destaque` dobrado | exclamação | "espera você" |
| Trabalhando | caixa, contorno `--roda` | seta | há quanto tempo |
| Falhou | caixa, contorno `--ruim` | X | o motivo |
| Aguardando | caixa, contorno `--borda` | nenhum | o motivo |
| Entregou | só o nome, em `--ok` | certo | para leitores de tela |
| Parado | só o nome, em `--tinta-2` | nenhum | para leitores de tela |

- Linha da etapa: a borda de cima dela, de 2 px (`--anel`), com a cor do papel mais urgente; `--borda` com todos parados, aguardando ou entregues. Ela, o contorno e o fundo da caixa são só o que muda, em `--fase`.
- Quem espera a pessoa é o sinal mais forte. Na caixa, um `outline` de `--traco` por fora da borda. No líder, o estado ganha um `outline` de `--anel` em `--destaque`, por dentro, canto `--canto-menor`. Nenhum dos dois tira nada do lugar.
- No alto da faixa, "líder" em `--t-detalhe` antes do estado dele, menos em "líder fechado": "parado" ali não é o time.
- Um botão do Mapa diz, com o mouse em cima, o mesmo que ao leitor de tela: o que abre, e de quem.
- Etapas lado a lado, da mesma largura, a `--e2` uma da outra. Com menos de 130 px vezes `--tamanho` para cada uma, uma por linha. Os avulsos são a última coluna.
- Caixa: `--cartao`, canto `--canto-menor`, de 10 a 16 rem vezes `--tamanho`; numa coluna em que não cabem duas, a largura dela. O nome em `--t-menu` com `--peso-forte`, o resto em `--t-detalhe`.
- O nome da tarefa vai até duas linhas, e inteiro com o mouse em cima, depois de "Ver em Times" quando é botão. Três tarefas por papel e, acima disso, "e mais 2".
- Dentro da caixa, o anel de foco fica por dentro do botão, para não cobrir o texto de baixo.
- "Mostrar modelos" e "Mostrar parados" ficam no alto, ligados de início. Quem está com a fila aberta fica à vista mesmo com os dois desligados.

O modelo por onde a próxima tarefa do papel começa é um botão quieto embaixo do nome, em `--t-detalhe`, com 24 px de altura mínima e o texto alinhado ao do nome. O sublinhado, em `--contorno` e a 3 px do texto, diz que ele abre; com a fila dele aberta, o fundo é `--sobre`. Se o Herdr não começaria por ele agora, o motivo vem escrito: "Codex, sem cota". Com "Mostrar modelos" desligado, só aparecem os que têm motivo.

| Situação | No botão | Na fila aberta | Cor |
|---|---|---|---|
| Removido | "removido" | "removido" | `--ruim` |
| Sem login | "sem login" | "sem login" | `--ruim` |
| Sem cota | "sem cota" | "sem cota", e quando volta | `--ruim` |
| Pausado | "pausado" | "pausado em 95%: o Herdr pergunta antes" | `--tinta` |
| Perto do limite | "perto do limite" | "perto do limite: fica por último" | `--tinta` |
| Livre | só o nome | nada, ou "assume agora" | `--tinta-2` no botão, `--tinta` na fila |

O que não deu para saber fica só com o nome no botão, e a fila aberta diz o que faltou, uma coisa só, embaixo do alcance: "Conferindo os modelos…", "Não deu para conferir os modelos." com "Tentar de novo" ou, com todos conferidos, a leitura dos limites: "Lendo os limites…" até chegar a primeira e, se ela falhou, o mesmo aviso dos outros blocos, "Não deu para ler os limites", com "Tentar de novo". É "sem cota", nunca "sem limite", que se lê também como ilimitado.

A fila aberta:

- Uma por vez no Mapa, dentro da faixa, embaixo das etapas e na largura toda: `--cartao`, contorno `--borda` de `--traco`, canto `--canto-menor`, a `--e2` das etapas. Abre, fecha e muda na hora, sem animação.
- O alcance ("Vale para todos os times, a partir da próxima tarefa.") vem logo abaixo do título, antes de qualquer botão que grava: numa janela baixa, os dois ficam à vista juntos.
- Uma linha por modelo, separadas por `--linha`: posição, nome, situação em `--t-detalhe` e os botões à direita. A lista para em 50 rem vezes `--tamanho`, para o botão não ficar longe do nome. Com menos de 40 em na faixa, a situação e os botões descem para baixo do nome.
- O resultado ("Claude assume no lugar do Codex.") fica logo embaixo da lista, em `--t-menu` e `--tinta`, com "Desfazer" e, se o escolhido está livre, "Fazer o mesmo em…". Depois vêm "Outros modelos" e, por último, "Quem já está trabalhando ou esperando segue como está." As frases do resultado somem se a fila de que falam muda em outro lugar.
- Os botões que gravam têm a trava de clique de Central e Times: o segundo de um clique duplo não vale, porque outra linha pode ter tomado o lugar. O teclado segue o foco e não espera.
- O foco abre no título, segue a linha que mudou de lugar e volta ao botão do papel com "Fechar" ou Esc. O anel de uma linha cabe na folga entre ela e a vizinha.
