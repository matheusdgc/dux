# Decisões do Mapa (0.4.0)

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
10. **O Mapa só mostra e abre.** Dele não sai nada para um agente. Custo: responder pede um clique a mais.
11. **"Voltar ao inicial", em Aparência, não mexe em "Mostrar parados".** Custo: nenhum.
12. **Uma pasta `.herdr/roles` apagada quer dizer um time sem papéis próprios,** sem aviso, como no Herdr. Custo: nenhum.
