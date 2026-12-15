# Frente de marketing: o CMO — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Um segundo tipo de líder, o CMO, que abre numa pasta de marca e orquestra papéis de marketing com as mesmas peças do CTO (herdr-role, painel, Esperando você, gancho de perguntas).

**Architecture:** "Líder" passa a ser uma lista de templates (`cto`, `cmo`) nos quatro lugares que hoje só reconhecem `cto`. Papéis ganham `area:` (sem o campo = `dev`); `herdr-role --list` e a aba Papéis mostram só a área certa. O CMO é um template + instruções novas em `herdr-core`, com quatro papéis globais `area: marketing` e um `workflows-marketing.md`.

**Tech Stack:** bash (`herdr-role`), Python (`herdr-watch`, `herdr-ctos`, `herdr-models`), JS do mod Herdr (`team.js`, `main.js`, `models.js`), Markdown (templates, prompts, papéis).

**Spec:** `docs/superpowers/specs/2026-12-10-frente-marketing-design.md`

## Global Constraints

- Arquivos vivos são editados no lugar: mods em `~/.config/herdr-app/mods/`, scripts em `~/.local/bin/`, core em `%APPDATA%/herdr-core`. O repositório recebe tudo pelo `./exportar.sh` (último passo).
- `mods/orquestracao-canvas/team.js` tem de ficar idêntico a `mods/orquestracao/team.js`.
- Nada da marca no repositório público: nem nome da empresa, nem caminho do Drive, nem conteúdo do `marca.md`. Instruções e papéis são genéricos.
- Nome de papel: `^[a-z][a-z0-9]{1,10}$` (regra do `herdr-role` e do `roleName`). Por isso os papéis do desenho se chamam `estrategia`, `redator`, `designer`, `revisor` (rótulos "Estrategista", "Redator", "Designer", "Revisor de marca").
- Nada vai para rede social sem o "sim" da pessoa para aquele post. Matéria-prima: fonte opcional (campo `fonte:` quando houver); fato, número, cliente ou depoimento inventado é barrado.
- Estado do post no frontmatter: `estado: rascunho | aprovado | agendado | postar-a-mao | descartado`.
- Testes em abas do Herdr não podem vazar para os espaços da pessoa; terminais de teste são removidos no fim.
- Sem Fable. Sem commit/push em outros projetos. Commits do dux-herdr terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Projeto de dev sem `area:` no `team.md` (todos os de hoje) → `herdr-role --list` mostra exatamente os papéis de dev de antes. (Task 3)
2. Terminal `cmo-<marca>` que voltou sem template depois de reiniciar o Herdr → continua sendo líder no painel. (Task 2)
3. Pasta com espaço e acento (`.../Marcas/Padaria Ção`) passando por `herdr-role` e `herdr-delegate` fora de git. (Task 7)
4. `workflows-marketing.md` em `roles/` não pode aparecer como papel em `--list` nem na aba Papéis. (Tasks 3 e 5)
5. Toast do Windows de um CMO bloqueado diz "CMO", não "CTO". (Task 4)

---

### Task 1: Conectores num papel delegado (sondagem, sem código)

**Files:** nenhum; resultado vai para o ledger.

- [ ] **Step 1:** Leia `%APPDATA%/herdr-core/templates/claude-dev.md` (comando `claude`). Numa pasta já confiável, rode `claude -p "Liste só os nomes das ferramentas MCP que você tem cujo nome contém canva, zernio ou instagram. Não chame nenhuma."`.
  Expected: uma lista com ferramentas `canva`/`zernio`, ou vazia.
- [ ] **Step 2:** Registre no ledger: `Task 1: conectores no claude-dev = <lista ou nenhum>`. Se não houver Canva, o papel `designer` (Task 6) entrega só o briefing da arte; se não houver Zernio, a publicação fica com o próprio CMO (a sessão da pessoa) ou "postar à mão". Não muda nenhuma outra task.

### Task 2: Líderes e fases no `team.js`

**Files:**
- Modify: `~/.config/herdr-app/mods/orquestracao/team.js:6` (`PHASE_ORDER`), `:23-27` (`isCto`)
- Copy to: `~/.config/herdr-app/mods/orquestracao-canvas/team.js`
- Create: `dux-herdr/tests/lideres.mjs` (lê o `team.js` vivo, com o import `herdr` trocado por stubs, como o spec do painel)

**Interfaces:**
- Produces: `export const LEADERS = { cto: "CTO", cmo: "CMO" }`; `export function leaderKind(t) -> "CTO" | "CMO" | null`; `isCto(t)` continua com o mesmo nome e passa a valer para qualquer líder (`leaderKind(t) !== null`); `export function leaderStart(kind, folder, task) -> { template, stem, prompt }` (kind `"cto"`/`"cmo"`).

- [ ] **Step 1: Teste**

```js
assert.equal(m.leaderKind({ template: "cmo" }), "CMO");
assert.equal(m.leaderKind({ name: "cmo-padaria" }), "CMO");   // voltou sem template
assert.equal(m.leaderKind({ name: "cto-loja" }), "CTO");
assert.equal(m.leaderKind({ template: "claude-dev", name: "x-redator-claude" }), null);
assert.ok(m.isCto({ template: "cmo" }));
assert.deepEqual(m.phases([{ role: "revisor", phase: "Revisão" }, { role: "redator", phase: "Criação" }, { role: "estrategia", phase: "Estratégia" }]).map((p) => p[0]),
  ["Estratégia", "Criação", "Revisão"]);
const s = m.leaderStart("cmo", "G:/Marcas/Padaria Ção", "");
assert.equal(s.template, "cmo"); assert.equal(s.stem, "cmo-padaria-o");
assert.match(s.prompt, /CMO da marca em G:\/Marcas\/Padaria Ção/); assert.match(s.prompt, /Sua marca/);
assert.match(m.leaderStart("cto", "C:/p", "fazer X").prompt, /CTO do projeto em C:\/p.*fazer X/);
```

`roleName` exige o agente em `knownAgents()`, que lê `shared`; o stub devolve `null`, então os nomes de agente válidos no teste são `claude`, `deepseek`, `antigravity`.

- [ ] **Step 2:** `node tests/lideres.mjs` → FAIL (`leaderKind is not a function`).
- [ ] **Step 3:** Implemente em `team.js`. `PHASE_ORDER = ["Produto", "Estratégia", "Design", "Criação", "Construção", "Revisão", "Entrega"]`. `leaderKind`: template em `LEADERS`, senão nome `^(cto|cmo)-` sem `roleName`. `leaderStart` leva para cá o `stem`/`prompt` que hoje estão em `main.js:1394-1402`; o prompt do CMO: `Você é o CMO da marca em ${folder}. Comece pela seção "Sua marca" das suas instruções de CMO (vínculo, marca.md e entrevista se ele não existir).` + a mesma cauda da primeira tarefa. Copie o arquivo para o canvas.
- [ ] **Step 4:** `node tests/lideres.mjs` → `lideres ok`; `diff` das duas cópias do `team.js` → vazio; o spec do painel do scratchpad (`spec.mjs`) ainda passa.
- [ ] **Step 5:** Sem commit aqui (arquivo vivo); ledger.

### Task 3: `herdr-role` filtra por área

**Files:** Modify `~/.local/bin/herdr-role` (`--list`, `--self-test`).

**Interfaces:** Produces: `area_of <cwd>` → `marketing` ou `dev` (frontmatter `area:` de `<projeto>/.herdr/team.md`, só se a 1ª linha for `---`; senão `dev`). Papel sem `area:` = `dev`. `--list` sem cwd = `dev`.

- [ ] **Step 1: Teste** no `--self-test`: em `$T/roles`, `front.md` (sem área), `redator.md` (`area: marketing`) e `workflows-marketing.md` (começa com `# `). Asserts:
  - `herdr-role --list "$T/proj"` sem `team.md` → tem `front`, não tem `redator` nem `workflows-marketing`;
  - com `$T/proj/.herdr/team.md` = `---\narea: marketing\n---\n# Marca` → tem `redator`, não tem `front`;
  - `team.md` sem frontmatter, com uma linha `area: marketing` no corpo → continua `dev`.
- [ ] **Step 2:** `herdr-role --self-test` → `self-test FALHOU`.
- [ ] **Step 3:** Implemente `area_of` e o filtro no laço do `--list`; troque o `[ "$r" = workflows ]` por `case "$r" in workflows*) continue;; esac`.
- [ ] **Step 4:** `herdr-role --self-test` → `self-test ok`; `herdr-role --list` → os mesmos 7 papéis de dev de hoje.

### Task 4: `herdr-watch` e `herdr-ctos` aceitam qualquer líder

**Files:** Modify `~/.local/bin/herdr-watch` (`decide`, linhas 73 e 87, `self_test`), `~/.local/bin/herdr-ctos` (`main`, `describe`, `self_test`).

**Interfaces:** Produces, em cada arquivo: `LEADERS = {'cto': 'CTO', 'cmo': 'CMO'}` e `def leaders(ts) -> list` (vivos com `template` em `LEADERS`).

- [ ] **Step 1: Testes**
  - herdr-watch: `leaders([{'template': 'cmo', 'state': 'live'}, {'template': 'claude-dev', 'state': 'live'}, {'template': 'cto', 'state': 'dead'}])` tem 1 item; `decide([dict(cmo, status='blocked')], {}, {}, 0)[0][3]` contém `tela do CMO`.
  - herdr-ctos: `describe` de um líder `template: 'cmo'` começa com `## cmo-x (t9) · CMO`; o de `template: 'cto'` com `· CTO`.
- [ ] **Step 2:** `--self-test` dos dois → falha.
- [ ] **Step 3:** Implemente. herdr-watch: as duas listas usam `leaders(...)`; o texto do toast bloqueado vira `Uma pergunta na tela do {LEADERS[c.get('template')] or 'líder'}`. herdr-ctos: cabeçalho `# Líderes vivos (N)`, vazio `Nenhum líder vivo agora.`, `describe` acrescenta `· {kind}`; a docstring diz "líder".
- [ ] **Step 4:** `--self-test` dos dois → `self-test ok`; `herdr-ctos` real lista os CTOs vivos com `· CTO`.

### Task 5: Aba Papéis com chave de frente

**Files:** Modify `~/.local/bin/herdr-models` (`chains()`, `self_test`), `~/.config/herdr-app/mods/orquestracao/models.js` (aba Papéis, linhas ~342-380).

**Interfaces:** Consumes: papéis com `area:` (Task 3). Produces: cada item de `herdr-models chain --json` ganha `'area': 'dev' | 'marketing'`; `export function rolesOf(chains, area) -> chains filtrados` em `models.js`.

- [ ] **Step 1: Testes** — herdr-models: no `self_test`, um papel com `area: marketing` sai de `chains()` com `area == 'marketing'` e um sem o campo com `'dev'`. models.js (no `spec.mjs`): `rolesOf([{role:"front",area:"dev"},{role:"redator",area:"marketing"}], "marketing")` → só `redator`.
- [ ] **Step 2:** os dois falham.
- [ ] **Step 3:** `chains()` lê `area` no mesmo `re.findall`. Na aba, dois botões "Desenvolvimento" / "Marketing" acima da lista (mesmo `btn` das abas Modelos/Papéis), estado em `v.area` (começa `"dev"` e fica lembrado enquanto o diálogo vive), lista = `rolesOf(v.chains, v.area)`.
- [ ] **Step 4:** testes passam; `herdr-app check` no `main.js` do mod passa; abra o diálogo e confira na tela que Marketing mostra os 4 papéis (depois da Task 6) e Desenvolvimento os 7 de antes.

Ruling já tomado: a chave abre em Desenvolvimento e lembra a escolha, em vez de "abrir na frente do líder em foco" — o diálogo não sabe qual pasta está em foco, e a diferença para a pessoa é um clique.

### Task 6: O CMO, os papéis e os workflows (conteúdo)

**Files (todos em `%APPDATA%/herdr-core/`):**
- Create: `templates/cmo.md`, `prompts/cmo.md`, `roles/estrategia.md`, `roles/redator.md`, `roles/designer.md`, `roles/revisor.md`, `roles/workflows-marketing.md`

**Conteúdo fixado pelo desenho:**
- `templates/cmo.md`: frontmatter `name: cmo`, `description:` (uma linha, genérica), `command:` igual ao do `cto.md` trocando `prompts/cto.md` por `prompts/cmo.md` (mesmo `cto-settings.json`).
- Papéis (frontmatter `name`, `description`, `chain`, `label`, `phase`, `area: marketing`):

| arquivo | label | phase | chain |
|---|---|---|---|
| estrategia | Estrategista | Estratégia | claude-dev deepseek-dev |
| redator | Redator | Criação | claude-dev deepseek-dev |
| designer | Designer | Criação | claude-dev |
| revisor | Revisor de marca | Revisão | claude-dev deepseek-dev |

  Corpo de cada um no molde dos papéis de dev: o que lê (`marca.md`, a pauta, os arquivos de `posts/`), o que entrega (relatório em `.herdr/runs/<run>/<papel>.md`) e as regras do desenho. O revisor termina com `APROVADO` ou `REPROVADO` como o QA. O designer usa o conector de imagem se houver (resultado da Task 1); sem ele, briefing em texto.
- `roles/workflows-marketing.md`: começa com `# ` (não é papel); a tabela `semana` / `campanha` / `publico` / `desempenho` e as regras de qualidade, copiadas do desenho (itens 5 e 6), com os nomes de papel curtos.
- `prompts/cmo.md`: seções **Sua marca** (vínculo `hc label ... herdr.project=`, ler `marca.md`, entrevista se não existir, rodar `herdr-ctos` para ver entregas dos CTOs como matéria-prima) → **Início de marca: entrevista** (uma pergunta por vez pela AskUserQuestion; lê skills de marca, pastas de identidade e site antes; escreve `marca.md` com `area: marketing` no `.herdr/team.md`; ritmo por rede) → **A pasta da marca** (estrutura do item 3 do desenho, estado e `fonte:` do post) → **O time** (`herdr-role --list "<pasta>"`, `herdr-role <papel> <run> "<pasta>" "<tarefa>"`, cadeia como no CTO) → **Como trabalhar** (ler `workflows-marketing.md`; toda pergunta e aprovação pela AskUserQuestion, uma por vez; aprovação de post com Aprovar/Pedir ajuste/Descartar e o caminho do arquivo) → **Publicação** (item 6 do desenho) → **Limites** (nunca publicar sem o sim daquele post; nunca inventar fato, número, cliente ou depoimento; não responde DM/comentário; sem anúncios; sem nome de marca fora da pasta da marca). Sem worktree, git, preflight ou QA de testes.

- [ ] **Step 1: Teste** — `herdr-role --list "<pasta de teste com team.md area: marketing>"` lista os 4 papéis com as cadeias da tabela; `herdr-models chain --json` traz os 4 com `area: marketing`; `grep -ri "<nome da marca>\|<pasta do Drive>" %APPDATA%/herdr-core/{templates/cmo.md,prompts/cmo.md,roles}` → vazio.
- [ ] **Step 2:** Antes dos arquivos, o `--list` não mostra nenhum → FAIL.
- [ ] **Step 3:** Escreva os 7 arquivos.
- [ ] **Step 4:** Os três checks do Step 1 passam.

### Task 7: Painel "Novo líder" e lista "Líderes"

**Files:** Modify `~/.config/herdr-app/mods/orquestracao/main.js` (`startCto` 1377-1421, `newCtoView` 1424-1458, `ctoSection` 1012-1016, botão 1511).

**Interfaces:** Consumes: `leaderStart`, `leaderKind`, `isCto` (Task 2).

- [ ] **Step 1:** `startCto(folder, spaceId, cx)` → `startLeader(kind, folder, spaceId, cx)`, usando `leaderStart(kind, folder, task)` para `template`, nome e prompt (o resto igual). Mensagens "Abrindo o CMO…" / "Não deu para abrir o CMO" pelo kind.
- [ ] **Step 2:** `newCtoView`: título "Novo líder"; logo abaixo, dois botões de frente "Desenvolvimento" / "Marketing" (estado `this.kind`, começa `"cto"`); o texto de ajuda e as ações das linhas trocam pelo kind ("criar CMO" / "abrir CMO"). Botão do topo: tooltip e rótulo "Novo líder".
- [ ] **Step 3:** `ctoSection`: cabeçalho "Líderes"; cada linha mostra `leaderKind(cto)` antes do nome da pasta.
- [ ] **Step 4:** `herdr-app check` passa nos dois `main.js` (painel e canvas).
- [ ] **Step 5 (de verdade):** crie `<scratchpad>/Marcas/Marca Teste Ção` com um `marca.md` curto e fictício (marca inventada, sem dados reais) e `.herdr/team.md` com `area: marketing`. Pelo painel, "Novo líder" → Marketing → "Outra pasta…" → essa pasta, primeira tarefa "workflow semana com 1 post para LinkedIn, educativo". Confira na tela: aparece em "Líderes" com "CMO"; delega `estrategia` → pergunta da pauta chega em **Esperando você** pela caixa; os relatórios caem em `.herdr/runs/` da pasta com acento. Responda as caixas desse teste (são do teste, não da pessoa) até o post ter `estado:` e `fonte:` no frontmatter. Depois feche o terminal e o espaço de teste.
  Expected: tudo acima; nenhum erro de caminho com espaço/acento.

### Task 8: README e exportação

**Files:** Modify `dux-herdr/README.md`; `exportar.sh` já copia `templates/`, `roles/` e `prompts/` inteiros (confira) e `tests/` é novo no repositório.

- [ ] **Step 1:** README: seção "Outras frentes: marketing" (o que é o CMO, como abrir por "Novo líder", a pasta da marca com `marca.md`/`entrada/`/`posts/`, o fluxo da semana, publicação só com o seu sim, a regra da matéria-prima); trocar "Novo CTO" por "Novo líder" onde aparecer; tabela de papéis com os 4 de marketing.
- [ ] **Step 2:** Rode todos os self-tests (`herdr-atualizar` lista os 10), `node tests/lideres.mjs` e o `spec.mjs`. Expected: todos ok.
- [ ] **Step 3:** `grep -rni "<nome da marca>\|<pasta do Drive>" ` no que o export vai copiar → vazio.
- [ ] **Step 4:** `./exportar.sh "Frente de marketing: líder CMO, papéis por área e painel Novo líder"` com a linha `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  Expected: commit e push no dux-herdr; `herdr-atualizar --instalar` sem erro.
