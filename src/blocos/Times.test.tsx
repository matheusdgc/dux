import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { entregou, papel, pendente, run, terminal, usoDe } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import App from "../App";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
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
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}} ultimaVisita={ultima}><Arranjo salvo={salvo} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>);
  });
  return nucleo;
}
const bloco = () => within(screen.getByRole("tabpanel", { name: "Times" }));
const texto = () => screen.getByRole("tabpanel", { name: "Times" }).textContent!;
const botao = (nome: string | RegExp) => bloco().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const lista = () => [...document.querySelectorAll<HTMLElement>(".linha-do-time")];
/** O nome de cada linha da lista, na ordem. */
const linhas = () => lista().map((li) => li.querySelector("b")!.textContent);
const linha = (nome: string) => lista().find((li) => li.querySelector("b")!.textContent === nome)!;
const escolher = (nome: string) => act(async () => { fireEvent.click(linha(nome).querySelector("button")!); });
/** O que uma linha diz embaixo do nome, e a hora dela. */
const dito = (nome: string) => [".dito", ".hora"].map((c) => linha(nome).querySelector(c)?.textContent!.trim());
const detalhe = () => within(bloco().getByRole("region", { name: "Tarefa escolhida" }));
const nome = () => detalhe().queryByRole("heading", { level: 2 })?.textContent;
/** O que o detalhe diz antes do plano: o time e a situação, o motivo e o retorno mais novo. */
const cabeca = () => [...document.querySelectorAll(".corpo > p")].map((e) => e.textContent!.trim());
const resumo = () => document.querySelector(".resumo")?.textContent!.trim();
/** O alto de um time numa linha: a letra, o nome, o modelo e o estado, como um leitor de tela os lê. */
const doLider = (nome: string) => bloco().getByRole("region", { name: nome }).querySelector(".nome-do-time")!.textContent!.replace(/^./, "").replace(/\s+/g, " ").trim();
/** Quem aparece embaixo de uma tarefa, na lista. */
const quem = (nome: string) => [...linha(nome).querySelectorAll("li")].map((li) => li.textContent!.replace(/\s+/g, " ").trim());
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A linha de cada papel da tarefa escolhida, sem o texto do retorno nem os botões. */
const papeis = () => [...document.querySelectorAll(".papel")].map((e) => e.textContent!.trim());
const abrirPapel = (papel: string) => act(async () => {
  fireEvent.click([...document.querySelectorAll<HTMLElement>(".papel")].find((e) => e.querySelector("b")!.textContent === papel)!);
});
/** Os botões do detalhe que abrem outro bloco. */
const acoes = () => detalhe().queryAllByRole("button").map((b) => b.getAttribute("aria-label")).filter((n) => n?.startsWith("Abrir"));
const VISTO = /^Marcar como visto/;

describe("o que mudou", () => {
  test("cada time com o líder, o resumo e uma linha por tarefa", async () => {
    await montar({ runs: [pronta, falhou] });
    expect(bloco().getByText("Desde ontem às 18:40")).toBeTruthy();
    const time = within(bloco().getByRole("region", { name: "loja (CTO)" }));
    expect(time.getByRole("heading", { level: 2, name: "loja (CTO)" })).toBeTruthy();
    expect(doLider("loja (CTO)")).toBe("loja (CTO), Claude, trabalhando");
    expect(resumo()).toBe("1 falhou, 1 entregue");
    expect(linhas()).toEqual(["Arrumar o login", "Trocar a vitrine"]);
    expect([dito("Arrumar o login"), dito("Trocar a vitrine")]).toEqual([["falhou", "há 5 min"], ["entregue", "há 2 h"]]);
    expect(cabeca()).toEqual(["loja (CTO), falhou, sem hora", "QA reprovou", "QA Entregou o relatório."]);
  });

  test("dois runs do mesmo grupo viram uma linha só, e o detalhe traz o complemento embaixo da base", async () => {
    const complemento = run({ ...pronta, run: "vitrine-fotos", objetivo: "Fotos novas na vitrine", mtime: SEG - 100, roles: [papel("front")] });
    const front = terminal({ address: "t2", name: "vitrine-fotos-front-claude", status: "working" });
    await montar({ runs: [complemento, pronta], terminais: [cto, front] });
    expect([linhas(), nome()]).toEqual([["Trocar a vitrine"], "Trocar a vitrine"]);
    expect(resumo()).toBe("1 rodando");
    expect(detalhe().getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Tarefa inicial", "Fotos novas na vitrine"]);
    expect(texto()).toMatch(/Tarefa inicial.*Entregue.*Back entregou.*Fotos novas.*Rodando.*Front trabalhando/);
  });

  test("a rodada e o motivo de quem refaz", async () => {
    const refaz = run({
      ...falhou, roles: [papel("back", { rounds: 1, report: "back.md" }), entregou("qa", { label: "QA", phase: "Revisão", verdict: "REPROVADO", verdict_old: true })],
      refazendo: { quem: ["back"], por: ["qa"] },
    });
    await montar({ runs: [refaz], terminais: [cto, terminal({ address: "t2", name: "login-back-claude", status: "working" })] });
    expect(dito("Arrumar o login")[0]).toBe("Back refazendo");
    expect(cabeca()).toEqual(["loja (CTO), refazendo, com o Back, sem hora, 2ª rodada", "Refazendo: Back, porque QA reprovou", "Back, rodada anterior: Entregou o relatório."]);
  });

  test("os papéis na ordem das fases, e quem espera ou parou sem entregar diz isso", async () => {
    const roles = [papel("qa", { label: "QA", phase: "Revisão" }), papel("front", { phase: "Construção" }), entregou("uiux", { label: "UI/UX", phase: "Design" })];
    const { emitir } = await montar({ runs: [run({ ...falhou, roles })], terminais: [cto, terminal({ address: "t2", name: "login-front-claude", status: "blocked" })] });
    expect(papeis()).toEqual(["UI/UX entregou sem hora", "Front esperando você", "QA sem relatório"]);
    await emitir("tarefas", { runs: [run({ ...falhou, roles: [papel("front"), entregou("back")] })], lido_em: SEG });
    await emitir("terminais", [cto]);
    expect(papeis()).toEqual(["Back entregou sem hora", "Front parou sem entregar"]);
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
    expect(doLider("loja (CTO)")).toBe("loja (CTO), fechado");
    expect(bloco().queryByRole("button", { name: /^Abrir terminal/ })).toBeNull();
    await emitir("terminais", [{ ...cto, address: "t8", status: "idle" }]);
    expect(doLider("loja (CTO)")).toBe("loja (CTO), Claude, parado");
    expect(cabeca()[0]).toBe("loja (CTO), falhou, sem hora, líder fechado");
  });
});

describe("o terminal e o relatório de cada papel", () => {
  const back = entregou("back", { report: relatorio, report_em: SEG - 60 });
  const vivo = (role: string, status: string) => terminal({ address: role, name: `vitrine-${role}-claude`, status });
  const vitrine = run({ ...pronta, roles: [back, papel("front")] });

  test("ficam na linha dele, aberta, e só dele: fechada não oferece nada", async () => {
    workerFalso();
    const { de } = await montar({ runs: [vitrine], terminais: [cto, vivo("back", "idle"), vivo("front", "working")], ler_relatorio: "# Pronto" });
    expect(acoes()).toEqual([]);
    await abrirPapel("Front");
    expect(acoes()).toEqual(["Abrir terminal: Front, Trocar a vitrine, loja (CTO)"]);
    await abrirPapel("Back");
    expect(acoes()).toEqual(["Abrir relatório: Back, Trocar a vitrine, loja (CTO)", "Abrir terminal: Back, Trocar a vitrine, loja (CTO)", "Abrir terminal: Front, Trocar a vitrine, loja (CTO)"]);
    await clicar(/^Abrir terminal: Front/);
    expect(screen.getByRole("tab", { name: "Terminal: Front, Trocar a vitrine" })).toBeTruthy();
    await clicar(/^Abrir relatório/);
    expect(de("ler_relatorio")).toContainEqual({ caminho: relatorio });
    // Nenhum deles fecha o papel nem muda a escolha.
    expect([papeis().length, acoes().length, nome()]).toEqual([2, 3, "Trocar a vitrine"]);
  });

  test("quem fechou não tem terminal, e quem espera a escolha de um modelo também não: nenhum oferece o de outro", async () => {
    const { emitir } = await montar({ runs: [vitrine], terminais: [cto, vivo("back", "idle")] });
    await emitir("limites", { ...semLimites, pendentes: [pendente({ terminal: "vitrine-front" })] });
    await abrirPapel("Front");
    expect(acoes()).toEqual([]);
    await abrirPapel("Back");
    await emitir("terminais", [cto]);
    expect(acoes()).toEqual(["Abrir relatório: Back, Trocar a vitrine, loja (CTO)"]);
  });

  test("os de um complemento levam o nome dele", async () => {
    const fotos = run({ ...pronta, run: "vitrine-fotos", dir: "f", objetivo: "Fotos novas", roles: [entregou("front", { report_em: SEG - 5 })] });
    await montar({ runs: [run({ ...vitrine, roles: [back] }), fotos] });
    await abrirPapel("Front");
    expect(acoes()).toEqual(["Abrir relatório: Front, Fotos novas, loja (CTO)"]);
  });

  test("duas tarefas de mesmo nome em projetos diferentes: só a do líder que abriu o papel o tem", async () => {
    const PADARIA = "C:/projetos/padaria", daLoja = run({ ...pronta, roles: [papel("front")] });
    const daPadaria = run({ ...daLoja, objetivo: "Trocar o balcão", folder: PADARIA, project: PADARIA, dir: `${PADARIA}/.herdr/runs/vitrine`, cto: { address: "t9", name: "cto-padaria" } });
    const outroCto = terminal({ address: "t9", name: "cto-padaria", template: "cto", cwd: PADARIA });
    await montar({ runs: [daLoja, daPadaria], terminais: [cto, outroCto, { ...vivo("front", "working"), parent: "t9", cwd: PADARIA }] });
    const [doBalcao, daVitrine] = ["Trocar o balcão", "Trocar a vitrine"];
    await escolher(doBalcao);
    await abrirPapel("Front");
    expect([papeis(), acoes().length]).toEqual([["Front trabalhando"], 1]);
    await escolher(daVitrine);
    await abrirPapel("Front");
    expect([papeis(), acoes()]).toEqual([["Front parou sem entregar"], []]);
  });
});

describe("a última visita", () => {
  test("Marcar como visto guarda a hora e esconde o Entregue, mas não o Falhou", async () => {
    const { de } = await montar({ runs: [pronta, falhou] });
    await clicar(VISTO);
    expect(de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [falhou.dir] }]);
    expect(linhas()).toEqual(["Arrumar o login"]);
    expect(bloco().getByText("Desde hoje às 10:00")).toBeTruthy();
  });

  test("uma última visita no futuro não esconde nada: valem as últimas 24 horas", async () => {
    const { de } = await montar({ runs: [pronta], ultima: SEG + 3600 });
    expect(bloco().getByText("Últimas 24 horas")).toBeTruthy();
    expect(linhas()).toEqual(["Trocar a vitrine"]);
    await clicar(VISTO);
    expect(de("marcar_visto")).toHaveLength(1);
    expect(linhas()).toEqual([]);
  });

  test("uma entrega não some enquanto a pessoa não marca, nem na primeira visita", async () => {
    const quase = run({ ...pronta, mtime: SEG - 86_000 });
    const { de, emitir } = await montar({ runs: [quase], ultima: null });
    expect(bloco().getByText("Últimas 24 horas")).toBeTruthy();
    await passar(3 * 3600_000);
    await emitir("tarefas", { runs: [quase], lido_em: SEG });
    fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Times(?!, grupo)/ })); });
    expect(linhas()).toEqual(["Trocar a vitrine"]);
    expect(de("marcar_visto")).toEqual([]);
    await clicar(VISTO);
    expect(linhas()).toEqual([]);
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
    expect(linhas()).toEqual([]);
    await emitir("tarefas", { runs: [vista, nova], lido_em: SEG + 201 });
    expect(linhas()).toEqual(["nova"]);
    cleanup();
    await montar({ runs: [vista, nova], ultima: SEG + 100.9 });
    expect(linhas()).toEqual(["nova"]);
  });

  describe("o relatório já está gravado, mas o agente ainda trabalha quando a pessoa marca", () => {
    const back = (nome: string, status: string) => terminal({ address: nome, name: `${nome}-back-claude`, status });
    const entregue = run({ ...pronta, run: "caixa", grupo: "caixa", dir: "C:/projetos/loja/.herdr/runs/caixa", objetivo: "Fechar o caixa" });

    test("ele para: a tarefa aparece como Entregue, também ao reabrir, e some no clique seguinte", async () => {
      const { de, emitir } = await montar({ runs: [pronta, entregue], terminais: [cto, back("vitrine", "working")] });
      expect(resumo()).toBe("1 rodando, 1 entregue");
      await clicar(VISTO);
      expect(linhas()).toEqual(["Trocar a vitrine"]);
      await emitir("terminais", [cto, back("vitrine", "done")]);
      expect(linhas()).toEqual(["Trocar a vitrine"]);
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
      expect(linhas()).toEqual(["Trocar a vitrine"]);
      await clicar(VISTO);
      expect(reaberto.de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [] }]);
      expect(linhas()).toEqual([]);
    });

    test("um complemento sem terminar numa base entregue conta por si", async () => {
      const complemento = run({ ...pronta, run: "vitrine-fotos", dir: "C:/projetos/loja/.herdr/runs/vitrine-fotos", mtime: pronta.mtime - 60 });
      const { de, emitir } = await montar({ runs: [pronta, complemento], terminais: [cto, back("vitrine-fotos", "working")] });
      await clicar(VISTO);
      expect(de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [complemento.dir] }]);
      await emitir("terminais", [cto]);
      expect(linhas()).toEqual(["Trocar a vitrine"]);
      await clicar(VISTO);
      expect(linhas()).toEqual([]);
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
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Times(?!, grupo)/ })); });
    expect(linhas()).toEqual([]);
  });

  test("sem conseguir salvar, nada some e o erro aparece", async () => {
    const nucleo = await montar({ runs: [pronta], marcar_visto: () => { throw "Disco cheio."; } });
    await clicar(VISTO);
    expect(linhas()).toEqual(["Trocar a vitrine"]);
    expect(bloco().getByRole("alert").textContent).toContain("Disco cheio.");
    nucleo.respostas.marcar_visto = () => SEG;
    await clicar(VISTO);
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  test("nenhum evento nem relógio marca como visto", async () => {
    const { chamadas, de, emitir } = await montar({ runs: [pronta] });
    // As de Limites, ao lado, que relê as pausas ao abrir.
    const releituras = de("tentar_de_novo");
    expect(releituras.every(({ qual }) => qual === "pausas")).toBe(true);
    for (let i = 0; i < 5; i++) await emitir("tarefas", { runs: [pronta] });
    await passar(120_000);
    expect([...new Set(chamadas.map(([c]) => c))].filter((c) => !c.startsWith("plugin:event|")).sort()).toEqual(["equipes", "estado_atual", "procurar_atualizacao", "tentar_de_novo"]);
    expect(de("tentar_de_novo")).toEqual(releituras);
  });
});

describe("as entregas já vistas", () => {
  const MOSTRAR = "Mostrar: entregas já vistas, loja (CTO)";

  test("Marcar como visto diz quantas saíram, e Mostrar as traz com os relatórios", async () => {
    workerFalso();
    const { de } = await montar({ runs: [pronta, falhou], ler_relatorio: "# Pronto" });
    expect(texto()).not.toContain("já vista");
    await clicar(VISTO);
    expect(linhas()).toEqual(["Arrumar o login"]);
    expect(texto()).toContain("1 entrega já vista");
    await clicar(MOSTRAR);
    expect(linhas()).toEqual(["Arrumar o login", "Trocar a vitrine"]);
    await escolher("Trocar a vitrine");
    await abrirPapel("Back");
    await clicar(/^Abrir relatório/);
    // Antes dele, ao abrir o papel, o pedido.
    expect(de("ler_relatorio")).toEqual([{ caminho: "back.task.md" }, { caminho: relatorio }]);
    await clicar("Esconder: entregas já vistas, loja (CTO)");
    expect(linhas()).toEqual(["Arrumar o login"]);
  });

  test("vale para o que sumiu ao fechar o Dux, também com o líder fechado", async () => {
    const forno = run({ ...pronta, run: "forno", grupo: "forno", dir: "d", objetivo: "Trocar o forno" });
    await montar({ runs: [pronta, forno], terminais: [], ultima: SEG });
    expect(linhas()).toEqual([]);
    expect(bloco().getByText("Nada novo desde a última visita.")).toBeTruthy();
    expect(texto()).toContain("2 entregas já vistas");
    await clicar(MOSTRAR);
    expect(linhas()).toEqual(["Trocar a vitrine", "Trocar o forno"]);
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
    expect(linhas()).toEqual(["Trocar o forno"]);
    expect(texto()).toContain("loja saiu da lista.");
    await clicar("Desfazer: loja");
    expect(de("devolver_projeto")).toEqual([{ pasta: pronta.project }]);
    await emitir("tirados", {});
    expect(linhas()).toEqual(["Trocar o forno", "Trocar a vitrine"]);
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
    expect(linhas()).toEqual([]);
    expect(bloco().queryByRole("button", { name: /^Desfazer/ })).toBeNull();
    cleanup();
    await montar({ runs: [pronta] });
    expect(linhas()).toEqual(["Trocar a vitrine"]);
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

  test("o foco vai para o Desfazer também com outro time ao lado", async () => {
    const { emitir } = await montar({ runs: [pronta], terminais: [terminal({ address: "t9", name: "cto-padaria", template: "cto", cwd: "C:/projetos/padaria" })] });
    botao(TIRAR).focus();
    await clicar(TIRAR);
    await emitir("tirados", tirados);
    expect(document.activeElement).toBe(botao("Desfazer: loja"));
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

describe("quem trabalha em cada tarefa", () => {
  const vivo = (nome: string, t = {}) => terminal({ address: nome, name: nome, parent: "t1", status: "working", created_ms: AGORA - 60_000, status_ms: AGORA - 60_000, turn: 2, ...t });
  const parou = { status: "blocked", status_msg: "permission: ler um arquivo de fora" };
  const pix = run({ run: "pix", grupo: "pix", objetivo: "Pagar com Pix", mtime: SEG - 60, roles: [entregou("back", { agent: "codex" }), papel("front")], ...doCto });
  const frete = run({ run: "frete", grupo: "frete", objetivo: "Calcular o frete", mtime: SEG - 60, roles: [papel("qa", { label: "QA", phase: "Revisão" })], ...doCto });

  test("aberto na tarefa escolhida e nas que andam ou esperam a pessoa, com o modelo e o estado de cada um", async () => {
    await montar({ runs: [pronta, falhou, pix, frete], terminais: [cto, vivo("pix-front-claude"), vivo("frete-qa-antigravity", parou)] });
    expect(quem("Pagar com Pix")).toEqual(["Back, Codex, entregou", "Front, Claude, trabalhando"]);
    expect(quem("Calcular o frete")).toEqual(["QA espera você, Antigravity"]);
    expect([quem("Arrumar o login"), quem("Trocar a vitrine")]).toEqual([[], []]);
    await escolher("Arrumar o login");
    expect([quem("Arrumar o login"), nome()]).toEqual([["QA, reprovou"], "Arrumar o login"]);
    await escolher("Trocar a vitrine");
    expect([quem("Arrumar o login"), quem("Trocar a vitrine")]).toEqual([[], ["Back, entregou"]]);
  });

  test("uma tarefa que espera a pessoa mostra os papéis mesmo sem ser a escolhida", async () => {
    await montar({ runs: [falhou, frete], terminais: [cto, vivo("frete-qa-antigravity", parou)] });
    await escolher("Arrumar o login");
    expect([nome(), quem("Calcular o frete")]).toEqual(["Arrumar o login", ["QA espera você, Antigravity"]]);
  });

  test("um papel abre o terminal dele ou, sem um, a tarefa", async () => {
    await montar({ runs: [falhou, pix], terminais: [cto, vivo("pix-front-claude")] });
    await escolher("Arrumar o login");
    const papelDe = (nome_: string) => within(bloco().getByRole("list", { name: "Papéis: Pagar com Pix" })).getByRole("button", { name: nome_ });
    expect([papelDe("Back, Codex, entregou").title, papelDe("Front, Claude, trabalhando").title]).toEqual(["Back, Codex: ver a tarefa", "Front, Claude: abrir terminal"]);
    await act(async () => { fireEvent.click(papelDe("Back, Codex, entregou")); });
    expect(nome()).toBe("Pagar com Pix");
    await act(async () => { fireEvent.click(papelDe("Front, Claude, trabalhando")); });
    expect(screen.getAllByRole("tab").some((t) => t.textContent!.includes("Front"))).toBe(true);
  });

  describe("com o mouse", () => {
    const abas = () => screen.getAllByRole("tab").map((t) => t.textContent).join();
    const doMouse = (el: Element, detail: number) => act(async () => {
      const clique = createEvent.click(el, { detail });
      // No jsdom a hora de um evento conta de outra origem.
      Object.defineProperty(clique, "timeStamp", { value: performance.now() });
      fireEvent(el, clique);
    });
    const daTarefa = (nome: string) => linha(nome).querySelector("button")!;
    const doFront = () => within(linha("Pagar com Pix")).getByRole("button", { name: /^Front/ });
    const aviso = () => bloco().queryByText("Espere um instante e clique de novo.");
    const cena = { runs: [falhou, pix], terminais: [cto, vivo("pix-front-claude")] };
    /** Cada linha ocupa 30 px, na ordem da tela, a partir de `topo`. */
    function medidas() {
      const onde = { topo: 0 };
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return DOMRect.fromRect({ y: onde.topo + 30 * [...document.querySelectorAll(".lista button")].indexOf(this as HTMLButtonElement), width: 200, height: 30 });
      });
      return onde;
    }

    test("o segundo de um clique duplo não escolhe nem abre o que veio para debaixo do mouse, nem leva o foco", async () => {
      await montar(cena);
      await passar(600);
      await doMouse(daTarefa("Arrumar o login"), 1);
      expect(nome()).toBe("Arrumar o login");
      for (const el of [daTarefa("Pagar com Pix"), doFront()]) {
        expect(fireEvent.mouseDown(el, { detail: 2 })).toBe(false);
        await passar(600);
        for (const detail of [2, 3]) await doMouse(el, detail);
      }
      expect([nome(), aviso(), abas().includes("Front")]).toEqual(["Arrumar o login", null, false]);
      expect(fireEvent.mouseDown(doFront(), { detail: 1 })).toBe(true);
      await doMouse(doFront(), 1);
      expect(abas()).toContain("Front");
    });

    test("uma linha que um dado novo acabou de mover espera um instante; a que não saiu do lugar, não", async () => {
      medidas();
      const { emitir } = await montar(cena);
      await passar(600);
      const nova = { ...pix, run: "aviso", grupo: "aviso", objetivo: "Avisar o cliente", mtime: SEG - 1 };
      await emitir("terminais", [...cena.terminais, vivo("aviso-front-claude", parou)]);
      await emitir("tarefas", { runs: [nova, falhou, pix], lido_em: SEG });
      expect(linhas()[0]).toBe("Avisar o cliente");
      await escolher("Avisar o cliente");
      for (const el of [doFront(), daTarefa("Arrumar o login")]) await doMouse(el, 1);
      expect([nome(), abas().includes("Front"), !!aviso()]).toEqual(["Avisar o cliente", false, true]);
      await passar(600);
      // Outra palavra na mesma linha não a move.
      await emitir("limites", { ...semLimites, uso: [usoDe("claude", "Claude da casa")] });
      expect(doFront().textContent).toContain("Claude da casa");
      await doMouse(doFront(), 1);
      expect(abas()).toContain("Front");
    });

    test("rolar a lista não faz esperar: quem a moveu foi a pessoa", async () => {
      const onde = medidas();
      await montar(cena);
      await passar(600);
      onde.topo = -60;
      fireEvent.scroll(document.querySelector(".bloco.times > .lista")!);
      await doMouse(daTarefa("Pagar com Pix"), 1);
      expect([nome(), aviso()]).toEqual(["Pagar com Pix", null]);
    });
  });

  test("uma entrega já vista continua só com o nome, também escolhida", async () => {
    await montar({ runs: [{ ...pronta, mtime: ONTEM - 3600, roles: [entregou("back", { report_em: ONTEM - 3600 })] }] });
    await clicar(/^Mostrar/);
    await escolher("Trocar a vitrine");
    expect([nome(), quem("Trocar a vitrine")]).toEqual(["Trocar a vitrine", []]);
  });

  test("o que chega não tira o foco de um papel", async () => {
    const { emitir } = await montar({ runs: [pix], terminais: [cto, vivo("pix-front-claude")] });
    const front = within(linha("Pagar com Pix")).getByRole("button", { name: "Front, Claude, trabalhando" });
    front.focus();
    await emitir("terminais", [cto, vivo("pix-front-claude", parou)]);
    expect([document.activeElement, front.textContent!.replace(/\s+/g, " ").trim()]).toEqual([front, "Front espera você, Claude"]);
  });

  test("quando a tarefa acaba, os papéis dela se fecham, e o foco que estava num deles fica na linha dela", async () => {
    const { emitir } = await montar({ runs: [falhou, pix], terminais: [cto, vivo("pix-front-claude")] });
    await escolher("Arrumar o login");
    within(linha("Pagar com Pix")).getByRole("button", { name: "Front, Claude, trabalhando" }).focus();
    await emitir("terminais", [cto]);
    await emitir("tarefas", { runs: [falhou, { ...pix, roles: [entregou("back"), entregou("front")] }], lido_em: SEG });
    expect(quem("Pagar com Pix")).toEqual([]);
    expect(linha("Pagar com Pix").contains(document.activeElement)).toBe(true);
  });

  test("dois líderes iguais no mesmo projeto se separam pelo nome do terminal", async () => {
    await montar({ terminais: [cto, { ...cto, address: "t2", name: "cto-loja-2", status: "idle" }] });
    expect([...document.querySelectorAll(".nome-do-time")].map((e) => e.textContent!.replace(/^./, "").replace(/\s+/g, " ").trim()).sort()).toEqual(["loja (CTO), cto-loja, trabalhando", "loja (CTO), cto-loja-2, parado"]);
  });
});

describe("um time sem líder", () => {
  const LOJA = "C:/projetos/loja", JARDIM = "C:/projetos/jardim", MKT = "---\narea: marketing\n---\n";
  const equipes = (...pastas: string[]) => pastas.map((pasta) => ({ pasta, existe: true, time: pasta.endsWith("/marketing") ? MKT : "# Time", erro: null }));
  const aberto = { terminal: "t9", nome: "cto-loja", created_ms: AGORA, ja_aberto: false };
  /** O alto de um time: o estado e os botões. */
  const alto = (nome: string) => {
    const time = bloco().getByRole("region", { name: nome });
    return [time.querySelector<HTMLElement>(".sinal")!.title, ...[...time.querySelectorAll(".do-lider button")].map((b) => b.textContent)];
  };
  const times = () => bloco().getAllByRole("region").map((r) => r.querySelector("h2")?.textContent).filter((n) => n?.includes("("));

  test("o que tem tarefas ganha o botão no próprio cabeçalho; os outros ficam no fim, sem líder", async () => {
    await montar({ runs: [pronta], terminais: [], equipes: equipes(JARDIM, `${JARDIM}/marketing`, LOJA) });
    expect(times()).toEqual(["loja (CTO)", "jardim (CTO)", "jardim/marketing (CMO)"]);
    expect(times().map((t) => alto(t!))).toEqual([
      ["líder fechado", "Abrir CTO", "Tirar da lista"], ["sem líder", "Abrir CTO", "Tirar da lista"], ["sem líder", "Abrir CMO em marketing/", "Tirar da lista"],
    ]);
    expect(within(bloco().getByRole("region", { name: "jardim (CTO)" })).queryByText(/^Sem tarefas/)).toBeNull();
  });

  test("abre direto, sem caixa nem primeira tarefa, uma vez só, e no fim leva ao terminal", async () => {
    const { de } = await montar({ runs: [pronta], terminais: [], equipes: equipes(LOJA), abrir_lider: aberto, ler_tela: "" });
    const abre = botao("Abrir CTO: loja");
    expect(abre.hasAttribute("data-escreve")).toBe(true);
    await act(async () => { fireEvent.click(abre); fireEvent.click(abre); });
    expect(de("abrir_lider")).toEqual([{ pedido: expect.objectContaining({ pasta: LOJA, sub: null, tipo: "cto", nome: "cto-loja", mensagem: expect.stringContaining("Depois, espere a primeira tarefa da pessoa.") }) }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Terminal: cto-loja" }));
  });

  test("se a pessoa já escreve noutro lugar, o terminal não abre, e o rodapé diz que o líder abriu", async () => {
    let dar!: (l: typeof aberto) => void;
    await montar({ terminais: [], equipes: equipes(LOJA), abrir_lider: () => new Promise((r) => { dar = r; }), ler_tela: "" });
    await clicar("Abrir CTO: loja");
    const busca = screen.getByRole("searchbox", { name: "Buscar time ou tarefa" });
    busca.focus();
    await act(async () => dar(aberto));
    expect([document.activeElement, screen.queryByRole("tab", { name: "Terminal: cto-loja" })]).toEqual([busca, null]);
    expect(within(screen.getByRole("contentinfo")).getByRole("button", { name: "Abrir terminal: CTO de loja" }).closest("p")!.textContent).toContain("CTO de loja aberto");
  });

  test("a falha fica embaixo do botão, e o clique que já estava a caminho é recusado", async () => {
    const { de } = await montar({ terminais: [], equipes: equipes(JARDIM), abrir_lider: () => { throw "O Herdr não respondeu."; } });
    await act(async () => { fireEvent.click(botao("Abrir CTO: jardim"), { detail: 1 }); });
    expect(de("abrir_lider")).toEqual([]);
    await clicar("Abrir CTO: jardim");
    expect(within(bloco().getByRole("region", { name: "jardim (CTO)" })).getByRole("alert").textContent).toBe("O Herdr não respondeu.");
  });

  test("dois projetos de mesmo nome dizem a pasta de cima, também no nome do botão", async () => {
    const [A, B] = ["C:/projetos/clienteA/site", "C:/projetos/clienteB/site"];
    const { de, emitir } = await montar({ terminais: [{ ...cto, cwd: A }], equipes: equipes(A, B), abrir_lider: aberto, ler_tela: "" });
    await emitir("projetos", [A, B]);
    expect(times()).toEqual(["site, em clienteA (CTO)", "site, em clienteB (CTO)"]);
    await clicar("Abrir CTO: site, em clienteB");
    expect(de("abrir_lider")).toEqual([{ pedido: expect.objectContaining({ pasta: B, nome: "cto-site" }) }]);
  });

  test("um erro velho some quando o time ganha um líder, e não volta quando ele fecha", async () => {
    const { emitir } = await montar({ terminais: [], equipes: equipes(JARDIM), abrir_lider: () => { throw "O Herdr não respondeu."; } });
    await clicar("Abrir CTO: jardim");
    expect(bloco().getByRole("alert")).toBeTruthy();
    await emitir("terminais", [{ ...cto, cwd: JARDIM }]);
    await emitir("terminais", []);
    expect(botao("Abrir CTO: jardim")).toBeTruthy();
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  test("o de um líder que não voltou tem líder: oferece Trazer de volta, e nunca Abrir CTO", async () => {
    await montar({ terminais: [terminal({ ...cto, status: null, created_ms: AGORA - 600_000 })], equipes: equipes(LOJA) });
    expect(alto("loja (CTO)")).toEqual(["não voltou", "Trazer de volta", "Abrir terminal"]);
  });

  test("preso enquanto os líderes voltam, com o motivo ao lado", async () => {
    await montar({ terminais: [], equipes: equipes(JARDIM), estado_atual: { ...tudoLido, tarefas: { runs: [], lido_em: SEG }, volta: { rodando: true, ate_ms: 0, erro: null } } });
    const abre = botao("Abrir CTO: jardim");
    expect([abre.getAttribute("aria-disabled"), document.getElementById(abre.getAttribute("aria-describedby")!)?.textContent]).toEqual(["true", "Espere os líderes voltarem."]);
  });

  test("tirado, some, com o Desfazer e o foco nele", async () => {
    const { emitir } = await montar({ terminais: [], equipes: equipes(JARDIM) });
    const TIRAR = "Tirar da lista: jardim e frentes, jardim (CTO)";
    botao(TIRAR).focus();
    await clicar(TIRAR);
    await emitir("tirados", { "c:/projetos/jardim": AGORA });
    expect(times()).toEqual([]);
    expect(document.activeElement).toBe(botao("Desfazer: jardim"));
  });

  test("sem nenhum time, Novo líder abre a caixa, e o foco volta a ele", async () => {
    const { emitir } = await montar({ terminais: [] });
    expect(bloco().queryByRole("button", { name: VISTO })).toBeNull();
    const novo = botao("Novo líder: Times");
    novo.focus();
    await clicar("Novo líder: Times");
    expect(screen.getByRole("dialog", { name: "Novo líder" })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar: Novo líder" })); });
    expect(document.activeElement).toBe(novo);
    // O botão que abriu a caixa sumiu com a chegada de um time: o foco não se perde.
    await clicar("Novo líder: Times");
    await emitir("terminais", [cto]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar: Novo líder" })); });
    expect(document.activeElement).not.toBe(document.body);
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
    expect(linhas()).toEqual(["Trocar a vitrine"]);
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
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Times(?!, grupo)/ })); });
    await passar(1000);
    expect(de("times_na_tela")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
    await emitir("tarefas", { runs: [pronta], lido_em: SEG + 60 });
    await passar(5000);
    expect(de("times_na_tela")).toHaveLength(1);
  });

  test("com o bloco fora da vista não conta; quando aparece, sim", async () => {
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

describe("a escolha e os papéis abertos", () => {
  test("a escolha fica com o bloco reaberto; os papéis começam fechados, e abrir um não abre o de outra tarefa", async () => {
    await montar({ runs: [pronta, falhou] });
    await escolher("Trocar a vitrine");
    const abertos = () => [...document.querySelectorAll(".papel")].map((e) => e.getAttribute("aria-expanded"));
    expect([papeis(), abertos()]).toEqual([["Back entregou sem hora"], ["false"]]);
    await abrirPapel("Back");
    expect(abertos()).toEqual(["true"]);
    await escolher("Arrumar o login");
    expect(abertos()).toEqual(["false"]);
    await escolher("Trocar a vitrine");
    fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Times(?!, grupo)/ })); });
    expect([nome(), abertos()]).toEqual(["Trocar a vitrine", ["false"]]);
  });

  test("o relatório de um papel, e o terminal de um papel ou líder vivo", async () => {
    workerFalso();
    const back = terminal({ address: "t2", name: "vitrine-back-claude", status: "idle" });
    await montar({ runs: [pronta], terminais: [cto, back], ler_relatorio: "# Pronto" });
    await clicar("Abrir terminal: loja (CTO)");
    expect(screen.getByRole("tab", { name: "Terminal: CTO, cto-loja" })).toBeTruthy();
    await abrirPapel("Back");
    await clicar("Abrir terminal: Back, Trocar a vitrine, loja (CTO)");
    expect(screen.getByRole("tab", { name: "Terminal: Back, Trocar a vitrine" })).toBeTruthy();
    await clicar("Abrir relatório: Back, Trocar a vitrine, loja (CTO)");
    const aba = within(screen.getByRole("tabpanel", { name: "Back, Trocar a vitrine" }));
    // O time à vista, e o caminho a um passo do mouse.
    expect(aba.getByText("loja (CTO)").title).toBe(relatorio);
    expect(aba.queryByText(relatorio)).toBeNull();
    expect(aba.getByRole("heading", { name: "Pronto" })).toBeTruthy();
  });

  test("sem relatório e sem terminal não há botão; quem nem foi chamado diz isso", async () => {
    await montar({ runs: [run({ ...falhou, roles: [papel("front", { task: null })] })], terminais: [] });
    await abrirPapel("Front");
    expect([papeis(), acoes()]).toEqual([["Front parou sem entregar"], []]);
    expect(detalhe().getByText("Ainda não foi chamado.")).toBeTruthy();
  });
});

describe("os retornos de cada tarefa", () => {
  const back = entregou("back", { report: relatorio, report_em: SEG - 7200, excerpt: ["## Resumo", "- Vitrine nova no ar."] });
  const front = entregou("front", { report_em: SEG - 240, excerpt: ["Fotos **trocadas**."] });
  const com = (...roles: Run["roles"]) => run({ ...pronta, roles });
  const novos = () => bloco().queryAllByText("Novo").length;

  test("a linha tem a hora do retorno mais novo e se ele é novo; o detalhe, o texto dele", async () => {
    const { emitir } = await montar({ runs: [com(back, front)] });
    expect([dito("Trocar a vitrine"), cabeca()]).toEqual([["Novo entregue", "há 4 min"], ["loja (CTO), entregue, há 4 min", "Novo Front Fotos trocadas."]]);
    await emitir("tarefas", { runs: [com({ ...back, report_em: ONTEM })], lido_em: SEG });
    expect([dito("Trocar a vitrine")[0], cabeca()]).toEqual(["entregue", ["loja (CTO), entregue, ontem às 18:40", "Back Vitrine nova no ar."]]);
  });

  test("sem a hora do relatório, ou com uma no futuro, o retorno diz isso e continua à vista", async () => {
    const { emitir } = await montar({ runs: [com({ ...back, report_em: undefined })] });
    const semHora = ["loja (CTO), entregue, sem hora", "Back Vitrine nova no ar."];
    expect(cabeca()).toEqual(semHora);
    await emitir("tarefas", { runs: [com({ ...back, report_em: SEG + 7200 })], lido_em: SEG });
    expect([cabeca(), papeis()]).toEqual([semHora, ["Back entregou sem hora"]]);
  });

  test("um começo de relatório estranho não derruba a tela", async () => {
    await montar({ runs: [falhou, com({ ...back, excerpt: { linhas: 3 } as unknown as string[] })] });
    expect(bloco().queryByRole("alert")).toBeNull();
    expect(linhas()).toEqual(["Trocar a vitrine", "Arrumar o login"]);
    expect(cabeca()[1]).toBe("Novo Back Entregou o relatório.");
  });

  test("o motivo vem antes e sem etiqueta, e o Novo fica com o retorno que é novo; com um pedido, ele toma o lugar dos dois", async () => {
    const qa = entregou("qa", { label: "QA", phase: "Revisão", verdict: "REPROVADO", report_em: SEG - 60 });
    const { emitir } = await montar({ runs: [com(back, qa)] });
    expect(cabeca().slice(1)).toEqual(["QA reprovou", "Novo QA Entregou o relatório."]);
    await emitir("terminais", [cto, terminal({ address: "t2", name: "vitrine-back-claude", parent: "t1", status: "blocked", status_msg: "answer: Posso publicar?" })]);
    expect([cabeca().slice(1), detalhe().getByText("Posso publicar?").className]).toEqual([[], "pergunta"]);
  });

  test("o motivo aparece em qualquer estado, não só quando algo deu errado", async () => {
    const qa = entregou("qa", { label: "QA", phase: "Revisão", report_em: ONTEM });
    const { emitir } = await montar({ runs: [com(back, qa)] });
    expect([dito("Trocar a vitrine")[0], cabeca()[1]]).toEqual([expect.stringContaining("em revisão"), "QA entregou sem veredito"]);
    await emitir("limites", { ...semLimites, pendentes: [pendente({ terminal: "vitrine-front", escolha: "esperar" })] });
    await emitir("tarefas", { runs: [com(back, papel("front"))], lido_em: SEG });
    expect(cabeca().slice(1)).toEqual(["esperando o limite voltar", "Novo Back Vitrine nova no ar."]);
  });

  test("sem retorno, a linha diz quem trabalha e há quanto tempo", async () => {
    const trabalha = (role: string, i: number) => terminal({ address: `t${i}`, name: `vitrine-${role}-claude`, status: "working" });
    await montar({ runs: [com(papel("back"), papel("front"), papel("qa", { label: "QA" }))], terminais: [cto, trabalha("back", 2), trabalha("front", 3)] });
    expect(dito("Trocar a vitrine")).toEqual(["Back e Front trabalhando", "há 2 h"]);
    expect(cabeca()[0]).toBe("loja (CTO), com o Back e o Front, há 2 h");
  });

  test("cada papel tem o Novo, a hora e o texto dele, do mais novo ao mais velho, e depois quem não tem um, na ordem das fases", async () => {
    const roles = [papel("qa", { label: "QA", phase: "Revisão" }), entregou("devops"), papel("po", { label: "PO", phase: "Produto" }), { ...back, report_em: ONTEM }, front];
    await montar({ runs: [com(...roles)] });
    expect(papeis().map((p) => p.split(" ")[0])).toEqual(["Front", "Back", "Devops", "PO", "QA"]);
    expect(papeis().slice(0, 2)).toEqual(["Front entregou Novo há 4 min", "Back entregou ontem às 18:40"]);
    expect([...document.querySelectorAll(".papeis .retorno")].map((e) => e.textContent).slice(0, 2)).toEqual(["Fotos trocadas.", "Vitrine nova no ar."]);
  });

  test("um retorno de rodada anterior diz isso, uma vez só, também com o papel trabalhando de novo", async () => {
    const { emitir } = await montar({ runs: [com({ ...back, fresh: false })] });
    const anterior = "Novo Back, rodada anterior: Vitrine nova no ar.";
    expect(cabeca().slice(1)).toEqual(["parou sem entregar: Back", anterior]);
    expect(papeis()[0].match(/rodada anterior/g)).toHaveLength(1);
    await emitir("terminais", [cto, terminal({ address: "t2", name: "vitrine-back-claude", status: "working" })]);
    expect(papeis()).toEqual(["Back trabalhando Novo rodada anterior hoje às 08:00"]);
    expect(cabeca().slice(1)).toEqual([anterior]);
  });

  test("Marcar como visto apaga os Novo; nem escolher, nem o relógio, nem uma leitura apagam", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const runs = [run({ ...falhou, roles: [entregou("qa", { label: "QA", phase: "Revisão", verdict: "REPROVADO", report_em: SEG - 60 })] })];
    const { emitir } = await montar({ runs });
    await escolher("Arrumar o login");
    await passar(600_000);
    await emitir("tarefas", { runs, lido_em: SEG });
    // Na linha, no detalhe e no papel.
    expect(novos()).toBe(3);
    await clicar(VISTO);
    expect(linhas()).toEqual(["Arrumar o login"]);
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
      expect(linhas()).toEqual(["Trocar a vitrine"]);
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
    expect(linhas()).toEqual(["Trocar a vitrine"]);
  });

  test("carregando, depois vazio", async () => {
    const { emitir } = await montar({ estado_atual: {} });
    expect(texto()).toContain("Lendo as tarefas dos times…");
    expect(bloco().queryByRole("button", { name: VISTO })).toBeNull();
    await emitir("tarefas", { runs: [pronta] });
    // Sem os terminais, toda tarefa em andamento pareceria parada.
    expect(linhas()).toEqual([]);
    await emitir("terminais", []);
    expect(linhas()).toEqual(["Trocar a vitrine"]);
    await emitir("tarefas", { runs: [run({ ...pronta, mtime: 10 })] });
    expect(bloco().getByText("Nada novo desde a última visita.")).toBeTruthy();
    await emitir("tarefas", { runs: [] });
    expect(texto()).toContain("Nenhum time ainda.");
  });

  test("um erro mostra a mensagem e Tentar de novo, com o último dado marcado como antigo", async () => {
    const { de, emitir } = await montar({ runs: [falhou] });
    await emitir("tarefas", { erro: "O herdr-runs não respondeu." });
    expect(bloco().getByRole("alert").textContent).toContain("O herdr-runs não respondeu.");
    expect(linhas()).toEqual(["Arrumar o login"]);
    expect(texto()).toContain("da última leitura que deu certo");
    // Marca só o que está na tela: a hora é a da leitura boa.
    await passar(60_000);
    await clicar(VISTO);
    expect(de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [falhou.dir] }]);
    await clicar(/^Tentar de novo/);
    expect(de("tentar_de_novo").filter(({ qual }) => qual !== "pausas")).toEqual([{ qual: "tarefas" }]);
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
    expect(linhas()).toEqual(["Arrumar o login"]);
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

  test("sem nenhuma leitura das tarefas, o pedido de um líder diz de que time é", async () => {
    await montar({ estado_atual: { ...tudoLido, terminais: [{ ...cto, status: "blocked", status_kind: "permission", status_msg: "Bash: npm test", status_ms: AGORA }], tarefas: { erro: "O herdr-runs não respondeu." } } });
    expect(linhas()).toEqual(["Pedido do líder, loja (CTO)"]);
  });

  test("sem conexão desde o começo, não inventa o estado das tarefas", async () => {
    await montar({ estado_atual: { ...tudoLido, terminais: null, conexao: { ok: false, erro: "Parado." }, tarefas: { runs: [falhou] } } });
    expect(linhas()).toEqual([]);
    expect(texto()).not.toMatch(/Nenhum|Nada novo|Lendo/);
  });
});

test("a falta do resumo só é dita com o líder do time livre, ou fechado", async () => {
  const { emitir } = await montar({ runs: [run({ ...pronta, resumo: null })] });
  const vistos = [texto().includes("O líder não escreveu um resumo.")];
  for (const terminais of [[{ ...cto, status: "idle" }], []]) {
    await emitir("terminais", terminais);
    vistos.push(texto().includes("O líder não escreveu um resumo."));
  }
  expect(vistos).toEqual([false, true, true]);
});
