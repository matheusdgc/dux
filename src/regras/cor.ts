/** A regra do MASTER.md para um destaque escolhido pela pessoa. Cores em `#rrggbb`. */

/** Também o `--fundo` do tema claro. */
export const BRANCO = "#ffffff";
/** O `--sobre` dos dois temas: das superfícies, a em que um texto colorido menos se destaca. */
export const SOBRE = { claro: "#ececee", escuro: "#1b1c20" };

const canais = (cor: string) => [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16));

function luminancia(cor: string): number {
  const [r, g, b] = canais(cor).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** O contraste do WCAG, de 1 a 21. */
export function contraste(a: string, b: string): number {
  const [menor, maior] = [luminancia(a), luminancia(b)].sort((x, y) => x - y);
  return (maior + 0.05) / (menor + 0.05);
}

const PRETO = "#000000";
const juntar = (rgb: number[]) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** Leva a cor na direção de `para`, de 1% em 1%, até a primeira que serve. */
function ajustar(cor: string, para: string, serve: (cor: string) => boolean): string {
  const [de, ate] = [canais(cor), canais(para)];
  for (let p = 0; p < 100; p++) {
    const nova = juntar(de.map((c, i) => c + ((ate[i] - c) * p) / 100));
    if (serve(nova)) return nova;
  }
  return para;
}

/** Primeiro acende a própria cor, e só depois a mistura com branco: direto para o branco, um roxo escuro viraria cinza. */
function clarear(cor: string, serve: (cor: string) => boolean): string {
  const rgb = canais(cor);
  const acesa = juntar(rgb.map((c) => (c * 255) / (Math.max(...rgb) || 255)));
  const propria = ajustar(cor, acesa, serve);
  return serve(propria) ? propria : ajustar(propria, BRANCO, serve);
}

/**
 * O destaque em cada tema e o texto nessa cor. No claro só escurece e no escuro só clareia: a cor até 3:1 com o fundo,
 * e o texto até 4,5:1 em qualquer superfície.
 */
export function destaqueDe(cor: string) {
  const claro = ajustar(cor, PRETO, (c) => contraste(c, BRANCO) >= 3);
  const escuro = clarear(cor, (c) => contraste(c, SOBRE.escuro) >= 4.5);
  return {
    claro: { destaque: claro, texto: ajustar(claro, PRETO, (c) => contraste(c, SOBRE.claro) >= 4.5) },
    escuro: { destaque: escuro, texto: escuro },
  };
}
