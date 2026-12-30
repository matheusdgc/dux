import { describe, expect, test } from "vitest";
import { entregou, papel, run, terminal } from "../../tests/exemplos";
import type { Run, Terminal } from "../tipos";
import type { ContextoTarefa } from "./tarefas";
import { donoDaSegurada, lideresComNome, resumo, times } from "./times";

const AGORA = 100_000, DESDE = 50_000;
const ctx = (c: Partial<ContextoTarefa> = {}): ContextoTarefa => ({ esperando: new Set(), pendentes: [], agora: AGORA, ...c });
const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working", ...t });
const doCto = { cto: { address: "t1", name: "cto-loja" } };
const pronta = (nome: string, r: Partial<Run> = {}) => run({ run: nome, grupo: nome, mtime: AGORA - 500, roles: [entregou("back")], ...doCto, ...r });
const falhou = (nome: string, r: Partial<Run> = {}) => pronta(nome, { roles: [entregou("qa", { verdict: "REPROVADO" })], ...r });
const ver = (runs: Run[], all: Terminal[], c = ctx()) =>
  times(runs, all, DESDE, c).map((t) => [t.nome, t.lider?.address ?? null, ...t.cartoes.map((k) => k.runs[0].run)]);

describe("times", () => {
  test("um grupo por líder, projeto e frente", () => {
    const cmo = cto({ address: "t2", name: "cmo-loja", template: "cmo" });
    const financas = cto({ address: "t3", name: "lider-loja", template: "lider", labels: { "herdr.frente": "Finanças" } });
    const padaria = cto({ address: "t4", name: "cto-padaria", cwd: "C:\\projetos\\Padaria Ção" });
    const runs = [
      pronta("login"),
      pronta("campanha", { cto: { address: "t2" } }),
      pronta("caixa", { cto: { address: "t3" } }),
      pronta("forno", { project: "C:/projetos/padaria ção/", cto: { address: "t4" } }),
    ];
    expect(ver(runs, [cto(), cmo, financas, padaria])).toEqual([
      ["loja (CTO)", "t1", "login"],
      ["loja (CMO)", "t2", "campanha"],
      ["loja (Finanças)", "t3", "caixa"],
      ["padaria ção (CTO)", "t4", "forno"],
    ]);
  });

  test("um líder vivo sem tarefa aparece, também se todas já foram vistas", () => {
    expect(ver([], [cto()])).toEqual([["loja (CTO)", "t1"]]);
    expect(ver([pronta("login", { mtime: DESDE })], [cto({ cwd: "C:/projetos/loja/src" })])).toEqual([["loja (CTO)", "t1"]]);
    // Sem o líder também: o que já foi visto não some calado.
    expect(ver([pronta("login", { mtime: DESDE })], [])).toEqual([["loja (CTO)", null]]);
    expect(ver([], [cto({ state: "finished" }), terminal({ address: "t9", name: "servidor" })])).toEqual([]);
  });

  test("com o líder fechado, a tarefa fica no time do projeto", () => {
    const marcas = (runs: Run[], all: Terminal[]) => times(runs, all, DESDE, ctx()).flatMap((t) => t.cartoes.map((c) => c.liderFechado));
    expect(ver([pronta("login")], [])).toEqual([["loja (CTO)", null, "login"]]);
    // Outro CTO do mesmo projeto: a tarefa fica no time dele, com a marca nela.
    const novo = cto({ address: "t7", name: "cto-loja-2" });
    expect(ver([pronta("login")], [novo])).toEqual([["loja (CTO)", "t7", "login"]]);
    expect(marcas([pronta("login")], [novo])).toEqual([true]);
    expect(marcas([pronta("login")], [cto()])).toEqual([false]);
    // O CMO do mesmo projeto não é o líder dela.
    const cmo = cto({ address: "t2", name: "cmo-loja", template: "cmo" });
    expect(ver([pronta("login")], [cmo])).toEqual([["loja (CTO)", null, "login"], ["loja (CMO)", "t2"]]);
  });

  test("depois de o núcleo reiniciar, o endereço do líder pode ser o de outro: o nome desfaz a dúvida", () => {
    const [login, forno] = [pronta("login"), pronta("forno", { project: "C:/projetos/padaria", cto: { address: "t2", name: "cmo-padaria" } })];
    const padaria = cto({ name: "cmo-padaria", template: "cmo", cwd: "C:/projetos/padaria" });
    expect(ver([login, forno], [cto({ address: "t2" }), padaria]).sort()).toEqual([["loja (CTO)", "t2", "login"], ["padaria (CMO)", "t1", "forno"]]);
    // Sem o dele, a tarefa fica no time fechado, e não com o tipo de quem ganhou o endereço.
    expect(ver([forno], [cto({ address: "t2" })]).sort()).toEqual([["loja (CTO)", "t2"], ["padaria (CMO)", null, "forno"]]);
    // Sem um dos nomes, só resta o endereço.
    expect(ver([login], [cto({ name: null, cwd: "D:/worktrees/x" })])).toEqual([["loja (CTO)", "t1", "login"]]);
  });

  test("um projeto tirado da lista some, e só volta com um líder aberto depois", () => {
    const forno = pronta("forno", { project: "C:/projetos/padaria" }), login = pronta("login", { project: "C:\\projetos\\Loja" });
    const nomes = (all: Terminal[], tirados: Record<string, number>) => times([login, forno], all, DESDE, ctx(), [], tirados).map((t) => t.nome);
    const tirados = { "c:/projetos/loja": 5000 };
    expect(nomes([], {})).toEqual(["Loja (CTO)", "padaria (CTO)"]);
    expect(nomes([], tirados)).toEqual(["padaria (CTO)"]);
    expect(nomes([cto({ address: "t7", created_ms: 5000 })], tirados)).toEqual(["padaria (CTO)"]);
    expect(nomes([cto({ address: "t7", created_ms: null })], tirados)).toEqual(["padaria (CTO)"]);
    expect(nomes([cto({ address: "t7", created_ms: 5001 })], tirados)).toEqual(["Loja (CTO)", "padaria (CTO)"]);
  });

  test("dá para tirar só um projeto sem nenhum líder vivo, nem de uma frente dele", () => {
    const tiraveis = (all: Terminal[]) => times([pronta("login"), pronta("forno", { project: "C:/projetos/loja-2", cto: { address: "t9", name: "cto-loja-2" } })], all, DESDE, ctx())
      .filter((t) => t.tiravel).map((t) => t.nome);
    expect(tiraveis([])).toEqual(["loja (CTO)", "loja-2 (CTO)"]);
    const cmo = (t: Partial<Terminal> = {}) => cto({ address: "t2", name: "cmo-loja", template: "cmo", ...t });
    for (const vivo of [cto(), cmo(), cmo({ cwd: "C:\\projetos\\loja\\marketing" })]) expect(tiraveis([vivo])).toEqual(["loja-2 (CTO)"]);
  });

  test("nem com uma tarefa por terminar, dele ou de uma frente dele", () => {
    const back = terminal({ address: "t3", name: "login-back-claude", status: "working" });
    const andando = (project: string) => run({ run: "login", grupo: "login", project, roles: [papel("back")] });
    const tiraveis = (all: Terminal[], ...outras: Run[]) => times([pronta("forno"), ...outras], all, DESDE, ctx()).filter((t) => t.tiravel).map((t) => t.projeto);
    expect(tiraveis([back], andando("C:/projetos/loja"))).toEqual([]);
    expect(tiraveis([back], andando("C:/projetos/loja/marketing"))).toEqual([]);
    expect(tiraveis([back], andando("C:/projetos/padaria"))).toEqual(["loja"]);
    // Parou sem entregar: ninguém mais trabalha nela.
    expect(tiraveis([], andando("C:/projetos/loja/marketing"))).toEqual(["loja", "loja/marketing"]);
  });

  test("o que está mais fundo que uma subpasta direta não prende o projeto", () => {
    const back = terminal({ address: "t3", name: "login-back-claude", status: "working" });
    const andando = run({ run: "login", grupo: "login", project: "C:/projetos/loja/site", roles: [papel("back")] });
    const tiraveis = (all: Terminal[], ...outras: Run[]) => times([pronta("forno", { project: "C:/projetos", cto: { address: "t9", name: "cto-projetos" } }), ...outras], all, DESDE, ctx()).filter((t) => t.tiravel).map((t) => t.pasta);
    expect(tiraveis([cto({ cwd: "C:/projetos/loja/site" })])).toEqual(["C:/projetos"]);
    expect(tiraveis([back], andando)).toEqual(["C:/projetos"]);
    expect(tiraveis([cto({ cwd: "C:/projetos/loja" })])).toEqual([]);
  });

  test("uma tarefa sem líder gravado fica com o time que o projeto tiver", () => {
    expect(ver([pronta("login", { cto: {} })], [cto()])).toEqual([["loja (CTO)", "t1", "login"]]);
    expect(ver([pronta("a", { cto: {} }), pronta("b")], [])).toEqual([["loja (CTO)", null, "a", "b"]]);
    expect(ver([pronta("a", { cto: {} })], [])).toEqual([["loja", null, "a"]]);
  });

  test("um líder gravado que não é um objeto conta como nenhum", () => {
    for (const gravado of [null, undefined, "cto-loja", 7, []]) {
      const sem = { cto: gravado } as unknown as Partial<Run>;
      expect(ver([pronta("a", sem)], [])).toEqual([["loja", null, "a"]]);
      expect(ver([pronta("a", sem), pronta("a2", { grupo: "a" })], [cto()])).toEqual([["loja (CTO)", "t1", "a"]]);
    }
  });

  test("a subpasta com time próprio não se mistura com o projeto", () => {
    const marketing = "C:/projetos/loja/marketing";
    const cmo = cto({ address: "t2", name: "cmo-loja", template: "cmo", cwd: marketing });
    const campanha = pronta("campanha", { project: marketing, folder: marketing, cto: { address: "t2", name: "cmo-loja" } });
    // O CMO vem antes na lista: `ctoOfProject` o daria à loja.
    expect(ver([pronta("login", { cto: {} }), campanha], [cmo, cto()])).toEqual([
      ["loja (CTO)", "t1", "login"],
      ["loja/marketing (CMO)", "t2", "campanha"],
    ]);
    // Mesmo quando nada mais diz que a loja é um projeto.
    expect(ver([], [cmo])).toEqual([["loja/marketing (CMO)", "t2"]]);
    const estoque = pronta("caixas", { project: "C:/projetos/loja/estoque", cto: {} });
    expect(ver([estoque], [cto()]).map(([nome]) => nome)).toEqual(["loja/estoque", "loja (CTO)"]);
  });

  test("a worktree fica no time do projeto", () => {
    expect(ver([pronta("login", { folder: "C:/worktrees/loja-1" })], [cto()])).toEqual([["loja (CTO)", "t1", "login"]]);
  });

  test("quem espera a pessoa vem primeiro, entre os times e dentro de cada um", () => {
    const parada = pronta("parada", { cto: { address: "t4" }, project: "C:/projetos/padaria", mtime: AGORA - 5000, roles: [papel("front")] });
    const front = terminal({ address: "t5", name: "parada-front-claude", status: "blocked" });
    const padaria = cto({ address: "t4", name: "cto-padaria", cwd: "C:/projetos/padaria" });
    const runs = [pronta("nova", { mtime: AGORA - 10 }), falhou("velha", { mtime: 10 }), parada, pronta("outra", { ...parada, run: "outra", grupo: "outra", mtime: AGORA, roles: [entregou("back")] })];
    expect(ver(runs, [cto(), padaria, front])).toEqual([
      ["padaria (CTO)", "t4", "parada", "outra"],
      ["loja (CTO)", "t1", "velha", "nova"],
    ]);
    expect(ver(runs, [cto(), { ...padaria, status: "idle" }], ctx({ esperando: new Set(["t1"]) }))[0][0]).toBe("loja (CTO)");
  });
});

describe("o que é novo sobe", () => {
  const back = (nome: string, status: string) => terminal({ address: nome, name: `${nome}-back-claude`, status });
  /** Entregue por Back há tantos segundos. */
  const ha = (nome: string, s: number, r: Partial<Run> = {}) => pronta(nome, { mtime: AGORA - s, roles: [entregou("back", { report_em: AGORA - s })], ...r });

  test("no time: quem espera, depois o retorno mais novo, depois a ordem de sempre", () => {
    const runs = [
      falhou("falhou"),
      pronta("roda", { mtime: AGORA - 1, roles: [papel("back")] }),
      ha("antigo", 40_000), ha("recente", 60),
      pronta("espera", { mtime: 10, roles: [papel("back")] }),
      // Falhou, mas com um retorno novo: sobe com ele, e não com o estado.
      falhou("reprovou", { roles: [entregou("qa", { verdict: "REPROVADO", report_em: AGORA - 900 })] }),
    ];
    expect(ver(runs, [cto(), back("roda", "working"), back("espera", "blocked")])[0].slice(2)).toEqual(["espera", "recente", "reprovou", "antigo", "falhou", "roda"]);
  });

  test("5 times de 6 tarefas: quem espera a pessoa, depois o retorno mais novo de cada um", () => {
    const nomes = ["a", "b", "c", "d", "e"];
    const lideres = nomes.map((n) => cto({ address: `cto-${n}`, name: `cto-${n}`, cwd: `C:/projetos/${n}` }));
    const minutos: Record<string, number> = { a: 50, b: 9, c: 30, d: 2, e: 70 };
    const runs = nomes.flatMap((n) => Array.from({ length: 6 }, (_, i) => ha(`${n}${i}`, i === 4 ? minutos[n] * 60 : 20_000 + i, {
      project: `C:/projetos/${n}`, folder: `C:/projetos/${n}`, dir: `C:/projetos/${n}/.herdr/runs/${n}${i}`, cto: { address: `cto-${n}` },
      // Uma tarefa que só anda, sem retorno, não leva o time para cima.
      ...(n === "e" && i === 5 && { mtime: AGORA, roles: [papel("back")] }),
    })));
    const lista = times(runs, [...lideres, back("e5", "working")], DESDE, ctx());
    expect(lista.map((t) => t.projeto)).toEqual(["d", "b", "c", "a", "e"]);
    expect(lista.map((t) => t.cartoes.length)).toEqual([6, 6, 6, 6, 6]);
    expect(lista.map((t) => t.cartoes[0].runs[0].run)).toEqual(["d4", "b4", "c4", "a4", "e4"]);
    expect(times(runs, [...lideres, back("e5", "blocked")], DESDE, ctx()).map((t) => t.projeto)).toEqual(["e", "d", "b", "c", "a"]);
  });

  test("o resumo começa pelos novos", () => {
    const de = (...runs: Run[]) => resumo(times(runs, [], DESDE, ctx())[0].cartoes);
    expect(de(ha("a", 60), falhou("b"))).toEqual(["1 novo", "1 falhou", "1 entregue"]);
    expect(de(ha("a", 60), pronta("b", { roles: [entregou("back", { report_em: AGORA - 5 }), entregou("front", { report_em: AGORA - 9 }), entregou("po", { report_em: 7 })] })))
      .toEqual(["3 novos", "2 entregues"]);
  });
});

test("o que já foi visto fica com o time dele, do mais novo ao mais velho", () => {
  const runs = [pronta("nova"), pronta("velha", { mtime: 10 }), pronta("vista", { mtime: DESDE }), pronta("forno", { mtime: 20, project: "C:/projetos/padaria", cto: { address: "t4", name: "cto-padaria" } })];
  const lista = times(runs, [cto()], DESDE, ctx());
  expect(lista.map((t) => [t.nome, t.cartoes.map((c) => c.runs[0].run), t.vistas.map((c) => c.runs[0].run)])).toEqual([
    ["loja (CTO)", ["nova"], ["vista", "velha"]],
    ["padaria (CTO)", [], ["forno"]],
  ]);
});

describe("o nome de um líder é o do time dele em Times", () => {
  const naWorktree = cto({ cwd: "C:/worktrees/loja-nova" });
  const nomes = (runs: Run[], all: Terminal[]) => lideresComNome(runs, all).map((l) => l.nome);
  const em = (projeto: string, nome = projeto, r: Partial<Run> = {}) => pronta(nome, { project: `C:/projetos/${projeto}`, ...r });
  test("numa worktree, o do projeto das tarefas; sem nenhuma, o da pasta dele", () => {
    expect(lideresComNome([pronta("login")], [naWorktree])).toEqual([{ terminal: naWorktree, nome: "loja (CTO)" }]);
    expect(nomes([], [naWorktree])).toEqual(["loja-nova (CTO)"]);
    expect(nomes([pronta("login", { archived: true })], [naWorktree])).toEqual(["loja-nova (CTO)"]);
  });
  test("com times em dois projetos, o da pasta dele; sem um, o primeiro em ordem alfabética, seja qual for o estado", () => {
    expect(nomes([em("jardim"), em("loja")], [cto()])).toEqual(["loja (CTO)"]);
    const velha = { mtime: 10 }, falha = { roles: [papel("front")] };
    for (const runs of [[em("padaria"), em("jardim", "j", velha)], [em("jardim", "j", velha), em("padaria", "p", falha)], [em("jardim", "j", falha), em("padaria")]]) {
      expect(nomes(runs, [naWorktree])).toEqual(["jardim (CTO)"]);
    }
  });
});

test("resumo: os estados na ordem, só os que há, no singular e no plural", () => {
  const de = (runs: Run[], all: Terminal[] = []) => resumo(times(runs, all, DESDE, ctx())[0].cartoes);
  expect(de([pronta("a"), falhou("b")])).toEqual(["1 falhou", "1 entregue"]);
  expect(de([pronta("a"), falhou("b"), pronta("c"), falhou("d")])).toEqual(["2 falharam", "2 entregues"]);
  const papeis = (nome: string, role: string, status: string) => terminal({ address: nome, name: `${nome}-${role}-claude`, status });
  const refaz = pronta("e", { roles: [papel("back", { rounds: 1 }), entregou("qa", { verdict: "REPROVADO", verdict_old: true })], refazendo: { quem: ["back"], por: ["qa"] } });
  const runs = [refaz, pronta("f", { roles: [papel("front")] }), pronta("g", { roles: [papel("qa")] }), pronta("h", { roles: [papel("back")] })];
  const all = [papeis("e", "back", "working"), papeis("f", "front", "blocked"), papeis("g", "qa", "working"), papeis("h", "back", "working")];
  expect(de(runs, all)).toEqual(["1 esperando você", "1 refazendo", "1 em revisão", "1 rodando"]);
});

test("o time de uma tarefa segurada só com a lista inteira: numa cortada, outra com o mesmo nome pode estar de fora", () => {
  const muitas = (n: number, r: Partial<Run> = {}) => Array.from({ length: n }, (_, i) => run({ run: `outra${i}`, ...r }));
  const dono = (outras: Run[]) => donoDaSegurada("login-front", [run({ objetivo: "Arrumar o login", roles: [papel("front")] }), ...outras], [], ctx());
  expect(dono(muitas(6))).toMatchObject({ tarefa: "Arrumar o login" });
  // As guardadas têm outro limite e não esperam ninguém.
  expect(dono([...muitas(6), ...muitas(3, { archived: true })])).toMatchObject({ tarefa: "Arrumar o login" });
  expect(dono(muitas(7))).toBeUndefined();
});

describe("dois projetos com o mesmo nome", () => {
  const [A, B] = ["C:/a/site", "C:\\b\\Site"];
  const doA = cto({ cwd: A }), doB = cto({ address: "t2", name: "cto-site-2", cwd: B });
  const deB = pronta("login", { project: B, folder: B, cto: { address: "t2", name: "cto-site-2" } });
  test("o time, o líder e a tarefa segurada dizem a pasta de cima, com ou sem o outro na lista", () => {
    expect(ver([deB], [doA, doB]).map(([nome]) => nome).sort()).toEqual(["Site, em b (CTO)", "site, em a (CTO)"]);
    expect(lideresComNome([deB], [doA, doB]).map((l) => l.nome)).toEqual(["site, em a (CTO)", "Site, em b (CTO)"]);
    // Com o de A tirado da lista, ou só conhecido.
    expect(times([deB], [], DESDE, ctx(), [], {}, [A]).map((t) => [t.nome, t.projeto, t.tipo])).toEqual([["Site, em b (CTO)", "Site, em b", "CTO"]]);
    const segurada = run({ run: "forno", project: B, folder: B, roles: [papel("back")], cto: { address: "t2", name: "cto-site-2" } });
    expect(donoDaSegurada("forno-back", [segurada], [], ctx(), [A])).toMatchObject({ time: "Site, em b (CTO)" });
  });
});
