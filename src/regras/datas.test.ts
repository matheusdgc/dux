import { describe, expect, test } from "vitest";
import { quando, desdeQuando, ha } from "./datas";

/** Uma hora local, em segundos: segunda-feira, 21/12/2026, às 10:00 é `em(21, 10)`. */
const em = (dia: number, h = 0, min = 0, mes = 12) => new Date(2026, mes - 1, dia, h, min).getTime() / 1000;

describe("desdeQuando", () => {
  test.each([
    ["Últimas 24 horas", null, em(21, 10)],
    ["Desde hoje às 08:00", em(21, 8), em(21, 10)],
    ["Desde ontem às 18:40", em(20, 18, 40), em(21, 10)],
    // Ontem é o dia do calendário, não 24 horas.
    ["Desde ontem às 23:59", em(20, 23, 59), em(21, 0, 1)],
    ["Desde sábado às 09:10", em(19, 9, 10), em(21, 10)],
    ["Desde domingo às 09:10", em(20, 9, 10), em(22, 8)],
    ["Desde segunda às 09:10", em(21, 9, 10), em(27, 23)],
    ["Desde 21/12 às 09:10", em(21, 9, 10), em(28, 8)],
    ["Desde 05/02 às 07:03", em(5, 7, 3, 2), em(21, 10)],
    // O relógio do PC andou para trás.
    ["Desde 23/12 às 09:10", em(23, 9, 10), em(21, 10)],
  ])("%s", (texto, ultima, agora) => {
    expect(desdeQuando(ultima, agora)).toBe(texto);
  });
});

test("ha", () => {
  expect([-5_000, 59_000, 60_000, 3_599_000, 3_600_000, 86_400_000 * 3].map(ha))
    .toEqual(["agora", "agora", "há 1 min", "há 59 min", "há 1 h", "há 3 d"]);
});

test("quando: há pouco em minutos, e depois o dia e a hora", () => {
  const seg = (...d: [number, number, number, number, number]) => new Date(...d).getTime() / 1000;
  const agora = seg(2026, 11, 22, 10, 0);
  expect(quando(agora - 20, agora)).toBe("agora");
  expect(quando(agora - 59 * 60, agora)).toBe("há 59 min");
  expect(quando(agora - 3600, agora)).toBe("hoje às 09:00");
  expect(quando(seg(2026, 11, 21, 18, 40), agora)).toBe("ontem às 18:40");
  expect(quando(seg(2026, 11, 1, 8, 5), agora)).toBe("01/12 às 08:05");
});
