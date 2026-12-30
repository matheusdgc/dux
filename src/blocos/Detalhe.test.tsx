// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { entregou, papel, pendente, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";
import { esquecerEscritas } from "./EscreverPedido";
import { BLOCOS } from "./registro";

const AGORA = new Date(2026, 11, 22, 10).getTime(), SEG = AGORA / 1000;
const ONTEM = new Date(2026, 11, 21, 18, 40).getTime() / 1000;
beforeEach(() => void vi.useFakeTimers({ now: AGORA }));
afterEach(() => {
  esquecerEscritas();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working" });
const doCto = { cto: { address: "t1", name: "cto-loja" } };
const pronta = run({ run: "vitrine", grupo: "vitrine", objetivo: "Trocar a vitrine", mtime: SEG - 600, roles: [entregou("back", { report_em: SEG - 600, excerpt: ["Vitrine nova no ar."] })], ...doCto });
const login = run({ objetivo: "Arrumar o login", mtime: SEG - 300, roles: [papel("front"), papel("back")], ...doCto });
const front = (t: Partial<Terminal> = {}) => terminal({ address: "t2", name: "login-front-claude", parent: "t1", status: "working", status_ms: AGORA - 300_000, ...t });
const pergunta = { status: "blocked", status_ms: AGORA - 120_000, status_kind: "question", status_msg: "answer: Qual cor? (Azul (recomendada) · Verde)" };
const LOGIN = "c:/projetos/loja|login", VITRINE = "c:/projetos/loja|vitrine";

/** Só o bloco Times na janela. */
const soTimes = { grid: { orientation: "HORIZONTAL", width: 1000, height: 800, root: { type: "branch", size: 800, data: [{ type: "leaf", size: 1000, data: { id: "times", views: ["times"], activeView: "times" } }] } }, panels: { times: { id: "times", contentComponent: "times", title: BLOCOS.times } }, activeGroup: "times" };

async function montar({ runs = [pronta, login], terminais = [cto, front()], emAndamento, ...respostas }: { runs?: Run[]; terminais?: Terminal[]; emAndamento?: string[]; [comando: string]: unknown } = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais, tarefas: { runs, lido_em: SEG } }, marcar_visto: ({ ate }: { ate: number }) => ate, ler_relatorio: "", enviar_pedido: "r8d3", ...respostas });
  await act(async () => {
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}} ultimaVisita={ONTEM} emAndamento={emAndamento}><Arranjo salvo={soTimes} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>);
  });
  return nucleo;
}
const bloco = () => within(screen.getByRole("tabpanel", { name: "Times" }));
const linhas = () => [...document.querySelectorAll<HTMLElement>(".linha-do-time")];
const chaves = () => linhas().map((l) => l.dataset.chave);
const linha = (chave: string) => linhas().find((l) => l.dataset.chave === chave)!;
const atuais = () => linhas().filter((l) => l.querySelector("[aria-current=true]")).map((l) => l.dataset.chave);
const detalhe = () => within(bloco().getByRole("region", { name: "Tarefa escolhida" }));
const nome = () => detalhe().queryByRole("heading", { level: 2 })?.textContent;
const escolher = (chave: string) => act(async () => {
  const botao = linha(chave).querySelector("button")!;
  botao.focus();
  fireEvent.click(botao);
});
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(bloco().getByRole("button", { name: nome })); });
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A leitura muda o que conta como visto, e isso leva outro segundo. */
const olhar = async () => {
  await passar(1000);
  await passar(1000);
};
const campo = () => detalhe().getByRole("textbox") as HTMLTextAreaElement;
const digitar = (texto: string) => act(async () => { fireEvent.change(campo(), { target: { value: texto } }); });
const ESCOLHA = "Escolha uma tarefa na lista.";

describe("a sigla da tarefa", () => {
  const comSigla = { ...login, sigla: "login-R05.2-261222", descricao: "Arrumar o login\nEtapas: Construção" };
  const daSigla = () => detalhe().getByRole("button", { name: "login-R05.2-261222" });

  test("é o nome na lista e no detalhe, com a descrição no mouse em cima; sem ela, continua o objetivo", async () => {
    await montar({ runs: [pronta, comSigla] });
    await escolher(LOGIN);
    expect([linha(VITRINE).querySelector("b")!.textContent, linha(LOGIN).querySelector("b")!.textContent, nome()])
      .toEqual(["Trocar a vitrine", "login-R05.2-261222", "login-R05.2-261222"]);
    expect(linha(LOGIN).querySelector("button")!.title).toBe("login-R05.2-261222\nArrumar o login\nEtapas: Construção");
    expect(daSigla().title).toContain("Arrumar o login\nEtapas: Construção\nClique para copiar");
  });

  test("um clique copia e diz se deu certo", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("não"));
    vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
    await montar({ runs: [comSigla] });
    await act(async () => { fireEvent.click(daSigla()); });
    expect(writeText).toHaveBeenCalledWith("login-R05.2-261222");
    expect(detalhe().getByText("Copiada")).toBeTruthy();
    await passar(1500);
    expect(detalhe().queryByText("Copiada")).toBeNull();
    await act(async () => { fireEvent.click(daSigla()); });
    expect(detalhe().getByText("Não copiou")).toBeTruthy();
  });
});

describe("a escolha é da pessoa", () => {
  test("a primeira linha já vem escolhida; escolher outra mostra o detalhe dela, e só ela é a atual", async () => {
    await montar();
    expect([chaves(), atuais(), nome()]).toEqual([[VITRINE, LOGIN], [VITRINE], "Trocar a vitrine"]);
    await escolher(LOGIN);
    expect([atuais(), nome()]).toEqual([[LOGIN], "Arrumar o login"]);
    expect(bloco().queryByRole("heading", { name: "Trocar a vitrine" })).toBeNull();
  });

  test("um pedido que chega em outra tarefa muda a ordem da lista, e nem o detalhe nem o foco saem do lugar", async () => {
    const padaria = run({ run: "forno", grupo: "forno", objetivo: "Trocar o forno", mtime: SEG - 900, roles: [papel("back")], ...doCto });
    const { emitir } = await montar({ runs: [pronta, padaria, login] });
    const antes = chaves();
    await escolher(antes[1]!);
    const [quem, focado] = [nome(), document.activeElement];
    expect(focado?.closest("li")).toBe(linha(antes[1]!));
    await emitir("terminais", [cto, front({ name: `${antes[2] === LOGIN ? "login" : "forno"}-back-claude`, ...pergunta })]);
    expect(chaves()).toEqual([antes[2], antes[0], antes[1]]);
    expect([nome(), atuais(), document.activeElement === focado]).toEqual([quem, [antes[1]], true]);
    // Nem com a pessoa escrevendo.
    campo().focus();
    await emitir("terminais", [cto, front()]);
    expect([nome(), document.activeElement === campo()]).toEqual([quem, true]);
  });

  test("a escolhida some com Marcar como visto; ela volta, e o que estava escrito no campo também", async () => {
    const { emitir } = await montar();
    await digitar("Ficou ótimo.");
    await clicar(/^Marcar como visto/);
    expect([chaves(), atuais(), nome(), detalhe().getByText(ESCOLHA).tagName]).toEqual([[LOGIN], [], undefined, "P"]);
    await emitir("tarefas", { runs: [run({ ...pronta, mtime: SEG + 5, roles: [papel("back")] }), login], lido_em: SEG + 5 });
    expect([atuais(), nome(), campo().value]).toEqual([[VITRINE], "Trocar a vitrine", "Ficou ótimo."]);
  });

  test("sem nenhuma linha não há o que escolher; a primeira que chega é escolhida", async () => {
    const { emitir } = await montar({ runs: [] });
    expect(bloco().queryByText(ESCOLHA)).toBeNull();
    await emitir("tarefas", { runs: [login], lido_em: SEG });
    expect(nome()).toBe("Arrumar o login");
  });

  test("antes de as tarefas chegarem, um pedido já aparece e se responde, mas não vira a escolha", async () => {
    const { emitir } = await montar({ terminais: [cto, front(pergunta)], estado_atual: { ...tudoLido, terminais: [cto, front(pergunta)], tarefas: null } });
    expect([bloco().getByRole("region", { name: "Outros agentes" }).textContent, atuais()]).toEqual([expect.stringContaining("esperando você"), []]);
    await emitir("tarefas", { runs: [login], lido_em: SEG });
    expect([chaves(), atuais()]).toEqual([[LOGIN], [LOGIN]]);
  });
});

describe("o pedido no detalhe", () => {
  /** De quem é cada pedido. */
  const quem = () => [...document.querySelectorAll(".detalhe .pedido h3")].map((h) => h.textContent);

  test("com um complemento, dois pedidos do mesmo papel dizem de que tarefa são", async () => {
    const tela = run({ ...login, run: "login-tela", objetivo: "Trocar a tela", dir: "C:/projetos/loja/.herdr/runs/login-tela", mtime: SEG - 200, roles: [papel("front")] });
    await montar({ runs: [login, tela], terminais: [cto, front(pergunta), front({ address: "t3", name: "login-tela-front-claude", ...pergunta })] });
    expect(quem().sort()).toEqual(["Arrumar o login, Front", "Trocar a tela, Front"]);
  });

  test("clicar no texto dele não faz nada: só o botão abre o terminal", async () => {
    await montar({ terminais: [cto, front(pergunta)] });
    await act(async () => { fireEvent.click(detalhe().getByText("Qual cor?")); });
    expect([screen.getAllByRole("tab").length, document.querySelector(".detalhe .pedido.abre")]).toEqual([1, null]);
    expect(detalhe().getByRole("button", { name: /^Abrir terminal/ })).toBeTruthy();
  });

  test("uma parte da tarefa que quebra diz isso, e a lista, o pedido e o campo seguem de pé", async () => {
    // O React registra todo erro que um limite segura.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { de } = await montar({ runs: [pronta, { ...login, etapas: "Construção" as never }], terminais: [cto, front(pergunta)], responder_opcao: { enviado: true, incerto: false, motivo: null } });
    expect([chaves(), detalhe().getByRole("alert").textContent, !!campo()]).toEqual([[LOGIN, VITRINE], expect.stringContaining("Não deu para mostrar os detalhes desta tarefa."), true]);
    await clicar(/^Verde/);
    expect(de("responder_opcao")).toHaveLength(1);
    // O erro não acompanha a pessoa para outra tarefa.
    await escolher(VITRINE);
    expect(detalhe().queryByRole("alert")).toBeNull();
  });

  test("a resposta manda o mesmo comando do bloco Esperando você, e o segundo clique não manda nada", async () => {
    const { de } = await montar({ terminais: [cto, front(pergunta)], responder_opcao: { enviado: true, incerto: false, motivo: null } });
    // A hora é a da espera, e não a da tarefa.
    expect([linha(LOGIN).textContent, linha(LOGIN).querySelector(".hora")!.textContent]).toEqual([expect.stringContaining("Front espera você"), "há 2 min"]);
    expect([nome(), detalhe().getByText("Qual cor?").className]).toEqual(["Arrumar o login", "pergunta"]);
    const azul = "Azul (recomendada): Front, Arrumar o login, loja (CTO)";
    await clicar(azul);
    await clicar(azul);
    await clicar(/^Verde/);
    expect(de("responder_opcao")).toEqual([{ terminal: "t2", numero: 1, rotulo: "Azul (recomendada)", pedido: expect.anything() }]);
    expect(detalhe().getByText("Enviado.")).toBeTruthy();
  });

  test("adiado, ele fica na linha dele, para depois e sem a cor de quem espera, e o botão o traz de volta", async () => {
    const { de } = await montar({ terminais: [cto, front(pergunta)] });
    expect(linha(LOGIN).dataset.estado).toBe("esperando você");
    await clicar(/^Responder depois/);
    expect([linha(LOGIN).dataset.estado, linha(LOGIN).querySelector(".dito")!.textContent, nome()]).toEqual(["para depois", "para depois", "Arrumar o login"]);
    expect(linha(LOGIN).querySelector(":scope > button svg")).toBeNull();
    expect(detalhe().getByText("Qual cor?")).toBeTruthy();
    await clicar(/^Voltar para a lista: o pedido/);
    expect(linha(LOGIN).textContent).toContain("Front espera você");
    expect([de("responder_depois").length, de("trazer_de_volta")]).toEqual([1, [{ chave: "t2" }]]);
  });

  test("sem conseguir salvar o Responder depois, a tela diz", async () => {
    await montar({ runs: [], terminais: [{ ...cto, ...pergunta, status_ms: 9000 }], responder_depois: () => { throw "disco cheio"; } });
    expect(nome()).toBe("Pedido do líder");
    await clicar(/^Responder depois/);
    expect(bloco().getByRole("alert").textContent).toContain("disco cheio");
  });

  test("o pedido respondido some, e o foco fica no detalhe, nunca num botão", async () => {
    const { emitir } = await montar({ terminais: [cto, front(pergunta)] });
    bloco().getByRole("button", { name: /^Verde/ }).focus();
    await emitir("terminais", [cto, front()]);
    expect(document.activeElement).toBe(bloco().getByRole("region", { name: "Tarefa escolhida" }));
  });

  test("sem saber desde quando ele espera, a linha não mostra hora nenhuma: a do último retorno mentiria", async () => {
    await montar({ terminais: [cto, front({ ...pergunta, status_ms: null })] });
    expect([linha(LOGIN).textContent, linha(LOGIN).querySelector(".hora")]).toEqual([expect.stringContaining("Front espera você"), null]);
  });

  test("um clique do mouse que já estava a caminho não responde: nem logo depois de trocar de linha, nem logo depois de rolar o detalhe", async () => {
    const { de } = await montar({ terminais: [cto, front(pergunta)], responder_opcao: { enviado: true, incerto: false, motivo: null } });
    const verde = () => bloco().getByRole("button", { name: /^Verde/ });
    let rolagem = 0;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return DOMRect.fromRect({ y: this.closest(".corpo") ? 300 - rolagem : 0, width: 80, height: 30 }); });
    const apontar = () => act(async () => {
      const clique = createEvent.click(verde(), { detail: 1 });
      Object.defineProperty(clique, "timeStamp", { value: performance.now() });
      fireEvent(verde(), clique);
    });
    await escolher(VITRINE);
    await passar(1000);
    await escolher(LOGIN);
    await apontar();
    expect([de("responder_opcao").length, screen.getAllByText("Espere um instante e clique de novo.").length]).toEqual([0, 1]);
    await passar(1000);
    const rolar = (para: number) => act(async () => { rolagem = para; fireEvent.scroll(document.querySelector(".corpo")!); });
    await rolar(40);
    await passar(300);
    await apontar();
    expect(de("responder_opcao")).toEqual([]);
    // Parada a rolagem, o primeiro clique já vale.
    await rolar(80);
    await passar(1000);
    await apontar();
    expect(de("responder_opcao")).toHaveLength(1);
  });

  test("a escolha de um modelo, e dois pedidos na mesma tarefa", async () => {
    const { de } = await montar({ runs: [login], terminais: [cto, front({ name: "login-back-claude", ...pergunta })], estado_atual: { ...tudoLido, terminais: [cto, front({ name: "login-back-claude", ...pergunta })], tarefas: { runs: [login], lido_em: SEG }, limites: { ...semLimites, pendentes: [pendente()] } }, escolher_modelo: { enviado: true, incerto: false, motivo: null } });
    expect(linha(LOGIN).textContent).toContain("Front e Back esperam você");
    expect(quem()).toEqual(["Back", "Front"]);
    await clicar(/^Continuar/);
    expect(de("escolher_modelo")).toEqual([{ terminal: "login-front", em: 500, escolha: "continuar" }]);
  });
});

describe("uma entrega não lida continua para a próxima visita", () => {
  const ultima = (de: (c: string) => unknown[]) => (de("times_na_tela").slice(-1)[0] as { emAndamento: string[] }).emAndamento;

  test("a que não foi escolhida vai como não vista; escolhida por 1 s, não; Marcar como visto nunca a manda", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const nova = run({ ...pronta, run: "precos", grupo: "precos", objetivo: "Rever os preços", dir: "C:/projetos/loja/.herdr/runs/precos", mtime: SEG - 900, roles: [entregou("back", { report_em: SEG - 900 })] });
    const { de } = await montar({ runs: [pronta, nova, login] });
    expect(nome()).toBe("Trocar a vitrine");
    await olhar();
    // A primeira, já escolhida, foi lida; a outra, não.
    expect(ultima(de)).toEqual([login.dir, nova.dir]);
    await escolher("c:/projetos/loja|precos");
    await passar(900);
    await escolher(LOGIN);
    await olhar();
    expect(ultima(de)).toEqual([login.dir, nova.dir]);
    await clicar(/^Marcar como visto/);
    expect(de("marcar_visto")).toEqual([{ ate: SEG, emAndamento: [login.dir] }]);
  });

  test("lida, ela sai; um retorno mais novo dela volta a contar", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const { de, emitir } = await montar();
    await olhar();
    expect(ultima(de)).toEqual([login.dir]);
    await escolher(LOGIN);
    await emitir("tarefas", { runs: [run({ ...pronta, mtime: SEG, roles: [entregou("back", { report_em: SEG })] }), login], lido_em: SEG });
    await olhar();
    expect(ultima(de)).toEqual([login.dir, pronta.dir]);
  });

  test("sem ser lida em duas visitas seguidas, continua até alguém ler, mesmo com a hora já antiga", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const antiga = run({ ...pronta, run: "precos", grupo: "precos", objetivo: "Rever os preços", dir: "C:/projetos/loja/.herdr/runs/precos", mtime: ONTEM - 900, roles: [entregou("back", { report_em: ONTEM - 900 })] });
    const { de } = await montar({ runs: [pronta, antiga, login], emAndamento: [antiga.dir] });
    expect(nome()).toBe("Trocar a vitrine");
    await olhar();
    expect(ultima(de)).toEqual([login.dir, antiga.dir]);
    await escolher("c:/projetos/loja|precos");
    await olhar();
    expect(ultima(de)).toEqual([login.dir]);
  });

  test("com um por vez e só a lista na tela, a escolhida não é lida", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private aoMudar: (vistos: object[]) => void) {}
      observe(target: Element) { this.aoMudar([{ target, isIntersecting: !target.matches(".detalhe") }]); }
      disconnect() {}
    });
    const { de } = await montar();
    act(() => { window.dispatchEvent(new Event("focus")); });
    await olhar();
    expect([nome(), ultima(de)]).toEqual(["Trocar a vitrine", [login.dir, pronta.dir]]);
  });

  test("com a janela sem o foco, escolhida não é lida", async () => {
    const foco = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const { de } = await montar();
    await passar(3000);
    expect(de("times_na_tela")).toEqual([]);
    foco.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("focus")); });
    await passar(1000);
    expect((de("times_na_tela")[0] as { emAndamento: string[] }).emAndamento).toEqual([login.dir, pronta.dir]);
  });
});

describe("falar com o líder", () => {
  const enviar = () => detalhe().getByRole("button", { name: /^Enviar/ });
  const porque = () => document.getElementById(enviar().getAttribute("aria-describedby")!)!.textContent;

  test("manda o texto e a tarefa só ao líder do time, esvazia o campo e diz onde vem a resposta", async () => {
    const outro = { ...cto, address: "t5", name: "cto-padaria", cwd: "C:/projetos/padaria" };
    const { de } = await montar({ terminais: [cto, outro, front()] });
    expect(campo().labels![0].textContent).toBe("Falar com o líder sobre Trocar a vitrine");
    expect([enviar().ariaDisabled, porque()]).toEqual(["true", "Escreva a mensagem."]);
    await digitar(" Troque a cor.\nPara azul. ");
    await act(async () => { fireEvent.keyDown(campo(), { key: "Enter" }); });
    expect(de("enviar_pedido")).toEqual([{
      texto: "Troque a cor.\nPara azul.\n\nSobre a tarefa \"Trocar a vitrine\" (vitrine).",
      destinos: [{ terminal: "t1", created_ms: 1, nome: "loja (CTO)", tipo: "CTO", pastas: ["C:/projetos/loja"] }],
    }]);
    expect([campo().value, detalhe().getByText("Enviado. A resposta chega na Central.").getAttribute("role")]).toEqual(["", "status"]);
    // O recado é desta tarefa.
    await escolher(LOGIN);
    expect(detalhe().queryByText(/^Enviado/)).toBeNull();
  });

  test("sem o líder, ou sem conexão, o campo fica preso e diz por quê; o texto fica", async () => {
    const { de, emitir } = await montar({ terminais: [] });
    await digitar("Oi");
    expect([enviar().ariaDisabled, porque()]).toEqual(["true", "O líder deste time está fechado."]);
    await act(async () => { fireEvent.click(enviar()); });
    await emitir("terminais", [cto]);
    expect(enviar().ariaDisabled).toBe("false");
    await emitir("conexao", { ok: false, erro: "caiu" });
    expect([enviar().ariaDisabled, porque()]).toEqual(["true", "Sem conexão com o Herdr."]);
    await act(async () => { fireEvent.keyDown(campo(), { key: "Enter" }); });
    expect([de("enviar_pedido"), campo().value]).toEqual([[], "Oi"]);
  });

  test("um envio que falha diz por quê e guarda o texto", async () => {
    await montar({ enviar_pedido: () => Promise.reject("O líder está esperando você.") });
    await digitar("Oi");
    await act(async () => { fireEvent.click(enviar()); });
    expect([detalhe().getByRole("alert").textContent, campo().value]).toEqual([expect.stringContaining("O líder está esperando você."), "Oi"]);
  });

  test("quem não é de nenhum time e o pedido do próprio líder não têm campo", async () => {
    await montar({ runs: [], terminais: [{ ...cto, ...pergunta }] });
    expect([nome(), detalhe().queryByRole("textbox")]).toEqual(["Pedido do líder", null]);
  });
});

describe("com menos de 40 rem, um por vez", () => {
  /** O jsdom não faz `@container`: aqui, a lista some como o CSS a esconde. */
  function estreita() {
    const de = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => (el.matches(".times[data-abriu] > .lista") ? { ...de(el, pseudo), display: "none" } as CSSStyleDeclaration : de(el, pseudo)));
  }
  const aberto = () => document.querySelector(".times")!.hasAttribute("data-abriu");

  test("começa na lista; escolher leva o foco ao nome, e Voltar para a lista o devolve à linha", async () => {
    estreita();
    await montar();
    expect(aberto()).toBe(false);
    await escolher(LOGIN);
    expect([aberto(), document.activeElement]).toEqual([true, detalhe().getByRole("heading", { level: 2, name: "Arrumar o login" })]);
    await clicar(/^Voltar para a lista/);
    expect([aberto(), document.activeElement]).toEqual([false, linha(LOGIN).querySelector("button")]);
  });

  test("o que chega não abre o detalhe nem volta para a lista", async () => {
    estreita();
    const { emitir } = await montar();
    await emitir("terminais", [cto, front(pergunta)]);
    expect(aberto()).toBe(false);
    await escolher(VITRINE);
    await emitir("tarefas", { runs: [login], lido_em: SEG });
    expect([aberto(), !!detalhe().getByText(ESCOLHA)]).toEqual([true, true]);
    // A linha sumiu: volta para a primeira.
    await clicar(/^Voltar para a lista/);
    expect(document.activeElement).toBe(linha(LOGIN).querySelector("button"));
  });

  test("a regra está no CSS", () => {
    const css = readFileSync("src/blocos/times.css", "utf8");
    expect(css).toMatch(/@container conteudo \(width < 40rem\) \{[^@]*\.bloco\.times:not\(\[data-abriu\]\) > \.detalhe,\s*\.bloco\.times\[data-abriu\] > \.lista \{\s*display: none;/);
  });
});
