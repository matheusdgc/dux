import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { entregou, papel, pendente, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import App from "../App";
import { DuxProvider } from "../estado/useDux";
import type { Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

const AGORA = new Date(2026, 11, 22, 10).getTime();
const SEG = AGORA / 1000;
const ONTEM = new Date(2026, 11, 21, 18, 40).getTime() / 1000;
beforeEach(() => void vi.useFakeTimers({ now: AGORA }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working" });
const doCto = { cto: { address: "t1", name: "cto-loja" } };
const relatorio = "C:/projetos/loja/.herdr/runs/vitrine/back.md";
const pronta = run({ run: "vitrine", grupo: "vitrine", objetivo: "Trocar a vitrine", mtime: SEG - 7200, roles: [entregou("back", { report: relatorio })], ...doCto });
const falhou = run({ run: "login", grupo: "login", objetivo: "Arrumar o login", mtime: SEG - 300, roles: [entregou("qa", { label: "QA", phase: "Revisão", verdict: "REPROVADO" })], ...doCto });

interface Inicio { runs?: Run[]; terminais?: Terminal[]; ultima?: number | null; salvo?: unknown; [comando: string]: unknown }
async function montar({ runs = [], terminais = [cto], ultima = ONTEM, salvo = tresBlocos(), ...respostas }: Inicio = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais, tarefas: { runs, lido_em: SEG } }, marcar_visto: ({ ate }: { ate: number }) => ate, ler_relatorio: "", ...respostas });
  await act(async () => {
    render(<DuxProvider responderDepois={{}} ultimaVisita={ultima}><Arranjo salvo={salvo} aoMudar={vi.fn()} /></DuxProvider>);
  });
  return nucleo;
}
const bloco = () => within(screen.getByRole("tabpanel", { name: "Times" }));
const texto = () => screen.getByRole("tabpanel", { name: "Times" }).textContent!;
const botao = (nome: string | RegExp) => bloco().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const cartoes = () => bloco().queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const resumo = () => document.querySelector(".resumo")?.textContent!.trim();
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A linha de cada papel de uma tarefa aberta, sem o texto do retorno nem os botões. */
const papeis = () => [...document.querySelectorAll(".papel")].map((e) => e.textContent!.trim());
const cartao = (nome: string) => botao(nome).closest("li")!;
/** O que uma tarefa fechada diz embaixo das fases: o motivo, o retorno mais novo e, no pé, a hora, cada um se houver. */
const linhas = (nome: string) => [...cartao(nome).querySelectorAll(".cortado, .rodape > p")].map((e) => e.textContent!.trim());
/** Cada fase de uma tarefa: a cor do traço, o nome e o estado dito a leitores de tela. */
const fases = (nome: string) => [...cartao(nome).querySelectorAll<HTMLElement>(".fases > li")].map((e) => `${e.dataset.fase}: ${e.textContent}`);
/** Os botões de um cartão, sem o do nome. */
const acoes = (nome: string) => within(cartao(nome)).queryAllByRole("button").map((b) => b.getAttribute("aria-label")).filter(Boolean);
const VISTO = /^Marcar como visto/;

describe("o que mudou", () => {
  test("cada time com o líder, o resumo e os cartões", async () => {
    await montar({ runs: [pronta, falhou] });
    expect(bloco().getByText("Desde ontem às 18:40")).toBeTruthy();
    const time = within(bloco().getByRole("region", { name: "loja (CTO)" }));
    expect(time.getByRole("heading", { level: 2, name: "loja (CTO)" })).toBeTruthy();
    expect(time.getByText("trabalhando")).toBeTruthy();
    expect(resumo()).toBe("1 falhou, 1 entregue");
    expect(cartoes()).toEqual(["Arrumar o login", "Trocar a vitrine"]);
    expect(time.getByText("QA reprovou")).toBeTruthy();
    expect(within(cartao("Arrumar o login")).getByText("Falhou")).toBeTruthy();
    expect(within(cartao("Trocar a vitrine")).getByText("Entregue")).toBeTruthy();
    // A hora de uma tarefa é a do retorno mais novo; aberta, a de quando ela mudou.
    await clicar("Arrumar o login");
    expect(within(cartao("Arrumar o login")).getByText("há 5 min")).toBeTruthy();
  });

  test("dois runs do mesmo grupo viram um cartão só, com o complemento embaixo da base", async () => {
    const complemento = run({ ...pronta, run: "vitrine-fotos", objetivo: "Fotos novas na vitrine", mtime: SEG - 100, roles: [papel("front")] });
    const front = terminal({ address: "t2", name: "vitrine-fotos-front-claude", status: "working" });
    await montar({ runs: [complemento, pronta], terminais: [cto, front] });
    await clicar("Trocar a vitrine");
    expect(cartoes()).toEqual(["Trocar a vitrine"]);
    expect(resumo()).toBe("1 rodando");
    expect(bloco().getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual(["Tarefa inicial", "Fotos novas na vitrine"]);
    expect(texto()).toMatch(/Tarefa inicial.*Entregue.*Back entregou.*Fotos novas.*Rodando.*Front trabalhando/);
  });

  test("a rodada e o motivo de quem refaz", async () => {
    const refaz = run({
      ...falhou, roles: [papel("back", { rounds: 1, report: "back.md" }), entregou("qa", { label: "QA", phase: "Revisão", verdict: "REPROVADO", verdict_old: true })],
      refazendo: { quem: ["back"], por: ["qa"] },
    });
    await montar({ runs: [refaz], terminais: [cto, terminal({ address: "t2", name: "login-back-claude", status: "working" })] });
    expect(within(cartao("Arrumar o login")).getByText("Refazendo")).toBeTruthy();
    expect(linhas("Arrumar o login")).toEqual(["Refazendo: Back, porque QA reprovou", "Back, rodada anterior: Entregou o relatório.", "sem hora, 2ª rodada"]);
    await clicar("Arrumar o login");
    expect(within(cartao("Arrumar o login")).getByText("há 5 min, 2ª rodada")).toBeTruthy();
  });

  test("os papéis na ordem das fases", async () => {
    const roles = [papel("qa", { label: "QA", phase: "Revisão" }), papel("front", { phase: "Construção" }), entregou("uiux", { label: "UI/UX", phase: "Design" })];
    await montar({ runs: [run({ ...falhou, roles })], terminais: [cto, terminal({ address: "t2", name: "login-front-claude", status: "blocked" })] });
    await clicar("Arrumar o login");
    expect(papeis()).toEqual(["UI/UX entregou sem hora", "Front esperando você", "QA sem relatório"]);
  });

  test("o núcleo recusar o que está à vista não é um erro da tela", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const { de } = await montar({ runs: [pronta], times_na_tela: () => { throw "fechando"; } });
    await passar(1000);
    expect(de("times_na_tela")).toHaveLength(1);
  });

  test("um líder vivo sem tarefa aparece, e o de uma tarefa que fechou é dito", async () => {
    const { emitir } = await montar();
    expect(bloco().getByRole("heading", { level: 2, name: "loja (CTO)" })).toBeTruthy();
    expect(bloco().getByText("Sem tarefas desde a última visita.")).toBeTruthy();
    await emitir("tarefas", { runs: [falhou] });
    await emitir("terminais", []);
    expect(bloco().getByText("líder fechado")).toBeTruthy();
    expect(bloco().queryByRole("button", { name: /^Abrir terminal/ })).toBeNull();
    await emitir("terminais", [{ ...cto, address: "t8", status: "idle" }]);
    expect(bloco().getByText("parado")).toBeTruthy();
    expect(linhas("Arrumar o login").pop()).toBe("sem hora, líder fechado");
  });
});

describe("a linha de fases", () => {
  const vivo = (role: string, status: string, nome = "vitrine") => terminal({ address: `${nome}-${role}`, name: `${nome}-${role}-claude`, status });
  const qa = { label: "QA", phase: "Revisão" };
  const com = (...roles: Run["roles"]) => run({ ...pronta, roles });

  test("um item por papel, na ordem das fases, com a cor e o estado escrito", async () => {
    const { emitir } = await montar({
      runs: [com(papel("qa", qa), entregou("back"), papel("front"), entregou("uiux", { label: "UI/UX", phase: "Design" }))],
      terminais: [cto, vivo("front", "working")],
    });
    expect(fases("Trocar a vitrine")).toEqual(["ok: UI/UX, entregou", "ok: Back, entregou", "roda: Front, trabalhando", "falta: QA, sem relatório"]);
    await emitir("terminais", [cto, vivo("front", "blocked")]);
    expect(fases("Trocar a vitrine")[2]).toBe("espera: Front, esperando você");
    // O item continua o mesmo quando ele entrega: é a cor dele que muda.
    const front = cartao("Trocar a vitrine").querySelectorAll(".fases > li")[2];
    await emitir("tarefas", { runs: [com(papel("qa", qa), entregou("back"), entregou("front"), entregou("uiux", { label: "UI/UX", phase: "Design" }))], lido_em: SEG });
    await emitir("terminais", [cto, vivo("front", "idle")]);
    expect(front.textContent).toBe("Front, entregou");
    expect((front as HTMLElement).dataset.fase).toBe("ok");
  });

  test("falhou: quem reprovou agora e quem parou sem entregar; a reprovação de antes não conta, nem é uma entrega", async () => {
    const { emitir } = await montar({ runs: [com(entregou("back"), entregou("qa", { ...qa, verdict: "REPROVADO" }))] });
    expect(fases("Trocar a vitrine")).toEqual(["ok: Back, entregou", "ruim: QA, reprovou"]);
    await emitir("tarefas", { runs: [com(papel("back"), entregou("front"))], lido_em: SEG });
    expect(fases("Trocar a vitrine")).toEqual(["ruim: Back, parou sem entregar", "ok: Front, entregou"]);
    await emitir("tarefas", { runs: [com(papel("back", { report: "back.md" }), entregou("qa", { ...qa, verdict: "REPROVADO", verdict_old: true }))], lido_em: SEG });
    await emitir("terminais", [cto, vivo("back", "working")]);
    expect(fases("Trocar a vitrine")).toEqual(["roda: Back, trabalhando", "falta: QA, reprovou na rodada anterior"]);
  });

  test("quem espera a escolha de um modelo ainda não tem terminal, e também espera a pessoa", async () => {
    const { emitir } = await montar({ runs: [com(entregou("back"), papel("front"))] });
    await emitir("limites", { ...semLimites, pendentes: [pendente({ terminal: "vitrine-front" })] });
    expect(fases("Trocar a vitrine")).toEqual(["ok: Back, entregou", "espera: Front, esperando você"]);
  });

  test("de todos os runs do cartão, sem repetir papel: vale o do mais novo", async () => {
    const fotos = run({ ...pronta, run: "vitrine-fotos", dir: "f", mtime: SEG - 100, roles: [papel("front"), papel("qa", qa)] });
    const base = com(entregou("front"), entregou("po", { label: "PO", phase: "Produto" }));
    await montar({ runs: [base, fotos], terminais: [cto, vivo("front", "working", "vitrine-fotos")] });
    expect(fases("Trocar a vitrine")).toEqual(["ok: PO, entregou", "roda: Front, trabalhando", "falta: QA, sem relatório"]);
  });

  test("quem ainda trabalha na parte antiga aparece trabalhando, mesmo já tendo entregado na nova", async () => {
    const fotos = run({ ...pronta, run: "vitrine-fotos", dir: "f", mtime: SEG - 100, roles: [entregou("front")] });
    await montar({ runs: [com(papel("front")), fotos], terminais: [cto, vivo("front", "working")] });
    expect(fases("Trocar a vitrine")).toEqual(["roda: Front, trabalhando"]);
  });

  test("duas tarefas de mesmo nome em projetos diferentes: o papel acende só na do líder que o abriu, também aberta", async () => {
    const PADARIA = "C:/projetos/padaria";
    const daLoja = com(papel("front"));
    const daPadaria = run({ ...daLoja, objetivo: "Trocar o balcão", folder: PADARIA, project: PADARIA, dir: `${PADARIA}/.herdr/runs/vitrine`, cto: { address: "t9", name: "cto-padaria" } });
    const outroCto = terminal({ address: "t9", name: "cto-padaria", template: "cto", cwd: PADARIA });
    await montar({ runs: [daLoja, daPadaria], terminais: [cto, outroCto, { ...vivo("front", "working"), parent: "t9", cwd: PADARIA }] });
    expect(fases("Trocar o balcão")).toEqual(["roda: Front, trabalhando"]);
    expect(fases("Trocar a vitrine")).toEqual(["ruim: Front, parou sem entregar"]);
    await clicar("Trocar a vitrine");
    expect(papeis()).toEqual(["Front sem relatório"]);
    expect(acoes("Trocar a vitrine")).toEqual([]);
  });

  test("quem parou numa tarefa mais velha que a do estado do cartão não aparece como falha de agora", async () => {
    const fotos = run({ ...pronta, run: "vitrine-fotos", dir: "f", mtime: SEG - 100, roles: [entregou("back")] });
    await montar({ runs: [com(entregou("back"), papel("qa", qa)), fotos] });
    expect(within(cartao("Trocar a vitrine")).getByText("Entregue")).toBeTruthy();
    expect(fases("Trocar a vitrine")).toEqual(["ok: Back, entregou", "falta: QA, rodada anterior"]);
  });

  test("a falha de uma parte antiga não é a de agora, também com alguém dela esperando a pessoa", async () => {
    const antiga = run({ ...falhou, roles: [papel("front"), ...falhou.roles] });
    const nova = run({ ...falhou, run: "login-fotos", mtime: SEG - 100, roles: [papel("back")] });
    const terminais = [cto, terminal({ address: "t2", name: "login-front-claude", status: "blocked" }), terminal({ address: "t3", name: "login-fotos-back-claude", status: "working" })];
    await montar({ runs: [nova, antiga], terminais });
    expect(fases("Arrumar o login")).toEqual(["roda: Back, trabalhando", "espera: Front, esperando você", "falta: QA, rodada anterior"]);
  });

  test("o estado de cada fase não depende da cor: um ícone por estado e o nome dele com o mouse em cima", async () => {
    await montar({
      runs: [com(entregou("po"), entregou("qa", { ...qa, verdict: "REPROVADO" }), papel("front"), papel("back"), papel("uiux"))],
      terminais: [cto, vivo("front", "working"), vivo("back", "blocked")],
    });
    const itens = [...cartao("Trocar a vitrine").querySelectorAll<HTMLElement>(".fases > li")];
    const icones = Object.fromEntries(itens.map((e) => [e.dataset.fase, e.querySelector("svg")?.innerHTML]));
    expect(new Set(Object.values(icones)).size).toBe(5);
    expect(itens.map((e) => e.title)).toEqual(expect.arrayContaining(["entregou", "reprovou", "trabalhando", "esperando você"]));
  });

  test("uma frente livre segue a ordem dela", async () => {
    const roles = [papel("roteiro", { phase: "Texto" }), entregou("pesquisa", { phase: "Busca" })];
    await montar({ runs: [run({ ...pronta, roles, fases: ["Busca", "Texto"] })], terminais: [cto, vivo("roteiro", "working")] });
    expect(fases("Trocar a vitrine")).toEqual(["ok: Pesquisa, entregou", "roda: Roteiro, trabalhando"]);
  });
});

describe("os botões de um cartão fechado", () => {
  const noTerminal = () => acoes("Trocar a vitrine").filter((nome) => nome!.startsWith("Terminal"));
  test("o terminal é o de quem espera a pessoa, antes de quem trabalha e de quem escreveu o retorno", async () => {
    const r = run({ ...pronta, roles: [entregou("back"), papel("front"), papel("qa", { label: "QA" })] });
    const t = (role: string, status: string) => terminal({ address: role, name: `vitrine-${role}-claude`, status });
    await montar({ runs: [r], terminais: [cto, t("back", "idle"), t("front", "working"), t("qa", "blocked")] });
    expect(noTerminal()).toEqual([expect.stringMatching(/^Terminal: QA/)]);
  });

  test("quem espera a escolha de um modelo não tem terminal: o cartão não oferece o de outro", async () => {
    const { emitir } = await montar({ runs: [run({ ...pronta, roles: [entregou("back"), papel("front")] })], terminais: [cto, terminal({ address: "b", name: "vitrine-back-claude", status: "idle" })] });
    await emitir("limites", { ...semLimites, pendentes: [pendente({ terminal: "vitrine-front" })] });
    expect(noTerminal()).toEqual([]);
  });

  const back = entregou("back", { report: relatorio, report_em: SEG - 60 });
  const vivo = (role: string, status: string) => terminal({ address: role, name: `vitrine-${role}-claude`, status });
  const vitrine = run({ ...pronta, roles: [back, papel("front")] });

  test("o relatório é o do retorno à vista, e o terminal, o de quem trabalha; nenhum deles abre o cartão", async () => {
    workerFalso();
    const { de } = await montar({ runs: [vitrine], terminais: [cto, vivo("back", "idle"), vivo("front", "working")], ler_relatorio: "# Pronto" });
    expect(acoes("Trocar a vitrine")).toEqual(["Terminal: Front, Trocar a vitrine, loja (CTO)", "Relatório: Back, Trocar a vitrine, loja (CTO)"]);
    await clicar(/^Terminal: /);
    expect(screen.getByRole("tab", { name: "Terminal: Front, Trocar a vitrine" })).toBeTruthy();
    await clicar(/^Relatório: /);
    expect(de("ler_relatorio")).toEqual([{ caminho: relatorio }]);
    expect(botao("Trocar a vitrine").getAttribute("aria-expanded")).toBe("false");
  });

  test("sem ninguém trabalhando, o terminal é o de quem escreveu o retorno, se ele está vivo", async () => {
    const { emitir } = await montar({ runs: [vitrine], terminais: [cto, vivo("back", "idle"), vivo("front", "idle")] });
    expect(acoes("Trocar a vitrine")[0]).toBe("Terminal: Back, Trocar a vitrine, loja (CTO)");
    await emitir("terminais", [cto, vivo("front", "idle")]);
    expect(acoes("Trocar a vitrine")).toEqual(["Relatório: Back, Trocar a vitrine, loja (CTO)"]);
  });

  test("sem o que abrir, o botão não existe", async () => {
    await montar({ runs: [run({ ...pronta, roles: [papel("front")] })] });
    expect(acoes("Trocar a vitrine")).toEqual([]);
  });

  test("o de um complemento leva o nome dele", async () => {
    const fotos = run({ ...pronta, run: "vitrine-fotos", dir: "f", objetivo: "Fotos novas", roles: [entregou("front", { report_em: SEG - 5 })] });
    await montar({ runs: [vitrine, fotos] });
    expect(acoes("Trocar a vitrine")).toEqual(["Relatório: Front, Fotos novas, loja (CTO)"]);
  });
});

describe("a última visita", () => {
  test("Marcar como visto guarda a hora e esconde o Entregue, mas não o Falhou", async () => {
    const { de } = await montar({ runs: [pronta, falhou] });
    await clicar(VISTO);
    expect(de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [falhou.dir] }]);
    expect(cartoes()).toEqual(["Arrumar o login"]);
    expect(bloco().getByText("Desde hoje às 10:00")).toBeTruthy();
  });

  test("uma última visita no futuro não esconde nada: valem as últimas 24 horas", async () => {
    const { de } = await montar({ runs: [pronta], ultima: SEG + 3600 });
    expect(bloco().getByText("Últimas 24 horas")).toBeTruthy();
    expect(cartoes()).toEqual(["Trocar a vitrine"]);
    await clicar(VISTO);
    expect(de("marcar_visto")).toHaveLength(1);
    expect(cartoes()).toEqual([]);
  });

  test("uma entrega não some enquanto a pessoa não marca, nem na primeira visita", async () => {
    const quase = run({ ...pronta, mtime: SEG - 86_000 });
    const { de, emitir } = await montar({ runs: [quase], ultima: null });
    expect(bloco().getByText("Últimas 24 horas")).toBeTruthy();
    await passar(3 * 3600_000);
    await emitir("tarefas", { runs: [quase], lido_em: SEG });
    fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Times/ })); });
    expect(cartoes()).toEqual(["Trocar a vitrine"]);
    expect(de("marcar_visto")).toEqual([]);
    await clicar(VISTO);
    expect(cartoes()).toEqual([]);
  });

  test("vale a hora da leitura que está na tela, não a do clique, também ao reabrir", async () => {
    const entregue = (nome: string, mtime: number) => run({ ...pronta, run: nome, grupo: nome, objetivo: nome, mtime });
    // Uma foi entregue meio segundo antes de a leitura começar, a outra só depois dela.
    const vista = entregue("vista", SEG + 100.5), nova = entregue("nova", SEG + 103);
    const { de, emitir } = await montar();
    await emitir("tarefas", { runs: [vista], lido_em: SEG + 100.9 });
    await passar(200_000);
    await clicar(VISTO);
    expect(de("marcar_visto")).toEqual([{ ate: SEG + 100.9, emAndamento: [] }]);
    expect(cartoes()).toEqual([]);
    await emitir("tarefas", { runs: [vista, nova], lido_em: SEG + 201 });
    expect(cartoes()).toEqual(["nova"]);
    cleanup();
    await montar({ runs: [vista, nova], ultima: SEG + 100.9 });
    expect(cartoes()).toEqual(["nova"]);
  });

  describe("o relatório já está gravado, mas o agente ainda trabalha quando a pessoa marca", () => {
    const back = (nome: string, status: string) => terminal({ address: nome, name: `${nome}-back-claude`, status });
    const entregue = run({ ...pronta, run: "caixa", grupo: "caixa", dir: "C:/projetos/loja/.herdr/runs/caixa", objetivo: "Fechar o caixa" });

    test("ele para: o cartão aparece como Entregue, também ao reabrir, e some no clique seguinte", async () => {
      const { de, emitir } = await montar({ runs: [pronta, entregue], terminais: [cto, back("vitrine", "working")] });
      expect(resumo()).toBe("1 rodando, 1 entregue");
      await clicar(VISTO);
      expect(cartoes()).toEqual(["Trocar a vitrine"]);
      await emitir("terminais", [cto, back("vitrine", "done")]);
      expect(cartoes()).toEqual(["Trocar a vitrine"]);
      expect(resumo()).toBe("1 entregue");
      const [{ ate, emAndamento }] = de("marcar_visto");
      cleanup();

      const salvo = { arranjo: null, ultima_visita: ate, em_andamento: emAndamento, projetos: [], responder_depois: {}, erro: null };
      const tarefas = { runs: [pronta, entregue], lido_em: SEG };
      const reaberto = nucleoFalso({
        estado_inicial: salvo, estado_atual: { ...tudoLido, terminais: [cto], tarefas }, marcar_visto: ({ ate }: { ate: number }) => ate,
      });
      await act(async () => { render(<App />); });
      await act(async () => { fireEvent.click(screen.getByTitle("Times")); });
      expect(cartoes()).toEqual(["Trocar a vitrine"]);
      await clicar(VISTO);
      expect(reaberto.de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [] }]);
      expect(cartoes()).toEqual([]);
    });

    test("um complemento sem terminar numa base entregue conta por si", async () => {
      const complemento = run({ ...pronta, run: "vitrine-fotos", dir: "C:/projetos/loja/.herdr/runs/vitrine-fotos", mtime: pronta.mtime - 60 });
      const { de, emitir } = await montar({ runs: [pronta, complemento], terminais: [cto, back("vitrine-fotos", "working")] });
      await clicar(VISTO);
      expect(de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [complemento.dir] }]);
      await emitir("terminais", [cto]);
      expect(cartoes()).toEqual(["Trocar a vitrine"]);
      await clicar(VISTO);
      expect(cartoes()).toEqual([]);
    });
  });

  test("clique duplo marca uma vez, e a marca vale com o bloco reaberto", async () => {
    let responder!: (hora: number) => void;
    const { de } = await montar({ runs: [pronta], marcar_visto: () => new Promise((r) => { responder = r; }) });
    await clicar(VISTO);
    await clicar(VISTO);
    expect(de("marcar_visto")).toHaveLength(1);
    await act(async () => responder(SEG));
    fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Times/ })); });
    expect(cartoes()).toEqual([]);
  });

  test("sem conseguir salvar, nada some e o erro aparece", async () => {
    const nucleo = await montar({ runs: [pronta], marcar_visto: () => { throw "Disco cheio."; } });
    await clicar(VISTO);
    expect(cartoes()).toEqual(["Trocar a vitrine"]);
    expect(bloco().getByRole("alert").textContent).toContain("Disco cheio.");
    nucleo.respostas.marcar_visto = () => SEG;
    await clicar(VISTO);
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  test("nenhum evento nem relógio marca como visto", async () => {
    const { chamadas, emitir } = await montar({ runs: [pronta] });
    for (let i = 0; i < 5; i++) await emitir("tarefas", { runs: [pronta] });
    await passar(120_000);
    expect(chamadas.map(([c]) => c).filter((c) => !c.startsWith("plugin:event|")).sort()).toEqual(["estado_atual", "procurar_atualizacao"]);
  });
});

describe("as entregas já vistas", () => {
  const MOSTRAR = "Mostrar: entregas já vistas, loja (CTO)";

  test("Marcar como visto diz quantas saíram, e Mostrar as traz com os relatórios", async () => {
    workerFalso();
    const { de } = await montar({ runs: [pronta, falhou], ler_relatorio: "# Pronto" });
    expect(texto()).not.toContain("já vista");
    await clicar(VISTO);
    expect(cartoes()).toEqual(["Arrumar o login"]);
    expect(texto()).toContain("1 entrega já vista");
    await clicar(MOSTRAR);
    expect(cartoes()).toEqual(["Arrumar o login", "Trocar a vitrine"]);
    await clicar("Trocar a vitrine");
    await clicar(/^Abrir relatório/);
    // Antes dele, ao abrir a tarefa, o pedido do papel.
    expect(de("ler_relatorio")).toEqual([{ caminho: "back.task.md" }, { caminho: relatorio }]);
    await clicar("Esconder: entregas já vistas, loja (CTO)");
    expect(cartoes()).toEqual(["Arrumar o login"]);
  });

  test("vale para o que sumiu ao fechar o Dux, também com o líder fechado", async () => {
    const forno = run({ ...pronta, run: "forno", grupo: "forno", dir: "d", objetivo: "Trocar o forno" });
    await montar({ runs: [pronta, forno], terminais: [], ultima: SEG });
    expect(cartoes()).toEqual([]);
    expect(bloco().getByText("Nada novo desde a última visita.")).toBeTruthy();
    expect(texto()).toContain("2 entregas já vistas");
    await clicar(MOSTRAR);
    expect(cartoes()).toEqual(["Trocar a vitrine", "Trocar o forno"]);
  });
});

test("Marcar como visto só aparece com algum time na lista", async () => {
  const { emitir } = await montar({ terminais: [] });
  expect(bloco().queryByRole("button", { name: VISTO })).toBeNull();
  await emitir("terminais", [cto]);
  expect(botao(VISTO)).toBeTruthy();
});

describe("tirar um projeto da lista", () => {
  const TIRAR = "Tirar da lista: loja e frentes, loja (CTO)";
  const tirados = { "c:/projetos/loja": AGORA };

  test("some, com Desfazer até a próxima mudança", async () => {
    const outra = run({ ...falhou, run: "forno", grupo: "forno", dir: "C:/projetos/padaria/.herdr/runs/forno", objetivo: "Trocar o forno", project: "C:/projetos/padaria" });
    const { de, emitir } = await montar({ runs: [pronta, outra], terminais: [] });
    await clicar(TIRAR);
    expect(de("tirar_projeto")).toEqual([{ pasta: pronta.project }]);
    await emitir("tirados", tirados);
    expect(cartoes()).toEqual(["Trocar o forno"]);
    expect(texto()).toContain("loja saiu da lista.");
    await clicar("Desfazer: loja");
    expect(de("devolver_projeto")).toEqual([{ pasta: pronta.project }]);
    await emitir("tirados", {});
    expect(cartoes()).toEqual(["Trocar o forno", "Trocar a vitrine"]);
    expect(texto()).not.toContain("saiu da lista");

    await clicar(TIRAR);
    await emitir("tirados", tirados);
    await clicar("Tirar da lista: padaria e frentes, padaria (CTO)");
    await emitir("tirados", { ...tirados, "c:/projetos/padaria": AGORA });
    expect(bloco().getAllByRole("button", { name: /^Desfazer/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Desfazer: padaria"]);
    // Um líder novo trouxe de volta: não há o que desfazer.
    await emitir("tirados", tirados);
    expect(bloco().queryByRole("button", { name: /^Desfazer/ })).toBeNull();
  });

  test("já tirado ao abrir não aparece, e um com líder vivo não tem o botão", async () => {
    await montar({ runs: [pronta], terminais: [], estado_atual: { ...tudoLido, tarefas: { runs: [pronta], lido_em: SEG }, tirados } });
    expect(cartoes()).toEqual([]);
    expect(bloco().queryByRole("button", { name: /^Desfazer/ })).toBeNull();
    cleanup();
    await montar({ runs: [pronta] });
    expect(cartoes()).toEqual(["Trocar a vitrine"]);
    expect(bloco().queryByRole("button", { name: /^Tirar/ })).toBeNull();
  });

  test("o foco vai para o Desfazer, mas não sai de onde a pessoa já está", async () => {
    const { emitir } = await montar({ runs: [pronta], terminais: [] });
    botao(TIRAR).focus();
    await clicar(TIRAR);
    await emitir("tirados", tirados);
    expect(document.activeElement).toBe(botao("Desfazer: loja"));
    await clicar("Desfazer: loja");
    await emitir("tirados", {});
    await clicar(TIRAR);
    const outro = screen.getByRole("button", { name: "Fechar Times" });
    outro.focus();
    await emitir("tirados", tirados);
    expect(document.activeElement).toBe(outro);
  });

  test("sem conexão não há o botão: ninguém sabe se há um líder", async () => {
    const { emitir } = await montar({ runs: [pronta], terminais: [] });
    expect(botao(TIRAR)).toBeTruthy();
    await emitir("conexao", { ok: false, erro: "caiu" });
    expect(bloco().queryByRole("button", { name: /^Tirar/ })).toBeNull();
  });

  test("sem conseguir salvar, diz", async () => {
    await montar({ runs: [pronta], terminais: [], tirar_projeto: () => { throw "Disco cheio."; } });
    await clicar(TIRAR);
    expect(bloco().getByRole("alert").textContent).toContain("Disco cheio.");
  });
});

test("Marcar como visto, que não tem volta, recusa um clique que já estava a caminho; o teclado não", async () => {
  const { de } = await montar({ runs: [pronta] });
  await act(async () => { fireEvent.click(botao(VISTO), { detail: 1 }); });
  expect(de("marcar_visto")).toEqual([]);
  expect(texto()).toContain("Espere um instante e clique de novo.");
  await clicar(VISTO);
  expect(de("marcar_visto")).toHaveLength(1);
});

describe("fechar o Dux conta como visita", () => {
  const foco = (tem: boolean) => {
    vi.spyOn(document, "hasFocus").mockReturnValue(tem);
    fireEvent(window, new Event(tem ? "focus" : "blur"));
  };
  beforeEach(() => foco(true));

  test("diz ao núcleo o que ficou à vista, com os dados do clique, sem mudar a tela", async () => {
    const { de, emitir } = await montar({ runs: [pronta, falhou] });
    await passar(999);
    expect(de("times_na_tela")).toEqual([]);
    await passar(1);
    expect(de("times_na_tela")).toEqual([{ ate: SEG, emAndamento: [falhou.dir] }]);
    // O relógio da tela não repete o mesmo.
    await passar(30_000);
    expect(de("times_na_tela")).toHaveLength(1);
    await emitir("tarefas", { runs: [pronta], lido_em: SEG + 60 });
    await passar(1000);
    expect(de("times_na_tela")[1]).toEqual({ ate: SEG + 60, emAndamento: [] });
    expect(de("marcar_visto")).toEqual([]);
    expect(cartoes()).toEqual(["Trocar a vitrine"]);
    expect(bloco().getByText("Desde ontem às 18:40")).toBeTruthy();
  });

  test("sem o foco não conta; voltando a ele, conta o que está na tela", async () => {
    foco(false);
    const { de, emitir } = await montar({ runs: [falhou] });
    await passar(5000);
    foco(true);
    await passar(500);
    // Uma passada rápida não é ver.
    foco(false);
    await passar(5000);
    expect(de("times_na_tela")).toEqual([]);
    await emitir("tarefas", { runs: [pronta], lido_em: SEG + 60 });
    foco(true);
    await passar(1000);
    expect(de("times_na_tela")).toEqual([{ ate: SEG + 60, emAndamento: [] }]);
  });

  test("numa aba escondida ou com o bloco fechado não conta", async () => {
    const guardado = tresBlocos();
    // Times atrás de Limites, no mesmo grupo.
    const [esquerda, direita] = guardado.grid.root.data as { data: object }[];
    (esquerda.data as object[]).pop();
    direita.data = { id: "times", views: ["times", "limites"], activeView: "limites" };
    const { de, emitir } = await montar({ runs: [pronta], salvo: guardado });
    await passar(5000);
    expect(de("times_na_tela")).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Times/ })); });
    await passar(1000);
    expect(de("times_na_tela")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
    await emitir("tarefas", { runs: [pronta], lido_em: SEG + 60 });
    await passar(5000);
    expect(de("times_na_tela")).toHaveLength(1);
  });

  test("com os cartões fora da vista não conta; quando um aparece, sim", async () => {
    let mostrar = (_: boolean) => {};
    vi.stubGlobal("IntersectionObserver", class {
      alvos: Element[] = [];
      constructor(aoMudar: (vistos: object[]) => void) { mostrar = (isIntersecting) => aoMudar(this.alvos.map((target) => ({ target, isIntersecting }))); }
      observe(alvo: Element) { this.alvos.push(alvo); }
      disconnect() {}
    });
    const { de } = await montar({ runs: [pronta] });
    await passar(5000);
    expect(de("times_na_tela")).toEqual([]);
    mostrar(true);
    await passar(999);
    mostrar(false);
    await passar(5000);
    expect(de("times_na_tela")).toEqual([]);
    mostrar(true);
    await passar(1000);
    expect(de("times_na_tela")).toHaveLength(1);
  });

  test("com erro de leitura ou sem tarefas lidas não conta", async () => {
    const { de, emitir } = await montar({ estado_atual: { ...tudoLido, tarefas: { erro: "Falta o Python." } } });
    await passar(5000);
    await emitir("tarefas", { runs: [pronta], lido_em: SEG });
    await emitir("tarefas", { erro: "O herdr-runs não respondeu." });
    await passar(5000);
    expect(de("times_na_tela")).toEqual([]);
    await emitir("tarefas", { runs: [pronta], lido_em: SEG + 60 });
    await passar(1000);
    expect(de("times_na_tela")).toEqual([{ ate: SEG + 60, emAndamento: [] }]);
  });
});

describe("abrir", () => {
  test("todas começam fechadas, e a escolha da pessoa fica", async () => {
    await montar({ runs: [pronta, falhou] });
    const aberto = (nome: string) => botao(nome).getAttribute("aria-expanded");
    expect([aberto("Trocar a vitrine"), aberto("Arrumar o login")]).toEqual(["false", "false"]);
    expect(papeis()).toEqual([]);
    await clicar("Trocar a vitrine");
    await clicar("Arrumar o login");
    await clicar("Arrumar o login");
    expect(papeis()).toEqual(["Back entregou sem hora"]);
    fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Times/ })); });
    expect([aberto("Trocar a vitrine"), aberto("Arrumar o login")]).toEqual(["true", "false"]);
  });

  test("o relatório de um papel, e o terminal de um papel ou líder vivo", async () => {
    workerFalso();
    const back = terminal({ address: "t2", name: "vitrine-back-claude", status: "idle" });
    await montar({ runs: [pronta], terminais: [cto, back], ler_relatorio: "# Pronto" });
    await clicar("Trocar a vitrine");
    await clicar("Abrir terminal: loja (CTO)");
    expect(screen.getByRole("tab", { name: "Terminal: CTO, cto-loja" })).toBeTruthy();
    await clicar("Abrir terminal: Back, Trocar a vitrine, loja (CTO)");
    expect(screen.getByRole("tab", { name: "Terminal: Back, Trocar a vitrine" })).toBeTruthy();
    await clicar("Abrir relatório: Back, Trocar a vitrine, loja (CTO)");
    const aba = within(screen.getByRole("tabpanel", { name: "Back, Trocar a vitrine" }));
    // O time à vista, e o caminho a um passo do mouse.
    expect(aba.getByText("loja (CTO)").title).toBe(relatorio);
    expect(aba.queryByText(relatorio)).toBeNull();
    expect(aba.getByRole("heading", { name: "Pronto" })).toBeTruthy();
  });

  test("sem relatório e sem terminal não há botão", async () => {
    await montar({ runs: [run({ ...falhou, roles: [papel("front")] })], terminais: [] });
    await clicar("Arrumar o login");
    expect(papeis()).toEqual(["Front sem relatório"]);
    expect(bloco().getAllByRole("button").map((b) => b.textContent)).toEqual(["Marcar como visto", "Tirar da lista", "Arrumar o login"]);
  });
});

describe("os retornos de cada tarefa", () => {
  const back = entregou("back", { report: relatorio, report_em: SEG - 7200, excerpt: ["## Resumo", "- Vitrine nova no ar."] });
  const front = entregou("front", { report_em: SEG - 240, excerpt: ["Fotos **trocadas**."] });
  const com = (...roles: Run["roles"]) => run({ ...pronta, roles });
  const novos = () => bloco().queryAllByText("Novo").length;

  test("fechada, diz o retorno mais novo, a hora dele e se ele é novo", async () => {
    const { emitir } = await montar({ runs: [com(back, front)] });
    expect(linhas("Trocar a vitrine")).toEqual(["Front Fotos trocadas.", "Novo há 4 min"]);
    await emitir("tarefas", { runs: [com({ ...back, report_em: ONTEM })], lido_em: SEG });
    expect(linhas("Trocar a vitrine")).toEqual(["Back Vitrine nova no ar.", "ontem às 18:40"]);
  });

  test("sem a hora do relatório, ou com uma no futuro, o retorno diz isso e continua à vista", async () => {
    const { emitir } = await montar({ runs: [com({ ...back, report_em: undefined })] });
    expect(linhas("Trocar a vitrine")).toEqual(["Back Vitrine nova no ar.", "sem hora"]);
    await emitir("tarefas", { runs: [com({ ...back, report_em: SEG + 7200 })], lido_em: SEG });
    expect(linhas("Trocar a vitrine")).toEqual(["Back Vitrine nova no ar.", "sem hora"]);
    await clicar("Trocar a vitrine");
    expect(papeis()).toEqual(["Back entregou sem hora"]);
  });

  test("um começo de relatório estranho não derruba a lista", async () => {
    await montar({ runs: [falhou, com({ ...back, excerpt: { linhas: 3 } as unknown as string[] })] });
    expect(bloco().queryByRole("alert")).toBeNull();
    expect(cartoes()).toEqual(["Trocar a vitrine", "Arrumar o login"]);
    expect(linhas("Trocar a vitrine")).toEqual(["Back Entregou o relatório.", "Novo hoje às 08:00"]);
  });

  test("fechada, o motivo vem antes e sem etiqueta, e o Novo fica com o retorno que é novo", async () => {
    const qa = entregou("qa", { label: "QA", phase: "Revisão", verdict: "REPROVADO", report_em: SEG - 60 });
    const { emitir } = await montar({ runs: [com(back, qa)] });
    expect(linhas("Trocar a vitrine")).toEqual(["QA reprovou", "QA Entregou o relatório.", "Novo há 1 min"]);
    await emitir("terminais", [cto, terminal({ address: "t2", name: "vitrine-back-claude", status: "blocked", status_msg: "answer: Posso publicar?" })]);
    expect(linhas("Trocar a vitrine")).toEqual(["Posso publicar?", "QA Entregou o relatório.", "Novo há 1 min"]);
  });

  test("fechada, o motivo aparece em qualquer estado, não só quando algo deu errado", async () => {
    const qa = entregou("qa", { label: "QA", phase: "Revisão", report_em: ONTEM });
    const { emitir } = await montar({ runs: [com(back, qa)] });
    expect(texto()).toContain("Em revisão");
    expect(linhas("Trocar a vitrine")[0]).toBe("QA entregou sem veredito");
    await emitir("limites", { ...semLimites, pendentes: [pendente({ terminal: "vitrine-front", escolha: "esperar" })] });
    await emitir("tarefas", { runs: [com(back, papel("front"))], lido_em: SEG });
    expect(linhas("Trocar a vitrine")).toEqual(["esperando o limite voltar", "Back Vitrine nova no ar.", "Novo hoje às 08:00"]);
  });

  test("fechada e sem retorno, diz quem trabalha", async () => {
    const trabalha = (role: string, i: number) => terminal({ address: `t${i}`, name: `vitrine-${role}-claude`, status: "working" });
    await montar({ runs: [com(papel("back"), papel("front"), papel("qa", { label: "QA" }))], terminais: [cto, trabalha("back", 2), trabalha("front", 3)] });
    expect(linhas("Trocar a vitrine")).toEqual(["Back e Front trabalhando", "há 2 h"]);
  });

  test("aberta, cada papel tem o Novo, a hora e o texto dele, e a linha do último some", async () => {
    await montar({ runs: [com({ ...back, report_em: ONTEM }, front, papel("qa", { label: "QA" }))] });
    await clicar("Trocar a vitrine");
    expect(linhas("Trocar a vitrine")).toEqual([]);
    expect(papeis()).toEqual(["Front entregou Novo há 4 min", "Back entregou ontem às 18:40", "QA sem relatório"]);
    expect(bloco().getByText("Vitrine nova no ar.")).toBeTruthy();
    expect(bloco().getByText("Fotos trocadas.")).toBeTruthy();
  });

  test("aberta, os retornos vêm do mais novo ao mais velho, e quem não tem um vem depois, na ordem das fases", async () => {
    const roles = [papel("qa", { label: "QA", phase: "Revisão" }), entregou("devops"), papel("po", { label: "PO", phase: "Produto" }), back, front];
    await montar({ runs: [com(...roles)] });
    await clicar("Trocar a vitrine");
    expect(papeis().map((p) => p.split(" ")[0])).toEqual(["Front", "Back", "Devops", "PO", "QA"]);
  });

  test("um retorno de rodada anterior diz isso, uma vez só, também com o papel trabalhando de novo", async () => {
    const { emitir } = await montar({ runs: [com({ ...back, fresh: false })] });
    expect(linhas("Trocar a vitrine")).toEqual(["parou sem entregar: Back", "Back, rodada anterior: Vitrine nova no ar.", "Novo hoje às 08:00"]);
    await clicar("Trocar a vitrine");
    expect(papeis()).toEqual(["Back rodada anterior Novo hoje às 08:00"]);
    await emitir("terminais", [cto, terminal({ address: "t2", name: "vitrine-back-claude", status: "working" })]);
    expect(papeis()).toEqual(["Back trabalhando Novo rodada anterior hoje às 08:00"]);
    await clicar("Trocar a vitrine");
    expect(linhas("Trocar a vitrine")).toEqual(["Back, rodada anterior: Vitrine nova no ar.", "Novo hoje às 08:00"]);
  });

  test("Marcar como visto apaga os Novo; nem abrir, nem o relógio, nem uma leitura apagam", async () => {
    const runs = [run({ ...falhou, roles: [entregou("qa", { label: "QA", phase: "Revisão", verdict: "REPROVADO", report_em: SEG - 60 })] })];
    const { emitir } = await montar({ runs });
    await clicar("Arrumar o login");
    await clicar("Arrumar o login");
    await passar(600_000);
    await emitir("tarefas", { runs, lido_em: SEG });
    expect(novos()).toBe(1);
    await clicar(VISTO);
    expect(cartoes()).toEqual(["Arrumar o login"]);
    expect(novos()).toBe(0);
  });
});

describe("quando falta dado", () => {
  describe("o herdr-runs só devolve as 8 tarefas mais novas", () => {
    const varias = (n: number, r: Partial<Run> = {}) =>
      Array.from({ length: n }, (_, i) => run({ ...pronta, run: `t${i}`, grupo: `t${i}`, dir: `d${i}`, ...r }));
    const AVISO = "Mostrando só as 8 tarefas mais novas. Pode haver outras mais antigas.";

    test("com 8 diz que pode haver outras; 7 e as arquivadas, não", async () => {
      const { emitir } = await montar({ runs: varias(8) });
      expect(bloco().getByText(AVISO)).toBeTruthy();
      await emitir("tarefas", { runs: [...varias(7), ...varias(5, { archived: true })], lido_em: SEG });
      expect(bloco().queryByText(AVISO)).toBeNull();
      await emitir("tarefas", { runs: varias(9), lido_em: SEG });
      expect(bloco().getByText(AVISO)).toBeTruthy();
    });

    test("sem nada novo entre elas, não diz que não há nada novo", async () => {
      const { emitir } = await montar({ runs: varias(8, { mtime: 10 }), terminais: [] });
      expect(bloco().getByText(AVISO)).toBeTruthy();
      expect(texto()).not.toContain("Nada novo");
      // Nem que o líder está sem tarefas.
      await emitir("terminais", [cto]);
      expect(texto()).not.toContain("Sem tarefas");
    });
  });

  describe("a pasta de um projeto sumiu", () => {
    const LOJA = "C:/projetos/loja", AVISO = "Não achei a pasta de loja.", TIRAR = "Tirar da lista: loja e frentes, pasta que não achei";

    test("diz qual, sem dizer que não há time nem nada novo", async () => {
      const { emitir } = await montar({ terminais: [] });
      expect(texto()).toContain("Nenhum time ainda.");
      await emitir("tarefas", { runs: [], ausentes: [LOJA, "C:\\projetos\\Padaria Ção\\"], lido_em: SEG });
      expect(texto()).toContain(AVISO);
      expect(texto()).toContain("Não achei a pasta de Padaria Ção.");
      expect(texto()).not.toMatch(/Nenhum time|Nada novo/);
      await emitir("tarefas", { runs: [run({ ...pronta, mtime: 10 })], ausentes: [LOJA], lido_em: SEG });
      expect(texto()).not.toContain("Nada novo");
      // As tarefas que ele tem em worktrees continuam à vista.
      await emitir("tarefas", { runs: [pronta], ausentes: [LOJA], lido_em: SEG });
      expect(cartoes()).toEqual(["Trocar a vitrine"]);
      expect(texto()).toContain(AVISO);
      await emitir("tarefas", { runs: [], ausentes: [], lido_em: SEG });
      expect(texto()).toContain("Nenhum time ainda.");
    });

    test("uma leitura que falha não esquece o aviso", async () => {
      const { emitir } = await montar({ terminais: [] });
      await emitir("tarefas", { runs: [], ausentes: [LOJA], lido_em: SEG });
      await emitir("tarefas", { erro: "sem Python" });
      expect(texto()).toContain(AVISO);
    });

    test("dá para tirar da lista por ali, com Desfazer", async () => {
      const { de, emitir } = await montar({ terminais: [] });
      await emitir("tarefas", { runs: [], ausentes: [LOJA], lido_em: SEG });
      await clicar(TIRAR);
      expect(de("tirar_projeto")).toEqual([{ pasta: LOJA }]);
      await emitir("tirados", { "c:/projetos/loja": AGORA });
      expect(texto()).not.toContain(AVISO);
      expect(botao("Desfazer: loja")).toBeTruthy();
      cleanup();
      // Com um líder vivo nela, não.
      await montar({ estado_atual: { ...tudoLido, terminais: [cto], tarefas: { runs: [], ausentes: [LOJA], lido_em: SEG } } });
      expect(texto()).toContain(AVISO);
      expect(bloco().queryByRole("button", { name: /^Tirar/ })).toBeNull();
      cleanup();
      // Nem com uma tarefa numa worktree ainda rodando.
      const front = terminal({ address: "t2", name: "login-front-claude", status: "working" });
      const rodando = run({ ...falhou, roles: [papel("front")] });
      await montar({ estado_atual: { ...tudoLido, terminais: [front], tarefas: { runs: [rodando], ausentes: [LOJA], lido_em: SEG } } });
      expect(texto()).toContain(AVISO);
      expect(bloco().queryByRole("button", { name: /^Tirar/ })).toBeNull();
    });
  });

  test("um líder gravado como null não derruba a tela", async () => {
    await montar({ runs: [{ ...pronta, cto: null }], terminais: [] });
    expect(bloco().getByRole("heading", { level: 2, name: "loja" })).toBeTruthy();
    expect(cartoes()).toEqual(["Trocar a vitrine"]);
  });

  test("carregando, depois vazio", async () => {
    const { emitir } = await montar({ estado_atual: {} });
    expect(texto()).toContain("Lendo as tarefas dos times…");
    expect(bloco().queryByRole("button", { name: VISTO })).toBeNull();
    await emitir("tarefas", { runs: [pronta] });
    // Sem os terminais, toda tarefa em andamento pareceria parada.
    expect(cartoes()).toEqual([]);
    await emitir("terminais", []);
    expect(cartoes()).toEqual(["Trocar a vitrine"]);
    await emitir("tarefas", { runs: [run({ ...pronta, mtime: 10 })] });
    expect(bloco().getByText("Nada novo desde a última visita.")).toBeTruthy();
    await emitir("tarefas", { runs: [] });
    expect(texto()).toContain("Nenhum time ainda.");
  });

  test("um erro mostra a mensagem e Tentar de novo, com o último dado marcado como antigo", async () => {
    const { de, emitir } = await montar({ runs: [falhou] });
    await emitir("tarefas", { erro: "O herdr-runs não respondeu." });
    expect(bloco().getByRole("alert").textContent).toContain("O herdr-runs não respondeu.");
    expect(cartoes()).toEqual(["Arrumar o login"]);
    expect(texto()).toContain("da última leitura que deu certo");
    // Marca só o que está na tela: a hora é a da leitura boa.
    await passar(60_000);
    await clicar(VISTO);
    expect(de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [falhou.dir] }]);
    await clicar(/^Tentar de novo/);
    expect(de("tentar_de_novo")).toEqual([{ qual: "tarefas" }]);
    await emitir("tarefas", { runs: [falhou] });
    expect(bloco().queryByRole("alert")).toBeNull();
    expect(texto()).not.toContain("da última leitura");
  });

  test("um erro sem nenhum dado não diz que está vazio nem carregando", async () => {
    await montar({ estado_atual: { ...tudoLido, tarefas: { erro: "Falta o Python." } } });
    expect(bloco().getByRole("alert").textContent).toContain("Falta o Python.");
    expect(texto()).not.toMatch(/Nenhum|Nada novo|Lendo|última leitura/);
    expect(bloco().queryByRole("button", { name: VISTO })).toBeNull();
  });

  test("sem conexão, o estado dos agentes é o último que se sabia", async () => {
    const { emitir } = await montar({ runs: [falhou] });
    await emitir("conexao", { ok: false, erro: "O Herdr core está parado." });
    expect(bloco().getByRole("alert").textContent).toContain("O Herdr core está parado.");
    expect(cartoes()).toEqual(["Arrumar o login"]);
  });

  test.each<[string, Inicio]>([
    ["Nenhum time ainda. Ele aparece quando um líder abre no Herdr.", { terminais: [] }],
    ["Nada novo desde a última visita.", { terminais: [], runs: [{ ...pronta, mtime: ONTEM - 60 }] }],
    ["Sem tarefas desde a última visita.", {}],
  ])("sem conexão, não diz “%s”", async (frase, inicio) => {
    const { emitir } = await montar(inicio);
    expect(bloco().getByText(frase)).toBeTruthy();
    await emitir("conexao", { ok: false, erro: "O Herdr core está parado." });
    expect(bloco().queryByText(frase)).toBeNull();
    expect(bloco().getByText("O estado dos agentes é o último que se sabia.")).toBeTruthy();
    await emitir("conexao", { ok: true, erro: null });
    expect(bloco().getByText(frase)).toBeTruthy();
  });

  test("sem conexão desde o começo, não inventa o estado das tarefas", async () => {
    await montar({ estado_atual: { ...tudoLido, terminais: null, conexao: { ok: false, erro: "Parado." }, tarefas: { runs: [falhou] } } });
    expect(cartoes()).toEqual([]);
    expect(texto()).not.toMatch(/Nenhum|Nada novo|Lendo/);
  });
});

test("a falta do resumo só é dita com o líder do time livre, ou fechado", async () => {
  const { emitir } = await montar({ runs: [run({ ...pronta, resumo: null })] });
  await clicar("Trocar a vitrine");
  const vistos = [texto().includes("O líder não escreveu um resumo.")];
  for (const terminais of [[{ ...cto, status: "idle" }], []]) {
    await emitir("terminais", terminais);
    vistos.push(texto().includes("O líder não escreveu um resumo."));
  }
  expect(vistos).toEqual([false, true, true]);
});
