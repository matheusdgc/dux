// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { papel, pendente, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Pendente, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working" });
const front = (t: Partial<Terminal> = {}) => terminal({
  address: "t2", name: "login-front-claude", parent: "t1", status: "blocked", status_ms: 9000, turn: 3,
  status_msg: "answer: Posso publicar? (Sim · Não)", ...t,
});
const permissao = front({ address: "t3", name: "login-back-claude", status_kind: "permission", status_msg: "Bash: npm publish (Sim · Não)" });
const comErro = front({ address: "t4", name: "login-qa-claude", status: "error", status_msg: "sem rede" });
const enviado = { enviado: true, incerto: false, motivo: null };

interface Inicio {
  terminais?: Terminal[];
  pendentes?: Pendente[];
  /** O arranjo; o inicial, `null`, tem os pedidos só em Times. */
  salvo?: unknown;
  [comando: string]: unknown;
}
/** No arranjo inicial, a Central está na frente dele. */
const verTimes = () => act(async () => { fireEvent.click(screen.getByTitle("Times")); });
async function montar({ terminais = [], pendentes = [], salvo = tresBlocos(), ...respostas }: Inicio = {}) {
  const limites = { ...semLimites, pendentes };
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto, ...terminais], limites }, responder_opcao: enviado, escolher_modelo: enviado, ...respostas });
  const aoMudar = vi.fn();
  await act(async () => {
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={salvo} aoMudar={aoMudar} /></DuxProvider></AparenciaProvider>);
  });
  if (!salvo) await verTimes();
  return { ...nucleo, aoMudar };
}
const ESPERANDO = /^(\d+ e|E)sperando você$/;
/** O bloco dos pedidos ou, sem ele, Times, que tem cada um na linha dele. */
const bloco = () => within(screen.queryByRole("tabpanel", { name: ESPERANDO }) ?? screen.getByRole("tabpanel", { name: "Times" }));
const botoes = () => bloco().queryAllByRole("button").map((b) => b.textContent);
const botao = (nome: string | RegExp) => bloco().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
/** Um clique do mouse, feito em `feito`, que pode ser antes de a página o ver; `fireEvent.click` sozinho é como o do teclado, com `detail` 0. */
const apontar = (nome: string | RegExp, feito = performance.now()) => act(async () => {
  const clique = createEvent.click(botao(nome), { detail: 1 });
  // No jsdom a hora de um evento conta de outra origem; no WebView2, da mesma de `performance.now()`.
  Object.defineProperty(clique, "timeStamp", { value: feito });
  fireEvent(botao(nome), clique);
});
const desligado = (nome: string | RegExp) => botao(nome).getAttribute("aria-disabled") === "true";
const PEDIDO = { status_ms: 9000, turn: 3, status_msg: "answer: Posso publicar? (Sim · Não)" };

afterEach(() => vi.restoreAllMocks());

describe("a lista", () => {
  test("os grupos na ordem, só os que têm itens, com a contagem no título do bloco", async () => {
    const { emitir } = await montar({ terminais: [comErro, permissao, front()], pendentes: [pendente()] });
    const grupos = () => bloco().getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(grupos()).toEqual(["Perguntas (1)", "Permissões e avisos de confiança (1)", "Escolhas de modelo (1)", "Erros (1)"]);
    expect(screen.getByRole("tab", { name: "4 esperando você" })).toBeTruthy();
    await emitir("terminais", [cto, comErro]);
    expect(grupos()).toEqual(["Escolhas de modelo (1)", "Erros (1)"]);
    expect(screen.getByRole("tab", { name: "2 esperando você" })).toBeTruthy();
  });

  test("a contagem no título não conta como mudança do arranjo", async () => {
    const { emitir, aoMudar } = await montar();
    await act(async () => {});
    aoMudar.mockClear();
    await emitir("terminais", [cto, front()]);
    expect(screen.getByRole("tab", { name: "1 esperando você" })).toBeTruthy();
    expect(aoMudar).not.toHaveBeenCalled();
  });

  test("cada item diz quem, de que time, o motivo inteiro e há quanto tempo", async () => {
    const longa = `Posso ${"publicar ".repeat(60)}agora?`;
    await montar({ terminais: [front({ status_msg: `answer: ${longa}`, status_ms: Date.now() - 5 * 60_000 })] });
    const item = within(bloco().getByRole("listitem"));
    expect(item.getByRole("heading", { name: "loja (CTO), login, Front" })).toBeTruthy();
    expect(item.getByText("há 5 min")).toBeTruthy();
    expect(item.getByText(longa)).toBeTruthy();
  });

  test("a pergunta de um líder aparece sem a marca do pedido, e a resposta leva a mensagem original", async () => {
    const longa = `Qual cor ${"clara ".repeat(60)}você prefere?`, status_msg = `answer: ${longa} [pedido r8d3] (Azul · Verde)`;
    const { de } = await montar({ terminais: [{ ...cto, address: "t9", status: "blocked", status_kind: "question", status_msg, status_ms: 9000 }] });
    expect(bloco().getByText(`${longa} (Azul · Verde)`)).toBeTruthy();
    await clicar(/^Verde/);
    expect(de("responder_opcao")).toMatchObject([{ terminal: "t9", numero: 2, rotulo: "Verde", pedido: { status_msg } }]);
  });

  test("a tarefa tem o nome que tem em Times, e nunca o da mesma tarefa de outro projeto", async () => {
    const { emitir } = await montar({ terminais: [front()] });
    const nome = () => bloco().getByRole("heading", { level: 3 }).textContent;
    await emitir("tarefas", { runs: [run({ project: "C:/projetos/Padaria Ção", folder: "C:/projetos/Padaria Ção", objetivo: "Login da padaria" })] });
    expect(nome()).toBe("loja (CTO), login, Front");
    await emitir("tarefas", { runs: [run({ objetivo: "Arrumar o login" })] });
    expect(nome()).toBe("loja (CTO), Arrumar o login, Front");
  });

  test("uma escolha de modelo diz o time e a tarefa, se só um projeto tem uma com este nome", async () => {
    const { de, emitir } = await montar({ pendentes: [pendente()] });
    const nome = () => bloco().getByRole("heading", { level: 3 }).textContent;
    expect(nome()).toBe("login, Front");
    const dela = run({ objetivo: "Arrumar o login", roles: [papel("front")], cto: { address: "t1", name: "cto-loja" } });
    await emitir("tarefas", { runs: [dela] });
    expect(nome()).toBe("loja (CTO), Arrumar o login, Front");
    await clicar("Continuar no Claude: Front, Arrumar o login, loja (CTO)");
    expect(de("escolher_modelo")).toEqual([{ terminal: "login-front", em: pendente().em, escolha: "continuar" }]);
    const outro = { project: "C:/projetos/Padaria Ção", folder: "C:/projetos/Padaria Ção", dir: "p" };
    await emitir("tarefas", { runs: [dela, run({ ...outro, objetivo: "Login da padaria", roles: [papel("front")] })] });
    expect(nome()).toBe("login, Front");
  });

  test("os botões e a aba do terminal usam o nome que a tarefa tem em Times; o que vai para o Rust, não", async () => {
    const { de, emitir } = await montar({ terminais: [front()] });
    await emitir("tarefas", { runs: [run({ objetivo: "Arrumar o login" })] });
    await clicar("Abrir terminal: Front, Arrumar o login, loja (CTO)");
    expect(screen.getByRole("tab", { name: "Terminal: Front, Arrumar o login" })).toBeTruthy();
    await clicar("Sim: Front, Arrumar o login, loja (CTO)");
    expect(de("responder_opcao")).toEqual([{ terminal: "t2", numero: 1, rotulo: "Sim", pedido: PEDIDO }]);
  });

  test("quem espera há mais tempo vem primeiro", async () => {
    await montar({ terminais: [front(), front({ address: "t5", name: "login-back-claude", status_ms: 500 })] });
    expect(bloco().getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["loja (CTO), login, Back", "loja (CTO), login, Front"]);
  });

  test("clicar no item ou em Abrir terminal abre o terminal dele", async () => {
    await montar({ terminais: [front(), comErro] });
    fireEvent.click(bloco().getByText("Posso publicar?"));
    expect(screen.getByRole("tab", { name: "Terminal: Front, login" })).toBeTruthy();
    await clicar("Abrir terminal: QA, login, loja (CTO)");
    expect(screen.getByRole("tab", { name: "Terminal: QA, login" })).toBeTruthy();
  });

  test("a contagem é anunciada sem repetir a lista", async () => {
    const { emitir } = await montar({ terminais: [front()] });
    const regiao = bloco().getByText("1 esperando você.");
    expect(regiao.getAttribute("aria-live")).toBe("polite");
    await emitir("terminais", [cto, front(), comErro]);
    expect(regiao.textContent).toBe("2 esperando você.");
  });

  test("o foco passa ao item seguinte quando o dele some, e nunca a um botão que responde", async () => {
    const outro = front({ address: "t5", name: "login-back-claude", status_ms: 9500 });
    const { emitir } = await montar({ terminais: [front(), outro] });
    act(() => botao(/^Sim: Front/).focus());
    await emitir("terminais", [cto, outro]);
    expect(document.activeElement).toBe(bloco().getByRole("listitem"));
    // Outro pedido do mesmo agente troca os botões: o foco não pode cair no "Sim" novo.
    act(() => botao(/^Sim: Back/).focus());
    await emitir("terminais", [cto, { ...outro, status_ms: 9900 }]);
    expect(document.activeElement).toBe(bloco().getByRole("listitem"));
    await emitir("terminais", [cto]);
    expect(document.activeElement?.contains(bloco().getByText("Ninguém esperando você."))).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("o botão principal", () => {
  const principais = () => bloco().queryAllByRole("button").filter((b) => b.dataset.principal !== undefined).map((b) => b.textContent);
  const escrevem = () => bloco().queryAllByRole("button").filter((b) => b.dataset.escreve !== undefined).map((b) => b.textContent);

  test.each(["(recomendado)", "(Recomendada)"])("é só a opção que o agente marcou como %s", async (marca) => {
    const { de } = await montar({ terminais: [front({ status_msg: `answer: Qual cor? (Azul · Verde ${marca} · Nada recomendado)` })], pendentes: [pendente()] });
    expect(principais()).toEqual([`Verde ${marca}`]);
    await clicar(/^Verde/);
    expect(de("responder_opcao")).toMatchObject([{ numero: 2, rotulo: `Verde ${marca}` }]);
  });

  test("sem recomendação não há nenhum, e tudo o que responde tem a trava do clique", async () => {
    const modelos = [{ name: "codex", template: "codex-dev", label: "CODEX", removed: false }];
    await montar({ terminais: [front()], pendentes: [pendente({ proximo: "codex" })], modelos });
    await clicar(/^Escolher modelo/);
    expect(principais()).toEqual([]);
    expect(escrevem()).toEqual(["Sim", "Não", "Responder depois", "Continuar no Claude", "Trocar para Codex", "Esperar o limite", "CODEX"]);
  });

  test("permissão, confiança e erro não têm nenhum", async () => {
    await montar({ terminais: [permissao, comErro] });
    expect(principais()).toEqual([]);
    // Uma permissão só se responde lá, e o botão diz isso.
    expect(botoes().filter((b) => b!.includes("terminal"))).toEqual(["Responder no terminal", "Abrir terminal"]);
  });
});

test("ninguém esperando é uma frase só, na mesma região que é anunciada, sem desenho nenhum", async () => {
  const { emitir } = await montar({ terminais: [front()] });
  const regiao = bloco().getByText("1 esperando você.");
  await emitir("terminais", [cto]);
  expect(bloco().getByText("Ninguém esperando você.")).toBe(regiao);
  expect(screen.getByRole("tabpanel", { name: ESPERANDO }).querySelector("img")).toBeNull();
});

describe("no bloco Times", () => {
  test("os pedidos respondem dali, e a contagem não vai para o título de Times", async () => {
    const { de, emitir } = await montar({ salvo: null, terminais: [front()] });
    expect(screen.queryByRole("tabpanel", { name: ESPERANDO })).toBeNull();
    expect(screen.getByRole("tab", { name: "Times" })).toBeTruthy();
    expect(bloco().getByText("1 esperando você.").getAttribute("aria-live")).toBe("polite");
    await clicar(/^Sim: /);
    expect(de("responder_opcao")).toHaveLength(1);
    await emitir("terminais", [cto]);
    expect(botoes()).not.toContain("Sim");
    // Quem usa leitor de tela ouve a contagem; sem ninguém, a lista já diz.
    expect(bloco().queryByText(/esperando você\.$/)).toBeNull();
  });

  test("uma falha que os dois leem é dita uma vez só; a dos limites, que só os pedidos leem, também", async () => {
    const { emitir } = await montar({ salvo: null });
    const avisos = () => bloco().queryAllByRole("alert").map((a) => a.querySelector(".titulo")!.textContent);
    await emitir("conexao", { ok: false, erro: "caiu" });
    await emitir("tarefas", { erro: "sem Python" });
    await emitir("limites", { ...semLimites, erro: "sem uso" });
    expect(avisos().sort()).toEqual(["Não deu para ler as tarefas", "Não deu para ler os limites", "Sem conexão com o Herdr"]);
    // Junto do aviso que ela explica.
    const aviso = bloco().getAllByRole("alert").find((a) => a.textContent!.includes("Sem conexão"))!;
    expect(aviso.nextElementSibling!.textContent).toBe("As perguntas dos agentes voltam quando a conexão voltar.");
    expect(bloco().getAllByText(/^As perguntas dos agentes voltam/)).toHaveLength(1);
  });
});

describe("perguntas", () => {
  test("Sim responde uma vez, com o endereço, o número e o pedido da tela", async () => {
    const { de } = await montar({ terminais: [front()] });
    await clicar(/^Sim: /);
    expect(de("responder_opcao")).toEqual([{ terminal: "t2", numero: 1, rotulo: "Sim", pedido: PEDIDO }]);
  });

  test("clique duplo rápido responde uma vez só, e os botões ficam desligados", async () => {
    let responder!: (r: unknown) => void;
    const { de } = await montar({ terminais: [front()], responder_opcao: () => new Promise((r) => { responder = r; }) });
    await act(async () => { botao(/^Sim: /).click(); botao(/^Sim: /).click(); botao(/^Não: /).click(); });
    expect(de("responder_opcao")).toHaveLength(1);
    expect([desligado(/^Sim: /), desligado(/^Não: /), desligado(/^Abrir terminal: /)]).toEqual([true, true, false]);
    await act(async () => responder(enviado));
    await clicar(/^Não: /);
    expect(de("responder_opcao")).toHaveLength(1);
  });

  test("o motivo fica até o pedido mudar, com os botões desligados", async () => {
    const motivo = "Resposta enviada. O agente tem mais perguntas: continue no terminal.";
    const { de, emitir } = await montar({ terminais: [front()], responder_opcao: { enviado: true, incerto: false, motivo } });
    await clicar(/^Sim: /);
    await emitir("terminais", [cto, front({ rows: 50 })]);
    expect(bloco().getByText(motivo)).toBeTruthy();
    expect(desligado(/^Sim: /)).toBe(true);
    expect(botao(/^Abrir terminal: /)).toBeTruthy();
    // A conexão que cai e volta não solta os botões.
    await emitir("conexao", { ok: false, erro: "caiu" });
    await emitir("conexao", { ok: true, erro: null });
    expect(desligado(/^Sim: /)).toBe(true);
    await emitir("terminais", [cto, front({ status_ms: 9500 })]);
    expect(bloco().queryByText(motivo)).toBeNull();
    await clicar(/^Não: /);
    expect(de("responder_opcao")[1]).toEqual({ terminal: "t2", numero: 2, rotulo: "Não", pedido: { ...PEDIDO, status_ms: 9500 } });
  });

  test("uma recusa mostra o motivo e solta os botões", async () => {
    const motivo = "A pergunta na tela não é mais esta. Confira no terminal.";
    const { de, respostas } = await montar({ terminais: [front()], responder_opcao: { enviado: false, incerto: false, motivo } });
    await clicar(/^Sim: /);
    expect(bloco().getByText(motivo)).toBeTruthy();
    expect(desligado(/^Sim: /)).toBe(false);
    respostas.responder_opcao = enviado;
    await clicar(/^Sim: /);
    expect(de("responder_opcao")).toHaveLength(2);
    expect(bloco().queryByText(motivo)).toBeNull();
    expect(desligado(/^Sim: /)).toBe(true);
  });

  // Nos dois casos a tecla pode ter ido, e outra cairia na pergunta seguinte.
  test.each([
    ["o comando que falha", () => { throw "O hc não abriu."; }, "O hc não abriu."],
    ["a tecla sem confirmação", { enviado: false, incerto: true, motivo: "Sem notícia da tecla." }, "Sem notícia da tecla."],
  ])("%s mostra o motivo e deixa os botões desligados", async (_, responder_opcao, texto) => {
    const { de } = await montar({ terminais: [front()], responder_opcao });
    await clicar(/^Sim: /);
    expect(bloco().getByText(texto)).toBeTruthy();
    await clicar(/^Não: /);
    expect([desligado(/^Sim: /), de("responder_opcao").length]).toEqual([true, 1]);
  });

  describe("a trava vale mesmo com o bloco recriado", () => {
    // O jsdom não abre um `popover`: para ele, os itens do menu estão sempre escondidos.
    const menu = (nome: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name: nome, hidden: true })); });
    const fecharEAbrir = async () => {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Fechar (\d+ e|E)sperando você/ })); });
      expect(screen.queryByRole("tabpanel", { name: ESPERANDO })).toBeNull();
      await menu("Esperando você");
    };
    const recriar: [string, () => Promise<void>][] = [
      ["fechar e abrir", fecharEAbrir],
      ["voltar ao arranjo inicial", async () => { await menu("Voltar ao arranjo inicial"); await verTimes(); }],
    ];

    test.each(recriar)("depois de uma resposta incerta: %s", async (_, refazer) => {
      const { de, emitir } = await montar({ terminais: [front()], responder_opcao: { enviado: false, incerto: true, motivo: "Sem notícia." } });
      await clicar(/^Sim: /);
      await refazer();
      expect(bloco().getByText("Sem notícia.")).toBeTruthy();
      await clicar(/^Não: /);
      expect([desligado(/^Não: /), de("responder_opcao").length]).toEqual([true, 1]);
      await emitir("terminais", [cto, front({ status_ms: 9500 })]);
      expect(bloco().queryByText("Sem notícia.")).toBeNull();
      await clicar(/^Não: /);
      expect(de("responder_opcao")).toHaveLength(2);
    });

    test.each(recriar)("com a resposta a caminho: %s", async (_, refazer) => {
      let responder!: (r: unknown) => void;
      const { de } = await montar({ terminais: [front()], responder_opcao: () => new Promise((r) => { responder = r; }) });
      await clicar(/^Sim: /);
      await refazer();
      expect(bloco().getByText("Enviando…")).toBeTruthy();
      await clicar(/^Não: /);
      await act(async () => responder({ enviado: true, incerto: false, motivo: "Continue no terminal." }));
      expect(bloco().getByText("Continue no terminal.")).toBeTruthy();
      await clicar(/^Não: /);
      expect([desligado(/^Não: /), de("responder_opcao").length]).toEqual([true, 1]);
    });

    test("com o bloco fechado quando a resposta chega", async () => {
      let responder!: (r: unknown) => void;
      const { de } = await montar({ terminais: [front()], responder_opcao: () => new Promise((r) => { responder = r; }) });
      await clicar(/^Sim: /);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Fechar (\d+ e|E)sperando você/ })); });
      await act(async () => responder({ enviado: false, incerto: true, motivo: "Sem notícia." }));
      await menu("Esperando você");
      expect(bloco().getByText("Sem notícia.")).toBeTruthy();
      await clicar(/^Não: /);
      expect(de("responder_opcao")).toHaveLength(1);
    });

    test("um pedido que some e volta com a resposta a caminho continua preso; depois dela, é esquecido", async () => {
      let responder!: (r: unknown) => void;
      const { de, emitir } = await montar({ terminais: [front()], responder_opcao: () => new Promise((r) => { responder = r; }) });
      await clicar(/^Sim: /);
      await emitir("terminais", [cto]);
      await emitir("terminais", [cto, front()]);
      expect(desligado(/^Sim: /)).toBe(true);
      await act(async () => responder(enviado));
      expect(desligado(/^Sim: /)).toBe(true);
      await emitir("terminais", [cto]);
      await emitir("terminais", [cto, front()]);
      expect(desligado(/^Sim: /)).toBe(false);
      expect(de("responder_opcao")).toHaveLength(1);
    });

    test("uma escolha de modelo já enviada", async () => {
      const { de, emitir } = await montar({ pendentes: [pendente()] });
      await clicar(/^Continuar/);
      await fecharEAbrir();
      await clicar(/^Esperar o limite/);
      expect([desligado(/^Continuar/), de("escolher_modelo").length]).toEqual([true, 1]);
      await emitir("limites", { ...semLimites, pendentes: [pendente({ em: 900 })] });
      expect(desligado(/^Continuar/)).toBe(false);
    });
  });

  test("Responder depois tira o item, e avisa se não deu para salvar", async () => {
    const { de } = await montar({ terminais: [front(), comErro] });
    await clicar(/^Responder depois: Front/);
    expect(de("responder_depois")).toMatchObject([{ chave: "t2" }]);
    expect(bloco().queryByText("Posso publicar?")).toBeNull();
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  test("sem a tela lida ainda não há o que adiar, e o botão só aparece depois", async () => {
    vi.useFakeTimers();
    const { respostas } = await montar({ terminais: [front({ status_kind: "permission", status_ms: null })], ler_tela: () => { throw "sem conexão"; } });
    expect(botoes()).toEqual(["Responder no terminal"]);
    respostas.ler_tela = "Do you trust this folder?";
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(botoes()).toEqual(["Responder no terminal", "Responder depois"]);
  });

  test("Responder depois que não salvou é avisado", async () => {
    await montar({ terminais: [front()], responder_depois: () => { throw "Disco cheio."; } });
    await clicar(/^Responder depois: /);
    expect(bloco().getByRole("alert").textContent).toContain("Disco cheio.");
  });
});

describe("o que ficou para depois", () => {
  const VAZIO = "Ninguém esperando você.";
  const adiar = async (inicio: Inicio = { terminais: [front()] }) => {
    const nucleo = await montar(inicio);
    await clicar(/^Responder depois: Front/);
    return nucleo;
  };

  test("continua contado na lista, fora do título, e ninguém diz que está tudo certo", async () => {
    await adiar({ terminais: [front(), comErro] });
    expect(bloco().getByText("1 para depois")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "1 esperando você" })).toBeTruthy();
    await clicar(/^Responder depois: QA/);
    expect(bloco().getByText("2 para depois")).toBeTruthy();
    expect(bloco().queryByText(VAZIO)).toBeNull();
    expect(screen.getByRole("tab", { name: "Esperando você" })).toBeTruthy();
  });

  test("Mostrar traz os mesmos botões, com Voltar para a lista, e Esconder os tira", async () => {
    const { de } = await adiar();
    expect(botoes()).toEqual(["Mostrar"]);
    await clicar(/^Mostrar/);
    expect(botoes()).toEqual(["Esconder", "Sim", "Não", "Abrir terminal", "Voltar para a lista"]);
    await clicar(/^Sim: Front/);
    expect(de("responder_opcao")).toEqual([{ terminal: "t2", numero: 1, rotulo: "Sim", pedido: PEDIDO }]);
    await clicar(/^Esconder/);
    expect(botoes()).toEqual(["Mostrar"]);
  });

  test("Voltar para a lista apaga o adiamento, com o foco no item", async () => {
    const { de } = await adiar();
    await clicar(/^Mostrar/);
    act(() => botao(/^Voltar para a lista/).focus());
    await clicar(/^Voltar para a lista/);
    expect(de("trazer_de_volta")).toEqual([{ chave: "t2" }]);
    expect(botoes()).toEqual(["Sim", "Não", "Abrir terminal", "Responder depois"]);
    expect(bloco().queryByText(/para depois/)).toBeNull();
    expect(screen.getByRole("tab", { name: "1 esperando você" })).toBeTruthy();
    expect(document.activeElement).toBe(bloco().getByRole("listitem"));
  });

  test("Voltar para a lista que não salvou é avisado", async () => {
    await adiar({ terminais: [front()], trazer_de_volta: () => { throw "Disco cheio."; } });
    await clicar(/^Mostrar/);
    await clicar(/^Voltar para a lista/);
    expect(bloco().getByRole("alert").textContent).toContain("Disco cheio.");
  });

  test("quando o pedido muda, ele volta sozinho; quando some, a frase de vazio volta", async () => {
    const { emitir } = await adiar();
    await emitir("terminais", [cto, front({ status_ms: 9500 })]);
    expect(botoes()).toContain("Sim");
    expect(bloco().queryByText(/para depois/)).toBeNull();
    await emitir("terminais", [cto]);
    expect(bloco().getByText(VAZIO)).toBeTruthy();
  });
});

describe("um clique do mouse logo depois de a lista se mexer", () => {
  const back = front({ address: "t5", name: "login-back-claude", status_ms: 9500 });
  const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  /** Até o quadro com a mudança estar na tela. */
  const pintar = () => act(async () => { vi.advanceTimersToNextFrame().advanceTimersToNextFrame(); });
  /** Meio segundo depois desse quadro; o relógio falso desenha um a cada 16 ms. */
  const VALE = 500 + 2 * 16;
  /** O lugar na tela dos botões que escrevem num pedido; o jsdom não mede, e o resto fica em 0. */
  const lugar = (de: (b: HTMLElement) => Partial<Record<"x" | "y" | "width" | "height", number>>) =>
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return DOMRect.fromRect(this instanceof HTMLElement && this.matches("[data-pedido] [data-escreve]") ? de(this) : {});
    });
  const RECUSA = "Espere um instante e clique de novo.";
  const recusa = () => bloco().queryByText(RECUSA);
  const escritas = ({ chamadas }: Awaited<ReturnType<typeof montar>>) =>
    chamadas.map(([c]) => c).filter((c) => ["responder_opcao", "escolher_modelo", "responder_depois"].includes(c));
  /** Já parada: o que apareceu ao montar não conta. */
  const parada = async (inicio: Inicio) => {
    vi.useFakeTimers();
    const nucleo = await montar(inicio);
    await passar(1_000);
    return nucleo;
  };

  describe("conta do quadro que mostrou a mudança até a hora em que o clique foi feito", () => {
    /** Uma página travada ou escondida: o tempo passa e nada é desenhado, até `voltar`. */
    const semQuadros = () => {
      const fila: FrameRequestCallback[] = [];
      const falsa = vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => fila.push(f));
      return () => {
        falsa.mockRestore();
        for (const f of fila.splice(0)) requestAnimationFrame(f);
      };
    };
    const mudar = async () => {
      const nucleo = await parada({ terminais: [front(), back] });
      const mudou = performance.now();
      const sumir = () => nucleo.emitir("terminais", [cto, back]);
      return { nucleo, mudou, sumir };
    };

    test("feito 200 ms depois da mudança e visto só aos 900, numa página travada: não vale", async () => {
      const { nucleo, mudou, sumir } = await mudar();
      await sumir();
      await passar(900);
      await apontar(/^Sim: Back/, mudou + 200);
      expect(escritas(nucleo)).toEqual([]);
      expect(recusa()).toBeTruthy();
    });

    test("feito aos 750 ms, sem nenhum quadro até os 900: a pessoa ainda via a lista de antes", async () => {
      const { nucleo, mudou, sumir } = await mudar();
      const voltar = semQuadros();
      await sumir();
      await passar(900);
      await apontar(/^Sim: Back/, mudou + 750);
      voltar();
      await pintar();
      // O mesmo, se o quadro chegar antes do clique.
      await apontar(/^Sim: Back/, mudou + 750);
      expect(escritas(nucleo)).toEqual([]);
    });

    test("feito 600 ms depois do quadro: vale", async () => {
      const { nucleo, sumir } = await mudar();
      await sumir();
      await pintar();
      const pintado = performance.now();
      await passar(650);
      await apontar(/^Sim: Back/, pintado + 499);
      expect(escritas(nucleo)).toEqual([]);
      await apontar(/^Sim: Back/, pintado + 600);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });

    test("com a lista parada, mas visto 201 ms depois de feito: a pessoa pode ter rolado a tela no travamento", async () => {
      const { nucleo } = await mudar();
      await apontar(/^Sim: Front/, performance.now() - 201);
      expect(escritas(nucleo)).toEqual([]);
      expect(recusa()).toBeTruthy();
      await apontar(/^Sim: Front/, performance.now() - 200);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });

    test("uma janela escondida não prende para sempre: 500 ms depois de os quadros voltarem, vale", async () => {
      const { nucleo, sumir } = await mudar();
      const voltar = semQuadros();
      await sumir();
      await passar(60_000);
      await apontar(/^Sim: Back/);
      expect(escritas(nucleo)).toEqual([]);
      voltar();
      await pintar();
      await passar(499);
      await apontar(/^Sim: Back/);
      expect(escritas(nucleo)).toEqual([]);
      await passar(1);
      await apontar(/^Sim: Back/);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });

    test("uma mudança nova recomeça a espera, também antes do quadro da anterior", async () => {
      let valor = 0;
      lugar(() => ({ y: valor }));
      const nucleo = await parada({ terminais: [front()] });
      const mexer = () => act(async () => { valor += 30; fireEvent.scroll(screen.getByRole("tabpanel", { name: ESPERANDO }).querySelector(".bloco")!); });
      await mexer();
      await passar(8);
      const voltar = semQuadros();
      await mexer();
      await passar(900);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual([]);
      voltar();
      await passar(VALE);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });
  });

  describe("uma janela de outro programa sai de cima, e o mouse já está num botão", () => {
    const entrar = (em: Element, dados: PointerEventInit = {}) =>
      act(async () => { fireEvent.pointerOver(em, { pointerType: "mouse", relatedTarget: null, ...dados }); });

    test("o clique 120 ms depois não vale; o de 600 ms vale", async () => {
      const nucleo = await parada({ terminais: [front()] });
      await entrar(botao(/^Sim: /));
      await passar(120);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual([]);
      expect(recusa()).toBeTruthy();
      await passar(480);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });

    test("quem entra pela borda e anda até o botão não espera nada", async () => {
      const nucleo = await parada({ terminais: [front()] });
      const borda = document.documentElement;
      await entrar(borda);
      await entrar(botao(/^Sim: /), { relatedTarget: borda });
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });

    test.each(["touch", "pen"])("%s chega sempre em cima do que toca, e não espera", async (pointerType) => {
      const nucleo = await parada({ terminais: [front()] });
      await entrar(botao(/^Sim: /), { pointerType });
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });
  });

  test("o de cima some: não responde pelo de baixo, e 500 ms depois responde", async () => {
    const nucleo = await parada({ terminais: [front(), back], pendentes: [pendente({ proximo: "codex" })] });
    await nucleo.emitir("terminais", [cto, back]);
    for (const nome of [/^Sim: Back/, /^Responder depois: Back/, /^Continuar/, /^Trocar para Codex/, /^Esperar o limite/]) await apontar(nome);
    expect(escritas(nucleo)).toEqual([]);
    // Continuam ligados, para o foco não se perder, e abrir o terminal não escreve em ninguém.
    expect(desligado(/^Sim: Back/)).toBe(false);
    await apontar(/^Abrir terminal: Back/);
    expect(screen.getByRole("tab", { name: "Terminal: Back, login" })).toBeTruthy();
    await passar(VALE);
    await apontar(/^Sim: Back/);
    expect(nucleo.de("responder_opcao")).toMatchObject([{ terminal: "t5", numero: 1 }]);
  });

  test("o segundo clique em Tentar de novo cai no bloco que acabou de montar: só vale depois de 500 ms", async () => {
    vi.useFakeTimers();
    const nucleo = await montar({ terminais: [front()] });
    const segundo = () => act(async () => { fireEvent.click(botao(/^Sim: /), { detail: 2 }); });
    await segundo();
    await apontar(/^Responder depois: /);
    expect(escritas(nucleo)).toEqual([]);
    await passar(VALE);
    // Um segundo clique nunca vale: ele veio de outro lugar.
    await segundo();
    expect(escritas(nucleo)).toEqual([]);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("o segundo de um clique duplo nunca escreve, nem num botão parado; o teclado sim", async () => {
    const nucleo = await parada({ terminais: [front()] });
    for (const detail of [2, 3]) await act(async () => { fireEvent.click(botao(/^Sim: /), { detail }); });
    expect(escritas(nucleo)).toEqual([]);
    expect(recusa()).toBeTruthy();
    await clicar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("ao montar, o teclado responde na hora", async () => {
    vi.useFakeTimers();
    const nucleo = await montar({ terminais: [front()] });
    await clicar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("um modelo da lista aberta também não é escolhido", async () => {
    const modelos = [{ name: "codex", template: "codex-dev", label: "CODEX", removed: false }];
    const nucleo = await parada({ terminais: [front()], pendentes: [pendente()], modelos });
    await clicar(/^Escolher modelo/);
    await passar(1_000);
    await nucleo.emitir("terminais", [cto]);
    await apontar(/^Usar CODEX/);
    expect(escritas(nucleo)).toEqual([]);
    await passar(VALE);
    await apontar(/^Usar CODEX/);
    expect(escritas(nucleo)).toEqual(["escolher_modelo"]);
  });

  test("o teclado responde na hora", async () => {
    const nucleo = await parada({ terminais: [front(), back] });
    await nucleo.emitir("terminais", [cto, back]);
    await clicar(/^Sim: Back/);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("outro pedido do mesmo agente, no mesmo lugar, também espera", async () => {
    const nucleo = await parada({ terminais: [front()] });
    await nucleo.emitir("terminais", [cto, front({ status_ms: 9900 })]);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
  });

  test("também se ele ainda não tem número, sem `status_ms` e sem a tela lida", async () => {
    const semNumero = (status_msg: string) => front({ status_ms: null, status_msg });
    const nucleo = await parada({ terminais: [semNumero("answer: Posso publicar? (Sim · Não)")], ler_tela: () => { throw "sem conexão"; } });
    expect(botoes()).not.toContain("Responder depois");
    await nucleo.emitir("terminais", [cto, semNumero("answer: Posso apagar tudo? (Sim · Não)")]);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
    await passar(VALE);
    await apontar(/^Sim: /);
    expect(nucleo.de("responder_opcao")).toMatchObject([{ pedido: { status_msg: "answer: Posso apagar tudo? (Sim · Não)" } }]);
  });

  test("um que entra em cima, num grupo novo, empurra os outros; um que entra no fim, não", async () => {
    const nucleo = await parada({ terminais: [permissao] });
    await nucleo.emitir("terminais", [cto, permissao, comErro]);
    await apontar(/^Responder depois: Back/);
    expect(escritas(nucleo)).toEqual(["responder_depois"]);
    await passar(1_000);
    await nucleo.emitir("terminais", [cto, permissao, comErro, front({ address: "t9", name: "login-pm-claude" })]);
    await apontar(/^Responder depois: QA/);
    expect(escritas(nucleo)).toHaveLength(1);
  });

  test("o que muda de altura em cima também empurra", async () => {
    const nucleo = await parada({ terminais: [front()] });
    // Um aviso em cima da lista não muda a ordem de ninguém, só o lugar na tela, que o jsdom não calcula.
    lugar(() => ({ y: 20 }));
    await nucleo.emitir("tarefas", { erro: "sem Python" });
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
    await passar(VALE);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  describe("o cartão muda por dentro, e só os botões mudam de lugar", () => {
    const LONGO = "Trocar o carrinho inteiro da loja, com cupom, frete e o total sempre à vista";
    test("as tarefas chegam com um nome longo: o clique que cairia em outra opção é recusado", async () => {
      lugar((b) => ({ y: b.closest("li")!.textContent!.includes(LONGO) ? 60 : 0 }));
      const nucleo = await parada({ terminais: [front()], pendentes: [pendente()] });
      await nucleo.emitir("tarefas", { runs: [run({ objetivo: LONGO })] });
      expect(bloco().getAllByText(LONGO, { exact: false })).toHaveLength(1);
      for (const nome of [/^Sim: /, /^Não: /, /^Responder depois: /]) await apontar(nome);
      expect(escritas(nucleo)).toEqual([]);
      await passar(VALE);
      await apontar(/^Não: /);
      expect(nucleo.de("responder_opcao")).toMatchObject([{ terminal: "t2", numero: 2, rotulo: "Não" }]);
    });

    test.each(["y", "x", "width", "height"] as const)("só o %s muda, sem nada novo na lista: recusado, e 500 ms depois vale", async (qual) => {
      let valor = 0;
      lugar(() => ({ [qual]: valor }));
      const nucleo = await parada({ terminais: [front()] });
      valor = 30;
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual([]);
      await passar(VALE);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });

    test("uma escolha de Aparência conta desde que ela vale, e não só no clique", async () => {
      let valor = 0;
      lugar(() => ({ y: valor }));
      const nucleo = await parada({ terminais: [front()] });
      valor = 30;
      await act(async () => { document.documentElement.dataset.tamanho = "maior"; });
      delete document.documentElement.dataset.tamanho;
      await passar(400);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual([]);
      await passar(VALE - 400);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });

    test("o bloco inteiro muda de lugar na janela", async () => {
      const nucleo = await parada({ terminais: [front()] });
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 48, 300, 400));
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual([]);
    });

    test("o fim da lista some e a rolagem volta: os de cima andam sem mudar de lugar na lista", async () => {
      let rolagem = 600;
      lugar(() => ({ y: 650 - rolagem }));
      const nucleo = await parada({ terminais: [front(), back] });
      rolagem = 300;
      await nucleo.emitir("terminais", [cto, front()]);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual([]);
      await passar(VALE);
      await apontar(/^Sim: /);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });
  });

  test("rolar também: um clique logo depois da roda não vale, e 500 ms depois da última volta vale", async () => {
    let rolagem = 0;
    lugar(() => ({ y: 650 - rolagem }));
    const nucleo = await parada({ terminais: [front()] });
    const rolar = (para: number) => act(async () => { rolagem = para; fireEvent.scroll(screen.getByRole("tabpanel", { name: ESPERANDO }).querySelector(".bloco")!); });
    await rolar(100);
    await passar(250);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
    await rolar(200);
    await pintar();
    await passar(499);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
    // Conta desde a rolagem, e não desde o clique recusado.
    await passar(1);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("o dockview põe o bloco de novo na tela com a rolagem em 0, sem avisar ninguém", async () => {
    let rolagem = 400;
    lugar((b) => ({ y: 40 + 200 * (b.closest("li")!.dataset.chave === front().address ? 0 : 1) - rolagem }));
    const nucleo = await parada({ terminais: [front(), back] });
    rolagem = 0;
    await apontar(/^Sim: Front/);
    expect(escritas(nucleo)).toEqual([]);
    expect(recusa()).toBeTruthy();
  });

  test.each(["clientHeight", "clientWidth"] as const)("o bloco muda de tamanho (%s) e nenhum botão sai do lugar", async (qual) => {
    let tamanho = 300;
    vi.spyOn(Element.prototype, qual, "get").mockImplementation(() => tamanho);
    const nucleo = await parada({ terminais: [front()] });
    tamanho = 600;
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
    await passar(VALE);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("um botão que estava fora da vista e aparece, no mesmo lugar", async () => {
    let aVista = false;
    lugar(() => ({ y: 100, width: 80, height: 34 }));
    const nucleo = await parada({ terminais: [front()] });
    vi.spyOn(document, "elementFromPoint").mockImplementation(() => (aVista ? botao(/^Sim: /) : null));
    aVista = true;
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
    await passar(VALE);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test.each(["pointerdown", "toggle"])("o que fecha em cima dele, como o menu Blocos, visto no %s", async (aviso) => {
    let menu = false;
    lugar(() => ({ y: 100, width: 80, height: 34 }));
    vi.spyOn(document, "elementFromPoint").mockImplementation(() => (menu ? document.getElementById("menu-blocos") : botao(/^Sim: /)));
    const nucleo = await parada({ terminais: [front()] });
    menu = true;
    // Só a medida deste instante sabe que ele estava coberto: `toggle` não sobe na árvore.
    document.getElementById("menu-blocos")!.dispatchEvent(new Event(aviso, { bubbles: aviso !== "toggle" }));
    menu = false;
    await passar(120);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
    await passar(VALE);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("a janela do Dux muda de lugar na tela", async () => {
    const nucleo = await parada({ terminais: [front()] });
    const [antes, depois] = [300, 900].map((x) => () => vi.spyOn(window, "screenX", "get").mockReturnValue(x));
    antes();
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual([]);
    // Ninguém avisa que ela mudou; o mouse que volta ao bloco faz medir, e a espera começa aí.
    depois();
    fireEvent.pointerEnter(screen.getByRole("tabpanel", { name: ESPERANDO }).querySelector(".bloco")!);
    await passar(VALE);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("eventos sem parar, mas sem mudança de lugar, continuam aceitando o clique", async () => {
    const nucleo = await parada({ terminais: [front()] });
    for (let i = 0; i < 10; i++) {
      await nucleo.emitir("terminais", [cto, front(), terminal({ address: `x${i}`, name: `outro-${i}` })]);
      await passar(200);
    }
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  test("um relógio acertado para trás não trava o mouse", async () => {
    const nucleo = await parada({ terminais: [front()] });
    vi.setSystemTime(Date.now() - 3_600_000);
    await apontar(/^Sim: /);
    expect(escritas(nucleo)).toEqual(["responder_opcao"]);
  });

  describe("uma recusa nunca é muda", () => {
    const recusada = async () => {
      const nucleo = await parada({ terminais: [front(), back] });
      const regiao = bloco().getAllByRole("status").find((r) => !r.closest(".bloco"))!;
      expect(regiao.textContent).toBe("");
      await nucleo.emitir("terminais", [cto, back]);
      await apontar(/^Sim: Back/);
      // A mesma região, que já estava na árvore, e fora do que rola: nenhum botão sai do lugar.
      expect(recusa()).toBe(regiao);
      return nucleo;
    };

    test("ela diz o que houve e some sozinha", async () => {
      await recusada();
      await passar(4_900);
      expect(recusa()).toBeTruthy();
      await passar(200);
      expect(recusa()).toBeNull();
    });

    test("outra recusa conta de novo os segundos", async () => {
      const nucleo = await recusada();
      await passar(4_000);
      await nucleo.emitir("terminais", [cto, front({ address: "t7", status_ms: 1 }), back]);
      await apontar(/^Sim: Back/);
      await passar(4_000);
      expect(recusa()).toBeTruthy();
      expect(escritas(nucleo)).toEqual([]);
    });

    test.each([["do mouse", apontar], ["do teclado", clicar]])("e some no próximo clique aceito, %s", async (_, clique) => {
      const nucleo = await recusada();
      await passar(VALE);
      await clique(/^Sim: Back/);
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
      expect(recusa()).toBeNull();
    });

    test("num botão que já respondeu não há recusa: pedir outro clique seria um convite a responder duas vezes", async () => {
      const nucleo = await parada({ terminais: [front()] });
      await apontar(/^Sim: /);
      await act(async () => { fireEvent.click(botao(/^Sim: /), { detail: 2 }); });
      expect(recusa()).toBeNull();
      expect(escritas(nucleo)).toEqual(["responder_opcao"]);
    });
  });

  test.each([["no alto", 100, "true"], ["embaixo", 700, "false"]])("um clique recusado %s do bloco deixa o aviso do lado oposto, sem cobrir o botão", async (_, clientY, embaixo) => {
    const nucleo = await parada({ terminais: [front(), back] });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return DOMRect.fromRect(this.matches(".bloco") ? { height: 800 } : {});
    });
    await nucleo.emitir("terminais", [cto, back]);
    fireEvent.click(botao(/^Sim: Back/), { detail: 1, clientY });
    expect([recusa()?.dataset.embaixo, escritas(nucleo)]).toEqual([embaixo, []]);
  });

  test("um botão que acabou de aparecer também espera, mesmo no fim da lista", async () => {
    const nucleo = await parada({ terminais: [front()] });
    await nucleo.emitir("terminais", [cto, front(), back]);
    await apontar(/^Sim: Back/);
    expect(escritas(nucleo)).toEqual([]);
    await apontar(/^Sim: Front/);
    expect(nucleo.de("responder_opcao")).toMatchObject([{ terminal: "t2" }]);
  });
});

test("permissão, login e erro nunca têm botão de resposta, nem com opções no texto", async () => {
  const login = front({ address: "t5", name: "login-po-claude", status_kind: "auth", status_msg: "answer: Entrar? (Sim · Não)" });
  await montar({ terminais: [permissao, login, comErro] });
  expect(botoes()).toEqual(["Responder no terminal", "Responder no terminal", "Abrir terminal"].flatMap((b) => [b, "Responder depois"]));
});

test("montar, receber 20 eventos e reler as telas não escreve em ninguém", async () => {
  vi.useFakeTimers();
  const lado = terminal({ address: "t6", name: "ajudante", parent: "t1" });
  const { chamadas, de, emitir } = await montar({
    terminais: [front(), permissao, comErro, lado], pendentes: [pendente({ proximo: "codex" })], ler_tela: "Do you trust this folder? (y/n)",
  });
  // As de Limites, ao lado, que relê as pausas ao abrir.
  const releituras = de("tentar_de_novo");
  expect(releituras.every(({ qual }) => qual === "pausas")).toBe(true);
  const passar = () => act(() => vi.advanceTimersByTimeAsync(3_000));
  for (let i = 0; i < 5; i++) {
    await emitir("terminais", [cto, front({ status_ms: 9000 + i }), permissao, comErro, lado]);
    await emitir("limites", { ...semLimites, pendentes: [pendente({ em: 500 + i })] });
    await emitir("tarefas", { runs: [] });
    await emitir("conexao", { ok: i % 2 === 1, erro: null });
    await passar();
  }
  await emitir("conexao", { ok: true, erro: null });
  for (let i = 0; i < 5; i++) await passar();
  expect(de("ler_tela").length).toBeGreaterThan(5);
  expect(bloco().getByRole("heading", { name: "loja (CTO), ajudante" })).toBeTruthy();
  // Tudo o que foi chamado só lê.
  expect([...new Set(chamadas.map(([c]) => c))].sort()).toEqual(["equipes", "estado_atual", "ler_tela", "procurar_atualizacao", "tentar_de_novo"]);
  expect(de("tentar_de_novo")).toEqual(releituras);
});

test("a região que anuncia o que houve com o clique está sempre na árvore, também vazia", async () => {
  // Uma região que só aparece junto com o texto não é lida.
  const estilo = document.head.appendChild(document.createElement("style"));
  estilo.textContent = readFileSync("src/blocos/bloco.css", "utf8");
  try {
    await montar({ terminais: [front()] });
    const regiao = within(bloco().getByRole("listitem")).getByRole("status");
    expect(regiao.textContent).toBe("");
    expect(getComputedStyle(regiao).display).not.toBe("none");
    await clicar(/^Sim: /);
    expect(bloco().getByText("Enviado.")).toBe(regiao);
  } finally {
    estilo.remove();
  }
});

describe("escolhas de modelo", () => {
  const modelo = (name: string, removed = false) => ({ name, template: `${name}-dev`, label: name.toUpperCase(), removed });
  const modelos = [modelo("claude"), modelo("qwen"), modelo("velho", true), modelo("codex")];

  test.each([["Continuar no Claude", "continuar"], ["Trocar para Codex", "proximo"], ["Esperar o limite", "esperar"]])("%s", async (nome, escolha) => {
    const { de } = await montar({ pendentes: [pendente({ proximo: "codex" })] });
    expect(botoes()).toEqual(["Continuar no Claude", "Trocar para Codex", "Esperar o limite", "Escolher modelo"]);
    await clicar(`${nome}: Front, login`);
    await clicar(`${nome}: Front, login`);
    expect(de("escolher_modelo")).toEqual([{ terminal: "login-front", em: pendente().em, escolha }]);
    expect(desligado(/^Escolher modelo/)).toBe(true);
  });

  test("com a hora em que o limite volta, o botão a diz; o que vai para o Rust não muda", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 22, 10) });
    const volta = (dia: number, h: number, m = 0) => new Date(2026, 11, dia, h, m).getTime() / 1000;
    const { de, emitir } = await montar({ pendentes: [pendente({ volta: volta(22, 13, 6) })] });
    const quando = async (v: number) => {
      await emitir("limites", { ...semLimites, pendentes: [pendente({ volta: v })] });
      return botoes()[1];
    };
    expect(botoes()[1]).toBe("Esperar até 13:06");
    expect(await quando(volta(24, 15))).toBe("Esperar até qui 24/12 às 15:00");
    // A hora já passou: não há o que prometer.
    expect(await quando(volta(22, 9))).toBe("Esperar o limite");
    await clicar(/^Esperar/);
    expect(de("escolher_modelo")).toEqual([{ terminal: "login-front", em: pendente().em, escolha: "esperar" }]);
  });

  test("sem o nome do modelo, o botão é o de sempre", async () => {
    await montar({ pendentes: [pendente({ modelo: undefined })] });
    expect(botoes()[0]).toBe("Continuar");
  });

  test("os modelos têm o nome que Limites mostra, e o que vai para o Rust não muda", async () => {
    const uso = [null, { nome: "claude", rotulo: "Conta da padaria" }, { nome: "codex", rotulo: "CODEX 2" }, { nome: "qwen", rotulo: null }];
    const modelo = (name: string, label: string) => ({ name, template: `${name}-dev`, label, removed: false });
    const { de, emitir } = await montar({ modelos: [modelo("codex", "Codex"), modelo("qwen", "Qwen")] });
    await emitir("limites", { ...semLimites, pendentes: [pendente({ proximo: "codex" })] });
    // Antes de os limites chegarem, o de hoje.
    expect(botoes()).toEqual(["Continuar no Claude", "Trocar para Codex", "Esperar o limite", "Escolher modelo"]);
    await emitir("limites", { uso, erro: null, pendentes: [pendente({ proximo: "codex" })] });
    await clicar(/^Escolher modelo/);
    expect(botoes()).toEqual(["Continuar no Conta da padaria", "Trocar para CODEX 2", "Esperar o limite", "Escolher modelo", "CODEX 2", "Qwen"]);
    expect(bloco().getByText("Conta da padaria está em 80% do limite de 5 horas. A tarefa espera você escolher.")).toBeTruthy();
    await clicar(/^Usar CODEX 2: /);
    expect(de("escolher_modelo")).toEqual([{ terminal: "login-front", em: 500, escolha: "usar:codex-dev" }]);
  });

  test("Trocar para outro modelo só existe se houver um", async () => {
    await montar({ pendentes: [pendente()] });
    expect(botoes()).toEqual(["Continuar no Claude", "Esperar o limite", "Escolher modelo"]);
  });

  test("sem-modelo só tem Escolher modelo, com os da cadeia primeiro e sem os removidos", async () => {
    const { de, emitir } = await montar({ modelos, pendentes: [pendente({ tipo: "sem-modelo", modelo: undefined, cadeia: ["codex", "claude"] })] });
    expect(botoes()).toEqual(["Escolher modelo"]);
    expect(de("modelos")).toEqual([]);
    await clicar(/^Escolher modelo/);
    expect(botao(/^Escolher modelo/).getAttribute("aria-expanded")).toBe("true");
    expect(botoes()).toEqual(["Escolher modelo", "CODEX", "CLAUDE", "QWEN"]);
    await clicar(/^Usar CODEX/);
    expect(de("escolher_modelo")).toEqual([{ terminal: "login-front", em: pendente().em, escolha: "usar:codex-dev" }]);
    await emitir("limites", semLimites);
    expect(bloco().getByText("Ninguém esperando você.")).toBeTruthy();
  });

  test("uma escolha recusada mostra o motivo e deixa tentar de novo", async () => {
    const motivo = "O pedido mudou. Confira a lista.";
    const { de } = await montar({ pendentes: [pendente()], escolher_modelo: { enviado: false, incerto: false, motivo } });
    await clicar(/^Continuar/);
    expect(bloco().getByText(motivo)).toBeTruthy();
    await clicar(/^Continuar/);
    expect(de("escolher_modelo")).toHaveLength(2);
  });

  test.each([
    ["incerta", { enviado: false, incerto: true, motivo: "O script do Herdr demorou demais e foi parado." }],
    ["sem resposta do Dux", () => { throw "O script do Herdr demorou demais e foi parado."; }],
  ])("uma escolha %s fica presa até o pedido mudar", async (_, escolher_modelo) => {
    const { de, emitir } = await montar({ pendentes: [pendente()], escolher_modelo });
    await clicar(/^Continuar/);
    expect(bloco().getByText("O script do Herdr demorou demais e foi parado.")).toBeTruthy();
    await clicar(/^Esperar o limite/);
    expect(de("escolher_modelo")).toHaveLength(1);
    await emitir("limites", { ...semLimites, pendentes: [pendente({ em: 900 })] });
    expect(desligado(/^Continuar/)).toBe(false);
  });

  test("lista de modelos que não deu para ler", async () => {
    await montar({ pendentes: [pendente()], modelos: () => { throw "sem Python"; } });
    await clicar(/^Escolher modelo/);
    expect(bloco().getByText(/Não deu para ler os modelos.*sem Python/)).toBeTruthy();
  });
});

describe("sem itens", () => {
  const VAZIO = "Ninguém esperando você.";

  test("carregando até ler tudo, e só então vazio", async () => {
    const { emitir } = await montar({ estado_atual: { conexao: null, terminais: null, tarefas: null, limites: null } });
    const carregando = () => bloco().getByText("Lendo…");
    carregando();
    await emitir("conexao", { ok: true, erro: null });
    await emitir("terminais", []);
    await emitir("tarefas", { runs: [] });
    // O uso chega antes das pendências.
    await emitir("limites", { uso: {}, pendentes: null, erro: null });
    carregando();
    await emitir("limites", semLimites);
    expect(bloco().getByText(VAZIO)).toBeTruthy();
  });

  test("telas que não deu para ler tomam o lugar da frase, também com algo para depois", async () => {
    vi.useFakeTimers();
    try {
      const lado = (address: string) => terminal({ address, name: address, parent: "t1" });
      const { respostas, emitir } = await montar({ terminais: [lado("t5"), lado("t6")], ler_tela: () => { throw "sem conexão"; } });
      const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
      bloco().getByText(VAZIO);
      await passar(3_000);
      bloco().getByText("Não deu para ler a tela de 2 agentes. Pode haver pergunta sem aparecer aqui.");
      expect(bloco().queryByText(VAZIO)).toBeNull();
      await emitir("terminais", [cto, lado("t5"), front()]);
      await clicar(/^Responder depois/);
      bloco().getByText("1 para depois");
      bloco().getByText("Não deu para ler a tela de 1 agente. Pode haver pergunta sem aparecer aqui.");
      respostas.ler_tela = "";
      await emitir("terminais", [cto, lado("t5")]);
      await passar(3_000);
      bloco().getByText(VAZIO);
    } finally {
      vi.useRealTimers();
    }
  });

  test("sem conexão: o erro e Tentar de novo, com as tarefas seguradas à vista", async () => {
    const { de, emitir } = await montar({ terminais: [front()] });
    await emitir("conexao", { ok: false, erro: "O Herdr core está parado." });
    const aviso = bloco().getByRole("alert");
    expect(aviso.textContent).toContain("Sem conexão com o HerdrO Herdr core está parado.");
    expect(bloco().getByText("As perguntas dos agentes voltam quando a conexão voltar.")).toBeTruthy();
    expect(bloco().queryByText(VAZIO)).toBeNull();
    await emitir("limites", { ...semLimites, pendentes: [pendente()] });
    expect(botoes()).toContain("Continuar no Claude");
    await clicar(/^Tentar de novo/);
    expect(de("tentar_de_novo").filter(({ qual }) => qual !== "pausas")).toEqual([{ qual: "conexao" }]);
    expect(botao(/^Tentando de novo…/)).toBeTruthy();
    await emitir("conexao", { ok: true, erro: null });
    expect(bloco().queryByText(/voltam quando a conexão voltar/)).toBeNull();
  });

  test.each([["limites", { ...semLimites, erro: "sem Python" }], ["tarefas", { erro: "sem Python" }]])("falha ao ler %s nunca parece vazio", async (qual, valor) => {
    const { de, emitir } = await montar();
    await emitir(qual, valor);
    expect(bloco().getByRole("alert").textContent).toContain("sem Python");
    expect(bloco().queryByText(VAZIO)).toBeNull();
    await clicar(/^Tentar de novo/);
    expect(de("tentar_de_novo").filter((p) => p.qual !== "pausas")).toEqual([{ qual }]);
    await emitir(qual, { ...semLimites, runs: [] });
    await waitFor(() => expect(bloco().getByText(VAZIO)).toBeTruthy());
  });
});

test("o item que abre com um clique muda de fundo com o mouse em cima", () => {
  expect(readFileSync("src/blocos/bloco.css", "utf8")).toMatch(/\.pedido\.abre:hover \{\s*background: var\(--menu\);/);
});

test("o pedido de um líder diz só o nome do time, uma vez; com outro líder igual, também o do terminal", async () => {
  const lider = (t: Partial<Terminal>) => terminal({ address: "t5", name: "cto-horta", template: "cto", cwd: "C:/projetos/horta", status: "blocked", status_kind: "question", status_msg: "answer: Pode? (Sim · Não)", status_ms: 5, ...t });
  const { emitir } = await montar({ terminais: [lider({})] });
  const titulos = () => bloco().getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
  expect(titulos()).toEqual(["horta (CTO)"]);
  expect(bloco().getByRole("button", { name: "Sim: horta (CTO)" })).toBeTruthy();
  await emitir("terminais", [lider({}), lider({ address: "t6", name: "cto-horta-2" })]);
  expect(titulos()).toEqual(["horta (CTO), cto-horta", "horta (CTO), cto-horta-2"]);
});
