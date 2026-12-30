/** Quem fica em cada faixa do Mapa, e em que estado. */
import type { Organizacoes, Papel, PapeisDoTime, PapeisLidos, PapelDoTime, Pendente, Run, Terminal } from "../tipos";
import { lideresVivos, nomeDaTarefa, pastaDe, semEscolha, type ItemEspera } from "./espera";
import { naTela, orgDoItem, orgDoLider, pastaNaTela } from "./organizacoes";
import { isCto, knownAgents, knownRoles, LEADERS, leaderType, norm, phases, roleLabel, roleName, roleTerminals } from "./painel";
import { faseDoPapel, papeisDe, umPorPapel, type PapelDoCartao } from "./papeis";
import { dentro, estadoCartao, estadoLider, estadoVivo, gravou, liderDe, type ContextoTarefa } from "./tarefas";
import { dicaDoRun, nomeDoRun, type Time } from "./times";

export type EstadoNoMapa = "esperando você" | "trabalhando" | "falhou" | "aguardando" | "entregou" | "parado";
export interface Linha {
  /** O nome da tarefa, ou o do terminal de um avulso. */
  texto: string;
  /** O que o mouse em cima do nome diz, se é o de uma tarefa. */
  dica?: string;
  estado: Exclude<EstadoNoMapa, "entregou" | "parado">;
  /** Em "falhou" e "aguardando". */
  motivo?: string;
  /** Em ms: quando o terminal abriu. Só em "trabalhando". */
  desde?: number;
  /** A do cartão em Times. Falta se ele não está lá. */
  cartao?: string;
  terminal?: Terminal;
  /** A do `ItemEspera`, só em "esperando você". Falta se a pessoa o deixou para depois. */
  pedido?: string;
}
export interface PapelNoMapa {
  role: string;
  nome: string;
  estado: EstadoNoMapa;
  linhas: Linha[];
  /** Falta num papel que só as tarefas trazem. */
  doTime?: PapelDoTime;
}
export interface Etapa { nome: string; estado: EstadoNoMapa; papeis: PapelNoMapa[] }
export interface Faixa {
  chave: string;
  nome: string;
  pasta: string;
  /** Só quando outra faixa tem o mesmo nome. */
  terminal?: string;
  lider?: Terminal;
  /** Ver `estadoLider`; sem ele, "líder fechado". */
  estado: string;
  /** Do líder. */
  pedido?: string;
  etapas: Etapa[];
  avulsos: Linha[];
  resumo: string;
  erro?: string;
}
export interface Mapa { faixas: Faixa[]; semTime: SemTime[]; fechados: number }
type SemTime = Linha & { papel?: string };
interface Dados {
  times: Time[]; runs: Run[]; terminais: Terminal[]; ctx: ContextoTarefa; itens: ItemEspera[];
  lideres: { terminal: Terminal; nome: string }[]; papeis: PapeisLidos | null;
  /** Só o que é da que está na tela. O resto vem inteiro mesmo assim: sem ele, quem é de outra pareceria não ter time. */
  orgs?: Organizacoes;
}

/** Da mais urgente à menos. */
const ESTADOS: EstadoNoMapa[] = ["esperando você", "trabalhando", "falhou", "aguardando", "entregou", "parado"];
const maisUrgente = (lista: { estado: EstadoNoMapa }[]) => ESTADOS.find((estado) => lista.some((x) => x.estado === estado));
/** Quem falhou vem antes de quem trabalha: não pode sumir atrás de "e mais 1". */
const NA_CAIXA: Linha["estado"][] = ["esperando você", "falhou", "trabalhando", "aguardando"];
const alfabetica = (a: string, b: string) => a.localeCompare(b, "pt-BR");
const ordenar = <L extends Linha>(linhas: L[]) => linhas.sort((a, b) => NA_CAIXA.indexOf(a.estado) - NA_CAIXA.indexOf(b.estado) || alfabetica(a.texto, b.texto));

/** Uma faixa enquanto se descobre quem é dela. */
interface Equipe {
  chave: string;
  nome: string;
  lider?: Terminal;
  pedido: { pasta: string; tipo: string };
  pastas: string[];
  cartoes: Cartao[];
  linhas: { role: string; linha: Linha; cartao?: Cartao }[];
  entregaram: Set<string>;
  /** Os papéis das tarefas por terminar. */
  emTarefa: Set<string>;
  avulsos: Linha[];
  /** Um cartão dela diz "Esperando você" em Times. */
  espera: boolean;
}
interface Cartao {
  equipe: Equipe;
  runs: Run[];
  /** O nome da tarefa e a chave dela, como na `Linha`. */
  daTarefa: Pick<Linha, "texto" | "dica" | "cartao">;
}
/** Um papel de uma das tarefas de um cartão. */
interface Parte { cartao: Cartao; run: Run; papel: Papel }

const pedidoDoLider = (t: Terminal) => ({ pasta: pastaDe(t), tipo: leaderType(t)! });
const pedidoDoFechado = ({ pasta, tipo }: Time) => ({ pasta, tipo: ["cto", "cmo"].find((t) => LEADERS[t] === tipo) ?? "lider" });

function equipesDe({ times, lideres, orgs }: Dados): Equipe[] {
  function nova(e: Pick<Equipe, "chave" | "nome" | "lider" | "pedido">, dela: Time[]): Equipe {
    const equipe: Equipe = { ...e, pastas: [e.pedido.pasta, ...dela.map((t) => t.pasta)], cartoes: [], linhas: [], entregaram: new Set(), emTarefa: new Set(), avulsos: [], espera: dela.some((t) => t.cartoes.some((c) => c.situacao.estado === "Esperando você")) };
    // Os já vistos e os de outra organização ficam escondidos em Times: não há o que abrir lá.
    const abrem = new Set(dela.filter((t) => !orgs || pastaNaTela(t.pasta, orgs)).flatMap((t) => t.cartoes));
    // A ordem de Times muda quando alguém passa a esperar; a do Mapa não pode.
    const cartoes = dela.flatMap((t) => [...t.cartoes, ...t.vistas]).sort((a, b) => alfabetica(a.chave, b.chave));
    equipe.cartoes = cartoes.map((c) => ({ equipe, runs: c.runs, daTarefa: { texto: nomeDoRun(c.runs[0]), dica: c.runs[0].sigla ? dicaDoRun(c.runs[0]) : undefined, cartao: abrem.has(c) ? c.chave : undefined } }));
    return equipe;
  }
  return [
    ...lideres.map(({ terminal: t, nome }) => nova({ chave: t.address, nome, lider: t, pedido: pedidoDoLider(t) }, times.filter((x) => x.lider?.address === t.address))),
    ...times.filter((t) => !t.lider).map((t) => nova({ chave: t.chave, nome: t.nome, pedido: pedidoDoFechado(t) }, [t])),
  ];
}

/** Se `pasta`, em que `cwd` fica, pode ser do projeto dele: um submódulo ou uma worktree pode ficar dentro da pasta de outro. */
const doProjeto = (pasta: string, cwd: string, principal: string | undefined) => !principal || norm(pasta) === norm(cwd) || dentro(pasta, principal);

/** A única da pasta mais funda em que ele roda ou, sem nenhuma, a do projeto a que essa pasta pertence. */
function daPasta(cwd: string | null, equipes: Equipe[], principais: Record<string, string> = {}): Equipe | undefined {
  if (!cwd) return undefined;
  const principal = principais[cwd];
  for (const pasta of [cwd, principal]) {
    const times = equipes.flatMap((equipe) => equipe.pastas.filter((de) => pasta && de && dentro(pasta, de) && doProjeto(de, cwd, principal)).map((de) => ({ equipe, de: norm(de) })));
    if (!times.length) continue;
    const maior = Math.max(...times.map(({ de }) => de.length));
    const donas = new Set(times.filter(({ de }) => de.length === maior).map(({ equipe }) => equipe));
    return donas.size === 1 ? [...donas][0] : undefined;
  }
  return undefined;
}

const partesDe = (equipes: Equipe[]): Parte[] =>
  equipes.flatMap((e) => e.cartoes).flatMap((cartao) => cartao.runs.flatMap((run) => run.roles.map((papel) => ({ cartao, run, papel }))));
const pastasDe = ({ run }: Parte) => [run.project, run.folder].filter(Boolean);

/** De duas equipes, nenhuma: não há prova de qual é. */
const umaSo = (partes: Parte[]): Parte | undefined => (new Set(partes.map((p) => p.cartao.equipe)).size === 1 ? partes[0] : undefined);

/** As da pasta mais funda em que `pasta` fica. */
function maisFundas(partes: Parte[], pasta: string | null | undefined): Parte[] {
  const fundo = (p: Parte) => Math.max(0, ...pastasDe(p).filter((de) => pasta && dentro(pasta, de)).map((de) => norm(de).length));
  const maior = Math.max(0, ...partes.map(fundo));
  return maior ? partes.filter((p) => fundo(p) === maior) : [];
}

/** As tarefas de que um terminal pode ser: o nome dele diz uma, e nada diz que ele é de outro lugar. Vazia se ele não é de nenhuma; mais de uma se não dá para saber. */
function tarefasDo(t: Terminal, comONome: Parte[], lider: Terminal | undefined, equipes: Equipe[], principal: string | undefined): Parte[] {
  const { cwd } = t;
  const times = equipes.flatMap((e) => e.pastas.filter((de) => cwd && de && dentro(cwd, de)).map((de) => ({ equipe: e, de })));
  const doLider = (p: Parte) => !!lider && p.cartao.equipe.lider?.address === lider.address;
  function daPastaDele(p: Parte) {
    const pastas = pastasDe(p);
    // Uma frente numa subpasta do projeto, e a tarefa fora dela.
    if (times.some(({ equipe, de }) => equipe !== p.cartao.equipe && pastas.some((x) => dentro(de, x)) && !pastas.some((x) => dentro(x, de)))) return false;
    return pastas.some((x) => (principal && dentro(principal, x))
      || (cwd && dentro(cwd, x) && doProjeto(x, cwd, principal)));
  }
  // O líder que delegou a tarefa e fechou também não aponta para outro lugar.
  const semPista = (p: Parte) => !principal && !times.length && (!lider || gravou(lider, p.run.cto));
  const servem = comONome.filter((p) => doLider(p) || daPastaDele(p) || semPista(p));
  const dele = servem.some(doLider) ? servem.filter(doLider) : servem;
  return [maisFundas(dele, cwd), maisFundas(dele, principal), dele].find((x) => x.length) ?? [];
}

const segura = (p: Pendente, run: Run, role: string) => ["", ...knownAgents().map((a) => `-${a}`)].some((fim) => p.terminal === `${run.run}-${role}${fim}`);
const nomeDoPapel = (role: string) => knownRoles()[role] ?? role;
const pedidoEm = (itens: ItemEspera[], chave?: string) => itens.find((i) => i.chave === chave)?.chave;

/** Se um sem equipe é da organização que está na tela. */
const daTela = (quem: Pick<ItemEspera, "terminal" | "pendente">, { runs, terminais, orgs }: Dados) => !orgs || naTela(orgDoItem(quem, runs, terminais, orgs), orgs);

/** Cada papel ou avulso que trabalha ou espera a pessoa, na equipe dele. Devolve os sem equipe, e os terminais que têm o nome de uma tarefa de cada cartão sem ser dela. */
function colocarTerminais(equipes: Equipe[], { runs, terminais, ctx, itens, papeis }: Dados): { semTime: SemTime[]; deFora: Map<Cartao, Set<Terminal>> } {
  const semTime: SemTime[] = [], deFora = new Map<Cartao, Set<Terminal>>(), partes = partesDe(equipes);
  for (const t of terminais) {
    if (t.state !== "live" || isCto(t)) continue;
    const lider = liderDe(t, terminais);
    const comONome = partes.filter(({ run, papel }) => roleTerminals([t], run.run, [papel])[papel.role]);
    const donas = tarefasDo(t, comONome, lider, equipes, t.cwd ? papeis?.principais[t.cwd] : undefined);
    for (const { cartao } of comONome) {
      if (!donas.some((p) => p.cartao === cartao)) deFora.set(cartao, (deFora.get(cartao) ?? new Set()).add(t));
    }

    const estado = estadoVivo(t, ctx.esperando);
    if (estado === "parado") continue;
    const linha: Omit<Linha, "texto"> = { estado, terminal: t, ...(estado === "trabalhando" ? { desde: t.created_ms ?? undefined } : { pedido: pedidoEm(itens, t.address) }) };
    // Um cartão reconhece também o papel de um agente que `roleName` não conhece.
    const papel = comONome.length ? { role: comONome[0].papel.role, run: comONome[0].run.run } : roleName(t.name);
    const doLider = lider && equipes.find((e) => e.lider?.address === lider.address);
    if (!papel) {
      // Sem quem o abriu, foi a pessoa, à mão.
      if (t.parent) (doLider?.avulsos ?? semTime).push({ ...linha, texto: t.name ?? t.address });
      continue;
    }
    const cartao = umaSo(donas)?.cartao;
    const equipe = donas.length ? cartao?.equipe : doLider ?? daPasta(t.cwd, equipes, papeis?.principais);
    const daTarefa = cartao?.daTarefa ?? { texto: nomeDaTarefa({ terminal: t, tarefa: papel.run }, runs) ?? papel.run };
    if (equipe) equipe.linhas.push({ role: papel.role, cartao, linha: { ...linha, ...daTarefa } });
    else semTime.push({ ...linha, ...daTarefa, papel: nomeDoPapel(papel.role) });
  }
  return { semTime, deFora };
}

/** O mesmo para as tarefas que esperam a escolha de um modelo. */
function colocarSeguradas(equipes: Equipe[], d: Dados): SemTime[] {
  const { ctx, itens } = d;
  const semTime: SemTime[] = [], partes = partesDe(equipes);
  for (const p of ctx.pendentes.filter(semEscolha)) {
    const linha: Omit<Linha, "texto"> = { estado: "esperando você", pedido: pedidoEm(itens, `modelo:${p.terminal}`) };
    const dona = umaSo(partes.filter(({ run, papel }) => segura(p, run, papel.role)));
    // O nome pode vir sem o agente, que `roleName` exige.
    const papel = roleName(p.terminal) ?? roleName(`${p.terminal}-claude`);
    if (dona) dona.cartao.equipe.linhas.push({ role: dona.papel.role, cartao: dona.cartao, linha: { ...linha, ...dona.cartao.daTarefa } });
    else if (daTela({ pendente: p }, d)) semTime.push({ ...linha, texto: papel?.run ?? p.terminal, papel: papel ? nomeDoPapel(papel.role) : undefined });
  }
  return semTime;
}

/** O que uma tarefa diz de um papel que nela não trabalha nem espera a pessoa. Nada: por ela, ele está livre. `antiga`: há uma parte mais nova. */
function semTrabalhar(p: PapelDoCartao, antiga: boolean, terminou: boolean, all: Terminal[], ctx: ContextoTarefa): { estado: "falhou" | "aguardando"; motivo: string } | "entregou" | undefined {
  const [cor, escrito] = faseDoPapel(p, all, ctx);
  if (cor === "espera" || cor === "roda") return undefined;
  if (cor === "ruim" && !antiga) return { estado: "falhou", motivo: escrito };
  if (terminou || (antiga && (cor === "ruim" || p.papel.fresh))) return undefined;
  if (cor === "ok") return "entregou";
  const motivo = ctx.pendentes.some((x) => x.escolha === "esperar" && segura(x, p.run, p.role)) ? "esperando o limite voltar"
    : p.run.refazendo?.quem.includes(p.role) ? "correção pedida"
    : p.vivo ? "aberto, sem trabalhar" : "ainda não começou";
  return { estado: "aguardando", motivo };
}

/** Quem falhou, aguarda ou entregou, numa tarefa em que não trabalha nem espera a pessoa. */
function colocarOutros({ cartoes, linhas, entregaram, emTarefa }: Equipe, deFora: Map<Cartao, Set<Terminal>>, terminais: Terminal[], ctx: ContextoTarefa) {
  // De dois terminais do mesmo papel, `vivosDoRun` fica com o último: que seja o ocupado.
  const ocupado = (t: Terminal) => Number(estadoVivo(t, ctx.esperando) !== "parado");
  const emOrdem = [...terminais].sort((a, b) => ocupado(a) - ocupado(b));
  for (const cartao of cartoes) {
    // De quem é cada terminal já está decidido: sem `parent`, `vivosDoRun` não o recusa por quem o abriu.
    const all = emOrdem.filter((t) => !deFora.get(cartao)?.has(t)).map((t) => ({ ...t, parent: null }));
    const { estado } = estadoCartao(cartao.runs, all, ctx), terminou = estado === "Entregue" || estado === "Falhou";
    const maisNova = Math.max(...cartao.runs.map((r) => r.mtime));
    for (const p of umPorPapel(papeisDe(cartao.runs, all), all, ctx)) {
      if (!terminou) emTarefa.add(p.role);
      if (linhas.some((l) => l.cartao === cartao && l.role === p.role)) continue;
      const diz = semTrabalhar(p, p.run.mtime < maisNova, terminou, all, ctx);
      if (diz === "entregou") entregaram.add(p.role);
      else if (diz) linhas.push({ role: p.role, cartao, linha: { ...diz, ...cartao.daTarefa, terminal: terminais.find((t) => t.address === p.vivo?.address) } });
    }
  }
}

/** Os papéis da lista do time e, no fim de cada etapa, os que só as tarefas trazem. */
function etapasDe({ cartoes, linhas, entregaram, emTarefa }: Equipe, lido: PapeisDoTime | undefined): Etapa[] {
  const lista = lido?.papeis ?? [], dasTarefas = cartoes.flatMap((c) => c.runs).flatMap((r) => r.roles);
  const extras = new Set([...emTarefa, ...linhas.map((x) => x.role)].sort(alfabetica));
  lista.forEach((x) => extras.delete(x.role));
  const todos = [...lista, ...[...extras].map((role) => {
    const papel = dasTarefas.find((x) => x.role === role);
    return { role, label: papel ? roleLabel(papel) : nomeDoPapel(role), phase: papel?.phase };
  })];
  return phases(todos, [], lido?.fases ?? []).map(([nome, da]) => {
    const papeis = da.map(({ role, label }): PapelNoMapa => {
      const dele = ordenar(linhas.filter((l) => l.role === role).map((l) => l.linha));
      return { role, nome: label, estado: maisUrgente(dele) ?? (entregaram.has(role) ? "entregou" : "parado"), linhas: dele, doTime: lista.find((x) => x.role === role) };
    });
    return { nome, estado: maisUrgente(papeis)!, papeis };
  });
}

/** "1 trabalhando, 1 esperando você, 2 falharam". Vazio se não há ninguém, ou se ninguém trabalha e a lista do time não foi lida ou uma tarefa espera a pessoa. */
function resumir(todos: { estado: EstadoNoMapa }[], lido: PapeisDoTime | undefined, espera: boolean): string {
  const partes = (["trabalhando", "esperando você", "falhou", "aguardando"] as const).flatMap((estado) => {
    const n = todos.filter((x) => x.estado === estado).length;
    return n ? [`${n} ${estado === "aguardando" ? "na fila" : estado === "falhou" && n > 1 ? "falharam" : estado}`] : [];
  });
  return partes.join(", ") || (todos.length && lido && !lido.erro && !espera ? "todos parados" : "");
}

export function mapa(d: Dados): Mapa {
  const { runs, terminais, ctx, itens, papeis, orgs } = d;
  const equipes = equipesDe(d);
  const { semTime: semEquipe, deFora } = colocarTerminais(equipes, d);
  const semTime = semEquipe.filter(({ terminal }) => daTela({ terminal }, d));
  semTime.push(...colocarSeguradas(equipes, d));
  // Antes de `colocarOutros`: num time de líder fechado, uma falha ou uma espera não bastam.
  const visiveis = equipes.filter((e) => e.lider || e.linhas.length);

  const abriu = (e: Equipe) => e.lider?.created_ms ?? Infinity;
  visiveis.sort((a, b) => alfabetica(a.nome, b.nome) || abriu(a) - abriu(b) || alfabetica(a.chave, b.chave));
  // A pasta do líder não basta: ele pode comandar o time de outra.
  const mostra = ({ lider, pastas }: Equipe) => !orgs || (lider ? naTela(orgDoLider(lider, runs, terminais, orgs), orgs) : pastas.some((pasta) => pastaNaTela(pasta, orgs)));
  const faixas = visiveis.filter(mostra).map((e): Faixa => {
    colocarOutros(e, deFora, terminais, ctx);
    const { chave, nome, lider } = e, avulsos = ordenar(e.avulsos);
    const lido = papeis?.times.find((t) => t.pasta === e.pedido.pasta && t.tipo === e.pedido.tipo);
    const etapas = etapasDe(e, lido);
    const repetido = visiveis.some((x) => x !== e && x.nome === nome);
    return {
      chave, nome, lider, etapas, pasta: e.pedido.pasta,
      terminal: repetido ? lider && (lider.name ?? lider.address) : undefined,
      estado: !lider ? "líder fechado" : ctx.adiados?.has(lider.address) ? "parado" : estadoLider(lider, ctx),
      pedido: pedidoEm(itens, lider?.address),
      avulsos,
      resumo: resumir([...etapas.flatMap((x) => x.papeis), ...avulsos], lido, e.espera),
      erro: lido?.erro ?? undefined,
    };
  });
  return { faixas, semTime: ordenar(semTime), fechados: equipes.filter(mostra).length - faixas.length };
}

/** O que pedir ao `papeis_dos_times`: um por faixa, e o `cwd` de cada papel vivo. */
export function aLer(times: Time[], terminais: Terminal[]): { times: { pasta: string; tipo: string }[]; pastas: string[] } {
  // Todo time de líder fechado: só depois de saber as pastas dá para dizer qual deles terá uma faixa.
  const pedidos = [...lideresVivos(terminais).map(pedidoDoLider), ...times.filter((t) => !t.lider).map(pedidoDoFechado)];
  const pastas = terminais.flatMap((t) => (t.state === "live" && !isCto(t) && roleName(t.name) && t.cwd) || []);
  // Sem repetir e em ordem: a tela relê quando isto muda.
  return {
    times: [...new Map(pedidos.map((p) => [`${p.pasta}|${p.tipo}`, p])).entries()].sort(([a], [b]) => alfabetica(a, b)).map(([, p]) => p),
    pastas: [...new Set(pastas)].sort(alfabetica),
  };
}
