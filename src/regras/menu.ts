/** A árvore do menu: cada time, as tarefas dele e os papéis de cada uma. */
import type { Terminal } from "../tipos";
import { nomeDaLinha, type GrupoDaLista, type Linha } from "./lista";
import { norm, phases, roleLabel, runOrder } from "./painel";
import { faseDoPapel, papeisDe, umPorPapel } from "./papeis";
import { estadoSemLider } from "./projetos";
import { estadoVivo, type ContextoTarefa } from "./tarefas";
import { timeEspera, type Time } from "./times";

export interface NoDoTime {
  time: Time;
  /** O do time e, com outro igual, o do terminal: "loja (CTO), cto-loja-2". */
  nome: string;
  /** Só com outro time de mesmo nome, como no Mapa. */
  terminal?: string;
  /** O mesmo com o líder aberto, fechado e de volta. A `chave` do time tem o endereço dele, e muda. */
  ramo: string;
  estado: string;
  /** Os retornos que a pessoa ainda não viu, a mesma conta do `resumo`. */
  novos: number;
  /** `terminal`: só de quem está aberto. */
  tarefas: { linha: Linha; papeis: { role: string; nome: string; estado: string; terminal?: Terminal }[] }[];
}

const ESPERA = "espera você";
const RODANDO = ["Rodando", "Refazendo", "Em revisão"];

export function estadoNoMenu(t: Time, ctx: ContextoTarefa): string {
  if (timeEspera(t, ctx.esperando)) return ESPERA;
  const semAgente = t.lider && ctx.semAgente?.get(t.lider.address);
  if (semAgente) return semAgente;
  if (t.cartoes.some((c) => RODANDO.includes(c.situacao.estado)) || (t.lider && estadoVivo(t.lider, ctx.esperando) === "trabalhando")) return "trabalhando";
  return t.lider ? "parado" : estadoSemLider(t);
}

/** "CTO": o que o nome do time tem a mais que o projeto, sem os parênteses. */
export const tipoDoLider = ({ nome, projeto }: Time) => nome.slice(projeto.length).trim().slice(1, -1);

const simples = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const tem = (texto: string, busca: string) => simples(texto).includes(simples(busca).trim());
/** A busca acha o próprio time, e não só uma tarefa dele. */
export const achaTime = (t: Time, busca: string) => tem(`${t.projeto} ${tipoDoLider(t)}`, busca);

const alfabetica = (a: string, b: string) => a.localeCompare(b, "pt-BR");

function papeisDaLinha({ cartao }: Linha, all: Terminal[], ctx: ContextoTarefa): NoDoTime["tarefas"][number]["papeis"] {
  if (!cartao) return [];
  // Os runs vêm do mais novo ao mais velho, e essa ordem muda sozinha.
  const papeis = umPorPapel(papeisDe(cartao.runs, all), all, ctx).sort((a, b) => alfabetica(roleLabel(a.papel), roleLabel(b.papel)));
  return phases(papeis, [], runOrder(cartao.runs[0])).flatMap(([, daEtapa]) => daEtapa).map((p) => {
    const [cor, estado] = faseDoPapel(p, all, ctx), terminal = p.vivo && all.find((t) => t.address === p.vivo!.address);
    return { role: p.role, nome: roleLabel(p.papel), estado: cor === "espera" ? ESPERA : estado, ...(terminal && { terminal }) };
  });
}

/** Em ordem alfabética, e não na de Times, que muda quando alguém passa a esperar; os sem líder, no fim. A busca vale mais que o Foco. */
export function arvore(grupos: GrupoDaLista[], all: Terminal[], ctx: ContextoTarefa, { busca, foco }: { busca: string; foco: boolean }): NoDoTime[] {
  const noFim = (t: Time) => +(!t.lider && estadoSemLider(t) === "sem líder");
  const procura = busca.trim(), iguais = new Map<string, number>();
  return grupos.map(({ time, linhas }) => {
    const { nome, lider } = time, repetido = grupos.some((g) => g.time !== time && g.time.nome === nome);
    const terminal = repetido && lider ? lider.name ?? lider.address : undefined;
    return { time, linhas, terminal, nome: terminal ? `${nome}, ${terminal}` : nome };
  }).sort((a, b) => noFim(a.time) - noFim(b.time) || alfabetica(a.nome, b.nome) || alfabetica(a.time.chave, b.time.chave)).flatMap(({ time, linhas, nome, terminal }) => {
    // Contados antes de o Foco e a busca tirarem alguém.
    const igual = `${norm(time.pasta)}|${tipoDoLider(time)}`, n = iguais.get(igual) ?? 0;
    iguais.set(igual, n + 1);
    const estado = estadoNoMenu(time, ctx), novos = time.cartoes.flatMap((c) => c.retornos).filter((r) => r.novo).length;
    if (!procura && foco && !novos && ["parado", "líder fechado", "sem líder"].includes(estado)) return [];
    const inteiro = achaTime(time, procura), achadas = linhas.filter((l) => inteiro || tem(nomeDaLinha(l), procura));
    if (!inteiro && !achadas.length) return [];
    return [{ time, nome, ...(terminal && { terminal }), ramo: `${igual}|${n}`, estado, novos, tarefas: achadas.map((linha) => ({ linha, papeis: papeisDaLinha(linha, all, ctx) }))
      .sort((a, b) => alfabetica(nomeDaLinha(a.linha), nomeDaLinha(b.linha)) || alfabetica(a.linha.chave, b.linha.chave)) }];
  });
}
