import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import App from "../App";

const abrir = async (procurar: unknown, mais = {}) => {
  const nucleo = nucleoFalso({ estado_inicial: {}, estado_atual: tudoLido, procurar_atualizacao: procurar, ...mais });
  await act(async () => { render(<App />); });
  return nucleo;
};
const abrirConfiguracoes = () => act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Configurações" })[0]); });
const clicar = (nome: RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name: nome, hidden: true })); });

afterEach(() => vi.useRealTimers());

test("com versão nova, o botão diz qual é; um clique baixa uma vez só e avisa que o Dux reabre", async () => {
  const nucleo = await abrir({ atual: "0.1.0", nova: "0.2.0", erro: null }, { atualizar: () => new Promise(() => {}) });
  expect(nucleo.de("atualizar")).toHaveLength(0);
  await clicar(/^Atualizar para 0\.2\.0/);
  await clicar(/^Baixando/);
  expect(nucleo.de("atualizar")).toHaveLength(1);
  expect(screen.getByText(/fecha e abre de novo/)).toBeTruthy();
});

test("a atualização que falha diz o motivo, e dá para tentar de novo", async () => {
  const nucleo = await abrir({ atual: "0.1.0", nova: "0.2.0", erro: null }, { atualizar: () => Promise.reject("sem rede") });
  await clicar(/^Atualizar para/);
  expect(screen.getByText(/Não deu para atualizar.*sem rede/)).toBeTruthy();
  await clicar(/^Atualizar para/);
  expect(nucleo.de("atualizar")).toHaveLength(2);
});

test("em dia, ou sem internet ao abrir, nada aparece na barra além da versão; quem procura em Configurações tem resposta", async () => {
  const nucleo = await abrir({ atual: "0.1.0", nova: null, erro: "sem rede" });
  expect(screen.queryByRole("button", { name: /Atualizar para/ })).toBeNull();
  expect(screen.queryByText(/sem rede/)).toBeNull();
  expect(screen.getByText("Dux 0.1.0")).toBeTruthy();
  await abrirConfiguracoes();
  await clicar(/^Procurar atualização/);
  expect(screen.getByText(/Não deu para procurar.*sem rede/)).toBeTruthy();
  nucleo.respostas.procurar_atualizacao = { atual: "0.1.0", nova: null, erro: null };
  await clicar(/^Procurar atualização/);
  expect(screen.getByText("Este é o mais novo.")).toBeTruthy();
});

test("procura de novo a cada 6 horas, e uma falha não esconde a versão já achada", async () => {
  vi.useFakeTimers();
  const nucleo = await abrir({ atual: "0.1.0", nova: "0.2.0", erro: null });
  nucleo.respostas.procurar_atualizacao = { atual: "0.1.0", nova: null, erro: "sem rede" };
  await act(async () => { vi.advanceTimersByTime(6 * 3600 * 1000); });
  expect(nucleo.de("procurar_atualizacao")).toHaveLength(2);
  expect(screen.getByRole("button", { name: /^Atualizar para 0\.2\.0/ })).toBeTruthy();
});

test("quem procura e acha uma tem o botão ali e na barra de baixo", async () => {
  const nucleo = await abrir({ atual: "0.1.0", nova: null, erro: null });
  nucleo.respostas.procurar_atualizacao = { atual: "0.1.0", nova: "0.2.0", erro: null };
  await abrirConfiguracoes();
  await clicar(/^Procurar atualização/);
  expect(screen.getByText("A 0.2.0 está pronta.")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /^Atualizar para 0\.2\.0/ }).map((b) => !!b.closest("footer"))).toEqual([false, true]);
});
