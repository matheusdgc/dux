/** De qual organização é cada time, tarefa e pedido. */
import type { Organizacoes, Run, Terminal } from "../tipos";
import { pastaDe, type ItemEspera } from "./espera";
import { isCto, norm, roleName } from "./painel";
import { dentro, liderDe } from "./tarefas";
import { listaCortada, runsDoLider } from "./times";

/** A mais funda das registradas em que a pasta fica. */
const registrada = (pasta: string, { projetos }: Organizacoes) =>
  Object.keys(projetos).filter((p) => dentro(pasta, p)).sort((a, b) => norm(b).length - norm(a).length)[0];

export function orgDaPasta(pasta: string, orgs: Organizacoes): string {
  const p = registrada(pasta, orgs);
  return (p !== undefined && orgs.lista.find((o) => o.id === orgs.projetos[p])?.id) || "pessoal";
}

const daTarefa = (r: Run, orgs: Organizacoes) => orgDaPasta(r.project || r.folder, orgs);
const umaSo = (todas: string[]) => (new Set(todas).size === 1 ? todas[0] : null);

/** A dos runs de mesmo nome: `null` sem nenhum, se são de organizações diferentes ou se pode haver outro fora da lista. */
function orgDosRuns(mesmos: Run[], runs: Run[], orgs: Organizacoes): string | null {
  if (listaCortada(runs)) return null;
  const abertos = mesmos.filter((r) => !r.archived);
  return umaSo((abertos.length ? abertos : mesmos).map((r) => daTarefa(r, orgs)));
}

/** As das tarefas abertas dele, só as de nome `run` se há alguma; sem tarefa, a da pasta dele. Com a lista cortada também: as dele que faltam são as mais antigas. */
function orgsDoLider(lider: Terminal, runs: Run[], all: Terminal[], orgs: Organizacoes, run?: string): string[] {
  const dele = runsDoLider(runs, all, lider), doRun = dele.filter((r) => r.run === run);
  if (dele.length) return (doRun.length ? doRun : dele).map((r) => daTarefa(r, orgs));
  const pasta = pastaDe(lider);
  return pasta ? [orgDaPasta(pasta, orgs)] : [];
}

/** A de um líder. `null` também se as tarefas dele são de mais de uma: ele aparece em todas. */
export const orgDoLider = (lider: Terminal, runs: Run[], all: Terminal[], orgs: Organizacoes) => umaSo(orgsDoLider(lider, runs, all, orgs));

function orgDoTerminal(t: Terminal, runs: Run[], all: Terminal[], orgs: Organizacoes): string | null {
  const lider = isCto(t) ? t : liderDe(t, all);
  // Depois de o núcleo reiniciar, o endereço em `parent` pode ser o de um líder mais novo, que não o abriu.
  const abriu = lider && (lider === t || (lider.state === "live" && (lider.created_ms ?? 0) <= (t.created_ms ?? Infinity)));
  const run = roleName(t.name)?.run, doLider = abriu ? orgsDoLider(lider, runs, all, orgs, run) : [];
  if (doLider.length) return umaSo(doLider);
  const pasta = t.labels["herdr.project"];
  if (pasta) return orgDaPasta(pasta, orgs);
  const doRun = runs.filter((r) => r.run === run);
  if (doRun.length) return orgDosRuns(doRun, runs, orgs);
  // O `cwd` pode ser uma worktree fora do projeto: só vale dentro de uma registrada.
  return t.cwd && registrada(t.cwd, orgs) !== undefined ? orgDaPasta(t.cwd, orgs) : null;
}

/** `null`: não dá para saber. */
export function orgDoItem({ terminal, pendente }: Pick<ItemEspera, "terminal" | "pendente">, runs: Run[], all: Terminal[], orgs: Organizacoes): string | null {
  if (terminal) return orgDoTerminal(terminal, runs, all, orgs);
  // O nome do run e o do papel podem ter hífen: não dá para cortar o texto, e vale o run mais longo que couber.
  const cabem = runs.filter((r) => pendente?.terminal.startsWith(`${r.run}-`));
  const maior = Math.max(0, ...cabem.map((r) => r.run.length));
  return orgDosRuns(cabem.filter((r) => r.run.length === maior), runs, orgs);
}

export const naTela = (org: string | null, { na_tela }: Organizacoes) => org === null || na_tela === null || org === na_tela;

/** O mesmo, para o que é de uma pasta: um time, uma tarefa. Sem ela, não dá para saber. */
export const pastaNaTela = (pasta: string | undefined, orgs: Organizacoes) => naTela(pasta ? orgDaPasta(pasta, orgs) : null, orgs);
