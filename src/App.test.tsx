import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import App from "./App";
import { arranjoInicial } from "./blocos/registro";
import * as espera from "./regras/espera";

/** O que a tela pede ao abrir, além do que cada teste observa. */
const aoAbrir = (comando: string) => comando.startsWith("plugin:event|") || comando === "estado_atual";
const vazio = { arranjo: null, ultima_visita: null, em_andamento: [], projetos: [], responder_depois: {} };

test("abre com o arranjo guardado e manda salvar o que muda", async () => {
  const guardado = arranjoInicial();
  guardado.panels.times.title = "Meus times";
  const salvar = vi.fn();
  mockIPC((comando, dados) => {
    if (aoAbrir(comando)) return {};
    return comando === "estado_inicial" ? { ...vazio, arranjo: guardado } : salvar(comando, dados);
  });
  render(<App />);
  expect(await screen.findByRole("heading", { name: "Dux" })).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Fechar Meus times" }));
  await waitFor(() => {
    const [comando, { arranjo }] = salvar.mock.lastCall!;
    expect(comando).toBe("salvar_arranjo");
    expect(Object.keys(arranjo.panels)).toEqual(["esperando", "limites"]);
  });
});

test("o que houve com o arquivo do Dux aparece ao abrir, e salvar não apaga o aviso", async () => {
  const erro = "O arquivo do Dux estava danificado. Guardei uma cópia e comecei de novo.";
  const salvar = vi.fn();
  mockIPC((comando) => {
    if (comando === "estado_inicial") return { ...vazio, erro };
    if (aoAbrir(comando)) return {};
    salvar();
  });
  render(<App />);
  expect((await screen.findByText(erro)).getAttribute("role")).toBe("alert");
  fireEvent.click(await screen.findByRole("button", { name: "Fechar Times" }));
  await waitFor(() => expect(salvar).toHaveBeenCalled());
  expect(screen.getByText(erro)).toBeTruthy();
});

test("um arquivo que não deu para ler é dito uma vez só, mesmo quando salvar repete o porquê", async () => {
  const erro = "Não deu para ler o estado.json.";
  mockIPC((comando) => {
    if (comando === "estado_inicial") return { ...vazio, erro };
    if (aoAbrir(comando)) return {};
    throw erro;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Fechar Times" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Fechar Times" })).toBeNull());
  expect(await screen.findAllByText(erro)).toHaveLength(1);
});

test("uma falha fora dos blocos mostra o erro e deixa tentar de novo, em vez de apagar a janela", async () => {
  mockIPC((comando) => (comando === "estado_inicial" ? vazio : aoAbrir(comando) ? {} : null));
  const regra = vi.spyOn(espera, "esperando").mockImplementation(() => { throw new Error("dado estranho"); });
  const calar = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toContain("dado estranho");
  regra.mockRestore();
  fireEvent.click(screen.getByRole("button", { name: /^Tentar de novo/ }));
  expect(await screen.findByRole("heading", { name: "Dux" })).toBeTruthy();
  calar.mockRestore();
});

test("diz quando não deu para salvar, e some quando volta a dar", async () => {
  let falha = true;
  mockIPC((comando) => {
    if (comando === "estado_inicial") return vazio;
    if (aoAbrir(comando)) return {};
    if (falha) throw "Não deu para salvar.";
  });
  render(<App />);
  const aviso = await screen.findByText("Não deu para salvar.");
  expect(aviso.getAttribute("role")).toBe("alert");
  falha = false;
  fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
  await waitFor(() => expect(screen.queryByText("Não deu para salvar.")).toBeNull());
});
