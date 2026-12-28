# Limitações conhecidas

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
- Aberto pelo Mapa, o último cartão de Times pode ficar com a base um pouco cortada. Role para ver o resto.

## Nos modelos do Mapa

- A situação dos modelos é relida a cada 5 minutos e ao abrir uma fila. Entre uma leitura e outra, um limite pode acabar sem a tela saber.
- Se há um modelo pausado em qualquer lugar da fila, o Herdr pergunta antes de começar, mesmo com o primeiro livre. Por isso ninguém aparece com "assume agora" nesse caso.
- Se um segundo modelo foi cadastrado pelo mesmo comando `codex`, o Codex original some da lista de limites do Herdr. Na fila, ele diz "não deu para saber a cota". Se ele estiver pausado e atrás de um livre, a tela pode dizer "assume agora" e o Herdr perguntar antes.
- Um modelo do OpenRouter cujo limite acabou de voltar pode aparecer livre até 10 minutos antes de o Herdr perceber.
- Um login feito com o Mapa aberto só aparece ao abrir uma fila ou na leitura seguinte dos limites.
- A troca vale para a próxima tarefa. Uma tarefa que já está à espera de um modelo continua com a pergunta dela.
- O Dux troca a ordem dos modelos, não a versão nem o esforço de cada um.
- Se outro programa gravar o mesmo arquivo de papel no exato instante do clique, a mudança dele pode se perder.
- Um arquivo de papel sem cabeçalho, só de leitura, que é um atalho ou com um nome de modelo mal escrito não é alterado: a tela diz o motivo.
- Fechar a fila enquanto um disco lento ainda grava esconde o aviso, se der erro. Abra de novo para ver a fila que ficou.

## No resto do app

- Com o Dux aberto, o Windows não deixa renomear nem mover a pasta de um projeto observado. Feche o Dux, ou tire o projeto da lista (só sai um projeto sem líder aberto nem tarefa por terminar).
- Tirar um projeto tira também as frentes dele, as subpastas diretas com um time próprio (`.herdr/team.md`). O que estiver mais fundo fica na lista.
- A lista tem no máximo 8 tarefas ativas e 20 arquivadas, somando todos os projetos: é o corte do `herdr-runs`. As tarefas nas worktrees de um projeto tirado da lista não aparecem, mas ainda contam nas 8. Com 8 ativas, uma escolha de modelo não diz o time: outra tarefa com o mesmo nome pode estar fora da lista.
- Se o disco de um projeto parar de responder, as tarefas aparecem sem a hora dos relatórios até ele voltar.
- O Dux não sabe que uma janela de outro programa estava em cima dele. Para um clique duplo no X dela não cair num botão de resposta, o mouse que entra no Dux já em cima de um botão desses também espera meio segundo. Essa proteção existe, mas só foi testada com eventos simulados, e não com janelas de verdade uma em cima da outra.
- A CSP só vale no app compilado, não no `tauri dev`.
- Num conjunto de várias perguntas, o painel continua mostrando a primeira. Depois de respondê-la, continue no terminal.
- Uma pergunta com opções do Antigravity pode aparecer sem os botões. Responda no terminal.
- Permissões, logins e avisos de confiança se respondem no terminal, de propósito.
- No terminal, Ctrl+clique só abre os links que o programa marca como link. Um endereço escrito como texto comum não abre.
- Com o Herdr core parado, o Dux não o liga sozinho: só o "Tentar de novo" liga.
- Abrir o Dux de novo enquanto ele ainda está fechando pode não abrir nada. Abra outra vez.
