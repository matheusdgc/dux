<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dux-escuro.svg">
    <img src="assets/dux-claro.svg" alt="Dux" width="260">
  </picture>
</h1>

**Dux** coordena times de agentes de IA no Windows. Cada projeto tem um líder, que recebe o seu pedido, divide o trabalho entre papéis (design, código, revisão...) e traz o resultado. Você vê quem faz o quê, quem espera você, o que cada time entregou e quanto falta dos limites dos modelos.

![O Mapa do app Dux no tema escuro, com times de exemplo e a fila de modelos do Front aberta](https://raw.githubusercontent.com/matheusdgc/dux/app/docs/dux.png)

## As duas partes

| Parte | O que é | Onde fica |
|---|---|---|
| **Dux Herdr** | o que faz os times funcionarem: líderes, papéis, troca de modelo quando um limite acaba, e o painel dentro do [Herdr](https://herdr.dev) | branch `main`, com o [guia completo](docs/dux-herdr.md) |
| **Dux** | o app: uma janela própria para pedir, acompanhar os times e responder a eles | branch [`app`](https://github.com/matheusdgc/dux/tree/app), com o [guia do app](https://github.com/matheusdgc/dux/blob/app/README.md) |

O app usa os times do Dux Herdr. O Dux Herdr funciona sozinho, com o painel do Herdr.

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
| **0.5.1** (atual) | um modelo pausado mais atrás na fila não esconde mais quem assume |
| 0.5.0 | **Trocar o modelo pelo Mapa:** quando o limite de um acaba, um clique põe outro no lugar, e o original volta sozinho |
| 0.4.0 | **Mapa do time:** quem trabalha, quem espera você, quem falhou e quem está livre, em todos os times de uma vez |
| 0.3.0 | **Central:** escrever um pedido a um ou mais líderes e receber cada resposta no cartão dele, com um resumo por tarefa |
| 0.2.0 | visual novo, menu lateral, pedidos e times numa tela só, um cartão por tarefa com as fases |
| 0.1.1 | endereço novo das atualizações |
| 0.1.0 | primeira versão, com instalador e atualização pelo botão |
| próxima | ver a prévia do que o time fez e revisar as mudanças |

Tudo o que mudou está no [histórico de versões](https://github.com/matheusdgc/dux/blob/app/CHANGELOG.md).
