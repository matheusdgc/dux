/** O líder que está aberto e ainda não tem o agente: o Dux ligou o núcleo, ou ele acabou de abrir. */
import type { Conexao, Motor, Terminal, Volta } from "../tipos";
import { lideresVivos } from "./espera";

/** O último é só do motor do Dux, onde ninguém é trazido de volta: o agente abriu e não contou nada. */
export type SemAgente = "voltando…" | "abrindo…" | "não voltou" | "não avisa o estado";

/** Espelho de `motor_de`, em `motores.rs`. Todos os outros endereços são do Herdr. */
export const doMotorDoDux = (address: string): boolean => /^d\d+$/.test(address);

/** Um agente que está abrindo já vale como aberto, como em `aberto`, de `projetos.rs`. */
export const aberto = ({ state }: Terminal): boolean => state === "live" || state === "starting";
/** Espelho de `VIGIA`, em `motores.rs`: o aviso do Windows que os scripts do time deixam aberto. Não é um agente. */
export const eVigia = ({ name }: Terminal): boolean => name === "herdr-watch";
const temDoMotor = (terminais: Terminal[] | null) => !!terminais?.some((t) => aberto(t) && doMotorDoDux(t.address));
const temDoHerdr = (terminais: Terminal[] | null) => !!terminais?.some((t) => aberto(t) && !doMotorDoDux(t.address));

interface OsDois { conexao: Conexao | null; motor: Motor | null; semHerdr?: boolean }
/** Espelho de `sem_herdr`, em `painel.rs`: com a opção ligada, um Herdr que não está no computador não faz falta. Com um agente dele na última lista, é uma atualização. */
export const semHerdrNoPC = ({ conexao, motor, terminais }: OsDois & { terminais: Terminal[] | null }): boolean => !!motor?.ligado && !!conexao?.falta && !temDoHerdr(terminais);

/** Se o motor deste terminal responde; `undefined` antes de se saber. A queda de um não é a do outro. Um Herdr que não faz falta responde: não há ninguém nele. */
export const responde = (address: string, { conexao, motor, semHerdr }: OsDois): boolean | undefined => (doMotorDoDux(address) ? motor ? motor.erro === null : undefined : semHerdr || conexao?.ok);

interface Listas { terminais: Terminal[] | null; motor: Motor | null; herdrLido: boolean }
/** Se o motor deste endereço já disse quem tem. Antes disso, quem falta em `terminais` pode só não ter chegado. */
export const leu = (address: string, { terminais, motor, herdrLido }: Listas): boolean => !!terminais && (doMotorDoDux(address) ? motor?.lido !== false : herdrLido);

/** O motor do Dux não responde, e há um agente dele, ou não se sabe se há. Sem nenhum, a queda só interessa em Configurações. */
export const semMotor = ({ motor, terminais }: { motor: Motor | null; terminais: Terminal[] | null }): boolean =>
  !!motor?.erro && (!motor.lido || temDoMotor(terminais));

/** De quais agentes falar quando um dos dois cai: só dos dele, se há algum do outro. */
export function dosAgentes(dux: { motor: Motor | null; terminais: Terminal[] | null; herdrCaiu: boolean }): string {
  const doDux = semMotor(dux);
  return dux.herdrCaiu && !doDux && temDoMotor(dux.terminais) ? "dos agentes do Herdr" : doDux && !dux.herdrCaiu && temDoHerdr(dux.terminais) ? "dos agentes do motor do Dux" : "dos agentes";
}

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
  const estado = ({ address, created_ms }: Terminal): SemAgente => {
    const dux = doMotorDoDux(address);
    return !dux && (retomando.has(address) || voltando(volta, agora)) ? "voltando…"
      : created_ms !== null && agora - created_ms < ABRE ? "abrindo…"
      : dux ? "não avisa o estado" : "não voltou";
  };
  return new Map(lideresVivos(all).filter((t) => !t.status && !esperando.has(t.address)).map((t) => [t.address, estado(t)]));
}

/** O `nucleo_ms` do mesmo núcleo muda um pouco a cada conexão. */
const FOLGA = 5_000;

/** De antes deste núcleo, ou ainda não se sabe: a hora em que ele abriu não diz nada do que ele espera agora. */
export function deAntes({ address, created_ms, turn }: Terminal, volta: Volta | null): boolean {
  // `volta` é do núcleo do Herdr.
  if (doMotorDoDux(address)) return false;
  if (!volta) return true;
  // Sem a hora do núcleo, um que já trabalhou não parou ao abrir.
  return volta.nucleo_ms === null ? !!turn : created_ms! < volta.nucleo_ms - FOLGA;
}

export const mesmaVolta = (a: Volta | null, b: Volta | null) =>
  !!a && !!b && a.rodando === b.rodando && a.ate_ms === b.ate_ms && a.erro === b.erro
  && (a.nucleo_ms === b.nucleo_ms || (a.nucleo_ms !== null && b.nucleo_ms !== null && Math.abs(a.nucleo_ms - b.nucleo_ms) <= FOLGA));

/** Por que não dá para escrever a estes líderes, todos sem agente. */
export function motivoSemAgente(estados: SemAgente[]): string {
  // Só esperar por quem ainda pode voltar solta o botão.
  const voltam = estados.filter((e) => e !== "não avisa o estado");
  if (!voltam.length) return estados.length > 1 ? "Estes agentes não avisam o que estão fazendo. Fale com eles pelo terminal." : "Este agente não avisa o que está fazendo. Fale com ele pelo terminal.";
  const varios = voltam.length > 1;
  if (voltam.every((e) => e === "não voltou")) return varios ? "Os líderes não voltaram." : "O líder não voltou.";
  return varios ? "Espere os líderes voltarem." : "Espere o líder voltar.";
}
