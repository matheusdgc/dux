import { act, render } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { AGORA, passar } from "../../tests/dux";
import { conferidos } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import type { Conferidos } from "../tipos";
import { DuxProvider } from "./useDux";
import { useModelos } from "./useModelos";

beforeEach(() => void vi.useFakeTimers({ now: AGORA }));

const modelo = (name: string, removed = false) => ({ name, template: `${name}-dev`, label: name, removed });
let modelos: ReturnType<typeof useModelos>;
function Ver({ aVista, templates }: { aVista: boolean; templates: string[] }) {
  modelos = useModelos(aVista, templates);
  return null;
}
async function montar(templates: string[], respostas: Record<string, unknown> = {}, aVista = true) {
  const nucleo = nucleoFalso({
    estado_atual: tudoLido, modelos: [modelo("qwen"), modelo("velho", true)],
    conferir_modelos: ({ templates }: { templates: string[] }) => conferidos(templates), ...respostas,
  });
  const tela = (aVista: boolean, templates: string[]) => <DuxProvider responderDepois={{}}><Ver aVista={aVista} templates={templates} /></DuxProvider>;
  const { rerender } = render(tela(aVista, templates));
  await passar(0);
  return {
    ...nucleo,
    pedidos: () => nucleo.de("conferir_modelos").map((d) => d.templates),
    mostrar: (aVista: boolean, t = templates) => act(async () => rerender(tela(aVista, t))),
  };
}

test("confere ao aparecer, quando os modelos das filas mudam e quando chegam limites; escondido, não", async () => {
  const { pedidos, mostrar, emitir, de } = await montar(["codex-dev"], {}, false);
  await emitir("limites", { ...semLimites });
  expect([pedidos(), de("modelos")]).toEqual([[], []]);
  await mostrar(true);
  expect(pedidos()).toEqual([["codex-dev"]]);
  await mostrar(true, ["codex-dev"]);
  await passar(60_000);
  expect(pedidos()).toHaveLength(1);
  await mostrar(true, ["claude-dev", "codex-dev"]);
  expect(pedidos().slice(1)).toEqual([["claude-dev", "codex-dev"]]);
  await emitir("limites", { ...semLimites });
  expect(pedidos()).toHaveLength(3);
  expect(modelos).toMatchObject({ agora: (AGORA + 60_000) / 1000, uso: {}, erroModelos: null });
  await mostrar(false);
  await emitir("limites", { ...semLimites });
  expect(pedidos()).toHaveLength(3);
  // A lista de modelos só é lida de novo se a pessoa abre uma fila.
  await mostrar(true);
  expect(de("modelos")).toHaveLength(1);
});

test("sem nenhuma fila, não confere", async () => {
  expect((await montar([])).pedidos()).toEqual([]);
});

test("ao reler, confere também os cadastrados que não estão numa fila", async () => {
  const { pedidos, de } = await montar(["codex-dev"]);
  await act(async () => modelos.reler());
  expect(de("modelos")).toHaveLength(2);
  expect(pedidos().slice(-1)[0]).toEqual(["codex-dev", "qwen-dev"]);
  expect(Object.keys(modelos.conferidos!.modelos)).toEqual(["codex-dev", "qwen-dev"]);
});

test("o cadastrado que só a releitura traz também é conferido, e uma vez só se a resposta nunca vem", async () => {
  const { pedidos, respostas, emitir } = await montar(["codex-dev"], { conferir_modelos: conferidos(["codex-dev"]) });
  respostas.modelos = [modelo("qwen"), modelo("novo"), modelo("velho", true)];
  const antes = pedidos().length;
  await act(async () => modelos.reler());
  expect(pedidos().slice(antes)).toEqual([["codex-dev", "qwen-dev"], ["codex-dev", "novo-dev"]]);
  expect(modelos).toMatchObject({ conferindo: false, semResposta: ["qwen-dev", "novo-dev"] });
  await passar(60_000);
  expect(pedidos()).toHaveLength(antes + 2);
  await emitir("limites", { ...semLimites });
  expect(pedidos().slice(antes + 2)).toEqual([["codex-dev"]]);
});

test("um removido que volta a ser cadastrado é conferido", async () => {
  const { respostas } = await montar(["codex-dev"]);
  respostas.modelos = [modelo("qwen"), modelo("velho")];
  await act(async () => modelos.reler());
  expect(Object.keys(modelos.conferidos!.modelos)).toContain("velho-dev");
});

test("se só a primeira lista chega, e depois de abrir, os dela são conferidos", async () => {
  const listas: { chegar(m: unknown): void; falhar(e: unknown): void }[] = [];
  const { pedidos } = await montar(["codex-dev"], { modelos: () => new Promise((chegar, falhar) => { listas.push({ chegar, falhar }); }) });
  await act(async () => modelos.reler());
  await act(async () => listas[0].chegar([modelo("qwen")]));
  await act(async () => listas[1].falhar("O herdr-models não respondeu."));
  expect(pedidos().slice(-1)[0]).toEqual(["codex-dev", "qwen-dev"]);
});

test("escondido antes de conferir os outros, confere quando volta", async () => {
  const listas: ((m: unknown) => void)[] = [];
  const { pedidos, mostrar } = await montar(["codex-dev"], { modelos: () => new Promise((r) => { listas.push(r); }) });
  await act(async () => modelos.reler());
  await mostrar(false);
  const antes = pedidos().length;
  await act(async () => listas[1]([modelo("qwen")]));
  expect(pedidos()).toHaveLength(antes);
  await mostrar(true);
  expect(pedidos().slice(antes)).toEqual([["codex-dev", "qwen-dev"]]);
});

test("uma conferência por vez: o que muda no meio vai junto na seguinte", async () => {
  const chegam: ((c: Conferidos) => void)[] = [];
  const { pedidos, emitir, mostrar } = await montar(["codex-dev"], { conferir_modelos: () => new Promise((r) => { chegam.push(r); }) });
  const antes = pedidos().length;
  await emitir("limites", { ...semLimites });
  await mostrar(true, ["claude-dev"]);
  expect(pedidos()).toHaveLength(antes);
  await act(async () => chegam[0](conferidos(["codex-dev"])));
  expect(pedidos()).toHaveLength(antes + 1);
  expect(pedidos().slice(-1)[0]).toContain("claude-dev");
  // Escondido no meio, a seguinte não sai.
  await emitir("limites", { ...semLimites });
  await mostrar(false);
  await act(async () => chegam[1](conferidos(["claude-dev"])));
  expect(pedidos()).toHaveLength(antes + 1);
});

test("se o disco não responde, vale a conferência anterior", async () => {
  const { respostas, emitir } = await montar(["codex-dev"], { conferir_modelos: conferidos(["codex-dev"], { reservas: { codex: 80 } }) });
  respostas.conferir_modelos = conferidos([]);
  await emitir("limites", { ...semLimites });
  expect(modelos.conferidos).toEqual(conferidos(["codex-dev"], { reservas: { codex: 80 } }));
});

test("a lista de modelos que não deu para ler diz por quê, até reler", async () => {
  const { respostas } = await montar(["codex-dev"], { modelos: () => { throw "O herdr-models não respondeu."; } });
  expect([modelos.modelos, modelos.erroModelos]).toEqual([null, "O herdr-models não respondeu."]);
  respostas.modelos = [modelo("qwen")];
  await act(async () => modelos.reler());
  expect([modelos.modelos, modelos.erroModelos]).toEqual([[modelo("qwen")], null]);
});
