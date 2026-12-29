/** O que a tela sabe das pastas de projeto. */
import { norm } from "./painel";
import { dentro } from "./tarefas";

const CORES = 8;

/**
 * Qual das cores é a de um projeto, de 0 a 7: a da vez em que o Dux o conheceu. `pasta` pode ser a de uma frente, que
 * tem a cor do projeto que a contém. A última é também a de quem o Dux não conhece.
 */
export function corDoProjeto(pasta: string, conhecidos: string[]): number {
  const projetos = conhecidos.filter((c) => !conhecidos.some((outro) => norm(outro) !== norm(c) && dentro(c, outro)));
  const vez = projetos.findIndex((p) => dentro(pasta, p));
  return vez < 0 ? CORES - 1 : vez % CORES;
}
