import { describe, expect, test } from "vitest";
import perguntas from "../../tests/fixtures/perguntas-de-modelo.json";
import { duasOrganizacoes, entregou, papel, pendente, run, soPessoal, terminal } from "../../tests/exemplos";
import type { Pendente, Run, Terminal } from "../tipos";
import { arquivadas, porqueNaoArquiva } from "./arquivo";
import type { ContextoTarefa } from "./tarefas";
import type { CartaoTime } from "./times";

const cartao = (...runs: Run[]): CartaoTime => ({ chave: "c", runs, situacao: { estado: "Rodando", run: runs[0] }, retornos: [], liderFechado: false });
const back = (t: Partial<Terminal> = {}) => terminal({ address: "t2", name: "login-back-claude", status: "working", ...t });
const ctx = (c: Partial<ContextoTarefa> = {}): ContextoTarefa => ({ esperando: new Set(), pendentes: [], agora: 2000, ...c });
const porque = (runs: Run[], all: Terminal[] | null = [], c?: Partial<ContextoTarefa>, conectado = true) => porqueNaoArquiva(cartao(...runs), all, ctx(c), conectado);
const andando = run({ roles: [papel("back")] }), entregue = run({ roles: [entregou("back")] });

describe("porqueNaoArquiva", () => {
  test.each<[string, Partial<Terminal>, string]>([
    ["trabalhando", { status: "working" }, "Back está trabalhando nela."],
    ["sem estado e sem entrega", { status: null }, "Back está trabalhando nela."],
    ["bloqueado", { status: "blocked" }, "Back espera você nela."],
    ["com erro", { status: "error" }, "Back espera você nela."],
    ["parado sem entregar", { status: "idle" }, "Back parou sem entregar. Feche o terminal dele para arquivar."],
  ])("um papel %s", (_, t, motivo) => expect(porque([andando], [back(t)])).toBe(motivo));

  test("um pedido adiado para depois continua esperando a pessoa", () => {
    expect(porque([andando], [back({ status: "idle" })], { esperando: new Set(["t2"]), adiados: new Set(["t2"]) })).toBe("Back espera você nela.");
  });

  const segurada = (p: Partial<Pendente>, agora = 2000) => porque([entregue], [], { agora, pendentes: [pendente({ terminal: "login-back", em: 1000, ...p })] });
  // O núcleo confere os mesmos casos.
  test.each(perguntas)("uma pergunta de modelo: $caso", ({ escolha, dias, prende }) => {
    expect(segurada({ escolha }, 1000 + dias * 86400)).toBe(prende ? "Back espera um modelo nela." : undefined);
  });

  test("uma pergunta com o modelo no nome, ou sem a hora, também prende", () => {
    expect(segurada({ terminal: "login-back-claude" })).toBe("Back espera um modelo nela.");
    expect(segurada({ escolha: "esperar", em: undefined })).toBe("Back espera um modelo nela.");
  });

  test("vale para qualquer rodada do cartão, e só para as dele", () => {
    const correcao = run({ run: "login-fix", grupo: "login", roles: [papel("qa", { label: "QA" })] });
    expect(porque([entregue, correcao], [back({ name: "login-fix-qa-codex" })])).toBe("QA está trabalhando nela.");
    expect(porque([entregue], [back({ name: "vitrine-back-claude" })], { pendentes: [pendente({ terminal: "vitrine-back" })] })).toBeUndefined();
  });

  test("tudo entregue ou falho pode ir, mesmo com o terminal aberto", () => {
    expect(porque([entregue], [back({ status: "idle" })])).toBeUndefined();
    expect(porque([entregue], [back({ status: null })])).toBeUndefined();
    expect(porque([andando], [])).toBeUndefined();
    expect(porque([andando], [back({ state: "finished" })])).toBeUndefined();
  });

  test("quem entregou e voltou a trabalhar impede; quem entregou e perguntou em texto, não", () => {
    expect(porque([entregue], [back({ status: "working" })])).toBe("Back está trabalhando nela.");
    expect(porque([entregue], [back({ status: "idle" })], { esperando: new Set(["t2"]) })).toBeUndefined();
  });

  test("sem conexão ou sem os terminais, ninguém sabe", () => {
    const naoSabe = "Sem conexão com o Herdr, não dá para saber se alguém trabalha nela.";
    expect([porque([entregue], [], {}, false), porque([entregue], null)]).toEqual([naoSabe, naoSabe]);
  });
});

describe("arquivadas", () => {
  const LOJA = "C:/projetos/loja", PADARIA = "C:/projetos/padaria";
  const guardada = (nome: string, mtime: number, r: Partial<Run> = {}, pasta = LOJA) =>
    run({ run: nome, grupo: nome, project: pasta, folder: pasta, dir: `${pasta}/.herdr/runs/_arquivo/${nome}`, mtime, archived: true, ...r });
  const nomes = (runs: Run[], orgs = soPessoal) => arquivadas(runs, orgs, [LOJA, PADARIA]).map((a) => a.nome);

  test("uma por cartão, a mais nova primeiro, com a sigla da primeira rodada", () => {
    const base = guardada("login", 100, { sigla: "login-R01-261220", objetivo: "Arrumar o login" }), fix = guardada("login-fix", 300, { grupo: "login" }), massa = guardada("massa", 200, {}, PADARIA);
    expect(arquivadas([massa, fix, base], soPessoal, [LOJA, PADARIA])).toEqual([
      { chave: "c:/projetos/loja|login", runs: [base, fix], nome: "login-R01-261220", dica: "login-R01-261220\nArrumar o login", time: "loja", em: 300 },
      { chave: "c:/projetos/padaria|massa", runs: [massa], nome: "massa", dica: "massa", time: "padaria", em: 200 },
    ]);
  });

  test("sem as ativas nem as que só vieram pelo código de um pedido", () => {
    expect(nomes([guardada("login", 1), guardada("vitrine", 2, { archived: false }), guardada("massa", 3, { fora_do_limite: true })])).toEqual(["login"]);
  });

  test("só as da organização na tela", () => {
    const runs = [guardada("login", 1), guardada("massa", 2, {}, PADARIA)];
    expect([nomes(runs, duasOrganizacoes("pessoal")), nomes(runs, duasOrganizacoes("empresa")), nomes(runs, duasOrganizacoes())]).toEqual([["login"], ["massa"], ["massa", "login"]]);
  });

  test("dois projetos de mesmo nome levam a pasta de cima, e sem data não há dia", () => {
    const [a, b] = ["C:/clienteA/site", "C:/clienteB/site"];
    expect(arquivadas([guardada("login", 0, {}, a)], soPessoal, [a, b])).toMatchObject([{ time: "site, em clienteA", em: null }]);
  });
});
