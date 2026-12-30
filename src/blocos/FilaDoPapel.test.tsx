import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { conferidos, papeisDoTime, papeisLidos, terminal, usoDe } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Conferidos, PapeisDoTime, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

const AGORA = new Date(2026, 11, 22, 10).getTime();
const VOLTA = new Date(2026, 11, 25, 11, 17).getTime() / 1000;
const LOJA = "C:/projetos/loja", PADARIA = "C:/projetos/padaria";
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  // O jsdom não rola.
  Element.prototype.scrollIntoView = () => {};
});

const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working", ...t });
const daPadaria = cto({ address: "t2", name: "cto-padaria", cwd: PADARIA });
const FRONT = ["codex-dev", "antigravity-dev", "deepseek-dev", "claude-dev"], UIUX = ["codex-dev", "deepseek-dev"];
const COM_CLAUDE = ["codex-dev", "claude-dev", "antigravity-dev", "deepseek-dev"];
const modelo = (name: string, label: string, removed = false) => ({ name, template: `${name}-dev`, label, removed });
const MODELOS = [modelo("codex", "Codex"), modelo("claude", "Claude"), modelo("antigravity", "Antigravity"), modelo("deepseek", "DeepSeek"), modelo("qwen", "Qwen3 Coder"), modelo("velho", "Velho", true)];
const REMOVIDO = { existe: false, login: null };
const uso = (codex = 100) => [usoDe("codex", "Codex", codex, VOLTA), usoDe("claude", "Claude", 20), usoDe("antigravity", "Antigravity", 10), usoDe("deepseek", "DeepSeek"), usoDe("qwen", "Qwen3 Coder")];

interface Inicio {
  filas?: Record<string, string[] | null>;
  /** Os papéis que são do próprio projeto. */
  proprios?: string[];
  terminais?: Terminal[];
  usos?: unknown;
  confere?: Partial<Conferidos>;
  respostas?: Record<string, unknown>;
}
/** Com os arquivos dos papéis de mentira: `filas` é o que está neles, e muda como no núcleo. */
async function montar({ filas: iniciais = {}, proprios = [], terminais = [cto()], usos = uso(), confere = {}, respostas = {} }: Inicio = {}) {
  const filas: Record<string, string[] | null> = { po: null, front: FRONT, uiux: UIUX, qa: ["claude-dev"], ...iniciais };
  const doTime = (pasta: string): PapeisDoTime => {
    const etapas: Record<string, string[]> = { Produto: ["po"], Design: ["uiux", "arte"], Construção: ["front"], Revisão: ["qa"] };
    const t = papeisDoTime(Object.fromEntries(Object.entries(etapas).map(([fase, roles]) => [fase, roles.filter((r) => r in filas)])), { pasta });
    return { ...t, papeis: t.papeis.map((p) => ({ ...p, fila: filas[p.role], comum: !proprios.includes(p.role) })) };
  };
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, terminais, limites: { ...semLimites, uso: usos } },
    papeis_dos_times: ({ times }: { times: { pasta: string }[] }) => papeisLidos(times.map((t) => doTime(t.pasta))),
    modelos: MODELOS,
    conferir_modelos: ({ templates }: { templates: string[] }) => conferidos(templates, confere),
    mudar_fila: ({ papel, de, para }: { papel: string; de: string[] | null; para: string[] | null }) => {
      if (JSON.stringify(filas[papel]) !== JSON.stringify(de)) return false;
      filas[papel] = para;
      return true;
    },
    ...respostas,
  });
  await act(async () => {
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>);
  });
  await act(async () => { fireEvent.click(within(screen.getByRole("navigation", { name: "Menu" })).getByRole("button", { name: "Mapa" })); });
  return { ...nucleo, filas, gravadas: () => nucleo.de("mudar_fila"), limites: (usos: unknown) => nucleo.emitir("limites", { ...semLimites, uso: usos }) };
}

const painel = () => screen.getByRole("tabpanel", { name: "Mapa" });
const doPapel = (nome = "Front", time = "loja (CTO)") => within(painel()).getByRole("button", { name: new RegExp(`^Modelos de ${nome}, ${time.replace(/[()]/g, "\\$&")}: `) });
const clicar = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const abrir = async (nome?: string, time?: string) => {
  const botao = doPapel(nome, time);
  botao.focus();
  await clicar(botao);
};
const secao = (nome = "Front") => within(painel()).getByRole("region", { name: `Modelos de ${nome}` });
const fechada = (nome = "Front") => expect(within(painel()).queryByRole("region", { name: `Modelos de ${nome}` })).toBeNull();
const fila = (nome?: string) => within(secao(nome));
const listas = (nome?: string) => fila(nome).getAllByRole("list").map((l) => [...l.children].map((li) => [...li.querySelectorAll("span:not(.botoes), button")].map((x) => x.textContent).filter(Boolean).join(" ")));
const linha = (modelo: string, nome?: string) => fila(nome).getAllByRole("listitem").find((li) => li.textContent!.includes(modelo))!;
const botao = (nome: string | RegExp, doModelo: string) => within(linha(doModelo)).getByRole("button", { name: nome });
const usar = (doModelo: string, primeiro = "Codex") => botao(`Usar no lugar do ${primeiro}: ${doModelo}`, doModelo);
const apertar = async (el: HTMLElement) => { el.focus(); await clicar(el); };
/** Um clique do mouse; `clicar` é o do teclado, que segue o foco. */
const apontar = (el: HTMLElement, detail = 1) => act(async () => {
  const clique = createEvent.click(el, { detail });
  // No jsdom a hora de um evento conta de outra origem; no WebView2, da mesma de `performance.now()`.
  Object.defineProperty(clique, "timeStamp", { value: performance.now() });
  fireEvent(el, clique);
});
const passar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const recusa = () => within(painel()).queryByText("Espere um instante e clique de novo.");
const resultado = (nome?: string) => fila(nome).getByRole("status").textContent;
const soltos = (nome?: string) => fila(nome).queryAllByRole("button").filter((b) => !b.closest("li")).map((b) => b.textContent);

describe("a fila aberta", () => {
  test("cada modelo com a posição, a situação e o que dá para fazer; os outros; e o alcance", async () => {
    await montar();
    await abrir();
    expect(listas()).toEqual([[
      "1º Codex sem cota, volta sex 25/12 às 11:17 Descer Tirar",
      "2º Antigravity assume agora Subir Descer Tirar",
      "3º DeepSeek Usar no lugar do Codex Subir Descer Tirar",
      "4º Claude Usar no lugar do Codex Subir Tirar",
    ], ["Qwen3 Coder Usar no lugar do Codex Acrescentar"]]);
    expect(fila().getByRole("heading", { name: "Outros modelos" })).toBeTruthy();
    expect(fila().getByText("Vale para todos os times, a partir da próxima tarefa.")).toBeTruthy();
    expect(fila().getByText("Quem já está trabalhando ou esperando segue como está.")).toBeTruthy();
    expect(resultado()).toBe("");
    expect(secao().closest("section.time")).toBe(within(painel()).getByRole("region", { name: "loja (CTO)" }));
  });

  test("o alcance vem logo abaixo do título, antes de qualquer botão que grava", async () => {
    await montar();
    await abrir();
    expect([...secao().children].slice(0, 2).map((e) => e.textContent)).toEqual(["Modelos de FrontFechar", "Vale para todos os times, a partir da próxima tarefa."]);
    expect(secao().lastElementChild!.textContent).toBe("Quem já está trabalhando ou esperando segue como está.");
  });

  test("num papel do projeto, o alcance é só ele", async () => {
    await montar({ proprios: ["front"] });
    await abrir();
    expect(fila().getByText("Vale só para este projeto, a partir da próxima tarefa.")).toBeTruthy();
    expect(fila().queryByText(/todos os times/)).toBeNull();
  });

  test("com o 1º livre, só dá para mudar a ordem, tirar e acrescentar", async () => {
    await montar({ usos: uso(10) });
    await abrir();
    expect(listas()).toEqual([["1º Codex Descer Tirar", "2º Antigravity Subir Descer Tirar", "3º DeepSeek Subir Descer Tirar", "4º Claude Subir Tirar"], ["Qwen3 Coder Acrescentar"]]);
  });

  test("abrir confere os modelos e pede os limites de novo", async () => {
    const { de } = await montar();
    expect(de("tentar_de_novo")).toEqual([]);
    const antes = de("conferir_modelos").length;
    await abrir();
    expect(de("tentar_de_novo")).toEqual([{ qual: "limites" }]);
    expect(de("conferir_modelos").slice(antes)[0].templates).toContain("qwen-dev");
  });

  test("um papel sem fila mostra a ordem padrão, e a primeira mudança grava a dele", async () => {
    const { gravadas } = await montar();
    await abrir("PO");
    expect(fila("PO").getByText("Ainda usa a ordem padrão")).toBeTruthy();
    expect(listas("PO")[0]).toEqual(["1º DeepSeek Descer Tirar", "2º Claude Subir Descer Tirar", "3º Antigravity Subir Tirar"]);
    await apertar(within(linha("Claude", "PO")).getByRole("button", { name: "Subir: Claude" }));
    expect(gravadas()).toEqual([{ pasta: LOJA, papel: "po", comum: true, de: null, para: ["claude-dev", "deepseek-dev", "antigravity-dev"] }]);
    expect(fila("PO").queryByText("Ainda usa a ordem padrão")).toBeNull();
    await clicar(fila("PO").getByRole("button", { name: /^Desfazer/ }));
    expect(gravadas()[1]).toMatchObject({ de: ["claude-dev", "deepseek-dev", "antigravity-dev"], para: null });
    expect(fila("PO").getByText("Ainda usa a ordem padrão")).toBeTruthy();
  });

  test("a primeira fila de um papel não leva o modelo removido", async () => {
    const { gravadas } = await montar({ confere: { modelos: { "deepseek-dev": { existe: false, login: null } } } });
    await abrir("PO");
    await apertar(within(linha("Antigravity", "PO")).getByRole("button", { name: /^Usar no lugar do DeepSeek/ }));
    expect(gravadas()[0]).toMatchObject({ de: null, para: ["antigravity-dev", "claude-dev"] });
    expect(resultado("PO")).toBe("Antigravity assume no lugar do DeepSeek.");
  });

  test("uma fila com repetidos à mão: cada um aparece uma vez, e o que vai é a lida e a sem repetir", async () => {
    const { gravadas } = await montar({ filas: { front: ["codex-dev", "deepseek-dev", "codex-dev", "claude-dev"] } });
    await abrir();
    expect(listas()[0]).toHaveLength(3);
    await apertar(usar("Claude"));
    expect(gravadas()[0]).toMatchObject({ de: ["codex-dev", "deepseek-dev", "codex-dev", "claude-dev"], para: ["codex-dev", "claude-dev", "deepseek-dev"] });
    await clicar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect(gravadas()[1]).toMatchObject({ para: ["codex-dev", "deepseek-dev", "claude-dev"] });
  });
});

describe("depois do clique", () => {
  test("Usar no lugar grava, diz quem assume, e o foco fica na linha dele", async () => {
    const { gravadas } = await montar();
    await abrir();
    await apertar(usar("Claude"));
    expect(gravadas()).toEqual([{ pasta: LOJA, papel: "front", comum: true, de: FRONT, para: COM_CLAUDE }]);
    expect(listas()[0]).toEqual(["1º Codex sem cota, volta sex 25/12 às 11:17 Descer Tirar", "2º Claude assume agora Subir Descer Tirar", "3º Antigravity Usar no lugar do Codex Subir Descer Tirar", "4º DeepSeek Usar no lugar do Codex Subir Tirar"]);
    expect(resultado()).toBe("Claude assume no lugar do Codex. O Codex volta sozinho.");
    expect(document.activeElement).toBe(linha("Claude"));
  });

  test("um dos Outros modelos entra em 2º, ou no fim", async () => {
    const { gravadas } = await montar();
    await abrir();
    await apertar(botao("Acrescentar: Qwen3 Coder", "Qwen3 Coder"));
    expect(gravadas()[0].para).toEqual([...FRONT, "qwen-dev"]);
    expect(resultado()).toBe("Qwen3 Coder entrou no fim da fila.");
    expect(document.activeElement).toBe(linha("Qwen3 Coder"));
    expect(fila().queryByRole("heading", { name: "Outros modelos" })).toBeNull();
    await apertar(usar("Qwen3 Coder"));
    expect(gravadas()[1].para).toEqual(["codex-dev", "qwen-dev", "antigravity-dev", "deepseek-dev", "claude-dev"]);
    expect(resultado()).toBe("Qwen3 Coder assume no lugar do Codex. O Codex volta sozinho.");
  });

  test("Subir troca com o de cima, e o foco segue no botão até ele ser o 1º", async () => {
    const { gravadas } = await montar();
    await abrir();
    await apertar(botao("Subir: DeepSeek", "DeepSeek"));
    expect(gravadas()[0].para).toEqual(["codex-dev", "deepseek-dev", "antigravity-dev", "claude-dev"]);
    expect(resultado()).toBe("DeepSeek subiu para 2º.");
    expect(document.activeElement).toBe(botao("Subir: DeepSeek", "DeepSeek"));
    await clicar(document.activeElement as HTMLElement);
    expect(resultado()).toBe("DeepSeek subiu para 1º.");
    expect(document.activeElement).toBe(linha("DeepSeek"));
  });

  test("Descer troca com o de baixo, e o foco segue no botão até ele ser o último", async () => {
    const { gravadas, filas } = await montar({ filas: { front: ["claude-dev", "codex-dev", "deepseek-dev"] } });
    await abrir();
    await apertar(botao("Descer: Claude", "Claude"));
    expect(gravadas()[0]).toMatchObject({ de: ["claude-dev", "codex-dev", "deepseek-dev"], para: ["codex-dev", "claude-dev", "deepseek-dev"] });
    expect(resultado()).toBe("Claude desceu para 2º.");
    expect(document.activeElement).toBe(botao("Descer: Claude", "Claude"));
    await clicar(document.activeElement as HTMLElement);
    expect(resultado()).toBe("Claude desceu para 3º.");
    expect(document.activeElement).toBe(linha("Claude"));
    await clicar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect(filas.front).toEqual(["codex-dev", "claude-dev", "deepseek-dev"]);
  });

  test("Tirar leva o modelo, com o foco, para Outros modelos; some com um só; e Desfazer volta a fila inteira", async () => {
    const { gravadas, filas } = await montar({ filas: { front: ["claude-dev", "codex-dev"] } });
    await abrir();
    await apertar(botao("Tirar: Claude", "Claude"));
    expect(gravadas()).toEqual([{ pasta: LOJA, papel: "front", comum: true, de: ["claude-dev", "codex-dev"], para: ["codex-dev"] }]);
    expect(resultado()).toBe("Claude saiu da fila.");
    expect(listas()[0]).toEqual(["1º Codex sem cota, volta sex 25/12 às 11:17"]);
    expect(linha("Claude").closest("ul")).toBeTruthy();
    expect(document.activeElement).toBe(linha("Claude"));
    await clicar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect(filas.front).toEqual(["claude-dev", "codex-dev"]);
  });

  test("tirar da fila do papel um que já foi removido do Herdr: sem Desfazer, com o porquê, e o foco vai ao vizinho", async () => {
    const { gravadas } = await montar({ filas: { front: ["codex-dev", "velho-dev", "claude-dev"] }, confere: { modelos: { "velho-dev": REMOVIDO } } });
    await abrir();
    // Uma mudança antes: o Desfazer dela também sai.
    await apertar(botao("Descer: Codex", "Codex"));
    expect(soltos()).toContain("Desfazer");
    await apertar(botao("Tirar: Velho", "Velho"));
    expect(gravadas()[1]).toMatchObject({ para: ["codex-dev", "claude-dev"] });
    expect(resultado()).toBe("Velho saiu da fila. Ele não existe mais no Herdr, e por isso não dá para desfazer.");
    expect(fila().queryByRole("button", { name: /^Desfazer/ })).toBeNull();
    expect(fila().queryByText("removido")).toBeNull();
    expect(document.activeElement).toBe(linha("Codex"));
    // A mudança seguinte volta a ter.
    await apertar(botao("Tirar: Claude", "Claude"));
    expect(resultado()).toBe("Claude saiu da fila.");
    expect(fila().getByRole("button", { name: /^Desfazer/ })).toBeTruthy();
  });

  test("Tirar um removido com a fila já mudada em outro lugar não diz que ele saiu", async () => {
    const { filas } = await montar({ filas: { front: ["codex-dev", "velho-dev"] }, confere: { modelos: { "velho-dev": REMOVIDO } } });
    await abrir();
    filas.front = ["claude-dev", "velho-dev"];
    await apertar(botao("Tirar: Velho", "Velho"));
    expect(resultado()).toBe("A fila de Front mudou enquanto isso. Esta é a de agora.");
    expect(filas.front).toEqual(["claude-dev", "velho-dev"]);
  });

  test("num papel sem fila, Tirar um removido tem Desfazer, que volta a não ter fila", async () => {
    const { filas } = await montar({ confere: { modelos: { "deepseek-dev": REMOVIDO } } });
    await abrir("PO");
    await apertar(within(linha("DeepSeek", "PO")).getByRole("button", { name: "Tirar: DeepSeek" }));
    expect(filas.po).toEqual(["claude-dev", "antigravity-dev"]);
    expect(resultado("PO")).toBe("DeepSeek saiu da fila.");
    await clicar(fila("PO").getByRole("button", { name: /^Desfazer/ }));
    expect(filas.po).toBeNull();
  });

  test("num papel sem fila, Tirar grava a ordem padrão sem ele, e Desfazer volta a não ter fila", async () => {
    const { gravadas, filas } = await montar();
    await abrir("PO");
    await apertar(within(linha("Claude", "PO")).getByRole("button", { name: "Tirar: Claude" }));
    expect(gravadas()[0]).toMatchObject({ de: null, para: ["deepseek-dev", "antigravity-dev"] });
    await clicar(fila("PO").getByRole("button", { name: /^Desfazer/ }));
    expect(gravadas()[1]).toMatchObject({ de: ["deepseek-dev", "antigravity-dev"], para: null });
    expect(filas.po).toBeNull();
  });

  test.each([
    ["DeepSeek", ["1º DeepSeek removido Tirar", "2º Claude assume agora Descer Tirar", "3º Antigravity Usar no lugar do DeepSeek Subir Tirar"]],
    ["Claude", ["1º DeepSeek Tirar", "2º Claude removido Tirar", "3º Antigravity Tirar"]],
    ["Antigravity", ["1º DeepSeek Descer Tirar", "2º Claude Subir Tirar", "3º Antigravity removido Tirar"]],
  ])("num papel sem fila, com %s removido, Subir e Descer só aparecem se mudam a ordem de quem fica", async (nome, linhas) => {
    await montar({ confere: { modelos: { [`${nome.toLowerCase()}-dev`]: REMOVIDO } } });
    await abrir("PO");
    expect(listas("PO")[0]).toEqual(linhas);
  });

  test("num papel sem fila, a frase conta o lugar sem os removidos", async () => {
    const { gravadas } = await montar({ confere: { modelos: { "deepseek-dev": REMOVIDO } } });
    await abrir("PO");
    await apertar(within(linha("Antigravity", "PO")).getByRole("button", { name: "Subir: Antigravity" }));
    expect(gravadas()[0].para).toEqual(["antigravity-dev", "claude-dev"]);
    expect(resultado("PO")).toBe("Antigravity subiu para 1º.");
  });

  test("na fila do papel, um removido sobe e desce como os outros", async () => {
    const { gravadas } = await montar({ filas: { front: ["codex-dev", "velho-dev", "claude-dev"] }, confere: { modelos: { "velho-dev": REMOVIDO } } });
    await abrir();
    await apertar(botao("Descer: Velho", "Velho"));
    expect(gravadas()[0].para).toEqual(["codex-dev", "claude-dev", "velho-dev"]);
    expect(resultado()).toBe("Velho desceu para 3º.");
  });

  test("num papel sem fila com um só que o Herdr abriria, esse não se tira", async () => {
    await montar({ confere: { modelos: { "deepseek-dev": REMOVIDO, "antigravity-dev": REMOVIDO } } });
    await abrir("PO");
    expect(within(linha("Claude", "PO")).queryByRole("button", { name: /^Tirar/ })).toBeNull();
    expect(within(linha("DeepSeek", "PO")).getByRole("button", { name: /^Tirar/ })).toBeTruthy();
  });

  test("Tirar de novo com a gravação em curso não tira o seguinte", async () => {
    let gravou!: (x: boolean) => void;
    const { gravadas, filas } = await montar({ respostas: { mudar_fila: () => new Promise((r) => { gravou = r; }) } });
    await abrir();
    await apertar(botao("Tirar: Codex", "Codex"));
    await clicar(botao("Tirar: Codex", "Codex"));
    await clicar(botao("Tirar: Antigravity", "Antigravity"));
    expect(gravadas()).toHaveLength(1);
    await act(async () => {
      filas.front = FRONT.slice(1);
      gravou(true);
    });
    // O foco foi com ele: um Enter repetido não cai no seguinte.
    expect(document.activeElement).toBe(linha("Codex"));
    expect(gravadas()).toHaveLength(1);
  });

  test.each(["Descer", "Tirar"])("%s com a fila já mudada em outro lugar: nada é gravado, e a tela mostra a de agora", async (nome) => {
    const { filas } = await montar();
    await abrir();
    filas.front = ["codex-dev", "qwen-dev"];
    await apertar(botao(`${nome}: Codex`, "Codex"));
    expect(filas.front).toEqual(["codex-dev", "qwen-dev"]);
    expect(resultado()).toBe("A fila de Front mudou enquanto isso. Esta é a de agora.");
    expect(soltos()).toEqual(["Fechar"]);
  });

  test("dois cliques seguidos em Subir: o segundo nunca parte da fila velha", async () => {
    const { gravadas } = await montar();
    await abrir();
    const subir = botao("Subir: Claude", "Claude");
    await act(async () => {
      fireEvent.click(subir);
      fireEvent.click(subir);
    });
    const [primeira, segunda] = gravadas();
    expect(primeira).toMatchObject({ de: FRONT, para: ["codex-dev", "antigravity-dev", "claude-dev", "deepseek-dev"] });
    if (segunda) expect(segunda.de).toEqual(primeira.para);
  });

  test("o segundo de um clique duplo cai na linha que tomou o lugar, e não grava", async () => {
    const { gravadas } = await montar();
    await abrir();
    await passar(1_000);
    const quarta = () => fila().getAllByRole("list")[0].children[3] as HTMLElement;
    const daQuarta = () => within(quarta()).getByRole("button", { name: /^Usar no lugar/ });
    expect(quarta().textContent).toContain("Claude");
    await apontar(daQuarta());
    expect(quarta().textContent).toContain("DeepSeek");
    await apontar(daQuarta(), 2);
    expect(gravadas()).toHaveLength(1);
    expect(recusa()).toBeTruthy();
    expect(resultado()).toMatch(/^Claude assume/);
    await passar(1_000);
    await apontar(daQuarta());
    expect(gravadas()).toHaveLength(2);
    expect(recusa()).toBeNull();
  });

  test("nenhum botão que grava vale no segundo de um clique duplo; pelo teclado, Subir repetido vale", async () => {
    const { gravadas } = await montar({ filas: { arte: ["codex-dev", "antigravity-dev"] } });
    await abrir();
    await apertar(botao("Subir: Claude", "Claude"));
    await clicar(document.activeElement as HTMLElement);
    expect(gravadas()).toHaveLength(2);
    await apertar(usar("DeepSeek"));
    await passar(1_000);
    const solto = (nome: RegExp) => fila().getByRole("button", { name: nome });
    for (const b of [usar("Claude"), botao("Subir: Claude", "Claude"), botao("Descer: Claude", "Claude"), botao("Tirar: Claude", "Claude"), botao("Acrescentar: Qwen3 Coder", "Qwen3 Coder"), solto(/^Desfazer/), solto(/^Fazer o mesmo/)]) await apontar(b, 2);
    expect(gravadas()).toHaveLength(3);
  });

  test("enquanto grava, nenhum botão da fila grava outra, nem depois de fechar e abrir", async () => {
    let gravou!: (x: boolean) => void;
    const { gravadas } = await montar({ respostas: { mudar_fila: () => new Promise((r) => { gravou = r; }) } });
    await abrir();
    await apertar(botao("Subir: Claude", "Claude"));
    expect(botao("Subir: DeepSeek", "DeepSeek").getAttribute("aria-disabled")).toBe("true");
    await clicar(usar("DeepSeek"));
    await abrir("UI/UX");
    await clicar(within(linha("DeepSeek", "UI/UX")).getByRole("button", { name: /^Subir/ }));
    expect(gravadas()).toHaveLength(1);
    await act(async () => gravou(true));
    expect(within(linha("DeepSeek", "UI/UX")).getByRole("button", { name: /^Subir/ }).getAttribute("aria-disabled")).not.toBe("true");
  });

  test("Desfazer volta a fila de antes, e some na mudança seguinte e ao fechar", async () => {
    const { gravadas, filas } = await montar();
    await abrir();
    await apertar(usar("Claude"));
    await apertar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect(gravadas()[1]).toMatchObject({ papel: "front", comum: true, de: COM_CLAUDE, para: FRONT });
    expect(filas.front).toEqual(FRONT);
    expect(resultado()).toBe("A fila de Front voltou a ser a de antes.");
    expect(soltos()).toEqual(["Fechar"]);
    expect(secao().contains(document.activeElement)).toBe(true);

    await apertar(usar("Claude"));
    await apertar(botao("Subir: DeepSeek", "DeepSeek"));
    await clicar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect(filas.front).toEqual(COM_CLAUDE);

    await apertar(botao("Subir: DeepSeek", "DeepSeek"));
    await clicar(fila().getByRole("button", { name: /^Fechar/ }));
    await abrir();
    expect(soltos()).toEqual(["Fechar"]);
    expect(resultado()).toBe("");
  });

  test("Desfazer não passa por cima de quem mudou a fila nesse meio-tempo", async () => {
    const { filas } = await montar();
    await abrir();
    await apertar(usar("Claude"));
    filas.front = ["deepseek-dev", "codex-dev"];
    // A releitura já mostra a do arquivo.
    await passar(30_000);
    expect(listas()[0][0]).toContain("DeepSeek");
    // Nem promete o Claude, nem oferece o mesmo aos outros.
    expect(resultado()).toBe("");
    expect(soltos()).toEqual(["Fechar", "Desfazer"]);
    await clicar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect(filas.front).toEqual(["deepseek-dev", "codex-dev"]);
    expect(resultado()).toBe("A fila de Front mudou enquanto isso. Esta é a de agora.");
    expect(soltos()).toEqual(["Fechar"]);
  });

  test.each([
    ["Subir", () => botao("Subir: Claude", "Claude"), "Claude subiu para 3º."],
    ["Descer", () => botao("Descer: DeepSeek", "DeepSeek"), "DeepSeek desceu para 4º."],
    ["Tirar", () => botao("Tirar: DeepSeek", "DeepSeek"), "DeepSeek saiu da fila."],
    ["Acrescentar", () => botao("Acrescentar: Qwen3 Coder", "Qwen3 Coder"), "Qwen3 Coder entrou no fim da fila."],
  ])("a frase de %s some se a fila muda em outro lugar", async (_, qual, frase) => {
    const { filas } = await montar();
    await abrir();
    await apertar(qual());
    await passar(30_000);
    expect(resultado()).toBe(frase);
    filas.front = ["codex-dev", "claude-dev"];
    await passar(30_000);
    expect(resultado()).toBe("");
  });

  test("a fila mudou em outro lugar: nada é gravado, e a tela mostra a de agora", async () => {
    const { filas } = await montar();
    await abrir();
    filas.front = ["codex-dev", "qwen-dev"];
    await apertar(usar("Claude"));
    expect(filas.front).toEqual(["codex-dev", "qwen-dev"]);
    expect(resultado()).toBe("A fila de Front mudou enquanto isso. Esta é a de agora.");
    expect(listas()[0].map((l) => l.split(" ")[1])).toEqual(["Codex", "Qwen3"]);
    expect(soltos()).toEqual(["Fechar"]);
  });

  test("não gravou: diz por quê, e a fila é a do arquivo", async () => {
    const { filas } = await montar({ respostas: { mudar_fila: () => { throw "O arquivo deste papel é só de leitura."; } } });
    await abrir();
    filas.front = ["codex-dev", "qwen-dev", "claude-dev"];
    await apertar(usar("Claude"));
    const alerta = fila().getByRole("alert");
    expect(alerta.textContent).toBe("Não deu para mudar os modelos de FrontO arquivo deste papel é só de leitura.");
    expect(listas()[0].map((l) => l.split(" ")[1])).toEqual(["Codex", "Qwen3", "Claude"]);
    expect(document.activeElement).toBe(usar("Claude"));
  });

  test("duas faixas de CTO: a troca no Front comum aparece nas duas antes de qualquer leitura", async () => {
    const { respostas } = await montar({ terminais: [cto(), daPadaria], usos: uso(10) });
    expect(doPapel("Front", "padaria (CTO)").textContent).toBe("Codex");
    respostas.papeis_dos_times = () => new Promise(() => {});
    await abrir();
    await apertar(botao("Subir: Antigravity", "Antigravity"));
    expect(doPapel("Front").textContent).toBe("Antigravity");
    expect(doPapel("Front", "padaria (CTO)").textContent).toBe("Antigravity");
  });
});

describe("Fazer o mesmo", () => {
  const COM = { filas: { arte: ["codex-dev", "antigravity-dev"] } };
  const oMesmo = () => fila().getByRole("button", { name: /^Fazer o mesmo/ });

  test("grava cada papel da faixa que começa pelo mesmo parado, e Desfazer volta todos", async () => {
    const { gravadas, filas } = await montar(COM);
    await abrir();
    expect(fila().queryByRole("button", { name: /^Fazer o mesmo/ })).toBeNull();
    await apertar(usar("Claude"));
    expect(oMesmo().textContent).toMatch(/^Fazer o mesmo em (UI\/UX e arte|arte e UI\/UX)$/i);
    await apertar(oMesmo());
    expect(gravadas().slice(1)).toEqual([
      { pasta: LOJA, papel: "uiux", comum: true, de: UIUX, para: ["codex-dev", "claude-dev", "deepseek-dev"] },
      { pasta: LOJA, papel: "arte", comum: true, de: ["codex-dev", "antigravity-dev"], para: ["codex-dev", "claude-dev", "antigravity-dev"] },
    ]);
    expect(resultado()).toMatch(/^Claude assume no lugar do Codex\. O Codex volta sozinho\. Em UI\/UX e arte, Claude também ficou em 2º\.$/i);
    expect(soltos()).toEqual(["Fechar", "Desfazer"]);
    expect(secao().contains(document.activeElement)).toBe(true);
    await clicar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect([filas.front, filas.uiux, filas.arte]).toEqual([FRONT, UIUX, ["codex-dev", "antigravity-dev"]]);
    expect(resultado()).toMatch(/^As filas de Front, UI\/UX e arte voltaram a ser as de antes\.$/i);
  });

  test("se a de um dos outros muda em outro lugar, a frase deixa de falar dele", async () => {
    const { filas } = await montar(COM);
    await abrir();
    await apertar(usar("Claude"));
    await apertar(oMesmo());
    filas.uiux = ["codex-dev", "qwen-dev"];
    await passar(30_000);
    expect(resultado()).toMatch(/^Claude assume no lugar do Codex\. O Codex volta sozinho\. Em arte, Claude também ficou em 2º\.$/i);
    filas.front = FRONT;
    await passar(30_000);
    expect(resultado()).toBe("");
  });

  test("um papel que não tinha fila volta a não ter", async () => {
    const parado = [usoDe("deepseek", "DeepSeek", 100), usoDe("claude", "Claude", 20), usoDe("antigravity", "Antigravity", 10)];
    const { filas } = await montar({ usos: parado, filas: { front: ["deepseek-dev", "claude-dev", "antigravity-dev"], uiux: ["claude-dev"] } });
    await abrir();
    await apertar(usar("Antigravity", "DeepSeek"));
    await apertar(oMesmo());
    expect(filas.po).toEqual(["deepseek-dev", "antigravity-dev", "claude-dev"]);
    await clicar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect(filas.po).toBeNull();
  });

  test("se um falha, diz quais mudaram e quais não, e Desfazer é só dos que mudaram", async () => {
    const { respostas, filas } = await montar(COM);
    const gravar = respostas.mudar_fila as (d: { papel: string }) => boolean;
    respostas.mudar_fila = (d: { papel: string }) => {
      if (d.papel === "uiux") throw "O arquivo deste papel é só de leitura.";
      return gravar(d);
    };
    await abrir();
    await apertar(usar("Claude"));
    await apertar(oMesmo());
    expect(resultado()).toMatch(/Em arte, Claude também ficou em 2º\.$/i);
    expect(fila().getByRole("alert").textContent).toBe("Não deu para mudar os modelos de UI/UXO arquivo deste papel é só de leitura.");
    expect(oMesmo().textContent).toBe("Fazer o mesmo em UI/UX");
    await clicar(fila().getByRole("button", { name: /^Desfazer/ }));
    expect([filas.front, filas.uiux, filas.arte]).toEqual([FRONT, UIUX, ["codex-dev", "antigravity-dev"]]);
  });

  test("diz o alcance só quando ele difere do papel aberto", async () => {
    await montar({ ...COM, proprios: ["uiux"] });
    await abrir();
    await apertar(usar("Claude"));
    expect(fila().getByText("Em UI/UX, vale só para este projeto.")).toBeTruthy();
    expect(fila().queryByText(/^Em arte/i)).toBeNull();
  });

  test("só se o escolhido está livre, mesmo com outro pausado mais atrás", async () => {
    const { limites } = await montar({ ...COM, usos: [...uso().filter((m) => m.nome !== "claude"), usoDe("claude", "Claude", 100)] });
    await abrir();
    await apertar(usar("Claude"));
    expect(resultado()).toMatch(/^Claude ficou em 2º, mas está sem cota\./);
    expect(soltos()).toEqual(["Fechar", "Desfazer"]);
    await limites([...uso().filter((m) => m.nome !== "antigravity"), usoDe("antigravity", "Antigravity", 96)]);
    expect(resultado()).toBe("Claude assume no lugar do Codex. O Codex volta sozinho.");
    expect(oMesmo()).toBeTruthy();
  });

  test("não aparece depois de Subir, nem se o 1º voltou", async () => {
    const { limites } = await montar(COM);
    await abrir();
    await apertar(usar("Claude"));
    await limites(uso(10));
    expect(fila().queryByRole("button", { name: /^Fazer o mesmo/ })).toBeNull();
    await limites(uso());
    await apertar(botao("Subir: DeepSeek", "DeepSeek"));
    expect(soltos()).toEqual(["Fechar", "Desfazer"]);
  });
});

describe("abrir, fechar e o foco", () => {
  test("o foco vai para o título; Fechar, Esc e o próprio botão devolvem", async () => {
    await montar();
    for (const fechar of [
      () => clicar(fila().getByRole("button", { name: "Fechar: Modelos de Front" })),
      () => act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); }),
      () => clicar(doPapel()),
    ]) {
      await abrir();
      expect(doPapel().getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).toBe(fila().getByRole("heading", { name: "Modelos de Front" }));
      await fechar();
      fechada();
      expect(document.activeElement).toBe(doPapel());
      expect(doPapel().getAttribute("aria-expanded")).toBe("false");
    }
  });

  test("uma por vez no Mapa inteiro", async () => {
    await montar({ terminais: [cto(), daPadaria] });
    await abrir();
    await abrir("Front", "padaria (CTO)");
    expect(within(painel()).getAllByRole("region", { name: "Modelos de Front" })).toHaveLength(1);
    expect(secao().closest("section.time")).toBe(within(painel()).getByRole("region", { name: "padaria (CTO)" }));
    await abrir("PO");
    fechada();
    expect(document.activeElement).toBe(fila("PO").getByRole("heading", { name: "Modelos de PO" }));
  });

  test("o papel some: a fila fecha, o foco vai para a faixa, e ela não reabre sozinha", async () => {
    const { filas } = await montar();
    await abrir();
    delete filas.front;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    fechada();
    expect(document.activeElement).toBe(within(painel()).getByRole("region", { name: "loja (CTO)" }));
    filas.front = FRONT;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(doPapel()).toBeTruthy();
    fechada();
  });

  test("o time some: o foco vai para o Mapa", async () => {
    const { emitir } = await montar();
    await abrir();
    await emitir("terminais", []);
    fechada();
    expect(document.activeElement).toBe(painel().querySelector(".mapa"));
  });

  test("o limite volta com o foco em Usar no lugar: o botão some, e o foco vai para a linha", async () => {
    const { limites } = await montar();
    await abrir();
    usar("Claude").focus();
    await limites(uso(10));
    expect(within(linha("Claude")).queryByRole("button", { name: /^Usar/ })).toBeNull();
    expect(document.activeElement).toBe(linha("Claude"));
  });

  test("Mostrar parados e Mostrar modelos desligados não tiram o papel da fila aberta", async () => {
    await montar({ usos: uso(10) });
    await abrir();
    for (const nome of ["Mostrar parados", "Mostrar modelos"]) await clicar(within(painel()).getByRole("checkbox", { name: nome }));
    expect(doPapel()).toBeTruthy();
    await clicar(fila().getByRole("button", { name: /^Fechar/ }));
    expect(document.activeElement).toBe(within(painel()).getByRole("region", { name: "loja (CTO)" }));
  });
});

describe("o que não deu para saber", () => {
  const LENDO_LIMITES = "Lendo os limites…", SEM_LIMITES = "Não deu para ler os limites";
  test("se a leitura dos limites falhou, avisa com Tentar de novo, e o que não depende deles continua", async () => {
    const { emitir, limites, de } = await montar({ usos: null });
    await abrir();
    // A primeira leitura ainda não chegou: não é uma falha.
    expect(fila().getByText(LENDO_LIMITES)).toBeTruthy();
    expect(fila().queryByRole("alert")).toBeNull();
    await emitir("limites", { uso: null, pendentes: [], erro: "O herdr-uso não respondeu." });
    expect(fila().queryByText(LENDO_LIMITES)).toBeNull();
    expect(fila().getByRole("alert").textContent).toBe(`${SEM_LIMITES}O herdr-uso não respondeu.Tentar de novo`);
    expect(listas()).toEqual([["1º Codex Descer Tirar", "2º Antigravity Subir Descer Tirar", "3º DeepSeek Subir Descer Tirar", "4º Claude Subir Tirar"], ["Qwen3 Coder Acrescentar"]]);
    const pedidos = de("tentar_de_novo").length;
    await apertar(fila().getByRole("button", { name: `Tentar de novo: ${SEM_LIMITES}` }));
    expect(de("tentar_de_novo").slice(pedidos)).toEqual([{ qual: "limites" }]);
    await limites(uso());
    expect(fila().queryByRole("alert")).toBeNull();
    expect(secao().contains(document.activeElement)).toBe(true);
    // Com uma leitura anterior, vale ela.
    await emitir("limites", { uso: uso(), pendentes: [], erro: "O herdr-uso não respondeu." });
    expect(fila().queryByRole("alert")).toBeNull();
  });

  test("um uso que não dá para entender não fica como se ainda lesse", async () => {
    await montar({ usos: {} });
    await abrir();
    expect(fila().getByRole("alert").textContent).toBe(`${SEM_LIMITES}Tentar de novo`);
  });

  test("sem os limites e com o 1º sem login, Usar no lugar aparece", async () => {
    await montar({ usos: {}, confere: { modelos: { "codex-dev": { existe: true, login: false } } } });
    await abrir();
    expect(listas()[0][0]).toBe("1º Codex sem login Descer Tirar");
    expect(usar("Claude")).toBeTruthy();
  });

  test("sem a lista de modelos, diz isso com Tentar de novo, e o resto funciona", async () => {
    const { respostas, gravadas } = await montar({ respostas: { modelos: () => { throw "O herdr-models não respondeu."; } } });
    await abrir();
    expect(fila().getByRole("alert").textContent).toBe("Não deu para ler a lista de modelosO herdr-models não respondeu.Tentar de novo");
    await apertar(usar("Claude"));
    expect(gravadas()).toHaveLength(1);
    respostas.modelos = MODELOS;
    await clicar(fila().getByRole("button", { name: /^Tentar de novo/ }));
    expect(fila().queryByRole("alert")).toBeNull();
    expect(linha("Qwen3 Coder")).toBeTruthy();
  });

  const CONFERINDO = "Conferindo os modelos…", SEM_CONFERIR = "Não deu para conferir os modelos.";
  const tentar = () => fila().getByRole("button", { name: /^Tentar de novo/ });

  test("enquanto confere, diz; se acaba sem algum, diz com Tentar de novo, que limpa", async () => {
    const chegam: ((c: Conferidos) => void)[] = [];
    const { respostas, de } = await montar({ respostas: { conferir_modelos: () => new Promise((r) => { chegam.push(r); }) } });
    await abrir();
    expect(fila().getByText(CONFERINDO)).toBeTruthy();
    expect(fila().queryByRole("alert")).toBeNull();
    respostas.conferir_modelos = conferidos([]);
    await act(async () => chegam[0](conferidos([])));
    expect(fila().queryByText(CONFERINDO)).toBeNull();
    expect(fila().getByRole("alert").textContent).toBe(`${SEM_CONFERIR}Tentar de novo`);
    // O botão do papel não muda.
    expect(doPapel().textContent).toBe("Codex, sem cota");
    // Sem resposta, não insiste sozinho.
    const pedidas = de("conferir_modelos").length;
    await passar(60_000);
    expect(de("conferir_modelos")).toHaveLength(pedidas);
    respostas.conferir_modelos = ({ templates }: { templates: string[] }) => conferidos(templates);
    await apertar(tentar());
    expect(fila().queryByRole("alert")).toBeNull();
    expect(fila().queryByText(CONFERINDO)).toBeNull();
    expect(secao().contains(document.activeElement)).toBe(true);
  });

  test("a conferência que falha, e a que nunca traz um dos outros, também avisam", async () => {
    const { respostas } = await montar({ respostas: { conferir_modelos: () => { throw "Sem resposta."; } } });
    await abrir();
    expect(fila().getByRole("alert").textContent).toBe(`${SEM_CONFERIR}Tentar de novo`);
    respostas.conferir_modelos = ({ templates }: { templates: string[] }) => conferidos(templates.filter((t) => t !== "qwen-dev"));
    await apertar(tentar());
    expect(fila().getByRole("alert").textContent).toBe(`${SEM_CONFERIR}Tentar de novo`);
  });

  test("um modelo que só aparece depois de Tentar de novo acaba conferido", async () => {
    const { respostas } = await montar({ respostas: {
      modelos: () => { throw "O herdr-models não respondeu."; },
      conferir_modelos: ({ templates }: { templates: string[] }) => conferidos([], { modelos: Object.fromEntries(templates.map((t) => [t, { existe: true, login: t !== "qwen-dev" }])) }),
    } });
    await abrir();
    respostas.modelos = MODELOS;
    await apertar(tentar());
    expect(listas()[1]).toEqual(["Qwen3 Coder sem login Usar no lugar do Codex Acrescentar"]);
    expect(fila().queryByRole("alert")).toBeNull();
  });

  test("o login por conferir está escrito, e ninguém depois dele promete assumir", async () => {
    await montar({ confere: { modelos: { "antigravity-dev": { existe: true, login: null } } } });
    await abrir();
    expect(listas()[0][1]).toBe("2º Antigravity não deu para conferir o login Subir Descer Tirar");
    expect(fila().queryByText(/assume agora/)).toBeNull();
  });
});
