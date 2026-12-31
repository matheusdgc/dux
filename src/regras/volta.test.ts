import { describe, expect, test } from "vitest";
import { terminal } from "../../tests/exemplos";
import type { Terminal, Volta } from "../tipos";
import { estadoLider, type ContextoTarefa } from "./tarefas";
import { deAntes, doMotorDoDux, motivoSemAgente, responde, semHerdrNoPC, semAgente, voltando } from "./volta";

const AGORA = 1_766_400_000_000, MIN = 60_000;
const PARADA: Volta = { rodando: false, ate_ms: 0, erro: null, nucleo_ms: null };
const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", created_ms: AGORA - 10 * MIN, ...t });

interface Extra { esperando?: string[]; volta?: Volta | null; retomando?: string[]; agora?: number }
const ver = (t: Terminal, { esperando, volta = PARADA, retomando, agora = AGORA }: Extra = {}) =>
  semAgente([t], new Set(esperando), volta, new Set(retomando), agora).get(t.address);

describe("um líder vivo e sem agente, na ordem em que vale", () => {
  const novo = cto({ created_ms: AGORA - MIN }), roda = { ...PARADA, rodando: true }, ate = { ...PARADA, ate_ms: AGORA + 1 };

  test("com uma pergunta na tela, ele espera a pessoa, e nada mais importa", () => {
    expect(ver(cto(), { esperando: ["t1"], volta: roda, retomando: ["t1"] })).toBeUndefined();
  });
  test("voltando…: o clique da pessoa, o script, o prazo do núcleo ou ainda não se sabe", () => {
    for (const extra of [{ retomando: ["t1"] }, { volta: roda }, { volta: ate }, { volta: null }]) {
      expect([ver(cto(), extra), ver(novo, extra)]).toEqual(["voltando…", "voltando…"]);
    }
  });
  test("abrindo…: criado há menos de 2 minutos, também com o relógio da tela atrasado", () => {
    expect([ver(novo), ver(cto({ created_ms: AGORA + 4_000 })), ver(cto({ created_ms: AGORA - 2 * MIN + 1 }))]).toEqual(["abrindo…", "abrindo…", "abrindo…"]);
  });
  test("não voltou: nenhum dos outros, também sem saber quando ele abriu", () => {
    expect([ver(cto()), ver(cto({ created_ms: AGORA - 2 * MIN })), ver(cto({ created_ms: null }))]).toEqual(["não voltou", "não voltou", "não voltou"]);
  });
});

test("com agente, fechado, um papel ou um terminal comum: nada a dizer", () => {
  const outros = [cto({ status: "idle" }), cto({ state: "finished" }), cto({ name: "login-front-claude", template: null }), cto({ name: "servidor", template: null })];
  expect(outros.map((t) => ver(t))).toEqual([undefined, undefined, undefined, undefined]);
});

test("um prazo que vence entre dois tiques de 5 s muda o estado uma vez só, sem ir e voltar", () => {
  const volta = { ...PARADA, ate_ms: AGORA + 7_000 };
  const tiques = [0, 5_000, 10_000, 15_000].map((ms) => ver(cto(), { volta, agora: AGORA + ms }));
  expect(tiques).toEqual(["voltando…", "voltando…", "não voltou", "não voltou"]);
  expect([voltando(volta, AGORA + 6_999), voltando(volta, AGORA + 7_000), voltando(null, AGORA)]).toEqual([true, false, true]);
});

test("um prazo a mais de 3 minutos de agora é de antes de acertarem o relógio, e não conta", () => {
  const com = (ate_ms: number, rodando = false) => voltando({ ...PARADA, ate_ms, rodando }, AGORA);
  expect([com(AGORA + 3 * MIN), com(AGORA + 3 * MIN + 1), com(AGORA + 60 * MIN), com(AGORA + 60 * MIN, true)]).toEqual([true, false, false, true]);
});

test("estadoLider diz o de quem não tem agente, e o de estadoVivo para os outros", () => {
  const ctx = { esperando: new Set(["t3"]), semAgente: new Map([["t1", "não voltou"]]) } as unknown as ContextoTarefa;
  const de = (address: string, status: string | null) => estadoLider(cto({ address, status }), ctx);
  expect([de("t1", null), de("t2", "working"), de("t3", null), de("t4", "idle")]).toEqual(["não voltou", "trabalhando", "esperando você", "parado"]);
});

describe("um líder do motor do Dux", () => {
  const dele = (t: Partial<Terminal> = {}, volta: Volta | null = { ...PARADA, rodando: true }) => ver(cto({ address: "d1", ...t }), { volta, retomando: ["d1"] });

  test("o endereço diz de qual motor ele é", () => {
    expect(["d1", "d20", "t1", "d", "dx1", "d1x", ""].map(doMotorDoDux)).toEqual([true, true, false, false, false, false, false]);
  });
  test("abrindo… até 2 minutos, e depois não avisa o estado; nunca volta, nem deixa de voltar", () => {
    expect([dele({ created_ms: AGORA - 2 * MIN + 1 }), dele({ created_ms: AGORA - 2 * MIN }), dele({ created_ms: null })]).toEqual(["abrindo…", "não avisa o estado", "não avisa o estado"]);
    expect(dele({}, null)).toBe("não avisa o estado");
  });
  test("nunca é de antes do núcleo do Herdr", () => {
    expect([deAntes(cto({ address: "d1", turn: 3 }), null), deAntes(cto({ address: "d1", created_ms: 1 }), { ...PARADA, nucleo_ms: AGORA })]).toEqual([false, false]);
  });
  test("por que não dá para escrever a ele", () => {
    const FALE = "Este agente não avisa o que está fazendo. Fale com ele pelo terminal.";
    expect(motivoSemAgente(["não avisa o estado"])).toBe(FALE);
    expect(motivoSemAgente(["não avisa o estado", "não avisa o estado"])).toBe("Estes agentes não avisam o que estão fazendo. Fale com eles pelo terminal.");
    // Quem ainda pode voltar solta o botão.
    expect(motivoSemAgente(["não avisa o estado", "voltando…"])).toBe("Espere o líder voltar.");
  });
  test("a queda de um motor não é a do outro", () => {
    const motor = (erro: string | null) => ({ ligado: true, erro, lido: true, herdr_lido: true }), herdr = (ok: boolean) => ({ ok, erro: null, falta: false });
    const os_dois = (ok: boolean, erro: string | null) => ["t1", "d1"].map((a) => responde(a, { conexao: herdr(ok), motor: motor(erro) }));
    expect([os_dois(true, null), os_dois(false, null), os_dois(true, "caiu")]).toEqual([[true, true], [false, true], [true, false]]);
    expect(["t1", "d1"].map((a) => responde(a, { conexao: null, motor: null }))).toEqual([undefined, undefined]);
  });
  test("um Herdr que não está no computador só não faz falta com a opção ligada e sem ninguém dele", () => {
    const motor = { ligado: true, erro: null, lido: true, herdr_lido: false }, conexao = { ok: false, erro: "Sem o hc.", falta: true };
    const falta = (parte: object = {}) => semHerdrNoPC({ conexao, motor, terminais: null, ...parte });
    expect([falta(), falta({ terminais: [cto({ address: "d1" }), cto({ state: "finished" })] })]).toEqual([true, true]);
    expect([falta({ motor: { ...motor, ligado: false } }), falta({ motor: null }), falta({ conexao: { ...conexao, falta: false } }), falta({ conexao: null }), falta({ terminais: [cto()] }), falta({ terminais: [cto({ state: "starting" })] })]).toEqual(Array(6).fill(false));
  });
});
