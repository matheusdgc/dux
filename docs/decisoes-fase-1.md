# Decisões da fase 1

O que foi decidido durante a construção sem perguntar antes, com o custo se a decisão estiver errada, e o que ficou para depois. Os motivos completos estão nas mensagens dos commits e no código.

## Decisões

### Preparação e conexão com o Herdr core

1. A base do app foi criada sem reiniciar o repositório nem trocar o `.gitignore`. Custo: nenhum.
2. O modelo inicial foi gerado em pasta temporária e movido para cá. Custo: nenhum.
3. Cada terminal guarda também o tamanho (`cols`, `rows`). Custo: um campo a mais.
4. O tipo do pedido (pergunta, permissão, login) vem do próprio `hc`, e só na falta dele é deduzido do texto. Custo: um campo a mais.
5. Se um registro filho de um agente está bloqueado, o agente conta como bloqueado. Custo: um item a mais em "Esperando você".
6. As gravações usadas nos testes só têm terminais de teste e inventados. Custo: testes com menos variedade.
7. Um comando devolve o estado atual quando a janela abre, para ela não começar vazia. Custo: um comando a mais.
8. A conexão é dada como perdida depois de 45 s sem nenhum sinal, e não só sem `heartbeat`. Custo: nenhum.
9. O Dux não liga o core sozinho; só o "Tentar de novo" liga. Custo: um clique a mais com o Herdr fechado.

### Dados

10. A leitura dos limites pode levar 120 s; as outras, 20 s. Custo: um erro demora mais a aparecer em Limites.
11. As escolhas de modelo pendentes são vigiadas à parte, para aparecerem em até 2 s. Custo: um observador a mais.
12. Com o Dux aberto, o Windows não deixa renomear a pasta de um projeto observado. Custo se errado: trocar o observador por uma varredura.
13. Todo o estado do Dux fica num arquivo só, gravado inteiro a cada mudança. Custo: nenhum.
14. O Dux abre uma janela só; a segunda abertura traz a primeira. Custo: um plugin.
15. A comparação automática com o painel do Herdr cobre os casos de líderes, não a lista Agents. Custo: portar 4 funções depois.

### Estado das tarefas

16. Um pedido de modelo já respondido não aparece de novo.
17. "Em revisão" vence "Rodando" quando só revisores trabalham.
18. "Entregue" exige relatório novo de todos os papéis. Relatório de rodada anterior não conta.
19. Um veredito antigo só impede "Entregue" se reprovou. Custo: uma tarefa aprovada e depois mudada pode parecer entregue.
20. Papel sem terminal, sem relatório e parado há mais de 60 s vira "Falhou", inclusive em "Refazendo". Custo: execuções antigas abandonadas aparecem como falhas.
21. Um cartão com várias execuções mostra primeiro quem espera você, depois a ativa mais nova, depois a mais nova. Custo: o rótulo do cartão.
22. O estado de uma tarefa leva em conta quem está esperando você. Custo: nenhum.
23. "Refazendo" guarda quem refaz e o motivo. Custo: nenhum.

### Responder aos agentes

24. Um clique manda no máximo um número, nunca Enter. Custo: agentes que não confirmam só com o número pedem um passo no terminal.
25. Antes de mandar, o Dux confere na tela do agente a pergunta e a opção. Se não baterem, não manda nada. Custo: alguns botões viram "abrir o terminal".
26. Permissões, avisos de confiança e logins nunca têm botão de resposta (confirmado por você em 22/12). Custo: um clique a mais.
27. A comparação da pergunta ignora só espaços e marcas de Markdown.
28. Se o resultado é incerto, os botões ficam travados até o pedido mudar. Se nada saiu, eles destravam.
29. Havendo outra pergunta depois da resposta, o Dux diz para continuar no terminal.
30. A escolha de modelo é passada em texto e convertida no núcleo. Custo: nenhum.
31. "Responder depois" vale para aquele pedido. Com horário e texto diferentes, o agente volta à lista. Custo: um diálogo que se redesenha pode reaparecer.
32. Agentes parados têm a tela relida a cada 3 s, mesmo com a janela minimizada. Custo: uma leitura leve por agente.
33. Cliques do mouse são ignorados por meio segundo quando o bloco abre ou um item muda de lugar, para não cair em outro agente. Custo: repetir o clique.
34. Os problemas menores no caminho da resposta foram tratados como importantes. Custo: mais uma rodada de correção.

### Times, limites e relatórios

35. "Marcar como visto" vale a partir da hora em que as tarefas na tela foram lidas, não da hora do clique. Custo: o horário mostrado pode ser de alguns minutos antes.
36. O Dux guarda quais tarefas não tinham terminado na última visita, para nenhuma entrega sumir. Custo: um campo a mais no arquivo.
37. Com 8 tarefas ativas, o Dux avisa que mostra só as mais novas. Tirar esse limite depende de uma mudança no `herdr-runs`.
38. Um relatório que demora mais de 1 s para formatar aparece como texto simples. Custo: leitura dupla.
39. Tirar um projeto da lista tira as frentes dele, e um líder antigo não o traz de volta.
40. Uma frente é só a subpasta direta com um time próprio, como no `herdr-runs`.
41. Fechar o Dux com o bloco Times à vista por 1 s conta como visita.

### Terminal

42. Cada terminal aberto usa a própria conexão. Custo: um processo a mais por bloco.
43. Depois de uma queda, o terminal volta só para ver.
44. O clique que ativa não vai para o agente. Enter, Shift+Enter e Espaço também só ativam. Custo: um gesto a mais.
45. Se a sessão cair em uso, só clique ou Enter retomam, e o que foi digitado na queda é descartado. Custo: digitar de novo.
46. Só vendo, Ctrl+C e Esc não fazem nada, e Tab serve para navegar. Custo: um clique antes de interromper de propósito.
47. Shift+Enter manda a quebra de linha que o Claude Code aceita. Custo: outros programas podem ignorá-la.
48. Respostas automáticas do terminal só saem quando a origem é certa. Custo: um programa pode esperar o próprio prazo.
49. Se outra janela muda o tamanho do terminal, o Dux acompanha e só retoma com um gesto seu.
50. O bloco guarda o nome e a hora de criação do agente, porque o endereço pode mudar de dono. Custo: nenhum.
51. Alt+F4 e F5 não viram tecla para o agente.
52. O teste com o Claude Code usou uma pasta já confiada. Custo: nenhum.

### Tela e processo

53. "Tudo certo" só aparece quando nada está adiado, ausente, cortado, com erro ou sem ler. Custo: uma tela com mais avisos.
54. "Esperando você" não considera pasta ausente nem o corte de 8: quem espera vem dos terminais.
55. A tarefa 8 foi dividida em duas, e as tarefas 9 e 10 foram juntadas. Custo: nenhum.
56. Três ajustes do terminal foram feitos no começo da tarefa 12. Custo: nenhum.
57. Houve uma segunda rodada pequena depois da correção final, em vez de entregar quatro defeitos conhecidos. Custo: uma rodada a mais.
58. Os defeitos abaixo ficaram para depois.

## Para depois

**Você pode notar:**

- Os blocos só se movem com o mouse.
- "Tentar de novo" que falha outra vez não dá sinal visível e perde o foco.
- Endereços em texto comum no terminal não são clicáveis, e o aviso de link não some sozinho.
- O aviso de pasta ausente pode ficar até a próxima mudança.
- Depois de o core reiniciar, um item adiado pode reaparecer.
- Uma tarefa pode aparecer como "Falhou" por alguns segundos depois de uma pausa longa.
- Uma revisão corrigida sem novo pedido continua "Em revisão".
- O saldo some quando o uso não é informado.
- "Líder fechado" aparece quando nenhum líder foi gravado.
- Uma tabela muito larga pode pausar a tela por até 4 s.
- O título salvo de um bloco pode mostrar uma contagem antiga até abrir.
- Um bloco reaberto pode cair em outra posição.
- O "▸" aparece antes de um link em título de relatório.
- Um item visto só na tela, que muda a cada leitura, renova a pausa de meio segundo dos cliques.
- Um diálogo adiado pode reaparecer se o terminal mudar de tamanho; dois diálogos com as 8 últimas linhas iguais são tomados como o mesmo.
- "Pausado em 80%" continua depois de "Continuar".
- A primeira abertura do app recém-gerado demorou uma vez; não se repetiu, e a causa não foi provada.
- A seleção de texto refeita no terminal pode cobrir outro texto.

**Só no código:**

- Opções de pergunta: parênteses desbalanceados não dão botões; "·", linhas de régua e "Type something else" têm casos raros não tratados; "2*3" é lido como "23"; o título de um pedido pode trazer o nome do agente.
- Só o terminal mais novo de cada papel é olhado.
- Uma linha ilegível do core derruba a conexão, que volta sozinha; erros sem número são descartados; as mensagens de erro do `hc` não são guardadas.
- Um processo neto do `hc` pode atrasar o fechamento; o prazo de um script não encerra os netos dele; um canal descartado pode ser reaberto com falhas.
- Campos desconhecidos do `estado.json` se perdem; um tipo de bloco desconhecido volta o arranjo inteiro ao inicial; o erro da última gravação só vai para o log; um arranjo recusado é trocado sem aviso.
- O corte em 200 tarefas é calado; o limite de 100 KB do relatório conta caracteres; a pasta pode mudar entre conferir e ler.
- A lista de projetos é semeada uma vez por conexão; a checagem de pasta bloqueia por instantes; rearmar um observador conta como mudança; a falha do observador é calada.
- `ligarTerminal.ts` tem muitas variáveis numa função só e os modos do mouse escritos duas vezes; `useTentativa` depende da `key` de fora; `ErroQuadro` não tem texto próprio.
- O arquivo JavaScript passa de 500 kB; os ícones ainda são os do modelo inicial.
- Sem teste: erro do decodificador, resposta escrita antes da saída, `subscribe` com erro, restauração e empilhamento de relatório e terminal, 200 cartões, desligar o Windows logo depois de uma mudança, tempo de abertura. A comparação com o painel não cobre `failWord`, `lastQuestion`, `onDialog` e `splitAsk`. Um teste de "Esperando você" promete mais no nome do que confere. Os testes pedem `python`, e o gravador só roda no Windows.
- Duas falhas do vitest e um prazo estourado no Rust apareceram uma vez e não se repetiram.
