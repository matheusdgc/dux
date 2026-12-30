import { describe, expect, test } from "vitest";
import { conferidos } from "../../tests/exemplos";
import type { Conferido, Conferidos, PapelDoTime } from "../tipos";
import { aGravar, depoisDaTroca, descer, filaDe, mesmos, noLugar, PADRAO, semRepetir, subir, temMotivo, tirar, type Sabido } from "./modelos";

const AGORA = new Date(2026, 11, 21, 10).getTime() / 1000;
const SEXTA = new Date(2026, 11, 25, 11, 17).getTime() / 1000;
const HORA = 3600;
const FILA = ["codex-dev", "claude-dev", "antigravity-dev", "deepseek-dev"];
const ROTULOS: Record<string, string> = { codex: "Codex", claude: "Claude", antigravity: "Antigravity", deepseek: "DeepSeek" };
const PAUSA = { on: true, "5 horas": 95, semana: 95 };

type Janela = [nome: string, usado: number, volta?: number | null];
/** Um modelo do `herdr-uso`, com estas janelas. */
const uso = (nome: string, janelas: Janela[], resto: object = {}) => ({
  nome, rotulo: ROTULOS[nome], pausa: PAUSA, limites: { em: AGORA, janelas: janelas.map(([nome, usado, volta = SEXTA]) => ({ nome, usado, volta })) }, ...resto,
});
const semana = (nome: string, usado: number, resto?: object) => uso(nome, [["semana", usado]], resto);
/** Os que faltam em `lidos` vêm sem janelas, como no `herdr-uso`. */
const comTodos = (lidos: { nome: string }[]) => [...lidos, ...Object.keys(ROTULOS).filter((n) => lidos.every((m) => m.nome !== n)).map((n) => uso(n, []))];
const sabido = (lidos: { nome: string }[] | null, c: Partial<Conferidos> = {}): Sabido => ({ uso: lidos && comTodos(lidos), conferidos: conferidos(FILA, c), modelos: null, agora: AGORA });
/** A fila da máquina, com o que muda nela. */
const fila = (lidos: { nome: string }[] | null, c?: Partial<Conferidos>, templates: string[] | null = FILA) => filaDe(templates, sabido(lidos, c));
const primeiro = (lidos: { nome: string }[] | null, c?: Partial<Conferidos>) => { const { tipo, texto } = fila(lidos, c)[0]; return [tipo, texto]; };
const quemAssume = (lidos: { nome: string }[] | null, c?: Partial<Conferidos>, templates?: string[]) => fila(lidos, c, templates).filter((m) => m.assume).map((m) => m.template);
/** Como se o `herdr-uso` não listasse o `nome`. */
const semListar = (nome: string, lidos: { nome: string }[], c?: Partial<Conferidos>, templates = FILA) =>
  filaDe(templates, { ...sabido(lidos, c), uso: comTodos(lidos).filter((m) => m.nome !== nome) });
const so = (template: string, c: Conferido) => ({ modelos: { [template]: c } });
const REMOVIDO = { existe: false, login: true }, SEM_LOGIN = { existe: true, login: false }, SEM_SABER = { existe: true, login: null };

describe("a situação de um modelo", () => {
  test("removido, sem login, sem cota, pausado, perto do limite e livre", () => {
    expect(primeiro([], so("codex-dev", REMOVIDO))).toEqual(["removido", "removido"]);
    expect(primeiro([], so("codex-dev", SEM_LOGIN))).toEqual(["sem login", "sem login"]);
    expect(primeiro([semana("codex", 100)])).toEqual(["sem cota", "sem cota, volta sex 25/12 às 11:17"]);
    expect(primeiro([semana("codex", 95)])).toEqual(["pausado", "pausado em 95%: o Herdr pergunta antes"]);
    expect(primeiro([semana("codex", 80)], { reservas: { codex: 80 } })).toEqual(["perto do limite", "perto do limite: fica por último"]);
    expect(primeiro([semana("codex", 80)])).toEqual(["livre", ""]);
    expect(primeiro([uso("codex", [])])).toEqual(["livre", ""]);
  });
  test("vale a primeira que serve", () => {
    const cheia = [semana("codex", 100)];
    expect(primeiro(cheia, so("codex-dev", { existe: false, login: false }))[0]).toBe("removido");
    expect(primeiro(cheia, so("codex-dev", SEM_LOGIN))[0]).toBe("sem login");
    // Uma janela no corte da pausa, e a outra no fim.
    expect(primeiro([uso("codex", [["5 horas", 96], ["semana", 100]])])[0]).toBe("sem cota");
    expect(primeiro([semana("codex", 95)], { reservas: { codex: 80 } })[0]).toBe("pausado");
  });
  test("sem cota: volta quando a última das esgotadas voltar, se todas dizem quando", () => {
    const hoje = AGORA + 4 * HORA;
    expect(primeiro([uso("codex", [["5 horas", 100, hoje], ["semana", 40]])])[1]).toBe("sem cota, volta às 14:00");
    expect(primeiro([uso("codex", [["5 horas", 100, hoje], ["semana", 100]])])[1]).toBe("sem cota, volta sex 25/12 às 11:17");
    expect(primeiro([uso("codex", [["5 horas", 100, hoje], ["semana", 100, null]])])[1]).toBe("sem cota");
  });
  test("a janela que já virou conta como vazia", () => {
    expect(primeiro([uso("codex", [["5 horas", 100, AGORA - 1]])])).toEqual(["livre", ""]);
  });
  test("a pausa: só ligada, no corte da janela, e se a pessoa não escolheu continuar", () => {
    expect(primeiro([semana("codex", 94)])[0]).toBe("livre");
    expect(primeiro([semana("codex", 96, { pausa: { ...PAUSA, on: false } })])[0]).toBe("livre");
    expect(primeiro([semana("codex", 96)], { continuar: { codex: AGORA + 1 } })[0]).toBe("livre");
    expect(primeiro([semana("codex", 96)], { continuar: { codex: AGORA } })[0]).toBe("pausado");
    // O corte é o da janela que pausou.
    expect(primeiro([uso("codex", [["5 horas", 85], ["semana", 90]], { pausa: { on: true, "5 horas": 80, semana: 95 } })])[1])
      .toBe("pausado em 80%: o Herdr pergunta antes");
  });
  test("a reserva: a da pessoa, ou a do Herdr para o Claude e o Antigravity", () => {
    const de = (nome: string, usado: number, c?: Partial<Conferidos>) => fila([semana(nome, usado)], c).find((m) => m.template === `${nome}-dev`)?.tipo;
    expect([de("claude", 79), de("claude", 80)]).toEqual(["livre", "perto do limite"]);
    expect([de("antigravity", 89), de("antigravity", 90)]).toEqual(["livre", "perto do limite"]);
    expect(de("deepseek", 94)).toBe("livre");
    expect([de("claude", 89, { reservas: { claude: 90 } }), de("claude", 90, { reservas: { claude: 90 } })]).toEqual(["livre", "perto do limite"]);
  });
  test("continuar vence a pausa e a reserva, mas só enquanto há uma pausa", () => {
    const continuar = { claude: AGORA + HORA };
    const claude = (resto?: object) => fila([semana("claude", 96, resto)], { continuar })[1].tipo;
    expect(claude()).toBe("livre");
    expect(claude({ pausa: { ...PAUSA, on: false } })).toBe("perto do limite");
  });
  test("sem saber: sem o uso ou os conferidos, calado; sem o login, diz", () => {
    expect(primeiro(null)).toEqual(["sem saber", ""]);
    expect(primeiro(null, so("codex-dev", REMOVIDO))[0]).toBe("removido");
    expect(primeiro([], so("codex-dev", SEM_SABER))).toEqual(["sem saber", "não deu para conferir o login"]);
    const semConferir = (lidos: { nome: string }[]) => filaDe(FILA, { ...sabido(lidos), conferidos: null })[0].tipo;
    expect([semConferir([]), semConferir([semana("codex", 96)]), semConferir([semana("codex", 100)])]).toEqual(["sem saber", "sem saber", "sem cota"]);
    // O disco não respondeu: a resposta vem sem os modelos.
    expect(filaDe(["codex-dev"], { ...sabido([]), conferidos: conferidos([]) })[0]).toMatchObject({ tipo: "sem saber", texto: "" });
  });
  test("fora da lista do uso: o Herdr ainda pode ler a cota dele", () => {
    const codex = (c?: Partial<Conferidos>) => { const { tipo, texto } = semListar("codex", [], c)[0]; return [tipo, texto]; };
    expect(codex()).toEqual(["sem saber", "não deu para saber a cota"]);
    expect(codex(so("codex-dev", REMOVIDO))[0]).toBe("removido");
    expect(codex(so("codex-dev", SEM_LOGIN))[0]).toBe("sem login");
    expect(filaDe(["deepseek-pro-dev"], { ...sabido([]), conferidos: conferidos(["deepseek-pro-dev"]) })[0].texto).toBe("não deu para saber a cota");
  });
  test("livre, com um aviso antigo de falta de cota", () => {
    expect(primeiro([semana("codex", 5, { estado: { tipo: "limite", texto: "sem limite desde 09:00" } })])).toEqual(["livre", "o último aviso foi de falta de cota; o Herdr tenta de novo"]);
  });
});

test("o nome: o de Limites, o do cadastro ou o do template", () => {
  const modelos = [{ name: "claude", template: "claude-dev", label: "Claude Code", removed: false }, { name: "qwen", template: "qwen-dev", label: "Qwen3 Coder", removed: false }];
  const s = { ...sabido([semana("claude", 5)]), modelos };
  expect(filaDe(["claude-dev", "qwen-dev", "outro-dev"], s).map((m) => m.nome)).toEqual(["Claude", "Qwen3 Coder", "Outro"]);
});

test("um papel sem fila usa a ordem do Herdr", () => {
  expect(fila([], {}, null).map((m) => m.template)).toEqual(PADRAO);
});

test("um modelo repetido à mão conta só na primeira vez", () => {
  const repetida = ["codex-dev", "claude-dev", "codex-dev"];
  expect(semRepetir(repetida)).toEqual(["codex-dev", "claude-dev"]);
  expect(semRepetir(null)).toEqual(PADRAO);
  expect(fila([], {}, repetida).map((m) => m.template)).toEqual(["codex-dev", "claude-dev"]);
  const papel = (role: string, fila: string[]): PapelDoTime => ({ role, label: role, phase: "x", fila, comum: true });
  expect(mesmos([papel("arte", ["codex-dev", "codex-dev", "claude-dev"])], papel("front", repetida), "claude-dev")).toEqual([]);
});

test("a primeira fila de um papel não leva um modelo removido; as outras ficam com o que tinham", () => {
  const c = conferidos(PADRAO, so("deepseek-dev", REMOVIDO)), nova = noLugar(PADRAO, "antigravity-dev");
  expect(aGravar(null, nova, c)).toEqual(["antigravity-dev", "claude-dev"]);
  expect(aGravar(PADRAO, nova, c)).toEqual(nova);
  // Sem ter conferido, quem recusa é o núcleo.
  expect(aGravar(null, nova, null)).toEqual(nova);
});

test("só as cinco situações em que o Herdr não começaria por ele são um motivo", () => {
  const motivo = (...caso: Parameters<typeof fila>) => temMotivo(fila(...caso)[0]);
  expect([motivo([semana("codex", 100)]), motivo([semana("codex", 96)]), motivo([semana("codex", 85)], { reservas: { codex: 80 } }), motivo(null, so("codex-dev", REMOVIDO)), motivo([], so("codex-dev", SEM_LOGIN))]).toEqual(Array(5).fill(true));
  expect([motivo([]), motivo(null), motivo([], so("codex-dev", SEM_SABER))]).toEqual([false, false, false]);
});

describe("quem assume", () => {
  const SEM_COTA = semana("codex", 100);
  const claude = semana("claude", 100);
  test("ninguém, com o 1º livre", () => {
    expect(quemAssume([claude])).toEqual([]);
    expect(filaDe([], sabido([]))).toEqual([]);
  });
  test("o primeiro livre: pula quem não abre", () => {
    expect(quemAssume([SEM_COTA])).toEqual(["claude-dev"]);
    expect(quemAssume([SEM_COTA, claude])).toEqual(["antigravity-dev"]);
    expect(quemAssume([SEM_COTA, claude], so("antigravity-dev", SEM_LOGIN))).toEqual(["deepseek-dev"]);
    expect(quemAssume([SEM_COTA, claude], so("antigravity-dev", REMOVIDO))).toEqual(["deepseek-dev"]);
    expect(quemAssume([], so("codex-dev", REMOVIDO))).toEqual(["claude-dev"]);
    // Perto do limite fica para o fim.
    expect(quemAssume([SEM_COTA, semana("claude", 85)])).toEqual(["antigravity-dev"]);
    expect(quemAssume([semana("codex", 85)], { reservas: { codex: 80 } })).toEqual(["claude-dev"]);
  });
  test("ninguém, se é a vez de um pausado: o Herdr pergunta antes. Atrás de um livre, ele não conta", () => {
    expect(quemAssume([semana("codex", 96)])).toEqual([]);
    expect(quemAssume([SEM_COTA, semana("claude", 96)])).toEqual([]);
    // O perto do limite vai para o fim: a vez do pausado vem antes.
    expect(quemAssume([semana("codex", 85), semana("claude", 96)], { reservas: { codex: 80 } }, FILA.slice(0, 2))).toEqual([]);
    expect(quemAssume([SEM_COTA, semana("deepseek", 96)])).toEqual(["claude-dev"]);
    expect(quemAssume([semana("codex", 96)], so("codex-dev", REMOVIDO))).toEqual(["claude-dev"]);
    expect(quemAssume([SEM_COTA, semana("claude", 96)], { continuar: { claude: AGORA + HORA } })).toEqual(["claude-dev"]);
    // Com outra janela no fim, ele não pergunta: pula.
    expect(quemAssume([uso("codex", [["5 horas", 100], ["semana", 96]])])).toEqual(["claude-dev"]);
  });
  test("sem nenhum livre, o primeiro perto do limite, até o 1º da fila", () => {
    const perto = [SEM_COTA, semana("claude", 85), semana("antigravity", 92)], dois = FILA.slice(0, 3);
    expect(quemAssume(perto, {}, dois)).toEqual(["claude-dev"]);
    expect(quemAssume([semana("codex", 85), claude], { reservas: { codex: 80 } }, FILA.slice(0, 2))).toEqual(["codex-dev"]);
    expect(quemAssume([SEM_COTA, claude], {}, FILA.slice(0, 2))).toEqual([]);
  });
  test("ninguém, se quem viria antes está por conferir", () => {
    expect(quemAssume([SEM_COTA], so("claude-dev", SEM_SABER))).toEqual([]);
    expect(quemAssume([SEM_COTA], so("antigravity-dev", SEM_SABER))).toEqual(["claude-dev"]);
    // O Herdr tentaria o por conferir antes do perto do limite.
    expect(quemAssume([SEM_COTA, semana("claude", 85)], so("antigravity-dev", SEM_SABER), FILA.slice(0, 3))).toEqual([]);
    expect(quemAssume([SEM_COTA, semana("claude", 85)], so("claude-dev", SEM_SABER), FILA.slice(0, 2))).toEqual([]);
    expect(quemAssume(null, so("codex-dev", REMOVIDO))).toEqual([]);
  });
});

test("ninguém assume se a cota de quem viria antes não é conhecida", () => {
  const quem = (...caso: Parameters<typeof semListar>) => semListar(...caso).filter((m) => m.assume).map((m) => m.template);
  expect(quem("codex", [])).toEqual([]);
  const claudePrimeiro = ["claude-dev", "codex-dev", "antigravity-dev"];
  expect(quem("codex", [semana("claude", 100)], {}, claudePrimeiro)).toEqual([]);
  expect(quem("antigravity", [semana("codex", 100), semana("claude", 100)])).toEqual([]);
  // Só conta quem vem antes do livre, como no login.
  expect(quem("deepseek", [semana("codex", 100)])).toEqual(["claude-dev"]);
});

test("no lugar: em 2º, venha da fila ou de fora", () => {
  expect(noLugar(FILA, "deepseek-dev")).toEqual(["codex-dev", "deepseek-dev", "claude-dev", "antigravity-dev"]);
  expect(noLugar(FILA, "qwen-dev")).toEqual(["codex-dev", "qwen-dev", "claude-dev", "antigravity-dev", "deepseek-dev"]);
});

test("subir: troca com o de cima", () => {
  expect(subir(FILA, "claude-dev")).toEqual(["claude-dev", "codex-dev", "antigravity-dev", "deepseek-dev"]);
  expect(subir(FILA, "deepseek-dev")).toEqual(["codex-dev", "claude-dev", "deepseek-dev", "antigravity-dev"]);
  expect(subir(FILA, "codex-dev")).toEqual(FILA);
  expect(subir(FILA, "qwen-dev")).toEqual(FILA);
});

test("descer: troca com o de baixo; o último e um de fora não mudam nada", () => {
  expect(descer(["a", "b", "c"], "a")).toEqual(["b", "a", "c"]);
  expect(descer(["a", "b", "c"], "b")).toEqual(["a", "c", "b"]);
  expect(descer(["a", "b", "c"], "c")).toEqual(["a", "b", "c"]);
  expect(descer(["a", "b", "c"], "x")).toEqual(["a", "b", "c"]);
});

test("tirar: sem ele, mas nunca vazia", () => {
  expect(tirar(["a", "b"], "a")).toEqual(["b"]);
  expect(tirar(["a"], "a")).toEqual(["a"]);
  expect(tirar(["a", "b"], "x")).toEqual(["a", "b"]);
});

describe("o que dizer depois da troca", () => {
  const SEM_COTA = semana("codex", 100);
  const dizer = (...caso: Parameters<typeof fila>) => depoisDaTroca(fila(...caso));
  test("o 2º assume", () => {
    expect(dizer([SEM_COTA])).toBe("Claude assume no lugar do Codex. O Codex volta sozinho.");
    // Estes não voltam sozinhos.
    for (const c of [REMOVIDO, SEM_LOGIN]) expect(dizer([], so("codex-dev", c))).toBe("Claude assume no lugar do Codex.");
  });
  test("o 1º pausado: é a sugestão do Herdr", () => {
    expect(dizer([semana("codex", 96)])).toBe("Quando o Herdr perguntar, a troca sugerida é o Claude.");
    expect(dizer([semana("codex", 96), semana("claude", 100)])).toBe("Claude ficou em 2º, mas está sem cota.");
  });
  test("um pausado mais atrás não muda nada", () => {
    expect(dizer([SEM_COTA, semana("deepseek", 96)])).toBe("Claude assume no lugar do Codex. O Codex volta sozinho.");
    expect(dizer([semana("deepseek", 96)])).toBe("Claude ficou em 2º.");
  });
  test("o 2º não assume: o motivo, e quem assume", () => {
    expect(dizer([SEM_COTA, semana("claude", 85)])).toBe("Claude ficou em 2º, mas está perto do limite. Quem assume agora é o Antigravity.");
  });
  test("o 2º pausado: o Herdr pergunta na vez dele, esteja o 1º como estiver", () => {
    for (const codex of [SEM_COTA, semana("codex", 0), semana("codex", 96)])
      expect(dizer([codex, semana("claude", 96)])).toBe("Claude ficou em 2º. Ele está pausado: na vez dele, o Herdr pergunta antes.");
  });
  test("sem saber, nenhuma promessa", () => {
    expect(dizer([SEM_COTA], so("claude-dev", SEM_SABER))).toBe("Claude ficou em 2º, mas não deu para conferir o login.");
    expect(depoisDaTroca(semListar("codex", [semana("claude", 100)], {}, ["claude-dev", "codex-dev", "deepseek-dev"]))).toBe("Codex ficou em 2º, mas não deu para saber a cota.");
    expect(dizer(null, so("codex-dev", REMOVIDO))).toBe("Claude ficou em 2º.");
    // O 1º voltou enquanto isso.
    expect(dizer([])).toBe("Claude ficou em 2º.");
  });
});

test("os outros papéis da faixa a que a mesma troca serve", () => {
  const papel = (role: string, ...modelos: string[]): PapelDoTime => ({ role, label: role, phase: "x", fila: modelos.length ? modelos.map((m) => `${m}-dev`) : null, comum: true });
  const front = papel("front", "codex", "claude"), uiux = papel("uiux", "codex", "antigravity", "claude"), arte = papel("arte", "codex");
  const todos = [front, uiux, papel("qa", "claude", "codex"), papel("back", "codex", "claude"), arte, papel("po")];
  expect(mesmos(todos, front, "claude-dev")).toEqual([uiux, arte]);
  // Antes de a fila do aberto mudar na tela, também sem ele.
  expect(mesmos(todos, uiux, "claude-dev")).toEqual([arte]);
  // Sem fila, o 1º é o da ordem do Herdr, e o 2º dela é o Claude.
  const po = papel("po"), dados = papel("dados", "deepseek", "codex");
  expect(mesmos([po, dados], dados, "qwen-dev")).toEqual([po]);
  expect(mesmos([po, dados], po, "claude-dev")).toEqual([dados]);
  expect(mesmos([po, dados], dados, "claude-dev")).toEqual([]);
});
