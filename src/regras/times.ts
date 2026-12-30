/** Os times que a pessoa vê: cada líder com as tarefas dele. */
import type { Run, Terminal } from "../tipos";
import { comACima, lideresVivos, nomeDoProjeto, nomeDoTime, pastaDe, type Lider } from "./espera";
import { leaderKind, leaderType, LEADERS, norm } from "./painel";
import type { SemLider } from "./projetos";
import { retornos, type Retorno } from "./retornos";
import {
  cartoes, chaveDoCartao, dentro, desdeUltimaVisita, estadoCartao, estadoVivo, type ContextoTarefa, type EstadoTarefa, type SituacaoTarefa,
} from "./tarefas";

export interface CartaoTime {
  /** A mesma enquanto a tarefa existir. */
  chave: string;
  /** A base primeiro, depois os complementos. */
  runs: Run[];
  situacao: SituacaoTarefa & { run: Run };
  /** De todos os runs, do mais novo ao mais velho. */
  retornos: Retorno[];
  /** Quem delegou já fechou, e a tarefa está com outro líder do mesmo time. */
  liderFechado: boolean;
}

export interface Time {
  chave: string;
  /** "loja (CTO)", "loja/marketing (CMO)" ou, com outro projeto de mesmo nome, "site, em clienteB (CTO)". */
  nome: string;
  /** O mesmo, sem o líder. */
  projeto: string;
  /** "CTO", "CMO" ou o nome da frente; `null` se ninguém gravou quem delegou. */
  tipo: string | null;
  /** A do projeto, como veio. */
  pasta: string;
  /** Ver `podeTirar`. */
  tiravel: boolean;
  /** Vivo; sem ele, o líder deste time fechou. */
  lider?: Terminal;
  /** O time está montado e sem líder: dá para abrir um. Ver `comSemLider`. */
  vaga?: SemLider;
  cartoes: CartaoTime[];
  /** As entregas que a pessoa já viu, da mais nova à mais velha. */
  vistas: CartaoTime[];
}

/** Quantas tarefas não arquivadas o herdr-runs devolve, de todos os projetos juntos: com tantas, pode haver outras. */
export const MAXIMO_DE_TAREFAS = 8;
/** Pode haver tarefas mais antigas fora de `runs`. As guardadas têm outro limite, e não esperam ninguém. */
export const listaCortada = (runs: Run[]) => runs.filter((r) => !r.archived).length >= MAXIMO_DE_TAREFAS;

/** Na ordem do resumo e, depois do que tem retorno novo, dos cartões. */
const ESTADOS: [EstadoTarefa, string, string][] = [
  ["Esperando você", "esperando você", "esperando você"],
  ["Falhou", "falhou", "falharam"],
  ["Refazendo", "refazendo", "refazendo"],
  ["Em revisão", "em revisão", "em revisão"],
  ["Rodando", "rodando", "rodando"],
  ["Entregue", "entregue", "entregues"],
];
const ordem = (c: CartaoTime) => ESTADOS.findIndex(([estado]) => estado === c.situacao.estado);

const contar = (n: number, um: string, varios: string) => (n ? [`${n} ${n === 1 ? um : varios}`] : []);
/** ["3 novos", "1 falhou", "2 entregues"]: os retornos novos e as tarefas em cada estado, sem o pedido que ficou para depois. */
export const resumo = (lista: CartaoTime[], paraDepois: (c: CartaoTime) => boolean = () => false) => [
  ...contar(lista.flatMap((c) => c.retornos).filter((r) => r.novo).length, "novo", "novos"),
  ...ESTADOS.flatMap(([estado, um, varios]) => contar(lista.filter((c) => c.situacao.estado === estado && !(estado === "Esperando você" && paraDepois(c))).length, um, varios)),
];

interface Dono {
  pasta: string;
  /** "CTO", "CMO" ou o nome da frente; `null` se ninguém gravou quem delegou. */
  tipo: string | null;
  lider?: Terminal;
  fechado: boolean;
}

const terminou = ({ situacao: { estado } }: CartaoTime) => estado === "Entregue" || estado === "Falhou";

/** Uma tarefa ou o próprio líder espera a pessoa. `esperando`: o de `ContextoTarefa`. */
const timeEspera = ({ lider, cartoes }: Pick<Time, "lider" | "cartoes">, esperando: Set<string>) =>
  cartoes.some((c) => c.situacao.estado === "Esperando você") || (!!lider && estadoVivo(lider, esperando) === "esperando você");

/** O nome de uma tarefa na tela. */
export const nomeDoRun = (r: Run) => r.sigla ?? r.objetivo ?? r.run;
/** O que o mouse em cima do nome diz: a sigla sozinha não conta o que a tarefa entrega. */
export const dicaDoRun = (r: Run) => [nomeDoRun(r), r.sigla && (r.descricao ?? r.objetivo)].filter(Boolean).join("\n");

/** O run de uma tarefa que está segurada, que só diz `<run>-<papel>`. Nada se dois projetos têm, ou podem ter, uma com este nome. */
export function runDaSegurada(terminal: string, runs: Run[]): Run | undefined {
  if (listaCortada(runs)) return undefined;
  const donos = runs.filter((r) => !r.archived && r.roles.some((x) => `${r.run}-${x.role}` === terminal));
  return donos.length === 1 ? donos[0] : undefined;
}

/** O time e a tarefa de uma que está segurada. Ver `runDaSegurada`. */
export function donoDaSegurada(terminal: string, runs: Run[], all: Terminal[], ctx: ContextoTarefa, pastas?: string[]): { time: string; tarefa: string } | undefined {
  const run = runDaSegurada(terminal, runs);
  const time = run && times(runs, all, 0, ctx, [], {}, pastas).find((t) => [...t.cartoes, ...t.vistas].some((c) => c.runs.includes(run)));
  return time && { time: time.nome, tarefa: nomeDoRun(run) };
}

/** Dá para tirar o projeto da lista: nem nele nem numa subpasta direta, onde ficam as frentes, há um líder vivo ou uma tarefa por terminar. */
export const podeTirar = (pasta: string, lista: Time[]) =>
  !!pasta && !lista.some((t) => (t.lider || !t.cartoes.every(terminou)) && [norm(t.pasta), norm(t.pasta).replace(/\/[^/]*$/, "")].includes(norm(pasta)));

/** Como o `lider_dentro` do núcleo: em qualquer profundidade, e também o de outro time. */
export const liderDentro = (pasta: string, all: Terminal[]) => lideresVivos(all).some((t) => dentro(pastaDe(t), pasta));

/**
 * De que time é um cartão. O painel usa `ctoOfProject`, que aceita um líder de qualquer subpasta e de qualquer
 * frente: aqui o CMO de `loja/marketing` ficaria com as tarefas da loja.
 */
function donoDe(card: Run[], all: Terminal[], lideres: Terminal[]): Dono {
  const { cto: gravado, project, folder } = card.find((r) => r.cto?.address || r.cto?.name) ?? card[0];
  const cto = gravado ?? {};
  const pasta = project || folder;
  // Depois de o núcleo reiniciar, o endereço pode ser o de outro.
  const gravou = (t: Terminal) => t.address === cto.address && (!cto.name || !t.name || t.name === cto.name);
  const dele = lideres.find(gravou);
  if (dele) return { pasta, tipo: leaderKind(dele), lider: dele, fechado: false };
  // Um que terminou ainda pode estar na lista, com o rótulo da frente; o nome só diz o tipo.
  const tipo = leaderKind(all.find(gravou) ?? {}) ?? leaderKind({ name: cto.name });
  const lider = lideres.find((t) => norm(pastaDe(t)) === norm(pasta)
    && (!tipo || leaderKind(t) === tipo || (tipo === LEADERS.lider && leaderType(t) === "lider")));
  return { pasta, tipo: lider ? leaderKind(lider) : tipo, lider, fechado: !!(cto.address || cto.name) };
}

/** As tarefas abertas que Times dá a este líder. */
export function runsDoLider(runs: Run[], all: Terminal[], lider: Terminal): Run[] {
  const lideres = lideresVivos(all);
  return cartoes(runs).filter((card) => donoDe(card, all, lideres).lider?.address === lider.address).flat();
}

/**
 * `desde` e `ctx.agora` em segundos: as entregas até `desde` já foram vistas, menos as de `emAndamento`. `tirados`: os
 * projetos que a pessoa tirou da lista, por `norm`, e quando, em ms. `pastas`: as de todos os projetos que o Dux conhece, para
 * separar dois de mesmo nome mesmo com um deles fora da lista. `antes`: ver `retornos`.
 */
export function times(
  runs: Run[], all: Terminal[], desde: number, ctx: ContextoTarefa, emAndamento: string[] = [], tirados: Record<string, number> = {}, pastas: string[] = [], antes?: Record<string, number>,
): Time[] {
  const lideres = lideresVivos(all);
  const todos = cartoes(runs);
  const donos = new Map(todos.map((card) => [card, donoDe(card, all, lideres)]));
  const conhecidas = new Set([...[...donos.values()].map((d) => d.pasta), ...lideres.map(pastaDe)].map(norm));

  const grupos = new Map<string, Time>();
  function grupo({ pasta, tipo, lider }: Omit<Dono, "fechado">): Time {
    const chave = `${norm(pasta)}|${lider?.address ?? tipo}`;
    const projeto = nomeDoProjeto(pasta, tipo, conhecidas);
    const time = grupos.get(chave) ?? { chave, nome: nomeDoTime(projeto, tipo), projeto, tipo, pasta, tiravel: false, lider, cartoes: [], vistas: [] };
    grupos.set(chave, time);
    return time;
  }

  const visiveis = new Set(desdeUltimaVisita(todos, all, desde, ctx.agora, ctx, emAndamento));
  for (const card of todos) {
    const dono = donos.get(card)!;
    // Ninguém gravou quem delegou: vale o time fechado que o projeto tiver.
    const { tipo } = dono.tipo ? dono : [...donos.values()].find((d) => d.tipo && !d.lider && norm(d.pasta) === norm(dono.pasta)) ?? dono;
    grupo({ ...dono, tipo })[visiveis.has(card) ? "cartoes" : "vistas"].push({
      chave: chaveDoCartao(card[0]), runs: card, situacao: estadoCartao(card, all, ctx), liderFechado: !!dono.lider && dono.fechado,
      retornos: retornos(card, desde, ctx.agora, antes),
    });
  }
  for (const lider of lideres) {
    if ([...grupos.values()].some((g) => g.lider === lider)) continue;
    const ja = [...donos.values()].find((d) => d.lider === lider);
    grupo({ pasta: ja?.pasta ?? pastaDe(lider), tipo: leaderKind(lider), lider });
  }

  const todas = [...pastas, ...[...grupos.values()].map((t) => t.pasta)];
  for (const t of grupos.values()) {
    t.tiravel = podeTirar(t.pasta, [...grupos.values()]);
    t.projeto = comACima(t.projeto, t.pasta, todas);
    t.nome = nomeDoTime(t.projeto, t.tipo);
  }
  // As tarefas de um tirado ainda chegam: o herdr-runs lê sempre as worktrees.
  const naLista = ({ pasta, lider }: Time) => !(norm(pasta) in tirados) || (lider?.created_ms ?? 0) > tirados[norm(pasta)];

  // Quem espera a pessoa, depois o que ela ainda não leu, depois o resto.
  const mudou = (c: CartaoTime) => c.situacao.run.mtime;
  const pede = (c: CartaoTime) => Number(c.situacao.estado === "Esperando você");
  const naoLido = ({ retornos: [r] }: CartaoTime) => (r?.novo ? r.em! : 0);
  for (const { cartoes, vistas } of grupos.values()) {
    cartoes.sort((a, b) => pede(b) - pede(a) || naoLido(b) - naoLido(a) || ordem(a) - ordem(b) || mudou(b) - mudou(a));
    vistas.sort((a, b) => mudou(b) - mudou(a));
  }
  const espera = (t: Time) => Number(timeEspera(t, ctx.esperando));
  const maior = (t: Time, de: (c: CartaoTime) => number) => Math.max(0, ...t.cartoes.map(de));
  const retornou = (c: CartaoTime) => c.retornos[0]?.em ?? 0;
  return [...grupos.values()].filter(naLista)
    .sort((a, b) => espera(b) - espera(a) || maior(b, retornou) - maior(a, retornou) || maior(b, mudou) - maior(a, mudou));
}

/** O time que dá o nome a um líder. Com times em mais de um projeto, o da pasta dele ou o primeiro em ordem alfabética: pelo estado, a faixa dele no Mapa trocaria de lugar. */
export function timeDoLider(lista: Time[], lider: Terminal): Time | undefined {
  const dele = lista.filter((t) => t.lider?.address === lider.address).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  return dele.find((t) => norm(t.pasta) === norm(pastaDe(lider))) ?? dele[0];
}

/** Os líderes vivos. `pastas`: ver `times`. */
export function lideresComNome(runs: Run[], all: Terminal[], pastas?: string[]): Lider[] {
  // O nome de um time não depende do estado de ninguém.
  const todos = times(runs, all, 0, { esperando: new Set(), pendentes: [], agora: 0 }, [], {}, pastas);
  return lideresVivos(all).map((terminal) => ({ terminal, nome: timeDoLider(todos, terminal)!.nome }));
}
