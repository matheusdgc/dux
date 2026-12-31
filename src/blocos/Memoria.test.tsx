/** A seção "Memória dos agentes" de Configurações: o que o ai-memory respondeu e, sem ele, como instalar. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { nucleoFalso } from "../../tests/nucleo";
import type { Memoria as Lida } from "../tipos";
import { Memoria } from "./Memoria";

/** Sempre à vista; o vai e vem do dockview está em `Configuracoes.test.tsx`. */
const api = { isVisible: true, onDidVisibilityChange: () => ({ dispose() {} }) } as unknown as Parameters<typeof Memoria>[0]["api"];

const INTRO = "O ai-memory guarda o que os agentes fazem. Quem assume uma tarefa sabe onde o outro parou.";
const PROJETO = "https://github.com/akitaonrails/ai-memory";
const INSTALAR = "irm https://github.com/akitaonrails/ai-memory/releases/latest/download/install.ps1 | iex", LIGAR = "ai-memory setup";
const SEM: Lida = { estado: "sem_programa" };
const funcionando = (versao: string | null = "3.8.4", esperando: number | null = 0): Lida => ({ estado: "funcionando", versao, esperando });

const writeText = vi.fn<(texto: string) => Promise<void>>();
beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function montar(ler_memoria: unknown) {
  const nucleo = nucleoFalso({ ler_memoria });
  const tela = await act(async () => render(<Memoria api={api} />));
  return { ...nucleo, ...tela };
}
/** Uma conferida que só responde quando o teste manda. */
function demorada() {
  let responder!: (lida: Lida) => void;
  return { ler: () => new Promise<Lida>((r) => { responder = r; }), responder: (lida: Lida) => act(async () => responder(lida)) };
}
const clicar = (el: HTMLElement) => act(async () => { el.focus(); fireEvent.click(el); });
const botao = (nome: RegExp) => screen.getByRole("button", { name: nome });
const deNovo = () => botao(/^Conferir de novo/), copiar = (qual: number) => screen.getAllByRole("button", { name: /^Copiar/ })[qual];
/** Tudo que um leitor de telas anuncia. */
const dito = () => screen.getAllByRole("status").flatMap((s) => [...s.querySelectorAll("p, span")].map((p) => p.textContent).concat(s.children.length ? [] : s.textContent!)).filter(Boolean);
const instrucoes = () => screen.queryByRole("list");

test.each<[string, Lida, string[]]>([
  ["funcionando", funcionando(), ["Funcionando, versão 3.8.4."]],
  ["com fila", funcionando("3.8.4", 12), ["Funcionando, versão 3.8.4.", "12 anotações esperando para entrar."]],
  ["com uma na fila", funcionando("3.8.4", 1), ["Funcionando, versão 3.8.4.", "1 anotação esperando para entrar."]],
  ["sem versão nem fila", funcionando(null, null), ["Funcionando."]],
  ["sem resposta", { estado: "sem_resposta" }, ["Está ligado ou abrindo, mas não respondeu em 20 segundos. Os agentes trabalham sem ele enquanto isso."]],
  ["parada", { estado: "parada", motivo: "connection refused" }, ["Está instalado, mas não respondeu: connection refused."]],
  ["sem o programa", SEM, ["Não achei o ai-memory neste computador. O Dux funciona sem ele."]],
])("%s: diz o estado inteiro, e só recomenda sem o programa", async (_, lida, frases) => {
  await montar(lida);
  expect(screen.getByText(INTRO)).toBeTruthy();
  expect(dito()).toEqual(frases);
  expect([!!instrucoes(), !!deNovo(), !!screen.getByRole("link", { name: /^Ver o projeto/ })]).toEqual([lida.estado === "sem_programa", true, true]);
});

test.each([
  ["O programa saiu com o código 3.", "o programa saiu com o código 3."],
  ["O programa não abriu: Acesso negado. (os error 5).", "o programa não abriu: Acesso negado. (os error 5)."],
  ["HTTP 500", "HTTP 500."],
  ["is the server running?", "is the server running?"],
])("o motivo %j continua a frase, com um ponto só", async (motivo, fim) => {
  await montar({ estado: "parada", motivo });
  expect(dito()).toEqual([`Está instalado, mas não respondeu: ${fim}`]);
});

test("o próprio Dux falhou: diz o erro, e dá para conferir de novo", async () => {
  const { respostas } = await montar(() => Promise.reject("sem núcleo"));
  expect(dito()).toEqual(["Não deu para conferir. sem núcleo"]);
  respostas.ler_memoria = funcionando();
  await clicar(deNovo());
  expect(dito()).toEqual(["Funcionando, versão 3.8.4."]);
});

test("sem o programa, diz por que, os dois passos na ordem e o que o segundo faz", async () => {
  await montar(SEM);
  expect(screen.getByText("Com ele, um agente que troca de modelo ou volta no dia seguinte continua de onde parou, e o que ele guarda fica neste computador. No Windows, o projeto ainda chama o suporte de experimental.")).toBeTruthy();
  expect(screen.getAllByRole("listitem").map((li) => [li.querySelector("p")!.textContent, li.querySelector("code")!.textContent])).toEqual([["Instale, no PowerShell:", INSTALAR], ["Ligue aos seus agentes:", LIGAR]]);
  expect(screen.getByText("O segundo mostra o que vai mudar nos agentes e pergunta antes.")).toBeTruthy();
  expect(writeText).not.toHaveBeenCalled();
});

test("cada Copiar copia só o comando dele, e diz ao lado se deu certo", async () => {
  await montar(SEM);
  const doPasso = (i: number) => screen.getAllByRole("listitem")[i].querySelector("[role=status]")!.textContent;
  await clicar(copiar(0));
  expect([writeText.mock.calls, doPasso(0), doPasso(1)]).toEqual([[[INSTALAR]], "Copiado", ""]);
  writeText.mockRejectedValueOnce(new Error("não"));
  await clicar(copiar(1));
  expect([writeText.mock.calls[1], doPasso(1)]).toEqual([[LIGAR], "Não copiou"]);
});

test("copiar de novo logo depois diz de novo, e por mais um segundo e meio", async () => {
  vi.useFakeTimers();
  await montar(SEM);
  const dito = () => screen.getAllByRole("listitem")[0].querySelector("[role=status]")!.textContent, passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  await clicar(copiar(0));
  await passar(1000);
  let copiou!: () => void;
  writeText.mockReturnValueOnce(new Promise((r) => { copiou = r; }));
  await clicar(copiar(0));
  // O mesmo texto só é anunciado se sair antes.
  expect(dito()).toBe("");
  await act(async () => copiou());
  await passar(1400);
  expect(dito()).toBe("Copiado");
  await passar(100);
  expect(dito()).toBe("");
});

test("Ver o projeto abre o endereço exato e, se não abrir, mostra o endereço", async () => {
  const { de, respostas } = await montar(funcionando());
  const link = screen.getByRole("link", { name: /^Ver o projeto/ });
  await clicar(link);
  expect(de("plugin:opener|open_url")).toMatchObject([{ url: PROJETO }]);
  expect(screen.queryByRole("alert")).toBeNull();
  respostas["plugin:opener|open_url"] = () => Promise.reject("sem navegador");
  await clicar(link);
  expect(screen.getByRole("alert").textContent).toContain(PROJETO);
});

test("a primeira conferida diz que está conferindo, e o botão espera por ela", async () => {
  const { ler, responder } = demorada();
  const { de } = await montar(ler);
  expect([dito(), deNovo().getAttribute("aria-disabled")]).toEqual([["Conferindo…"], "true"]);
  await clicar(deNovo());
  expect(de("ler_memoria")).toHaveLength(1);
  await responder(funcionando());
  expect([dito(), deNovo().getAttribute("aria-disabled")]).toEqual([["Funcionando, versão 3.8.4."], "false"]);
});

test("Conferir de novo: um clique duplo confere uma vez, o foco e o estado de antes ficam, e a mesma resposta é dita de novo", async () => {
  const { ler, responder } = demorada();
  const { de, respostas } = await montar(funcionando());
  respostas.ler_memoria = ler;
  const antes = screen.getByText("Funcionando, versão 3.8.4.");
  await clicar(deNovo());
  await clicar(deNovo());
  expect(de("ler_memoria")).toHaveLength(2);
  expect([dito(), deNovo().getAttribute("aria-disabled"), document.activeElement]).toEqual([["Funcionando, versão 3.8.4.", "Conferindo…"], "true", deNovo()]);
  expect(document.getElementById(deNovo().getAttribute("aria-describedby")!)!.textContent).toBe("Conferindo…");
  await responder(funcionando());
  expect([dito(), document.activeElement]).toEqual([["Funcionando, versão 3.8.4."], deNovo()]);
  // Um texto que não muda não é anunciado: ele entra de novo.
  expect(antes.isConnected).toBe(false);
});

test("o foco que estava num Copiar vai para o estado quando o ai-memory aparece", async () => {
  const { ler, responder } = demorada();
  const { respostas } = await montar(SEM);
  respostas.ler_memoria = ler;
  await clicar(deNovo());
  copiar(1).focus();
  await responder(funcionando());
  expect(document.activeElement!.textContent).toBe("Funcionando, versão 3.8.4.");
});

test("fechar no meio não dá erro", async () => {
  const erros = vi.spyOn(console, "error");
  const { ler, responder } = demorada();
  const { unmount } = await montar(ler);
  unmount();
  await responder(funcionando());
  expect(erros).not.toHaveBeenCalled();
});
