import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { conferidos, entregou, papeisDoTime, papeisLidos, papel, run, terminal, usoDe } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Papel, Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

const AGORA = new Date(2026, 11, 22, 10).getTime();
const SEG = AGORA / 1000;
const PADARIA = "C:/projetos/padaria", JARDIM = "C:/projetos/jardim";
const rolou = vi.fn<(alvo: Element) => void>();
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  // O jsdom não rola.
  Element.prototype.scrollIntoView = function () { rolou(this); };
});
afterEach(() => {
  vi.restoreAllMocks();
  rolou.mockReset();
});

const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working", ...t });
const daPadaria = cto({ address: "t2", name: "cto-padaria", cwd: PADARIA });
/** Um terminal aberto pelo CTO da loja; o endereço é o nome. */
const vivo = (name: string, status = "working", t: Partial<Terminal> = {}) =>
  terminal({ address: name, name, status, parent: "t1", created_ms: AGORA - 12 * 60_000, status_ms: AGORA - 60_000, turn: 3, ...t });
const tarefa = (nome: string, roles: Papel[], r: Partial<Run> = {}) =>
  run({ run: nome, grupo: nome, mtime: SEG - 500, roles, cto: { address: "t1", name: "cto-loja" }, ...r });
const TIME = papeisDoTime({ Produto: ["po"], Construção: ["back", "front"], Revisão: ["qa", "security"] });

const front = vivo("vitrine-front-claude"), qa = vivo("busca-qa-claude", "blocked", { status_msg: "answer: Posso publicar? (Sim · Não)" });
const vitrine = tarefa("vitrine", [entregou("back"), papel("front")], { objetivo: "Trocar a vitrine" });
const busca = tarefa("busca", [papel("qa", { label: "QA", phase: "Revisão" })], { objetivo: "Busca de produtos" });
const cena = { terminais: [cto(), front, qa], runs: [vitrine, busca] };

/** `INICIAL`, sem os modelos: só os testes deles os ligam. */
const SEM_MODELOS = { ...INICIAL, mapaModelos: false };
interface Inicio { terminais?: Terminal[] | null; runs?: Run[]; papeis?: unknown; aparencia?: object; estado?: object }
async function montar({ terminais = [cto()], runs = [], papeis = papeisLidos([TIME]), aparencia = {}, estado = {} }: Inicio = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais, tarefas: { runs, lido_em: SEG }, ...estado }, papeis_dos_times: papeis, ler_relatorio: "", conferir_modelos: ({ templates }: { templates: string[] }) => conferidos(templates) });
  await act(async () => {
    render(<AparenciaProvider salva={{ ...SEM_MODELOS, ...aparencia }}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>);
  });
  await noMenu("Mapa");
  return nucleo;
}
const noMenu = (nome: string | RegExp) => act(async () => { fireEvent.click(within(screen.getByRole("navigation", { name: "Menu" })).getByRole("button", { name: nome })); });
const mapa = () => within(screen.getByRole("tabpanel", { name: "Mapa" }));
const texto = () => screen.getByRole("tabpanel", { name: "Mapa" }).textContent!;
const faixas = () => mapa().queryAllByRole("region");
const faixa = (nome: string) => within(mapa().getByRole("region", { name: nome }));
const botao = (nome: string | RegExp) => mapa().getByRole("button", { name: nome });
const semBotao = (nome: string | RegExp) => expect(mapa().queryByRole("button", { name: nome })).toBeNull();
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const abertas = () => screen.getAllByRole("tab", { selected: true }).map((aba) => aba.getAttribute("aria-label"));
const daFaixa = (nome = "loja (CTO)") => [...faixa(nome).getByRole("list", { name: "Etapas" }).children] as HTMLElement[];
/** "Construção: Back, entregou / Segurança, parado": o que um leitor de tela ouve de cada etapa. */
const etapas = () => daFaixa().map((e) => `${e.querySelector("h3")!.textContent}: ${[...e.querySelectorAll(":scope > ul > li, :scope > p")].map((p) => p.textContent).join(" / ")}`);

describe("a faixa", () => {
  test("uma seção por time, com as etapas em ordem e o estado de cada papel por escrito", async () => {
    await montar(cena);
    expect(faixas()).toHaveLength(1);
    expect(faixa("loja (CTO)").getByText("trabalhando", { selector: ".estado" })).toBeTruthy();
    expect(faixa("loja (CTO)").getByText("1 trabalhando, 1 esperando você")).toBeTruthy();
    expect(faixa("loja (CTO)").getByRole("list", { name: "Etapas" }).tagName).toBe("OL");
    expect(etapas()).toEqual([
      "Produto: PO, parado",
      "Construção: Back, entregou / FrontTrocar a vitrinetrabalhando, há 12 min",
      "Revisão: QABusca de produtosesperando você / Segurança, parado",
    ]);
    expect(daFaixa().map((e) => e.dataset.estado)).toEqual(["parado", "trabalhando", "esperando você"]);
  });

  test("quem falhou e quem aguarda dizem o motivo, e sem terminal não abrem nada", async () => {
    const runs = [tarefa("vitrine", [entregou("qa", { phase: "Revisão", verdict: "REPROVADO" })]), tarefa("busca", [papel("back"), papel("front")])];
    await montar({ terminais: [cto(), vivo("busca-front-claude")], runs });
    expect(etapas().slice(1)).toEqual([
      "Construção: Backbuscaaguardando, ainda não começou / Frontbuscatrabalhando, há 12 min",
      "Revisão: QAvitrinefalhou, reprovou / Segurança, parado",
    ]);
    semBotao(/QA/);
  });

  test("cada estado tem o seu ícone, o do MASTER.md; quem está parado não tem nenhum", async () => {
    const caiu = tarefa("vitrine", [entregou("qa", { phase: "Revisão", verdict: "REPROVADO" })]);
    const falta = tarefa("busca", [entregou("back"), papel("front"), papel("po", { phase: "Produto" })]), espera = tarefa("frete", [papel("security", { phase: "Revisão" })]);
    await montar({ terminais: [cto(), vivo("busca-front-claude"), vivo("frete-security-claude", "blocked")], runs: [caiu, falta, espera], papeis: papeisLidos([papeisDoTime({ Produto: ["po"], Design: ["uiux"], Construção: ["back", "front"], Revisão: ["qa", "security"] })]) });
    const papeis = [...document.querySelectorAll<HTMLElement>(".elenco > li")];
    expect(Object.fromEntries(papeis.map((li) => [li.dataset.estado, li.querySelector<HTMLElement>("[data-icone]")?.dataset.icone]))).toEqual({
      aguardando: "fila", parado: undefined, entregou: "certo", trabalhando: "roda", falhou: "erro", "esperando você": "espera",
    });
  });

  test("dois líderes iguais no mesmo projeto têm uma faixa cada, com o nome do terminal", async () => {
    await montar({ terminais: [cto(), cto({ address: "t3", name: "cto-loja-2", created_ms: 5 })] });
    expect(faixas().map((f) => f.querySelector("h2")!.textContent)).toEqual(["loja (CTO), cto-loja", "loja (CTO), cto-loja-2"]);
    expect(botao("Abrir terminal: loja (CTO), cto-loja-2")).toBeTruthy();
  });

  test("um líder numa worktree tem na faixa e no terminal o nome que o menu e Times mostram", async () => {
    await montar({ terminais: [cto({ cwd: "C:/worktrees/loja-nova" })], runs: [vitrine] });
    expect(faixas().map((f) => f.querySelector("h2")!.textContent)).toEqual(["loja (CTO)"]);
    const menu = within(screen.getByRole("navigation", { name: "Menu" }));
    expect(within(menu.getByRole("list", { name: "Times" })).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.title).slice(0, 2)).toEqual(["Tarefas: loja (CTO)", "loja (CTO), Claude: abrir terminal"]);
    await clicar(/^Abrir terminal: loja \(CTO\)$/);
    expect(document.querySelector(".terminal .cabecalho span")!.textContent).toBe("loja (CTO)");
    await noMenu(/^Times(?!, grupo)/);
    expect(screen.getByRole("heading", { name: "loja (CTO)" })).toBeTruthy();
  });

  test("o pedido do líder que ficou para depois não faz a faixa dizer que ele espera", async () => {
    await montar({ terminais: [cto({ status: "blocked", status_kind: "permission", status_msg: "Bash: npm test", status_ms: AGORA - 60_000 })] });
    const doLider = () => faixa("loja (CTO)").getByText(/./, { selector: ".nome-time > .estado" }).textContent;
    expect(doLider()).toBe("esperando você");
    await noMenu(/^Esperando você/);
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: /^Responder depois/ })[0]); });
    await noMenu("Mapa");
    expect(doLider()).toBe("parado");
  });

  test("o estado do líder vem com a palavra líder, que não se repete em líder fechado", async () => {
    const { emitir } = await montar({ terminais: [cto({ status: "idle" })], runs: [vitrine] });
    const alto = () => faixas()[0].querySelector(".nome-time")!.textContent;
    expect(alto()).toBe("loja (CTO)líderparado1 falhou");
    await emitir("terminais", [front]);
    expect(alto()).toBe("loja (CTO)líder fechado1 trabalhando");
  });

  test("uma etapa chamada Avulsos e a coluna dos avulsos convivem", async () => {
    const erros = vi.spyOn(console, "error").mockImplementation(() => {});
    await montar({ terminais: [cto(), vivo("ajudante")], papeis: papeisLidos([papeisDoTime({ Avulsos: ["back"] })]) });
    expect(etapas()).toEqual(["Avulsos: Back, parado", "Avulsos: ajudantetrabalhando, há 12 min"]);
    expect(erros).not.toHaveBeenCalled();
  });

  test("os avulsos ficam numa última coluna, com o nome do terminal", async () => {
    await montar({ terminais: [cto(), vivo("ajudante")] });
    expect(etapas().pop()).toBe("Avulsos: ajudantetrabalhando, há 12 min");
    await clicar("Abrir terminal: ajudante, loja (CTO)");
    expect(abertas()).toContain("Terminal: ajudante");
  });

  test("Time não identificado só existe com alguém", async () => {
    const { emitir } = await montar();
    expect(mapa().queryByRole("region", { name: "Time não identificado" })).toBeNull();
    await emitir("terminais", [cto(), vivo("sopa-front-claude", "working", { parent: null, cwd: JARDIM })]);
    expect(faixa("Time não identificado").getByRole("list", { name: "Papéis" }).textContent).toBe("Frontsopatrabalhando, há 12 min");
    expect(faixa("Time não identificado").getByText("O Dux não conseguiu saber de que time eles são.")).toBeTruthy();
    await clicar("Abrir terminal: Front, sopa, Time não identificado");
    expect(abertas()).toContain("Terminal: Front, sopa");
  });

  test("os times de líder fechado são contados no fim, com o caminho para Times", async () => {
    const de = (pasta: string) => tarefa("x", [entregou("front")], { project: pasta, folder: pasta, dir: `${pasta}/x`, cto: { address: "z", name: `cto-${pasta.split("/").pop()}` } });
    const { emitir } = await montar({ runs: [de(PADARIA), de(JARDIM)] });
    expect(faixas()).toHaveLength(1);
    expect(texto()).toContain("2 times com o líder fechado estão em Times.");
    await emitir("tarefas", { runs: [de(PADARIA)], lido_em: SEG });
    expect(texto()).toContain("1 time com o líder fechado está em Times.");
    await clicar(/^Ver em Times/);
    expect(abertas()).toEqual(["Times"]);
    await noMenu("Mapa");
    await emitir("tarefas", { runs: [], lido_em: SEG });
    expect(texto()).not.toContain("líder fechado");
  });

  test("um time de líder fechado com alguém trabalhando tem faixa, sem botão para o líder", async () => {
    await montar({ terminais: [vivo("vitrine-front-claude")], runs: [vitrine] });
    expect(faixa("loja (CTO)").getByText("líder fechado")).toBeTruthy();
    semBotao(/: loja \(CTO\)$/);
    expect(botao("Abrir terminal: Front, Trocar a vitrine, loja (CTO)")).toBeTruthy();
  });
});

describe("os cliques", () => {
  test("Abrir terminal abre o do líder; se ele espera a pessoa, o botão leva ao pedido", async () => {
    const { emitir } = await montar();
    await clicar("Abrir terminal: loja (CTO)");
    expect(abertas()).toContain("Terminal: CTO, cto-loja");
    await emitir("terminais", [cto({ status: "blocked", status_ms: AGORA - 60_000, status_msg: "answer: Fecho a loja? (Sim · Não)", turn: 2 })]);
    semBotao("Abrir terminal: loja (CTO)");
    await clicar("Ver o que ele espera: loja (CTO)");
    expect((document.activeElement as HTMLElement).dataset.chave).toBe("t1");
  });

  test("o nome da tarefa abre Times com ela escolhida e o foco na linha, também com Times fechado", async () => {
    await montar(cena);
    async function conferir() {
      await clicar("Ver em Times: Trocar a vitrine, loja (CTO)");
      const linhas = [...document.querySelectorAll<HTMLElement>(".linha-do-time")], linha = linhas.find((li) => li.dataset.chave!.endsWith("vitrine"))!;
      expect(abertas()).toEqual(["Times"]);
      expect(linhas.filter((li) => li.querySelector("[aria-current=true]"))).toEqual([linha]);
      expect(document.activeElement).toBe(linha.querySelector("button"));
      expect(screen.getByRole("heading", { level: 2, name: "Trocar a vitrine" })).toBeTruthy();
    }
    await conferir();
    // Já escolhida, continua.
    await noMenu("Mapa");
    await conferir();
    await noMenu("Mapa");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar Times" })); });
    await conferir();
  });

  test("sem cartão em Times, o nome da tarefa é só texto", async () => {
    await montar({ terminais: [cto(), vivo("sopa-front-claude")] });
    expect(mapa().getByText("sopa").closest("button")).toBeNull();
    expect(mapa().getByText("sopa").title).toBe("sopa");
  });

  test("o papel abre o terminal dele; quem espera leva ao pedido; um parado e quem entregou não são botões", async () => {
    await montar(cena);
    for (const nome of [/PO/, /Segurança/, /Back/]) semBotao(nome);
    await clicar("Abrir terminal: Front, Trocar a vitrine, loja (CTO)");
    expect(abertas()).toContain("Terminal: Front, Trocar a vitrine");
    await clicar("Ver o que ele espera: QA, Busca de produtos, loja (CTO)");
    expect((document.activeElement as HTMLElement).dataset.chave).toBe("busca-qa-claude");
  });

  test("o papel e a tarefa dizem, com o mouse em cima, o que cada clique abre", async () => {
    const cha = vivo("cha-front-claude");
    await montar({ ...cena, terminais: [...cena.terminais, cha], runs: [...cena.runs, tarefa("cha", [papel("front")])] });
    const daCaixa = mapa().getAllByRole("button").filter((b) => b.closest(".caixa"));
    expect(daCaixa.map((b) => b.title)).toEqual([
      // Com duas tarefas, o título diz de qual é o terminal.
      "Abrir terminal: Front, cha, loja (CTO)", "Ver em Times: cha, loja (CTO)", "Ver em Times: Trocar a vitrine, loja (CTO)",
      "Ver o que ele espera: QA, Busca de produtos, loja (CTO)", "Ver em Times: Busca de produtos, loja (CTO)",
    ]);
    for (const b of daCaixa) {
      expect(b.title).toBe(b.getAttribute("aria-label"));
      expect(b.querySelector("[title]")).toBeNull();
    }
  });

  test("com uma falha na primeira linha, o papel abre o terminal de quem trabalha", async () => {
    const terminais = [cto(), front, vivo("busca-front-claude", "idle")];
    const runs = [vitrine, tarefa("busca", [entregou("front", { phase: "Revisão", verdict: "REPROVADO" })])];
    await montar({ terminais, runs });
    expect(etapas()[1]).toContain("Frontbuscafalhou, reprovouTrocar a vitrinetrabalhando");
    await clicar(/^Abrir terminal: Front/);
    expect(abertas()).toContain("Terminal: Front, Trocar a vitrine");
  });

  test("com o pedido deixado para depois, o papel abre o terminal", async () => {
    await montar(cena);
    await noMenu(/^Times(?!, grupo)/);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Responder depois/ })); });
    await noMenu("Mapa");
    expect(etapas()[2]).toContain("esperando você");
    await clicar("Abrir terminal: QA, Busca de produtos, loja (CTO)");
    expect(abertas()).toContain("Terminal: QA, Busca de produtos");
  });

  test("três linhas por papel e, acima disso, um botão que mostra o resto", async () => {
    const nomes = ["azul", "bolo", "cha", "doce", "erva"];
    const runs = nomes.map((n) => tarefa(n, [papel("front")])), terminais = [cto(), ...nomes.map((n) => vivo(`${n}-front-claude`))];
    const { emitir } = await montar({ terminais, runs });
    const linhas = () => nomes.filter((n) => mapa().queryByText(n));
    expect(linhas()).toEqual(["azul", "bolo", "cha"]);
    const mais = botao("e mais 2: tarefas de Front, loja (CTO)");
    expect(mais.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(mais);
    expect(linhas()).toEqual(nomes);
    fireEvent.click(botao("Mostrar menos: tarefas de Front, loja (CTO)"));
    expect(linhas()).toHaveLength(3);
    await emitir("tarefas", { runs: runs.slice(0, 3), lido_em: SEG });
    await emitir("terminais", terminais.slice(0, 4));
    expect(linhas()).toHaveLength(3);
    semBotao(/tarefas de Front/);
  });
});

describe("Mostrar parados", () => {
  const caixa = () => mapa().getByRole<HTMLInputElement>("checkbox", { name: "Mostrar parados" });

  test("desligado, esconde os nomes, conta a etapa vazia, e a escolha é guardada com a aparência", async () => {
    const { de } = await montar({ ...cena, papeis: papeisLidos([papeisDoTime({ Produto: ["po"], Design: ["uiux", "marca"], Construção: ["back", "front"], Revisão: ["qa", "security"] })]) });
    expect(caixa().checked).toBe(true);
    await act(async () => { fireEvent.click(caixa()); });
    expect(caixa().checked).toBe(false);
    expect(etapas()).toEqual([
      "Produto: 1 parado",
      "Design: 2 parados",
      "Construção: Back, entregou / FrontTrocar a vitrinetrabalhando, há 12 min",
      "Revisão: QABusca de produtosesperando você",
    ]);
    expect(de("salvar_aparencia")).toEqual([{ aparencia: { ...SEM_MODELOS, mapaParados: false } }]);
  });

  test("a escolha guardada vale ao abrir", async () => {
    await montar({ aparencia: { mapaParados: false } });
    expect(caixa().checked).toBe(false);
    expect(etapas()).toEqual(["Produto: 1 parado", "Construção: 2 parados", "Revisão: 2 parados"]);
  });
});

test("sem nenhum time aberto, Novo líder abre a caixa", async () => {
  await montar({ terminais: [] });
  await act(async () => { fireEvent.click(botao("Novo líder: Mapa")); });
  expect(screen.getByRole("dialog", { name: "Novo líder" })).toBeTruthy();
});

describe("os avisos", () => {
  const NADA = "Nenhum time aberto. Ele aparece aqui quando um líder abre no Herdr.";
  const SEM_PAPEIS = "Este time ainda não tem papéis.";
  const LENDO = "Lendo os papéis…";

  test("antes da primeira leitura, a faixa mostra quem está em tarefas e diz que está lendo", async () => {
    let chegar!: (lido: unknown) => void;
    await montar({ ...cena, papeis: () => new Promise((r) => { chegar = r; }) });
    expect(texto()).toContain(LENDO);
    expect(etapas()).toEqual(["Construção: Back, entregou / FrontTrocar a vitrinetrabalhando, há 12 min", "Revisão: QABusca de produtosesperando você"]);
    await act(async () => chegar(papeisLidos([TIME])));
    expect(texto()).not.toContain(LENDO);
    expect(etapas()).toHaveLength(3);
  });

  test("um líder que acabou de abrir também está sendo lido, e não sem papéis", async () => {
    const { emitir, respostas } = await montar();
    respostas.papeis_dos_times = () => new Promise(() => {});
    await emitir("terminais", [cto(), daPadaria]);
    expect(faixa("padaria (CTO)").getByText(LENDO)).toBeTruthy();
    expect(texto()).not.toContain(SEM_PAPEIS);
    expect(faixa("loja (CTO)").queryByText(LENDO)).toBeNull();
    expect(etapas()).toHaveLength(3);
  });

  test("com os globais falhando, um líder que acabou de abrir ainda está sendo lido", async () => {
    const { emitir, respostas } = await montar({ papeis: { ...papeisLidos([TIME]), erro_globais: "Não achei a pasta." } });
    respostas.papeis_dos_times = () => new Promise(() => {});
    await emitir("terminais", [cto(), daPadaria]);
    expect(faixa("padaria (CTO)").getByText(LENDO)).toBeTruthy();
  });

  test("com os globais falhando, uma frente livre sem papéis diz que não tem, e um CTO não", async () => {
    const livre = cto({ address: "t5", name: "lider-entregas", template: "lider", labels: { "herdr.frente": "Entregas" } });
    const papeis = { ...papeisLidos([{ ...TIME, papeis: [] }, { ...TIME, tipo: "lider", papeis: [] }]), erro_globais: "Não achei a pasta." };
    await montar({ terminais: [cto(), livre], papeis });
    expect(faixa("loja (Entregas)").getByText(SEM_PAPEIS)).toBeTruthy();
    expect(faixa("loja (CTO)").queryByText(SEM_PAPEIS)).toBeNull();
  });

  test("os papéis de um time que não deu para ler, com Tentar de novo", async () => {
    const { de, respostas } = await montar({ ...cena, papeis: papeisLidos([{ ...TIME, papeis: [], erro: "O disco deste time não respondeu." }]) });
    const aviso = within(faixa("loja (CTO)").getByRole("alert"));
    expect(aviso.getByText("Não deu para ler os papéis deste time")).toBeTruthy();
    expect(aviso.getByText("O disco deste time não respondeu.")).toBeTruthy();
    expect(etapas()).toHaveLength(2);
    respostas.papeis_dos_times = papeisLidos([TIME]);
    const antes = de("papeis_dos_times").length;
    await act(async () => { fireEvent.click(aviso.getByRole("button", { name: /^Tentar de novo/ })); });
    expect(de("papeis_dos_times")).toHaveLength(antes + 1);
    expect(mapa().queryByRole("alert")).toBeNull();
    expect(etapas()).toHaveLength(3);
  });

  test("sem ler nada de um time em que ninguém trabalha, não diz que ele está parado nem sem papéis", async () => {
    await montar({ papeis: papeisLidos([{ ...TIME, papeis: [], erro: "Não achei a pasta deste time." }]) });
    expect(texto()).not.toContain("todos parados");
    expect(texto()).not.toContain(SEM_PAPEIS);
  });

  test("sem os papéis globais, um aviso no alto, e os do projeto continuam", async () => {
    await montar({ papeis: { ...papeisLidos([TIME]), erro_globais: "Não achei a pasta desses papéis no Herdr." } });
    expect(within(mapa().getByRole("alert")).getByText("Não deu para ler os papéis que valem para vários times")).toBeTruthy();
    expect(within(mapa().getByRole("alert")).getByText("Não achei a pasta desses papéis no Herdr.")).toBeTruthy();
    expect(faixa("loja (CTO)").queryByRole("alert")).toBeNull();
    expect(etapas()).toHaveLength(3);
  });

  test("a leitura inteira que falhou é dita no alto, com Tentar de novo", async () => {
    await montar({ papeis: () => { throw "O Dux não respondeu."; } });
    expect(within(mapa().getByRole("alert")).getByText("O Dux não respondeu.")).toBeTruthy();
    expect(texto()).not.toContain(LENDO);
    expect(botao(/^Tentar de novo/)).toBeTruthy();
  });

  test("sem conexão, o aviso de Times, e o estado é o último que se sabia", async () => {
    const { emitir } = await montar(cena);
    await emitir("conexao", { ok: false, erro: "O Herdr fechou." });
    expect(within(mapa().getByRole("alert")).getByText("Sem conexão com o Herdr")).toBeTruthy();
    expect(texto()).toContain("As perguntas dos agentes voltam quando a conexão voltar.");
    expect(texto()).toContain("O estado dos agentes é o último que se sabia.");
    expect(etapas()).toHaveLength(3);
    // Os pedidos somem sem conexão: o papel que espera abre o terminal.
    expect(botao("Abrir terminal: QA, Busca de produtos, loja (CTO)")).toBeTruthy();
  });

  test("sem conexão desde o começo, não diz que não há times", async () => {
    await montar({ terminais: null, estado: { conexao: { ok: false, erro: "O Herdr fechou." } } });
    expect(texto()).toContain("O Herdr fechou.");
    expect(texto()).not.toContain(NADA);
    expect(texto()).not.toContain("Lendo os times…");
  });

  test("sem as tarefas, o aviso de Times, e os papéis com o estado que os terminais dizem", async () => {
    await montar({ ...cena, estado: { tarefas: { erro: "O herdr-runs não respondeu." } } });
    expect(within(mapa().getByRole("alert")).getByText("Não deu para ler as tarefas")).toBeTruthy();
    expect(etapas()[1]).toBe("Construção: Back, parado / Frontvitrinetrabalhando, há 12 min");
  });

  test("nenhum líder aberto", async () => {
    const { emitir } = await montar({ terminais: [] });
    expect(texto()).toContain(NADA);
    await emitir("terminais", [cto()]);
    expect(texto()).not.toContain(NADA);
  });

  test("um time que ainda não tem papéis", async () => {
    await montar({ papeis: papeisLidos([{ ...TIME, papeis: [] }]) });
    expect(faixa("loja (CTO)").getByText(SEM_PAPEIS)).toBeTruthy();
  });
});

describe("o foco", () => {
  test("uma faixa que chega ou sai não tira o foco de onde ele estava", async () => {
    const { emitir } = await montar(cena);
    const alvo = botao("Abrir terminal: Front, Trocar a vitrine, loja (CTO)");
    alvo.focus();
    const antes = cto({ address: "t0", name: "cto-horta", cwd: "C:/projetos/horta" });
    await emitir("terminais", [antes, daPadaria, ...cena.terminais]);
    expect(faixas()).toHaveLength(3);
    expect(document.activeElement).toBe(alvo);
    await emitir("terminais", cena.terminais);
    expect(faixas()).toHaveLength(1);
    expect(document.activeElement).toBe(alvo);
  });

  test("a faixa que tinha o foco saiu: ele vai para a vizinha, e não para um botão", async () => {
    const { emitir } = await montar({ terminais: [cto(), daPadaria] });
    botao("Abrir terminal: loja (CTO)").focus();
    await emitir("terminais", [daPadaria]);
    expect(document.activeElement).toBe(mapa().getByRole("region", { name: "padaria (CTO)" }));
  });

  test("o papel que terminou deixa o foco na faixa dele", async () => {
    const { emitir } = await montar(cena);
    botao("Abrir terminal: Front, Trocar a vitrine, loja (CTO)").focus();
    await emitir("tarefas", { runs: [busca], lido_em: SEG });
    await emitir("terminais", [cto(), qa]);
    expect(document.activeElement).toBe(mapa().getByRole("region", { name: "loja (CTO)" }));
  });
});

describe("o modelo de cada papel", () => {
  const FILAS: Record<string, string[] | null> = { po: null, back: ["claude-dev"], front: ["codex-dev", "claude-dev"], qa: ["antigravity-dev"], security: ["qwen-dev"] };
  const comFilas = { ...TIME, papeis: TIME.papeis.map((p) => ({ ...p, fila: FILAS[p.role] })) };
  const uso = [
    usoDe("codex", "Codex", 100), usoDe("claude", "Claude", 20), usoDe("deepseek", "DeepSeek"),
    usoDe("antigravity", "Antigravity", 97), { ...usoDe("qwen", "Qwen3 Coder", 100), pausa: { on: false } },
  ];
  const comModelos = (i: Inicio & { limites?: unknown } = {}) => montar({
    papeis: papeisLidos([comFilas]), ...i, aparencia: { mapaModelos: true, ...i.aparencia }, estado: { limites: { ...semLimites, uso: "limites" in i ? i.limites : uso } },
  });
  const modelos = () => mapa().queryAllByRole("button", { name: /^Modelos de / });
  const marcar = (nome: string) => act(async () => { fireEvent.click(mapa().getByRole("checkbox", { name: nome })); });

  test("o 1º da fila embaixo do nome, e por que ele não começaria agora", async () => {
    await comModelos({ ...cena });
    expect(modelos().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Modelos de PO, loja (CTO): começa por DeepSeek",
      "Modelos de Back, loja (CTO): começa por Claude",
      "Modelos de Front, loja (CTO): começa por Codex, sem cota",
      "Modelos de QA, loja (CTO): começa por Antigravity, pausado",
      "Modelos de Segurança, loja (CTO): começa por Qwen3 Coder, sem cota",
    ]);
    expect(modelos().map((b) => b.textContent)).toEqual(["DeepSeek", "Claude", "Codex, sem cota", "Antigravity, pausado", "Qwen3 Coder, sem cota"]);
    // Em caixa e parado.
    expect(modelos().map((b) => !!b.closest(".caixa"))).toEqual([false, false, true, true, false]);
    for (const b of modelos()) expect(b.title).toBe(b.getAttribute("aria-label"));
  });

  test("aria-expanded diz se a fila dele está aberta", async () => {
    await comModelos();
    expect(modelos().map((b) => b.getAttribute("aria-expanded"))).toEqual(Array(5).fill("false"));
    await clicar(/^Modelos de Front/);
    expect(modelos().map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "false", "true", "false", "false"]);
  });

  test("só na lista do time: um papel só de tarefa, um avulso e o Time não identificado não têm", async () => {
    await comModelos({
      papeis: papeisLidos([{ ...comFilas, papeis: comFilas.papeis.filter((p) => p.role === "back") }]),
      terminais: [cto(), front, vivo("ajudante"), vivo("sopa-qa-claude", "working", { parent: null, cwd: JARDIM })], runs: [vitrine],
    });
    expect(texto()).toContain("ajudante");
    expect(faixa("Time não identificado")).toBeTruthy();
    expect(modelos().map((b) => b.textContent)).toEqual(["Claude"]);
  });

  test("Mostrar modelos desligado deixa só os que têm um motivo, e é guardado", async () => {
    const { de } = await comModelos();
    await marcar("Mostrar modelos");
    expect(modelos().map((b) => b.textContent)).toEqual(["Codex, sem cota", "Antigravity, pausado", "Qwen3 Coder, sem cota"]);
    expect(de("salvar_aparencia")).toEqual([{ aparencia: { ...INICIAL, mapaModelos: false } }]);
    await marcar("Mostrar modelos");
    expect(modelos()).toHaveLength(5);
  });

  test("sem os limites lidos, só o nome", async () => {
    await comModelos({ limites: null });
    expect(modelos().map((b) => b.textContent)).toEqual(["Deepseek", "Claude", "Codex", "Antigravity", "Qwen"]);
  });

  test("com o Mapa escondido, nada é conferido", async () => {
    const { de, emitir } = await comModelos();
    await noMenu(/^Times(?!, grupo)/);
    const antes = de("conferir_modelos").length;
    await emitir("limites", { ...semLimites, uso });
    expect(de("conferir_modelos")).toHaveLength(antes);
  });
});
