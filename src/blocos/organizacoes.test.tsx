/** Com uma organização na tela, cada bloco mostra só o que é dela; o que é de outra continua valendo. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { destino, duasOrganizacoes, entregou, mensagem, papel, papeisDoTime, papeisLidos, pedido, pendente, run, soPessoal, terminal } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider, useDux } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Organizacoes, Run } from "../tipos";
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

const LOJA = "C:/projetos/loja", PADARIA = "C:/projetos/padaria", JARDIM = "C:/projetos/jardim", CAFE = "C:/projetos/cafe";
const DUAS = (na_tela: string | null) => duasOrganizacoes(na_tela, { "c:/projetos/padaria": "empresa", "c:/projetos/cafe": "empresa" });
const pergunta = (texto: string) => ({ status: "blocked", status_kind: "question", status_msg: `answer: ${texto} (Sim · Não)`, status_ms: AGORA - 60_000 });
const lider = (address: string, name: string, cwd: string, t = {}) => terminal({ address, name, template: "cto", cwd, created_ms: ANTES, status: "working", ...t });
const daLoja = lider("l1", "cto-loja", LOJA, pergunta("Da loja?")), daPadaria = lider("p1", "cto-padaria", PADARIA, pergunta("Da padaria?"));
const frontDaLoja = terminal({ address: "l2", name: "vitrine-front-claude", parent: "l1", cwd: LOJA, created_ms: ANTES, status: "working" });
const frontDaPadaria = terminal({ address: "p2", name: "massa-front-claude", parent: "p1", cwd: PADARIA, created_ms: ANTES, status: "working" });
const tarefa = (pasta: string, nome: string, objetivo: string, r: Partial<Run> = {}) => {
  const [address, name] = pasta === LOJA ? ["l1", "cto-loja"] : ["p1", "cto-padaria"];
  return run({ run: nome, grupo: nome, objetivo, mtime: SEG - 300, project: pasta, folder: pasta, dir: `${pasta}/.herdr/runs/${nome}`, cto: { address, name }, ...r });
};
const vitrine = tarefa(LOJA, "vitrine", "Trocar a vitrine", { roles: [papel("front")], pedidos: ["aaaa"] });
const massa = tarefa(PADARIA, "massa", "Massa nova", { roles: [papel("front"), papel("back")], pedidos: ["bbbb"] });
const forno = tarefa(PADARIA, "forno", "Forno novo", { roles: [entregou("back", { report_em: SEG - 100, excerpt: ["Forno aceso."] })] });
const para = (id: string, destinos: [string, string, string, string][], p = {}) => pedido({
  id, criado: ANTES, destinos: destinos.map(([codigo, terminal, nome, pasta]) => destino(codigo, { terminal, nome, pastas: [pasta], created_ms: ANTES })),
  mensagens: [{ ...mensagem(1, ANTES, destinos.map(([codigo]) => codigo)), texto: `Pedido ${id}` }], ...p,
});
const A_LOJA: [string, string, string, string] = ["aaaa", "l1", "loja (CTO)", LOJA], A_PADARIA: [string, string, string, string] = ["bbbb", "p1", "padaria (CTO)", PADARIA];
const pedidos = [para("dois", [A_LOJA, A_PADARIA]), para("loja", [["cccc", "l1", "loja (CTO)", LOJA]]), para("padaria", [["dddd", "p1", "padaria (CTO)", PADARIA]])];

let esperamFora: Record<string, number>;
function Fora() {
  ({ esperamFora } = useDux());
  return null;
}
async function montar(organizacoes: Organizacoes = DUAS(null), estado = {}, respostas = {}) {
  const nucleo = nucleoFalso({
    estado_atual: {
      ...tudoLido, terminais: [daLoja, frontDaLoja, daPadaria, frontDaPadaria], projetos: [LOJA, PADARIA, JARDIM, CAFE], tarefas: { runs: [vitrine, massa, forno], lido_em: SEG },
      limites: { uso: [], pendentes: [pendente({ terminal: "massa-back" })], erro: null },
      pedidos: { lista: pedidos, rascunho: { texto: "", para: [] }, erro: null }, organizacoes, ...estado,
    },
    equipes: [JARDIM, CAFE].map((pasta) => ({ pasta, existe: true, time: "# Time\n\nLíder: CTO", erro: null })),
    papeis_dos_times: papeisLidos([LOJA, PADARIA].map((pasta) => papeisDoTime({ Construção: ["back", "front"] }, { pasta }))),
    ler_tela: "", ler_relatorio: "", marcar_visto: ({ ate }: { ate: number }) => ate, ...respostas,
  });
  await act(async () => { render(<AparenciaProvider salva={{ ...INICIAL, menuFoco: false }}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /><Fora /></DuxProvider></AparenciaProvider>); });
  return { ...nucleo, irPara: (id: string | null) => nucleo.emitir("organizacoes", { ...organizacoes, na_tela: id }) };
}
const menu = () => within(screen.getByRole("navigation", { name: "Menu" }));
const abrir = async (nome: string) => {
  await act(async () => { fireEvent.click(menu().getByTitle(nome)); });
  return within(screen.getByRole("tabpanel", { name: nome }));
};
const clicar = (el: Element) => act(async () => { fireEvent.click(el); });
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const nomes = (els: Iterable<Element>) => [...els].map((e) => e.textContent!.trim());
const todos = (seletor: string) => nomes(document.querySelectorAll(seletor)).sort();
const linha = (nome: string) => [...document.querySelectorAll(".linha-do-time > button")].find((b) => b.querySelector("b")!.textContent === nome)!;

describe("cada bloco só com a organização da tela", () => {
  const naTela = async (ver: () => unknown, so: { pessoal: unknown; empresa: unknown; todas: unknown }, irPara: (id: string | null) => Promise<void>) => {
    for (const [id, visto] of [["empresa", so.empresa], ["pessoal", so.pessoal], [null, so.todas]] as const) {
      await irPara(id);
      expect([id, ver()]).toEqual([id, visto]);
    }
  };

  test("Times e a árvore do menu, também com os times sem líder", async () => {
    const { irPara } = await montar();
    await abrir("Times");
    const pessoal = ["jardim (CTO)", "loja (CTO)"], empresa = ["cafe (CTO)", "padaria (CTO)"];
    await naTela(() => todos(".times .nome-do-time h2"), { pessoal, empresa, todas: [...pessoal, ...empresa].sort() }, irPara);
    const arvore = () => nomes(menu().getByRole("list", { name: "Times" }).querySelectorAll(":scope > li > * .texto > span:first-child, :scope > li .texto > span:first-child")).filter((n, i, l) => l.indexOf(n) === i).sort();
    await naTela(arvore, { pessoal: ["jardim", "loja"], empresa: ["cafe", "padaria"], todas: ["cafe", "jardim", "loja", "padaria"] }, irPara);
  });

  test("a tarefa segurada fica na linha dela com a organização na tela e com todas", async () => {
    const { irPara } = await montar();
    await abrir("Times");
    const dona = () => [...document.querySelectorAll<HTMLElement>("[data-pedidos*='modelo:']")].map((li) => li.querySelector("b")!.textContent);
    await naTela(dona, { pessoal: [], empresa: ["Massa nova"], todas: ["Massa nova"] }, irPara);
  });

  test("uma segurada que pode ser de dois projetos não vira a de quem está na tela", async () => {
    const outra = { ...tarefa(LOJA, "massa", "Massa da loja"), roles: [papel("back")] };
    const { irPara } = await montar(DUAS(null), { tarefas: { runs: [vitrine, massa, outra], lido_em: SEG } });
    await abrir("Times");
    for (const id of [null, "empresa", "pessoal"]) {
      await irPara(id);
      expect(nomes(screen.getByRole("region", { name: "Outros agentes" }).querySelectorAll("b"))).toHaveLength(1);
    }
  });

  test("depois de o núcleo reiniciar, a pergunta da padaria não cai na tarefa de mesmo nome da loja", async () => {
    const naLoja = tarefa(LOJA, "login", "Entrar na loja", { roles: [papel("front")] }), naPadaria = tarefa(PADARIA, "login", "Entrar na padaria", { roles: [papel("front")] });
    // O endereço que era do líder da loja agora é o do da padaria.
    const terminais = [{ ...daPadaria, address: "l1", status: "working" }, lider("l9", "cto-loja", LOJA), { ...frontDaPadaria, name: "login-front-claude", parent: "l1", ...pergunta("Da padaria?") }];
    const { irPara } = await montar(DUAS(null), { terminais, tarefas: { runs: [naLoja, naPadaria], lido_em: SEG }, limites: { uso: [], pendentes: [], erro: null } });
    const bloco = await abrir("Times"), detalhe = () => bloco.getByRole("region", { name: "Tarefa escolhida" }).textContent;
    const ver = () => [...document.querySelectorAll(".linha-do-time > button")].map((b) => [b.querySelector("b")!.textContent, /espera você|falhou/.exec(b.textContent!)?.[0]]).sort();
    const pessoal = ["Entrar na loja", "falhou"], empresa = ["Entrar na padaria", "espera você"];
    await naTela(ver, { pessoal: [pessoal], empresa: [empresa], todas: [pessoal, empresa] }, irPara);
    for (const id of [null, "pessoal"]) {
      await irPara(id);
      await clicar(linha("Entrar na loja"));
      expect(detalhe()).toContain("parou sem entregar");
      expect(detalhe()).not.toContain("Da padaria?");
    }
  });

  test("Esperando você", async () => {
    const { irPara } = await montar();
    await clicar(menu().getByTitle("Esperando você"));
    const pessoal = ["loja (CTO)"], empresa = ["padaria (CTO)", "padaria (CTO), Massa nova, Back"];
    await naTela(() => todos(".grupo .pedido h3"), { pessoal, empresa, todas: [...pessoal, ...empresa] }, irPara);
  });

  test("o Mapa: só as faixas dela, e quem é de outra não vira sem time", async () => {
    const solto = terminal({ address: "x1", name: "sumida-front-claude", cwd: "C:/projetos/cafe", created_ms: ANTES, status: "working" });
    const { irPara } = await montar(DUAS(null), { terminais: [daLoja, frontDaLoja, daPadaria, frontDaPadaria, solto] });
    const bloco = await abrir("Mapa");
    const ver = () => nomes(bloco.getAllByRole("region").map((r) => r.querySelector("h2")!)).sort();
    await naTela(ver, { pessoal: ["loja (CTO)"], empresa: ["Time não identificado", "padaria (CTO)"], todas: ["Time não identificado", "loja (CTO)", "padaria (CTO)"] }, irPara);
  });

  test("o Mapa: o líder que comanda um time de outra pasta aparece com ele, e os fechados contados são os dela", async () => {
    // Aberto numa cópia de trabalho, sem o rótulo do projeto.
    const longe = { ...daPadaria, cwd: "D:/worktrees/x" }, fechada = tarefa(LOJA, "caixa", "Caixa nova", { cto: { address: "z9", name: "cmo-loja" }, roles: [papel("back")] });
    const { irPara } = await montar(DUAS("empresa"), { terminais: [daLoja, longe], tarefas: { runs: [massa, fechada], lido_em: SEG } });
    const bloco = await abrir("Mapa");
    expect(bloco.getByRole("region", { name: "padaria (CTO)" })).toBeTruthy();
    expect(bloco.queryByText(/com o líder fechado/)).toBeNull();
    await irPara("pessoal");
    expect(bloco.getByText(/^1 time com o líder fechado/)).toBeTruthy();
  });

  test("o Mapa: a tarefa que Times não mostra fica como texto, e o terminal dela abre", async () => {
    const { irPara } = await montar(DUAS("pessoal"), {
      terminais: [{ ...daLoja, status: "working" }, frontDaLoja, { ...frontDaPadaria, parent: "l1" }],
      tarefas: { runs: [vitrine, { ...massa, roles: [papel("front")], cto: { address: "l1", name: "cto-loja" } }], lido_em: SEG }, limites: { uso: [], pendentes: [], erro: null },
    });
    const bloco = await abrir("Mapa");
    const emTimes = () => nomes(bloco.queryAllByRole("button", { name: /^Ver em Times/ })).sort();
    expect(emTimes()).toEqual(["Trocar a vitrine"]);
    expect(bloco.getByText("Massa nova").closest("button")).toBeNull();
    expect(bloco.getByRole("button", { name: /^Abrir terminal: Front/ })).toBeTruthy();
    await irPara(null);
    expect(emTimes()).toEqual(["Massa nova", "Trocar a vitrine"]);
  });

  test("a busca do menu sem nada diz que é só nesta organização", async () => {
    const { irPara, emitir } = await montar(DUAS("pessoal"));
    await act(async () => { fireEvent.change(menu().getByRole("searchbox"), { target: { value: "Forno" } }); });
    const vazio = () => menu().queryByText(/^Nada com esse nome/)?.textContent;
    expect(vazio()).toBe("Nada com esse nome nesta organização.");
    await irPara(null);
    expect(vazio()).toBeUndefined();
    await act(async () => { fireEvent.change(menu().getByRole("searchbox"), { target: { value: "xyz" } }); });
    expect(vazio()).toBe("Nada com esse nome.");
    await emitir("organizacoes", { ...soPessoal, na_tela: "pessoal" });
    expect(vazio()).toBe("Nada com esse nome.");
  });

  test("a Central: “Para”, os avisos e os cartões", async () => {
    const { irPara } = await montar();
    await abrir("Central");
    const pessoal = ["loja (CTO)"], empresa = ["padaria (CTO)"];
    await naTela(() => todos(".escrever fieldset label"), { pessoal, empresa, todas: [...pessoal, ...empresa] }, irPara);
    await naTela(() => todos(".recado .estado"), { pessoal: ["loja (CTO) está esperando você"], empresa: ["padaria (CTO) está esperando você"], todas: ["loja (CTO) está esperando você", "padaria (CTO) está esperando você"] }, irPara);
    const ids = () => [...document.querySelectorAll<HTMLElement>(".do-pedido")].map((li) => li.dataset.pedido).sort();
    await naTela(ids, { pessoal: ["dois", "loja"], empresa: ["dois", "padaria"], todas: ["dois", "loja", "padaria"] }, irPara);
  });
});

describe("o líder é da organização das tarefas dele", () => {
  const X = "D:/worktrees/x", semModelo = { uso: [], pendentes: [], erro: null };
  const comecar = (labels: Record<string, string>, runs: Run[], doLider = {}) => {
    const longe = { ...daPadaria, cwd: X, labels, status: "working", status_kind: undefined, status_msg: null, status_ms: null, ...doLider };
    const front = { ...frontDaPadaria, cwd: X, labels, ...pergunta("Do front?") };
    const pasta = labels["herdr.project"] ?? X;
    return montar(DUAS(null), {
      terminais: [longe, front], projetos: [LOJA, PADARIA], tarefas: { runs, lido_em: SEG }, limites: semModelo,
      pedidos: { lista: [para("massa", [["bbbb", "p1", "padaria (CTO)", pasta]])], rascunho: { texto: "", para: [] }, erro: null },
    }, { equipes: [] });
  };
  const ver = async () => {
    await abrir("Times");
    const times = todos(".times .nome-do-time h2");
    await clicar(menu().getByTitle("Esperando você"));
    const itens = todos(".grupo .pedido h3");
    await abrir("Central");
    const para = todos(".escrever fieldset label"), cartoes = [...document.querySelectorAll<HTMLElement>(".do-pedido")].map((li) => li.dataset.pedido);
    const faixas = nomes((await abrir("Mapa")).queryAllByRole("region").map((r) => r.querySelector("h2")!));
    return { times, itens, para, cartoes, faixas, esperamFora };
  };
  const PADEIRO = ["padaria (CTO)"], INTEIRO = { times: PADEIRO, itens: ["padaria (CTO), massa, Front"], para: PADEIRO, cartoes: ["massa"], faixas: PADEIRO, esperamFora: {} };

  test.each([["numa worktree sem o rótulo", {}], ["com o rótulo da loja", { "herdr.project": LOJA }]])("%s", async (_, labels) => {
    const { irPara } = await comecar(labels, [massa]);
    await irPara("empresa");
    expect(await ver()).toEqual(INTEIRO);
    await irPara("pessoal");
    expect(await ver()).toEqual({ times: [], itens: [], para: [], cartoes: [], faixas: [], esperamFora: { empresa: 1 } });
  });

  test.each([["sem a pergunta", {}, "Com o líder"], ["com a pergunta dele", pergunta("Qual massa? [pedido bbbb]"), "Esperando você"]])("o cartão de um pedido ainda sem tarefa segue o líder, %s", async (_, doLider, estado) => {
    // A que passou do limite de 8 não conta para ele, como em Times.
    const velha = tarefa(LOJA, "velha", "Velha", { cto: { address: "p1", name: "cto-padaria" }, fora_do_limite: true });
    const { irPara, emitir } = await comecar({}, [{ ...massa, pedidos: [] }, velha], doLider);
    await abrir("Central");
    const estados = () => [...document.querySelectorAll(".do-pedido")].map((li) => li.querySelector(".alto > .estado")!.textContent);
    await irPara("empresa");
    expect(estados()).toEqual([estado]);
    await irPara("pessoal");
    expect(estados()).toEqual([]);
    // Sem líder nem tarefa, só resta a pasta que recebeu.
    await emitir("terminais", []);
    expect(estados()).toHaveLength(1);
    await irPara("empresa");
    expect(estados()).toEqual([]);
  });

  test("com tarefas nas duas, ele aparece nas duas, e cada tarefa e pergunta só na dela", async () => {
    const caixa = tarefa(LOJA, "caixa", "Caixa nova", { cto: { address: "p1", name: "cto-padaria" }, roles: [papel("back")] });
    const { irPara } = await comecar({}, [massa, caixa]);
    await irPara("empresa");
    const { faixas, para, ...daEmpresa } = await ver();
    expect([faixas, para]).toEqual([[expect.any(String)], faixas]);
    expect(daEmpresa).toMatchObject({ times: PADEIRO, itens: [expect.stringContaining("massa, Front")], esperamFora: {} });
    await irPara("pessoal");
    expect(await ver()).toMatchObject({ times: ["loja (CTO)"], itens: [], para, faixas, esperamFora: { empresa: 1 } });
  });
});

describe("um pedido aos líderes de duas organizações", () => {
  const partes = () => [...document.querySelectorAll(".do-pedido[data-pedido=dois] [role=group]")].map((g) => [g.getAttribute("aria-label"), g.querySelector(".alto > .estado")!.textContent, g.querySelector("h4")!.textContent]);

  test.each([
    ["uma tarefa segurada", {}],
    ["a pergunta de um papel", { terminais: [daLoja, frontDaLoja, daPadaria, { ...frontDaPadaria, ...pergunta("Do front?") }], limites: { uso: [], pendentes: [], erro: null } }],
    ["a pergunta do líder com o código do pedido", { terminais: [daLoja, frontDaLoja, { ...daPadaria, ...pergunta("Do pedido? [pedido bbbb]") }, frontDaPadaria], limites: { uso: [], pendentes: [], erro: null } }],
  ])("aparece inteiro nas duas, com o estado certo de cada parte: %s", async (_, estado) => {
    const { irPara } = await montar(DUAS(null), estado);
    await abrir("Central");
    for (const id of ["pessoal", "empresa", null]) {
      await irPara(id);
      expect(partes()).toEqual([["loja (CTO)", "Rodando", "Trocar a vitrine"], ["padaria (CTO)", "Esperando você", "Massa nova"]]);
    }
  });

  test("“Ver o que ele espera” na parte da outra: o terminal de quem pergunta ou, sem terminal, a organização dela", async () => {
    const front = { ...frontDaPadaria, ...pergunta("Do front?") };
    const { irPara, emitir, de } = await montar(DUAS("pessoal"), { terminais: [daLoja, frontDaLoja, daPadaria, front], limites: { uso: [], pendentes: [], erro: null } });
    await abrir("Central");
    const ver = () => screen.getByRole("button", { name: "Ver o que ele espera: padaria (CTO), Pedido dois" });
    await clicar(ver());
    expect(document.querySelector(".terminal .cabecalho strong + span")!.textContent).toBe("padaria (CTO)");
    expect(document.querySelector(".terminal .cabecalho strong")!.textContent).toMatch(/Massa nova/);
    expect(de("escolher_organizacao")).toEqual([]);
    await emitir("terminais", [daLoja, frontDaLoja, daPadaria]);
    await emitir("limites", { uso: [], pendentes: [pendente({ terminal: "massa-back" })], erro: null });
    await abrir("Central");
    await clicar(ver());
    expect(de("escolher_organizacao")).toEqual([{ id: "empresa" }]);
    await irPara("empresa");
    expect(within(screen.getByRole("tabpanel", { name: "Times" })).getByRole("region", { name: "padaria (CTO)" })).toBeTruthy();
  });

  test("se não deu para trocar de organização, diz por quê, até dar", async () => {
    const { respostas } = await montar(DUAS("pessoal"), {}, { escolher_organizacao: () => { throw "Não deu para gravar."; } });
    const ver = async () => clicar((await abrir("Central")).getByRole("button", { name: "Ver o que ele espera: padaria (CTO), Pedido dois" }));
    await ver();
    const aviso = () => within(screen.getByRole("tabpanel", { name: "Times" })).queryByRole("alert")?.textContent;
    expect(aviso()).toBe("Não deu para trocar de organização.Não deu para gravar.");
    respostas.escolher_organizacao = null;
    await ver();
    expect(aviso()).toBeUndefined();
  });

  test("a troca do menu que falha diz por quê uma vez na tela inteira, e tira o aviso antigo", async () => {
    const { respostas } = await montar(DUAS("pessoal"), {}, { escolher_organizacao: () => { throw "O disco está cheio."; } });
    await clicar((await abrir("Central")).getByRole("button", { name: "Ver o que ele espera: padaria (CTO), Pedido dois" }));
    const caixa = document.getElementById("menu-organizacoes")!, motivos = () => screen.getAllByText(/^O disco/).map((el) => [el.textContent, caixa.contains(el)]);
    expect(motivos()).toEqual([["O disco está cheio.", false]]);
    respostas.escolher_organizacao = () => { throw "O disco sumiu."; };
    await clicar([...caixa.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Empresa"))!);
    expect(motivos()).toEqual([["O disco sumiu.", true]]);
  });

  test("um concluído só diz que a tarefa sumiu se o Dux ainda a procura, contando os de todas", async () => {
    const guardado = (id: string, pasta: string, concluido: number) => para(id, [[id, pasta === LOJA ? "l1" : "p1", "x", pasta]], { concluido, resumos: { [`${pasta}/.herdr/runs/${id}`]: { texto: "Feito.", em: 10, codigo: id, titulo: id } } });
    // Vinte de Empresa, mais novos que o de Pessoal: ele já não é procurado.
    const lista = [guardado("velho", LOJA, 1000), ...Array.from({ length: 20 }, (_, i) => guardado(`n${i}`, PADARIA, 2000 + i))];
    const { irPara } = await montar(DUAS("pessoal"), { pedidos: { lista, rascunho: { texto: "", para: [] }, erro: null } });
    const central = await abrir("Central");
    await clicar(central.getByRole("button", { name: "Mostrar: pedidos concluídos" }));
    const sumiram = () => central.queryAllByText("Resumo guardado: a tarefa não está mais no disco").length;
    expect([central.getByText("velho").tagName, sumiram()]).toEqual(["H4", 0]);
    await irPara("empresa");
    expect(sumiram()).toBe(20);
  });
});

test("nomes e cores não mudam ao trocar, com dois projetos de mesmo nome", async () => {
  const [A, B] = ["C:/projetos/clienteA/site", "C:/projetos/clienteB/site"];
  const { irPara } = await montar(duasOrganizacoes(null, { "c:/projetos/clienteb/site": "empresa" }), {
    terminais: [lider("a1", "cto-site", A, pergunta("Do A?")), lider("b1", "cto-site-2", B, pergunta("Do B?"))], projetos: [A, B], tarefas: { runs: [], lido_em: SEG }, limites: { uso: [], pendentes: [], erro: null },
  }, { equipes: [] });
  await abrir("Times");
  const cor = (el: Element) => el.querySelector<HTMLElement>(".letra-do-projeto")!.style.background;
  const times = () => [...document.querySelectorAll(".times .nome-do-time")].map((t) => [t.querySelector("h2")!.textContent, cor(t)]).sort();
  const noMenu = () => [...menu().getByRole("list", { name: "Times" }).querySelectorAll("button[data-item]:has(.letra-do-projeto)")].map((b) => [b.querySelector(".texto")!.textContent, cor(b)]).sort();
  const antes = [times(), noMenu()];
  expect(antes[0].map(([nome]) => nome)).toEqual(["site, em clienteA (CTO)", "site, em clienteB (CTO)"]);
  expect(antes[0][0][1]).not.toBe(antes[0][1][1]);
  for (const [i, id] of ["pessoal", "empresa"].entries()) {
    await irPara(id);
    expect([times(), noMenu()]).toEqual(antes.map((lista) => [lista[i]]));
  }
});

describe("o que é de outra organização continua valendo", () => {
  const dirs = [massa.dir, forno.dir];

  test("marcar como visto não marca o retorno novo dela", async () => {
    const { irPara, de } = await montar(DUAS("pessoal"));
    const bloco = await abrir("Times");
    await clicar(bloco.getByRole("button", { name: "Marcar como visto: as entregas dos times" }));
    const [{ emAndamento }] = de("marcar_visto") as { emAndamento: string[] }[];
    expect(emAndamento).toEqual(expect.arrayContaining(dirs));
    await irPara("empresa");
    expect(linha("Forno novo").querySelector(".novo")).toBeTruthy();
    await clicar(linha("Forno novo"));
    // No que voltou e no papel.
    expect(bloco.getByRole("region", { name: "Tarefa escolhida" }).querySelectorAll(".novo")).toHaveLength(2);
  });

  test("fechar o Dux também não", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const { de } = await montar(DUAS("pessoal"));
    await abrir("Times");
    act(() => { window.dispatchEvent(new Event("focus")); });
    await passar(1000);
    const [{ emAndamento }] = de("times_na_tela").slice(-1) as { emAndamento: string[] }[];
    expect(emAndamento).toEqual(expect.arrayContaining(dirs));
  });

  // O segundo está numa cópia de trabalho: só a lista de todos os líderes sabe o nome do time dele.
  test.each([PADARIA, "D:/worktrees/x"])("um terminal dela continua aberto, com o mesmo nome: %s", async (cwd) => {
    const { irPara } = await montar(DUAS("empresa"), { terminais: [daLoja, { ...daPadaria, cwd }] });
    const bloco = await abrir("Times");
    await clicar(bloco.getAllByRole("button", { name: "Abrir terminal: padaria (CTO)" })[0]);
    const cabecalho = () => nomes(document.querySelectorAll(".terminal .cabecalho strong, .terminal .cabecalho strong + span"));
    const antes = cabecalho();
    expect(antes[1]).toBe("padaria (CTO)");
    await irPara("pessoal");
    expect(cabecalho()).toEqual(antes);
  });

  test("a tarefa dela que estava escolhida sai do detalhe, e volta com ela", async () => {
    const { irPara } = await montar(DUAS("empresa"));
    const bloco = await abrir("Times");
    const detalhe = () => bloco.getByRole("region", { name: "Tarefa escolhida" });
    await clicar(linha("Forno novo"));
    expect(within(detalhe()).getByRole("heading", { name: "Forno novo" })).toBeTruthy();
    await irPara("pessoal");
    expect(within(detalhe()).getByText("Escolha uma tarefa na lista.")).toBeTruthy();
    expect(detalhe().textContent).not.toMatch(/Forno|padaria/);
    await irPara("empresa");
    expect(within(detalhe()).getByRole("heading", { name: "Forno novo" })).toBeTruthy();
  });

  test("Times não fala da pasta que sumiu, do projeto tirado nem das tarefas de outra", async () => {
    const { irPara, emitir } = await montar(DUAS("empresa"), { terminais: [], limites: { uso: [], pendentes: [], erro: null }, tarefas: { runs: [forno], ausentes: [CAFE], lido_em: SEG } }, { equipes: [] });
    const bloco = await abrir("Times");
    expect(bloco.getByText("Não achei a pasta de cafe.")).toBeTruthy();
    await clicar(bloco.getByRole("button", { name: /^Tirar da lista: padaria/ }));
    await emitir("tirados", { "c:/projetos/padaria": AGORA });
    expect(bloco.getByText(/padaria saiu da lista/)).toBeTruthy();
    await irPara("pessoal");
    expect(bloco.queryByText(/cafe|padaria/)).toBeNull();
    await emitir("tarefas", { runs: [forno], lido_em: SEG });
    // Nunca houve nada em Pessoal: "desde a última visita" falaria das tarefas de Empresa.
    expect(bloco.queryByText("Nada novo desde a última visita.")).toBeNull();
    expect(bloco.getByText(/^Nenhum time ainda/)).toBeTruthy();
  });
});

test("sem ninguém na organização da tela, a frase é dela; com todas, ou uma só, é de todas", async () => {
  const quieto = { terminais: [], limites: { uso: [], pendentes: [], erro: null } };
  const { irPara, emitir } = await montar(DUAS("empresa"), quieto);
  await clicar(menu().getByTitle("Esperando você"));
  const frase = () => screen.getByRole("tabpanel", { name: "Esperando você" }).querySelector("[aria-live=polite]")!.textContent;
  expect(frase()).toBe("Ninguém esperando você nesta organização.");
  await irPara(null);
  expect(frase()).toBe("Ninguém esperando você.");
  await emitir("organizacoes", { ...soPessoal, na_tela: "pessoal" });
  expect(frase()).toBe("Ninguém esperando você.");
});

test("trocar de organização não lê de novo os papéis dos times", async () => {
  // Com o líder fechado, é pela lista de times que o da padaria entra no pedido.
  const { irPara, de } = await montar(DUAS(null), { terminais: [daLoja] });
  await abrir("Mapa");
  const antes = de("papeis_dos_times").length;
  expect(antes).toBeGreaterThan(0);
  for (const id of ["empresa", "pessoal", null]) await irPara(id);
  expect(de("papeis_dos_times")).toHaveLength(antes);
});
