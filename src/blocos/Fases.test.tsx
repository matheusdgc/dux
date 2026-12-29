import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { entregou, papel, pendente, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { DuxProvider, useDux, useTimes } from "../estado/useDux";
import { papeisDe } from "../regras/papeis";
import { nomeDoRun } from "../regras/times";
import type { Run, Terminal } from "../tipos";
import { Fases } from "./Fases";

const AGORA = new Date(2026, 11, 22, 10).getTime(), SEG = AGORA / 1000;
beforeEach(() => void vi.useFakeTimers({ now: AGORA }));

const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working" });
const doCto = { cto: { address: "t1", name: "cto-loja" } };
const pronta = run({ run: "vitrine", grupo: "vitrine", objetivo: "Trocar a vitrine", mtime: SEG - 7200, roles: [entregou("back")], ...doCto });
const falhou = run({ run: "login", grupo: "login", objetivo: "Arrumar o login", mtime: SEG - 300, roles: [entregou("qa", { label: "QA", phase: "Revisão", verdict: "REPROVADO" })], ...doCto });

/** A linha de fases de cada tarefa, com os mesmos papéis que a Central lhe dá. */
function Todas() {
  const { terminais } = useDux(), times = useTimes();
  return times?.flatMap((t) => t.cartoes).map((c) => (
    <section key={c.chave} aria-label={nomeDoRun(c.runs[0])}><Fases papeis={papeisDe(c.runs, terminais ?? [])} atual={c.runs.reduce((a, b) => (b.mtime > a.mtime ? b : a))} /></section>
  ));
}
async function montar({ runs, terminais = [cto] }: { runs: Run[]; terminais?: Terminal[] }) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais, tarefas: { runs, lido_em: SEG } } });
  await act(async () => void render(<DuxProvider responderDepois={{}} ultimaVisita={null}><Todas /></DuxProvider>));
  return nucleo;
}
const itens = (nome: string) => [...document.querySelectorAll<HTMLElement>(`[aria-label="${nome}"] .fases > li`)];
/** Cada fase de uma tarefa: a cor, o nome e o estado dito a leitores de tela. */
const fases = (nome: string) => itens(nome).map((e) => `${e.dataset.fase}: ${e.textContent}`);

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
    const front = itens("Trocar a vitrine")[2];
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

  test("duas tarefas de mesmo nome em projetos diferentes: o papel acende só na do líder que o abriu", async () => {
    const PADARIA = "C:/projetos/padaria";
    const daLoja = com(papel("front"));
    const daPadaria = run({ ...daLoja, objetivo: "Trocar o balcão", folder: PADARIA, project: PADARIA, dir: `${PADARIA}/.herdr/runs/vitrine`, cto: { address: "t9", name: "cto-padaria" } });
    const outroCto = terminal({ address: "t9", name: "cto-padaria", template: "cto", cwd: PADARIA });
    await montar({ runs: [daLoja, daPadaria], terminais: [cto, outroCto, { ...vivo("front", "working"), parent: "t9", cwd: PADARIA }] });
    expect(fases("Trocar o balcão")).toEqual(["roda: Front, trabalhando"]);
    expect(fases("Trocar a vitrine")).toEqual(["ruim: Front, parou sem entregar"]);
  });

  test("quem parou numa tarefa mais velha que a do estado do cartão não aparece como falha de agora", async () => {
    const fotos = run({ ...pronta, run: "vitrine-fotos", dir: "f", mtime: SEG - 100, roles: [entregou("back")] });
    await montar({ runs: [com(entregou("back"), papel("qa", qa)), fotos] });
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
    const icones = Object.fromEntries(itens("Trocar a vitrine").map((e) => [e.dataset.fase, e.querySelector("svg")?.innerHTML]));
    expect(new Set(Object.values(icones)).size).toBe(5);
    expect(itens("Trocar a vitrine").map((e) => e.title)).toEqual(expect.arrayContaining(["entregou", "reprovou", "trabalhando", "esperando você"]));
  });

  test("uma frente livre segue a ordem dela", async () => {
    const roles = [papel("roteiro", { phase: "Texto" }), entregou("pesquisa", { phase: "Busca" })];
    await montar({ runs: [run({ ...pronta, roles, fases: ["Busca", "Texto"] })], terminais: [cto, vivo("roteiro", "working")] });
    expect(fases("Trocar a vitrine")).toEqual(["ok: Pesquisa, entregou", "roda: Roteiro, trabalhando"]);
  });
});
