/** A lista de Times: cada tarefa e cada pergunta de um líder numa linha, com os pedidos que são dela. */
import type { Terminal } from "../tipos";
import type { ItemEspera } from "./espera";
import { isCto, roleLabel } from "./painel";
import { faseDoPapel, papeisDe } from "./papeis";
import { estadoSemLider } from "./projetos";
import { estadoVivo, vivosDoRun, type ContextoTarefa } from "./tarefas";
import { dicaDoRun, nomeDoRun, runDaSegurada, timeDoLider, type CartaoTime, type Time } from "./times";

export interface Linha {
  /** A do cartão ou, sem ele, `pedido:<chave do item>`. A mesma enquanto a tarefa ou o pedido existir. */
  chave: string;
  cartao?: CartaoTime;
  /** Os que esperam a pessoa primeiro, depois os que ela deixou para depois. */
  pedidos: ItemEspera[];
  /** Todos os pedidos dela ficaram para depois. */
  paraDepois: boolean;
}

export interface GrupoDaLista {
  time: Time;
  linhas: Linha[];
}

/** `soltos`: pedidos de quem não é de nenhum time. As entregas já vistas só entram com um pedido. */
export function listaDeTimes(times: Time[], itens: ItemEspera[], adiados: ItemEspera[], terminais: Terminal[]): { grupos: GrupoDaLista[]; soltos: Linha[] } {
  // shortcut: sem as tarefas de um projeto tirado da lista, uma lista cortada pode parecer inteira. Só muda onde o pedido aparece; a resposta vai pelo terminal dele.
  const tarefas = times.flatMap((t) => [...t.cartoes, ...t.vistas]).flatMap((cartao) => cartao.runs.map((run) => ({ cartao, run })));
  const comVivos = tarefas.map(({ cartao, run }) => ({ cartao, vivos: new Set(Object.values(vivosDoRun(terminais, run)).map((v) => v.address)) }));

  function cartaoDe({ terminal, pendente }: ItemEspera): CartaoTime | undefined {
    if (terminal) return comVivos.find(({ vivos }) => vivos.has(terminal.address))?.cartao;
    const run = pendente && runDaSegurada(pendente.terminal, tarefas.map((t) => t.run));
    return run && tarefas.find((t) => t.run === run)!.cartao;
  }
  const doCartao = new Map<CartaoTime, ItemEspera[]>(), doLider = new Map<Time, Linha[]>(), soltos: Linha[] = [];
  const paraDepois = (pedidos: ItemEspera[]) => pedidos.length > 0 && pedidos.every((i) => adiados.includes(i));
  for (const item of [...itens, ...adiados]) {
    const cartao = cartaoDe(item);
    if (cartao) {
      doCartao.set(cartao, [...(doCartao.get(cartao) ?? []), item]);
      continue;
    }
    const linha = { chave: `pedido:${item.chave}`, pedidos: [item], paraDepois: paraDepois([item]) };
    const time = item.terminal && timeDoLider(times, item.terminal);
    if (time) doLider.set(time, [...(doLider.get(time) ?? []), linha]);
    else soltos.push(linha);
  }
  const linha = (cartao: CartaoTime): Linha => {
    const pedidos = doCartao.get(cartao) ?? [];
    return { chave: cartao.chave, cartao, pedidos, paraDepois: paraDepois(pedidos) };
  };
  return {
    grupos: times.map((time) => {
      const deles = doLider.get(time) ?? [];
      return { time, linhas: [
        ...deles.filter((l) => !l.paraDepois),
        ...[...time.cartoes, ...time.vistas.filter((c) => doCartao.has(c))].map(linha),
        ...deles.filter((l) => l.paraDepois),
      ] };
    }),
    soltos,
  };
}

const RODANDO = ["Rodando", "Refazendo", "Em revisão"];

/** O estado de um time, no menu e em Times. O pedido que ficou para depois não conta. */
export function estadoDoTime({ time: t, linhas }: GrupoDaLista, ctx: ContextoTarefa): string {
  const doLider = t.lider && !ctx.adiados?.has(t.lider.address) ? estadoVivo(t.lider, ctx.esperando) : "parado";
  if (doLider === "esperando você" || linhas.some((l) => !l.paraDepois && l.cartao?.situacao.estado === "Esperando você")) return "esperando você";
  const semAgente = t.lider && ctx.semAgente?.get(t.lider.address);
  if (semAgente) return semAgente;
  if (doLider === "trabalhando" || t.cartoes.some((c) => RODANDO.includes(c.situacao.estado))) return "trabalhando";
  return t.lider ? "parado" : estadoSemLider(t);
}

/** O nome de uma linha. O do pedido de um líder só diz de quem é se ela está `solta`, fora do time dele. */
export function nomeDaLinha({ cartao, pedidos: [item] }: Linha, solta?: boolean): string {
  if (cartao) return nomeDoRun(cartao.runs[0]);
  return item.terminal && isCto(item.terminal) ? ["Pedido do líder", solta && item.time].filter(Boolean).join(", ") : item.titulo;
}

/** O que o mouse em cima do nome da linha diz. */
export const dicaDaLinha = (linha: Linha) => (linha.cartao ? dicaDoRun(linha.cartao.runs[0]) : nomeDaLinha(linha));

const e = new Intl.ListFormat("pt-BR");
/** Os papéis com quem a tarefa está: os que esperam a pessoa ou, se nenhum espera, os que trabalham. */
function comQuem({ cartao, pedidos }: Linha, adiados: ItemEspera[], all: Terminal[], ctx: ContextoTarefa): string[] {
  const estado = cartao?.situacao.estado;
  // Numa tarefa que falhou, quem ainda trabalha não é quem falhou.
  if (!cartao || estado === "Falhou" || estado === "Entregue") return [];
  const deles = pedidos.filter((i) => adiados.includes(i)).map((i) => i.chave);
  const papeis = papeisDe(cartao.runs, all).filter((p) => faseDoPapel(p, all, ctx)[0] === (estado === "Esperando você" ? "espera" : "roda")
    && !deles.includes(p.vivo?.address ?? `modelo:${p.run.run}-${p.role}`));
  return [...new Set(papeis.map((p) => roleLabel(p.papel)))];
}

/** O estado de uma linha: `estado`, com as palavras de `Estado`; `curto`, "QA espera você"; `longo`, "com o QA", para baixo do nome do time. */
export function situacaoDaLinha(linha: Linha, adiados: ItemEspera[], all: Terminal[], ctx: ContextoTarefa): { estado: string; curto: string; longo: string } {
  if (linha.paraDepois) return { estado: "para depois", curto: "para depois", longo: "para depois" };
  const estado = linha.cartao?.situacao.estado ?? "Esperando você", escrito = estado.toLowerCase(), nomes = comQuem(linha, adiados, all, ctx);
  const quem = e.format(nomes), com = nomes.length ? `com ${e.format(nomes.map((n) => `o ${n}`))}` : "";
  if (estado === "Esperando você") {
    // Com o pedido à vista, ele mesmo diz que espera.
    return { estado, curto: nomes.length ? `${quem} ${nomes.length > 1 ? "esperam" : "espera"} você` : escrito, longo: [!linha.pedidos.length && escrito, com].filter(Boolean).join(", ") };
  }
  if (!com) return { estado, curto: escrito, longo: escrito };
  if (estado === "Rodando") return { estado, curto: `${quem} trabalhando`, longo: com };
  return { estado, curto: estado === "Refazendo" ? `${quem} refazendo` : `${escrito} ${com}`, longo: `${escrito}, ${com}` };
}
