import { expect, test } from "vitest";
import { daParaFormatar } from "./formatador";

test.each([
  ["um relatório comum", "# Resultado\n\nTudo certo &amp; **pronto**, veja [o guia](https://exemplo.test/).\n\n- [x] feito\n  - parte", true],
  ["uma tabela", "| caso | ok |\n| --- | --- |\n| login | sim |", true],
  ["uma lista de 20 níveis", "- ".repeat(20) + "fim", true],
  ["uma lista de 200 níveis", "- ".repeat(200) + "fim", false],
])("%s", (_, texto, da) => {
  expect(daParaFormatar(texto)).toBe(da);
});
