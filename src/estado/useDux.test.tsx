import { emit } from "@tauri-apps/api/event";
import { act, render } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AGORA, chaves, cto, dux, front, lado, lidas, montar, passar, times } from "../../tests/dux";
import { duasOrganizacoes, entregou, papel, pedido, pendente, rodada, run, soPessoal, terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, semLimites, semTarefas, tudoLido } from "../../tests/nucleo";
import { rememberAgents } from "../regras/painel";
import { listaCortada, MAXIMO_DE_TAREFAS } from "../regras/times";
import { DuxProvider, useDux, type Dux } from "./useDux";

/** Antes de `useFakeTimers` trocar o dele. */
const esperarDeVerdade = globalThis.setTimeout;

beforeEach(() => void vi.useFakeTimers({ now: AGORA }));
afterEach(() => {
  vi.restoreAllMocks();
  rememberAgents({});
});

test("uma assinatura de cada evento, mesmo com dois blocos e StrictMode, e nenhuma ao desmontar", async () => {
  const nucleo = nucleoFalso({ estado_atual: tudoLido });
  const { unmount } = await montar();
  expect(nucleo.assinaturas()).toBe(10);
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

test("os projetos conhecidos chegam no estado_atual e no evento, na ordem do Rust", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, projetos: ["C:/projetos/padaria"] } });
  await montar();
  expect(dux.conhecidos).toEqual(["C:/projetos/padaria"]);
  await nucleo.emitir("projetos", ["C:/projetos/padaria", "C:/projetos/loja"]);
  expect(dux.conhecidos).toEqual(["C:/projetos/padaria", "C:/projetos/loja"]);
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

test("um papel que não começa em 20 s está travado, sem evento novo; um líder, só com um diálogo na tela", async () => {
  const novo = { status: null, turn: 0, created_ms: AGORA };
  const nucleo = nucleoFalso({ ler_tela: "PS C:\\projetos\\loja>", estado_atual: { ...tudoLido, terminais: [cto(novo), front(novo), front({ ...novo, address: "t4", turn: 1 }), terminal({ ...novo, address: "t5", name: "servidor" })] } });
  await montar();
  await passar(19_000);
  expect(chaves()).toEqual([]);
  await passar(6_000);
  expect(chaves()).toEqual(["t2"]);
  nucleo.respostas.ler_tela = "Do you trust this folder?";
  await passar(3_000);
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
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [front(semStatus)] }, ler_tela: () => { throw "sem conexão"; } });
    await montar({ t2: 1 });
    expect(chaves()).toEqual(["t2"]);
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
  expect(dux.ctx).toEqual({ esperando: new Set(["t2"]), adiados: new Set(["t2"]), pendentes: [pendente()], uso: semLimites.uso, agora: AGORA / 1000, perguntas: new Map(), semAgente: new Map() });
  // O mesmo status_ms com outro texto é outro pedido.
  await nucleo.emitir("terminais", [front({ status: "blocked", status_msg: "answer: E agora?", status_ms: 5 })]);
  expect(chaves()).toEqual(["t2"]);
});

describe("os pedidos da Central", () => {
  const rascunho = { texto: "Oi", para: ["t1"] };
  const chegou = { lista: [pedido()], rascunho, erro: null };
  const NAO_ENTENDE = "O Dux recebeu pedidos que não entende.";

  test("chegam no estado_atual e no evento, com o erro à parte", async () => {
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, pedidos: null } });
    await montar();
    expect([dux.pedidos, dux.erroPedidos]).toEqual([null, null]);
    await nucleo.emitir("pedidos", { ...chegou, erro: "sem espaço" });
    expect([dux.pedidos, dux.erroPedidos]).toEqual([{ lista: [pedido()], rascunho }, "sem espaço"]);
    await nucleo.emitir("pedidos", chegou);
    expect(dux.erroPedidos).toBeNull();
  });

  const com = (p: object) => ({ ...chegou, lista: [{ ...pedido(), ...p }] });
  test.each([
    null, {}, { ...chegou, lista: null }, { ...chegou, lista: [null] }, { ...chegou, rascunho: null }, { ...chegou, rascunho: { texto: "Oi", para: null } },
    com({ destinos: null }), com({ destinos: [{ codigo: "r8d3" }] }), com({ destinos: [{ ...pedido().destinos[0], pastas: [null] }] }), com({ destinos: [{ ...pedido().destinos[0], nome: null }] }), com({ mensagens: [null] }), com({ mensagens: [{ n: 1, texto: "Oi", envios: { r8d3: null } }] }),
    com({ respostas: null }), com({ respostas: { "r8d3-1": { texto: {}, em: 1 } } }), com({ resumos: { x: null } }), com({ visto: null }),
  ])("um malformado vira erro, com o último bom à vista: %j", async (estranho) => {
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, pedidos: chegou } });
    await montar();
    await nucleo.emitir("pedidos", estranho);
    expect([dux.pedidos, dux.erroPedidos, dux.erro]).toEqual([{ lista: [pedido()], rascunho }, NAO_ENTENDE, null]);
  });

  test("um run com `pedidos` que não é uma lista é recusado como os outros malformados", async () => {
    const nucleo = nucleoFalso({ estado_atual: tudoLido });
    await montar();
    await nucleo.emitir("tarefas", { runs: [{ ...run(), pedidos: "r8d3" }] });
    expect([dux.runs, dux.erroTarefas]).toEqual([[], "O herdr-runs devolveu dados que o Dux não entende."]);
  });

  test("os líderes vivos vêm com o nome que têm em Times", async () => {
    const padaria = cto({ address: "t5", name: "cto-padaria", cwd: "C:/projetos/padaria" });
    nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), front(), padaria, cto({ address: "t6", state: "finished" })] } });
    await montar();
    expect(dux.lideres).toEqual([{ terminal: cto(), nome: "loja (CTO)" }, { terminal: padaria, nome: "padaria (CTO)" }]);
    expect(dux.lideres.map((l) => l.nome).sort()).toEqual(times!.map((t) => t.nome).sort());
  });

  test("um líder numa worktree tem o nome do time das tarefas dele, também em quem espera a pessoa", async () => {
    const lider = cto({ cwd: "C:/worktrees/loja-nova", status: "blocked" }), dele = front({ parent: "t1", cwd: "C:/worktrees/loja-nova", status: "blocked" });
    nucleoFalso({ estado_atual: { ...tudoLido, terminais: [lider, dele], tarefas: { runs: [run({ roles: [papel("front")], cto: { address: "t1" } })] } } });
    await montar();
    expect(times!.map((t) => t.nome)).toEqual(["loja (CTO)"]);
    expect(dux.lideres.map((l) => l.nome)).toEqual(["loja (CTO)"]);
    expect(dux.itens.map((i) => i.time)).toEqual(["loja (CTO)", "loja (CTO)"]);
  });

  test("a pergunta marcada entra no ctx, mesmo deixada para depois", async () => {
    const status_msg = "answer: Qual cor? [pedido r8d3] (Azul · Verde)";
    nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto({ status: "blocked", status_kind: "question", status_msg, status_ms: 5 })] } });
    await montar();
    await act(() => dux.responderDepois(dux.itens[0]));
    expect(chaves()).toEqual([]);
    expect(dux.ctx.perguntas).toEqual(new Map([["r8d3", "Qual cor?"]]));
  });

  test("cada ação chama o seu comando, e a recusa chega a quem chamou", async () => {
    const nucleo = nucleoFalso({ estado_atual: tudoLido, enviar_pedido: "r8d3", concluir_pedido: () => { throw "não existe"; } });
    await montar();
    const vivo = { terminal: "t1", created_ms: 1 }, destino = { ...vivo, nome: "loja (CTO)", tipo: "CTO", pastas: ["C:/projetos/loja"] };
    expect(await dux.enviarPedido("Oi", [destino])).toBe("r8d3");
    await dux.falarDoPedido("r8d3", "E aí?", { r8d3: vivo });
    await dux.tentarEnvio("r8d3", 2, "r8d3", vivo);
    await dux.verPedido("r8d3", 1006.25);
    await dux.salvarRascunho("Oi", ["t1"]);
    await expect(dux.concluirPedido("r8d3", true)).rejects.toBe("não existe");
    expect(nucleo.chamadas.slice(-6)).toEqual([
      ["enviar_pedido", { texto: "Oi", destinos: [destino] }],
      ["falar_do_pedido", { id: "r8d3", texto: "E aí?", vivos: { r8d3: vivo } }],
      ["tentar_envio", { id: "r8d3", n: 2, codigo: "r8d3", vivo }],
      ["ver_pedido", { id: "r8d3", ate: 1006.25 }],
      ["salvar_rascunho", { texto: "Oi", para: ["t1"] }],
      ["concluir_pedido", { id: "r8d3", concluido: true }],
    ]);
  });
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

describe("um líder sem agente", () => {
  const PARADA = { rodando: false, ate_ms: 0, erro: null, nucleo_ms: null };
  // O núcleo guarda o `turn` de antes do reinício.
  const velho = cto({ status: null, turn: 36, created_ms: AGORA - 600_000 });
  const estado = () => dux.ctx.semAgente!.get("t1");
  const comecar = async (respostas: Record<string, unknown> = {}) => {
    const nucleo = nucleoFalso({ ler_tela: "PS C:\\projetos\\loja>", estado_atual: { ...tudoLido, terminais: [velho] }, ...respostas });
    await montar();
    return nucleo;
  };

  test("um que já trabalhou e parou numa pergunta na tela é um pedido; com o prompt vazio, não voltou", async () => {
    const nucleo = await comecar({ ler_tela: "Do you trust this folder?" });
    expect([chaves(), estado()]).toEqual([["t1"], undefined]);
    nucleo.respostas.ler_tela = "PS C:\\projetos\\loja>";
    await passar(3_000);
    expect([chaves(), estado()]).toEqual([[], "não voltou"]);
  });

  test("um motivo que chega antes do efeito da tela de antes não se perde", async () => {
    const semAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let recusar!: (motivo: string) => void, armado = false;
    nucleoFalso({ ler_tela: "PS>", estado_atual: { ...tudoLido, terminais: [velho] }, retomar_lider: () => new Promise((_, nao) => { recusar = nao; }) });
    let visto!: Dux;
    function Ouvinte() {
      visto = useDux();
      // Depois de a tela "voltando…" ser desenhada, e antes dos efeitos dela.
      useLayoutEffect(() => {
        if (armado) recusar("O líder não voltou.");
      });
      return null;
    }
    render(<DuxProvider responderDepois={{}}><Ouvinte /></DuxProvider>);
    await passar(0);
    await act(async () => { void visto.retomarLider(velho); });
    armado = true;
    semAct.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      await emit("dux://terminais", [velho, front()]);
      await vi.waitFor(() => expect(visto.retomando.size).toBe(0));
      await new Promise((r) => { esperarDeVerdade(r, 50); });
    } finally {
      semAct.IS_REACT_ACT_ENVIRONMENT = true;
    }
    expect(visto.naoVoltou).toEqual({ t1: "O líder não voltou." });
  });

  test("volta pelo estado_atual e pelo evento, e o prazo que vence entre dois tiques não pisca", async () => {
    const nucleo = await comecar({ estado_atual: { ...tudoLido, terminais: [velho], volta: null } });
    expect([dux.volta, estado()]).toEqual([null, "voltando…"]);
    await nucleo.emitir("volta", { ...PARADA, rodando: true, ate_ms: AGORA + 180_000 });
    await nucleo.emitir("volta", { ...PARADA, ate_ms: AGORA + 12_000 });
    const vistos = [estado()];
    for (let i = 0; i < 20; i++) {
      await passar(1_000);
      // O que chega acerta o relógio no meio de dois tiques.
      if (i % 3 === 0) await nucleo.emitir("terminais", [velho, front({ turn: i })]);
      vistos.push(estado());
    }
    expect(vistos.filter((e, i) => e !== vistos[i - 1])).toEqual(["voltando…", "não voltou"]);
  });

  test("a hora do núcleo que varia uns milésimos a cada conexão não redesenha nada", async () => {
    const volta = { ...PARADA, nucleo_ms: AGORA - 900_000 }, nucleo = await comecar({ estado_atual: { ...tudoLido, terminais: [velho], volta } });
    const antes = dux;
    await nucleo.emitir("volta", { ...volta, nucleo_ms: volta.nucleo_ms + 12 });
    expect(dux).toBe(antes);
    await nucleo.emitir("volta", { ...volta, nucleo_ms: AGORA - 1_000 });
    expect(dux.volta!.nucleo_ms).toBe(AGORA - 1_000);
  });

  test("retomarLider chama uma vez com dois cliques, diz o motivo se falha, e o clique seguinte o apaga", async () => {
    let recusar!: (motivo: string) => void;
    const nucleo = await comecar({ retomar_lider: () => new Promise((_, nao) => { recusar = nao; }) });
    expect([estado(), dux.naoVoltou]).toEqual(["não voltou", {}]);
    const antes = dux;
    await act(async () => { void antes.retomarLider(velho); void antes.retomarLider(velho); });
    expect(nucleo.de("retomar_lider")).toEqual([{ terminal: "t1", createdMs: AGORA - 600_000 }]);
    expect([estado(), dux.retomando.has("t1")]).toEqual(["voltando…", true]);
    await act(async () => recusar("O líder não voltou."));
    expect([estado(), dux.naoVoltou, dux.retomando.size]).toEqual(["não voltou", { t1: "O líder não voltou." }, 0]);
    await act(async () => { void dux.retomarLider(velho); });
    expect([nucleo.de("retomar_lider").length, dux.naoVoltou]).toEqual([2, {}]);
  });

  test("o agente que voltou não passa por não voltou enquanto a lista não chega", async () => {
    const nucleo = await comecar();
    await act(async () => { void dux.retomarLider(velho); });
    expect(estado()).toBe("voltando…");
    await passar(2_000);
    expect(estado()).toBe("voltando…");
    await nucleo.emitir("terminais", [cto({ created_ms: velho.created_ms, status: "idle" })]);
    expect(estado()).toBeUndefined();
    await passar(5_000);
    expect(dux.retomando.size).toBe(0);
  });

  test("um motivo só vale para a vez dele: some quando o líder sai de não voltou, e não passa a outro no mesmo endereço", async () => {
    const nucleo = await comecar({ retomar_lider: () => Promise.reject("Espere os líderes voltarem.") });
    await act(() => dux.retomarLider(velho));
    expect(dux.naoVoltou).toEqual({ t1: "Espere os líderes voltarem." });
    await nucleo.emitir("volta", { ...PARADA, rodando: true });
    await nucleo.emitir("volta", PARADA);
    expect([estado(), dux.naoVoltou]).toEqual(["não voltou", {}]);
    await act(() => dux.retomarLider(velho));
    await nucleo.emitir("terminais", [{ ...velho, created_ms: AGORA - 500_000 }]);
    expect([estado(), dux.naoVoltou]).toEqual(["não voltou", {}]);
  });
});

describe("as organizações", () => {
  const PADARIA = "C:/projetos/padaria", SEG = AGORA / 1000;
  const doPadeiro = cto({ address: "p1", name: "cto-padaria", cwd: PADARIA });
  const pergunta = { status: "blocked", status_msg: "answer: Pode? (Sim · Não)", status_ms: AGORA - 60_000 };
  const daPadaria = (nome: string, r = {}) => run({ run: nome, grupo: nome, project: PADARIA, folder: PADARIA, dir: `${PADARIA}/.herdr/runs/${nome}`, cto: { address: "p1", name: "cto-padaria" }, mtime: SEG - 100, ...r });
  const forno = daPadaria("forno", { roles: [entregou("back", { report_em: SEG - 100 })] });
  const comecar = async (na_tela: string | null, mais = {}, respostas = {}) => {
    const nucleo = nucleoFalso({
      estado_atual: { ...tudoLido, terminais: [cto(pergunta), { ...doPadeiro, ...pergunta }], tarefas: { runs: [forno], lido_em: SEG }, organizacoes: duasOrganizacoes(na_tela), ...mais },
      ler_tela: "", marcar_visto: ({ ate }: { ate: number }) => ate, ...respostas,
    });
    await montar();
    return nucleo;
  };
  const nomes = (lista: { nome: string }[] | null) => lista!.map((x) => x.nome).sort();

  test("antes do primeiro valor, e com uma que não existe na tela, valem todas", async () => {
    nucleoFalso({ estado_atual: () => new Promise(() => {}) });
    const { unmount } = await montar();
    expect(dux.orgs).toEqual(soPessoal);
    unmount();
    await comecar("apagada");
    expect([dux.orgs.na_tela, chaves(), nomes(times)]).toEqual([null, ["t1", "p1"], ["loja (CTO)", "padaria (CTO)"]]);
  });

  test("itens, adiados e líderes da tela são só da escolhida; todosItens, lideres e times, de todas", async () => {
    const nucleo = await comecar("pessoal");
    expect([chaves(), nomes(dux.lideresDaTela)]).toEqual([["t1"], ["loja (CTO)"]]);
    expect([dux.todosItens.map((i) => i.chave), nomes(dux.lideres), nomes(times)]).toEqual([["t1", "p1"], ["loja (CTO)", "padaria (CTO)"], ["loja (CTO)", "padaria (CTO)"]]);
    await nucleo.emitir("organizacoes", duasOrganizacoes("empresa"));
    expect([chaves(), nomes(dux.lideresDaTela)]).toEqual([["p1"], ["padaria (CTO)"]]);
    await act(() => dux.responderDepois(dux.itens[0]));
    expect([chaves(), dux.adiados.map((i) => i.chave), dux.todosItens.map((i) => i.chave)]).toEqual([[], ["p1"], ["t1", "p1"]]);
    await nucleo.emitir("organizacoes", duasOrganizacoes("pessoal"));
    expect(dux.adiados).toEqual([]);
  });

  test("esperamFora conta os pedidos das outras, sem os que ficaram para depois nem os de quem não se sabe", async () => {
    const solto = terminal({ address: "x1", name: "sumida-front-claude", cwd: "D:/worktrees/x", ...pergunta });
    const nucleo = await comecar("pessoal", { terminais: [cto(pergunta), { ...doPadeiro, ...pergunta }, solto], limites: { ...semLimites, pendentes: [pendente({ terminal: "forno-back" })] } });
    expect([chaves().sort(), dux.esperamFora]).toEqual([["t1", "x1"], { empresa: 2 }]);
    await act(() => dux.responderDepois(dux.todosItens.find((i) => i.chave === "p1")!));
    expect(dux.esperamFora).toEqual({ empresa: 1 });
    await nucleo.emitir("organizacoes", duasOrganizacoes("empresa"));
    expect([chaves().sort(), dux.esperamFora]).toEqual([["modelo:forno-back", "x1"], { pessoal: 1 }]);
    await nucleo.emitir("organizacoes", duasOrganizacoes());
    expect(dux.esperamFora).toEqual({});
  });

  test("escolherOrganizacao pede ao núcleo, e a tela só muda com o que ele manda", async () => {
    const nucleo = await comecar(null);
    await act(() => dux.escolherOrganizacao("empresa"));
    expect([nucleo.de("escolher_organizacao"), dux.orgs.na_tela]).toEqual([[{ id: "empresa" }], null]);
  });

  test("marcar como visto não marca o que ainda não foi lido nas outras, que segue novo ao voltar", async () => {
    const massa = daPadaria("massa", { roles: [entregou("back", { report_em: SEG - 50 }), papel("front")] });
    const daLoja = run({ dir: "C:/projetos/loja/.herdr/runs/login", roles: [entregou("back", { report_em: SEG - 100 })], mtime: SEG - 100 });
    const nucleo = await comecar("pessoal", { tarefas: { runs: [forno, massa, daLoja], lido_em: SEG } });
    // Fechar o Dux grava `naTela`.
    expect(dux.naTela.emAndamento).toEqual(expect.arrayContaining([forno.dir, massa.dir]));
    await act(() => dux.marcarVisto());
    expect(nucleo.de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [massa.dir, forno.dir] }]);
    expect(times!.find((t) => t.nome === "loja (CTO)")).toMatchObject({ cartoes: [], vistas: [{ retornos: [{ novo: false }] }] });
    const novos = () => times!.flatMap((t) => t.cartoes).map((c) => [c.runs[0].run, c.retornos[0].novo]).sort();
    await nucleo.emitir("organizacoes", duasOrganizacoes("empresa"));
    expect(novos()).toEqual([["forno", true], ["massa", true]]);
    expect(dux.naoLidas).toEqual({ [forno.dir]: SEG - 100 });
    // Marcar de novo de fora não apaga; marcar aqui, sim.
    await nucleo.emitir("organizacoes", duasOrganizacoes("pessoal"));
    await act(() => dux.marcarVisto());
    await nucleo.emitir("organizacoes", duasOrganizacoes("empresa"));
    expect(novos()).toEqual([["forno", true], ["massa", true]]);
    await act(() => dux.marcarVisto());
    expect(novos()).toEqual([["massa", false]]);
  });
});

describe("as pausas dos modelos", () => {
  const PAUSA = { on: true, "5 horas": 80, semana: 80 };
  const usos = [{ nome: "claude", rotulo: "Claude", pausa: PAUSA }, { nome: "modelo-a", pausa: null }];
  const lidos = (pausa: object = {}, resto: object = {}) => ({ uso: usos, pendentes: [], pausas: { claude: { ...PAUSA, ...pausa } }, pausas_em: AGORA - 1, erro: null, erro_pausas: null, ...resto });
  const naTela = () => [dux.limites?.pausas?.claude["5 horas"], (dux.limites?.uso as typeof usos)[0].pausa?.["5 horas"]];
  const comecar = async (respostas: Record<string, unknown> = {}, limites: object = lidos()) => {
    const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, limites }, tentar_de_novo: () => null, ...respostas });
    await montar();
    return nucleo;
  };

  test("valem no uso inteiro, também quando chegam depois dele", async () => {
    const { emitir } = await comecar();
    await emitir("limites", lidos({ "5 horas": 70 }));
    expect(naTela()).toEqual([70, 70]);
    expect((dux.limites?.uso as typeof usos)[1].pausa).toBeNull();
  });

  test("com as pendências estranhas, continuam na tela", async () => {
    const { emitir } = await comecar();
    await emitir("limites", lidos({ "5 horas": 70 }, { pendentes: {} }));
    expect(naTela()).toEqual([70, 70]);
    expect(dux.limites?.erro).toContain("não entende");
    await emitir("limites", { ...semLimites, uso: usos, pendentes: {}, pausas: null });
    expect(naTela()).toEqual([70, 70]);
  });

  test("uma que o Dux não entende fica de fora, e as outras valem", async () => {
    await comecar({}, { ...lidos(), pausas: { claude: PAUSA, codex: { on: "sim" }, novo: null } });
    expect(Object.keys(dux.limites!.pausas!)).toEqual(["claude"]);
    expect(dux.erro).toBeNull();
  });

  test("a mudança gravada aparece na hora, e uma leitura que começou antes não traz a velha de volta, por mais que demore", async () => {
    const { emitir, de } = await comecar({ mudar_pausa: true });
    await act(async () => expect(await dux.mudarPausa("claude", "5 horas", 80, 90)).toBe(true));
    expect(de("mudar_pausa")).toEqual([{ modelo: "claude", campo: "5h", de: 80, para: 90 }]);
    expect(naTela()).toEqual([90, 90]);
    await passar(60_000);
    await emitir("limites", lidos({}, { pausas_em: AGORA - 1 }));
    await emitir("limites", lidos({ semana: 60 }, { pausas_em: AGORA - 1 }));
    expect(naTela()).toEqual([90, 90]);
    expect(dux.limites?.pausas?.claude.semana).toBe(60);
  });

  test("uma leitura que começou depois da gravação vale na hora, também com o valor de antes", async () => {
    const { emitir } = await comecar({ mudar_pausa: true });
    await act(async () => void await dux.mudarPausa("claude", "5 horas", 80, 90));
    await emitir("limites", lidos({}, { pausas_em: AGORA }));
    expect(naTela()).toEqual([80, 80]);
  });

  test("uma que começou antes, com outro valor, já viu a mudança seguinte do Herdr", async () => {
    const { emitir } = await comecar({ mudar_pausa: true });
    await act(async () => void await dux.mudarPausa("claude", "5 horas", 80, 90));
    await emitir("limites", lidos({ "5 horas": 50 }, { pausas_em: AGORA - 1 }));
    expect(naTela()).toEqual([50, 50]);
  });

  test.each([["recusa", false], ["não diz se gravou", () => { throw "Não deu para saber se gravou."; }]])("se o Herdr %s a mudança seguinte, vale a leitura", async (_, resposta) => {
    const { emitir, respostas } = await comecar({ mudar_pausa: true });
    await act(async () => void await dux.mudarPausa("claude", "5 horas", 80, 90));
    respostas.mudar_pausa = resposta;
    await act(async () => void await dux.mudarPausa("claude", "5 horas", 90, 80).catch(() => {}));
    await emitir("limites", lidos({}, { pausas_em: AGORA - 1 }));
    expect(naTela()).toEqual([80, 80]);
  });

  test("o que não gravou não muda a tela", async () => {
    await comecar({ mudar_pausa: false });
    await act(async () => expect(await dux.mudarPausa("claude", "semana", 80, 90)).toBe(false));
    expect(dux.limites?.pausas?.claude.semana).toBe(80);
  });

  test("o erro só delas não é o dos limites, e ninguém relê por conta própria", async () => {
    const { emitir, de } = await comecar(), erro_pausas = "O script do Herdr demorou demais e foi parado.";
    for (let i = 0; i < 2; i++) await emitir("limites", lidos({}, { erro_pausas }));
    expect([dux.limites?.erro, dux.limites?.erro_pausas]).toEqual([null, erro_pausas]);
    await emitir("limites", lidos({}, { erro_pausas, pendentes: {} }));
    expect(dux.limites?.erro).toContain("não entende");
    expect(dux.limites?.erro_pausas).toBe(erro_pausas);
    expect(de("tentar_de_novo")).toEqual([]);
  });
});

describe("o motor do Dux", () => {
  const MOTOR = { ligado: true, erro: null, lido: true, herdr_lido: true }, CAIDA = { ok: false, erro: "caiu" };
  const dele = (t: Partial<ReturnType<typeof terminal>> = {}) => cto({ address: "d1", name: "cto-horta", cwd: "C:/projetos/horta", status: "blocked", ...t });
  const estado = (e: object) => nucleoFalso({ estado_atual: { ...tudoLido, motor: MOTOR, ...e }, ler_tela: "" });

  test("a queda de um motor só tira da tela quem espera nele", async () => {
    const nucleo = estado({ terminais: [cto({ status: "blocked" }), dele()] });
    await montar();
    expect(chaves().sort()).toEqual(["d1", "t1"]);
    await nucleo.emitir("conexao", CAIDA);
    expect(chaves()).toEqual(["d1"]);
    await nucleo.emitir("conexao", conectado);
    await nucleo.emitir("motor", { ...MOTOR, erro: "caiu" });
    expect(chaves()).toEqual(["t1"]);
  });

  test("sem o Herdr, as telas dos agentes do motor do Dux continuam lidas, e as dele não", async () => {
    const nucleo = estado({ terminais: [cto({ status: "blocked", status_ms: null }), dele({ status_ms: null })], conexao: CAIDA });
    await montar();
    nucleo.chamadas.length = 0;
    await passar(10_000);
    expect(new Set(nucleo.de("ler_tela").map((d) => d.terminal))).toEqual(new Set(["d1"]));
  });

  test("um líder dele nunca volta com os do Herdr", async () => {
    const nucleo = estado({ terminais: [dele({ status: null, turn: 1, created_ms: AGORA - 60_000 })], volta: null });
    await montar();
    expect(dux.ctx.semAgente).toEqual(new Map([["d1", "abrindo…"]]));
    await nucleo.emitir("conexao", CAIDA);
    await passar(65_000);
    expect(dux.ctx.semAgente).toEqual(new Map([["d1", "não avisa o estado"]]));
  });

  test("sem a lista de um dos dois, os times esperam: quem falta nela não fechou nem parou sem entregar", async () => {
    const nucleo = estado({ terminais: [dele()], conexao: null, motor: { ...MOTOR, herdr_lido: false } });
    await montar();
    expect([times, dux.leuTudo]).toEqual([null, false]);
    await nucleo.emitir("conexao", conectado);
    // A lista pode ser só a do motor do Dux: quem sabe é o núcleo.
    await nucleo.emitir("terminais", [cto(), dele()]);
    expect(times).toBeNull();
    await nucleo.emitir("motor", MOTOR);
    expect(times).toHaveLength(2);
    // O Herdr já lido continua valendo com ele fora.
    await nucleo.emitir("conexao", CAIDA);
    await nucleo.emitir("terminais", [dele()]);
    expect(dux.leuTudo).toBe(true);
    await nucleo.emitir("motor", { ...MOTOR, lido: false });
    expect(times).toBeNull();
    // Um motor que não liga não esconde os times do outro.
    await nucleo.emitir("motor", { ...MOTOR, lido: false, erro: "Não achei o motor do Dux. Instale o Dux de novo." });
    expect(times).not.toBeNull();
  });

  test("com a opção desligada, uma lista vazia do Herdr basta", async () => {
    estado({ terminais: [], conexao: CAIDA, motor: { ...MOTOR, ligado: false } });
    await montar();
    expect([times, dux.leuTudo]).toEqual([[], true]);
  });

  test("um clique recusado diz por quê, e o seguinte apaga o motivo", async () => {
    const NAO = "Não achei o motor do Dux. Instale o Dux de novo.", desligado = { ...MOTOR, ligado: false };
    const nucleo = estado({ terminais: [cto({ status: "blocked" })], motor: desligado });
    nucleo.respostas.ligar_motor = async () => { await emit("dux://motor", { ...desligado, erro: NAO }); throw NAO; };
    await montar();
    await act(() => dux.ligarMotor(true));
    expect([dux.naoLigou, dux.motor, dux.motorPedido, chaves()]).toEqual([NAO, { ...desligado, erro: NAO }, undefined, ["t1"]]);
    nucleo.respostas.ligar_motor = () => emit("dux://motor", MOTOR);
    await act(() => dux.ligarMotor(true));
    expect([dux.naoLigou, dux.motor]).toEqual([undefined, MOTOR]);
  });

  test("um segundo clique enquanto ele muda não pede de novo", async () => {
    let responder!: () => void;
    const nucleo = estado({});
    nucleo.respostas.ligar_motor = () => new Promise<void>((r) => { responder = r; });
    await montar();
    await act(async () => { void dux.ligarMotor(false); void dux.ligarMotor(true); });
    expect([dux.motorPedido, nucleo.de("ligar_motor")]).toEqual([false, [{ ligado: false }]]);
    await act(async () => responder());
    expect(dux.motorPedido).toBeUndefined();
  });
});
