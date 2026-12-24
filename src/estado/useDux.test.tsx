import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AGORA, chaves, cto, dux, front, lado, lidas, montar, passar, times } from "../../tests/dux";
import { papel, pendente, rodada, run, terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, semLimites, semTarefas, tudoLido } from "../../tests/nucleo";
import { rememberAgents } from "../regras/painel";
import { listaCortada, MAXIMO_DE_TAREFAS } from "../regras/times";

beforeEach(() => void vi.useFakeTimers({ now: AGORA }));
afterEach(() => {
  vi.restoreAllMocks();
  rememberAgents({});
});

test("uma assinatura de cada evento, mesmo com dois blocos e StrictMode, e nenhuma ao desmontar", async () => {
  const nucleo = nucleoFalso({ estado_atual: tudoLido });
  const { unmount } = await montar();
  expect(nucleo.assinaturas()).toBe(5);
  unmount();
  await vi.advanceTimersByTimeAsync(0);
  expect(nucleo.assinaturas()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test("um evento que chega antes da resposta de estado_atual não é sobrescrito", async () => {
  let responder!: (v: unknown) => void;
  const nucleo = nucleoFalso({ estado_atual: () => new Promise((r) => { responder = r; }) });
  await montar();
  expect(dux.terminais).toBeNull();
  await nucleo.emitir("terminais", [front()]);
  await act(async () => responder({ ...tudoLido, terminais: [], conexao: conectado }));
  expect(dux.terminais).toHaveLength(1);
  expect(dux.conexao).toEqual(conectado);
  expect(dux.limites).toEqual(semLimites);
});

test("os modelos das tarefas fazem o papel de um agente registrado aparecer", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [front({ name: "login-front-codex", status: "blocked" })], tarefas: null } });
  await montar();
  expect(chaves()).toEqual([]);
  await nucleo.emitir("tarefas", { runs: [run({ models: { codex: "GPT" } })] });
  expect(chaves()).toEqual(["t2"]);
  await nucleo.emitir("tarefas", { erro: "sem Python" });
  expect([dux.runs?.length, dux.erroTarefas]).toEqual([1, "sem Python"]);
  await nucleo.emitir("tarefas", semTarefas);
  expect([dux.runs?.length, dux.erroTarefas]).toEqual([0, null]);
});

test("um run além do limite, que só veio pelo código de um pedido, fica em `todosRuns` e fora de Times", async () => {
  const nome = (i: number) => ({ run: `tarefa${i}`, grupo: `tarefa${i}`, roles: [papel("back", { rodadas: [rodada(1)] })] });
  const dentro = Array.from({ length: MAXIMO_DE_TAREFAS - 1 }, (_, i) => run(nome(i)));
  const fora = run({ ...nome(9), fora_do_limite: true });
  nucleoFalso({ estado_atual: { ...tudoLido, tarefas: { runs: [...dentro, fora], lido_em: 5 } } });
  await montar();
  expect(dux.todosRuns).toEqual([...dentro, fora]);
  expect(dux.runs).toEqual(dentro);
  expect(times!.flatMap((t) => [...t.cartoes, ...t.vistas]).flatMap((c) => c.runs)).toHaveLength(dentro.length);
  expect(dux.naTela.emAndamento).toEqual(dentro.map((r) => r.dir));
  // Com ele, seriam 8, e Times diria que pode haver outras.
  expect(listaCortada(dux.runs!)).toBe(false);
});

describe("um dado malformado vira erro e não derruba a tela, com o último bom à vista", () => {
  const RUNS = "O herdr-runs devolveu dados que o Dux não entende.", USO = "O herdr-uso devolveu dados que o Dux não entende.";

  test.each([[{}], [[null]], [[{ ...run(), roles: null }]], [[{ ...run(), roles: [null] }]], [[{ ...run(), refazendo: { quem: null } }]],
    [[{ ...run(), resumo: {} }]], [[{ ...run(), roles: [{ ...papel("back"), rodadas: {} }] }]], [[{ ...run(), roles: [{ ...papel("back"), rodadas: [null] }] }]]])("tarefas: %j", async (runs) => {
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, tarefas: { runs: [run()], lido_em: 5 } } });
    await montar();
    await nucleo.emitir("tarefas", { runs, lido_em: 9 });
    expect([dux.runs, dux.lidoEm, dux.erroTarefas, dux.erro]).toEqual([[run()], 5, RUNS, null]);
    await nucleo.emitir("tarefas", { runs: [], lido_em: 10 });
    expect([dux.runs, dux.erroTarefas]).toEqual([[], null]);
  });

  test.each([[{}], [[null]], [[{ ...pendente(), cadeia: null }]]])("pendências: %j", async (pendentes) => {
    const bons = { ...semLimites, pendentes: [pendente()] };
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, limites: bons } });
    await montar();
    await nucleo.emitir("limites", { ...bons, pendentes });
    expect(dux.limites).toEqual({ ...bons, erro: USO });
    expect(chaves()).toEqual(["modelo:login-front"]);
    await nucleo.emitir("limites", semLimites);
    expect(dux.limites).toEqual(semLimites);
  });

  test("já no estado_atual, sem perder os outros dados", async () => {
    nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto()], tarefas: { runs: [{ roles: null }] }, limites: { ...semLimites, pendentes: {} } } });
    await montar();
    expect([dux.erroTarefas, dux.limites?.erro, dux.erro]).toEqual([RUNS, USO, null]);
    expect(dux.terminais).toHaveLength(1);
  });

  test("o que não devia acontecer nunca também só vira erro", async () => {
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto()] } });
    await montar();
    await nucleo.emitir("terminais", null);
    expect(dux.erro).toContain("TypeError");
    expect(dux.terminais).toHaveLength(1);
  });
});

test("um líder ou papel que não começa em 20 s está travado, sem evento novo", async () => {
  const novo = { status: null, turn: 0, created_ms: AGORA };
  nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(novo), front(novo), front({ ...novo, address: "t4", turn: 1 }), terminal({ ...novo, address: "t5", name: "servidor" })] } });
  await montar();
  await passar(19_000);
  expect(chaves()).toEqual([]);
  await passar(6_000);
  expect(chaves()).toEqual(["t1", "t2"]);
});

test("um paralelo com diálogo na tela espera a pessoa até trabalhar ou sumir", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: "Do you trust this folder?" });
  await montar();
  expect(nucleo.de("ler_tela")).toEqual([{ terminal: "t3", linhas: 30 }]);
  expect(chaves()).toEqual(["t3"]);
  await nucleo.emitir("terminais", [cto(), lado({ status: "working" })]);
  expect(chaves()).toEqual([]);
  await passar(3_000);
  expect(nucleo.de("ler_tela")).toHaveLength(1);
  await nucleo.emitir("terminais", [cto(), lado()]);
  await passar(0);
  expect(chaves()).toEqual(["t3"]);
  await nucleo.emitir("terminais", [cto()]);
  expect([chaves(), dux.telas.size]).toEqual([[], 0]);
});

describe("um diálogo deixado para depois", () => {
  const CONFIA = "Do you trust this folder?\n❯ 1. Yes, proceed\n  2. No, exit";
  const semStatus = { status: null, turn: 0, created_ms: AGORA - 60_000 };
  test.each([
    ["paralelo", "t3", [cto(), lado(semStatus)]],
    ["paralelo que terminou", "t3", [cto(), lado({ status: "done", status_ms: 9000 })]],
    ["paralelo ocioso", "t3", [cto(), lado({ status: "idle", status_ms: 9000 })]],
    ["líder travado", "t1", [cto(semStatus)]],
    ["papel travado", "t2", [front(semStatus)]],
    ["papel com o aviso num registro filho", "t2", [front({ ...semStatus, status: "blocked", status_kind: "permission" })]],
  ])("%s: outro diálogo aparece, o mesmo não, nem ao abrir de novo", async (_, quem, terminais) => {
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais }, ler_tela: CONFIA });
    const { unmount } = await montar();
    expect(chaves()).toEqual([quem]);
    await act(() => dux.responderDepois(dux.itens[0]));
    expect(chaves()).toEqual([]);
    nucleo.respostas.ler_tela = CONFIA.replace("❯ 1", "  1").replace("  2", "❯ 2");
    await passar(3_000);
    expect(lidas(nucleo)).toBe(2);
    expect(chaves()).toEqual([]);

    unmount();
    const [{ chave, numero }] = nucleo.de("responder_depois") as { chave: string; numero: number }[];
    await montar({ [chave]: numero });
    expect(chaves()).toEqual([]);
    nucleo.respostas.ler_tela = "Overwrite config.json? (y/n)";
    await passar(3_000);
    expect(chaves()).toEqual([quem]);
  });

  test("sem conseguir ler a tela, o travado aparece mesmo com um número guardado", async () => {
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(semStatus)] }, ler_tela: () => { throw "sem conexão"; } });
    await montar({ t1: 1 });
    expect(chaves()).toEqual(["t1"]);
    await act(() => dux.responderDepois(dux.itens[0]));
    expect(nucleo.de("responder_depois")).toEqual([]);
  });
});

test("Responder depois tira da tela na hora, mas não do ctx das tarefas", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [front({ status: "blocked", status_msg: "answer: Pode?", status_ms: 5 })], limites: { ...semLimites, pendentes: [pendente()] } } });
  await montar({ "modelo:login-front": 500 });
  expect(chaves()).toEqual(["t2"]);
  const { vez } = dux.itens[0];
  await act(() => dux.responderDepois(dux.itens[0]));
  expect(nucleo.de("responder_depois")).toEqual([{ chave: "t2", numero: vez }]);
  expect(chaves()).toEqual([]);
  expect(dux.ctx).toEqual({ esperando: new Set(["t2"]), pendentes: [pendente()], uso: semLimites.uso, agora: AGORA / 1000 });
  // O mesmo status_ms com outro texto é outro pedido.
  await nucleo.emitir("terminais", [front({ status: "blocked", status_msg: "answer: E agora?", status_ms: 5 })]);
  expect(chaves()).toEqual(["t2"]);
});

test("sem conexão, só ficam as tarefas seguradas", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [front({ status: "blocked" })], limites: { ...semLimites, pendentes: [pendente()] } } });
  await montar();
  expect(chaves()).toEqual(["t2", "modelo:login-front"]);
  await nucleo.emitir("conexao", { ok: false, erro: "O Herdr core está parado." });
  expect(chaves()).toEqual(["modelo:login-front"]);
});

test("se nem dá para perguntar o estado, o erro aparece", async () => {
  nucleoFalso({ estado_atual: () => { throw "quebrou"; } });
  await montar();
  expect(dux.erro).toBe("quebrou");
});
