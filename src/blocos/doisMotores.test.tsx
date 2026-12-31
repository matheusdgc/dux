/** O Herdr e o motor do Dux ao mesmo tempo: a queda de um, ou a lista dele que não chegou, não muda o que os blocos dizem do outro. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { tresBlocos } from "../../tests/arranjo";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { destino, duasOrganizacoes, entregou, mensagem, papel, papeisDoTime, papeisLidos, pedido, run, terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { CartaoTime } from "../regras/times";
import type { Equipe, PedidoDaCentral, Terminal } from "../tipos";
import { Arquivar, type Arquivo } from "./Arquivo";
import { Arranjo } from "./Arranjo";
import { esquecerEscritas } from "./EscreverPedido";

const AGORA = new Date(2026, 11, 22, 10).getTime(), SEG = AGORA / 1000;
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  Element.prototype.scrollIntoView = () => {};
  workerFalso();
  esquecerEscritas();
});
afterEach(() => vi.restoreAllMocks());

const MOTOR = { ligado: true, erro: null, lido: true, herdr_lido: true }, FORA = { ...MOTOR, erro: "O motor parou." }, CAIU = { ok: false, erro: "O Herdr parou.", falta: false };
/** O computador não tem o Herdr. */
const SEM_HC = { ok: false, erro: "O núcleo do Herdr (hc) não foi encontrado.", falta: true }, SO_O_DUX = { conexao: SEM_HC, motor: { ...MOTOR, herdr_lido: false } };
const lider = (address: string, nome: string, t: Partial<Terminal> = {}) => terminal({ address, name: `cto-${nome}`, template: "cto", status: "blocked", cwd: `C:/projetos/${nome}`, created_ms: AGORA - 3_600_000, agente: address[0] === "d" ? null : "claude", ...t });
/** A loja é do Herdr, e a horta, do motor do Dux. */
const loja = lider("t1", "loja"), horta = lider("d1", "horta");
const tarefa = (nome: string, address: string, objetivo: string) => run({
  run: nome, grupo: nome, objetivo, dir: `C:/projetos/${nome}/r`, mtime: SEG - 600, project: `C:/projetos/${nome}`, folder: `C:/projetos/${nome}`, roles: [papel("back")], cto: { address, name: `cto-${nome}` },
});
const runs = [tarefa("loja", "t1", "Trocar a vitrine"), tarefa("horta", "d1", "Podar a horta")];
const marca = (t: Terminal) => `${t.address}|${t.created_ms}`;

interface Inicio { terminais?: Terminal[] | null; conexao?: object | null; motor?: object; lista?: PedidoDaCentral[]; para?: string[]; tarefas?: unknown[]; esperando?: boolean; estado?: object; aparencia?: object; equipes?: Equipe[] }
async function montar({ terminais = [loja, horta], conexao = conectado, motor = MOTOR, lista = [], para = [], tarefas = runs, esperando = false, estado = {}, aparencia = {}, equipes = [] }: Inicio = {}) {
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, conexao, motor, terminais, tarefas: { runs: tarefas, lido_em: SEG }, pedidos: { lista, rascunho: { texto: "Troque a cor", para }, erro: null }, ...estado },
    papeis_dos_times: papeisLidos([papeisDoTime({ Construção: ["back"] })]), ler_tela: "", ler_relatorio: "", enviar_pedido: "n0v0", tentar_envio: undefined, falar_do_pedido: undefined, equipes,
  });
  await act(async () => { render(<AparenciaProvider salva={{ ...INICIAL, mapaModelos: false, ...aparencia }}><DuxProvider responderDepois={{}}><Arranjo salvo={esperando ? tresBlocos() : null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  await passar(0);
  return nucleo;
}
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const menu = () => within(screen.getByRole("navigation", { name: "Menu" }));
const abrir = async (nome: string) => {
  await act(async () => { fireEvent.click(menu().getByTitle(nome)); });
  return screen.getByRole("tabpanel", { name: nome });
};
const texto = async (nome: string) => (await abrir(nome)).textContent!;
const clicar = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const preso = (b: HTMLElement) => b.getAttribute("aria-disabled") === "true";
const porque = (b: HTMLElement) => document.getElementById(b.getAttribute("aria-describedby")!)?.textContent;

const SEM_HERDR = "Sem conexão com o Herdr", SEM_MOTOR = "Sem conexão com o motor do Dux";

describe.each([
  ["o Herdr", { conexao: CAIU }, SEM_HERDR, SEM_MOTOR, "loja", "horta"],
  ["o motor do Dux", { motor: FORA }, SEM_MOTOR, SEM_HERDR, "horta", "loja"],
] as const)("sem %s", (_, caiu, diz, naoDiz, dele, outro) => {
  test("quem está no outro continua esperando a pessoa", async () => {
    await montar(caiu);
    const esperando = await texto("Times");
    expect(esperando).toContain(diz);
    expect(esperando).not.toContain(naoDiz);
    const pedidos = [...screen.getByRole("tabpanel", { name: "Times" }).querySelectorAll("[data-pedido], .linha-da-lista, li")].map((el) => el.textContent!);
    expect(pedidos.some((p) => p.includes(outro))).toBe(true);
    expect(menu().getByRole("list", { name: "Times" }).textContent).toContain(outro);
  });

  test("Mapa, Central e Esperando você dizem qual dos dois caiu, e os times dos dois seguem na tela", async () => {
    await montar({ ...caiu, esperando: true });
    for (const nome of ["Esperando você", "Mapa", "Central"]) {
      const dito = nome === "Esperando você" ? screen.getByRole("tabpanel", { name: /esperando você$/i }).textContent! : await texto(nome);
      if (nome === "Esperando você") expect([dito.includes(outro), dito.includes(dele)]).toEqual([true, false]);
      expect([nome, dito.includes(diz), dito.includes(naoDiz)]).toEqual([nome, true, false]);
      if (nome === "Mapa") expect([dito.includes("loja"), dito.includes("horta")]).toEqual([true, true]);
    }
  });

  test("um pedido novo vai a quem está no outro, e não a quem caiu", async () => {
    const nucleo = await montar({ ...caiu, terminais: [{ ...loja, status: "idle" }, { ...horta, status: "idle" }], para: [marca(loja), marca(horta)] });
    const central = within(await abrir("Central"));
    const opcao = (nome: string) => central.getByRole<HTMLInputElement>("checkbox", { name: new RegExp(`^${nome}`) });
    expect([preso(opcao(dele)), opcao(dele).checked, preso(opcao(outro)), opcao(outro).checked]).toEqual([true, false, false, true]);
    expect(opcao(dele).closest("label")!.textContent).toContain("sem conexão");
    const enviar = central.getByRole("button", { name: /^Enviar/ });
    expect(preso(enviar)).toBe(false);
    await clicar(enviar);
    expect(nucleo.de("enviar_pedido")[0]).toMatchObject({ destinos: [{ terminal: outro === "horta" ? "d1" : "t1" }] });
  });

  test("com só quem caiu, o Enviar diz por quê", async () => {
    await montar({ ...caiu, terminais: [dele === "horta" ? horta : loja], para: [] });
    const enviar = within(await abrir("Central")).getByRole("button", { name: /^Enviar/ });
    expect([preso(enviar), porque(enviar)]).toEqual([true, `${diz}.`]);
  });

  test("tentar de novo vale para quem está no outro, e o cartão diz quem não recebe", async () => {
    const recusado = pedido({ id: "ab12", destinos: [destino("ab12", { terminal: "t1", nome: "loja (CTO)", created_ms: loja.created_ms }), destino("cd34", { terminal: "d1", nome: "horta (CTO)", created_ms: horta.created_ms })],
      mensagens: [mensagem(1, AGORA - 60_000, ["ab12", "cd34"], { estado: "recusado", motivo: null })] });
    await montar({ ...caiu, lista: [recusado], tarefas: [], terminais: [{ ...loja, status: "idle" }, { ...horta, status: "idle" }] });
    const central = within(await abrir("Central"));
    const daParte = (nome: string) => within(central.getByRole("group", { name: `${nome} (CTO)` })).getByRole("button", { name: /^Tentar de novo/ });
    expect([preso(daParte(outro)), preso(daParte(dele))]).toEqual([false, true]);
    expect(porque(daParte(dele))).toContain(diz.toLowerCase().replace("herdr", "Herdr").replace("dux", "Dux"));
    expect(central.getByRole("group", { name: "loja (CTO)" }).textContent).toContain("O Herdr não disse por quê.");
    expect(central.getByRole("group", { name: "horta (CTO)" }).textContent).toContain("O motor do Dux não disse por quê.");
  });
});

describe("antes de um dos dois dizer quem tem", () => {
  const parada = [{ ...runs[0], mtime: SEG - 600 }, { ...runs[1], mtime: SEG - 600 }];
  test.each([
    ["o motor do Dux, que não liga", { terminais: [loja], motor: { ...FORA, lido: false } }, "Podar a horta", "Trocar a vitrine", "loja"],
    ["o Herdr, fora desde o começo", { terminais: [horta], conexao: CAIU, motor: { ...MOTOR, herdr_lido: false } }, "Trocar a vitrine", "Podar a horta", "horta"],
  ] as const)("%s: as tarefas dele não passam por paradas, e as do outro estão na tela", async (_, inicio, dele, outra, nome) => {
    await montar({ ...inicio, terminais: [...inicio.terminais], tarefas: parada });
    const times = await texto("Times");
    expect([times.includes(outra), times.includes(dele)]).toEqual([true, false]);
    expect(menu().getByRole("list", { name: "Times" }).textContent).toContain(nome);
    const mapa = await texto("Mapa");
    expect(mapa).toContain(`${nome} (CTO)`);
    expect(mapa).not.toContain("líder fechado");
  });

  test("enquanto ainda pode chegar, os blocos dizem que estão lendo", async () => {
    const nucleo = await montar({ terminais: [loja], motor: { ...MOTOR, lido: false } });
    expect(await texto("Times")).toContain("Lendo as tarefas dos times…");
    expect(await texto("Mapa")).toContain("Lendo os times…");
    await nucleo.emitir("terminais", [loja, horta]);
    await nucleo.emitir("motor", MOTOR);
    expect(await texto("Times")).toContain("Podar a horta");
  });

  test("um pedido a quem não se sabe se está aberto não diz que ele fechou", async () => {
    const enviado = pedido({ id: "cd34", destinos: [destino("cd34", { terminal: "d1", nome: "horta (CTO)", pastas: ["C:/projetos/horta"], created_ms: horta.created_ms })], mensagens: [mensagem(1, AGORA - 60_000, ["cd34"])] });
    const nucleo = await montar({ terminais: [loja], motor: { ...FORA, lido: false }, lista: [enviado], tarefas: [] });
    expect(await texto("Central")).not.toContain("não achei este líder aberto");
    await nucleo.emitir("motor", MOTOR);
    expect(await texto("Central")).toContain("não achei este líder aberto");
  });
});

describe("um líder que não avisa o estado", () => {
  const calado = lider("d1", "horta", { status: null });
  const DIZ = "não avisa o estado";
  test("é dito em palavras no menu, em Times, no Mapa e na Central, e nunca volta", async () => {
    await montar({ terminais: [calado], para: [marca(calado)] });
    expect(menu().getByRole("list", { name: "Times" }).querySelector<HTMLElement>(".sinal")!.title).toBe(DIZ);
    for (const nome of ["Times", "Mapa", "Central"]) {
      expect([nome, (await texto(nome)).includes(DIZ)]).toEqual([nome, true]);
      expect(screen.queryByRole("button", { name: /Trazer de volta/ })).toBeNull();
    }
    const enviar = within(await abrir("Central")).getByRole("button", { name: /^Enviar/ });
    expect(porque(enviar)).toBe("Este agente não avisa o que está fazendo. Fale com ele pelo terminal.");
  });
  test("marcado com outro que recebe, a Central diz que ele não recebe", async () => {
    await montar({ terminais: [{ ...loja, status: "idle" }, calado], para: [marca(calado), marca(loja)] });
    expect(await texto("Central")).toContain("horta (CTO) não avisa o que está fazendo e não vai receber.");
  });
  test("a falha dos líderes do Herdr não fala dele", async () => {
    const volta = { rodando: false, ate_ms: 0, erro: "Sem o hc.", nucleo_ms: null };
    const nucleo = await montar({ terminais: [calado] });
    await nucleo.emitir("volta", volta);
    expect(await texto("Times")).not.toContain("Não deu para trazer os líderes de volta");
    await nucleo.emitir("terminais", [calado, { ...loja, status: null, turn: 3 }]);
    expect(await texto("Times")).toContain("Não deu para trazer os líderes de volta");
  });
});

test("arquivar precisa dos dois, e diz qual falta", async () => {
  const entregue = { ...runs[1], mtime: SEG - 60, roles: [entregou("back", { report_em: SEG - 60 })] };
  const nucleo = await montar({ motor: FORA, tarefas: [entregue], terminais: [{ ...loja, status: "idle" }, { ...horta, status: "idle" }] });
  const times = within(await abrir("Times"));
  await clicar(times.getAllByRole("button", { name: /Podar a horta/ })[0]);
  const arquivar = () => times.getByRole("button", { name: /^Arquivar/ });
  expect([preso(arquivar()), porque(arquivar())]).toEqual([true, "Sem conexão com o motor do Dux, não dá para saber se alguém trabalha nela."]);
  await nucleo.emitir("motor", MOTOR);
  expect(preso(arquivar())).toBe(false);
  // Sem o Herdr no computador não há o que perguntar a ele.
  await nucleo.emitir("conexao", SEM_HC);
  expect([preso(arquivar()), porque(arquivar())]).toEqual([true, "Sem conexão com o Herdr, não dá para saber se alguém trabalha nela."]);
  await nucleo.emitir("terminais", [{ ...horta, status: "idle" }]);
  expect(preso(arquivar())).toBe(false);
  // Com ele desligado e sem ninguém, o `erro` é só o de um clique recusado.
  await nucleo.emitir("conexao", conectado);
  await nucleo.emitir("terminais", [{ ...loja, status: "idle" }]);
  await nucleo.emitir("motor", { ...FORA, ligado: false });
  expect(preso(arquivar())).toBe(false);
  await nucleo.emitir("motor", FORA);
  expect(preso(arquivar())).toBe(true);
});

test("com a opção desligada e o motor sem ninguém, nenhum bloco fala dele", async () => {
  await montar({ terminais: [loja], motor: { ligado: false, erro: null, lido: true }, tarefas: [runs[0]] });
  for (const nome of ["Times", "Mapa", "Central"]) expect([nome, /motor/i.test(await texto(nome))]).toEqual([nome, false]);
  expect(menu().queryByText(/motor/i)).toBeNull();
});

const PROJETOS = ["C:/projetos/loja", "C:/projetos/horta"], NA_LISTA = { projetos: PROJETOS, organizacoes: duasOrganizacoes(null) };
const projetos = async () => {
  await abrir("Configurações");
  return within(document.querySelector<HTMLElement>("[data-secao=projetos]")!);
};
const botoes = (onde: Pick<typeof screen, "queryAllByRole">, nome: RegExp) => onde.queryAllByRole("button", { name: nome }).length;
const rodape = () => document.querySelector(".ligacao")!.parentElement!.textContent;

describe("sem o Herdr no computador, com a opção ligada", () => {
  const TODOS = ["Times", "Mapa", "Central", "Configurações"], QUEIXA = /Sem conexão|último que se sabia|voltam quando|Lendo as tarefas|Lendo os times|Conectando/;

  test("nenhum bloco fala em conexão perdida, e tudo o que se faz continua lá", async () => {
    // A da loja é de antes, sem líder registrado.
    await montar({ ...SO_O_DUX, terminais: [horta], tarefas: [{ ...runs[0], cto: null }, runs[1]], esperando: true, estado: NA_LISTA });
    expect(screen.getByRole("tabpanel", { name: /esperando você$/i }).textContent).toMatch(/horta/);
    expect(screen.getByRole("tabpanel", { name: /esperando você$/i }).textContent).not.toMatch(QUEIXA);
    for (const nome of TODOS) expect([nome, QUEIXA.exec(await texto(nome))?.[0]]).toEqual([nome, undefined]);
    const times = await texto("Times");
    expect([times.includes("Trocar a vitrine"), times.includes("Podar a horta")]).toEqual([true, true]);
    expect(botoes(within(screen.getByRole("tabpanel", { name: "Times" })), /^Mover/)).toBeGreaterThan(0);
    expect(menu().getByRole("list", { name: "Times" }).textContent).toMatch(/loja.*horta|horta.*loja/);
    expect(menu().queryByText(QUEIXA)).toBeNull();
    const lista = await projetos();
    expect([botoes(lista, /^Mover/), botoes(lista, /^Tirar/)]).toEqual([2, 1]);
  });

  test("o rodapé diz a que o Dux está ligado, e quem trabalha", async () => {
    const nucleo = await montar({ ...SO_O_DUX, terminais: [{ ...horta, status: "working" }] });
    expect([rodape(), document.querySelector<HTMLElement>(".ligacao")!.dataset.ok]).toEqual(["Ligado ao motor do Dux1 agente trabalhando", "true"]);
    await nucleo.emitir("motor", { ...SO_O_DUX.motor, erro: "O motor parou." });
    expect([rodape(), document.querySelector<HTMLElement>(".ligacao")!.dataset.ok]).toEqual([SEM_MOTOR, "false"]);
  });

  test("sem ninguém, cada bloco diz que está vazio e oferece abrir um líder", async () => {
    await montar({ ...SO_O_DUX, terminais: [], tarefas: [], esperando: true });
    expect(screen.getByRole("tabpanel", { name: /esperando você$/i }).textContent).toBe("Ninguém esperando você.");
    expect(menu().getByText("Nenhum time ainda. Abra um líder no “+”.")).toBeTruthy();
    expect(await texto("Times")).toContain("Nenhum time ainda. Ele aparece quando um líder abre. ");
    expect(await texto("Mapa")).toContain("Nenhum time aberto. Ele aparece aqui quando um líder abre. ");
    const central = within(await abrir("Central"));
    expect(preso(central.getByRole("button", { name: "Novo líder: Central" }))).toBe(false);
    expect(porque(central.getByRole("button", { name: /^Enviar/ }))).toBe("Nenhum líder aberto.");
    expect((await projetos()).getByText("Nenhum projeto ainda. Ele aparece quando um líder abre.")).toBeTruthy();
  });

  test("um pedido a um líder que era do Herdr diz que ele não está aberto", async () => {
    const enviado = pedido({ id: "ab12", destinos: [destino("ab12", { terminal: "t1", nome: "loja (CTO)", pastas: [PROJETOS[0]], created_ms: loja.created_ms })], mensagens: [mensagem(1, AGORA - 60_000, ["ab12"])] });
    await montar({ ...SO_O_DUX, terminais: [horta], lista: [enviado], tarefas: [] });
    expect(await texto("Central")).toContain("não achei este líder aberto");
  });

  test("se o motor do Dux também não liga, só ele é o problema", async () => {
    await montar({ conexao: SEM_HC, motor: { ...FORA, lido: false, herdr_lido: false }, terminais: null });
    for (const nome of ["Times", "Mapa", "Central"]) {
      const dito = await texto(nome);
      expect([nome, dito.includes(SEM_MOTOR), dito.includes(SEM_HERDR), /Lendo|Nenhum time/.test(dito)]).toEqual([nome, true, false, false]);
    }
    expect(porque(within(await abrir("Central")).getByRole("button", { name: /^Enviar/ }))).toBe(`${SEM_MOTOR}.`);
    expect(menu().getByText("Não deu para ler agora. Abra Times para tentar de novo.")).toBeTruthy();
  });

  test.each([
    ["com a opção desligada", { conexao: SEM_HC, motor: { ...MOTOR, ligado: false }, terminais: [horta] }],
    ["com um agente do Herdr na última lista, é uma atualização", { conexao: SEM_HC, terminais: [{ ...loja, state: "starting" }, horta] }],
  ])("%s, a falta dele continua sendo dita", async (_, inicio) => {
    await montar({ ...inicio, estado: NA_LISTA });
    for (const nome of ["Times", "Mapa", "Central"]) expect([nome, (await texto(nome)).includes(SEM_HERDR)]).toEqual([nome, true]);
    expect(rodape()).toContain(SEM_HERDR);
    const lista = await projetos();
    expect([botoes(lista, /^Mover/), !!lista.queryByText(/^Sem conexão com o Herdr/)]).toEqual([0, true]);
  });
});

test("com a opção desligada, os blocos vazios falam do Herdr, como sempre", async () => {
  await montar({ terminais: [], tarefas: [], motor: { ...MOTOR, ligado: false } });
  expect(await texto("Times")).toContain("Ele aparece quando um líder abre no Herdr.");
  expect(await texto("Mapa")).toContain("Ele aparece aqui quando um líder abre no Herdr.");
  expect((await projetos()).getByText("Nenhum projeto ainda. Ele aparece quando um líder abre no Herdr.")).toBeTruthy();
});

describe("com um dos dois fora, e a lista dele nunca lida", () => {
  test.each([
    ["o Herdr", { conexao: CAIU, motor: { ...MOTOR, herdr_lido: false } }],
    ["o motor do Dux", { motor: { ...FORA, lido: false } }],
  ])("%s: ninguém convida a abrir um segundo líder, nem oferece mover ou tirar", async (_, inicio) => {
    for (const na_tela of [null, "empresa"]) {
      await montar({ ...inicio, terminais: [], tarefas: [runs[0]], estado: { ...NA_LISTA, organizacoes: duasOrganizacoes(na_tela) }, aparencia: { menuFoco: na_tela === null } });
      const barra = [...document.querySelectorAll("nav")].find((n) => n.getAttribute("aria-label") === "Menu")!;
      expect(barra.textContent).toContain("Não deu para ler agora. Abra Times para tentar de novo.");
      expect(barra.textContent).not.toMatch(/Nenhum time ainda|Nenhum projeto aqui|Ninguém trabalhando/);
      expect(await texto("Times")).not.toMatch(/Nenhum time ainda|Nada novo/);
      expect(botoes(within(screen.getByRole("tabpanel", { name: "Times" })), /^(Mover|Tirar)/)).toBe(0);
      const lista = await projetos();
      expect([botoes(lista, /^Mover/), botoes(lista, /^Tirar/), !!lista.queryByText(/^Sem conexão com o/)]).toEqual([0, 0, true]);
      cleanup();
    }
  });
});

describe("com um dos dois fora e agentes nos dois", () => {
  test.each([
    ["Herdr", { conexao: CAIU }],
    ["motor do Dux", { motor: FORA }],
  ])("as frases são só dos agentes do %s", async (qual, caiu) => {
    await montar({ ...caiu, esperando: true });
    const estado = `O estado dos agentes do ${qual} é o último que se sabia.`, perguntas = `As perguntas dos agentes do ${qual} voltam quando a conexão voltar.`;
    expect(screen.getByRole("tabpanel", { name: /esperando você$/i }).textContent).toContain(perguntas);
    for (const nome of ["Times", "Mapa"]) expect([nome, (await texto(nome)).includes(estado), (await texto(nome)).includes(perguntas)]).toEqual([nome, true, true]);
    expect(menu().getByText(estado)).toBeTruthy();
  });
  test("sem agente do motor, ou com os dois fora, elas são de todos", async () => {
    const nucleo = await montar({ conexao: CAIU, terminais: [loja] }), DE_TODOS = "O estado dos agentes é o último que se sabia.";
    expect(menu().getByText(DE_TODOS)).toBeTruthy();
    await nucleo.emitir("terminais", [loja, horta]);
    await nucleo.emitir("motor", FORA);
    expect(menu().getByText(DE_TODOS)).toBeTruthy();
  });
  test("o rodapé conta quem trabalha no que responde", async () => {
    const trabalham = [{ ...loja, status: "working" as const }, { ...horta, status: "working" as const }, terminal({ address: "d2", name: "poda-back", status: "working", created_ms: 1 })];
    const nucleo = await montar({ terminais: trabalham });
    expect(rodape()).toBe("Ligado ao Herdr3 agentes trabalhando");
    await nucleo.emitir("conexao", CAIU);
    expect(rodape()).toBe(`${SEM_HERDR}2 agentes trabalhando`);
    await nucleo.emitir("conexao", conectado);
    await nucleo.emitir("motor", FORA);
    expect(rodape()).toBe("Ligado ao Herdr1 agente trabalhando");
    // Sem ninguém do motor, o rodapé é o de sempre.
    await nucleo.emitir("motor", MOTOR);
    await nucleo.emitir("conexao", CAIU);
    await nucleo.emitir("terminais", [trabalham[0]]);
    expect(rodape()).toBe(SEM_HERDR);
  });
  test("um que está abrindo também conta", async () => {
    await montar({ motor: FORA, terminais: [loja, { ...horta, state: "starting" }] });
    expect(await texto("Times")).toContain(SEM_MOTOR);
  });
});

test("marcar um líder não apaga do rascunho quem é de um motor ainda não lido", async () => {
  const nucleo = await montar({ conexao: CAIU, motor: { ...MOTOR, herdr_lido: false }, terminais: [{ ...horta, status: "idle" }], tarefas: [], para: [marca(loja), "d7|5"] });
  const central = within(await abrir("Central"));
  expect(central.getByText("1 líder marcado ainda não apareceu e não vai receber.")).toBeTruthy();
  await clicar(central.getByRole("checkbox", { name: /^horta/ }));
  await passar(5_000);
  // O d7 fechou: o motor dele já disse quem tem.
  expect(nucleo.de("salvar_rascunho").slice(-1)[0]).toMatchObject({ para: [marca(horta), marca(loja)] });
});

test("depois do envio, quem ainda não tinha aparecido não chega marcado para o próximo", async () => {
  const livre = [{ ...loja, status: "idle" as const }, { ...horta, status: "idle" as const }];
  const nucleo = await montar({ motor: { ...FORA, lido: false }, terminais: [livre[0]], tarefas: [], para: [marca(loja), marca(horta)] });
  const central = within(await abrir("Central"));
  await clicar(central.getByRole("button", { name: /^Enviar/ }));
  expect(nucleo.de("enviar_pedido")).toMatchObject([{ destinos: [{ terminal: "t1" }] }]);
  await nucleo.emitir("terminais", livre);
  await nucleo.emitir("motor", MOTOR);
  const marcado = (nome: RegExp) => central.getByRole<HTMLInputElement>("checkbox", { name: nome }).checked;
  expect([marcado(/^loja/), marcado(/^horta/)]).toEqual([true, false]);
  expect(nucleo.de("salvar_rascunho").slice(-1)[0]).toMatchObject({ texto: "", para: [marca(loja)] });
});

test("um time montado só aparece sem líder depois de os dois dizerem quem tem", async () => {
  const equipes = [{ pasta: PROJETOS[1], existe: true, time: "# Time", erro: null }];
  const nucleo = await montar({ motor: { ...FORA, lido: false }, terminais: [loja], tarefas: [runs[0]], estado: NA_LISTA, equipes });
  const times = () => menu().getByRole("list", { name: "Times" }).textContent;
  expect(times()).toContain("loja");
  expect(times()).not.toContain("horta");
  expect(await texto("Times")).not.toMatch(/horta|Abrir CTO/);
  await nucleo.emitir("motor", MOTOR);
  expect(times()).toContain("horta");
  expect(await texto("Times")).toContain("Abrir CTO");
});

test("Novo líder espera os dois dizerem quem tem: o do projeto pode já estar aberto", async () => {
  const equipes = [{ pasta: PROJETOS[1], existe: true, time: "# Time", erro: null }];
  const nucleo = await montar({ motor: { ...MOTOR, herdr_lido: false }, terminais: [], tarefas: [], estado: NA_LISTA, equipes });
  await clicar(menu().getByRole("button", { name: "Novo líder: Times" }));
  const abre = () => within(screen.getByRole("dialog")).getByRole("button", { name: "Abrir CTO: horta" });
  expect([preso(abre()), porque(abre())]).toEqual([true, "Conectando ao Herdr…"]);
  await nucleo.emitir("motor", { ...MOTOR, lido: false });
  expect([preso(abre()), porque(abre())]).toEqual([true, "Ligando o motor do Dux…"]);
  await nucleo.emitir("motor", MOTOR);
  expect(preso(abre())).toBe(false);
});

test.each([
  ["do Herdr", "Trocar a vitrine", loja, { conexao: CAIU }, { motor: FORA }, SEM_HERDR],
  ["do motor do Dux", "Podar a horta", horta, { motor: FORA }, { conexao: CAIU }, SEM_MOTOR],
] as const)("falar com um líder %s só depende do motor dele, também se ele já fechou", async (_, objetivo, dele, caiu, outro, diz) => {
  const os_dois = [{ ...loja, status: "idle" as const }, { ...horta, status: "idle" as const }], semEle = os_dois.filter((t) => t.address !== dele.address);
  for (const [estado, terminais, motivo] of [[caiu, os_dois, `${diz}.`], [caiu, semEle, `${diz}.`], [outro, os_dois, "Escreva a mensagem."], [outro, semEle, "O líder deste time está fechado."]] as const) {
    await montar({ ...estado, terminais: [...terminais] });
    const times = within(await abrir("Times"));
    await clicar(times.getAllByRole("button", { name: new RegExp(objetivo) })[0]);
    expect(porque(times.getByRole("button", { name: /^Enviar/ }))).toBe(motivo);
    cleanup();
  }
});

test("Arquivar espera os dois dizerem quem tem: um papel da tarefa pode estar em qualquer um", async () => {
  const cartao = { chave: "horta", runs: [{ ...runs[1], roles: [entregou("back", { report_em: SEG - 60 })] }] } as unknown as CartaoTime;
  const arquivo = { gravando: false, vai: () => false, aviso: () => undefined } as unknown as Arquivo;
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, conexao: conectado, terminais: [horta], motor: { ...MOTOR, herdr_lido: false } } });
  // Sozinho: em Times, a lista inteira espera antes dele.
  await act(async () => { render(<DuxProvider responderDepois={{}}><Arquivar cartao={cartao} arquivo={arquivo} aoArquivar={vi.fn()} /></DuxProvider>); });
  const botao = screen.getByRole("button", { name: /^Arquivar/ });
  expect([preso(botao), porque(botao)]).toEqual([true, "Sem conexão com o Herdr, não dá para saber se alguém trabalha nela."]);
  await nucleo.emitir("motor", { ...MOTOR, lido: false });
  expect([preso(botao), porque(botao)]).toEqual([true, "Sem conexão com o motor do Dux, não dá para saber se alguém trabalha nela."]);
  await nucleo.emitir("motor", MOTOR);
  expect(preso(botao)).toBe(false);
});
