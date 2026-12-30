/** A troca de organização no menu, o que cria, muda e apaga uma, e o “Para” da Central com um líder de outra. */
import { emit } from "@tauri-apps/api/event";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { duasOrganizacoes, run, soPessoal, terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL, type Aparencia } from "../regras/aparencia";
import type { Organizacoes, Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";
import { esquecerEscritas } from "./EscreverPedido";

const AGORA = new Date(2026, 11, 22, 10).getTime(), ANTES = AGORA - 3_600_000;
const LOJA = "C:/projetos/loja", PADARIA = "C:/projetos/padaria", JARDIM = "C:/projetos/jardim";

/** O `popover` do navegador, que o jsdom não tem: abre e fecha pelo botão, o Esc, e o foco que volta a quem abriu. */
function popoverFalso() {
  const deQuem = new WeakMap<HTMLElement, HTMLElement>();
  const aberto = (el: HTMLElement) => el.style.display === "block";
  const avisar = (el: HTMLElement, newState: string) => queueMicrotask(() => act(() => { el.dispatchEvent(Object.assign(new Event("toggle"), { newState })); }));
  HTMLElement.prototype.showPopover = function () {
    deQuem.set(this, document.activeElement as HTMLElement);
    this.style.display = "block";
    avisar(this, "open");
  };
  HTMLElement.prototype.hidePopover = function () {
    if (!aberto(this)) return;
    const dentro = this.contains(document.activeElement);
    this.style.display = "";
    if (dentro) deQuem.get(this)!.focus();
    avisar(this, "closed");
  };
  const aoClicar = (e: Event) => {
    const alvo = document.getElementById((e.target as Element).closest("[popovertarget]")?.getAttribute("popovertarget") ?? "");
    if (alvo) aberto(alvo) ? alvo.hidePopover() : alvo.showPopover();
  };
  const aoTeclar = (e: KeyboardEvent) => { if (e.key === "Escape") document.querySelectorAll<HTMLElement>("[popover]").forEach((el) => el.hidePopover()); };
  document.addEventListener("click", aoClicar);
  document.addEventListener("keydown", aoTeclar);
  return () => {
    document.removeEventListener("click", aoClicar);
    document.removeEventListener("keydown", aoTeclar);
  };
}

let desfazer: () => void;
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  Element.prototype.scrollIntoView = () => {};
  esquecerEscritas();
  desfazer = popoverFalso();
});
afterEach(() => {
  desfazer();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const lider = (address: string, projeto: string, t: Partial<Terminal> = {}) => terminal({ address, name: `cto-${projeto}`, template: "cto", cwd: `C:/projetos/${projeto}`, created_ms: 1, status: "working", ...t });
const pergunta = { status: "blocked", status_kind: "question", status_msg: "answer: Posso? (Sim · Não)", status_ms: ANTES };
const daLoja = lider("l1", "loja"), daPadaria = lider("p1", "padaria"), doJardim = lider("j1", "jardim");
const TRES: Organizacoes = { lista: [...duasOrganizacoes().lista, { id: "estudo", nome: "Estudo", cor: 2 }], projetos: { "c:/projetos/padaria": "empresa" }, na_tela: "pessoal" };

interface Inicio { orgs?: Organizacoes; terminais?: Terminal[]; runs?: Run[]; projetos?: string[]; rascunho?: { texto: string; para: string[] }; aparencia?: Partial<Aparencia>; [comando: string]: unknown }
async function montar({ orgs = duasOrganizacoes("pessoal"), terminais = [], runs = [], projetos = [LOJA, PADARIA], rascunho = { texto: "", para: [] }, aparencia, ...respostas }: Inicio = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais, tarefas: { runs }, projetos, organizacoes: orgs, pedidos: { lista: [], rascunho, erro: null } }, ...respostas });
  await act(async () => { render(<AparenciaProvider salva={{ ...INICIAL, ...aparencia }}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return { ...nucleo, irPara: (id: string | null) => nucleo.emitir("organizacoes", { ...orgs, na_tela: id }) };
}
const troca = () => screen.getByRole("button", { name: /^Organização: / });
const caixa = () => document.getElementById("menu-organizacoes")!;
const dentro = () => within(caixa());
const aberta = () => caixa().style.display === "block";
const clicar = (el: Element) => act(async () => { fireEvent.click(el); });
/** Pelo nome escrito nele: ver `Botao`. */
const botao = (nome: string) => dentro().getByRole("button", { name: (ouvido) => ouvido === nome || ouvido.startsWith(`${nome}: `) });
const abrir = async (...passos: string[]) => {
  troca().focus();
  await clicar(troca());
  for (const passo of passos) await clicar(botao(passo));
};
const escrever = (texto: string) => act(async () => { fireEvent.change(dentro().getByRole("textbox", { name: "Nome" }), { target: { value: texto } }); });
/** O que se ouve num elemento. */
const ouvido = (el: Element) => {
  const copia = el.cloneNode(true) as Element;
  copia.querySelectorAll("[aria-hidden]").forEach((e) => e.remove());
  return copia.textContent;
};
const cor = (el: Element) => el.querySelector<HTMLElement>(".ponto")!.style.background;
const porque = (el: Element) => document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent;
const NOVA = "Nova organização", MUDAR = "Mudar nome, cor ou apagar";

describe("o botão", () => {
  test("diz a organização da tela, com a cor dela ao lado do nome", async () => {
    const { irPara } = await montar({ orgs: duasOrganizacoes("empresa") });
    expect([ouvido(troca()), troca().title, cor(troca())]).toEqual(["Organização: Empresa", "Empresa", "var(--projeto-1)"]);
    await irPara("pessoal");
    expect(ouvido(troca())).toBe("Organização: Pessoal");
    await irPara(null);
    expect([ouvido(troca()), cor(troca())]).toEqual(["Organização: Todas", ""]);
  });

  test("conta quem espera fora da tela, sem nome de projeto", async () => {
    const { irPara, emitir } = await montar({ terminais: [daLoja, { ...daPadaria, ...pergunta }, { ...doJardim, ...pergunta }], orgs: duasOrganizacoes("pessoal", { "c:/projetos/padaria": "empresa", "c:/projetos/jardim": "empresa" }) });
    expect(ouvido(troca())).toBe("Organização: Pessoal, 2 pedidos esperando você em outra organização");
    // O número sozinho, ao lado do nome, pareceria ser desta.
    expect(troca().textContent).toContain("em outra");
    expect(troca().outerHTML).not.toMatch(/padaria|jardim/);
    await emitir("terminais", [daLoja, { ...daPadaria, ...pergunta }, doJardim]);
    expect(ouvido(troca())).toBe("Organização: Pessoal, 1 pedido esperando você em outra organização");
    await irPara("empresa");
    expect(ouvido(troca())).toBe("Organização: Empresa");
    await irPara(null);
    expect(ouvido(troca())).toBe("Organização: Todas");
  });

  test("de mais de uma organização, o plural", async () => {
    await montar({ terminais: [{ ...daPadaria, ...pergunta }, { ...doJardim, ...pergunta }], orgs: { ...TRES, projetos: { ...TRES.projetos, "c:/projetos/jardim": "estudo" } } });
    expect(ouvido(troca())).toBe("Organização: Pessoal, 2 pedidos esperando você em outras organizações");
  });

  test.each([["recolhido", { menuRecolhido: true }, false], ["com menos de 900 px", {}, true]])("%s: o ponto, a contagem e o nome no title", async (_, aparencia, estreita) => {
    vi.stubGlobal("matchMedia", (regra: string) => ({ matches: estreita && regra.includes("width"), addEventListener() {}, removeEventListener() {} }));
    await montar({ aparencia, orgs: duasOrganizacoes("empresa"), terminais: [{ ...daLoja, ...pergunta }] });
    expect(troca().closest("[data-faixa]")).toBeTruthy();
    expect([troca().title, cor(troca()), troca().querySelector(".conta")!.textContent, troca().querySelector("svg")]).toEqual(["Empresa, 1 em outra", "var(--projeto-1)", "1", null]);
    await clicar(troca());
    expect(botao("Pessoal, 1 pedido esperando você")).toBeTruthy();
  });

  test("o foco de quem usa o rodapé continua indo para Blocos", async () => {
    await montar();
    await clicar(screen.getByRole("button", { name: "Voltar ao arranjo inicial", hidden: true }));
    await clicar(screen.getByRole("button", { name: "Desfazer: arranjo inicial" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Blocos" }));
  });
});

describe("a troca aberta", () => {
  test("Todas e cada organização, a da tela marcada, e a contagem ao lado das outras", async () => {
    const { irPara } = await montar({ orgs: TRES, terminais: [{ ...daLoja, ...pergunta }, { ...daPadaria, ...pergunta }] });
    await abrir();
    const linhas = () => within(dentro().getByRole("list", { name: "Organizações" })).getAllByRole("button");
    expect(linhas().map(ouvido)).toEqual(["Todas", "Pessoal", "Empresa, 1 pedido esperando você", "Estudo"]);
    expect(linhas().map((b) => b.getAttribute("aria-current"))).toEqual([null, "true", null, null]);
    expect(linhas().slice(1).map(cor)).toEqual(["var(--projeto-0)", "var(--projeto-1)", "var(--projeto-2)"]);
    await irPara(null);
    expect(linhas().map((b) => b.getAttribute("aria-current"))).toEqual(["true", null, null, null]);
    expect(linhas().map(ouvido)).toEqual(["Todas", "Pessoal", "Empresa", "Estudo"]);
  });

  test("Esc fecha e devolve o foco ao botão, também de dentro de um campo", async () => {
    await montar();
    await abrir(NOVA);
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); });
    expect([aberta(), document.activeElement === troca()]).toEqual([false, true]);
    // De novo, a lista.
    await abrir();
    expect(botao("Todas")).toBeTruthy();
  });

  test.each([["Empresa", "empresa"], ["Todas", null]])("escolher %s grava, fecha e devolve o foco", async (nome, id) => {
    const { de } = await montar();
    await abrir();
    botao(nome).focus();
    await clicar(botao(nome));
    expect(de("escolher_organizacao")).toEqual([{ id }]);
    expect([aberta(), document.activeElement === troca()]).toEqual([false, true]);
  });

  test("não deu para gravar: fica aberta, com o motivo", async () => {
    await montar({ escolher_organizacao: () => Promise.reject("O disco está cheio.") });
    await abrir("Empresa");
    expect([aberta(), dentro().getByRole("alert").textContent]).toEqual([true, "O disco está cheio."]);
  });
});

describe("nova organização", () => {
  /** Como no Rust: cria, avisa a tela e devolve o id. */
  const cria = () => {
    let agora: Organizacoes = { ...soPessoal, na_tela: "pessoal" };
    return {
      criar_organizacao: async ({ nome }: { nome: string }) => {
        agora = { ...agora, lista: [...agora.lista, { id: "empresa", nome, cor: 1 }] };
        await emit("dux://organizacoes", agora);
        return "empresa";
      },
      escolher_organizacao: async ({ id }: { id: string }) => { await emit("dux://organizacoes", agora = { ...agora, na_tela: id }); },
    };
  };

  test.each([[false], [true]])("pede só o nome, diz das contas e, ao criar, vai para ela, com o vazio (Foco: %s)", async (menuFoco) => {
    const nucleo = await montar({ orgs: { ...soPessoal, na_tela: "pessoal" }, aparencia: { menuFoco }, ...cria() });
    await abrir(NOVA);
    const campo = dentro().getByRole("textbox");
    expect([document.activeElement === campo, dentro().queryByRole("radio")]).toEqual([true, null]);
    expect(dentro().getByText("Por enquanto, todas usam as contas deste computador.")).toBeTruthy();
    await escrever("Empresa");
    await clicar(botao("Criar"));
    expect([nucleo.de("criar_organizacao"), nucleo.de("escolher_organizacao")]).toEqual([[{ nome: "Empresa" }], [{ id: "empresa" }]]);
    expect([aberta(), document.activeElement === troca(), ouvido(troca())]).toEqual([false, true, "Organização: Empresa"]);
    expect(screen.getByText("Nenhum projeto aqui ainda. Abra um líder no “+” ou mova um projeto em Times.")).toBeTruthy();
    // Aberta de novo, o campo está vazio.
    await abrir(NOVA);
    expect((dentro().getByRole("textbox") as HTMLInputElement).value).toBe("");
  });

  test("com projeto e sem time, ou com uma organização só, o vazio é o de sempre", async () => {
    const { irPara, emitir } = await montar({ orgs: duasOrganizacoes("empresa") });
    const vazio = () => screen.getByRole("navigation", { name: "Menu" }).textContent;
    expect(vazio()).toContain("Nenhum time ainda. Abra um líder no “+”.");
    await irPara("pessoal");
    expect(vazio()).toContain("Nenhum time ainda.");
    await emitir("projetos", []);
    expect(vazio()).toContain("Nenhum projeto aqui ainda.");
    await irPara(null);
    expect(vazio()).toContain("Nenhum time ainda.");
    await emitir("organizacoes", { ...soPessoal, na_tela: "pessoal" });
    expect(vazio()).toContain("Nenhum time ainda.");
  });

  test("o erro do Rust aparece junto do campo, e o texto fica; escrever de novo o tira", async () => {
    const { de } = await montar({ criar_organizacao: () => Promise.reject("Já existe uma com esse nome.") });
    await abrir(NOVA);
    await escrever("Pessoal");
    botao("Criar").focus();
    await clicar(botao("Criar"));
    const campo = dentro().getByRole("textbox") as HTMLInputElement;
    expect([campo.value, dentro().getByRole("alert").textContent, porque(campo), campo.getAttribute("aria-invalid")]).toEqual(["Pessoal", "Já existe uma com esse nome.", "Já existe uma com esse nome.", "true"]);
    expect([aberta(), de("escolher_organizacao"), document.activeElement === campo]).toEqual([true, [], true]);
    await escrever("Pessoal 2");
    expect([dentro().getByRole("alert").textContent, campo.getAttribute("aria-invalid")]).toEqual(["", null]);
  });

  test("clique duplo em Criar cria uma", async () => {
    let chegou!: (id: string) => void;
    const { de } = await montar({ criar_organizacao: () => new Promise((r) => { chegou = r; }) });
    await abrir(NOVA);
    await escrever("Empresa 2");
    act(() => {
      fireEvent.click(botao("Criar"));
      fireEvent.click(botao("Criar"));
    });
    await act(async () => chegou("empresa-2"));
    expect([de("criar_organizacao").length, de("escolher_organizacao")]).toEqual([1, [{ id: "empresa-2" }]]);
  });

  test("criada, mas não deu para ir até ela: a lista a mostra, com o motivo, e ninguém cria outra", async () => {
    await montar({ criar_organizacao: "empresa", escolher_organizacao: () => Promise.reject("O disco está cheio.") });
    await abrir(NOVA);
    await escrever("Empresa");
    await clicar(botao("Criar"));
    expect([dentro().queryByRole("textbox"), dentro().getByRole("alert").textContent]).toEqual([null, "O disco está cheio."]);
    expect(botao("Empresa")).toBeTruthy();
  });

  test("fechada antes de o erro chegar, abre de novo no que estava escrito", async () => {
    let falhou!: (erro: string) => void;
    await montar({ criar_organizacao: () => new Promise((_, r) => { falhou = r; }) });
    await abrir(NOVA);
    await escrever("Empresa");
    await clicar(botao("Criar"));
    await act(async () => { fireEvent.keyDown(document.body, { key: "Escape" }); });
    await act(async () => falhou("Já existe uma com esse nome."));
    await clicar(troca());
    expect([(dentro().getByRole("textbox") as HTMLInputElement).value, dentro().getByRole("alert").textContent]).toEqual(["Empresa", "Já existe uma com esse nome."]);
  });

  test("Voltar mostra a lista, com o foco na caixa, e não num botão", async () => {
    await montar();
    await abrir(NOVA);
    botao("Voltar").focus();
    await clicar(botao("Voltar"));
    expect([!!botao("Todas"), document.activeElement === caixa()]).toEqual([true, true]);
  });
});

describe("mudar e apagar", () => {
  test("o nome e a cor da que está na tela", async () => {
    const { de } = await montar({ orgs: duasOrganizacoes("empresa") });
    await abrir(MUDAR);
    const campo = dentro().getByRole("textbox", { name: "Nome" }) as HTMLInputElement;
    expect([campo.value, document.activeElement === campo]).toEqual(["Empresa", true]);
    const cores = within(dentro().getByRole("radiogroup", { name: "Cor" })).getAllByRole("radio") as HTMLInputElement[];
    // A cor tem nome escrito.
    expect(cores.map((r) => [r.closest("label")!.textContent, r.checked])).toEqual(["Verde", "Roxo", "Areia", "Rosa", "Azul", "Oliva", "Coral", "Cinza"].map((nome, i) => [nome, i === 1]));
    await escrever("Trabalho");
    await clicar(cores[4]);
    await clicar(botao("Salvar"));
    expect(de("mudar_organizacao")).toEqual([{ id: "empresa", nome: "Trabalho", cor: 4 }]);
    expect([aberta(), document.activeElement === troca()]).toEqual([false, true]);
  });

  test("o erro fica junto do campo, com o que a pessoa escreveu", async () => {
    await montar({ mudar_organizacao: () => Promise.reject("Já existe uma com esse nome.") });
    await abrir(MUDAR);
    await escrever("Empresa");
    await clicar(botao("Salvar"));
    const campo = dentro().getByRole("textbox") as HTMLInputElement;
    expect([campo.value, porque(campo), aberta()]).toEqual(["Empresa", "Já existe uma com esse nome.", true]);
  });

  test("em Todas, pergunta qual; com uma só, vai direto", async () => {
    const { emitir } = await montar({ orgs: duasOrganizacoes(null) });
    await abrir(MUDAR);
    expect(within(dentro().getByRole("list", { name: "Qual delas?" })).getAllByRole("button").map(ouvido)).toEqual(["Pessoal", "Empresa"]);
    await clicar(botao("Empresa"));
    expect((dentro().getByRole("textbox") as HTMLInputElement).value).toBe("Empresa");
    await emitir("organizacoes", soPessoal);
    // A que estava aberta sumiu.
    expect(botao("Todas")).toBeTruthy();
    await clicar(botao(MUDAR));
    expect((dentro().getByRole("textbox") as HTMLInputElement).value).toBe("Pessoal");
  });

  test("apagar pede confirmação, e o foco não cai no botão que apaga", async () => {
    const { de } = await montar({ orgs: duasOrganizacoes("empresa", {}) });
    await abrir(MUDAR);
    botao("Apagar organização").focus();
    await clicar(botao("Apagar organização"));
    expect([de("apagar_organizacao"), document.activeElement === caixa()]).toEqual([[], true]);
    expect(dentro().getByText("Apagar Empresa?")).toBeTruthy();
    await clicar(botao("Voltar"));
    expect(dentro().getByRole("textbox")).toBeTruthy();
    await clicar(botao("Apagar organização"));
    await clicar(botao("Apagar"));
    expect([de("apagar_organizacao"), aberta(), document.activeElement === troca()]).toEqual([[{ id: "empresa" }], false, true]);
  });

  test.each([["pessoal", "Pessoal não pode ser apagada."], ["empresa", "Mova os projetos dela antes."]])("apagar fica preso com o motivo: %s", async (id, motivo) => {
    await montar({ orgs: duasOrganizacoes(id) });
    await abrir(MUDAR);
    const apagar = botao("Apagar organização");
    expect([apagar.getAttribute("aria-disabled"), porque(apagar)]).toEqual(["true", motivo]);
    await clicar(apagar);
    expect(dentro().getByRole("textbox")).toBeTruthy();
  });

  test("o que só o Rust sabe aparece depois do clique", async () => {
    await montar({ orgs: duasOrganizacoes("empresa", {}), apagar_organizacao: () => Promise.reject("Mova os projetos dela antes.") });
    await abrir(MUDAR, "Apagar organização", "Apagar");
    expect([dentro().getByRole("alert").textContent, aberta()]).toEqual(["Mova os projetos dela antes.", true]);
  });
});

describe("um clique duplo", () => {
  const clique = (el: Element, detail: number) => act(async () => { fireEvent.click(el, { detail }); });
  const foco = () => screen.getByRole("button", { name: "Foco" });
  /** O botão que fecha a caixa, com ela pronta para ele. */
  const fecham: [string, () => Promise<Element>][] = [
    ["uma organização", async () => { await abrir(); return botao("Pessoal"); }],
    ["Criar", async () => { await abrir(NOVA); await escrever("Estudo"); return botao("Criar"); }],
    ["Salvar", async () => { await abrir(MUDAR); return botao("Salvar"); }],
    ["Apagar", async () => { await abrir(MUDAR, "Apagar organização"); return botao("Apagar"); }],
  ];
  const parado = () => act(() => vi.advanceTimersByTimeAsync(1000));

  test.each(fecham)("o segundo em %s não cai no que está atrás da caixa; o próximo clique vale", async (_, chegar) => {
    await montar({ orgs: duasOrganizacoes("empresa", {}), criar_organizacao: "estudo" });
    const el = await chegar();
    await parado();
    await clique(el, 1);
    expect(aberta()).toBe(false);
    // Apertar já levaria o foco do teclado.
    expect(fireEvent.mouseDown(foco(), { detail: 2 })).toBe(false);
    for (const detail of [2, 3]) await clique(foco(), detail);
    expect(foco().getAttribute("aria-pressed")).toBe("false");
    expect(fireEvent.mouseDown(foco(), { detail: 1 })).toBe(true);
    await clique(foco(), 1);
    expect(foco().getAttribute("aria-pressed")).toBe("true");
  });

  test.each(fecham.slice(1))("o segundo de um que veio de outro lugar não vale em %s", async (_, chegar) => {
    const { chamadas } = await montar({ orgs: duasOrganizacoes("empresa", {}) });
    const el = await chegar();
    await parado();
    await clique(el, 2);
    expect([aberta(), chamadas.filter(([c]) => /_organizacao$/.test(c))]).toEqual([true, []]);
  });
});

describe("“Para” da Central com um líder de outra organização", () => {
  const central = () => within(screen.getByRole("tabpanel", { name: "Central" }));
  const campo = () => central().getByRole("textbox", { name: "O que você precisa" }) as HTMLTextAreaElement;
  const enviar = () => central().getByRole("button", { name: /^Enviar/ });
  const marcados = () => central().queryAllByRole("checkbox").map((c) => [c.closest("label")!.textContent, (c as HTMLInputElement).checked]);
  const marcar = (nome: string) => clicar(central().getByRole("checkbox", { name: nome }));
  const aviso = () => central().queryByText(/receber\./)?.textContent;
  const digitar = (texto: string) => act(async () => { fireEvent.change(campo(), { target: { value: texto } }); });
  const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const destinos = (d: unknown) => (d as { destinos: { terminal: string }[] }).destinos.map((x) => x.terminal);
  const DUAS = (id: string | null) => duasOrganizacoes(id, { "c:/projetos/padaria": "empresa", "c:/projetos/jardim": "empresa" });
  const todos = [daLoja, lider("l2", "vitrine"), daPadaria, doJardim];
  const comecar = async (inicio: Inicio = {}) => {
    const nucleo = await montar({ terminais: todos, orgs: DUAS(null), ...inicio });
    await clicar(within(screen.getByRole("navigation", { name: "Menu" })).getByTitle("Central"));
    return nucleo;
  };

  test("não recebe, a tela diz que ele é de outra, e ele volta marcado com a organização dele", async () => {
    const { irPara, de } = await comecar({ rascunho: { texto: "Trocar a vitrine", para: ["l1|1", "p1|1"] } });
    expect(aviso()).toBeUndefined();
    await irPara("pessoal");
    expect(aviso()).toBe("padaria (CTO) é de outra organização e não vai receber.");
    await irPara("empresa");
    expect(marcados()).toEqual([["padaria (CTO)", true], ["jardim (CTO)", false]]);
    expect(aviso()).toBe("loja (CTO) é de outra organização e não vai receber.");
    await irPara("pessoal");
    await clicar(enviar());
    expect(de("enviar_pedido").map(destinos)).toEqual([["l1"]]);
  });

  test("ao enviar, a marca de quem está fora fica, e a de quem fechou sai", async () => {
    const { irPara, de, emitir } = await comecar({ rascunho: { texto: "Trocar a vitrine", para: ["l1|1", "l2|1", "p1|1"] } });
    await irPara("pessoal");
    await emitir("terminais", todos.filter((t) => t.address !== "l2"));
    expect(aviso()).toBe("vitrine (CTO) fechou e não vai receber. padaria (CTO) é de outra organização e não vai receber.");
    await clicar(enviar());
    expect(de("salvar_rascunho").pop()).toEqual({ texto: "", para: ["l1|1", "p1|1"] });
    // Sem texto, pareceria falar do pedido que acabou de sair.
    expect(aviso()).toBeUndefined();
    await emitir("terminais", todos);
    expect(marcados()).toEqual([["loja (CTO)", true], ["vitrine (CTO)", false]]);
    await irPara("empresa");
    expect(marcados()).toEqual([["padaria (CTO)", true], ["jardim (CTO)", false]]);
  });

  test("marcar e desmarcar outro líder não apaga a marca de quem está fora", async () => {
    const { irPara, de } = await comecar({ rascunho: { texto: "Trocar a vitrine", para: ["p1|1", "x9|1"] } });
    await irPara("pessoal");
    await marcar("loja (CTO)");
    await passar(500);
    expect([...(de("salvar_rascunho").pop() as { para: string[] }).para].sort()).toEqual(["l1|1", "p1|1"]);
    await marcar("loja (CTO)");
    await irPara("empresa");
    expect(marcados()).toEqual([["padaria (CTO)", true], ["jardim (CTO)", false]]);
  });

  test("só ele marcado: o aviso vem junto do motivo; dois, no plural", async () => {
    const { irPara } = await comecar({ rascunho: { texto: "Trocar a vitrine", para: ["p1|1"] } });
    await irPara("pessoal");
    expect([aviso(), porque(enviar())]).toEqual(["padaria (CTO) é de outra organização e não vai receber.", "Marque pelo menos um líder."]);
    await irPara("empresa");
    await marcar("jardim (CTO)");
    await irPara("pessoal");
    expect(aviso()).toBe("padaria (CTO) e jardim (CTO) são de outra organização e não vão receber.");
  });

  test("o nome dele é conhecido mesmo com o Dux aberto já em outra organização, e também se ele fecha", async () => {
    const { emitir } = await comecar({ orgs: DUAS("pessoal"), rascunho: { texto: "Trocar a vitrine", para: ["l1|1", "p1|1"] } });
    expect(aviso()).toBe("padaria (CTO) é de outra organização e não vai receber.");
    await emitir("terminais", [daLoja]);
    expect(aviso()).toBe("padaria (CTO) fechou e não vai receber.");
  });

  test("com dois de mesmo nome, o de cada um não muda com a troca", async () => {
    // O segundo também cuida de uma tarefa da outra organização, e aparece nas duas.
    const outro = lider("l3", "loja", { name: "cto-loja-2" });
    const runs = [LOJA, PADARIA].map((pasta, i) => run({ run: `r${i}`, grupo: `r${i}`, project: pasta, folder: pasta, dir: `${pasta}/.herdr/runs/r${i}`, cto: { address: "l3", name: "cto-loja-2" } }));
    const { irPara } = await comecar({ terminais: [daLoja, outro], runs, orgs: duasOrganizacoes(null) });
    expect(marcados().map(([nome]) => nome)).toEqual(["loja (CTO), cto-loja", "loja (CTO), cto-loja-2"]);
    await irPara("empresa");
    expect(marcados().map(([nome]) => nome)).toEqual(["loja (CTO), cto-loja-2"]);
  });

  test("durante o envio, o aviso some: pareceria falar do que já está saindo", async () => {
    let foi!: () => void;
    const { de } = await comecar({ orgs: DUAS("pessoal"), rascunho: { texto: "Trocar a vitrine", para: ["l1|1", "p1|1"] }, enviar_pedido: () => new Promise<void>((r) => { foi = r; }) });
    expect(aviso()).toBeTruthy();
    await clicar(enviar());
    expect([de("enviar_pedido").length, campo().value, aviso()]).toEqual([1, "Trocar a vitrine", undefined]);
    await act(async () => foi());
  });

  test("sem conexão, nada é dito: não se sabe quem ainda está aberto", async () => {
    const { emitir } = await comecar({ orgs: DUAS("pessoal"), rascunho: { texto: "Trocar a vitrine", para: ["l1|1", "p1|1"] } });
    await emitir("conexao", { ok: false, erro: "O Herdr fechou." });
    expect(aviso()).toBeUndefined();
    await emitir("conexao", conectado);
    expect(aviso()).toBe("padaria (CTO) é de outra organização e não vai receber.");
  });

  test("líderes abertos só em outra organização", async () => {
    const { emitir } = await comecar({ orgs: DUAS("pessoal"), terminais: [daPadaria], rascunho: { texto: "Oi", para: [] }, projetos: [JARDIM] });
    expect([porque(enviar()), !!central().getByRole("button", { name: "Novo líder: Central" })]).toEqual(["Nenhum líder aberto nesta organização.", true]);
    await digitar("Oi de novo");
    await emitir("terminais", []);
    expect(porque(enviar())).toBe("Nenhum líder aberto no Herdr.");
  });
});
