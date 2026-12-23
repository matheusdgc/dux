# Limitações conhecidas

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
