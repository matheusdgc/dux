/** O líder que está aberto e ainda não tem o agente: o Dux ligou o núcleo, ou ele acabou de abrir. */
import type { Terminal, Volta } from "../tipos";
import { lideresVivos } from "./espera";

export type SemAgente = "voltando…" | "abrindo…" | "não voltou";

/** Quanto um agente pode levar para abrir. */
const ABRE = 2 * 60_000;

/** O Dux está trazendo os líderes, ou eles ainda têm prazo. `null`: o núcleo ainda não disse. */
export const voltando = (volta: Volta | null, agora: number): boolean => !volta || volta.rodando || agora < volta.ate_ms;

/**
 * Endereço → estado, só dos líderes vivos, sem `status` e fora de `esperando`. `agora` em ms.
 * `retomando`: os endereços dos que a pessoa mandou trazer.
 */
export function semAgente(all: Terminal[], esperando: Set<string>, volta: Volta | null, retomando: Set<string>, agora: number): Map<string, SemAgente> {
  const estado = ({ address, created_ms }: Terminal): SemAgente =>
    retomando.has(address) || voltando(volta, agora) ? "voltando…"
    : created_ms !== null && agora - created_ms < ABRE ? "abrindo…"
    : "não voltou";
  return new Map(lideresVivos(all).filter((t) => !t.status && !esperando.has(t.address)).map((t) => [t.address, estado(t)]));
}

/** De antes deste núcleo: a hora em que ele abriu não diz nada do que ele espera agora. `null`: não se sabe. */
export const deAntes = ({ created_ms }: Terminal, volta: Volta | null): boolean | null =>
  created_ms === null || !volta || volta.nucleo_ms === null ? null : created_ms < volta.nucleo_ms;

/** Por que não dá para escrever a estes líderes, todos sem agente. */
export function motivoSemAgente(estados: SemAgente[]): string {
  const varios = estados.length > 1;
  if (estados.every((e) => e === "não voltou")) return varios ? "Os líderes não voltaram." : "O líder não voltou.";
  return varios ? "Espere os líderes voltarem." : "Espere o líder voltar.";
}
