/**
 * Só o que o líder pediu, do `<papel>.task.md` que o herdr-role grava: antes vêm as instruções do papel e, depois, a
 * economia de tokens e a entrega. O último título de economia, porque o líder pode escrever um igual.
 */
export function soATarefa(texto: string): string {
  const titulo = /^## Tarefa \(.*\)[ \t]*$/m.exec(texto);
  if (!titulo) return texto;
  const resto = texto.slice(titulo.index + titulo[0].length);
  const fim = resto.lastIndexOf("\n## Economia de tokens");
  return (fim < 0 ? resto : resto.slice(0, fim)).trim();
}
