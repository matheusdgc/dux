import { describe, expect, test } from "vitest";
import { entregou, papel, pendente, run, terminal } from "../../tests/exemplos";
import type { Pendente, Run, Terminal } from "../tipos";
import { esperando, type ItemEspera } from "./espera";
import { listaDeTimes, nomeDaLinha, situacaoDaLinha, type Linha } from "./lista";
import { times } from "./times";

const AGORA = 100_000, DESDE = 50_000;
const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working", ...t });
const doCto = { cto: { address: "t1", name: "cto-loja" } };
const login = (r: Partial<Run> = {}) => run({ objetivo: "Arrumar o login", mtime: AGORA - 500, roles: [papel("front"), papel("back")], ...doCto, ...r });
const forno = (r: Partial<Run> = {}) => run({ run: "forno", grupo: "forno", project: "C:/projetos/padaria", folder: "C:/projetos/padaria", mtime: AGORA - 400, roles: [papel("qa")], cto: { address: "t4", name: "cto-padaria" }, ...r });
const bloqueado = (address: string, name: string, t: Partial<Terminal> = {}) => terminal({ address, name, status: "blocked", status_kind: "question", status_msg: "Qual?\n1. Sim\n2. Não", ...t });
const LOGIN = "c:/projetos/loja|login", FORNO = "c:/projetos/padaria|forno";

function montar({ runs = [], all = [], seguradas = [], perguntas = [], depois = [] }: {
  runs?: Run[]; all?: Terminal[]; seguradas?: Pendente[]; perguntas?: [string, string][];
  /** As chaves dos que a pessoa deixou para depois. */
  depois?: string[];
}) {
  const todos = esperando(all, seguradas, new Set(), new Map(), new Map(perguntas), {});
  const ctx = { esperando: new Set(todos.flatMap((i) => i.terminal?.address ?? [])), pendentes: seguradas, agora: AGORA };
  const itens = todos.filter((i) => !depois.includes(i.chave)), adiados = todos.filter((i) => depois.includes(i.chave));
  const lista = listaDeTimes(times(runs, all, DESDE, ctx), itens, adiados, all);
  const linhas = [...lista.soltos, ...lista.grupos.flatMap((g) => g.linhas)];
  // Nenhum pedido some nem aparece duas vezes.
  expect(linhas.flatMap((l) => l.pedidos.map((i) => i.chave)).sort()).toEqual([...itens, ...adiados].map((i) => i.chave).sort());
  expect(new Set(linhas.map((l) => l.chave)).size).toBe(linhas.length);
  const ver = ({ chave, cartao, pedidos, paraDepois }: Linha) => [chave, !!cartao, pedidos.map((i: ItemEspera) => i.chave), paraDepois];
  const dizeres = linhas.map((l) => {
    const { estado, curto, longo } = situacaoDaLinha(l, adiados, all, ctx);
    return [nomeDaLinha(l), estado, curto, longo];
  });
  return { soltos: lista.soltos.map(ver), grupos: lista.grupos.map((g) => [g.time.nome, ...g.linhas.map(ver)]), dizeres };
}

describe("a lista de Times", () => {
  test("o pedido de um papel fica na tarefa dele, e a outra tarefa não o tem", () => {
    const all = [cto(), cto({ address: "t4", name: "cto-padaria", cwd: "C:/projetos/padaria" }), bloqueado("t2", "login-front-claude", { parent: "t1" })];
    expect(montar({ runs: [login(), forno()], all })).toMatchObject({ soltos: [], grupos: [
      ["loja (CTO)", [LOGIN, true, ["t2"], false]],
      ["padaria (CTO)", [FORNO, true, [], false]],
    ] });
  });

  test("dois projetos com uma tarefa de mesmo nome: o pedido fica na do líder que abriu o agente", () => {
    const outra = login({ project: "C:/projetos/padaria", folder: "C:/projetos/padaria", dir: "C:/projetos/padaria/.herdr/runs/login", cto: { address: "t4", name: "cto-padaria" } });
    const all = [cto(), cto({ address: "t4", name: "cto-padaria", cwd: "C:/projetos/padaria" }), bloqueado("t2", "login-front-claude", { parent: "t4", cwd: "C:/projetos/padaria" })];
    expect(montar({ runs: [login(), outra], all }).grupos).toEqual([
      ["padaria (CTO)", ["c:/projetos/padaria|login", true, ["t2"], false]],
      ["loja (CTO)", [LOGIN, true, [], false]],
    ]);
  });

  test("uma tarefa segurada fica na dela; com a lista cortada ou dois projetos com o nome, fora dos times", () => {
    const seguradas = [pendente()];
    expect(montar({ runs: [login()], all: [cto()], seguradas })).toMatchObject({ soltos: [], grupos: [["loja (CTO)", [LOGIN, true, ["modelo:login-front"], false]]] });
    const outras = Array.from({ length: 7 }, (_, i) => login({ run: `outra${i}`, grupo: `outra${i}` }));
    expect(montar({ runs: [login(), ...outras], all: [cto()], seguradas }).soltos).toEqual([["pedido:modelo:login-front", false, ["modelo:login-front"], false]]);
    expect(montar({ runs: [login(), forno({ run: "login", grupo: "login", roles: [papel("front")] })], all: [cto()], seguradas }).soltos).toHaveLength(1);
  });

  test("a pergunta do líder tem uma linha só dela, no alto do time dele", () => {
    const all = [cto({ status: "idle" })];
    expect(montar({ runs: [login()], all, perguntas: [["t1", "Posso publicar?"]] })).toMatchObject({ soltos: [], grupos: [
      ["loja (CTO)", ["pedido:t1", false, ["t1"], false], [LOGIN, true, [], false]],
    ] });
  });

  test("a pergunta de um líder com times em dois projetos fica no que leva o nome dele", () => {
    const all = [cto({ status: "idle", cwd: "C:/projetos/loja" })];
    const outra = forno({ cto: doCto.cto, mtime: AGORA - 1 });
    expect(montar({ runs: [login({ mtime: AGORA - 900 }), outra], all, perguntas: [["t1", "Posso publicar?"]] }).grupos).toContainEqual(["loja (CTO)", ["pedido:t1", false, ["t1"], false], [LOGIN, true, [], false]]);
  });

  test("um agente paralelo, que não é de nenhum time, fica à parte", () => {
    const paralelo = bloqueado("t9", "pesquisa", { parent: "t1" });
    expect(montar({ runs: [login()], all: [cto(), paralelo] })).toMatchObject({ soltos: [["pedido:t9", false, ["t9"], false]], grupos: [["loja (CTO)", [LOGIN, true, [], false]]] });
  });

  test("dois pedidos na mesma tarefa são uma linha; ela só é para depois se todos são", () => {
    const all = [cto(), bloqueado("t2", "login-front-claude"), bloqueado("t3", "login-back-claude")];
    const linha = (depois: string[]) => montar({ runs: [login()], all, depois }).grupos[0][1];
    expect(linha([])).toEqual([LOGIN, true, ["t2", "t3"], false]);
    // O que ainda espera vem primeiro.
    expect(linha(["t2"])).toEqual([LOGIN, true, ["t3", "t2"], false]);
    expect(linha(["t2", "t3"])).toEqual([LOGIN, true, ["t2", "t3"], true]);
  });

  test("o adiado do líder e o de um paralelo também continuam na lista, para depois", () => {
    const all = [cto({ status: "idle" }), bloqueado("t9", "pesquisa", { parent: "t1" })];
    expect(montar({ all, perguntas: [["t1", "Posso publicar?"]], depois: ["t1", "t9"] })).toMatchObject({
      soltos: [["pedido:t9", false, ["t9"], true]], grupos: [["loja (CTO)", ["pedido:t1", false, ["t1"], true]]],
    });
  });

  test("o pedido do líder que ficou para depois desce para baixo das tarefas; o que espera continua no alto", () => {
    const all = [cto({ status: "idle" }), bloqueado("t2", "login-front-claude", { parent: "t1" })];
    const ordem = (depois: string[]) => montar({ runs: [login()], all, perguntas: [["t1", "Posso publicar?"]], depois }).grupos[0].slice(1).map(([chave]) => chave);
    expect([ordem([]), ordem(["t1"])]).toEqual([["pedido:t1", LOGIN], [LOGIN, "pedido:t1"]]);
  });

  test("uma entrega já vista só entra na lista com um pedido", () => {
    const vista = login({ mtime: 10, roles: [entregou("front")] });
    expect(montar({ runs: [vista], all: [cto()] }).grupos).toEqual([["loja (CTO)"]]);
  });
});

describe("o que cada linha diz", () => {
  const trabalha = (address: string, name: string) => terminal({ address, name, status: "working" });
  const [front, back] = [bloqueado("t2", "login-front-claude"), bloqueado("t3", "login-back-claude")];
  const dizer = (inicio: Parameters<typeof montar>[0]) => montar({ runs: [login()], ...inicio, all: [cto(), ...(inicio.all ?? [])] }).dizeres[0];

  test.each<[string, Parameters<typeof montar>[0], string[]]>([
    ["um papel esperando", { all: [front, trabalha("t3", "login-back-claude")] }, ["Esperando você", "Front espera você", "com o Front"]],
    ["dois esperando", { all: [front, back] }, ["Esperando você", "Front e Back esperam você", "com o Front e o Back"]],
    ["um segurado", { seguradas: [pendente()] }, ["Esperando você", "Front espera você", "com o Front"]],
    ["um deles para depois", { all: [front, back], depois: ["t2"] }, ["Esperando você", "Back espera você", "com o Back"]],
    ["todos para depois", { all: [front], depois: ["t2"] }, ["para depois", "para depois", "para depois"]],
    ["quem trabalha", { all: [trabalha("t3", "login-back-claude")] }, ["Rodando", "Back trabalhando", "com o Back"]],
    ["a entrega", { runs: [login({ roles: [entregou("front")], mtime: DESDE + 1 })] }, ["Entregue", "entregue", "entregue"]],
    ["a falha, mesmo com alguém trabalhando nela", { runs: [login({ roles: [entregou("qa", { verdict: "REPROVADO" })] })] }, ["Falhou", "falhou", "falhou"]],
  ])("%s", (_, inicio, dizeres) => expect(dizer(inicio)).toEqual(["Arrumar o login", ...dizeres]));

  test("o nome de quem não é uma tarefa: a pergunta do líder e o agente paralelo", () => {
    const { dizeres } = montar({ all: [cto({ status: "idle" }), bloqueado("t9", "pesquisa", { parent: "t1" })], perguntas: [["t1", "Posso publicar?"]] });
    expect(dizeres).toEqual([["pesquisa", "Esperando você", "esperando você", ""], ["Pedido do líder", "Esperando você", "esperando você", ""]]);
  });
});
