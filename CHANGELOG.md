# O que mudou no Dux

A mais nova primeiro. O `publicar.sh` usa a seção de cada versão como o texto da release.

## 0.7.2

31/12/2026. Veja se a memória dos seus agentes está funcionando. Ela vem do [ai-memory](https://github.com/akitaonrails/ai-memory), um projeto do Akita, com licença MIT, que guarda o que os agentes fazem. Quem assume uma tarefa sabe onde o outro parou.

- **Memória dos agentes,** em Configurações, diz se o ai-memory está funcionando, com a versão dele e quantas anotações esperam para entrar. Se ele está instalado e não responde, a tela diz isso, e o motivo quando há um.
- **Conferir de novo** pergunta outra vez. Fora desse botão, o Dux só confere quando Configurações vem à frente.
- **Se você não tem o ai-memory,** a mesma seção diz o que ele dá e mostra os dois comandos para instalar, cada um com **Copiar**. **Ver o projeto** abre a página dele.
- **Uma recomendação em Novo líder,** só para quem não tem. **Conhecer** leva à seção, e **Agora não** tira a linha. Depois da sua resposta, ela não volta. Abrir um líder depois de ver a linha também conta como resposta.
- **É opcional.** Sem o ai-memory, nada muda no Dux. O Dux não instala, não liga e não muda nada nele.

## 0.7.1

31/12/2026. Mude quando um modelo pergunta antes de ser usado, guarde as tarefas que já acabaram e, se quiser, teste o motor do próprio Dux.

- **A pausa de cada modelo,** em Limites. Cada um diz a partir de quanto do limite o Herdr pergunta antes de usá-lo, como "80% nas 5 h, 80% na semana". **Mudar** troca as porcentagens, ou desliga a pergunta, com **Desfazer**. Vale a partir da próxima tarefa, para todas as organizações deste computador.
- **Arquivar,** no fim de uma tarefa em Times, tira ela da lista. Nada é apagado, e **Desfazer** traz de volta. Com alguém trabalhando nela, o Dux não arquiva e diz quem é.
- **Arquivadas,** no fim da lista de Times, mostra as guardadas. **Restaurar** devolve a tarefa inteira.
- **Descer** e **Tirar,** na fila de modelos de um papel, no Mapa. Antes só dava para subir e acrescentar.
- **Repetir uma escolha.** Se várias tarefas param pelo mesmo motivo e você escolhe um modelo para uma, o Dux oferece **Fazer o mesmo** nas outras. Antes de confirmar, você vê o que acontece em cada uma.
- **Nada do Herdr é pisado.** Se a pausa, a fila ou a tarefa mudou no painel do Herdr enquanto você decidia, o Dux não grava por cima: ele avisa e mostra como está agora.

O motor do Dux, em teste:

- **O próprio Dux abre e mantém os agentes,** sem passar pelo núcleo do Herdr. A opção fica em **Configurações**, **Motor**: **Abrir líderes novos no motor do Dux**. Ela vem desligada. Os papéis vão junto com o líder, e quem já está aberto continua onde está.
- **Fechar ou atualizar o Dux não para ninguém.** Os agentes do motor continuam trabalhando, e o Dux novo mostra os que a versão anterior abriu.
- **Os dois motores numa lista só.** Times, o Mapa, a Central e Esperando você mostram juntos os agentes do Herdr e os do motor do Dux. Se um dos dois cai, os agentes do outro continuam respondendo.
- **Encerrar,** no terminal de um agente do motor do Dux, fecha o agente e todos os que ele abriu. O Dux pergunta antes.
- **Com a opção desligada,** os líderes continuam abrindo no Herdr, como antes.
- **O que ainda vem do Dux Herdr,** com a opção ligada ou não: os modelos de líder e os scripts dos times. E um líder do motor do Dux ainda não volta sozinho depois de reiniciar o computador. Antes de ligar, leia as [limitações](docs/limitacoes.md).

Também corrigido:

- Num terminal em uso, aumentar a altura do bloco apagava linhas do histórico.
- Diminuir a janela na largura e na altura juntas podia deixar metade do terminal vazia.

## 0.7.0

30/12/2026. Separe os times pessoais dos da empresa, e veja o time inteiro de uma vez.

- **Organizações.** No alto do menu, escolha **Pessoal**, outra que você criar (**Nova organização**), ou **Todas**. O menu, a Central, Times, o Mapa e Esperando você mostram só a escolhida, e a escolha fica guardada.
- **Ninguém fica esquecido.** Se há pedido esperando você em outra organização, a troca mostra quantos são, sem o nome do projeto.
- **O pedido vai para quem está na tela.** Um líder marcado que é de outra organização não recebe, e a tela avisa.
- **Marcar como visto** numa organização não marca o que chegou de novo nas outras.
- **Mover para,** em Times ou em Configurações, leva um projeto para outra organização, com **Desfazer**. O líder dele precisa estar fechado.
- **Um projeto novo** entra na organização que está na tela. Em "Todas", o Dux pergunta.
- **Configurações,** num lugar só: **Aparência**, **Organizações**, **Projetos** e **Atualização**. Em Projetos você move, tira da lista e devolve. Em Aparência há o **Tamanho do texto do terminal**, que vale na hora em todos os terminais, inclusive os abertos.
- **O time inteiro à vista.** A árvore do menu nasce aberta: líder, tarefa e papel, com o modelo e um sinal de estado. O que você fecha continua fechado. Em Times, o líder fica numa linha só, e a tarefa escolhida e as que andam ou esperam você mostram os papéis.
- **Siglas.** Cada tarefa aparece pelo código curto dela, como `uxui-review-R05.2-261229`: a tarefa, a vez dela no projeto, a rodada de correção e o dia. A descrição aparece com o mouse em cima. Na tarefa aberta, um clique na sigla copia. A busca do menu acha pela sigla e pela descrição.

Também corrigido:

- Depois de o núcleo reiniciar, Times podia mostrar uma tarefa com o líder errado, ou o agente de outro projeto numa tarefa de mesmo nome.

**Se você já usava o Dux:**

- Tudo começa em Pessoal, e nada muda nos seus projetos até você criar outra organização. Por enquanto, todas usam as contas deste computador: login, limites, papéis e modelos separados vêm depois.
- O bloco **Aparência** agora é **Configurações**, e **Procurar atualização** saiu do menu Blocos para lá.
- A pergunta do próprio líder não tem mais uma linha na árvore do menu: a linha dele diz "espera você".
- As siglas precisam dos scripts do Dux Herdr que as escrevem. Sem eles, a tarefa continua com o nome de antes.
- Se voltar para a 0.6.0, leia antes as [limitações](docs/limitacoes.md).

## 0.6.0

Comece o dia pelo Dux: ele liga tudo, traz os líderes de volta e abre líderes novos. E o visual é outro.

- **Tudo volta sozinho.** Ao abrir, o Dux liga o núcleo e traz de volta os líderes que o desligamento interrompeu, com a conversa deles. Cada um diz "voltando…", "abrindo…" ou "não voltou", e **Trazer de volta** resolve o último.
- **Novo líder,** no "+" do menu. Escolha CTO, CMO ou outra frente, o projeto e, se quiser, a primeira tarefa. Num time sem líder, **Abrir CTO** faz o mesmo com um clique.
- **Times em lista e detalhe.** À esquerda, uma linha por tarefa; à direita, a tarefa inteira: o que perguntaram, o que cada papel entregou e o campo para falar com o líder.
- **O menu virou uma árvore:** times, tarefas e papéis, com busca. **Foco** mostra só quem trabalha, espera você ou tem retorno novo.
- **Visual novo,** nos dois temas: menos caixas, uma letra só, a do Windows, e a cor em pontos pequenos. Cada projeto tem a sua.
- **Projetos com o mesmo nome** agora dizem a pasta: "site, em clienteB".

Também corrigido:

- Um agente parado numa pergunta podia aparecer sem a pergunta, só com "Abra o terminal para ver", dependendo da época do ano.
- Depois de reiniciar o PC, um papel interrompido logo no começo virava um pedido falso em "Esperando você".
- Com muitos times, as telas ficaram mais leves.

**Se você já usava o Dux:** os seus blocos, ajustes e textos por enviar continuam. A forma dos cartões saiu de Aparência, porque não há mais cartões em Times. O Dux Herdr não precisa ser atualizado para esta versão.

## 0.5.1

Um modelo pausado no fim da fila não atrapalha mais quem está livre.

- **"Assume agora" aparece mesmo com um pausado mais atrás.** O Herdr só pergunta por ele quando chega a vez dele.
- Precisa do Dux Herdr de 29/12/2026 ou mais novo: no painel do Herdr, clique em **Atualizar**.

## 0.5.0

Acabou o limite de um modelo? Troque o modelo do papel pelo Mapa.

- **Cada papel mostra o modelo com que começa,** e o motivo quando ele não pode: "Codex, sem cota".
- **Um clique no modelo abre a fila do papel,** com a situação de cada um: sem cota e quando volta, pausado, perto do limite, sem login ou removido. "Assume agora" aponta quem o Herdr vai abrir.
- **"Usar no lugar do Codex"** põe outro modelo logo atrás dele. Ele assume enquanto o Codex está parado, e o Codex volta sozinho quando o limite voltar.
- **"Fazer o mesmo em UI/UX"** repete a troca nos papéis do time que pararam pelo mesmo motivo. **"Desfazer"** volta tudo.
- **"Subir" e "Acrescentar"** arrumam a fila antes de faltar limite.
- **Antes dos botões está escrito até onde a troca vale:** todos os times, num papel comum, ou só aquele projeto. Ela começa na próxima tarefa, e quem já está trabalhando segue como está.
- **"Mostrar modelos"** esconde os nomes e deixa só os que têm problema.

O Dux muda só a linha dos modelos no arquivo do papel. Se o arquivo mudou enquanto a fila estava aberta, ele não grava e mostra a de agora.

**Se você já usava o Dux:** não precisa mudar nada. Os papéis continuam com os modelos de antes até você clicar.

## 0.4.0

O Mapa do time: veja de uma vez quem faz o quê em todos os times.

- **Uma faixa por time,** com todos os papéis dele, separados por etapa. Dá para ver quem trabalha e há quanto tempo, quem espera você, quem falhou e quem está livre.
- **Cada clique leva ao lugar certo:** a tarefa abre o cartão dela em Times, o papel abre o terminal, e "espera você" tem o botão que leva à pergunta. Passe o mouse para ler o que vai abrir.
- **As faixas não mudam de lugar** quando alguém começa ou termina.
- **"Mostrar parados"** esconde quem está livre, e a escolha fica guardada.
- **Sem palpite:** se não dá para saber de que time um papel é, ele aparece em "Time não identificado", no fim.

Também corrigido, em Times e na Central:

- Dois projetos com uma tarefa de mesmo nome não acendem mais o papel um do outro, e "Ver o que ele espera" abre a pergunta do projeto certo.
- Um papel que ainda trabalha na parte antiga de uma tarefa continuada não some mais.
- Um líder aberto numa worktree tem o mesmo nome em todas as telas.
- Ao trocar de aba e voltar, cada bloco continua no ponto em que você parou.

**Se você já usava o Dux:** o seu arranjo de blocos não muda. Abra o **Mapa** pelo menu à esquerda.

## 0.3.0

A Central: escreva um pedido e receba cada resposta no cartão dele.

- **Um pedido, um cartão.** Escreva a um ou mais líderes, e o estado, as respostas, as tarefas e os resumos daquele pedido ficam juntos, sem se misturar com os outros.
- **Dá para pedir com o líder ocupado.** O cartão diz quando ele está no meio de outra coisa.
- **"Falar deste pedido"** continua a conversa dentro do cartão. Se o líder fechou e você abriu outro na mesma pasta, a mensagem vai para o novo.
- **Quem espera você vem primeiro,** com a pergunta escrita no cartão.
- **Nada vai sozinho nem duas vezes.** Se o Dux não tem certeza de que a mensagem chegou, ele diz "Não sei se chegou" e não manda de novo. Um líder parado numa pergunta ou permissão não recebe nada: o cartão diz por quê, com "Tentar de novo".
- **O que você escreve fica guardado** até enviar, mesmo fechando o Dux.
- **Tarefa aberta mais completa,** na Central e em Times: o resumo do líder, o plano, e o que foi pedido e o que voltou de cada papel, rodada por rodada.

**Se você já usava o Dux:** o seu arranjo de blocos não muda. Abra a **Central** pelo menu à esquerda. Atualize também o Dux Herdr, senão as tarefas e os resumos não chegam aos cartões; a Central avisa quando ele é antigo.

## 0.2.0

Visual novo, mais sóbrio, e tudo o que importa numa tela só.

- **Menu lateral** com quem espera você, um atalho para cada time e o uso de cada modelo. Numa janela estreita, vira uma faixa de ícones.
- **Os pedidos aparecem no alto do bloco Times**, com os botões que respondem. "Esperando você" e "Limites" continuam podendo ser blocos separados, pelo menu "Blocos".
- **Um cartão por tarefa:** as fases em linha, o último retorno, quem o escreveu, e os botões Terminal e Relatório sem precisar abrir o cartão.
- **Cores com um trabalho cada:** laranja para o que espera você, azul para o que está rodando, verde para o que foi entregue. O estado continua sempre escrito.
- **O botão Terminal de um cartão leva primeiro a quem espera você,** depois a quem está trabalhando.
- **"Marcar como visto" também é protegido contra clique por engano,** e um pedido que chega não empurra a lista que você está lendo.
- **Uma entrega só conta como vista quando um cartão apareceu na tela.** Antes, bastava o bloco Times estar aberto.
- No menu, um modelo sem login ou pausado diz isso, em vez de só a porcentagem.
- **Letra do Windows** (Segoe UI Variable) em todo o app. A do logo fica só no logo.
- **Barra de baixo** com a ligação com o Herdr, quantos agentes trabalham, a versão e o botão de atualizar.
- Em Aparência, saíram a forma "Chaves" e a letra "National Park". Quem usava uma delas passa para a inicial; os outros ajustes ficam como estavam.
- Um arranjo de blocos guardado antes abre como estava. "Voltar ao arranjo inicial", em "Blocos", mostra o novo.

## 0.1.1

- O Dux procura as atualizações no endereço novo do repositório, `matheusdgc/dux`.

## 0.1.0

Primeira versão, com instalador e atualização automática.

- **Esperando você:** perguntas, permissões, escolhas de modelo e erros dos agentes. Uma pergunta com opções se responde com um clique, protegido contra clique por engano.
- **Times:** as tarefas de cada líder, com o estado e o retorno mais novo de cada papel desde a última visita.
- **Limites, relatórios e terminais** em blocos que podem ser arrastados, fechados e abertos de novo.
- **Aparência:** tema, cor de destaque, letra, tamanho, espaço, forma, cantos e movimento.
