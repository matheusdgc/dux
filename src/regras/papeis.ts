/** O estado de cada papel de uma tarefa, o mesmo em todos os blocos. */
import type { Papel, Run, Terminal } from "../tipos";
import { failWord, verdictFails, type PapelVivo } from "./painel";
import { situacaoDaTarefa } from "./pedidos";
import { ANTERIOR } from "./retornos";
import { estadoPapel, vivosDoRun, type ContextoTarefa } from "./tarefas";

/** Um papel de uma das tarefas de um cartão. `role` e `phase` são o que `phases` lê. */
export interface PapelDoCartao {
  role: string;
  phase: string;
  papel: Papel;
  run: Run;
  vivo?: PapelVivo;
}

/** Os de todos os runs, do run mais novo ao mais velho. */
export const papeisDe = (runs: Run[], all: Terminal[]): PapelDoCartao[] =>
  [...runs].sort((a, b) => b.mtime - a.mtime).flatMap((run) => {
    const vivos = vivosDoRun(all, run);
    return run.roles.map((papel) => ({ role: papel.role, phase: papel.phase, papel, run, vivo: vivos[papel.role] }));
  });

/** Um papel que está em mais de um run aparece uma vez: onde espera a pessoa; senão, onde trabalha, onde ficou para depois (`ficou`) ou no mais novo. `papeis`: os de `papeisDe`. */
export const umPorPapel = (papeis: PapelDoCartao[], all: Terminal[], ctx: ContextoTarefa, ficou: (p: PapelDoCartao) => boolean = () => false): PapelDoCartao[] =>
  [...new Set(papeis.map((p) => p.role))].map((role) => {
    const dele = papeis.filter((p) => p.role === role);
    if (dele.length === 1) return dele[0];
    const cores = dele.map((p) => faseDoPapel(p, all, ctx)[0]);
    return dele.find((p, i) => cores[i] === "espera" && !ficou(p)) ?? dele[cores.indexOf("roda")] ?? dele[cores.indexOf("espera")] ?? dele[0];
  });

/** A cor do traço de um papel e o estado dele por escrito. */
export function faseDoPapel({ papel, run, vivo }: PapelDoCartao, all: Terminal[], ctx: ContextoTarefa): [cor: string, estado: string] {
  const escrito = estadoPapel(papel, run.archived ? undefined : vivo, ctx.esperando);
  // As regras de uma tarefa, como se ela só tivesse ele: elas sabem também de quem está segurado, sem terminal.
  const { estado } = situacaoDaTarefa({ ...run, roles: [papel], refazendo: null }, all, ctx);
  if (estado === "Esperando você") return ["espera", "esperando você"];
  if (escrito === "trabalhando") return ["roda", escrito];
  const reprovou = failWord(papel);
  if (reprovou) return ["ruim", reprovou];
  if (papel.fresh) return verdictFails(papel.verdict) ? ["falta", `reprovou na ${ANTERIOR}`] : ["ok", escrito];
  // Com outro papel ainda trabalhando, a vez deste pode não ter chegado.
  return estado === "Falhou" && situacaoDaTarefa(run, all, ctx).estado === "Falhou" ? ["ruim", "parou sem entregar"] : ["falta", escrito];
}
