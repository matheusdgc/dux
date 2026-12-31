<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dux-escuro.svg">
    <img src="assets/dux-claro.svg" alt="Dux" width="260">
  </picture>
</h1>

**Dux** coordena times de agentes de IA no Windows. Cada projeto tem um líder, que recebe o seu pedido, divide o trabalho entre papéis (design, código, revisão...) e traz o resultado. Você vê quem faz o quê, quem espera você, o que cada time entregou e quanto falta dos limites dos modelos.

![Times no app Dux, no tema escuro: a lista de tarefas e o detalhe de uma delas, com dados de exemplo](https://raw.githubusercontent.com/matheusdgc/dux/app/docs/dux.png)

## As duas partes

| Parte | O que é | Onde fica |
|---|---|---|
| **Dux Herdr** | o que faz os times funcionarem: líderes, papéis, troca de modelo quando um limite acaba, e o painel dentro do [Herdr](https://herdr.dev) | branch `main`, com o [guia completo](docs/dux-herdr.md) |
| **Dux** | o app: uma janela própria para começar o dia, abrir líderes, pedir, acompanhar os times e responder a eles | branch [`app`](https://github.com/matheusdgc/dux/tree/app), com o [guia do app](https://github.com/matheusdgc/dux/blob/app/README.md) |

O app usa os times do Dux Herdr. O Dux Herdr funciona sozinho, com o painel do Herdr.

## Feito em Tauri e Rust, para ser leve

O app Dux é construído em **[Tauri 2](https://tauri.app) e Rust**. Ele usa o WebView2, que já vem no Windows 11, em vez de carregar um navegador inteiro junto. Por isso o instalador tem cerca de **4 MB**, e o programa instalado, cerca de **10 MB** (medidos na 0.7.2).

| Parte | Tecnologia | O que faz |
|---|---|---|
| Janela e instalador | **Tauri 2** | abre o app, instala sem administrador e atualiza com assinatura conferida |
| Motor | **Rust**, com Tokio | conversa com o Herdr, acompanha os arquivos dos times e guarda o que é seu |
| Telas | React 19 e TypeScript, com Vite | o menu, a Central, os Times e o Mapa |
| Blocos | dockview | arrastar, dividir e fechar cada bloco |
| Terminal | xterm.js | mostrar o terminal de cada agente |
| Agentes | Herdr core, ou o motor do próprio Dux (em teste), e scripts em Python (Dux Herdr) | manter os agentes vivos, os papéis e a troca de modelo |

## Instalar

1. **Dux Herdr** (cerca de 15 minutos, com os programas já instalados): siga o [guia](docs/dux-herdr.md#instalar-cerca-de-15-minutos-com-os-programas-já-instalados).
2. **App Dux:** baixe o `Dux_<versão>_x64-setup.exe` da [última versão](https://github.com/matheusdgc/dux/releases/latest) e abra. Ele instala só para o seu usuário.
3. Se o Windows mostrar "O Windows protegeu o computador", clique em **Mais informações** e em **Executar assim mesmo**. O instalador ainda não tem o certificado pago da Microsoft.

Funciona no Windows 11.

## Atualizar

- **App Dux:** quando há versão nova, aparece o botão **Atualizar para <versão>** na janela. Um clique baixa, instala e abre de novo, sem parar os agentes.
- **Dux Herdr:** pela barra de abas ou pelo painel do Herdr, como diz o [guia](docs/dux-herdr.md#atualizar).

## Em que ponto está

| Versão do app | O que trouxe |
|---|---|
| **0.7.2** (atual) | **A memória dos agentes:** ver se o [ai-memory](https://github.com/akitaonrails/ai-memory), do Akita, está funcionando, e a recomendação para quem não tem |
| 0.7.1 | **O motor do próprio Dux, em teste:** com a opção ligada, os líderes novos abrem sem passar pelo núcleo do Herdr. E, em qualquer caso, mudar a pausa de cada modelo, arquivar tarefas e repetir uma escolha em várias tarefas |
| 0.7.0 | **Organizações:** separe os times pessoais dos da empresa. O time inteiro à vista no menu e em Times, com o modelo e o estado de cada um, e as Configurações num lugar só |
| 0.6.0 | **Começar o dia pelo Dux:** ele liga o núcleo, traz os líderes de volta e abre líderes novos. Visual novo, com Times em lista e detalhe e o menu em árvore |
| 0.5.1 | um modelo pausado mais atrás na fila não esconde mais quem assume |
| 0.5.0 | **Trocar o modelo pelo Mapa:** quando o limite de um acaba, um clique põe outro no lugar, e o original volta sozinho |
| 0.4.0 | **Mapa do time:** quem trabalha, quem espera você, quem falhou e quem está livre, em todos os times de uma vez |
| 0.3.0 | **Central:** escrever um pedido a um ou mais líderes e receber cada resposta no cartão dele, com um resumo por tarefa |
| 0.2.0 | visual novo, menu lateral, pedidos e times numa tela só, um cartão por tarefa com as fases |
| 0.1.1 | endereço novo das atualizações |
| 0.1.0 | primeira versão, com instalador e atualização pelo botão |
| próxima | **o canvas dos times:** cada papel um bloco ligado ao próximo, para ver e montar o time |

Tudo o que mudou está no [histórico de versões](https://github.com/matheusdgc/dux/blob/app/CHANGELOG.md).
