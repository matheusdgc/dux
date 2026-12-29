/** O que a tela sabe das pastas de projeto. */
import type { Equipe, Terminal } from "../tipos";
import { nomeDoProjeto, nomeDoTime } from "./espera";
import { frontOfTeam, LEADERS, leaderTarget, norm, type AlvoLider, type Frente } from "./painel";
import { dentro } from "./tarefas";
import { podeTirar, type Time } from "./times";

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

/** "site, em clienteB" se outra de `todas` também se chama "site": sobe até a pasta que as separa. */
function comACima(nome: string, pasta: string, todas: string[]): string {
  const partes = pasta.split(/[\\/]/).filter(Boolean), n = nome.split("/").length;
  const fim = (p: string, k: number) => norm(p).split("/").filter(Boolean).slice(-k).join("/");
  const repete = (k: number) => todas.some((outra) => norm(outra) !== norm(pasta) && fim(outra, k) === fim(pasta, k));
  if (partes.length <= n || !repete(n)) return nome;
  let k = n + 1;
  while (k < partes.length && repete(k)) k++;
  return `${nome}, em ${partes.slice(-k, -n).join("/")}`;
}

export const nomeNaCaixa = (pasta: string, equipes: Equipe[]) => comACima(nomeCurto(pasta, equipes), pasta, equipes.map((e) => e.pasta));

/** Os times da tela, com a pasta de cima no nome dos que ficariam iguais. */
export function comPastaDeCima(times: Time[], equipes: Equipe[]): Time[] {
  const todas = [...equipes, ...times].map((x) => x.pasta);
  return times.map((t) => {
    const projeto = comACima(t.projeto, t.pasta, todas);
    return projeto === t.projeto ? t : { ...t, projeto, nome: projeto + t.nome.slice(t.projeto.length), nomeCurto: t.nome };
  });
}

/** `all`: um líder que não voltou ainda é o do time dele. `tirados`: ver `times`. */
export function semLider(equipes: Equipe[], all: Terminal[], tirados: Record<string, number>): SemLider[] {
  return equipes.flatMap(({ pasta, time }) => {
    const dela = frontOfTeam(time);
    if (!dela || norm(pasta) in tirados || leaderTarget(all, pasta, dela, dela.kind, dela.front).open) return [];
    return [{ pasta, projeto: nomeCurto(pasta, equipes), tipo: dela.kind, frente: dela.front ?? "", rotulo: dela.front ?? dela.kind.toUpperCase() }];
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
    // Sem quem gravasse o líder, o grupo tem só o nome do projeto ou, numa frente livre, "Líder".
    const nomes = (t: Time) => [nomeDoTime(t.projeto, rotulo), ...(t.lider ? [] : [t.projeto, ...(tipo === "lider" ? [nomeDoTime(t.projeto, LEADERS.lider)] : [])])];
    const dele = daPasta.find((t) => t.nome === nomes(t)[0]) ?? daPasta.find((t) => nomes(t).includes(t.nome));
    if (!dele) novos.push({ chave: `${norm(pasta)}|${rotulo}`, nome: nomeDoTime(projeto, rotulo), projeto, pasta, tiravel: podeTirar(pasta, times), cartoes: [], vistas: [], vaga });
    // As tarefas podem ser de um líder que está noutra pasta.
    else if (!dele.lider) vagas.set(dele, vaga);
  }
  return [...times.map((t) => (vagas.has(t) ? { ...t, vaga: vagas.get(t) } : t)), ...novos];
}

/** Um que tem tarefas a mostrar continua como antes de o Dux saber abrir líderes. */
export const estadoSemLider = (t: Time) => (t.vaga && !t.cartoes.length && !t.vistas.length ? "sem líder" : "líder fechado");
