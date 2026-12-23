# Dux

Uma janela para acompanhar os times de agentes que rodam no Herdr: quem espera você, o que cada time entregou e quanto falta dos limites dos modelos.

![O Dux no tema escuro, com times de exemplo](docs/dux.png)

O que mudou em cada versão está em [CHANGELOG.md](CHANGELOG.md).

## Instalar

1. Baixe o `Dux_<versão>_x64-setup.exe` da [última release](https://github.com/matheusdgc/dux/releases/latest) e abra. Ele instala só para o seu usuário e não pede administrador.
2. Se o Windows mostrar "O Windows protegeu o computador", clique em **Mais informações** e em **Executar assim mesmo**. O instalador ainda não tem um certificado pago da Microsoft.

O Dux mostra os times do [Dux Herdr](https://github.com/matheusdgc/dux), então ele precisa estar instalado.

**Atualizar:** o Dux procura uma versão nova ao abrir e a cada 6 horas. Quando há uma, aparece **Atualizar para <versão>** na barra de baixo. Nada é instalado sem o seu clique. Ele baixa, confere a assinatura, fecha e abre de novo; os agentes continuam trabalhando. Em **Blocos** também há **Procurar atualização**.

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

Antes de publicar, escreva a seção da versão no `CHANGELOG.md`: ela vira o texto da release, e sem ela o script para. O `publicar.sh` precisa do `gh` com acesso ao repositório e da chave que assina as atualizações, em `~/.tauri/dux.key`. Sem essa chave, quem já instalou não consegue mais atualizar: guarde uma cópia fora do computador, e nunca no repositório. O app fica na branch `app`; a `main` é a do Dux Herdr, e um commit nela avisa todo mundo que há atualização. As releases deste repositório são só do app: a mais nova é a que o Dux instala.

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

## O que o Dux faz

- **Esperando você:** no alto do bloco Times ou, pelo menu "Blocos", num bloco separado. Perguntas, permissões, escolhas de modelo e erros. Uma pergunta com opções se responde com um clique. Um clique só responde se o que está debaixo do mouse está parado e à vista há meio segundo, também depois de rolar; senão, nada é enviado e o bloco diz "Espere um instante e clique de novo." O meio segundo conta de quando a mudança apareceu na tela até a hora em que você clicou, mesmo se o Dux travar no meio. O segundo de um clique duplo nunca responde. O teclado responde na hora. Uma escolha de modelo usa o nome que "Limites" mostra.
- **Times:** um cartão por tarefa de cada líder, com o estado, as fases, o motivo e o retorno mais novo. Um clique no cartão mostra o retorno de cada papel. Primeiro vem quem espera você, depois o que tem retorno novo desde a última visita. "Marcar como visto" ou fechar o Dux com o bloco à vista conta como visita; as entregas já vistas ficam embaixo de cada time, em "Mostrar". "Tirar da lista" esconde um projeto e as frentes dele, se não há líder aberto nem tarefa por terminar em nenhum deles; ele volta com "Desfazer" ou quando um líder novo abre nele. Nada é apagado do projeto.
- **Menu lateral:** quem espera você, um atalho para cada time e o uso de cada modelo. Com menos de 900 px de janela, vira uma faixa de ícones.
- **Limites:** o uso de cada modelo, no menu e num bloco com todas as janelas de uso.
- **Relatório e Terminal:** o relatório de um papel e o terminal de um agente. O terminal abre só para ver; um clique ou uma tecla passa a usá-lo, e aí ele muda de tamanho para caber no bloco.
- **Aparência:** no pé do menu, abre os ajustes de tema, cor de destaque, letra, tamanho, espaço, forma, cantos e movimento. Cada um vale na hora, no Dux inteiro, e continua valendo ao abrir de novo. Dá para usar uma cor qualquer (o Dux clareia ou escurece a que não daria para ler) e qualquer letra instalada no PC, pelo nome. "Voltar ao inicial" desfaz tudo, e "Desfazer" traz de volta. O terminal mantém a letra e o fundo escuro.
- Os blocos podem ser arrastados, fechados (pelo X, ou por Delete na aba) e abertos de novo pelo menu "Blocos", que também volta ao arranjo inicial, com "Desfazer" para o de antes. Em "Mover e redimensionar", o mesmo menu move, alarga e estreita cada bloco aberto pelo teclado. Abrir o Dux outra vez traz a janela que já está aberta.

## O que ele não faz

Não cria agentes nem times, não arquiva tarefas, não muda modelos nem limites e não manda notificações.

## O que o Dux guarda

Um arquivo só, `%APPDATA%\dux\estado.json`: o arranjo dos blocos, a última visita, os projetos conhecidos e os tirados da lista, o que ficou para responder depois e a aparência (`aparencia`; um arquivo antigo, sem ela, abre na inicial, e um valor desconhecido volta só aquele ajuste ao inicial). Se ele estragar, vira `estado.json.ruim`, e o Dux começa do zero e diz isso ao abrir.

## Limitações conhecidas

- Com o Dux aberto, o Windows não deixa renomear nem mover a pasta de um projeto observado. Feche o Dux, ou tire o projeto da lista (só sai um projeto sem líder aberto nem tarefa por terminar).
- Tirar um projeto tira também as frentes dele, as subpastas diretas com um time próprio (`.herdr/team.md`). O que estiver mais fundo fica na lista.
- A lista tem no máximo 8 tarefas ativas e 20 arquivadas, somando todos os projetos: é o corte do `herdr-runs`. As tarefas nas worktrees de um projeto tirado da lista não aparecem, mas ainda contam nas 8. Com 8 ativas, uma escolha de modelo não diz o time: outra tarefa com o mesmo nome pode estar fora da lista.
- Se o disco de um projeto parar de responder, as tarefas aparecem sem a hora dos relatórios até ele voltar.
- O Dux não sabe que uma janela de outro programa estava em cima dele. Para um clique duplo no X dela não cair num botão de resposta, o mouse que entra no Dux já em cima de um botão desses também espera meio segundo. Essa proteção existe, mas só foi testada com eventos simulados, e não com janelas de verdade uma em cima da outra.
- A CSP só vale no app compilado, não no `tauri dev`.
- Num conjunto de várias perguntas, o painel continua mostrando a primeira. Depois de respondê-la, continue no terminal.
- Uma pergunta com opções do Antigravity pode aparecer sem os botões. Responda no terminal.
- Permissões, logins e avisos de confiança se respondem no terminal, de propósito.
- No terminal, Ctrl+clique só abre os links que o programa marca como link. Um endereço escrito como texto comum não abre.
- Com o Herdr core parado, o Dux não o liga sozinho: só o "Tentar de novo" liga.
- Abrir o Dux de novo enquanto ele ainda está fechando pode não abrir nada. Abra outra vez.

## Conferido em

22 e 23/12/2026, Windows 11, hc 0.1.23, com o app compilado em modo debug.

O guia visual está em [MASTER.md](MASTER.md), e as decisões tomadas na construção, em [docs/decisoes-fase-1.md](docs/decisoes-fase-1.md) e [docs/decisoes-visual.md](docs/decisoes-visual.md).

Conferido na 0.2.0:

- Com times de verdade: menu lateral, cartões, cartão aberto, relatório formatado, terminal, Aparência e menu "Blocos", nos dois temas, de 640x480 com a maior letra a 1600x900, sem nada cortado.
- Numa página com dados inventados e o mouse de verdade do navegador: um clique num botão de resposta parado envia uma vez; logo depois de rolar, de usar o menu ou de mudar o espaço, é recusado; num clique duplo, só o primeiro vale; e o aviso da recusa não cobre os botões.

Conferido antes, na 0.1, e coberto pelos testes desde então:

- Ao lado do painel do Herdr: "Esperando você" com o mesmo item (havia um só) e Times com as mesmas 8 tarefas ativas. Duas diferenças, de propósito: o painel também mostra a pasta de todo terminal aberto e dá um estado a cada execução; o Dux só mostra pastas de projeto e junta as execuções da mesma tarefa em um cartão, com um estado.
- Uma pergunta real do Claude Code: aparece, o clique chega na opção certa e ela some. Com duas perguntas na mesma chamada, a segunda respondida pelo bloco Terminal.
- Os avisos reais de permissão do Codex e de confiança do Antigravity aparecem, sem botões de resposta.
- Observar um terminal não muda o tamanho nem o estado dele.
- Fechar e abrir de novo: arranjo, relatórios, última visita e o aviso de um agente que não existe mais.
- Relatório formatado, relatório que não dá para formatar, e o link de um relatório, que abriu no navegador. O de um terminal, só até o Dux pedir ao Windows para abri-lo.
- Telas de erro das tarefas e dos limites, com "Tentar de novo".
- Com o mesmo `hc` falso: clique duplo no X de "Limites", "Limites" fechado ou reaberto com a lista rolada e a roda do mouse, com cinco perguntas: o clique seguinte é recusado, e outro, 600 ms depois, envia uma vez; o mouse que entra na janela já em cima de "Não" e clica logo também é recusado; e, só pelo teclado, responder, abrir um relatório e "Aparência", mover e alargar um bloco e desfazer o arranjo inicial.
- Tirar um projeto da lista e desfazer, marcar como visto e a segunda abertura do Dux.
- Parado por um minuto: menos de 1% de um núcleo.
- Antes do visual da 0.2.0, com projetos inventados e um `hc` falso: os dois temas, as três formas, todos os tamanhos, de 640x480 a 1280x800, sem controle cortado. Todos os ajustes de "Aparência" só pelo teclado, e a escolha de volta ao abrir de novo, também a feita menos de 1 s antes de fechar. Com 640x480 e o maior tamanho e espaço, a primeira resposta aparece sem rolar numa pergunta de até duas linhas. Com o Windows escuro e o Dux no claro, a janela já abre clara.

- Instalar a 0.1.0 pela release e atualizar para a 0.1.1 pelo botão: o Dux fechou, instalou e abriu de novo em cerca de 10 segundos, com o mesmo arranjo.

Não conferido:

- Na 0.2.0, responder a um pedido de um agente de verdade: não havia nenhum esperando na hora. O caminho da resposta não mudou desde a 0.1.
- A volta de um projeto tirado quando um líder novo abre, no app real (só nos testes).
- O Windows trocar de tema com o Dux aberto em "Igual ao Windows" (só nos testes), e os ajustes com um leitor de tela.
- Copiar e colar, IME e acentos no teclado físico.
- Uma janela de outro programa fechando de verdade em cima de um botão de resposta.
- O instalador em outro computador, e sem o certificado da Microsoft ele mostra o aviso do Windows.
