import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { entregou, papel, pendente, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { DuxProvider, useTodosTimes } from "../estado/useDux";
import { nomeDoRun } from "../regras/times";
import type { Run, Terminal } from "../tipos";
import { Fases } from "./Fases";

const AGORA = new Date(2026, 11, 22, 10).getTime(), SEG = AGORA / 1000;
beforeEach(() => void vi.useFakeTimers({ now: AGORA }));

const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working" });
const doCto = { cto: { address: "t1", name: "cto-loja" } };
const pronta = run({ run: "vitrine", grupo: "vitrine", objetivo: "Trocar a vitrine", mtime: SEG - 7200, roles: [entregou("back")], ...doCto });

/** A linha de fases de cada tarefa, como na Central. */
function Todas() {
  const times = useTodosTimes();
  return times?.flatMap((t) => t.cartoes).map((c) => (
    <section key={c.chave} aria-label={nomeDoRun(c.runs[0])}><Fases run={c.runs[0]} /></section>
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

  test("duas tarefas de mesmo nome em projetos diferentes: o papel acende só na do líder que o abriu", async () => {
    const PADARIA = "C:/projetos/padaria";
    const daLoja = com(papel("front"));
    const daPadaria = run({ ...daLoja, objetivo: "Trocar o balcão", folder: PADARIA, project: PADARIA, dir: `${PADARIA}/.herdr/runs/vitrine`, cto: { address: "t9", name: "cto-padaria" } });
    const outroCto = terminal({ address: "t9", name: "cto-padaria", template: "cto", cwd: PADARIA });
    await montar({ runs: [daLoja, daPadaria], terminais: [cto, outroCto, { ...vivo("front", "working"), parent: "t9", cwd: PADARIA }] });
    expect(fases("Trocar o balcão")).toEqual(["roda: Front, trabalhando"]);
    expect(fases("Trocar a vitrine")).toEqual(["ruim: Front, parou sem entregar"]);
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
