# Decisões do Mapa (0.4.0 e 0.5.0)

O que foi decidido na construção, com o custo se a decisão estiver errada.

1. **Os papéis são lidos dos arquivos do Herdr,** com as mesmas regras do `herdr-role`, e relidos a cada 30 segundos com o Mapa à vista. Custo: um papel novo demora até 30 segundos para aparecer.
2. **Um papel sem `label` leva o nome do arquivo com a primeira letra maiúscula.** Custo: nenhum.
3. **Cada pasta tem 5 segundos para responder.** As que respondem não perdem os papéis por causa de um disco parado. Custo: 5 segundos de espera na primeira abertura, se houver um disco parado.
4. **O nome da tarefa não basta para dizer o time.** Vale quem abriu o papel ou a pasta em que ele roda; entre duas, a mais funda. Sem prova, ele vai para "Time não identificado". Custo: depois de reiniciar o Herdr, um papel numa pasta solta pode cair ali.
5. **Uma tarefa à espera de um modelo fica no time do único cartão com o nome dela.** Custo: se outro projeto tiver uma de mesmo nome fora das 8 da lista, ela pode aparecer no time errado.
6. **Quem trabalha agora aparece como trabalhando, mesmo com uma falha antiga.** A linha que falhou vem antes, dentro da mesma caixa. Custo: a etapa e o resumo do time não contam essa falha.
7. **Numa tarefa que falhou, só quem falhou fica vermelho.** Os outros estão livres até o líder chamar. Custo: o Mapa não diz quem seria o próximo.
8. **O que foi entregue na parte antiga de uma tarefa continuada mostra "parado".** O Mapa diz quem está livre agora; Times mostra a entrega. Custo: as duas telas diferem nisso.
9. **As faixas não mudam de lugar.** Elas seguem o nome do time, e não a urgência. Custo: com muitos times, uma falha pode estar fora da tela, e o menu só conta quem espera você.
10. **Do Mapa não sai nada para um agente.** Na 0.4.0 ele só mostrava e abria; desde a 0.5.0 ele também troca a fila de modelos de um papel, no arquivo. Custo: responder a alguém pede um clique a mais.
11. **"Voltar ao inicial", em Aparência, não mexe em "Mostrar parados".** Custo: nenhum.
12. **Uma pasta `.herdr/roles` apagada quer dizer um time sem papéis próprios,** sem aviso, como no Herdr. Custo: nenhum.

## Trocar o modelo de um papel (0.5.0)

13. **O escolhido vai para o 2º lugar, e não para o 1º.** O original continua na frente e volta sozinho. Custo: para trocar de vez, é preciso usar "Subir".
14. **O Dux grava no arquivo que o Herdr vai abrir:** o do projeto, se existir; senão, o comum, que vale para todos os times. Custo: trocar um papel comum só num time pede um arquivo de papel nesse projeto.
15. **"Assume agora" só aparece quando o Herdr abriria aquele modelo.** Quando o Dux não sabe a cota ou o login, ele diz isso. Custo: às vezes a tela não promete, e o modelo assumiria.
16. **Um pausado só cala o "assume agora" quando é a vez dele** (mudou depois da 0.5.0). Antes, ele calava de qualquer lugar da fila, porque o Herdr conferia a fila inteira antes de abrir. O Herdr passou a conferir cada modelo na vez dele. Custo: com um Dux Herdr antigo, a tela diz "assume agora" e o Herdr pergunta antes.
17. **"Usar no lugar" também aparece nos modelos parados.** A frase depois diz o motivo, com "Desfazer" ao lado. Custo: um clique que não adianta.
18. **"Fazer o mesmo" só aparece se o escolhido está livre.** Custo: nos outros casos, troca-se papel por papel.
19. **O alcance vem antes dos botões, e o modelo de cada papel é sublinhado.** No desenho, o alcance vinha no fim e o modelo parecia texto. Custo: uma linha a mais no alto da fila.
20. **Os botões que gravam recusam o clique duplo,** como os que respondem. Custo: para subir várias posições com o mouse, é preciso esperar meio segundo.
21. **Na primeira troca de um papel sem fila, os modelos que não existem mais ficam de fora.** Custo: um que volte ao cadastro precisa ser acrescentado.
22. **O login tem 30 segundos para ser conferido.** Na primeira vez do dia, o OpenCode passou de 10. Custo: se ele travar, "Conferindo os modelos…" demora mais para sair.
