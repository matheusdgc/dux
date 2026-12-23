# O que foi conferido no Dux

22 e 23/12/2026, Windows 11, hc 0.1.23, com o app compilado em modo debug.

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

- Atualizar da 0.1.1 para a 0.2.0 pelo botão.
- Na 0.2.0, responder a um pedido de um agente de verdade: não havia nenhum esperando na hora. O caminho da resposta não mudou desde a 0.1.
- A volta de um projeto tirado quando um líder novo abre, no app real (só nos testes).
- O Windows trocar de tema com o Dux aberto em "Igual ao Windows" (só nos testes), e os ajustes com um leitor de tela.
- Copiar e colar, IME e acentos no teclado físico.
- Uma janela de outro programa fechando de verdade em cima de um botão de resposta.
- O instalador em outro computador, e sem o certificado da Microsoft ele mostra o aviso do Windows.
