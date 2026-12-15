# Frente livre Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Um líder genérico (`lider`) que a pessoa cria pelo painel com o nome de qualquer frente; ele entrevista a pessoa e grava o time da frente em `.herdr/` da pasta.

**Architecture:** O código ganha só mais um tipo de líder (`lider`) em todas as listas de líderes; o nome da frente viaja no rótulo `herdr.frente` do terminal (gravado ao criar e regravado pelo gancho SessionStart a partir do `team.md`). Papéis, fases e fluxos moram na pasta; o painel ordena fases novas pela linha `Etapas:` do run ou pelo `fases:` do `team.md`.

**Tech Stack:** JS dos mods do herdr-app (gpui-kit), Python e Bash dos scripts em `~/.local/bin`, Markdown/JSON do `%APPDATA%/herdr-core`.

**Spec:** `docs/superpowers/specs/2026-12-15-frente-livre-design.md`

## Global Constraints

- Arquivos vivos são editados no lugar: mods em `~/.config/herdr-app/mods/`, scripts em `~/.local/bin/`, core em `%APPDATA%/herdr-core`. O repositório só recebe pelo `./exportar.sh "<msg>"` no fim (a última task).
- `orquestracao-canvas/team.js` fica igual a `orquestracao/team.js` (copie depois de cada mudança).
- `main.js` do mod é CRLF; `herdr-app check <arquivo>` tem que passar depois de cada mudança nele.
- Repositório público: nenhum nome de frente real, empresa, e-mail ou caminho da máquina nos arquivos exportados.
- Só o líder envia: papéis nunca mandam, publicam, agendam, pagam ou assinam.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Abas de teste não podem ficar nos espaços da pessoa: todo terminal e espaço de teste é fechado no fim do teste.

## Review Focus

1. Nome de frente com acento e espaço ("Jurídico e Contratos") → rótulo, prompt, toast e painel mostram igual. Teste na Task 1 e na Task 6.
2. Pasta com `team.md` de dev (sem `area:`) ou de marketing → o diálogo só oferece CTO ou CMO, qualquer que seja o botão de cima. Teste na Task 1 (`frontOfTeam`).
3. Líder antes da entrevista (sem `team.md`) → nome pelo rótulo; sem rótulo, "Líder". Teste nas Tasks 1 e 3.
4. Campo Nome da frente vazio → linhas de pasta desativadas com a dica. Verificação na Task 5.
5. `gravar lider` numa pasta sem `team.md` ou com `team.md` sem frontmatter → não apaga o rótulo existente. Teste na Task 3.

---

### Task 1: team.js — líder `lider`, nome da frente, frente de uma pasta, ordem de fases

**Files:**
- Modify: `~/.config/herdr-app/mods/orquestracao/team.js` (`LEADERS`, `leaderKind`, `leaderStart`, `phases`; nova `frontOfTeam`)
- Modify: `~/.config/herdr-app/mods/orquestracao/main.js:187` e `:1187` (passar a ordem para `phases`)
- Modify: `~/.config/herdr-app/mods/orquestracao-canvas/main.js:93` e `:329` (idem) e copiar `team.js` para `orquestracao-canvas/`
- Test: `tests/lideres.mjs`

**Interfaces:**
- Produces:
  - `LEADERS = { cto: "CTO", cmo: "CMO", lider: "Líder" }`
  - `leaderKind(t) -> string|null`: para `lider`, `t.labels?.["herdr.frente"] || "Líder"`; o resto como hoje.
  - `leaderStart(kind, folder, task, front = "") -> { template, stem, prompt }`: para `lider`, `stem` = `lider-<pasta>` e `prompt` = `Você é o líder da frente ${front} em ${folder}. Comece pela seção "Sua frente" das suas instruções (vínculo, .herdr/team.md e entrevista se ele não existir).` + o mesmo final de tarefa de hoje.
  - `frontOfTeam(text: string|null) -> null | { kind: "cto" } | { kind: "cmo" } | { kind: "lider", front: string }`: `null` sem arquivo; frontmatter com `frente:` → `lider` com esse nome; `area: marketing` → `cmo`; `area:` diferente de `dev`/`marketing` → `lider` com a área capitalizada; qualquer outro texto → `cto`.
  - `phases(roles, hidden = [], order = []) -> [phase, roles][]`: com `order` não vazio e alguma fase fora de `PHASE_ORDER` e de "Outros", a ordem é a de `order` (fases fora dela no fim, na ordem em que aparecem); senão, como hoje.
  - Chamadas de `phases` passam `r.etapas?.length ? r.etapas : (r.fases ?? [])` (`r.fases` vem da Task 2).

- [ ] **Step 1: Testes que falham** — acrescente em `tests/lideres.mjs`:

```js
assert.equal(m.leaderKind({ template: "lider", labels: { "herdr.frente": "Jurídico e Contratos" } }), "Jurídico e Contratos");
assert.equal(m.leaderKind({ name: "lider-loja" }), "Líder", "sem rótulo nem template");
assert.equal(m.leaderKind({ name: "lider-loja-back-claude", parent: "t1" }), null, "papel não é líder");
const l = m.leaderStart("lider", "C:/Empresa/Vendas", "", "Vendas");
assert.equal(l.template, "lider"); assert.equal(l.stem, "lider-vendas");
assert.match(l.prompt, /líder da frente Vendas em C:\/Empresa\/Vendas/); assert.match(l.prompt, /Sua frente/);
assert.equal(m.frontOfTeam(null), null);
assert.deepEqual(m.frontOfTeam("# Projeto\nsem frontmatter"), { kind: "cto" });
assert.deepEqual(m.frontOfTeam("---\narea: marketing\n---\n# Marca"), { kind: "cmo" });
assert.deepEqual(m.frontOfTeam("---\nfrente: Vendas\narea: vendas\n---\n"), { kind: "lider", front: "Vendas" });
assert.deepEqual(m.frontOfTeam("---\narea: financeiro\n---\n"), { kind: "lider", front: "Financeiro" });
assert.deepEqual(m.phases([{ role: "rev", phase: "Revisão" }, { role: "pro", phase: "Prospecção" }, { role: "prop", phase: "Proposta" }], [],
  ["Prospecção", "Proposta", "Revisão"]).map((p) => p[0]), ["Prospecção", "Proposta", "Revisão"]);
assert.deepEqual(m.phases([{ role: "revisor", phase: "Revisão" }, { role: "redator", phase: "Criação" }], [], ["Revisão", "Criação"]).map((p) => p[0]),
  ["Criação", "Revisão"], "só fases fixas: a ordem fixa continua");
```

- [ ] **Step 2:** `node tests/lideres.mjs` → FAIL (`frontOfTeam is not a function` ou assert de `leaderKind`).
- [ ] **Step 3:** Implemente as interfaces acima em `team.js`; atualize as 4 chamadas de `phases`; copie `team.js` para o canvas.
- [ ] **Step 4:** `node tests/lideres.mjs` → `lideres ok`; `herdr-app check` nos dois `main.js` → passed; `diff` dos dois `team.js` → vazio.

### Task 2: herdr-runs `fases` e herdr-role numa pasta de frente livre

**Files:**
- Modify: `~/.local/bin/herdr-runs` (campo `fases` por run; self-test)
- Modify: `~/.local/bin/herdr-role` (só o self-test)

**Interfaces:**
- Produces: cada run de `herdr-runs` tem `'fases': list[str] | None`, lido da linha `fases:` do frontmatter de `<project>/.herdr/team.md` (separada por vírgula), `None` sem ela.

- [ ] **Step 1: Testes que falham**
  - `herdr-runs` self-test: projeto com `.herdr/team.md` = `---\nfrente: Vendas\nfases: Prospecção, Proposta, Revisão\n---\n` → `got[<run>]['fases'] == ['Prospecção', 'Proposta', 'Revisão']`; projeto sem `team.md` → `None`.
  - `herdr-role` self-test: pasta com `team.md` `---\nfrente: Vendas\narea: vendas\n---\n` e `.herdr/roles/prospector.md` → `tem prospector sim` e `tem front nao` e `tem redator nao`.
- [ ] **Step 2:** Rode os dois `--self-test` → `herdr-runs` FALHA no `fases`; o de `herdr-role` já pode passar (o comportamento existe: confirme e anote no ledger).
- [ ] **Step 3:** Implemente `fases` em `herdr-runs` (mesma leitura de frontmatter que o resto do arquivo usa).
- [ ] **Step 4:** Os dois `--self-test` → `self-test ok`.

### Task 3: herdr-watch, herdr-ctos e herdr-retomar reconhecem `lider` e o nome da frente

**Files:**
- Modify: `~/.local/bin/herdr-watch`, `~/.local/bin/herdr-ctos`, `~/.local/bin/herdr-retomar`

**Interfaces:**
- Produces:
  - `LEADERS` com `'lider': 'Líder'` nos três (no retomar, a tupla ganha `'lider'` e o padrão de nome passa a sair de `LEADERS`).
  - watch e ctos: `kind(t, labels=None) -> str`: para `lider`, `(labels or {}).get('herdr.frente') or 'Líder'`. Os rótulos vêm de `hc get --json <addr>` só para líderes `lider` (o `hc ls --all` não traz rótulos). O toast diz `tela de <nome>` para `lider` e continua `tela do CTO`/`tela do CMO`.
  - retomar: `front_of(folder) -> str|None` lê `frente:` do frontmatter de `<folder>/.herdr/team.md`; `gravar('lider')` também grava `herdr.frente=<nome>` quando `front_of(os.getcwd())` dá um nome, e não mexe no rótulo quando dá `None`.

- [ ] **Step 1: Testes que falham** (nos self-tests de cada um):
  - watch: `decide([lider_blocked], {}, {}, 0, labels={'tX': {'herdr.frente': 'Vendas'}})` (ou a forma equivalente que o `decide` receber os rótulos) → corpo contém `tela de Vendas`; `leaders([{'name': 'lider-loja', 'state': 'live'}])` → 1.
  - ctos: `describe(dict(cto, template='lider', name='lider-x'), FakeRuns, '', labels={'herdr.frente': 'Vendas'})` começa com `## lider-x (t9) · Vendas`; sem rótulos → `· Líder`.
  - retomar: `kind_of({**shell, 'name': 'lider-loja'}) == 'lider'`; `front_of` numa pasta temporária com `team.md` `---\nfrente: Jurídico e Contratos\n---\n` → `'Jurídico e Contratos'`; sem `team.md` → `None`; `team.md` sem frontmatter → `None`.
- [ ] **Step 2:** Rode os três `--self-test` → FALHAM nos casos novos.
- [ ] **Step 3:** Implemente.
- [ ] **Step 4:** Os três `--self-test` → `self-test ok`.

### Task 4: template, instruções e settings do `lider`

**Files (em `%APPDATA%/herdr-core/`):**
- Create: `templates/lider.md` (como `templates/cmo.md`, apontando para `prompts/lider-settings.json` e `prompts/lider.md`; `description` genérica)
- Create: `prompts/lider-settings.json` (gancho Stop `herdr-pergunta`; SessionStart `python "$HOME/.local/bin/herdr-retomar" gravar lider`; `permissions.ask` = a lista do `cmo-settings.json` mais as ferramentas instaladas de enviar e-mail, mandar mensagem, criar evento de calendário e publicar)
- Create: `prompts/lider.md` (seções da spec, item 2: Sua frente · Entrevista · Exemplo: Estratégia · O time · Como trabalhar · Só o líder envia · Limites)

**Interfaces:**
- Consumes: `herdr-retomar gravar lider` (Task 3); `fases:`/`frente:`/`area:` do `team.md` (Tasks 1–3).
- Produces: o `team.md` que o líder escreve tem frontmatter `frente:`, `area: <slug>`, `fases:`; cada papel tem `label`, `phase`, `chain` e a linha "Não envia, publica, agenda, paga nem assina nada: entrega rascunho no relatório."; depois de gravar o `team.md`, o líder roda `hc label "$HC_TERMINAL_ID" herdr.frente="<nome>"`.

- [ ] **Step 1: Verificação que falha:** `python -c "import json;json.load(open(r'$APPDATA/herdr-core/prompts/lider-settings.json'))"` → erro de arquivo (ainda não existe).
- [ ] **Step 2:** Escreva os três arquivos. Regras que o `lider.md` tem que dizer, além da spec: recusar (dizer e parar) se o `team.md` da pasta for de outra frente (`frontOfTeam` daria `cto` ou `cmo`); nomes de papel em a-z e dígitos, 2 a 11 letras; cadeia padrão `claude-dev deepseek-dev`; linha `Etapas:` no `objetivo.md` de cada run; nenhum nome de empresa ou frente real.
- [ ] **Step 3:** O JSON carrega; `grep -c "gravar lider" prompts/lider-settings.json` → 1; `grep -c "Não envia" prompts/lider.md` → ≥ 1 (exemplo de papel); `hc templates | grep lider` → aparece.

### Task 5: painel — Novo líder → Outra frente

**Files:**
- Modify: `~/.config/herdr-app/mods/orquestracao/main.js` (`initNewCto`, `startLeader`, `newCtoView`)

**Interfaces:**
- Consumes: `leaderStart(kind, folder, task, front)`, `frontOfTeam(text)`, `leaderKind` (Task 1).
- Produces: `this.kind ∈ {"cto","cmo","lider"}`; `this.front = InputState` do nome; `this.fronts = { [folderLower]: frontOfTeam(...) }` lido com `readTextFile(<folder>/.herdr/team.md)` ao abrir o diálogo; `startLeader(kind, folder, spaceId, cx, front)` acrescenta `--label herdr.frente=<front>` quando `kind === "lider"`.

- [ ] **Step 1:** Terceiro botão **Outra frente** na chave; com ele escolhido, campo **Nome da frente** (rótulo em cima, dica "ex.: Vendas") acima da lista; texto de ajuda: "Cada frente tem um líder, numa pasta. Na primeira vez ele entrevista você e monta os papéis e os fluxos daquela frente, só para essa pasta."
- [ ] **Step 2:** Linha de pasta: com líder vivo, "abrir <leaderKind>" como hoje. Sem líder e com `this.fronts[pasta]`, a ação é a da frente da pasta ("criar CTO", "criar CMO" ou "criar líder de <front>" com esse nome), seja qual for o botão. Sem `team.md`, a ação do botão escolhido; para Outra frente com nome vazio, a linha fica desativada e mostra "Escreva o nome da frente". "Outra pasta…" segue a mesma regra depois de escolher a pasta (lê o `team.md` dela antes de abrir).
- [ ] **Step 3:** `herdr-app check main.js` → passed. Abra o diálogo e tire `herdr-app shot`: confira os três botões, o campo, a linha desativada sem nome, e uma pasta de dev da pessoa mostrando "criar CTO" ou "abrir CTO" com Outra frente escolhido. Não clique em criar nas pastas da pessoa.

### Task 6: teste de verdade, README, suíte e exportar

**Files:**
- Modify: `dux-herdr/README.md` (seção "Outras frentes: frente livre" depois da de marketing; linha do `herdr-retomar` e do template `lider` nas tabelas)

- [ ] **Step 1 (de verdade):** pasta `<scratchpad>/Frente Teste Ção` vazia. Pelo painel: Novo líder → Outra frente → nome "Teste e Ação" → Outra pasta… → essa pasta. Confira na tela: o líder aparece em Líderes como "Teste e Ação"; a entrevista vem pela caixa (Esperando você). Responda com dados fictícios (são do teste) até o `team.md` (com `frente:`, `area:`, `fases:`), um papel com a linha "Não envia" e um fluxo existirem. Peça uma tarefa curta; confira o papel no painel na fase certa e o `herdr-ctos` com "· Teste e Ação". Depois: `/exit` no líder, `herdr-retomar agora <t>` → volta na mesma conversa com o rótulo. Feche os terminais e o espaço de teste e apague a pasta.
- [ ] **Step 2:** README conforme a spec, item 7.
- [ ] **Step 3:** Os 11 `--self-test` (`herdr-atualizar` lista), `node tests/lideres.mjs` → todos ok; grep de vazamento nos arquivos exportados (`comautomacao`, `Cliente`, `@gmail`) → nada.
- [ ] **Step 4:** `./exportar.sh "Frente livre: líder genérico (lider) criado pelo painel com o nome de qualquer frente; entrevista e grava papéis, fases e fluxos em .herdr/ da pasta; só o líder envia" ` (mensagem com a linha Co-Authored-By) → "Gravado e enviado".
