/** "Mover para", no time: leva o projeto a outra organização, e "Desfazer" o traz de volta. */
import { emit } from "@tauri-apps/api/event";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { duasOrganizacoes, entregou, run, soPessoal, terminal } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { norm } from "../regras/painel";
import { dentro } from "../regras/tarefas";
import type { Organizacoes, Run, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";

const AGORA = new Date(2026, 11, 22, 10).getTime(), SEG = AGORA / 1000;
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  Element.prototype.scrollIntoView = () => {};
});

const LOJA = "C:/projetos/loja", PADARIA = "C:/projetos/padaria", JARDIM = "C:/projetos/jardim", OUTRA_PASTA = "D:/worktrees/x";
const tarefa = (pasta: string, nome: string, em: number, cto = { address: "z9", name: "cto-de-antes" }) => run({ run: nome, grupo: nome, objetivo: nome, mtime: SEG - em, project: pasta, folder: pasta, dir: `${pasta}/.herdr/runs/${nome}`, roles: [entregou("back")], cto });
const vitrine = tarefa(LOJA, "vitrine", 100), canteiro = tarefa(JARDIM, "canteiro", 200), massa = tarefa(PADARIA, "massa", 300);
const lider = (cwd: string, t: Partial<Terminal> = {}) => terminal({ address: "l1", name: "cto-loja", template: "cto", status: "idle", cwd, ...t });
const clube = (orgs: Organizacoes): Organizacoes => ({ ...orgs, lista: [...orgs.lista, { id: "clube", nome: "Clube", cor: 2 }] });

/** O núcleo de mentira move como o de verdade: apaga os registros de dentro da pasta, e avisa antes de responder. */
let orgs: Organizacoes;
const mover = ({ pasta, id }: { pasta: string; id: string }) => {
  const ficam = Object.entries(orgs.projetos).filter(([p]) => !dentro(p, pasta));
  orgs = { ...orgs, projetos: { ...Object.fromEntries(ficam), [norm(pasta)]: id } };
  return emit("dux://organizacoes", orgs);
};
/** E desfaz como o de verdade: os registros de dentro voltam a ser os de antes, e o de uma organização apagada vale Pessoal. */
const desfazer = ({ pasta, antes }: { pasta: string; antes: Record<string, string> }) => {
  const ficam = Object.entries(orgs.projetos).filter(([p]) => !dentro(p, pasta));
  const voltam = Object.entries(antes).map(([p, id]) => [p, orgs.lista.some((o) => o.id === id) ? id : "pessoal"]);
  orgs = { ...orgs, projetos: Object.fromEntries([...ficam, ...voltam]) };
  return emit("dux://organizacoes", orgs);
};
async function montar(organizacoes = duasOrganizacoes("pessoal"), { terminais = [], runs = [vitrine, canteiro, massa], ...respostas }: { terminais?: Terminal[]; runs?: Run[]; [comando: string]: unknown } = {}) {
  orgs = organizacoes;
  const nucleo = nucleoFalso({ estado_atual: () => ({ ...tudoLido, terminais, tarefas: { runs, lido_em: SEG }, organizacoes: orgs }), mover_projeto: mover, desfazer_mover: desfazer, ler_relatorio: "", ...respostas });
  await act(async () => {
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={tresBlocos()} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>);
  });
  return nucleo;
}
const bloco = () => within(screen.getByRole("tabpanel", { name: "Times" }));
const texto = () => screen.getByRole("tabpanel", { name: "Times" }).textContent!;
const times = () => [...document.querySelectorAll(".times [data-time] h2")].map((h) => h.textContent);
const botao = (nome: string | RegExp) => bloco().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { botao(nome).focus(); fireEvent.click(botao(nome)); });
const destinos = () => [...document.querySelectorAll(".mover [data-escreve]")].map((b) => [b.textContent, b.querySelector<HTMLElement>(".ponto")!.style.background]);
const doMouse = (nome: string | RegExp, detail: number) => act(async () => { fireEvent.click(botao(nome), { detail }); });
const levar = async (projeto: string, org: string) => {
  await clicar(new RegExp(`^Mover para: ${projeto} `));
  await clicar(new RegExp(`^Mover para ${org}: ${projeto}`));
};
const FECHE = "Feche o líder deste projeto antes de mover.";

describe("o botão", () => {
  test("abre as outras organizações, com a cor delas, e nunca a de agora", async () => {
    await montar(clube(duasOrganizacoes()));
    expect(botao(/^Mover para: loja/).getAttribute("aria-expanded")).toBe("false");
    await clicar(/^Mover para: loja/);
    expect(destinos()).toEqual([["Empresa", "var(--projeto-1)"], ["Clube", "var(--projeto-2)"]]);
    await clicar(/^Mover para: loja/);
    expect(destinos()).toEqual([]);
    await clicar(/^Mover para: padaria/);
    expect(destinos().map(([nome]) => nome)).toEqual(["Pessoal", "Clube"]);
  });

  test("só existe com mais de uma organização, com conexão e com a pasta sabida", async () => {
    const { emitir } = await montar(soPessoal, { runs: [vitrine, { ...canteiro, project: "", folder: "" }] });
    const quantos = () => bloco().queryAllByRole("button", { name: /^Mover para/ }).length;
    expect(quantos()).toBe(0);
    await emitir("organizacoes", duasOrganizacoes());
    expect(quantos()).toBe(1);
    await emitir("conexao", { ok: false, erro: "caiu" });
    expect(quantos()).toBe(0);
  });

  test.each([["nele", LOJA], ["numa frente dele", `${LOJA}/marketing`], ["mais fundo", `${LOJA}/apps/site`]])("some enquanto há um líder aberto %s, sem perder o foco", async (_, cwd) => {
    const { emitir } = await montar();
    const quais = () => bloco().queryAllByRole("button", { name: /^Mover para/ }).map((b) => b.getAttribute("aria-label"));
    const [daLoja, doJardim] = quais();
    botao(daLoja!).focus();
    await emitir("terminais", [lider(cwd)]);
    expect([quais(), texto().includes(FECHE)]).toEqual([[doJardim], false]);
    expect(document.activeElement).not.toBe(document.body);
    await emitir("terminais", []);
    expect(quais()).toEqual([daLoja, doJardim]);
  });

  test("com o líder noutra pasta, move a do time, que é a que decide onde ele aparece", async () => {
    const doLonge = tarefa(LOJA, "vitrine", 100, { address: "l1", name: "cto-loja" });
    const { de } = await montar(undefined, { terminais: [lider(OUTRA_PASTA)], runs: [doLonge, canteiro] });
    await levar("loja", "Empresa");
    expect(de("mover_projeto")).toEqual([{ pasta: LOJA, id: "empresa" }]);
    expect([times(), document.activeElement]).toEqual([["jardim (CTO)"], bloco().getByRole("region", { name: "jardim (CTO)" })]);
    expect(texto()).toContain("loja foi para Empresa.");
  });
});

describe("mover", () => {
  test("tira o time da tela, diz para onde ele foi, e o foco vai para o vizinho", async () => {
    const { de } = await montar();
    expect(times()).toEqual(["loja (CTO)", "jardim (CTO)"]);
    await levar("loja", "Empresa");
    expect(de("mover_projeto")).toEqual([{ pasta: LOJA, id: "empresa" }]);
    expect(times()).toEqual(["jardim (CTO)"]);
    expect(botao("Desfazer: loja").closest("[aria-live=polite]")!.textContent).toBe("loja foi para Empresa. Desfazer");
    expect(document.activeElement).toBe(bloco().getByRole("region", { name: "jardim (CTO)" }));
  });

  test("o último da lista passa o foco ao de cima, e o único, ao Desfazer", async () => {
    await montar();
    await levar("jardim", "Empresa");
    expect(document.activeElement).toBe(bloco().getByRole("region", { name: "loja (CTO)" }));
    await levar("loja", "Empresa");
    expect([times(), document.activeElement]).toEqual([[], botao("Desfazer: loja")]);
  });

  test("em Todas ele fica onde está, com o foco no botão dele e a lista fechada", async () => {
    await montar(duasOrganizacoes());
    const antes = times();
    await levar("loja", "Empresa");
    expect([times(), destinos()]).toEqual([antes, []]);
    expect(document.activeElement).toBe(botao(/^Mover para: loja/));
    expect(texto()).toContain("loja foi para Empresa.");
  });

  test("não toma o foco de quem já está noutro lugar", async () => {
    let mudar!: () => void;
    await montar(undefined, { mover_projeto: (d: { pasta: string; id: string }) => new Promise<void>((r) => { mudar = () => void mover(d).then(r); }) });
    await levar("loja", "Empresa");
    const outro = screen.getByRole("button", { name: "Fechar Times" });
    outro.focus();
    await act(async () => mudar());
    expect([times(), document.activeElement]).toEqual([["jardim (CTO)"], outro]);
  });

  test("o aviso é só da organização onde a pessoa moveu, e some quando não vale mais", async () => {
    const { emitir } = await montar(clube(duasOrganizacoes("pessoal")));
    await levar("loja", "Empresa");
    for (const id of ["empresa", "clube", null]) {
      await emitir("organizacoes", { ...orgs, na_tela: id });
      expect(texto()).not.toContain("foi para");
    }
    await emitir("organizacoes", orgs);
    expect(texto()).toContain("loja foi para Empresa.");
    await emitir("organizacoes", { ...orgs, projetos: {} });
    expect(texto()).not.toContain("foi para");
  });

  test("só a última mudança tem Desfazer, também com a de tirar da lista", async () => {
    const { emitir } = await montar();
    const desfazer = () => bloco().queryAllByRole("button", { name: /^Desfazer/ }).map((b) => b.getAttribute("aria-label"));
    await levar("loja", "Empresa");
    await clicar(/^Tirar da lista: jardim/);
    await emitir("tirados", { "c:/projetos/jardim": AGORA });
    expect(desfazer()).toEqual(["Desfazer: jardim"]);
    await clicar("Desfazer: jardim");
    await emitir("tirados", {});
    await clicar(/^Tirar da lista: jardim/);
    await emitir("tirados", { "c:/projetos/jardim": AGORA });
    await emitir("organizacoes", { ...orgs, na_tela: "empresa" });
    await levar("padaria", "Pessoal");
    await emitir("organizacoes", { ...orgs, na_tela: "pessoal" });
    expect(desfazer()).toEqual([]);
  });

  test("um clique do mouse que já estava a caminho não move", async () => {
    const { de } = await montar();
    await clicar(/^Mover para: loja/);
    await doMouse(/^Mover para Empresa: loja/, 1);
    expect(de("mover_projeto")).toEqual([]);
    expect(screen.getAllByText("Espere um instante e clique de novo.")).toBeTruthy();
  });
});

describe("o segundo clique de um duplo", () => {
  test("não tira da lista o projeto que subiu, e o Desfazer continua ali", async () => {
    const { de } = await montar();
    await levar("loja", "Empresa");
    await doMouse(/^Tirar da lista: jardim/, 2);
    expect([de("tirar_projeto"), !!botao("Desfazer: loja")]).toEqual([[], true]);
  });

  test("também não vale em nenhum dos dois Desfazer", async () => {
    const { de, emitir } = await montar();
    await levar("loja", "Empresa");
    await doMouse("Desfazer: loja", 2);
    await clicar(/^Tirar da lista: jardim/);
    await emitir("tirados", { "c:/projetos/jardim": AGORA });
    await doMouse("Desfazer: jardim", 2);
    expect([de("desfazer_mover"), de("devolver_projeto")]).toEqual([[], []]);
  });
});

describe("quando não dá", () => {
  test("a recusa fica junto do botão, com o time no lugar e sem Desfazer, até tentar de novo", async () => {
    const { respostas } = await montar(undefined, { mover_projeto: () => { throw FECHE; } });
    await levar("loja", "Empresa");
    const alerta = bloco().getByRole("alert");
    expect([alerta.textContent, alerta.closest("[data-time]")!.querySelector("h2")!.textContent]).toEqual([FECHE, "loja (CTO)"]);
    expect([document.activeElement, bloco().queryByRole("button", { name: /^Desfazer/ })]).toEqual([botao(/^Mover para: loja/), null]);
    respostas.mover_projeto = mover;
    await levar("loja", "Empresa");
    expect([bloco().queryByRole("alert"), times()]).toEqual([null, ["jardim (CTO)"]]);
  });

  test("com dois times na mesma pasta, a recusa só aparece no que ela clicou", async () => {
    const doCmo = tarefa(LOJA, "campanha", 150, { address: "z8", name: "cmo-de-antes" });
    await montar(undefined, { runs: [vitrine, doCmo], mover_projeto: () => { throw FECHE; } });
    expect(times()).toEqual(["loja (CTO)", "loja (CMO)"]);
    await clicar("Mover para: loja e frentes, loja (CMO)");
    await clicar("Mover para Empresa: loja e frentes, loja (CMO)");
    expect(bloco().getAllByRole("alert").map((a) => a.closest("[data-time]")!.querySelector("h2")!.textContent)).toEqual(["loja (CMO)"]);
  });

  test("mudou, mas não deu para salvar: diz isso, e ainda dá para desfazer", async () => {
    await montar(undefined, { mover_projeto: async (d: { pasta: string; id: string }) => { await mover(d); throw "Disco cheio."; } });
    await levar("loja", "Empresa");
    expect(times()).toEqual(["jardim (CTO)"]);
    expect(bloco().getByRole("alert").textContent).toBe("Não deu para mudar a lista de projetos, ou a mudança pode valer só até fechar o Dux.Disco cheio.");
    expect(botao("Desfazer: loja")).toBeTruthy();
  });
});

describe("uma tentativa recusada não apaga o Desfazer de antes", () => {
  test("de outro projeto movido", async () => {
    const { respostas } = await montar();
    const antes = orgs.projetos;
    await levar("loja", "Empresa");
    respostas.mover_projeto = () => { throw FECHE; };
    await levar("jardim", "Empresa");
    expect([bloco().getByRole("alert").textContent, times()]).toEqual([FECHE, ["jardim (CTO)"]]);
    await clicar("Desfazer: loja");
    expect([orgs.projetos, times()]).toEqual([antes, ["loja (CTO)", "jardim (CTO)"]]);
  });

  test("de um que saiu da lista", async () => {
    const { de, emitir } = await montar(undefined, { mover_projeto: () => { throw FECHE; } });
    await clicar(/^Tirar da lista: jardim/);
    await emitir("tirados", { "c:/projetos/jardim": AGORA });
    await levar("loja", "Empresa");
    expect(bloco().getByRole("alert").textContent).toBe(FECHE);
    await clicar("Desfazer: jardim");
    expect([de("devolver_projeto"), bloco().queryByRole("alert")]).toEqual([[{ pasta: JARDIM }], null]);
  });

  test("e, se depois o projeto vai para lá por outro lugar, a recusa antiga não vira aviso", async () => {
    const { emitir } = await montar(duasOrganizacoes(), { mover_projeto: () => { throw FECHE; } });
    await levar("loja", "Empresa");
    await emitir("organizacoes", { ...orgs, projetos: { ...orgs.projetos, "c:/projetos/loja": "empresa" } });
    expect([bloco().queryByRole("alert"), bloco().queryByRole("button", { name: /^Desfazer/ })]).toEqual([null, null]);
  });
});

describe("Desfazer", () => {
  const DA_PADARIA = { "c:/projetos/padaria": "empresa" }, SITE = "c:/projetos/loja/site", FUNDO = `${SITE}/loja-nova`;

  test("numa chamada só, tudo volta a ser como era: o projeto e o que havia dentro dele", async () => {
    const registros = { ...DA_PADARIA, [FUNDO]: "pessoal", [SITE]: "empresa", "c:/projetos/loja-velha": "empresa" };
    const { de } = await montar(clube(duasOrganizacoes("pessoal", registros)));
    await levar("loja", "Clube");
    expect(orgs.projetos).toEqual({ ...DA_PADARIA, "c:/projetos/loja": "clube", "c:/projetos/loja-velha": "empresa" });
    await clicar("Desfazer: loja");
    expect([de("desfazer_mover"), de("mover_projeto").length]).toEqual([[{ pasta: LOJA, antes: { [FUNDO]: "pessoal", [SITE]: "empresa" } }], 1]);
    expect(orgs.projetos).toEqual(registros);
    expect(times()).toEqual(["loja (CTO)", "jardim (CTO)"]);
    expect(texto()).not.toContain("foi para");
  });

  test("com uma organização de dentro apagada no meio, o resto volta, e o dela vai para Pessoal", async () => {
    const { emitir } = await montar(clube(duasOrganizacoes("pessoal", { [SITE]: "clube", "c:/projetos/loja/site2x": "empresa" })));
    await levar("loja", "Empresa");
    orgs = { ...orgs, lista: orgs.lista.filter((o) => o.id !== "clube") };
    await emitir("organizacoes", orgs);
    await clicar("Desfazer: loja");
    expect(orgs.projetos).toEqual({ [SITE]: "pessoal", "c:/projetos/loja/site2x": "empresa" });
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  test.each<[string, (o: Organizacoes) => Organizacoes]>([
    ["a organização de onde ele saiu foi apagada", (o) => ({ ...o, lista: o.lista.filter(({ id }) => id !== "empresa"), projetos: { "c:/projetos/loja": "clube" } })],
    ["algo mudou lá dentro", (o) => ({ ...o, projetos: { ...o.projetos, [SITE]: "pessoal" } })],
    ["uma pasta de cima mudou, e ele não voltaria para onde estava", (o) => ({ ...o, projetos: { ...o.projetos, "c:/projetos": "pessoal" } })],
  ])("some se %s", async (_, mudar) => {
    const { emitir } = await montar(clube(duasOrganizacoes(null, { "c:/projetos": "empresa" })));
    await levar("loja", "Clube");
    expect(botao("Desfazer: loja")).toBeTruthy();
    await emitir("organizacoes", mudar(orgs));
    expect(bloco().queryByRole("button", { name: /^Desfazer/ })).toBeNull();
  });

  test("com o disco cheio, tudo volta e há um aviso só, que some quando uma mudança é salva", async () => {
    const { respostas } = await montar(duasOrganizacoes("pessoal", { ...DA_PADARIA, [SITE]: "empresa" }));
    const antes = orgs.projetos;
    await levar("loja", "Empresa");
    respostas.desfazer_mover = async (d: Parameters<typeof desfazer>[0]) => { await desfazer(d); throw "Disco cheio."; };
    await clicar("Desfazer: loja");
    expect([orgs.projetos, times()]).toEqual([antes, ["loja (CTO)", "jardim (CTO)"]]);
    expect(bloco().getAllByRole("alert").map((a) => a.textContent)).toEqual(["Não deu para mudar a lista de projetos, ou a mudança pode valer só até fechar o Dux.Disco cheio."]);
    expect(bloco().queryByRole("button", { name: /^(Desfazer|Tentar)/ })).toBeNull();
    await levar("loja", "Empresa");
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  test("a resposta que chega tarde não apaga o Desfazer de uma mudança mais nova", async () => {
    let responder!: () => void;
    await montar(undefined, { desfazer_mover: (d: Parameters<typeof desfazer>[0]) => desfazer(d).then(() => new Promise<void>((r) => { responder = r; })) });
    await levar("loja", "Empresa");
    await clicar("Desfazer: loja");
    await levar("jardim", "Empresa");
    await act(async () => responder());
    expect(botao("Desfazer: jardim")).toBeTruthy();
  });

  test("com um líder aberto depois, o motivo aparece no lugar do aviso, o projeto fica onde está, e Tentar de novo o traz", async () => {
    const { respostas } = await montar();
    await levar("loja", "Empresa");
    respostas.desfazer_mover = () => { throw FECHE; };
    await clicar("Desfazer: loja");
    expect([times(), bloco().getByRole("alert").textContent]).toEqual([["jardim (CTO)"], `Não deu para desfazer a mudança de loja.${FECHE}Tentar de novo`]);
    expect(texto()).not.toContain("foi para");
    expect(document.activeElement).toBe(botao(/^Tentar de novo/));
    respostas.desfazer_mover = desfazer;
    await clicar(/^Tentar de novo/);
    expect([times(), bloco().queryByRole("alert")]).toEqual([["loja (CTO)", "jardim (CTO)"], null]);
  });
});
