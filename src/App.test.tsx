// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import App from "./App";
import { tresBlocos } from "../tests/arranjo";
import * as espera from "./regras/espera";

/** O que a tela pede ao abrir, além do que cada teste observa. */
const aoAbrir = (comando: string) => comando.startsWith("plugin:event|") || comando === "estado_atual";
const vazio = { arranjo: null, ultima_visita: null, em_andamento: [], projetos: [], responder_depois: {} };

test("abre com o arranjo guardado e manda salvar o que muda", async () => {
  const guardado = tresBlocos();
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
  const aviso = (await screen.findByText(erro)).closest("[role=alert]")!;
  expect(aviso.querySelector(".titulo")!.textContent).toBe("Um problema com o arquivo de ajustes do Dux");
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

test("sem o estado inicial, diz que a tela não falou com o Dux", async () => {
  mockIPC(() => { throw "sem resposta"; });
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toBe("A tela não conseguiu falar com o Dux. Feche e abra de novo.sem resposta");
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
  expect(aviso.closest("[role=alert]")!.querySelector(".titulo")!.textContent).toBe("Não deu para guardar o arranjo das telas. Ele vale até você fechar o Dux.");
  falha = false;
  fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
  await waitFor(() => expect(screen.queryByText("Não deu para salvar.")).toBeNull());
});

test("quem já respondeu à recomendação do ai-memory não é perguntado de novo", async () => {
  const chamados: string[] = [];
  mockIPC((comando) => {
    chamados.push(comando);
    if (comando === "estado_inicial") return { ...vazio, memoria_respondida: true };
    return aoAbrir(comando) ? {} : comando === "equipes" ? [] : false;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Novo líder: Times" }));
  expect(await screen.findByRole("dialog", { name: "Novo líder" })).toBeTruthy();
  expect(chamados).not.toContain("tem_memoria");
});

test("um aviso direto na janela tem o espaço de um bloco", () => {
  expect(readFileSync("src/estilo.css", "utf8")).toMatch(/main > \[role="alert"\]:not\(:empty\) \{\s*padding: var\(--e2\) var\(--e3\) 0;/);
});
