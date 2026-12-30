// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import App from "../App";
import { INICIAL, type Aparencia } from "../regras/aparencia";

const raiz = document.documentElement;
const vazio = { arranjo: null, ultima_visita: null, em_andamento: [], projetos: [], responder_depois: {}, erro: null };

/** O PC falso: o tema do Windows e as letras instaladas. */
let windowsEscuro = false;
let mudouWindows = () => {};
const INSTALADAS = ["Georgia", 'Letra "da casa"'];

beforeEach(() => {
  windowsEscuro = false;
  vi.stubGlobal("matchMedia", () => ({
    get matches() { return windowsEscuro; },
    addEventListener: (_: string, f: () => void) => { mudouWindows = f; },
    removeEventListener: () => { mudouWindows = () => {}; },
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
    font: "",
    // Uma letra que não existe mede igual à reserva dela.
    measureText(this: { font: string }) {
      const primeira = this.font.replace(/^\d+px /, "").match(/^"((?:[^"\\]|\\.)*)"/)?.[1].replace(/\\([\da-f]+) /g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
      return { width: primeira && INSTALADAS.includes(primeira) ? 777 : this.font.length > 0 ? 500 : 0 };
    },
  })) as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const { name } of [...raiz.attributes]) raiz.removeAttribute(name);
});

async function montar(aparencia?: unknown, respostas: Record<string, unknown> = {}) {
  const nucleo = nucleoFalso({ estado_inicial: { ...vazio, aparencia }, estado_atual: tudoLido, ...respostas });
  await act(async () => { render(<App />); });
  return { ...nucleo, salvas: () => nucleo.de("salvar_aparencia").map((d) => d.aparencia as Aparencia) };
}
const abrir = () => act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Configurações" })[0]); });
const bloco = () => within(screen.getByRole("region", { name: "Aparência" }));
const grupo = (nome: string) => within(bloco().getByRole("radiogroup", { name: nome }));
const opcao = (nome: string, valor: string) => grupo(nome).getByRole<HTMLInputElement>("radio", { name: valor });
const escolher = (nome: string, valor: string) => act(async () => { fireEvent.click(opcao(nome, valor)); });
const clicar = (nome: RegExp) => act(async () => { fireEvent.click(bloco().getByRole("button", { name: nome })); });
const marcadas = () => bloco().getAllByRole<HTMLInputElement>("radio").filter((r) => r.checked).map((r) => r.parentElement!.textContent);
const texto = () => screen.getByRole("region", { name: "Aparência" }).textContent!;

describe("o bloco", () => {
  const abas = () => screen.queryAllByRole("tab").map((aba) => aba.getAttribute("aria-label"));

  test("não está no arranjo inicial, abre pelo menu lateral e pelo menu Blocos, e só existe um", async () => {
    await montar();
    expect(abas()).toEqual(["Central", "Times", "Mapa"]);
    expect(within(screen.getByRole("navigation", { name: "Menu" })).getByRole("button", { name: "Configurações" })).toBeTruthy();
    await abrir();
    await abrir();
    const noMenu = within(document.getElementById("menu-blocos")!).getByRole("button", { name: "Configurações", hidden: true });
    await act(async () => { fireEvent.click(noMenu); });
    expect(abas()).toEqual(["Central", "Times", "Mapa", "Configurações"]);
  });

  test("os oito ajustes são grupos com nome e uma frase, com o inicial marcado, e ele diz o que acontece com o terminal", async () => {
    await montar();
    await abrir();
    expect(bloco().getAllByRole("radiogroup")).toHaveLength(8);
    for (const g of bloco().getAllByRole("radiogroup")) expect(document.getElementById(g.getAttribute("aria-describedby")!)!.textContent).toMatch(/\w.*\.$/);
    expect(bloco().getByText("Vale na hora em todos os terminais, inclusive os abertos.")).toBeTruthy();
    expect(bloco().queryByRole("radiogroup", { name: "Forma" })).toBeNull();
    expect(marcadas()).toEqual(["Igual ao Windows", "Laranja Dux", "Do Windows", "Normal", "Normal", "Suaves", "Igual ao Windows", "15 px"]);
    expect(bloco().getByText("O terminal mantém a letra e o fundo escuro.")).toBeTruthy();
  });
});

test.each([
  ["Tema", "Escuro", "tema", "escuro"],
  ["Cor de destaque", "Roxo", "destaque", "roxo"],
  ["Tamanho", "Muito maior", "tamanho", "muito-maior"],
  ["Espaço", "Folgado", "espaco", "folgado"],
  ["Cantos", "Retos", "cantos", "retos"],
  ["Movimento", "Reduzido", "movimento", "reduzido"],
  ["Tamanho do texto do terminal", "12 px", "terminal", "12"],
])("%s, %s: vale na hora, na janela inteira, e é guardado com o resto", async (nome, valor, ajuste, guardado) => {
  const { salvas } = await montar();
  await abrir();
  expect(salvas()).toEqual([]);
  await escolher(nome, valor);
  expect(raiz.dataset[ajuste]).toBe(guardado);
  expect(opcao(nome, valor).checked).toBe(true);
  expect(salvas()).toEqual([{ ...INICIAL, [ajuste]: guardado }]);
});

describe("trocar o tema não anima", () => {
  /** O que a janela tinha em cada vez que o Dux a fez recalcular o estilo. */
  const recalculos = () => {
    const vistos: (string | undefined)[][] = [];
    vi.spyOn(raiz, "offsetWidth", "get").mockImplementation(() => vistos.push([raiz.dataset.parado, raiz.dataset.tema]));
    return vistos;
  };

  test("pelo bloco: o estilo novo é calculado com as transições desligadas, que voltam em seguida", async () => {
    await montar();
    await abrir();
    const vistos = recalculos();
    await escolher("Tema", "Escuro");
    expect(vistos).toEqual([["", "escuro"]]);
    expect(raiz.dataset.parado).toBeUndefined();
  });

  test("pelo Windows", async () => {
    await montar();
    const vistos = recalculos();
    windowsEscuro = true;
    await act(async () => mudouWindows());
    expect(vistos).toEqual([["", "sistema"]]);
    expect(raiz.dataset.parado).toBeUndefined();
  });

  test("e o CSS desliga", () => expect(readFileSync("src/estilo.css", "utf8")).toMatch(/:root\[data-parado\] \*[^{]*\{ transition: none !important; \}/));
});

describe("ao abrir o Dux", () => {
  test("nada aparece antes de o estado chegar, e aí a escolha já vale", async () => {
    let chegar = (_: unknown) => {};
    await montar(undefined, { estado_inicial: () => new Promise((r) => { chegar = r; }) });
    expect(document.querySelector("main")!.childElementCount).toBe(0);
    expect(raiz.dataset.tema).toBeUndefined();
    const visto: (string | undefined)[] = [];
    const olho = new MutationObserver(() => visto.push(raiz.dataset.tema));
    olho.observe(document.querySelector("main")!, { childList: true });
    await act(async () => chegar({ ...vazio, aparencia: { ...INICIAL, tema: "escuro", tamanho: "maior" } }));
    olho.disconnect();
    expect(visto[0]).toBe("escuro");
    expect(raiz.dataset.tamanho).toBe("maior");
    await abrir();
    expect(opcao("Tema", "Escuro").checked).toBe(true);
  });

  test("um arquivo sem o campo abre na inicial, e um valor desconhecido volta só o ajuste dele", async () => {
    const { salvas } = await montar({ ...INICIAL, forma: "linhas", tamanho: "enorme", cantos: "redondos" });
    expect(raiz.dataset.forma).toBeUndefined();
    expect(raiz.dataset.tamanho).toBe("normal");
    expect(raiz.dataset.cantos).toBe("redondos");
    expect(salvas()).toEqual([]);
  });

  test("sem o campo", async () => {
    await montar();
    expect({ ...raiz.dataset }).toEqual({ tema: "sistema", destaque: "laranja", letra: "sistema", tamanho: "normal", espaco: "normal", cantos: "suaves", movimento: "sistema", terminal: "15" });
    expect(raiz.getAttribute("style") || null).toBeNull();
  });
});

describe("outra cor", () => {
  const cor = () => bloco().getByLabelText<HTMLInputElement>("Cor escolhida");
  const pintar = (valor: string) => act(async () => { fireEvent.change(cor(), { target: { value: valor } }); });

  test("uma cor que já serve entra como está, e sai quando outra opção é escolhida", async () => {
    const { salvas } = await montar();
    await abrir();
    expect(bloco().queryByLabelText("Cor escolhida")).toBeNull();
    await escolher("Cor de destaque", "Outra cor");
    await pintar("#0d9fd8");
    expect(raiz.dataset.destaque).toBe("outra");
    expect(raiz.style.getPropertyValue("--destaque")).toContain("#0d9fd8");
    expect(texto()).not.toMatch(/Clareei|Escureci/);
    expect(salvas().slice(-1)[0]).toEqual({ ...INICIAL, destaque: "outra", cor: "#0d9fd8" });
    await escolher("Cor de destaque", "Azul");
    expect(raiz.style.getPropertyValue("--destaque")).toBe("");
    // A cor da pessoa continua lá para quando ela voltar.
    await escolher("Cor de destaque", "Outra cor");
    expect(cor().value).toBe("#0d9fd8");
  });

  test("diz para que lado mudou a cor, no tema que está à vista", async () => {
    await montar({ ...INICIAL, destaque: "outra", cor: "#ffff00" });
    await abrir();
    expect(bloco().getByText("Escureci um pouco a cor, para dar para ler.").getAttribute("role")).toBe("status");
    await escolher("Tema", "Escuro");
    expect(texto()).not.toMatch(/Clareei|Escureci/);
    await pintar("#000000");
    expect(texto()).toContain("Clareei um pouco a cor, para dar para ler.");
    await escolher("Tema", "Igual ao Windows");
    expect(texto()).not.toMatch(/Clareei|Escureci/);
    windowsEscuro = true;
    await act(async () => mudouWindows());
    expect(texto()).toContain("Clareei um pouco a cor, para dar para ler.");
  });
});

describe("outra letra", () => {
  const NAO_ACHEI = "Não achei essa letra neste PC.";
  const usar = async (nome: string) => {
    await act(async () => { fireEvent.change(bloco().getByLabelText("Nome da letra"), { target: { value: nome } }); });
    await clicar(/^Usar/);
  };

  test("só muda com o nome de uma instalada", async () => {
    const { salvas } = await montar();
    await abrir();
    await escolher("Letra", "Outra letra");
    expect(opcao("Letra", "Outra letra").checked).toBe(true);
    for (const nome of ["Letra Inventada", "  ", "serif"]) {
      await usar(nome);
      expect(texto(), nome).toContain(NAO_ACHEI);
    }
    expect(raiz.dataset.letra).toBe("sistema");
    expect(salvas()).toEqual([]);
    await usar(" Georgia ");
    expect(texto()).not.toContain(NAO_ACHEI);
    expect(raiz.dataset.letra).toBe("outra");
    expect(raiz.style.getPropertyValue("--letra")).toMatch(/^"Georgia", /);
    expect(salvas()).toEqual([{ ...INICIAL, letra: "outra", nomeDaLetra: "Georgia" }]);
  });

  test("um nome com aspas é um nome, e um que tenta sair do CSS não sai", async () => {
    await montar();
    await abrir();
    await escolher("Letra", "Outra letra");
    await usar('x"; } body { display: none }');
    expect(texto()).toContain(NAO_ACHEI);
    await usar('Letra "da casa"');
    expect(raiz.style.getPropertyValue("--letra")).toMatch(/^"Letra \\22 da casa\\22 ", /);
    expect(raiz.style.length).toBe(1);
  });

  test("desistir de escolher volta para a letra de antes", async () => {
    await montar();
    await abrir();
    await escolher("Letra", "Outra letra");
    await escolher("Letra", "Do Windows");
    expect(opcao("Letra", "Do Windows").checked).toBe(true);
    expect(bloco().queryByLabelText("Nome da letra")).toBeNull();
  });
});

describe("Voltar ao inicial", () => {
  test("desfaz tudo, e Desfazer fica no lugar até a próxima mudança", async () => {
    const minha: Aparencia = { ...INICIAL, tema: "escuro", destaque: "outra", cor: "#12ab9f", letra: "outra", nomeDaLetra: "Georgia", espaco: "folgado", terminal: "18" };
    const { salvas } = await montar(minha);
    await abrir();
    const botao = bloco().getByRole("button", { name: /^Voltar ao inicial/ });
    await clicar(/^Voltar ao inicial/);
    expect(salvas()).toEqual([INICIAL]);
    expect(raiz.dataset.tema).toBe("sistema");
    expect(raiz.style.length).toBe(0);
    // O mesmo botão: o foco do teclado não se perde.
    expect(bloco().getByRole("button", { name: /^Desfazer/ })).toBe(botao);
    await clicar(/^Desfazer/);
    expect(salvas().slice(-1)[0]).toEqual(minha);
    expect(raiz.style.getPropertyValue("--letra")).toContain("Georgia");
    await clicar(/^Voltar ao inicial/);
    await escolher("Cantos", "Retos");
    expect(bloco().queryByRole("button", { name: /^Desfazer/ })).toBeNull();
    expect(bloco().getByRole("button", { name: /^Voltar ao inicial/ })).toBeTruthy();
  });

  test("Desfazer continua lá depois de fechar e abrir o bloco", async () => {
    await montar({ ...INICIAL, tema: "claro" });
    await abrir();
    await clicar(/^Voltar ao inicial/);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Fechar Configurações" })); });
    await abrir();
    await clicar(/^Desfazer/);
    expect(raiz.dataset.tema).toBe("claro");
  });

  describe.each([["Mostrar parados", "mapaParados"], ["Mostrar modelos", "mapaModelos"]] as const)("e o %s, que é do Mapa", (nome, campo) => {
    const minha: Aparencia = { ...INICIAL, tema: "escuro", destaque: "outra", cor: "#12ab9f", letra: "outra", nomeDaLetra: "Georgia" };
    const trocar = async () => {
      await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Mapa" })[0]); });
      await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: nome })); });
    };

    test("voltar ao inicial não mexe nele", async () => {
      const { salvas } = await montar({ ...minha, [campo]: false });
      await abrir();
      await clicar(/^Voltar ao inicial/);
      expect(salvas()).toEqual([{ ...INICIAL, [campo]: false }]);
    });

    test("trocar não apaga o Desfazer", async () => {
      await montar(minha);
      await abrir();
      await clicar(/^Voltar ao inicial/);
      await trocar();
      expect(bloco().getByRole("button", { name: /^Desfazer/ })).toBeTruthy();
    });

    test("Desfazer traz de volta a cor, a letra e o tema, e deixa a caixa como a pessoa a deixou", async () => {
      const { salvas } = await montar(minha);
      await abrir();
      await clicar(/^Voltar ao inicial/);
      await trocar();
      await clicar(/^Desfazer/);
      expect(salvas().slice(-1)[0]).toEqual({ ...minha, [campo]: false });
      expect(raiz.dataset.tema).toBe("escuro");
      expect(screen.getByRole<HTMLInputElement>("checkbox", { name: nome }).checked).toBe(false);
    });

    test("sem nada para desfazer, trocar não cria um Desfazer", async () => {
      await montar(minha);
      await abrir();
      await trocar();
      expect(bloco().queryByRole("button", { name: /^Desfazer/ })).toBeNull();
    });
  });

  test("não há o que desfazer na inicial", async () => {
    const { salvas } = await montar();
    await abrir();
    const botao = bloco().getByRole("button", { name: /^Voltar ao inicial/ });
    expect(botao.getAttribute("aria-disabled")).toBe("true");
    await clicar(/^Voltar ao inicial/);
    expect(salvas()).toEqual([]);
  });
});

test("o erro ao salvar aparece no bloco, a escolha vale, e tentar de novo salva a mesma", async () => {
  let falha = true;
  const { salvas } = await montar(undefined, { salvar_aparencia: () => { if (falha) throw "O disco está cheio."; } });
  await abrir();
  await escolher("Tema", "Escuro");
  expect(raiz.dataset.tema).toBe("escuro");
  expect(bloco().getByRole("alert").textContent).toContain("O disco está cheio.");
  // Só no bloco: o dockview tem um alerta vazio, para leitores de tela.
  expect(screen.getAllByRole("alert").filter((a) => a.textContent)).toHaveLength(1);
  falha = false;
  await clicar(/^Tentar de novo/);
  expect(bloco().queryByRole("alert")).toBeNull();
  expect(salvas()).toEqual([{ ...INICIAL, tema: "escuro" }, { ...INICIAL, tema: "escuro" }]);
});
