# Limitações conhecidas

## Ao começar o dia

- O Dux só traz líderes de volta quando o núcleo ligou há menos de 10 minutos. Depois disso, use **Trazer de volta** em cada um.
- **Trazer de volta** só escreve num terminal vazio. Com um prompt personalizado que não termina em `$`, `#`, `>` ou `%`, ele diz que o terminal não está vazio: abra o terminal e digite `claude --resume`.
- Se você abrir o Claude à mão num terminal enquanto os líderes voltam, o comando de volta ainda pode ser digitado ali, por até um minuto.
- Se o núcleo reiniciar, ou o Dux for fechado e aberto, no meio de um **Trazer de volta** ou de um líder abrindo, o comando pode ser digitado duas vezes.
- Se o programa que traz os líderes travar, **Trazer de volta** e **Novo líder** ficam presos até você fechar e abrir o Dux.
- Quando esse programa falha, o Dux diz que falhou, mas nem sempre o motivo.

## Em Novo líder

- A primeira mensagem de um líder numa pasta nova só segue depois que você confia na pasta, no terminal. Isso não foi visto com o Claude de verdade: só com um agente falso.
- O aviso "Estes agentes estão trabalhando agora", ao atualizar o Dux Herdr, não lista um CMO ou líder de outra frente aberto pelo Dux. Confira em Times antes de atualizar.
- Um atalho para a mesma pasta conta como outro projeto, como no painel do Herdr.
- Uma primeira tarefa com mais de 30 mil letras é recusada, com o motivo.
- Duas barras invertidas seguidas chegam ao líder como uma: `\\servidor` vira `\servidor`. Escreva caminhos de rede depois, pela Central.
- Nos primeiros 3 minutos depois de o núcleo ligar, **Novo líder** pode responder "Espere os líderes voltarem.", mesmo com todos já de volta.
- A frente de uma subpasta que o Dux não conhece aparece como "sem time", mesmo que tenha um.

## Nas organizações

- Até a 0.8, todas usam as contas deste computador. Os limites, os papéis e os modelos são os mesmos em qualquer uma.
- Elas organizam a tela, e não são uma parede: um agente lê os arquivos que o seu usuário do Windows lê, de qualquer organização.
- Um projeto que o Dux descobre sozinho, aberto pelo Herdr, entra em Pessoal. Use **Mover para**.
- O painel do Herdr continua mostrando todos os times dele juntos.
- Um líder com tarefas abertas em projetos de organizações diferentes aparece em todas, na Central e no Mapa. Um pedido que o Dux não sabe de que projeto é também.
- Um terminal já aberto num bloco continua aberto quando você troca de organização.
- Depois de fechar e abrir o Dux, um retorno que você não viu em outra organização continua na lista, mas sem o "Novo". Se ele já saiu das 8 tarefas mais novas, volta como visto.

## Nas siglas e na árvore do time

- A sigla precisa dos scripts do Dux Herdr que a escrevem. Sem eles, a tarefa aparece com o nome de antes.
- O modelo do líder só aparece para Claude, Codex e Antigravity. O de um Antigravity some depois de o núcleo reiniciar.
- Se você sair do agente e ficar no mesmo terminal, o modelo continua na linha até o Dux se ligar de novo ao Herdr.
- No menu estreito, "não voltou", "voltando…" e "sem líder" somem quando não cabem junto do nome. Ficam o sinal e o texto com o mouse em cima.

## Ao voltar para a 0.7.0

- Os agentes abertos no motor do Dux continuam trabalhando, mas a 0.7.0 não os mostra. Encerre-os antes de voltar.
- A opção do motor do Dux e o "Responder depois" dos agentes dele se perdem.

## Ao voltar para a 0.6.0

- Os projetos continuam na lista, mas as organizações se perdem: a 0.6.0 grava o arquivo sem elas.
- Se o bloco Configurações estiver no seu arranjo, a 0.6.0 não o conhece e abre no arranjo inicial dos blocos.

## Na Central

- As respostas dependem de o líder seguir as regras que vão no fim da mensagem. Se ele não marcar a resposta, o cartão diz que ele parou sem marcar, e o texto fica só no terminal.
- Tarefas pedidas direto no terminal não têm cartão na Central. Elas continuam em Times.
- Duas perguntas numa caixa só, de pedidos diferentes, não são separadas: os dois cartões dizem que o líder tem perguntas no terminal.
- O Dux acompanha todos os pedidos abertos e os 20 concluídos mais novos, e guarda até 200. Os concluídos mais velhos saem primeiro.
- Uma resposta com mais de 256 KB não é copiada para o cartão, e um resumo é cortado em 8 mil letras.
- Se a pasta de uma tarefa refeita for apagada, o cartão pode continuar mostrando a falha da primeira tentativa.
- Se o Herdr reiniciar com um texto por enviar, as caixas dos líderes voltam desmarcadas, para nada ir ao líder errado. Marque de novo.

## No Mapa

- Um papel novo em `.herdr/roles` demora até 30 segundos para aparecer.
- Se dois projetos têm uma tarefa de mesmo nome, e o Herdr reiniciou ou o líder fechou, Times pode acender o papel nos dois. O Mapa olha também a pasta, e na dúvida o põe em "Time não identificado".
- Um agente avulso, sem papel, só aparece se foi um líder que o abriu. Depois de reiniciar o Herdr, ele some do Mapa e continua nos terminais.
- Num líder aberto numa worktree, um papel que roda numa subpasta dela, sem registro de quem o abriu, aparece no time do projeto principal.
- As faixas ficam na ordem do nome. Com muitos times, uma falha pode estar fora da tela: role para ver.

## Nos modelos do Mapa

- A situação dos modelos é relida a cada 5 minutos e ao abrir uma fila. Entre uma leitura e outra, um limite pode acabar sem a tela saber.
- A fila conta com o Dux Herdr de 29/12/2026 ou mais novo, que só pergunta por um pausado na vez dele. Com um mais antigo, a tela pode dizer "assume agora" e o Herdr perguntar antes por um pausado mais atrás.
- Se um segundo modelo foi cadastrado pelo mesmo comando `codex`, o Codex original some da lista de limites do Herdr. Na fila, ele diz "não deu para saber a cota".
- Um modelo do OpenRouter cujo limite acabou de voltar pode aparecer livre até 10 minutos antes de o Herdr perceber.
- Um login feito com o Mapa aberto só aparece ao abrir uma fila ou na leitura seguinte dos limites.
- A troca vale para a próxima tarefa. Uma tarefa que já está à espera de um modelo continua com a pergunta dela.
- O Dux troca a ordem dos modelos, não a versão nem o esforço de cada um.
- Se outro programa gravar o mesmo arquivo de papel no exato instante do clique, a mudança dele pode se perder.
- Um arquivo de papel sem cabeçalho, só de leitura, que é um atalho ou com um nome de modelo mal escrito não é alterado: a tela diz o motivo.
- Fechar a fila enquanto um disco lento ainda grava esconde o aviso, se der erro. Abra de novo para ver a fila que ficou.

## No motor do Dux, em teste

Isto só vale com a opção **Abrir líderes novos no motor do Dux** ligada, em Configurações, Motor, ou com um agente aberto por ela.

- Reiniciar, desligar ou sair do Windows encerra os agentes do motor do Dux. Os líderes do Herdr voltam sozinhos, e os do motor ainda não: abra outro no lugar.
- O painel do Herdr não mostra os times do motor do Dux. Por ele dá para abrir um segundo líder da mesma frente num projeto que já tem um. O Dux confere os dois lados antes de abrir.
- O aviso "Estes agentes estão trabalhando agora", ao atualizar o Dux Herdr, também não conta os agentes do motor do Dux.
- Mesmo com o motor do Dux ligado, os modelos de líder e os scripts dos times vêm do Dux Herdr. Sem a pasta de dados do Herdr, **Novo líder** diz isso e não abre. Sem os scripts, o Dux não lê as tarefas nem os limites, e não arquiva.
- Um texto que você deixou sem enviar segura as mensagens dos outros agentes por 60 segundos sem tecla. Depois disso ele é enviado sozinho, e a mensagem vai em seguida. Isso só vale se a última tecla foi texto.
- Se a última tecla foi cima, baixo, Tab ou outra que pode ter aberto um menu ou trazido um texto antigo, o Dux não aperta Enter: depois dos 60 segundos a mensagem é recusada, e quem mandou é avisado. Isso continua até você enviar, apagar com Ctrl+C ou escrever algo.
- Se o seu Enter não fez o agente trabalhar (só completou um nome ou abriu um menu como o `/model`), as mensagens esperam 60 segundos sem tecla e entram no que estiver aberto. Com o agente já trabalhando, o Dux não tem como saber disso: se você passar mais de 3 segundos sem digitar depois desse Enter, a mensagem pode se juntar ao seu texto.
- Se o tamanho do terminal muda enquanto o agente escreve, o Windows às vezes não entrega algumas linhas, e elas não aparecem nem na tela nem em `hc read`. Quando não dá para ter certeza de que um trecho é o mesmo, o Dux o mostra duas vezes, em vez de arriscar perdê-lo.
- Se você muda o tamanho de um terminal em uso enquanto o agente escreve sem parar, 1 ou 2 linhas em milhares também podem sumir só do bloco. `hc read` tem todas, e fechar e abrir o bloco as traz.
- Ao estreitar um terminal, linhas com emoji que ficam uma coluna mais largas que a tela podem sumir ou se repetir no bloco: ele conta alguns emojis como uma coluna, e o Windows, como duas. `hc read` tem todas, e fechar e abrir o bloco as traz.
- Com o computador muito ocupado, o fim da resposta de um agente pode chegar depois do aviso de que ele terminou.
- O fim da tela de um agente que terminou some depois de um dia. Com o Dux fechado, o texto sai na próxima vez que ele abrir.
- Um terminal que nunca avisou o estado dele, como um terminal comum, não recebe mensagens de `hc send`: pode haver nele uma pergunta que o Enter aceitaria. A mensagem espera um minuto pelo primeiro aviso e então é recusada, e quem mandou é avisado.
- Se um agente faz uma pergunta no instante em que uma mensagem chega, o texto dela pode ficar na caixa dele, sem ser enviado. Quem mandou recebe o aviso para conferir. Se a mesma mensagem for mandada de novo, o Dux só aperta o Enter. Se a pergunta tiver engolido o texto, esse segundo envio responde que foi enviado sem que a mensagem tenha chegado: quem mandou deve olhar o terminal antes.
- Se o computador reiniciar com o motor desligado e um agente ainda aberto nele, esse agente não aparece até você ligar o motor.
- Desinstalar o Dux não encerra os agentes do motor nem apaga a pasta `%LOCALAPPDATA%\dux\motor`. Encerre os agentes antes de desinstalar, e depois apague a pasta.
- Em `hc run`, o Git troca o que parece caminho do Linux antes de o programa receber: `/resume` chega como `C:/Program Files/Git/resume`. Acontece também com `rota=/api/login`, `--add-dir=/tmp/x`, `a/b:/c`, `"/x"`, `@/x` e um texto que começa com `(/api/x)`. Uma frase com `/api/login` no meio, um endereço da web e um texto de várias linhas chegam iguais.
- Um programa que lê o teclado em bytes recebe `��` no lugar de um emoji: é um limite do terminal do Windows. Claude, Codex, Antigravity e OpenCode receberam os emojis certos.
- Na última coluna do terminal, um símbolo como ⚠️ aparece estreito em `hc read`.
- Num programa que só entende o mouse no formato antigo (sem SGR), um clique depois da coluna 95 chega errado: o próprio terminal do Windows troca o número da coluna por outro símbolo.
- Se o Windows não deixa um agente se soltar de quem o abriu, ele fecha junto com o Dux. O terminal dele avisa: "Este agente fecha junto com o Dux."
- Se o Herdr sai do computador com um agente dele ainda na última lista que o Dux leu, o Dux não abre líder nem arquiva até o Herdr voltar ou o Dux ser fechado e aberto.
- Um agente que cai, ou é encerrado à força junto com o programa que segura o terminal dele, não deixa o fim da tela guardado.
- Um programa aberto por um agente que pede ao Windows para sair do grupo de processos dele (`CREATE_BREAKAWAY_FROM_JOB`) recebe "Acesso negado".
- Se o programa que segura um terminal for encerrado à força bem quando o agente abre outro programa, esse outro pode ficar parado e prender a pasta dele até você encerrá-lo no Gerenciador de Tarefas.
- O motor do Dux só existe para o Windows.

## Na memória dos agentes

- O Dux não liga nem conserta o ai-memory: só diz como ele está. Se ele parou, o caminho é o próprio ai-memory.
- "Não respondeu em 20 segundos" pode ser só o computador ocupado. Espere um pouco e use **Conferir de novo**.
- "Funcionando" quer dizer que o ai-memory respondeu. As anotações podem estar entrando devagar: a linha "esperando para entrar" mostra a fila. Uma fila com agentes trabalhando é normal, porque o ai-memory junta as anotações e as entrega aos poucos. Se ela só cresce, algo está errado.
- O Dux procura o `ai-memory.exe` no `PATH` e na pasta do instalador oficial. Um ai-memory que só existe no WSL ou no Docker aparece como "Não achei".
- Se você o instalar com o Dux aberto e por outro caminho, como o Scoop, o Dux pode só achá-lo depois de fechado e aberto.
- Se uma pasta do `PATH` está num disco de rede fora do ar, a procura pode gastar os 20 segundos. O Dux então diz que o ai-memory "está ligado ou abrindo", mesmo que ele não esteja instalado.
- No Windows, o projeto do ai-memory ainda chama o suporte de experimental. O programa dele não é assinado, e um antivírus pode barrá-lo: o projeto conta um caso com o Bitdefender.

## Nos limites

- A pausa só existe para o Claude, o Antigravity e o Codex. Os outros modelos não têm **Mudar**.
- Ela não para ninguém: faz o Herdr perguntar antes de abrir a próxima tarefa com aquele modelo. Quem já trabalha continua, e não há um "pausar agora".
- Fechar o bloco no meio de uma gravação esconde o resultado, tenha dado certo ou não. Abra Limites de novo para ver o número que ficou.
- Com um Dux Herdr antigo, que não tem as pausas, Limites diz que o script "falhou (código 64)". Atualize o Dux Herdr. O uso de cada modelo continua aparecendo.
- O script do Herdr que grava as pausas não tem trava. Se você mudar uma pausa no Dux e outra no painel do Herdr no mesmo instante, vale a última gravação. A tela relê logo depois e mostra a que ficou.

## Ao arquivar uma tarefa

- Só as 20 arquivadas mais novas aparecem, somando todos os projetos. As outras continuam em `.herdr/runs/_arquivo`, na pasta do projeto.
- Com mais de 8 tarefas abertas, uma rodada antiga que não aparece na lista não vai junto quando você arquiva a tarefa, e a tela não avisa.
- Se uma tarefa tem várias rodadas e um programa segura os arquivos delas, trazer tudo de volta ao lugar pode passar de 5 segundos. A tela diz que o disco não respondeu, mas a volta termina: confira a lista.
- Fechar Times no meio de uma gravação esconde o resultado e o "Desfazer". A tarefa está em Arquivadas, ou continua na lista.
- Um papel que está sendo chamado naquele exato segundo não é visto, porque o Herdr ainda não gravou a tarefa dele no disco. Isso também vale ao arquivar pelo Herdr.
- Um papel que foi chamado e não entregou impede de arquivar por até 12 horas, enquanto o líder que o chamou estiver aberto. Depois disso, ou sem esse líder, a tarefa conta como largada.
- Se você responder a uma pergunta de modelo mais de 12 horas depois de a tarefa ser chamada, ou com o líder dela fechado, espere o terminal abrir antes de arquivar: nesses segundos o Dux não vê que alguém vai trabalhar nela.
- Uma tarefa esperando o limite voltar, de um papel que fechou no meio, impede de arquivar por até 8 dias depois da pergunta.

## Ao repetir uma escolha de modelo

- **Fazer o mesmo**, nas tarefas que esperam um modelo, não tem "Desfazer": o Herdr abre o agente logo depois. Por isso o Dux mostra antes o que faz em cada uma.
- Com o bloco Times estreito, em que a lista e a tarefa se revezam, a oferta só aparece ao voltar para a lista.

## No resto do app

- O Codex não avisa quando faz uma pergunta de múltipla escolha no modo Plan: ele continua como "trabalhando". Essa pergunta só se vê no terminal dele.
- Com três blocos lado a lado numa janela de 640 px e a letra "Muito maior", os títulos de Times quebram no meio da palavra.
- No menu recolhido, um time que espera você não tem marca própria: veja o número em "Esperando você".
- A cor de um projeto segue a ordem da lista. Tirar um projeto muda a cor dos que vieram depois dele.
- Com o Dux aberto, o Windows não deixa renomear nem mover a pasta de um projeto observado. Feche o Dux, ou tire o projeto da lista (só sai um projeto sem líder aberto nem tarefa por terminar).
- Tirar um projeto tira também as frentes dele, as subpastas diretas com um time próprio (`.herdr/team.md`). O que estiver mais fundo fica na lista.
- A lista tem no máximo 8 tarefas ativas e 20 arquivadas, somando todos os projetos: é o corte do `herdr-runs`. As tarefas nas worktrees de um projeto tirado da lista não aparecem, mas ainda contam nas 8. Com 8 ativas, uma escolha de modelo não diz o time: outra tarefa com o mesmo nome pode estar fora da lista.
- Se o disco de um projeto parar de responder, as tarefas aparecem sem a hora dos relatórios até ele voltar.
- O Dux não sabe que uma janela de outro programa estava em cima dele. Para um clique duplo no X dela não cair num botão de resposta, o mouse que entra no Dux já em cima de um botão desses também espera meio segundo. Essa proteção existe, mas só foi testada com eventos simulados, e não com janelas de verdade uma em cima da outra.
- A CSP só vale no app compilado, não no `tauri dev`.
- Num conjunto de várias perguntas, o painel continua mostrando a primeira. Depois de respondê-la, continue no terminal.
- Uma pergunta com opções do Antigravity pode aparecer sem os botões. Responda no terminal.
- Permissões, logins e avisos de confiança se respondem no terminal, de propósito.
- Ao mudar o tamanho de um terminal, o fim de uma linha longa, cortada pelo alto da tela, pode aparecer duas vezes. Se o tamanho mudar com um programa de tela cheia aberto, a tela inteira de antes dele pode se repetir quando ele fechar. Nada some, e fechar e abrir o bloco tira a repetição.
- Só vendo um terminal do Herdr que outra janela alarga, linhas longas podem se repetir. E se ele muda de tamanho com o agente escrevendo sem parar, 1 linha em milhares pode sumir do bloco. `hc read` tem todas. Já era assim na 0.7.0.
- Estreitar um terminal com o histórico rolado para cima pode levar a vista para um ponto mais antigo, se as linhas são longas. Role até onde estava.
- No terminal, Ctrl+clique só abre os links que o programa marca como link. Um endereço escrito como texto comum não abre.
- O Dux liga o Herdr core parado sozinho uma vez só, ao abrir. Depois disso, só o "Tentar de novo" liga.
- Abrir o Dux de novo enquanto ele ainda está fechando pode não abrir nada. Abra outra vez.
