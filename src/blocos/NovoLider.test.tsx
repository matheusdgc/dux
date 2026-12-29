import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { terminal } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { leaderStart } from "../regras/painel";
import type { Equipe, LiderAberto, NovoLider, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";
import { esquecerEscritas } from "./EscreverPedido";

const AGORA = new Date(2026, 11, 22, 10).getTime();
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  workerFalso();
  esquecerEscritas();
});

const LOJA = "C:/projetos/loja", JARDIM = "C:/projetos/jardim", HORTA = "C:/projetos/horta";
const DEV = "# Time", MKT = "---\narea: marketing\n---\n";
const equipe = (pasta: string, time: string | null = null, existe = true): Equipe => ({ pasta, existe, time });
const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "idle", cwd: LOJA, created_ms: 5 });
const PARADA = { rodando: false, ate_ms: 0, erro: null };
const aberto = (l: Partial<LiderAberto> = {}): LiderAberto => ({ terminal: "t9", nome: "cto-jardim", created_ms: AGORA, ja_aberto: false, ...l });

interface Inicio { terminais?: Terminal[]; equipes?: Equipe[]; estado?: object; [comando: string]: unknown }
async function montar({ terminais = [cto], equipes = [equipe(LOJA, DEV), equipe(JARDIM, DEV), equipe(HORTA)], estado = {}, ...respostas }: Inicio = {}) {
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, terminais, projetos: equipes.map((e) => e.pasta), volta: PARADA, ...estado }, equipes, abrir_lider: aberto(), ler_tela: "", ...respostas,
  });
  await act(async () => { render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return nucleo;
}
const MAIS = "Novo líder: Times";
const mais = () => within(screen.getByRole("navigation", { name: "Menu" })).getByRole("button", { name: MAIS });
const abrirCaixa = async () => {
  mais().focus();
  await act(async () => { fireEvent.click(mais()); });
};
const caixa = () => within(screen.getByRole("dialog", { name: "Novo líder" }));
const fechada = () => expect(screen.queryByRole("dialog")).toBeNull();
const botao = (nome: string | RegExp) => caixa().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const frente = (nome: RegExp) => act(async () => { fireEvent.click(caixa().getByRole("radio", { name: nome })); });
const campo = (nome: string) => caixa().getByRole<HTMLInputElement>("textbox", { name: nome });
const escrever = (nome: string, value: string) => act(async () => { fireEvent.change(campo(nome), { target: { value } }); });
const TAREFA = "Primeira tarefa (opcional)", NOME = "Nome da frente";
/** "jardim: time montado [Abrir CTO]" */
const linhas = () => caixa().getAllByRole("listitem").map((li) => {
  const texto = (seletor: string) => li.querySelector(seletor)?.textContent ?? "";
  return `${texto(".projeto")}: ${texto(".menor")} [${texto("button")}]`;
});
const preso = (b: HTMLElement) => b.getAttribute("aria-disabled") === "true";
const porque = (b: HTMLElement) => document.getElementById(b.getAttribute("aria-describedby")!)?.textContent;
const abas = () => screen.queryAllByRole("tab").map((aba) => aba.getAttribute("aria-label"));
const pedidos = ({ de }: { de(c: string): unknown[] }) => de("abrir_lider").map((d) => (d as { pedido: NovoLider }).pedido);
/** Uma resposta que o teste dá quando quer. */
function adiada<T>() {
  let dar!: (valor: T) => void, negar!: (erro: string) => void;
  const promessa = new Promise<T>((r, n) => { dar = r; negar = n; });
  return { responder: () => promessa, dar: (v: T) => act(async () => dar(v)), negar: (e: string) => act(async () => negar(e)) };
}

describe("cada linha diz o que vai acontecer", () => {
  test("CTO: aberto, time montado, sem time e pasta que sumiu", async () => {
    await montar({ equipes: [equipe(LOJA, DEV), equipe(JARDIM, DEV), equipe(HORTA), equipe("C:/projetos/padaria", null, false)] });
    await abrirCaixa();
    expect(linhas()).toEqual([
      "loja: CTO aberto [Abrir terminal]", "jardim: time montado [Abrir CTO]", "horta: sem time: ele entrevista você [Abrir CTO]", "padaria: não achei a pasta []", "Outra pasta:  [Escolher]",
    ]);
    expect(caixa().getAllByRole("radio").map((r) => r.closest("label")!.textContent)).toEqual([
      "CTO Desenvolve o sistema: planeja, chama os papéis e revisa.", "CMO Cuida do marketing: estratégia, textos e campanhas.", "Outra Um líder para outra área, com o nome que você der.",
    ]);
  });

  test("CMO: na subpasta de quem já tem outro time, e na pasta de quem não tem", async () => {
    const nucleo = await montar({ equipes: [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT), equipe(JARDIM, DEV), equipe(HORTA)] });
    await abrirCaixa();
    await frente(/^CMO/);
    expect(linhas().slice(0, 3)).toEqual([
      "loja: time montado [Abrir CMO em marketing/]", "jardim: sem time: ele entrevista você [Abrir CMO em marketing/]", "horta: sem time: ele entrevista você [Abrir CMO]",
    ]);
    await clicar("Abrir CMO em marketing/: jardim");
    expect(pedidos(nucleo)).toEqual([{
      pasta: JARDIM, sub: "marketing", tipo: "cmo", frente: "", nome: "cmo-jardim", mensagem: leaderStart("cmo", `${JARDIM}/marketing`, "", "", JARDIM).prompt,
    }]);
  });

  test("outra frente: presa até ter nome, menos no projeto que já é de uma", async () => {
    const nucleo = await montar({ equipes: [equipe(LOJA, DEV), equipe(HORTA), equipe(JARDIM, "---\nfrente: Vendas\n---\n")] });
    await abrirCaixa();
    expect(caixa().queryByRole("textbox", { name: NOME })).toBeNull();
    await frente(/^Outra/);
    expect(linhas().slice(0, 3)).toEqual(["loja:  [Abrir líder]", "horta:  [Abrir líder]", "jardim: time montado [Abrir líder de Vendas]"]);
    const daHorta = botao("Abrir líder: horta");
    expect([preso(daHorta), porque(daHorta), preso(botao(/: jardim$/))]).toEqual([true, "Escreva o nome da frente.", false]);
    fireEvent.click(daHorta);
    expect(pedidos(nucleo)).toEqual([]);
    await escrever(NOME, "Jurídico");
    expect(linhas()[0]).toBe("loja: sem time: ele entrevista você [Abrir líder de Jurídico em juridico/]");
    await clicar("Abrir líder de Jurídico: horta");
    expect(pedidos(nucleo)).toEqual([expect.objectContaining({ pasta: HORTA, sub: null, tipo: "lider", frente: "Jurídico", nome: "lider-horta" })]);
  });
});

describe("abrir", () => {
  test("diz que está abrindo, chama uma vez com clique duplo, e no fim fecha a caixa e abre o terminal", async () => {
    const { responder, dar } = adiada<LiderAberto>();
    const nucleo = await montar({ abrir_lider: responder });
    await abrirCaixa();
    await escrever(TAREFA, "  Fazer o site ");
    act(() => { fireEvent.click(botao("Abrir CTO: jardim")); fireEvent.click(botao("Abrir CTO: jardim")); });
    await clicar("Abrir CTO: horta");
    expect(pedidos(nucleo)).toEqual([{ pasta: JARDIM, sub: null, tipo: "cto", frente: "", nome: "cto-jardim", mensagem: leaderStart("cto", JARDIM, "Fazer o site").prompt }]);
    expect(caixa().getByText("Abrindo o CTO de jardim…").getAttribute("role")).toBe("status");
    expect(["Abrir CTO: jardim", "Abrir CTO: horta"].map((b) => preso(botao(b)))).toEqual([true, true]);
    expect(campo(TAREFA).readOnly).toBe(true);
    await dar(aberto());
    fechada();
    expect(abas()).toContain("Terminal: cto-jardim");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Terminal: cto-jardim" }));
    // A tarefa foi com ele.
    await abrirCaixa();
    expect(campo(TAREFA).value).toBe("");
  });

  test("a falha fica na linha do projeto, com a caixa e o texto; e some no clique seguinte", async () => {
    const nucleo = await montar({ abrir_lider: () => { throw "O disco desta pasta não respondeu."; } });
    await abrirCaixa();
    await escrever(TAREFA, "Fazer o site");
    await clicar("Abrir CTO: jardim");
    const alerta = caixa().getByRole("alert");
    expect([alerta.textContent, alerta.closest("li")!.querySelector(".projeto")!.textContent]).toEqual(["O disco desta pasta não respondeu.", "jardim"]);
    expect([campo(TAREFA).value, preso(botao("Abrir CTO: jardim"))]).toEqual(["Fazer o site", false]);
    const { responder } = adiada<LiderAberto>();
    nucleo.respostas.abrir_lider = responder;
    await clicar("Abrir CTO: jardim");
    expect(caixa().queryByRole("alert")).toBeNull();
  });

  test("um que já estava aberto abre o terminal dele, e a tarefa que não foi continua escrita", async () => {
    await montar({ abrir_lider: aberto({ terminal: "t4", nome: "cto-jardim-2", ja_aberto: true }) });
    await abrirCaixa();
    await escrever(TAREFA, "Fazer o site");
    await clicar("Abrir CTO: jardim");
    fechada();
    expect(abas()).toContain("Terminal: cto-jardim-2");
    await abrirCaixa();
    expect(campo(TAREFA).value).toBe("Fazer o site");
  });

  test("Abrir terminal leva ao líder que está ali, sem abrir outro", async () => {
    const nucleo = await montar();
    await abrirCaixa();
    await clicar("Abrir terminal: loja");
    fechada();
    expect([abas(), pedidos(nucleo)]).toEqual([expect.arrayContaining(["Terminal: CTO, cto-loja"]), []]);
  });

  test("se a pessoa fechou a caixa e já escreve noutro lugar, o terminal não toma o lugar dela", async () => {
    const { responder, dar } = adiada<LiderAberto>();
    await montar({ abrir_lider: responder });
    await abrirCaixa();
    await clicar("Abrir CTO: jardim");
    await clicar("Fechar: Novo líder");
    const busca = screen.getByRole("searchbox", { name: "Buscar time ou tarefa" });
    busca.focus();
    await dar(aberto());
    expect([document.activeElement, abas().includes("Terminal: cto-jardim")]).toEqual([busca, false]);
  });

  test("um clique do mouse que já estava a caminho não abre nada", async () => {
    const nucleo = await montar();
    await abrirCaixa();
    await act(async () => { fireEvent.click(botao("Abrir CTO: jardim"), { detail: 1 }); });
    expect(pedidos(nucleo)).toEqual([]);
    expect(caixa().getByText("Espere um instante e clique de novo.")).toBeTruthy();
  });
});

describe("presa, com o motivo", () => {
  test.each([
    ["Espere os líderes voltarem.", { volta: { ...PARADA, rodando: true } }],
    ["Espere os líderes voltarem.", { volta: null }],
    ["Sem conexão com o Herdr.", { conexao: { ok: false, erro: "Parado." } }],
    ["Conectando ao Herdr…", { terminais: null }],
  ])("%s", async (motivo, estado) => {
    const nucleo = await montar({ estado });
    await abrirCaixa();
    const abre = botao("Abrir CTO: jardim");
    expect([preso(abre), porque(abre)]).toEqual([true, motivo]);
    await clicar("Abrir CTO: jardim");
    expect(pedidos(nucleo)).toEqual([]);
  });
});

describe("Outra pasta", () => {
  test("a escolhida entra na lista, com o foco no botão dela, e nada abre sozinho", async () => {
    const nucleo = await montar({ escolher_pasta: "C:/projetos/oficina" });
    await abrirCaixa();
    botao("Escolher: Outra pasta").focus();
    nucleo.respostas.equipes = [equipe(LOJA, DEV), equipe("C:/projetos/oficina")];
    await clicar("Escolher: Outra pasta");
    expect(document.activeElement).toBe(botao("Abrir CTO: oficina"));
    expect(pedidos(nucleo)).toEqual([]);
  });

  test("uma que é só a frente de outro projeto também aparece, se foi ela a escolhida", async () => {
    await montar({ equipes: [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT)], escolher_pasta: `${LOJA}/marketing` });
    await abrirCaixa();
    expect(linhas()).toHaveLength(2);
    await clicar("Escolher: Outra pasta");
    expect(linhas()[1]).toMatch(/^loja\/marketing: /);
  });

  test("desistir não muda nada, e uma falha é dita", async () => {
    const nucleo = await montar({ escolher_pasta: null });
    await abrirCaixa();
    const antes = linhas();
    await clicar("Escolher: Outra pasta");
    expect([linhas(), caixa().queryByRole("alert")]).toEqual([antes, null]);
    nucleo.respostas.escolher_pasta = () => { throw "O Dux não consegue usar uma pasta com este nome."; };
    await clicar("Escolher: Outra pasta");
    expect(caixa().getByRole("alert").textContent).toBe("O Dux não consegue usar uma pasta com este nome.");
  });
});

describe("o foco e o que ficou escrito", () => {
  test("começa na frente marcada; Esc e Fechar o devolvem ao botão que abriu, e a tarefa sobrevive", async () => {
    await montar();
    await abrirCaixa();
    expect(document.activeElement).toBe(caixa().getByRole("radio", { name: /^CTO/ }));
    await escrever(TAREFA, "Fazer o site");
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); });
    fechada();
    expect(document.activeElement).toBe(mais());
    await abrirCaixa();
    expect(campo(TAREFA).value).toBe("Fazer o site");
    await clicar("Fechar: Novo líder");
    fechada();
    expect(document.activeElement).toBe(mais());
  });

  test("o que chega não tira o foco nem troca ninguém de lugar", async () => {
    const { emitir } = await montar();
    await abrirCaixa();
    campo(TAREFA).focus();
    await emitir("terminais", [cto, { ...cto, address: "t3", name: "cto-jardim", cwd: JARDIM }]);
    expect(document.activeElement).toBe(campo(TAREFA));
    expect(linhas().slice(0, 2)).toEqual(["loja: CTO aberto [Abrir terminal]", "jardim: CTO aberto [Abrir terminal]"]);
  });
});

test("os times são lidos ao abrir o Dux e a caixa, quando muda a lista ou um líder, e quando a janela volta ao foco", async () => {
  const { de, emitir } = await montar();
  let antes = de("equipes").length;
  expect(antes).toBeGreaterThan(0);
  const leu = () => { const n = de("equipes").length - antes; antes += n; return n; };
  await emitir("terminais", [{ ...cto, status: "working" }]);
  expect(leu()).toBe(0);
  await emitir("terminais", []);
  expect(leu()).toBe(1);
  await emitir("projetos", [LOJA]);
  expect(leu()).toBe(1);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(leu()).toBe(1);
  await abrirCaixa();
  expect(leu()).toBe(1);
});

test("uma leitura que falha, ou que chega fora de ordem, não troca a lista que já se tinha", async () => {
  const nucleo = await montar(), velha = adiada<Equipe[]>();
  await abrirCaixa();
  const reler = () => act(async () => { window.dispatchEvent(new Event("focus")); });
  nucleo.respostas.equipes = () => { throw "não deu"; };
  await reler();
  expect(linhas()).toHaveLength(4);
  nucleo.respostas.equipes = velha.responder;
  await reler();
  nucleo.respostas.equipes = [equipe(LOJA, DEV)];
  await reler();
  await velha.dar([]);
  expect(linhas()).toHaveLength(2);
});
