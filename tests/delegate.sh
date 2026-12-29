#!/usr/bin/env bash
# Testes da ordem da cadeia do herdr-delegate (cota, pausa, reserva), com hc, herdr-uso e herdr-models falsos.
# Não abre agente nem toca no Herdr desta máquina. Rode: bash tests/delegate.sh [caminho do herdr-delegate]
alvo=${1:-$(dirname "$0")/../bin/herdr-delegate}
R=$(mktemp -d); trap 'rm -rf "$R"' EXIT
T=$R/molde
mkdir -p "$T/bin" "$T/dados/herdr-core/templates"
cp "$alvo" "$T/bin/herdr-delegate"
for m in codex claude antigravity extra; do printf -- '---\ncommand: x\n---\n' > "$T/dados/herdr-core/templates/$m-dev.md"; done
cat > "$T/bin/herdr-uso" <<'PY'
import os, sys
d = os.path.dirname(os.path.abspath(__file__)) + '/../'
def le(n):
    try: return open(d + n, encoding='utf-8').read().split('\n')
    except OSError: return []
def anota(t): open(d + 'feito', 'a', encoding='utf-8', newline='\n').write(t + '\n')
a = sys.argv[1:]
if a[0] == '--pode':
    for l in le('cota'):
        if l.startswith(a[1] + '='): print('motivo'); sys.exit(int(l.split('=')[1]))
elif a[0] == 'pedir': anota(f'pergunta {a[2]} proximo={a[4]}')
elif a[0] == 'pedir-modelo': anota('parada: ' + a[2]); os.path.exists(d + 'escolha') and os.remove(d + 'escolha')
elif a[0] == 'escolha': print(''.join(le('escolha')))
PY
echo 'import os,sys
f = os.path.dirname(os.path.abspath(__file__)) + "/../removidos"
if sys.argv[1] == "removidos" and os.path.exists(f): print(open(f).read())' > "$T/bin/herdr-models"
cat > "$T/bin/hc" <<'SH'
#!/usr/bin/env bash
d=$(dirname "$0")/..
case $1 in
  run) while [ "$1" != --name ]; do shift; done; echo "abre $2" >> "$d/feito"
       case "${*: -1}" in *ASSUMINDO*) echo "assumindo" >> "$d/feito" ;; esac; echo '{"sent":true}' ;;
  wait) echo '{"status":"done","turn":1}' ;;
  get) echo '{"status":{"state":"idle"}}' ;;
  read) grep -qxF "$2" "$d/no-limite" 2>/dev/null && echo 'usage limit reached' || echo pronto ;;
esac
SH
printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin/herdr-app"
printf '#!/usr/bin/env bash\n' > "$T/bin/powershell.exe"
chmod +x "$T"/bin/*

# caso <nome> <cadeia> <cota: "codex-dev=5 ..."> <na tela com limite> <escolha no painel> <esperado, com " | " entre as linhas>
# Cada caso tem a sua cópia dos falsos, e rodam até 6 por vez.
caso() {
  while [ "$(jobs -rp | wc -l)" -ge 6 ]; do wait -n; done
  um_caso "$@" &
}
um_caso() {
  local T; T=$(mktemp -d -p "$R"); cp -r "$R/molde/." "$T"
  printf '%s\n' $3 > "$T/cota"; printf 't-%s\n' $4 > "$T/no-limite"; printf '%s' "$5" > "$T/escolha"
  ( unset HC_TERMINAL_ID HERDR_AGENT_FILE MODELS
    PATH="$T/bin:$PATH" APPDATA="$T/dados" CHAIN="$2" SETTLE=0 PAUSE_POLL=1 MODEL_WAIT=1 \
      timeout 60 bash "$T/bin/herdr-delegate" t "$T" tarefa ) >/dev/null 2>"$T/erros"
  veio=$(paste -sd'|' "$T/feito" 2>/dev/null | sed 's/|/ | /g')
  [ "$veio" = "$6" ] || { echo "FALHOU: $1"; echo "  esperado: $6"; echo "  veio:     $veio"; echo x >> "$R/falhas"; }
}
tres="codex-dev claude-dev antigravity-dev"
caso "1º livre: não pergunta pelo pausado de trás" "$tres" "claude-dev=5" "" continuar "abre t-codex"
caso "o pausado é perguntado quando chega a vez dele" "$tres" "claude-dev=5" codex continuar \
  "abre t-codex | pergunta claude-dev proximo=antigravity-dev | abre t-claude | assumindo"
caso "1º pausado: pergunta antes de abrir; passar vai para o próximo" "$tres" "codex-dev=5" "" proximo \
  "pergunta codex-dev proximo=claude-dev | abre t-claude"
caso "quem ficou para o fim abre sem perguntar de novo" "codex-dev claude-dev" "codex-dev=5" claude proximo \
  "pergunta codex-dev proximo=claude-dev | abre t-claude | abre t-codex | assumindo"
caso "outro modelo só para esta tarefa" "$tres" "codex-dev=5" "" usar:extra-dev \
  "pergunta codex-dev proximo=claude-dev | abre t-extra"
caso "o escolhido não é perguntado de novo" "$tres" "codex-dev=5 extra-dev=5" "" usar:extra-dev \
  "pergunta codex-dev proximo=claude-dev | abre t-extra"
caso "acima da reserva fica para o fim" "$tres" "codex-dev=3" "" "" "abre t-claude"
caso "reserva entra se os outros falham" "$tres" "codex-dev=3" "claude antigravity" "" \
  "abre t-claude | abre t-antigravity | assumindo | abre t-codex | assumindo"
caso "pausado atrás de um da reserva: a vez dele vem antes" "claude-dev codex-dev" "claude-dev=3 codex-dev=5" "" proximo \
  "pergunta codex-dev proximo=claude-dev | abre t-claude"
caso "sem cota é pulado" "$tres" "codex-dev=4" "" "" "abre t-claude"
caso "pular o último, depois de outro parar" "codex-dev claude-dev" "claude-dev=5" codex proximo \
  "abre t-codex | pergunta claude-dev proximo= | parada: você pulou o último modelo da cadeia"
caso "ninguém pôde" "codex-dev claude-dev" "codex-dev=4 claude-dev=4" "" "" \
  "parada: nenhum modelo da cadeia pôde fazer a tarefa (limite, login do provedor ou template ausente)"
caso "sem template: não pergunta" "sumiu-dev codex-dev" "sumiu-dev=5" "" continuar "abre t-codex"
wait; echo codex > "$T/removidos"
caso "removido: não pergunta" "$tres" "codex-dev=5" "" continuar "abre t-claude"
wait; rm "$T/removidos"
export HERDR_IGNORE_COTA=1
caso "HERDR_IGNORE_COTA: não olha a cota" "$tres" "codex-dev=5" "" proximo "abre t-codex"
wait
[ ! -s "$R/falhas" ] && echo "delegate ok" || { echo "$(wc -l < "$R/falhas") falharam"; exit 1; }
