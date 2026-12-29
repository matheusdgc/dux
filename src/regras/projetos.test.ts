import { expect, test } from "vitest";
import { corDoProjeto } from "./projetos";

const TRES = ["C:/projetos/loja", "C:/projetos/loja/marketing", "C:/projetos/padaria", "C:/projetos/horta"];

test("cada projeto tem a cor da vez em que o Dux o conheceu, e as frentes não contam", () => {
  expect([TRES[0], TRES[2], TRES[3]].map((p) => corDoProjeto(p, TRES))).toEqual([0, 1, 2]);
});

test("uma frente tem a cor do projeto dela, conhecida ou não, e mesmo que tenha chegado antes", () => {
  expect(corDoProjeto("C:/projetos/loja/marketing", TRES)).toBe(0);
  expect(corDoProjeto("C:/projetos/horta/vendas", TRES)).toBe(2);
  expect(corDoProjeto("C:/projetos/loja/marketing", ["C:/projetos/loja/marketing", "C:/projetos/padaria", "C:/projetos/loja"])).toBe(1);
});

test("só a pasta de cima conta: um nome que começa igual é outro projeto", () => {
  expect(corDoProjeto("C:/projetos/loja-2", TRES)).toBe(7);
  expect(corDoProjeto("C:/projetos/loja-2", [...TRES, "C:/projetos/loja-2"])).toBe(3);
});

test("a pasta escrita de outro jeito é a mesma", () => {
  expect(corDoProjeto("c:\\Projetos\\PADARIA\\", TRES)).toBe(1);
  expect(corDoProjeto("C:\\projetos\\Loja\\Marketing", TRES)).toBe(0);
});

test("o nono tem a cor do primeiro", () => {
  const nove = Array.from({ length: 9 }, (_, i) => `C:/projetos/p${i}`);
  expect(nove.map((p) => corDoProjeto(p, nove))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0]);
});

test("um desconhecido tem a última", () => {
  expect(corDoProjeto("C:/projetos/jardim", TRES)).toBe(7);
  expect(corDoProjeto("", TRES)).toBe(7);
  expect(corDoProjeto("C:/projetos/loja", [])).toBe(7);
});
