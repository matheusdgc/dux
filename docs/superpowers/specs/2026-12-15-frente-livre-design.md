# Frente livre: um líder de qualquer frente, definido na própria pasta

## Por quê

A pessoa quer orquestrar a empresa inteira, frente por frente. Hoje há duas frentes, escritas à mão no código: Desenvolvimento (CTO) e Marketing (CMO). Cada frente nova (Vendas, Financeiro, Jurídico, Atendimento...) dependeria de alguém escrever template, instruções, papéis e mudar o código em uns 8 lugares.

A frente livre tira essa dependência: a pessoa dá o nome da frente no painel, o líder entrevista a pessoa e monta os papéis e os fluxos daquela frente, e tudo vale **só para aquela pasta** (decisão da pessoa). Isso segue o cerne do Dux Herdr: liberdade e personalização, nada fixo que a pessoa não possa mudar.

## Objetivo

- No painel, **Novo líder → Outra frente**, com o nome que a pessoa quiser, numa pasta qualquer.
- Na primeira vez, o líder entrevista a pessoa e escreve o time da frente na pasta: o que ela entrega, papéis com fases, fluxos de trabalho e o que precisa de aprovação.
- Depois, trabalhar com ele como com o CTO e o CMO: pedir, acompanhar no painel, responder em **Esperando você**, receber o toast do Windows, voltar depois de desligar o PC.
- Uma frente nova nunca mais exige mudar código.

## Não é objetivo

- Frente global ou modelo reaproveitável em outras pastas (a pessoa escolheu "só para aquela pasta"). Copiar `.herdr/` de uma pasta para outra continua possível à mão.
- Trocar o CTO ou o CMO: eles continuam como estão, com instruções e papéis próprios.
- Editar pela aba **Papéis** do painel a cadeia dos papéis da frente: ela só mostra papéis globais. A cadeia de um papel da frente fica no arquivo do papel, e o líder muda quando a pessoa pede.
- Disparo automático por horário (como no CMO, a frente trabalha quando a pessoa chama o líder).

## Não pode acontecer (mesmo funcionando)

- O líder mandar mensagem a cliente, publicar, pagar, transferir, assinar ou aceitar algo sem o "sim" da pessoa para aquela ação; um papel da frente fazer qualquer uma dessas coisas.
- Papéis de uma frente aparecerem em outra pasta, ou papéis de dev/marketing aparecerem para o líder da frente livre.
- O painel, o toast ou a lista de líderes chamarem de "CTO" um líder de Vendas.
- Nome de frente, empresa ou dado da pessoa no repositório público (tudo da frente mora na pasta).
- Pergunta do líder perdida no texto: ele usa o mesmo gancho `herdr-pergunta`.

## Caminhos considerados

| Caminho | Troca | Decisão |
|---|---|---|
| **Um líder genérico (`lider`), com a frente definida em `.herdr/` da pasta** | o código só ganha mais um tipo de líder; o nome da frente vem da pasta; nada global por frente | **Escolhido pela pessoa** |
| Gerar template e instruções por frente no `herdr-core` | vira global (a pessoa descartou) e enche a instalação | descartado |
| Ensinar o CTO ou o CMO a virar qualquer frente | mistura git/testes e marketing com o resto | descartado |

## Desenho

### 1. Mais um tipo de líder: `lider`

As listas de líderes passam de `cto, cmo` para `cto, cmo, lider` em todos os lugares que as têm hoje:

- `team.js` (painel) e a cópia em `orquestracao-canvas/team.js`: `LEADERS`, `leaderKind`, `leaderStart`;
- `herdr-watch` e `herdr-ctos`: `LEADERS`;
- `herdr-retomar`: `LEADERS` e o padrão de nome (hoje `(cto|cmo)-`).

**Nome que aparece:** para `cto` e `cmo`, o de hoje. Para `lider`, o nome da frente: o rótulo `herdr.frente` do terminal (gravado ao criar), e na falta dele o `frente:` do `.herdr/team.md` da pasta, e por último "Líder". Vale no painel (lista de líderes, Esperando você), no canvas, no toast ("tela de Vendas") e no `herdr-ctos` ("## lider-loja (t9) · Vendas").

**Terminal:** `lider-<pasta>`, como `cto-<pasta>` e `cmo-<pasta>`. O rótulo `herdr.project` liga à pasta, como hoje.

### 2. Template, instruções e settings

- `herdr-core/templates/lider.md`: igual ao do CMO, apontando para `prompts/lider.md` e `prompts/lider-settings.json`.
- `herdr-core/prompts/lider-settings.json`: o gancho Stop `herdr-pergunta`, o SessionStart `herdr-retomar gravar lider` e `permissions.ask` para as ferramentas que mandam, publicam, agendam, pagam ou assinam (a lista do CMO mais as de e-mail, mensagem e calendário instaladas; a lista exata fica para quem constrói).
- `herdr-core/prompts/lider.md`: instruções genéricas, no molde do `cmo.md`, sem citar empresa nem frente:
  - **Sua frente:** a pasta, o `.herdr/team.md`; sem ele, a entrevista.
  - **Entrevista (primeira vez):** uma pergunta por vez pela AskUserQuestion. O que a frente entrega e para quem; o ritmo (por pedido, semanal...); de onde vem a matéria-prima (pastas, Drive, conectores, outros líderes pelo `herdr-ctos`); o que precisa do "sim" da pessoa; o que nunca fazer. Depois propõe o time (papéis com fase e cadeia) e os fluxos, mostra tudo e só grava depois do "sim".
  - **Exemplo: Estratégia.** Um exemplo curto de como ficaria uma frente de Estratégia (papéis `analista` e `revisor`, fases Pesquisa → Análise → Revisão, fluxo `diagnostico`), para guiar a entrevista. É só exemplo: não vira frente instalada.
  - **Como trabalhar:** igual ao CMO: escolhe o fluxo em `.herdr/workflows.md`, delega com `herdr-role`, lê os relatórios em `.herdr/runs/`, toda decisão da pessoa pela AskUserQuestion, linha `Etapas:` no `objetivo.md` do run.
  - **Só o líder envia (decidido pela pessoa):** papéis nunca mandam, publicam, agendam, pagam ou assinam; entregam rascunho no relatório. Todo papel que o líder escrever leva essa regra nas instruções (como o "Não publica" dos papéis do CMO). Quem envia é o líder, depois do "sim" da pessoa, com o `permissions.ask` do `lider-settings.json` como trava. Nos papéis a proteção é a instrução, não uma trava: limite aceito pela pessoa.
  - **Limites:** nada sai para fora sem o "sim" daquela ação; nunca inventa fato, número, cliente ou valor; nunca executa pagamento, transferência ou operação financeira (prepara e a pessoa faz); não cadastra modelo pago sozinho; não mexe em `.herdr/` de outra pasta.

### 3. A pasta da frente

```
<pasta>/
  .herdr/team.md        frontmatter: frente: Vendas · area: <slug da frente> · fases: Prospecção, Proposta, Revisão
                        corpo: o que a frente entrega, ritmo, matéria-prima, aprovações, o que nunca fazer
  .herdr/roles/<papel>.md   papéis da frente: label, phase, chain, instruções (formato dos papéis de hoje)
  .herdr/workflows.md   fluxos da frente (formato do workflows-marketing.md)
  .herdr/runs/          relatórios, como hoje
```

- `area:` é o slug da frente (`vendas`). O `herdr-role --list` já mostra só os papéis da pasta quando a área não é `dev` nem `marketing`, porque os globais só batem com essas duas. Confirmar com teste.
- Nomes de papéis seguem a regra do `herdr-role` (a-z e dígitos, 2 a 11 letras). O líder escolhe nomes assim.
- Cadeia de cada papel: proposta pelo líder a partir das cadeias que o `herdr-role --list` mostra (por padrão `claude-dev deepseek-dev`); a pessoa pode mudar na entrevista ou depois.

### 4. Fases no painel

Hoje o painel ordena fases por uma lista fixa (`PHASE_ORDER`) e põe as desconhecidas juntas, no meio. Para a frente livre:

- Run de líder `lider` com linha `Etapas:` (o `herdr-runs` já a lê): as fases seguem essa ordem inteira, inclusive as da lista fixa (Revisão no fim, se as Etapas dizem assim). Sem `Etapas:`, a ordem do `fases:` do `team.md`; sem nenhuma, a lista fixa e depois as outras na ordem em que aparecem (decisão minha).
- As fases de dev e de marketing continuam como estão.

### 5. Painel: Novo líder → Outra frente

- A chave de frentes ganha um terceiro botão, **Outra frente**.
- Escolhido, aparece o campo **Nome da frente** (obrigatório, ex.: Vendas) acima da lista de pastas; sem nome, as linhas de pasta ficam desativadas com a dica "Escreva o nome da frente".
- A ação da linha diz "criar líder de Vendas". Abre `lider` na pasta com os rótulos `herdr.project` e `herdr.frente=<nome>` e a primeira mensagem: "Você é o líder da frente <nome> em <pasta>. Comece pela seção "Sua frente" das suas instruções."
- Uma pasta que já tem líder continua mostrando "abrir <frente>", como hoje.
- **Pasta que já tem `.herdr/team.md`, sem líder vivo** (decisão minha): o diálogo lê o `team.md` de cada pasta da lista. Pasta de outra frente (`frente:`/`area:` de frente livre, `area: marketing`, ou sem `area:` = dev) só oferece a frente dela: "criar líder de Vendas" com o nome já preenchido, "criar CTO" ou "criar CMO", seja qual for o botão escolhido em cima. Assim ninguém abre um CTO numa pasta de Vendas nem um líder de Vendas num projeto de dev, e o nome nunca diverge do `frente:`.
- O `lider.md` também recusa, como o CMO: se o `team.md` da pasta é de outra frente, diz isso e para. Repositório git não é recusado: uma frente pode morar num repositório.

### 6. Depois de desligar o PC

`herdr-retomar` trata `lider` como trata `cto` e `cmo`: o gancho grava a conversa, o painel relança na mesma conversa, e os papéis parados sem relatório são avisados ao líder (já existe).

### 7. Repositório

- `exportar.sh` e `instalar.ps1` levam `templates/lider.md`, `prompts/lider.md` e `prompts/lider-settings.json` (conferir se já copiam as pastas inteiras).
- README: seção "Outras frentes: frente livre" (como criar, a entrevista, a pasta, aprovações) e a linha do `herdr-retomar`.

## Testes que provam

- Instruções: todo papel de exemplo no `lider.md` tem a linha de que não envia nada; o teste de verdade confere que o papel criado na entrevista também tem.
- `tests/lideres.mjs`: `leaderKind` de um terminal `lider-loja` com `herdr.frente=Vendas` dá "Vendas"; sem o rótulo, "Líder"; `leaderStart("lider", ...)` dá o template, o nome e a primeira mensagem com a frente.
- Autotestes: `herdr-watch` (toast "tela de Vendas"), `herdr-ctos` (cabeçalho com a frente), `herdr-retomar` (`lider-` volta como líder; `gravar lider`), `herdr-role` (pasta com `area: vendas` mostra só os papéis dela).
- Fases: um run com `Etapas: Prospecção, Proposta` ordena os papéis nessa ordem.
- De verdade: numa pasta de teste no scratchpad, criar pelo painel a frente "Teste", responder a entrevista com dados fictícios até o `team.md`, um papel e um fluxo estarem gravados, delegar uma tarefa e ver o papel no painel com a fase certa e "Teste" no lugar de "CTO". Fechar o terminal e o espaço de teste depois.

## O que fica para quem constrói

- A lista exata de `permissions.ask` do `lider-settings.json`.
- O texto das instruções `lider.md`, dentro do que a seção 2 diz.
- Visual do campo Nome da frente, seguindo o resto do diálogo.
