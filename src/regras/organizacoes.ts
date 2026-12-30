/** De qual organização é cada time, tarefa e pedido. */
import type { Organizacoes, Run, Terminal } from "../tipos";
import { pastaDe, type ItemEspera } from "./espera";
import { isCto, norm, roleName } from "./painel";
import { dentro, liderDe } from "./tarefas";
import { listaCortada } from "./times";

/** A mais funda das registradas em que a pasta fica. */
const registrada = (pasta: string, { projetos }: Organizacoes) =>
  Object.keys(projetos).filter((p) => dentro(pasta, p)).sort((a, b) => norm(b).length - norm(a).length)[0];

export function orgDaPasta(pasta: string, orgs: Organizacoes): string {
  const p = registrada(pasta, orgs);
  return (p !== undefined && orgs.lista.find((o) => o.id === orgs.projetos[p])?.id) || "pessoal";
}

/** A dos runs de mesmo nome: `null` sem nenhum, se são de organizações diferentes ou se pode haver outro fora da lista. */
function orgDosRuns(mesmos: Run[], runs: Run[], orgs: Organizacoes): string | null {
  if (listaCortada(runs)) return null;
  const abertos = mesmos.filter((r) => !r.archived);
  const todas = new Set((abertos.length ? abertos : mesmos).map((r) => orgDaPasta(r.project || r.folder, orgs)));
  return todas.size === 1 ? [...todas][0] : null;
}

function orgDoTerminal(t: Terminal, runs: Run[], all: Terminal[], orgs: Organizacoes): string | null {
  const lider = isCto(t) ? t : liderDe(t, all);
  // Depois de o núcleo reiniciar, o endereço em `parent` pode ser o de um líder mais novo, que não o abriu.
  const abriu = lider && (lider === t || (lider.state === "live" && (lider.created_ms ?? 0) <= (t.created_ms ?? Infinity)));
  const dele = abriu ? pastaDe(lider) : "";
  const pasta = dele || t.labels["herdr.project"];
  if (pasta) return orgDaPasta(pasta, orgs);
  const run = roleName(t.name)?.run, doRun = runs.filter((r) => r.run === run);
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
