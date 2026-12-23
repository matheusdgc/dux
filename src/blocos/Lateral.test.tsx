import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { entregou, papel, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { DuxProvider } from "../estado/useDux";
import * as regras from "../regras/times";
import type { Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

const AGORA = new Date(2026, 11, 22, 10).getTime();
const SEG = AGORA / 1000;
const rolou = vi.fn<(alvo: Element) => void>();
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  // O jsdom não rola.
  Element.prototype.scrollIntoView = function () { rolou(this); };
});
afterEach(() => {
  vi.restoreAllMocks();
  rolou.mockReset();
});

const daLoja = { project: "C:/projetos/loja", folder: "C:/projetos/loja" };
const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "idle", cwd: "C:/projetos/loja" });
const cmo = terminal({ address: "t5", name: "cmo-padaria", template: "cmo", status: "working", cwd: "C:/projetos/padaria" });
const front = (t: Partial<Terminal> = {}) => terminal({
  address: "t2", name: "login-front-claude", parent: "t1", status: "blocked", status_ms: AGORA - 60_000, turn: 3,
  status_msg: "answer: Posso publicar? (Sim · Não)", cwd: "C:/projetos/loja", ...t,
});
const pronta = run({ run: "vitrine", grupo: "vitrine", objetivo: "Trocar a vitrine", mtime: SEG - 60, roles: [entregou("back", { report: "C:/projetos/loja/back.md", report_em: SEG - 60 })], cto: { address: "t1", name: "cto-loja" }, ...daLoja });

interface Inicio { terminais?: Terminal[]; runs?: Run[]; limites?: unknown; salvo?: unknown }
async function montar({ terminais = [cto], runs = [], limites = semLimites, salvo = null }: Inicio = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais, tarefas: { runs, lido_em: SEG }, limites } });
  await act(async () => { render(<DuxProvider responderDepois={{}}><Arranjo salvo={salvo} aoMudar={vi.fn()} /></DuxProvider>); });
  return nucleo;
}
const menu = () => within(screen.getByRole("navigation", { name: "Menu" }));
const botao = (nome: string | RegExp) => menu().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const abas = () => screen.queryAllByRole("tab").map((aba) => aba.getAttribute("aria-label"));
const times = () => menu().queryAllByRole("list", { name: "Times" }).flatMap((l) => within(l).getAllByRole("button"));
const marcados = () => menu().getAllByRole("button").filter((b) => b.getAttribute("aria-current") === "true").map((b) => b.title);

test("sem ninguém esperando nem nada novo, os itens são só os nomes", async () => {
  await montar({ terminais: [] });
  for (const nome of ["Esperando você", "Times", "Limites", "Blocos", "Aparência"]) expect(botao(nome)).toBeTruthy();
  expect(times()).toEqual([]);
});

test("quem espera e os retornos novos são contados, por escrito para leitores de tela", async () => {
  await montar({ terminais: [cto, front()], runs: [pronta] });
  expect(botao("Esperando você, 1 pedido").querySelector("[data-espera]")?.textContent).toBe("1");
  expect(botao("Times, 1 retorno novo")).toBeTruthy();
});

test("cada time com o projeto, o tipo do líder, o estado em palavra e os retornos novos", async () => {
  const { emitir } = await montar({ terminais: [cto, cmo], runs: [pronta] });
  expect(times().map((b) => b.querySelector("i")!.dataset.estado)).toEqual(["parado", "rodando"]);
  expect(botao("loja, CTO, parado, 1 retorno novo").querySelector("small")?.textContent).toBe("CTO, parado");
  expect(botao("padaria, CMO, rodando")).toBeTruthy();
  // O líder parou, e a tarefa dele continua.
  const rodando = { ...pronta, run: "login", grupo: "login", dir: "C:/projetos/loja/login", roles: [papel("front")] };
  await emitir("tarefas", { runs: [rodando], lido_em: SEG });
  await emitir("terminais", [cto, front({ status: "working", status_msg: null })]);
  expect(botao("loja, CTO, rodando")).toBeTruthy();
  await emitir("terminais", [{ ...cto, status: "blocked", status_kind: "permission" }]);
  expect(botao(/^loja, CTO, esperando você/)).toBeTruthy();
});

test("um time leva a rolagem e o foco para ele, também com o bloco Times fechado", async () => {
  await montar({ terminais: [cto, cmo] });
  const secao = () => screen.getByRole("region", { name: "padaria (CMO)" });
  await clicar(/^padaria/);
  expect(document.activeElement).toBe(secao());
  expect(rolou.mock.lastCall![0]).toBe(secao());
  fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
  expect(abas()).toEqual([]);
  await clicar(/^padaria/);
  expect(abas()).toEqual(["Times"]);
  expect(document.activeElement).toBe(secao());
});

test("Esperando você abre Times no alto, com o foco no pedido, e nunca num botão dele", async () => {
  await montar({ terminais: [cto, front()] });
  const rolagem = document.querySelector(".composto")!;
  rolagem.scrollTop = 300;
  await clicar(/^Esperando você/);
  expect(rolagem.scrollTop).toBe(0);
  expect(document.activeElement?.matches("li[data-pedido]")).toBe(true);
  expect(abas()).toEqual(["Times"]);
});

test("com o bloco separado aberto, Esperando você mostra ele", async () => {
  await montar({ terminais: [cto, front()], salvo: tresBlocos() });
  await clicar(/^Esperando você/);
  expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "1 esperando você" }));
});

test("sem ninguém esperando, o foco vai para o bloco Times", async () => {
  await montar();
  await clicar("Esperando você");
  expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "Times" }));
});

test("os blocos à vista ficam marcados", async () => {
  await montar();
  expect(marcados()).toEqual(["Times"]);
  await clicar("Aparência");
  expect(marcados()).toEqual(["Times", "Aparência"]);
  await clicar("Limites");
  expect(marcados()).toEqual(["Times", "Limites", "Aparência"]);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar Times" })); });
  expect(marcados()).toEqual(["Limites", "Aparência"]);
});

test("Limites: uma linha por modelo, com a barra e o estado, e uma frase quando não deu para ler", async () => {
  const uso = [
    { nome: "claude", rotulo: "Claude", limites: { em: SEG, janelas: [{ nome: "semana", usado: 30 }] } },
    { nome: "local", rotulo: "Local", estado: { tipo: "sem-login" } },
  ];
  const { emitir } = await montar({ limites: { ...semLimites, uso } });
  const linhas = () => [...document.querySelectorAll<HTMLElement>(".lista-limites li")];
  expect(linhas().map((l) => l.textContent)).toEqual(["Claude semana: 30%", "Local sem login, sem login"]);
  expect(linhas().map((l) => l.title)).toEqual(["", "sem login"]);
  const [barra, ...outras] = menu().getAllByRole<HTMLMeterElement>("meter");
  expect(outras).toEqual([]);
  expect([barra.getAttribute("aria-label"), barra.value, barra.max]).toEqual(["Uso de Claude", 30, 100]);
  expect(menu().queryByText("Não deu para ler agora.")).toBeNull();
  await emitir("limites", { ...semLimites, uso, erro: "O herdr-uso não respondeu." });
  expect(menu().getByText("Não deu para ler agora.")).toBeTruthy();
  expect(linhas()).toHaveLength(2);
});

test("uma falha nos itens não leva junto o menu Blocos nem a janela", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(regras, "times").mockImplementation(() => { throw new Error("dado estranho"); });
  await montar();
  expect(menu().getByRole("alert").textContent).toContain("dado estranho");
  expect(botao("Blocos")).toBeTruthy();
  expect(botao("Aparência")).toBeTruthy();
});
