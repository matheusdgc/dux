/** O que cada bloco diz de um líder que está aberto e ainda não tem o agente. */
// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { destino, entregou, mensagem, papeisDoTime, papeisLidos, pedido, run, terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { DEMORANDO } from "../regras/volta";
import type { PedidoDaCentral, Terminal, Volta } from "../tipos";
import { Arranjo } from "./Arranjo";
import { esquecerEscritas } from "./EscreverPedido";

const AGORA = new Date(2026, 11, 22, 10).getTime(), SEG = AGORA / 1000, HORA = 3_600_000;
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  Element.prototype.scrollIntoView = () => {};
  workerFalso();
  esquecerEscritas();
});
afterEach(() => vi.restoreAllMocks());

const PARADA: Volta = { rodando: false, ate_ms: 0, erro: null, nucleo_ms: null }, RODANDO = { ...PARADA, rodando: true };
/** O núcleo guarda o `turn` de antes do reinício. */
const semStatus = { status: null, turn: 13, created_ms: AGORA - HORA };
const loja = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", cwd: "C:/projetos/loja", ...semStatus, ...t });
const padaria = terminal({ address: "t5", name: "cto-padaria", template: "cto", status: "idle", cwd: "C:/projetos/padaria", created_ms: AGORA - HORA });
const vitrine = run({ run: "vitrine", grupo: "vitrine", objetivo: "Trocar a vitrine", mtime: SEG - 60, project: "C:/projetos/loja", folder: "C:/projetos/loja", roles: [entregou("back", { report_em: SEG - 60 })], cto: { address: "t1", name: "cto-loja" } });
const marca = (t: Terminal) => `${t.address}|${t.created_ms}`;

interface Inicio { terminais?: Terminal[]; volta?: Volta | null; lista?: PedidoDaCentral[]; para?: string[]; [comando: string]: unknown }
async function montar({ terminais = [loja()], volta = PARADA, lista = [], para = [], ...respostas }: Inicio = {}) {
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, conexao: conectado, terminais, volta, tarefas: { runs: [vitrine], lido_em: SEG }, pedidos: { lista, rascunho: { texto: "Troque a cor", para }, erro: null } },
    papeis_dos_times: papeisLidos([papeisDoTime({ Construção: ["back"] })]), ler_tela: "PS C:\\projetos\\loja>", ler_relatorio: "", enviar_pedido: "n0v0", ...respostas,
  });
  await act(async () => { render(<AparenciaProvider salva={{ ...INICIAL, mapaModelos: false }}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return nucleo;
}
const menu = () => within(screen.getByRole("navigation", { name: "Menu" }));
const abrir = async (nome: string) => {
  await act(async () => { fireEvent.click(menu().getByTitle(nome)); });
  return within(screen.getByRole("tabpanel", { name: nome }));
};
type Bloco = Awaited<ReturnType<typeof abrir>>;
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const time = (bloco: Bloco) => within(bloco.getByRole("region", { name: "loja (CTO)" }));
const doTime = (bloco: Bloco) => {
  const raiz = bloco.getByRole("region", { name: "loja (CTO)" });
  return raiz.querySelector<HTMLElement>(".nome-do-time .sinal")?.title ?? raiz.querySelector(".nome-time > .estado")!.textContent;
};
const caixa = (bloco: Bloco, nome: RegExp) => bloco.getByRole<HTMLInputElement>("checkbox", { name: nome });
const TRAZER = "Trazer de volta: o líder, loja (CTO)";
const porque = (b: HTMLElement) => document.getElementById(b.getAttribute("aria-describedby")!)?.textContent;
const preso = (b: HTMLElement) => b.getAttribute("aria-disabled") === "true";

test.each([
  ["voltando…", {}, RODANDO],
  ["voltando…", {}, null],
  ["abrindo…", { turn: 0, created_ms: AGORA - 5_000 }, PARADA],
  ["não voltou", {}, PARADA],
  ["parado", { status: "idle" }, RODANDO],
])("%s: o mesmo no grupo, no menu, no Mapa e na Central", async (estado, t, volta) => {
  await montar({ terminais: [loja(t)], volta });
  expect(menu().getByRole("list", { name: "Times" }).querySelector<HTMLElement>(".sinal")!.title).toBe(estado);
  const central = await abrir("Central"), sem = estado !== "parado";
  expect(central.getByRole("checkbox").closest("label")!.textContent).toBe(sem ? `loja (CTO), ${estado}` : "loja (CTO)");
  expect(preso(central.getByRole("checkbox"))).toBe(sem);
  for (const nome of ["Times", "Mapa"]) {
    const bloco = await abrir(nome);
    expect([nome, doTime(bloco)]).toEqual([nome, estado]);
    expect(time(bloco).queryAllByRole("button", { name: TRAZER })).toHaveLength(estado === "não voltou" ? 1 : 0);
    // O anel é de quem ainda vem.
    expect(!!document.querySelector(":is(.nome-do-time, .nome-time) [data-icone=roda]")).toBe(estado.endsWith("…"));
  }
});

describe.each(["Times", "Mapa"])("Trazer de volta, em %s", (nome) => {
  test("dois cliques trazem uma vez; enquanto roda, voltando…; se falha, o motivo fica ao lado do botão", async () => {
    let recusar!: (motivo: string) => void;
    const { de } = await montar({ retomar_lider: () => new Promise((_, nao) => { recusar = nao; }) });
    const bloco = await abrir(nome), botao = () => time(bloco).getByRole("button", { name: TRAZER });
    expect(botao().hasAttribute("data-escreve")).toBe(true);
    botao().focus();
    await act(async () => {
      fireEvent.click(botao());
      fireEvent.click(botao());
    });
    await act(async () => { fireEvent.click(botao()); });
    expect(de("retomar_lider")).toEqual([{ terminal: "t1", createdMs: AGORA - HORA }]);
    expect([doTime(bloco), preso(botao()), document.activeElement === botao()]).toEqual(["voltando…", true, true]);
    await act(async () => recusar("O líder não voltou. Abra o terminal para ver o que houve."));
    expect([doTime(bloco), preso(botao())]).toEqual(["não voltou", false]);
    expect(time(bloco).getByRole("alert").textContent).toBe("O líder não voltou. Abra o terminal para ver o que houve.");
    await act(async () => { fireEvent.click(botao()); });
    expect([de("retomar_lider").length, time(bloco).queryByRole("alert")]).toEqual([2, null]);
  });

  test("sem conexão, o botão fica preso, com o motivo de sempre", async () => {
    const { de, emitir } = await montar();
    const bloco = await abrir(nome), botao = () => time(bloco).getByRole("button", { name: TRAZER });
    await emitir("conexao", { ok: false, erro: "caiu" });
    expect([preso(botao()), porque(botao())]).toEqual([true, "Sem conexão com o Herdr."]);
    await act(async () => { fireEvent.click(botao()); });
    expect(de("retomar_lider")).toEqual([]);
    await emitir("conexao", conectado);
    expect([preso(botao()), time(bloco).queryByText("Sem conexão com o Herdr.")]).toEqual([false, null]);
  });

  test("sem conexão, um líder que tinha o agente não vira \"não voltou\"", async () => {
    const { emitir } = await montar({ terminais: [loja({ status: "idle" })] });
    const bloco = await abrir(nome);
    expect(doTime(bloco)).toBe("parado");
    // O núcleo que para tira o agente de todos.
    await emitir("terminais", [loja()]);
    await emitir("conexao", { ok: false, erro: "parado" });
    expect([doTime(bloco), time(bloco).queryByRole("button", { name: TRAZER })]).toEqual(["parado", null]);
    await emitir("conexao", conectado);
    expect(doTime(bloco)).toBe("não voltou");
  });

  test("quando o agente chega, o estado é o dele, o botão some e o foco fica no time", async () => {
    const { emitir } = await montar();
    const bloco = await abrir(nome);
    time(bloco).getByRole("button", { name: TRAZER }).focus();
    await act(async () => { fireEvent.click(time(bloco).getByRole("button", { name: TRAZER })); });
    await emitir("terminais", [loja({ status: "working" })]);
    expect([doTime(bloco), time(bloco).queryByRole("button", { name: TRAZER })]).toEqual(["trabalhando", null]);
    expect(document.activeElement).toBe(bloco.getByRole("region", { name: "loja (CTO)" }));
  });
});

test("o motivo de os líderes não voltarem fica no alto de Times, sem botão, enquanto falta algum; só demorar não é falhar", async () => {
  const { emitir } = await montar({ volta: { ...PARADA, erro: "O Herdr está demorando para trazer os líderes." } });
  const times = await abrir("Times"), aviso = times.getByRole("alert");
  // Enquanto o script roda, o núcleo recusa o Trazer de volta.
  expect(aviso.textContent).toBe("Os líderes estão demorando a voltar");
  await emitir("volta", { ...PARADA, erro: "O Herdr fechou com erro." });
  expect(times.getByRole("alert").textContent).toBe("Não deu para trazer os líderes de voltaUse “Trazer de volta” em cada time.O Herdr fechou com erro.");
  expect(within(aviso).queryByRole("button")).toBeNull();
  await emitir("terminais", [loja({ status: "idle" })]);
  expect(times.queryByRole("alert")).toBeNull();
});

test("o aviso de demora é o que o núcleo manda", () => {
  expect(readFileSync("src-tauri/src/volta.rs", "utf8")).toContain(`"${DEMORANDO}"`);
});

describe("quem não consegue escrever a um líder que não voltou tem o Trazer de volta ao lado", () => {
  const clicar = (b: HTMLElement) => act(async () => { fireEvent.click(b); });

  test("na Central, na linha dele em Para, e some quando ele volta", async () => {
    const { de, emitir } = await montar({ terminais: [loja(), padaria] });
    const central = await abrir("Central"), para = within(central.getByRole("group", { name: "Para" }));
    expect(para.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Trazer de volta: o líder, loja (CTO), novo pedido"]);
    await clicar(para.getByRole("button"));
    expect(de("retomar_lider")).toEqual([{ terminal: "t1", createdMs: AGORA - HORA }]);
    await emitir("terminais", [loja({ status: "idle" }), padaria]);
    expect(para.queryByRole("button")).toBeNull();
  });

  test("no detalhe de uma tarefa, junto do campo", async () => {
    const { de } = await montar();
    const times = await abrir("Times"), pe = times.getByRole("textbox").closest<HTMLElement>(".pe")!;
    await clicar(within(pe).getByRole("button", { name: "Trazer de volta: o líder, Trocar a vitrine, loja (CTO)" }));
    expect(de("retomar_lider")).toHaveLength(1);
  });

  test("no cartão de um pedido; com dois líderes, na parte de cada um", async () => {
    const cartao = pedido({ destinos: [destino("p3x9")], mensagens: [mensagem(1, AGORA, ["p3x9"])] });
    const { de, emitir } = await montar({ terminais: [loja({ created_ms: 1 })], lista: [cartao] });
    const central = await abrir("Central"), doCartao = () => [...document.querySelectorAll<HTMLElement>(".do-pedido button")].filter((b) => b.textContent === "Trazer de volta");
    expect(doCartao()).toHaveLength(1);
    await clicar(doCartao()[0]);
    expect(de("retomar_lider")).toEqual([{ terminal: "t1", createdMs: 1 }]);
    const dois = pedido({ destinos: [destino("p3x9"), destino("q4y8", { nome: "padaria (CTO)", terminal: "t5", created_ms: 2, pastas: ["C:/projetos/padaria"] })], mensagens: [mensagem(1, AGORA, ["p3x9", "q4y8"])] });
    await emitir("terminais", [loja({ created_ms: 1, status: "idle" }), { ...padaria, status: null, created_ms: 2 }]);
    await emitir("pedidos", { lista: [dois], rascunho: { texto: "", para: [] }, erro: null });
    expect(doCartao().map((b) => b.closest("[role=group]")?.getAttribute("aria-label"))).toEqual(["padaria (CTO)"]);
    expect(central.getAllByRole("button", { name: /^Falar deste pedido/ })).toHaveLength(1);
  });
});

test("o campo do detalhe fica preso, com o motivo, e guarda o texto", async () => {
  const { de, emitir } = await montar({ volta: RODANDO });
  const times = await abrir("Times"), campo = times.getByRole<HTMLTextAreaElement>("textbox"), enviar = times.getByRole("button", { name: /^Enviar/ });
  await act(async () => { fireEvent.change(campo, { target: { value: "Oi" } }); });
  expect([preso(enviar), porque(enviar)]).toEqual([true, "Espere o líder voltar."]);
  await emitir("volta", PARADA);
  expect([preso(enviar), porque(enviar)]).toEqual([true, "O líder não voltou."]);
  await act(async () => { fireEvent.keyDown(campo, { key: "Enter" }); });
  expect([de("enviar_pedido"), campo.value]).toEqual([[], "Oi"]);
  await emitir("terminais", [loja({ status: "idle" })]);
  expect(preso(enviar)).toBe(false);
});

describe("na Central", () => {
  const pronta = loja({ status: "idle" });

  test("um líder marcado que passa a voltar sai dos marcados, não recebe o pedido, e o texto fica", async () => {
    const { de, emitir } = await montar({ terminais: [pronta, padaria], para: [marca(pronta), marca(padaria)] });
    const central = await abrir("Central"), marcas = () => [/^loja/, /^padaria/].map((n) => caixa(central, n).checked);
    expect(marcas()).toEqual([true, true]);
    await emitir("volta", RODANDO);
    await emitir("terminais", [loja(), padaria]);
    const campo = central.getByRole<HTMLTextAreaElement>("textbox", { name: "O que você precisa" });
    expect([marcas(), campo.value]).toEqual([[false, true], "Troque a cor"]);
    expect(central.getByText("loja (CTO) ainda não está pronto: só recebe se voltar antes de você enviar.").getAttribute("role")).toBe("status");
    // Apagado, ele não se deixa marcar.
    await act(async () => { fireEvent.click(caixa(central, /^loja/)); });
    expect(marcas()).toEqual([false, true]);
    await act(async () => { fireEvent.click(central.getByRole("button", { name: /^Enviar/ })); });
    expect((de("enviar_pedido") as { destinos: { terminal: string }[] }[]).map((e) => e.destinos.map((d) => d.terminal))).toEqual([["t5"]]);
    // E não volta marcado para o próximo.
    await emitir("terminais", [pronta, padaria]);
    expect(marcas()).toEqual([false, true]);
  });

  test("o destino do rascunho volta marcado quando o líder volta", async () => {
    const { emitir } = await montar({ para: [marca(loja())], volta: RODANDO });
    const central = await abrir("Central"), enviar = central.getByRole("button", { name: /^Enviar/ });
    expect([caixa(central, /^loja/).checked, preso(enviar), porque(enviar)]).toEqual([false, true, "Espere o líder voltar."]);
    await emitir("volta", PARADA);
    expect(porque(enviar)).toBe("O líder não voltou.");
    await emitir("terminais", [pronta]);
    expect([caixa(central, /^loja/).checked, preso(enviar)]).toEqual([true, false]);
  });

  test("mexer em outra caixa não apaga a marca de quem ainda volta", async () => {
    const { emitir } = await montar({ terminais: [loja(), padaria], para: [marca(loja())], volta: RODANDO });
    const central = await abrir("Central"), marcas = () => [/^loja/, /^padaria/].map((n) => caixa(central, n).checked);
    for (const depois of [true, false]) {
      await act(async () => { fireEvent.click(caixa(central, /^padaria/)); });
      expect(marcas()).toEqual([false, depois]);
    }
    await emitir("terminais", [pronta, padaria]);
    expect(marcas()).toEqual([true, false]);
  });

  test("num cartão, a mensagem e o Tentar de novo esperam o líder, com o estado escrito", async () => {
    const { de, emitir } = await montar({ terminais: [loja({ created_ms: 1 })], lista: [pedido({ destinos: [destino("p3x9")], mensagens: [mensagem(1, AGORA, ["p3x9"], { estado: "recusado", motivo: "O líder está ocupado." })] })] });
    const central = await abrir("Central"), tentar = central.getByRole("button", { name: /^Tentar de novo/ });
    expect([preso(tentar), porque(tentar)]).toEqual([true, expect.stringContaining(", não voltou")]);
    const falar = central.getByRole("button", { name: /^Falar deste pedido/ });
    expect([preso(falar), porque(falar)]).toEqual([true, "O líder não voltou."]);
    await act(async () => { fireEvent.click(tentar); });
    expect(de("tentar_envio")).toEqual([]);
    expect(central.getByRole("button", { name: /^Terminal/ })).toBeTruthy();
    await emitir("terminais", [loja({ created_ms: 1, status: "idle" })]);
    expect([preso(tentar), preso(falar)]).toEqual([false, false]);
  });
});

test("o que o tempo muda não tira o foco de onde a pessoa está", async () => {
  await montar({ volta: { ...PARADA, ate_ms: AGORA + 7_000 } });
  const times = await abrir("Times"), botao = times.getByRole("button", { name: "Abrir terminal: loja (CTO)" });
  botao.focus();
  await passar(10_000);
  expect([doTime(times), document.activeElement]).toEqual(["não voltou", botao]);
});

describe("depois de um reinício, a hora de um pedido", () => {
  const MIN = 60_000, CONFIA = "Do you trust this folder?";
  const outra = { ...padaria, status: "blocked", status_kind: "permission", status_msg: "Bash: npm test", status_ms: AGORA - 5 * MIN };
  const papel = (t: Partial<Terminal> = {}) => terminal({ address: "t7", name: "vitrine-back-claude", parent: "t1", ...semStatus, turn: 0, ...t });
  const comTela = (tela: string) => ({ ler_tela: ({ terminal }: { terminal: string }) => (terminal === "t5" ? "" : tela) });
  const NOVO = AGORA - 10 * MIN;
  /** Os títulos e as horas em Esperando você, na ordem, e a hora da linha dele em Times. */
  async function horas() {
    await passar(0);
    await act(async () => { fireEvent.click(menu().getByTitle("Esperando você")); });
    const itens = [...document.querySelectorAll(".grupo .pedido")].map((li) => [li.querySelector("h3")!.textContent!.split(" ")[0], li.querySelector(".hora")?.textContent]);
    await act(async () => { fireEvent.click(menu().getByTitle("Times")); });
    const linha = [...document.querySelectorAll<HTMLElement>(".linha-do-time")].find((li) => li.dataset.pedidos === "t1");
    return { itens, emTimes: linha?.querySelector(".hora")?.textContent };
  }

  test.each([
    ["com a hora do núcleo", { created_ms: AGORA - 29 * 24 * HORA }, NOVO],
    ["que nunca trabalhou", { created_ms: AGORA - 29 * 24 * HORA, turn: 0 }, NOVO],
    ["sem a hora do núcleo, pelo que ele já trabalhou", { created_ms: AGORA - 29 * 24 * HORA }, null],
  ])("a de um líder que voltou não é a do terminal, e ele vai para o fim: %s", async (_, t, nucleo_ms) => {
    await montar({ terminais: [loja(t), outra], volta: { ...PARADA, nucleo_ms }, ...comTela(CONFIA) });
    expect(await horas()).toEqual({ itens: [["padaria", "há 5 min"], ["loja", undefined]], emTimes: undefined });
  });

  test("enquanto a idade do núcleo não chega, nem a hora de um que nunca trabalhou nem o pedido de um papel vazio", async () => {
    const { emitir, respostas } = await montar({ terminais: [loja({ turn: 0, created_ms: AGORA - 29 * 24 * HORA }), outra], volta: null, ...comTela(CONFIA) });
    expect((await horas()).itens).toEqual([["padaria", "há 5 min"], ["loja", undefined]]);
    respostas.ler_tela = "PS>";
    await emitir("terminais", [loja({ status: "idle" }), papel()]);
    expect((await horas()).itens).toEqual([]);
  });

  test("a hora do núcleo, que varia um pouco a cada conexão, não faz de um terminal novo um velho", async () => {
    await montar({ terminais: [loja({ turn: 0, created_ms: AGORA - 8 * MIN }), outra], volta: { ...PARADA, nucleo_ms: AGORA - 8 * MIN + 40 }, ...comTela(CONFIA) });
    expect((await horas()).itens[0]).toEqual(["loja", "há 8 min"]);
  });

  test("um aberto depois do núcleo diz há quanto tempo", async () => {
    await montar({ terminais: [loja({ turn: 0, created_ms: AGORA - 8 * MIN }), outra], volta: { ...PARADA, nucleo_ms: NOVO }, ...comTela(CONFIA) });
    expect(await horas()).toEqual({ itens: [["loja", "há 8 min"], ["padaria", "há 5 min"]], emTimes: "há 8 min" });
  });

  test("um papel interrompido que voltou como um terminal vazio não é um pedido; com uma pergunta na tela, é", async () => {
    const nucleo = await montar({ terminais: [loja({ status: "idle" }), papel()], volta: { ...PARADA, nucleo_ms: NOVO } });
    expect((await horas()).itens).toEqual([]);
    nucleo.respostas.ler_tela = CONFIA;
    await passar(3_000);
    expect((await horas()).itens).toEqual([["loja", undefined]]);
  });

  test("um papel aberto depois do núcleo que não começa é um pedido, como sempre", async () => {
    await montar({ terminais: [loja({ status: "idle" }), papel({ created_ms: AGORA - 8 * MIN })], volta: { ...PARADA, nucleo_ms: NOVO } });
    expect((await horas()).itens).toEqual([["loja", "há 8 min"]]);
  });
});
