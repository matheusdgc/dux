/** O líder que está aberto e ainda não tem o agente: o Dux ligou o núcleo, ou ele acabou de abrir. */
import type { Terminal, Volta } from "../tipos";
import { lideresVivos } from "./espera";

export type SemAgente = "voltando…" | "abrindo…" | "não voltou";

/** O `erro` de quando o script só demora, igual ao de `volta.rs`: ele ainda roda, e o núcleo recusa trazer um líder só. */
export const DEMORANDO = "O Herdr está demorando para trazer os líderes.";

/** Quanto um agente pode levar para abrir. */
const ABRE = 2 * 60_000;

/** O maior prazo que o núcleo dá. */
const PRAZO = 3 * 60_000;

/** O Dux está trazendo os líderes, ou eles ainda têm prazo; um maior que o do núcleo é de antes de acertarem o relógio. `null`: o núcleo ainda não disse. */
export const voltando = (volta: Volta | null, agora: number): boolean => !volta || volta.rodando || (agora < volta.ate_ms && volta.ate_ms - agora <= PRAZO);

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

/** O `nucleo_ms` do mesmo núcleo muda um pouco a cada conexão. */
const FOLGA = 5_000;

/** De antes deste núcleo, ou ainda não se sabe: a hora em que ele abriu não diz nada do que ele espera agora. */
export function deAntes({ created_ms, turn }: Terminal, volta: Volta | null): boolean {
  if (!volta) return true;
  // Sem a hora do núcleo, um que já trabalhou não parou ao abrir.
  return volta.nucleo_ms === null ? !!turn : created_ms! < volta.nucleo_ms - FOLGA;
}

export const mesmaVolta = (a: Volta | null, b: Volta | null) =>
  !!a && !!b && a.rodando === b.rodando && a.ate_ms === b.ate_ms && a.erro === b.erro
  && (a.nucleo_ms === b.nucleo_ms || (a.nucleo_ms !== null && b.nucleo_ms !== null && Math.abs(a.nucleo_ms - b.nucleo_ms) <= FOLGA));

/** Por que não dá para escrever a estes líderes, todos sem agente. */
export function motivoSemAgente(estados: SemAgente[]): string {
  const varios = estados.length > 1;
  if (estados.every((e) => e === "não voltou")) return varios ? "Os líderes não voltaram." : "O líder não voltou.";
  return varios ? "Espere os líderes voltarem." : "Espere o líder voltar.";
}
