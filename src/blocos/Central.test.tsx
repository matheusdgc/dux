import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { destino, entregou, mensagem, papel, pedido, run, terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { PedidoDaCentral, Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";
import { esquecerEscritas } from "./EscreverPedido";
import { BLOCOS, type TipoBloco } from "./registro";

/** Um minuto depois de sair o pedido de `exemplos`. Em ms, e o mesmo em segundos. */
const AGORA = 1_060_000, SEG = AGORA / 1000;
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance", "requestAnimationFrame", "cancelAnimationFrame"] });
  workerFalso();
  esquecerEscritas();
});

const loja = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working", status_ms: AGORA - 1000, ...t });
const padaria = (t: Partial<Terminal> = {}) => terminal({ address: "t5", name: "cmo-padaria", template: "cmo", status: "working", status_ms: AGORA - 1000, cwd: "C:/projetos/padaria", ...t });
const nenhum = { texto: "", para: [] as string[] };

interface Inicio { terminais?: Terminal[]; runs?: Run[]; lista?: PedidoDaCentral[]; rascunho?: typeof nenhum; conexao?: unknown; respostas?: Record<string, unknown>; estado?: object; salvo?: object | null }
async function montar({ terminais = [loja()], runs = [], lista = [], rascunho = nenhum, conexao = conectado, respostas = {}, estado = {}, salvo = null }: Inicio = {}) {
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, conexao, terminais, tarefas: { runs, lido_em: SEG }, pedidos: { lista, rascunho, erro: null }, ...estado },
    enviar_pedido: "n0v0",
    ...respostas,
  });
  let tela!: ReturnType<typeof render>;
  await act(async () => { tela = render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={salvo} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return { ...nucleo, ...tela, chegam: (lista: PedidoDaCentral[]) => nucleo.emitir("pedidos", { lista, rascunho, erro: null }) };
}

const central = () => within(screen.getByRole("tabpanel", { name: "Central" }));
const botao = (nome: string | RegExp) => central().getByRole("button", { name: nome });
const semBotao = (nome: string | RegExp) => expect(central().queryByRole("button", { name: nome })).toBeNull();
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const campo = () => central().getByRole<HTMLTextAreaElement>("textbox", { name: "O que você precisa" });
const digitar = (alvo: HTMLElement, value: string) => act(async () => { fireEvent.change(alvo, { target: { value } }); });
const enter = (alvo: HTMLElement, tecla: object = {}) => act(async () => { fireEvent.keyDown(alvo, { key: "Enter", ...tecla }); });
const marcar = (nome: string) => act(async () => { fireEvent.click(central().getByRole("checkbox", { name: nome })); });
const marcados = () => central().getAllByRole<HTMLInputElement>("checkbox").map((c) => c.checked);
/** O motivo escrito, que o leitor de telas lê junto com o botão. */
const porque = (b: HTMLElement) => document.getElementById(b.getAttribute("aria-describedby")!)?.textContent;
const ultimo = <X,>(lista: X[]) => lista[lista.length - 1];
const preso = (b: HTMLElement) => b.getAttribute("aria-disabled") === "true";
const reabrir = async () => {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar Central" })); });
  expect(screen.queryByRole("tabpanel", { name: "Central" })).toBeNull();
  await act(async () => { fireEvent.click(screen.getByTitle("Central")); });
};
/** Os cartões, pelo título, na ordem da tela. */
const titulos = () => central().queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const cartao = (titulo: string) => within(central().getByRole("heading", { level: 3, name: titulo }).closest("li")!);

describe("escrever", () => {
  test("uma caixa por líder vivo: a primeira vez, nenhuma marcada; depois, o último destino", async () => {
    const { unmount } = await montar({ terminais: [loja(), padaria(), padaria({ address: "t6", state: "exited" })] });
    expect(central().getAllByRole("checkbox").map((c) => c.closest("label")!.textContent)).toEqual(["loja (CTO)", "padaria (CMO)"]);
    expect(marcados()).toEqual([false, false]);
    unmount();
    // O Dux fechou e abriu, e o `t9` não existe mais.
    esquecerEscritas();
    await montar({ terminais: [loja(), padaria()], rascunho: { texto: "", para: ["t5|1", "t9|1"] } });
    expect(marcados()).toEqual([false, true]);
  });

  test("dois líderes com o mesmo nome se distinguem pelo terminal", async () => {
    await montar({ terminais: [loja(), loja({ address: "t2", name: "cto-loja-2" })] });
    expect(central().getAllByRole("checkbox").map((c) => c.closest("label")!.textContent)).toEqual(["loja (CTO), cto-loja", "loja (CTO), cto-loja-2"]);
  });

  test("Enter envia aos marcados, o campo esvazia e o foco fica nele; Shift+Enter e o acento em composição não enviam", async () => {
    const { de } = await montar({ terminais: [loja(), padaria()] });
    await marcar("loja (CTO)");
    await marcar("padaria (CMO)");
    await digitar(campo(), " Trocar a vitrine\n");
    campo().focus();
    await enter(campo(), { shiftKey: true });
    await enter(campo(), { isComposing: true });
    expect(de("enviar_pedido")).toEqual([]);
    await enter(campo());
    expect(de("enviar_pedido")).toEqual([{ texto: "Trocar a vitrine", destinos: [
      { terminal: "t1", created_ms: 1, nome: "loja (CTO)", tipo: "CTO", pastas: ["C:/projetos/loja"] },
      { terminal: "t5", created_ms: 1, nome: "padaria (CMO)", tipo: "CMO", pastas: ["C:/projetos/padaria"] },
    ] }]);
    expect(campo().value).toBe("");
    expect(document.activeElement).toBe(campo());
    // O Rust não limpa o rascunho, e o último destino fica marcado para o próximo.
    expect(ultimo(de("salvar_rascunho"))).toEqual({ texto: "", para: ["t1|1", "t5|1"] });
    expect(marcados()).toEqual([true, true]);
    expect(central().getByText("Pedido criado. O cartão dele mostra quando chegar.").getAttribute("role")).toBe("status");
    await digitar(campo(), "O");
    await digitar(campo(), "");
    expect(central().queryByText(/^Pedido criado/)).toBeNull();
  });

  test("o botão que envia é só uma seta, com o nome para leitores de tela e para o mouse", async () => {
    await montar({ rascunho: { texto: "Trocar a vitrine", para: ["t1|1"] }, terminais: [loja({ created_ms: 1 })] });
    const enviar = botao("Enviar: novo pedido");
    expect([enviar.textContent, enviar.title, !!enviar.querySelector("svg"), enviar.dataset.principal]).toEqual(["", "Enviar", true, "true"]);
  });

  test("sem texto ou sem líder, Enviar fica indisponível, com o motivo escrito, e não faz nada", async () => {
    const { de, emitir } = await montar();
    const enviar = botao(/^Enviar/);
    expect([preso(enviar), porque(enviar)]).toEqual([true, "Escreva o pedido e marque um líder."]);
    await digitar(campo(), "Oi");
    expect([preso(enviar), porque(enviar)]).toEqual([true, "Marque pelo menos um líder."]);
    await clicar(/^Enviar/);
    await enter(campo());
    await digitar(campo(), "  \n ");
    await marcar("loja (CTO)");
    expect([preso(enviar), porque(enviar)]).toEqual([true, "Escreva o pedido."]);
    await enter(campo());
    expect(de("enviar_pedido")).toEqual([]);
    await digitar(campo(), "Oi");
    expect([preso(enviar), porque(enviar)]).toEqual([false, "Enter envia. Shift+Enter pula uma linha."]);
    await emitir("terminais", []);
    expect([preso(enviar), porque(enviar)]).toEqual([true, "Nenhum líder aberto no Herdr."]);
    await clicar("Novo líder: Central");
    expect(screen.getByRole("dialog", { name: "Novo líder" })).toBeTruthy();
  });

  test("dois cliques seguidos, ou Enter segurado, enviam uma vez", async () => {
    let chegou!: (id: string) => void;
    const { de } = await montar({ rascunho: { texto: "Oi", para: ["t1|1"] }, respostas: { enviar_pedido: () => new Promise((r) => { chegou = r; }) } });
    await enter(campo(), { repeat: true });
    expect(de("enviar_pedido")).toHaveLength(0);
    act(() => {
      fireEvent.click(botao(/^Enviar/));
      fireEvent.click(botao(/^Enviar/));
      fireEvent.keyDown(campo(), { key: "Enter" });
    });
    await clicar(/^Enviar/);
    expect(de("enviar_pedido")).toHaveLength(1);
    // O que se digitasse agora sumiria junto com o que saiu.
    expect(campo().readOnly).toBe(true);
    await act(async () => chegou("n0v0"));
    await clicar(/^Enviar/);
    await enter(campo());
    expect(de("enviar_pedido")).toHaveLength(1);
    expect(campo().readOnly).toBe(false);
  });

  test("com erro, o texto fica, o motivo aparece e dá para enviar de novo", async () => {
    let falha = true;
    const { de } = await montar({ rascunho: { texto: "Oi", para: ["t1|1"] }, respostas: { enviar_pedido: () => (falha ? Promise.reject("O disco está cheio.") : "n0v0") } });
    await clicar(/^Enviar/);
    expect(campo().value).toBe("Oi");
    expect(central().getByRole("alert").textContent).toContain("O disco está cheio.");
    expect(de("salvar_rascunho")).toEqual([]);
    falha = false;
    await clicar(/^Enviar/);
    expect(campo().value).toBe("");
    expect(central().queryByRole("alert")).toBeNull();
  });

  test("o rascunho volta ao montar, e é salvo 500 ms depois da última tecla, ao sair do campo e ao fechar o bloco", async () => {
    const { de } = await montar({ rascunho: { texto: "Trocar", para: ["t1|1"] } });
    expect([campo().value, marcados()]).toEqual(["Trocar", [true]]);
    await digitar(campo(), "Trocar a");
    await passar(400);
    await digitar(campo(), "Trocar a vitrine");
    await passar(400);
    expect(de("salvar_rascunho")).toEqual([]);
    await passar(100);
    expect(de("salvar_rascunho")).toEqual([{ texto: "Trocar a vitrine", para: ["t1|1"] }]);
    await digitar(campo(), "Trocar a vitrine hoje");
    fireEvent.blur(campo());
    expect(ultimo(de("salvar_rascunho"))).toEqual({ texto: "Trocar a vitrine hoje", para: ["t1|1"] });
    fireEvent.blur(campo());
    expect(de("salvar_rascunho")).toHaveLength(2);
    await digitar(campo(), "Trocar tudo");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar Central" })); });
    expect(ultimo(de("salvar_rascunho"))).toEqual({ texto: "Trocar tudo", para: ["t1|1"] });
  });

  describe("a caixa marcada é sempre do mesmo líder, e não só do mesmo endereço", () => {
    const outro = (created_ms: number | null = 9) => padaria({ address: "t1", created_ms });
    const nadaSai = async (de: (c: string) => unknown[]) => {
      expect(marcados()).toEqual([false]);
      await enter(campo());
      await clicar(/^Enviar/);
      expect(de("enviar_pedido")).toEqual([]);
    };

    test.each([["t1|1"], ["t1"]])("no rascunho que volta: %s", async (para) => {
      const { de } = await montar({ terminais: [outro()], rascunho: { texto: "Trocar a vitrine", para: [para] } });
      await nadaSai(de);
    });

    test("no último destino, ao abrir", async () => {
      const { de } = await montar({ terminais: [outro()], rascunho: { texto: "", para: ["t1|1"] } });
      await digitar(campo(), "Trocar a vitrine");
      await nadaSai(de);
    });

    test("com o Dux aberto, quando o Herdr recomeça", async () => {
      const { de, emitir } = await montar();
      await marcar("loja (CTO)");
      await digitar(campo(), "Trocar a vitrine");
      await emitir("terminais", [outro()]);
      await nadaSai(de);
      expect(porque(botao(/^Enviar/))).toBe("Marque pelo menos um líder.");
    });

    test("um líder sem a hora da criação nunca vem marcado, mas a pessoa pode marcar", async () => {
      const { de, emitir } = await montar({ terminais: [loja({ created_ms: null })], rascunho: { texto: "Oi", para: ["t1", "t1|null"] } });
      expect(marcados()).toEqual([false]);
      await marcar("loja (CTO)");
      await reabrir();
      expect(marcados()).toEqual([false]);
      await marcar("loja (CTO)");
      await emitir("terminais", [outro(null)]);
      await nadaSai(de);
      await emitir("terminais", [loja({ created_ms: null })]);
      await enter(campo());
      expect(de("enviar_pedido")).toHaveLength(1);
    });
  });

  test("o que não deu para guardar continua no campo depois de fechar e abrir o bloco", async () => {
    await montar({ respostas: { salvar_rascunho: () => Promise.reject("O disco está cheio.") } });
    await marcar("loja (CTO)");
    await digitar(campo(), "Trocar a vitrine");
    await passar(500);
    expect(central().getByRole("alert").textContent).toContain("O texto vale até o Dux fechar.");
    await reabrir();
    expect([campo().value, marcados()]).toEqual(["Trocar a vitrine", [true]]);
  });

  test("desmarcar um líder durante um envio vale para o próximo", async () => {
    let chegou!: (id: string) => void;
    const { de } = await montar({ terminais: [loja(), padaria()], rascunho: { texto: "Oi", para: ["t1|1", "t5|1"] }, respostas: { enviar_pedido: () => new Promise((r) => { chegou = r; }) } });
    await enter(campo());
    await marcar("padaria (CMO)");
    await act(async () => chegou("n0v0"));
    expect([campo().value, marcados()]).toEqual(["", [true, false]]);
    expect(ultimo(de("salvar_rascunho"))).toEqual({ texto: "", para: ["t1|1"] });
  });

  test("um líder que fechou antes de um envio não volta marcado no seguinte; os outros continuam", async () => {
    const { de, emitir } = await montar({ terminais: [loja(), padaria()] });
    await marcar("loja (CTO)");
    await marcar("padaria (CMO)");
    await digitar(campo(), "Trocar a vitrine");
    await emitir("terminais", [padaria()]);
    await enter(campo());
    expect(ultimo(de("salvar_rascunho"))).toEqual({ texto: "", para: ["t5|1"] });
    await emitir("terminais", [loja(), padaria()]);
    expect(marcados()).toEqual([false, true]);
    await digitar(campo(), "E o rodapé?");
    await enter(campo());
    expect(de("enviar_pedido").map((d) => (d as { destinos: { terminal: string }[] }).destinos.map((x) => x.terminal))).toEqual([["t5"], ["t5"]]);
  });

  test("um líder marcado que fecha é dito junto do campo enquanto outro vai receber, também com o bloco reaberto", async () => {
    const { emitir } = await montar({ terminais: [loja(), padaria(), padaria({ address: "t6", name: "cmo-jardim", cwd: "C:/projetos/jardim" })] });
    const fechou = () => central().queryByText(/não vai receber\.$|não vão receber\.$/)?.textContent;
    for (const nome of ["loja (CTO)", "padaria (CMO)", "jardim (CMO)"]) await marcar(nome);
    await digitar(campo(), "Trocar a vitrine");
    expect(fechou()).toBeUndefined();
    const jardim = padaria({ address: "t6", name: "cmo-jardim", cwd: "C:/projetos/jardim" });
    await emitir("terminais", [padaria(), jardim]);
    expect(fechou()).toBe("loja (CTO) fechou e não vai receber.");
    expect(central().getByText(/^loja \(CTO\) fechou/).getAttribute("role")).toBe("status");
    await reabrir();
    expect(fechou()).toBe("loja (CTO) fechou e não vai receber.");
    await emitir("terminais", [jardim]);
    expect(fechou()).toBe("loja (CTO) e padaria (CMO) fecharam e não vão receber.");
    // Sem conexão, ninguém sabe quem fechou.
    await emitir("conexao", { ok: false, erro: "O Herdr fechou." });
    expect(fechou()).toBeUndefined();
    await emitir("conexao", conectado);
    await enter(campo());
    expect(fechou()).toBeUndefined();
  });

  test("de um líder que já tinha fechado quando o Dux abriu, não há nome, e nada é dito", async () => {
    await montar({ terminais: [padaria()], rascunho: { texto: "Oi", para: ["t1|1", "t5|1"] } });
    expect(central().queryByText(/não vai receber/)).toBeNull();
  });

  test("um líder que fecha durante o envio já recebeu: nada é dito", async () => {
    await montar({ terminais: [loja(), padaria()], rascunho: { texto: "Oi", para: ["t1|1", "t5|1"] }, respostas: { enviar_pedido: () => new Promise(() => {}) } }).then(async ({ emitir }) => {
      await enter(campo());
      await emitir("terminais", [padaria()]);
    });
    expect(central().queryByText(/não vai receber/)).toBeNull();
  });

  test("o erro de um envio sai quando o texto muda", async () => {
    await montar({ rascunho: { texto: "Oi", para: ["t1|1"] }, respostas: { enviar_pedido: () => Promise.reject("O texto é grande demais.") } });
    await enter(campo());
    expect(central().getByRole("alert").textContent).toContain("O texto é grande demais.");
    await digitar(campo(), "O");
    expect(central().queryByRole("alert")).toBeNull();
  });

  test("fechar e abrir o bloco durante um envio não solta a trava, e o campo esvazia quando ele acaba", async () => {
    let chegou!: (id: string) => void;
    const { de } = await montar({ rascunho: { texto: "Oi", para: ["t1|1"] }, respostas: { enviar_pedido: () => new Promise((r) => { chegou = r; }) } });
    await enter(campo());
    await reabrir();
    await enter(campo());
    expect([de("enviar_pedido").length, campo().readOnly]).toEqual([1, true]);
    await act(async () => chegou("n0v0"));
    expect([campo().value, campo().readOnly]).toEqual(["", false]);
  });

  test("um valor novo do núcleo não mexe no que a pessoa está escrevendo", async () => {
    const { emitir } = await montar();
    await digitar(campo(), "Trocar a vitrine");
    await emitir("pedidos", { lista: [], rascunho: { texto: "Trocar", para: ["t1|1"] }, erro: null });
    expect([campo().value, marcados()]).toEqual(["Trocar a vitrine", [false]]);
  });

  test("sem conexão com o Herdr, Enviar fica indisponível e diz por quê; o texto continua editável", async () => {
    const { de } = await montar({ rascunho: { texto: "Oi", para: ["t1|1"] }, conexao: { ok: false, erro: "O Herdr fechou." } });
    const enviar = botao(/^Enviar/);
    expect([preso(enviar), porque(enviar)]).toEqual([true, "Sem conexão com o Herdr."]);
    await enter(campo());
    expect(de("enviar_pedido")).toEqual([]);
    await digitar(campo(), "Oi de novo");
    expect(campo().value).toBe("Oi de novo");
  });
});

describe("um cartão", () => {
  const LONGO = `Trocar a vitrine\n${"com muito detalhe ".repeat(100)}`;
  const vitrine = (r: Partial<Run> = {}) => run({ run: "vitrine", objetivo: "Vitrine nova", mtime: SEG - 10, pedidos: ["r8d3"], roles: [papel("back")], ...r });
  const doisLideres = (p: Partial<PedidoDaCentral> = {}) => pedido({
    destinos: [destino("r8d3"), destino("k2m9", { terminal: "t5", nome: "padaria (CMO)", tipo: "CMO", pastas: ["C:/projetos/padaria"] })],
    mensagens: [mensagem(1, 1_000_000, ["r8d3", "k2m9"])], ...p,
  });

  test("o título fechado tem até três linhas; aberto, inteiro", async () => {
    await montar({ lista: [pedido({ mensagens: [{ ...mensagem(1, 1_000_000, ["r8d3"]), texto: LONGO }] })] });
    const titulo = botao(/^Trocar a vitrine/);
    expect([titulo.getAttribute("aria-expanded"), !!titulo.querySelector(".cortado")]).toEqual(["false", true]);
    expect(titulo.textContent!.length).toBeLessThan(LONGO.length);
    await act(async () => { fireEvent.click(titulo); });
    expect([titulo.getAttribute("aria-expanded"), titulo.querySelector(".cortado"), titulo.textContent]).toEqual(["true", null, LONGO]);
  });

  test("uma parte por líder, cada uma com o estado e o terminal dela, e uma por tarefa, que abre", async () => {
    const outra = vitrine({ run: "fotos", objetivo: "Fotos novas", mtime: SEG - 20, roles: [entregou("back", { task: null, excerpt: ["Fotos trocadas."] })] });
    await montar({ terminais: [loja(), padaria()], runs: [vitrine(), outra], lista: [doisLideres()] });
    const partes = cartao("Mensagem 1").getAllByRole("group");
    expect(partes.map((p) => p.getAttribute("aria-label"))).toEqual(["loja (CTO)", "padaria (CMO)"]);
    expect(within(partes[0]).getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual(["Vitrine nova", "Fotos novas"]);
    expect(within(partes[1]).getByText("Com o líder")).toBeTruthy();
    expect(within(partes[1]).getByRole("button", { name: /^Terminal: padaria/ })).toBeTruthy();
    expect(central().queryByText("Plano")).toBeNull();
    await clicar("Mensagem 1");
    const tarefa = botao("Fotos novas");
    expect(tarefa.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { fireEvent.click(tarefa); });
    expect(central().getAllByText("Plano")).toHaveLength(1);
  });

  test("com uma tarefa só, abrir o cartão já mostra o que há nela", async () => {
    await montar({ runs: [vitrine({ resumo: { texto: "A vitrine está no ar.", em: SEG, arquivo: "r" }, roles: [entregou("back", { task: null })] })], lista: [pedido()] });
    expect(central().getByText("A vitrine está no ar.").className).toContain("cortado");
    await clicar("Mensagem 1");
    expect(botao("Vitrine nova").getAttribute("aria-expanded")).toBe("true");
    expect(central().getByText("A vitrine está no ar.").closest(".texto")).toBeTruthy();
  });

  test("com várias tarefas, cada uma traz o seu estado, e o motivo fica junto da que falhou", async () => {
    await montar({ runs: [vitrine({ roles: [entregou("back")] }), vitrine({ run: "fotos", objetivo: "Fotos novas", mtime: SEG - 900 })], lista: [pedido()] });
    const [vai, parou] = central().getAllByRole("heading", { level: 4 }).map((h) => h.closest<HTMLElement>(".tarefa-do-pedido")!);
    expect(within(parou).getByText("Falhou")).toBeTruthy();
    expect(within(vai).queryByText("Falhou")).toBeNull();
    expect(cartao("Mensagem 1").getByText(/^parou sem entregar/).closest(".tarefa-do-pedido")).toBe(parou);
  });

  test("a tarefa que o líder fez sozinho, sem papéis: prova a chegada, traz título e resumo, abre, e não vai para Times", async () => {
    const sozinho = vitrine({ roles: [], fora_do_limite: true, resumo: { texto: "A vitrine está no ar.", em: SEG - 10, arquivo: "r" } });
    const lista = [pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"], { estado: "incerto", motivo: "Não deu para saber." })] })];
    const { emitir, de } = await montar({ lista });
    expect(cartao("Mensagem 1").getByText("Não sei se chegou")).toBeTruthy();
    await emitir("tarefas", { runs: [sozinho], lido_em: SEG });
    const c = cartao("Mensagem 1");
    expect(c.getByText("Entregue")).toBeTruthy();
    expect(c.queryByText("Não sei se chegou")).toBeNull();
    expect(c.getByRole("heading", { level: 4, name: "Vitrine nova" })).toBeTruthy();
    expect(c.getByText("A vitrine está no ar.").className).toContain("cortado");
    await clicar("Mensagem 1");
    expect(botao("Vitrine nova").getAttribute("aria-expanded")).toBe("true");
    expect(c.getByText("A vitrine está no ar.").closest(".texto")).toBeTruthy();
    for (const nada of ["O líder não escreveu um resumo.", "O que foi pedido", "O que voltou"]) expect(c.queryByText(nada)).toBeNull();
    // Nem barra de fases nem lista de papéis vazia.
    expect(c.queryAllByRole("list").filter((l) => !l.children.length)).toEqual([]);
    expect(c.queryByRole("list", { name: "Fases" })).toBeNull();
    expect(de("ler_relatorio")).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByTitle("Times")); });
    expect(within(screen.getByRole("tabpanel", { name: "Times" })).queryByText("Vitrine nova")).toBeNull();
  });

  test.each([["fechado", false], ["aberto", true]])("a falta do resumo só é dita com o líder livre, ou sem ele: cartão %s", async (_, aberto) => {
    const { emitir } = await montar({ runs: [vitrine({ resumo: null, roles: [entregou("back", { task: null })] })], lista: [pedido()] });
    if (aberto) await clicar("Mensagem 1");
    const dita = () => !!central().queryByText("O líder não escreveu um resumo.");
    const vistos: unknown[] = [dita()];
    for (const status of ["blocked", "done", "working", "idle", null]) {
      await emitir("terminais", [loja({ status })]);
      vistos.push(dita());
    }
    await emitir("terminais", []);
    expect([...vistos, dita()]).toEqual([false, false, true, false, true, false, true]);
  });

  test("entregue sem resumo: o retorno mais novo, e a falta dita", async () => {
    await montar({ terminais: [loja({ status: "idle" })], runs: [vitrine({ resumo: null, roles: [entregou("back", { excerpt: ["Pronto."] })] })], lista: [pedido()] });
    expect(cartao("Mensagem 1").getByText("O líder não escreveu um resumo.")).toBeTruthy();
    expect(cartao("Mensagem 1").getByText("Pronto.", { exact: false }).textContent).toBe("Back Pronto.");
    expect(cartao("Mensagem 1").getByRole("button", { name: /^Terminal: loja/ })).toBeTruthy();
  });

  test("as mensagens em ordem, com a resposta de cada líder embaixo da sua", async () => {
    await montar({ terminais: [loja(), padaria()], lista: [doisLideres({
      mensagens: [mensagem(1, 1_000_000, ["r8d3", "k2m9"]), mensagem(2, 1_030_000, ["r8d3", "k2m9"])],
      respostas: { "k2m9-1": { texto: "Da padaria, um.", em: 1010 }, "r8d3-2": { texto: "Da **loja**, dois.", em: 1040 }, "r8d3-1": { texto: "Da loja, um.", em: 1020 } },
      visto: 1040,
    })] });
    // Fechado, só a última de cada um, sem as marcas do texto. A padaria ainda deve a da segunda mensagem.
    expect(central().getAllByText(/^Da |Resposta/).map((e) => e.textContent)).toEqual(["Resposta Da loja, dois.", "Resposta", "Resposta a “Mensagem 1” Da padaria, um.", "Resposta a “Mensagem 1”"]);
    await clicar("Mensagem 1");
    const conversa = central().getByRole("list", { name: "Mensagens" });
    expect([...conversa.children].map((li) => li.textContent)).toEqual([
      "loja (CTO), agoraDa loja, um.padaria (CMO), agoraDa padaria, um.",
      "Você, agoraMensagem 2loja (CTO), agoraDa loja, dois.",
    ]);
    expect(central().queryByText("Resposta")).toBeNull();
  });

  test("aberto, um líder que só respondeu não aparece duas vezes", async () => {
    await montar({ lista: [pedido({ respostas: { "r8d3-1": { texto: "Feito.", em: 1050 } } })] });
    expect(cartao("Mensagem 1").getAllByText(/loja \(CTO\)/)).toHaveLength(1);
    await clicar("Mensagem 1");
    expect(cartao("Mensagem 1").getAllByText(/loja \(CTO\)/)).toHaveLength(1);
  });

  test("Não enviado: o motivo, Tentar de novo uma vez só, e o caminho até o pedido do líder", async () => {
    const recusa = { estado: "recusado", motivo: "O líder está esperando você." } as const;
    const parado = loja({ status: "blocked", status_kind: "permission", status_msg: "Bash: npm test", turn: 3 });
    const { de } = await montar({ terminais: [parado], lista: [pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"], recusa)] })] });
    const c = cartao("Mensagem 1");
    expect(c.getByText("Não enviado")).toBeTruthy();
    expect(c.getByText("O líder está esperando você.")).toBeTruthy();
    // Permissão nunca se responde aqui.
    expect(c.getAllByRole("button").map((b) => b.textContent)).toEqual(["Mensagem 1", "Tentar de novo", "Ver o que ele espera", "Falar deste pedido", "Terminal", "Concluir"]);
    act(() => {
      fireEvent.click(botao(/^Tentar de novo/));
      fireEvent.click(botao(/^Tentar de novo/));
    });
    await act(async () => {});
    expect(de("tentar_envio")).toEqual([{ id: "r8d3", n: 1, codigo: "r8d3", vivo: { terminal: "t1", created_ms: 1 } }]);
    await clicar("Ver o que ele espera: loja (CTO), Mensagem 1");
    expect(document.activeElement?.matches("li.pedido[data-chave='t1']")).toBe(true);
  });

  test("Tentar de novo que falha diz por quê, e o cartão continua", async () => {
    await montar({ lista: [pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"], { estado: "recusado", motivo: "Não deu." })] })], respostas: { tentar_envio: () => Promise.reject("O disco está cheio.") } });
    await clicar(/^Tentar de novo/);
    expect(cartao("Mensagem 1").getByRole("alert").textContent).toContain("O disco está cheio.");
    expect(preso(botao(/^Tentar de novo: loja/))).toBe(false);
  });

  test("uma mensagem recusada continua no cartão depois de outra que chegou", async () => {
    await montar({ lista: [pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"], { estado: "recusado", motivo: "Não deu." }), mensagem(2, 1_030_000, ["r8d3"])] })] });
    expect(central().getByText("Não enviado, “Mensagem 1”: Não deu.")).toBeTruthy();
    expect(botao(/^Tentar de novo/)).toBeTruthy();
  });

  test("Não sei se chegou: só o Terminal, nunca Tentar de novo", async () => {
    await montar({ lista: [pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"], { estado: "incerto", motivo: "O Dux fechou antes de saber se chegou." })] })] });
    const c = cartao("Mensagem 1");
    expect(c.getByText("Não sei se chegou")).toBeTruthy();
    expect(c.getByText("O Dux fechou antes de saber se chegou.")).toBeTruthy();
    expect(c.getByRole("button", { name: /^Terminal/ })).toBeTruthy();
    semBotao(/^Tentar de novo/);
  });

  test("a pergunta do líder com o código leva até ela, e nunca a outra quando ela ficou para depois", async () => {
    const pergunta = loja({ status: "blocked", status_kind: "question", status_msg: "answer: [pedido r8d3] Posso publicar? (Sim · Não)", turn: 3 });
    await montar({ terminais: [pergunta], lista: [pedido()] });
    const c = cartao("Mensagem 1");
    expect(c.getByText("Esperando você")).toBeTruthy();
    expect(c.queryByRole("button", { name: /^(Sim|Não)/ })).toBeNull();
    await clicar(/^Ver o que ele espera/);
    expect(document.activeElement?.matches("li.pedido[data-chave='t1']")).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Responder depois/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Central/ })); });
    await clicar(/^Ver o que ele espera/);
    expect(document.activeElement?.matches("li.pedido[data-chave='t1']")).toBe(true);
    expect(document.querySelector(".linha-do-time:has([aria-current])")!.textContent).toContain("para depois");
  });

  describe("com Times e o bloco Esperando você à vista", () => {
    /** Times primeiro: a cópia do pedido no detalhe dele vem antes na página. */
    const tres = ["times", "esperando", "central"];
    const salvo = {
      grid: { orientation: "HORIZONTAL", width: 1500, height: 800, root: { type: "branch", size: 800, data: tres.map((id) => ({ type: "leaf", size: 500, data: { id, views: [id], activeView: id } })) } },
      panels: Object.fromEntries(tres.map((id) => [id, { id, contentComponent: id, title: BLOCOS[id as TipoBloco] }])), activeGroup: "central",
    };
    const pergunta = loja({ status: "blocked", status_kind: "question", status_msg: "answer: [pedido r8d3] Posso publicar? (Sim · Não)", turn: 3 });

    test("Ver o que ele espera leva o foco ao pedido do bloco que abriu, e não à cópia de Times", async () => {
      await montar({ terminais: [pergunta], lista: [pedido()], salvo });
      expect([...document.querySelectorAll("li.pedido[data-chave='t1']")].map((li) => !!li.closest(".times"))).toEqual([true, false]);
      await clicar(/^Ver o que ele espera/);
      const focado = document.activeElement!;
      expect([focado.matches("li.pedido[data-chave='t1']"), !!focado.closest(".times")]).toEqual([true, false]);
    });

    test("o que ficou para depois leva ao título “para depois”, e não à cópia de Times", async () => {
      const rolou = vi.fn();
      Element.prototype.scrollIntoView = function (this: Element) { rolou(this.id); };
      await montar({ terminais: [pergunta], lista: [pedido()], salvo });
      await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: /^Responder depois/ })[0]); });
      await clicar(/^Ver o que ele espera/);
      expect([rolou.mock.calls, document.activeElement!.matches("li.pedido")]).toEqual([[["adiados"]], false]);
    });
  });

  test("um papel de uma tarefa do pedido que espera leva até ele, sem confundir com uma tarefa de nome parecido", async () => {
    const espera = (address: string, name: string) => terminal({ address, name, status: "blocked", status_msg: "answer: Pode?", status_ms: AGORA - 1000, turn: 1, parent: "t1" });
    await montar({
      terminais: [loja(), espera("t2", "vitrine-front-qa-claude"), espera("t3", "vitrine-back-claude")],
      runs: [vitrine(), vitrine({ run: "vitrine-front", pedidos: [], roles: [papel("qa")] })], lista: [pedido()],
    });
    expect(cartao("Mensagem 1").getByText("Esperando você")).toBeTruthy();
    await clicar(/^Ver o que ele espera: loja \(CTO\), Mensagem/);
    expect(document.activeElement?.matches("li.pedido[data-chave='t3']")).toBe(true);
  });

  test("com duas tarefas de mesmo nome esperando, leva até o papel do projeto do pedido", async () => {
    const PADARIA = "C:/projetos/padaria";
    const espera = (t: Partial<Terminal>) => terminal({ name: "vitrine-back-claude", status: "blocked", status_msg: "answer: Pode?", status_ms: AGORA - 1000, ...t });
    await montar({
      terminais: [loja(), padaria(), espera({ address: "t3", parent: "t5", cwd: PADARIA }), espera({ address: "t4", parent: "t1" })],
      runs: [vitrine(), vitrine({ pedidos: [], folder: PADARIA, project: PADARIA, dir: `${PADARIA}/.herdr/runs/vitrine`, cto: { address: "t5" } })], lista: [pedido()],
    });
    await clicar(/^Ver o que ele espera: loja \(CTO\), Mensagem/);
    expect(document.activeElement?.matches("li.pedido[data-chave='t4']")).toBe(true);
  });

  test("Falar deste pedido abre um campo no cartão, que envia uma vez aos líderes abertos e fecha", async () => {
    const { de } = await montar({ terminais: [loja()], lista: [doisLideres()] });
    await digitar(campo(), "outro pedido");
    await passar(500);
    await clicar(/^Falar deste pedido/);
    // A padaria fechou: a mensagem não vai para ela, e isso está dito.
    const fala = () => central().getByRole<HTMLTextAreaElement>("textbox", { name: "Mensagem para loja (CTO)" });
    expect(document.activeElement).toBe(fala());
    await digitar(fala(), "E o rodapé?");
    // Recolher não perde o que foi escrito.
    await clicar(/^Falar deste pedido/);
    await clicar(/^Falar deste pedido/);
    expect(fala().value).toBe("E o rodapé?");
    act(() => {
      fireEvent.keyDown(fala(), { key: "Enter" });
      fireEvent.keyDown(fala(), { key: "Enter" });
    });
    await act(async () => {});
    expect(de("falar_do_pedido")).toEqual([{ id: "r8d3", texto: "E o rodapé?", vivos: { r8d3: { terminal: "t1", created_ms: 1 } } }]);
    expect(central().queryByRole("textbox", { name: /^Mensagem para/ })).toBeNull();
    // Nunca num botão, que o Enter ainda apertado acionaria.
    expect(document.activeElement).toBe(central().getByRole("heading", { level: 3 }).closest("li"));
    // O rascunho do alto é outro.
    expect(de("salvar_rascunho")).toEqual([{ texto: "outro pedido", para: [] }]);
    expect(campo().value).toBe("outro pedido");
  });

  test("com todos os líderes fechados, Falar deste pedido fica indisponível e diz por quê", async () => {
    const { emitir } = await montar({ terminais: [], lista: [pedido()] });
    const falar = botao(/^Falar deste pedido/);
    expect([preso(falar), porque(falar)]).toEqual([true, "Não achei aberto o líder deste pedido."]);
    await clicar(/^Falar deste pedido/);
    expect(central().queryByRole("textbox", { name: /^Mensagem para/ })).toBeNull();
    semBotao(/^Terminal/);
    await emitir("terminais", [loja()]);
    expect(preso(falar)).toBe(false);
    await emitir("conexao", { ok: false, erro: "O Herdr fechou." });
    expect([preso(falar), porque(falar)]).toEqual([true, "Sem conexão com o Herdr."]);
  });

  test("abrir marca como visto até o que ele mostra, e ele não muda de lugar debaixo do mouse", async () => {
    const velho = pedido({ id: "v3m4", criado: 900_000, destinos: [destino("v3m4")], mensagens: [{ ...mensagem(1, 900_000, ["v3m4"]), texto: "Velho" }], respostas: { "v3m4-1": { texto: "Feito.", em: 1050.5 } } });
    const { de, chegam } = await montar({ lista: [pedido(), velho] });
    expect(titulos()).toEqual(["Velho", "Mensagem 1"]);
    expect(cartao("Velho").getByText("Novo")).toBeTruthy();
    expect(cartao("Mensagem 1").queryByText("Novo")).toBeNull();
    await clicar("Velho");
    expect(de("ver_pedido")).toEqual([{ id: "v3m4", ate: 1050.5 }]);
    await chegam([pedido(), { ...velho, visto: 1050.5 }]);
    expect(cartao("Velho").queryByText("Novo")).toBeNull();
    expect(titulos()).toEqual(["Velho", "Mensagem 1"]);
    // Fechado, vai para o lugar dele. Nada novo: não há o que marcar.
    await clicar("Velho");
    expect(titulos()).toEqual(["Mensagem 1", "Velho"]);
    expect(de("ver_pedido")).toHaveLength(1);
    // O líder regravou a resposta.
    await chegam([pedido(), { ...velho, visto: 1050.5, respostas: { "v3m4-1": { texto: "Refeito.", em: 1055 } } }]);
    expect(cartao("Velho").getByText("Novo")).toBeTruthy();
  });

  test("um cartão aberto, ou com um texto por enviar, não sai do lugar quando algo chega", async () => {
    const velho = pedido({ id: "v3m4", criado: 900_000, destinos: [destino("v3m4")], mensagens: [{ ...mensagem(1, 900_000, ["v3m4"]), texto: "Velho" }] });
    const respondido = { ...velho, respostas: { "v3m4-1": { texto: "Feito.", em: 1055 } } };
    const pergunta = loja({ status: "blocked", status_kind: "question", status_msg: "answer: [pedido v3m4] Posso publicar? (Sim · Não)", turn: 3 });
    const { chegam, emitir } = await montar({ lista: [pedido(), velho] });
    expect(titulos()).toEqual(["Mensagem 1", "Velho"]);
    await clicar("Velho");
    await chegam([pedido(), respondido]);
    await emitir("terminais", [pergunta]);
    expect(cartao("Velho").getByText("Esperando você")).toBeTruthy();
    expect(titulos()).toEqual(["Mensagem 1", "Velho"]);
    await clicar("Velho");
    expect(titulos()).toEqual(["Velho", "Mensagem 1"]);
    // Fechado, mas com a pessoa escrevendo nele.
    await emitir("terminais", [loja()]);
    await chegam([pedido(), velho]);
    expect(titulos()).toEqual(["Mensagem 1", "Velho"]);
    await clicar("Falar deste pedido: Velho");
    await digitar(central().getByRole("textbox", { name: /^Mensagem para/ }), "E o rodapé?");
    await chegam([pedido(), respondido]);
    expect(titulos()).toEqual(["Mensagem 1", "Velho"]);
  });

  test("dois líderes de mesmo nome no cartão se distinguem pelo terminal, em cada parte, botão, resposta e campo", async () => {
    const recusa = { estado: "recusado", motivo: "Não deu." } as const;
    await montar({
      terminais: [loja(), loja({ address: "t2", name: "cto-loja-2" })],
      lista: [pedido({
        destinos: [destino("r8d3"), destino("k2m9", { terminal: "t2" })],
        mensagens: [mensagem(1, 1_000_000, ["r8d3", "k2m9"]), mensagem(2, 1_030_000, ["r8d3", "k2m9"], recusa)],
        respostas: { "k2m9-1": { texto: "Feito.", em: 1010 } },
      })],
    });
    const c = cartao("Mensagem 1"), nomes = ["loja (CTO), cto-loja", "loja (CTO), cto-loja-2"];
    expect(c.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(nomes);
    expect(c.getAllByRole("button", { name: /^Tentar de novo/ }).map((b) => b.getAttribute("aria-label"))).toEqual(nomes.map((n) => `Tentar de novo: ${n}, Mensagem 2`));
    await clicar("Mensagem 1");
    expect(within(c.getByRole("list", { name: "Mensagens" })).getByText(nomes[1])).toBeTruthy();
    await clicar(/^Falar deste pedido/);
    expect(c.getByRole("textbox", { name: `Mensagem para ${nomes[0]} e ${nomes[1]}` })).toBeTruthy();
  });

  test("com a pasta do projeto fora do ar, não diz que a tarefa sumiu do disco", async () => {
    const resumos = { "C:\\projetos\\Loja\\.herdr\\runs\\vitrine": { texto: "A vitrine está no ar.", em: 1020, codigo: "r8d3", titulo: "Vitrine nova" } };
    const { emitir } = await montar({ lista: [pedido({ resumos })], estado: { tarefas: { runs: [], ausentes: ["C:/projetos/loja/"], lido_em: SEG } } });
    expect(cartao("Mensagem 1").getByText("A vitrine está no ar.")).toBeTruthy();
    expect(central().queryByText(/não está mais no disco/)).toBeNull();
    await emitir("tarefas", { runs: [], ausentes: ["C:/projetos/loj"], lido_em: SEG });
    expect(central().getByText(/não está mais no disco/)).toBeTruthy();
  });

  test("Tentar de novo sem conexão diz que é por isso", async () => {
    const { emitir } = await montar({ lista: [pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"], { estado: "recusado", motivo: "Não deu." })] })] });
    await emitir("conexao", { ok: false, erro: "O Herdr fechou." });
    const tentar = botao(/^Tentar de novo: loja/);
    expect([preso(tentar), porque(tentar)]).toEqual([true, "Sem conexão com o Herdr."]);
  });

  test("o texto por enviar de um cartão está à vista ao abrir o bloco de novo, sem tomar o foco", async () => {
    await montar({ lista: [pedido()] });
    await clicar(/^Falar deste pedido/);
    await digitar(central().getByRole("textbox", { name: /^Mensagem para/ }), "E o rodapé?");
    await reabrir();
    const fala = central().getByRole<HTMLTextAreaElement>("textbox", { name: /^Mensagem para/ });
    expect(fala.value).toBe("E o rodapé?");
    expect(document.activeElement).not.toBe(fala);
  });

  test("esconder e mostrar o campo do cartão durante um envio não solta a trava", async () => {
    let chegou!: () => void;
    const { de } = await montar({ lista: [pedido()], respostas: { falar_do_pedido: () => new Promise<void>((r) => { chegou = r; }) } });
    const fala = () => central().getByRole<HTMLTextAreaElement>("textbox", { name: /^Mensagem para/ });
    await clicar(/^Falar deste pedido/);
    await digitar(fala(), "E o rodapé?");
    await enter(fala());
    await clicar(/^Falar deste pedido/);
    await clicar(/^Falar deste pedido/);
    await enter(fala());
    expect([de("falar_do_pedido").length, fala().readOnly]).toEqual([1, true]);
    await act(async () => chegou());
    expect(central().queryByRole("textbox", { name: /^Mensagem para/ })).toBeNull();
  });

  test("Falar de um concluído: o campo fecha quando a mensagem sai, mesmo com o cartão já de volta na lista", async () => {
    let chegou!: () => void;
    const feito = pedido({ concluido: AGORA });
    const { chegam } = await montar({ lista: [feito], respostas: { falar_do_pedido: () => new Promise<void>((r) => { chegou = r; }) } });
    await clicar("Mostrar: pedidos concluídos");
    await clicar(/^Falar deste pedido/);
    await digitar(central().getByRole("textbox", { name: /^Mensagem para/ }), "E o rodapé?");
    await enter(central().getByRole("textbox", { name: /^Mensagem para/ }));
    await chegam([pedido()]);
    expect(central().getByRole("textbox", { name: /^Mensagem para/ })).toBeTruthy();
    await act(async () => chegou());
    expect(central().queryByRole("textbox", { name: /^Mensagem para/ })).toBeNull();
  });

  test("fechar e abrir o bloco durante o envio de um cartão: o campo dele também fecha quando a mensagem sai", async () => {
    let chegou!: () => void;
    await montar({ lista: [pedido()], respostas: { falar_do_pedido: () => new Promise<void>((r) => { chegou = r; }) } });
    await clicar(/^Falar deste pedido/);
    await digitar(central().getByRole("textbox", { name: /^Mensagem para/ }), "E o rodapé?");
    await enter(central().getByRole("textbox", { name: /^Mensagem para/ }));
    await reabrir();
    await act(async () => chegou());
    expect(central().queryByRole("textbox", { name: /^Mensagem para/ })).toBeNull();
  });

  test("um texto escondido pela pessoa volta à vista ao abrir o bloco de novo", async () => {
    await montar({ lista: [pedido()] });
    await clicar(/^Falar deste pedido/);
    await digitar(central().getByRole("textbox", { name: /^Mensagem para/ }), "E o rodapé?");
    await clicar(/^Falar deste pedido/);
    expect(central().queryByRole("textbox", { name: /^Mensagem para/ })).toBeNull();
    await reabrir();
    expect(central().getByRole<HTMLTextAreaElement>("textbox", { name: /^Mensagem para/ }).value).toBe("E o rodapé?");
  });

  test("falar de dois pedidos seguidos anuncia os dois", async () => {
    const dois = pedido({ id: "d2es", criado: 990_000, destinos: [destino("d2es")], mensagens: [{ ...mensagem(1, 990_000, ["d2es"]), texto: "Dois" }] });
    await montar({ lista: [pedido(), dois] });
    for (const titulo of ["Mensagem 1", "Dois"]) {
      await clicar(`Falar deste pedido: ${titulo}`);
      await digitar(central().getByRole("textbox", { name: /^Mensagem para/ }), "E o rodapé?");
      await enter(central().getByRole("textbox", { name: /^Mensagem para/ }));
      expect(central().getByText(`Mensagem sobre “${titulo}” criada. O cartão mostra quando ela chegar.`).getAttribute("role")).toBe("status");
    }
  });

  test("concluir dois seguidos anuncia os dois", async () => {
    const dois = pedido({ id: "d2es", criado: 990_000, destinos: [destino("d2es")], mensagens: [{ ...mensagem(1, 990_000, ["d2es"]), texto: "Dois" }] });
    await montar({ lista: [pedido(), dois] });
    await clicar("Concluir: Mensagem 1");
    expect(central().getByText("Pedido “Mensagem 1” concluído. Ele está em Concluídos.").getAttribute("role")).toBe("status");
    await clicar("Concluir: Dois");
    expect(central().getByText("Pedido “Dois” concluído. Ele está em Concluídos.")).toBeTruthy();
  });

  test("Concluir leva a Concluídos, marca como visto e passa o foco ao vizinho; Desfazer traz de volta", async () => {
    const um = pedido({ respostas: { "r8d3-1": { texto: "Feito.", em: 1050 } } });
    const dois = pedido({ id: "d2es", criado: 990_000, destinos: [destino("d2es")], mensagens: [{ ...mensagem(1, 990_000, ["d2es"]), texto: "Dois" }] });
    const { de, chegam } = await montar({ lista: [um, dois] });
    botao("Concluir: Mensagem 1").focus();
    act(() => {
      fireEvent.click(botao("Concluir: Mensagem 1"));
      fireEvent.click(botao("Concluir: Mensagem 1"));
    });
    await act(async () => {});
    expect(de("concluir_pedido")).toEqual([{ id: "r8d3", concluido: true }]);
    expect(de("ver_pedido")).toEqual([{ id: "r8d3", ate: 1050 }]);
    await chegam([{ ...um, concluido: AGORA, visto: 1050 }, dois]);
    expect(titulos()).toEqual(["Dois"]);
    expect(document.activeElement).toBe(central().getByRole("heading", { name: "Dois" }).closest("li"));
    expect(central().getByRole("heading", { name: "Concluídos (1)" })).toBeTruthy();
    await clicar("Mostrar: pedidos concluídos");
    expect(titulos()).toEqual(["Dois", "Mensagem 1"]);
    await clicar("Desfazer: Mensagem 1");
    expect(ultimo(de("concluir_pedido"))).toEqual({ id: "r8d3", concluido: false });
    await chegam([um, dois]);
    expect(titulos()).toEqual(["Mensagem 1", "Dois"]);
  });

  test("uma resposta a um concluído: ele não reabre, a linha de Concluídos diz que há algo novo, e abrir o cartão marca como visto", async () => {
    const feito = pedido({ concluido: 1_020_000, visto: 1010, respostas: { "r8d3-1": { texto: "Feito.", em: 1010 } } });
    const { chegam, de } = await montar({ lista: [feito] });
    expect(central().getByRole("heading", { name: "Concluídos (1)" })).toBeTruthy();
    const novo = { ...feito, respostas: { "r8d3-1": { texto: "Feito. Faltou uma foto.", em: 1050 } } };
    await chegam([novo]);
    expect(central().getByRole("heading", { name: "Concluídos (1) Novo" })).toBeTruthy();
    expect(titulos()).toEqual([]);
    await clicar("Mostrar: pedidos concluídos");
    expect(cartao("Mensagem 1").getByText("Novo")).toBeTruthy();
    await clicar("Mensagem 1");
    expect(de("ver_pedido")).toEqual([{ id: "r8d3", ate: 1050 }]);
    await chegam([{ ...novo, visto: 1050 }]);
    expect(central().getByRole("heading", { name: "Concluídos (1)" })).toBeTruthy();
  });

  test("fechado, uma resposta que a pessoa não viu aparece mesmo se uma tarefa mudou depois; vista, a tarefa basta", async () => {
    const respondido = pedido({ respostas: { "r8d3-1": { texto: "Separei os vasos.", em: 1010 } } });
    const { chegam } = await montar({ runs: [vitrine()], lista: [respondido] });
    expect(cartao("Mensagem 1").getByText("Separei os vasos.")).toBeTruthy();
    await chegam([{ ...respondido, visto: 1010 }]);
    expect(cartao("Mensagem 1").queryByText("Separei os vasos.")).toBeNull();
  });

  test("fechado, toda resposta não lida aparece, na ordem das mensagens e com a mensagem a que responde", async () => {
    const duas = (um: number, dois: number, visto: number) => pedido({
      mensagens: [mensagem(1, 1_000_000, ["r8d3"]), mensagem(2, 1_010_000, ["r8d3"])], visto,
      respostas: { "r8d3-2": { texto: "Dois.", em: dois }, "r8d3-1": { texto: "Um.", em: um } },
    });
    const vistas = () => [...central().getByRole("group", { name: "loja (CTO)" }).querySelectorAll(".retorno")].map((e) => e.textContent).filter((t) => t!.startsWith("Resposta"));
    const { chegam, emitir } = await montar({ lista: [duas(1050, 1020, 1020)] });
    // A de uma mensagem anterior chegou depois da última, que já foi lida.
    expect(vistas()).toEqual(["Resposta a “Mensagem 1” Um."]);
    await chegam([duas(1050, 1020, 0)]);
    expect(vistas()).toEqual(["Resposta a “Mensagem 1” Um.", "Resposta a “Mensagem 2” Dois."]);
    await emitir("tarefas", { runs: [vitrine()], lido_em: SEG });
    expect(vistas()).toHaveLength(2);
    await chegam([duas(1050, 1020, 1020)]);
    expect(vistas()).toEqual(["Resposta a “Mensagem 1” Um."]);
    // Lidas, só a da última mensagem, e só sem uma tarefa mais nova.
    await chegam([duas(1050, 1020, 1050)]);
    expect(vistas()).toEqual([]);
    await emitir("tarefas", { runs: [], lido_em: SEG });
    expect(vistas()).toEqual(["Resposta Dois."]);
    // A última mensagem ainda sem resposta: a que se vê diz que é da anterior.
    for (const visto of [0, 1050]) {
      await chegam([{ ...duas(1050, 1020, visto), respostas: { "r8d3-1": { texto: "Um.", em: 1050 } } }]);
      expect(vistas()).toEqual(["Resposta a “Mensagem 1” Um."]);
    }
  });

  test("um cartão aberto fecha ao ser concluído: uma resposta que vem depois pode ser vista", async () => {
    const um = pedido({ respostas: { "r8d3-1": { texto: "Feito.", em: 1010 } }, visto: 1010 });
    const { chegam, de } = await montar({ lista: [um] });
    await clicar("Mensagem 1");
    await clicar("Concluir: Mensagem 1");
    const tarde = { ...um, concluido: AGORA, respostas: { "r8d3-1": { texto: "Feito, com fotos.", em: 1050 } } };
    await chegam([tarde]);
    await clicar("Mostrar: pedidos concluídos");
    expect(botao("Mensagem 1").getAttribute("aria-expanded")).toBe("false");
    await clicar("Mensagem 1");
    expect(ultimo(de("ver_pedido"))).toEqual({ id: "r8d3", ate: 1050 });
  });

  test.each([["cortado", 90, 1], ["que cabe", 60, 0]])("um título %s, sem mais nada: Mostrar tudo só quando ele esconde algo", async (_, inteira, quantos) => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private mediu: () => void) {}
      observe(el: Element) { if (el.matches("h3 .cortado")) this.mediu(); }
      unobserve() {}
      disconnect() {}
    });
    const altura = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(inteira);
    const visivel = vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(60);
    try {
      await montar({ lista: [pedido()] });
      expect(central().queryAllByRole("button", { name: "Mostrar tudo: Mensagem 1" })).toHaveLength(quantos);
      await clicar("Mensagem 1");
      expect(central().queryAllByRole("button", { name: "Mostrar menos: Mensagem 1" })).toHaveLength(quantos);
    } finally {
      altura.mockRestore();
      visivel.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  test("uma resposta que chega com o cartão aberto é marcada junto da hora dela, até ser vista", async () => {
    const um = pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"]), mensagem(2, 1_030_000, ["r8d3"])], respostas: { "r8d3-1": { texto: "Um.", em: 1010 } }, visto: 1010 });
    const { chegam } = await montar({ lista: [um] });
    await clicar("Mensagem 1");
    const conversa = () => within(cartao("Mensagem 1").getByRole("list", { name: "Mensagens" }));
    expect(conversa().queryByText("Novo")).toBeNull();
    const dois = { ...um, respostas: { ...um.respostas, "r8d3-2": { texto: "Dois.", em: 1050 } } };
    await chegam([dois]);
    expect(conversa().getAllByText("Novo")).toHaveLength(1);
    expect(conversa().getByText("Novo").closest(".resposta")!.textContent).toContain("Dois.");
    await chegam([{ ...dois, visto: 1050 }]);
    expect(conversa().queryByText("Novo")).toBeNull();
  });

  test.each<[string, Partial<PedidoDaCentral>, Run[]]>([
    ["uma resposta", { respostas: { "r8d3-1": { texto: "Feito.", em: 1010 } } }, []],
    ["um resumo", { resumos: { "C:/r/x": { texto: "No ar.", em: 1010, codigo: "r8d3", titulo: "X" } } }, []],
    ["uma tarefa", {}, [vitrine({ roles: [entregou("back", { task: null })] })]],
    ["outra mensagem", { mensagens: [mensagem(1, 1_000_000, ["r8d3"]), mensagem(2, 1_030_000, ["r8d3"])] }, []],
  ])("com %s, Mostrar tudo abre o cartão, Mostrar menos fecha, e o foco fica no botão", async (_, p, runs) => {
    const { de } = await montar({ runs, lista: [pedido(p)] });
    const tudo = botao("Mostrar tudo: Mensagem 1");
    expect(tudo.getAttribute("aria-expanded")).toBe("false");
    tudo.focus();
    await act(async () => { fireEvent.click(tudo); });
    expect(botao("Mensagem 1").getAttribute("aria-expanded")).toBe("true");
    expect(botao("Mostrar menos: Mensagem 1")).toBe(tudo);
    expect([document.activeElement, tudo.getAttribute("aria-expanded")]).toEqual([tudo, "true"]);
    expect(de("ver_pedido")).toHaveLength(p.respostas || p.resumos ? 1 : 0);
    await act(async () => { fireEvent.click(tudo); });
    expect(botao("Mensagem 1").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(tudo);
  });

  test("sem nada além do título, não há Mostrar tudo", async () => {
    await montar({ lista: [pedido()] });
    semBotao(/^Mostrar tudo/);
    await clicar("Mensagem 1");
    semBotao(/^Mostrar menos/);
  });

  test("o que aconteceu com um pedido também se lê na tela, fora da lista que rola", async () => {
    await montar({ lista: [pedido()] });
    await clicar("Concluir: Mensagem 1");
    const linha = central().getByText("Pedido “Mensagem 1” concluído. Ele está em Concluídos.");
    expect([linha.getAttribute("role"), linha.closest(".so-leitor"), linha.closest(".bloco")]).toEqual(["status", null, null]);
  });

  test("um campo Falar vazio não continua aberto quando o cartão muda de lugar ou o bloco reabre", async () => {
    const { chegam } = await montar({ lista: [pedido()] });
    const campos = () => central().queryAllByRole("textbox", { name: /^Mensagem para/ }).length;
    await clicar(/^Falar deste pedido/);
    expect(campos()).toBe(1);
    await reabrir();
    expect(campos()).toBe(0);
    await clicar(/^Falar deste pedido/);
    await chegam([pedido({ concluido: AGORA })]);
    await clicar("Mostrar: pedidos concluídos");
    expect(campos()).toBe(0);
  });

  test.each([["fechado", false], ["aberto", true]])("sem conhecer os terminais, a falta do resumo não é dita: cartão %s", async (_, aberto) => {
    const { emitir } = await montar({ conexao: { ok: false, erro: "O Herdr fechou." }, runs: [vitrine({ resumo: null, roles: [entregou("back", { task: null })] })], lista: [pedido()], estado: { terminais: null } });
    if (aberto) await clicar("Mensagem 1");
    expect(cartao("Mensagem 1").getByText("Entregue")).toBeTruthy();
    expect(central().queryByText("O líder não escreveu um resumo.")).toBeNull();
    await emitir("terminais", []);
    expect(central().getByText("O líder não escreveu um resumo.")).toBeTruthy();
  });

  test("Concluir que falha deixa o cartão e diz por quê", async () => {
    const { de } = await montar({ lista: [pedido()], respostas: { concluir_pedido: () => Promise.reject("O disco está cheio.") } });
    await clicar(/^Concluir/);
    expect(cartao("Mensagem 1").getByRole("alert").textContent).toContain("O disco está cheio.");
    expect(de("ver_pedido")).toEqual([]);
    await clicar(/^Concluir/);
    expect(de("concluir_pedido")).toHaveLength(2);
  });

  test("um run que sumiu, com cópia do resumo, diz isso; num concluído antigo, que o Dux não segue mais, não", async () => {
    const copia = { "C:/r/vitrine": { texto: "A vitrine está no ar.", em: 1020, codigo: "r8d3", titulo: "Vitrine nova" } };
    const antigos = Array.from({ length: 21 }, (_, i) => pedido({
      id: `c${i}`, concluido: 2_000 - i, destinos: [destino(`c${i}`)], mensagens: [{ ...mensagem(1, 1_000, [`c${i}`]), texto: `Concluído ${i}` }],
      resumos: { [`C:/r/${i}`]: { ...copia["C:/r/vitrine"], codigo: `c${i}` } },
    }));
    const { emitir } = await montar({ lista: [pedido({ resumos: copia }), ...antigos] });
    const some = /a tarefa não está mais no disco$/;
    expect(cartao("Mensagem 1").getByText(some)).toBeTruthy();
    expect(cartao("Mensagem 1").getByText("A vitrine está no ar.")).toBeTruthy();
    await clicar("Mostrar: pedidos concluídos");
    expect(cartao("Concluído 19").getByText(some)).toBeTruthy();
    expect(cartao("Concluído 20").queryByText(some)).toBeNull();
    expect(cartao("Concluído 20").getByText("A vitrine está no ar.")).toBeTruthy();
    // No disco, a cópia não aparece ao lado da própria tarefa.
    await emitir("tarefas", { runs: [vitrine({ dir: "C:/r/vitrine" })], lido_em: SEG });
    expect(cartao("Mensagem 1").queryByText(some)).toBeNull();
  });

  test("sem as tarefas e sem o Herdr, os pedidos continuam à vista, e nada diz que uma tarefa sumiu", async () => {
    const copia = { "C:/r/vitrine": { texto: "A vitrine está no ar.", em: 1020, codigo: "r8d3", titulo: "Vitrine nova" } };
    await montar({ lista: [pedido({ resumos: copia })], conexao: { ok: false, erro: "O Herdr fechou." }, estado: { terminais: null, tarefas: { erro: "O herdr-runs não respondeu." } } });
    expect(titulos()).toEqual(["Mensagem 1"]);
    expect(central().queryByText(/não está mais no disco/)).toBeNull();
    expect(central().getAllByRole("alert")).toHaveLength(2);
  });

  test("um cartão que chega não recebe o clique que ia para outro, nos botões que enviam ou concluem", async () => {
    const { de, chegam } = await montar({ lista: [pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"], { estado: "recusado", motivo: "Não deu." })] })], rascunho: { texto: "Oi", para: ["t1|1"] } });
    await clicar(/^Falar deste pedido/);
    // O jsdom não mede: cada botão está onde a ordem dele na página diz.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const top = [...document.querySelectorAll("button")].indexOf(this as HTMLButtonElement) * 40;
      return { left: 0, top, width: 100, height: 30 } as DOMRect;
    });
    const mouse = (nome: string | RegExp) => act(async () => {
      const clique = createEvent.click(botao(nome), { detail: 1 });
      Object.defineProperty(clique, "timeStamp", { value: performance.now() });
      fireEvent(botao(nome), clique);
    });
    const novo = pedido({ id: "n0v0", criado: AGORA, destinos: [destino("n0v0")], mensagens: [{ ...mensagem(1, AGORA, ["n0v0"]), texto: "Chegou" }] });
    await chegam([pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"], { estado: "recusado", motivo: "Não deu." })] }), novo]);
    await passar(100);
    await mouse("Concluir: Mensagem 1");
    await mouse(/^Tentar de novo/);
    expect([de("concluir_pedido"), de("tentar_envio")]).toEqual([[], []]);
    expect(screen.getByText("Espere um instante e clique de novo.")).toBeTruthy();
    await passar(600);
    await mouse("Concluir: Mensagem 1");
    expect(de("concluir_pedido")).toHaveLength(1);
    // Os dois Enviar também têm a trava.
    for (const b of central().getAllByRole("button", { name: /^Enviar/ })) expect(b.dataset.escreve).toBe("true");
  });

  test("duzentos pedidos com um texto enorme sem espaço: nenhum abre nem formata sozinho", async () => {
    const trabalhos = workerFalso();
    const muitos = Array.from({ length: 200 }, (_, i) => pedido({ id: `p${i}`, criado: i, destinos: [destino(`p${i}`)], mensagens: [{ ...mensagem(1, 1_000_000, [`p${i}`]), texto: `${i}${"x".repeat(5000)}` }], respostas: { [`p${i}-1`]: { texto: "y".repeat(5000), em: 1050 } } }));
    await montar({ lista: muitos });
    expect(titulos()).toHaveLength(200);
    expect(trabalhos).toEqual([]);
  });
});

describe("o resto da Central", () => {
  test("sem nenhum pedido, uma frase ensina o que fazer, e o fim diz onde está o que veio do terminal", async () => {
    await montar();
    expect(central().getByText("Escreva o que você precisa e marque um líder: cada pedido vira um cartão aqui, com as respostas e as tarefas dele.")).toBeTruthy();
    expect(central().getByText("As tarefas pedidas no terminal estão em Times.")).toBeTruthy();
    expect(central().queryByText(/^Concluídos/)).toBeNull();
  });

  test("com um herdr-runs de antes dos pedidos, diz que ele precisa ser atualizado", async () => {
    const aviso = "O Dux Herdr precisa ser atualizado para as tarefas e os resumos chegarem aqui.";
    let falha = false;
    const { emitir, de } = await montar({ runs: [run()], respostas: { "plugin:opener|open_url": () => { if (falha) throw "sem navegador"; } } });
    expect(central().getByText(aviso)).toBeTruthy();
    const como = central().getByRole("link", { name: "Como atualizar" });
    await act(async () => { fireEvent.click(como); });
    expect(de("plugin:opener|open_url")).toMatchObject([{ url: "https://github.com/matheusdgc/dux/blob/main/docs/dux-herdr.md#atualizar" }]);
    expect(central().queryByRole("alert")).toBeNull();
    falha = true;
    await act(async () => { fireEvent.click(como); });
    expect(central().getByRole("alert").textContent).toContain("https://github.com/matheusdgc/dux/blob/main/docs/dux-herdr.md#atualizar");
    await emitir("tarefas", { runs: [run({ pedidos: [] })], lido_em: SEG });
    expect(central().queryByText(aviso)).toBeNull();
  });

  test("um líder que espera sem marca aparece no alto, com o botão até o pedido dele", async () => {
    const parado = padaria({ status: "blocked", status_msg: "answer: Qual sabor? (Doce · Salgado)", turn: 3 });
    await montar({ terminais: [loja(), parado], lista: [pedido()] });
    const linha = central().getByText("padaria (CMO) está esperando você");
    expect(linha.compareDocumentPosition(central().getByRole("heading", { level: 3 }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await clicar(/^Ver o que ele espera: padaria/);
    expect(document.activeElement?.matches("li.pedido[data-chave='t5']")).toBe(true);
  });

  test("um problema com o arquivo dos pedidos aparece, e o que se sabe continua", async () => {
    const { emitir } = await montar({ lista: [pedido()] });
    await emitir("pedidos", { lista: [pedido()], rascunho: nenhum, erro: "Não deu para salvar." });
    expect(central().getByRole("alert").textContent).toContain("Não deu para salvar.");
    expect(titulos()).toEqual(["Mensagem 1"]);
  });
});
