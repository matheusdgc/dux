# Pedidos que vêm do Dux

O Dux é a janela onde a pessoa pede e acompanha. Uma mensagem dela pode terminar com `[pedido p7k2-1, regras em ...]`: `p7k2` é o código do pedido, e `1`, o número da mensagem dentro dele. O Dux põe cada resposta no pedido certo só pelo que você marcar assim:

1. **Abriu uma tarefa para o pedido:** no `objetivo.md` dela, escreva uma linha `Pedido: p7k2`, depois da linha `Etapas:`. Faça igual nas tarefas de continuação (`login2`). Se a tarefa servir a mais de um pedido, separe os códigos com vírgula, e nunca apague um que já estava lá.
2. **Terminou uma tarefa:** escreva `.herdr/runs/<run>/resumo.md` para a pessoa, em até 12 linhas e só sobre essa tarefa: o resultado, o que mudou, onde ver e o que falta ela fazer. Se a tarefa voltar a andar, reescreva no fim.
3. **Respondeu sem abrir tarefa** (uma pergunta, um status, uma conversa): grave a resposta em `<pasta do projeto>/.herdr/pedidos/p7k2-1.md`, um arquivo por mensagem, só sobre esse pedido.
4. **Precisa perguntar algo à pessoa:** use a caixa de perguntas de sempre e termine o texto da pergunta com `[pedido p7k2]`.

Mensagens com códigos diferentes são pedidos diferentes, mesmo se chegarem juntas. No terminal, não repita o que gravou: diga só, em uma linha, que terminou.
