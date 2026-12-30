import { describe, expect, test } from "vitest";
import { entregou, papel, pendente, run, terminal, usoDe } from "../../tests/exemplos";
import type { Pendente, Run, Terminal } from "../tipos";
import { esperando } from "./espera";
import { estadoDoTime, listaDeTimes, nomeDaLinha } from "./lista";
import { achaTime, arvore, tipoDoLider } from "./menu";
import { comSemLider, semLider } from "./projetos";
import { times } from "./times";
import type { SemAgente } from "./volta";

const AGORA = 100_000, DESDE = 50_000;
const cto = (projeto: string, t: Partial<Terminal> = {}) => terminal({ address: `cto-${projeto}`, name: `cto-${projeto}`, template: "cto", status: "idle", cwd: `C:/projetos/${projeto}`, ...t });
const tarefa = (projeto: string, nome: string, r: Partial<Run> = {}) => run({
  run: nome, grupo: nome, objetivo: nome, mtime: AGORA - 500, project: `C:/projetos/${projeto}`, folder: `C:/projetos/${projeto}`, dir: `C:/projetos/${projeto}/${nome}`,
  cto: { address: `cto-${projeto}`, name: `cto-${projeto}` }, ...r,
});
/** Uma entrega que a pessoa ainda não viu. */
const nova = (projeto: string, nome: string) => tarefa(projeto, nome, { roles: [entregou("back", { report_em: AGORA - 500 })] });

function montar({ runs = [], all = [], seguradas = [], busca = "", foco = false, semAgente, uso, comTime = [], depois = [] }: { /** O endereço de quem a pessoa deixou para depois. */ depois?: string[]; /** Os projetos com o time de um CTO montado. */ comTime?: string[]; runs?: Run[]; all?: Terminal[]; seguradas?: Pendente[]; busca?: string; foco?: boolean; semAgente?: Map<string, SemAgente>; uso?: unknown }) {
  const todos = esperando(all, seguradas, new Set(), new Map(), new Map(), {}), ficou = (i: (typeof todos)[number]) => depois.includes(i.terminal?.address ?? "");
  const ctx = { esperando: new Set(todos.flatMap((i) => i.terminal?.address ?? [])), adiados: new Set(depois), pendentes: seguradas, agora: AGORA, semAgente, uso };
  const equipes = comTime.map((p) => ({ pasta: `C:/projetos/${p}`, existe: true, time: "# Time", erro: null }));
  const pastas = equipes.map((e) => e.pasta), lista = comSemLider(times(runs, all, DESDE, ctx, [], {}, pastas), semLider(equipes, all, {}, pastas));
  const { grupos } = listaDeTimes(lista, todos.filter((i) => !ficou(i)), todos.filter(ficou), all), nos = arvore(grupos, todos.filter(ficou), all, ctx, { busca, foco });
  for (const { time, estado } of nos) expect(estado).toBe(estadoDoTime(grupos.find((g) => g.time === time)!, ctx));
  return nos;
}
const nomes = (nos: ReturnType<typeof montar>) => nos.map(({ time, estado, novos }) => [time.nome, estado, novos]);
const tarefas = (nos: ReturnType<typeof montar>) => nos.map(({ tarefas }) => tarefas.map(({ linha }) => nomeDaLinha(linha)));

const front = (projeto: string, nome: string, t: Partial<Terminal> = {}) =>
  terminal({ address: `front-${projeto}`, name: `${nome}-front-claude`, parent: `cto-${projeto}`, status: "working", cwd: `C:/projetos/${projeto}`, ...t });
const parou = { status: "blocked", status_kind: "question", status_msg: "Qual?\n1. Sim\n2. Não" };

describe("o estado de um time", () => {
  test("esperando você: uma tarefa ou o próprio líder", () => {
    expect(nomes(montar({ all: [cto("loja", parou)] }))).toEqual([["loja (CTO)", "esperando você", 0]]);
    expect(nomes(montar({ all: [cto("loja", { status: "working" }), front("loja", "login", parou)], runs: [tarefa("loja", "login", { roles: [papel("front")] })] })))
      .toEqual([["loja (CTO)", "esperando você", 0]]);
  });

  test("o pedido que ficou para depois não conta, e o time sai do Foco se nada mais acontece nele", () => {
    const runs = [tarefa("loja", "login", { roles: [papel("front")] })], doLider = [cto("loja", parou)], doPapel = [cto("loja"), front("loja", "login", parou)];
    expect(nomes(montar({ all: doLider, depois: ["cto-loja"] }))[0][1]).toBe("parado");
    expect(nomes(montar({ all: doPapel, runs, depois: ["front-loja"] }))[0][1]).toBe("parado");
    expect(nomes(montar({ all: [cto("loja", { status: "working" }), doPapel[1]], runs, depois: ["front-loja"] }))[0][1]).toBe("trabalhando");
    expect(nomes(montar({ all: doLider, depois: ["cto-loja"], foco: true }))).toEqual([]);
    // Outro pedido do mesmo time ainda espera.
    expect(nomes(montar({ all: [doLider[0], doPapel[1]], runs, depois: ["cto-loja"] }))[0][1]).toBe("esperando você");
  });

  test("trabalhando: o líder ou, com ele parado, uma tarefa dele", () => {
    expect(nomes(montar({ all: [cto("loja", { status: "working" })] }))[0][1]).toBe("trabalhando");
    expect(nomes(montar({ all: [cto("loja"), front("loja", "login")], runs: [tarefa("loja", "login", { roles: [papel("front")] })] }))[0][1]).toBe("trabalhando");
  });

  test("parado, e líder fechado", () => {
    expect(nomes(montar({ all: [cto("loja")] }))[0][1]).toBe("parado");
    expect(nomes(montar({ runs: [nova("loja", "vitrine")] }))).toEqual([["loja (CTO)", "líder fechado", 1]]);
  });
});

describe("um time cujo líder ainda não tem o agente", () => {
  const com = (estado: SemAgente, c: Parameters<typeof montar>[0] = {}) => montar({ all: [cto("loja", { status: null })], semAgente: new Map([["cto-loja", estado]]), ...c });

  test("diz o estado dele, mesmo com uma tarefa rodando; quem espera a pessoa vence", () => {
    const runs = [tarefa("loja", "login", { roles: [papel("front")] })];
    expect(nomes(com("voltando…", { all: [cto("loja", { status: null }), front("loja", "login")], runs }))[0][1]).toBe("voltando…");
    expect(nomes(com("não voltou", { all: [cto("loja", { status: null }), front("loja", "login", parou)], runs }))[0][1]).toBe("esperando você");
  });

  test.each(["voltando…", "abrindo…", "não voltou"] as const)("com o Foco ligado, %s continua à vista", (estado) => {
    expect(nomes(com(estado, { foco: true }))).toEqual([["loja (CTO)", estado, 0]]);
  });
});

describe("a árvore", () => {
  test("cada tarefa com os papéis na ordem das etapas, o estado de cada um e o terminal de quem está aberto", () => {
    const aberto = front("loja", "login");
    const [{ tarefas: [{ linha, papeis }] }] = montar({
      all: [cto("loja"), aberto],
      runs: [tarefa("loja", "login", { roles: [papel("qa", { label: "QA", phase: "Revisão" }), papel("front"), entregou("back"), papel("po", { label: "PO", phase: "Produto" })] })],
    });
    expect(nomeDaLinha(linha)).toBe("login");
    expect(papeis).toEqual([
      { role: "po", nome: "PO", estado: "sem relatório" }, { role: "back", nome: "Back", estado: "entregou" },
      { role: "front", nome: "Front", estado: "trabalhando", modelo: "Claude", terminal: aberto }, { role: "qa", nome: "QA", estado: "sem relatório" },
    ]);
  });

  test("um papel que espera a pessoa diz o mesmo que o time, também segurado, sem terminal", () => {
    const runs = [tarefa("loja", "login", { roles: [papel("front")] })];
    const parado = front("loja", "login", parou);
    expect(montar({ all: [cto("loja"), parado], runs })[0].tarefas[0].papeis).toEqual([{ role: "front", nome: "Front", estado: "esperando você", modelo: "Claude", terminal: parado }]);
    const [{ estado, tarefas }] = montar({ all: [cto("loja")], runs, seguradas: [pendente()] });
    expect([estado, tarefas[0].papeis]).toEqual(["esperando você", [{ role: "front", nome: "Front", estado: "esperando você" }]]);
  });

  test("um papel que está em dois runs da tarefa aparece uma vez", () => {
    const base = tarefa("loja", "login", { roles: [entregou("front")] });
    const depois = tarefa("loja", "login-2", { grupo: "login", mtime: AGORA - 100, roles: [papel("front")] });
    expect(montar({ all: [cto("loja"), front("loja", "login-2")], runs: [base, depois] })[0].tarefas.map((t) => t.papeis.map((p) => p.estado))).toEqual([["trabalhando"]]);
  });

  test("a pergunta do próprio líder fica na linha dele, e nenhuma linha entra na árvore por ela", () => {
    const cena = { all: [cto("loja", parou)], runs: [nova("loja", "vitrine")] };
    expect(montar(cena).map((n) => [n.doLider, n.tarefas.map((t) => nomeDaLinha(t.linha))])).toEqual([["esperando você", ["vitrine"]]]);
    expect(montar({ ...cena, busca: "pedido do" })).toEqual([]);
  });

  test("times e tarefas ficam em ordem alfabética: ninguém muda de lugar quando passa a esperar", () => {
    const runs = [nova("loja", "vitrine"), tarefa("loja", "login", { roles: [papel("front")] }), nova("loja", "Água")];
    const antes = montar({ all: [cto("padaria"), cto("loja"), cto("horta")], runs });
    const depois = montar({ all: [cto("padaria", parou), cto("loja"), cto("horta"), front("loja", "login", parou)], runs });
    for (const nos of [antes, depois]) {
      expect(nos.map((n) => n.time.projeto)).toEqual(["horta", "loja", "padaria"]);
      expect(tarefas(nos)[1]).toEqual(["Água", "login", "vitrine"]);
    }
  });
});

describe("a linha do líder", () => {
  const doLider = (c: Parameters<typeof montar>[0]) => montar(c).map((n) => [n.estado, n.doLider, n.modelo]);
  const runs = [tarefa("loja", "login", { roles: [papel("front")] })];

  test("diz o dele mesmo, e não o de quem ele chamou", () => {
    expect(doLider({ all: [cto("loja", { status: "working" }), front("loja", "login", parou)], runs })).toEqual([["esperando você", "trabalhando", "Claude"]]);
    expect(doLider({ all: [cto("loja"), front("loja", "login")], runs })).toEqual([["trabalhando", "parado", "Claude"]]);
    expect(doLider({ all: [cto("loja", parou)] })).toEqual([["esperando você", "esperando você", "Claude"]]);
    expect(doLider({ all: [cto("loja", parou)], depois: ["cto-loja"] })).toEqual([["parado", "parado", "Claude"]]);
  });

  test("o modelo é o do agente que roda nele; sem saber qual, nenhum", () => {
    const com = (agente: string | null, uso?: unknown) => doLider({ all: [cto("loja", { agente })], uso })[0][2];
    expect([com("codex"), com("claude", [usoDe("claude", "Claude da casa")]), com(null)]).toEqual(["Codex", "Claude da casa", undefined]);
  });

  test("a pergunta dele vence \"voltando…\" e \"não voltou\"", () => {
    for (const estado of ["voltando…", "não voltou"] as const) {
      expect(doLider({ all: [cto("loja", parou)], semAgente: new Map([["cto-loja", estado]]) })[0].slice(0, 2)).toEqual(["esperando você", "esperando você"]);
    }
  });

  test("sem o agente, ou sem líder, diz isso e não tem modelo", () => {
    expect(doLider({ all: [cto("loja", { status: null }), front("loja", "login")], runs, semAgente: new Map([["cto-loja", "não voltou"]]) })).toEqual([["não voltou", "não voltou", undefined]]);
    expect(doLider({ all: [front("loja", "login")], runs })).toEqual([["trabalhando", "líder fechado", undefined]]);
    expect(doLider({ comTime: ["jardim"] })).toEqual([["sem líder", "sem líder", undefined]]);
  });
});

describe("o modelo de um papel", () => {
  const modelos = (p: Partial<Parameters<typeof montar>[0]>, ...roles: Run["roles"]) => montar({ all: [cto("loja")], runs: [tarefa("loja", "login", { roles })], ...p })[0].tarefas[0].papeis.map((x) => x.modelo);

  test("é o de quem está aberto, com o nome que Limites mostra", () => {
    const all = [cto("loja"), front("loja", "login", { name: "login-front-codex" }), front("loja", "login", { address: "b", name: "login-back-antigravity" })];
    expect(modelos({ all, uso: { codex: 1 } }, papel("back"), papel("front"))).toEqual(["Antigravity", "Codex"]);
    expect(modelos({ all, uso: [usoDe("codex", "Codex da OpenAI")] }, papel("front"))).toEqual(["Codex da OpenAI"]);
  });

  test("de quem fechou, só o que ficou registrado na entrega: um palpite não é um modelo", () => {
    expect(modelos({}, entregou("back", { agent: "codex" }), entregou("front", { agent_guess: "claude", agent_first: "claude" }))).toEqual(["Codex", undefined]);
    // Chamado de novo depois do registro: o da vez pode ser outro.
    expect(modelos({}, papel("back", { agent: "codex" }))).toEqual([undefined]);
  });
});

describe("o estado de uma tarefa e de um papel deixado para depois", () => {
  test("o mesmo papel em duas rodadas: quem espera, depois quem trabalha, e só então quem ficou para depois", () => {
    const runs = [tarefa("loja", "login", { roles: [papel("front")] }), tarefa("loja", "login-2", { grupo: "login", mtime: AGORA - 100, roles: [papel("front")] })];
    const velho = front("loja", "login", parou), novo = (t: Partial<Terminal>) => front("loja", "login-2", { address: "novo", ...t });
    const doFront = (t: Partial<Terminal>, depois: string[]) => montar({ all: [cto("loja"), velho, novo(t)], runs, depois })[0].tarefas[0].papeis.map((p) => [p.estado, p.terminal?.address]);
    expect(doFront(parou, ["novo"])).toEqual([["esperando você", "front-loja"]]);
    expect(doFront({}, ["front-loja"])).toEqual([["trabalhando", "novo"]]);
    expect(doFront({ status: "idle" }, ["front-loja"])).toEqual([["para depois", "front-loja"]]);
    expect(doFront(parou, ["novo", "front-loja"])).toEqual([["para depois", "novo"]]);
  });

  test("a tarefa tem o dela, com as palavras de Times", () => {
    const runs = [tarefa("loja", "login", { roles: [papel("front")] }), nova("loja", "vitrine")];
    expect(montar({ all: [cto("loja"), front("loja", "login")], runs })[0].tarefas.map((t) => t.estado)).toEqual(["rodando", "entregue"]);
  });

  test("quem ficou para depois não espera a pessoa, nem na tarefa nem no papel", () => {
    const runs = [tarefa("loja", "login", { roles: [papel("back"), papel("front")] })];
    const all = [cto("loja"), front("loja", "login", parou), front("loja", "login", { address: "b", name: "login-back-claude", ...parou })];
    const [{ estado, papeis }] = montar({ all, runs, depois: ["front-loja"] })[0].tarefas;
    expect([estado, papeis.map((p) => p.estado)]).toEqual(["esperando você", ["esperando você", "para depois"]]);
    expect(montar({ all, runs, depois: ["front-loja", "b"] })[0].tarefas[0].estado).toBe("para depois");
  });
});

test("20 times de 5 tarefas com 5 papéis não travam o menu", () => {
  const n = Array.from({ length: 20 }, (_, i) => i), tarefas = n.flatMap((i) => [0, 1, 2, 3, 4].map((t) => [i, t]));
  const all = [...n.map((i) => cto(`p${i}`)), ...tarefas.map(([i, t]) => front(`p${i}`, `t${i}x${t}`, { address: `f${i}-${t}` }))];
  const runs = tarefas.map(([i, t]) => tarefa(`p${i}`, `t${i}x${t}`, { roles: ["back", "front", "qa", "dados", "uiux"].map((r) => papel(r)) }));
  const antes = performance.now(), nos = montar({ all, runs });
  // Leva perto de 50 ms: a folga é para um computador ocupado.
  expect(performance.now() - antes).toBeLessThan(1000);
  expect(nos.flatMap((no) => no.tarefas).flatMap((t) => t.papeis)).toHaveLength(500);
});

describe("dois líderes iguais no mesmo projeto", () => {
  const dois = [cto("loja", { address: "t2", name: "cto-loja-2", status: "working", created_ms: 1 }), cto("loja", { created_ms: 5 }), cto("horta")];

  test("têm o nome do terminal, também quando o Foco ou a busca só mostram um deles", () => {
    expect(montar({ all: dois }).map((n) => [n.nome, n.terminal])).toEqual([
      ["horta (CTO)", undefined], ["loja (CTO), cto-loja", "cto-loja"], ["loja (CTO), cto-loja-2", "cto-loja-2"],
    ]);
    expect(montar({ all: dois, foco: true }).map((n) => n.nome)).toEqual(["loja (CTO), cto-loja-2"]);
  });

  test("sem nome, o endereço", () => {
    expect(montar({ all: [cto("loja"), cto("loja", { address: "t2", name: null })] }).map((n) => n.terminal)).toContain("t2");
  });
});

describe("o ramo de um time", () => {
  const ramos = (all: Terminal[], runs = [nova("loja", "vitrine")]) => montar({ all, runs }).map((n) => n.ramo);

  test("é o mesmo com o líder aberto, fechado e de volta noutro endereço", () => {
    const antes = ramos([cto("loja")]);
    expect(antes).toEqual([expect.any(String)]);
    expect(ramos([])).toEqual(antes);
    expect(ramos([cto("loja", { address: "t9" })])).toEqual(antes);
  });

  test("separa dois líderes iguais, e quem volta reencontra o dele", () => {
    const outro = cto("loja", { address: "t2", name: "cto-loja-2" });
    const antes = ramos([cto("loja"), outro]);
    expect(new Set(antes).size).toBe(2);
    // O segundo não muda o do primeiro.
    expect(ramos([cto("loja")])).toEqual([antes[0]]);
    expect(ramos([outro, cto("loja", { address: "t9" })])).toEqual(antes);
  });

  test("não passa a ser de outro quando um líder igual termina, com ou sem as tarefas dele", () => {
    const outro = cto("loja", { address: "t2", name: "cto-loja-2" }), doOutro = { ...nova("loja", "frete"), cto: { address: "t2", name: "cto-loja-2" } };
    for (const runs of [[], [nova("loja", "vitrine")], [doOutro, nova("loja", "vitrine")]]) {
      const [um, dois] = ramos([cto("loja"), outro], runs);
      expect([ramos([cto("loja")], runs), ramos([outro], runs)]).toEqual([[um], [dois]]);
    }
    // Um time sozinho com o nome "-2" também fecha e volta sem perder o dele.
    expect(ramos([], [doOutro])).toEqual(ramos([outro], [doOutro]));
  });

  test("sem nome, ou com o mesmo nome, ainda é um para cada time", () => {
    expect(new Set(ramos([cto("loja", { name: null }), cto("loja", { address: "t2", name: null }), cto("loja", { address: "t3" }), cto("loja", { address: "t4" })])).size).toBe(4);
  });

  test("separa os tipos e os projetos", () => {
    expect(new Set(ramos([cto("loja"), cto("loja", { address: "m", name: "cmo-loja", template: "cmo" }), cto("horta")])).size).toBe(3);
  });
});

describe("Foco", () => {
  test("tira quem está parado ou com o líder fechado e deixa quem espera, trabalha ou tem retorno novo", () => {
    const cena = {
      all: [cto("horta"), cto("jardim", { status: "working" }), cto("loja", parou), cto("padaria")],
      runs: [nova("padaria", "forno"), nova("oficina", "bancada"), tarefa("escola", "sala", { roles: [papel("back")] })],
    };
    expect(nomes(montar(cena)).map(([nome]) => nome)).toEqual(["escola (CTO)", "horta (CTO)", "jardim (CTO)", "loja (CTO)", "oficina (CTO)", "padaria (CTO)"]);
    expect(nomes(montar({ ...cena, foco: true }))).toEqual([
      ["jardim (CTO)", "trabalhando", 0], ["loja (CTO)", "esperando você", 0], ["oficina (CTO)", "líder fechado", 1], ["padaria (CTO)", "parado", 1],
    ]);
  });
});

describe("um time montado e sem líder", () => {
  const cena = { all: [cto("loja")], runs: [nova("horta", "canteiro")], comTime: ["jardim", "loja", "horta"] };

  test("fica no fim, dizendo isso; o que tem tarefas continua no lugar, como líder fechado", () => {
    expect(nomes(montar(cena))).toEqual([["horta (CTO)", "líder fechado", 1], ["loja (CTO)", "parado", 0], ["jardim (CTO)", "sem líder", 0]]);
    expect(montar(cena).map((n) => n.time.vaga?.projeto)).toEqual(["horta", undefined, "jardim"]);
  });

  test("com o Foco ligado não aparece, e a busca o acha", () => {
    expect(nomes(montar({ ...cena, foco: true })).map(([nome]) => nome)).toEqual(["horta (CTO)"]);
    expect(nomes(montar({ ...cena, foco: true, busca: "jardim" })).map(([nome]) => nome)).toEqual(["jardim (CTO)"]);
  });

  test("dois de mesmo nome dizem a pasta de cima, que a busca acha, e o terminal não precisa separar", () => {
    const iguais = { all: [cto("a/site", { name: "cto-site" })], comTime: ["a/site", "b/site"] };
    expect(montar(iguais).map((n) => [n.nome, n.terminal, tipoDoLider(n.time)])).toEqual([["site, em a (CTO)", undefined, "CTO"], ["site, em b (CTO)", undefined, "CTO"]]);
    expect(montar({ ...iguais, busca: "em b" }).map((n) => n.nome)).toEqual(["site, em b (CTO)"]);
  });

  test("o pedido de um líder com tarefas em dois projetos não vira linha em nenhum dos dois", () => {
    const all = [cto("a/site", { name: "cto-site", ...parou }), cto("b/site", { name: "cto-site-2" })];
    const daHorta = { ...nova("horta", "canteiro"), cto: { address: "cto-a/site", name: "cto-site" }, mtime: AGORA - 5 };
    expect(tarefas(montar({ all, runs: [daHorta, nova("a/site", "vitrine")], comTime: ["a/site", "b/site"] }))).toEqual([["canteiro"], ["vitrine"], []]);
  });

  test("o ramo é o mesmo quando o líder abre", () => {
    const jardim = (all: Terminal[]) => montar({ ...cena, all }).find((n) => n.time.projeto === "jardim")!.ramo;
    expect(jardim([cto("jardim")])).toBe(jardim([]));
  });
});

describe("a busca", () => {
  test("acha a tarefa pela sigla e também pelas palavras da descrição", () => {
    const cena = { all: [cto("loja")], runs: [tarefa("loja", "vitrine", { objetivo: "Trocar a vitrine", sigla: "vitrine-R02-251217", descricao: "Trocar a vitrine\nEtapas: Revisão" }), nova("loja", "login")] };
    for (const busca of ["r02", "trocar", "revisao"]) expect(tarefas(montar({ ...cena, busca })), busca).toEqual([["vitrine-R02-251217"]]);
  });

  test("acha uma continuação pela sigla e pela descrição dela, com o nome da primeira", () => {
    const cardapio = tarefa("loja", "cardapio", { objetivo: "Cardápio novo", sigla: "cardapio-R01-261230", descricao: "Cardápio novo" });
    const cena = { all: [cto("loja")], runs: [cardapio, { ...cardapio, run: "cardapio-2", objetivo: "Corrigir preços", sigla: "cardapio-R02-261230", descricao: "Corrigir preços" }, nova("loja", "login")] };
    for (const busca of ["cardapio-r01", "cardapio-R02-261230", "corrigir precos"]) expect(tarefas(montar({ ...cena, busca })), busca).toEqual([["cardapio-R01-261230"]]);
  });

  const cena = { all: [cto("Padaria"), cto("loja", { template: "cmo", name: "cmo-loja" })], runs: [nova("Padaria", "Forno novo"), nova("Padaria", "Pão de queijo")] };

  test("sem acento nem maiúscula, no projeto e no tipo do líder, com todas as tarefas do time", () => {
    const achou = montar({ ...cena, busca: " padária " });
    expect([nomes(achou).map(([nome]) => nome), tarefas(achou)]).toEqual([["Padaria (CTO)"], [["Forno novo", "Pão de queijo"]]]);
    expect(achaTime(achou[0].time, "padária")).toBe(true);
    expect(nomes(montar({ ...cena, busca: "cmo" })).map(([nome]) => nome)).toEqual(["loja (CMO)"]);
    expect(nomes(montar({ ...cena, busca: "loja cmo" })).map(([nome]) => nome)).toEqual(["loja (CMO)"]);
  });

  test("por uma tarefa, traz o time só com ela", () => {
    const achou = montar({ ...cena, busca: "pao" });
    expect([nomes(achou).map(([nome]) => nome), tarefas(achou)]).toEqual([["Padaria (CTO)"], [["Pão de queijo"]]]);
    expect(achaTime(achou[0].time, "pao")).toBe(false);
  });

  test("ignora o Foco, e só espaços não são uma busca", () => {
    const parado = { all: [cto("horta")], foco: true };
    expect(montar(parado)).toEqual([]);
    expect(montar({ ...parado, busca: "hor" })).toHaveLength(1);
    expect(montar({ ...parado, busca: "  " })).toEqual([]);
  });

  test("o que ninguém tem não acha nada", () => expect(montar({ ...cena, busca: "xyz" })).toEqual([]));
});
