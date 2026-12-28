import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AGORA, cto, front, passar } from "../../tests/dux";
import { papeisDoTime, papeisLidos } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import type { PapeisDoTime, PapeisLidos } from "../tipos";
import { DuxProvider } from "./useDux";
import { usePapeisDosTimes } from "./usePapeisDosTimes";

beforeEach(() => void vi.useFakeTimers({ now: AGORA }));
afterEach(() => vi.restoreAllMocks());

const LOJA = "C:/projetos/loja";
const daLoja = (roles: string[], p: Partial<PapeisDoTime> = {}) => papeisDoTime({ Construção: roles }, p);
const cmo = cto({ address: "t9", name: "cmo-jardim", template: "cmo", cwd: "C:/projetos/jardim" });

let papeis: ReturnType<typeof usePapeisDosTimes>;
function Ver({ aVista }: { aVista: boolean }) {
  papeis = usePapeisDosTimes(aVista);
  return null;
}
async function montar(ler: unknown = papeisLidos([daLoja(["front"])]), aVista = true, estado: object = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto()], ...estado }, papeis_dos_times: ler });
  const tela = (aVista: boolean) => <DuxProvider responderDepois={{}}><Ver aVista={aVista} /></DuxProvider>;
  const { rerender } = render(tela(aVista));
  await passar(0);
  return { ...nucleo, pedidos: () => nucleo.de("papeis_dos_times"), mostrar: (aVista: boolean) => act(async () => rerender(tela(aVista))) };
}
const roles = (i = 0) => papeis.lidos?.times[i].papeis.map((p) => p.role);

test("lê ao aparecer e a cada 30 s à vista; escondido, não lê", async () => {
  const { pedidos, mostrar } = await montar(undefined, false);
  await passar(60_000);
  expect([pedidos(), papeis.lidos]).toEqual([[], null]);
  await mostrar(true);
  expect(pedidos()).toEqual([{ times: [{ pasta: LOJA, tipo: "cto" }], pastas: [] }]);
  expect(roles()).toEqual(["front"]);
  await passar(29_000);
  expect(pedidos()).toHaveLength(1);
  await passar(1_000);
  expect(pedidos()).toHaveLength(2);
  await mostrar(false);
  await passar(60_000);
  expect(pedidos()).toHaveLength(2);
  expect(roles()).toEqual(["front"]);
  await mostrar(true);
  expect(pedidos()).toHaveLength(3);
});

test("relê quando muda o que há para ler, e só então", async () => {
  const { pedidos, emitir } = await montar();
  await emitir("terminais", [cto({ status: "idle" })]);
  expect(pedidos()).toHaveLength(1);
  await emitir("terminais", [cto(), cmo]);
  expect(pedidos().slice(-1)[0].times).toEqual([{ pasta: "C:/projetos/jardim", tipo: "cmo" }, { pasta: LOJA, tipo: "cto" }]);
  await emitir("terminais", [cto(), cmo, front({ cwd: LOJA })]);
  expect(pedidos().slice(-1)[0].pastas).toEqual([LOJA]);
  expect(pedidos()).toHaveLength(3);
});

test("sem as tarefas, lê os times dos líderes abertos", async () => {
  const { pedidos } = await montar(undefined, true, { tarefas: { erro: "O herdr-runs não respondeu." } });
  expect(pedidos()).toEqual([{ times: [{ pasta: LOJA, tipo: "cto" }], pastas: [] }]);
});

test("uma resposta velha que chega depois da nova é ignorada", async () => {
  const chegam: ((lido: PapeisLidos) => void)[] = [];
  await montar(() => new Promise((chegar) => { chegam.push(chegar); }));
  await act(async () => papeis.reler());
  expect(chegam).toHaveLength(2);
  await act(async () => chegam[1](papeisLidos([daLoja(["qa"])])));
  await act(async () => chegam[0](papeisLidos([daLoja(["front"])])));
  expect(roles()).toEqual(["qa"]);
});

test("uma resposta que chega com outra a caminho já vale", async () => {
  const chegam: ((lido: PapeisLidos) => void)[] = [];
  await montar(() => new Promise((chegar) => { chegam.push(chegar); }));
  await act(async () => papeis.reler());
  await act(async () => chegam[0](papeisLidos([daLoja(["front"])])));
  expect(roles()).toEqual(["front"]);
});

test("uma falha mantém os últimos papéis bons e diz o que houve, até a leitura dar certo", async () => {
  const { respostas } = await montar();
  respostas.papeis_dos_times = () => { throw "O Dux não respondeu."; };
  await act(async () => papeis.reler());
  expect([roles(), papeis.erro]).toEqual([["front"], "O Dux não respondeu."]);
  respostas.papeis_dos_times = papeisLidos([daLoja(["qa"])]);
  await act(async () => papeis.reler());
  expect([roles(), papeis.erro]).toEqual([["qa"], null]);
});

test("a falha de um time mantém os papéis bons dele, com o aviso, e os outros mudam", async () => {
  const jardim = (roles: string[]) => papeisDoTime({ Criação: roles }, { pasta: "C:/projetos/jardim", tipo: "cmo" });
  const { respostas } = await montar(papeisLidos([daLoja(["front"]), jardim(["copy"])]));
  respostas.papeis_dos_times = papeisLidos([daLoja([], { erro: "O disco deste time não respondeu." }), jardim(["copy", "design"])]);
  for (let vez = 0; vez < 2; vez++) {
    await act(async () => papeis.reler());
    expect([roles(0), papeis.lidos!.times[0].erro, roles(1)]).toEqual([["front"], "O disco deste time não respondeu.", ["copy", "design"]]);
  }
});

test("sem os globais, um time fica com os papéis da última leitura inteira; uma frente livre não os usa, e muda", async () => {
  const frente = (roles: string[]) => daLoja(roles, { tipo: "lider" });
  const { respostas } = await montar(papeisLidos([daLoja(["front", "qa"]), frente(["po"])]));
  respostas.papeis_dos_times = { ...papeisLidos([daLoja(["front"]), frente(["po", "ux"])]), erro_globais: "Não achei a pasta." };
  await act(async () => papeis.reler());
  expect([roles(0), roles(1), papeis.lidos!.erro_globais]).toEqual([["front", "qa"], ["po", "ux"], "Não achei a pasta."]);
});

test("a pasta principal que não respondeu desta vez é a de antes", async () => {
  const { respostas } = await montar(papeisLidos([], { "C:/projetos/loja-wt": LOJA }));
  respostas.papeis_dos_times = papeisLidos();
  await act(async () => papeis.reler());
  expect(papeis.lidos!.principais).toEqual({ "C:/projetos/loja-wt": LOJA });
});

describe("mudar a fila de um papel", () => {
  const A = ["codex-dev", "claude-dev"], B = ["claude-dev", "codex-dev"], C = ["codex-dev", "deepseek-dev"];
  const JARDIM = "C:/projetos/jardim";
  /** O Front comum na loja e na padaria, com esta fila, e o do próprio jardim. */
  const lido = (fila: string[] | null, p: Partial<PapeisLidos> = {}): PapeisLidos => {
    const time = (pasta: string, comum = true, dele = fila) => {
      const t = daLoja(["front"], { pasta });
      return { ...t, papeis: t.papeis.map((x) => ({ ...x, fila: dele, comum })) };
    };
    return { ...papeisLidos([time(LOJA), time("C:/projetos/padaria"), time(JARDIM, false, A)]), ...p };
  };
  const filas = () => papeis.lidos!.times.map((t) => t.papeis[0].fila);
  const oFront = () => papeis.lidos!.times[0].papeis[0];
  /** Cada leitura fica à espera; `chegar(i, fila)` responde a de número `i`. */
  async function lendo() {
    const chegam: ((lido: PapeisLidos) => void)[] = [];
    const nucleo = await montar(lido(A));
    nucleo.respostas.papeis_dos_times = () => new Promise((chegar) => { chegam.push(chegar); });
    nucleo.respostas.mudar_fila = true;
    const mudar = (para: string[] | null) => act(async () => { await papeis.mudar(LOJA, oFront(), para); });
    return { ...nucleo, chegam, mudar, chegar: (i: number, l: PapeisLidos) => act(async () => chegam[i](l)) };
  }

  test("a confirmada aparece na hora em todos os times com o papel comum, e o próximo parte dela", async () => {
    const { de, mudar, chegam } = await lendo();
    await mudar(B);
    expect(de("mudar_fila")).toEqual([{ pasta: LOJA, papel: "front", comum: true, de: A, para: B }]);
    expect(filas()).toEqual([B, B, A]);
    expect(chegam).toHaveLength(1);
    await mudar(C);
    expect(de("mudar_fila")[1]).toMatchObject({ de: B, para: C });
    expect(filas()).toEqual([C, C, A]);
  });

  test("a leitura que começou antes da gravação não traz a fila velha de volta", async () => {
    const { mudar, chegar, chegam } = await lendo();
    await act(async () => void papeis.reler());
    await mudar(B);
    await chegar(0, lido(A));
    expect(filas()).toEqual([B, B, A]);
    // A pedida depois se juntou a uma de antes: relê uma vez, e acredita na segunda.
    await chegar(1, lido(A));
    expect(filas()).toEqual([B, B, A]);
    expect(chegam).toHaveLength(3);
    await chegar(2, lido(A));
    expect(filas()).toEqual([A, A, A]);
    expect(chegam).toHaveLength(3);
  });

  test("a leitura pedida depois que traz outra fila vale na hora", async () => {
    const { mudar, chegar, chegam } = await lendo();
    await mudar(B);
    await chegar(0, lido(C));
    expect(filas()).toEqual([C, C, A]);
    expect(chegam).toHaveLength(1);
  });

  test("depois de duas mudanças, a fila de antes da primeira também é velha", async () => {
    const { mudar, chegar } = await lendo();
    await mudar(B);
    await mudar(C);
    await chegar(1, lido(A));
    expect(filas()[0]).toEqual(C);
    await chegar(2, lido(C));
    expect(filas()[0]).toEqual(C);
  });

  test("um time que não deu para ler não conta como leitura, e fica com a confirmada", async () => {
    const { mudar, chegar, chegam } = await lendo();
    await mudar(B);
    const semDisco = lido(A);
    await chegar(0, { ...semDisco, times: semDisco.times.map((t) => ({ ...t, papeis: [], erro: "O disco deste time não respondeu." })) });
    expect(filas()).toEqual([B, B, A]);
    expect(chegam).toHaveLength(1);
  });

  test("recusada porque mudou: só responde depois de ler a de agora", async () => {
    const { respostas, chegam, chegar } = await lendo();
    respostas.mudar_fila = false;
    let gravou: boolean | undefined;
    await act(async () => void papeis.mudar(LOJA, oFront(), B).then((x) => { gravou = x; }));
    expect(chegam).toHaveLength(1);
    // A mesma que o núcleo acabou de dizer que não é mais: relê.
    await chegar(0, lido(A));
    expect(gravou).toBeUndefined();
    await chegar(1, lido(C));
    expect([gravou, filas()[0]]).toEqual([false, C]);
  });

  test("a gravação que falhou rejeita com o motivo, e relê", async () => {
    const { respostas, chegam } = await lendo();
    respostas.mudar_fila = () => { throw "O arquivo deste papel é só de leitura."; };
    let motivo: unknown;
    await act(async () => void papeis.mudar(LOJA, oFront(), B).catch((e) => { motivo = e; }));
    expect(motivo).toBe("O arquivo deste papel é só de leitura.");
    expect(chegam).toHaveLength(1);
    expect(filas()[0]).toEqual(A);
  });

  test("o papel do projeto muda só nele", async () => {
    const { mudar, respostas, de } = await lendo();
    expect(respostas.mudar_fila).toBe(true);
    await act(async () => { await papeis.mudar(JARDIM, papeis.lidos!.times[2].papeis[0], null); });
    expect(filas()).toEqual([A, A, null]);
    expect(de("mudar_fila")[0]).toMatchObject({ pasta: JARDIM, comum: false, para: null });
    await mudar(B);
    expect(filas()).toEqual([B, B, null]);
  });
});
