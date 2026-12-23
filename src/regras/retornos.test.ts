import { describe, expect, test } from "vitest";
import { entregou, papel, run } from "../../tests/exemplos";
import { retornos } from "./retornos";

const DESDE = 100, AGORA = 1000;
const texto = (...excerpt: string[]) => retornos([run({ roles: [entregou("front", { excerpt })] })], DESDE, AGORA)[0].texto;

test("do mais novo ao mais velho, só de quem tem relatório, e os sem hora no fim", () => {
  const roles = [
    entregou("po", { report_em: 90.5 }), papel("devops"), entregou("back"),
    entregou("qa", { report_em: 100.25 }), entregou("front", { report_em: 100 }),
  ];
  expect(retornos([run({ roles })], DESDE, AGORA).map((r) => [r.papel.role, r.em, r.novo])).toEqual([
    // Na mesma hora da visita, a pessoa já viu; uma fração depois, não.
    ["qa", 100.25, true], ["front", 100, false], ["po", 90.5, false], ["back", undefined, false],
  ]);
});

test("um relatório mais velho que o pedido é de uma rodada anterior", () => {
  const roles = [entregou("front"), papel("back", { report: "back.md", fresh: false })];
  expect(retornos([run({ roles })], DESDE, AGORA).map((r) => r.atual)).toEqual([true, false]);
});

test("uma hora no futuro, de um relógio errado, conta como desconhecida; um minuto adiantado, não", () => {
  const de = (report_em: number) => retornos([run({ roles: [entregou("front", { report_em })] })], DESDE, AGORA).map((r) => [r.em, r.novo]);
  expect(de(AGORA + 61)).toEqual([[undefined, false]]);
  expect(de(AGORA + 59)).toEqual([[AGORA + 59, true]]);
});

describe("o texto", () => {
  test("pula o conteúdo de um bloco de código inteiro, também o que o corte deixou sem fim", () => {
    expect(texto("Somei o frete.", "```ts", "const total = 1", "~~~", "return total", "```", "Falta o cupom.")).toBe("Somei o frete. Falta o cupom.");
    expect(texto("Somei o frete.", "~~~", "npm test", "```", "tudo passou")).toBe("Somei o frete.");
  });

  test("um começo que não é uma lista de textos vira o que der para ler", () => {
    const de = (excerpt: unknown) => retornos([run({ roles: [entregou("front", { excerpt: excerpt as string[] })] })], DESDE, AGORA)[0].texto;
    for (const estranho of [null, "texto solto", 7, { a: 1 }]) expect(de(estranho)).toBe("Entregou o relatório.");
    expect(de([null, "Pronto.", 7, ["x"]])).toBe("Pronto.");
  });

  test("pula títulos e tira as marcas de lista e de Markdown", () => {
    expect(texto("## Resumo", "- **Carrinho** pronto, com o `total` à vista", "2. Ver [o guia](https://exemplo.test/a_b)", "* [x] *Somar* e __tirar__ em `soma_total`"))
      .toBe("Carrinho pronto, com o total à vista. Ver o guia. Somar e tirar em soma_total");
    expect(texto("> Aprovado.", "```ts", "const total = 1", "```", "| Caso | Resultado |", "|---|---|", "***", "VEREDITO: APROVADO")).toBe("Aprovado. VEREDITO: APROVADO");
    expect(texto("O preço usa 2 * 3 * 4", "e o arquivo __init__.py ou nome_de_campo_longo.")).toBe("O preço usa 2 * 3 * 4 e o arquivo __init__.py ou nome_de_campo_longo.");
  });

  test("junta linhas até umas 200 letras, sem cortar palavra", () => {
    const linha = "Três regras de negócio: quantidade, cupom e frete, com o total sempre à vista.";
    const longo = texto(linha, linha, linha, linha);
    expect(longo.length).toBeLessThanOrEqual(201);
    expect(longo.length).toBeGreaterThan(180);
    expect(longo).toMatch(/ \p{L}+…$/u);
    expect(`${linha} ${linha} ${linha}`.split(" ")).toContain(longo.slice(0, -1).split(" ").pop());
    expect(texto("ã".repeat(300))).toBe(`${"ã".repeat(200)}…`);
  });

  test("sem nada que aproveitar", () => {
    for (const nada of [[], ["## Resumo"], ["---", "- ", "```"]]) expect(texto(...nada)).toBe("Entregou o relatório.");
    expect(retornos([run({ roles: [entregou("front")] })], DESDE, AGORA)[0].texto).toBe("Entregou o relatório.");
  });
});
