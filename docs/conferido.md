# O que foi conferido no Dux

22 a 31/12/2026, Windows 11, hc 0.1.23, com o app compilado em modo debug.

## Na 0.7.2

A memória dos agentes, no Dux instalado, numa cópia com outro nome e dados separados, com um ai-memory de mentira:

- Os quatro estados: funcionando, com e sem fila; sem resposta, aos 20 segundos; parado, com o motivo; e sem o programa, com os dois comandos.
- Instalar o ai-memory com o Dux aberto e clicar em "Conferir de novo": a seção passou a "Funcionando", e os comandos saíram.
- Com o ai-memory travado, fechar o Dux, matar o processo dele e instalar uma versão por cima: nenhum processo sobrou. Fechar só Configurações: ele acabou aos 20 segundos.
- Doze idas e voltas à aba com doze cliques: nunca dois processos ao mesmo tempo. Com a aba escondida, nenhum.
- A linha em Novo líder: "Conhecer", "Agora não" e abrir um líder depois de vê-la valem como resposta, e ela não volta depois de fechar e abrir o Dux. Quando ela chega, nenhum botão anda, em 13 tamanhos de janela.
- Da 0.7.1 para a 0.7.2 com cinco terminais no motor, e de volta: os mesmos processos, aparência e projetos. Na volta, só a resposta à recomendação se perde.
- De 320 a 1920 px, claro e escuro, com a letra Normal e a "Muito maior": nada cortado.
- Um ai-memory de verdade, versão 3.4.4, respondeu à mesma pergunta que o Dux faz, em 0,2 e 2 segundos, com a versão e a fila.

Não conferido: a janela minimizada de verdade, que ao voltar deve conferir de novo; o botão de atualizar no meio de uma conferida; um leitor de telas de verdade.

## O motor do Dux, na 0.7.1

Com agentes falsos, em pastas temporárias. Nada disto usou um agente de verdade.

O app com o motor, sem a janela e com um Herdr falso ao lado:

- Com a opção desligada, a pasta do motor nem é criada. Ligada, um líder abre no motor, aparece na lista e mostra a tela. Pedir o mesmo líder de novo devolve o que já está aberto. Desligada outra vez, ele continua, e se encerra pelo Dux. Quando o último agente termina, o vigia dos scripts e as ligações do Dux com o motor saem em segundos, e não voltam.
- Trocar de versão com um agente trabalhando, dez vezes seguidas: ele seguiu no mesmo processo, escrevendo sem pular linha. O agente seguinte abriu na versão nova. Ela leu e encerrou o antigo, e só então a versão velha saiu do disco.

As telas, num navegador sem janela, com núcleo falso e dados inventados, em 1280, 640 e 320 px, nos dois temas:

- Com a opção desligada, Times, Mapa, Central e o terminal ficaram com a imagem igual à de antes do motor. Só Configurações muda.
- Enter segurado e clique duplo em "Encerrar" não encerram; um clique na pergunta, sim.
- Com um dos dois motores fora, ou sem o Herdr no computador, os agentes do outro continuaram nas telas.

O Dux instalado pelo instalador, numa cópia com outro nome e dados separados, com um Herdr falso ao lado:

- Quem só atualiza: os dados feitos pela 0.7.0 abriram iguais. O Dux abriu no mesmo tempo que a 0.7.0, de 0,75 a 0,90 s.
- Um líder no motor chamou dois papéis, e os três apareceram em Times, no Mapa e no menu, ao lado dos times do Herdr. Um pedido da Central a líderes dos dois motores chegou uma vez a cada um.
- Fechar o Dux, matar o processo dele e instalar uma versão por cima, com os agentes escrevendo: os mesmos agentes e processos, sem linha perdida.
- Desligar a opção: o próximo líder abriu no Herdr, e o último processo do motor saiu 8,5 s depois do último líder, com o vigia dos scripts aberto.
- Encerrar um líder: a pergunta contou todos os agentes que ele abriu, e todos pararam em menos de 1 s.
- Um motor cai de cada vez: os agentes do outro seguiram na tela e recebendo mensagens, e a ligação voltou sozinha em 4 a 5 s.
- Sem o Herdr no computador: abrir um líder, chamar papéis, a Central, arquivar e mover projetos funcionaram.
- 20 terminais abertos: 2,6 MB do motor em cada um, mais 1,4 MB do terminal do Windows. Uma tecla aparece em menos de 0,1 s.
- Desinstalar com um agente aberto: ele continuou trabalhando.
- Voltar para a 0.7.0: só mudou o que as [limitações](limitacoes.md) dizem.
- 277 mensagens de 4 a 16 mil letras por `hc send`, e 48 coladas pela tela, chegaram iguais byte a byte.
- Aumentar, diminuir e estreitar a janela com 1.500 linhas no histórico: nenhuma linha comum sumiu nem se repetiu.

O programa que segura cada terminal:

- Memória, com o programa compilado como na publicação, somando o segurador e o terminal do Windows que vem com ele, sem o agente. Três medidas iguais, com 21 terminais abertos ao mesmo tempo: parado, 1,6 MB cada (4 reservados); com 10 mil linhas guardadas (1,1 MB de texto), 2,7 MB (4,3 reservados). O limite é 10.
- Memória do segurador sozinho com os 4 MB cheios por um programa de tela cheia, compilado como na publicação: 6 MB reservados, e 7,7 no pico, também com a tela lida várias vezes. Contando também as páginas do Windows que todo programa divide, são 10,6 MB, e 11,4 no pico.
- Um agente que manda copiar 24 MB de uma vez (OSC 52): o segurador fica nos mesmos 6 MB reservados, e 7,2 no pico. O terminal do Windows ao lado dele (`conhost`) vai a uns 160 MB e não os devolveu nos segundos seguintes: ele lê o aviso antes do Dux.
- Abrir um terminal: de 0,13 a 0,31 s em 20 seguidos, e 0,78 s no mais lento.
- Matar quem abriu, com tudo o que nasceu dele: o agente seguiu escrevendo, sem pular linha.
- Dentro de um grupo do Windows que não deixa sair, a ficha avisa, e o terminal cai com o grupo.

Os scripts do time, os mesmos do Herdr e sem mudar uma linha, com agentes falsos e um projeto inventado, três vezes seguidas:

- Um líder chama um papel: ele abre como filho do líder, trabalha, entrega o relatório e avisa. Seis papéis ao mesmo tempo entregaram seis relatórios.
- O primeiro modelo da fila bate no limite: ele é fechado, e o seguinte termina a tarefa sabendo quem começou.
- Uma pergunta de confiança ao abrir, com e sem o agente avisar que espera: nada a respondeu sozinho, e depois da resposta da pessoa a tarefa chegou uma vez só.
- Os caminhos do OpenCode e do Antigravity, e o OpenCode que abre calado com outro modelo.
- O vigia abre uma vez só, avisa que o líder parou, pergunta quando um papel bate no limite e leva a escolha ao líder.
- A lista de líderes e a marca da sessão deles. A retomada automática dos líderes sai sem abrir nada: ela depende do núcleo do Herdr, que aqui não existe.

Não conferido: a atualização pelo botão com agentes no motor (só pelo instalador); clicar num link no terminal; um agente de verdade aberto pelo Dux no motor; a ficha dizer "solto" fora de qualquer grupo, porque o lugar onde os testes rodaram já prende tudo num; suspender o PC; outra conta do Windows de verdade.

## Na 0.7.1

Os limites, o arquivo de tarefas, a fila e a escolha repetida, com o app compilado, num núcleo separado, com um `claude` falso, projetos inventados e uma cópia dos scripts do Herdr:

- Os dados gravados pela 0.7.0, abertos na 0.7.1: projetos, organizações, aparência, tirados e arranjo continuaram.
- Mudar o limite de 5 horas no Dux e o da semana pelo Herdr: os dois ficaram. Com "Mudar" aberto e o mesmo número mudado pelo Herdr, o Dux recusou e mostrou o novo. Com o arquivo das pausas estragado, recusou sem gravar.
- Quando só as pausas não podem ser lidas, Limites diz, e o uso de cada modelo continua na tela.
- Arquivar uma tarefa de duas rodadas e desfazer: as duas pastas foram inteiras e voltaram iguais. Arquivar pelo Herdr e restaurar no Dux, e o contrário.
- Arquivar é recusado, sem mover nada, com um papel trabalhando, com um que parou sem entregar, com um chamado no instante do clique e com um arquivo da tarefa aberto em outro programa. Com outra tarefa de mesmo nome no lugar, restaurar e desfazer são recusados, e as duas ficam intactas.
- Um relatório aberto num bloco continuou legível depois de arquivar, e "Recarregar" disse que ele não existe mais.
- Uma pergunta de modelo já respondida que sobrou no disco não impede de arquivar.
- Com mais de 8 tarefas abertas: a frase diz que a rodada antiga continua na lista, quando ela aparece, e que a restaurada não cabe entre as 8.
- Arquivar, fechar o Dux e abrir de novo: a tarefa estava em Arquivadas, e voltou inteira.
- Descer e tirar um modelo da fila: depois de "Desfazer", o arquivo do papel ficou igual ao de antes, byte por byte.
- Repetir a escolha em três tarefas, com uma respondida pelo Herdr antes de "Confirmar": as outras duas receberam, e a tela disse qual ficou.
- Copiar a sigla e colar na busca do Dux.
- A oferta de repetir e dois "Desfazer" juntos, em 1280 e 640 px, com a letra "Muito maior": pelo teclado, nos dois sentidos, nada com foco ficou coberto.

Os testes automáticos do Rust passaram: 372 do app, 23 da conversa com o Herdr e 165 do motor, e mais os 2 que comparam o Dux com uma cópia dos scripts. E os 1.786 das telas.

## Na 0.7.0

Com o app compilado, num núcleo separado, com um `claude` falso e projetos inventados:

- Os dados gravados pela 0.6.0: os projetos todos em Pessoal, o bloco Aparência virou Configurações, e o tema ficou.
- Criar uma organização, mover um projeto, desfazer, mover de novo, fechar e abrir: tudo lembrado. Com o líder vivo, a mudança é recusada, com o motivo.
- Uma pergunta em outra organização: o seletor avisa, leva até ela, e a resposta chega ao terminal. "Marcar como visto" em Pessoal não mexeu na Empresa.
- Um pedido com um líder de outra organização marcado: ele não recebe, e a tela diz.
- O tamanho do texto do terminal: as colunas e linhas novas chegaram ao programa de dentro. Num terminal atrás de outra aba, quando ele aparece.
- A árvore acompanhou líder, tarefa e papel mudando de estado, e um ramo fechado continuou fechado depois de fechar o Dux e de o núcleo reiniciar.
- O modelo do líder continuou à vista depois de o núcleo reiniciar.
- Duas tarefas de mesmo nome em projetos diferentes, com o endereço de um terminal reusado de propósito: nenhuma mostrou o agente da outra.
- Fechar o Dux não mexeu no núcleo nem nos agentes.
- Os dados da 0.7.0 abertos na 0.6.0: os projetos continuam; as organizações e o arranjo se perdem.

A escolha da pasta na janela do Windows não foi feita até o fim: só o pedido que sai dela.

Os testes automáticos, com as organizações, as Configurações, a árvore e as siglas juntas: 1514 da tela e 319 do Rust passaram, e o clippy não apontou nada.

Num navegador sem janela, com núcleo falso e dados inventados, antes de entrarem as siglas:

- Configurações: blocos de 350, 560 e 1000 px, claro e escuro, letra normal e 1,3, com 40 projetos, sem rolagem de lado. Só pelo teclado, e o contraste nos dois temas. O tamanho do texto mudou num terminal aberto. Clique duplo em "Criar", "Apagar organização" e "Configurar organizações": uma organização criada e nenhuma apagada.
- A árvore no menu de 248 px e com a letra 1,3, sem rolagem de lado. Pelo teclado, o contraste nos dois temas e o movimento reduzido. Fechar um ramo e recarregar: continuou fechado.
- Com o mouse: clique duplo numa tarefa e clique logo depois de a lista mexer não escolhem a linha errada.

## Na 0.6.0

Com o app compilado, um Herdr separado, projetos inventados e um Claude falso:

- Com o núcleo parado, abrir o Dux: ele ligou o núcleo, e o líder voltou em 17 segundos, com a mesma conversa e sem mensagem repetida.
- Um líder aberto pelo Dux voltou depois de dois desligamentos simulados seguidos.
- Fechar o Dux no meio da volta, pelo X e encerrando o processo: os líderes voltaram do mesmo jeito. Fechar, abrir e trocar o executável: o núcleo e os líderes continuaram.
- Parar o núcleo com o Dux aberto: ele ficou parado, com o motivo na tela, e "Tentar de novo" ligou.
- Clique duplo em "Abrir CTO", com seis intervalos: um líder em cada. Dois cliques em "Trazer de volta": um comando.
- A primeira tarefa com aspas, `$HOME`, crase, `%PATH%`, acento, emoji e quebra de linha chegou igual.
- Um líder que voltou parado numa pergunta de confiança apareceu em "Esperando você". Três papéis interrompidos não viraram pedido.
- A janela de escolher pasta abriu, e fechá-la não mudou nada.
- Os dois temas, com a barra da janela, e as telas em 1280 e 640 px com a maior letra. Dois projetos de mesmo nome, em todas as telas.

Na tela, com dados inventados: contraste, foco, só pelo teclado, movimento reduzido, e larguras de 320 a 1280 px.

## Na 0.5.1

- Os testes da tela, com um pausado na vez dele e mais atrás na fila.
- A ordem da fila no script do Herdr, em 15 casos com um Herdr falso. Nenhuma tarefa de verdade.

## Na 0.5.0

Com o app compilado, projetos inventados, um Herdr separado e pastas de papéis temporárias, antes da última leva de ajustes: 20 casos, com o arquivo comparado byte a byte depois de cada clique.

- O Codex sem cota, pausado, e de volta com a fila aberta.
- "Usar no lugar", "Fazer o mesmo", "Subir", "Acrescentar" e "Desfazer": o `herdr-role --list` mostrou a mesma fila da tela, e o resto do arquivo ficou igual, também num com acentos e fim de linha do Windows.
- A troca num papel comum apareceu em dois times de uma vez; a de um papel do projeto, só nele.
- Um papel novo no projeto com a fila comum aberta, um arquivo mudado por fora e um só de leitura: nada gravado, com o motivo na tela.
- Clique duplo em "Usar no lugar", com seis intervalos: uma gravação em cada.
- O `herdr-role` de verdade entregou a uma tarefa a fila gravada pela tela.

Com 5 times de verdade, só olhando: 44 papéis com o modelo, 14 filas abertas, a situação igual à do Herdr, e os arquivos de papéis iguais antes e depois.

A tela, com dados inventados: 1600x900, 1000x700, 640x480 e um bloco de 350 px, nos dois temas, com a letra 1,3 e só pelo teclado.

## Na 0.4.0

Com projetos inventados, terminais de mentira e um Herdr separado, antes da última leva de ajustes na tela:

- No Mapa, alguém começa, pergunta, entrega e fecha; um líder abre e fecha; um líder fecha com gente trabalhando.
- Um papel novo apareceu em 27 segundos. Um arquivo de papel estragado, a pasta de papéis ilegível e os papéis globais sumidos: aviso, com os últimos papéis mantidos.
- Dois projetos com uma tarefa de mesmo nome, um papel numa worktree, e "Time não identificado" sem prova.
- Os cliques na tarefa, no papel, na pergunta e no terminal do líder. "Mostrar parados" continua como ficou ao fechar e abrir.
- O núcleo do Herdr reiniciado com gente trabalhando: voltou sozinho em 6 segundos.
- A leitura dos papéis levou 16 milésimos de segundo, e a conta das faixas, menos de 2.

Com 5 times de verdade, só olhando: os papéis de cada um iguais aos do `herdr-role --list`, e quem trabalhava no time certo.

## Na 0.3.0

Com um líder de verdade (Claude Opus 5.6), num projeto inventado e num Herdr separado. Os papéis do time eram simulados.

- Três pedidos seguidos, dois com o líder trabalhando: cada um chegou uma vez, com o próprio código, e a resposta, a pergunta, as tarefas e os resumos caíram no cartão certo.
- A pergunta do líder respondida pelo bloco "Esperando você", com um clique.
- Um pedido com o líder parado numa pergunta: recusado, com o motivo no cartão. "Tentar de novo", depois, mandou uma vez.
- "Falar deste pedido" num pedido já entregue: abriu uma tarefa nova no mesmo cartão.
- O Dux encerrado 76 ms depois do Enter: ao abrir, "Não sei se chegou", sem mandar de novo. Quando o líder entregou, o cartão mudou sozinho para "Entregue".
- O núcleo do Herdr reiniciado: o Dux religou em menos de 10 segundos.
- O líder fechado e aberto de novo: a caixa dele voltou desmarcada, e o texto por enviar ficou.
- Uma tarefa que o líder fez sozinho, sem chamar o time, aparece com o resumo.
- A tela com dados inventados: 1600x900, 1000x700 e 640x480, claro e escuro, a maior letra, só pelo teclado e com movimento reduzido.

## Na 0.2.0

- Com times de verdade: menu lateral, cartões, cartão aberto, relatório formatado, terminal, Aparência e menu "Blocos", nos dois temas, de 640x480 com a maior letra a 1600x900, sem nada cortado.
- Numa página com dados inventados e o mouse de verdade do navegador: um clique num botão de resposta parado envia uma vez; logo depois de rolar, de usar o menu ou de mudar o espaço, é recusado; num clique duplo, só o primeiro vale; e o aviso da recusa não cobre os botões.
- Na mesma página: um pedido que chega não empurra a lista já rolada, "Marcar como visto" recusa um clique logo depois de rolar, e uma janela em que nenhum cartão aparece não conta como visita.

## Antes, na 0.1, e coberto pelos testes desde então

- Ao lado do painel do Herdr: "Esperando você" com o mesmo item (havia um só) e Times com as mesmas 8 tarefas ativas. Duas diferenças, de propósito: o painel também mostra a pasta de todo terminal aberto e dá um estado a cada execução; o Dux só mostra pastas de projeto e junta as execuções da mesma tarefa em um cartão, com um estado.
- Uma pergunta real do Claude Code: aparece, o clique chega na opção certa e ela some. Com duas perguntas na mesma chamada, a segunda respondida pelo bloco Terminal.
- Os avisos reais de permissão do Codex e de confiança do Antigravity aparecem, sem botões de resposta.
- Observar um terminal não muda o tamanho nem o estado dele.
- Fechar e abrir de novo: arranjo, relatórios, última visita e o aviso de um agente que não existe mais.
- Relatório formatado, relatório que não dá para formatar, e o link de um relatório, que abriu no navegador. O de um terminal, só até o Dux pedir ao Windows para abri-lo.
- Telas de erro das tarefas e dos limites, com "Tentar de novo".
- Com o mesmo `hc` falso: clique duplo no X de "Limites", "Limites" fechado ou reaberto com a lista rolada e a roda do mouse, com cinco perguntas: o clique seguinte é recusado, e outro, 600 ms depois, envia uma vez; o mouse que entra na janela já em cima de "Não" e clica logo também é recusado; e, só pelo teclado, responder, abrir um relatório e "Aparência", mover e alargar um bloco e desfazer o arranjo inicial.
- Tirar um projeto da lista e desfazer, marcar como visto e a segunda abertura do Dux.
- Parado por um minuto: menos de 1% de um núcleo.
- Antes do visual da 0.2.0, com projetos inventados e um `hc` falso: os dois temas, as três formas, todos os tamanhos, de 640x480 a 1280x800, sem controle cortado. Todos os ajustes de "Aparência" só pelo teclado, e a escolha de volta ao abrir de novo, também a feita menos de 1 s antes de fechar. Com 640x480 e o maior tamanho e espaço, a primeira resposta aparece sem rolar numa pergunta de até duas linhas. Com o Windows escuro e o Dux no claro, a janela já abre clara.

- Instalar a 0.1.0 pela release e atualizar para a 0.1.1 pelo botão: o Dux fechou, instalou e abriu de novo em cerca de 10 segundos, com o mesmo arranjo.

## Não conferido

- Os limites, o arquivo, a fila e a escolha repetida com um leitor de tela de verdade, com agentes de verdade e com uma pasta de rede.
- Um limite mudado no Dux segurando a tarefa seguinte de um agente de verdade.
- A oferta de repetir e os "Desfazer" com a escala do Windows acima de 100%.
- As organizações, as Configurações, a árvore e as siglas com um leitor de tela de verdade.
- A 0.7.0 com a escala do Windows acima de 100%.
- O modelo de um líder do Codex ou do Antigravity na 0.7.0.
- Atualizar da 0.2.0 até a 0.5.1 pelo botão.
- Na 0.6.0, abrir um líder com o Claude de verdade numa pasta nova, confiar nela e ver a primeira mensagem seguir. E a volta dos líderes depois de desligar o PC de verdade.
- Escolher uma pasta de verdade pela janela do Windows em "Outra pasta".
- As telas da 0.6.0 com um leitor de tela de verdade.
- Trocar o modelo de um papel de verdade e ver a tarefa seguinte abrir com ele: só com um projeto inventado, sem abrir nenhum agente.
- A fila de modelos com um leitor de tela de verdade.
- O Mapa com um leitor de tela de verdade, com uma pasta de rede parada de verdade, e com mais de 5 times.
- Um pedido a dois líderes de verdade ao mesmo tempo (só nos testes).
- A Central com líderes CMO ou de frente livre de verdade, e com outro modelo além do Opus 5.6.
- A Central com um leitor de tela de verdade, e com uma pasta de rede.
- Na 0.2.0, responder a um pedido de um agente de verdade: não havia nenhum esperando na hora. O caminho da resposta não mudou desde a 0.1.
- A volta de um projeto tirado quando um líder novo abre, no app real (só nos testes).
- O Windows trocar de tema com o Dux aberto em "Igual ao Windows" (só nos testes), e os ajustes com um leitor de tela.
- Copiar e colar, IME e acentos no teclado físico.
- Uma janela de outro programa fechando de verdade em cima de um botão de resposta.
- O instalador em outro computador, e sem o certificado da Microsoft ele mostra o aviso do Windows.
