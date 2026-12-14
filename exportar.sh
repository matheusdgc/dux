#!/usr/bin/env bash
# exportar.sh: copia o Dux Herdr desta máquina para este repositório, faz o commit
# e manda para o GitHub. Rode depois de qualquer mudança (Git Bash):
#   ./exportar.sh "o que mudou"
# Sem mensagem, só copia e mostra o que mudou, sem commit.
set -euo pipefail
repo=$(cd "$(dirname "$0")" && pwd)
app="$HOME/.config/herdr-app"
core="$(cygpath -u "$APPDATA")/herdr-core"

rm -rf "$repo/bin" "$repo/herdr-core" "$repo/herdr-app"
mkdir -p "$repo/bin" "$repo/herdr-core" "$repo/herdr-app/mods" "$repo/herdr-app/layouts"

cp "$HOME"/.local/bin/herdr-{delegate,role,runs,watch,preflight,ctos,models,uso,atualizar,statusline,pergunta,retomar,notify.ps1,telas.ps1} "$HOME/.local/bin/codex" "$repo/bin/"
cp -r "$core/templates" "$core/roles" "$core/prompts" "$core/config.toml" "$repo/herdr-core/"
# Fora: os templates que o herdr-models gera em cada máquina (cada uma gera os seus no sync).
{ grep -lZ 'herdr-models: gerado' "$repo/herdr-core/templates/"*.md || true; } | xargs -0 -r rm --
for m in orquestracao orquestracao-canvas dux-abas dux-chrome dux-agentes; do
  cp -r "$app/mods/$m" "$repo/herdr-app/mods/"
done
cp "$app"/layouts/{orquestra,tela-unica,tela-unica-foco,tela-vertical,trabalho,trabalho-foco}.json "$repo/herdr-app/layouts/"
# Fora: capturas de tela e os arquivos de tipos que o próprio Herdr gera para o editor.
find "$repo/herdr-app" \( -name 'herdr-shot*.png' -o -name 'gpui-kit.d.ts' -o -name 'jsconfig.json' \) -delete
# Fora: as versões novas que o herdr-atualizar deixa ao lado de um arquivo editado, e sobras de uma troca.
find "$repo/bin" "$repo/herdr-core" "$repo/herdr-app" \( -name '*.novo' -o -name '*.herdr-tmp' \) -delete
# As preferências do Exibir (painel e canvas), guardadas pelo app em shared.json.
python -c "import json,sys; d=json.load(open(sys.argv[1],encoding='utf-8')).get('orquestracao.prefs'); json.dump(d,open(sys.argv[2],'w',encoding='utf-8'),ensure_ascii=False,indent=2)" \
  "$(cygpath -w "$app/shared.json")" "$(cygpath -w "$repo/herdr-app/prefs.json")"

cd "$repo"
git add -A
if git diff --cached --quiet; then echo "Nada mudou."; exit 0; fi
git diff --cached --stat
[ $# -eq 0 ] && { echo "Sem mensagem: nada foi gravado. Rode ./exportar.sh \"o que mudou\"."; git reset -q; exit 0; }
git commit -q -m "$1"
git push -q origin HEAD
echo "Gravado e enviado: $(git log -1 --format='%h %s')"
# O manifesto desta máquina passa a apontar para o commit novo (o painel não mostra uma atualização que não existe).
if ! saida=$(python "$HOME/.local/bin/herdr-atualizar" --instalar "$(cygpath -w "$repo")" 2>&1); then
  echo "$saida"
  echo "Aviso: o manifesto desta máquina não mudou, então o painel pode mostrar uma atualização que não existe."
  echo "Resolva o erro acima e rode: herdr-atualizar --instalar \"$repo\""
fi
