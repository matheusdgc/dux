/** O que cada papel de uma tarefa entregou, do jeito que a pessoa lê. */
import type { Papel, Run } from "../tipos";
import { quando } from "./datas";

export interface Retorno {
  papel: Papel;
  texto: string;
  /** Quando o relatório foi gravado, em segundos; falta se não dá para saber. */
  em?: number;
  /** Chegou depois da última visita. */
  novo: boolean;
  /** `false`: o papel foi chamado de novo depois dele, então ele é de uma rodada anterior. */
  atual: boolean;
}

export const ANTERIOR = "rodada anterior";

/** A hora de um retorno, sempre dita: sem ela, a pessoa não saberia se ele é velho. `agora` em ms. */
export const horaDe = ({ em }: Pick<Retorno, "em">, agora: number) => (em === undefined ? "sem hora" : quando(em, agora / 1000));

const LETRAS = 200;
/** Quanto o relógio de um disco de rede pode estar adiantado, em segundos. Mais que isso, a hora dele não diz nada. */
const ADIANTADO = 60;
const ITEM = /^\s*(?:[-*+]|\d+[.)])(?:\s+|$)(?:\[[ xX]\]\s+)?/;

/** Uma linha sem as marcas do Markdown. Vazia se ela é só marca, um título ou de uma tabela, que solta não diz nada. */
function limpa(linha: string): string {
  if (/^\s*(#{1,6}(\s|$)|([-*_]\s*){3,}$|\|)/.test(linha)) return "";
  // shortcut: só o começo de uma linha enorme, bem mais do que cabe na tela.
  return linha.slice(0, 1000)
    .replace(ITEM, "").replace(/^\s*(>\s*)+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    // Só em volta de um trecho com espaço ou pontuação por fora: `2 * 3` e `__init__.py` ficam.
    .replace(/(?<![\p{L}\d*_])(\*\*|__|\*|_)(?=\S)(.+?)(?<=\S)\1(?![\p{L}\d*_]|\.\w)/gu, "$2")
    .replace(/\s+/g, " ").trim();
}

/** As linhas com substância num texto só, sem as marcas do Markdown. */
export function corrido(linhas: string[]): string {
  let texto = "", cerca = "";
  for (const linha of linhas) {
    // Um bloco de código, com as linhas de dentro. O começo que o herdr-runs manda pode cortar o fim dele.
    const marca = /^\s*(```|~~~)/.exec(linha)?.[1] ?? "";
    if (cerca || marca) {
      if (!cerca) cerca = marca;
      else if (marca === cerca) cerca = "";
      continue;
    }
    const nova = limpa(linha);
    if (!nova) continue;
    // Dois itens de uma lista não são uma frase só.
    const ponto = texto && ITEM.test(linha) && !/[.,;:!?…]$/.test(texto) ? "." : "";
    texto += `${ponto}${texto && " "}${nova}`;
  }
  return texto;
}

/** As primeiras linhas com substância, até umas 200 letras. */
function resumir(linhas: string[]): string {
  const texto = corrido(linhas), letras = [...texto];
  if (letras.length <= LETRAS) return texto || "Entregou o relatório.";
  // Um a mais: se a letra seguinte é um espaço, a última palavra coube inteira.
  const corte = letras.slice(0, LETRAS + 1).join("").replace(/\s+\S*$/, "");
  return `${[...corte].slice(0, LETRAS).join("")}…`;
}

/** Só o de um papel que tem relatório. `desde` e `agora` em segundos. */
export function retorno(papel: Papel, desde: number, agora: number): Retorno | undefined {
  if (!papel.report) return undefined;
  const em = papel.report_em !== undefined && papel.report_em <= agora + ADIANTADO ? papel.report_em : undefined;
  // O script muda sem o Dux: um começo estranho não pode esconder a tarefa.
  const linhas = (Array.isArray(papel.excerpt) ? papel.excerpt : []).filter((l) => typeof l === "string");
  return { papel, texto: resumir(linhas), em, novo: em !== undefined && em > desde, atual: papel.fresh };
}

/** Do mais novo ao mais velho; os sem hora no fim. `antes`: por `dir`, o `desde` das tarefas que têm outro. */
export const retornos = (runs: Run[], desde: number, agora: number, antes: Record<string, number> = {}): Retorno[] =>
  runs.flatMap((r) => r.roles.flatMap((x) => retorno(x, antes[r.dir] ?? desde, agora) ?? [])).sort((a, b) => (b.em ?? 0) - (a.em ?? 0));
