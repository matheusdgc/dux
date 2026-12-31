/** A seção Motor de Configurações: a chave dos líderes novos no motor do Dux. */
import { emit } from "@tauri-apps/api/event";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { terminal } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Motor, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

beforeEach(() => { Element.prototype.scrollIntoView = () => {}; });

const DESLIGADO: Motor = { ligado: false, erro: null, lido: true, herdr_lido: true }, LIGADO = { ...DESLIGADO, ligado: true };
const NAO = "Há um hc na pasta bin do seu usuário, e ele passaria na frente do motor do Dux.";
const dele = (address: string, t: Partial<Terminal> = {}) => terminal({ address, name: `cto-${address}`, template: "cto", agente: null, ...t });

async function montar({ motor = DESLIGADO, terminais = [] as Terminal[], ligar_motor = undefined as unknown } = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, motor, terminais }, ligar_motor });
  await act(async () => { render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  await abrir();
  return nucleo;
}
const clicar = (el: HTMLElement) => act(async () => { el.focus(); fireEvent.click(el); });
const abrir = () => clicar(within(screen.getByRole("navigation", { name: "Menu" })).getByRole("button", { name: "Configurações" }));
const secao = () => screen.getByRole("region", { name: "Motor" });
const chave = () => within(secao()).getByRole<HTMLInputElement>("checkbox", { name: "Abrir líderes novos no motor do Dux" });
const texto = () => secao().textContent!;
const descrita = () => chave().getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent).join(" ");

test("começa desligada, em teste, e diz o que muda", async () => {
  await montar();
  expect([chave().checked, chave().getAttribute("aria-disabled")]).toEqual([false, "false"]);
  expect(within(secao()).getByRole("heading", { name: "Motor" }).parentElement!.textContent).toBe("Motor em teste");
  expect(descrita()).toContain("em teste Os papéis vão junto com o líder. Os que já estão abertos continuam onde estão.");
  expect(texto()).not.toContain("no motor do Dux.");
});

test("conta os agentes abertos nele, líderes e papéis, e nada com nenhum", async () => {
  const nucleo = await montar({ terminais: [terminal({ address: "t1" }), dele("d1", { state: "finished" }), dele("d2", { state: "lost" })] });
  const conta = () => texto().match(/\d+ agentes? abertos? no motor do Dux\./)?.[0];
  expect(conta()).toBeUndefined();
  await nucleo.emitir("terminais", [dele("d1")]);
  expect(conta()).toBe("1 agente aberto no motor do Dux.");
  // O vigia que os scripts do time abrem não é um agente.
  await nucleo.emitir("terminais", [dele("d1"), dele("d3", { state: "starting", template: null, parent: "d1" }), dele("d4", { name: "herdr-watch", template: null })]);
  expect(conta()).toBe("2 agentes abertos no motor do Dux.");
});

test("fica presa enquanto muda, mesmo com o bloco fechado e aberto de novo, e só mostra o que o núcleo disse", async () => {
  let responder!: () => void;
  const nucleo = await montar({ ligar_motor: () => new Promise<void>((r) => { responder = r; }) });
  await clicar(chave());
  expect([chave().checked, chave().getAttribute("aria-disabled"), descrita()]).toEqual([false, "true", expect.stringContaining("Ligando o motor do Dux…")]);
  await clicar(chave());
  await clicar(within(screen.getByRole("tab", { name: "Configurações" })).getByRole("button", { hidden: true }));
  expect(screen.queryByRole("region", { name: "Motor" })).toBeNull();
  await abrir();
  expect(chave().getAttribute("aria-disabled")).toBe("true");
  expect(nucleo.de("ligar_motor")).toEqual([{ ligado: true }]);
  await act(async () => { await emit("dux://motor", LIGADO); responder(); });
  expect([chave().checked, chave().getAttribute("aria-disabled")]).toEqual([true, "false"]);
  expect(texto()).not.toContain("Ligando");
});

test("desligar diz que está desligando", async () => {
  const nucleo = await montar({ motor: LIGADO, ligar_motor: () => new Promise(() => {}) });
  await clicar(chave());
  expect(nucleo.de("ligar_motor")).toEqual([{ ligado: false }]);
  expect([chave().checked, texto()]).toEqual([true, expect.stringContaining("Desligando…")]);
});

test("a recusa aparece uma vez ao lado dela, com o foco onde estava, e sai com o clique seguinte", async () => {
  const nucleo = await montar({ ligar_motor: async () => { await emit("dux://motor", { ...DESLIGADO, erro: NAO }); throw NAO; } });
  await clicar(chave());
  expect(within(secao()).getAllByText(NAO)).toHaveLength(1);
  expect(within(secao()).getByRole("alert").textContent).toBe(NAO);
  expect([chave().checked, descrita(), document.activeElement]).toEqual([false, expect.stringContaining(NAO), chave()]);
  nucleo.respostas.ligar_motor = () => emit("dux://motor", LIGADO);
  await clicar(chave());
  expect([chave().checked, within(secao()).queryByText(NAO)]).toEqual([true, null]);
});

test("ligada e sem responder, diz por quê", async () => {
  const nucleo = await montar({ motor: { ...LIGADO, erro: NAO, lido: false } });
  expect([chave().checked, within(secao()).getByRole("alert").textContent]).toEqual([true, NAO]);
  await nucleo.emitir("motor", LIGADO);
  expect(within(secao()).getByRole("alert").textContent).toBe("");
});
