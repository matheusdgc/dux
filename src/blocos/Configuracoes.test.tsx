/** O bloco Configurações: as seções numa rolagem só, e o que cada uma faz. Os ajustes de aparência estão em `Aparencia.test.tsx`. */
// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { emit } from "@tauri-apps/api/event";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { duasOrganizacoes, entregou, run, soPessoal, terminal } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { norm } from "../regras/painel";
import type { Organizacoes } from "../tipos";
import { Arranjo } from "./Arranjo";
import { irParaSecao } from "./Configuracoes";

const AGORA = new Date(2026, 11, 22, 10).getTime(), SEG = AGORA / 1000;
let rolouAte: Element[];
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  rolouAte = [];
  Element.prototype.scrollIntoView = function () { rolouAte.push(this); };
});
afterEach(() => vi.restoreAllMocks());

const LOJA = "C:/projetos/loja", PADARIA = "C:/projetos/padaria", JARDIM = "D:/clientes/jardim";
const CTO = "# Time\n\nModo: CTO\n", CMO = "---\narea: marketing\n---\n", FECHE = "Feche o líder deste projeto antes de mover.";
const equipe = (pasta: string, time: string | null = CTO, existe = true) => ({ pasta, time, existe, erro: null });
const lider = (cwd: string) => terminal({ address: "l1", name: "cto-loja", template: "cto", status: "idle", cwd });
const vitrine = run({ run: "vitrine", grupo: "vitrine", objetivo: "vitrine", mtime: SEG - 100, project: LOJA, folder: LOJA, dir: `${LOJA}/.herdr/runs/vitrine`, roles: [entregou("back")], cto: { address: "z9", name: "cto-de-antes" } });

/** O núcleo de mentira: a lista e as organizações mudam como no de verdade, que avisa antes de responder. */
let orgs: Organizacoes, projetos: string[], tirados: Record<string, number>, escritos: string[];
const mover = ({ pasta, id }: { pasta: string; id: string }) => emit("dux://organizacoes", orgs = { ...orgs, projetos: { ...orgs.projetos, [norm(pasta)]: id } });
const tirar = async ({ pasta }: { pasta: string }) => {
  escritos = [...escritos, pasta];
  projetos = projetos.filter((p) => norm(p) !== norm(pasta));
  tirados = { ...tirados, [norm(pasta)]: AGORA };
  await emit("dux://projetos", projetos);
  await emit("dux://tirados", tirados);
};
const devolver = async ({ pasta }: { pasta: string }) => {
  const { [norm(pasta)]: _, ...ficam } = tirados;
  projetos = [...projetos, pasta];
  tirados = ficam;
  await emit("dux://projetos", projetos);
  await emit("dux://tirados", tirados);
};
interface Inicio { organizacoes?: Organizacoes; pastas?: string[]; fora?: string[]; fechada?: boolean; salvo?: unknown; [comando: string]: unknown }
async function montar({ organizacoes = duasOrganizacoes(), pastas = [LOJA, PADARIA, JARDIM], fora = [], estado = {}, fechada, salvo = null, ...respostas }: Inicio = {}) {
  orgs = organizacoes;
  projetos = pastas;
  escritos = fora;
  tirados = Object.fromEntries(fora.map((p, i) => [norm(p), 1000 + i]));
  const nucleo = nucleoFalso({
    estado_atual: () => ({ ...tudoLido, tarefas: { runs: [vitrine], lido_em: SEG }, projetos, tirados, organizacoes: orgs, ...(estado as object) }),
    equipes: () => projetos.map((p) => equipe(p)), projetos_tirados: () => escritos.filter((p) => norm(p) in tirados),
    mover_projeto: mover, tirar_projeto: tirar, devolver_projeto: devolver, ...respostas,
  });
  await act(async () => {
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={salvo} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>);
  });
  if (!fechada) await abrir();
  return nucleo;
}
const doMenu = (nome: string) => clicar(within(screen.getByRole("navigation", { name: "Menu" })).getByRole("button", { name: nome }));
const abrir = () => doMenu("Configurações");
const painel = () => screen.getByRole("tabpanel", { name: "Configurações" });
const bloco = () => within(painel());
const secao = (nome: string) => within(bloco().getByRole("region", { name: nome }));
const clicar = (el: HTMLElement) => act(async () => { el.focus(); fireEvent.click(el); });
const doMouse = (el: Element, detail: number) => act(async () => { fireEvent.click(el, { detail }); });
const parar = () => act(() => vi.advanceTimersByTimeAsync(1000));
const linhas = (nome: string, lista = nome) => secao(nome).queryByRole("list", { name: lista }) ? within(secao(nome).getByRole("list", { name: lista })).getAllByRole("listitem") : [];
const linha = (nome: string, de: string, lista?: string) => linhas(nome, lista).find((l) => l.querySelector("b")!.textContent === de)!;
const botao = (em: HTMLElement, nome: RegExp) => within(em).getByRole("button", { name: nome });

describe("as seções", () => {
  const SECOES = ["Aparência", "Organizações", "Projetos", "Motor", "Memória dos agentes", "Atualização"];
  const nav = () => within(bloco().getByRole("navigation", { name: "Seções" }));
  const atual = () => nav().getAllByRole("button").filter((b) => b.getAttribute("aria-current")).map((b) => b.textContent);

  test("estão todas na mesma rolagem, na ordem da lista", async () => {
    await montar();
    expect(bloco().getByRole("heading", { name: "Configurações" })).toBeTruthy();
    expect(bloco().getByText("Ajustes do Dux neste computador.")).toBeTruthy();
    expect(nav().getAllByRole("button").map((b) => b.textContent)).toEqual(SECOES);
    expect([...painel().querySelectorAll(".corpo > section")].map((s) => s.querySelector("h3")!.textContent)).toEqual(SECOES);
  });

  test("escolher uma rola até ela e leva o foco ao título", async () => {
    await montar();
    for (const nome of ["Projetos", "Aparência"]) {
      await clicar(nav().getByRole("button", { name: nome }));
      const regiao = bloco().getByRole("region", { name: nome });
      expect(rolouAte[rolouAte.length - 1]).toBe(regiao);
      expect(document.activeElement).toBe(within(regiao).getByRole("heading", { name: nome }));
    }
  });

  test("com Configurações fechada, a memória não é conferida; aberta, irParaSecao leva o foco ao título dela", async () => {
    const nucleo = await montar({ fechada: true });
    expect(nucleo.de("ler_memoria")).toHaveLength(0);
    await abrir();
    expect(nucleo.de("ler_memoria")).toHaveLength(1);
    act(() => irParaSecao("memoria"));
    expect(document.activeElement).toBe(bloco().getByRole("heading", { name: "Memória dos agentes" }));
  });

  test("a memória é conferida cada vez que Configurações vem à frente, e uma vez só enquanto não responde", async () => {
    const salvo = tresBlocos(), respostas: ((lida: unknown) => void)[] = [];
    const folha = (salvo.grid.root.data as { data: { views?: string[] } }[])[1];
    folha.data.views = ["times", "configuracoes"];
    salvo.panels.configuracoes = { id: "configuracoes", contentComponent: "configuracoes", title: "Configurações" };
    const nucleo = await montar({ fechada: true, salvo, ler_memoria: () => new Promise((r) => { respostas.push(r); }) });
    const vezes = () => nucleo.de("ler_memoria").length, dito = () => secao("Memória dos agentes").getAllByRole("status").map((s) => s.textContent);
    const responder = (versao: string) => act(async () => respostas[respostas.length - 1]({ estado: "funcionando", versao, esperando: 0 }));
    // O dockview já montou o bloco, atrás de Times.
    expect([screen.queryByRole("tab", { name: /Configurações/ }) !== null, vezes()]).toEqual([true, 0]);
    await abrir();
    act(() => irParaSecao("memoria"));
    expect([vezes(), dito()]).toEqual([1, ["Conferindo…", ""]]);
    await responder("1.0.0");
    expect(document.activeElement).toBe(bloco().getByRole("heading", { name: "Memória dos agentes" }));
    await abrir();
    expect(vezes()).toBe(1);
    await doMenu("Times");
    expect(vezes()).toBe(1);
    await abrir();
    expect([vezes(), dito()]).toEqual([2, ["Funcionando, versão 1.0.0.", "Conferindo…"]]);
    await doMenu("Times");
    await abrir();
    expect(vezes()).toBe(2);
    await responder("2.0.0");
    expect(dito()).toEqual(["Funcionando, versão 2.0.0.", ""]);
  });

  test("rolando, a que está à vista fica marcada", async () => {
    await montar();
    expect(atual()).toEqual(["Aparência"]);
    const corpo = painel().querySelector<HTMLElement>(".corpo")!;
    const rolar = (ate: number) => {
      corpo.querySelectorAll("section").forEach((s, i) => vi.spyOn(s, "getBoundingClientRect").mockReturnValue({ top: 100 + i * 500 - ate } as DOMRect));
      vi.spyOn(corpo, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
      fireEvent.scroll(corpo);
    };
    for (const [ate, nome] of [[400, "Aparência"], [500, "Organizações"], [1100, "Projetos"], [1500, "Motor"], [2000, "Memória dos agentes"], [2500, "Atualização"], [0, "Aparência"]] as const) {
      rolar(ate);
      expect(atual()).toEqual([nome]);
    }
  });
});

describe("Organizações", () => {
  const texto = (l: Element) => l.querySelector("b")!.textContent + ", " + l.querySelector(".menor")!.textContent;
  const lista = () => linhas("Organizações").map(texto);
  const cria = { criar_organizacao: async ({ nome }: { nome: string }) => { await emit("dux://organizacoes", orgs = { ...orgs, lista: [...orgs.lista, { id: "clube", nome, cor: 2 }] }); return "clube"; } };
  const nova = () => secao("Organizações").getByRole("button", { name: /^Nova organização/ });
  const escrever = (valor: string) => act(async () => { fireEvent.change(secao("Organizações").getByRole("textbox", { name: "Nome" }), { target: { value: valor } }); });
  const daSecao = (nome: RegExp) => secao("Organizações").getByRole("button", { name: nome });
  const mudar = (nome: string) => clicar(botao(linha("Organizações", nome), /^Mudar/));

  test("cada uma tem nome, cor e quantos projetos, sem contar as frentes", async () => {
    const frente = `${LOJA}/marketing`;
    await montar({ pastas: [LOJA, PADARIA, frente], equipes: [equipe(LOJA), equipe(PADARIA), equipe(frente, CMO)] });
    expect(lista()).toEqual(["Pessoal, 1 projeto", "Empresa, 1 projeto"]);
    expect(linhas("Organizações").map((l) => l.querySelector<HTMLElement>(".ponto")!.style.background)).toEqual(["var(--projeto-0)", "var(--projeto-1)"]);
    expect(secao("Organizações").getByText("Por enquanto, todas usam as contas deste computador.")).toBeTruthy();
  });

  test("o número muda quando um projeto muda de lugar", async () => {
    await montar();
    expect(lista()).toEqual(["Pessoal, 2 projetos", "Empresa, 1 projeto"]);
    await act(async () => { await mover({ pasta: PADARIA, id: "pessoal" }); });
    expect(lista()).toEqual(["Pessoal, 3 projetos", "Empresa, nenhum projeto"]);
  });

  test("criar: a nova aparece na lista, e a organização da tela não muda", async () => {
    const { de } = await montar(cria);
    await clicar(nova());
    expect(document.activeElement).toBe(secao("Organizações").getByRole("textbox", { name: "Nome" }));
    await escrever("Clube");
    await clicar(daSecao(/^Criar/));
    expect([de("criar_organizacao"), de("escolher_organizacao")]).toEqual([[{ nome: "Clube" }], []]);
    expect(lista()).toEqual(["Pessoal, 2 projetos", "Empresa, 1 projeto", "Clube, nenhum projeto"]);
    expect([!!nova(), document.activeElement!.contains(nova()), document.activeElement === document.body]).toEqual([true, true, false]);
  });

  test("o erro fica junto do campo, com o que a pessoa escreveu, e Voltar desiste", async () => {
    await montar({ criar_organizacao: () => Promise.reject("Já existe uma com esse nome.") });
    await clicar(nova());
    await escrever("Pessoal");
    await clicar(daSecao(/^Criar/));
    const campo = secao("Organizações").getByRole<HTMLInputElement>("textbox", { name: "Nome" });
    expect([campo.value, secao("Organizações").getByRole("alert").textContent, document.activeElement === campo]).toEqual(["Pessoal", "Já existe uma com esse nome.", true]);
    await clicar(daSecao(/^Voltar/));
    expect(secao("Organizações").queryByRole("textbox")).toBeNull();
  });

  test("o nome e a cor", async () => {
    const { de } = await montar();
    await mudar("Empresa");
    const campo = within(linha("Organizações", "Empresa")).getByRole<HTMLInputElement>("textbox", { name: "Nome" });
    expect([campo.value, document.activeElement === campo]).toEqual(["Empresa", true]);
    const cores = within(secao("Organizações").getByRole("radiogroup", { name: "Cor" })).getAllByRole<HTMLInputElement>("radio");
    // A cor tem nome escrito.
    expect(cores.map((r) => [r.closest("label")!.textContent, r.checked])).toEqual(["Verde", "Roxo", "Areia", "Rosa", "Azul", "Oliva", "Coral", "Cinza"].map((nome, i) => [nome, i === 1]));
    await escrever("Trabalho");
    await clicar(cores[4]);
    await clicar(daSecao(/^Salvar/));
    expect(de("mudar_organizacao")).toEqual([{ id: "empresa", nome: "Trabalho", cor: 4 }]);
    expect(secao("Organizações").queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(linha("Organizações", "Empresa"));
  });

  test("apagar pede confirmação, o foco não cai no botão que apaga e depois vai para a vizinha", async () => {
    const { de } = await montar({ organizacoes: duasOrganizacoes(null, {}), apagar_organizacao: () => emit("dux://organizacoes", orgs = soPessoal) });
    await mudar("Empresa");
    await clicar(daSecao(/^Apagar organização/));
    expect([de("apagar_organizacao"), document.activeElement]).toEqual([[], linha("Organizações", "Empresa")]);
    expect(secao("Organizações").getByText("Apagar Empresa?")).toBeTruthy();
    expect(secao("Organizações").getByText("O nome e a cor dela somem. Não dá para desfazer.")).toBeTruthy();
    await clicar(daSecao(/^Voltar/));
    expect(secao("Organizações").getByRole("textbox")).toBeTruthy();
    await clicar(daSecao(/^Apagar organização/));
    await clicar(daSecao(/^Apagar:/));
    expect([de("apagar_organizacao"), lista()]).toEqual([[{ id: "empresa" }], ["Pessoal, 3 projetos"]]);
    expect(document.activeElement).not.toBe(document.body);
  });

  test.each([["Pessoal", "Pessoal não pode ser apagada."], ["Empresa", "Mova os projetos dela antes."]])("apagar fica preso com o motivo: %s", async (nome, motivo) => {
    await montar();
    await mudar(nome);
    const apagar = daSecao(/^Apagar organização/);
    expect([apagar.getAttribute("aria-disabled"), document.getElementById(apagar.getAttribute("aria-describedby")!)!.textContent]).toEqual(["true", motivo]);
    await clicar(apagar);
    expect(secao("Organizações").getByRole("textbox")).toBeTruthy();
  });

  test("o que só o núcleo sabe aparece depois do clique", async () => {
    await montar({ organizacoes: duasOrganizacoes(null, {}), apagar_organizacao: () => Promise.reject("Mova os projetos dela antes.") });
    await mudar("Empresa");
    await clicar(daSecao(/^Apagar organização/));
    await clicar(daSecao(/^Apagar:/));
    expect(secao("Organizações").getByRole("alert").textContent).toBe("Mova os projetos dela antes.");
  });

  test("o segundo clique de um duplo não cai no que tomou o lugar do botão", async () => {
    await montar({ organizacoes: duasOrganizacoes(null, {}) });
    await parar();
    await doMouse(botao(linha("Organizações", "Empresa"), /^Mudar/), 1);
    await doMouse(daSecao(/^Apagar organização/), 2);
    expect(secao("Organizações").getByRole("textbox")).toBeTruthy();
    await doMouse(daSecao(/^Apagar organização/), 1);
    expect(secao("Organizações").getByText("Apagar Empresa?")).toBeTruthy();
  });

  test("um clique que já estava a caminho não envia o formulário, e o segundo de um duplo não cai no que apareceu", async () => {
    const { de } = await montar(cria);
    await clicar(nova());
    await escrever("Clube");
    await parar();
    await doMouse(daSecao(/^Criar/), 2);
    expect(de("criar_organizacao")).toEqual([]);
    await parar();
    await doMouse(daSecao(/^Criar/), 1);
    expect(de("criar_organizacao")).toHaveLength(1);
    await doMouse(nova(), 2);
    expect(secao("Organizações").queryByRole("textbox")).toBeNull();
    await doMouse(nova(), 1);
    expect(secao("Organizações").getByRole("textbox")).toBeTruthy();
  });
});

describe("Projetos", () => {
  test("o caminho fica embaixo do nome: ao lado, ele quebraria um nome curto no meio", () =>
    expect(readFileSync("src/blocos/configuracoes.css", "utf8")).toMatch(/\.configuracoes \.quem-e \{[^}]*display: block;/));

  const nomes = (lista?: string) => linhas("Projetos", lista).map((l) => l.querySelector("b")!.textContent);
  const FORA = "Fora da lista";
  const levar = async (projeto: string, org: string) => {
    await clicar(botao(linha("Projetos", projeto), /^Mover para:/));
    await clicar(botao(linha("Projetos", projeto), new RegExp(`^Mover para ${org}:`)));
  };
  const naTela = (projeto: string) => linha("Projetos", projeto).querySelector(".org")!.textContent;

  test("os de todas as organizações, em ordem de nome, com a pasta e a organização; as frentes não têm linha", async () => {
    const frente = `${LOJA}/marketing`, SITES = ["C:/clienteA/site", "C:/clienteB/site"];
    const pastas = [LOJA, frente, PADARIA, JARDIM, ...SITES];
    await montar({ organizacoes: duasOrganizacoes("pessoal"), pastas, equipes: pastas.map((p) => equipe(p, p === frente ? CMO : CTO, p !== JARDIM)) });
    expect(nomes()).toEqual(["jardim", "loja", "padaria", "site, em clienteA", "site, em clienteB"]);
    expect(linhas("Projetos").map((l) => l.querySelector(".pasta")!.textContent)).toEqual([`${JARDIM}. Não achei esta pasta.`, LOJA, PADARIA, ...SITES]);
    expect([naTela("loja"), naTela("padaria")]).toEqual(["Pessoal", "Empresa"]);
  });

  test("enquanto lê os times não mostra as frentes como projetos; se não deu para ler, mostra o que conhece", async () => {
    let falhar!: (motivo: string) => void;
    await montar({ equipes: () => new Promise((_, nao) => { falhar = nao; }) });
    expect([nomes(), !!secao("Projetos").getByText("Lendo os projetos…")]).toEqual([[], true]);
    await act(async () => falhar("sem acesso"));
    expect(nomes()).toEqual(["jardim", "loja", "padaria"]);
  });

  test("depois de Devolver, as frentes que voltam não viram projetos enquanto o time delas não foi lido", async () => {
    const LONGE = `${LOJA}/app`, frentes = [`${LOJA}/marketing`, LONGE];
    let ler!: (equipes: unknown) => void;
    const { respostas } = await montar({ organizacoes: duasOrganizacoes(null, { [norm(LONGE)]: "empresa" }), pastas: [JARDIM], fora: [LOJA] });
    respostas.equipes = () => new Promise((certo) => { ler = certo; });
    respostas.devolver_projeto = async () => { await emit("dux://projetos", projetos = [JARDIM, LOJA, ...frentes]); await emit("dux://tirados", tirados = {}); };
    await clicar(botao(linha("Projetos", "loja", FORA), /^Devolver/));
    // A de outra organização tem linha própria, também depois.
    const pastas = () => linhas("Projetos").map((l) => l.querySelector(".pasta")!.textContent).sort();
    expect([pastas(), linha("Organizações", "Pessoal").textContent]).toEqual([[LOJA, LONGE, JARDIM], expect.stringContaining("2 projetos")]);
    await act(async () => ler([equipe(JARDIM), equipe(LOJA), ...frentes.map((p) => equipe(p, CMO))]));
    expect(pastas()).toEqual([LOJA, LONGE, JARDIM]);
  });

  test("uma frente de outra organização tem linha própria, com a dela", async () => {
    const frente = `${LOJA}/marketing`, equipes = [equipe(LOJA), equipe(frente, CMO)];
    await montar({ organizacoes: duasOrganizacoes(null, { [norm(frente)]: "empresa" }), pastas: [LOJA, frente], equipes });
    expect(linhas("Projetos").map((l) => [l.querySelector(".pasta")!.textContent, l.querySelector(".org")!.textContent])).toEqual(expect.arrayContaining([[LOJA, "Pessoal"], [frente, "Empresa"]]));
  });

  test("com uma organização na tela, o de outra também sai e muda com Desfazer, que fica quando a tela troca", async () => {
    await montar({ organizacoes: duasOrganizacoes("pessoal") });
    const desfazer = () => secao("Projetos").queryByRole("button", { name: "Desfazer: padaria" });
    await clicar(botao(linha("Projetos", "padaria"), /^Tirar da lista/));
    expect(document.activeElement).toBe(desfazer());
    await clicar(desfazer()!);
    await levar("padaria", "Pessoal");
    expect(desfazer()).toBeTruthy();
    await act(() => emit("dux://organizacoes", orgs = { ...orgs, na_tela: "empresa" }));
    expect(desfazer()).toBeTruthy();
  });

  test("mover: a linha fica, com a organização nova, o foco no botão e o Desfazer", async () => {
    const { de } = await montar({ desfazer_mover: () => emit("dux://organizacoes", orgs = duasOrganizacoes()) });
    await levar("loja", "Empresa");
    expect([de("mover_projeto"), naTela("loja")]).toEqual([[{ pasta: LOJA, id: "empresa" }], "Empresa"]);
    expect(document.activeElement).toBe(botao(linha("Projetos", "loja"), /^Mover para:/));
    expect(secao("Projetos").getByText(/loja foi para Empresa\./)).toBeTruthy();
    await clicar(secao("Projetos").getByRole("button", { name: "Desfazer: loja" }));
    expect([de("desfazer_mover"), naTela("loja")]).toEqual([[{ pasta: LOJA, antes: {} }], "Pessoal"]);
  });

  test("com um líder aberto, Mover para fica preso, com o motivo, e Tirar da lista não aparece", async () => {
    const { de, emitir } = await montar({ estado: { terminais: [lider(LOJA)] } });
    const preso = botao(linha("Projetos", "loja"), /^Mover para/);
    expect([preso.getAttribute("aria-disabled"), document.getElementById(preso.getAttribute("aria-describedby")!)!.textContent]).toEqual(["true", FECHE]);
    await clicar(preso);
    expect(within(linha("Projetos", "loja")).queryAllByRole("button")).toEqual([preso]);
    expect(botao(linha("Projetos", "padaria"), /^Mover para/).getAttribute("aria-disabled")).not.toBe("true");
    await emitir("terminais", []);
    expect(within(linha("Projetos", "loja")).queryAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-disabled") === "true"])).toEqual([["Mover para", false], ["Tirar da lista", false]]);
    expect(de("mover_projeto")).toEqual([]);
  });

  test("com uma organização só não há para onde mover; sem conexão, a lista fica e diz por que falta o resto", async () => {
    const { emitir } = await montar({ organizacoes: soPessoal, fora: ["C:/projetos/horta"] });
    const botoes = () => [...new Set(linhas("Projetos").flatMap((l) => within(l).queryAllByRole("button")).map((b) => b.textContent))];
    expect(botoes()).toEqual(["Tirar da lista"]);
    await emitir("organizacoes", duasOrganizacoes());
    expect(botoes()).toEqual(["Mover para", "Tirar da lista"]);
    await emitir("conexao", { ok: false, erro: "caiu" });
    expect([botoes(), nomes()]).toEqual([[], ["jardim", "loja", "padaria"]]);
    expect(secao("Projetos").getByText("Sem conexão com o Herdr. Para mover ou tirar um projeto, abra o Herdr.")).toBeTruthy();
    // Devolver não depende dele.
    expect(botao(linha("Projetos", "horta", FORA), /^Devolver/)).toBeTruthy();
  });

  test("tirar leva o projeto para Fora da lista, e o foco para o Desfazer", async () => {
    const { de } = await montar();
    expect(secao("Projetos").queryByRole("heading", { name: FORA })).toBeNull();
    await clicar(botao(linha("Projetos", "padaria"), /^Tirar da lista/));
    expect([de("tirar_projeto"), nomes(), nomes(FORA)]).toEqual([[{ pasta: PADARIA }], ["jardim", "loja"], ["padaria"]]);
    expect(document.activeElement).toBe(secao("Projetos").getByRole("button", { name: "Desfazer: padaria" }));
    // Fica preso no alto: sem isso, o foco levaria a rolagem para lá.
    expect(document.activeElement!.closest(".desfazer[data-foi]")).toBeTruthy();
    await clicar(document.activeElement as HTMLElement);
    expect([de("devolver_projeto"), nomes()]).toEqual([[{ pasta: PADARIA }], ["jardim", "loja", "padaria"]]);
  });

  test("Fora da lista mostra cada pasta como estava escrita, e as frentes que saíram junto não têm linha", async () => {
    const fora = ["C:/projetos/Horta", "C:/projetos/Horta/marketing", "C:/projetos/doca"];
    await montar({ fora, estado: { tirados: { "c:/projetos/horta": 5, "c:/projetos/horta/marketing": 5, "c:/projetos/doca": 6 } }, projetos_tirados: fora });
    expect(linhas("Projetos", FORA).map((l) => l.querySelector(".pasta")!.textContent)).toEqual(["C:/projetos/doca", "C:/projetos/Horta"]);
  });

  test("um que sai agora também aparece como estava escrito", async () => {
    await montar({ pastas: ["C:/Projetos/Ateliê"] });
    await clicar(botao(linha("Projetos", "Ateliê"), /^Tirar da lista/));
    expect([nomes(FORA), linhas("Projetos", FORA)[0].querySelector(".pasta")!.textContent]).toEqual([["Ateliê"], "C:/Projetos/Ateliê"]);
  });

  test("um projeto na raiz de um disco também volta", async () => {
    const { de } = await montar({ fora: ["D:\\"] });
    await clicar(botao(linha("Projetos", "D:", FORA), /^Devolver/));
    expect(de("devolver_projeto")).toEqual([{ pasta: "D:\\" }]);
  });

  test("Devolver um não apaga o Desfazer de outro, nem o motivo de um que não foi", async () => {
    const { respostas, de } = await montar({ fora: ["C:/projetos/doca", "C:/projetos/horta"] });
    await levar("loja", "Empresa");
    respostas.mover_projeto = () => Promise.reject(FECHE);
    await levar("padaria", "Pessoal");
    await clicar(botao(linha("Projetos", "doca", FORA), /^Devolver/));
    expect([!!secao("Projetos").getByRole("button", { name: "Desfazer: loja" }), within(linha("Projetos", "padaria")).getByRole("alert").textContent]).toEqual([true, FECHE]);
    await clicar(botao(linha("Projetos", "jardim"), /^Tirar da lista/));
    await clicar(botao(linha("Projetos", "horta", FORA), /^Devolver/));
    await clicar(secao("Projetos").getByRole("button", { name: "Desfazer: jardim" }));
    expect(de("devolver_projeto").map(({ pasta }) => pasta)).toEqual(["C:/projetos/doca", "C:/projetos/horta", JARDIM]);
  });

  test("Devolver traz o projeto de volta, e o foco vai para o vizinho; sem vizinho, para o título", async () => {
    const { de } = await montar({ fora: ["C:/projetos/doca", "C:/projetos/horta"] });
    await clicar(botao(linha("Projetos", "doca", FORA), /^Devolver/));
    expect([de("devolver_projeto"), nomes(), nomes(FORA)]).toEqual([[{ pasta: "C:/projetos/doca" }], ["doca", "jardim", "loja", "padaria"], ["horta"]]);
    expect(document.activeElement).toBe(linha("Projetos", "horta", FORA));
    await clicar(botao(linha("Projetos", "horta", FORA), /^Devolver/));
    expect(secao("Projetos").queryByRole("heading", { name: FORA })).toBeNull();
    expect(document.activeElement).toBe(secao("Projetos").getByRole("heading", { name: "Projetos" }));
  });

  test("o que não deu para devolver diz por quê, e não vira um aviso de que ele acabou de sair", async () => {
    await montar({ fora: ["C:/projetos/doca"], devolver_projeto: () => Promise.reject("Disco cheio.") });
    await clicar(botao(linha("Projetos", "doca", FORA), /^Devolver/));
    expect(secao("Projetos").getByRole("alert").textContent).toContain("Disco cheio.");
    expect(secao("Projetos").queryByText(/saiu da lista/)).toBeNull();
  });

  test("um clique que já estava a caminho não vale em nenhum dos que escrevem", async () => {
    const { de } = await montar({ fora: ["C:/projetos/doca"] });
    await clicar(botao(linha("Projetos", "loja"), /^Mover para:/));
    await parar();
    for (const el of [botao(linha("Projetos", "loja"), /^Mover para Empresa/), botao(linha("Projetos", "loja"), /^Tirar/), botao(linha("Projetos", "doca", FORA), /^Devolver/)]) await doMouse(el, 2);
    expect(["mover_projeto", "tirar_projeto", "devolver_projeto"].flatMap(de)).toEqual([]);
    expect(screen.getByText("Espere um instante e clique de novo.")).toBeTruthy();
  });

  describe("com Times aberto ao lado", () => {
    const times = () => within(screen.getByRole("tabpanel", { name: "Times" }));
    const irParaTimes = () => clicar(within(screen.getByRole("navigation", { name: "Menu" })).getByRole("button", { name: /^Times$/ }));
    const deTimes = async (nome: RegExp) => clicar(times().getByRole("button", { name: nome }));

    test("a recusa de um não fica no outro, nem depois de o projeto ir para outro lugar", async () => {
      const clube = duasOrganizacoes();
      clube.lista = [...clube.lista, { id: "clube", nome: "Clube", cor: 2 }];
      const { respostas } = await montar({ organizacoes: clube, mover_projeto: () => { throw FECHE; } });
      await irParaTimes();
      await deTimes(/^Mover para: loja/);
      await deTimes(/^Mover para Empresa: loja/);
      expect([times().getByRole("alert").textContent, secao("Projetos").queryByRole("alert")]).toEqual([FECHE, null]);
      respostas.mover_projeto = mover;
      await levar("loja", "Clube");
      expect([times().queryByRole("alert"), times().queryByRole("button", { name: /^Desfazer/ })]).toEqual([null, null]);
      expect(secao("Projetos").getByRole("button", { name: "Desfazer: loja" })).toBeTruthy();
    });

    test("um Desfazer que deixou de valer some, e a mudança salva num tira do outro o aviso de que podia se perder", async () => {
      const { respostas } = await montar({ mover_projeto: async (d: Parameters<typeof mover>[0]) => { await mover(d); throw "Disco cheio."; } });
      await irParaTimes();
      await deTimes(/^Mover para: loja/);
      await deTimes(/^Mover para Empresa: loja/);
      expect([times().getByRole("alert").textContent, !!times().getByRole("button", { name: "Desfazer: loja" })]).toEqual([expect.stringContaining("Disco cheio."), true]);
      respostas.mover_projeto = mover;
      await levar("loja", "Pessoal");
      expect([times().queryByRole("alert"), times().queryByRole("button", { name: /^Desfazer/ })]).toEqual([null, null]);
    });
  });
});

describe("Atualização", () => {
  const versao = (nova: string | null, erro: string | null = null) => ({ atual: "0.7.0", nova, erro });
  const procurar = () => clicar(secao("Atualização").getByRole("button", { name: /^Procurar atualização/ }));

  test("diz a versão e o que achou, e saiu do menu Blocos", async () => {
    const nucleo = await montar({ procurar_atualizacao: versao(null) });
    expect(secao("Atualização").getByText("Versão 0.7.0")).toBeTruthy();
    expect(document.getElementById("menu-blocos")!.textContent).not.toContain("atualização");
    expect(secao("Atualização").queryByRole("button", { name: /^Atualizar para/ })).toBeNull();
    await procurar();
    expect(secao("Atualização").getByText("Este é o mais novo.")).toBeTruthy();
    nucleo.respostas.procurar_atualizacao = versao(null, "sem rede");
    await procurar();
    expect(secao("Atualização").getByText("Não deu para procurar. sem rede")).toBeTruthy();
  });

  test("com uma nova, o botão está ali e na barra de baixo, e o que um faz o outro mostra", async () => {
    const nucleo = await montar({ procurar_atualizacao: versao(null), atualizar: () => new Promise(() => {}) });
    nucleo.respostas.procurar_atualizacao = versao("0.8.0");
    await procurar();
    expect(secao("Atualização").getByText("A 0.8.0 está pronta.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Atualizar para 0\.8\.0/ })).toHaveLength(2);
    await clicar(secao("Atualização").getByRole("button", { name: /^Atualizar para/ }));
    expect([nucleo.de("atualizar").length, screen.getAllByRole("button", { name: /^Baixando/ }).length]).toEqual([1, 2]);
  });

  test("a resposta acompanha o que o Dux acha depois, sozinho", async () => {
    const nucleo = await montar({ procurar_atualizacao: versao(null) });
    const sozinho = async (nova: string) => { nucleo.respostas.procurar_atualizacao = versao(nova); await act(() => vi.advanceTimersByTimeAsync(6 * 3600 * 1000)); };
    const dito = () => ["Este é o mais novo.", "A 0.8.0 está pronta.", "A 0.9.0 está pronta."].filter((frase) => secao("Atualização").queryByText(frase));
    await procurar();
    expect(dito()).toEqual(["Este é o mais novo."]);
    await sozinho("0.8.0");
    expect(dito()).toEqual(["A 0.8.0 está pronta."]);
    await sozinho("0.9.0");
    expect(dito()).toEqual(["A 0.9.0 está pronta."]);
  });

  test("a que falha diz o motivo na seção", async () => {
    await montar({ procurar_atualizacao: versao("0.8.0"), atualizar: () => Promise.reject("sem rede") });
    await clicar(secao("Atualização").getByRole("button", { name: /^Atualizar para/ }));
    expect(secao("Atualização").getByText("Não deu para atualizar. sem rede")).toBeTruthy();
  });
});
