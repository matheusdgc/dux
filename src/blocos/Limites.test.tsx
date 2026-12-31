import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import uso from "../../tests/fixtures/uso.json";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { Arranjo } from "./Arranjo";

afterEach(() => vi.restoreAllMocks());

const comUso = { uso, pendentes: [], erro: null };
async function montar(limites: unknown = comUso) {
  vi.useFakeTimers({ now: 1790000060_000 });
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, limites } });
  await act(async () => { render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={tresBlocos()} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return nucleo;
}
const painel = () => screen.getByRole("tabpanel", { name: "Limites" });
const bloco = () => within(painel());
const linhas = () => bloco().queryAllByRole("listitem").map((l) => l.textContent);

test("uma linha por modelo, com cada janela e o estado em palavras", async () => {
  await montar();
  expect(bloco().getByRole("list", { name: "Uso de cada modelo" })).toBeTruthy();
  expect(linhas()).toEqual([
    "Codex5 h: 55% usado semana: 41% usado ",
    "Modelo Asaldo R$ 12,00 de R$ 20,00 pulado às 15:01: sem cota",
    "modelo-bsem limite informado ",
  ]);
});

test("a barra mede a janela mais cheia, e não existe sem um limite informado", async () => {
  await montar();
  const medidas = () => bloco().getAllByRole("listitem").map((l) => l.querySelector("meter")?.value);
  expect(medidas()).toEqual([55, undefined, undefined]);
});

test("a idade do dado cresce com o relógio", async () => {
  await montar();
  await act(() => vi.advanceTimersByTimeAsync(20 * 60_000));
  expect(linhas()[0]).toContain("lido há 21 min");
});

test("carregando, depois vazio", async () => {
  const { emitir } = await montar(null);
  expect(painel().textContent).toBe("Lendo os limites…");
  await emitir("limites", { ...comUso, uso: [] });
  expect(painel().textContent).toBe("Nenhum modelo com uso para mostrar.");
});

test("com erro, a mensagem, Tentar de novo e o último dado marcado como antigo", async () => {
  const { de, emitir } = await montar();
  await emitir("limites", { ...comUso, erro: "O herdr-uso não respondeu." });
  expect(bloco().getByRole("alert").textContent).toContain("O herdr-uso não respondeu.");
  expect(linhas()).toHaveLength(3);
  expect(painel().textContent).toContain("da última leitura que deu certo");
  await act(async () => { fireEvent.click(bloco().getByRole("button", { name: /^Tentar de novo/ })); });
  expect(de("tentar_de_novo").slice(-1)).toEqual([{ qual: "limites" }]);
  await emitir("limites", comUso);
  expect(bloco().queryByRole("alert")).toBeNull();
});

test("um erro sem dado nenhum não diz que está vazio nem carregando", async () => {
  await montar({ uso: null, pendentes: null, erro: "Falta o Python." });
  expect(bloco().getByRole("alert").textContent).toContain("Falta o Python.");
  expect(painel().textContent).not.toMatch(/Nenhum|Lendo|última leitura/);
});

const PAUSA = { on: true, "5 horas": 80, semana: 80 };
const relidas = (de: (c: string) => unknown[]) => de("tentar_de_novo").length;

test("só os modelos que têm pausa a mostram e mudam", async () => {
  const { emitir } = await montar();
  expect(bloco().queryByRole("button")).toBeNull();
  expect(painel().textContent).not.toContain("antes de usar");
  await emitir("limites", { ...comUso, pausas: { codex: PAUSA, "outro-codex": PAUSA } });
  expect(bloco().getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Mudar: a pausa do Codex"]);
  expect(linhas()[0]).toContain("Pergunta antes de usar: 80% nas 5 h, 80% na semana");
  await emitir("limites", { ...comUso, pausas: null });
  expect(linhas()).toHaveLength(3);
});

test("diz para quem os limites valem", async () => {
  await montar();
  expect(bloco().getByText("Vale para todas as organizações, neste computador.")).toBeTruthy();
});

test("abrir o bloco e voltar para a janela releem só as pausas", async () => {
  const { de } = await montar({ ...comUso, pausas: { codex: PAUSA } });
  const aoAbrir = relidas(de);
  expect(aoAbrir).toBeGreaterThan(0);
  await act(async () => { fireEvent.focus(window); });
  expect(relidas(de)).toBe(aoAbrir + 1);
  expect(de("tentar_de_novo").every(({ qual }) => qual === "pausas")).toBe(true);
});

test("escondido, não relê nada; de volta à vista, relê uma vez", async () => {
  const { de } = await montar({ ...comUso, pausas: { codex: PAUSA } });
  const aoAbrir = relidas(de);
  const janela = (estado: "hidden" | "visible") => act(async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(estado);
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await janela("hidden");
  await act(async () => { fireEvent.focus(window); });
  expect(relidas(de)).toBe(aoAbrir);
  await janela("visible");
  await act(async () => { fireEvent.focus(window); });
  expect(relidas(de)).toBe(aoAbrir + 2);
});

test("se só as pausas falham, só Limites diz, e os números de uso continuam valendo", async () => {
  const { de, emitir } = await montar();
  await emitir("limites", { ...comUso, pausas: { codex: PAUSA }, erro_pausas: "O script do Herdr demorou demais e foi parado." });
  expect(screen.getAllByRole("alert").flatMap((a) => a.textContent || [])).toEqual([expect.stringContaining("Não deu para ler as pausasO script do Herdr demorou demais e foi parado.")]);
  expect(painel().textContent).not.toMatch(/ler os limites|última leitura/);
  const antes = relidas(de);
  await act(async () => { fireEvent.click(bloco().getByRole("button", { name: "Tentar de novo: Não deu para ler as pausas" })); });
  expect(de("tentar_de_novo").slice(antes)).toEqual([{ qual: "pausas" }]);
});
