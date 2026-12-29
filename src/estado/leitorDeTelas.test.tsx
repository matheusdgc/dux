import { act } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AGORA, chaves, cto, dux, janela, lado, lidas, montar, passar } from "../../tests/dux";
import { conectado, nucleoFalso, tudoLido } from "../../tests/nucleo";
import type { Terminal } from "../tipos";

beforeEach(() => void vi.useFakeTimers({ now: AGORA }));
afterEach(() => vi.restoreAllMocks());

test("um diálogo que aparece sem evento nenhum é visto em 3 s, e some do mesmo jeito", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: "" });
  await montar();
  expect(chaves()).toEqual([]);
  nucleo.respostas.ler_tela = "Do you trust this folder?";
  await passar(3_000);
  expect(chaves()).toEqual(["t3"]);
  nucleo.respostas.ler_tela = "";
  await passar(3_000);
  expect(chaves()).toEqual([]);
});

test("um paralelo é lido no máximo uma vez a cada 3 s, mesmo com muitos eventos", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: "" });
  await montar();
  for (let turn = 1; turn <= 10; turn++) await nucleo.emitir("terminais", [cto(), lado({ turn })]);
  await passar(2_900);
  expect(lidas(nucleo)).toBe(1);
  await passar(200);
  expect(lidas(nucleo)).toBe(2);
  await passar(30_000);
  expect(lidas(nucleo)).toBe(12);
});

test("com a janela escondida ninguém é relido, e ao voltar é na hora", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: "" });
  await montar();
  await janela("hidden");
  await nucleo.emitir("terminais", [cto(), lado({ turn: 1 })]);
  await passar(60_000);
  expect(lidas(nucleo)).toBe(1);
  nucleo.respostas.ler_tela = "Do you trust this folder?";
  await janela("visible");
  await passar(0);
  expect(lidas(nucleo)).toBe(2);
  expect(chaves()).toEqual(["t3"]);
});

test("quem parou há 25 dias ou mais é lido na hora: o navegador corta um prazo negativo em 32 bits", async () => {
  const DIA = 86_400_000, prazos = vi.spyOn(globalThis, "setTimeout");
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, terminais: [cto({ status: "idle", status_ms: AGORA - 30 * DIA }), cto({ address: "t4", status: null, created_ms: AGORA - 40 * DIA }), lado()] }, ler_tela: "",
  });
  await montar();
  expect(prazos.mock.calls.map(([, ms]) => ms).filter((ms) => ms! < 0)).toEqual([]);
  expect(nucleo.de("ler_tela").map((d) => d.terminal).sort()).toEqual(["t1", "t3", "t4"]);
});

test("sem conexão também não: cada leitura chamaria o hc à toa", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: "" });
  await montar();
  await nucleo.emitir("conexao", { ok: false, erro: "caiu" });
  await passar(60_000);
  expect(lidas(nucleo)).toBe(1);
  await nucleo.emitir("conexao", conectado);
  await passar(0);
  expect(lidas(nucleo)).toBe(2);
});

test("uma leitura lenta não acumula outras, nem com eventos", async () => {
  let responder!: (tela: string) => void;
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: () => new Promise((r) => { responder = r; }) });
  const { unmount } = await montar();
  await passar(10_000);
  await nucleo.emitir("terminais", [cto(), lado({ turn: 1 })]);
  await janela("hidden");
  await janela("visible");
  await passar(10_000);
  expect(lidas(nucleo)).toBe(1);
  await act(async () => responder(""));
  await passar(0);
  expect(lidas(nucleo)).toBe(2);
  // Uma resposta que chega depois de desmontar não marca outra leitura.
  unmount();
  responder("");
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
});

test("sem paralelo parado não há relógio de leitura", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: "" });
  await montar();
  const comEle = vi.getTimerCount();
  await nucleo.emitir("terminais", [cto(), lado({ status: "working" })]);
  expect(vi.getTimerCount()).toBe(comEle - 1);
  await passar(30_000);
  expect(lidas(nucleo)).toBe(1);
});

test("um paralelo recém-aberto e sem status só é lido depois de 20 s, com o diálogo já desenhado", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado({ created_ms: AGORA })] }, ler_tela: "Do you trust this folder?" });
  await montar();
  await passar(19_000);
  expect(nucleo.de("ler_tela")).toEqual([]);
  await passar(1_000);
  expect(chaves()).toEqual(["t3"]);
});

test("leitura que falha não apaga o que se sabia, e é tentada de novo", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: "Do you trust this folder?" });
  await montar();
  nucleo.respostas.ler_tela = () => { throw "sem conexão"; };
  await nucleo.emitir("terminais", [cto(), lado({ turn: 1 })]);
  await passar(3_000);
  expect(nucleo.de("ler_tela")).toHaveLength(2);
  expect(chaves()).toEqual(["t3"]);
  nucleo.respostas.ler_tela = "";
  await passar(3_000);
  expect(chaves()).toEqual([]);
});

test("duas falhas seguidas do mesmo agente contam, até uma leitura dar certo ou ele não precisar mais dela", async () => {
  const falha = () => { throw "sem conexão"; };
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto(), lado()] }, ler_tela: falha });
  await montar();
  expect(dux.semLer).toBe(0);
  // Um evento no meio não recomeça a conta.
  await nucleo.emitir("terminais", [cto(), lado({ turn: 1 })]);
  await passar(3_000);
  expect(dux.semLer).toBe(1);
  await passar(9_000);
  expect(dux.semLer).toBe(1);
  nucleo.respostas.ler_tela = "";
  await passar(3_000);
  expect(dux.semLer).toBe(0);
  nucleo.respostas.ler_tela = falha;
  await passar(3_000);
  expect(dux.semLer).toBe(0);
  await passar(3_000);
  expect(dux.semLer).toBe(1);
  await nucleo.emitir("terminais", [cto(), lado({ status: "working" })]);
  expect(dux.semLer).toBe(0);
});

test("um líder parado, com a pergunta por ler, também conta", async () => {
  const lider = cto({ status: "idle", status_ms: AGORA - 60_000 });
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [lider, lado()] }, ler_tela: () => { throw "sem conexão"; } });
  await montar();
  await passar(3_000);
  expect(dux.semLer).toBe(2);
  await nucleo.emitir("terminais", [lider]);
  expect(dux.semLer).toBe(1);
});

const PERGUNTA = "● Terminei a vitrine. Publico agora?\n\n✻ Baked for 3s\n";
const parado = (t: Partial<Terminal> = {}) => cto({ status: "done", status_ms: AGORA - 60_000, ...t });

test("a pergunta de um líder parado: uma leitura por status_ms", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [parado()] }, ler_tela: PERGUNTA });
  await montar();
  expect(nucleo.de("ler_tela")).toEqual([{ terminal: "t1", linhas: 60 }]);
  expect(dux.itens).toMatchObject([{ tipo: "pergunta", motivo: "Publico agora?" }]);
  for (let rows = 1; rows <= 5; rows++) await nucleo.emitir("terminais", [parado({ rows })]);
  await passar(10_000);
  expect(nucleo.de("ler_tela")).toHaveLength(1);
  // Outra vez: a pergunta velha não vale, e a tela só é lida 3 s depois de ele parar.
  nucleo.respostas.ler_tela = "● Pronto.\n\n✻ Baked for 3s\n";
  await nucleo.emitir("terminais", [parado({ turn: 2, status_ms: Date.now() })]);
  expect(chaves()).toEqual([]);
  expect(nucleo.de("ler_tela")).toHaveLength(1);
  await passar(3_000);
  expect(nucleo.de("ler_tela")).toHaveLength(2);
  expect(chaves()).toEqual([]);
});

test("a pergunta de um líder fica se a leitura seguinte da mesma vez falha", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [parado()] }, ler_tela: PERGUNTA });
  await montar();
  nucleo.respostas.ler_tela = () => { throw "sem conexão"; };
  const ocioso = parado({ status: "idle", status_ms: AGORA - 30_000 });
  await nucleo.emitir("terminais", [ocioso]);
  await passar(3_000);
  expect(chaves()).toEqual(["t1"]);
  await nucleo.emitir("terminais", [ocioso]);
  await passar(3_000);
  expect(nucleo.de("ler_tela")).toHaveLength(3);
  await nucleo.emitir("terminais", []);
  expect(dux.perguntas.size).toBe(0);
});

test("a leitura de um líder que falha é tentada de novo a cada 3 s, até dar certo", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [parado()] }, ler_tela: () => { throw "sem conexão"; } });
  await montar();
  await passar(6_000);
  expect([lidas(nucleo), chaves()]).toEqual([3, []]);
  nucleo.respostas.ler_tela = PERGUNTA;
  await passar(3_000);
  expect(dux.itens).toMatchObject([{ chave: "t1", motivo: "Publico agora?" }]);
  await passar(30_000);
  expect(lidas(nucleo)).toBe(4);
});

test("com a janela escondida ou sem conexão, a leitura que falhou espera", async () => {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [parado()] }, ler_tela: () => { throw "sem conexão"; } });
  await montar();
  await janela("hidden");
  await passar(60_000);
  expect(lidas(nucleo)).toBe(1);
  await nucleo.emitir("conexao", { ok: false, erro: "caiu" });
  await janela("visible");
  await passar(60_000);
  expect(lidas(nucleo)).toBe(1);
  nucleo.respostas.ler_tela = PERGUNTA;
  await nucleo.emitir("conexao", conectado);
  await passar(0);
  expect([lidas(nucleo), chaves()]).toEqual([2, ["t1"]]);
  // Quem já foi lido não é relido quando a janela volta.
  await janela("hidden");
  await janela("visible");
  await passar(10_000);
  expect(lidas(nucleo)).toBe(2);
});
