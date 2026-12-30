# Desenvolver o Dux

O guia visual está em [MASTER.md](../MASTER.md), e as decisões tomadas na construção, em [decisoes-fase-1.md](decisoes-fase-1.md) e [decisoes-visual.md](decisoes-visual.md).

## Rodar o código

Precisa do Windows 11, Node (conferido com o 22), Rust estável (conferido com o 1.100), do `hc` (Herdr core) no PATH e do Python com os scripts `herdr-runs`, `herdr-uso` e `herdr-models` em `~/.local/bin`.

```sh
npm install
npm run tauri dev
```

Gerar o app:

```sh
./publicar.sh 0.2.0                  # testa, gera o instalador e publica a release (Git Bash)
npx tauri build --debug --no-bundle  # só o src-tauri/target/debug/dux.exe
```

Antes de publicar, escreva a seção da versão no [CHANGELOG.md](../CHANGELOG.md): ela vira o texto da release, e sem ela o script para. O `publicar.sh` precisa do `gh` com acesso ao repositório e da chave que assina as atualizações, em `~/.tauri/dux.key`. Sem essa chave, quem já instalou não consegue mais atualizar: guarde uma cópia fora do computador, e nunca no repositório. O app fica na branch `app`; a `main` é a do Dux Herdr, e um commit nela avisa todo mundo que há atualização. As releases deste repositório são só do app: a mais nova é a que o Dux instala.

## Testar

```sh
npx vitest run
npx tsc --noEmit
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

Os testes com o `hc` e os scripts de verdade ficam de fora do comando acima. Eles criam terminais `duxteste-*` e os apagam no fim:

```sh
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored
```

Dois deles conferem a pausa e o arquivo de tarefas contra o `herdr-uso` e o `herdr-runs`. Usam uma cópia de cada script numa pasta temporária, com as pastas de dados trocadas por ela: não abrem terminais nem leem ou gravam os seus dados.

```sh
cargo test --manifest-path src-tauri/Cargo.toml --lib -- --ignored copia_do_script
```
