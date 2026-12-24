import { afterEach, expect, test } from "vitest";
import { terminal } from "../../tests/exemplos";
import { knownRoles, lastQuestion, ligar, onDialog, rememberAgents, rememberRoles, roleName, roleTerminals } from "./painel";

afterEach(() => rememberAgents({}));

test("roleName conhece os agentes registrados depois de rememberAgents", () => {
  expect(roleName("login-front-claude")).toEqual({ run: "login", role: "front", agent: "claude" });
  expect(roleName("login-front-codex")).toBe(null);
  rememberAgents({ codex: "GPT" });
  expect(roleName("login-front-codex")?.agent).toBe("codex");
});

test("a memória do painel pode vir de fora", () => {
  const guardado: Record<string, unknown> = {};
  ligar({ shared: (k) => guardado[k], setShared: (k, v) => { guardado[k] = v; } });
  rememberRoles([{ roles: [{ role: "dados", label: "Dados" }] }]);
  expect(knownRoles().dados).toBe("Dados");
  expect(guardado["orquestracao.roles"]).toMatchObject({ dados: "Dados", qa: "QA" });
});

test("roleTerminals fica com o terminal vivo mais novo de cada papel", () => {
  const all = [
    terminal({ address: "t1", name: "login-front-deepseek", status: "done" }),
    terminal({ address: "t2", name: "login-front-claude", status: "working" }),
    terminal({ address: "t3", name: "login-back-claude", state: "finished" }),
    terminal({ address: "t4", name: "login2-back-claude" }),
  ];
  expect(roleTerminals(all, "login", [{ role: "front" }, { role: "back" }]))
    .toEqual({ front: { address: "t2", agent: "claude", status: "working" } });
});

test("onDialog só olha o fim da tela", () => {
  expect(onDialog("Do you trust the files in this folder?\n❯ 1. Yes, proceed")).toBe(true);
  expect(onDialog(`Enter to confirm\n${"linha\n".repeat(8)}`)).toBe(false);
  expect(onDialog(null)).toBe(false);
});

test("lastQuestion acha a pergunta da última resposta", () => {
  const fim = "✻ Cogitated for 2m 52s";
  expect(lastQuestion(`● Pronto.\n\n  Publico agora?\n\n${fim}`)).toBe("Publico agora?");
  expect(lastQuestion(`● Publico agora? Ou espero a revisão?\n${fim}`)).toBe("Publico agora? (+1 pergunta)");
  expect(lastQuestion(`● Veja \`a ? b\` em https://x.com/?a\n\`\`\`\nfunciona?\n\`\`\`\n${fim}`)).toBe(null);
  expect(lastQuestion("● Ainda trabalhando?")).toBe(null);
});

test("lastQuestion guarda a marca do pedido, que vem depois da pergunta", () => {
  const fim = "✻ Cogitated for 2m 52s";
  expect(lastQuestion(`● Publico agora? [pedido r8d3]\n${fim}`)).toBe("Publico agora? [pedido r8d3]");
  // O terminal quebra a linha onde couber.
  expect(lastQuestion(`● Qual cor? E qual letra? [pedido\n  r8d3-1]\n${fim}`)).toBe("E qual letra? [pedido r8d3]\nQual cor?");
  expect(lastQuestion(`● Publico agora?\n\n  [pedido r8d3]\n${fim}`)).toBe("Publico agora? [pedido r8d3]");
  expect(lastQuestion(`● Gravei. [pedido r8d3]\n${fim}`)).toBe(null);
  expect(lastQuestion(`● Qual cor? [pedido r8d3] [pedido m4x9]\n${fim}`)).toBe("Qual cor? [pedido r8d3] [pedido m4x9]");
  // A da mensagem da pessoa não é do líder.
  expect(lastQuestion(`❯ Oi [pedido r8d3]\n\n● Publico agora?\n${fim}`)).toBe("Publico agora?");
});

test("lastQuestion só guarda a marca que é de uma pergunta, e cada pergunta com a sua", () => {
  const ver = (texto: string) => lastQuestion(`● ${texto}\n✻ Cogitated for 2m 52s`);
  expect(ver("Respondi o [pedido aaaa].\n\n  Publico a loja agora?")).toBe("Publico a loja agora?");
  expect(ver("Respondi o [pedido aaaa], publico a loja agora?")).toBe("Respondi o, publico a loja agora?");
  expect(ver("Publico agora? Já respondi o [pedido aaaa].")).toBe("Publico agora?");
  expect(ver("Publico agora?\n\n  [pedido aaaa] está pronto.")).toBe("Publico agora?");
  expect(ver("Qual cor? [pedido aaaa]\n\n  Publico agora? [pedido bbbb]")).toBe("Qual cor? [pedido aaaa]\nPublico agora? [pedido bbbb]");
  expect(ver("Qual cor? [pedido aaaa] Publico agora? [pedido bbbb]")).toBe("Qual cor? [pedido aaaa]\nPublico agora? [pedido bbbb]");
  // A marca é da última pergunta antes dela.
  expect(ver("Publico a loja agora? Qual cor uso? [pedido aaaa]")).toBe("Qual cor uso? [pedido aaaa]\nPublico a loja agora?");
  // As opções podem vir entre a pergunta e a marca; outra frase, não.
  expect(ver("Qual cor? (Azul · Verde) [pedido aaaa]")).toBe("Qual cor? [pedido aaaa]");
  expect(ver("Qual cor? (Azul (hoje?) · Verde)\n\n  [pedido aaaa]")).toBe("Qual cor? [pedido aaaa]");
  for (const frase of ["Já respondi o", "(sim) Já respondi (a · b)", "(Já respondi o outro)"])
    expect(ver(`Publico agora? ${frase} [pedido aaaa]`), frase).toBe("Publico agora?");
  // As sem marca vão juntas, no fim.
  expect(ver("Sigo?\n\n  Qual cor? [pedido aaaa]\n\n  E agora?")).toBe("Qual cor? [pedido aaaa]\nSigo? (+1 pergunta)");
});

test("lastQuestion aceita acento no fim da pergunta e no fim da vez", () => {
  for (const q of ["Publico já?", "Quem faz é você?", "Está lá?", "Uso a opção **A ou à**?", "Começo pela fase 2?"])
    expect(lastQuestion(`● Pronto. ${q}\n✻ Cooked for 3s`), q).toBe(q);
  expect(lastQuestion("● Publico agora?\n✻ Sautéed for 1m 2s")).toBe("Publico agora?");
});
