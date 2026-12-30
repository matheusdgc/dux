/** Dois projetos na pasta "site": o que é de um nunca aparece no outro, com o líder aberto ou fechado. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { destino, mensagem, papeisDoTime, papeisLidos, papel, pedido, pendente, run, terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";
import { esquecerEscritas } from "./EscreverPedido";

const AGORA = new Date(2026, 11, 22, 10).getTime(), SEG = AGORA / 1000, ANTES = AGORA - 3_600_000;
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  Element.prototype.scrollIntoView = () => {};
  workerFalso();
  esquecerEscritas();
});
afterEach(() => vi.restoreAllMocks());

const [A, B] = ["C:/projetos/clienteA/site", "C:/projetos/clienteB/site"];
const NOME_A = "site, em clienteA (CTO)", NOME_B = "site, em clienteB (CTO)";
const pergunta = (texto: string) => ({ status: "blocked", status_kind: "question", status_msg: `answer: ${texto} (Sim · Não)`, status_ms: AGORA - 60_000 });
const doA = terminal({ address: "a1", name: "cto-site", template: "cto", cwd: A, created_ms: ANTES, ...pergunta("Do A?") });
const doB = terminal({ address: "b1", name: "cto-site-2", template: "cto", cwd: B, created_ms: ANTES, ...pergunta("Do B?") });
// Duas tarefas de mesmo nome, com o mesmo papel. Só o de B espera a pessoa.
const frontA = terminal({ address: "a2", name: "login-front-claude", parent: "a1", cwd: A, created_ms: ANTES, status: "working" });
const frontB = terminal({ address: "b2", name: "login-front-claude", parent: "b1", cwd: B, created_ms: ANTES, ...pergunta("Do front de B?") });
const tarefa = (pasta: string, cto: string, nome: string, objetivo: string, role: string, r: Partial<Run> = {}) =>
  run({ run: nome, grupo: nome, objetivo, mtime: SEG - 300, project: pasta, folder: pasta, dir: `${pasta}/.herdr/runs/${nome}`, roles: [papel(role)], cto: { address: cto, name: cto === "a1" ? "cto-site" : "cto-site-2" }, ...r });
const runs = [
  tarefa(A, "a1", "login", "Entrar no A", "front", { pedidos: ["aaaa"] }), tarefa(B, "b1", "login", "Entrar no B", "front", { pedidos: ["bbbb"] }),
  tarefa(B, "b1", "vitrine", "Vitrine do B", "back"),
];
// De antes de o segundo projeto existir: guardados só com "site".
const para = (codigo: string, terminal: string, pasta: string) => pedido({
  id: codigo, criado: ANTES, destinos: [destino(codigo, { terminal, nome: "site (CTO)", pastas: [pasta], created_ms: ANTES })], mensagens: [mensagem(1, ANTES, [codigo])],
});

async function montar(terminais: Terminal[]) {
  const nucleo = nucleoFalso({
    estado_atual: {
      ...tudoLido, conexao: conectado, terminais, projetos: [A, B], tarefas: { runs, lido_em: SEG },
      limites: { uso: [], pendentes: [pendente({ terminal: "vitrine-back" })], erro: null },
      pedidos: { lista: [para("aaaa", "a1", A), para("bbbb", "b1", B)], rascunho: { texto: "Troque a cor", para: [] }, erro: null },
    },
    equipes: [A, B].map((pasta) => ({ pasta, existe: true, time: "# Time", erro: null })),
    papeis_dos_times: papeisLidos([A, B].map((pasta) => papeisDoTime({ Construção: ["back", "front"] }, { pasta }))),
    ler_tela: "", ler_relatorio: "", enviar_pedido: "n0v0", responder_opcao: { enviado: true, incerto: false, motivo: null },
  });
  await act(async () => { render(<AparenciaProvider salva={{ ...INICIAL, menuFoco: false }}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return nucleo;
}
const menu = () => within(screen.getByRole("navigation", { name: "Menu" }));
const abrir = async (nome: string) => {
  await act(async () => { fireEvent.click(menu().getByTitle(nome)); });
  // Com quem espera, "Esperando você" abre em Times.
  return within(screen.queryByRole("tabpanel", { name: nome }) ?? screen.getByRole("tabpanel", { name: "Times" }));
};
const nomes = (els: Iterable<Element>) => [...els].map((e) => e.textContent!.trim());
const fecharB = [
  ["aberto", [doA, doB, frontA, frontB]],
  ["fechado, ainda na lista do Herdr", [doA, { ...doB, state: "finished" }, frontA, frontB]],
  ["fechado e fora da lista", [doA, frontA, frontB]],
] as [string, Terminal[]][];

describe.each(fecharB)("o líder de B %s", (como, terminais) => {
  const aberto = como === "aberto";

  test("Times e o menu: cada time com a tarefa e os pedidos dele", async () => {
    await montar(terminais);
    const bloco = await abrir("Times");
    const time = (nome: string) => bloco.getByRole("region", { name: nome }) as HTMLElement;
    const linhas = (nome: string) => [...time(nome).querySelectorAll<HTMLElement>(".linha-do-time")].map((li) => [li.querySelector("b")!.textContent, li.dataset.pedidos]).sort();
    expect(linhas(NOME_A)).toEqual([["Entrar no A", ""], ["Pedido do líder", "a1"]]);
    expect(linhas(NOME_B)).toEqual([["Entrar no B", "b2"], ...(aberto ? [["Pedido do líder", "b1"]] : []), ["Vitrine do B", "modelo:vitrine-back"]]);
    expect(within(time(NOME_A)).getByText("Entrar no A").closest("li")!.dataset.estado).toBe("rodando");
    expect(nomes(menu().getByRole("list", { name: "Times" }).querySelectorAll(".texto")).slice(0, 1)).toEqual(["site, em clienteA, CTO"]);
    expect(menu().getAllByRole("button", { name: /^site, em cliente[AB], CTO/ })).toHaveLength(2);
  });

  test("Esperando você: cada pedido diz o time, também a tarefa segurada, e a resposta vai a quem perguntou", async () => {
    const { de } = await montar(terminais);
    await act(async () => { fireEvent.click(menu().getByTitle("Esperando você")); });
    // Um papel sem líder só diz o projeto.
    const doPapel = terminais.some((t) => t.address === "b1") ? NOME_B : "site, em clienteB";
    const pedidos = nomes(document.querySelectorAll(".grupo .pedido h3"));
    expect(pedidos.filter((p) => p.startsWith(NOME_A))).toHaveLength(1);
    expect(pedidos.filter((p) => !p.startsWith(NOME_A) && !p.startsWith("site, em clienteB"))).toEqual([]);
    expect(pedidos).toContain(`${doPapel}, Entrar no B, Front`);
    expect(pedidos).toContain(`${NOME_B}, Vitrine do B, Back`);
    const bloco = await abrir("Times");
    const abre = async (tarefa: string, time: string) => {
      await act(async () => { fireEvent.click(within(bloco.getByRole("region", { name: time })).getByText(tarefa)); });
      return within(bloco.getByRole("region", { name: "Tarefa escolhida" }));
    };
    expect((await abre("Pedido do líder", NOME_A)).getAllByText(new RegExp(NOME_A.replace(/[()]/g, "\\$&"))).length).toBeGreaterThan(0);
    const segurada = await abre("Vitrine do B", NOME_B);
    expect(segurada.getByRole("button", { name: `Continuar no Claude: Back, Vitrine do B, ${NOME_B}` })).toBeTruthy();
    const doFront = await abre("Entrar no B", NOME_B);
    await act(async () => { fireEvent.click(doFront.getByRole("button", { name: `Sim: Front, Entrar no B, ${doPapel}` })); });
    expect(de("responder_opcao")).toMatchObject([{ terminal: "b2" }]);
  });

  test("a Central: as caixas, os avisos e os cartões", async () => {
    const { de } = await montar(terminais);
    const central = await abrir("Central");
    expect(nomes(document.querySelectorAll(".escrever fieldset label"))).toEqual(aberto ? [NOME_A, NOME_B] : [NOME_A]);
    expect(nomes(document.querySelectorAll(".recado .estado"))).toEqual((aberto ? [NOME_A, NOME_B] : [NOME_A]).map((n) => `${n} está esperando você`));
    // Só a tarefa de B espera a pessoa.
    const cartoes = [...document.querySelectorAll<HTMLElement>(".do-pedido")].map((li) => [li.dataset.pedido, li.querySelector(".alto > .estado")!.textContent, li.querySelector("[role=group]")!.getAttribute("aria-label"), li.querySelector("h4")!.textContent]);
    expect(cartoes.sort()).toEqual([["aaaa", "Rodando", NOME_A, "Entrar no A"], ["bbbb", "Esperando você", NOME_B, "Entrar no B"]]);
    const ultimo = aberto ? NOME_B : NOME_A;
    await act(async () => { fireEvent.click(central.getByRole("checkbox", { name: ultimo })); });
    await act(async () => { fireEvent.click(central.getByRole("button", { name: "Enviar: novo pedido" })); });
    expect(de("enviar_pedido")).toMatchObject([{ destinos: [{ terminal: aberto ? "b1" : "a1", nome: ultimo, pastas: [aberto ? B : A] }] }]);
  });

  test("o Mapa: cada papel na faixa do time dele", async () => {
    await montar(terminais);
    const bloco = await abrir("Mapa");
    const caixas = (nome: string) => nomes(bloco.getByRole("region", { name: nome }).querySelectorAll(".caixa .cortado")).sort();
    expect([caixas(NOME_A), caixas(NOME_B)]).toEqual([["Entrar no A"], ["Entrar no B", "Vitrine do B"]]);
    expect(bloco.queryByText("Time não identificado")).toBeNull();
  });

  test("o cabeçalho do terminal de um papel", async () => {
    await montar(terminais);
    const bloco = await abrir("Mapa");
    await act(async () => { fireEvent.click(within(bloco.getByRole("region", { name: NOME_A })).getByRole("button", { name: `Abrir terminal: Front, Entrar no A, ${NOME_A}` })); });
    expect(document.querySelector(".terminal .cabecalho span")!.textContent).toBe(NOME_A);
  });
});

test("o terminal de um papel de B diz B, também sem o líder", async () => {
  const { emitir } = await montar([doA, doB, frontA, { ...frontB, status: "working", status_msg: null }]);
  const bloco = await abrir("Mapa");
  await act(async () => { fireEvent.click(within(bloco.getByRole("region", { name: NOME_B })).getByRole("button", { name: /^Abrir terminal: Front/ })); });
  const time = () => document.querySelector(".terminal .cabecalho span")!.textContent;
  expect(time()).toBe(NOME_B);
  await emitir("terminais", [doA, frontA, { ...frontB, status: "working", status_msg: null }]);
  // Sem líder, só o projeto.
  expect(time()).toBe("site, em clienteB");
});
