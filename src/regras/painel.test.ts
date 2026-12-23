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

test("lastQuestion aceita acento no fim da pergunta e no fim da vez", () => {
  for (const q of ["Publico já?", "Quem faz é você?", "Está lá?", "Uso a opção **A ou à**?", "Começo pela fase 2?"])
    expect(lastQuestion(`● Pronto. ${q}\n✻ Cooked for 3s`), q).toBe(q);
  expect(lastQuestion("● Publico agora?\n✻ Sautéed for 1m 2s")).toBe("Publico agora?");
});
