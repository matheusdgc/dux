// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { BRANCO, contraste, destaqueDe, GRAFITE, SOBRE } from "./cor";

const css: string = readFileSync("src/estilo.css", "utf8");
const TEMAS = ["claro", "escuro"] as const;
/** A superfície do botão. */
const CARTAO = { claro: "#ffffff", escuro: "#141518" };

test("o contraste do WCAG", () => {
  expect(contraste("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contraste("#FFFFFF", "#767676")).toBeCloseTo(4.54, 2);
});

test("as superfícies da regra são as do CSS", () => {
  expect(css).toContain(`--sobre: light-dark(${SOBRE.claro}, ${SOBRE.escuro})`);
  expect(css).toContain(`--cartao: light-dark(${CARTAO.claro}, ${CARTAO.escuro})`);
});

test("todo texto do CSS tem 4,5:1 em todas as superfícies, e o contorno dos campos, 3:1", () => {
  const par = (nome: string) => new RegExp(`--${nome}: light-dark\\((#\\w{6}), (#\\w{6})\\)`).exec(css)!.slice(1);
  for (const lado of [0, 1]) for (const fundo of ["fundo", "menu", "cartao", "sobre"]) {
    for (const texto of ["tinta", "tinta-2", "roda", "ok", "ruim"]) expect(contraste(par(texto)[lado], par(fundo)[lado]), `${texto} em ${fundo}`).toBeGreaterThanOrEqual(4.5);
    expect(contraste(par("contorno")[lado], par(fundo)[lado]), `contorno em ${fundo}`).toBeGreaterThanOrEqual(3);
  }
});

describe("uma cor da pessoa", () => {
  const cores = {
    preto: "#000000", branco: "#ffffff", "cinza médio": "#808080", "cinza entre o grafite e o branco": "#7a7a7a", amarelo: "#ffff00",
    "azul puro": "#0000ff", "verde puro": "#00ff00", grafite: GRAFITE, laranja: "#fd5d01", maiúsculas: "#FFEE00",
  };
  test.each(Object.entries(cores))("%s: o botão tem 3:1 e o texto 4,5:1, nos dois temas", (_, cor) => {
    const lados = destaqueDe(cor);
    for (const tema of TEMAS) {
      const { destaque, texto, sobre } = lados[tema];
      expect(contraste(destaque, CARTAO[tema]), `botão, ${tema}`).toBeGreaterThanOrEqual(3);
      expect(contraste(texto, SOBRE[tema]), `texto, ${tema}`).toBeGreaterThanOrEqual(4.5);
      expect(contraste(sobre, destaque), `em cima, ${tema}`).toBeGreaterThanOrEqual(4.5);
      const outro = sobre === GRAFITE ? BRANCO : GRAFITE;
      expect(contraste(sobre, destaque)).toBeGreaterThanOrEqual(contraste(outro, destaque));
    }
    // No escuro, o texto usa o próprio destaque.
    expect(lados.escuro.texto).toBe(lados.escuro.destaque);
  });

  test("fica como está onde já serve, e só muda no tema em que não serve", () => {
    expect(destaqueDe("#ffff00").escuro.destaque).toBe("#ffff00");
    expect(destaqueDe("#ffff00").claro.destaque).not.toBe("#ffff00");
    expect(destaqueDe("#000000").claro.destaque).toBe("#000000");
    expect(destaqueDe("#000000").escuro.destaque).not.toBe("#000000");
  });

  test("muda o mínimo: um amarelo escurecido continua amarelo", () => {
    const { destaque } = destaqueDe("#ffff00").claro;
    expect(destaque).toMatch(/^#(..)\1(?:00)$/);
    expect(contraste(destaque, BRANCO)).toBeLessThan(3.2);
  });
});

test("uma cor muito escura clareia viva, em vez de virar cinza", () => {
  const { destaque } = destaqueDe("#200060").escuro;
  const canais = [1, 3, 5].map((i) => parseInt(destaque.slice(i, i + 2), 16));
  expect(Math.max(...canais)).toBe(255);
  expect(Math.max(...canais) - Math.min(...canais)).toBeGreaterThan(130);
});

describe("com o mouse em cima e apertado, o botão nunca fica mais difícil de ler", () => {
  const passo = (nome: string) => {
    const regra = new RegExp(`--destaque-${nome}: color-mix\\(in srgb, var\\(--destaque\\), var\\(--longe-do-texto\\) (\\d+)%\\)`).exec(css);
    return Number(regra?.[1]) / 100;
  };
  const misturar = (cor: string, com: string, p: number) =>
    `#${[1, 3, 5].map((i) => Math.round(parseInt(cor.slice(i, i + 2), 16) * (1 - p) + parseInt(com.slice(i, i + 2), 16) * p).toString(16).padStart(2, "0")).join("")}`;
  const confere = (cor: string, sobre: string, longe: string, qual: string) => {
    const [parado, mouse, apertado] = [0, passo("mouse"), passo("apertado")].map((p) => contraste(sobre, misturar(cor, longe, p)));
    if (parado < 4.5 || mouse < parado || apertado < mouse) throw new Error(`${qual}: ${parado}, ${mouse}, ${apertado}`);
  };

  test("os passos são os do guia", () => expect([passo("mouse"), passo("apertado")]).toEqual([0.14, 0.24]));

  test("as quatro cores prontas, com o grafite em cima", () => {
    expect(css).toContain(`--sobre-destaque: ${GRAFITE}`);
    expect(css).toContain("--longe-do-texto: white");
    const cores = [...css.matchAll(/--destaque: (#\w{6})/g)].map(([, cor]) => cor);
    expect(cores).toHaveLength(4);
    for (const cor of cores) confere(cor, GRAFITE, BRANCO, cor);
  });

  test("qualquer cor da pessoa, nos dois temas", () => {
    const canal = [0, 51, 102, 128, 153, 204, 255].map((c) => c.toString(16).padStart(2, "0"));
    for (const r of canal) for (const g of canal) for (const b of canal) {
      const lados = destaqueDe(`#${r}${g}${b}`);
      for (const tema of TEMAS) {
        const { destaque, sobre, longe } = lados[tema];
        confere(destaque, sobre, longe, `#${r}${g}${b}, ${tema}`);
      }
    }
  });
});

describe("os destaques prontos do CSS", () => {
  const prontos = [...css.matchAll(/--destaque: (#\w{6});\s*--destaque-no-claro: (#\w{6});\s*--destaque-no-escuro: (#\w{6});/g)].map(([, ...tres]) => tres);
  test("são quatro", () => expect(prontos).toHaveLength(4));
  test.each(prontos)("%s passa na regra sem mudar; %s serve de texto no claro e %s no escuro", (cor, noClaro, noEscuro) => {
    const { claro, escuro } = destaqueDe(cor);
    expect([claro.destaque, escuro.destaque]).toEqual([cor, cor]);
    expect([claro.sobre, escuro.sobre]).toEqual([GRAFITE, GRAFITE]);
    expect(contraste(noClaro, SOBRE.claro)).toBeGreaterThanOrEqual(4.5);
    expect(contraste(noEscuro, SOBRE.escuro)).toBeGreaterThanOrEqual(4.5);
  });
});
