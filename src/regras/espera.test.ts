import { afterEach, describe, expect, test } from "vitest";
import { pendente, terminal } from "../../tests/exemplos";
import type { Pendente, Terminal } from "../tipos";
import { esperando, mensagemDe, mesmoMotivo, nomeDaEscolha, pedidoDe, perguntasDosPedidos, separarPergunta, type UltimaEscolha } from "./espera";
import { rememberAgents } from "./painel";

afterEach(() => rememberAgents({}));

const front = (t: Partial<Terminal> = {}) => terminal({ address: "t2", name: "login-front-claude", turn: 3, ...t });
const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", ...t });

const CONFIA = "Do you trust this folder?\n❯ 1. Yes, proceed\n  2. No, exit";

interface Extra {
  pendentes?: Pendente[];
  travados?: string[];
  telas?: Record<string, string>;
  perguntas?: Record<string, string>;
  depois?: Record<string, number>;
  projetos?: string[];
}
const ver = (all: Terminal[], e: Extra = {}) => esperando(all, e.pendentes ?? [], new Set(e.travados), new Map(Object.entries(e.telas ?? {})),
  new Map(Object.entries(e.perguntas ?? {})), e.depois ?? {}, e.projetos);

test("pergunta com opções", () => {
  const t = front({ status: "blocked", status_ms: 9000, status_msg: "answer: Posso publicar? (Sim · Não)" });
  expect(ver([t])).toEqual([{
    chave: "t2", vez: expect.any(Number), tipo: "pergunta", terminal: t, titulo: "Front, login", papel: "Front", tarefa: "login", time: "loja",
    motivo: "Posso publicar?", opcoes: ["Sim", "Não"], codigos: [], perguntas: [{ texto: "Posso publicar?", codigos: [] }],
  }]);
});

test("um · dentro de um parêntese não abre outra opção", () => {
  const opcoes = (lista: string) => ver([front({ status: "blocked", status_msg: `answer: Qual? (${lista})` })])[0].opcoes;
  expect(opcoes("Pix · Boleto · Outro")).toEqual(["Pix", "Boleto", "Outro"]);
  expect(opcoes("Pix (hoje · amanhã) · Boleto (Recommended) · Outro")).toEqual(["Pix (hoje · amanhã)", "Boleto (Recommended)", "Outro"]);
  expect(opcoes("A (x · (y)) · B")).toEqual(["A (x · (y))", "B"]);
});

test("a marca de um pedido sai da tela, e o que vai para o núcleo continua com ela", () => {
  const status_msg = "answer: Qual cor? [pedido r8d3] (Azul · Verde)";
  const [item] = ver([cto({ status: "blocked", status_kind: "question", status_msg, status_ms: 9000 })]);
  expect(item).toMatchObject({ tipo: "pergunta", motivo: "Qual cor?", opcoes: ["Azul", "Verde"], codigos: ["r8d3"] });
  expect(pedidoDe(item)).toEqual({ status_ms: 9000, turn: 1, status_msg });
  expect(mensagemDe(item.terminal!)).toBe("Qual cor? (Azul · Verde)");
});

test("uma pergunta comprida não é cortada no meio da marca", () => {
  const motivo = "p".repeat(255);
  expect(ver([cto({ status: "blocked", status_msg: `answer: ${motivo} [pedido r8d3-2]` })])).toMatchObject([{ motivo, codigos: ["r8d3"] }]);
});

test("a marca numa opção fica: o núcleo confere o texto da opção", () => {
  expect(ver([cto({ status: "blocked", status_msg: "answer: Qual? (Azul · Verde [pedido r8d3])" })])[0].opcoes).toEqual(["Azul", "Verde [pedido r8d3]"]);
});

test("com a marca depois das opções não há botões, e as opções continuam à vista", () => {
  expect(ver([cto({ status: "blocked", status_msg: "answer: Qual cor? (Azul · Verde) [pedido r8d3]" })]))
    .toMatchObject([{ motivo: "Qual cor? (Azul · Verde)", opcoes: [], codigos: ["r8d3"] }]);
});

describe("perguntasDosPedidos: cada pedido com a pergunta dele", () => {
  const de = (all: Terminal[], perguntas: Record<string, string> = {}) => [...perguntasDosPedidos(ver(all, { perguntas }))];

  test("as soltas no texto de um líder", () => {
    const all = [cto({ status: "done" })];
    const t1 = "Qual cor? [pedido aaaa]\nPublico agora? [pedido bbbb]\nQual letra? [pedido aaaa]\nSigo?";
    expect(de(all, { t1 })).toEqual([["aaaa", "Qual cor? Qual letra?"], ["bbbb", "Publico agora?"]]);
    expect(ver(all, { perguntas: { t1 } })).toMatchObject([{ motivo: "Qual cor? Publico agora? Qual letra? Sigo?", codigos: ["aaaa", "bbbb"] }]);
  });

  test("numa caixa de perguntas com mais de um código, nenhum cartão mostra o texto do outro", () => {
    const caixa = (status_msg: string) => de([cto({ status: "blocked", status_kind: "question", status_msg })]);
    expect(caixa("answer: Qual cor? [pedido aaaa] Publico agora? [pedido bbbb]"))
      .toEqual(["aaaa", "bbbb"].map((c) => [c, "O líder tem perguntas no terminal."]));
    expect(caixa("answer: Qual cor? [pedido aaaa] (Azul · Verde)")).toEqual([["aaaa", "Qual cor?"]]);
  });
});

test("numa permissão, o texto aparece inteiro e não aponta pedido", () => {
  const status_msg = "Bash: echo [pedido r8d3]";
  expect(ver([cto({ status: "blocked", status_kind: "permission", status_msg })])).toMatchObject([{ motivo: status_msg, codigos: [] }]);
});

test("opções compridas não são cortadas: o número delas é a resposta", () => {
  const opcoes = ["a", "b", "c"].map((x) => x.repeat(90));
  const t = front({ status: "blocked", status_msg: `answer: Qual? (${opcoes.join(" · ")})` });
  expect(ver([t])[0].opcoes).toEqual(opcoes);
});

test("status_kind decide o tipo; sem ele, vale o texto", () => {
  const tipo = (status_kind: string | null, status_msg: string | null) => ver([front({ status: "blocked", status_kind, status_msg })])[0].tipo;
  expect(tipo("question", "Qual cor?")).toBe("pergunta");
  expect(tipo("permission", "answer: Pode? (Sim · Não)")).toBe("permissao");
  expect(tipo("auth", "answer: Entrar?")).toBe("permissao");
  expect(tipo(null, "answer: Pode?")).toBe("pergunta");
  expect(tipo(null, "Bash: npm test")).toBe("permissao");
  expect(tipo(null, null)).toBe("permissao");
});

test("erro", () => {
  expect(ver([front({ status: "error", status_msg: "sem rede" })])).toMatchObject([{ tipo: "erro", motivo: "sem rede" }]);
  expect(ver([front({ status: "error" })])).toMatchObject([{ tipo: "erro", motivo: "Parou com um erro. Abra o terminal para ver." }]);
});

test("o motivo cabe em uma linha", () => {
  expect(ver([front({ status: "blocked", status_msg: "answer: Posso\n  publicar?" })])[0].motivo).toBe("Posso publicar?");
});

test("sem o texto do agente, o motivo diz o que houve e o que fazer", () => {
  const motivo = (status_kind: string | null) => ver([front({ status: "blocked", status_msg: null, status_kind })])[0].motivo;
  expect(motivo("permission")).toBe("Pede uma permissão. Responda no terminal.");
  expect(motivo("question")).toBe("Fez uma pergunta. Responda no terminal.");
  expect([motivo(null), motivo("auth")]).toEqual(Array(2).fill("Parou e espera você. Abra o terminal para ver."));
});

test("só o answer: sai do motivo: o resto diz o que o agente quer fazer", () => {
  const motivo = (status_msg: string) => ver([front({ status: "blocked", status_msg })])[0].motivo;
  expect(motivo("Bash: npm publish")).toBe("Bash: npm publish");
  expect(motivo("answer: Bash: posso publicar?")).toBe("Bash: posso publicar?");
});

test("papel travado antes de começar é permissão", () => {
  expect(ver([front()])).toEqual([]);
  expect(ver([front()], { travados: ["t2"] })).toMatchObject([{ tipo: "permissao", motivo: expect.stringMatching(/^Parou num aviso antes de começar/) }]);
});

test("líder travado só espera a pessoa com um diálogo na tela: sem ele, o agente é que ainda não chegou", () => {
  const novo = cto({ status: null, turn: 0 }), travados = ["t1"];
  for (const telas of [undefined, { t1: "PS C:\\projetos\\loja>" }]) expect(ver([novo], { travados, telas })).toEqual([]);
  expect(ver([novo], { travados, telas: { t1: CONFIA } })).toMatchObject([{ chave: "t1", tipo: "permissao", motivo: expect.stringMatching(/^Parou num aviso antes de começar/) }]);
});

test("agente paralelo parado num diálogo é permissão", () => {
  const lado = terminal({ address: "t3", name: "ajudante", parent: "t1" });
  expect(ver([cto(), lado], { telas: { t3: CONFIA } }))
    .toMatchObject([{ chave: "t3", tipo: "permissao", titulo: "ajudante", time: "loja (CTO)", motivo: expect.stringMatching(/^Parou num aviso na tela/) }]);
  expect(ver([cto(), lado], { telas: { t3: "C:\\projetos>" } })).toEqual([]);
  expect(ver([cto(), { ...lado, status: "working" }], { telas: { t3: CONFIA } })).toEqual([]);
});

test("pergunta no texto só vale para um líder que parou", () => {
  const perguntas = { t1: "Publico agora? (+1 pergunta)", t2: "Continuo?" };
  expect(ver([cto({ status: "done" }), front({ status: "done" })], { perguntas }))
    .toMatchObject([{ chave: "t1", tipo: "pergunta", titulo: "CTO, cto-loja", time: "loja (CTO)", motivo: "Publico agora? (+1 pergunta)", opcoes: [], codigos: [] }]);
  expect(ver([cto({ status: "done" })], { perguntas: { t1: "Publico agora? [pedido r8d3]" } })).toMatchObject([{ motivo: "Publico agora?", codigos: ["r8d3"] }]);
  expect(ver([cto({ status: "working" })], { perguntas })).toEqual([]);
});

test("tarefa segurada só aparece sem escolha", () => {
  const p = pendente();
  expect(ver([], { pendentes: [p] })).toEqual([{
    chave: "modelo:login-front", vez: 500, tipo: "modelo", pendente: p, titulo: "Front, login", papel: "Front", tarefa: "login", time: "",
    motivo: "Claude está em 80% do limite de 5 horas. A tarefa espera você escolher.", opcoes: [], codigos: [], perguntas: [],
  }]);
  for (const escolha of ["esperar", "continuar", "proximo", "usar:qwen-dev"])
    expect(ver([], { pendentes: [pendente({ escolha })] }), escolha).toEqual([]);
  expect(ver([], { pendentes: [pendente({ tipo: "sem-modelo", modelo: undefined, motivo: "Claude pulado por você" })] })[0].motivo)
    .toBe("Nenhum modelo sobrou para esta tarefa (Claude pulado por você). Ela fica parada até você continuar.");
});

test("Responder depois esconde até a vez mudar", () => {
  const t = front({ status: "blocked", status_ms: 9000, status_msg: "answer: Pode?" });
  const depois = { t2: ver([t])[0].vez!, "modelo:login-front": 500 };
  expect(ver([t], { depois, pendentes: [pendente()] })).toEqual([]);
  expect(ver([{ ...t, status_ms: 9500 }], { depois, pendentes: [pendente({ em: 501 })] }).map((i) => i.chave)).toEqual(["t2", "modelo:login-front"]);
});

test("Responder depois não esconde outro pedido da mesma vez", () => {
  const t = front({ status: "blocked", status_msg: "answer: Pode?", status_ms: 9000 });
  const [item] = ver([t]);
  const depois = { [item.chave]: item.vez! };
  expect(ver([{ ...t }], { depois })).toEqual([]);
  expect(ver([{ ...t, status_ms: 9500 }], { depois })).toMatchObject([{ chave: item.chave }]);
});

test("Responder depois não esconde outro texto no mesmo status_ms", () => {
  const vez = (status_msg: string | null, status_ms: number | null = 1_766_400_000_000) =>
    ver([front({ status: "blocked", status_msg, status_ms })], { telas: { t2: CONFIA } })[0].vez!;
  const vezes = ["answer: Publico já?", "answer: Publico Já?", "answer: Publico já? ", null].map((m) => vez(m));
  expect(new Set(vezes).size).toBe(4);
  expect(vez("answer: Publico já?")).toBe(vezes[0]);
  // O Rust guarda como u64, e o JSON só leva inteiro seguro.
  for (const v of [...vezes, vez("ç".repeat(5000)), vez("", null)]) expect(Number.isSafeInteger(v) && v >= 0, `${v}`).toBe(true);
});

test("o número de quem tem status_ms não mudou: os já guardados valem", () => {
  const t = front({ status: "blocked", status_ms: 9000, status_msg: "a" });
  expect(ver([t], { telas: { t2: CONFIA } })[0].vez).toBe(ver([t])[0].vez);
  expect(ver([t])[0].vez).toBe([..."9000 a"].reduce((n, c) => (n * 65599 + c.codePointAt(0)!) % 68719476731, 0));
});

describe("num diálogo que só a tela mostra, ou sem status_ms, é o texto dela que diz se o pedido é outro", () => {
  const lado = terminal({ address: "t3", name: "ajudante", parent: "t1" });
  const casos: [string, Terminal[], string, Extra][] = [
    ["paralelo", [cto({ status: "working" }), lado], "t3", {}],
    ["paralelo que terminou", [cto({ status: "working" }), { ...lado, status: "done", status_ms: 9000 }], "t3", {}],
    ["paralelo ocioso", [cto({ status: "working" }), { ...lado, status: "idle", status_ms: 9000 }], "t3", {}],
    ["líder travado", [cto({ turn: 0 })], "t1", { travados: ["t1"] }],
    ["papel travado", [front({ turn: 0 })], "t2", { travados: ["t2"] }],
    ["aviso que veio num registro filho", [front({ status: "blocked", status_kind: "permission" })], "t2", {}],
  ];
  test.each(casos)("%s", (_, all, quem, extra) => {
    const com = (tela: string, depois = {}) => ver(all, { ...extra, telas: { [quem]: tela }, depois });
    const depois = { [quem]: com(CONFIA)[0].vez! };
    expect(com(CONFIA, depois)).toEqual([]);
    // A marca em outra opção, ou a tela em outra largura, é o mesmo diálogo.
    expect(com("Do you trust this folder?\n\n    1. Yes, proceed\n  ❯ 2. No,  exit\n\n", depois)).toEqual([]);
    expect(com("Do you trust this folder?\n  1. Yes, proceed\n> 2. No, exit", depois)).toEqual([]);
    expect(com("Overwrite config.json? (y/n)", depois)).toMatchObject([{ chave: quem }]);
    // Só o fim da tela conta, como no `onDialog`.
    expect(com(`linha velha\n${"-\n".repeat(5)}${CONFIA}`, depois)).toHaveLength(1);
    expect(com(`outra\n${"-\n".repeat(5)}${CONFIA}`, { [quem]: com(`velha\n${"-\n".repeat(5)}${CONFIA}`)[0].vez! })).toEqual([]);
  });

  test.each(["❯", "›", ">"])("a marca %s em outra opção não muda o número", (marca) => {
    const vez = (tela: string) => ver([front({ turn: 0 })], { travados: ["t2"], telas: { t2: tela } })[0].vez;
    const na = (a: string, b: string) => vez(`Allow command?\n\n${a} 1. Yes, proceed\n${b} 2. No\n\n  Press enter to confirm or esc to cancel`);
    expect(na(marca, " ")).toBe(na(" ", marca));
  });

  test("um > no meio da linha não é a marca", () => {
    const vez = (tela: string) => ver([front({ turn: 0 })], { travados: ["t2"], telas: { t2: tela } })[0].vez;
    expect(vez("Apagar > 30 dias? (y/n)")).not.toBe(vez("Apagar 30 dias? (y/n)"));
  });

  test("sem a tela lida ele aparece sempre, e ainda não tem número", () => {
    const antigo = [..."0 null"].reduce((n, c) => (n * 65599 + c.codePointAt(0)!) % 68719476731, 0);
    for (const depois of [undefined, { t2: antigo }]) {
      expect(ver([front({ turn: 0 })], { travados: ["t2"], depois })).toMatchObject([{ chave: "t2", vez: null }]);
    }
  });

  test("numa pergunta no texto, vale a própria pergunta", () => {
    const l = cto({ status: "done" });
    const depois = { t1: ver([l], { perguntas: { t1: "Publico?" } })[0].vez! };
    expect(ver([l], { perguntas: { t1: "Publico?" }, depois })).toEqual([]);
    expect(ver([l], { perguntas: { t1: "E agora?" }, depois })).toHaveLength(1);
  });
});

test("terminal comum ou que já terminou não aparece", () => {
  expect(ver([terminal({ name: "servidor", status: "blocked" })])).toEqual([]);
  expect(ver([front({ status: "blocked", state: "finished" })])).toEqual([]);
});

test("papel de um agente registrado aparece", () => {
  const t = front({ name: "login-front-codex", status: "blocked" });
  rememberAgents({ codex: "GPT" });
  expect(ver([t])).toMatchObject([{ titulo: "Front, login" }]);
});

test("o time de um papel é o do líder que o abriu, mesmo num worktree", () => {
  const lider = cto({ labels: { "herdr.project": "C:\\projetos\\Padaria Ção" } });
  const papel = front({ status: "blocked", parent: "t1", cwd: "C:/worktrees/wt-login" });
  expect(ver([lider, papel])[0].time).toBe("Padaria Ção (CTO)");
  expect(ver([papel])[0].time).toBe("wt-login");
});

test("o time de um item é o mesmo dos Times", () => {
  const cmo = cto({ name: "cmo-loja", template: "cmo", cwd: "C:/projetos/loja/marketing" });
  const papel = front({ status: "blocked", cwd: "C:/projetos/loja" });
  // O líder de uma frente não é o do projeto inteiro.
  expect(ver([cmo, papel])[0].time).toBe("loja");
  expect(ver([cmo, cto({ address: "t9" }), papel])[0].time).toBe("loja (CTO)");
  // Uma frente leva o nome do projeto junto.
  expect(ver([{ ...cmo, status: "blocked" }])[0].time).toBe("loja/marketing (CMO)");
  const site = cto({ status: "blocked", cwd: "C:/projetos/loja/site" });
  expect(ver([site])[0].time).toBe("site (CTO)");
  expect(ver([site, cto({ address: "t9" })])[0].time).toBe("loja/site (CTO)");
  expect(ver([site], { projetos: ["C:\\projetos\\Loja"] })[0].time).toBe("loja/site (CTO)");
});

test("um rótulo de projeto vazio conta como nenhum", () => {
  const labels = { "herdr.project": "" };
  expect(ver([cto({ status: "blocked", labels })])[0].time).toBe("loja (CTO)");
  expect(ver([cto({ labels }), front({ status: "blocked", labels })])[0].time).toBe("loja (CTO)");
});

test("separarPergunta", () => {
  expect(separarPergunta("answer: Qual? (A (Recommended) · B)")).toEqual({ question: "Qual?", options: "A (Recommended) · B" });
  expect(separarPergunta("Pode (hoje)")).toEqual({ question: "Pode (hoje)" });
  expect(separarPergunta("answer: ")).toEqual({});
  const { question, options } = separarPergunta(`${"p".repeat(300)} (${"a · ".repeat(60)}b)`);
  expect([question?.length, options?.length]).toEqual([260, 160]);
  expect(question?.endsWith("…")).toBe(true);
});

describe("as que esperam pelo mesmo motivo da que acabou de ter uma escolha", () => {
  const escolha = (u: Partial<UltimaEscolha> = {}): UltimaEscolha => ({ terminal: "login-front", modelo: "claude", escolha: "continuar", rotulo: "Continuar no Claude", quando: 1000, ...u });
  const iguais = (u: UltimaEscolha | null, ...pendentes: Pendente[]) => mesmoMotivo(u, ver([], { pendentes })).map((i) => i.pendente!.terminal);
  const semModelo = (terminal: string, p: Partial<Pendente> = {}) => pendente({ terminal, tipo: "sem-modelo", modelo: undefined, ...p });

  test("sem uma escolha, nenhuma", () => {
    expect(iguais(null, pendente({ terminal: "pix-qa" }))).toEqual([]);
  });

  test("o mesmo modelo, noutro terminal", () => {
    expect(iguais(escolha(), pendente({ em: 600 }), pendente({ terminal: "pix-qa" }), pendente({ terminal: "vitrine-back", modelo: "codex" }))).toEqual(["pix-qa"]);
  });

  test("uma que ficou sem modelo só vale com as outras sem modelo, mesmo que digam qual era", () => {
    const todas = [semModelo("pix-qa"), semModelo("vitrine-back", { modelo: "claude" }), pendente({ terminal: "vitrine-front" })];
    expect(iguais(escolha({ tipo: "sem-modelo", modelo: undefined, escolha: "usar:codex-dev" }), ...todas)).toEqual(["pix-qa", "vitrine-back"]);
    expect(iguais(escolha({ escolha: "usar:codex-dev" }), ...todas)).toEqual(["vitrine-front"]);
  });

  test("uma que já tem escolha não entra", () => {
    const [item] = ver([], { pendentes: [pendente({ terminal: "pix-qa" })] });
    expect(mesmoMotivo(escolha(), [item, { ...item, pendente: { ...item.pendente!, escolha: "esperar" } }])).toEqual([item]);
  });

  test("quem não é uma escolha de modelo não entra", () => {
    expect(mesmoMotivo(escolha({ modelo: undefined }), ver([front({ status: "blocked", status_msg: "answer: Pode?" })]))).toEqual([]);
  });

  test("um pedido feito depois da escolha não entra", () => {
    expect(iguais(escolha({ quando: 700 }), pendente({ terminal: "pix-qa", em: 700 }), pendente({ terminal: "vitrine-back", em: 701 }))).toEqual(["pix-qa"]);
  });

  test("trocar para o próximo só vale nas que têm um", () => {
    const todas = [pendente({ terminal: "pix-qa", proximo: "qwen" }), pendente({ terminal: "vitrine-back" })];
    expect(iguais(escolha({ escolha: "proximo" }), ...todas)).toEqual(["pix-qa"]);
    expect(iguais(escolha({ escolha: "esperar" }), ...todas)).toEqual(["pix-qa", "vitrine-back"]);
  });
});

test("o nome de uma escolha é o do botão dela, com o modelo e a hora de cada tarefa", () => {
  const agora = new Date(2026, 11, 22, 10).getTime() / 1000;
  const nome = (e: string, p: Partial<Pendente> = {}) => nomeDaEscolha(pendente(p), e, [{ nome: "qwen", rotulo: "Qwen da loja" }], agora);
  expect(nome("continuar")).toBe("Continuar no Claude");
  expect(nome("continuar", { modelo: undefined })).toBe("Continuar");
  expect(nome("proximo", { proximo: "qwen" })).toBe("Trocar para Qwen da loja");
  expect(nome("esperar", { volta: agora + 3600 })).toBe("Esperar até 11:00");
  expect(nome("esperar", { volta: agora - 1 })).toBe("Esperar o limite");
});
