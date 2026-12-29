import { expect, test } from "vitest";
import { lerTexto } from "./formatador";

test.each([
  ["um relatório comum", "# Resultado\n\nTudo certo &amp; **pronto**, veja [o guia](https://exemplo.test/).\n\n- [x] feito\n  - parte", true],
  ["uma tabela", "| caso | ok |\n| --- | --- |\n| login | sim |", true],
  ["uma lista de 20 níveis", "- ".repeat(20) + "fim", true],
  ["uma lista de 200 níveis", "- ".repeat(200) + "fim", false],
  // Cada linha ganha as 100 células: 2 KB viram 200 mil.
  ["uma tabela larga que cresce ao ser lida", `${"|a".repeat(100)}\n${"|-".repeat(100)}\n${"|\n".repeat(2000)}`, false],
])("%s", (_, texto, da) => {
  expect(lerTexto(texto) !== null).toBe(da);
});
