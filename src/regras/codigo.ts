/**
 * A marca que liga um texto de um líder a um pedido da Central: `[pedido p7k2]`, ou com o número da mensagem, `[pedido p7k2-1]`.
 * Só as letras que o Dux sorteia (sem `i l o 0 1`): "[pedido novo]" é texto. Num `split`, os códigos ficam nas posições ímpares.
 */
export const MARCA = /\s*\[pedido\s+([a-hjkmnp-z2-9]{4})(?:-\d+)?\]/gi;

/** Os códigos marcados num texto, sem repetir. O rodapé que o Dux põe nas mensagens da pessoa não é uma marca. */
export const codigosDe = (texto: string | null | undefined): string[] =>
  [...new Set([...(texto ?? "").matchAll(MARCA)].map(([, codigo]) => codigo.toLowerCase()))];

/** O texto como a pessoa o lê. */
export const semCodigo = (texto: string) => texto.replace(MARCA, "").trim();
