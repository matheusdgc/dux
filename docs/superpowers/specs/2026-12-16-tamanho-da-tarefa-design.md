# Tamanho da tarefa: o modelo certo para cada delegação

Aprovado pela pessoa em 16/12/2026 (conversa), antes do plano.

## Por quê

Hoje cada papel tem um modelo fixo, escolhido à mão (`models: claude-dev=opus:high` no `back.md`, ou o padrão do agente, que é o Opus 5.5 high). O mesmo revisor usa o mesmo modelo para uma vírgula e para uma revisão de arquitetura. A pessoa quer que cada tarefa vá para o modelo mais barato que dá conta dela, para gastar menos cota (no plano por assinatura do Claude, o custo é cota, não dinheiro). Exemplo dela: uma revisão de português vai para um modelo leve, não para o Opus 5.5 high.

## Objetivos

- O líder (CTO, CMO ou de frente livre) marca o tamanho de cada tarefa que delega: **leve**, **médio** ou **pesado**.
- O Herdr abre o papel no modelo daquele tamanho. Valores iniciais, decididos pela pessoa:

  | Tamanho | Exemplos | Modelo do Claude |
  |---|---|---|
  | leve | revisão de português, renomear, ajuste de texto, teste simples | Haiku 5.5 (`claude-haiku-5-5`) |
  | médio | função nova bem delimitada, bug com causa conhecida | Sonnet 5.5 (`claude-sonnet-5-5:medium`) |
  | pesado | arquitetura, segurança, migração, bug sem causa clara | o padrão de hoje do Claude Code (Opus 5.5 high com 1M de contexto, de `~/.claude/settings.json`): pesado não troca o modelo |

- "Qualidade primeiro" no leve (decisão da pessoa): o leve vai para o Haiku, com o DeepSeek de reserva. A reserva é a cadeia do papel que já existe (`claude-dev deepseek-dev`): o tamanho não muda a cadeia, só o modelo do Claude nela.
- O modelo fixo do papel vira o **teto**: o tamanho pode descer abaixo dele, nunca subir acima. Um papel sem modelo fixo para o Claude tem teto pesado.
- Um trabalho refeito sobe um nível (até o teto), para um modelo leve que errou não repetir o erro.
- A tabela tamanho → modelo fica num lugar só e a pessoa troca quando quiser.
- O painel mostra o tamanho ao lado do papel ("Revisor · leve · Haiku 5.5"), para a pessoa ver o que foi escolhido.

## Não é objetivo

- Os líderes: continuam no Opus 5.5 high (o padrão em `~/.claude/settings.json`).
- Claude abertos à mão pela pessoa.
- Os outros agentes (Codex, Antigravity, Qwen, DeepSeek): o tamanho só escolhe o modelo do Claude (`claude-dev`). Os outros seguem o modelo fixo de cada papel.
- Trocar o modelo de um agente que já está rodando (o Claude não troca de modelo no meio da conversa sozinho).

## Não pode acontecer

- O Fable entrar pela escolha automática (regra da pessoa: Fable só quando ela pedir). A tabela recusa um modelo Fable.
- O tamanho subir acima do modelo fixo do papel.
- Uma delegação sem tamanho ficar pior que hoje: sem tamanho, vale o modelo do papel, como hoje.
- Passar por cima de um modelo que a pessoa pediu (`HERDR_CHAIN_FIXA=1`) ou de um `MODELS=` explícito do líder.

## Caminhos considerados

1. **O líder marca o tamanho ao delegar (escolhido).** O líder já lê a tarefa e conhece o contexto (o projeto, o que falhou, o risco); julgar custa nada a mais e é previsível. Contra: depende do líder seguir a regra; as instruções dele passam a pedir o tamanho sempre, e sem tamanho nada piora.
2. Um modelo barato (Haiku) classifica cada tarefa antes de abrir o papel. Não depende do líder, mas é uma chamada e 5–10 s a mais por delegação, e julga sem o contexto que o líder tem.
3. Regras fixas por papel e palavras-chave. Custo zero, mas frágil ("revise a migração" cai no lugar errado) e cada caso novo pede uma regra.

## Como funciona

- **Na delegação:** o líder chama `TAMANHO=leve herdr-role <papel> <run> <cwd> "<tarefa>"` (variável de ambiente, como `CHAIN` e `MODELS`). `leve`, `medio` ou `pesado` (aceita `médio` com acento).
- **No `herdr-role`:** converte o tamanho no modelo do `claude-dev` pela tabela, limita pelo teto do papel e junta ao `MODELS` do papel (só a entrada `claude-dev=` muda; as dos outros agentes ficam). Daí em diante é o caminho que já existe: o `herdr-delegate` cria a variante (`herdr-models variant`) e abre o agente com aquele modelo.
- **Ordem para o teto:** Haiku < Sonnet < Opus < Opus 1M (o padrão); no mesmo modelo, esforço low < medium < high < xhigh < max. O teto é a entrada `claude-dev=` do `models:` do papel (projeto ou global); sem ela, o teto é o padrão (pesado). Se o tamanho pedir mais que o teto, vale o teto.
- **Pesado:** não passa modelo nenhum ao `claude-dev` (vale o modelo do papel, ou o padrão do Claude Code). Assim o pesado nunca fica pior que hoje e acompanha uma troca futura no `settings.json`.
- **Refazer (decisão de quem constrói, sobre a regra da pessoa "devolvido sobe um nível"):** quem sabe que é um refazer é o líder. As correções vão numa orquestração nova (`login` → `login2`, regra do `cto.md`), e os fluxos chamam o mesmo papel várias vezes na mesma orquestração sem ser refazer (um post por vez no `semana`, o QA de novo depois da correção). Por isso o arquivo de relatório não serve de sinal. Regra: ao refazer um trabalho devolvido, o líder passa o tamanho um acima do que usou (escrito nas instruções dele). O `herdr-role` sobe um nível sozinho só quando repete uma tarefa que falhou e o agente trabalhou sem entregar (a marca `<papel>.falhou` guarda a saída: 4, "parou sem relatório", ou outro erro sobe; 2, esperando uma pessoa, e 3, cota esgotada na cadeia toda, repetem no mesmo tamanho — mudança de 17/12). A subida não acumula: é sempre um acima do tamanho pedido nesta chamada.
- **Precedência:** `HERDR_CHAIN_FIXA=1`, um `claude-dev=` no `MODELS=` do líder ou um papel fixado num modelo fora da tabela (ex.: Fable, escolhido pela pessoa no painel) ganham do tamanho: o tamanho não toca neles. Um tamanho inválido é ignorado com um aviso, e vale o modelo do papel.
- **Registro:** o tamanho (o pedido e o efetivo, depois do teto e da subida) é gravado já ao delegar, não só no fim, para o painel mostrar enquanto o papel trabalha. O `herdr-runs` repassa ao painel.
- **A tabela:** em `models.json` (`tamanhos`), com os valores acima como padrão. `herdr-models tamanhos [--json]` mostra; `herdr-models tamanho <leve|medio|pesado> <modelo[:esforço]>` troca (só modelos do Claude da lista `CLAUDE`, nunca Fable; o `undo` desfaz).
- **Instruções dos líderes:** `cto.md`, `cmo.md` e `lider.md` ganham uma seção curta: sempre passar `TAMANHO`, com os critérios e exemplos da tabela, e "na dúvida, médio".
- **Painel:** a linha do papel mostra o tamanho efetivo junto do modelo. Quando o refazer subiu o nível, mostra "subiu de leve".

## O que fica com quem constrói

- O nome exato dos campos no `agent.json` e no JSON do `herdr-runs`.
- Onde, na linha do papel, o tamanho aparece e com que texto, desde que leia "leve/médio/pesado" e o modelo.
- O Claude Code aceita `--effort` com o Haiku 5.5 (conferido em 16/12): `herdr-models tamanho leve claude-haiku-5-5:low` funciona. O padrão do leve segue sem esforço, pela escolha de qualidade primeiro.
- Self-tests no `herdr-role` (conversão, teto, refazer, precedência, tamanho inválido) e no `herdr-models` (tabela, recusa do Fable).
