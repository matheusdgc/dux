/** Arquivar uma tarefa em Times, desfazer, e ver e restaurar as arquivadas. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { duasOrganizacoes, entregou, papel, pendente, run, soPessoal, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Organizacoes, Pendente, Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

const AGORA = new Date(2026, 11, 30, 10).getTime(), SEG = AGORA / 1000;
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  Element.prototype.scrollIntoView = () => {};
});

const LOJA = "C:/projetos/loja", PADARIA = "C:/projetos/padaria";
const tarefa = (nome: string, em: number, r: Partial<Run> = {}, pasta = LOJA) =>
  run({ run: nome, grupo: nome, sigla: `${nome}-R02-261230`, mtime: SEG - em, project: pasta, folder: pasta, dir: `${pasta}/.herdr/runs/${nome}`, roles: [entregou("back", { report_em: SEG - em })], cto: { address: "z9", name: "cto-de-antes" }, ...r });
const arquivo = (r: Run): Run => ({ ...r, archived: true, dir: r.dir.replace("/runs/", "/runs/_arquivo/") });
const vitrine = tarefa("vitrine", 100), fix = tarefa("vitrine-fix", 50, { grupo: "vitrine" }), login = tarefa("login", 200), carrinho = tarefa("carrinho", 300), massa = tarefa("massa", 400, {}, PADARIA);
const chave = (r: Run) => `${r.project.toLowerCase()}|${r.grupo}`;

/** Onde o núcleo de mentira diz que a pasta ficou: não é o que a tela calcularia. */
const novo = (dir: string) => `${dir}#novo`;
interface Mundo { runs?: Run[]; terminais?: Terminal[]; pendentes?: Pendente[]; organizacoes?: Organizacoes; conexao?: unknown; [comando: string]: unknown }
async function montar({ runs = [vitrine, fix, login, carrinho], terminais = [], pendentes = [], organizacoes = soPessoal, conexao = tudoLido.conexao, ...respostas }: Mundo = {}) {
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, conexao, terminais, tarefas: { runs, lido_em: SEG }, limites: { ...semLimites, pendentes }, organizacoes }, ler_relatorio: "",
    arquivar_tarefa: ({ dirs }: { dirs: string[] }) => dirs.map(novo), restaurar_tarefa: ({ dirs }: { dirs: string[] }) => dirs.map(novo), ...respostas,
  });
  await act(async () => {
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}} ultimaVisita={SEG - 9000}><Arranjo salvo={tresBlocos()} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>);
  });
  return { ...nucleo, ler: (runs: Run[]) => nucleo.emitir("tarefas", { runs, lido_em: SEG }) };
}
const bloco = () => within(screen.getByRole("tabpanel", { name: "Times" }));
const texto = () => screen.getByRole("tabpanel", { name: "Times" }).textContent!;
const detalhe = () => bloco().getByRole("region", { name: "Tarefa escolhida" });
const nome = () => within(detalhe()).queryByRole("heading", { level: 2 })?.textContent;
const botao = (nome: string | RegExp) => bloco().getByRole("button", { name: nome });
const tem = (nome: string | RegExp) => bloco().queryAllByRole("button", { name: nome }).length;
const preso = (nome: string | RegExp) => botao(nome).getAttribute("aria-disabled") === "true";
const clicar = (nome: string | RegExp) => act(async () => { botao(nome).focus(); fireEvent.click(botao(nome)); });
const linha = (r: Run) => document.querySelector<HTMLElement>(`.linha-do-time[data-chave="${chave(r)}"]`);
const escolher = (r: Run) => act(async () => { const b = linha(r)!.querySelector("button")!; b.focus(); fireEvent.click(b); });
const comFoco = () => document.activeElement!;
const fila = () => [...document.querySelectorAll(".arquivadas li b")].map((b) => b.textContent);
const VITRINE = "vitrine-R02-261230", LOGIN = "login-R02-261230", CARRINHO = "carrinho-R02-261230";
/** Um comando que só responde quando o teste manda. */
function lento() {
  let responder!: (dirs: string[]) => void, recusar!: (motivo: string) => void;
  return { comando: () => new Promise<string[]>((r, x) => { responder = r; recusar = x; }), responder: (dirs: string[]) => act(async () => responder(dirs)), recusar: (motivo: string) => act(async () => recusar(motivo)) };
}

describe("Arquivar", () => {
  test("manda todas as rodadas do cartão, diz que foi e leva o foco ao Desfazer", async () => {
    const { de, ler } = await montar();
    await escolher(vitrine);
    await clicar(`Arquivar: ${VITRINE}`);
    expect(de("arquivar_tarefa")).toEqual([{ dirs: [vitrine.dir, fix.dir] }]);
    expect(botao(`Desfazer: ${VITRINE}`).closest("[aria-live=polite]")!.textContent).toBe(`${VITRINE} foi arquivada. Desfazer`);
    expect(comFoco()).toBe(botao(`Desfazer: ${VITRINE}`));
    await ler([login, carrinho, arquivo(vitrine), arquivo(fix)]);
    expect([linha(vitrine), comFoco()]).toEqual([null, botao(`Desfazer: ${VITRINE}`)]);
  });

  test("a escolhida que saiu dá lugar à vizinha, e onde só cabe um a lista volta", async () => {
    await montar();
    await escolher(login);
    expect(document.querySelector(".times")!.hasAttribute("data-abriu")).toBe(true);
    await clicar(`Arquivar: ${LOGIN}`);
    expect([nome(), document.querySelector(".times")!.hasAttribute("data-abriu")]).toEqual([CARRINHO, false]);
    await escolher(carrinho);
    await clicar(`Arquivar: ${CARRINHO}`);
    expect(nome()).toBe(VITRINE);
  });

  test("a última da lista não deixa o foco perdido", async () => {
    const { ler } = await montar({ runs: [login] });
    await clicar(`Arquivar: ${LOGIN}`);
    await ler([arquivo(login)]);
    expect(comFoco()).toBe(botao(`Desfazer: ${LOGIN}`));
    expect(detalhe().textContent).toContain("Escolha uma tarefa na lista.");
  });

  test("Desfazer usa os lugares que o núcleo devolveu, e o foco volta para a linha", async () => {
    const { de, ler } = await montar();
    await escolher(vitrine);
    await clicar(`Arquivar: ${VITRINE}`);
    await ler([login, carrinho, arquivo(vitrine), arquivo(fix)]);
    await clicar(`Desfazer: ${VITRINE}`);
    expect(de("restaurar_tarefa")).toEqual([{ dirs: [novo(vitrine.dir), novo(fix.dir)] }]);
    expect([texto().includes(`${VITRINE} voltou para a lista.`), tem(/^Desfazer/)]).toEqual([true, 0]);
    expect(comFoco()).not.toBe(document.body);
    await ler([vitrine, fix, login, carrinho]);
    expect([comFoco(), nome()]).toEqual([linha(vitrine), VITRINE]);
  });

  test("não toma o foco de quem já está noutro lugar, nem a tarefa que a pessoa abriu enquanto isso", async () => {
    const { comando, responder } = lento();
    const { ler } = await montar({ arquivar_tarefa: comando });
    await escolher(vitrine);
    await clicar(`Arquivar: ${VITRINE}`);
    await escolher(carrinho);
    const outro = linha(carrinho)!.querySelector("button")!;
    await responder(["x", "y"]);
    expect([comFoco(), nome()]).toEqual([outro, CARRINHO]);
    await ler([login, carrinho, arquivo(vitrine), arquivo(fix)]);
    await clicar(`Desfazer: ${VITRINE}`);
    outro.focus();
    await ler([vitrine, fix, login, carrinho]);
    expect([comFoco(), nome()]).toEqual([outro, CARRINHO]);
  });

  test.each([
    ["trabalhando", { terminais: [terminal({ address: "t2", name: "login-back-claude", status: "working" })] }, "Back está trabalhando nela."],
    ["parado sem entregar", { terminais: [terminal({ address: "t2", name: "login-back-claude", status: "idle" })] }, "Back parou sem entregar. Feche o terminal dele para arquivar."],
    ["à espera de um modelo", { pendentes: [pendente({ terminal: "login-back" })] }, "Back espera um modelo nela."],
    ["sem conexão", { conexao: { ok: false, erro: "caiu" } }, "Sem conexão com o Herdr, não dá para saber se alguém trabalha nela."],
  ])("com um papel %s fica preso, diz por quê e não chama nada", async (_, mundo, motivo) => {
    const { de } = await montar({ runs: [{ ...login, roles: [papel("back")] }], ...mundo });
    const arquivar = botao(`Arquivar: ${LOGIN}`);
    expect([preso(`Arquivar: ${LOGIN}`), document.getElementById(arquivar.getAttribute("aria-describedby")!)!.textContent]).toEqual([true, motivo]);
    await clicar(`Arquivar: ${LOGIN}`);
    expect(de("arquivar_tarefa")).toEqual([]);
  });

  test("uma linha que é só um pedido do líder não tem", async () => {
    await montar({ runs: [], terminais: [terminal({ address: "l1", name: "cto-loja", template: "cto", status: "blocked", status_kind: "question", status_msg: "answer: Qual cor? (Azul · Verde)" })] });
    expect([nome(), tem(/^Arquivar/)]).toEqual(["Pedido do líder", 0]);
  });

  test("a recusa do núcleo diz o motivo ao lado do botão, a tarefa continua escolhida e não há Desfazer", async () => {
    const motivo = "Um arquivo desta tarefa está aberto em outro programa. Feche e tente de novo.";
    await montar({ arquivar_tarefa: () => Promise.reject(motivo) });
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    expect(within(detalhe()).getByRole("alert").textContent).toBe(`Não deu para arquivar ${LOGIN}${motivo}`);
    expect([nome(), comFoco(), tem(/^Desfazer/)]).toEqual([LOGIN, botao(`Arquivar: ${LOGIN}`), 0]);
    await escolher(carrinho);
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  test("a recusa some quando uma leitura não tem mais a tarefa no lugar", async () => {
    const { ler } = await montar({ arquivar_tarefa: () => Promise.reject("A tarefa mudou de lugar. Confira a lista.") });
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await ler([vitrine, fix, login, carrinho]);
    expect(bloco().getByRole("alert").textContent).toContain(LOGIN);
    await ler([vitrine, fix, carrinho, arquivo(login)]);
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  test("a recusa que chega com outra tarefa aberta fica no alto, e a volta a ela não rola o detalhe até o fim", async () => {
    const { comando, recusar } = lento(), rolou = vi.fn();
    Element.prototype.scrollIntoView = function () { if (this.matches(".arquivar")) rolou(); };
    await montar({ arquivar_tarefa: comando });
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await escolher(carrinho);
    await recusar("Não deu.");
    expect([within(detalhe()).queryByRole("alert"), bloco().getByRole("alert").textContent]).toEqual([null, `Não deu para arquivar ${LOGIN}Não deu.`]);
    await escolher(login);
    expect([within(detalhe()).getByRole("alert").textContent, rolou.mock.calls.length]).toEqual([`Não deu para arquivar ${LOGIN}Não deu.`, 0]);
    // De novo, agora com ela aberta.
    await clicar(`Arquivar: ${LOGIN}`);
    await recusar("Não deu.");
    expect(rolou).toHaveBeenCalledTimes(1);
  });

  test("a recusa de uma tarefa de outra organização não aparece", async () => {
    const { comando, recusar } = lento();
    const { emitir } = await montar({ runs: [login, massa], organizacoes: duasOrganizacoes("pessoal"), arquivar_tarefa: comando });
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await emitir("organizacoes", duasOrganizacoes("empresa"));
    await recusar("Não deu.");
    expect([bloco().queryByRole("alert"), texto().includes("login")]).toEqual([null, false]);
  });

  test("arquivar uma atrás da outra não escolhe nem solta a que já foi", async () => {
    const { ler } = await montar();
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await clicar(`Arquivar: ${CARRINHO}`);
    expect(nome()).toBe(VITRINE);
    await escolher(login);
    expect(preso(`Arquivar: ${LOGIN}`)).toBe(true);
    // Uma leitura do meio: só a primeira saiu.
    await ler([vitrine, fix, carrinho, arquivo(login)]);
    await escolher(carrinho);
    expect(preso(`Arquivar: ${CARRINHO}`)).toBe(true);
  });

  test("a desfeita antes de a lista mudar pode ser arquivada de novo", async () => {
    await montar({ restaurar_tarefa: () => [login.dir] });
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await clicar(`Desfazer: ${LOGIN}`);
    expect([nome(), preso(`Arquivar: ${LOGIN}`)]).toEqual([LOGIN, false]);
  });

  test("desfeita com o arquivo cheio, que nunca a mostrou, ainda espera a leitura", async () => {
    const { ler } = await montar();
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await ler([vitrine, fix, carrinho]);
    await clicar(`Desfazer: ${LOGIN}`);
    await ler([vitrine, fix, login, carrinho]);
    expect([comFoco(), nome()]).toEqual([linha(login), LOGIN]);
  });

  test("a que volta pelo Herdr leva a frase embora", async () => {
    const { ler } = await montar();
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    // Uma leitura que começou antes.
    await ler([vitrine, fix, login, carrinho]);
    expect(tem(`Desfazer: ${LOGIN}`)).toBe(1);
    await ler([vitrine, fix, carrinho, arquivo(login)]);
    await ler([vitrine, fix, login, carrinho]);
    expect([tem(/^Desfazer/), texto().includes("foi arquivada")]).toEqual([0, false]);
  });

  test("a parte mais antiga que entra na lista não passa pela que foi, e a frase diz que ela ficou", async () => {
    const login2 = tarefa("login2", 10, { grupo: "login" }), LOGIN2 = "login2-R02-261230";
    const { ler } = await montar({ runs: [login2, carrinho] });
    await escolher(login2);
    await clicar(`Arquivar: ${LOGIN2}`);
    const frase = () => bloco().queryByRole("button", { name: /^Desfazer/ })?.closest("p")!.textContent;
    expect(frase()).toBe(`${LOGIN2} foi arquivada. Desfazer`);
    await ler([carrinho, login, arquivo(login2)]);
    expect([frase(), linha(login)]).toEqual([`${LOGIN2} foi arquivada. Uma parte mais antiga dela continua na lista. Desfazer`, expect.any(HTMLElement)]);
    // Uma rodada nova não é uma parte mais antiga.
    await ler([carrinho, tarefa("login3", 0, { grupo: "login" }), arquivo(login2)]);
    expect(frase()).toBe(`${LOGIN2} foi arquivada. Desfazer`);
    // A própria, de volta pelo Herdr, leva a frase.
    await ler([carrinho, login, login2]);
    expect(frase()).toBeUndefined();
  });

  test("um Enter segurado não chega a desfazer, e um novo sim", async () => {
    await montar();
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    const vale = (repeat: boolean) => fireEvent.keyDown(botao(`Desfazer: ${LOGIN}`), { key: "Enter", repeat });
    expect([vale(true), vale(false)]).toEqual([false, true]);
  });

  test("dois cliques são uma chamada, e o segundo clique do mouse não cai no Desfazer", async () => {
    const { comando, responder } = lento();
    const { de } = await montar({ arquivar_tarefa: comando, runs: [login, carrinho, arquivo(vitrine)] });
    await clicar(/^Mostrar: tarefas arquivadas/);
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await clicar(`Arquivar: ${LOGIN}`);
    expect([de("arquivar_tarefa").length, preso(`Arquivar: ${LOGIN}`), preso(`Restaurar: ${VITRINE}`)]).toEqual([1, true, true]);
    await responder([arquivo(login).dir]);
    await act(async () => { fireEvent.click(botao(`Desfazer: ${LOGIN}`), { detail: 2 }); });
    expect([de("restaurar_tarefa"), preso(`Restaurar: ${VITRINE}`)]).toEqual([[], false]);
  });

  test("a que acabou de ir não é arquivada de novo antes de a lista mudar", async () => {
    const { de, ler } = await montar();
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await escolher(login);
    expect(preso(`Arquivar: ${LOGIN}`)).toBe(true);
    await ler([vitrine, fix, carrinho, arquivo(login)]);
    // Voltou pelo Herdr, no mesmo lugar.
    await ler([vitrine, fix, login, carrinho]);
    expect([preso(`Arquivar: ${LOGIN}`), de("arquivar_tarefa").length]).toEqual([false, 1]);
  });

  test("com outra organização na tela a frase sai, e na volta o Desfazer ainda vale", async () => {
    const { de, emitir } = await montar({ runs: [login, carrinho, massa], organizacoes: duasOrganizacoes("pessoal") });
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await emitir("organizacoes", duasOrganizacoes("empresa"));
    expect(texto()).not.toContain("login");
    await emitir("organizacoes", duasOrganizacoes());
    await clicar(`Desfazer: ${LOGIN}`);
    expect(de("restaurar_tarefa")).toEqual([{ dirs: [novo(login.dir)] }]);
  });

  test("a recusa do Desfazer diz o motivo e deixa tentar de novo", async () => {
    await montar({ restaurar_tarefa: () => Promise.reject("Já existe uma tarefa com esse nome em andamento.") });
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await clicar(`Desfazer: ${LOGIN}`);
    expect(bloco().getByRole("alert").textContent).toBe(`Não deu para restaurar ${LOGIN}Já existe uma tarefa com esse nome em andamento.`);
    expect(comFoco()).toBe(botao(`Desfazer: ${LOGIN}`));
  });

  test("a recusa do Desfazer fica até a leitura que tira a tarefa do arquivo", async () => {
    const { ler } = await montar({ arquivar_tarefa: () => [arquivo(login).dir], restaurar_tarefa: () => Promise.reject("Não deu.") });
    await escolher(login);
    await clicar(`Arquivar: ${LOGIN}`);
    await clicar(`Desfazer: ${LOGIN}`);
    const recusas = () => bloco().queryAllByRole("alert").length;
    // A primeira começou antes de arquivar.
    await ler([vitrine, fix, login, carrinho]);
    expect(recusas()).toBe(1);
    await ler([vitrine, fix, carrinho, arquivo(login)]);
    expect(recusas()).toBe(1);
    await ler([vitrine, fix, login, carrinho]);
    expect(recusas()).toBe(0);
  });
});

describe("Arquivadas", () => {
  const guardadas = [arquivo(vitrine), arquivo(fix), arquivo(login)];

  test("nasce fechada, some com zero, e um dado novo não a abre nem fecha", async () => {
    const { ler } = await montar({ runs: [carrinho] });
    expect(texto()).not.toContain("Arquivadas");
    await ler([carrinho, ...guardadas]);
    expect([bloco().getByRole("heading", { name: "Arquivadas (2)" }), fila(), botao(/^Mostrar: tarefas arquivadas/).getAttribute("aria-expanded")]).toEqual([expect.anything(), [], "false"]);
    await clicar(/^Mostrar: tarefas arquivadas/);
    expect(fila()).toEqual([VITRINE, LOGIN]);
    await ler([carrinho, arquivo(login)]);
    expect(fila()).toEqual([LOGIN]);
    await clicar(/^Esconder: tarefas arquivadas/);
    await ler([carrinho, ...guardadas]);
    expect(fila()).toEqual([]);
  });

  test("cada linha diz o projeto e o dia, com o objetivo no mouse em cima", async () => {
    await montar({ runs: [carrinho, arquivo({ ...login, objetivo: "Arrumar o login" })] });
    await clicar(/^Mostrar: tarefas arquivadas/);
    const li = document.querySelector<HTMLElement>(".arquivadas li")!;
    expect([li.textContent, li.querySelector("[title]")!.getAttribute("title")]).toEqual([`${LOGIN} loja, 30/12 Restaurar`, `${LOGIN}\nArrumar o login`]);
  });

  test("com 20 lidas, de qualquer organização, avisa que pode haver outras", async () => {
    const muitas = Array.from({ length: 20 }, (_, i) => arquivo(tarefa(`t${i}`, i, {}, i ? LOJA : PADARIA)));
    const { ler } = await montar({ runs: muitas, organizacoes: duasOrganizacoes("pessoal") });
    const AVISO = "Só as 20 mais novas aparecem aqui.";
    expect(texto()).not.toContain(AVISO);
    await clicar(/^Mostrar: tarefas arquivadas/);
    expect([texto().includes(AVISO), fila().length]).toEqual([true, 19]);
    await ler(muitas.slice(1));
    expect(texto()).not.toContain(AVISO);
  });

  test("Restaurar manda as rodadas da linha, e o foco vai para a seguinte e depois para o título", async () => {
    const { de, ler } = await montar({ runs: [carrinho, ...guardadas] });
    await clicar(/^Mostrar: tarefas arquivadas/);
    await clicar(`Restaurar: ${VITRINE}`);
    expect(de("restaurar_tarefa")).toEqual([{ dirs: [arquivo(vitrine).dir, arquivo(fix).dir] }]);
    expect([texto().includes(`${VITRINE} voltou para a lista.`), nome()]).toEqual([true, CARRINHO]);
    await ler([carrinho, vitrine, fix, arquivo(login)]);
    expect(comFoco()).toBe(document.querySelector(".arquivadas li"));
    await ler([carrinho, vitrine, fix, arquivo(login), arquivo(massa)]);
    await clicar("Restaurar: massa-R02-261230");
    await ler([carrinho, vitrine, fix, massa, arquivo(login)]);
    expect(comFoco()).toBe(document.querySelector(".arquivadas"));
  });

  test("restaurar a última leva o foco à linha dela", async () => {
    const { ler } = await montar({ runs: [carrinho, arquivo(login)] });
    await clicar(/^Mostrar: tarefas arquivadas/);
    await clicar(`Restaurar: ${LOGIN}`);
    await ler([carrinho, login]);
    expect([comFoco(), nome()]).toEqual([linha(login), CARRINHO]);
  });

  test("uma antiga abre as entregas já vistas do time dela, onde ela está", async () => {
    const velha = tarefa("login", 90_000), outra = tarefa("massa", 90_000, {}, PADARIA);
    const { ler } = await montar({ runs: [carrinho, outra, arquivo(velha)] });
    await clicar(/^Mostrar: tarefas arquivadas/);
    await clicar(`Restaurar: ${LOGIN}`);
    await ler([carrinho, outra, velha]);
    expect([linha(velha), linha(outra)]).toEqual([expect.any(HTMLElement), null]);
    expect(comFoco()).toBe(linha(velha));
    // Fechada depois pela pessoa, fica fechada.
    await clicar(/^Esconder: entregas já vistas/);
    await ler([carrinho, outra, velha]);
    expect(linha(velha)).toBeNull();
  });

  test("com 8 mais novas, a frase diz por que ela não aparece, e ela não toma o foco depois", async () => {
    const novas = Array.from({ length: 8 }, (_, i) => tarefa(`t${i}`, i));
    const { ler } = await montar({ runs: [...novas, arquivo(login)] });
    await clicar(/^Mostrar: tarefas arquivadas/);
    await clicar(`Restaurar: ${LOGIN}`);
    expect(texto()).not.toContain("O Herdr só mostra");
    await ler(novas);
    expect(botao(`Desfazer: ${LOGIN}`).closest("p")!.textContent).toBe(`${LOGIN} voltou para a lista. O Herdr só mostra as 8 mais novas. Desfazer`);
    const foco = comFoco();
    await ler([...novas.slice(1), login]);
    expect([linha(login), comFoco()]).toEqual([expect.any(HTMLElement), foco]);
    expect(texto()).not.toContain("O Herdr só mostra");
  });

  test("com 20 mais novas, a frase diz que uma parte mais antiga continua no arquivo", async () => {
    const login2 = tarefa("login2", 10, { grupo: "login" });
    const { ler } = await montar({ runs: [carrinho, arquivo(login2)] });
    await clicar(/^Mostrar: tarefas arquivadas/);
    await clicar("Restaurar: login2-R02-261230");
    await ler([carrinho, login2, arquivo(login)]);
    expect(botao(/^Desfazer/).closest("p")!.textContent).toBe("login2-R02-261230 voltou para a lista. Uma parte mais antiga dela continua no arquivo. Desfazer");
  });

  test("restaurar também se desfaz, e o foco volta para a linha do arquivo", async () => {
    const { de, ler } = await montar({ runs: [carrinho, ...guardadas] });
    await clicar(/^Mostrar: tarefas arquivadas/);
    await clicar(`Restaurar: ${LOGIN}`);
    await ler([carrinho, login, arquivo(vitrine), arquivo(fix)]);
    await clicar(`Desfazer: ${LOGIN}`);
    expect(de("arquivar_tarefa")).toEqual([{ dirs: [novo(arquivo(login).dir)] }]);
    expect(texto()).toContain(`${LOGIN} foi arquivada.`);
    await ler([carrinho, ...guardadas]);
    expect(comFoco()).toBe(document.querySelectorAll(".arquivadas li")[1]);
  });

  test("a recusa fica à vista no alto, com a linha onde estava", async () => {
    await montar({ runs: [carrinho, arquivo(login)], restaurar_tarefa: () => Promise.reject("Já existe uma tarefa com esse nome em andamento.") });
    await clicar(/^Mostrar: tarefas arquivadas/);
    await clicar(`Restaurar: ${LOGIN}`);
    expect(bloco().getByRole("alert").textContent).toBe(`Não deu para restaurar ${LOGIN}Já existe uma tarefa com esse nome em andamento.`);
    expect([fila(), comFoco(), tem(/^Desfazer/)]).toEqual([[LOGIN], botao(`Restaurar: ${LOGIN}`), 0]);
  });

  test("a de um projeto tirado da lista não aparece", async () => {
    const { emitir } = await montar({ runs: [arquivo(login), arquivo(massa)] });
    expect(texto()).toContain("Arquivadas (2)");
    await emitir("tirados", { "c:/projetos/padaria": AGORA });
    expect(texto()).toContain("Arquivadas (1)");
  });
});

describe("o que está preso no alto", () => {
  let mediu = () => {};
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private aoMudar: () => void) {}
      observe(el: Element) { if (el.matches(".lista > .desfazer")) mediu = this.aoMudar; }
      unobserve() {}
      disconnect() {}
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(210);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("diz à lista quanto cobre", async () => {
    await montar();
    await clicar(`Arquivar: ${VITRINE}`);
    act(() => mediu());
    expect(document.querySelector<HTMLElement>(".times > .lista")!.style.getPropertyValue("--altura-do-desfazer")).toBe("210px");
  });
});
