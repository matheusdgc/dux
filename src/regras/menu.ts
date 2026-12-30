/** A árvore do menu: cada time, as tarefas dele e os papéis de cada uma. */
import type { Terminal } from "../tipos";
import { nomeDoModelo, type ItemEspera } from "./espera";
import { estadoDoLider, estadoDoTime, modeloDoLider, nomeDaLinha, paraDepoisNa, situacaoDaLinha, type GrupoDaLista, type Linha } from "./lista";
import { leaderStart, norm, phases, roleLabel, runOrder } from "./painel";
import { faseDoPapel, papeisDe, umPorPapel } from "./papeis";
import { estadoSemLider } from "./projetos";
import type { ContextoTarefa } from "./tarefas";
import { dicaDoRun, type Time } from "./times";

export interface PapelDaLinha {
  role: string;
  nome: string;
  estado: string;
  /** O de quem está aberto ou, de quem já entregou, o que ficou registrado. */
  modelo?: string;
  /** Só de quem está aberto. */
  terminal?: Terminal;
}

export interface NoDoTime {
  time: Time;
  /** O do time e, com outro igual, o do terminal: "loja (CTO), cto-loja-2". */
  nome: string;
  /** Só com outro time de mesmo nome, como no Mapa. */
  terminal?: string;
  /** Ver `ramosDosTimes`. */
  ramo: string;
  /** O do time inteiro, para quando as tarefas dele não estão à vista. */
  estado: string;
  doLider: string;
  modelo?: string;
  /** Os retornos que a pessoa ainda não viu, a mesma conta do `resumo`. */
  novos: number;
  tarefas: { linha: Linha; estado: string; papeis: PapelDaLinha[] }[];
}

/** "CTO": o que o nome do time tem a mais que o projeto, sem os parênteses. */
export const tipoDoLider = ({ nome, projeto }: Time) => nome.slice(projeto.length).trim().slice(1, -1);

const simples = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const tem = (texto: string, busca: string) => simples(texto).includes(simples(busca).trim());
/** A busca acha o próprio time, e não só uma tarefa dele. */
export const achaTime = (t: Time, busca: string) => tem(`${t.projeto} ${tipoDoLider(t)}`, busca);

const alfabetica = (a: string, b: string) => a.localeCompare(b, "pt-BR");

/** Os papéis de uma tarefa, na ordem das etapas. */
export function papeisDaLinha(linha: Linha, adiados: ItemEspera[], all: Terminal[], ctx: ContextoTarefa): PapelDaLinha[] {
  const { cartao } = linha, ficou = paraDepoisNa(linha, adiados);
  if (!cartao) return [];
  // Os runs vêm do mais novo ao mais velho, e essa ordem muda sozinha.
  const papeis = umPorPapel(papeisDe(cartao.runs, all), all, ctx, ficou).sort((a, b) => alfabetica(roleLabel(a.papel), roleLabel(b.papel)));
  return phases(papeis, [], runOrder(cartao.runs[0])).flatMap(([, daEtapa]) => daEtapa).map((p) => {
    const [cor, estado] = faseDoPapel(p, all, ctx), terminal = p.vivo && all.find((t) => t.address === p.vivo!.address);
    // Chamado de novo, o registro ainda é o da rodada anterior.
    const modelo = nomeDoModelo(p.vivo?.agent ?? (p.papel.fresh ? p.papel.agent : null), ctx.uso);
    return { role: p.role, nome: roleLabel(p.papel), estado: cor !== "espera" ? estado : ficou(p) ? "para depois" : "esperando você", ...(modelo && { modelo }), ...(terminal && { terminal }) };
  });
}

/** O nome do terminal do líder, quando outro time tem o mesmo nome: só ele separa os dois. */
export const terminalQueSepara = (time: Time, grupos: GrupoDaLista[]) =>
  time.lider && grupos.some((g) => g.time !== time && g.time.nome === time.nome) ? time.lider.name ?? time.lider.address : undefined;

/** O nome do terminal do líder, também do que fechou: o da tarefa mais nova que ele delegou. Numa vaga, o que o próximo vai ter. */
function nomeDoLider({ lider, cartoes, vistas, vaga }: Time): string {
  if (lider) return lider.name ?? "";
  const [novo] = [...cartoes, ...vistas].flatMap((c) => c.runs).filter((r) => r.cto?.name).sort((a, b) => b.mtime - a.mtime);
  // shortcut: numa frente dentro de outro projeto, o nome é o da pasta dela, e não o do projeto; `alvoDoTime`, se perder o foco ao abrir incomodar.
  return novo?.cto?.name ?? (vaga ? leaderStart(vaga.tipo, vaga.pasta, "", vaga.frente).stem : "");
}

/**
 * A chave de cada time na árvore, que a pessoa pode ter fechado: a mesma com o líder aberto, fechado e de volta, e nunca a
 * de outro líder igual. A `chave` do time tem o endereço dele, e muda. A posição só separa os sem nome ou de mesmo nome.
 */
export function ramosDosTimes(times: Time[]): Map<Time, string> {
  const iguais = new Map<string, number>();
  return new Map([...times].sort((a, b) => alfabetica(a.chave, b.chave)).map((time) => {
    const ramo = [norm(time.pasta), tipoDoLider(time), nomeDoLider(time)].join("|"), n = iguais.get(ramo) ?? 0;
    iguais.set(ramo, n + 1);
    return [time, n ? `${ramo}|${n}` : ramo];
  }));
}

/** Só as tarefas: a pergunta do próprio líder está na linha dele. Em ordem alfabética, e não na de Times, que muda quando alguém passa a esperar; os sem líder, no fim. A busca vale mais que o Foco. */
export function arvore(grupos: GrupoDaLista[], adiados: ItemEspera[], all: Terminal[], ctx: ContextoTarefa, { busca, foco }: { busca: string; foco: boolean }): NoDoTime[] {
  const noFim = (t: Time) => +(!t.lider && estadoSemLider(t) === "sem líder");
  const procura = busca.trim(), ramos = ramosDosTimes(grupos.map((g) => g.time));
  return grupos.map(({ time, linhas }) => {
    const { nome } = time, terminal = terminalQueSepara(time, grupos);
    return { time, linhas, terminal, nome: terminal ? `${nome}, ${terminal}` : nome };
  }).sort((a, b) => noFim(a.time) - noFim(b.time) || alfabetica(a.nome, b.nome) || alfabetica(a.time.chave, b.time.chave)).flatMap(({ time, linhas, nome, terminal }) => {
    const estado = estadoDoTime({ time, linhas }, ctx), novos = time.cartoes.flatMap((c) => c.retornos).filter((r) => r.novo).length;
    if (!procura && foco && !novos && ["parado", "líder fechado", "sem líder"].includes(estado)) return [];
    const inteiro = achaTime(time, procura), achadas = linhas.filter((l) => l.cartao && (inteiro || l.cartao.runs.some((r) => tem(dicaDoRun(r), procura))));
    if (!inteiro && !achadas.length) return [];
    return [{ time, nome, ...(terminal && { terminal }), ramo: ramos.get(time)!, estado, doLider: estadoDoLider(time, ctx), modelo: modeloDoLider(time, ctx), novos, tarefas: achadas
      .map((linha) => ({ linha, estado: situacaoDaLinha(linha, adiados, all, ctx).estado.toLowerCase(), papeis: papeisDaLinha(linha, adiados, all, ctx) }))
      .sort((a, b) => alfabetica(nomeDaLinha(a.linha), nomeDaLinha(b.linha)) || alfabetica(a.linha.chave, b.linha.chave)) }];
  });
}
