import { describe, expect, test } from "vitest";
import { entregou, papeisDoTime, papeisLidos, papel, pendente, run, terminal } from "../../tests/exemplos";
import type { Papel, PapeisLidos, Pendente, Run, Terminal } from "../tipos";
import { esperando } from "./espera";
import { aLer, mapa, type Faixa, type Linha, type Mapa } from "./mapa";
import { isCto, roleName } from "./painel";
import { estadoVivo, type ContextoTarefa } from "./tarefas";
import { lideresComNome, times } from "./times";

const AGORA = 100_000, DESDE = 50_000;
const LOJA = "C:/projetos/loja", PADARIA = "C:/projetos/padaria", JARDIM = "C:/projetos/jardim";

const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working", ...t });
const daPadaria = (t: Partial<Terminal> = {}) => cto({ address: "t2", name: "cto-padaria", cwd: PADARIA, ...t });
/** Um terminal aberto pelo CTO da loja; o endereço é o nome. */
const vivo = (name: string, status: string | null = "working", t: Partial<Terminal> = {}) => terminal({ address: name, name, status, parent: "t1", ...t });
const tarefa = (nome: string, roles: Papel[], r: Partial<Run> = {}) =>
  run({ run: nome, grupo: nome, mtime: AGORA - 500, roles, cto: { address: "t1", name: "cto-loja" }, ...r });
const naPadaria = { folder: PADARIA, project: PADARIA, dir: `${PADARIA}/.herdr/runs/x`, cto: { address: "t2", name: "cto-padaria" } };
const TIME = papeisLidos([papeisDoTime({ Produto: ["po"], Design: ["uiux"], Construção: ["back", "front"], Revisão: ["qa", "security"], Entrega: ["devops"] })]);

interface Cena {
  runs?: Run[];
  all: Terminal[];
  pendentes?: Pendente[];
  papeis?: PapeisLidos | null;
  /** Quem espera sem o status dizer. */
  parados?: string[];
  depois?: Record<string, number>;
  /** Os projetos que a pessoa tirou da lista. */
  tirados?: string[];
}
/** Como o `useDux` monta tudo. */
function entrada({ runs = [], all, pendentes = [], parados = [], depois = {}, tirados = [] }: Cena) {
  const travados = new Set(parados), projetos = runs.map((r) => r.project);
  const lista = (adiados: Record<string, number>) => esperando(all, pendentes, travados, new Map(), new Map(), adiados, projetos);
  const ctx: ContextoTarefa = { esperando: new Set([...parados, ...lista({}).flatMap((i) => i.terminal?.address ?? [])]), pendentes, agora: AGORA };
  return {
    times: times(runs, all, DESDE, ctx, [], Object.fromEntries(tirados.map((x) => [x.toLowerCase(), 1e6]))), runs, terminais: all, ctx, itens: lista(depois),
    lideres: lideresComNome(runs, all),
  };
}
const ver = (cena: Cena) => mapa({ ...entrada(cena), papeis: cena.papeis === undefined ? TIME : cena.papeis });

const papeis = (f: Faixa) => f.etapas.flatMap((e) => e.papeis);
const oPapel = (m: Mapa, role: string, faixa = 0) => papeis(m.faixas[faixa]).find((p) => p.role === role);
/** "Front: trabalhando [Trocar a vitrine: trabalhando]" de quem não está parado. */
const ocupados = (f: Faixa) => papeis(f).filter((p) => p.estado !== "parado")
  .map((p) => `${p.nome}: ${p.linhas.map((l) => `${l.texto}, ${l.estado}`).join("; ") || p.estado}`);
const nomes = (m: Mapa) => m.faixas.map((f) => f.nome);

test("o desenho da spec: o time inteiro, na ordem do trabalho", () => {
  const front = vivo("vitrine-front-claude", "working", { created_ms: 777 }), qa = vivo("busca-qa-claude", "blocked");
  const vitrine = tarefa("vitrine", [entregou("back"), papel("front")], { objetivo: "Trocar a vitrine" });
  const busca = tarefa("busca", [papel("qa", { phase: "Revisão" })], { objetivo: "Busca de produtos" });
  const m = ver({ runs: [vitrine, busca], all: [cto(), front, qa] });
  expect(m).toMatchObject({ semTime: [], fechados: 0 });
  expect(m.faixas).toHaveLength(1);
  const [f] = m.faixas;
  expect(f).toMatchObject({ nome: "loja (CTO)", estado: "trabalhando", avulsos: [], resumo: "1 trabalhando, 1 esperando você" });
  expect(f.lider?.address).toBe("t1");
  expect(f.terminal).toBeUndefined();
  expect(f.etapas.map((e) => [e.nome, e.estado, ...e.papeis.map((p) => `${p.nome}: ${p.estado}`)])).toEqual([
    ["Produto", "parado", "PO: parado"],
    ["Design", "parado", "UI/UX: parado"],
    ["Construção", "trabalhando", "Back: entregou", "Front: trabalhando"],
    ["Revisão", "esperando você", "QA: esperando você", "Segurança: parado"],
    ["Entrega", "parado", "DevOps: parado"],
  ]);
  const [deVitrine, deBusca] = papeis(f).flatMap((p) => p.linhas);
  expect(deVitrine).toEqual({ texto: "Trocar a vitrine", estado: "trabalhando", desde: 777, cartao: "c:/projetos/loja|vitrine", terminal: front });
  expect(deBusca).toEqual({ texto: "Busca de produtos", estado: "esperando você", cartao: "c:/projetos/loja|busca", terminal: qa, pedido: "busca-qa-claude" });
});

describe("o estado de um papel", () => {
  const front = (roles: Papel[], cena: Partial<Cena> = {}, r: Partial<Run> = {}) =>
    oPapel(ver({ runs: [tarefa("login", roles, r)], all: [cto()], ...cena }), "front")!;
  /** Mantém a tarefa em andamento. */
  const outro = vivo("login-back-claude");

  test("esperando você: o terminal parado numa pergunta, num erro ou num aviso", () => {
    for (const status of ["blocked", "error", null]) {
      const t = vivo("login-front-claude", status);
      expect(front([papel("front")], { all: [cto(), t], parados: [t.address] }).linhas, String(status))
        .toMatchObject([{ estado: "esperando você", terminal: t, pedido: t.address }]);
    }
  });
  test("esperando você: a tarefa espera a escolha de um modelo", () => {
    for (const terminal of ["login-front", "login-front-claude"]) {
      const { estado, linhas } = front([papel("front")], { pendentes: [pendente({ terminal })] });
      expect(estado).toBe("esperando você");
      expect(linhas).toEqual([{ texto: "login", estado: "esperando você", cartao: "c:/projetos/loja|login", pedido: `modelo:${terminal}` }]);
    }
  });
  test("deixado para depois, continua esperando, sem o pedido", () => {
    const all = [cto(), vivo("login-front-claude", "blocked", { status_ms: 5 })];
    const [{ chave, vez }] = entrada({ all }).itens;
    const [linha] = front([papel("front")], { all, depois: { [chave]: vez! } }).linhas;
    expect(linha.estado).toBe("esperando você");
    expect(linha.pedido).toBeUndefined();
  });
  test("trabalhando, também quem reprovou e voltou", () => {
    const all = [cto(), vivo("login-front-claude")];
    expect(front([papel("front")], { all }).linhas).toMatchObject([{ estado: "trabalhando", desde: 1 }]);
    expect(front([entregou("front", { phase: "Revisão", verdict: "REPROVADO" })], { all }).estado).toBe("trabalhando");
  });
  test("falhou: reprovou, bloqueou ou parou sem entregar", () => {
    const linha = (p: Papel) => front([p]).linhas;
    expect(linha(entregou("front", { verdict: "REPROVADO" }))).toMatchObject([{ estado: "falhou", motivo: "reprovou" }]);
    expect(linha(entregou("front", { verdict: "BLOQUEIA" }))).toMatchObject([{ estado: "falhou", motivo: "bloqueou" }]);
    expect(linha(papel("front"))).toMatchObject([{ estado: "falhou", motivo: "parou sem entregar" }]);
  });
  test("aguardando, com os quatro motivos", () => {
    const motivo = (cena: Partial<Cena>, r: Partial<Run> = {}) => {
      const { estado, linhas } = front([papel("front"), papel("back")], { all: [cto(), outro], ...cena }, r);
      expect(estado).toBe("aguardando");
      return linhas.map((l) => l.motivo);
    };
    const quieto = vivo("login-front-claude", "idle"), refazendo = { quem: ["front"], por: ["qa"] };
    expect(motivo({ pendentes: [pendente({ escolha: "esperar" })] })).toEqual(["esperando o limite voltar"]);
    expect(motivo({ all: [cto(), outro, quieto] }, { refazendo })).toEqual(["correção pedida"]);
    expect(motivo({})).toEqual(["ainda não começou"]);
    expect(motivo({ all: [cto(), outro, quieto] })).toEqual(["aberto, sem trabalhar"]);
  });
  test("quem reprovou na rodada anterior ainda tem o que entregar", () => {
    const qa = entregou("front", { phase: "Revisão", verdict: "REPROVADO", verdict_old: true });
    expect(front([qa, papel("back")], { all: [cto(), outro] })).toMatchObject({ estado: "aguardando", linhas: [{ motivo: "ainda não começou" }] });
  });
  test("entregou só enquanto a tarefa não termina", () => {
    expect(front([entregou("front"), papel("back")], { all: [cto(), outro] })).toMatchObject({ estado: "entregou", linhas: [] });
    expect(front([entregou("front")])).toMatchObject({ estado: "parado", linhas: [] });
  });
  test("parado: sem nenhuma tarefa", () => {
    expect(front([papel("back")])).toEqual({ role: "front", nome: "Front", estado: "parado", linhas: [], doTime: expect.anything() });
  });
});

describe("uma tarefa com continuação", () => {
  const partes = (antiga: Papel[], nova: Papel[]) => [
    tarefa("login", antiga, { objetivo: "Arrumar o login", mtime: AGORA - 900 }),
    tarefa("login-fotos", nova, { grupo: "login", objetivo: "Fotos", mtime: AGORA - 500 }),
  ];
  test("quem trabalha nas duas partes tem as duas linhas, com o nome do cartão", () => {
    const all = [cto(), vivo("login-front-claude"), vivo("login-fotos-front-claude")];
    const { linhas } = oPapel(ver({ runs: partes([papel("front")], [papel("front")]), all }), "front")!;
    expect(linhas.map((l) => [l.texto, l.terminal?.name])).toEqual([["Arrumar o login", "login-front-claude"], ["Arrumar o login", "login-fotos-front-claude"]]);
  });
  test("entrega e falha valem só as da parte mais nova", () => {
    const antiga = [entregou("po"), entregou("qa", { verdict: "REPROVADO" })];
    const all = [cto(), vivo("login-fotos-front-claude")];
    expect(ocupados(ver({ runs: partes(antiga, [entregou("back"), papel("front")]), all }).faixas[0])).toEqual(["Back: entregou", "Front: Arrumar o login, trabalhando"]);
    // A continuação entregue substitui a parte que falhou.
    expect(ocupados(ver({ runs: partes(antiga, [entregou("back")]), all: [cto()] }).faixas[0])).toEqual([]);
  });
  test("também quando a parte antiga é a que decide o cartão", () => {
    const antiga = [entregou("po"), entregou("qa", { verdict: "REPROVADO" }), papel("front")];
    const all = [cto(), vivo("login-front-claude", "blocked"), vivo("login-fotos-back-claude")];
    expect(ocupados(ver({ runs: partes(antiga, [papel("back")]), all }).faixas[0]))
      .toEqual(["Back: Arrumar o login, trabalhando", "Front: Arrumar o login, esperando você"]);
  });
  test("quem trabalha numa entrega já vista aparece, sem o cartão, que não está à vista em Times", () => {
    const runs = partes([papel("front"), entregou("qa", { verdict: "REPROVADO" })], [entregou("back")]).map((r) => ({ ...r, mtime: r.mtime - DESDE }));
    const m = ver({ runs, all: [cto(), vivo("login-front-claude")] });
    expect(oPapel(m, "front")!.linhas).toMatchObject([{ texto: "Arrumar o login", estado: "trabalhando" }]);
    expect(oPapel(m, "front")!.linhas[0].cartao).toBeUndefined();
  });
});

test("Front em três tarefas: uma linha por tarefa, a que espera primeiro", () => {
  const runs = ["azul", "bolo", "cha"].map((n) => tarefa(n, [papel("front")]));
  const { estado, linhas } = oPapel(ver({ runs, all: [cto(), vivo("azul-front-claude"), vivo("cha-front-claude", "blocked")] }), "front")!;
  expect(estado).toBe("esperando você");
  expect(linhas.map((l) => `${l.texto}: ${l.estado}`)).toEqual(["cha: esperando você", "bolo: falhou", "azul: trabalhando"]);
});

test("na caixa, quem falhou vem antes de quem trabalha; a cor, a etapa e o resumo são de quem trabalha", () => {
  const nomes = ["azul", "bolo", "cha", "doce"], runs = nomes.map((n) => tarefa(n, [papel("front")]));
  const [f] = ver({ runs, all: [cto(), ...nomes.slice(0, 3).map((n) => vivo(`${n}-front-claude`))] }).faixas;
  const front = papeis(f).find((p) => p.role === "front")!;
  expect(front.linhas.map((l) => `${l.texto}: ${l.estado}`)).toEqual(["doce: falhou", "azul: trabalhando", "bolo: trabalhando", "cha: trabalhando"]);
  expect([front.estado, f.etapas[2].estado, f.resumo]).toEqual(["trabalhando", "trabalhando", "1 trabalhando"]);
});

describe("dois terminais do mesmo papel na mesma tarefa, na troca de modelo", () => {
  const cartao = "c:/projetos/loja|login", runs = [tarefa("login", [papel("front"), papel("back")])];
  const claude = vivo("login-front-claude"), quieto = vivo("login-front-deepseek", "idle");
  test("o quieto não esconde o que trabalha, em qualquer ordem", () => {
    for (const all of [[cto(), claude, quieto], [cto(), quieto, claude]]) {
      const m = ver({ runs, all });
      expect(oPapel(m, "front")!.linhas).toEqual([{ texto: "login", estado: "trabalhando", desde: 1, cartao, terminal: claude }]);
      expect(oPapel(m, "back"), "a tarefa anda").toMatchObject({ estado: "aguardando", linhas: [{ motivo: "ainda não começou" }] });
    }
  });
  test("se os dois trabalham, os dois aparecem", () => {
    const { linhas } = oPapel(ver({ runs, all: [cto(), claude, { ...quieto, status: "working" }] }), "front")!;
    expect(linhas.map((l) => [l.terminal?.name, l.cartao]).sort()).toEqual([["login-front-claude", cartao], ["login-front-deepseek", cartao]]);
  });
});

test("trabalhando e com outra tarefa segurada: as duas aparecem", () => {
  const m = ver({ runs: [tarefa("login", [papel("front")])], all: [cto(), vivo("login-front-claude")], pendentes: [pendente()] });
  expect(oPapel(m, "front")!.linhas.map((l) => [l.estado, l.terminal?.name])).toEqual([["esperando você", undefined], ["trabalhando", "login-front-claude"]]);
});

describe("as faixas", () => {
  test("um líder com tarefas em duas pastas tem uma só", () => {
    const runs = [tarefa("login", [papel("front")]), tarefa("forno", [papel("back")], { ...naPadaria, cto: { address: "t1" } })];
    const m = ver({ runs, all: [cto(), vivo("login-front-claude"), vivo("forno-back-claude")] });
    expect(nomes(m)).toEqual(["loja (CTO)"]);
    expect(ocupados(m.faixas[0])).toEqual(["Back: forno, trabalhando", "Front: login, trabalhando"]);
  });
  test("com tarefas de mesmo nome nas duas pastas, vale a da pasta onde o papel roda", () => {
    const runs = [tarefa("login", [papel("front")]), tarefa("login", [papel("front")], { ...naPadaria, objetivo: "Login do forno", cto: { address: "t1" } })];
    const m = ver({ runs, all: [cto(), vivo("login-front-claude", "working", { cwd: PADARIA })] });
    expect(ocupados(m.faixas[0]), "a da loja não tem ninguém").toEqual(["Front: login, falhou; Login do forno, trabalhando"]);
  });
  test("dois CTOs no mesmo projeto: duas, com o terminal, na ordem em que abriram", () => {
    const segundo = cto({ address: "t0", name: "cto-loja-2", created_ms: 9 });
    const m = ver({ all: [segundo, daPadaria(), cto()] });
    expect(m.faixas.map((f) => [f.nome, f.terminal])).toEqual([["loja (CTO)", "cto-loja"], ["loja (CTO)", "cto-loja-2"], ["padaria (CTO)", undefined]]);
  });
  test("a ordem não muda quando alguém passa a esperar", () => {
    const runs = [tarefa("login", [papel("front")]), tarefa("forno", [papel("front")], naPadaria)];
    const com = (status: string) => ver({ runs, all: [daPadaria(), cto(), vivo("login-front-claude"), vivo("forno-front-claude", status, { parent: "t2", cwd: PADARIA })] });
    expect(nomes(com("working"))).toEqual(["loja (CTO)", "padaria (CTO)"]);
    expect(nomes(com("blocked"))).toEqual(["loja (CTO)", "padaria (CTO)"]);
    expect(com("blocked").faixas[1].resumo).toBe("1 esperando você");
  });
  test("o líder que espera a pessoa diz o pedido dele e não entra no resumo", () => {
    const [f] = ver({ all: [cto({ status: "blocked" })] }).faixas;
    expect(f).toMatchObject({ estado: "esperando você", pedido: "t1", resumo: "todos parados" });
    expect(ver({ all: [cto()] }).faixas[0].pedido).toBeUndefined();
  });
  test("um time de líder fechado só aparece se alguém trabalha ou espera", () => {
    const parada = tarefa("login", [papel("front")]), forno = tarefa("forno", [papel("back")], naPadaria);
    const m = ver({ runs: [parada, forno], all: [vivo("forno-back-claude", "working", { cwd: PADARIA })] });
    expect(m).toMatchObject({ fechados: 1, semTime: [] });
    expect(m.faixas).toMatchObject([{ nome: "padaria (CTO)", estado: "líder fechado", resumo: "1 trabalhando" }]);
    expect(m.faixas[0].lider).toBeUndefined();
    expect(ver({ runs: [parada], all: [], pendentes: [pendente()] })).toMatchObject({ fechados: 0, faixas: [{ nome: "loja (CTO)" }] });
  });
  test("o resumo no plural, com as falhas", () => {
    const runs = [tarefa("login", [papel("front"), papel("back")]), tarefa("busca", [papel("qa"), papel("po"), papel("uiux")])];
    expect(ver({ runs, all: [cto(), vivo("busca-qa-claude"), vivo("ajuda-claude-2")] }).faixas[0].resumo).toBe("2 trabalhando, 2 falharam, 2 na fila");
  });
});

test("a faixa diz a pasta do time, e só o papel da lista dele traz a fila", () => {
  const arvore = "C:/worktrees/loja-nova", lido = papeisLidos([papeisDoTime({ Construção: ["back"] }, { pasta: arvore })]);
  const [f] = ver({ all: [cto({ cwd: arvore })], runs: [tarefa("vitrine", [papel("front")])], papeis: lido }).faixas;
  expect(f.pasta).toBe(arvore);
  expect(papeis(f).map((p) => [p.role, p.doTime])).toEqual([["back", lido.times[0].papeis[0]], ["front", undefined]]);
});

describe("quem não está na lista do time", () => {
  test("um papel só da tarefa entra na etapa que ela diz, depois dos da lista", () => {
    const runs = [tarefa("login", [papel("arte", { phase: "Design" }), papel("aba", { phase: "Design" }), papel("front")])];
    const m = ver({ runs, all: [cto(), vivo("login-front-claude")] });
    expect(m.faixas[0].etapas[1]).toMatchObject({ nome: "Design", papeis: [{ nome: "UI/UX" }, { nome: "Aba" }, { nome: "Arte", estado: "aguardando" }] });
    expect(oPapel(ver({ runs: [tarefa("login", [entregou("arte")])], all: [cto()] }), "arte"), "a tarefa terminou").toBeUndefined();
  });
  test("o papel de uma tarefa fora da lista entra pelo líder que o abriu, com o nome curto", () => {
    const { linhas } = oPapel(ver({ all: [daPadaria(), cto(), vivo("antiga-front-claude")] }), "front")!;
    expect(linhas).toEqual([{ texto: "antiga", estado: "trabalhando", desde: 1, terminal: expect.objectContaining({ name: "antiga-front-claude" }) }]);
  });
  test("também quando quem o abriu foi outro agente do líder", () => {
    const all = [cto(), daPadaria(), vivo("antiga-back-claude", "idle"), vivo("antiga-front-claude", "working", { parent: "antiga-back-claude", cwd: PADARIA })];
    expect(ocupados(ver({ all }).faixas[0])).toEqual(["Front: antiga, trabalhando"]);
  });
  test("um papel com nome que o Dux não separa aparece na faixa, e o terminal dele também", () => {
    const m = ver({ runs: [tarefa("r1", [papel("edicao-video")])], all: [cto(), vivo("r1-edicao-video-claude")] });
    expect(oPapel(m, "edicao-video")).toBeDefined();
    expect(papeis(m.faixas[0]).flatMap((p) => p.linhas).filter((l) => l.estado === "trabalhando").map((l) => l.terminal?.name)).toEqual(["r1-edicao-video-claude"]);
  });
});

describe("depois de um reinício do Herdr, sem quem abriu", () => {
  const ARVORE = "C:/worktrees/loja-1";
  const solto = vivo("antiga-front-claude", "working", { parent: null, cwd: ARVORE });
  const lidos = papeisLidos(TIME.times, { [ARVORE]: LOJA });
  test("o papel numa worktree entra pela pasta", () => {
    expect(ocupados(ver({ all: [cto(), daPadaria(), solto], papeis: lidos }).faixas[0])).toEqual(["Front: antiga, trabalhando"]);
  });
  test("o líder que o abriu fechou: vale a pasta também", () => {
    const fechado = cto({ address: "t9", state: "finished" });
    expect(ocupados(ver({ all: [fechado, cto(), { ...solto, parent: "t9" }], papeis: lidos }).faixas[0])).toEqual(["Front: antiga, trabalhando"]);
  });
  test("com dois times na pasta, ou sem saber de quem ela é, vai para o time não identificado", () => {
    const cmo = cto({ address: "t3", name: "cmo-loja", template: "cmo" });
    const semTime = [{ papel: "Front", texto: "antiga", estado: "trabalhando" }];
    expect(ver({ all: [cto(), cmo, solto], papeis: lidos }).semTime).toMatchObject(semTime);
    expect(ver({ all: [cto(), solto] }).semTime).toMatchObject(semTime);
    // O CTO fechou e deixou uma tarefa: o CMO não é o único time da loja.
    expect(ver({ runs: [tarefa("login", [entregou("back")])], all: [cmo, solto], papeis: lidos }).semTime).toMatchObject(semTime);
  });
  test("duas tarefas de mesmo nome: não se sabe de qual é, e ele não acende em nenhuma", () => {
    const runs = [tarefa("login", [papel("front")]), tarefa("login", [papel("front")], naPadaria)];
    const m = ver({ runs, all: [cto(), daPadaria(), vivo("login-front-claude", "working", { parent: null, cwd: null })] });
    expect(m.semTime).toMatchObject([{ papel: "Front", texto: "login", estado: "trabalhando" }]);
    expect(m.faixas.flatMap(ocupados)).toEqual([]);
  });
});

describe("a tarefa de mesmo nome que está na lista é de outro projeto", () => {
  const ARVORE = "C:/worktrees/padaria-1", MARKETING = `${LOJA}/marketing`;
  const runs = [tarefa("login", [papel("front"), entregou("back")])];
  const solto = vivo("login-front-claude", "working", { parent: null, cwd: PADARIA });
  const lidos = papeisLidos(TIME.times, { [PADARIA]: PADARIA, [ARVORE]: PADARIA, [LOJA]: LOJA });
  const curta = ["Front: login, trabalhando"];
  /** O papel da loja diz só o que a tarefa dela diz. */
  const naLoja = (m: Mapa) => expect(oPapel(m, "front", m.faixas.findIndex((f) => f.nome === "loja (CTO)"))).toMatchObject({ estado: "falhou", linhas: [{ motivo: "parou sem entregar" }] });
  const foiParaPadaria = (cena: Cena) => {
    const m = ver({ runs, papeis: lidos, ...cena });
    naLoja(m);
    expect(ocupados(m.faixas[1])).toEqual(curta);
    expect(papeis(m.faixas[1]).flatMap((p) => p.linhas)[0].cartao).toBeUndefined();
    expect(m.semTime).toEqual([]);
  };
  const naoSeSabe = (cena: Cena) => {
    const m = ver({ runs, papeis: lidos, ...cena });
    naLoja(m);
    expect(m.semTime).toMatchObject([{ papel: "Front", texto: "login", estado: "trabalhando" }]);
  };

  test("o núcleo reiniciou, e o endereço do CTO da loja agora é o do da padaria, com o papel numa worktree ainda por ler", () => {
    const all = [cto({ address: "t7" }), daPadaria({ address: "t1" }), { ...solto, parent: "t1", cwd: "C:/worktrees/x" }];
    foiParaPadaria({ all });
    // Sem o nome gravado, só o endereço diz: vale como antes.
    const m = ver({ all: all.slice(1), papeis: lidos, runs: [tarefa("login", [papel("front")], { cto: { address: "t1" } })] });
    expect(m.faixas.flatMap(ocupados)).toEqual(curta);
    expect(m.faixas.flatMap(papeis).flatMap((p) => p.linhas)[0].cartao).toBe("c:/projetos/loja|login");
  });
  test("na pasta da padaria, sem quem o abriu", () => {
    for (const papeis of [lidos, null]) foiParaPadaria({ all: [cto(), daPadaria(), solto], papeis });
  });
  test("numa worktree da padaria", () => foiParaPadaria({ all: [cto(), daPadaria(), { ...solto, cwd: ARVORE }] }));
  test("o CTO da padaria fechou", () => {
    naoSeSabe({ all: [cto(), solto] });
    naoSeSabe({ all: [cto(), daPadaria({ state: "finished" }), { ...solto, parent: "t2" }], papeis: null });
  });
  test("outro papel do CTO da padaria o abriu", () => {
    const back = vivo("forno-back-claude", "idle", { parent: "t2", cwd: PADARIA });
    foiParaPadaria({ all: [cto(), daPadaria(), back, { ...solto, parent: back.address }] });
    foiParaPadaria({ all: [cto(), daPadaria(), back, { ...solto, parent: back.address, cwd: null }] });
  });
  test("a padaria saiu da lista", () => {
    const forno = tarefa("forno", [entregou("back")], naPadaria);
    naoSeSabe({ runs: [...runs, forno], all: [cto(), solto], tirados: [PADARIA] });
  });
  test("também um que está quieto: a tarefa da loja não o conta como dela", () => {
    naLoja(ver({ runs, papeis: lidos, all: [cto(), daPadaria(), { ...solto, status: "idle" }] }));
  });
  test("numa subpasta com time próprio, vale o time dela; sem um, o do projeto", () => {
    const cmo = cto({ address: "t3", name: "cmo-loja", template: "cmo", cwd: MARKETING }), papel = { ...solto, cwd: MARKETING };
    const m = ver({ runs, all: [cto(), cmo, papel] });
    naLoja(m);
    expect(m.faixas.map((f) => [f.nome, ...ocupados(f).filter((x) => x.includes("trabalhando"))])).toEqual([["loja (CTO)"], ["loja/marketing (CMO)", ...curta]]);
    expect(oPapel(ver({ runs, all: [cto(), papel] }), "front")!.linhas).toMatchObject([{ estado: "trabalhando", cartao: "c:/projetos/loja|login" }]);
  });
  test("com a tarefa nos dois times, vale a de quem o abriu; senão, a da pasta mais funda", () => {
    const cmo = cto({ address: "t3", name: "cmo-loja", template: "cmo", cwd: MARKETING });
    const doCmo = tarefa("login", [papel("front")], { project: MARKETING, folder: MARKETING, objetivo: "Campanha", cto: { address: "t3" } });
    const onde = (t: Partial<Terminal>) => ver({ runs: [...runs, doCmo], all: [cto(), cmo, { ...solto, ...t }] })
      .faixas.flatMap((f) => papeis(f).flatMap((p) => p.linhas)).filter((l) => l.terminal?.status === "working").map((l) => l.texto);
    expect(onde({ cwd: `${MARKETING}/site` })).toEqual(["Campanha"]);
    expect(onde({ cwd: MARKETING, parent: "t1" })).toEqual(["login"]);
    expect(onde({ cwd: LOJA })).toEqual(["login"]);
  });
  test("sem nenhuma pista, vale o nome; também com o líder da tarefa reaberto e a worktree ainda por ler", () => {
    const mantem = (all: Terminal[]) => expect(ocupados(ver({ runs, all, papeis: null }).faixas[0])).toContain("Front: login, trabalhando");
    mantem([cto(), daPadaria(), { ...solto, cwd: null }]);
    mantem([cto(), daPadaria(), { ...solto, cwd: "C:/worktrees/x" }]);
    mantem([cto({ state: "finished" }), cto({ address: "t7" }), { ...solto, parent: "t1", cwd: "C:/worktrees/x" }]);
  });
});

describe("o papel fica com a tarefa pela pasta do projeto, e o cartão conta com ele", () => {
  const ARVORE = "C:/worktrees/loja-1", MARKETING = `${LOJA}/marketing`;
  const lidos = papeisLidos(TIME.times, { [ARVORE]: LOJA, [`${MARKETING}/site`]: LOJA });
  test.each([
    ["o CMO de uma subpasta", cto({ address: "t3", name: "cmo-loja", template: "cmo", cwd: MARKETING })],
    ["o CTO da padaria", daPadaria({ address: "t3" })],
    ["um CTO numa subpasta sem time", cto({ address: "t3", name: "cto-loja-2", cwd: `${LOJA}/src` })],
  ])("%s o abriu, numa worktree da loja", (_, outro) => {
    const daLoja = (status: string, roles: string[]) => {
      const front = vivo("login-front-claude", status, { parent: "t3", cwd: ARVORE });
      const m = ver({ runs: [tarefa("login", roles.map((x) => papel(x)))], papeis: lidos, all: [cto(), outro, front] });
      return { front, m, i: m.faixas.findIndex((f) => f.lider?.address === "t1") };
    };
    const { front, m, i } = daLoja("working", ["front", "back"]);
    expect(oPapel(m, "front", i)!.linhas).toMatchObject([{ estado: "trabalhando", cartao: "c:/projetos/loja|login" }]);
    expect(oPapel(m, "front", i)!.linhas[0].terminal, "o terminal de verdade").toBe(front);
    expect(oPapel(m, "back", i)!.linhas).toMatchObject([{ estado: "aguardando", motivo: "ainda não começou" }]);
    const quieto = daLoja("idle", ["front"]);
    expect(oPapel(quieto.m, "front", quieto.i)!.linhas).toMatchObject([{ estado: "aguardando", motivo: "aberto, sem trabalhar" }]);
    expect(oPapel(quieto.m, "front", quieto.i)!.linhas[0].terminal).toBe(quieto.front);
  });
  test("a tarefa fica numa pasta que não é a do projeto: a pasta dela também vale", () => {
    const solto = (cwd: string) => vivo("login-front-claude", "working", { parent: null, cwd });
    const numa = (pasta: string) => [tarefa("login", [papel("front")], { project: pasta, folder: pasta })];
    const cartoes = (pasta: string, cwd: string) => ver({ runs: numa(pasta), papeis: lidos, all: [cto(), solto(cwd)] }).faixas.flatMap(papeis).flatMap((p) => p.linhas).map((l) => [l.estado, l.cartao]);
    expect(cartoes(ARVORE, ARVORE), "a mesma").toEqual([["trabalhando", "c:/worktrees/loja-1|login"]]);
    expect(cartoes(MARKETING, `${MARKETING}/site`), "uma subpasta do projeto").toEqual([["trabalhando", "c:/projetos/loja/marketing|login"]]);
  });
});

describe("sem uma tarefa que o prove, vale o time da pasta mais funda", () => {
  const MARKETING = `${LOJA}/marketing`, SITE = `${MARKETING}/site`, VITRINE = `${LOJA}/vitrine`;
  const lidos = papeisLidos(TIME.times, { [MARKETING]: LOJA, [SITE]: LOJA, [`${LOJA}/src`]: LOJA, [VITRINE]: VITRINE });
  const cmo = cto({ address: "t3", name: "cmo-loja", template: "cmo", cwd: MARKETING });
  const solto = (cwd: string) => vivo("login-front-claude", "working", { parent: null, cwd });
  const onde = (cwd: string, ...lideres: Terminal[]) => {
    const m = ver({ runs: [tarefa("login", [papel("front")])], papeis: lidos, all: [cto(), ...lideres, solto(cwd)] });
    return [...m.faixas.flatMap((f) => ocupados(f).map((x) => `${f.nome} > ${x}`)), ...m.semTime.map((l) => `não identificado > ${l.texto}`)];
  };
  test("na de marketing ou dentro dela, é de marketing", () => {
    for (const cwd of [MARKETING, SITE]) expect(onde(cwd, cmo), cwd).toEqual(["loja (CTO) > Front: login, falhou", "loja/marketing (CMO) > Front: login, trabalhando"]);
  });
  test("com dois times na mais funda, de nenhum", () => {
    expect(onde(SITE, cmo, { ...cmo, address: "t4", name: "cmo-loja-2" })).toEqual(["loja (CTO) > Front: login, falhou", "não identificado > login"]);
  });
  test("numa subpasta sem time, é do time do projeto; noutro projeto dentro dele, de nenhum", () => {
    const deFora = (cwd: string) => ver({ all: [cto(), { ...solto(cwd), name: "antiga-front-claude" }], papeis: lidos });
    expect(ocupados(deFora(`${LOJA}/src`).faixas[0])).toEqual(["Front: antiga, trabalhando"]);
    expect(deFora(VITRINE).semTime).toMatchObject([{ papel: "Front", texto: "antiga" }]);
  });
  test("numa worktree da padaria dentro da pasta da loja, é da padaria; sem time dela, de nenhum", () => {
    const ARVORE = `${LOJA}/arvores/padaria-1`, daArvore = papeisLidos(TIME.times, { [ARVORE]: PADARIA });
    const m = (...lideres: Terminal[]) => ver({ runs: [tarefa("antiga", [papel("front")])], all: [cto(), ...lideres, { ...solto(ARVORE), name: "antiga-front-claude" }], papeis: daArvore });
    expect(m(daPadaria()).faixas.map((f) => [f.nome, ocupados(f)])).toEqual([["loja (CTO)", ["Front: antiga, falhou"]], ["padaria (CTO)", ["Front: antiga, trabalhando"]]]);
    expect(m().semTime).toMatchObject([{ papel: "Front", texto: "antiga" }]);
    expect(ocupados(m().faixas[0])).toEqual(["Front: antiga, falhou"]);
  });
  test("na worktree em que um líder roda, é desse líder", () => {
    const ARVORE = "C:/worktrees/loja-1", outro = cto({ address: "t3", name: "cto-loja-2", cwd: ARVORE });
    const m = ver({ all: [cto(), outro, { ...solto(ARVORE), name: "antiga-front-claude" }], papeis: papeisLidos(TIME.times, { [ARVORE]: LOJA }) });
    expect(ocupados(m.faixas.find((f) => f.lider?.address === "t3")!)).toEqual(["Front: antiga, trabalhando"]);
  });
  test("noutro projeto dentro de marketing, a tarefa da loja com o mesmo nome não o reclama", () => {
    const vitrine = `${MARKETING}/vitrine`;
    const m = ver({ runs: [tarefa("login", [papel("front")])], all: [cto(), cmo, solto(vitrine)], papeis: papeisLidos(TIME.times, { [vitrine]: vitrine }) });
    expect(m.semTime).toMatchObject([{ papel: "Front", texto: "login" }]);
  });
});

/** Com mais uma, são as 8 do herdr-runs. */
const outras = Array.from({ length: 7 }, (_, i) => tarefa(`outra${i}`, [entregou("po")]));

test("uma segurada fica na faixa do único time com a tarefa, também com a lista cortada", () => {
  const m = ver({ runs: [tarefa("login", [papel("front"), papel("back")]), ...outras], all: [cto(), vivo("login-back-claude")], pendentes: [pendente()] });
  expect(m.semTime).toEqual([]);
  expect(oPapel(m, "front")).toMatchObject({ estado: "esperando você", linhas: [{ texto: "login", cartao: "c:/projetos/loja|login", pedido: "modelo:login-front" }] });
});

test("com um cartão em Esperando você, a faixa nunca diz que estão todos parados", () => {
  const login = tarefa("login", [papel("front")]);
  const segurada = { all: [cto()], pendentes: [pendente()] };
  const cenas: Cena[] = [
    { ...segurada, runs: [login] },
    { ...segurada, runs: [login, ...outras] },
    { ...segurada, runs: [login, tarefa("login", [papel("front")], naPadaria)], all: [cto(), daPadaria()] },
    { runs: [login], all: [cto(), vivo("login-front-claude", "blocked")] },
    { runs: [login], all: [cto(), vivo("login-front-claude", null)], parados: ["login-front-claude"] },
  ];
  for (const cena of cenas) {
    const esperam = entrada(cena).times.filter((t) => t.cartoes.some((c) => c.situacao.estado === "Esperando você")).map((t) => t.nome);
    expect(esperam).toContain("loja (CTO)");
    for (const f of ver(cena).faixas.filter((f) => esperam.includes(f.nome))) expect(f.resumo).not.toBe("todos parados");
  }
});

test("uma segurada sem tarefa na lista, ou com duas, vai para o time não identificado com os dois nomes", () => {
  const semTime = [{ papel: "Front", texto: "login", estado: "esperando você", pedido: "modelo:login-front" }];
  const cena = { all: [cto(), daPadaria()], pendentes: [pendente()] };
  expect(ver(cena).semTime).toEqual(semTime);
  const m = ver({ ...cena, runs: [tarefa("login", [papel("front")]), tarefa("login", [papel("front")], naPadaria)] });
  expect(m.semTime).toEqual(semTime);
  expect(m.faixas.flatMap(ocupados)).toEqual([]);
});

test("avulsos: só enquanto trabalham ou esperam, com o nome do terminal; o que a pessoa abriu fica fora", () => {
  const all = [
    cto(), vivo("pesquisa"), vivo("ajuda", "blocked"), vivo("quieto", "idle"), vivo("servidor", "working", { parent: null }),
    vivo("neto", "working", { parent: "quieto" }), vivo("orfao", "working", { parent: "sumiu" }),
  ];
  const m = ver({ all });
  expect(m.faixas[0].avulsos.map((l) => `${l.texto}: ${l.estado}`)).toEqual(["ajuda: esperando você", "neto: trabalhando", "pesquisa: trabalhando"]);
  expect(m.faixas[0].resumo).toBe("2 trabalhando, 1 esperando você");
  expect(m.semTime).toMatchObject([{ texto: "orfao", estado: "trabalhando" }]);
  expect(m.semTime[0].papel).toBeUndefined();
});

test("sem os papéis, a faixa mostra quem está em tarefas e não diz que estão todos parados", () => {
  const cena = { runs: [tarefa("login", [papel("front")])], all: [cto(), vivo("login-front-claude")] };
  const erro = "O disco deste time não respondeu.";
  const comErro = papeisLidos([papeisDoTime({}, { erro })]);
  expect(ver({ ...cena, papeis: comErro }).faixas[0].erro).toBe(erro);
  for (const lidos of [null, comErro]) {
    expect(ocupados(ver({ ...cena, papeis: lidos }).faixas[0])).toEqual(["Front: login, trabalhando"]);
    expect(ver({ all: [cto()], papeis: lidos }).faixas[0]).toMatchObject({ etapas: [], resumo: "" });
  }
  expect(ver({ ...cena, papeis: null }).faixas[0].erro).toBeUndefined();
});

test("cada líder com os papéis do tipo dele, e a frente livre na ordem dela", () => {
  const caixa = cto({ address: "t3", name: "lider-loja", template: "lider", labels: { "herdr.frente": "Finanças" } });
  const lidos = papeisLidos([...TIME.times, papeisDoTime({ Conferência: ["fiscal"], Coleta: ["notas"] }, { tipo: "lider", fases: ["Coleta", "Conferência"] })]);
  const m = ver({ all: [cto(), caixa], papeis: lidos });
  expect(m.faixas.map((f) => [f.nome, f.etapas.map((e) => e.nome)])).toEqual([
    ["loja (CTO)", ["Produto", "Design", "Construção", "Revisão", "Entrega"]], ["loja (Finanças)", ["Coleta", "Conferência"]],
  ]);
});

test("aLer: um pedido por time e a pasta de cada papel vivo, sempre na mesma ordem", () => {
  const cmo = daPadaria({ address: "t3", name: "cmo-padaria", template: "cmo", labels: { "herdr.project": PADARIA }, cwd: `${PADARIA}/src` });
  const all = [cto(), cmo, cto({ address: "t4", name: "cto-loja-2" }), vivo("login-front-claude", "idle", { cwd: "C:/worktrees/loja-1" }), vivo("login-back-claude"),
    vivo("login-qa-claude", "idle", { state: "finished", cwd: JARDIM }), vivo("pesquisa", "working", { cwd: JARDIM })];
  const runs = [tarefa("login", [papel("front")]), tarefa("horta", [papel("front")], { project: JARDIM, folder: JARDIM, cto: { address: "t9", name: "cmo-jardim" } })];
  const { times: lista } = entrada({ runs, all });
  const espera = {
    times: [{ pasta: JARDIM, tipo: "cmo" }, { pasta: LOJA, tipo: "cto" }, { pasta: PADARIA, tipo: "cmo" }],
    pastas: [LOJA, "C:/worktrees/loja-1"],
  };
  expect(aLer(lista, all)).toEqual(espera);
  expect(aLer([...lista].reverse(), [...all].reverse())).toEqual(espera);
});

describe("a regra geral", () => {
  /** mulberry32: a mesma semente dá sempre a mesma cena. */
  function sorteio(semente: number) {
    const numero = () => {
      semente = (semente + 0x6d2b79f5) | 0;
      let n = Math.imul(semente ^ (semente >>> 15), 1 | semente);
      n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
      return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
    };
    const um = <X,>(lista: readonly X[]) => lista[Math.floor(numero() * lista.length)];
    return { um, chance: (p: number) => numero() < p };
  }
  const MARKETING = `${LOJA}/marketing`, PASTAS = [LOJA, PADARIA, JARDIM, MARKETING], ARVORE = "C:/worktrees/loja-1";
  const SRC = `${LOJA}/src`, SITE = `${MARKETING}/site`;
  /** Marketing não tem um `team.md`. */
  const PRINCIPAIS = { [LOJA]: LOJA, [PADARIA]: PADARIA, [JARDIM]: JARDIM, [MARKETING]: LOJA, [ARVORE]: LOJA, [SRC]: LOJA, [SITE]: LOJA };
  const TAREFAS = ["login", "login-fotos", "forno"], PAPEIS = ["front", "back", "qa", "arte"];

  function cenaDe(semente: number): Cena {
    const { um, chance } = sorteio(semente);
    const lideres = Array.from({ length: 6 }, (_, i) => {
      const tipo = um(["cto", "cto", "cmo", "lider"]);
      return cto({ address: `t${i}`, name: `${tipo}-${i}`, template: tipo, cwd: um([...PASTAS, ARVORE, SRC]), state: um(["live", "live", "finished"]), status: um(["working", "idle", "blocked"]), created_ms: i });
    });
    const outros = Array.from({ length: 34 }, (_, i) => terminal({
      address: `t${i + 6}`,
      // "novo" não é um agente conhecido: um cartão ainda o reclama pelo nome.
      name: chance(0.7) ? `${um(TAREFAS)}-${um(PAPEIS)}-${um(["claude", "deepseek", "novo"])}` : um([`avulso-${i}`, "r1-edicao-video-claude", null]),
      state: chance(0.85) ? "live" : "finished", status: um(["working", "working", "blocked", "error", "idle", "done", null]),
      parent: um([null, "sumiu", `t${i % 6}`, `t${i % 6}`, `t${6 + ((i * 7) % 34)}`]), cwd: um([...PASTAS, ARVORE, SRC, SITE, null]),
    }));
    // Falta na lista tudo de um projeto, e às vezes ela nem está cheia.
    const falta = um(PASTAS), naLista = PASTAS.filter((p) => p !== falta);
    const runs = Array.from({ length: um([3, 5, 8]) }, (_, i) => {
      const nome = um(TAREFAS), project = um(naLista);
      const roles = PAPEIS.filter(() => chance(0.6)).map((r) => (chance(0.5) ? papel(r) : entregou(r, { verdict: um([null, "REPROVADO", "APROVADO"]), verdict_old: chance(0.5) })));
      return run({
        run: nome, grupo: nome.split("-")[0], project, folder: chance(0.2) ? ARVORE : project, dir: `run-${i}`, mtime: um([10, AGORA - 900, AGORA - 5]) + i,
        roles, cto: um([{}, null, { address: um(lideres).address }]), refazendo: chance(0.2) ? { quem: ["back"], por: ["qa"] } : null,
      });
    });
    const pendentes = TAREFAS.flatMap((t) => PAPEIS.map((p) => `${t}-${p}`)).filter(() => chance(0.2)).map((nome) => pendente({ terminal: nome, escolha: um([null, null, "esperar"]) }));
    const all = [...lideres, ...outros];
    return {
      runs, all, pendentes, parados: all.filter((t) => t.state === "live" && chance(0.1)).map((t) => t.address),
      papeis: um([null, TIME, papeisLidos(TIME.times, PRINCIPAIS), papeisLidos([papeisDoTime({}, { erro: "Não achei a pasta deste time." })], PRINCIPAIS)]),
      tirados: chance(0.3) ? [um(PASTAS)] : [],
    };
  }

  const abriu = (lider: string, t: Terminal, all: Terminal[]) => {
    for (let pai = t.parent, passos = 0; pai && passos < all.length; passos++) {
      if (pai === lider) return true;
      pai = all.find((x) => x.address === pai)?.parent ?? null;
    }
    return false;
  };

  test("ninguém fica numa faixa sem tarefa nem pasta no projeto onde ele roda, a menos que o líder dela o tenha aberto", () => {
    let conferidos = 0;
    for (let semente = 1; semente <= 60; semente++) {
      const cena = cenaDe(semente), dados = entrada(cena), m = mapa({ ...dados, papeis: cena.papeis! });
      const deTimes = (chave: string) => dados.times.filter((t) => (t.lider?.address ?? t.chave) === chave);
      const pastasDa = (f: Faixa) => [f.lider?.cwd, ...deTimes(f.chave).flatMap((t) => [t.pasta, ...[...t.cartoes, ...t.vistas].flatMap((c) => c.runs.flatMap((r) => [r.project, r.folder]))])];
      const comTime = m.faixas.flatMap((f) => [f.lider?.cwd, ...deTimes(f.chave).map((t) => t.pasta)]).filter((p) => !!p) as string[];
      for (const f of m.faixas) for (const { terminal: t } of papeis(f).flatMap((p) => p.linhas)) {
        const cwd = t?.cwd, projeto = cwd && cena.papeis?.principais[cwd];
        if (!cwd) continue;
        const contem = (p: string) => cwd === p || cwd.startsWith(`${p}/`);
        const time = Math.max(0, ...comTime.filter(contem).map((p) => p.length));
        if (!projeto && !time) continue;
        // Marketing com time próprio não é a loja; uma worktree é.
        const serve = (p?: string | null) => !!p && ((contem(p) && p.length >= time) || (p === projeto && (!time || cwd === ARVORE)));
        conferidos++;
        const tem = pastasDa(f).some(serve) || (!!f.lider && abriu(f.lider.address, t, cena.all));
        expect(tem, `semente ${semente}: ${t.name} (${t.address}) roda em ${t.cwd} e está em ${f.nome} (${f.chave})`).toBe(true);
      }
    }
    expect(conferidos).toBeGreaterThan(300);
  });

  test("numa tarefa em que alguém trabalha, ninguém parou sem entregar", () => {
    let conferidos = 0;
    for (let semente = 1; semente <= 60; semente++) {
      const sorteada = cenaDe(semente);
      // Sem o que explicaria uma tarefa parada com alguém trabalhando: uma reprovação ou uma correção que ninguém pegou.
      const runs = sorteada.runs!.map((r) => ({ ...r, refazendo: null, roles: r.roles.map((x) => ({ ...x, verdict: null })) }));
      // Todos numa worktree da loja, aberta também por líderes de outros projetos.
      const all = sorteada.all.map((t) => (isCto(t) ? t : { ...t, cwd: ARVORE }));
      const cena: Cena = { ...sorteada, all, runs, pendentes: [], papeis: papeisLidos(TIME.times, PRINCIPAIS) };
      const dados = entrada(cena), m = mapa({ ...dados, papeis: cena.papeis! });
      for (const f of m.faixas) {
        const linhas = papeis(f).flatMap((p) => p.linhas.map((l) => ({ ...l, role: p.role })));
        const cartoes = dados.times.filter((t) => (t.lider?.address ?? t.chave) === f.chave).flatMap((t) => t.cartoes);
        for (const { runs, chave } of cartoes) for (const r of runs) {
          const daTarefa = linhas.filter((l) => l.cartao === chave);
          const trabalha = daTarefa.filter((l) => l.estado === "trabalhando" && new RegExp(`^${r.run}-[a-z]+-[a-z]+$`).test(l.terminal?.name ?? ""));
          // Duas partes com o mesmo nome: a cena não diz de qual delas é o terminal.
          if (!trabalha.length || runs.filter((x) => x.run === r.run).length > 1) continue;
          conferidos++;
          const maisNovaCom = (role: string) => runs.filter((x) => x.roles.some((y) => y.role === role)).sort((a, b) => b.mtime - a.mtime)[0];
          const parou = daTarefa.filter((l) => l.motivo === "parou sem entregar" && maisNovaCom(l.role) === r).map((l) => l.role);
          expect(parou, `semente ${semente}: em ${f.nome} (${f.chave}), ${r.run}: ${trabalha.map((l) => l.terminal?.name)} trabalha e ${parou} parou sem entregar`).toEqual([]);
        }
      }
    }
    expect(conferidos).toBeGreaterThan(40);
  });

  test("todo papel, e todo avulso que alguém abriu, que trabalha ou espera está em um só lugar", () => {
    const tiposVistos = new Set<string>();
    for (let semente = 1; semente <= 60; semente++) {
      const cena = cenaDe(semente), dados = entrada(cena), m = mapa({ ...dados, papeis: cena.papeis! });
      const lugares: [string, Linha][] = [
        ...m.faixas.flatMap((f) => [
          ...f.etapas.flatMap((e) => e.papeis.flatMap((p) => p.linhas.map((l): [string, Linha] => [`${f.chave} > ${p.role}`, l]))),
          ...f.avulsos.map((l): [string, Linha] => [`${f.chave} > avulsos`, l]),
        ]),
        ...m.semTime.map((l): [string, Linha] => ["time não identificado", l]),
      ];
      lugares.forEach(([onde]) => tiposVistos.add(onde.replace(/.*> (?!avulsos).*/, "papel").replace(/.*> /, "")));
      for (const t of cena.all) {
        const estado = estadoVivo(t, dados.ctx.esperando);
        if (t.state !== "live" || isCto(t) || estado === "parado" || !(t.parent || roleName(t.name))) continue;
        const dele = lugares.filter(([, l]) => l.terminal?.address === t.address);
        expect(dele.map(([onde, l]) => `${onde}: ${l.estado}`), `semente ${semente}: ${t.name} (${t.address}) em ${dele.map(([onde]) => onde).join(" e ") || "lugar nenhum"}`)
          .toEqual([expect.stringMatching(new RegExp(`: ${estado}$`))]);
      }
      for (const p of cena.pendentes!.filter((x) => !x.escolha)) {
        const dela = lugares.filter(([, l]) => l.pedido === `modelo:${p.terminal}`).map(([onde]) => onde);
        expect(dela, `semente ${semente}: a segurada ${p.terminal} em ${dela.join(" e ") || "lugar nenhum"}`).toHaveLength(1);
      }
      for (const f of m.faixas) {
        const roles = papeis(f).map((p) => p.role);
        expect(roles, `semente ${semente}: papel repetido em ${f.chave}`).toEqual([...new Set(roles)]);
      }
    }
    expect([...tiposVistos].sort(), "as cenas passam por todos os lugares").toEqual(["avulsos", "papel", "time não identificado"]);
  });
});
