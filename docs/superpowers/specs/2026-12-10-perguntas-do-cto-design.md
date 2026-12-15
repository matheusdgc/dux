# Perguntas do CTO que não se perdem

## Por quê

O CTO pergunta no meio de textos longos, e a pessoa não vê. Num CTO de um projeto real, 30 respostas longas traziam pergunta escrita e só 16 perguntas usaram a caixa de pergunta (AskUserQuestion); a mesma pergunta ficou sem resposta em 4 turnos. A regra de usar a caixa só existe na entrevista inicial do `cto.md`.

O painel já mostra em **Esperando você** a pergunta da caixa (com as opções) e a pergunta escrita no fim do texto, mas só lê o último parágrafo antes da linha de fim de turno.

## Objetivo

Toda pergunta do CTO para a pessoa chega como caixa de pergunta, e aparece com o texto dela em **Esperando você**.

- **Não é objetivo:** responder pelo painel (exigiria apertar teclas na aba do CTO por você); mudar os papéis do time, que não falam com a pessoa.
- **Seria um fracasso:** o CTO preso num laço de bloqueios; um turno sem pergunta de verdade bloqueado (por exemplo, um "?" dentro de um trecho de código).

## Caminhos considerados

- **Caixa + painel (escolhido):** um bloqueio faz o CTO refazer como caixa a pergunta solta no texto, e o painel passa a achar pergunta em qualquer parte da última resposta. Cerca de 3h.
- **Só a caixa:** o mesmo bloqueio, sem mexer no painel. Os CTOs já abertos continuariam perdendo perguntas. Cerca de 1h.
- **Responder pelo painel:** descartado, porque apertaria teclas na sessão da pessoa e é frágil.

## Desenho

1. **`herdr-pergunta` (novo, `bin/`)**: gancho `Stop` do Claude Code. Lê o JSON da entrada. Se `stop_hook_active` for verdadeiro, deixa parar (evita o laço). Senão, procura em `last_assistant_message` as linhas que terminam em "?", fora de blocos de código e de citações (`>`). Achando, responde `{"decision": "block", "reason": ...}`, e o motivo cita a pergunta e manda refazê-la pela AskUserQuestion, uma por vez, com opções prontas e uma recomendada. Tem `--self-test`.
2. **`herdr-core/cto-settings.json` (novo)**: só o gancho `Stop` que chama o `herdr-pergunta`. O comando do template `cto` passa a ser `claude --settings "<esse arquivo>" --append-system-prompt-file ...`. Os ganchos do `--settings` somam com os do `~/.claude/settings.json` (o do ai-memory continua rodando).
3. **`cto.md`**: a regra da caixa vale o tempo todo, não só na entrevista: qualquer pergunta ou decisão que só a pessoa pode tomar, inclusive na entrega final, vai pela AskUserQuestion; o texto fica com o resumo.
4. **Painel (`team.js`, `lastQuestion`)**: lê a última resposta inteira, não só o último parágrafo, e mostra a primeira pergunta, com "+N perguntas" quando houver mais. Cobre os CTOs abertos antes da mudança e o que escapar do gancho.

## Limites conhecidos

- Só os CTOs abertos depois da atualização têm o gancho; os já abertos contam com a regra nova do painel (item 4).
- Uma pergunta retórica no texto também é bloqueada: custa um turno a mais, uma vez.

## Fica com quem implementa

O formato exato do motivo do bloqueio, e como o comando do gancho acha o `python` e o script no Windows (o gancho do ai-memory usa caminho absoluto).
