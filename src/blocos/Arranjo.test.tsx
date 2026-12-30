import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createDockview, Orientation } from "dockview-react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { Arranjo } from "./Arranjo";
import { abrir, alargar, arranjoInicial, mover, semAparencia } from "./registro";

/** Os do arranjo guardado que a maioria dos testes abre. */
const TRES = ["Esperando você", "Limites", "Times"];
const INICIO = ["Central", "Times", "Mapa"];

const abas = () => screen.queryAllByRole("tab").map((aba) => aba.getAttribute("aria-label"));
// O jsdom não abre um `popover`: para ele, os itens do menu estão sempre escondidos.
const escolher = (item: string) => fireEvent.click(within(document.getElementById("menu-blocos")!).getByRole("button", { name: item, hidden: true }));
const alvo = { terminal: "t1", nome: "cto-loja", created_ms: 1 };
const fechar = (bloco: string) => fireEvent.click(screen.getByRole("button", { name: `Fechar ${bloco}` }));

function montar(salvo: unknown = tresBlocos(), estado: unknown = new Promise(() => {})) {
  const aoMudar = vi.fn<(arranjo: unknown) => void>();
  const { emitir } = nucleoFalso({ estado_atual: () => estado, responder_opcao: new Promise(() => {}) });
  const tela = render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={salvo} aoMudar={aoMudar} /></DuxProvider></AparenciaProvider>);
  return { ...tela, aoMudar, emitir };
}

afterEach(() => vi.restoreAllMocks());

describe("Arranjo", () => {
  test("começa com Central, Times e Mapa na mesma área, e a Central na frente", () => {
    montar(null);
    expect(abas()).toEqual(INICIO);
    expect(screen.getAllByRole("tabpanel").map((p) => p.textContent)).toEqual(["Lendo os pedidos…"]);
    escolher("Times");
    expect(screen.getByRole("tabpanel", { name: "Times" }).textContent).toMatch(/Lendo as tarefas dos times…/);
  });

  test.each([["Central", ".bloco"], ["Times", ".lista"], ["Mapa", ".bloco"]])("%s volta rolado até onde estava", (nome, qual) => {
    montar(null);
    escolher(nome);
    const area = screen.getByRole("tabpanel", { name: nome }).querySelector(qual)!;
    area.scrollTop = 600;
    fireEvent.scroll(area);
    escolher(nome === "Mapa" ? "Times" : "Mapa");
    // O navegador a perde quando o dockview tira o bloco da página; o jsdom não.
    area.scrollTop = 0;
    // Este chega depois de o bloco sair.
    fireEvent.scroll(area);
    escolher(nome);
    expect(screen.getByRole("tabpanel", { name: nome }).contains(area)).toBe(true);
    expect(area.scrollTop).toBe(600);
  });

  test("um arranjo de antes, com os três blocos, abre como estava", () => {
    montar();
    expect(abas()).toEqual(TRES);
    expect(screen.getByRole("tabpanel", { name: "Esperando você" }).textContent).toBe("Lendo…");
    expect(screen.getByRole("tabpanel", { name: "Times" }).textContent).toMatch(/^(?!.*Lendo…).*Lendo as tarefas dos times…/);
    expect(screen.getByRole("tabpanel", { name: "Limites" }).textContent).toBe("Lendo os limites…");
  });

  test("o que aoMudar recebe restaura os mesmos blocos", async () => {
    const { aoMudar, unmount } = montar();
    fechar("Times");
    await waitFor(() => expect(aoMudar).toHaveBeenCalled());
    // Vai e volta como texto, como no arquivo.
    const salvo = JSON.parse(JSON.stringify(aoMudar.mock.lastCall![0]));
    unmount();
    montar(salvo);
    expect(abas()).toEqual(["Esperando você", "Limites"]);
  });

  test("um salvo inválido cai no arranjo inicial", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deOutraVersao = arranjoInicial();
    deOutraVersao.panels.times.contentComponent = "canvas";
    const semTamanho = { grid: { root: { type: "branch", data: [{}] } }, panels: {} };
    for (const salvo of [{ x: 1 }, "texto", 7, semTamanho, deOutraVersao]) {
      const { unmount } = montar(salvo);
      expect(abas()).toEqual(INICIO);
      unmount();
    }
  });

  test("um arranjo da 0.6.0 com o bloco Aparência abre com Configurações no lugar dele, do mesmo tamanho", () => {
    const api = dock(arranjoInicial());
    api.layout(1000, 800);
    abrir(api, "terminal", { terminal: "aparencia", nome: "aparencia", created_ms: 1 });
    abrir(api, "configuracoes");
    alargar(api, api.getPanel("configuracoes")!, 1);
    // Como a 0.6.0 o escrevia.
    const salvo = JSON.parse(JSON.stringify(api.toJSON()).replaceAll('"configuracoes"', '"aparencia"').replaceAll('"Configurações"', '"Aparência"'));
    const { unmount } = montar(salvo);
    expect(abas()).toEqual([...INICIO, "Terminal: aparencia", "Configurações"]);
    expect(screen.getByRole("tabpanel", { name: "Configurações" })).toBeTruthy();
    // Tudo o mais fica: os tamanhos e o terminal de quem se chama "aparencia" por acaso.
    expect(semAparencia(salvo)).toEqual(JSON.parse(JSON.stringify(api.toJSON())));
    unmount();
  });

  test("Voltar ao arranjo inicial deixa só Central, Times e Mapa", () => {
    montar();
    TRES.forEach(fechar);
    expect(abas()).toEqual([]);
    escolher("Voltar ao arranjo inicial");
    expect(abas()).toEqual(INICIO);
  });

  test("o menu reabre um bloco fechado e só mostra um que está aberto", () => {
    montar();
    fechar("Limites");
    escolher("Limites");
    escolher("Limites");
    expect(abas()).toEqual(TRES);
  });

  test("Desfazer devolve o arranjo de antes, com os relatórios e terminais", async () => {
    const de = dock();
    abrir(de, "relatorio", { caminho: "C:/loja/qa.md", titulo: "QA da vitrine", time: "loja (CTO)" });
    abrir(de, "terminal", alvo);
    de.removePanel(de.getPanel("limites")!);
    const { aoMudar } = montar(de.toJSON());
    const antes = abas();
    expect(antes).toEqual(["Esperando você", "Times", "QA da vitrine", "Terminal: cto-loja"]);
    escolher("Voltar ao arranjo inicial");
    expect(abas()).toEqual(INICIO);
    expect(screen.getByText(/^Arranjo inicial aplicado\./).closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");
    fireEvent.click(screen.getByRole("button", { name: "Desfazer: arranjo inicial" }));
    expect(abas()).toEqual(antes);
    expect(screen.queryByText(/^Arranjo inicial aplicado/)).toBeNull();
    // O botão sumiu com o aviso.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Blocos" }));
    await waitFor(() => expect(Object.keys((aoMudar.mock.lastCall![0] as { panels: object }).panels)).toHaveLength(4));
  });

  test("voltar ao inicial duas vezes: Desfazer devolve o de antes da primeira", () => {
    montar();
    fechar("Limites");
    const antes = abas();
    escolher("Voltar ao arranjo inicial");
    fechar("Times");
    escolher("Voltar ao arranjo inicial");
    expect(abas()).toEqual(INICIO);
    fireEvent.click(screen.getByRole("button", { name: "Desfazer: arranjo inicial" }));
    expect(abas()).toEqual(antes);
    // Desfeito, o próximo guarda o de agora.
    fechar("Times");
    escolher("Voltar ao arranjo inicial");
    fireEvent.click(screen.getByRole("button", { name: "Desfazer: arranjo inicial" }));
    expect(abas()).toEqual(["Esperando você"]);
  });

  test("Backspace na aba não fecha o bloco: a pessoa abre o terminal e começa a digitar. Delete fecha", () => {
    const de = dock();
    abrir(de, "terminal", alvo);
    montar(de.toJSON());
    for (const nome of ["Terminal: cto-loja", "Limites"]) {
      const aba = screen.getByRole("tab", { name: nome });
      aba.focus();
      fireEvent.keyDown(aba, { key: "Backspace" });
      expect(abas()).toContain(nome);
      expect(document.activeElement).toBe(aba);
      fireEvent.keyDown(aba, { key: "Delete" });
      expect(abas()).not.toContain(nome);
    }
  });

  test("abrir outro bloco depois do arranjo inicial tira o Desfazer, que o perderia", () => {
    montar();
    escolher("Voltar ao arranjo inicial");
    escolher("Configurações");
    expect(screen.queryByText(/^Arranjo inicial aplicado/)).toBeNull();
  });

  test("abrir um bloco leva o foco para ele; em Configurações, para o primeiro ajuste", () => {
    montar();
    escolher("Times");
    expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "Times" }));
    fechar("Limites");
    escolher("Limites");
    expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "Limites" }));
    escolher("Configurações");
    expect(document.activeElement).toBe(screen.getAllByRole("radio")[0]);
    screen.getByRole("button", { name: "Blocos" }).focus();
    escolher("Configurações");
    expect(document.activeElement).toBe(screen.getAllByRole("radio")[0]);
  });

  test("o botão do menu tem nome e aponta para o menu", () => {
    montar();
    const botao = screen.getByRole("button", { name: "Blocos" });
    expect(document.getElementById(botao.getAttribute("popovertarget")!)?.textContent).toContain("Times");
  });
});

describe("Times com quem espera", () => {
  const front = terminal({ address: "t2", name: "login-front-claude", status: "blocked", status_ms: 9000, turn: 3, status_msg: "answer: Posso publicar? (Sim · Não)" });
  const esperando = { ...tudoLido, terminais: [front] };
  const pedidos = (bloco: RegExp | string) => screen.getByRole("tabpanel", { name: bloco }).querySelectorAll("[data-pedido]").length;

  test("o de quem não é de nenhum time vem antes dos times, e o aviso de um clique recusado fica ao lado do bloco", async () => {
    await act(async () => { montar(null, esperando); });
    await act(async () => escolher("Times"));
    const times = document.querySelector(".bloco.times")!;
    expect([...times.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Outros agentes", expect.any(String)]);
    expect(times.nextElementSibling?.classList).toContain("recusa");
  });

  test("com o bloco separado aberto, o pedido fica nos dois, e uma resposta trava os dois", async () => {
    await act(async () => { montar(tresBlocos(), { ...esperando, tarefas: { runs: [], lido_em: 1 } }); });
    expect([pedidos("Times"), pedidos(/esperando você/)]).toEqual([1, 1]);
    const sim = () => screen.getAllByRole("button", { name: /^Sim/ });
    await act(async () => { fireEvent.click(sim()[0]); });
    expect(sim().map((b) => b.getAttribute("aria-disabled"))).toEqual(["true", "true"]);
  });

  test("o detalhe volta rolado até onde estava, separado da lista", async () => {
    await act(async () => { montar(null, esperando); });
    await act(async () => escolher("Times"));
    const [lista, corpo] = [".lista", ".corpo"].map((c) => document.querySelector(c)!);
    for (const [area, ate] of [[lista, 100], [corpo, 700]] as const) {
      area.scrollTop = ate;
      fireEvent.scroll(area);
    }
    await act(async () => escolher("Mapa"));
    lista.scrollTop = corpo.scrollTop = 0;
    await act(async () => escolher("Times"));
    expect([lista.scrollTop, corpo.scrollTop]).toEqual([100, 700]);
  });
});

describe("a barra de status", () => {
  const barra = () => document.querySelector("footer")!.textContent;

  test("diz a ligação e quantos agentes trabalham", async () => {
    let tela!: ReturnType<typeof montar>;
    const trabalha = (address: string) => terminal({ address, name: `login-${address}-claude`, status: "working" });
    await act(async () => { tela = montar(null, { ...tudoLido, conexao: null, terminais: null }); });
    expect(barra()).toBe("Conectando…");
    await tela.emitir("conexao", conectado);
    await tela.emitir("terminais", [trabalha("t1"), { ...trabalha("t2"), state: "finished" }, { ...trabalha("t3"), status: "idle" }]);
    expect(barra()).toBe("Ligado ao Herdr1 agente trabalhando");
    await tela.emitir("terminais", [trabalha("t1"), trabalha("t2")]);
    expect(barra()).toBe("Ligado ao Herdr2 agentes trabalhando");
    await tela.emitir("terminais", []);
    expect(barra()).toBe("Ligado ao HerdrNenhum agente trabalhando");
    await tela.emitir("conexao", { ok: false, erro: "caiu" });
    expect(barra()).toBe("Sem conexão com o Herdr");
  });
});

function dock(salvo = tresBlocos()) {
  const api = createDockview(document.createElement("div"), {
    createComponent: () => ({ element: document.createElement("div"), init: () => {} }),
  });
  api.fromJSON(salvo);
  return api;
}

describe("mover e redimensionar pelo teclado", () => {
  const colunas = (api: ReturnType<typeof dock>) => api.toJSON().grid.root.data as { type: string; data: { views?: string[] } }[];
  const passo = (nome: string, bloco: string) => screen.getByRole("button", { name: `${nome}: ${bloco}`, hidden: true });

  test("cada bloco vai para uma ponta da janela, sem se perder", () => {
    const api = dock();
    api.layout(1300, 800);
    abrir(api, "terminal", alvo);
    abrir(api, "relatorio", { caminho: "C:/loja/qa.md", titulo: "QA", time: "loja" });
    const qa = api.getPanel("relatorio:C:/loja/qa.md")!;
    expect(mover(api, qa, "left")).toBe("QA: foi para a ponta esquerda.");
    expect(colunas(api)[0].data.views).toEqual([qa.id]);
    expect(mover(api, qa, "left")).toBe("QA: já está na ponta esquerda.");
    expect(mover(api, api.getPanel("esperando")!, "right")).toBe("Esperando você: foi para a ponta direita.");
    expect(colunas(api)[colunas(api).length - 1].data.views).toEqual(["esperando"]);
    expect(api.totalPanels).toBe(5);
  });

  test("mais largo e mais estreito dizem a largura nova, e onde não dá", () => {
    const api = dock();
    api.layout(1000, 800);
    const times = api.getPanel("times")!, antes = times.group.width;
    expect(alargar(api, times, 1)).toBe(`Times: ${Math.round((antes + 80) / 10)}% da largura.`);
    expect(times.group.width).toBe(antes + 80);
    expect(alargar(api, times, -1)).toBe(`Times: ${Math.round(antes / 10)}% da largura.`);
    for (let i = 0; i < 20; i++) alargar(api, times, 1);
    expect(alargar(api, times, 1)).toBe("Times: não dá para ficar mais largo.");
    for (let i = 0; i < 20; i++) alargar(api, times, -1);
    expect(alargar(api, times, -1)).toBe("Times: não dá para ficar mais estreito.");
  });

  test("no menu, o foco fica no botão usado, o resultado é anunciado e o arranjo é guardado", async () => {
    const { aoMudar } = montar();
    const botao = passo("Mover para a esquerda", "Times");
    // O jsdom não abre um `popover`, e o que está escondido nele não recebe o foco.
    document.getElementById("menu-blocos")!.removeAttribute("popover");
    botao.focus();
    expect(document.activeElement).toBe(botao);
    aoMudar.mockClear();
    const ordem = () => screen.getAllByRole("button", { name: /^Mais largo: / }).map((b) => b.getAttribute("aria-label"));
    const antes = ordem();
    fireEvent.click(botao);
    // A lista não troca de ordem debaixo de quem a usa.
    expect(ordem()).toEqual(antes);
    expect(document.activeElement).toBe(botao);
    expect(botao.isConnected).toBe(true);
    fireEvent.click(passo("Mover para a direita", "Esperando você"));
    expect(ordem()).toEqual(antes);
    fireEvent.click(passo("Mover para a direita", "Times"));
    expect(ordem()).toEqual(antes);
    fireEvent.click(botao);
    expect(screen.getByText("Times: foi para a ponta esquerda.").getAttribute("aria-live")).toBe("polite");
    await waitFor(() => expect(aoMudar).toHaveBeenCalled());
  });

  test("ao abrir o menu, a lista é a dos blocos abertos agora", () => {
    montar();
    fechar("Limites");
    escolher("Configurações");
    fireEvent(document.getElementById("menu-blocos")!, new Event("beforetoggle"));
    expect(screen.queryByRole("button", { name: "Mais largo: Limites", hidden: true })).toBeNull();
    expect(passo("Mais largo", "Configurações")).toBeTruthy();
  });
});

describe("abrir", () => {
  test("um relatório por caminho e um terminal por agente", () => {
    const api = dock();
    abrir(api, "relatorio", { caminho: "C:/loja/qa.md", titulo: "QA da vitrine", time: "loja (CTO)" });
    abrir(api, "relatorio", { caminho: "C:/loja/front.md", titulo: "Front da vitrine", time: "loja (CTO)" });
    abrir(api, "terminal", alvo);
    expect(api.totalPanels).toBe(6);
    abrir(api, "relatorio", { caminho: "C:/loja/qa.md", titulo: "QA da vitrine", time: "loja (CTO)" });
    expect(api.totalPanels).toBe(6);
    expect(api.activePanel?.title).toBe("QA da vitrine");
    expect(api.activePanel?.params).toEqual({ caminho: "C:/loja/qa.md", titulo: "QA da vitrine", time: "loja (CTO)" });
    abrir(api, "terminal", alvo);
    // O endereço é só a chave.
    expect(api.activePanel?.title).toBe("Terminal: cto-loja");
    expect(api.activePanel?.params).toEqual(alvo);
    expect(api.totalPanels).toBe(6);
    // O core reiniciou e o endereço agora é de outro: o bloco velho não serve para ele.
    abrir(api, "terminal", { ...alvo, created_ms: 2 });
    expect(api.totalPanels).toBe(7);
  });

  const colunasDe = (api: ReturnType<typeof dock>) => (api.toJSON().grid.root.data as { data: { activeView: string } }[]).map((f) => f.data.activeView);
  const lugar = (api: ReturnType<typeof dock>, id: string) => api.getPanel(id)!.group;

  test("no arranjo inicial, os outros abrem numa coluna ao lado da Central, com 35% da largura, e dividem a mesma", () => {
    const api = dock(arranjoInicial());
    api.layout(1000, 800);
    abrir(api, "terminal", alvo);
    abrir(api, "configuracoes");
    expect(colunasDe(api)).toEqual(["central", "configuracoes"]);
    expect(lugar(api, "configuracoes").width).toBe(350);
    // A largura que a pessoa deixou fica.
    alargar(api, api.getPanel("configuracoes")!, 1);
    abrir(api, "relatorio", { caminho: "C:/loja/qa.md", titulo: "QA", time: "loja" });
    expect(lugar(api, "configuracoes").width).toBe(430);
  });

  test("Configurações abre com 60% da largura, para caber a lista das seções ao lado", () => {
    const api = dock(arranjoInicial());
    api.layout(1000, 800);
    abrir(api, "configuracoes");
    expect(lugar(api, "configuracoes").width).toBe(600);
  });

  test("no arranjo inicial, Esperando você e Limites abrem à esquerda da Central", () => {
    const api = dock(arranjoInicial());
    api.layout(1000, 800);
    abrir(api, "limites");
    expect(colunasDe(api)).toEqual(["limites", "central"]);
    expect(lugar(api, "limites").width).toBe(350);
    abrir(api, "esperando");
    expect(JSON.stringify(api.toJSON().grid.root).match(/"activeView":"[^"]+/g)!.map((v) => v.split('"')[3])).toEqual(["esperando", "limites", "central"]);
  });

  test("num arranjo de antes, as medidas são as guardadas", () => {
    const api = dock();
    api.layout(1300, 800);
    expect([lugar(api, "esperando").width, lugar(api, "limites").width, lugar(api, "times").width]).toEqual([500, 500, 800]);
    expect(lugar(api, "times").height).toBe(800);
    expect(lugar(api, "esperando").height + lugar(api, "limites").height).toBe(800);
  });

  test("um bloco reaberto volta para o lado dele, também com um terminal aberto", () => {
    const api = dock();
    abrir(api, "terminal", alvo);
    const ordem = () => api.groups.length && JSON.stringify(api.toJSON().grid.root).match(/"activeView":"[^":]+/g)!.map((v) => v.split('"')[3]);
    const antes = ordem();
    expect(antes).toEqual(["esperando", "limites", "times", "terminal"]);
    for (const tipo of ["esperando", "limites", "times"] as const) {
      api.removePanel(api.getPanel(tipo)!);
      abrir(api, tipo);
      expect(ordem()).toEqual(antes);
    }
  });

  test("num arranjo de antes, a Central só entra quando a pessoa a abre: uma aba ao lado de Times, e vice-versa", () => {
    const api = dock();
    api.layout(1300, 800);
    expect(api.getPanel("central")).toBeUndefined();
    const juntos = () => api.getPanel("central")!.group.panels.map((p) => p.id);
    abrir(api, "central");
    expect([juntos(), api.activePanel?.id, lugar(api, "central").width]).toEqual([["times", "central"], "central", 800]);
    api.removePanel(api.getPanel("times")!);
    abrir(api, "times");
    expect([juntos(), lugar(api, "times").width]).toEqual([["central", "times"], 800]);
    // Sem nenhum dos dois, o lugar de Times.
    for (const id of ["central", "times"]) api.removePanel(api.getPanel(id)!);
    abrir(api, "terminal", alvo);
    abrir(api, "central");
    expect(colunasDe(api).slice(-2)).toEqual(["central", `terminal:t1:1`]);
  });

  test("o Mapa só entra num arranjo de antes quando a pessoa o abre, na área de Central e Times", () => {
    const api = dock();
    api.layout(1300, 800);
    expect(api.getPanel("mapa")).toBeUndefined();
    const juntos = () => api.getPanel("mapa")!.group.panels.map((p) => p.id);
    abrir(api, "mapa");
    expect([juntos(), api.activePanel?.id, lugar(api, "mapa").width]).toEqual([["times", "mapa"], "mapa", 800]);
    // E segura o lugar para os outros dois.
    api.removePanel(api.getPanel("times")!);
    abrir(api, "central");
    abrir(api, "times");
    expect([juntos(), lugar(api, "times").width]).toEqual([["mapa", "central", "times"], 800]);
    // Sem nenhum dos dois, o lugar deles.
    for (const id of ["central", "times", "mapa"]) api.removePanel(api.getPanel(id)!);
    abrir(api, "terminal", alvo);
    abrir(api, "mapa");
    expect(colunasDe(api).slice(-2)).toEqual(["mapa", "terminal:t1:1"]);
  });

  test("num arranjo antigo, empilhado, Esperando você volta acima de Times", () => {
    const api = dock();
    const { grid, panels } = tresBlocos();
    const folha = (id: string) => ({ type: "leaf" as const, size: 260, data: { id, views: [id], activeView: id } });
    api.fromJSON({ panels, grid: { ...grid, orientation: Orientation.VERTICAL, root: { type: "branch", size: 1300, data: ["esperando", "times", "limites"].map(folha) } } });
    api.removePanel(api.getPanel("esperando")!);
    abrir(api, "esperando");
    expect(colunasDe(api)).toEqual(["esperando", "times", "limites"]);
  });

  test("relatório e terminal abrem ao lado, sem cobrir a lista", () => {
    const api = dock();
    abrir(api, "terminal", alvo);
    abrir(api, "relatorio", { caminho: "C:/loja/qa.md", titulo: "QA", time: "loja" });
    expect(api.groups.map((g) => g.panels.length)).toEqual([1, 1, 1, 2]);
  });
});
