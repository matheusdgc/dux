import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { entregou, papel, rodada, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { DuxProvider } from "../estado/useDux";
import type { Run, Terminal } from "../tipos";
import { TarefaAberta } from "./TarefaAberta";

// Sem o arranjo de verdade: a tarefa aberta não depende de Times nem de outro bloco.
const abrirBloco = vi.hoisted(() => vi.fn());
vi.mock("./Arranjo", () => ({ useArranjo: () => ({ abrirBloco }) }));

const AGORA = new Date(2026, 11, 22, 10).getTime();
const SEG = AGORA / 1000;
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  workerFalso();
});
afterEach(() => {
  abrirBloco.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const PASTA = "C:/projetos/loja/.herdr/runs/vitrine";
const back = entregou("back", { task: `${PASTA}/back.task.md`, report: `${PASTA}/back.md`, report_em: SEG - 600, excerpt: ["Vitrine nova no ar."] });
const front = papel("front", { task: `${PASTA}/front.task.md` });
const vitrine = (r: Partial<Run> = {}) => run({ run: "vitrine", grupo: "vitrine", objetivo: "Trocar a vitrine", mtime: SEG - 600, roles: [back], ...r });
const resumo = (texto: string, em = SEG - 60) => ({ arquivo: `${PASTA}/resumo.md`, texto, em });
const pedido = (texto: string) => `Você é o Back.\n\n## Tarefa (orquestração "vitrine")\n\n${texto}\n\n## Economia de tokens\n\nLeia pouco.\n`;

const tela = (r: Run) => <DuxProvider responderDepois={{}}><TarefaAberta run={r} time="loja (CTO)" lider={undefined} /></DuxProvider>;
async function montar(r: Run, ler_relatorio: unknown = pedido("Troque as fotos."), terminais: Terminal[] = [], abertos = true) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais, tarefas: { runs: [r] } }, ler_relatorio });
  const { rerender, unmount } = await act(async () => render(tela(r)));
  if (abertos) await abrirPapeis();
  return { ...nucleo, unmount, trocar: (novo: Run) => act(async () => rerender(tela(novo))) };
}
const texto = () => document.body.textContent!;
const papeis = () => [...document.querySelectorAll<HTMLElement>(".papel")];
const abrirPapeis = () => act(async () => papeis().forEach((p) => fireEvent.click(p)));
const botao = (nome: string | RegExp) => screen.getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
/** Cada trecho, na ordem em que aparece na tela. */
const naOrdem = (...trechos: string[]) => {
  const onde = trechos.map((t) => texto().indexOf(t));
  expect(onde).not.toContain(-1);
  expect(onde).toEqual([...onde].sort((a, b) => a - b));
};
const SEM_RESUMO = "O líder não escreveu um resumo.";

test("o resumo, o plano e, por papel, o que foi pedido e o que voltou, nesta ordem", async () => {
  await montar(vitrine({ resumo: resumo("A vitrine está **no ar**."), etapas: ["Construção", "Revisão"] }));
  naOrdem("Resumo", "A vitrine está no ar.", "Plano", "Trocar a vitrine", "Construção", "Revisão", "Back", "O que foi pedido", "Troque as fotos.", "O que voltou", "Vitrine nova no ar.");
  expect(screen.getByText("no ar").tagName).toBe("STRONG");
  expect(texto()).not.toContain("de uma rodada anterior");
});

test("cada papel é uma linha: fechada, o texto do retorno em 3 linhas; aberta, o pedido, o retorno, os botões e as rodadas", async () => {
  const { de } = await montar(vitrine({ roles: [{ ...back, rodadas: [rodada(1)] }, front, papel("qa", { label: "QA", task: null })] }), undefined, [], false);
  expect(papeis().map((p) => p.getAttribute("aria-expanded"))).toEqual(["false", "false", "false"]);
  // Fechado, nem lê o pedido.
  expect([de("ler_relatorio"), screen.getAllByRole("button")]).toEqual([[], papeis()]);
  expect(document.querySelector(".cortado")!.textContent).toBe("Vitrine nova no ar.");
  await act(async () => { fireEvent.click(papeis()[0]); });
  expect(papeis().map((p) => p.getAttribute("aria-expanded"))).toEqual(["true", "false", "false"]);
  naOrdem("O que foi pedido", "Troque as fotos.", "O que voltou", "Vitrine nova no ar.", "Abrir relatório", "Rodadas anteriores (1)", "Front");
  await act(async () => { fireEvent.click(papeis()[2]); });
  expect(texto()).toContain("Ainda não foi chamado.");
  await act(async () => { fireEvent.click(papeis()[0]); });
  expect(texto()).not.toContain("O que foi pedido");
});

test("sem objetivo nem etapas, não há plano", async () => {
  await montar(vitrine({ objetivo: null }));
  expect(texto()).not.toContain("Plano");
});

test("sem resumo, só uma tarefa entregue diz que ele falta", async () => {
  const { trocar } = await montar(vitrine({ resumo: null }));
  expect(texto()).toContain(SEM_RESUMO);
  await trocar(vitrine({ resumo: resumo(" \n") }));
  expect(texto()).toContain(SEM_RESUMO);
  await trocar(vitrine({ resumo: null, mtime: SEG, roles: [back, front] }));
  expect(texto()).not.toContain("Resumo");
  expect(texto()).not.toContain(SEM_RESUMO);
});

test("um resumo mais velho que a última entrega é de uma rodada anterior", async () => {
  await montar(vitrine({ resumo: resumo("Primeira versão.", SEG - 700), roles: [{ ...back, report_em: SEG - 9000 }, entregou("qa", { report_em: SEG - 600 })] }));
  naOrdem("Resumo", "de uma rodada anterior", "Primeira versão.");
});

test("com uma rodada nova em andamento, o resumo também é de uma rodada anterior", async () => {
  const { trocar } = await montar(vitrine({ resumo: resumo("Pronto."), roles: [{ ...back, fresh: false }] }));
  naOrdem("Resumo", "de uma rodada anterior", "Pronto.");
  // Um papel que ninguém chamou não abre uma rodada.
  await trocar(vitrine({ resumo: resumo("Pronto."), roles: [back, papel("front", { task: null })] }));
  expect(texto()).not.toContain("de uma rodada anterior");
});

test("sem a hora de nenhum relatório, o resumo não é dado como antigo", async () => {
  await montar(vitrine({ resumo: resumo("Pronto."), roles: [{ ...back, report_em: undefined }] }));
  expect(texto()).toContain("Pronto.");
  expect(texto()).not.toContain("de uma rodada anterior");
});

test("um resumo que chegou ao limite do herdr-runs diz que foi cortado", async () => {
  const CORTADO = "O resumo foi cortado aqui.";
  const { trocar } = await montar(vitrine({ resumo: resumo("a".repeat(8000)) }));
  naOrdem("aaa", CORTADO, "Plano");
  await trocar(vitrine({ resumo: resumo("a".repeat(7999)) }));
  expect(texto()).not.toContain(CORTADO);
});

test("nada do que um agente escreve no resumo fica ativo, e os títulos dele ficam abaixo dos da tela", async () => {
  await montar(vitrine({ resumo: resumo("# Pronto\n\n<img src=x onerror=\"window.invadido = 1\">\n\n[veja](javascript:alert(1))") }));
  expect(document.querySelectorAll("img, a, [href], [src], [onerror]")).toHaveLength(0);
  expect(screen.queryAllByRole("link")).toHaveLength(0);
  expect(texto()).toContain("<img src=x onerror=");
  expect(texto()).toContain("veja");
  expect(screen.getByRole("heading", { name: "Pronto" }).tagName).toBe("H6");
});

test("um link do resumo que não abre diz por quê", async () => {
  const nucleo = await montar(vitrine({ resumo: resumo("[guia](https://exemplo.test/)") }));
  nucleo.respostas["plugin:opener|open_url"] = () => { throw "sem navegador"; };
  await act(async () => screen.getByRole("link", { name: "guia" }).click());
  expect(screen.getByRole("alert").textContent).toContain("sem navegador");
  // O aviso é do texto que saiu.
  await nucleo.trocar(vitrine({ resumo: resumo("Outro texto.") }));
  expect(texto()).toContain("Outro texto.");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("um resumo que não dá para formatar aparece como o líder o gravou", async () => {
  vi.stubGlobal("Worker", class { constructor() { throw new Error("bloqueado"); } });
  await montar(vitrine({ resumo: resumo("**cru**") }));
  expect(texto()).toContain("Não deu para formatar este resumo.");
  expect(document.querySelector("pre")!.textContent).toBe("**cru**");
});

test("o que foi pedido vem do arquivo do papel, em 3 linhas, e Mostrar tudo o abre formatado", async () => {
  const { de } = await montar(vitrine(), pedido("## Contexto\n\nTroque as fotos.\n\n- **Feito** quando estiver no ar."));
  expect(de("ler_relatorio")).toEqual([{ caminho: back.task }]);
  expect(texto()).not.toContain("Você é o Back.");
  expect(texto()).not.toContain("Leia pouco.");
  expect(document.querySelector(".cortado")!.textContent).toBe("Troque as fotos. Feito quando estiver no ar.");
  const abrir = botao(/^Mostrar tudo: .*Back, Trocar a vitrine, loja \(CTO\)$/);
  expect(abrir.getAttribute("aria-expanded")).toBe("false");
  await act(async () => fireEvent.click(abrir));
  // O mesmo botão: o foco continua nele.
  expect([abrir.isConnected, abrir.getAttribute("aria-expanded"), abrir.textContent]).toEqual([true, "true", "Mostrar menos"]);
  expect(abrir.getAttribute("aria-label")).toBe("Mostrar menos: o que foi pedido, Back, Trocar a vitrine, loja (CTO)");
  expect(document.querySelector(".cortado")).toBeNull();
  expect(screen.getByText("Feito").tagName).toBe("STRONG");
  await act(async () => fireEvent.click(abrir));
  expect(document.querySelector(".cortado")).toBeTruthy();
});

test("um pedido só de código aparece como o líder escreveu", async () => {
  await montar(vitrine(), pedido("```\nnpm test\n```"));
  expect(document.querySelector(".cortado")!.textContent).toContain("npm test");
});

test("um pedido que não dá para ler diz isso, e o resto continua", async () => {
  await montar(vitrine({ roles: [back, front] }), ({ caminho }: { caminho: string }) => {
    if (caminho === back.task) throw "Acesso negado.";
    return pedido("Faça a tela.");
  });
  expect(screen.getByRole("alert").textContent).toContain("Não deu para ler o pedido");
  expect(screen.getByRole("alert").textContent).toContain("Acesso negado.");
  expect(texto()).toContain("Vitrine nova no ar.");
  expect(texto()).toContain("Faça a tela.");
});

test("tentar de novo lê o pedido outra vez, e o foco não se perde com o aviso", async () => {
  const nucleo = await montar(vitrine(), () => { throw "Acesso negado."; });
  nucleo.respostas.ler_relatorio = pedido("Troque as fotos.");
  botao(/^Tentar de novo/).focus();
  await clicar(/^Tentar de novo/);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(texto()).toContain("Troque as fotos.");
  expect(document.activeElement!.textContent).toBe("O que foi pedido");
});

test("uma releitura que falha diz isso e guarda o último texto", async () => {
  const nucleo = await montar(vitrine());
  nucleo.respostas.ler_relatorio = () => { throw "Acesso negado."; };
  await nucleo.trocar(vitrine({ mtime: SEG }));
  expect(screen.getByRole("alert").textContent).toContain("Acesso negado.");
  naOrdem("Não deu para ler o pedido", "O texto abaixo é o da última leitura que deu certo.", "Troque as fotos.");
});

test("um pedido que não chega em 10 s diz isso, e a resposta que vier depois ainda vale", async () => {
  let responder!: (texto: string) => void;
  await montar(vitrine(), () => new Promise((r) => { responder = r; }));
  await act(() => vi.advanceTimersByTimeAsync(9_900));
  expect(texto()).toContain("Lendo o pedido…");
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(texto()).not.toContain("Lendo");
  expect(screen.getByRole("alert").textContent).toContain("A leitura passou de 10 segundos.");
  await act(async () => responder(pedido("Chegou.")));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(texto()).toContain("Chegou.");
});

test("sem o arquivo do pedido, ou com ele vazio", async () => {
  const { de, trocar } = await montar(vitrine({ roles: [{ ...back, task: null }] }), pedido(""));
  expect(texto()).not.toContain("O que foi pedido");
  expect(de("ler_relatorio")).toEqual([]);
  await trocar(vitrine());
  expect(texto()).toContain("O pedido está vazio.");
  expect(screen.queryByRole("button", { name: /^Mostrar/ })).toBeNull();
});

test("o pedido só é lido de novo quando o run muda, e uma resposta velha não cobre a nova", async () => {
  const respostas: ((texto: string) => void)[] = [];
  const { de, trocar, unmount } = await montar(vitrine(), () => new Promise((r) => respostas.push(r)));
  expect(texto()).toContain("Lendo o pedido…");
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  await trocar(vitrine());
  expect(de("ler_relatorio")).toHaveLength(1);
  await trocar(vitrine({ mtime: SEG }));
  expect(de("ler_relatorio")).toHaveLength(2);
  await act(async () => respostas[1](pedido("Segunda versão.")));
  await act(async () => respostas[0](pedido("Primeira versão.")));
  expect(texto()).toContain("Segunda versão.");
  expect(texto()).not.toContain("Primeira versão.");
  // Relendo, o texto de antes continua à vista.
  await trocar(vitrine({ mtime: SEG + 1 }));
  expect(texto()).toContain("Segunda versão.");
  // Outro arquivo: o texto do anterior não pode passar por dele.
  await trocar(vitrine({ mtime: SEG + 1, roles: [{ ...back, task: `${PASTA}/outro.task.md` }] }));
  expect(texto()).toContain("Lendo o pedido…");
  unmount();
  await act(async () => respostas[3](pedido("Tarde demais.")));
});

test("as rodadas anteriores ficam fechadas; abertas, o pedido e o relatório de cada uma abrem ao lado", async () => {
  const rodadas = [rodada(2, { pedido: null, em: SEG - 7200 }), rodada(1, { em: SEG - 86_400 })];
  // `rounds` também conta cópias que o líder nomeou de outro jeito.
  await montar(vitrine({ roles: [{ ...back, rounds: 5, rodadas }] }));
  const abrir = botao(/^Rodadas anteriores \(2\): /);
  expect(abrir.getAttribute("aria-expanded")).toBe("false");
  expect(texto()).not.toContain("Rodada 2");
  await act(async () => fireEvent.click(abrir));
  expect(abrir.getAttribute("aria-expanded")).toBe("true");
  const [segunda, primeira] = [...document.querySelectorAll<HTMLElement>(".rodadas > li")];
  expect(segunda.textContent).toContain("Rodada 2, hoje às 08:00");
  expect(primeira.textContent).toContain("Rodada 1, ontem às 10:00");
  // Sem o pedido guardado, só o relatório.
  expect(within(segunda).getAllByRole("button").map((b) => b.textContent)).toEqual(["Relatório"]);
  await clicar("Pedido: Back, Trocar a vitrine, rodada 1, loja (CTO)");
  await clicar("Relatório: Back, Trocar a vitrine, rodada 1, loja (CTO)");
  expect(abrirBloco.mock.calls).toEqual([
    ["relatorio", { caminho: rodadas[1].pedido, titulo: "Pedido: Back, Trocar a vitrine, rodada 1", time: "loja (CTO)" }],
    ["relatorio", { caminho: rodadas[1].relatorio, titulo: "Back, Trocar a vitrine, rodada 1", time: "loja (CTO)" }],
  ]);
});

test("um run de um herdr-runs antigo abre com o que ele já tinha", async () => {
  const vivo = terminal({ address: "t2", name: "vitrine-back-claude", status: "idle" });
  await montar(vitrine({ roles: [{ ...back, rounds: 2 }] }), undefined, [vivo]);
  // Ele nunca diz se há um resumo: a tela também não.
  for (const novo of ["Resumo", SEM_RESUMO, "Rodadas anteriores"]) expect(texto()).not.toContain(novo);
  expect(document.querySelector(".papel")!.textContent!.trim()).toBe("Back entregou Novo há 10 min");
  expect(texto()).toContain("Vitrine nova no ar.");
  await clicar("Abrir relatório: Back, Trocar a vitrine, loja (CTO)");
  await clicar("Abrir terminal: Back, Trocar a vitrine, loja (CTO)");
  expect(abrirBloco.mock.calls.map(([tipo]) => tipo)).toEqual(["relatorio", "terminal"]);
});
