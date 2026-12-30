# Decisões do visual

## Na 0.6.0: lista e detalhe

O visual das versões 0.2 a 0.5 foi trocado. Três versões foram postas lado a lado, e ficou a de lista e detalhe. Os motivos:

1. **Os retornos se perdiam.** Com vários times, um cartão por tarefa obrigava a rolar e abrir um por um. Numa lista, cada tarefa é uma linha, e a inteira fica ao lado. Custo: numa janela estreita, lista e detalhe se revezam.
2. **Blocos grandes de cor, caixa em volta de tudo e letra própria** davam cara de modelo pronto. Agora é texto, linha fina e a letra do Windows; a cor fica em pontos pequenos e sempre com a palavra ao lado. Custo: menos personalidade à primeira vista.
3. **A forma dos cartões saiu de Aparência,** porque não há mais cartões em Times. Custo: quem tinha escolhido uma forma perde essa escolha.
4. **A linha escolhida em Times não muda sozinha** quando chega um dado novo, e nada toma o foco. Custo: um pedido novo pode chegar sem abrir; o menu conta.

## Na 0.2.0

Alguns itens valem só até a 0.5: o 3, o 4 e o 9 falam dos cartões e do ponto do menu, que não existem mais.

O guia está em `MASTER.md`. Aqui fica o que foi decidido na construção, com o custo se a decisão estiver errada.

1. **Os pedidos ficam dentro do bloco Times, na mesma rolagem.** Com ninguém esperando, sobra uma linha só, em vez de um bloco vazio. Com o bloco "Esperando você" aberto à parte, Times não repete os pedidos. Custo: um pedido novo empurra os times para baixo. Os botões que respondem ficam travados por meio segundo quando isso acontece.
2. **"Esperando você", no menu, leva ao primeiro pedido da tela**, e não ao mais antigo de todos: a lista põe perguntas antes de permissões, escolhas de modelo e erros. O foco vai para o pedido, nunca para um botão dele. Custo: um erro antigo pode ficar abaixo de uma pergunta nova.
3. **A linha de fases tem um traço por papel,** e só fica verde com um relatório desta rodada que não reprovou. Um papel que está em mais de uma execução aparece como está na mais nova. Custo: nenhum.
4. **O ponto de um time no menu fica azul também com uma tarefa em revisão ou refazendo,** mesmo com o líder parado. O menu escreve o estado do time; ao lado do nome do time, no bloco, o estado escrito é o do líder. Custo: os dois podem dizer coisas diferentes.
5. **Letra do Windows em vez de uma embutida:** é feita para ler em tela, e o instalador não carrega nada a mais. Custo: no Windows 10 ela vira a Segoe UI comum.
6. **O destaque da pessoa pode coincidir com o azul de "rodando" ou o verde de "entregue".** O estado escrito resolve. Custo: menos separação por cor nesses dois casos.
7. **Relatórios, terminais e Aparência abrem numa coluna à direita,** com 35% da largura. Custo: a pessoa alarga se quiser mais.
8. **Fechar o Dux conta como visita se pelo menos um cartão ficou à vista por 1 s,** e vale para todos. Custo: uma entrega mais embaixo, que a pessoa não rolou até ver, pode voltar sem "Novo".
9. **Uma tarefa que passa a esperar a pessoa sobe para o começo do time dela,** e a rolagem pode acompanhar esse cartão. Custo: a lista se mexe nesse caso. Os botões que respondem e "Marcar como visto" ficam travados por meio segundo.
10. **Uma falha numa tarefa mais velha que a do estado do cartão aparece como "rodada anterior",** e não em vermelho. Custo: nenhum.
