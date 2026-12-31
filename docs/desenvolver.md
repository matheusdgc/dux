# Desenvolver o Dux

O guia visual está em [MASTER.md](../MASTER.md), e as decisões tomadas na construção, em [decisoes-fase-1.md](decisoes-fase-1.md) e [decisoes-visual.md](decisoes-visual.md).

## Rodar o código

Precisa do Windows 11, Node (conferido com o 22), Rust estável (conferido com o 1.100), do `hc` (Herdr core) no PATH e do Python com os scripts `herdr-runs`, `herdr-uso` e `herdr-models` em `~/.local/bin`.

```sh
npm install
npm run tauri dev
```

O motor do Dux é um segundo programa, o `dux-motor`, que fica ao lado do `dux.exe`. Se o Dux disser "Não achei o motor do Dux", compile-o com `cargo build --manifest-path src-tauri/Cargo.toml --bin dux-motor`. Numa compilação de desenvolvimento, `DUX_DADOS` troca a pasta dos dados e a do motor, que fica em `<DUX_DADOS>\motor`.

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

Os testes com o `hc` e os scripts de verdade ficam de fora do comando acima. Eles criam terminais `duxteste-*` e os apagam no fim. Os do motor pedem em `DUX_SCRIPTS` a pasta `bin` de um clone do Dux Herdr, e só usam cópias dela, numa pasta temporária e com agentes falsos:

```sh
DUX_SCRIPTS=<clone do Dux Herdr>/bin cargo test --manifest-path src-tauri/Cargo.toml -- --ignored
DUX_SCRIPTS=<clone do Dux Herdr>/bin cargo test --manifest-path src-tauri/Cargo.toml --test motor_scripts -- --ignored  # só os do motor
```

Dois deles conferem a pausa e o arquivo de tarefas contra o `herdr-uso` e o `herdr-runs`. Usam uma cópia de cada script numa pasta temporária, com as pastas de dados trocadas por ela: não abrem terminais nem leem ou gravam os seus dados.

```sh
cargo test --manifest-path src-tauri/Cargo.toml --lib -- --ignored copia_do_script
```

`AI_MEMORY_CMD` aponta um programa de mentira no lugar do ai-memory, para ver cada estado da seção Memória dos agentes. Ele troca a busca inteira: se o caminho não existir, o Dux diz que não achou o ai-memory, e nunca cai no de verdade. O Dux chama esse programa com `status --json` e só lê `version` e `spool.pending` da resposta. Os testes de `src-tauri/src/dados/memoria.rs` usam programas de mentira, em pastas temporárias. Nenhum roda o ai-memory do computador.

## O motor do Dux

Fica em `src-tauri/src/motor` e não usa a `dux_lib`: cada terminal é um processo do `dux-motor`, solto do app, que segura o agente e atende por um canal só do usuário. O app conversa com ele pelo mesmo `hc connect` do Herdr. Os testes são os `src-tauri/tests/motor_*.rs`, com agentes falsos, em pastas temporárias.

- **A pasta:** `motor\<versão>\` tem o `hc.exe` e o `dux-motor.exe`, iguais, e `motor\terminais\`, as fichas. Uma versão nova ganha a pasta dela, e a velha só sai quando nenhum agente a usa (`motores.rs`, e o teste `motor_sobrevive`).
- **A divisa com o Windows é `sistema.rs`.** No motor, só ele usa `windows_sys` e `unsafe`, e um teste confere. Levar o motor a outro sistema é trocar esse arquivo.
- **A `vt100` e o terminal do Windows só mudam juntos.** A versão dela está presa no `Cargo.toml`, porque o motor refaz a tela a partir do que o terminal que vem com o Windows escreve. Antes de trocar a biblioteca, ou de usar outro componente de terminal, refaça as provas: `motor_terminal`, `motor_tela`, `motor_ponte` e os agentes de verdade.
