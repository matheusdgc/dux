// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { BRANCO, contraste, destaqueDe, SOBRE } from "./cor";

const css: string = readFileSync("src/estilo.css", "utf8");
const TEMAS = ["claro", "escuro"] as const;
const PRETO = "#000000";
/** Os dois lados de um token do CSS. */
const par = (nome: string) => {
  const [claro, escuro] = new RegExp(`--${nome}: light-dark\\((#\\w{6}), (#\\w{6})\\)`).exec(css)!.slice(1);
  return { claro, escuro };
};
const prontos = [...css.matchAll(/--destaque: (#\w{6});\s*--destaque-no-claro: (#\w{6});\s*--destaque-no-escuro: (#\w{6});/g)].map(([, ...tres]) => tres);

test("o contraste do WCAG", () => {
  expect(contraste("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contraste("#FFFFFF", "#767676")).toBeCloseTo(4.54, 2);
});

test("a superfície da regra é a do CSS", () => expect(par("sobre")).toEqual(SOBRE));

describe("o que se lê, em cada superfície", () => {
  const TEXTOS = ["tinta", "tinta-2", "espera", "roda", "ok", "ruim"];
  const leve = /--destaque-leve: light-dark\(color-mix\(in srgb, var\(--destaque\) (\d+)%, var\(--fundo\)\), color-mix\(in srgb, var\(--destaque\) (\d+)%, var\(--fundo\)\)\)/.exec(css);
  const quanto = { claro: Number(leve?.[1]) / 100, escuro: Number(leve?.[2]) / 100 };
  const misturar = (cor: string, com: string, p: number) =>
    `#${[1, 3, 5].map((i) => Math.round(parseInt(cor.slice(i, i + 2), 16) * p + parseInt(com.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, "0")).join("")}`;

  test("o destaque leve é o do guia", () => expect(quanto).toEqual({ claro: 0.1, escuro: 0.14 }));

  test.each(TEMAS)("no %s, todo texto tem 4,5:1, e a borda de um controle, 3:1", (tema) => {
    for (const fundo of ["fundo", "menu", "sobre"]) {
      for (const texto of TEXTOS) expect(contraste(par(texto)[tema], par(fundo)[tema]), `${texto} em ${fundo}`).toBeGreaterThanOrEqual(4.5);
      expect(contraste(par("borda")[tema], par(fundo)[tema]), `borda em ${fundo}`).toBeGreaterThanOrEqual(3);
    }
  });

  // Preto e branco são os dois extremos: qualquer outra cor da pessoa dá uma mistura entre as deles.
  test.each([...prontos.map(([cor]) => cor), PRETO, BRANCO])("na linha escolhida, com o destaque %s", (cor) => {
    for (const tema of TEMAS) {
      const fundo = misturar(destaqueDe(cor)[tema].destaque, par("fundo")[tema], quanto[tema]);
      for (const texto of TEXTOS) expect(contraste(par(texto)[tema], fundo), `${texto}, ${tema}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("a letra de um projeto, nas oito cores", () => {
    const cores = [...css.matchAll(/--projeto-(\d): (#\w{6})/g)];
    expect(cores.map(([, n]) => n).join("")).toBe("01234567");
    const letra = /--letra-do-projeto: (#\w{6})/.exec(css)![1];
    for (const [, n, cor] of cores) expect(contraste(letra, cor), n).toBeGreaterThanOrEqual(4.5);
  });
});

describe("uma cor da pessoa", () => {
  const cores = {
    preto: PRETO, branco: BRANCO, "cinza médio": "#808080", amarelo: "#ffff00", "azul puro": "#0000ff", "verde puro": "#00ff00", laranja: "#fd5d01", maiúsculas: "#FFEE00",
  };
  test.each(Object.entries(cores))("%s: a cor tem 3:1 e o texto nela 4,5:1, nos dois temas", (_, cor) => {
    const lados = destaqueDe(cor);
    for (const tema of TEMAS) {
      expect(contraste(lados[tema].destaque, par("fundo")[tema]), `cor, ${tema}`).toBeGreaterThanOrEqual(3);
      expect(contraste(lados[tema].texto, SOBRE[tema]), `texto, ${tema}`).toBeGreaterThanOrEqual(4.5);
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

describe("os destaques prontos do CSS", () => {
  test("são quatro", () => expect(prontos).toHaveLength(4));
  test.each(prontos)("%s passa na regra sem mudar; %s serve de texto no claro e %s no escuro", (cor, noClaro, noEscuro) => {
    const { claro, escuro } = destaqueDe(cor);
    expect([claro.destaque, escuro.destaque]).toEqual([cor, cor]);
    expect(contraste(noClaro, SOBRE.claro)).toBeGreaterThanOrEqual(4.5);
    expect(contraste(noEscuro, SOBRE.escuro)).toBeGreaterThanOrEqual(4.5);
  });
});
