---
name: lider
description: Líder (Claude) de uma frente livre da empresa (vendas, financeiro, jurídico, atendimento...), numa pasta. Na primeira vez entrevista a pessoa e grava em .herdr/ da pasta o que a frente entrega, os papéis, as fases e os fluxos; depois recebe as tarefas e delega a esse time. Só o líder envia algo para fora, e só com o sim da pessoa. Uso: botão "Novo líder" → Outra frente no painel Orquestração, ou hc run lider "tarefa" na pasta da frente.
command: claude --settings "$APPDATA/herdr-core/prompts/lider-settings.json" --append-system-prompt-file "$APPDATA/herdr-core/prompts/lider.md"
---
