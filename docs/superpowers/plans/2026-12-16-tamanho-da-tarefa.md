# Tamanho da tarefa Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O líder marca cada delegação como leve, médio ou pesado, e o papel abre no modelo do Claude daquele tamanho, nunca acima do modelo fixo do papel.

**Architecture:** A tabela tamanho → modelo e a regra de teto e subida ficam no `herdr-models` (python), num comando que o `herdr-role` (bash) chama. O `herdr-role` troca só a entrada `claude-dev=` do `MODELS` que já passa ao `herdr-delegate`, e grava o tamanho em `<papel>.tamanho.json`. O `herdr-runs` repassa esse arquivo ao painel, que mostra o tamanho ao lado do modelo.

**Tech Stack:** Python 3 (scripts em `~/.local/bin`), bash (Git Bash), JS do mod do Herdr (`gpui-kit`), Node para `tests/lideres.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-16-tamanho-da-tarefa-design.md`

## Global Constraints

- Os arquivos vivos são editados no lugar: `~/.local/bin/herdr-*`, `~/.config/herdr-app/mods/orquestracao/`, `%APPDATA%/herdr-core/prompts/`. O `./exportar.sh "<msg>"` copia para o repositório, faz o commit, o push e instala.
- Mensagem de commit termina com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Repositório público: nenhum caminho da máquina, e-mail ou nome de projeto privado em código, teste ou docs.
- Preserve as quebras de linha de cada arquivo (herdr-role e main.js são LF; team.js e lideres.mjs são CRLF; confira com `file` antes de editar).
- Tamanhos: `leve`, `medio`, `pesado` (aceitar `médio`). Padrões da tabela: `leve=claude-haiku-5-5`, `medio=claude-sonnet-5-5:medium`, `pesado=` (vazio: nenhum modelo passado, vale o padrão do Claude Code).
- O Fable (`claude-fable-5-2`) nunca entra pela tabela.
- Precedência: `HERDR_CHAIN_FIXA=1`, um `claude-dev=` no `MODELS` de quem chamou, ou um teto fora da ordem (Fable, modelo desconhecido) ganham do tamanho, que fica sem efeito.
- Sem `TAMANHO`, nada muda em relação a hoje.
- Não reinicie o core do `hc` nem processos que você não abriu.

## Review Focus

1. `TAMANHO` com valor errado (`grande`, vazio, maiúsculas): aviso no stderr e o papel roda com o modelo de hoje, nunca uma saída de erro. Teste na Task 2.
2. Papel com teto abaixo do tamanho pedido (`models: claude-dev=claude-sonnet-5-5:medium` e `TAMANHO=pesado`): roda no Sonnet medium, não no padrão. Teste na Task 1.
3. Papel fixado no Fable pela pessoa: o tamanho não toca nele e nada é gravado. Teste nas Tasks 1 e 2.
4. Rodada sem `TAMANHO` depois de uma com tamanho: o painel não mostra o tamanho antigo (o arquivo é apagado ao delegar). Teste na Task 2.
5. `MODELS` com entradas de outros agentes (`codex-dev=gpt-6.2-sol:high`): continuam lá depois da troca do `claude-dev=`. Teste na Task 2.

---

### Task 1: Tabela e resolução do tamanho no `herdr-models`

**Files:**
- Modify: `~/.local/bin/herdr-models` (docstring de uso, funções novas perto de `set_model`, `self_test`, despacho em `__main__`)

**Interfaces:**
- Produces:
  - `SIZES = ('leve', 'medio', 'pesado')` e `DEFAULT_SIZES = {'leve': 'claude-haiku-5-5', 'medio': 'claude-sonnet-5-5:medium', 'pesado': ''}`
  - `sizes() -> dict` — a tabela de `models.json` (`tamanhos`) sobre os padrões.
  - `set_size(size: str, spec: str) -> None` — grava; `sys.exit` com mensagem para tamanho inválido, modelo fora de `CLAUDE`, Fable ou esforço fora de `CLAUDE_EFFORTS`. `spec` vazio ou `padrão` volta ao padrão do agente.
  - `resolve_size(size: str, cap: str, up: bool) -> tuple[str, str] | None` — `(tamanho_efetivo, spec)`; `None` quando o tamanho é inválido ou o teto está fora da ordem. `spec` vazio quer dizer "não passe modelo".
  - CLI: `herdr-models tamanhos [--json]`; `herdr-models tamanho <tamanho> <modelo[:esforço]>` (entra na lista do `snap()`); `herdr-models tamanho-modelo <tamanho> [<teto>] [--subir]` imprime `<efetivo> <spec>` numa linha (spec pode faltar) e sai com 0, ou sai com 2 e nada impresso quando `resolve_size` devolve `None`.

- [ ] **Step 1: Escreva os testes no `self_test()` (dentro do `with tempfile...`, antes do `print`)**

```python
        # Tamanho da tarefa: a tabela, o teto do papel e a subida de um nível.
        assert sizes() == DEFAULT_SIZES, sizes()
        assert resolve_size('leve', '', False) == ('leve', 'claude-haiku-5-5')
        assert resolve_size('médio', '', False) == ('medio', 'claude-sonnet-5-5:medium')
        assert resolve_size('pesado', '', False) == ('pesado', '')
        assert resolve_size('leve', '', True) == ('medio', 'claude-sonnet-5-5:medium'), 'sobe um nível'
        assert resolve_size('pesado', '', True) == ('pesado', ''), 'não passa do pesado'
        assert resolve_size('pesado', 'claude-sonnet-5-5:medium', False) == ('pesado', 'claude-sonnet-5-5:medium'), 'teto do papel'
        assert resolve_size('medio', 'claude-sonnet-5-5:low', False) == ('medio', 'claude-sonnet-5-5:low'), 'teto pelo esforço'
        assert resolve_size('leve', 'claude-opus-5-5:high', False) == ('leve', 'claude-haiku-5-5'), 'abaixo do teto'
        assert resolve_size('leve', 'claude-fable-5-2', False) is None, 'Fable fixado pela pessoa: não mexe'
        assert resolve_size('grande', '', False) is None
        set_size('leve', 'claude-haiku-5-5:low')
        assert sizes()['leve'] == 'claude-haiku-5-5:low' and resolve_size('leve', '', False) == ('leve', 'claude-haiku-5-5:low')
        for bad in [('leve', 'claude-fable-5-2'), ('leve', 'gpt-5'), ('leve', 'claude-haiku-5-5:turbo'), ('enorme', 'claude-haiku-5-5')]:
            try:
                set_size(*bad); raise AssertionError(f'aceitou {bad}')
            except SystemExit:
                pass
        snap(); set_size('medio', 'claude-opus-5-5'); undo()
        assert sizes()['medio'] == 'claude-sonnet-5-5:medium', 'undo desfaz a troca de tamanho'
```

- [ ] **Step 2: Rode e veja falhar**

Run: `python ~/.local/bin/herdr-models --self-test`
Expected: `NameError: name 'sizes' is not defined`

- [ ] **Step 3: Implemente em `herdr-models`**

- `sizes()`: `{**DEFAULT_SIZES, **load_all().get('tamanhos', {})}`.
- `set_size`: normaliza `médio` → `medio`; valida contra `CLAUDE` (exceto `claude-fable-5-2`) e `CLAUDE_EFFORTS`; grava `tamanhos` em `models.json` do jeito do `rename` (lê `load_all()`, altera a chave, escreve com `indent=2`).
- `resolve_size`: ordem dos modelos `claude-haiku-5-5` < `claude-sonnet-5-5` < `claude-opus-5-5` < `claude-opus-5-5[1m]`; o spec vazio (padrão do agente) é o topo. Dentro do mesmo modelo, esforço pela posição em `CLAUDE_EFFORTS`; sem esforço conta como `high` (`# shortcut: sem esforço conta como high, o padrão do settings.json; ler o effortLevel se alguém mudar o padrão`). Teto vazio = topo. Teto com modelo fora dessa ordem → `None`. Com `up`, o tamanho sobe um em `SIZES` (até `pesado`). Se o spec do tamanho fica acima do teto, devolve o teto.
- Despacho: `'tamanho'` entra na tupla do `snap()`; os três comandos novos no `if/elif`; linhas novas no docstring de uso.

- [ ] **Step 4: Rode e veja passar**

Run: `python ~/.local/bin/herdr-models --self-test`
Expected: `self-test ok`

Run: `python ~/.local/bin/herdr-models tamanho-modelo leve; python ~/.local/bin/herdr-models tamanho-modelo grande; echo "saída $?"`
Expected: `leve claude-haiku-5-5`, depois `saída 2`

### Task 2: `TAMANHO` no `herdr-role`

**Files:**
- Modify: `~/.local/bin/herdr-role` (bloco do `--self-test` e o trecho de `falhou=` até a chamada do `herdr-delegate`, linhas ~172-186)

**Interfaces:**
- Consumes: `herdr-models tamanho-modelo <tamanho> [<teto>] [--subir]` (Task 1). Chame como `python "$(dirname "$0")/herdr-models" ...`, igual ao `herdr-delegate`.
- Produces: `<cwd>/.herdr/runs/<run>/<papel>.tamanho.json` = `{"pedido":"leve","efetivo":"medio","modelo":"claude-sonnet-5-5:medium"}`, escrito antes do `herdr-delegate` e apagado no começo de toda delegação.

- [ ] **Step 1: Escreva os testes no bloco `--self-test`**

O delegate falso passa a gravar também o `MODELS` (`echo "$MODELS" > "$T/models"`). O `rodar` passa `HERDR_CORE_DIR="$T/core"` (um `models.json` vazio, para usar os padrões). Asserts, cada um com `FALHOU <motivo>` como os de hoje:

| Chamada | `$T/models` esperado | `tamanho.json` |
|---|---|---|
| `TAMANHO=leve rodar 0 1` (papel `front` sem `models:`) | `claude-dev=claude-haiku-5-5` | `"efetivo":"leve"` |
| `TAMANHO=pesado rodar 0 1` | vazio | `"efetivo":"pesado"` |
| `rodar 0 1` sem `TAMANHO` depois da anterior | vazio | arquivo não existe |
| `TAMANHO=grande rodar 0 1` | vazio, e o stderr tem `TAMANHO` | não existe |
| `rodar 4; TAMANHO=leve rodar 0 1` | `claude-dev=claude-sonnet-5-5:medium` | `"pedido":"leve"`, `"efetivo":"medio"` |
| `TAMANHO=leve HERDR_CHAIN_FIXA=1 rodar 0 1` | vazio | não existe |
| `TAMANHO=leve MODELS="claude-dev=claude-opus-5-5 codex-dev=gpt-6.2-sol:high" rodar 0 1` | igual ao `MODELS` dado | não existe |
| `TAMANHO=leve MODELS="codex-dev=gpt-6.2-sol:high" rodar 0 1` | contém `codex-dev=gpt-6.2-sol:high` e `claude-dev=claude-haiku-5-5` | `"efetivo":"leve"` |
| papel com `models: claude-dev=claude-fable-5-2` e `TAMANHO=leve` | `claude-dev=claude-fable-5-2` | não existe |

- [ ] **Step 2: Rode e veja falhar**

Run: `bash ~/.local/bin/herdr-role --self-test`
Expected: linhas `FALHOU` dos casos novos, a primeira do `claude-dev=claude-haiku-5-5`.

- [ ] **Step 3: Implemente no `herdr-role`**

Antes do `rm -f "$falhou"` (a subida lê a marca de falha):
1. `rm -f` do `<papel>.tamanho.json`; `models="${MODELS:-$(front "$file" models)}"`.
2. Com `TAMANHO` vazio, `HERDR_CHAIN_FIXA=1` ou um `claude-dev=` no `MODELS` de quem chamou: não faz nada (com `TAMANHO` dado, um aviso de uma linha dizendo por quê).
3. Senão, o teto é o valor de `claude-dev=` em `models`; chame o resolvedor com `--subir` quando `$falhou` existir. Saída 2: aviso `[herdr-role] $run-$role: TAMANHO="$TAMANHO" não vale (leve, medio ou pesado) ou o modelo do papel é fixo; vale o modelo do papel` e nada muda.
4. Com sucesso: tire a entrada `claude-dev=` de `models`, acrescente `claude-dev=<spec>` se o spec não for vazio, e grave o `tamanho.json`.
5. O `herdr-delegate` recebe `MODELS="$models"`.

- [ ] **Step 4: Rode e veja passar**

Run: `bash ~/.local/bin/herdr-role --self-test`
Expected: `self-test ok`

### Task 3: `herdr-runs` e o painel mostram o tamanho

**Files:**
- Modify: `~/.local/bin/herdr-runs` (função das infos do papel, ~linha 236, e o `self_test`; arquivo CRLF)
- Modify: `~/.config/herdr-app/mods/orquestracao/team.js` e a cópia igual em `orquestracao-canvas/team.js` (CRLF)
- Modify: `~/.config/herdr-app/mods/orquestracao/main.js` (`roleModel` e a linha do papel, ~linhas 919-927 e 1148; LF)
- Test: `dux-herdr/tests/lideres.mjs` (CRLF)

**Interfaces:**
- Consumes: `<papel>.tamanho.json` (Task 2).
- Produces: `info['tamanho'] = {'pedido', 'efetivo', 'modelo'}` no JSON do `herdr-runs`; `export const sizeText = (tm) => string | null` em `team.js`.

- [ ] **Step 1: Escreva os testes**

No `self_test` do `herdr-runs`, num run de teste: `front.tamanho.json` = `{"pedido":"leve","efetivo":"medio","modelo":"claude-sonnet-5-5:medium"}` → a info do papel tem `tamanho['efetivo'] == 'medio'`; um papel sem o arquivo tem `tamanho` ausente ou `None`; um arquivo quebrado não derruba a listagem.

Em `tests/lideres.mjs`:

```js
assert.equal(m.sizeText({ pedido: "leve", efetivo: "leve" }), "leve");
assert.equal(m.sizeText({ pedido: "leve", efetivo: "medio" }), "médio · subiu de leve");
assert.equal(m.sizeText({ pedido: "pesado", efetivo: "pesado" }), "pesado");
assert.equal(m.sizeText(null), null);
```

- [ ] **Step 2: Rode e veja falhar**

Run: `python ~/.local/bin/herdr-runs --self-test` e `node tests/lideres.mjs` (na pasta `dux-herdr`; o teste lê o `team.js` vivo)
Expected: falha do `tamanho` no herdr-runs; `m.sizeText is not a function` no node.

- [ ] **Step 3: Implemente**

- `herdr-runs`: lê `<papel>.tamanho.json` num `try` próprio (`OSError`, `ValueError` → ignora), igual ao `agent.json`.
- `team.js`: `sizeText` escreve `medio` como `médio`; quando `pedido != efetivo`, acrescenta ` · subiu de <pedido>`. Copie o arquivo para `orquestracao-canvas/team.js`.
- `main.js`: na linha do papel, depois do `roleModel`, um texto pequeno com `sizeText(info?.tamanho)`, `text_size(10.5 * k)` e `text_color(t.dim)`, que aparece mesmo quando o `roleModel` esconde o modelo igual ao do CTO. Sem cor nova, sem animação.

- [ ] **Step 4: Rode e veja passar**

Run: `python ~/.local/bin/herdr-runs --self-test` e `node tests/lideres.mjs`
Expected: `self-test ok` e `lideres ok`

Run: `herdr-app check "$HOME/.config/herdr-app/mods/orquestracao/main.js"` (caminho absoluto)
Expected: sem erro.

### Task 4: Instruções dos líderes, README, conferência e publicação

**Files:**
- Modify: `%APPDATA%/herdr-core/prompts/cto.md` (junto da regra de cadeia, ~linha 83), `cmo.md` (~linha 50), `lider.md` (~linha 86)
- Modify: `dux-herdr/README.md` (seção dos papéis e modelos)

- [ ] **Step 1: A seção dos líderes**

O mesmo texto nos três, em português simples, junto do exemplo de `herdr-role`:
- Sempre passe `TAMANHO=leve|medio|pesado` antes do `herdr-role`.
- **leve:** revisão de português, renomear, ajuste de texto, teste simples.
- **medio:** função nova bem delimitada, bug com causa conhecida.
- **pesado:** arquitetura, segurança, migração, bug sem causa clara.
- Na dúvida, `medio`.
- Quando um trabalho volta devolvido pela revisão, refaça com um tamanho acima do que usou.
- Não use `TAMANHO` para pedir um modelo específico: para isso continua o `HERDR_CHAIN_FIXA=1` quando a pessoa pedir.

No exemplo de chamada, mostre `TAMANHO=medio herdr-role <papel> <run> "<pasta>" "<tarefa do papel>"`.

- [ ] **Step 2: README**

Um parágrafo na seção dos modelos: o que é o tamanho, a tabela padrão, o teto do papel, a subida na repetição de uma tarefa que falhou, `herdr-models tamanhos` e `herdr-models tamanho <tamanho> <modelo>` para trocar.

- [ ] **Step 3: Conferência completa**

Run (Git Bash, na pasta `dux-herdr`):
```bash
for s in delegate role runs watch ctos models uso statusline pergunta retomar atualizar; do f=~/.local/bin/herdr-$s; if head -1 $f | grep -q bash; then bash $f --self-test | tail -1; else python $f --self-test | tail -1; fi; done; node tests/lideres.mjs | tail -1
```
Expected: 11 linhas `self-test ok` e `lideres ok`.

Run: `grep -rniE "cliente|appdata/roaming|@gmail" ~/.local/bin/herdr-models ~/.local/bin/herdr-role ~/.local/bin/herdr-runs` 
Expected: nada novo além do que já existia antes (compare com `git diff` depois do export).

- [ ] **Step 4: Publicar**

```bash
cd "<pasta do dux-herdr>" && ./exportar.sh "Tamanho da tarefa: o líder marca leve, médio ou pesado e o papel abre no modelo do tamanho

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
Expected: `Gravado e enviado: <hash>` e `git status --short` vazio. O spec e este plano entram no mesmo commit.
