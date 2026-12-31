# Dux: guia visual

Direção escolhida em 29/12/2026: lista e detalhe, na linguagem de um programa de trabalho. Toda cor, letra, medida e movimento do app sai daqui. O logo está em `marca/` (02A) e aparece pequeno, só no alto do menu.

## A ideia

**Tese visual:** um programa de trabalho quase preto ou quase branco, feito de texto e linha fina: menu à esquerda, lista no meio e a tarefa inteira à direita, na letra do Windows (Segoe UI Variable, que a pessoa já lê o dia todo), com cor só em pontos pequenos. O laranja marca o que está escolhido, o amarelo quem espera a pessoa, o azul quem trabalha, o verde o que foi entregue, o vermelho o que falhou, e cada projeto tem a cor da letra dele.

**First screen:** Times. À esquerda, o menu com a árvore dos times e os limites; no meio, uma linha por tarefa, com quem está com ela; à direita, a pergunta do agente com os botões que respondem, os papéis por que a tarefa passou e o que cada um entregou, e o campo para falar com o líder. Tudo em repouso, sem clicar. Sem espaço para a lista e o detalhe, aparece um por vez.

**Tese de interação:** respostas de 120 a 240 ms; ao passar o mouse só o fundo muda; nada se mexe ao rolar, entra deslizando ou muda de lugar sozinho.

**The one motion:** quando um papel entrega, o anel azul que girava ao lado dele vira o certo verde, em 240 ms. Se nunca rodar, o certo já está lá, com a palavra ao lado. Com movimento reduzido, a troca é na hora.

**Allowed patterns:** o anel que gira ao lado de quem trabalha (1,8 s por volta, parado com movimento reduzido); o quadrado de 16 px com a letra do projeto; linhas finas entre as áreas; a barra de status embaixo.

**Fica de fora, porque a pessoa recusou:** blocos grandes de cor; caixa em volta de tudo e cartão dentro de cartão; letra de título própria; ícones cheios ou desenhados para enfeitar.

## Cores

| Nome | Claro | Escuro | Trabalho |
|---|---|---|---|
| `--fundo` | `#FFFFFF` | `#08090C` | A lista, o detalhe, a caixa de Novo líder |
| `--menu` | `#F6F6F7` | `#111215` | O menu, a barra de status, a coluna de relatórios, uma linha com o mouse em cima |
| `--sobre` | `#ECECEE` | `#1B1C20` | Item escolhido do menu, botão com o mouse em cima |
| `--campo` | `#FFFFFF` | `#0C0D10` | Campo de digitação |
| `--linha` | `#E4E4E7` | `#212327` | Divisória |
| `--borda` | `#85878E` | `#666972` | Contorno de botão, de campo e de opção (3:1) |
| `--tinta` | `#18191C` | `#F1F1F3` | Texto, anel de foco e fundo do botão principal |
| `--tinta-2` | `#5D5F67` | `#9A9CA4` | Detalhe |
| `--destaque` | `#FD5D01` | `#FD5D01` | A cor da marca, ou a que a pessoa escolheu |
| `--destaque-texto` | `#B23F00` | `#FF8A47` | O ícone do item escolhido no menu |
| `--destaque-leve` | 10% do destaque sobre o fundo | 14% | A linha escolhida na lista |
| `--espera` | `#835700` | `#F2B84B` | Espera a pessoa |
| `--roda` | `#2558C9` | `#86ABFF` | Trabalhando, rodando, refazendo, em revisão |
| `--ok` | `#1B7040` | `#62C48A` | Entregou |
| `--ruim` | `#B3183A` | `#FF8298` | Falhou, sem cota, erro |
| `--veu` | preto a 45% | preto a 45% | O escurecido atrás da caixa de Novo líder |

Todo texto tem pelo menos 4,5:1 sobre o fundo, o menu, `--sobre` e `--destaque-leve`, com qualquer destaque. Outros destaques prontos (destaque / texto no claro / texto no escuro): azul `#4A84F5` / `#1F55CC` / `#82AAFF`, verde `#0E9E8C` / `#0A7467` / `#3CC4B1`, roxo `#9874F8` / `#6A45D6` / `#B79DFF`. Numa cor escolhida pela pessoa, o Dux a ajusta até ela servir (`src/regras/cor.ts`).

**Cor por projeto:** um quadrado de 16 px, canto 4, com a primeira letra do projeto em `#111215`. Oito cores, iguais nos dois temas, pela ordem em que o Dux conheceu os projetos: `#58B09C`, `#A794D6`, `#C2A27C`, `#D08FAE`, `#7FA6C4`, `#A3AD6B`, `#D99580`, `#9AA0AA`. As frentes de um projeto têm a cor dele. A cor nunca está sozinha: o nome vem ao lado.

O estado sempre aparece escrito; a cor e o ícone só reforçam. O terminal fica sempre escuro, nos dois temas.

## Letras

`"Segoe UI Variable Text", "Segoe UI", sans-serif` em tudo: já está no Windows, não baixa nada e tem as letras acentuadas e os números alinhados. A letra do logo fica só no logo. Terminal e código usam `"Cascadia Mono", Consolas, monospace`. O texto do terminal tem 15 px, ou o que a pessoa escolher entre 11 e 18, e não segue `--tamanho`.

| Uso | Tamanho | Peso |
|---|---|---|
| Nome da tarefa aberta, título de relatório | 22 | 600 |
| Pergunta, retorno mais novo no detalhe | 16 | 400 |
| Nome de time ou de pedido, aba da frente | 14 | 600 |
| Texto, menu, botões, abas | 14 | 400 |
| Detalhe, hora, título de grupo | 13 | 400 |

Nada abaixo de 13 no tamanho Normal; "Menor" é escolha da pessoa. Altura de linha 1,5; títulos 1,3. Tudo em `rem` vezes `--tamanho` (0,9 / 1 / 1,15 / 1,3). Números com `tabular-nums`. Sem maiúsculas corridas. Texto corrido para em 70 letras; listas e linhas usam a largura da coluna.

## Espaço, cantos e medidas

- `--e1` / `--e2` / `--e3`: compacto 4/8/12, normal 8/12/20, folgado 12/16/28.
- `--canto`: retos 2, suaves 8, redondos 14. Vale para o campo e a caixa de Novo líder; botões e itens usam 70%.
- `--traco` 1 px. Sem sombra e sem degradê.
- Controles com pelo menos 30 px de altura; as linhas do menu, 29.
- Menu de 248 px, recolhido 52. Abas de 40 px. Barra de status de 28 px.
- Lista de Times: 36% do bloco, entre 15 e 20 rem. Com menos de 40 rem no bloco, lista e detalhe se revezam.
- Contorno, só em botão, campo, na caixa de Novo líder e em quem espera a pessoa no Mapa. O resto se separa por linha fina e espaço.

## Ícones

Traço de 1,6 numa grade de 24, a 16 px, sempre ao lado de um texto ou com nome para leitores de tela. Só onde ajudam a achar: menu, estado de uma tarefa ou papel, botão sem texto. Um botão com texto não tem ícone.

Os de estado: anel que gira (trabalhando), círculo com exclamação (espera a pessoa), certo (entregou), X (falhou), círculo tracejado (na fila), círculo vazio (parado). Os de Novo líder: código (CTO), megafone (CMO) e mais (outra frente).

**O sinal de uma linha do time:** o ícone do estado no fim da linha, numa coluna só, no menu e em Times. O anel gira, a exclamação é um disco cheio em `--espera`, o certo é um disco cheio em `--ok`, o X é `--ruim`, e parado é só o contorno. Cada um tem forma própria, `title` e nome para leitores de tela.

## Peso dos botões

1. **Principal** (`data-principal`): fundo `--tinta`, texto `--fundo`. Um por vez: a resposta que o agente marcou como recomendada e o envio de um campo. Sem recomendação, todas as respostas são comuns.
2. **Comum:** sem fundo, contorno `--borda`.
3. **Quieto** (`data-quieto`): só o texto em `--tinta-2`. É o normal para abrir terminal, relatório, adiar e marcar como visto.

## Movimento

- `--rapido`: 120 ms `ease-out`, o fundo ao passar o mouse e a seta de um ramo do menu.
- `--fase`: 240 ms `cubic-bezier(.2, .8, .2, 1)`, o anel que vira certo.
- `--volta`: 1,8 s, linear, o anel de quem trabalha.
- Com `prefers-reduced-motion` ou "Movimento: reduzido", nenhum dos três. A troca de tema também não anima.

## Estados de cada controle

Normal, mouse em cima (`--sobre`; no principal, `--tinta-2`), foco (anel de 2 px em `--tinta`, afastado 2 px), apertado (`--linha`), indisponível (`aria-disabled`, `--tinta-2`, contorno `--linha`, com o motivo escrito ao lado). O principal apertado é `--tinta` sobre `--linha`, como os outros.

## Times

- **Lista:** um grupo por time. No alto, o líder numa linha: quadrado da cor, nome e tipo, modelo e o sinal dele; embaixo, o resumo e os botões. Depois, uma linha por tarefa: ícone do estado, nome, "QA espera você" embaixo ou, sem papel, "esperando você", a hora à direita. "Novo" vem antes do estado, só no que é novo. Primeiro quem espera a pessoa, depois o que tem retorno novo; entre os times, a mesma regra. A linha escolhida tem `--destaque-leve` e `aria-current`.
- **Quem trabalha na tarefa:** uma linha por papel, com modelo e sinal, ligada à tarefa por uma linha fina em `--linha`. Aberta só na tarefa escolhida e nas que andam ou esperam a pessoa; uma entrega já vista não a tem. Leva ao terminal ou, sem ele, escolhe a tarefa.
- **O clique numa linha:** o segundo de um clique duplo não faz nada, e uma linha que um dado novo acabou de mover só vale meio segundo depois, com o aviso dos botões que gravam. Rolar não conta, e o teclado não espera.
- **Detalhe:** o nome, de quem é e com quem está; o pedido e os botões que respondem ou, sem pedido, o retorno mais novo com quem o escreveu; o resumo do líder e o plano; uma linha por papel, com ícone, nome, estado, hora e o que voltou, que abre no que foi pedido, no relatório e nas rodadas anteriores; e, embaixo, sempre à vista, o campo para falar com o líder.
- **Arquivar:** botão quieto no fim do detalhe, depois dos papéis e longe dos que respondem. Preso enquanto alguém trabalha, espera a pessoa ou não dá para saber, com o motivo ao lado; a recusa do núcleo aparece embaixo dele, e sai quando a tarefa sai do lugar ou a pessoa escolhe outra. Não pergunta antes: "vitrine-R02-261230 foi arquivada." fica preso no alto da lista, com "Desfazer". O foco vai para o "Desfazer", a tarefa vizinha fica escolhida e, onde só cabe um dos dois, a lista volta. Desfeito, o foco vai para a linha da tarefa. A frase sai se a tarefa voltar sem o Dux, e um Enter segurado não desfaz. Se uma rodada além das 8 entra no lugar dela, a frase diz: "Uma parte mais antiga dela continua na lista." Ao restaurar, "no arquivo".
- **Arquivadas:** no fim da lista, separada só por uma linha fina em `--linha`, fechada, e só aparece se houver alguma: "Arquivadas (3)" com "Mostrar". Uma linha por tarefa, com nome, time, dia e "Restaurar". Com 20 lidas, "Só as 20 mais novas aparecem aqui." O foco da que voltou vai para a seguinte, nunca para o botão dela. Se ela volta para as entregas já vistas, elas se abrem. Se o Herdr não a mostra, a frase diz: "O Herdr só mostra as 8 mais novas."
- O que falta, falhou, foi cortado ou é de uma rodada anterior está sempre escrito.
- Um líder sem agente mostra "voltando…", "abrindo…" ou "não voltou" no cabeçalho do time, com **Trazer de volta** ao lado do último, também em "Para" na Central, no cartão e junto do campo do detalhe. Na demora, "Os líderes estão demorando a voltar", sem instrução; na falha, "Não deu para trazer os líderes de volta" e "Use “Trazer de volta” em cada time." Os times sem líder ficam no fim da lista, com **Abrir CTO**. Um agente do motor do Dux que não conta nada mostra "não avisa o estado" depois de "abrindo…", sem **Trazer de volta**: fala-se com ele pelo terminal.

## O mesmo em todas as telas

- **Estado de um time:** esperando você, depois o da volta do líder, depois trabalhando (ele ou uma tarefa), depois parado. O que foi deixado para depois não conta como espera. Vale onde as tarefas não estão à vista: no Mapa e num time fechado na árvore. Na linha do líder, com as tarefas dele logo abaixo, o estado é só o dele.
- **Modelo:** com o nome que Limites mostra, em `--t-detalhe` e `--tinta-2`, sem marca nem ícone. De quem está aberto; de quem já entregou, o que ficou registrado; sem registro, nada. O do líder é o do agente que roda no terminal dele, dito por ele mesmo ou pelo programa; se não dá para saber qual, nada.
- **Dois projetos com o mesmo nome** levam a pasta de cima: "site, em clienteB". No menu, esse nome quebra a linha em vez de ser cortado. Onde o nome quebra a linha, no menu e em Times, as palavras ficam inteiras: sem lugar, "espera você" e depois o modelo vão para a linha de baixo.
- **Lendo:** "Lendo…". **Não leu:** o que houve, e onde tentar de novo. **Sem conexão:** o estado é o último que se sabia, e a tela diz isso. O Herdr e o motor do Dux caem separados: o aviso diz qual dos dois, e só fica preso o que é dos agentes dele. Com agentes nos dois, a frase sobre o estado e a das perguntas também dizem de qual. Antes de um dizer quem tem, ninguém dele aparece como fechado ou parado, e nenhum bloco convida a abrir o primeiro líder. **Sem o Herdr no computador**, com a opção do motor ligada: não é uma queda. Ele conta como lido e vazio, e o rodapé diz "Ligado ao motor do Dux".
- **"Trazer de volta"** é só de líder. Um pedido adiado volta com "Voltar para a lista".

## Novo líder

- Uma caixa de até 40 rem, fundo `--fundo`, contorno `--linha`, canto `--canto`, com a janela escurecida atrás (`--veu`). O título e "Fechar" ficam; o resto rola.
- As frentes, uma por linha: ícone, nome e uma frase do que faz, a marcada em `--destaque-leve`. "Nome da frente" só em Outra.
- Cada projeto: quadrado, nome, situação e o botão à direita, que diz o que vai acontecer. "Abrindo…" e a falha ficam na linha do projeto. O motivo de os botões estarem presos aparece uma vez, na linha do título "Projeto".
- "não achei a pasta" e "não consegui ler o time" ficam sem botão, com o que fazer.
- **A recomendação do ai-memory**, só para quem não o tem e ainda não respondeu: depois dos projetos e de uma linha fina, uma frase em `--t-detalhe` e `--tinta-2`, com "Conhecer" e "Agora não" quietos no fim dela, ou embaixo, numa caixa estreita. Sem ícone, cor, caixa nem animação. Se ela chega com a caixa já aberta, a caixa cresce só para baixo e nenhum botão sai do lugar. Os dois botões, e abrir um líder com ela à vista, são a resposta: ela não volta. Fechar a caixa não é.
- Fechada antes da hora, o resultado aparece na barra de baixo: "CTO de horta aberto", com "Abrir terminal", ou por que não abriu. Nunca toma o foco.

## Central e Esperando você

- Uma coluna de até 860 px, com uma linha fina entre um pedido e outro, sem cartão.
- Central: o campo que escreve no alto, com os líderes a marcar em cima. Num pedido, o texto da pessoa em 600, o estado escrito à direita, a resposta e uma linha por tarefa, com o motivo sempre junto do que falhou. "Mostrar tudo" abre. Uma resposta tardia não reabre um concluído: a linha "Concluídos" e o menu dizem que há algo novo. Um pedido não sai do lugar ao ser aberto.
- Esperando você: a tarefa e o time em 13, a pergunta em 16 e os botões. Os pedidos vêm por tipo (perguntas, permissões, escolhas de modelo, erros) e, em cada tipo, quem espera há mais tempo primeiro. Quem ninguém sabe desde quando espera vai para o fim, sem hora. "Responder no terminal" é um botão comum. De um líder, só o nome do time.
- **"Fazer o mesmo":** depois de uma escolha de modelo que chegou, se outras tarefas esperam pelo mesmo motivo, o alto da lista diz: "Você escolheu “Trocar para Codex”. Outras 2 tarefas esperam pelo mesmo motivo.", com "Fazer o mesmo nelas…" (comum) e "Agora não" (quieto). Só texto, com uma linha fina embaixo, sem caixa, ícone nem animação, e sem tomar o foco. Em Times, quando Esperando você está fechado, aparece no alto da lista.
- "Fazer o mesmo nelas…" não grava: abre uma linha por tarefa com o que vai acontecer nela, já que o próximo modelo de cada uma pode ser outro, e o foco vai para essa lista. Só "Confirmar nas 2" grava, uma por vez, porque não há como desfazer. Vale o que a pessoa leu: uma tarefa que chega depois não entra. Só entram as que estão na tela: nada de outra organização nem do que ficou para depois. Duas com o mesmo nome levam o time na frente: "loja (CTO), vitrine, Front".
- O resultado fica no mesmo lugar e diz o nome de quem não recebeu: "1 tarefa recebeu a mesma escolha. vitrine, Front ficou como estava: o pedido mudou." Sem certeza, "Não dá para saber se vitrine, Front recebeu", nunca como feita. Ele sai com a próxima escolha, e não se perde se o bloco fechar ou mudar durante o envio.
- Fechada, a oferta acompanha a rolagem, porque a tarefa respondida pode estar longe do alto. Aberta não, nem com menos de 26 em de altura ou 18 em de largura: ela tomaria quase todo o bloco. Com o "Desfazer" de um projeto ou de uma tarefa à vista, ela prende em cima, e ele, logo embaixo; se desfazer foi recusado, só ele prende, porque o motivo pode ser longo. O botão em foco nunca fica atrás dela.

## Menu

- **No alto, sempre à vista:** o logo e o botão de recolher; a organização; a busca; Foco e Completo, um controle só de dois lados.
- **Organização:** uma linha com o ponto da cor, de 8 px, o nome e a seta para baixo. Todas não tem cor: o ponto dela é só o contorno. À direita, em `--espera`, quantos pedidos esperam a pessoa fora da tela: "2 em outra". Abre embaixo uma caixa de 20 rem, fundo `--fundo` e contorno `--borda`, com Todas e cada uma, a da tela com o certo, e depois de uma linha fina "Nova organização" e "Configurar organizações". A cor nunca está sozinha: o nome vem ao lado, e na faixa ele fica no `title`.
- **No meio, só o que rola:** três grupos que abrem e fecham pelo título, com a seta à esquerda. **Telas:** Central, Esperando você, Times e Mapa. **Times:** a árvore, com "+" no título, que abre Novo líder. **Limites:** uma linha por modelo, sem barra, com o nome e "26%" ou "volta às 20:00", e no título o botão que abre o bloco.
- **Embaixo, depois de uma linha fina, sempre à vista:** Blocos e Configurações.
- **Árvore:** líder, tarefa e papel, uma linha cada, aberta desde o começo e ligada por linhas finas em `--linha`. Na linha, o nome, "espera você" em `--espera` se for o caso, o modelo e o sinal; uma tarefa só tem o nome e o sinal. Sem lugar, o modelo some antes de o nome terminar em reticências, inteiro no `title`. Sem o agente, no lugar do modelo está "não voltou", "voltando…", "não avisa o estado", "fechado" ou "sem líder"; entre dois líderes do mesmo tipo no mesmo projeto, o nome do terminal, que dá o lugar ao do projeto se o líder espera a pessoa. Nesse caso, sem lugar, também some o tipo (CTO), antes de o nome ser cortado. O sinal do líder é o dele e, com as tarefas fechadas, o do time inteiro: nada que espera fica escondido.
- **O clique na árvore:** o líder abre o terminal dele ou, sem líder aberto ou se ele não voltou, o grupo em Times; a tarefa, a linha dela; o papel, o terminal ou, sem ele, a linha da tarefa. O `title` diz qual. A pergunta do próprio líder está na linha dele, e não numa linha de tarefa: ela não move o menu. Em Times, é a linha "Pedido do líder". A seta que abre é outro botão. A ordem é a alfabética, com os times sem líder no fim e o botão de abrir um embaixo do nome. Nada muda de lugar, abre ou toma o foco porque um dado chegou.
- **Pelo teclado:** "Pular os times" aparece com o foco, sobre o título do grupo, e leva a Limites.
- **Contagens:** à direita do nome, em fundo `--sobre` de canto redondo. Só a de quem espera a pessoa tem cor, e zero não aparece. Um grupo fechado mostra no título quantos esperam a pessoa, sem os que ela deixou para depois.
- **Escolhido:** a tela aberta e a tarefa escolhida têm uma barra de 3 px em `--destaque` na borda esquerda e `aria-current`. O fundo do item é `--sobre`; o da tarefa, `--destaque-leve`.
- **Foco:** ficam os times que trabalham, esperam a pessoa ou têm retorno novo. Sem nenhum: "Ninguém trabalhando agora.", com **Ver todos**.
- **Busca:** no nome do projeto, no tipo do líder e na sigla e na descrição das tarefas, também das continuações, sem ligar para acento nem maiúscula. Vale mais que o Foco, e um time achado por uma tarefa abre nela. O que se fecha durante uma busca vale só para ela. Com texto nela, o grupo Times aparece aberto, e depois volta como estava. Sem nada: "Nada com esse nome." ou, com uma organização na tela, "Nada com esse nome nesta organização." Esc limpa.
- **Recolhido, ou numa janela com menos de 900 px:** uma faixa de 52 px com os ícones, o "+" e as letras dos times; o nome fica no `title` e para leitores de tela.
- Foco, recolhido, os grupos fechados e o que foi fechado na árvore ficam guardados, e "Voltar ao inicial" não mexe neles. O que foi fechado é do líder com aquele nome de terminal: continua quando ele fecha e volta, e nunca passa a outro líder igual.

## Configurações

Tudo que se ajusta no Dux: Aparência, Organizações, Projetos, Motor, Memória dos agentes e Atualização.

- As seções à esquerda, numa coluna de 10,5 rem, e todas à direita, numa rolagem só, separadas por linha fina. Escolher uma leva até ela na hora, sem animação, com o foco no título. A que está à vista tem a marca de um item do menu e `aria-current`.
- Com menos de 35 rem no bloco, as seções ficam em cima, em linha, e quebram; nunca rolam de lado. Com menos de 26 em de altura, o título do bloco sai.
- O título de uma seção é 16 / 600. O nome de um ajuste é texto comum, e a frase que o explica vem embaixo das opções, em 13 e `--tinta-2`.
- O caminho de um projeto fica embaixo do nome, que só quebra no meio se for maior que a linha.
- Uma linha por organização e por projeto, com os botões quietos à direita; sem lugar, eles descem juntos para baixo do nome. Mudar, criar e apagar uma organização abre ali mesmo.
- Um botão preso diz por quê ao lado dele. "Mover para" com o líder aberto só aparece aqui; em Times ele some.
- **Motor:** "em teste" à direita do título, em 13 e `--tinta-2`. Uma caixa só, com o que ela muda e quantos agentes estão abertos embaixo do nome dela. A marca é o que o núcleo diz, nunca o clique: enquanto muda, a caixa fica presa e diz por quê, e a recusa aparece embaixo, com o foco onde estava.
- **Memória dos agentes:** o que o ai-memory faz, em 13 e `--tinta-2`, e embaixo o estado dele, em frases comuns e sem cor, também quando não responde. A recomendação só aparece se ele não está no computador: por que, e dois passos numerados, cada um com "Copiar" ao lado do nome e o comando embaixo, na letra de código, que quebra a linha e nunca é cortado. "Copiado" ou "Não copiou" aparece ao lado do botão por um instante. "Ver o projeto" e "Conferir de novo" ficam no fim, em todos os estados. Só confere quando Configurações vem à frente e com o clique: enquanto isso, o estado de antes fica, e "Conferindo…" aparece ao lado do botão preso, sem mover os botões.
- O aviso com "Desfazer" fica preso no alto da seção Projetos enquanto ela rola.
- Abre com 60% da largura, para a lista das seções caber ao lado.

## Encerrar um agente

Só no bloco de terminal de um agente do motor do Dux, que diz "Motor do Dux" ao lado do nome. "Encerrar" é quieto, à direita do cabeçalho. Ele pergunta no mesmo lugar, sem caixa nem animação, e diz o que para e quantos papéis param junto; "Encerrar" (comum) e "Voltar" (quieto). O foco vai para a pergunta, nunca para o botão, que um Enter segurado apertaria; Esc volta para onde estava. A recusa fica embaixo da pergunta. Depois de encerrado, o foco fica no cabeçalho.

## Limites

Uma linha por modelo, separada por linha fina: o nome de um lado e o uso do outro, o medidor, o estado e a hora da leitura. Só texto, sem caixa nem cor de fundo.

- **No alto:** "Vale para todas as organizações, neste computador.", em `--t-detalhe` e `--tinta-2`. É ali que a escolha da organização vai entrar, quando cada uma tiver as suas contas.
- **A pausa:** embaixo do uso, a frase "Pergunta antes de usar: 80% nas 5 h, 80% na semana", só com as janelas que o modelo informa, ou "Não pergunta antes de usar.". "Mudar", quieto, no fim da linha. Um modelo sem pausa no Herdr não tem nem a frase nem o botão.
- **Os campos:** "Mudar" troca a frase pela caixa de marcar e por um campo de número para cada janela, com o rótulo escrito antes e "%" depois, na mesma coluna. Um modelo aberto por vez. Sem a caixa marcada, os números saem da tela. "Gravar" é o principal, e "Cancelar", quieto. O erro de um número fica ao lado do campo dele.
- **O que aconteceu:** embaixo da linha do modelo, com "Desfazer" (comum) ao lado e, depois, o que não gravou. A frase e o botão saem se o Herdr mudar o número de novo. Um dado novo não troca o que a pessoa está escrevendo. Se algo não gravou, a frase da pausa que vale volta para cima dos campos.
- **Só as pausas não foram lidas:** "Não deu para ler as pausas", no alto e só aqui, com "Tentar de novo". Os números de uso continuam certos, e nenhuma outra tela fala disso.

## Mapa

Uma faixa por líder aberto, separada por linha fina, com o time inteiro dele por etapa. Quem está parado fica quieto; o que o olho acha primeiro é quem espera, trabalha ou falhou.

| Estado | Nome do papel | Ícone | Escrito |
|---|---|---|---|
| Esperando você | 600, com contorno `--espera` | exclamação | "esperando você" |
| Trabalhando | 600 | anel | há quanto tempo |
| Falhou | 600 | X | o motivo, em `--ruim` |
| Aguardando | 400 | círculo tracejado | o motivo |
| Entregou | `--tinta-2` | certo | para leitores de tela |
| Parado | `--tinta-2` | nenhum | para leitores de tela |

- Só quem espera a pessoa tem contorno. Ele não tira nada do lugar.
- No alto da faixa: o quadrado, o nome, o tipo do líder e o estado dele, com "líder" para leitores de tela.
- Um botão do Mapa diz, com o mouse em cima, o mesmo que ao leitor de tela: o que abre, e de quem.
- Etapas lado a lado, da mesma largura. Com menos de 130 px vezes `--tamanho` para cada uma, menos por linha. Os avulsos são a última coluna.
- O nome da tarefa vai até duas linhas, e inteiro com o mouse em cima, depois de "Ver em Times" quando é botão. Três tarefas por papel e, acima disso, "e mais 2".
- "Mostrar modelos" e "Mostrar parados" ficam no alto, ligados de início. Quem está com a fila aberta fica à vista mesmo com os dois desligados.

O modelo por onde a próxima tarefa do papel começa é um botão quieto embaixo do nome, em `--t-detalhe`, com 24 px de altura mínima e o texto alinhado ao do nome. O sublinhado, em `--borda` e a 3 px do texto, diz que ele abre; com a fila dele aberta, o fundo é `--sobre`. Se o Herdr não começaria por ele agora, o motivo vem escrito: "Codex, sem cota". Com "Mostrar modelos" desligado, só aparecem os que têm motivo.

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

- Uma por vez no Mapa, dentro da faixa, embaixo das etapas e na largura toda, entre duas linhas finas, a `--e2` das etapas. Abre, fecha e muda na hora, sem animação.
- O alcance ("Vale para todos os times, a partir da próxima tarefa.") vem logo abaixo do título, antes de qualquer botão que grava: numa janela baixa, os dois ficam à vista juntos.
- Uma linha por modelo, separadas por `--linha`: posição, nome, situação em `--t-detalhe` e os botões à direita. A lista para em 50 rem vezes `--tamanho`, para o botão não ficar longe do nome. Com menos de 48 em na faixa, a situação e os botões descem para baixo do nome.
- Na fila, os botões vêm nesta ordem: "Usar no lugar do…", "Subir", "Descer" e "Tirar". "Descer" tem o peso de "Subir", e "Tirar" é quieto. "Subir" e "Descer" só aparecem se mudam a ordem que seria gravada, e o único da fila não se tira.
- Tirar da fila do papel um modelo que o Herdr já removeu não tem "Desfazer", e a frase diz por quê: "Velho saiu da fila. Ele não existe mais no Herdr, e por isso não dá para desfazer."
- O resultado ("Claude assume no lugar do Codex.") fica logo embaixo da lista, em `--t-menu` e `--tinta`, com "Desfazer" e, se o escolhido está livre, "Fazer o mesmo em…". Depois vêm "Outros modelos" e, por último, "Quem já está trabalhando ou esperando segue como está." As frases do resultado somem se a fila de que falam muda em outro lugar.
- Os botões que gravam têm a trava de clique de Central e Times: o segundo de um clique duplo não vale, porque outra linha pode ter tomado o lugar. O teclado segue o foco e não espera.
- O foco abre no título, segue a linha que mudou de lugar, também a que foi tirada para "Outros modelos", e volta ao botão do papel com "Fechar" ou Esc. O anel de uma linha cabe na folga entre ela e a vizinha.
