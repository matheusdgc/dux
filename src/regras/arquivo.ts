/** O que pode ir para o arquivo e o que já está nele. */
import type { Organizacoes, Pendente, Run, Terminal } from "../tipos";
import { comACima, nomeDoProjeto, semEscolha } from "./espera";
import { pastaNaTela } from "./organizacoes";
import { norm, roleLabel } from "./painel";
import { agrupar, chaveDoCartao, seguradas, vivosDoRun, type ContextoTarefa } from "./tarefas";
import { dicaDoRun, nomeDoRun, type CartaoTime } from "./times";

/** Quantas arquivadas o herdr-runs devolve, de todos os projetos juntos. */
export const MAXIMO_DE_ARQUIVADAS = 20;

/** O `herdr-delegate` espera um limite voltar por no máximo 8 dias, em segundos. */
const ESPERA_MAXIMA = 8 * 86400;
/** Se alguém ainda espera a resposta. A pergunta já respondida pode ficar no disco para sempre, se quem perguntou fechou antes de ler. */
const aberta = (p: Pendente, agora: number) => semEscolha(p) || (p.escolha === "esperar" && !(agora - p.em > ESPERA_MAXIMA));

/** Por que não arquivar, com as frases do `quem_trabalha` do núcleo. Ele confere de novo no clique, e sabe mais: aqui não se vê um papel chamado que ainda não tem terminal. */
export function porqueNaoArquiva({ runs }: CartaoTime, all: Terminal[] | null, ctx: ContextoTarefa, conectado: boolean): string | undefined {
  if (!conectado || !all) return "Sem conexão com o Herdr, não dá para saber se alguém trabalha nela.";
  const perguntas = ctx.pendentes.filter((p) => aberta(p, ctx.agora));
  for (const run of runs) {
    const vivos = vivosDoRun(all, run);
    for (const x of run.roles) {
      const vivo = vivos[x.role], parado = vivo?.status === "idle" || vivo?.status === "done";
      if (!vivo || (x.fresh && (parado || !vivo.status))) continue;
      if (vivo.status === "blocked" || vivo.status === "error" || ctx.esperando.has(vivo.address)) return `${roleLabel(x)} espera você nela.`;
      return `${roleLabel(x)} ${parado ? "parou sem entregar. Feche o terminal dele para arquivar." : "está trabalhando nela."}`;
    }
    const segurado = run.roles.find((x) => seguradas(run, x, perguntas).length);
    if (segurado) return `${roleLabel(segurado)} espera um modelo nela.`;
  }
}

export interface Arquivada {
  /** A mesma do cartão que ela era. */
  chave: string;
  runs: Run[];
  nome: string;
  dica: string;
  /** O projeto. */
  time: string;
  /** A última mudança nela, em segundos. */
  em: number | null;
}

/** Uma por cartão, a mais nova primeiro. `pastas`: ver `times`. */
export function arquivadas(runs: Run[], orgs: Organizacoes, pastas: string[]): Arquivada[] {
  const conhecidas = new Set(pastas.map(norm));
  return agrupar(runs.filter((r) => r.archived && !r.fora_do_limite && pastaNaTela(r.project || r.folder, orgs))).map((runs) => {
    const pasta = runs[0].project || runs[0].folder;
    return {
      chave: chaveDoCartao(runs[0]), runs, nome: nomeDoRun(runs[0]), dica: dicaDoRun(runs[0]),
      time: comACima(nomeDoProjeto(pasta, null, conhecidas), pasta, pastas), em: Math.max(...runs.map((r) => r.mtime)) || null,
    };
  }).sort((a, b) => (b.em ?? 0) - (a.em ?? 0));
}
