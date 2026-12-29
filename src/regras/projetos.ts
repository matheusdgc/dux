/** O que a tela sabe das pastas de projeto. */
import type { Equipe, Terminal } from "../tipos";
import { comACima, nomeDoProjeto, nomeDoTime } from "./espera";
import { frontOfTeam, LEADERS, leaderTarget, norm, type AlvoLider, type Frente } from "./painel";
import { dentro } from "./tarefas";
import { podeTirar, type Time } from "./times";

const CORES = 8;
/** Cada lista de conhecidos sem as frentes: com muitos times, a conta por letra pesava em cada atualização. */
const principais = new WeakMap<string[], string[]>();

/**
 * Qual das cores é a de um projeto, de 0 a 7: a da vez em que o Dux o conheceu. `pasta` pode ser a de uma frente, que
 * tem a cor do projeto que a contém. A última é também a de quem o Dux não conhece.
 */
export function corDoProjeto(pasta: string, conhecidos: string[]): number {
  const projetos = principais.get(conhecidos) ?? conhecidos.filter((c) => !conhecidos.some((outro) => norm(outro) !== norm(c) && dentro(c, outro)));
  principais.set(conhecidos, projetos);
  const vez = projetos.findIndex((p) => dentro(pasta, p));
  return vez < 0 ? CORES - 1 : vez % CORES;
}

/** Um projeto com time e sem o líder dele. */
export interface SemLider {
  pasta: string;
  /** Como em `Time`. */
  projeto: string;
  /** "cto", "cmo" ou "lider". */
  tipo: string;
  /** O nome dela, só numa frente livre. */
  frente: string;
  /** "CTO", "CMO" ou o nome da frente. */
  rotulo: string;
}

const nomeCurto = (pasta: string, equipes: Equipe[]) => nomeDoProjeto(pasta, null, new Set(equipes.map((e) => norm(e.pasta))));

/** `pastas`: ver `times`. */
export const nomeNaCaixa = (pasta: string, equipes: Equipe[], pastas: string[] = []) => comACima(nomeCurto(pasta, equipes), pasta, [...pastas, ...equipes.map((e) => e.pasta)]);

/** `all`: um líder que não voltou ainda é o do time dele. `tirados` e `pastas`: ver `times`. */
export function semLider(equipes: Equipe[], all: Terminal[], tirados: Record<string, number>, pastas?: string[]): SemLider[] {
  return equipes.flatMap(({ pasta, time }) => {
    const dela = frontOfTeam(time);
    if (!dela || norm(pasta) in tirados || leaderTarget(all, pasta, dela, dela.kind, dela.front).open) return [];
    return [{ pasta, projeto: nomeNaCaixa(pasta, equipes, pastas), tipo: dela.kind, frente: dela.front ?? "", rotulo: dela.front ?? dela.kind.toUpperCase() }];
  });
}

/** O alvo de uma frente a partir do projeto que contém `pasta`; nada se ela não é a subpasta dessa frente. */
const peloProjeto = (pasta: string, { kind, front }: Frente, equipes: Equipe[]) =>
  equipes.map((e) => leaderTarget<Terminal>([], e.pasta, frontOfTeam(e.time), kind, front)).find((alvo) => alvo.parent && norm(alvo.folder) === norm(pasta));

/** Onde abre o líder de um time que está sem ele. */
export const alvoDoTime = ({ pasta, tipo: kind, frente: front }: SemLider, equipes: Equipe[]): AlvoLider<Terminal> =>
  peloProjeto(pasta, { kind, front }, equipes) ?? leaderTarget([], pasta, { kind, front }, kind, front);

/** Sem as pastas que são só uma frente de outro projeto da lista: a linha dele já as abre. */
export const projetosDaCaixa = (equipes: Equipe[]): Equipe[] => equipes.filter(({ pasta, time }) => {
  const dela = frontOfTeam(time);
  return !dela || !peloProjeto(pasta, dela, equipes);
});

/** Os times da tela, com a `vaga` em cada um que está sem líder; os que não têm grupo entram no fim. */
export function comSemLider(times: Time[], sem: SemLider[]): Time[] {
  const vagas = new Map<Time, SemLider>(), novos: Time[] = [];
  for (const vaga of sem) {
    const { pasta, projeto, tipo, rotulo } = vaga;
    const daPasta = times.filter((t) => norm(t.pasta) === norm(pasta));
    // Sem quem gravasse o líder, o grupo não tem tipo ou, numa frente livre, tem "Líder".
    const dele = daPasta.find((t) => t.tipo === rotulo) ?? daPasta.find((t) => !t.lider && (t.tipo === null || (tipo === "lider" && t.tipo === LEADERS.lider)));
    if (!dele) novos.push({ chave: `${norm(pasta)}|${rotulo}`, nome: nomeDoTime(projeto, rotulo), projeto, tipo: rotulo, pasta, tiravel: podeTirar(pasta, times), cartoes: [], vistas: [], vaga });
    // As tarefas podem ser de um líder que está noutra pasta.
    else if (!dele.lider) vagas.set(dele, vaga);
  }
  return [...times.map((t) => (vagas.has(t) ? { ...t, vaga: vagas.get(t) } : t)), ...novos];
}

/** Um que tem tarefas a mostrar continua como antes de o Dux saber abrir líderes. */
export const estadoSemLider = (t: Time) => (t.vaga && !t.cartoes.length && !t.vistas.length ? "sem líder" : "líder fechado");
