/** O estado de cada tarefa de um time e os cartões que a pessoa vê. */
import type { Papel, Pendente, Run, Terminal } from "../tipos";
import { motivoDoPendente, motivoDoTerminal, pastaDe, semEscolha } from "./espera";
import { failWord, isCto, knownAgents, norm, reworkLine, roleLabel, roleTerminals, verdictFails, type PapelVivo } from "./painel";
import type { SemAgente } from "./volta";

export type EstadoTarefa = "Rodando" | "Esperando você" | "Em revisão" | "Refazendo" | "Entregue" | "Falhou";

export interface ContextoTarefa {
  /**
   * Os endereços dos terminais que `esperando` devolveu com `responderDepois = {}`: a lista já filtrada
   * faria "Responder depois" mudar o estado da tarefa.
   */
  esperando: Set<string>;
  /** Os endereços de quem, entre eles, a pessoa deixou para depois. */
  adiados?: Set<string>;
  pendentes: Pendente[];
  /** Ver `nomeDoModelo`. */
  uso?: unknown;
  /** Em segundos, como o `mtime` do run. */
  agora: number;
  /** Código de um pedido da Central → a pergunta que o marcou (`perguntasDosPedidos`), com ou sem "Responder depois". Só `cartoesDePedido` usa. */
  perguntas?: Map<string, string>;
  /** Os líderes abertos que ainda não têm o agente: ver `semAgente`. */
  semAgente?: Map<string, SemAgente>;
}

export interface SituacaoTarefa {
  estado: EstadoTarefa;
  motivo?: string;
  /** Só em Refazendo: a rodada que está rodando, a partir de 2. */
  rodada?: number;
}

/** Tempo para o agente de um papel abrir antes de a falta dele contar como parada. */
const FOLGA = 60;

const revisa = (x: Papel) => x.phase === "Revisão" || ["qa", "security", "revisor"].includes(x.role);
/** Uma aprovação antiga vale: o `herdr-runs` a marca como antiga só porque outro papel foi chamado depois dela. */
const semVeredito = (x: Papel) => !x.fresh || !x.verdict || (!!x.verdict_old && verdictFails(x.verdict));

/** Com o líder ainda ocupado é cedo para dizer: ele escreve o resumo depois da última entrega. Sem `lider`, ele fechou, a menos que os `terminais` ainda não se conheçam. */
export const faltaResumo = (run: Run, estado: EstadoTarefa, lider: Terminal | undefined, terminais: Terminal[] | null) =>
  // Um herdr-runs antigo não manda o campo: aí ninguém sabe se há um resumo.
  terminais !== null && estado === "Entregue" && run.resumo !== undefined && !run.resumo?.texto.trim() && (!lider || lider.status === "idle" || lider.status === "done");

/** Uma pasta é a outra ou fica dentro dela. */
export const dentro = (pasta: string, de: string) => `${norm(pasta)}/`.startsWith(`${norm(de)}/`);

/** Se a tarefa gravou este terminal como o líder dela. O nome também conta: depois de o núcleo reiniciar, o endereço pode ser o de outro. */
export const gravou = (t: Terminal, cto: Run["cto"]) => !!cto?.address && t.address === cto.address && (!cto.name || !t.name || t.name === cto.name);

/** O primeiro líder na cadeia de quem abriu quem, vivo ou não. */
export function liderDe({ parent }: Terminal, all: Terminal[], passou: string[] = []): Terminal | undefined {
  const dono = all.find((t) => t.address === parent);
  if (!dono || passou.includes(dono.address)) return undefined;
  return isCto(dono) ? dono : liderDe(dono, all, [...passou, dono.address]);
}

/** As tarefas abertas, cada uma com as pastas das de mesmo nome em outros projetos. */
export function comOutras(runs: Run[]): Run[] {
  const projeto = (r: Run) => norm(r.project || r.folder), abertas = runs.filter((r) => !r.archived);
  return runs.map((run) => {
    const outras = run.archived ? [] : abertas.filter((r) => r.run === run.run && projeto(r) !== projeto(run)).flatMap((r) => [r.project, r.folder]).filter(Boolean) as string[];
    return outras.length ? { ...run, outras } : run;
  });
}

/** Até onde `cwd` entra na mais funda destas pastas em que ele fica; 0 fora de todas. */
const fundo = (cwd: string, pastas: string[]) => Math.max(0, ...pastas.filter((p) => dentro(cwd, p)).map((p) => norm(p).length));

/** `roleTerminals`, sem os que com certeza são de outro projeto: ele só olha o nome, e dois projetos podem ter uma tarefa de mesmo nome. */
export function vivosDoRun(all: Terminal[], run: Run): Record<string, PapelVivo> {
  const pastas = [run.project, run.folder].map(norm).filter(Boolean);
  function deOutro(t: Terminal) {
    const { cwd } = t, lider = liderDe(t, all);
    const dele = lider?.state === "live" && pastaDe(lider);
    // Sem um líder aberto que o tenha aberto, vale a pasta em que ele roda.
    if (!dele && cwd && run.outras) return fundo(cwd, run.outras) > fundo(cwd, pastas);
    // Sem saber uma das pastas não há prova.
    if (!dele || (lider && gravou(lider, run.cto)) || !cwd || !pastas.length || pastas.includes(norm(dele))) return false;
    if (!pastas.some((p) => dentro(cwd, p))) return true;
    // O líder de uma frente numa subpasta, com o papel nela e a tarefa fora dela.
    return pastas.some((p) => dentro(dele, p)) && dentro(cwd, dele) && !!run.folder && !dentro(run.folder, dele);
  }
  // Só os de nome parecido chegam à conta cara: a árvore do menu a faz para cada papel. O nome, como `roleTerminals` o lê.
  const comeca = `${run.run.replace(/[^a-z0-9-]/g, "")}-`;
  return roleTerminals(all.filter((t) => t.name?.startsWith(comeca) && !deOutro(t)), run.run, run.roles);
}

/** As perguntas de modelo que seguram um papel. */
export function seguradas(run: Run, x: Papel, pendentes: Pendente[]): Pendente[] {
  const nome = `${run.run}-${x.role}`;
  return pendentes.filter((p) => p.terminal === nome || knownAgents().some((a) => p.terminal === `${nome}-${a}`));
}

/** A primeira regra que vale decide. */
export function estadoTarefa(run: Run, all: Terminal[], ctx: ContextoTarefa): SituacaoTarefa {
  const vivos = vivosDoRun(all, run);
  const presas = (x: Papel) => seguradas(run, x, ctx.pendentes);

  const sumiu = (x: Papel) => ctx.agora - run.mtime > FOLGA && !vivos[x.role] && !presas(x).length;
  const semEntregar = (xs: Papel[]): SituacaoTarefa => ({ estado: "Falhou", motivo: `parou sem entregar: ${xs.map(roleLabel).join(", ")}` });

  const parado = all.find((t) => (t.status === "blocked" || t.status === "error" || ctx.esperando.has(t.address))
    && run.roles.some((x) => vivos[x.role]?.address === t.address));
  if (parado) return { estado: "Esperando você", motivo: motivoDoTerminal(parado) };
  const segurada = run.roles.flatMap(presas).find(semEscolha);
  if (segurada) return { estado: "Esperando você", motivo: motivoDoPendente(segurada, ctx.uso) };

  const reprovou = run.roles.filter(failWord);
  if (reprovou.length) return { estado: "Falhou", motivo: reprovou.map((x) => `${roleLabel(x)} ${failWord(x)}`).join(" e ") };

  const trabalha = (role: string) => vivos[role]?.status === "working";
  const refaz = reworkLine(run, trabalha);
  if (refaz) {
    const quem = run.roles.filter((x) => run.refazendo?.quem.includes(x.role));
    if (quem.every(sumiu)) return semEntregar(quem);
    // O painel diz "refeito N×" para N relatórios guardados: a rodada de agora é a N + 1. Quem refaz está
    // pelo menos na segunda, mesmo se o líder não guardou o relatório anterior.
    return { estado: "Refazendo", motivo: refaz, rodada: Math.max(2, ...run.roles.map((x) => x.rounds + 1)) };
  }

  const trabalhando = run.roles.filter((x) => trabalha(x.role));
  if (trabalhando.length) return { estado: trabalhando.every(revisa) ? "Em revisão" : "Rodando" };

  // Antes de "falta o veredito": quem revisa e morreu não pode ficar Em revisão para sempre.
  const mortos = run.roles.filter((x) => !x.fresh && sumiu(x));
  if (mortos.length) return semEntregar(mortos);

  const espera = run.roles.flatMap(presas).some((p) => p.escolha === "esperar") ? { motivo: "esperando o limite voltar" } : {};
  const falta = run.roles.filter((x) => revisa(x) && semVeredito(x));
  if (falta.length && run.roles.every((x) => revisa(x) || x.fresh)) {
    const calado = falta.find((x) => x.fresh && !x.verdict);
    return { estado: "Em revisão", ...(calado ? { motivo: `${roleLabel(calado)} entregou sem veredito` } : espera) };
  }
  if (run.roles.every((x) => x.fresh && !verdictFails(x.verdict))) return { estado: "Entregue" };
  return { estado: "Rodando", ...espera };
}

/** O estado de um agente vivo, em palavras. `esperando`: o de `ContextoTarefa`. */
export const estadoVivo = ({ address, status }: Pick<Terminal, "address" | "status">, esperando: Set<string>) =>
  status === "blocked" || status === "error" || esperando.has(address) ? "esperando você" : status === "working" ? "trabalhando" : "parado";

/** O de um líder aberto, que pode ainda não ter o agente. */
export const estadoLider = (t: Terminal, ctx: ContextoTarefa): string => ctx.semAgente?.get(t.address) ?? estadoVivo(t, ctx.esperando);

/** O estado de um papel, com as palavras do `roleState` do painel; uma reprovação de agora vem junto. */
export function estadoPapel(x: Papel, vivo: PapelVivo | undefined, esperando: Set<string>): string {
  const agora = vivo && estadoVivo(vivo, esperando);
  if (agora && agora !== "parado") return agora;
  if (x.fresh) return ["entregou", failWord(x)].filter(Boolean).join(" e ");
  return agora ?? (x.report ? "rodada anterior" : "sem relatório");
}

/** A mesma para todos os runs de um cartão. */
export const chaveDoCartao = (r: Run) => `${norm(r.project ?? r.folder)}|${r.grupo ?? r.run}`;

/** Um cartão por tarefa aberta. */
export const cartoes = (runs: Run[]) => agrupar(runs.filter((r) => !r.archived));

/** Os runs do mesmo projeto e `grupo`, com a base primeiro e o resto do mais novo ao mais velho. */
export function agrupar(runs: Run[]): Run[][] {
  const grupos = new Map<string, Run[]>();
  for (const r of runs) {
    const chave = chaveDoCartao(r);
    grupos.set(chave, [...(grupos.get(chave) ?? []), r]);
  }
  const base = (r: Run) => Number(r.run === r.grupo);
  return [...grupos.values()].map((c) => c.sort((a, b) => base(b) - base(a) || b.mtime - a.mtime));
}

/**
 * O estado de um cartão e o run que o decide: quem espera a pessoa; senão, quem está em andamento; senão, o mais
 * novo, porque uma continuação entregue substitui a base que falhou. Entre vários, o mais novo. `ctx.agora` em segundos.
 */
export function estadoCartao(card: Run[], all: Terminal[], ctx: ContextoTarefa): SituacaoTarefa & { run: Run } {
  const runs = [...card].sort((a, b) => b.mtime - a.mtime).map((run) => ({ ...estadoTarefa(run, all, ctx), run }));
  return runs.find((s) => s.estado === "Esperando você")
    ?? runs.find((s) => s.estado !== "Entregue" && s.estado !== "Falhou")
    ?? runs[0];
}

/**
 * Tira os cartões já vistos: só somem os Entregues (`estadoCartao`) sem nada mais novo que `ultima`, e sem uma
 * tarefa entregue que estava em `emAndamento` (o `dir` de cada uma) quando a pessoa marcou como visto.
 * `ultima` e `agora` são em SEGUNDOS, como o `mtime`; sem `ultima` (primeira visita), valem as últimas 24 h.
 */
export function desdeUltimaVisita(cards: Run[][], all: Terminal[], ultima: number | null, agora: number, ctx: Omit<ContextoTarefa, "agora">, emAndamento: string[] = []): Run[][] {
  const desde = ultima ?? agora - 86400;
  return cards.filter((c) => {
    const { estado, run } = estadoCartao(c, all, { ...ctx, agora });
    return estado !== "Entregue" || run.mtime > desde   // Entregue: o run é o mais novo do cartão
      || c.some((r) => emAndamento.includes(r.dir) && estadoTarefa(r, all, { ...ctx, agora }).estado === "Entregue");
  });
}
