<h1 align="center"><img src="../assets/dux-herdr-logo-fundo.svg" alt="Dux Herdr" width="560"></h1>

Este guia é do **Dux Herdr**. A [página inicial](../README.md) mostra o projeto todo e o app Dux.

**Dux Herdr** é um conjunto de mods, scripts e templates para o [Herdr](https://herdr.dev) que coloca um time de agentes de IA em cada projeto.

Cada projeto tem um **CTO** (Claude). Na primeira vez, ele entrevista a pessoa e monta o time do projeto: papéis prontos e papéis que ele cria. Depois, recebe as tarefas, escolhe o fluxo de trabalho e distribui o trabalho entre os modelos que você usa: Claude Code, Codex, Antigravity e DeepSeek prontos, e qualquer outro pelo OpenCode (OpenRouter, OpenAI, Anthropic, Google, Groq, Ollama...) ou por outro programa de agente. Quando um modelo fica sem limite, o próximo da lista assume. Um **painel** e um **canvas** dentro do Herdr mostram quem está trabalhando, quem espera você e o que cada um entregou.

## Instalar (cerca de 15 minutos com os programas já instalados)

1. Instale os programas da tabela abaixo.
2. Clone o repositório:
   ```powershell
   git clone https://github.com/matheusdgc/dux.git
   ```
3. Feche o Herdr por completo.
4. Na pasta clonada, rode o instalador:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\instalar.ps1
   ```
   No fim, ele abre o [menu de configuração](#configurar).
5. Faça login no `claude`, no `opencode` e no `agy`. O repositório não guarda senhas nem logins.
6. Abra o Herdr. Se escolheu duas telas no menu, abra a segunda em **exibir → Telas**.
7. O layout tem o painel **skillshare**, que não vem neste repositório. Para instalá-lo, peça a um agente no Herdr: `Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/runkids/skillshare/tree/main/herdr/skillshare-mod`.

O instalador:
- confere os programas e, na primeira vez, para se o Herdr estiver aberto;
- guarda tudo o que vai substituir em `~\herdr-backup-<data>`;
- copia os arquivos e põe `~\.local\bin` no PATH;
- na primeira vez, grava as preferências do painel;
- roda os autotestes dos scripts;
- na primeira vez, abre o menu de configuração. Use `-SemPerguntas` para instalar com o padrão, ou `-Configurar` para abrir o menu de novo.

| Programa | Para quê | Obrigatório |
|---|---|---|
| Herdr (`herdr-app`) e herdr-core (`hc`) | a janela e os terminais | sim |
| Git for Windows em `C:\Program Files\Git` | Git Bash, o shell dos terminais e dos scripts | sim |
| Python 3 (comando `python` no PATH) | `herdr-runs`, `herdr-ctos`, `herdr-uso`, `herdr-watch`, `herdr-preflight` | sim |
| Claude Code (`claude`) | o CTO e o template `claude-dev` | sim |
| OpenCode (`opencode`), com o modelo `opencode/deepseek-v4.1-flash-free` | o template `deepseek-dev` | para o failover |
| Antigravity CLI (`agy`) | o template `antigravity-dev` | para o failover |

### Atualizar

Depois da primeira instalação, não precisa fechar o Herdr nem rodar o instalador de novo.

- **Pela barra de abas:** o ícone de download, ao lado de minimizar, abre uma aba que confere e instala a versão nova, se houver. Funciona em todos os layouts. Quando o painel já sabe que há versão nova, o botão mostra **Atualizar** com borda colorida.
- **Pelo painel:** quando há versão nova, aparece no topo a faixa **Dux Herdr: atualização disponível**. Clique em **Atualizar**. Abre uma aba que baixa a versão nova, instala, roda os autotestes e mostra o que mudou. Em **Exibir → Versão** dá para procurar atualização na hora.
- **Pelo Git Bash:** `herdr-atualizar`. Para só ver se há versão nova: `herdr-atualizar --verificar`.

Se algum agente estiver trabalhando, ele pergunta antes. Se um autoteste falhar com a versão nova, volta tudo como estava.

O que a atualização nunca muda:
- as cadeias de modelos dos papéis (`chain:`), as preferências do **Exibir** e os modelos que você registrou;
- um arquivo que você editou: ele fica como está, e a versão nova vai ao lado, como `<nome>.novo`. Compare os dois e fique com o que quiser.

O que mudou vai antes para `~\herdr-backup-<data>`. Ficam os 5 backups mais recentes.

**Antes, Goat Herdr.** O nome mudou para Dux Herdr, e a atualização migra sozinha: os mods `goat-abas`, `goat-chrome` e `goat-agentes` viram `dux-abas`, `dux-chrome` e `dux-agentes`, e os seus layouts passam a usar os nomes novos. Se a sua instalação for de antes do Dux Herdr, a primeira atualização deixa a barra de abas e o topo da barra lateral vazios por alguns segundos. Logo depois, o painel abre sozinho a aba **Terminando a instalação do Dux Herdr**, que coloca os mods novos. Se essa aba falhar, a faixa do painel diz **Dux Herdr: falta terminar a instalação**: clique em **Atualizar** ou rode `herdr-atualizar` no Git Bash. O repositório também mudou de nome, e hoje é `matheusdgc/dux`. Os endereços antigos, `matheusdgc/goat-herdr` e `matheusdgc/dux-herdr`, levam ao novo, então o clone que você já tem continua recebendo atualizações.

## Configurar

O menu `configurar.ps1` abre no fim da instalação. Rode-o de novo quando quiser mudar algo, com o Herdr fechado:

```powershell
powershell -ExecutionPolicy Bypass -File .\configurar.ps1
```

Ele pergunta uma coisa por vez, e Enter aceita o padrão:

1. **Telas:** uma das 7 opções de [Telas](#telas).
2. **Painel:** tamanho do texto, densidade e cores de estado.
3. **Agentes:** quais dos prontos você usa. O Claude Code entra sempre, porque o CTO roda nele; os outros são o OpenCode com DeepSeek e o Antigravity. Os que não estão instalados ficam de fora.
4. **Modelos de outros provedores:**
   - escolha o provedor e faça o login: o menu abre o `opencode auth login`, e a chave você digita lá;
   - veja a lista de modelos e escolha quantos quiser;
   - também aceita outro programa de agente pelo comando, como Codex, Gemini CLI ou Aider.
5. **Qual modelo cada papel usa:** mantém as cadeias do Dux Herdr sem os agentes que você não usa, ou aplica a sua ordem de preferência em todos os papéis.

No fim, ele mostra um resumo e só aplica depois do seu sim. As respostas ficam em `%APPDATA%\herdr-core\dux-herdr.json`. Para configurar sem perguntas, passe um arquivo de respostas: `configurar.ps1 -Respostas .\minhas-respostas.json`. O modelo está em `respostas-exemplo.json`.

## Modelos de qualquer provedor

No painel, o ícone ao lado de **Limites dos modelos** (ou **Exibir → Modelos…**) abre **Modelos do time**: cada modelo com quem o usa ("Usado por Back, Front") e, nos que têm limite, uma barra fina por janela ("5 h 84%", "semana 15%"), com um traço onde a pausa começa; passou da pausa, a barra fica vermelha. Os sem barra dizem "disponível", e o que foi pulado diz por quê ("sem cota"). O lápis edita o nome na tela de qualquer modelo (vazio volta ao original) e, nos que você cadastrou, o modelo ou o comando (`herdr-models rename <nome> "<Nome>"`). Toda mudança (remover, pôr de volta, editar, mexer numa cadeia) mostra **Desfazer** na mensagem de baixo, que volta tudo como estava (`herdr-models undo`, um passo). **+ Adicionar** escolhe o provedor e sugere os modelos que o OpenCode lista; "Outro programa" pede a linha de comando. Cada campo tem o nome em cima e uma dica embaixo, e o que falta aparece dentro do formulário ("Escreva o modelo, ex.: …"). Quando o provedor ainda não tem login, **Abrir login do provedor** abre o `opencode auth login` numa aba, onde você digita a chave: ela nunca passa pelo painel. A lixeira, em todos os modelos, pede confirmação e diz quais papéis passam para o próximo da cadeia; o modelo sai da cadeia de todos os papéis, e um papel que fica sem nenhum usa a ordem padrão do time. Os modelos prontos (Claude Code, Codex, Antigravity e DeepSeek) também saem: vão para **Removidos**, embaixo da lista, com **Pôr de volta**, e uma atualização do Dux Herdr não os traz de volta sozinha (`herdr-models remove <nome>`, `herdr-models restore <nome>`). Na aba **Papéis**, a chave **Desenvolvimento** / **Marketing** escolhe a frente, e cada papel global dela mostra a cadeia em ordem ("1. Qwen3 Coder · 2. DeepSeek · 3. Claude"), com os modelos sem cota ou sem login em vermelho e o motivo escrito ao lado ("Antigravity · sem cota"): as setas passam um modelo para antes ou para depois, o **X** tira da cadeia (o último fica) e **+ Modelo** põe outro no fim. **Em todos** copia a ordem daquele papel para todos os papéis da mesma frente (`herdr-models chain-all <template>... --area dev`). Os botões pequenos são ícones, com o nome ao parar o mouse em cima; o X no topo fecha a janela (o Esc também). Cada clique grava na hora (`herdr-models chain <papel> <template>...`). No Claude, no Codex e no Antigravity, a seta para baixo ao lado do nome (ou o modelo já escolhido, entre parênteses) abre a escolha do **modelo e do esforço daquele papel**: Front com Codex GPT-6.2-Sol alto e QA com Claude Opus 5.5 máximo, por exemplo (o esforço aparece em português: mínimo, baixo, médio, alto, muito alto, máximo). O Claude aparece com a versão (Opus 5.6, Opus 5.6 com 1M de contexto, Opus 5.5, Opus 5.5 com 1M de contexto, Sonnet 5.6, Sonnet 5.5, Haiku 5.5, Fable 5.2). A lista do Codex é a que o próprio Codex mostra (`~/.codex/models_cache.json`). A do Antigravity vem do `agy models` (lida de novo uma vez por dia), e nela o esforço já faz parte do nome ("Gemini 4 Hydrogen (High)"). A escolha fica no papel (`models: codex-dev=gpt-6.2-sol:high`), e o `herdr-delegate` abre o agente com ela. "padrão" usa a configuração do próprio agente. Um projeto com papel próprio em `.herdr/roles` segue a cadeia dele. Todos os botões da janela vão pelo teclado (Tab, Enter) com contorno de foco, e cada um tem nome para leitor de tela ("Subir a pausa de 5 h do Claude (agora 80%)"). A pausa perto do limite liga e desliga num interruptor, ao lado do resumo ("Pausa em 80% · 80%"); o botão de ajustes ao lado mostra o − e o + de cada janela, e as abas e os provedores avisam ao leitor de tela qual está escolhido. Se a leitura dos modelos ou do OpenCode falhar, a janela diz o que conferir e mostra **Tentar de novo**.

Pelo terminal, o `herdr-models` faz o mesmo: cadastra modelos e cria para cada um um template `<nome>-dev`, que os papéis usam na cadeia (`chain:`):

```bash
herdr-models add qwen openrouter/qwen/qwen3-coder --label "Qwen3 Coder"
herdr-models add gpt55 openai/gpt-5.5
herdr-models add aider --comando "aider --no-auto-commits" --label "Aider"
herdr-models list            # --json: com os papéis que usam cada modelo
herdr-models model front codex-dev gpt-6.2-sol:high   # modelo e esforço do Codex no Front; sem modelo, volta ao padrão
herdr-models remove qwen
```

O Codex vem pronto (`codex-dev`) com o comando `codex --no-daemon -s workspace-write -a on-request -c disable_paste_burst=true`: o `--no-daemon` faz os comandos rodarem dentro do `hc`; `-s workspace-write -a on-request` deixa ele editar e rodar comandos só na pasta do projeto, pedindo aprovação para o resto; e `disable_paste_burst=true` faz a tarefa ser enviada de verdade (sem ele, o Codex trata a tarefa como texto colado e ela fica parada na caixa de texto). O app Codex do Windows traz o CLI numa pasta que não entra no PATH e muda a cada atualização: o `bin/codex` do Dux Herdr acha essa pasta sozinho, e um `codex` instalado pelo npm tem prioridade.

- Pelo OpenCode, vale qualquer `provedor/modelo` que `opencode models` mostra. A chave da API fica no OpenCode (`opencode auth login`).
- O failover reconhece os avisos de limite e de crédito de OpenAI, OpenRouter, Anthropic API, Google, Groq, Mistral e do plano grátis do OpenCode. Quando um aparece, o próximo modelo da cadeia assume.
- O painel e o canvas mostram o nome cadastrado na tag do modelo, com o ícone da família (Claude, GPT, Gemini, Grok, Kimi, Ollama...).
- O CTO só usa modelos dessa lista. Cadastrar um modelo novo é decisão sua, porque custa dinheiro e precisa de chave.

**Tamanho da tarefa.** Ao delegar, o líder (CTO, CMO ou de frente livre) marca cada tarefa como `leve`, `medio` ou `pesado` (`TAMANHO=leve herdr-role ...`), e o papel abre no modelo do Claude desse tamanho: leve no Haiku 5.5, médio no Sonnet 5.6 medium, pesado no padrão do Claude Code. O modelo fixado no papel (`herdr-models model`) é o teto: o tamanho pode descer, nunca subir acima dele, e um papel fixado num modelo fora da tabela (como o Fable) não é tocado. Quando uma tarefa em que o agente trabalhou e não entregou é repetida, ela sobe um nível sozinha (se a falha foi cota esgotada ou espera por uma pessoa, repete no mesmo tamanho); um trabalho devolvido pela revisão o líder refaz com um tamanho acima. O painel mostra o tamanho ao lado do modelo ("médio · subiu de leve"). `herdr-models tamanhos` mostra a tabela, `herdr-models tamanho medio claude-sonnet-5-6:low` troca um tamanho (só modelos do Claude, nunca o Fable) e `herdr-models undo` desfaz. Sem `TAMANHO`, vale o modelo do papel, como antes. No topo do painel, uma linha conta as tarefas delegadas hoje por tamanho ("Hoje: 6 leve · 3 médio · 2 pesado").

## O CTO de cada projeto

- **Criar:** no painel Orquestração, clique em **Novo líder**, deixe a frente em **Desenvolvimento** e escolha o projeto (ou "Outra pasta…", que ganha um espaço novo). O CTO abre como aba no espaço do projeto e fica ligado a ele pelo rótulo `herdr.project`. Se o projeto já tem CTO, o botão leva até ele. Pelo terminal: `hc run cto "tarefa"` na pasta do projeto.
- **Entrevista:** na primeira vez, o CTO lê o código e pergunta, uma coisa por vez, só o que o código não respondeu: produto, estágio, plataformas, stack, prioridades, limites e ritmo.
- **Time:** com as respostas, o CTO propõe o time numa tabela e espera o seu sim. Pode usar os papéis globais (PO, UI/UX, Back, Front, QA, Segurança, DevOps) e criar outros, como dados, IA, mobile, fiscal ou motion. Também pode substituir um papel global só naquele projeto, como um `front` especializado.
- **Onde fica:** em `<projeto>/.herdr/team.md` e `<projeto>/.herdr/roles/<papel>.md`, fora do git do projeto. O CTO também guarda uma cópia na página `decisions/time-herdr.md` do ai-memory do projeto. Numa pasta nova ou em outra máquina, ele restaura o time de lá em vez de refazer a entrevista.
- **Outros CTOs:** cada CTO roda `herdr-ctos` para ver o que os outros líderes (CTOs e CMOs) estão fazendo: projeto, estado, time, orquestrações e decisões. Ele lê os outros projetos, mas não edita nenhum.
- **Instruções:** ficam em `herdr-core/prompts/cto.md` e entram como prompt de sistema (`claude --append-system-prompt-file`). A conversa começa só com a tarefa, e as regras continuam valendo depois de um `/clear` ou de uma compactação.
- **Várias tarefas ao mesmo tempo:** continua um CTO só, e cada tarefa vira um run com o time padrão (`<run>-<papel>-<agente>`), todos rodando em paralelo. O CTO não abre agentes soltos, "líderes de equipe" nem sub-CTOs para coordenar um time; se falta um papel, ele cria o papel do projeto. Duas tarefas que mexem nos mesmos arquivos rodam uma depois da outra, ou cada time ganha um worktree próprio.
- **Trabalho do time:** o CTO delega com `herdr-role <papel> <run> <pasta> "<tarefa>"`. Cada papel abre como aba com o nome `<run>-<papel>-<agente>`, escreve o relatório em `.herdr/runs/<run>/<papel>.md` e segue a cadeia de modelos do papel. Perguntas na tela de um agente geram uma notificação do Windows. O agente retoma sozinho quando você responde.
- **Abas do time:** na barra de abas, as abas dos papéis ficam atrás da aba do CTO que os abriu, com o nome curto do papel ("Segurança", "QA"). O agente só aparece quando o papel se repete ("Front · DeepSeek"), "(saiu)" marca a aba em que o agente saiu e sobrou só o terminal, e "(encerrada)" a aba que ficou sem terminal; o nome inteiro aparece com o mouse em cima. Um fundo comum mostra onde o time começa e termina. Aberto, o grupo separa as abas por tarefa: o objetivo da tarefa vem antes das abas dela, e cada aba diz só o papel. O botão logo depois do CTO, como **+6 abas**, mostra as abas; aberto, ele vira o ícone **«** no mesmo lugar, que esconde de novo. Fechado, ele mostra o ícone de trabalhando, ou um ponto vermelho quando algum papel escondido espera você. A aba ativa aparece sempre, e cada grupo lembra se estava aberto. O botão direito nele pergunta "Fechar N abas de quem entregou?", com **Fechar** e **Cancelar**, só para esse time; as abas encerradas fecham junto. Na barra lateral **Agents**, os papéis de cada CTO ficam agrupados por tarefa: o objetivo da tarefa ("Login com dois fatores"; sem objetivo, o id do run), o número de agentes e o estado do mais urgente (trabalhando, esperando você), e, um nível abaixo, os papéis com os mesmos nomes curtos ("Front", "Back", "QA"). O que o CTO abriu fora de uma tarefa fica por último, em "Outros agentes". Um clique no nome da tarefa dobra o grupo; com o mouse em cima aparecem o objetivo inteiro e o id do run. Dentro do grupo, as abas seguem o estado: quem espera você, quem trabalha, o resto, e por último as "(saiu)" e "(encerrada)", apagadas. As abas só de canvas vêm antes de todas, com o ícone do fluxo. A rodinha do mouse sobre a barra rola as abas, uma por clique da rodinha, sem trocar a aba aberta. Com o mouse em cima de um papel, na barra ou na lista **Agents**, aparece onde está o relatório e o veredito ("Relatório: .herdr/runs/<run>/security.md · BLOQUEIA"), com "(rodada anterior)" quando já houve tarefa nova depois.

## Outras frentes: o CMO de cada marca

O desenvolvimento fica nos repositórios git. As outras frentes da empresa trabalham numa pasta comum do computador ou do Google Drive, com um líder próprio. A primeira é marketing.

- **Criar:** no painel, **Novo líder** → **Marketing** → a pasta da marca (ou "Outra pasta…"). O CMO abre como aba e aparece em **Líderes**, como os CTOs. Pelo terminal: `hc run cmo "tarefa"` na pasta da marca. Num projeto que já tem outro time (um CTO, por exemplo), o CMO fica na subpasta `marketing/` do projeto, com o próprio `marca.md` e o próprio `.herdr/team.md`, e a aba dele abre no espaço do projeto. O mesmo vale para o CTO e para os líderes de outra frente (`dev/` e uma subpasta com o nome da frente): cada time tem a sua pasta, e o `herdr-role` e o painel leem o `team.md` dessa pasta.
- **Entrevista:** na primeira vez, o CMO lê o que já existe (skills de marca, pastas de identidade, site) e pergunta, uma coisa por vez: o negócio, o público, os pilares, a voz, o que nunca dizer, quantos posts por semana em cada rede e quais contas estão conectadas. Ele escreve o `marca.md` e pede o seu sim.
- **A pasta da marca:** `marca.md` (quem é, pilares, voz, público, ritmo), `entrada/` (o material da semana: prints, fotos, notas, números), `posts/<ano>-S<semana>/` (um arquivo por post e as imagens dele) e `.herdr/` (o time, com `area: marketing` no `team.md`, e os relatórios).
- **Time:** Estrategista (`estrategia`: pauta, campanhas, público), Redator, Designer (Canva; sem ele, o briefing da arte) e Revisor de marca (`revisor`: confere pilares, voz e se algo foi inventado). Os papéis de marketing só aparecem nas pastas de marketing, e os de desenvolvimento só nos projetos.
- **A semana:** você joga o material na `entrada/` e pede a semana. O estrategista monta a pauta, você aprova em **Esperando você**, o redator e o designer fazem cada post, o revisor confere, e você aprova post por post (Aprovar, Pedir ajuste, Descartar). Os workflows (`semana`, `campanha`, `publico`, `desempenho`) estão em `herdr-core/roles/workflows-marketing.md`.
- **Matéria-prima:** a fonte não é obrigatória, mas entra no campo `fonte:` do post quando existe. Fato, número, cliente, resultado ou depoimento inventado é barrado pelo revisor. Post educativo ou de opinião pode sair mesmo sem material.
- **Publicar:** nada vai para rede social sem o seu sim para aquele post. Depois do sim, o CMO pergunta se agenda (pelo conector da conta conectada) ou se você posta à mão. Cada post guarda o estado: `rascunho`, `aprovado`, `agendado`, `postar-a-mao` ou `descartado`.
- **Entregas dos CTOs:** o CMO roda `herdr-ctos` para ver o que os projetos entregaram. Uma funcionalidade nova vira assunto de post.
- **Instruções:** ficam em `herdr-core/prompts/cmo.md`. O mesmo gancho do CTO faz o CMO refazer pela caixa uma pergunta que ficou solta no texto.

## Outras frentes: frente livre

Vendas, Financeiro, Jurídico, Atendimento ou qualquer outra: você dá o nome, e o líder da frente monta o time com você. A frente vale só para aquela pasta, e nenhuma frente nova precisa de mudança no Dux Herdr.

- **Criar:** no painel, **Novo líder** → **Outra frente** → escreva o **Nome da frente** → a pasta (ou "Outra pasta…"). O líder abre como aba e aparece em **Líderes** com o nome da frente no lugar de "CTO" (também no aviso do Windows e no `herdr-ctos`). Pelo terminal: `hc run lider "tarefa"` na pasta, com o rótulo `herdr.frente=<nome>`.
- **Pasta que já tem frente:** uma pasta com `.herdr/team.md` só oferece a frente dela, qualquer que seja o botão escolhido. Assim ninguém abre um CTO numa pasta de Vendas, nem um líder de Vendas num projeto.
- **Entrevista:** na primeira vez, o líder lê o que já existe na pasta e pergunta, uma coisa por vez: o que a frente entrega e para quem, o ritmo, de onde vem a matéria-prima, o que precisa do seu sim e o que nunca fazer. Depois mostra as fases, os papéis (com o modelo de cada um) e os fluxos, e só grava depois do seu sim.
- **A pasta da frente:** `.herdr/team.md` (frontmatter `frente:`, `area:` e `fases:`, e o que a frente entrega), `.herdr/roles/` (os papéis dela), `.herdr/workflows.md` (os fluxos) e `.herdr/runs/` (os relatórios). No painel, as fases seguem a ordem da linha `Etapas:` de cada rodada, ou a do `fases:`.
- **Só o líder envia:** os papéis nunca mandam mensagem, publicam, agendam, pagam ou assinam: entregam rascunho. O líder pergunta pela caixa, para cada envio, o que vai sair e para quem, e as ferramentas que enviam pedem confirmação na tela. Pagamento, transferência e assinatura o líder só prepara: quem faz é você.
- **Exemplo pronto:** as instruções trazem uma frente de Estratégia como exemplo (papéis `analista` e `revisor`, fases Pesquisa, Análise e Revisão), só para guiar a entrevista.
- **Instruções:** ficam em `herdr-core/prompts/lider.md`. Mudar um papel ou um fluxo depois é só pedir ao líder: ele propõe e grava com o seu sim.

## Painel e canvas

O painel do Dux Herdr fica no lado direito da janela, com o título **Dux Herdr**.

- **Resumo no topo:** o título do painel diz o estado do time, como "2 esperando você · 1 trabalhando · 1 reprovada sem correção" (em vermelho quando alguém espera ou uma revisão reprovou) ou "Ninguém trabalhando agora". Com o mouse em cima, a dica diz quem espera, quem trabalha e quais tarefas reprovaram. O clique leva ao primeiro que precisa de você: quem espera, senão a tarefa reprovada, senão quem trabalha.
- **Teclado:** clique no painel e use ↑/↓ (ou j/k) para andar entre o resumo, quem espera, CTOs, tarefas, papéis e as linhas de arquivar, decisões, time, terminados e arquivados; Enter abre e Esc sai do painel. Os botões (os do topo, o do relatório, **Responder depois**, **Pedir correção ao CTO**, **Restaurar**, fechar terminais) vão pelo Tab, com contorno de foco e nome para leitor de tela, e têm pelo menos 24 px. Um relatório aberto volta ao painel com Esc. Texto cortado mostra o valor inteiro ao parar o mouse em cima.
- **Ordem dos CTOs:** o CTO do espaço em que você está vem primeiro (a aba dele está nesse espaço, ou ele trabalha na pasta do espaço). Depois vêm os que esperam você, os que trabalham e o resto.
- **Esperando você:** logo abaixo, cada CTO ou papel parado esperando você aparece com a pergunta, as opções, o projeto e há quanto tempo espera. Um clique leva ao agente, e a resposta é sempre dada lá. O vermelho fica no título e no ponto de cada card; as bordas são cinza, para o topo do painel não ficar todo vermelho, e nenhum ponto pisca. O CTO faz toda pergunta pela caixa de pergunta, com opções para clicar: se ele terminar a vez com uma pergunta solta no texto, um gancho (`herdr-pergunta`) o faz refazê-la pela caixa, uma vez. Um CTO aberto antes disso, que terminou a vez com uma pergunta no texto ("quer que eu…?"), também entra, como "pergunta", e o card dele diz "fez uma pergunta" em vermelho, no painel e no canvas. O painel acha a pergunta em qualquer parte da última resposta e, quando há mais de uma, mostra a primeira com "(+1 pergunta)". Ele lê isso na tela do CTO, então pode errar. **Responder depois** tira a pergunta da lista até o CTO trabalhar de novo.
- **Depois de desligar o PC:** o `hc` devolve cada terminal só como um shell vazio, porque o Claude não diz a ele como ser retomado. Por isso cada líder (CTO, CMO ou de frente livre) grava no próprio terminal o id da conversa que está usando (gancho `herdr-retomar gravar`). Quando o Herdr abre de novo, o painel roda cada líder outra vez como era, na mesma conversa e com as instruções. Um papel que estava no meio de uma tarefa volta só como shell vazio: o `herdr-retomar` fecha esse shell (o nome dele travaria a nova delegação) e, quando o líder volta, avisa quais papéis pararam sem relatório ("tst: back"), para ele delegar de novo o que ainda fizer sentido. A tarefa de cada papel continua em `.herdr/runs/<run>/<papel>.task.md`. Um líder que você já abriu como um Claude comum volta assim: dê `/exit` nele e rode `herdr-retomar agora <terminal>`. Com o plugin ponytail instalado, o `herdr-retomar` aquece antes o índice de conversas dele (até 60 s), senão cada líder retomado mostraria "ponytail band: could not restore the task ledger".
- **Árvore por CTO:** cada CTO, com os seus runs e, dentro de cada run, os papéis por fase. Quem espera você vem primeiro. O cabeçalho do CTO mostra o estado, o projeto e se a entrevista ainda não gravou o time, e tem botões para abrir o time e ir até o CTO.
- **Papéis:** cada linha mostra o estado (trabalhando, esperando você, entregou, rodada anterior), "refeito N×" e o veredito: quando reprova ou bloqueia, a linha diz só "reprovou" (ou "bloqueou"), sem repetir o veredito; quando aprova, ele aparece em verde. "Rodada anterior" quer dizer que o CTO já mandou uma tarefa nova depois daquele relatório. Um veredito escrito antes de uma tarefa nova fica apagado, com "rodada anterior", e não conta mais no estado do run. Quando uma revisão reprova e o CTO pede correção, uma linha embaixo do título diz quem refaz e por quê: "Refazendo: Back, porque QA reprovou e Segurança bloqueou". A tag do modelo só aparece quando o papel usa outro modelo que não o do CTO (Gemini, DeepSeek, Qwen...); em runs antigos, ela mostra o modelo provável, apagado e com "?": o que o mesmo papel usou em outro run da mesma tarefa, ou o primeiro da cadeia do papel. Só conta como papel um arquivo com tarefa (`<papel>.task.md`) ou de um papel do time; uma anotação solta no run, como `volta2.md`, não vira card. Quando o primeiro modelo da cadeia do papel foi pulado, uma linha diz quem assumiu e por quê: "Claude no lugar de DeepSeek (sem cota)". A comparação é com a cadeia do dia em que a tarefa começou (o `herdr-delegate` grava o primeiro da cadeia em `<papel>.agent.json`), então mudar a cadeia depois não cria aviso em runs antigos. Com a prévia ligada, aparecem as últimas linhas da tela de quem trabalha, sem os avisos e réguas da interface do agente.
  - **Clique num papel:** leva ao terminal do agente, quando ele está aberto. Se a revisão dele reprovou e o terminal já fechou, leva ao CTO, que pede a correção. O relatório abre pelo ícone de documento ao lado da linha; um papel sem agente para onde ir abre o relatório direto. Parando o mouse em cima, a dica diz para onde o clique leva. No canvas vale o mesmo, com o ícone no topo do card.
  - **Tempo e ação:** quem trabalha ou espera você diz há quanto tempo, como "trabalhando há 12 min", no painel e no canvas. Embaixo vem o que o agente diz estar fazendo agora, na língua do agente (o Claude Code escreve em inglês). Essa linha aparece quando a prévia da tela está desligada ou na densidade compacta. No painel, o CTO ganha as duas linhas mesmo na densidade compacta.
  - **Revisão reprovada:** o papel que reprovou diz "reprovou" (ou "bloqueou"), no painel e no canvas, em qualquer densidade: em vermelho enquanto ninguém corrige; com o CTO corrigindo, em cinza, porque não precisa de você. Enquanto ninguém corrige, a tarefa mostra **Pedir correção ao CTO**: o botão manda ao CTO o que a revisão reprovou, com o caminho do relatório, e pede a correção. Se você está escrevendo no terminal do CTO, a mensagem espera o seu rascunho. Depois do envio, o botão vira "Pedido enviado ao CTO". Com o CTO trabalhando ou esperando você, o botão some.
- **Cada tarefa num card:**
  - **Título:** a frase do que a tarefa entrega. O CTO a escreve em `.herdr/runs/<run>/objetivo.md`, junto com as etapas planejadas (`Etapas: Design, Construção, Revisão`). Em runs antigos, a frase vem da tarefa do primeiro papel. Quando a tarefa só aponta para outro arquivo ("Leia .herdr/runs/<run>/tarefa-back.md e siga"), a frase vem desse arquivo. Uma regra em maiúsculas no começo ("MODO ANÁLISE: não edite nada") não vira título.
  - **Onde está:** "Etapa 2 de 3: Construção (Front) · depois: Revisão"; "Parou em Construção" quando ninguém trabalha.
  - **Mesma tarefa junta:** runs do mesmo projeto com nomes que começam igual (`login`, `login2`), mesmo em outro worktree, viram um card só. O card principal é o run onde alguém trabalha ou espera você; sem ninguém, o mais novo. Os outros ficam em "Execuções anteriores". Um run que o CTO abriu sem gravar o `cto.json` herda o CTO dos outros runs da tarefa, e fica embaixo do CTO certo.
  - **Terminados:** um card sem ninguém trabalhando e parado há mais de 30 min desce para **Terminados**, recolhido. Uma tarefa com revisão reprovada e ainda sem correção nunca desce: fica aberta, com a borda vermelha. Quando todas as tarefas de um CTO terminaram, a mais recente continua à vista, para mostrar onde ele parou.
  - **Outros agentes:** o que o CTO abriu fora de um run (uma sessão `/bunshin`, um ajudante) aparece embaixo dele, com o estado e um clique para a aba. Quando um deles para num aviso na tela (servidor MCP novo, confiar na pasta, permissão), ele entra em **Esperando você** como "aviso na tela": o painel lê o fim da tela desses agentes, porque o `hc` não sabe o estado deles.
- **Estado do run:** "precisa de você", "em andamento", "reprovado na revisão" (QA ou segurança reprovaram, e a linha de baixo diz "QA reprovou: falta corrigir"), "CTO corrigindo" (a revisão reprovou e o CTO está trabalhando; a linha diz só "QA reprovou"), "aprovado", "entregue" ou "parado". Um agente parado num aviso do Claude Code antes de começar (confiar na pasta, MCP) conta como "esperando você".
- **Arquivar:** uma tarefa terminada sai da lista com **Arquivar esta tarefa**. A pasta vai para `.herdr/runs/_arquivo` e nada é apagado. A seção **Arquivados**, no fim do painel, mostra a frase de cada tarefa e tem **Restaurar**. Se arquivar ou restaurar falhar, o painel diz o motivo e pede para tentar de novo. Os erros de leitura dizem o que fazer ("Clique em Atualizar").
- **Botões do topo:** novo líder (CTO ou CMO), abrir o canvas, canvas ao lado (dividir a tela), atualizar, exibir (preferências e telas) e recolher o painel. São ícones, e o nome aparece ao parar o mouse em cima; em **Exibir → Botões**, escolha **Texto** para ver os nomes escritos. Para trazer o painel de volta, use o símbolo do Dux no começo da barra de abas (ao lado do skillshare), que mostra "N esperando". A barra ocupa a largura toda da janela, o + de nova aba vem logo depois da última aba, e ela termina nos botões de minimizar, maximizar e fechar; o painel e o skillshare abrem abaixo dela. Nos layouts sem o painel, o símbolo leva direto a quem espera você, ou abre o painel por cima.
- **Barra lateral:** o bloco **Spaces** fica do tamanho dos espaços que existem (cresce quando você cria um, até rolar a partir de uns 10), e a lista de agentes fica com o resto da altura.
- **Limites dos modelos:** na barra lateral, logo acima de Settings, cada agente e modelo com o limite mais apertado. Em **Exibir → Estilo dos limites**:
  - **Simplificada:** uma linha por modelo, com o número que importa ("58% usado", "volta ter 15h", "sem cota", "sem login", "disponível"). Um modelo pulado mostra o motivo em palavra, não só a cor. O vermelho fica só para quem não pode pegar tarefa agora (esgotado, sem cota, sem login); perto do limite, a pausa avisa. As barras usam a cor de destaque do tema, e o ponto de um modelo que está bem é um anel. Parando o mouse em cima, aparecem o motivo e o que fazer.
  - **Compacta** (o padrão): o limite mais apertado, uma barra e quando ele zera.
  - **Completa:** plano, consumo de hoje e dos últimos 7 dias, todas as barras, saldo e avisos.

  Um modelo que nenhum papel tem no `chain:` (como o Codex, que aparece sozinho quando está instalado) leva "fora do time" em cinza: o CTO não delega para ele até você cadastrá-lo em Modelos do time e pô-lo na cadeia de um papel.

  Com a barra lateral recolhida, cada modelo vira um ponto colorido. Num layout sem esse bloco, os limites aparecem no fim do painel. Veja [Consumo dos modelos](#consumo-dos-modelos).
- **Canvas:** cada tarefa vira um diagrama de fluxo, com o CTO à esquerda e os papéis por fase; num espaço mais alto que largo, o fluxo corre de cima para baixo. Quando o fluxo não cabe na largura mas sobra altura, ele quebra em fileiras, lidas da esquerda para a direita como um texto, e uma ligação só desce do fim de uma fileira para o começo da próxima.
  - **Barra de cima:** um menu curto troca de CTO (com um ponto vermelho quando alguém de outro CTO espera você), e as tarefas desse CTO aparecem pela frase. As que não cabem na largura vão para um botão **+N**, que lista as outras; a tarefa em tela sempre aparece. O canvas segue a aba em foco: mostra o CTO daquela aba, ou o CTO de um papel aberto nela; numa aba sem nenhum dos dois, o CTO do projeto do espaço. Depois que o Herdr reinicia, o terminal do CTO volta como shell comum e é reconhecido pelo nome (`cto-...`). Escolher um CTO no menu fixa o canvas nele, e **Seguir a aba em foco**, no topo do menu, volta a seguir. Para desligar, use **Exibir → Canvas segue a aba**. Sem uma escolha sua, o canvas abre na tarefa em que alguém trabalha ou espera você. Uma tarefa escolhida à mão fica na tela até outra tarefa desse CTO começar a trabalhar; aí o canvas passa a mostrar a que trabalha.
  - **Cabeçalho:** a frase da tarefa, onde ela está e o estado, como no painel, e quem refaz depois de uma revisão reprovada. Com a revisão reprovada e ninguém corrigindo, aparece **Pedir correção ao CTO**.
  - **Card do CTO:** mostra o nome sem o "cto-" do começo, porque a linha de baixo já diz "CTO". O nome inteiro aparece com o mouse em cima.
  - **Etapas que faltam:** as etapas planejadas pelo CTO que ainda não começaram aparecem como cards pontilhados no fim do fluxo.
  - **Outros runs desta tarefa:** um card à esquerda do CTO lista os outros runs da mesma tarefa; um clique abre o run ali, e **Voltar ao atual** volta.
  - **Arrastar e rolar:** rolar sobre a barra de cima ou sobre um relatório aberto não mexe no fluxo, e o fluxo nunca sai todo da tela. Quando parte dele fica fora, aparece **Ver o fluxo inteiro**. Dividido, o pane se chama "Canvas do time". Dá para arrastar os cards; a posição fica salva por run. Os ícones da barra fazem zoom, ajustam à tela, voltam ao arranjo automático, dividem a tela e abrem o Exibir. O canvas abre em janela, em tela dividida ou numa aba da área principal.
- **Terminais que sobram:** quando o agente de um papel sai, ou para depois de entregar o relatório, o terminal continua aberto. No fim do painel aparece **Fechar N terminais de quem já entregou**. O clique lista os nomes e pede confirmação, porque o histórico da tela desses terminais some. Um terminal que voltou a trabalhar depois do clique fica aberto.
- **Exibir:** primeiro **Telas**, com a opção em uso marcada; depois botões em ícone ou texto, tamanho do texto e do card, densidade, o que aparece (prévia, modelo, vereditos, decisões), papéis visíveis, ordem dos runs, agrupar por CTO, onde o canvas abre, e cores de estado. **Padrão** pede uma confirmação antes de apagar as suas escolhas. As preferências valem no painel e no canvas.

## Consumo dos modelos

O bloco **Limites dos modelos** lê o `herdr-uso`, que junta o que cada agente já grava nesta máquina:

| Agente | Plano | Consumo | Saldo |
|---|---|---|---|
| Claude | o da conta (Pro, Max 5x, Max 20x) | **% do limite** da janela de 5 horas e da semana, com a hora em que zera; e tokens por dia, dos registros do Claude Code | não tem saldo: o plano é por limite |
| DeepSeek (OpenCode grátis) | grátis | tokens de hoje e da semana (`opencode stats`); o limite grátis aparece como **esgotado, volta às HH:MM** quando acaba (o OpenCode não diz o % antes disso) | não tem |
| Modelos do `herdr-models` pelo OpenCode | o provedor | tokens e custo (`opencode stats`); no OpenRouter, **% do limite de gasto da chave** (com o dia em que zera) e, em modelos `:free`, os pedidos grátis do dia | OpenRouter e DeepSeek API: o saldo e uma barra do quanto já foi gasto |
| Antigravity | o que o próprio `agy` informa para a conta logada (ex.: Antigravity Starter Quota), o mesmo do `/usage` dele | **% da cota da semana**, com o dia em que volta; e pedidos por dia (ele não grava tokens) | não informa |
| Codex (CLI ou app) | o da conta ChatGPT (ex.: Plus), que o próprio Codex grava | **% do limite** da janela de 5 horas e da semana, com a hora em que zera, lido dos registros do Codex (`~/.codex/sessions`); aparece sozinho quando o Codex está instalado, ou na linha do modelo cadastrado com `--comando "codex …"` | não tem saldo: o plano é por limite |

- O % do limite do Claude vem da linha de status do Claude Code: a cada resposta, o Claude Code informa quanto do plano já foi usado, e o `herdr-statusline` mostra isso na linha (`Opus 5.5 · 5h 42% · 7d 21%`) e guarda para o painel. O Antigravity faz o mesmo com a cota da semana, pela linha de status dele. O instalador liga as duas linhas de status, a menos que você já tenha uma; nesse caso, chame o `herdr-statusline` dentro da sua. O Codex não precisa de linha de status: ele já grava o % a cada resposta. O número é o da última vez que o Claude Code, o Antigravity ou o Codex abriu.
- Tokens contam entrada, saída e escrita de cache. A leitura de cache fica de fora, porque é barata e passa de milhões por dia.
- O saldo é consultado no próprio provedor, com a chave que já está no login do OpenCode ou na variável `<PROVEDOR>_API_KEY`, no máximo a cada 10 minutos. Nada mais sai da máquina.
- Quando um agente fica sem limite, o `herdr-delegate` anota, e o painel mostra "sem limite desde 14:32" (com a hora de volta, quando o aviso traz) por até 24 horas.
- A primeira leitura do dia pode levar uns 30 segundos; as outras, 2 ou 3. O painel atualiza a cada 5 minutos e no botão atualizar.
- Para corrigir o plano que aparece: `herdr-uso plano claude "Max 20x"`. Texto vazio volta ao detectado.

## Economia de tokens

Os planos pequenos acabam rápido. O Dux Herdr economiza de dois jeitos:

**Cota antes de delegar.** Quando chega a vez de cada modelo da cadeia, o `herdr-delegate` pergunta ao `herdr-uso --pode <template>`. Um modelo mais atrás só é conferido se os da frente não puderem fazer a tarefa, então um pausado no fim da cadeia não segura quem está livre:

| Situação | O que acontece |
|---|---|
| Esgotado: alguma janela do limite em 100% (Antigravity sem cota da semana, OpenCode grátis no limite) | o modelo é pulado até a janela zerar, sem abrir o agente |
| Pausa: é a vez do modelo, e o limite de 5 horas ou o semanal chegou na porcentagem de pausa dele (padrão 80%) | a tarefa espera, e o painel pergunta em **Esperando você** (com um aviso do Windows): **Continuar com** o modelo (vale até aquela janela zerar), **Esperar até 13:30** (a tarefa fica em "esperando o limite" e começa sozinha com o mesmo modelo quando o uso cair abaixo da pausa; até lá dá para trocar por **Continuar agora** ou **Usar outro modelo…**), **Passar para** o próximo da cadeia (o modelo pausado vai para o fim, só entra se os outros falharem; quando ele é o último, o botão é **Pular** e ele não abre) ou **Usar outro modelo…** (a lista abaixo; o escolhido faz só esta tarefa). Depois de responder, se outras tarefas pausaram pelo mesmo modelo, **Fazer o mesmo nas outras** aplica a mesma escolha a elas. Sem resposta em 4 horas, passa para o próximo (`herdr-uso escolher <tarefa> continuar\|esperar\|proximo`) |
| Nenhum modelo sobrou (você pulou o último, ou todos ficaram sem limite, sem login ou sem template) | a tarefa para e fica em **Esperando você** ("tarefa parada"). **Continuar…** lista os modelos (menos os removidos): primeiro os da cadeia do papel, na ordem dela, depois os outros, e por último os sem limite agora, com a hora em que voltam ("Antigravity · semana 100% · volta 15:55"). Cada um mostra o uso ("5 h 92% · semana 29%"); o que você escolher faz só esta tarefa, e a ordem do papel não muda. Se ele também parar, a tarefa volta a esperar. Sem escolha em 24 horas, a tarefa não é feita e o CTO recebe o aviso (`herdr-uso escolher <tarefa> usar <template>`). Os botões desses cartões vão pelo teclado (Tab, Enter), com contorno de foco e nome para o leitor de tela |
| Acima da reserva: Claude acima de 80% (sobra para o CTO), Antigravity acima de 90% | vai para o fim da cadeia e só entra se os outros falharem |
| Abaixo da reserva, ou sem dados de limite | segue na ordem da cadeia |

A pausa só segura a abertura do agente: quem já está trabalhando termina a tarefa. Ela se liga e desliga por modelo em **Modelos do time** (Claude, Codex e Antigravity, os que têm limite de 5 horas ou semanal), com a porcentagem de cada janela em passos de 5%; pelo terminal: `herdr-uso pausa claude off`, `herdr-uso pausa codex 5h 85`, `herdr-uso pausa codex semana 90`. Para mudar a reserva de um modelo: `herdr-uso reserva claude 90` (100 = só pula quando esgota). Para desligar numa tarefa: `HERDR_IGNORE_COTA=1`.

**O modelo reserva não gruda.** Cada tarefa nova confere de novo a cadeia do papel, então o modelo padrão volta assim que o limite dele zera. O CTO só troca a cadeia (`CHAIN=...`) para repetir, uma vez, a tarefa que acabou de falhar; fora disso o `herdr-role` ignora a troca e avisa. Para fixar um modelo que você pediu, o CTO usa `HERDR_CHAIN_FIXA=1`.

**Instruções enxutas.** Cada papel recebe as mesmas regras:
- buscar (grep/rg) antes de abrir arquivos e ler só o trecho que precisa;
- dos relatórios anteriores, ler só o resumo;
- usar o ai-memory em vez de reler o projeto;
- rodar só os testes do que mudou;
- escrever um relatório de umas 40 linhas que começa por `## Resumo`, sem colar arquivos nem logs.

O CTO lê o resumo de cada relatório e abre o resto só quando a decisão depende dele. Ele também usa o workflow mínimo para a tarefa: sem UI/UX quando não há tela, sem devops quando não há infra.

## Telas

Escolha em **exibir → Telas**, ou no PowerShell com `herdr-telas.ps1 <opção>`:

| Telas | Opção | Tela principal | Outra tela | Para quê |
|---|---|---|---|---|
| Uma | `unica` (Visão geral) | `tela-unica`: terminais e painel da orquestração; skillshare recolhido | — | ver o time sem trocar de janela |
| Uma | `unica-foco` (Foco) | `tela-unica-foco`: terminais largos, painel recolhido; o botão Dux Herdr mostra quantos esperam você | — | escrever código com o máximo de espaço |
| Uma vertical | `vertical-unica` (Tudo numa coluna) | `tela-vertical`: abas; "Esperando você" (uma linha quando ninguém espera, cresce com a fila); o terminal; o canvas do time logo abaixo (some sozinho quando a aba da frente já tem um canvas dividido, para não repetir); embaixo, a árvore do time à esquerda e, numa coluna à direita, os espaços, os limites dos modelos e Settings (Ctrl+Shift+B esconde essa coluna e a árvore ocupa a largura toda) | — | usar o Herdr inteiro num monitor em pé |
| Duas lado a lado | `horizontal` (Acompanhar) | `trabalho`: terminais e barra lateral; o símbolo do Dux mostra quem espera e leva até ele | painel à esquerda e canvas à direita | acompanhar o time o tempo todo |
| Duas lado a lado | `horizontal-canvas` (Canvas em foco) | `trabalho-foco`: só terminais, sem barra lateral (Ctrl+Shift+B traz de volta) | "Esperando você" no topo (cresce com a fila) e o canvas grande | ver o fluxo e responder rápido |
| Vertical + horizontal | `vertical` (Acompanhar) | `trabalho` | na vertical, "Esperando você", o canvas (de cima para baixo) e a árvore do time | lista e diagrama juntos |
| Vertical + horizontal | `vertical-lista` (Lista) | `trabalho-foco` | na vertical, o painel inteiro; o canvas abre pelo botão | ver muitos CTOs e papéis de uma vez |

Com duas telas, a outra tela recebe uma segunda instância do Herdr, com a pasta `~\.config\herdr-app-tela2`:
- Ela se liga ao mesmo `hc`, então vê os mesmos terminais.
- Abre maximizada na outra tela. Nas opções verticais, escolhe a tela mais alta do que larga.
- Os mods da orquestração são os mesmos nas duas janelas, por junção de pasta, e as preferências do Exibir vêm da janela principal.
- Uma opção de tela única fecha a segunda janela.

## O que tem aqui

| Pasta | Vai para | O quê |
|---|---|---|
| `bin/` | `~\.local\bin` | `herdr-atualizar` (instala e atualiza o Dux Herdr sem trocar o que você configurou), `herdr-models` (cadastro de modelos de qualquer provedor), `herdr-uso` (plano, consumo e saldo de cada modelo), `herdr-statusline` (linha de status do Claude Code e do Antigravity com o % do limite), `herdr-pergunta` (faz o CTO refazer pela caixa de pergunta a pergunta que ficou solta no texto), `herdr-retomar` (devolve cada líder, como CTO ou CMO e na mesma conversa, depois que o PC desliga, e avisa quais papéis pararam sem relatório), `herdr-delegate` (roda um agente com a cadeia de modelos e o failover), `herdr-role` (um papel do time), `herdr-runs` (os runs em JSON, arquivar e restaurar), `herdr-ctos` (o que cada líder faz), `herdr-watch` (notifica quando um líder espera você), `herdr-preflight` (confere o projeto antes do time começar), `herdr-notify.ps1` (notificação do Windows), `herdr-telas.ps1` (as opções de telas) |
| `herdr-core/` | `%APPDATA%\herdr-core` | templates dos agentes, `prompts/cto.md`, `prompts/cmo.md` e `prompts/lider.md` (instruções do CTO, do CMO e do líder de frente livre), papéis globais e `roles/workflows.md`, `config.toml` (Git Bash como shell) |
| `herdr-app/mods/` | `~\.config\herdr-app\mods` | `orquestracao` (painel, Exibir, Novo líder), `orquestracao-canvas` `dux-abas`, `dux-chrome` e `dux-agentes` (cópias da barra de abas, do topo da barra lateral e da lista Agents do Herdr, licença Apache-2.0: o + logo depois da última aba, as abas dos papéis agrupadas atrás do CTO, os papéis de cada CTO agrupados por tarefa na lista Agents e o logo do Dux Herdr no lugar do do Herdr) |
| `herdr-app/layouts/` | `~\.config\herdr-app\layouts` | `orquestra`, `tela-unica`, `tela-unica-foco`, `tela-vertical`, `trabalho`, `trabalho-foco` (os da segunda tela, o `herdr-telas.ps1` cria) |
| `herdr-app/prefs.json` | `~\.config\herdr-app\shared.json` | preferências do Exibir (só na primeira instalação) |
| `instalar.ps1`, `configurar.ps1`, `respostas-exemplo.json` | — | instalar, o menu de configuração e um exemplo de respostas para ele |
