#!/usr/bin/env bash
# publicar.sh: testa, gera o instalador assinado do Dux e publica a release, que os Dux instalados acham sozinhos.
#   ./publicar.sh 0.2.0      o texto da release é a seção "## 0.2.0" do CHANGELOG.md
set -euo pipefail
cd "$(dirname "$0")"
versao=${1:-} chave="${DUX_CHAVE:-$HOME/.tauri/dux.key}" repo=matheusdgc/dux
parar() { echo "$1" >&2; exit 1; }

[[ $versao =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || parar 'Uso: ./publicar.sh 0.2.0'
notas=$(tr -d '\r' < CHANGELOG.md | awk -v v="$versao" '/^## /{dentro = ($2 == v); next} dentro' | sed -e '/./,$!d')
[ -n "$notas" ] || parar "Falta a seção \"## $versao\" no CHANGELOG.md."
[ "$(git branch --show-current)" = app ] || parar "Publique da branch app."
[ -z "$(git status --porcelain)" ] || parar "Há mudança sem commit."
[ -f "$chave" ] || parar "Falta a chave que assina as atualizações: $chave"
! git rev-parse -q --verify "refs/tags/v$versao" >/dev/null || parar "A v$versao já existe."

# Se algo falhar antes do commit, a versão volta.
trap 'git checkout -q -- package.json package-lock.json' EXIT
npm version "$versao" --no-git-tag-version --allow-same-version >/dev/null

npx tsc --noEmit & t1=$!
npx vitest run & t2=$!
wait $t1 && wait $t2 || parar "Os testes da tela falharam: nada foi publicado."
# Depois: compilar junto estoura o prazo dos testes da tela.
cargo test -q --manifest-path src-tauri/Cargo.toml || parar "Os testes do núcleo falharam: nada foi publicado."

# Sem o caminho desta máquina dentro do .exe. O separador é o \x1f: a pasta pode ter espaço.
export CARGO_ENCODED_RUSTFLAGS=$'--remap-path-prefix\x1f'"$(cygpath -w "$HOME")=~"
TAURI_SIGNING_PRIVATE_KEY="$(cat "$chave")" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${DUX_CHAVE_SENHA:-}" npx tauri build

pasta=src-tauri/target/release/bundle/nsis exe="Dux_${versao}_x64-setup.exe"
[ -f "$pasta/$exe" ] && [ -f "$pasta/$exe.sig" ] || parar "O instalador ou a assinatura não saiu em $pasta."
python - "$versao" "$notas" "$pasta" "$exe" "$repo" <<'PY'
import datetime, json, pathlib, sys
versao, notas, pasta, exe, repo = sys.argv[1:]
pasta = pathlib.Path(pasta)
(pasta / 'latest.json').write_text(json.dumps({
    'version': versao, 'notes': notas,
    'pub_date': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    'platforms': {'windows-x86_64': {
        'signature': (pasta / f'{exe}.sig').read_text(encoding='utf-8').strip(),
        'url': f'https://github.com/{repo}/releases/download/v{versao}/{exe}'}},
}, ensure_ascii=False, indent=2), encoding='utf-8')
PY

git add package.json package-lock.json
git diff --cached --quiet || git commit -q -m "Dux $versao"
trap - EXIT
git tag "v$versao"
git push -q origin app "refs/tags/v$versao"
gh release create "v$versao" "$pasta/$exe" "$pasta/latest.json" -R "$repo" --verify-tag --title "Dux $versao" --notes "$notas"
