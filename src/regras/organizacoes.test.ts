import { describe, expect, it } from "vitest";
import { pendente, run, terminal } from "../../tests/exemplos";
import type { Organizacoes, Terminal } from "../tipos";
import type { ItemEspera } from "./espera";
import { naTela, orgDaPasta, orgDoItem, pastaNaTela } from "./organizacoes";
import { MAXIMO_DE_TAREFAS } from "./times";

const orgs: Organizacoes = {
  lista: [{ id: "pessoal", nome: "Pessoal", cor: 0 }, { id: "a", nome: "Padaria", cor: 1 }, { id: "b", nome: "Jardim", cor: 2 }],
  projetos: { "c:/projetos/loja": "a", "c:/projetos/loja/site": "b", "c:/projetos/jardim": "b", "c:/projetos/sumida": "x" },
  na_tela: null,
};
const item = (i: Partial<ItemEspera>): ItemEspera =>
  ({ chave: "c", vez: 1, tipo: "pergunta", titulo: "", time: "", motivo: "", opcoes: [], codigos: [], perguntas: [], ...i });
const lider = (t: Partial<Terminal> = {}) => terminal({ address: "cto", template: "cto", ...t });
const front = (t: Partial<Terminal> = {}) => terminal({ address: "f", name: "login-front-claude", cwd: "D:/worktrees/x", ...t });
const de = (t: Terminal, all: Terminal[] = [t], runs = [] as ReturnType<typeof run>[]) => orgDoItem(item({ terminal: t }), runs, all, orgs);
const segurada = (nome: string, runs: ReturnType<typeof run>[]) => orgDoItem(item({ pendente: pendente({ terminal: nome }) }), runs, [], orgs);
const noJardim = { project: "C:/projetos/jardim", folder: "C:/projetos/jardim" };

describe("orgDaPasta", () => {
  it("vale a pasta registrada e o que está dentro dela", () => {
    expect(orgDaPasta("C:/projetos/loja", orgs)).toBe("a");
    expect(orgDaPasta("C:/projetos/loja/api", orgs)).toBe("a");
    expect(orgDaPasta("C:/projetos/loja2", orgs)).toBe("pessoal");
  });
  it("de duas registradas, vale a mais funda", () => expect(orgDaPasta("C:/projetos/loja/site/css", orgs)).toBe("b"));
  it("não liga para a barra invertida nem para a maiúscula", () => expect(orgDaPasta("C:\\Projetos\\Loja\\", orgs)).toBe("a"));
  it("sem registro, ou com uma organização que sumiu, é Pessoal", () => {
    expect(orgDaPasta("C:/outra", orgs)).toBe("pessoal");
    expect(orgDaPasta("C:/projetos/sumida", orgs)).toBe("pessoal");
  });
});

describe("orgDoItem", () => {
  it("o líder, pela pasta dele", () => {
    expect(de(lider())).toBe("a");
    expect(de(lider({ cwd: "C:/outra" }))).toBe("pessoal");
    expect(de(lider({ cwd: null }))).toBeNull();
  });
  it("o papel, pela pasta do líder que o abriu", () => {
    const t = front({ parent: "cto", labels: { "herdr.project": "C:/projetos/loja" } });
    expect(de(t, [lider({ cwd: "C:/projetos/jardim" }), t])).toBe("b");
  });
  it("sem líder vivo, pelo rótulo do projeto", () => {
    const t = front({ parent: "cto", labels: { "herdr.project": "C:/projetos/loja" } });
    expect(de(t, [lider({ cwd: "C:/projetos/jardim", state: "finished" }), t], [run(noJardim)])).toBe("a");
  });
  it("numa worktree fora do projeto, sem líder vivo, pelo projeto da tarefa de mesmo run", () => {
    expect(de(front(), undefined, [run(noJardim)])).toBe("b");
  });
  it("sem a tarefa, só vale a pasta onde roda se estiver numa registrada", () => {
    expect(de(front({ cwd: "C:/projetos/loja/api" }))).toBe("a");
    expect(de(front())).toBeNull();
  });
  it("a tarefa segurada, pelo run do nome", () => expect(segurada("login-front", [run()])).toBe("a"));
  it("de dois runs que cabem no nome, vale o mais longo", () => {
    expect(segurada("login-novo-front", [run(), run({ ...noJardim, run: "login-novo" })])).toBe("b");
  });
  it("um run de mesmo nome em duas organizações não dá para saber", () => {
    expect(segurada("login-front", [run(), run(noJardim)])).toBeNull();
    expect(de(front(), undefined, [run(), run(noJardim)])).toBeNull();
    expect(segurada("login-front", [run(), run()])).toBe("a");
  });
  it("a tarefa arquivada só decide sem uma aberta de mesmo run", () => {
    expect(segurada("login-front", [run(), run({ ...noJardim, archived: true })])).toBe("a");
    expect(de(front(), undefined, [run({ archived: true }), run(noJardim)])).toBe("b");
    expect(segurada("login-front", [run({ ...noJardim, archived: true })])).toBe("b");
  });
  it("um líder mais novo que o papel não foi quem o abriu", () => {
    const t = front({ parent: "cto", created_ms: 5, labels: { "herdr.project": "C:/projetos/loja" } });
    expect(de(t, [lider({ cwd: "C:/projetos/jardim", created_ms: 9 }), t])).toBe("a");
    expect(de(t, [lider({ cwd: "C:/projetos/jardim", created_ms: 5 }), t])).toBe("b");
  });
  it("o run vem antes do cwd", () => expect(de(front({ cwd: "C:/projetos/loja" }), undefined, [run(noJardim)])).toBe("b"));
  it("com a lista de tarefas cortada, o run não dá para saber", () => {
    const cheia = [run(), ...Array.from({ length: MAXIMO_DE_TAREFAS - 1 }, (_, i) => run({ run: `t${i}` }))];
    expect(segurada("login-front", cheia)).toBeNull();
    expect(de(front(), undefined, cheia)).toBeNull();
    expect(segurada("login-front", cheia.slice(0, -1))).toBe("a");
  });
  it("sem nada encontrado, é null", () => expect(segurada("outra-front", [run()])).toBeNull());
});

describe("o líder que comanda tarefas de outra pasta", () => {
  const doCto = { cto: { address: "cto", name: "cto-loja" } }, doJardim = { ...noJardim, ...doCto };
  const papel = (run: string) => front({ name: `${run}-front-claude`, parent: "cto", labels: { "herdr.project": "C:/projetos/loja" } });
  const comTarefas = (t: Terminal, runs: ReturnType<typeof run>[], l: Partial<Terminal> = {}) => de(t, [lider(l), t], runs);
  it.each([["numa worktree sem rótulo", { cwd: "D:/worktrees/x" }], ["com o rótulo de outro projeto", { labels: { "herdr.project": "C:/projetos/loja" } }]])("%s, é da organização delas, com os papéis dele", (_, l) => {
    expect(de(lider(l), undefined, [run(doJardim)])).toBe("b");
    expect(comTarefas(papel("login"), [run(doJardim)], l)).toBe("b");
    expect(comTarefas(papel("outra"), [run(doJardim)], l)).toBe("b");
  });
  it("a lista cortada não muda isso", () => {
    const cheia = Array.from({ length: MAXIMO_DE_TAREFAS }, (_, i) => run({ ...doJardim, run: `t${i}` }));
    expect([de(lider(), undefined, cheia), comTarefas(papel("t1"), cheia)]).toEqual(["b", "b"]);
  });
  it("com tarefas de duas, ele não dá para saber; o papel é da tarefa dele", () => {
    const runs = [run({ ...doCto, run: "caixa" }), run(doJardim)];
    expect(de(lider(), undefined, runs)).toBeNull();
    expect(["caixa", "login", "outra"].map((nome) => comTarefas(papel(nome), runs))).toEqual(["a", "b", null]);
  });
  it("a tarefa de mesmo nome de outro líder não conta", () => {
    const deOutro = run({ ...noJardim, cto: { address: "z9", name: "cto-jardim" } });
    expect(comTarefas(papel("login"), [run({ ...doCto, run: "caixa" }), deOutro])).toBe("a");
  });
  it("as guardadas não contam", () => expect(de(lider(), undefined, [run({ ...doJardim, archived: true })])).toBe("a"));
});

describe("naTela", () => {
  it("o que não se sabe de quem é aparece em qualquer escolha", () => {
    for (const na_tela of [null, "a", "pessoal"]) expect(naTela(null, { ...orgs, na_tela })).toBe(true);
  });
  it("com uma escolhida, só o dela", () => {
    expect(naTela("a", { ...orgs, na_tela: "a" })).toBe(true);
    expect(naTela("b", { ...orgs, na_tela: "a" })).toBe(false);
    expect(naTela("b", orgs)).toBe(true);
  });
});

it("pastaNaTela: a da organização da tela, qualquer uma em todas, e a que não se sabe sempre", () => {
  const ver = (na_tela: string | null) => ["C:/projetos/loja", "C:/outra", "", undefined].map((p) => pastaNaTela(p, { ...orgs, na_tela }));
  expect([ver("a"), ver("pessoal"), ver(null)]).toEqual([[true, false, true, true], [false, true, true, true], [true, true, true, true]]);
});
