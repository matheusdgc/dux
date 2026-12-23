# Dux: guia visual

Aprovado em 23/12/2026 sobre a prévia. Toda cor, letra, medida e movimento do app sai daqui. A marca está em `marca/` (02A).

## A ideia

**Tese visual:** um caderno de chaves, em grafite ou branco, em que a mesma chave dos braços do polvo liga cada líder às tarefas dele, com a letra arredondada do logo (National Park), folga entre os times, tarefas próximas entre si, cantos suaves e nenhuma sombra; o laranja marca só o que espera a pessoa.

**First screen:** quem espera a pessoa à esquerda, com os botões que respondem; à direita, os times nas chaves, cada tarefa com o estado escrito e o último retorno dela. Num bloco estreito, o nome do líder vai para cima e a chave fica à esquerda das tarefas. Tudo isso está na tela em repouso, sem rolar nem clicar.

**Tese de interação:** respostas de 120 a 240 ms; ao passar o mouse só o fundo muda; nada se mexe ao rolar; nenhum item muda de lugar sozinho, pisca ou se repete.

**The one motion:** quando um agente passa a esperar a pessoa, a chave do time dele ganha a cor de destaque, uma vez, em 240 ms. Se nunca rodar, a chave já está na cor certa e o estado está escrito. Com movimento reduzido, a cor troca na hora.

**Allowed patterns:** a chave desenhada; a etiqueta "Esperando você" na cor de destaque; a etiqueta "Novo"; o polvo quando ninguém espera.

**Set aside:** o painel cheio de gráficos; a tela quase vazia; a sala de controle; o quadro de colunas. **Kept:** o esquema de chaves do caderno.

## Cores

| Nome | Claro | Escuro | Trabalho |
|---|---|---|---|
| `--destaque` | `#FD5D01` | `#FD5D01` | Só o que espera a pessoa: a chave do time, a etiqueta e os botões que respondem |
| `--destaque-texto` | `#B23F00` | `#FD5D01` | O destaque como texto sobre o fundo |
| `--sobre-destaque` | `#121317` | `#121317` | Texto em cima do destaque, nunca branco (3,1:1) |
| `--fundo` | `#FFFFFF` | `#121317` | A janela e os blocos |
| `--superficie` | `#F4F5F7` | `#1C1E24` | Pedidos, retornos abertos, controles |
| `--tinta` | `#121317` | `#F3F4F6` | Texto e o anel de foco |
| `--tinta-2` | `#5A5E69` | `#A3A7B3` | Detalhe: papel, hora, estado comum |
| `--linha` | `#DFE1E6` | `#2E3139` | Divisória, fundo ao passar o mouse |
| `--borda` | `#848995` | `#6B707D` | Contorno de controle, a chave em repouso |
| `--ok` | `#1B7A43` | `#5BC98A` | "Entregue" |
| `--ruim` | `#C4123A` | `#FF7089` | "Falhou" e avisos de erro |

Outros destaques prontos (destaque / texto no claro): azul `#4A84F5` / `#1F55CC`, verde `#0E9E8C` / `#0A7467`, roxo `#9874F8` / `#6A45D6`. No escuro o texto usa o próprio destaque. Numa cor escolhida pela pessoa, o Dux calcula `--sobre-destaque` (grafite ou branco, o de maior contraste) e clareia ou escurece o destaque até a chave ter 3:1 e o texto 4,5:1 sobre o fundo.

O estado sempre aparece escrito; a cor só reforça. O terminal fica sempre em grafite, nos dois temas: os agentes escolhem as próprias cores para fundo escuro.

## Letras

`"National Park Variable", "Segoe UI Variable Text", "Segoe UI", sans-serif`, dentro do app (`@fontsource-variable/national-park`, OFL), sem pedido à internet. É a letra do logo. O terminal e os trechos de código usam `"Cascadia Mono", Consolas, monospace`.

| Uso | Tamanho | Peso |
|---|---|---|
| Título de bloco e de relatório | 22 | 700 |
| Time | 19 | 700 |
| Pergunta | 17 | 600 |
| Tarefa | 16 | 600 |
| Texto | 15 | 400 |
| Detalhe | 13 | 400 |

Altura de linha 1,45; títulos 1,2. Tudo em `rem` e multiplicado por `--tamanho` (0,9 / 1 / 1,15 / 1,3). Horas e porcentagens com `tabular-nums`.

## Espaço, cantos e chave

- `--e1` / `--e2` / `--e3`: compacto 4/8/12, normal 8/12/20, folgado 12/16/28. Entre blocos de assunto, o dobro de `--e3`.
- `--canto`: retos 2, suaves 10, redondos 18. Etiquetas pequenas usam 60%.
- Sem sombra e sem degradê.
- Controles com pelo menos 34 px de altura.
- A chave tem 22 px de largura e traço de 5 px com ponta redonda, em peças: ponta, traço, bico, traço, ponta. Só os traços esticam. O bico aponta para o nome do líder, no meio da altura. É decorativa para leitores de tela.
- Forma: chaves (inicial), cartões ou linhas.

## Movimento

- `--rapido`: 120 ms `ease-out`, fundo ao passar o mouse.
- `--chave`: 240 ms `cubic-bezier(.2, .8, .2, 1)`, a cor da chave.
- Com `prefers-reduced-motion` ou "Movimento: reduzido", nenhum dos dois.

## Estados de cada controle

Normal, mouse em cima (`--linha`, ou o destaque 14% mais longe da cor do texto dele), foco (anel de 3 px em `--tinta`, afastado 2 px), apertado (24% mais longe) e indisponível (`aria-disabled`, sem fundo, `--tinta-2`, contorno `--linha`).

## O que a base de estilos sugeriu

Do `ui-ux-pro-max` ficou só "plano, sem sombra". Saíram o ciano com verde, a dupla Lora e Raleway, as entradas ao rolar e o modelo de página de loja: nada disso vem da marca nem da tese. Dos ajustes, variação 6 (chaves fora do comum, blocos simétricos), movimento 2 ("nada se mexe ao rolar") e densidade 6 ("folga entre os times, tarefas próximas entre si").

"Mais longe da cor do texto": com texto grafite o destaque clareia; com texto branco, escurece. Assim o texto do botão fica mais legível ao apertar, nunca menos.

## Tarefas e retornos

- Uma tarefa que abre tem uma seta discreta antes do nome, em `--tinta-2`, que gira em 120 ms.
- Fechada: o motivo, sempre que existe, e depois o retorno mais novo, com a hora dele. "Novo" fica só ao lado do retorno que é novo.
- "Abrir relatório" é um botão de texto sublinhado: o retorno pesa mais que o botão.
- Dentro do time, primeiro quem espera a pessoa, depois o que tem retorno novo. Entre os times, a mesma regra.
