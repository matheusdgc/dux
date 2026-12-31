# Dux

O app para trabalhar com os seus times de agentes: você abre o dia, escreve um pedido, vê quem faz o quê em cada time, quem espera você, o que cada um entregou e quanto falta dos limites dos modelos.

![Times no Dux, no tema escuro: a lista de tarefas e o detalhe de uma delas, com dados de exemplo](docs/dux.png)

**Versão atual:** 0.7.2. Veja [o que mudou em cada versão](CHANGELOG.md).

## Instalar

1. Instale antes o [Dux Herdr](https://github.com/matheusdgc/dux/blob/main/docs/dux-herdr.md): os papéis, os modelos e os scripts dos times são dele, também com o motor do Dux ligado.
2. Baixe o `Dux_<versão>_x64-setup.exe` da [última versão](https://github.com/matheusdgc/dux/releases/latest) e abra. Ele instala só para o seu usuário e não pede administrador.
3. Se o Windows mostrar "O Windows protegeu o computador", clique em **Mais informações** e em **Executar assim mesmo**. O instalador ainda não tem o certificado pago da Microsoft.

**Atualizar:** o Dux procura uma versão nova ao abrir e a cada 6 horas. Quando há uma, aparece **Atualizar para <versão>** na barra de baixo (na 0.1, no alto da janela). Nada é instalado sem o seu clique. Ele baixa, confere a assinatura, fecha e abre de novo, e os agentes continuam trabalhando. Em **Configurações** há também **Procurar atualização**.

## Começar o dia

1. Abra o Dux. Ele liga o núcleo do Herdr e traz de volta os líderes que estavam abertos, com a conversa deles.
2. Enquanto isso, cada líder diz "voltando…" ou "abrindo…". Se um "não voltou", clique em **Trazer de volta**.
3. Para abrir outro, clique no **+** ao lado de Times: escolha **CTO**, **CMO** ou **Outra**, o projeto e, se quiser, a primeira tarefa.

Um time que já existe e está sem líder tem o botão **Abrir CTO** ali mesmo. Fechar o Dux não fecha os agentes: eles continuam trabalhando. Os líderes abertos no motor do Dux, que está em teste, ainda não voltam depois de reiniciar o computador.

## Usar

- **Central:** escreva o que precisa, marque um ou mais líderes e tecle Enter (Shift+Enter quebra a linha). Cada pedido vira um cartão, com o estado, as respostas, as tarefas e o resumo de cada uma.
- **Falar deste pedido** continua a conversa no mesmo cartão. **Concluir** o guarda em **Concluídos**, com **Desfazer**.
- **"Não enviado"** diz o motivo e tem **Tentar de novo**. **"Não sei se chegou"** pede para você olhar o terminal: o Dux nunca manda de novo sozinho.
- **Quem espera você** aparece no menu e no alto da lista de Times: perguntas, permissões, escolhas de modelo e erros. Uma pergunta com opções se responde com um clique. Se várias tarefas param pelo mesmo motivo, **Fazer o mesmo** repete a sua escolha de modelo nas outras, depois de mostrar o que faz em cada uma. Permissões e logins se respondem no terminal, de propósito.
- **Times:** cada líder numa linha e, embaixo, uma linha por tarefa. A tarefa escolhida e as que andam ou esperam você mostram os papéis, com o modelo e o estado de cada um. Um clique abre a tarefa ao lado: a pergunta, o último retorno, o plano, o que foi pedido e o que voltou de cada papel, e o campo para falar com o líder. **Relatório** abre o texto inteiro, e **Terminal** leva ao agente.
- **Arquivar**, no fim da tarefa, tira ela da lista sem apagar nada, com **Desfazer**. **Arquivadas**, no fim da lista de Times, mostra as guardadas, e **Restaurar** devolve. Com alguém trabalhando na tarefa, o Dux não arquiva e diz quem é.
- **Limites:** quanto falta de cada modelo, e a partir de quanto o Herdr pergunta antes de usá-lo. **Mudar** troca essa porcentagem ou desliga a pergunta. Vale para todas as organizações, neste computador, a partir da próxima tarefa.
- **Siglas:** cada tarefa aparece pelo código curto dela, como `uxui-review-R05.2-261229`. A descrição aparece com o mouse em cima, e na tarefa aberta um clique na sigla a copia. Sem os scripts do Dux Herdr que escrevem a sigla, aparece o nome de antes.
- **Mapa:** uma faixa para cada time, com todos os papéis por etapa: quem trabalha, quem espera você, quem falhou e quem está livre. Um clique na tarefa abre a linha dela em Times, e um clique no papel abre o terminal. **Mostrar parados** esconde quem está livre.
- **O modelo de cada papel** aparece embaixo do nome dele, no Mapa. Clique nele para ver a fila e a situação de cada modelo. Quando o limite de um acaba, **Usar no lugar** põe outro para assumir, e o original volta sozinho. **Fazer o mesmo** repete a troca nos papéis que pararam pelo mesmo motivo, e **Desfazer** volta a fila de antes. **Subir**, **Descer**, **Tirar** e **Acrescentar** arrumam a fila. A tela diz se a troca vale para todos os times ou só para aquele projeto.
- **O menu à esquerda** mostra o time inteiro, em árvore aberta: líder, tarefa e papel, com o modelo e um sinal de estado. O que você fecha continua fechado. Um clique no líder ou no papel abre o terminal, e na tarefa abre Times. A busca acha o time, ou a tarefa pela sigla e pela descrição. **Foco** deixa só quem trabalha, espera você ou tem retorno novo. Embaixo fica o uso de cada modelo. Numa janela estreita, o menu vira uma faixa de ícones.
- **Organizações:** no alto do menu, escolha Pessoal, outra que você criar, ou Todas. As telas mostram só a escolhida, e a troca diz quantos pedidos esperam você nas outras. **Mover para**, em Times ou em Configurações, leva um projeto com o líder fechado. Por enquanto, todas usam as contas deste computador.
- **O terminal de um agente** abre só para ver. Um clique ou uma tecla passa a usá-lo.
- **"Novo"** marca o que chegou desde a sua última visita. Fechar o Dux com alguma tarefa à vista, ou clicar em **Marcar como visto**, conta como visita.
- **Configurações**, no pé do menu, reúne **Aparência**, **Organizações**, **Projetos**, **Motor**, **Memória dos agentes** e **Atualização**. A aparência muda na hora: tema, cor, letra, tamanho, espaço, cantos, movimento e o tamanho do texto do terminal. **Voltar ao inicial** desfaz.
- **Motor do Dux, em teste:** em **Configurações**, **Motor**, a opção **Abrir líderes novos no motor do Dux** faz o próprio Dux abrir e manter os agentes, no lugar do núcleo do Herdr. Ela vem desligada. Os agentes dos dois aparecem juntos em todas as telas, e o terminal de um agente do motor do Dux tem o botão **Encerrar**.
- **Os blocos** podem ser arrastados, divididos e fechados, com o mouse ou pelo menu **Blocos**. O arranjo fica guardado.
- **Tirar da lista** esconde um projeto parado. Nada é apagado dele, e ele volta quando um líder abrir ali, ou pelo **Devolver**, em Configurações.

**"Espere um instante e clique de novo."** Os botões que respondem só valem depois de meio segundo parados debaixo do mouse. É para um clique não cair no agente errado quando a lista se mexe. O teclado responde na hora.

## Funciona melhor com o ai-memory

O [ai-memory](https://github.com/akitaonrails/ai-memory), do Akita, guarda o que os agentes fazem, e todos usam a mesma memória. Um agente que troca de modelo, ou volta no dia seguinte, continua de onde o outro parou. É um projeto à parte, de código aberto, com licença MIT.

**É opcional.** Sem ele, o Dux funciona igual. Para instalar, abra o PowerShell e rode um comando de cada vez:

```powershell
irm https://github.com/akitaonrails/ai-memory/releases/latest/download/install.ps1 | iex
ai-memory setup
```

O primeiro instala só para o seu usuário, sem pedir administrador. O segundo mostra o que vai mudar nos seus agentes e pergunta antes. Depois dele, o ai-memory abre sozinho quando você entra no Windows. O que ele guarda fica neste computador, a não ser que você o configure para usar outro servidor ou um modelo de fora. No Windows, o projeto ainda chama o suporte de experimental.

Em **Configurações**, **Memória dos agentes**, o Dux diz se ele está respondendo. O Dux não instala, não liga e não muda nada no ai-memory: só pergunta como ele está.

## O que ele ainda não faz

Não acrescenta papéis a um time, não cadastra modelos, não muda a versão nem o esforço deles e não manda notificações: isso continua no Herdr. A lista tem no máximo 8 tarefas ativas, somando todos os projetos. As outras [limitações conhecidas](docs/limitacoes.md) têm página própria.

**A seguir:** o motor do Dux trazer os líderes de volta e, aos poucos, não depender mais do Herdr. Depois, contas, limites, papéis e modelos separados por organização.

## O que ele guarda

Dois arquivos em `%APPDATA%\dux`: `estado.json`, com o arranjo dos blocos, a última visita, os projetos conhecidos, as organizações, o que ficou para depois, a aparência e se você já respondeu à recomendação do ai-memory; e `pedidos.json`, com os seus pedidos, as respostas e o rascunho. Ele também escreve `~/.config/dux/pedidos.md`, as regras que o líder lê para responder no cartão certo, e, quando você troca um modelo pelo Mapa, a linha `chain:` do arquivo daquele papel. Mudar uma pausa grava o `pausas.json` do Herdr, e arquivar leva a pasta da tarefa para `.herdr/runs/_arquivo`, no mesmo projeto. O Dux não manda nada disso para fora: ele só usa a internet para procurar atualização, no GitHub. Se um deles estragar, o Dux guarda uma cópia (`.ruim`), começa do zero e avisa.

O motor do Dux, se você o ligar, usa a pasta `%LOCALAPPDATA%\dux\motor`: os programas dele, uma ficha de cada terminal, com o nome, a pasta e o estado, e as últimas 200 linhas da tela de um agente que terminou. Essas linhas podem ter o que você digitou ali, e o Dux as apaga depois de um dia.

## Feito em Tauri e Rust, para ser leve

O app Dux é construído em **[Tauri 2](https://tauri.app) e Rust**. Ele usa o WebView2, que já vem no Windows 11, em vez de carregar um navegador inteiro junto. Por isso o instalador tem cerca de **4 MB**, e o programa instalado, cerca de **10 MB** (medidos na 0.7.1).

| Parte | Tecnologia | O que faz |
|---|---|---|
| Janela e instalador | **Tauri 2** | abre o app, instala sem administrador e atualiza com assinatura conferida |
| Por trás das telas | **Rust**, com Tokio | conversa com o Herdr e com o motor do Dux, acompanha os arquivos dos times e guarda o que é seu |
| Telas | React 19 e TypeScript, com Vite | o menu, a Central, os Times e o Mapa |
| Blocos | dockview | arrastar, dividir e fechar cada bloco |
| Terminal | xterm.js | mostrar o terminal de cada agente |
| Agentes | Herdr core e scripts em Python (Dux Herdr) | manter os agentes vivos, os papéis e a troca de modelo |
| Motor do Dux, em teste | **Rust**, com vt100 | manter os agentes vivos sem o Herdr core, num programa à parte que continua quando o Dux fecha |

## Mexer no código

Comece por [docs/desenvolver.md](docs/desenvolver.md). O que já foi testado, e o que não foi, está em [docs/conferido.md](docs/conferido.md).
