# Dux

O app para acompanhar os seus times de agentes: quem espera você, o que cada time entregou e quanto falta dos limites dos modelos.

![O Dux no tema escuro, com times de exemplo](docs/dux.png)

**Versão atual:** 0.2.0. Veja [o que mudou em cada versão](CHANGELOG.md).

## Instalar

1. Instale antes o [Dux Herdr](https://github.com/matheusdgc/dux/blob/main/docs/dux-herdr.md): os times que o app mostra são dele.
2. Baixe o `Dux_<versão>_x64-setup.exe` da [última versão](https://github.com/matheusdgc/dux/releases/latest) e abra. Ele instala só para o seu usuário e não pede administrador.
3. Se o Windows mostrar "O Windows protegeu o computador", clique em **Mais informações** e em **Executar assim mesmo**. O instalador ainda não tem o certificado pago da Microsoft.

**Atualizar:** o Dux procura uma versão nova ao abrir e a cada 6 horas. Quando há uma, aparece **Atualizar para <versão>** na barra de baixo (na 0.1, no alto da janela). Nada é instalado sem o seu clique. Ele baixa, confere a assinatura, fecha e abre de novo, e os agentes continuam trabalhando. Em **Blocos** também há **Procurar atualização**.

## Usar

- **Quem espera você** aparece no alto de Times: perguntas, permissões, escolhas de modelo e erros. Uma pergunta com opções se responde com um clique. Permissões e logins se respondem no terminal, de propósito.
- **Um cartão por tarefa,** com o estado, as fases e o último retorno. **Terminal** leva a quem espera você ou a quem está trabalhando, e **Relatório** abre o texto ao lado. Um clique no cartão mostra o retorno de cada papel.
- **O menu à esquerda** tem um atalho para cada time e o uso de cada modelo. Numa janela estreita, vira uma faixa de ícones.
- **O terminal de um agente** abre só para ver. Um clique ou uma tecla passa a usá-lo.
- **"Novo"** marca o que chegou desde a sua última visita. Fechar o Dux com algum cartão à vista, ou clicar em **Marcar como visto**, conta como visita. O que você já viu continua em **Mostrar**, embaixo de cada time.
- **Aparência** muda tema, cor, letra, tamanho, espaço, forma, cantos e movimento, na hora. **Voltar ao inicial** desfaz.
- **Os blocos** podem ser arrastados, divididos e fechados, com o mouse ou pelo menu **Blocos**. O arranjo fica guardado.
- **Tirar da lista** esconde um projeto parado. Nada é apagado dele, e ele volta quando um líder abrir ali.

**"Espere um instante e clique de novo."** Os botões que respondem só valem depois de meio segundo parados debaixo do mouse. É para um clique não cair no agente errado quando a lista se mexe. O teclado responde na hora.

## O que ele ainda não faz

Não abre líderes nem times, não muda modelos nem limites, não arquiva tarefas e não manda notificações: isso continua no Herdr. A lista tem no máximo 8 tarefas ativas, somando todos os projetos. As outras [limitações conhecidas](docs/limitacoes.md) têm página própria.

**A seguir:** a Central, para escrever um pedido a um ou mais líderes e receber cada resposta no cartão dele.

## O que ele guarda

Um arquivo só, `%APPDATA%\dux\estado.json`, com o arranjo dos blocos, a última visita, os projetos conhecidos, o que ficou para depois e a aparência. O Dux não manda nada disso para fora: ele só usa a internet para procurar atualização, no GitHub. Se o arquivo estragar, o Dux guarda uma cópia (`estado.json.ruim`), começa do zero e avisa.

## Mexer no código

Tauri 2, Rust e React. Comece por [docs/desenvolver.md](docs/desenvolver.md). O que já foi testado, e o que não foi, está em [docs/conferido.md](docs/conferido.md).
