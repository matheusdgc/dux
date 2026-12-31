import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { duasOrganizacoes, papel, pendente, run, terminal } from "../../tests/exemplos";
import { nucleoFalso, semLimites, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Pendente } from "../tipos";
import { Arranjo } from "./Arranjo";

const enviado = { enviado: true, incerto: false, motivo: null };
const mudou = { enviado: false, incerto: false, motivo: "O pedido mudou. Confira a lista." };
const demorou = "O script do Herdr demorou demais e foi parado.";

const login = pendente({ proximo: "codex" });
const vitrine = pendente({ terminal: "vitrine-front", proximo: "codex", em: 510 });
const pix = pendente({ terminal: "pix-qa", proximo: "antigravity", em: 520 });
const TRES = [login, vitrine, pix];
const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working" });

/** `emTimes`: o arranjo inicial, sem o bloco Esperando você. */
async function montar({ pendentes = TRES, emTimes, depois = {}, ...respostas }: { pendentes?: Pendente[]; emTimes?: boolean; depois?: Record<string, number>; [comando: string]: unknown } = {}) {
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto], limites: { ...semLimites, pendentes } }, escolher_modelo: enviado, ...respostas });
  await act(async () => {
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={depois}><Arranjo salvo={emTimes ? null : tresBlocos()} aoMudar={() => {}} /></DuxProvider></AparenciaProvider>);
  });
  if (emTimes) await act(async () => { fireEvent.click(screen.getByTitle("Times")); });
  return { ...nucleo, pendentes: (lista: Pendente[]) => nucleo.emitir("limites", { ...semLimites, pendentes: lista }) };
}
const painel = (nome: RegExp) => screen.queryByRole("tabpanel", { name: nome });
const ESPERANDO = /^(\d+ e|E)sperando você$/;
const bloco = () => within(painel(ESPERANDO) ?? painel(/^Times$/)!);
const botao = (nome: string | RegExp) => bloco().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const ofertas = () => [...document.querySelectorAll<HTMLElement>(".repetir")];
const oferta = () => ofertas()[0];
/** A frase, o que a lista diz e os botões. */
const visto = () => ({
  frase: within(oferta()).getByRole("status").textContent,
  lista: within(oferta()).queryAllByRole("listitem").map((l) => l.textContent),
  botoes: within(oferta()).queryAllByRole("button").map((b) => b.textContent),
});
const NADA = { frase: "", lista: [], botoes: [] };
const trocar = () => clicar("Trocar para Codex: Front, login");
/** Escolhe a primeira e abre a lista das outras. */
const abrir = async () => {
  await trocar();
  await clicar(/^Fazer o mesmo/);
};
/** As respostas das outras, depois da `enviado` da primeira. */
const depoisDaPrimeira = (...outras: unknown[]) => {
  const todas = [enviado, ...outras];
  return () => {
    const r = todas.shift();
    return typeof r === "function" ? r() : r;
  };
};
/** Respostas que ficam a caminho até alguém chamar. */
function aCaminho(quantas: number) {
  const prontas: ((r: unknown) => void)[] = [];
  return { escolher_modelo: depoisDaPrimeira(...Array.from({ length: quantas }, () => () => new Promise((r) => prontas.push(r)))), chega: (i: number, r: unknown) => act(async () => prontas[i](r)) };
}
const mandadas = (de: (c: string) => Record<string, unknown>[]) => de("escolher_modelo").slice(1);

describe("a oferta", () => {
  test("antes de uma escolha, e sem outra parada pelo mesmo motivo, nada aparece", async () => {
    await montar({ pendentes: [login, pendente({ terminal: "pix-qa", modelo: "codex" })] });
    expect(visto()).toEqual(NADA);
    await clicar("Continuar no Claude: Front, login");
    expect(visto()).toEqual(NADA);
  });

  test("com outra, diz o que a pessoa escolheu e oferece, sem gravar nem tomar o foco", async () => {
    const { de } = await montar({ pendentes: [login, vitrine] });
    const regiao = within(oferta()).getByRole("status");
    act(() => botao("Trocar para Codex: Front, login").focus());
    await trocar();
    expect(visto()).toEqual({ frase: "Você escolheu “Trocar para Codex”. Outra tarefa espera pelo mesmo motivo.", lista: [], botoes: ["Fazer o mesmo nela…", "Agora não"] });
    expect(within(oferta()).getByRole("status")).toBe(regiao);
    expect(document.activeElement).toBe(botao("Trocar para Codex: Front, login"));
    expect(de("escolher_modelo")).toHaveLength(1);
  });

  test("com duas, diz quantas", async () => {
    await montar();
    await clicar("Continuar no Claude: Front, login");
    expect(visto()).toMatchObject({ frase: "Você escolheu “Continuar no Claude”. Outras 2 tarefas esperam pelo mesmo motivo.", botoes: ["Fazer o mesmo nelas…", "Agora não"] });
  });

  test.each([["recusada", mudou], ["incerta", { enviado: false, incerto: true, motivo: demorou }], ["sem resposta do Dux", () => { throw demorou; }]])("uma escolha %s não oferece nada", async (_, escolher_modelo) => {
    await montar({ escolher_modelo });
    await trocar();
    expect(visto()).toEqual(NADA);
  });

  test("uma que a pessoa já respondeu, ou deixou para depois, não entra", async () => {
    await montar({ pendentes: [...TRES, pendente({ terminal: "jardim-back", proximo: "codex", em: 530 })], depois: { "modelo:jardim-back": 530 } });
    await trocar();
    expect(visto().frase).toContain("Outras 2 tarefas");
    // Respondida aqui, e o Herdr ainda não foi lido de novo.
    await clicar("Esperar o limite: Front, vitrine");
    expect(visto().frase).toBe("Você escolheu “Esperar o limite”. Outra tarefa espera pelo mesmo motivo.");
  });

  test("só entram as da organização da tela", async () => {
    const runs = [
      run({ run: "vitrine", roles: [papel("front")] }),
      run({ run: "pix", project: "C:/projetos/padaria", folder: "C:/projetos/padaria", dir: "p", roles: [papel("qa", { label: "QA" })] }),
    ];
    const { emitir } = await montar();
    await emitir("tarefas", { runs });
    await emitir("organizacoes", duasOrganizacoes("pessoal"));
    await trocar();
    expect(visto().frase).toContain("Outra tarefa espera");
    await clicar(/^Fazer o mesmo nela/);
    expect(visto().lista).toEqual(["vitrine, Front: trocar para Codex"]);
    // Com a lista aberta, trocar de organização tira dela o que saiu da tela.
    await emitir("organizacoes", duasOrganizacoes("empresa"));
    expect(visto().lista).toEqual([]);
  });
});

describe("a lista", () => {
  test("abre sem gravar, com a tarefa, o papel e o próximo de cada uma, e o foco vai para ela", async () => {
    const { de } = await montar();
    await abrir();
    expect(visto()).toEqual({
      frase: "Você escolheu “Trocar para Codex”. Outras 2 tarefas esperam pelo mesmo motivo.",
      lista: ["vitrine, Front: trocar para Codex", "pix, QA: trocar para Antigravity"],
      botoes: ["Confirmar nas 2", "Agora não"],
    });
    expect(document.activeElement).toBe(within(oferta()).getByRole("list"));
    expect(mandadas(de)).toEqual([]);
  });

  test("a tarefa tem a sigla que tem em Times, com a descrição no mouse em cima", async () => {
    const { emitir } = await montar({ pendentes: [login, vitrine] });
    await emitir("tarefas", { runs: [run({ run: "vitrine", sigla: "vitrine-R02-261230", descricao: "Vitrine nova da loja", roles: [papel("front")] })] });
    await abrir();
    expect(visto().lista).toEqual(["vitrine-R02-261230, Front: trocar para Codex"]);
    expect(within(oferta()).getByTitle(/Vitrine nova da loja/)).toBeTruthy();
  });

  test("duas com o mesmo nome dizem de que time são, também no resultado", async () => {
    const { emitir } = await montar({ pendentes: [login, vitrine, pix, pendente({ terminal: "bolo-front", proximo: "codex", em: 530 })], escolher_modelo: depoisDaPrimeira(enviado, enviado, mudou) });
    const de = (nome: string, projeto: string, sigla = "vitrine-R01-261230", quem = "front") =>
      run({ run: nome, grupo: nome, sigla, project: `C:/projetos/${projeto}`, folder: `C:/projetos/${projeto}`, dir: nome, roles: [papel(quem, quem === "qa" ? { label: "QA" } : {})] });
    await emitir("tarefas", { runs: [de("vitrine", "loja"), de("bolo", "padaria"), de("pix", "loja", "pix-R01-261230", "qa")] });
    await abrir();
    expect(visto().lista).toEqual(["loja (CTO), vitrine-R01-261230, Front: trocar para Codex", "pix-R01-261230, QA: trocar para Antigravity", "padaria, vitrine-R01-261230, Front: trocar para Codex"]);
    await clicar(/^Confirmar nas 3/);
    expect(visto().frase).toBe("2 tarefas receberam a mesma escolha. padaria, vitrine-R01-261230, Front ficou como estava: o pedido mudou.");
  });

  test("um modelo escolhido na lista é o mesmo para todas", async () => {
    const semModelo = (terminal: string) => pendente({ terminal, tipo: "sem-modelo", modelo: undefined });
    const { de } = await montar({ pendentes: [semModelo("login-front"), semModelo("pix-qa"), vitrine], modelos: [{ name: "codex", template: "codex-dev", label: "Codex", removed: false }] });
    await clicar("Escolher modelo: Front, login");
    await clicar("Usar Codex: Front, login");
    await clicar(/^Fazer o mesmo nela/);
    expect(visto()).toEqual({ frase: "Você escolheu “Usar Codex”. Outra tarefa espera pelo mesmo motivo.", lista: ["pix, QA: usar Codex"], botoes: ["Confirmar nela", "Agora não"] });
    await clicar(/^Confirmar nela/);
    expect(mandadas(de)).toEqual([{ terminal: "pix-qa", em: 500, escolha: "usar:codex-dev" }]);
  });

  test("uma tarefa nova entre abrir e confirmar não é incluída, e a que saiu continua à vista", async () => {
    const { de, pendentes } = await montar();
    await abrir();
    await pendentes([pix, pendente({ terminal: "jardim-back", proximo: "codex", em: 530 })]);
    expect(visto().lista).toEqual(["vitrine, Front: trocar para Codex", "pix, QA: trocar para Antigravity"]);
    await clicar(/^Confirmar nas 2/);
    expect(mandadas(de).map((d) => d.terminal)).toEqual(["vitrine-front", "pix-qa"]);
  });

  test("uma escolha em outra tarefa fecha a lista e vira a escolha a repetir", async () => {
    await montar();
    await abrir();
    await clicar("Esperar o limite: Front, vitrine");
    expect(visto()).toEqual({ frase: "Você escolheu “Esperar o limite”. Outra tarefa espera pelo mesmo motivo.", lista: [], botoes: ["Fazer o mesmo nela…", "Agora não"] });
  });
});

describe("Confirmar", () => {
  test("uma chamada por tarefa, uma depois da outra, cada uma com o em dela", async () => {
    const { escolher_modelo, chega } = aCaminho(2);
    const { de } = await montar({ escolher_modelo });
    await abrir();
    act(() => botao(/^Confirmar nas 2/).focus());
    await clicar(/^Confirmar nas 2/);
    expect(mandadas(de)).toEqual([{ terminal: "vitrine-front", em: 510, escolha: "proximo" }]);
    expect(visto()).toMatchObject({ frase: "Enviando…", lista: [expect.anything(), expect.anything()] });
    expect(botao(/^Confirmar nas 2/).getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(botao(/^Confirmar nas 2/));
    // O segundo clique, com a primeira ainda a caminho.
    await clicar(/^Confirmar nas 2/);
    await chega(0, enviado);
    expect(mandadas(de)).toEqual([{ terminal: "vitrine-front", em: 510, escolha: "proximo" }, { terminal: "pix-qa", em: 520, escolha: "proximo" }]);
    await chega(1, enviado);
    expect(mandadas(de)).toHaveLength(2);
    expect(visto()).toEqual({ frase: "2 tarefas receberam a mesma escolha.", lista: [], botoes: [] });
    expect(document.activeElement).toBe(oferta());
  });

  test("a que mudou enquanto isso fica como está, as outras seguem, e a tela diz qual", async () => {
    const { de } = await montar({ escolher_modelo: depoisDaPrimeira(mudou, enviado) });
    await abrir();
    await clicar(/^Confirmar nas 2/);
    expect(mandadas(de).map((d) => d.terminal)).toEqual(["vitrine-front", "pix-qa"]);
    expect(visto().frase).toBe("1 tarefa recebeu a mesma escolha. vitrine, Front ficou como estava: o pedido mudou.");
  });

  test.each([["incerta", { enviado: false, incerto: true, motivo: demorou }], ["sem resposta do Dux", () => { throw demorou; }]])("uma resposta %s é dita assim, nunca como feita", async (_, incerta) => {
    await montar({ pendentes: [login, vitrine], escolher_modelo: depoisDaPrimeira(incerta) });
    await abrir();
    await clicar(/^Confirmar nela/);
    expect(visto().frase).toBe("Não dá para saber se vitrine, Front recebeu: o script do Herdr demorou demais e foi parado.");
  });

  test("uma respondida à mão no meio do envio fica com a resposta dela", async () => {
    let pronta = (_: unknown) => {};
    const { de } = await montar({ escolher_modelo: depoisDaPrimeira(() => new Promise((r) => { pronta = r; }), enviado) });
    await abrir();
    await clicar(/^Confirmar nas 2/);
    await clicar("Esperar o limite: QA, pix");
    await act(async () => pronta(enviado));
    expect(mandadas(de).map((d) => [d.terminal, d.escolha])).toEqual([["vitrine-front", "proximo"], ["pix-qa", "esperar"]]);
    expect(visto().frase).toBe("1 tarefa recebeu a mesma escolha. pix, QA ficou como estava: já tinha resposta.");
  });

  test("uma escolha de outro modelo durante o envio fica com a oferta dela", async () => {
    const codex = (terminal: string) => pendente({ terminal, modelo: "codex" });
    const { escolher_modelo, chega } = aCaminho(1);
    await montar({ pendentes: [login, vitrine, codex("pix-qa"), codex("jardim-back")], escolher_modelo: vi.fn((d: { terminal: string }) => (d.terminal === "pix-qa" ? enviado : escolher_modelo())) });
    await abrir();
    await clicar(/^Confirmar nela/);
    await clicar("Continuar no Codex: QA, pix");
    await chega(0, enviado);
    expect(visto()).toEqual({ frase: "1 tarefa recebeu a mesma escolha. Você escolheu “Continuar no Codex”. Outra tarefa espera pelo mesmo motivo.", lista: [], botoes: ["Fazer o mesmo nela…", "Agora não"] });
  });

  test("quem saiu dali durante o envio continua com o foco onde está", async () => {
    const { escolher_modelo, chega } = aCaminho(1);
    await montar({ pendentes: [login, vitrine], escolher_modelo });
    await abrir();
    act(() => botao(/^Confirmar nela/).focus());
    await clicar(/^Confirmar nela/);
    const outro = botao("Continuar no Claude: Front, login");
    act(() => outro.focus());
    await chega(0, enviado);
    expect(visto().frase).toBe("1 tarefa recebeu a mesma escolha.");
    expect(document.activeElement).toBe(outro);
  });

  test("o resultado sai com a próxima escolha", async () => {
    const { pendentes } = await montar({ pendentes: [login, vitrine] });
    await abrir();
    await clicar(/^Confirmar nela/);
    expect(visto().frase).toBe("1 tarefa recebeu a mesma escolha.");
    await pendentes([pix]);
    await clicar("Esperar o limite: QA, pix");
    expect(visto()).toEqual(NADA);
  });
});

describe("Agora não", () => {
  test.each([["antes de abrir", trocar], ["com a lista aberta", abrir]])("%s, fecha, não volta para a mesma escolha e o foco não se perde", async (_, antes) => {
    const { de, pendentes } = await montar();
    await antes();
    act(() => botao(/^Agora não/).focus());
    await clicar(/^Agora não/);
    expect(visto()).toEqual(NADA);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement!.contains(oferta())).toBe(true);
    await pendentes([vitrine, pix]);
    expect(visto()).toEqual(NADA);
    expect(mandadas(de)).toEqual([]);
  });
});

describe("em Times", () => {
  test("sem o bloco Esperando você, é ali que ela aparece, e confirma", async () => {
    const { de } = await montar({ emTimes: true });
    expect(painel(ESPERANDO)).toBeNull();
    await trocar();
    expect(visto().botoes).toEqual(["Fazer o mesmo nelas…", "Agora não"]);
    await clicar(/^Fazer o mesmo/);
    await clicar(/^Confirmar nas 2/);
    expect(mandadas(de)).toHaveLength(2);
  });

  test("responder num bloco vale no outro", async () => {
    await montar({ emTimes: true });
    await trocar();
    const abrirEsperando = () => act(async () => { fireEvent.click(screen.getByTitle(/^Esperando você/)); });
    await abrirEsperando();
    expect(painel(ESPERANDO)).toBeTruthy();
    expect(ofertas()).toHaveLength(1);
    expect(visto().botoes).toEqual(["Fazer o mesmo nelas…", "Agora não"]);
    await clicar(/^Agora não/);
    await act(async () => { fireEvent.click(screen.getByTitle("Times")); });
    expect(ofertas().map((o) => o.textContent)).toEqual([""]);
  });
});

describe("o bloco muda com o envio a caminho", () => {
  const resultado = "1 tarefa recebeu a mesma escolha. pix, QA ficou como estava: o pedido mudou.";

  test("de Times para Esperando você: ele segue, e o resultado aparece lá", async () => {
    const { escolher_modelo, chega } = aCaminho(2);
    const { de } = await montar({ emTimes: true, escolher_modelo });
    await abrir();
    await clicar(/^Confirmar nas 2/);
    await act(async () => { fireEvent.click(screen.getByTitle(/^Esperando você/)); });
    expect(painel(ESPERANDO)).toBeTruthy();
    expect(visto()).toMatchObject({ frase: "Enviando…", botoes: ["Confirmar nas 2", "Agora não"] });
    await clicar(/^Confirmar nas 2/);
    await chega(0, enviado);
    await chega(1, mudou);
    expect(mandadas(de).map((d) => d.terminal)).toEqual(["vitrine-front", "pix-qa"]);
    expect(visto()).toEqual({ frase: resultado, lista: [], botoes: [] });
  });

  test("fechado no meio: o resultado está lá quando ele abre de novo", async () => {
    const { escolher_modelo, chega } = aCaminho(2);
    await montar({ escolher_modelo });
    await abrir();
    await clicar(/^Confirmar nas 2/);
    for (const nome of [/^Fechar .*sperando você$/, "Fechar Times"]) await act(async () => { fireEvent.click(screen.getByRole("button", { name: nome })); });
    expect(ofertas()).toEqual([]);
    await chega(0, enviado);
    await chega(1, mudou);
    await act(async () => { fireEvent.click(screen.getByTitle(/^Esperando você/)); });
    expect(visto()).toEqual({ frase: resultado, lista: [], botoes: [] });
  });
});

describe("a oferta não cobre o botão em foco", () => {
  let mediu = () => {};
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private aoMudar: () => void) {}
      observe(el: Element) { if (el.matches(".repetir")) mediu = this.aoMudar; }
      unobserve() {}
      disconnect() {}
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(192);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("com um \"Desfazer\" de tarefa, ela prende em cima e ele embaixo dela", () => {
    const doBloco = readFileSync("src/blocos/bloco.css", "utf8"), dosTimes = readFileSync("src/blocos/times.css", "utf8");
    // Só uma recusa, que pode ser longa, deixa a oferta solta.
    expect(doBloco).toContain('.repetir:has(> .botoes):not(:has(> ul, ~ .desfazer [role="alert"])) {');
    expect(dosTimes).toMatch(/@container conteudo \(height >= 26em\) and \(width >= 18em\) \{\s*\.times > \.lista:has\(> \.repetir > \.botoes\):not\(:has\(> \.repetir > ul, > \.desfazer \[role="alert"\]\)\) \{\s*--embaixo-da-oferta: var\(--altura-da-oferta, 0px\);/);
    expect(dosTimes).toContain("top: calc(var(--embaixo-da-oferta, 0px) - var(--e2));");
    expect(dosTimes).toContain("scroll-padding-top: calc(var(--embaixo-da-oferta, 0px) + var(--altura-do-desfazer, 0px) + var(--anel) + var(--anel-fora));");
  });

  test("a altura dela vai para quem rola", async () => {
    await montar();
    await trocar();
    act(() => mediu());
    expect(oferta().parentElement!.style.getPropertyValue("--altura-da-oferta")).toBe("192px");
  });

  test.each([["em cima", 100, 1], ["longe", 300, 0]])("nascendo %s do botão clicado, ele só rola se ficou atrás", async (_, topo, vezes) => {
    await montar();
    const clicado = botao("Trocar para Codex: Front, login"), rolou = vi.fn();
    clicado.scrollIntoView = rolou;
    clicado.getBoundingClientRect = () => new DOMRect(0, topo, 100, 30);
    oferta().getBoundingClientRect = () => new DOMRect(0, 40, 300, 192);
    act(() => clicado.focus());
    await trocar();
    act(() => mediu());
    expect(rolou).toHaveBeenCalledTimes(vezes);
    expect(document.activeElement).toBe(clicado);
  });
});

test("os três botões têm a trava do clique: o segundo de um duplo não confirma", async () => {
  const { de } = await montar();
  await trocar();
  expect(within(oferta()).getAllByRole("button").every((b) => b.dataset.escreve)).toBe(true);
  await clicar(/^Fazer o mesmo/);
  expect(within(oferta()).getAllByRole("button").every((b) => b.dataset.escreve)).toBe(true);
  await act(async () => { fireEvent(botao(/^Confirmar/), createEvent.click(botao(/^Confirmar/), { detail: 2 })); });
  expect(mandadas(de)).toEqual([]);
});
