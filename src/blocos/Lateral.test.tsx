import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { destino, entregou, mensagem, papel, pedido, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL, normalizar, type Aparencia } from "../regras/aparencia";
import * as regras from "../regras/times";
import type { PedidoDaCentral, Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

const AGORA = new Date(2026, 11, 22, 10).getTime();
const SEG = AGORA / 1000;
const rolou = vi.fn<(alvo: Element) => void>();
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  // O jsdom não rola.
  Element.prototype.scrollIntoView = function () { rolou(this); };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  rolou.mockReset();
});

const daLoja = { project: "C:/projetos/loja", folder: "C:/projetos/loja" };
const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "idle", cwd: "C:/projetos/loja" });
const cmo = terminal({ address: "t5", name: "cmo-padaria", template: "cmo", status: "working", cwd: "C:/projetos/padaria" });
const front = (t: Partial<Terminal> = {}) => terminal({
  address: "t2", name: "login-front-claude", parent: "t1", status: "blocked", status_ms: AGORA - 60_000, turn: 3,
  status_msg: "answer: Posso publicar? (Sim · Não)", cwd: "C:/projetos/loja", ...t,
});
const pronta = run({ run: "vitrine", grupo: "vitrine", objetivo: "Trocar a vitrine", mtime: SEG - 60, roles: [entregou("back", { report: "C:/projetos/loja/back.md", report_em: SEG - 60 })], cto: { address: "t1", name: "cto-loja" }, ...daLoja });

interface Inicio { terminais?: Terminal[]; runs?: Run[]; lista?: PedidoDaCentral[]; limites?: unknown; salvo?: unknown; aparencia?: Partial<Aparencia>; [comando: string]: unknown }
async function montar({ terminais = [cto], runs = [], lista = [], limites = semLimites, salvo = null, aparencia = {}, ...respostas }: Inicio = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais, tarefas: { runs, lido_em: SEG }, pedidos: { lista, rascunho: { texto: "", para: [] }, erro: null }, limites }, ...respostas });
  await act(async () => { render(<AparenciaProvider salva={{ ...INICIAL, ...aparencia }}><DuxProvider responderDepois={{}}><Arranjo salvo={salvo} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return nucleo;
}
const menu = () => within(screen.getByRole("navigation", { name: "Menu" }));
const botao = (nome: string | RegExp) => menu().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const abas = () => screen.queryAllByRole("tab").map((aba) => aba.getAttribute("aria-label"));
const arvore = () => menu().queryByRole("list", { name: "Times" });
/** O que se ouve em cada linha à vista da árvore, sem as setas. */
const times = () => [...arvore()?.querySelectorAll("[data-item]") ?? []].map((b) => {
  const copia = b.cloneNode(true) as HTMLElement;
  copia.querySelectorAll("[aria-hidden]").forEach((e) => e.remove());
  return copia.textContent;
});
const salvas = ({ de }: { de(comando: string): unknown[] }) => de("salvar_aparencia").map((d) => (d as { aparencia: Aparencia }).aparencia);
const buscar = (texto: string) => act(async () => { fireEvent.change(menu().getByRole("searchbox", { name: "Buscar time ou tarefa" }), { target: { value: texto } }); });
/** Enter num botão é o clique que o navegador faz sem mouse. */
const comTeclado = async (nome: string | RegExp) => {
  botao(nome).focus();
  await act(async () => { fireEvent.click(document.activeElement!, { detail: 0 }); });
};
/** Uma janela com menos de 900 px, que a pessoa pode alargar ou estreitar. */
function janela(inicio: boolean) {
  const avisar = new Set<() => void>();
  let estreita = inicio;
  vi.stubGlobal("matchMedia", (regra: string) => ({
    get matches() { return regra.includes("width") && estreita; },
    addEventListener: (_: string, f: () => void) => avisar.add(f), removeEventListener: (_: string, f: () => void) => avisar.delete(f),
  }));
  return (nova: boolean) => act(async () => { estreita = nova; avisar.forEach((f) => f()); });
}
const marcados = () => menu().getAllByRole("button").filter((b) => b.getAttribute("aria-current") === "true").map((b) => b.title);

test("sem ninguém esperando nem nada novo, os itens são só os nomes", async () => {
  await montar({ terminais: [] });
  for (const nome of ["Central", "Esperando você", "Times", "Mapa", "Blocos", "Configurações"]) expect(botao(nome)).toBeTruthy();
  expect(times()).toEqual([]);
});

test("Central é o primeiro item, com a contagem dos pedidos que têm resposta nova, também os concluídos", async () => {
  const com = (id: string, p: Partial<PedidoDaCentral>) => pedido({ id, destinos: [destino(id)], mensagens: [mensagem(1, 1000, [id])], respostas: { [`${id}-1`]: { texto: "Feito.", em: 50 } }, ...p });
  const { emitir } = await montar({ lista: [com("aaaa", {}), com("bbbb", { visto: 50 }), com("cccc", { concluido: 60_000, visto: 50 })] });
  expect(within(menu().getByRole("list", { name: "Telas" })).getAllByRole("button")[0]).toBe(botao("Central, 1 pedido com resposta nova"));
  await emitir("pedidos", { lista: [com("aaaa", {}), com("bbbb", {})], rascunho: { texto: "", para: [] }, erro: null });
  expect(botao("Central, 2 pedidos com resposta nova")).toBeTruthy();
  await emitir("pedidos", { lista: [com("aaaa", { visto: 50 }), com("cccc", { concluido: 60_000 })], rascunho: { texto: "", para: [] }, erro: null });
  expect(botao("Central, 1 pedido com resposta nova")).toBeTruthy();
  await clicar("Times");
  await clicar(/^Central/);
  expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "Central" }));
});

test("quem espera e os retornos novos são contados, por escrito para leitores de tela", async () => {
  await montar({ terminais: [cto, front()], runs: [pronta] });
  expect(botao("Esperando você, 1 pedido").querySelector("[data-espera]")?.textContent).toBe("1");
  expect(botao("Times, 1 retorno novo")).toBeTruthy();
});

test("cada time com o projeto, o tipo do líder, o estado em palavra e os retornos novos", async () => {
  const { emitir } = await montar({ terminais: [cto, cmo], runs: [pronta] });
  expect(times()).toEqual(["loja, CTO, parado, 1 retorno novo", "padaria, CMO, trabalhando"]);
  // O líder parou, e a tarefa dele continua.
  const rodando = { ...pronta, run: "login", grupo: "login", dir: "C:/projetos/loja/login", roles: [papel("front")] };
  await emitir("tarefas", { runs: [rodando], lido_em: SEG });
  await emitir("terminais", [cto, front({ status: "working", status_msg: null })]);
  expect(botao("loja, CTO, trabalhando")).toBeTruthy();
  await emitir("terminais", [{ ...cto, status: "blocked", status_kind: "permission" }]);
  expect(botao("loja, CTO, esperando você")).toBeTruthy();
});

test("um time leva a rolagem e o foco para ele, também com o bloco Times fechado ou com uma tarefa na frente da lista", async () => {
  await montar({ terminais: [cto, cmo], runs: [pronta] });
  const secao = () => screen.getByRole("region", { name: "padaria (CMO)" });
  await clicar(/^padaria/);
  expect(document.activeElement).toBe(secao());
  expect(rolou.mock.lastCall![0]).toBe(secao());
  // Num bloco estreito, o detalhe toma o lugar da lista: a regra é a de times.css.
  const estilo = document.head.appendChild(document.createElement("style"));
  estilo.textContent = ".bloco.times[data-abriu] > .lista { display: none; }";
  fireEvent.click(screen.getByRole("tabpanel", { name: "Times" }).querySelector(".linha-do-time > button")!);
  const bloco = document.querySelector<HTMLElement>(".bloco.times")!;
  expect(bloco.dataset.abriu).toBe("true");
  await clicar(/^padaria/);
  expect(bloco.dataset.abriu).toBeUndefined();
  expect(document.activeElement).toBe(secao());
  estilo.remove();
  fireEvent.click(screen.getByRole("button", { name: "Fechar Times" }));
  expect(abas()).toEqual(["Central", "Mapa"]);
  await clicar(/^padaria/);
  expect(abas()).toEqual(["Central", "Mapa", "Times"]);
  expect(document.activeElement).toBe(secao());
});

const doLogin = run({ run: "login", grupo: "login", objetivo: "Arrumar o login", mtime: SEG - 90, roles: [entregou("back"), papel("front")], cto: { address: "t1", name: "cto-loja" }, dir: "C:/projetos/loja/login", project: "C:/projetos/loja", folder: "C:/projetos/loja" });
const loja = { terminais: [cto, front()], runs: [pronta, doLogin] };

test("um time abre nas tarefas, e uma tarefa nos papéis, pelo teclado; nada disso muda de tela", async () => {
  await montar(loja);
  expect(times()).toEqual(["loja, CTO, esperando você, 1 retorno novo"]);
  const seta = botao("Tarefas: loja (CTO)");
  expect(seta.getAttribute("aria-expanded")).toBe("false");
  await comTeclado("Tarefas: loja (CTO)");
  expect(within(menu().getByRole("list", { name: "Tarefas: loja (CTO)" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Arrumar o login", "Trocar a vitrine"]);
  await comTeclado("Papéis: Arrumar o login");
  expect(times().slice(1)).toEqual(["Arrumar o login", "Back, entregou", "Front, esperando você", "Trocar a vitrine"]);
  // A tarefa marcada é a que o bloco Times mostra.
  expect(marcados()).toEqual(["Central", "Arrumar o login"]);
  await comTeclado("Tarefas: loja (CTO)");
  expect(document.activeElement).toBe(seta);
  expect([seta.getAttribute("aria-expanded"), times()]).toEqual(["false", ["loja, CTO, esperando você, 1 retorno novo"]]);
  // O que estava aberto lá dentro continua.
  await comTeclado("Tarefas: loja (CTO)");
  expect(times()).toHaveLength(5);
});

test("a tarefa leva à linha, e o papel ao terminal ou, sem ele, à linha", async () => {
  await montar(loja);
  await clicar("Tarefas: loja (CTO)");
  await clicar("Papéis: Arrumar o login");
  const escolhida = () => document.querySelector(".linha-do-time [aria-current] b")!.textContent;
  await clicar("Trocar a vitrine");
  expect(escolhida()).toBe("Trocar a vitrine");
  expect(document.activeElement).toBe(document.querySelector(".linha-do-time [aria-current]"));
  expect(marcados()).toEqual(["Times", "Trocar a vitrine"]);
  await clicar("Back, entregou");
  expect(escolhida()).toBe("Arrumar o login");
  expect(marcados()).toEqual(["Times", "Arrumar o login"]);
  await clicar("Front, esperando você");
  expect(abas()).toContain("Terminal: Front, Arrumar o login");
});

test("Foco deixa quem trabalha, espera ou tem algo novo, fica guardado, e sem ninguém há como ver todos", async () => {
  const nucleo = await montar({ terminais: [cto, cmo] });
  expect(times()).toHaveLength(2);
  await clicar("Foco");
  expect([botao("Foco"), botao("Completo")].map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  expect(times()).toEqual(["padaria, CMO, trabalhando"]);
  expect(menu().queryByText(/Ninguém trabalhando/)).toBeNull();
  await nucleo.emitir("terminais", [cto, { ...cmo, status: "idle" }]);
  expect(menu().getByText(/^Ninguém trabalhando agora\./)).toBeTruthy();
  await comTeclado("Ver todos: times");
  expect(times()).toHaveLength(2);
  expect(document.activeElement).toBe(botao("Completo"));
  expect(salvas(nucleo)).toEqual([{ ...INICIAL, menuFoco: true }, INICIAL]);
});

test("antes de ler os times, o menu não diz que ninguém trabalha", async () => {
  await montar({ terminais: undefined, aparencia: { menuFoco: true } });
  expect(menu().getByText(/^Ninguém trabalhando/)).toBeTruthy();
  document.body.innerHTML = "";
  nucleoFalso({ estado_atual: { conexao: { ok: true, erro: null } } });
  await act(async () => { render(<AparenciaProvider salva={{ ...INICIAL, menuFoco: true }}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  expect(menu().queryByText(/^Ninguém trabalhando/)).toBeNull();
});

test("a busca acha pelo nome sem acento, abre o time na tarefa achada, ignora o Foco, e Esc limpa", async () => {
  await montar({ terminais: [cto, { ...cmo, status: "idle" }], runs: [pronta], aparencia: { menuFoco: true } });
  await buscar("PADÁRIA");
  expect(times()).toEqual(["padaria, CMO, parado"]);
  await buscar("vitriné");
  expect(times()).toEqual(["loja, CTO, parado, 1 retorno novo", "Trocar a vitrine"]);
  // Fechar vale para esta busca.
  await clicar("Tarefas: loja (CTO)");
  expect(times()).toHaveLength(1);
  await buscar("trocar");
  expect(times()).toHaveLength(2);
  await buscar("xyz");
  expect(menu().getByText("Nada com esse nome.").getAttribute("aria-live")).toBe("polite");
  fireEvent.keyDown(menu().getByRole("searchbox"), { key: "Escape" });
  expect(menu().getByRole<HTMLInputElement>("searchbox").value).toBe("");
  expect(menu().queryByText("Nada com esse nome.")).toBeNull();
  expect(times()).toEqual(["loja, CTO, parado, 1 retorno novo"]);
});

test("os três grupos abrem e fecham pelo título, ficam guardados, e um fechado diz quantos esperam a pessoa", async () => {
  const nucleo = await montar(loja);
  for (const nome of ["Telas, grupo", "Times, grupo", "Limites, grupo"]) expect(botao(nome).getAttribute("aria-expanded")).toBe("true");
  await comTeclado("Telas, grupo");
  expect(menu().queryByRole("list", { name: "Telas" })).toBeNull();
  expect(document.activeElement).toBe(botao("Telas, grupo, 1 pedido esperando você"));
  await clicar("Times, grupo");
  expect(arvore()).toBeNull();
  expect(botao("Times, grupo, 1 time esperando você").querySelector("[data-espera]")?.textContent).toBe("1");
  await clicar("Limites, grupo");
  expect(botao("Limites, grupo").getAttribute("aria-expanded")).toBe("false");
  expect(salvas(nucleo).map((a) => a.menuFechados)).toEqual([["telas"], ["telas", "times"], ["telas", "times", "limites"]]);
});

test("com texto na busca, o grupo Times aparece aberto, e depois volta como estava, sem gravar nada", async () => {
  const nucleo = await montar({ ...loja, aparencia: { menuFechados: ["times"] } });
  expect(arvore()).toBeNull();
  await buscar("loja");
  expect(times()).toHaveLength(1);
  expect(botao("Times, grupo").getAttribute("aria-expanded")).toBe("true");
  // Fechar vale para esta busca, como num time.
  await clicar("Times, grupo");
  expect(arvore()).toBeNull();
  await buscar("vitrine");
  expect(times()).toEqual(["loja, CTO, esperando você, 1 retorno novo", "Trocar a vitrine"]);
  await buscar("");
  expect(arvore()).toBeNull();
  expect(salvas(nucleo)).toEqual([]);
});

test("o grupo Times fechado conta só quem espera e não ficou para depois, como Esperando você", async () => {
  await montar(loja);
  await clicar("Times, grupo");
  expect(botao("Times, grupo, 1 time esperando você")).toBeTruthy();
  await clicar(/^Esperando você/);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Responder depois/ })); });
  expect(botao("Esperando você")).toBeTruthy();
  await clicar("Times, grupo");
  expect(times()).toEqual(["loja, CTO, parado, 1 retorno novo"]);
});

test("dois líderes iguais no mesmo projeto têm o nome do terminal, também na seta e na lista dela", async () => {
  const outro = { ...cto, address: "t9", name: "cto-loja-2" };
  await montar({ terminais: [cto, outro], runs: [pronta, { ...doLogin, cto: { address: "t9", name: "cto-loja-2" } }] });
  expect(times()).toEqual(["loja, CTO, cto-loja, parado, 1 retorno novo", "loja, CTO, cto-loja-2, parado"]);
  await clicar("Tarefas: loja (CTO), cto-loja-2");
  expect(menu().getByRole("list", { name: "Tarefas: loja (CTO), cto-loja-2" }).textContent).toBe("Arrumar o login");
  expect(botao("Tarefas: loja (CTO), cto-loja").getAttribute("aria-expanded")).toBe("false");
});

test("um papel que entra antes não toma o botão de outro, nem o foco", async () => {
  const { emitir } = await montar(loja);
  await clicar("Tarefas: loja (CTO)");
  await clicar("Papéis: Arrumar o login");
  const back = botao("Back, entregou");
  back.focus();
  await emitir("tarefas", { runs: [pronta, { ...doLogin, roles: [papel("po", { label: "PO", phase: "Produto" }), ...doLogin.roles] }], lido_em: SEG });
  expect(times().slice(2, 4)).toEqual(["PO, sem relatório", "Back, entregou"]);
  expect(botao("Back, entregou")).toBe(back);
  expect(document.activeElement).toBe(back);
});

test("o que a pessoa abriu e o foco continuam quando o líder fecha e volta noutro endereço", async () => {
  const { emitir } = await montar({ terminais: [cto], runs: [doLogin] });
  await clicar("Tarefas: loja (CTO)");
  await clicar("Papéis: Arrumar o login");
  const nomes = () => times().map((linha) => linha!.split(",")[0]);
  const abertos = nomes();
  expect(abertos).toEqual(["loja", "Arrumar o login", "Back", "Front"]);
  const seta = botao("Tarefas: loja (CTO)");
  seta.focus();
  await emitir("terminais", []);
  expect([times()[0], nomes()]).toEqual(["loja, CTO, líder fechado", abertos]);
  await emitir("terminais", [{ ...cto, address: "t9" }]);
  expect([times()[0], nomes()]).toEqual(["loja, CTO, parado", abertos]);
  expect(document.activeElement).toBe(seta);
});

test("o title de um time é o nome dele e, na faixa, também o estado; o de um papel diz o nome e o que o clique faz", async () => {
  await montar(loja);
  await clicar("Tarefas: loja (CTO)");
  await clicar("Papéis: Arrumar o login");
  expect(["loja, CTO, esperando você, 1 retorno novo", "Back, entregou", "Front, esperando você"].map((nome) => botao(nome).title)).toEqual(["loja (CTO)", "Back: ver em Times", "Front: abrir terminal"]);
  await clicar("Recolher o menu");
  expect(botao(/^loja/).title).toBe("loja (CTO), esperando você");
});

test("recolher deixa os ícones e as letras, com o nome de cada um, fica guardado, e o foco não se perde", async () => {
  const nucleo = await montar({ ...loja, aparencia: { menuFechados: ["telas", "times"] } });
  await comTeclado("Recolher o menu");
  expect(document.activeElement).toBe(botao("Abrir o menu"));
  expect(screen.getByRole("navigation", { name: "Menu" }).hasAttribute("data-faixa")).toBe(true);
  expect(menu().queryByRole("searchbox")).toBeNull();
  // Sem os títulos não haveria como abrir um grupo: na faixa, tudo aparece.
  expect(menu().getAllByRole("button").map((b) => b.title)).toEqual(["Abrir o menu", "Todas", "Central", "Esperando você", "Times", "Mapa", "Novo líder", "loja (CTO), esperando você", "Limites", "Blocos", "Configurações"]);
  await clicar("Limites");
  expect(abas()).toContain("Limites");
  await comTeclado("Abrir o menu");
  expect(document.activeElement).toBe(botao("Recolher o menu"));
  expect(salvas(nucleo).map((a) => [a.menuRecolhido, a.menuFechados])).toEqual([[true, ["telas", "times"]], [false, ["telas", "times"]]]);
});

test("numa janela estreita, o menu é a faixa, sem mudar o que está guardado, e o foco continua nele", async () => {
  const mudar = janela(false);
  const nucleo = await montar(loja);
  await buscar("nada disso");
  menu().getByRole("searchbox").focus();
  await mudar(true);
  // O campo saiu da vista, e a busca com ele.
  expect(times()).toEqual(["loja, CTO, esperando você, 1 retorno novo"]);
  expect(menu().queryByRole("button", { name: /o menu$/ })).toBeNull();
  expect(screen.getByRole("navigation", { name: "Menu" }).contains(document.activeElement)).toBe(true);
  await mudar(false);
  botao("Recolher o menu").focus();
  await mudar(true);
  expect(screen.getByRole("navigation", { name: "Menu" }).contains(document.activeElement)).toBe(true);
  expect(salvas(nucleo)).toEqual([]);
});

test("Foco, recolhido e os grupos fechados voltam ao abrir, e \"Voltar ao inicial\" não mexe neles", async () => {
  const meu = { menuFoco: true, menuRecolhido: true, menuFechados: ["times" as const] };
  const nucleo = await montar({ terminais: [cto, cmo], aparencia: normalizar(JSON.parse(JSON.stringify({ ...INICIAL, tema: "escuro", ...meu }))) });
  expect(times()).toEqual(["padaria, CMO, trabalhando"]);
  await clicar("Configurações");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Voltar ao inicial/ })); });
  await clicar("Abrir o menu");
  expect(salvas(nucleo)).toEqual([{ ...INICIAL, ...meu }, { ...INICIAL, ...meu, menuRecolhido: false }]);
  expect(botao("Times, grupo").getAttribute("aria-expanded")).toBe("false");
  // Não há o que desfazer a menos: o menu não é do bloco.
  expect(screen.getByRole("button", { name: /^Desfazer: aparência/ })).toBeTruthy();
});

test("o que chega não abre um time, não troca ninguém de lugar e não tira o foco", async () => {
  const { emitir } = await montar({ terminais: [cto, cmo], runs: [doLogin] });
  botao(/^loja/).focus();
  await emitir("terminais", [cto, { ...cmo, status: "blocked", status_kind: "permission" }]);
  expect(times()).toEqual(["loja, CTO, parado", "padaria, CMO, esperando você"]);
  expect(botao("Tarefas: padaria (CMO)").getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(botao(/^loja/));
  // Quem estava com o foco sumiu: ele fica no vizinho, e não no começo da janela.
  await emitir("tarefas", { runs: [], lido_em: SEG });
  await emitir("terminais", [cmo]);
  expect(document.activeElement).toBe(botao(/^padaria/).closest("li"));
});

test("o foco de um time que sumiu vai para o time vizinho, e não para uma tarefa dobrada dentro dele", async () => {
  const { emitir } = await montar({ terminais: [cto, cmo], runs: [doLogin] });
  botao(/^padaria/).focus();
  await emitir("terminais", [cto]);
  expect(document.activeElement).toBe(botao(/^loja/).closest("li"));
});

test("Esperando você abre o bloco dele e leva o foco a ele, nunca a um botão de resposta; Times não muda", async () => {
  await montar({ terminais: [cto, front()] });
  await clicar(/^Esperando você/);
  expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "1 esperando você" }));
  expect([...abas()].sort()).toEqual(["1 esperando você", "Central", "Mapa", "Times"]);
});

test("com o bloco separado aberto, Esperando você mostra ele", async () => {
  await montar({ terminais: [cto, front()], salvo: tresBlocos() });
  await clicar(/^Esperando você/);
  expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "1 esperando você" }));
});

test("sem ninguém esperando, o bloco abre e diz isso", async () => {
  await montar();
  await clicar("Esperando você");
  expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "Esperando você" }));
  expect(document.activeElement!.textContent).toBe("Ninguém esperando você.");
});

test("Mapa vem depois de Times, sem contagem, e abre o bloco", async () => {
  await montar({ terminais: [cto, front()], runs: [pronta] });
  expect(within(menu().getByRole("list", { name: "Telas" })).getAllByRole("button").map((b) => b.title)).toEqual(["Central", "Esperando você", "Times", "Mapa"]);
  await clicar("Mapa");
  expect(marcados()).toEqual(["Mapa"]);
  expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "Mapa" }));
});

test("os blocos à vista ficam marcados", async () => {
  await montar();
  expect(marcados()).toEqual(["Central"]);
  await clicar("Configurações");
  expect(marcados()).toEqual(["Central", "Configurações"]);
  // Atrás dela estavam o Mapa e Times.
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar Central" })); });
  expect(marcados()).toEqual(["Mapa", "Configurações"]);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar Mapa" })); });
  expect(marcados()).toEqual(["Times", "Configurações"]);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar Times" })); });
  expect(marcados()).toEqual(["Configurações"]);
});

test("Limites: uma linha por modelo, sem barra, uma frase quando não deu para ler, e o botão que abre o bloco", async () => {
  const uso = [
    { nome: "claude", rotulo: "Claude", limites: { em: SEG, janelas: [{ nome: "semana", usado: 26 }] } },
    { nome: "codex", rotulo: "Codex", limites: { em: SEG, janelas: [{ nome: "semana", usado: 100, volta: SEG + 36_000 }] } },
    { nome: "local", rotulo: "Local", estado: { tipo: "sem-login" } },
    { nome: "outro", rotulo: "Outro", estado: { tipo: "sem-login", texto: "entre de novo" } },
  ];
  const { emitir } = await montar({ limites: { ...semLimites, uso } });
  const linhas = () => within(menu().getByRole("list", { name: "Limites" })).getAllByRole("listitem");
  expect(linhas().map((l) => l.textContent)).toEqual(["Claude 26%", "Codex volta às 20:00, sem cota", "Local sem login", "Outro sem login: entre de novo"]);
  expect(linhas().map((l) => l.title)).toEqual(["semana: 26% usado", "semana: 100% usado, volta às 20:00, sem cota", "sem limite informado, sem login", "sem limite informado, sem login: entre de novo"]);
  expect(menu().queryByRole("meter")).toBeNull();
  expect(menu().queryByText(/Não deu para ler/)).toBeNull();
  await emitir("limites", { ...semLimites, uso, erro: "O herdr-uso não respondeu." });
  expect(menu().getByText("Não deu para ler agora. Abra Limites para tentar de novo.")).toBeTruthy();
  expect(linhas()).toHaveLength(4);
  await clicar("Abrir o bloco: Limites");
  expect(abas()).toContain("Limites");
});

test("uma falha nos itens não leva junto o menu Blocos nem a janela", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(regras, "times").mockImplementation(() => { throw new Error("dado estranho"); });
  await montar();
  expect(menu().getByRole("alert").textContent).toContain("dado estranho");
  expect(botao("Blocos")).toBeTruthy();
  expect(botao("Configurações")).toBeTruthy();
});

test("um time montado e sem líder fica no fim da árvore, com Abrir CTO; o Foco e a faixa não o oferecem", async () => {
  const equipes = [{ pasta: "C:/projetos/jardim", existe: true, time: "# Time", erro: null }];
  const { de } = await montar({ ...loja, equipes, abrir_lider: () => { throw "O Herdr não respondeu."; }, aparencia: { menuFoco: false } });
  expect(times()?.map((t) => t?.split(",")[0])).toEqual(["loja", "jardim"]);
  expect(times()?.[1]).toBe("jardim, CTO, sem líder");
  await act(async () => { fireEvent.click(botao("Abrir CTO: jardim"), { detail: 1 }); });
  expect([de("abrir_lider"), menu().getByText("Espere um instante e clique de novo.")]).toEqual([[], expect.anything()]);
  await clicar("Abrir CTO: jardim");
  expect(de("abrir_lider")).toHaveLength(1);
  expect(menu().getByRole("alert").textContent).toBe("O Herdr não respondeu.");
  // O nome leva ao grupo dele em Times.
  await clicar(/^jardim,/);
  expect((document.activeElement as HTMLElement).dataset.time).toBe("c:/projetos/jardim|CTO");
  await clicar("Foco");
  expect(menu().queryByRole("button", { name: "Abrir CTO: jardim" })).toBeNull();
  await clicar("Completo");
  await clicar("Recolher o menu");
  expect(menu().queryByRole("button", { name: "Abrir CTO: jardim" })).toBeNull();
  await clicar("Novo líder: Times");
  expect(screen.getByRole("dialog", { name: "Novo líder" })).toBeTruthy();
});

test("dois projetos de mesmo nome dizem a pasta de cima, no item, no `title` e no botão", async () => {
  const equipes = ["clienteA", "clienteB"].map((c) => ({ pasta: `C:/projetos/${c}/site`, existe: true, time: "# Time", erro: null }));
  await montar({ terminais: [], equipes, aparencia: { menuFoco: false } });
  expect(times()).toEqual(["site, em clienteA, CTO, sem líder", "site, em clienteB, CTO, sem líder"]);
  expect(botao(/^site, em clienteB/).title).toBe("site, em clienteB (CTO)");
  expect(botao("Abrir CTO: site, em clienteB")).toBeTruthy();
});

test("com os líderes voltando, o motivo é um só embaixo da árvore, e vale para todos os botões", async () => {
  const equipes = ["jardim", "horta"].map((p) => ({ pasta: `C:/projetos/${p}`, existe: true, time: "# Time", erro: null }));
  const { emitir } = await montar({ terminais: [], equipes, aparencia: { menuFoco: false } });
  await emitir("volta", { rodando: true, ate_ms: 0, erro: null });
  expect(menu().getAllByText("Espere os líderes voltarem.")).toHaveLength(1);
  for (const p of ["jardim", "horta"]) {
    const b = botao(`Abrir CTO: ${p}`);
    expect([b.getAttribute("aria-disabled"), document.getElementById(b.getAttribute("aria-describedby")!)?.textContent]).toEqual(["true", "Espere os líderes voltarem."]);
  }
});

test("o time diz o mesmo no menu e em Times, com a tarefa rodando e com o pedido deixado para depois", async () => {
  const login = { ...pronta, run: "login", grupo: "login", objetivo: "Arrumar o login", dir: "C:/projetos/loja/login", roles: [papel("front")] };
  const { emitir } = await montar({ terminais: [cto, front({ status: "working", status_msg: null })], runs: [login], salvo: tresBlocos() });
  const emTimes = () => screen.getByRole("region", { name: "loja (CTO)" }).querySelector(".do-lider .menor")!.textContent;
  expect([botao(/^loja/).textContent, emTimes()]).toEqual([expect.stringContaining("trabalhando"), expect.stringMatching(/^trabalhando/)]);
  await emitir("terminais", [cto, front()]);
  expect([botao(/^loja/).textContent, emTimes()]).toEqual([expect.stringContaining("esperando você"), expect.stringMatching(/^esperando você/)]);
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: /^Responder depois/ })[0]); });
  expect([botao(/^loja/).textContent, emTimes()]).toEqual([expect.stringContaining("parado"), "parado"]);
  await clicar("Foco");
  expect(arvore()?.textContent ?? "").not.toContain("loja");
  // O que o líder tem de seu continua escrito em Times.
  await emitir("terminais", [front({ parent: null })]);
  expect(emTimes()).toMatch(/^parado, líder fechado|^líder fechado/);
});

test("sem conexão, o menu diz que o estado é o último que se sabia", async () => {
  const { emitir } = await montar(), DIZ = "O estado dos agentes é o último que se sabia.";
  expect(menu().queryByText(DIZ)).toBeNull();
  await emitir("conexao", { ok: false, erro: "caiu" });
  expect(menu().getByText(DIZ)).toBeTruthy();
});

test("Times e Limites dizem que estão lendo, que não deu, com o lugar de tentar de novo, e o caminho para o primeiro líder", async () => {
  const { emitir } = await montar({ estado_atual: { ...tudoLido, terminais: [], tarefas: null, limites: null } });
  const grupo = (nome: string) => menu().getByRole("heading", { name: `${nome}, grupo` }).closest("section")!.textContent!;
  expect([grupo("Times"), grupo("Limites")]).toEqual([expect.stringMatching(/Lendo…$/), expect.stringMatching(/Lendo…$/)]);
  await emitir("tarefas", { erro: "O herdr-runs não respondeu." });
  await emitir("limites", { ...semLimites, uso: null, erro: "O herdr-uso não respondeu." });
  expect(grupo("Times")).toMatch(/Não deu para ler agora\. Abra Times para tentar de novo\.$/);
  expect(grupo("Limites")).toMatch(/Não deu para ler agora\. Abra Limites para tentar de novo\.$/);
  await emitir("tarefas", { runs: [], lido_em: SEG });
  await clicar("Completo");
  expect(grupo("Times")).toMatch(/Nenhum time ainda\. Abra um líder no “\+”\.$/);
});
