/** Os pedidos da Central: em que pé está cada um, o que é dele e o que a pessoa ainda não viu. */
import type { Destino, NovoDestino, PedidoDaCentral, Run, Terminal, Vivo } from "../tipos";
import { comACima, lideresVivos, nomeDoTime, pastaDe, type ItemEspera, type Lider } from "./espera";
import { isCto, leaderKind, norm } from "./painel";
import { chaveDoCartao, estadoTarefa, type ContextoTarefa, type EstadoTarefa } from "./tarefas";

export { codigosDe, semCodigo } from "./codigo";

export type EstadoPedido = "Esperando você" | "Enviando" | "Não enviado" | "Não sei se chegou" | "Com o líder" | EstadoTarefa | "Respondido";

/** Do mais urgente ao menos. */
const ORDEM: EstadoPedido[] = [
  "Esperando você", "Enviando", "Não enviado", "Não sei se chegou", "Com o líder", "Falhou", "Refazendo", "Rodando", "Em revisão", "Entregue", "Respondido",
];

interface Situacao {
  estado: EstadoPedido;
  motivo?: string;
}

/** O que um dos líderes tem com um pedido. */
export interface ParteDoLider extends Situacao {
  destino: Destino;
  /** O do time dele, como está agora no resto da tela. */
  nome: string;
  /** O terminal dele agora; sem ele, fechou ou não dá para saber qual é. */
  lider?: Terminal;
  /** As tarefas com o código dele. */
  runs: Run[];
  /** Ele fez uma pergunta com o código: é o item com este código em `itens`. */
  pergunta: boolean;
}

export interface CartaoPedido extends Situacao {
  pedido: PedidoDaCentral;
  partes: ParteDoLider[];
  /** Há resposta ou resumo que a pessoa não viu. */
  novo: boolean;
  /** O maior `em` de resposta ou resumo, em segundos, para o `ver_pedido`; 0 sem nenhum. */
  ate: number;
}

/** Depois disso, em ms, a pessoa precisa saber por que ainda não saiu. */
const DEMORA = 5_000;
/** Quanto um líder pode ficar parado, em ms, antes de parecer que ele não vai marcar nada. */
const PARADO = 30_000;

const maisUrgente = <X extends Situacao>(xs: X[]): X | undefined => [...xs].sort((a, b) => ORDEM.indexOf(a.estado) - ORDEM.indexOf(b.estado))[0];

/** O terminal que recebeu a última mensagem ou, se ele fechou, o único líder da mesma pasta de projeto e do mesmo tipo. */
function liderDe(destino: Destino, { destinos }: PedidoDaCentral, all: Terminal[]): Terminal | undefined {
  const serve = (t: Terminal, d: Destino) => isCto(t) && !!norm(d.pastas[0]) && norm(pastaDe(t)) === norm(d.pastas[0]) && leaderKind(t) === d.tipo;
  // Depois de o Herdr recomeçar, o mesmo endereço pode ser de outro terminal. Sem a hora da criação, só o resto diz se é ele.
  const oMesmo = (d: Destino) =>
    all.find((t) => t.state === "live" && t.address === d.terminal && (d.created_ms === null ? serve(t, d) : t.created_ms === d.created_ms));
  const dele = oMesmo(destino);
  if (dele) return dele;
  const outros = destinos.map(oMesmo);
  const candidatos = (d: Destino) => lideresVivos(all).filter((t) => serve(t, d) && !outros.includes(t));
  const [unico, ...mais] = candidatos(destino);
  // Outro líder igual que também fechou: não dá para saber qual dos dois voltou.
  const disputado = destinos.some((d, i) => d !== destino && !outros[i] && candidatos(d).includes(unico));
  return mais.length || disputado ? undefined : unico;
}

/** O nome guardado é o de quando a pessoa escreveu: outro projeto de mesmo nome pode ter chegado depois. `pastas`: ver `times`. */
function nomeDoDestino({ nome, tipo, pastas: [pasta] }: Destino, lider: Terminal | undefined, lideres: Lider[], pastas: string[]): string {
  const agora = lideres.find((l) => l.terminal.address === lider?.address)?.nome, fim = ` (${tipo})`;
  if (agora || !pasta || !nome.endsWith(fim) || nome.includes(", em ")) return agora ?? nome;
  return nomeDoTime(comACima(nome.slice(0, -fim.length), pasta, pastas), tipo);
}

/** Uma guardada não tem mais ninguém trabalhando: um terminal com o nome dela é de outra tarefa. */
export const situacaoDaTarefa = (run: Run, all: Terminal[], ctx: ContextoTarefa) =>
  (run.archived ? estadoTarefa(run, [], { ...ctx, pendentes: [] }) : estadoTarefa(run, all, ctx));

/** Em que pé estão as tarefas de um líder; nada, se ele não abriu nenhuma. */
function situacaoDasTarefas(runs: Run[], all: Terminal[], ctx: ContextoTarefa): Situacao | undefined {
  const delas = runs.map((run) => ({ run, ...situacaoDaTarefa(run, all, ctx) }));
  // Como no `estadoCartao`: a continuação toma o lugar da base que falhou. O `grupo` só compara as que o código já ligou.
  const refeita = (r: Run) => runs.some((x) => x.mtime > r.mtime && chaveDoCartao(x) === chaveDoCartao(r));
  const valem = delas.filter(({ run, estado }) => estado !== "Falhou" || !refeita(run));
  // Uma guardada só decide se não há outra.
  const abertas = valem.filter(({ run }) => !run.archived);
  return maisUrgente(abertas.length ? abertas : valem);
}

/** Por que um pedido que chegou ainda não andou. `escrita` e `chegada` em ms, `agora` também. */
function motivoDaEspera(lider: Terminal | undefined, escrita: number, chegada: number, agora: number): string | undefined {
  if (!lider) return undefined;
  const { status, status_ms } = lider;
  // Desde a escrita: o `hc` pode confirmar a chegada só depois de o líder começar a trabalhar nela.
  if (status === "working") return status_ms !== null && status_ms < escrita ? "O líder está no meio de outra coisa." : undefined;
  const parado = (status === "done" || status === "idle") && agora - Math.max(status_ms ?? 0, chegada) > PARADO;
  return parado ? "O líder parou sem marcar uma resposta." : undefined;
}

/** A primeira regra que vale decide, na ordem de `ORDEM`. Os envios são em ms, e o que vem dos arquivos dos líderes, em segundos. */
function situacaoDaParte(pedido: PedidoDaCentral, codigo: string, lider: Terminal | undefined, runs: Run[], all: Terminal[], ctx: ContextoTarefa): Situacao {
  const pergunta = ctx.perguntas?.get(codigo);
  if (pergunta !== undefined) return { estado: "Esperando você", motivo: pergunta };
  // A cópia faz as vezes de uma tarefa que sumiu do disco. Com a tarefa ainda lá, ela não muda nada.
  const copias = Object.values(pedido.resumos).filter((r) => r.codigo === codigo);
  const tarefas = situacaoDasTarefas(runs, all, ctx) ?? (copias.length ? { estado: "Entregue" as const } : undefined);
  if (tarefas?.estado === "Esperando você") return tarefas;

  // Uma mensagem seguinte só vai aos líderes que estavam abertos.
  const mensagens = pedido.mensagens.filter((m) => m.envios[codigo]);
  const ultima = mensagens[mensagens.length - 1];
  if (!ultima) return { estado: "Com o líder" };
  const { estado, em, motivo: recusa } = ultima.envios[codigo], agora = ctx.agora * 1000, motivo = recusa ?? undefined;
  if (estado === "enviando") return { estado: "Enviando", motivo: agora - em > DEMORA ? "Pode haver um texto por enviar no terminal do líder." : undefined };
  if (estado === "recusado") return { estado: "Não enviado", motivo };

  // A hora de um envio incerto é a de quando o Dux desistiu de esperar: o líder pode ter começado antes.
  const desde = estado === "incerto" ? ultima.em : em;
  const respondeu = `${codigo}-${ultima.n}` in pedido.respostas;
  const andou = respondeu || runs.some((r) => r.mtime * 1000 > desde) || copias.some((r) => r.em * 1000 > desde);
  // Uma tarefa só prova que a primeira mensagem chegou: antes dela, ninguém conhecia o código.
  if (estado === "incerto" && !(mensagens.length === 1 ? andou : respondeu)) return { estado: "Não sei se chegou", motivo };
  if (!andou) return { estado: "Com o líder", motivo: motivoDaEspera(lider, ultima.em, em, agora) };
  return tarefas ?? { estado: "Respondido" };
}

function cartaoDe(pedido: PedidoDaCentral, runs: Run[], all: Terminal[], ctx: ContextoTarefa, lideres: Lider[], pastas: string[]): CartaoPedido {
  const partes = pedido.destinos.map((destino): ParteDoLider => {
    const { codigo } = destino, lider = liderDe(destino, pedido, all);
    const dele = runs.filter((r) => r.pedidos?.includes(codigo));
    const { estado, motivo } = situacaoDaParte(pedido, codigo, lider, dele, all, ctx);
    return { destino, nome: nomeDoDestino(destino, lider, lideres, pastas), lider, runs: dele, estado, motivo, pergunta: !!ctx.perguntas?.has(codigo) };
  });
  const { estado, motivo } = maisUrgente(partes)!;
  const ate = Math.max(0, ...[...Object.values(pedido.respostas), ...Object.values(pedido.resumos)].map((c) => c.em));
  return { pedido, partes, estado, motivo, novo: ate > pedido.visto, ate };
}

export const grupoDe = (c: CartaoPedido) => (c.estado === "Esperando você" ? 0 : c.novo ? 1 : 2);

/**
 * Um cartão por pedido. Os abertos: quem espera a pessoa, depois os novos, depois os outros, e o pedido mais novo
 * primeiro em cada grupo. Os concluídos: o último concluído primeiro. `runs`: o `todosRuns` do `useDux`.
 * `lugares`: por `id`, o `grupoDe` de quando a pessoa começou a mexer no cartão, para ele não sair do lugar com ela.
 */
export function cartoesDePedido(pedidos: PedidoDaCentral[], runs: Run[], all: Terminal[], ctx: ContextoTarefa, lugares: Record<string, number> = {}, lideres: Lider[] = [], pastas: string[] = []): { abertos: CartaoPedido[]; concluidos: CartaoPedido[] } {
  const cartoes = pedidos.map((p) => cartaoDe(p, runs, all, ctx, lideres, pastas));
  const grupo = (c: CartaoPedido) => lugares[c.pedido.id] ?? grupoDe(c);
  return {
    abertos: cartoes.filter((c) => c.pedido.concluido === null).sort((a, b) => grupo(a) - grupo(b) || b.pedido.criado - a.pedido.criado),
    concluidos: cartoes.filter((c) => c.pedido.concluido !== null).sort((a, b) => b.pedido.concluido! - a.pedido.concluido!),
  };
}

/** Os líderes que esperam a pessoa sem que um cartão aberto diga tudo: uma pergunta sem marca, ou com um código que não é de nenhum, basta. */
export function lideresSemCartao(itens: ItemEspera[], pedidos: PedidoDaCentral[]): ItemEspera[] {
  const abertos = new Set(pedidos.filter((p) => p.concluido === null).flatMap((p) => p.destinos).map((d) => d.codigo));
  const temCartao = ({ codigos }: { codigos: string[] }) => codigos.some((c) => abertos.has(c));
  return itens.filter(({ terminal: t, perguntas }) => t && isCto(t) && !(perguntas.length && perguntas.every(temCartao)));
}

/** O `herdr-runs` instalado é de antes dos pedidos: nenhuma tarefa chegaria a um cartão. */
export const precisaAtualizar = (runs: Run[] | null) => !!runs?.length && runs.every((r) => !r.pedidos);

export const vivoDe = ({ address, created_ms }: Terminal): Vivo => ({ terminal: address, created_ms });

/** Um líder do `lideres` do `useDux`, como o `enviar_pedido` o recebe. */
export function destinoDe({ terminal: t, nome }: { terminal: Terminal; nome: string }): NovoDestino {
  const pastas = [pastaDe(t), t.cwd ?? ""].filter((p, i, todas) => p && todas.findIndex((x) => norm(x) === norm(p)) === i);
  return { ...vivoDe(t), nome, tipo: leaderKind(t) ?? "", pastas };
}
