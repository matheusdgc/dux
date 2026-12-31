import { emit } from "@tauri-apps/api/event";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Terminal as Xterm } from "@xterm/xterm";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { terminal } from "../../tests/exemplos";
import { conectado, nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider, useAparencia } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";
import { alvoDe } from "./registro";
import { BlocoTerminal } from "./Terminal";

// O xterm de verdade, com cada um à mão do teste, e o tamanho que o bloco teria.
const { abertos, medida, observados } = vi.hoisted(() => ({
  abertos: [] as unknown[],
  medida: { cols: 100, rows: 30 },
  observados: new Set<() => void>(),
}));
vi.mock("@xterm/xterm", async (original) => {
  const real = await original<typeof import("@xterm/xterm")>();
  return {
    ...real,
    Terminal: class extends real.Terminal {
      constructor(opcoes: object) {
        super(opcoes);
        abertos.push(this);
      }
    },
  };
});
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    activate() {}
    dispose() {}
    // As barras de rolagem da observação tomam duas linhas e uma coluna.
    proposeDimensions = () => (document.querySelector(".tela.vendo") ? { cols: medida.cols - 1, rows: medida.rows - 2 } : { ...medida });
  },
}));
const xterm = () => abertos[abertos.length - 1] as Xterm;

const front = (t: Partial<Terminal> = {}) =>
  terminal({ address: "t2", name: "login-front-claude", parent: "t1", status: "working", created_ms: 7, cols: 80, rows: 24, ...t });
const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working" });

type Aviso = Record<string, unknown>;
interface Saida { onmessage(mensagem: ArrayBuffer | Aviso): void }

const bytes = (texto: string) => [...new TextEncoder().encode(texto)];
const passar = (ms = 20) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Muda a aparência como o bloco Configurações. */
let mudar: ReturnType<typeof useAparencia>["mudar"];
function Ajustes() {
  ({ mudar } = useAparencia());
  return null;
}

interface Inicio {
  aparencia?: Partial<typeof INICIAL>;
  lista?: Terminal[] | null;
  alvo?: ReturnType<typeof alvoDe>;
  abrir?(): unknown;
  ativar?(): unknown;
  estado?: object;
}
async function montar({ aparencia, lista = [cto, front()], alvo = alvoDe(front()), abrir, ativar, estado }: Inicio = {}) {
  let ultima = 0;
  let saida: Saida;
  const abrir_terminal = (dados: { saida: Saida }) => {
    saida = dados.saida;
    return abrir ? abrir() : ++ultima;
  };
  const nucleo = nucleoFalso({ estado_atual: { ...tudoLido, terminais: lista, ...estado }, abrir_terminal, ativar });
  const bloco = (alvo: ReturnType<typeof alvoDe>) =>
    <StrictMode><AparenciaProvider salva={{ ...INICIAL, ...aparencia }}><Ajustes /><DuxProvider responderDepois={{}}><BlocoTerminal params={alvo} api={{ setTitle: () => {} } as never} /></DuxProvider></AparenciaProvider></StrictMode>;
  const tela = render(bloco(alvo));
  /** O mesmo bloco, agora de outro agente. */
  const trocar = (alvo: ReturnType<typeof alvoDe>) => tela.rerender(bloco(alvo));
  await passar();
  /** O que o Rust manda pelo canal da última sessão aberta. */
  const mandar = async (...mensagens: (string | Aviso)[]) => {
    for (const m of mensagens) saida.onmessage(typeof m === "string" ? new Uint8Array(bytes(m)).buffer : m);
    await passar();
  };
  const ativarTudo = async (paint = "") => {
    tecla("x");
    await passar();
    await mandar({ tipo: "ativa" }, paint);
    nucleo.chamadas.length = 0;
  };
  return { ...nucleo, ...tela, mandar, ativarTudo, trocar };
}

test("um líder que ainda não tem o agente diz o mesmo que em Times", async () => {
  const semAgente = { ...cto, status: null, turn: 13 };
  await montar({ lista: [semAgente], alvo: alvoDe(semAgente) });
  expect(document.querySelector(".estado")!.textContent).toBe("não voltou");
});

/** A janela do Dux perde ou ganha o foco. O campo segue sendo o `activeElement`, como no navegador. */
const janela = async (comFoco: boolean) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(comFoco);
  fireEvent[comFoco ? "focus" : "blur"](campo());
  await passar();
  expect(document.activeElement).toBe(campo());
};

const area = () => document.querySelector(".xterm-screen")!;
const campo = () => xterm().textarea!;
const tecla = (key: string, mais: object = {}) =>
  fireEvent.keyDown(campo(), { key, keyCode: { Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, CapsLock: 20, Escape: 27, Meta: 91, F4: 115, F5: 116, F6: 117, Insert: 45 }[key] ?? key.toUpperCase().charCodeAt(0), ...mais });
/** Cada clique inteiro, como o navegador manda, e nunca mais de um botão. */
const clicar = async (...detalhes: number[]) => {
  for (const detail of detalhes) {
    fireEvent.mouseDown(area(), { detail, buttons: 1 });
    fireEvent.mouseMove(area(), { detail, buttons: 1 });
    fireEvent.mouseUp(area(), { detail });
    fireEvent.click(area(), { detail });
    await passar();
  }
};
/** O jsdom não mede as letras, e sem isto o xterm não manda relato nenhum do mouse. */
const comLetras = () => {
  const { _mouseService } = (xterm() as unknown as { _core: { _mouseService: { getMouseReportCoords(): object } } })._core;
  vi.spyOn(_mouseService, "getMouseReportCoords").mockReturnValue({ col: 2, row: 3, x: 20, y: 30 });
};
const MOUSE = "\x1b[?1003h\x1b[?1006h";
const colar = (texto: string) => fireEvent.paste(campo(), { clipboardData: { getData: () => texto } });
const linha = (y: number) => xterm().buffer.active.getLine(y)?.translateToString(true);
const ENVIOS = ["ativar", "digitar", "responder_automatico", "redimensionar", "focar"];
const envios = (chamadas: [string, unknown][]) => chamadas.map(([c]) => c).filter((c) => ENVIOS.includes(c));
const VENDO = "Só vendo. Clique ou digite para usar.";
const CAIU = "A sessão caiu. Clique ou aperte Enter para voltar a usar.";
/** O xterm trata o espaço no keypress. */
const espaco = (mais: object = {}) => tecla(" ", { keyCode: 32, ...mais }) && fireEvent.keyPress(campo(), { key: " ", charCode: 32, ...mais });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  Object.assign(medida, { cols: 100, rows: 30 });
  vi.stubGlobal("ResizeObserver", class {
    constructor(private mudou: () => void) {}
    observe() { observados.add(this.mudou); }
    unobserve() {}
    disconnect() { observados.delete(this.mudou); }
  });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  // O jsdom não mede: sem isto todo bloco pareceria escondido.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  abertos.length = 0;
  observados.clear();
});

describe("só vendo", () => {
  test("o bloco muda de tamanho, também por um ajuste de Aparência: nada é enviado", async () => {
    const { chamadas } = await montar();
    for (const cabe of [{ cols: 60, rows: 12 }, { cols: 140, rows: 40 }]) {
      Object.assign(medida, cabe);
      document.documentElement.dataset.tamanho = "muito-maior";
      observados.forEach((mudou) => mudou());
      await passar(1000);
    }
    delete document.documentElement.dataset.tamanho;
    expect(observados.size).toBeGreaterThan(0);
    expect(envios(chamadas)).toEqual([]);
    expect([xterm().cols, xterm().rows]).toEqual([80, 24]);
  });

  test("abre observando, do tamanho do terminal, e sem gesto nada sai", async () => {
    const { de, chamadas, mandar } = await montar();
    expect(de("abrir_terminal")[1]).toMatchObject({ terminal: "t2", criadoMs: 7, cols: 80, rows: 24, observar: true });
    expect([xterm().cols, xterm().rows]).toEqual([80, 24]);
    await mandar("oi, Padaria Ção");
    expect(linha(0)).toBe("oi, Padaria Ção");
    expect(de("confirmar")).toEqual([{ sessao: 2, bytes: bytes("oi, Padaria Ção").length }]);
    campo().focus();
    observados.forEach((mudou) => mudou());
    await passar(1000);
    expect(envios(chamadas)).toEqual([]);
  });

  test("o cabeçalho diz quem, de que time, o estado e o modo", async () => {
    const { container } = await montar();
    const texto = container.querySelector(".cabecalho")!.textContent;
    for (const parte of ["Front, login", "loja (CTO)", "trabalhando", VENDO]) expect(texto).toContain(parte);
    expect(campo().getAttribute("aria-label")).toContain("Ctrl+F6");
  });

  test("em grafite nos dois temas, com a letra de código", async () => {
    await montar();
    expect(xterm().options.theme).toMatchObject({ background: "#08090c", foreground: "#f1f1f3" });
    expect(xterm().options.fontFamily).toMatch(/^"Cascadia Mono"/);
  });

  test("perguntas do programa ficam sem resposta", async () => {
    const { chamadas, mandar } = await montar();
    campo().focus();
    await mandar("\x1b[6n\x1b[c\x1b]11;?\x07\x1b[?1004h\x1b[?1004;2004h");
    campo().blur();
    await passar();
    expect(envios(chamadas)).toEqual([]);
  });

  test("um RESIZE do core vale antes dos bytes seguintes, e depois dele a lista não manda", async () => {
    const { mandar, emitir } = await montar();
    await mandar("antes", { tipo: "tamanho", cols: 10, rows: 5 }, "\r\nabcdefghijKL");
    expect([linha(0), linha(1), linha(2)]).toEqual(["antes", "abcdefghij", "KL"]);
    await emitir("terminais", [cto, front({ cols: 60, rows: 20 })]);
    expect(xterm().cols).toBe(10);
  });

  test("aberto há mais de 25 dias, segue a lista na hora: o navegador corta um prazo negativo em 32 bits", async () => {
    const { emitir } = await montar(), prazos = vi.spyOn(globalThis, "setTimeout");
    vi.setSystemTime(Date.now() + 30 * 86_400_000);
    await emitir("terminais", [cto, front({ cols: 90 })]);
    expect(prazos.mock.calls.map(([, ms]) => ms).filter((ms) => ms! < 0)).toEqual([]);
  });

  test("sem o RESIZE do core, segue o tamanho da lista", async () => {
    const { emitir } = await montar();
    await emitir("terminais", [cto, front({ cols: 60, rows: 20 })]);
    await passar();
    expect([xterm().cols, xterm().rows]).toEqual([60, 20]);
  });

  test("modificadores, copiar, sair do terminal, Tab e a roda não ativam", async () => {
    const { chamadas, mandar } = await montar();
    await mandar("\x1b[?1049hoi");
    campo().focus();
    for (const key of ["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"]) tecla(key);
    tecla("Tab", { shiftKey: true });
    fireEvent.wheel(area(), { deltaY: 100, deltaMode: 1 });
    xterm().select(0, 0, 2);
    tecla("c", { ctrlKey: true });
    // Copiar de novo não pode virar um Ctrl+C no agente.
    fireEvent.copy(campo(), { clipboardData: { setData() {} } });
    tecla("c", { ctrlKey: true });
    tecla("F6", { ctrlKey: true });
    await passar();
    expect(document.activeElement).not.toBe(campo());
    expect(envios(chamadas)).toEqual([]);
    expect(screen.getByText(VENDO)).toBeTruthy();
  });

  test("selecionar com o mouse não ativa, nem quando o programa pede o mouse", async () => {
    const { chamadas, mandar } = await montar();
    await mandar("oi tudo bem\x1b[?1003;1006h\x1b[?25;1000h");
    expect(xterm().modes.mouseTrackingMode).toBe("none");
    xterm().select(0, 0, 5);
    fireEvent.click(area());
    // Nem abrir um link.
    xterm().clearSelection();
    fireEvent.click(area(), { ctrlKey: true });
    await passar();
    expect(envios(chamadas)).toEqual([]);
  });
});

describe("ativar", () => {
  test("Esc e Ctrl+C interromperiam o agente: só vendo, não fazem nada", async () => {
    const { chamadas, de } = await montar();
    tecla("Escape");
    tecla("c", { ctrlKey: true });
    // O mesmo Esc por outro caminho.
    fireEvent.keyDown(campo(), { key: "[", keyCode: 219, ctrlKey: true });
    await passar();
    expect(envios(chamadas)).toEqual([]);
    expect(screen.getByText(VENDO)).toBeTruthy();
    tecla("a");
    tecla("Escape");
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([[97], [27]]);
  });

  test.each([
    ["Enter", (mais?: object) => tecla("Enter", mais)],
    ["Shift+Enter", (mais?: object) => tecla("Enter", { shiftKey: true, ...mais })],
    ["Espaço", espaco],
  ])("%s só vendo só ativa, como o clique, nem se fica apertado", async (_, apertar) => {
    const { chamadas, de, mandar } = await montar();
    apertar();
    apertar({ repeat: true });
    await passar();
    await mandar({ tipo: "ativa" });
    apertar({ repeat: true });
    await passar();
    expect(envios(chamadas)).toEqual(["ativar"]);
    // Apertado de novo, já é do agente.
    apertar();
    await passar();
    expect(de("digitar")).toHaveLength(1);
  });

  test("setas ativam e chegam", async () => {
    const { de } = await montar();
    tecla("ArrowDown", { keyCode: 40 });
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([bytes("\x1b[B")]);
  });

  test("a primeira tecla ativa, com o tamanho do bloco, e chega uma vez só, depois", async () => {
    const { chamadas, de, mandar } = await montar();
    tecla("a");
    await passar();
    expect(de("ativar")).toEqual([{ sessao: 2, cols: 100, rows: 30 }]);
    expect(envios(chamadas)).toEqual(["ativar", "digitar"]);
    expect(de("digitar")).toEqual([{ sessao: 2, bytes: [97] }]);
    await mandar("velho", { tipo: "ativa" }, "novo");
    // O crédito é de cada fluxo.
    expect(de("confirmar")).toEqual([{ sessao: 2, bytes: 4 }]);
    expect(screen.getByText("Em uso")).toBeTruthy();
    expect([xterm().cols, xterm().rows, linha(0)]).toEqual([100, 30, "novo"]);
  });

  test("teclas rápidas esperam a ativação, em ordem", async () => {
    let pronta!: () => void;
    const { de } = await montar({ ativar: () => new Promise<void>((ok) => { pronta = ok; }) });
    tecla("a");
    tecla("b");
    tecla("Enter");
    await passar();
    expect(de("ativar")).toHaveLength(1);
    expect(de("digitar")).toEqual([]);
    pronta();
    await passar();
    tecla("c");
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([[97], [98], [13], [99]]);
  });

  test("se falhar, a fila some e aparece o motivo", async () => {
    const ativar = vi.fn().mockRejectedValueOnce({ motivo: "falhou", mensagem: "O Herdr recusou o pedido: no" });
    const { de } = await montar({ ativar });
    tecla("a");
    tecla("b");
    await passar();
    expect(screen.getByRole("alert").textContent).toContain("O Herdr recusou o pedido: no");
    fireEvent.click(screen.getByRole("button", { name: /^Tentar de novo/ }));
    await passar(5000);
    expect(de("abrir_terminal")[2]).toMatchObject({ observar: true });
    expect(screen.getByText(VENDO)).toBeTruthy();
    expect(de("digitar")).toEqual([]);
    tecla("c");
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([[99]]);
  });

  test.each([[[1, 2]], [[1, 2, 3]]])("o clique que ativa não vai para o agente, nem os outros da sequência %j", async (detalhes) => {
    const { chamadas, de, mandar } = await montar();
    comLetras();
    await clicar(detalhes[0]);
    await mandar({ tipo: "ativa" }, MOUSE);
    expect(xterm().modes.mouseTrackingMode).toBe("any");
    await clicar(...detalhes.slice(1));
    expect(envios(chamadas)).toEqual(["ativar", "focar"]);
    expect(document.activeElement).toBe(campo());
    // O próximo clique já é do agente, inteiro.
    await clicar(1);
    expect(de("digitar").map((d) => String.fromCharCode(...(d.bytes as number[])))).toEqual(["\x1b[<0;3;4M", "\x1b[<32;3;4M", "\x1b[<0;3;4m"]);
  });

  test("a sequência que começou fora do bloco e ativa no segundo clique também não vai", async () => {
    const { chamadas, mandar } = await montar();
    comLetras();
    await clicar(2);
    await mandar({ tipo: "ativa" }, MOUSE);
    await clicar(3);
    expect(envios(chamadas)).toEqual(["ativar", "focar"]);
    await clicar(1);
    expect(envios(chamadas).slice(2)).toEqual(["digitar", "digitar", "digitar"]);
  });

  test("ativada por uma tecla no meio do clique, o resto dele também não vai", async () => {
    const { chamadas, mandar } = await montar();
    comLetras();
    fireEvent.mouseDown(area(), { detail: 1, buttons: 1 });
    tecla("a");
    await passar();
    await mandar({ tipo: "ativa" }, MOUSE);
    fireEvent.mouseUp(area(), { detail: 1 });
    fireEvent.click(area(), { detail: 1 });
    await clicar(2, 3);
    expect(envios(chamadas)).toEqual(["ativar", "digitar", "focar"]);
  });

  test("sem o programa pedir o mouse, o duplo e o triplo ainda selecionam", async () => {
    const { chamadas, mandar } = await montar();
    const chegou = vi.fn((e: MouseEvent) => e.detail);
    xterm().element!.addEventListener("mousedown", chegou);
    await clicar(1);
    await mandar({ tipo: "ativa" }, "oi tudo bem");
    await clicar(2, 3);
    expect(chegou.mock.results.map((r) => r.value)).toEqual([1, 2, 3]);
    expect(envios(chamadas)).toEqual(["ativar", "focar"]);
  });

  test("Alt+F4 e F5 não ativam", async () => {
    const { chamadas } = await montar();
    // Seguiu: quem fecha a janela é o Windows.
    expect(tecla("F4", { altKey: true })).toBe(true);
    // Recarregar a janela fecharia os outros blocos.
    expect(tecla("F5")).toBe(false);
    await passar();
    expect(envios(chamadas)).toEqual([]);
    expect(screen.getByText(VENDO)).toBeTruthy();
  });
});

describe("em uso", () => {
  test("a resposta automática vai marcada, e nunca como digitação", async () => {
    const { chamadas, de, mandar, ativarTudo } = await montar();
    await ativarTudo();
    await mandar("\x1b[6n");
    expect(de("responder_automatico")).toEqual([{ sessao: 2, bytes: bytes("\x1b[1;1R") }]);
    expect(envios(chamadas)).toEqual(["responder_automatico"]);
  });

  test("o foco vai por focar, sem texto", async () => {
    const { chamadas, de, ativarTudo } = await montar();
    await ativarTudo("\x1b[?1004h\x1b[?1004;2004h");
    expect(xterm().modes.bracketedPasteMode).toBe(true);
    campo().focus();
    campo().blur();
    await passar();
    expect(de("focar").map((d) => d.ganhou)).toEqual([true, false]);
    expect(envios(chamadas)).toEqual(["focar", "focar"]);
  });

  test("Ctrl+C sem seleção vai para o agente; Ctrl+F6 e colar, não", async () => {
    const { de, ativarTudo } = await montar();
    await ativarTudo("oi");
    tecla("c", { ctrlKey: true });
    tecla("v", { ctrlKey: true });
    tecla("Insert", { shiftKey: true });
    tecla("F6", { ctrlKey: true });
    xterm().select(0, 0, 2);
    tecla("c", { ctrlKey: true });
    tecla("Tab");
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([[3], [9]]);
  });

  test("Esc e Enter vão para o agente, e Shift+Enter é uma quebra de linha", async () => {
    const { de, ativarTudo } = await montar();
    await ativarTudo();
    tecla("Escape");
    tecla("Enter");
    tecla("Enter", { shiftKey: true });
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([[27], [13], [27, 13]]);
  });

  test("Alt+F4 é do Windows, e F5 é do programa, sem recarregar a janela", async () => {
    const { de, ativarTudo } = await montar();
    await ativarTudo();
    expect(tecla("F4", { altKey: true })).toBe(true);
    expect(tecla("F5")).toBe(false);
    tecla("F4");
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([bytes("\x1b[15~"), bytes("\x1bOS")]);
  });

  test("cola com quebra de linha, entre marcas quando o programa pede", async () => {
    const { de, mandar, ativarTudo } = await montar();
    await ativarTudo();
    colar("um\r\ndois\ntrês");
    await mandar("\x1b[?2004h");
    colar("um\ndois");
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([bytes("um\rdois\rtrês"), bytes("\x1b[200~um\rdois\x1b[201~")]);
  });

  test("colar só vendo ativa e entrega depois", async () => {
    const { chamadas, de } = await montar();
    tecla("v", { ctrlKey: true });
    colar("Padaria Ção");
    await passar();
    expect(envios(chamadas)).toEqual(["ativar", "digitar"]);
    expect(de("digitar")[0].bytes).toEqual(bytes("Padaria Ção"));
  });

  test("o tamanho espera 100 ms, e um bloco escondido não manda", async () => {
    const { de, ativarTudo } = await montar();
    await ativarTudo();
    const mudar = (cols: number) => {
      medida.cols = cols;
      observados.forEach((mudou) => mudou());
    };
    mudar(90);
    await passar(60);
    mudar(70);
    await passar(60);
    expect(de("redimensionar")).toEqual([]);
    await passar(60);
    expect(de("redimensionar")).toEqual([{ sessao: 2, cols: 70, rows: 30 }]);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(0);
    mudar(2);
    await passar(200);
    expect(de("redimensionar")).toHaveLength(1);
  });
});

describe("o tamanho do texto", () => {
  const px = () => xterm().options.fontSize;

  test("em uso, vale na hora, e o agente recebe as colunas e linhas novas uma vez", async () => {
    const { de, ativarTudo } = await montar();
    await ativarTudo();
    expect(px()).toBe(15);
    Object.assign(medida, { cols: 125, rows: 37 });
    act(() => mudar({ terminal: "12" }));
    await passar(1000);
    expect([px(), xterm().cols, xterm().rows]).toEqual([12, 125, 37]);
    expect(de("redimensionar")).toEqual([{ sessao: 2, cols: 125, rows: 37 }]);
    // Outro ajuste não o manda de novo.
    act(() => mudar({ cantos: "retos" }));
    await passar(1000);
    expect(de("redimensionar")).toHaveLength(1);
  });

  test("só vendo, o texto muda e nada é enviado", async () => {
    const { chamadas } = await montar();
    Object.assign(medida, { cols: 80, rows: 20 });
    act(() => mudar({ terminal: "18" }));
    await passar(1000);
    expect([px(), xterm().cols, xterm().rows, envios(chamadas)]).toEqual([18, 80, 24, []]);
  });

  test("atrás de outra aba, o texto muda na hora, e o tamanho novo só vai quando ele volta à vista", async () => {
    const { de, ativarTudo } = await montar();
    await ativarTudo();
    const largura = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(0);
    Object.assign(medida, { cols: 2, rows: 1 });
    act(() => mudar({ terminal: "12" }));
    await passar(1000);
    expect([px(), xterm().cols, de("redimensionar")]).toEqual([12, 100, []]);
    largura.mockReturnValue(800);
    Object.assign(medida, { cols: 125, rows: 37 });
    observados.forEach((mudou) => mudou());
    await passar(1000);
    expect(de("redimensionar")).toEqual([{ sessao: 2, cols: 125, rows: 37 }]);
  });

  test("um terminal aberto depois já começa nele", async () => {
    await montar({ aparencia: { terminal: "11" } });
    expect(px()).toBe(11);
  });
});

describe("o Windows redesenha a tela ao mudar o tamanho", () => {
  /** A tela do Windows: só o que cabe nela, sem histórico. Reproduz os bytes gravados do ConPTY de verdade. */
  function windows(cols: number, rows: number, abaixo: string[] = []) {
    let fileiras: { texto: string; segue: boolean }[] = [];
    const quebrar = (textos: string[]) => textos.flatMap((t) =>
      (t.match(new RegExp(`.{1,${cols}}`, "g")) ?? [""]).map((texto, i, todas) => ({ texto, segue: i < todas.length - 1 })));
    const cortar = () => { fileiras = fileiras.slice(-rows); };
    const cursor = () => `\x1b[${fileiras.length - abaixo.length};1H\x1b[?25h`;
    return {
      escrever(textos: string[]) {
        fileiras = quebrar([...textos, "", ...abaixo]);
        cortar();
        return [...textos, "", ...abaixo].join("\r\n") + cursor();
      },
      mudar(c: number, r: number) {
        const inteiras: string[] = [];
        let emenda = false;
        for (const { texto, segue } of fileiras) {
          if (emenda) inteiras[inteiras.length - 1] += texto;
          else inteiras.push(texto);
          emenda = segue;
        }
        [cols, rows] = [c, r];
        fileiras = quebrar(inteiras);
        cortar();
        const tela = [...fileiras, ...Array(rows - fileiras.length).fill({ texto: "", segue: false })];
        return "\x1b[?25l\x1b[H" + tela.map(({ texto, segue }, i) => texto + (segue ? "" : "\x1b[K" + (i < rows - 1 ? "\r\n" : ""))).join("") + cursor();
      },
    };
  }
  /** Do começo do histórico ao fim da tela, com as linhas quebradas emendadas. */
  const tudo = () => {
    const { active } = xterm().buffer, linhas: string[] = [];
    for (let y = 0; y < active.length; y++) {
      const texto = active.getLine(y)!.translateToString(true);
      if (active.getLine(y)!.isWrapped) linhas[linhas.length - 1] += texto;
      else linhas.push(texto);
    }
    while (linhas[linhas.length - 1] === "") linhas.pop();
    return linhas;
  };
  const curtas = (n: number) => Array.from({ length: n }, (_, i) => `linha ${i}`);
  /** Cada uma toma duas fileiras em menos de 90 colunas, e nenhuma fica cortada no alto da tela. */
  const longas = (n: number) => curtas(n).map((l) => `${l} `.padEnd(90, "x"));
  const RODAPE = ["entrada", "rodape 1", "rodape 2"];

  type Caso = [nome: string, linhas: string[], abaixo: string[], tamanhos: [number, number][]];
  const casos: Caso[] = [
    ["cresce", curtas(200), [], [[100, 42]]],
    ["diminui e cresce", curtas(200), [], [[100, 20], [100, 42], [100, 55]]],
    ["muda a largura e cresce", curtas(200), [], [[70, 31], [70, 42], [100, 42], [100, 50]]],
    ["muda a largura das linhas longas e cresce", longas(200), [], [[70, 31], [70, 43], [100, 43], [100, 50]]],
    ["muda as duas de uma vez, com linhas longas", longas(200), [], [[60, 45], [110, 25], [80, 49]]],
    ["pouco cheio, cresce", curtas(8), [], [[100, 42]]],
    ["pouco cheio, diminui e cresce", curtas(20), [], [[100, 12], [100, 42], [70, 50]]],
    ["com texto abaixo do cursor, diminui e cresce", curtas(200), RODAPE, [[100, 20], [100, 42]]],
  ];

  test.each(casos)("em uso, %s: cada linha uma vez, na ordem", async (_, linhas, abaixo, tamanhos) => {
    medida.rows = 31;
    const { mandar, ativarTudo } = await montar();
    const conpty = windows(100, 31, abaixo);
    await ativarTudo(conpty.escrever(linhas));
    for (const [cols, rows] of tamanhos) {
      Object.assign(medida, { cols, rows });
      observados.forEach((mudou) => mudou());
      await passar(200);
      expect([xterm().cols, xterm().rows]).toEqual([cols, rows]);
      await mandar(conpty.mudar(cols, rows));
      expect(tudo()).toEqual([...linhas, ...(abaixo.length ? ["", ...abaixo] : [])]);
    }
  });

  /** Do motor do Dux: só ele manda, a quem só vê, os bytes do Windows como vieram. */
  const doMotor = () => {
    const t = front({ address: "d2" });
    return montar({ lista: [cto, t], alvo: alvoDe(t) });
  };

  test.each(casos)("só vendo no motor do Dux, %s: cada linha uma vez, na ordem", async (_, linhas, abaixo, tamanhos) => {
    const { mandar } = await doMotor();
    const conpty = windows(100, 31, abaixo);
    await mandar({ tipo: "tamanho", cols: 100, rows: 31 }, conpty.escrever(linhas));
    for (const [cols, rows] of tamanhos) {
      await mandar({ tipo: "tamanho", cols, rows }, conpty.mudar(cols, rows));
      expect(tudo()).toEqual([...linhas, ...(abaixo.length ? ["", ...abaixo] : [])]);
    }
  });

  /** A quem só vê, o Herdr manda a tela dele, que ao crescer desce com linhas do histórico. */
  const doHerdr = (linhas: string[], rows: number) => "\x1b[!p\x1b[H\x1b[2J" + [...linhas, ""].slice(-rows).join("\r\n");

  test("ver, usar e voltar a ver no Herdr: cada modo segue o desenho que recebe", async () => {
    const { mandar, ativarTudo } = await montar();
    const linhas = curtas(200);
    const verCrescer = async () => {
      await mandar({ tipo: "tamanho", cols: 100, rows: 30 }, linhas.join("\r\n") + "\r\n");
      for (const rows of [20, 45]) {
        await mandar({ tipo: "tamanho", cols: 100, rows }, doHerdr(linhas, rows));
        expect(tudo()).toEqual(linhas);
      }
    };
    await verCrescer();
    const conpty = windows(100, 30);
    // Um tamanho da observação ainda na fila quando ela acaba.
    await mandar({ tipo: "tamanho", cols: 100, rows: 25 });
    await ativarTudo(conpty.escrever(linhas));
    for (const rows of [20, 45]) {
      medida.rows = rows;
      observados.forEach((mudou) => mudou());
      await passar(200);
      await mandar(conpty.mudar(100, rows));
      expect(tudo()).toEqual(linhas);
    }
    await mandar({ tipo: "fim", motivo: "caiu", mensagem: "caiu" });
    await passar(1_500);
    await verCrescer();
  });

  test("quem rolou para cima continua onde estava", async () => {
    const { mandar, ativarTudo } = await montar();
    const conpty = windows(100, 30);
    await ativarTudo(conpty.escrever(curtas(200)));
    // O jsdom não mede as letras, e a rolagem pela barra não anda.
    (xterm() as unknown as { _core: { _bufferService: { scrollLines(n: number): void } } })._core._bufferService.scrollLines(50 - xterm().buffer.active.viewportY);
    medida.rows = 42;
    observados.forEach((mudou) => mudou());
    await passar(200);
    await mandar(conpty.mudar(100, 42));
    expect(linha(xterm().buffer.active.viewportY)).toBe("linha 50");
  });

  test("ao diminuir, o campo de texto vai com o cursor, e a barra, com a vista", async () => {
    // No relógio do teste: o do jsdom já pode estar andando no de verdade.
    vi.stubGlobal("requestAnimationFrame", (quadro: () => void) => setTimeout(quadro, 16));
    const { mandar, ativarTudo } = await montar();
    // O jsdom não mede as letras: 20 px de altura.
    const { _renderService } = (xterm() as unknown as { _core: { _renderService: object } })._core;
    vi.spyOn(_renderService as { dimensions: object }, "dimensions", "get").mockImplementation(() => ({
      css: { cell: { width: 10, height: 20 }, canvas: { width: xterm().cols * 10, height: xterm().rows * 20 } }, device: { cell: {}, char: {}, canvas: {} },
    }));
    const conpty = windows(100, 30);
    await ativarTudo(conpty.escrever(longas(200)));
    await passar(100);
    // Quem já rolou uma vez e voltou ao fim.
    xterm().scrollLines(-3);
    xterm().scrollLines(3);
    Object.assign(medida, { cols: 60, rows: 20 });
    observados.forEach((mudou) => mudou());
    await passar(200);
    await mandar(conpty.mudar(60, 20));
    await passar(100);
    const { active } = xterm().buffer;
    expect(campo().style.top).toBe(`${active.cursorY * 20}px`);
    expect(active.viewportY).toBe(active.baseY);
    xterm().scrollLines(-3);
    expect(active.viewportY).toBe(active.baseY - 3);
  });

  test("com o histórico cheio, crescer não perde nada do que ainda estava nele", async () => {
    const { mandar, ativarTudo } = await montar();
    const conpty = windows(100, 30), linhas = curtas(6_000);
    await ativarTudo(conpty.escrever(linhas));
    for (const [cols, rows] of [[100, 20], [70, 42]]) {
      Object.assign(medida, { cols, rows });
      observados.forEach((mudou) => mudou());
      await passar(200);
      await mandar(conpty.mudar(cols, rows));
    }
    const restou = tudo();
    expect(restou.length).toBeGreaterThan(5_000);
    expect(restou).toEqual(linhas.slice(-restou.length));
  });
});

describe("outra janela muda o tamanho", () => {
  /** Em uso, com a lista já no tamanho que este bloco mandou. */
  async function emUso(paint?: string) {
    const tudo = await montar();
    await tudo.ativarTudo(paint);
    const lista = (cols: number, rows: number) => tudo.emitir("terminais", [cto, front({ cols, rows })]);
    await lista(100, 30);
    await passar(1000);
    tudo.chamadas.length = 0;
    return { ...tudo, lista };
  }
  const tamanho = () => [xterm().cols, xterm().rows];

  test("a tela segue sem mandar nada, e a próxima tecla volta ao tamanho do bloco", async () => {
    const { chamadas, de, lista } = await emUso();
    await lista(60, 20);
    // Já: o programa redesenha logo, e no tamanho velho o desenho ficaria torto.
    await passar(5);
    expect(tamanho()).toEqual([60, 20]);
    // Nem se o bloco muda de medida: ninguém pediu o tamanho de volta.
    medida.cols = 90;
    observados.forEach((mudou) => mudou());
    await passar(1000);
    expect(tamanho()).toEqual([60, 20]);
    expect(envios(chamadas)).toEqual([]);
    tecla("a");
    tecla("b");
    await passar();
    expect(tamanho()).toEqual([90, 30]);
    expect(envios(chamadas)).toEqual(["redimensionar", "digitar", "digitar"]);
    expect(de("redimensionar")).toEqual([{ sessao: 2, cols: 90, rows: 30 }]);
  });

  test("se a outra janela larga o tamanho e o bloco mudou no meio, a próxima tecla acerta", async () => {
    const { chamadas, lista } = await emUso();
    await lista(60, 20);
    await passar(1000);
    medida.cols = 90;
    observados.forEach((mudou) => mudou());
    await passar(1000);
    await lista(100, 30);
    await passar(1000);
    expect(envios(chamadas)).toEqual([]);
    tecla("a");
    await passar();
    expect(tamanho()).toEqual([90, 30]);
    expect(envios(chamadas)).toEqual(["redimensionar", "digitar"]);
  });

  test.each([[[1, 2]], [[1, 2, 3]]])("nada da sequência %j que toma o tamanho de volta vai para o agente", async (detalhes) => {
    const { chamadas, lista } = await emUso(MOUSE);
    comLetras();
    await lista(60, 20);
    await passar(1000);
    await clicar(...detalhes);
    expect(tamanho()).toEqual([100, 30]);
    expect(envios(chamadas)).toEqual(["redimensionar", "focar"]);
    await clicar(1);
    expect(envios(chamadas).slice(2)).toEqual(["digitar", "digitar", "digitar"]);
  });

  test("o botão que já estava apertado solta sem relato, dentro ou fora do bloco", async () => {
    const { chamadas, lista } = await emUso(MOUSE);
    comLetras();
    for (const onde of [area(), document.body]) {
      await lista(100, 30);
      await passar(1000);
      fireEvent.mouseDown(area(), { detail: 1, buttons: 1 });
      await lista(60, 20);
      await passar(1000);
      chamadas.length = 0;
      fireEvent.mouseMove(onde, { buttons: 1 });
      fireEvent.mouseUp(onde);
      // Nem o de um clique em outro bloco, depois.
      fireEvent.mouseUp(document.body);
      await passar();
      expect(envios(chamadas)).toEqual([]);
      expect(tamanho()).toEqual([60, 20]);
    }
  });

  test("a seleção fica: sem ela, o Ctrl+C seguinte interromperia o agente", async () => {
    const { chamadas, lista } = await emUso(`oi tudo bem${MOUSE}`);
    xterm().select(0, 0, 2);
    // Nem quando é o próprio bloco que muda de medida.
    medida.rows = 25;
    observados.forEach((mudou) => mudou());
    await passar(1000);
    expect(envios(chamadas)).toEqual(["redimensionar"]);
    chamadas.length = 0;
    expect(xterm().getSelection()).toBe("oi");
    await lista(60, 20);
    await passar(1000);
    expect(tamanho()).toEqual([60, 20]);
    expect(xterm().getSelection()).toBe("oi");
    tecla("c", { ctrlKey: true });
    await passar();
    expect(envios(chamadas)).toEqual([]);
  });

  test("voltar para a janela do Dux não retoma o tamanho; a tecla seguinte retoma", async () => {
    const { chamadas, lista } = await emUso();
    await lista(60, 20);
    await passar(1000);
    // Ao voltar, o navegador devolve o foco ao campo. Contar isso ao core já tomaria o tamanho.
    campo().focus();
    await passar();
    campo().blur();
    campo().focus();
    await passar();
    expect(envios(chamadas)).toEqual([]);
    expect(tamanho()).toEqual([60, 20]);
    tecla("a");
    await passar();
    expect(envios(chamadas)).toEqual(["redimensionar", "focar", "digitar"]);
    expect(tamanho()).toEqual([100, 30]);
  });

  describe("com a janela do Dux em segundo plano", () => {
    const mudarBloco = async (cols: number) => {
      medida.cols = cols;
      observados.forEach((mudou) => mudou());
      await passar(1000);
    };

    test("outra janela toma o tamanho e devolve: o foco só volta com a pessoa", async () => {
      const { chamadas, de, lista } = await emUso();
      campo().focus();
      await janela(false);
      await lista(60, 20);
      await passar(1000);
      await lista(100, 30);
      await passar(1000);
      expect(de("focar").map((d) => d.ganhou)).toEqual([true, false]);
      await janela(true);
      tecla("a");
      await passar();
      expect(de("focar").map((d) => d.ganhou)).toEqual([true, false, true]);
      expect(envios(chamadas).slice(3)).toEqual(["digitar"]);
    });

    test("quem sai logo depois de ativar não volta a ter o foco quando a lista chega", async () => {
      const { de, emitir, mandar } = await montar();
      campo().focus();
      tecla("x");
      await passar();
      await mandar({ tipo: "ativa" });
      await janela(false);
      await emitir("terminais", [cto, front({ cols: 100, rows: 30 })]);
      await passar(1000);
      expect(de("focar").map((d) => d.ganhou)).toEqual([true, false]);
      await janela(true);
      expect(de("focar").map((d) => d.ganhou)).toEqual([true, false, true]);
    });

    test("quem sai enquanto a sessão ativa não ganha o foco nem muda o tamanho", async () => {
      let pronta!: () => void;
      const { chamadas } = await montar({ ativar: () => new Promise<void>((ok) => { pronta = ok; }) });
      campo().focus();
      tecla("x");
      await passar();
      await janela(false);
      medida.cols = 90;
      pronta();
      await passar(1000);
      expect(envios(chamadas)).toEqual(["ativar", "digitar"]);
    });

    test("o bloco muda de medida: nada sai, e a próxima tecla acerta", async () => {
      const { chamadas, de, lista } = await emUso();
      campo().focus();
      await janela(false);
      chamadas.length = 0;
      await mudarBloco(90);
      await lista(100, 30);
      await janela(true);
      expect(envios(chamadas)).toEqual([]);
      expect(tamanho()).toEqual([100, 30]);
      tecla("a");
      await passar();
      expect(envios(chamadas)).toEqual(["redimensionar", "focar", "digitar"]);
      expect(de("redimensionar")).toEqual([{ sessao: 2, cols: 90, rows: 30 }]);
    });

    test("se o bloco volta à medida de antes, a volta da pessoa é como sempre", async () => {
      const { chamadas } = await emUso();
      campo().focus();
      await janela(false);
      chamadas.length = 0;
      await mudarBloco(90);
      await mudarBloco(100);
      await janela(true);
      expect(envios(chamadas)).toEqual(["focar"]);
    });
  });

  test("o mouse não manda nada na tela do outro tamanho: o clique só volta ao do bloco", async () => {
    const { chamadas, lista } = await emUso(MOUSE);
    const chegou = vi.fn();
    for (const evento of ["mousedown", "mousemove"]) xterm().element!.addEventListener(evento, chegou);
    await lista(60, 20);
    await passar(1000);
    fireEvent.mouseMove(area());
    await passar();
    expect(envios(chamadas)).toEqual([]);
    fireEvent.mouseDown(area(), { detail: 1 });
    await passar();
    expect(chegou).not.toHaveBeenCalled();
    expect(envios(chamadas)).toEqual(["redimensionar", "focar"]);
    fireEvent.mouseMove(area());
    expect(chegou).toHaveBeenCalledTimes(1);
  });

  test("se a sessão acaba nesse tamanho, o mouse volta a ser da tela", async () => {
    const { lista, mandar } = await emUso();
    await lista(60, 20);
    await passar(1000);
    await mandar({ tipo: "fim", motivo: "atrasou", mensagem: "A tela ficou para trás. Reabrindo…" });
    await passar(1500);
    const chegou = vi.fn();
    xterm().element!.addEventListener("mousedown", chegou);
    fireEvent.mouseDown(area(), { detail: 1 });
    expect(chegou).toHaveBeenCalled();
  });

  test("o eco atrasado do próprio tamanho não conta", async () => {
    const { chamadas, lista } = await emUso();
    const mudar = async (cols: number) => {
      medida.cols = cols;
      observados.forEach((mudou) => mudou());
      await passar(150);
    };
    await mudar(90);
    await mudar(70);
    await lista(100, 30);
    // A lista chega ao primeiro tamanho só depois de o segundo sair.
    await lista(90, 30);
    await passar(100);
    expect(tamanho()).toEqual([70, 30]);
    await lista(70, 30);
    await passar(1000);
    expect(tamanho()).toEqual([70, 30]);
    expect(envios(chamadas)).toEqual(["redimensionar", "redimensionar"]);
  });
});

describe("o fim", () => {
  const fim = (motivo: string, mensagem: string) => ({ tipo: "fim", motivo, mensagem });

  test("o agente terminou: diz e não reabre", async () => {
    const { de, mandar } = await montar();
    const antes = de("abrir_terminal").length;
    await mandar("tchau", fim("terminou", "O agente terminou."));
    await passar(10_000);
    expect(screen.getByText("O agente terminou.")).toBeTruthy();
    expect(linha(0)).toBe("tchau");
    expect(de("abrir_terminal")).toHaveLength(antes);
  });

  test("a conexão cai em uso: volta só vendo, e nada é enviado sozinho", async () => {
    const { chamadas, de, mandar, emitir, ativarTudo } = await montar();
    await ativarTudo("\x1b[?1000h");
    campo().focus();
    await passar();
    chamadas.length = 0;
    await emitir("conexao", { ok: false, erro: "caiu" });
    await mandar(fim("caiu", "Reconectando…"));
    // Senão, mover o mouse sobre a sessão nova já a ativaria.
    expect(xterm().modes.mouseTrackingMode).toBe("none");
    tecla("a");
    await passar(10_000);
    expect(screen.getByText("Reconectando…")).toBeTruthy();
    expect(chamadas).toEqual([]);
    await emitir("conexao", conectado);
    await passar(1500);
    expect(de("abrir_terminal")).toMatchObject([{ observar: true }]);
    await mandar("de volta");
    expect(screen.getByText(CAIU)).toBeTruthy();
    expect(envios(chamadas)).toEqual([]);
  });

  test.each(["perdido", "caiu", "atrasou"])("%s no meio de uma frase: depois da queda nada chega, nem com o Enter do fim", async (motivo) => {
    const { chamadas, de, mandar, ativarTudo } = await montar();
    await ativarTudo();
    tecla("a");
    await passar();
    await mandar(fim(motivo, "Reconectando…"));
    tecla("b");
    await passar(1500);
    expect(screen.getByText(CAIU)).toBeTruthy();
    for (const key of ["c", "Escape", "Tab"]) tecla(key);
    espaco();
    tecla("Enter", { shiftKey: true });
    colar("resto da frase");
    await passar();
    expect(envios(chamadas)).toEqual(["digitar"]);
    tecla("Enter");
    await passar();
    expect(envios(chamadas)).toEqual(["digitar", "ativar"]);
    expect(de("digitar").map((d) => d.bytes)).toEqual([[97]]);
    // Retomada, volta a valer como antes.
    tecla("d");
    await passar();
    expect(de("digitar").map((d) => d.bytes)).toEqual([[97], [100]]);
  });

  test("a queda enquanto ativa também pede a retomada, e uma segunda queda não a esquece", async () => {
    const ativar = vi.fn().mockRejectedValueOnce({ motivo: "caiu", mensagem: "Reconectando…" });
    const { de, mandar } = await montar({ ativar });
    tecla("a");
    await passar(1500);
    expect(screen.getByText(CAIU)).toBeTruthy();
    await mandar(fim("caiu", "Reconectando…"));
    await passar(5000);
    expect(screen.getByText(CAIU)).toBeTruthy();
    tecla("b");
    await passar();
    expect(ativar).toHaveBeenCalledTimes(1);
    await clicar(1);
    expect(ativar).toHaveBeenCalledTimes(2);
    expect(de("digitar")).toEqual([]);
  });

  test("tenta de novo em 1, 2, 5 e 10 s, e recomeça de 1 s depois de abrir", async () => {
    let falha = false;
    const { de, mandar } = await montar({ abrir: () => { if (falha) throw { motivo: "caiu", mensagem: "Reconectando…" }; } });
    const aberturas = () => de("abrir_terminal").length;
    const antes = aberturas();
    falha = true;
    await mandar(fim("caiu", "Reconectando…"));
    let vezes = 0;
    for (const s of [1, 2, 5, 10, 10]) {
      await passar(s * 1000 - 100);
      expect(aberturas()).toBe(antes + vezes);
      if (vezes === 4) falha = false;
      await passar(100);
      expect(aberturas()).toBe(antes + ++vezes);
    }
    await mandar(fim("caiu", "Reconectando…"));
    await passar(1000);
    expect(aberturas()).toBe(antes + 6);
  });

  test("perdido: espera a lista dizer que voltou", async () => {
    const { de, mandar, emitir } = await montar();
    const antes = de("abrir_terminal").length;
    await emitir("terminais", [cto, front({ lost: true })]);
    await mandar(fim("perdido", "O terminal deste agente caiu."));
    await passar(10_000);
    expect(de("abrir_terminal")).toHaveLength(antes);
    await emitir("terminais", [cto, front()]);
    await passar(1500);
    expect(de("abrir_terminal")).toHaveLength(antes + 1);
  });

  test("a tela ficou para trás: reabre só vendo", async () => {
    const { de, mandar } = await montar();
    const antes = de("abrir_terminal").length;
    await mandar(fim("atrasou", "A tela ficou para trás. Reabrindo…"), "tarde", fim("terminou", "O agente terminou."));
    expect(screen.getByText("A tela ficou para trás. Reabrindo…")).toBeTruthy();
    expect(linha(0)).toBe("");
    await passar(1500);
    expect(de("abrir_terminal")).toHaveLength(antes + 1);
    expect(screen.getByText(VENDO)).toBeTruthy();
  });
});

describe("quem é", () => {
  test("abrir pelo Dux leva o foco para a aba, nunca para o campo de digitação", async () => {
    const { chamadas } = nucleoFalso({ estado_atual: { ...tudoLido, terminais: [cto, front({ status: "blocked", status_msg: "answer: Pode?" })] }, abrir_terminal: 1 });
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={null} aoMudar={() => {}} /></DuxProvider></AparenciaProvider>);
    await passar();
    // A Central está na frente.
    fireEvent.click(screen.getByTitle("Times"));
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole("button", { name: /^Abrir terminal: Front/ }));
      await passar(1000);
      expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Terminal: Front, login" }));
      // Uma tecla solta aqui não chega ao agente.
      for (const key of ["a", "Enter", " "]) fireEvent.keyDown(document.activeElement!, { key });
      await passar(1000);
      act(() => (document.activeElement as HTMLElement).blur());
    }
    expect(abertos.length).toBeGreaterThan(0);
    expect(envios(chamadas)).toEqual([]);
  });

  test.each([
    ["outro agente no endereço", [cto, front({ created_ms: 8 })]],
    ["outro nome", [cto, front({ name: "ajudante" })]],
    ["não está na lista", [cto]],
  ])("%s: não abre", async (_, lista) => {
    const { chamadas } = await montar({ lista });
    expect(screen.getByText("Este agente não existe mais. Feche este bloco.")).toBeTruthy();
    expect(chamadas.map(([c]) => c)).not.toContain("abrir_terminal");
  });

  test("um arranjo salvo sem a identidade também não abre", async () => {
    const { chamadas } = await montar({ alvo: { terminal: "t2" } as never });
    expect(screen.getByText("Este agente não existe mais. Feche este bloco.")).toBeTruthy();
    expect(chamadas.map(([c]) => c)).not.toContain("abrir_terminal");
  });

  test("o endereço passa a ser de outro com o bloco em uso: a sessão fecha", async () => {
    const { de, emitir, ativarTudo } = await montar();
    await ativarTudo();
    await emitir("terminais", [cto, front({ created_ms: 8 })]);
    await passar();
    expect(de("fechar_terminal")).toEqual([{ sessao: 2 }]);
    expect(screen.getByText("Este agente não existe mais. Feche este bloco.")).toBeTruthy();
  });
});

describe("nada fica para trás", () => {
  test("cada sessão aberta é fechada, mesmo se o bloco fecha enquanto ela abre", async () => {
    const prontas: ((id: number) => void)[] = [];
    const { de, unmount } = await montar({ abrir: () => new Promise<number>((ok) => prontas.push(ok)) });
    unmount();
    // O StrictMode monta duas vezes.
    expect(prontas).toHaveLength(2);
    prontas.forEach((ok, i) => ok(i + 1));
    await passar();
    expect(de("fechar_terminal")).toEqual([{ sessao: 1 }, { sessao: 2 }]);
    expect(observados.size).toBe(0);
  });

  test("aberto, só uma sessão fica de pé; fechado, nenhuma", async () => {
    const { de, unmount } = await montar();
    expect(de("fechar_terminal")).toEqual([{ sessao: 1 }]);
    unmount();
    await passar();
    expect(de("fechar_terminal")).toEqual([{ sessao: 1 }, { sessao: 2 }]);
  });
});

describe("a saída não é de confiança", () => {
  test("links: só http(s), só com Ctrl, pelo sistema", async () => {
    const { de } = await montar();
    const abrir = vi.spyOn(window, "open");
    const { activate } = xterm().options.linkHandler!;
    const clique = (uri: string, ctrlKey: boolean) => activate(new MouseEvent("click", { ctrlKey }), uri, undefined as never);
    clique("https://exemplo.com/", false);
    for (const uri of ["file:///C:/x.exe", "javascript:alert(1)", "ms-settings:", "não é link"]) clique(uri, true);
    expect(de("plugin:opener|open_url")).toEqual([]);
    clique("https://exemplo.com/", true);
    expect(de("plugin:opener|open_url")).toMatchObject([{ url: "https://exemplo.com/" }]);
    expect(abrir).not.toHaveBeenCalled();
  });

  test("um link que não abre diz o que fazer, com o endereço para copiar", async () => {
    const { respostas } = await montar();
    respostas["plugin:opener|open_url"] = () => { throw "sem navegador"; };
    xterm().options.linkHandler!.activate(new MouseEvent("click", { ctrlKey: true }), "https://exemplo.com/", undefined as never);
    await passar();
    expect(screen.getByRole("alert").textContent).toContain("Copie o endereço e abra no navegador.");
    expect(screen.getByText("https://exemplo.com/")).toBeTruthy();
  });

  test("não escreve na área de transferência", async () => {
    const writeText = vi.fn();
    vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
    const { chamadas, mandar, ativarTudo } = await montar();
    await ativarTudo();
    await mandar(`\x1b]52;c;${btoa("mal")}\x07ok`);
    expect(linha(0)).toBe("ok");
    expect(writeText).not.toHaveBeenCalled();
    expect(envios(chamadas)).toEqual([]);
  });
});

describe("um agente do motor do Dux", () => {
  const MOTOR = { ligado: true, erro: null, lido: true, herdr_lido: true }, CAIDA = { ok: false, erro: "caiu" };
  const lider = (t: Partial<Terminal> = {}) => terminal({ address: "d1", name: "cto-horta", template: "cto", status: "working", agente: null, solto: true, created_ms: 7, ...t });
  const papel = (address: string, t: Partial<Terminal> = {}) => terminal({ address, name: `login-${address}-claude`, parent: "d1", solto: true, created_ms: 8, ...t });
  const noMotor = (t: Partial<Terminal> = {}, outros: Terminal[] = [], estado = {}) => montar({ lista: [lider(t), ...outros], alvo: alvoDe(lider(t)), estado: { motor: MOTOR, ...estado } });
  const tela = () => document.querySelector(".bloco")!.textContent!;
  const botao = (nome: RegExp) => screen.getByRole("button", { name: nome });
  const encerrar = () => botao(/^Encerrar/);
  const apertar = async (el: HTMLElement, detail = 0) => { el.focus(); fireEvent.click(el, { detail }); await passar(); };
  const PERGUNTA = "Encerrar este agente? O que ele está fazendo para agora.";

  test("o cabeçalho diz de que motor ele é, e se fecha junto com o Dux", async () => {
    const { emitir } = await noMotor();
    expect(tela()).toContain("Motor do Dux");
    expect(tela()).not.toContain("fecha junto");
    await emitir("terminais", [lider({ solto: false })]);
    expect(tela()).toContain("Este agente fecha junto com o Dux.");
    await emitir("terminais", [lider({ solto: false, state: "finished" })]);
    expect(tela()).not.toContain("fecha junto");
  });

  test("um do Herdr não tem nada disso", async () => {
    await montar();
    expect(tela()).not.toContain("Motor do Dux");
    expect(screen.queryByRole("button", { name: /Encerrar/ })).toBeNull();
  });

  test("a queda do Herdr não é a dele, e a do motor do Dux é", async () => {
    const { emitir } = await noMotor({}, [], { conexao: CAIDA });
    expect(tela()).toContain(VENDO);
    expect(tela()).not.toMatch(/Herdr|Reconectando/);
    await montar({ lista: [cto, lider()], alvo: alvoDe(cto), estado: { motor: { ...MOTOR, erro: "caiu" } } });
    expect(document.querySelectorAll(".bloco")[1].textContent).toContain(VENDO);
    await emitir("motor", { ...MOTOR, erro: "caiu" });
    expect(tela()).not.toContain("Herdr");
  });

  test("com o motor do Dux fora, ele espera a volta", async () => {
    await noMotor({}, [], { motor: { ...MOTOR, erro: "caiu" } });
    expect(tela()).toContain("Reconectando…");
    expect(encerrar().getAttribute("aria-disabled")).toBe("true");
    await apertar(encerrar());
    expect(screen.queryByRole("button", { name: /^Voltar/ })).toBeNull();
  });

  test("um que caiu diz que caiu, e um que ainda começa está abrindo", async () => {
    const { emitir } = await noMotor({ state: "lost" });
    expect(tela()).toContain("Este agente caiu. Pode ter sido o computador reiniciando.");
    expect(tela()).not.toContain("O agente terminou.");
    expect(screen.queryByRole("button", { name: /Encerrar/ })).toBeNull();
    await emitir("terminais", [lider({ state: "starting" })]);
    expect(tela()).toContain("Abrindo…");
  });

  test("enquanto a lista do motor dele não chega, ele está abrindo; depois, não existe mais", async () => {
    const { emitir } = await montar({ lista: [cto], alvo: alvoDe(lider()), estado: { motor: { ...MOTOR, lido: false } } });
    expect(tela()).toBe("Abrindo…");
    await emitir("motor", { ...MOTOR, lido: false, erro: "Não achei o motor do Dux. Instale o Dux de novo." });
    expect(tela()).toBe("Não achei o motor do Dux. Instale o Dux de novo.");
    await emitir("motor", MOTOR);
    expect(tela()).toBe("Este agente não existe mais. Feche este bloco.");
  });

  test("um bloco salvo dele não espera o Herdr para dizer que ele não existe mais", async () => {
    await montar({ lista: null, alvo: alvoDe(lider()), estado: { conexao: CAIDA, motor: { ...MOTOR, ligado: false, herdr_lido: false } } });
    expect(tela()).toBe("Este agente não existe mais. Feche este bloco.");
  });

  test("um bloco salvo do Herdr, sem ele no computador, também", async () => {
    await montar({ lista: [], alvo: alvoDe(cto), estado: { conexao: { ok: false, erro: "Sem o hc.", falta: true }, motor: { ...MOTOR, herdr_lido: false } } });
    expect(tela()).toBe("Este agente não existe mais. Feche este bloco.");
  });

  test("um do Herdr também espera a lista dele, com só a do motor do Dux na tela", async () => {
    const { emitir } = await montar({ lista: [lider()], alvo: alvoDe(cto), estado: { motor: { ...MOTOR, herdr_lido: false }, conexao: CAIDA } });
    expect(tela()).toBe("Reconectando…");
    await emitir("conexao", conectado);
    expect(tela()).toBe("Abrindo…");
    await emitir("terminais", [lider()]);
    await emitir("motor", MOTOR);
    expect(tela()).toBe("Este agente não existe mais. Feche este bloco.");
  });

  test("todo agente que ele abriu entra na conta, também um que ainda abre ou que um papel abriu; um servidor e o vigia, não", async () => {
    await noMotor({}, [
      papel("d2"), papel("d3", { state: "starting" }),
      // Sem modelo no config.toml do Codex, o nome dele não é o de um papel conhecido.
      papel("d4", { name: "login-front-codex", template: "codex-dev" }), papel("d5", { name: "ajudante", template: "claude-dev", parent: "d2" }),
      papel("d6", { name: "servidor", template: null }), papel("d7", { name: "herdr-watch", template: "claude-dev" }),
    ]);
    await apertar(encerrar());
    expect(tela()).toContain("Os 4 agentes que ele abriu também param.");
  });

  test("a pergunta não passa para outro agente que ficou com o mesmo endereço", async () => {
    const outro = lider({ created_ms: 99 });
    const { trocar } = await noMotor();
    await apertar(encerrar());
    expect(tela()).toContain(PERGUNTA);
    // A lista e o bloco mudam no mesmo desenho: entre um e outro, o de antes não sai da tela.
    await act(async () => {
      await emit("dux://terminais", [outro]);
      trocar(alvoDe(outro));
    });
    expect(encerrar().textContent).toBe("Encerrar");
    expect(tela()).not.toContain(PERGUNTA);
  });

  test("Encerrar pergunta uma vez, com o que para, e o foco fica na pergunta", async () => {
    const { de } = await noMotor({}, [papel("d2"), papel("d3"), papel("d4", { state: "finished" }), papel("d5", { parent: "d9" })]);
    await apertar(encerrar());
    const pergunta = screen.getByRole("group", { name: `${PERGUNTA} Os 2 agentes que ele abriu também param.` });
    expect(document.activeElement).toBe(pergunta);
    expect([...pergunta.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Encerrar", "Voltar"]);
    expect(de("encerrar_terminal")).toEqual([]);
  });

  test("um papel só, e um agente sem papéis", async () => {
    const { emitir } = await noMotor({}, [papel("d2")]);
    await apertar(encerrar());
    expect(tela()).toContain(`${PERGUNTA} O agente que ele abriu também para.`);
    await emitir("terminais", [lider()]);
    expect(tela()).not.toContain("ele abriu");
  });

  test("Esc e Voltar desfazem a pergunta, e o foco volta ao botão", async () => {
    const { de } = await noMotor();
    await apertar(encerrar());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await passar();
    expect([document.activeElement, tela().includes(PERGUNTA)]).toEqual([encerrar(), false]);
    await apertar(encerrar());
    await apertar(botao(/^Voltar/));
    expect([document.activeElement, tela().includes(PERGUNTA), de("encerrar_terminal").length]).toEqual([encerrar(), false, 0]);
  });

  test("encerra com o endereço e a hora dele, e o foco não se perde quando ele termina", async () => {
    let responder!: () => void;
    const { de, emitir, respostas } = await noMotor();
    respostas.encerrar_terminal = () => new Promise<void>((r) => { responder = r; });
    await apertar(encerrar());
    await apertar(encerrar());
    expect(de("encerrar_terminal")).toEqual([{ terminal: "d1", createdMs: 7 }]);
    expect(tela()).toContain("Encerrando…");
    expect([encerrar(), botao(/^Voltar/)].map((b) => b.getAttribute("aria-disabled"))).toEqual(["true", "true"]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await apertar(encerrar());
    expect([de("encerrar_terminal").length, tela().includes(PERGUNTA)]).toEqual([1, true]);
    await emitir("terminais", [lider({ state: "finished" })]);
    await act(async () => responder());
    await passar();
    expect(tela()).toContain("O agente terminou.");
    expect(document.activeElement).toBe(document.querySelector(".cabecalho [role=group]"));
    expect(screen.queryByRole("button", { name: /Encerrar/ })).toBeNull();
  });

  test("a resposta antes da lista não oferece encerrar de novo", async () => {
    await noMotor();
    await apertar(encerrar());
    await apertar(encerrar());
    expect([screen.queryByRole("button", { name: /Encerrar/ }), document.activeElement!.getAttribute("role")]).toEqual([null, "group"]);
  });

  test("uma recusa fica com a pergunta e o foco no botão, e outra tentativa vale", async () => {
    const { de, respostas } = await noMotor();
    respostas.encerrar_terminal = () => { throw "Este agente não existe mais."; };
    await apertar(encerrar());
    await apertar(encerrar());
    expect([screen.getByText("Este agente não existe mais.").getAttribute("role"), document.activeElement, tela().includes("Encerrando")]).toEqual(["alert", encerrar(), false]);
    await apertar(encerrar());
    expect(de("encerrar_terminal")).toHaveLength(2);
  });

  test("nem um Enter segurado nem um clique duplo encerram", async () => {
    const { de } = await noMotor();
    expect(fireEvent.keyDown(encerrar(), { key: "Enter", repeat: true })).toBe(false);
    await apertar(encerrar(), 1);
    fireEvent.click(encerrar(), { detail: 2 });
    fireEvent.click(botao(/^Voltar/), { detail: 2 });
    await passar();
    expect([de("encerrar_terminal"), tela().includes(PERGUNTA)]).toEqual([[], true]);
  });
});
