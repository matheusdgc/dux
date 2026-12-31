/** Quem está esperando a pessoa: as regras `waitingAgents`, `asking` e `splitAsk` do `main.js` do painel. */
import type { Pendente, Run, Terminal } from "../tipos";
import { codigosDe, semCodigo } from "./codigo";
import { proxima } from "./datas";
import { rotuloDoModelo } from "./limites";
import { fimDaTela, isCto, isSide, knownRoles, leaderKind, norm, onDialog, roleName, slug } from "./painel";

export type TipoEspera = "pergunta" | "permissao" | "modelo" | "erro";

export interface ItemEspera {
  /** A chave em `responderDepois`. */
  chave: string;
  /** O número a guardar em `responderDepois[chave]`: o item volta quando ele muda. `null` se falta ler a tela. */
  vez: number | null;
  tipo: TipoEspera;
  terminal?: Terminal;
  pendente?: Pendente;
  /** O papel e a tarefa dele, ou o nome de quem não é um papel. */
  titulo: string;
  /** "Front" e "login"; faltam em quem não é um papel de uma tarefa. */
  papel?: string;
  tarefa?: string;
  /** "loja (CTO)"; só a pasta sem um líder; "" numa tarefa segurada, que não diz o projeto. */
  time: string;
  motivo: string;
  /** Na ordem da tela: a opção 1 é a primeira. */
  opcoes: string[];
  /** Os dos pedidos da Central que uma pergunta marcou. O Dux pode não conhecer um deles. */
  codigos: string[];
  /** Cada pergunta com os códigos dela: um líder pode perguntar sobre dois pedidos de uma vez. Vazia se não é uma pergunta. */
  perguntas: { texto: string; codigos: string[] }[];
}

/** Código → o que o líder perguntou sobre esse pedido, sem o texto dos outros. */
export function perguntasDosPedidos(itens: ItemEspera[]): Map<string, string> {
  const todas = new Map<string, string>();
  for (const { texto, codigos } of itens.flatMap((i) => i.perguntas)) {
    for (const c of codigos) todas.set(c, [todas.get(c), texto].filter(Boolean).join(" "));
  }
  return todas;
}

/** O pedido que está na tela. A resposta leva estes campos, para o núcleo recusar se ele mudou. */
export const pedidoDe = ({ terminal: t, vez }: Pick<ItemEspera, "terminal" | "vez">) =>
  t ? { status_ms: t.status_ms, turn: t.turn, status_msg: t.status_msg } : { vez };
export const idDoPedido = (item: Pick<ItemEspera, "chave" | "terminal" | "vez">) => `${item.chave} ${JSON.stringify(pedidoDe(item))}`;

/** Só o prefixo de uma pergunta, como no Rust: "Bash: npm test" diz o que o agente quer fazer. */
export const semPrefixo = (msg: string | null | undefined) => (msg ?? "").replace(/^answer:/, "").trim();

/** A pergunta e as opções de "answer: <pergunta> (<opção> · <opção>)", sem cortar. */
function partir(msg: string | null | undefined): { question?: string; options?: string } {
  const text = semPrefixo(msg);
  if (!text) return {};
  if (text.endsWith(")")) {   // o parêntese das opções pode ter outros dentro, como "(Recommended)"
    let depth = 0, i = text.length - 1;
    for (; i >= 0; i--) {
      if (text[i] === ")") depth++;
      else if (text[i] === "(" && --depth === 0) break;
    }
    const inner = i > 0 ? text.slice(i + 1, -1) : "";
    if (inner.includes("·")) return { question: text.slice(0, i).trim(), options: inner.trim() };
  }
  return { question: text };
}

/** Separa só nos "·" fora de parênteses: um a mais trocaria o número das opções seguintes, que é a resposta. */
function separarOpcoes(options: string | undefined): string[] {
  if (!options) return [];
  const opcoes = [""];
  let depth = 0;
  for (const c of options) {
    if (c === "(") depth++;
    else if (c === ")") depth--;
    if (c === "·" && depth === 0) opcoes.push("");
    else opcoes[opcoes.length - 1] += c;
  }
  return opcoes.map((o) => o.trim());
}

const cut = (s: string | undefined, n: number) => (s && s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** `splitAsk` do painel: a pergunta e as opções, cortadas para caber no cartão. */
export function separarPergunta(msg: string | null | undefined): { question?: string; options?: string } {
  const { question, options } = partir(msg);
  return { question: cut(question, 260), options: cut(options, 160) };
}

/** Tira a marca só de uma pergunta: numa permissão, o texto é o que o agente vai fazer. */
const paraLer = (t: Terminal, texto: string) => (tipoDoBloqueio(t) === "pergunta" ? semCodigo(texto) : texto);
/** A mensagem inteira de um terminal, como a pessoa a lê. */
export const mensagemDe = (t: Terminal) => paraLer(t, semPrefixo(t.status_msg));

/** Por que um terminal espera, em uma linha. `naTela`: parou num diálogo que só a tela mostra. */
export function motivoDoTerminal(t: Terminal, naTela = false): string {
  // A marca sai depois de separar as opções, que têm de ser as que viram botões, e antes de cortar, que a deixaria pela metade.
  const question = cut(paraLer(t, partir(t.status_msg).question ?? ""), 260);
  if (question) return question.replace(/\s+/g, " ");
  if (t.status === "error") return "Parou com um erro. Abra o terminal para ver.";
  if (t.status === "blocked") {
    return { question: "Fez uma pergunta. Responda no terminal.", permission: "Pede uma permissão. Responda no terminal." }[t.status_kind ?? ""]
      ?? "Parou e espera você. Abra o terminal para ver.";
  }
  return `Parou num aviso ${naTela ? "na tela" : "antes de começar"}. Clique para abrir o terminal e responder.`;
}

/** O nome que "Limites" mostra; sem ele, "claude" → "Claude". `uso`: o de `Limites`. */
export const nomeDoModelo = (modelo: string | null | undefined, uso: unknown) =>
  modelo ? rotuloDoModelo(modelo, uso) ?? modelo.replace(/^./, (l) => l.toUpperCase()) : "";

/** Por que uma tarefa segurada espera. */
export function motivoDoPendente(p: Pendente, uso: unknown): string {
  if (p.tipo === "sem-modelo") return `Nenhum modelo sobrou para esta tarefa (${p.motivo}). Ela fica parada até você continuar.`;
  return `${nomeDoModelo(p.modelo, uso)} está em ${p.motivo}. A tarefa espera você escolher.`;
}

/** Uma tarefa segurada espera a pessoa só até ela escolher; "esperar" espera o limite. */
export const semEscolha = (p: Pendente) => !p.escolha;

/** O nome do botão de "continuar", "proximo" ou "esperar" nesta tarefa. `agora` em segundos. */
export function nomeDaEscolha(p: Pendente, escolha: string, uso: unknown, agora: number): string {
  if (escolha === "continuar") return p.modelo ? `Continuar no ${nomeDoModelo(p.modelo, uso)}` : "Continuar";
  if (escolha === "proximo") return `Trocar para ${nomeDoModelo(p.proximo, uso)}`;
  return p.volta && p.volta > agora ? `Esperar até ${proxima(p.volta, agora)}` : "Esperar o limite";
}

/** A última escolha de modelo que chegou ao Herdr, com o motivo por que a tarefa esperava. */
export interface UltimaEscolha {
  terminal: string;
  tipo?: string;
  modelo?: string;
  /** Ver `Pendente`. */
  escolha: string;
  /** O nome do botão que a pessoa clicou. */
  rotulo: string;
  /** Quando ela clicou, em segundos. */
  quando: number;
}

/** As outras que esperam pelo mesmo motivo, pela regra do painel: só as que já esperavam quando a pessoa escolheu. */
export const mesmoMotivo = (u: UltimaEscolha | null, itens: ItemEspera[]): ItemEspera[] => (!u ? [] : itens.filter(({ pendente: p }) =>
  p && semEscolha(p) && p.terminal !== u.terminal && p.em <= u.quando
  && (u.tipo === "sem-modelo" ? p.tipo === "sem-modelo" : p.tipo !== "sem-modelo" && p.modelo === u.modelo)
  && (u.escolha !== "proximo" || !!p.proximo)));

/** Um texto num inteiro seguro, sempre o mesmo. */
const numeroDe = (texto: string) => [...texto].reduce((n, c) => (n * 65599 + c.codePointAt(0)!) % 68719476731, 0);

/** O fim da tela sem os espaços e sem a marca (`❯`, `>` ou, no Codex, `›`) da opção escolhida, que anda sem o diálogo mudar. */
const semMarca = (tela: string) => fimDaTela(tela).map((l) => l.replace(/^([\s│┃|]*)[❯›>]/, "$1").replace(/\s+/g, "")).join("\n");

/** `turn` só muda no fim da vez, e `status_ms` não muda entre dois `blocked` seguidos: o texto evita esconder o próximo pedido. */
function vezDe(t: Terminal, texto: string | undefined, soNaTela: boolean): number | null {
  if (t.status_ms !== null && !soNaTela) return numeroDe(`${t.status_ms} ${t.status_msg}`);
  // Nada no terminal muda quando vem outro diálogo, nem ao abrir o agente de novo.
  return texto === undefined ? null : numeroDe(`${t.status_ms ?? t.turn} ${t.status_msg} ${semMarca(texto)}`);
}

const nomeDoPapel = (role: string) => knownRoles()[role] ?? role;
const tituloDoPapel = (role: string, run: string) => `${nomeDoPapel(role)}, ${run}`;

export function titulo(t: Terminal): string {
  const papel = roleName(t.name), nome = t.name ?? t.address;
  return isCto(t) ? `${leaderKind(t)}, ${nome}` : papel ? tituloDoPapel(papel.role, papel.run) : nome;
}

/** A do projeto; sem o rótulo, a pasta onde ele roda. */
export const pastaDe = (t: Terminal) => t.labels["herdr.project"] || t.cwd || "";
/** O nome que a tarefa tem em Times. Só com a mesma pasta: outro projeto pode ter uma tarefa de mesmo nome. */
export function nomeDaTarefa({ terminal: t, tarefa }: Pick<ItemEspera, "terminal" | "tarefa">, runs: Run[]): string | undefined {
  const dela = (r: Run) => r.run === tarefa && [r.project, r.folder].some((p) => p && norm(p) === norm(pastaDe(t!)));
  const run = t && runs.find(dela);
  return run?.sigla || run?.objetivo || tarefa;
}
/** "Front, Arrumar o login": como `titulo`, com o nome que a tarefa tem em Times. */
export function nomeDoTerminal(t: Terminal, runs: Run[]): string {
  const papel = isCto(t) ? null : roleName(t.name);
  return papel ? `${nomeDoPapel(papel.role)}, ${nomeDaTarefa({ terminal: t, tarefa: papel.run }, runs)}` : titulo(t);
}
export const lideresVivos = (all: Terminal[]) => all.filter((t) => t.state === "live" && isCto(t));

/** Uma subpasta leva o nome do projeto junto: a de outro time conhecido, ou uma das que o painel cria para uma frente. */
export function nomeDoProjeto(pasta: string, tipo: string | null, conhecidas: Set<string>): string {
  const partes = pasta.split(/[\\/]/).filter(Boolean);
  const dentro = conhecidas.has(norm(pasta).replace(/\/[^/]*$/, ""))
    || ["marketing", "dev", slug(tipo ?? "")].includes(partes[partes.length - 1]);
  return partes.slice(dentro ? -2 : -1).join("/");
}
/** "site, em clienteB" se outra de `todas` também se chama "site": sobe até a pasta que as separa. */
export function comACima(nome: string, pasta: string, todas: string[]): string {
  const partes = pasta.split(/[\\/]/).filter(Boolean), n = nome.split("/").length;
  const fim = (p: string, k: number) => norm(p).split("/").filter(Boolean).slice(-k).join("/");
  const repete = (k: number) => todas.some((outra) => norm(outra) !== norm(pasta) && fim(outra, k) === fim(pasta, k));
  if (partes.length <= n || !repete(n)) return nome;
  let k = n + 1;
  while (k < partes.length && repete(k)) k++;
  return `${nome}, em ${partes.slice(-k, -n).join("/")}`;
}
export const nomeDoTime = (projeto: string, tipo: string | null) => (tipo ? `${projeto} (${tipo})`.trim() : projeto);

/** Um líder vivo, com o nome que o time dele tem em Times. */
export interface Lider { terminal: Terminal; nome: string }

/**
 * "loja (CTO)"; só a pasta sem um líder. O líder é quem o abriu ou, como em `times`, o da mesma pasta.
 * `projetos`: as pastas das tarefas, `lideres`: os de `lideresComNome`, e `pastas`: ver `times`, para o nome sair igual ao de lá.
 */
export function time(t: Terminal, all: Terminal[], projetos: string[], lideres: Lider[] = [], pastas: string[] = []): string {
  const conhecidas = new Set([...projetos, ...lideresVivos(all).map(pastaDe)].map(norm));
  const pasta = pastaDe(t);
  const lider = isCto(t) ? t : all.find((c) => c.address === t.parent && isCto(c))
    ?? lideresVivos(all).find((c) => pasta && norm(pastaDe(c)) === norm(pasta));
  const tipo = lider ? leaderKind(lider) : null, dele = (lider && pastaDe(lider)) || pasta;
  return lideres.find((l) => l.terminal.address === lider?.address)?.nome ?? nomeDoTime(comACima(nomeDoProjeto(dele, tipo, conhecidas), dele, [...projetos, ...pastas]), tipo);
}

/** Uma caixa com mais de um código não diz qual parte do texto é de qual pedido. */
function perguntasDaCaixa(t: Terminal, motivo: string): ItemEspera["perguntas"] {
  const codigos = codigosDe(t.status_msg);
  return [{ texto: codigos.length > 1 ? "O líder tem perguntas no terminal." : motivo, codigos }];
}

function tipoDoBloqueio(t: Terminal): TipoEspera {
  if (t.status_kind === "question") return "pergunta";
  if (t.status_kind === "permission" || t.status_kind === "auth") return "permissao";
  return t.status_msg?.startsWith("answer:") ? "pergunta" : "permissao";
}

/**
 * Líderes, papéis e agentes paralelos que esperam a pessoa, e as tarefas seguradas sem escolha.
 *
 * `travados`: líder ou papel sem status 20 s depois de abrir; um líder, só com um diálogo na tela: sem ele, é o agente que ainda não chegou (`semAgente`). `telas`: endereço → a tela, dos que foram
 * lidos; um paralelo com um diálogo nela (`onDialog`) espera a pessoa. `perguntas`: endereço de um líder → a pergunta no fim da resposta (`lastQuestion`).
 * `projetos`, `lideres` e `pastas`: ver `time`. `uso`: ver `nomeDoModelo`. Chame `rememberAgents(run.models)` antes, ou os papéis de um modelo registrado não aparecem.
 */
export function esperando(
  all: Terminal[],
  pendentes: Pendente[],
  travados: Set<string>,
  telas: Map<string, string>,
  perguntas: Map<string, string>,
  responderDepois: Record<string, number>,
  projetos: string[] = [],
  uso?: unknown,
  lideres?: Lider[],
  pastas?: string[],
): ItemEspera[] {
  const itens: ItemEspera[] = [];
  for (const t of all) {
    if (t.state !== "live") continue;
    const tela = telas.get(t.address);
    const emDialogo = t.status !== "working" && isSide(t, all) && onDialog(tela);
    const pedeAtencao = t.status === "blocked" || t.status === "error";
    const soNaTela = !pedeAtencao && ((travados.has(t.address) && (!isCto(t) || onDialog(tela))) || emDialogo);
    const parado = pedeAtencao || soNaTela;
    const dele = isCto(t) ? null : roleName(t.name);
    const pergunta = !parado && isCto(t) && (t.status === "done" || t.status === "idle") ? perguntas.get(t.address) : undefined;
    if (!pergunta && !(parado && (isCto(t) || roleName(t.name) || isSide(t, all)))) continue;
    const tipo = pergunta ? "pergunta" : t.status === "error" ? "erro" : t.status === "blocked" ? tipoDoBloqueio(t) : "permissao";
    // Uma linha por pedido: ver `lastQuestion`.
    const linhas = pergunta?.split("\n").map((l) => ({ texto: semCodigo(l), codigos: codigosDe(l) }));
    const motivo = linhas ? linhas.map((l) => l.texto).join(" ") : motivoDoTerminal(t, emDialogo);
    const dasPerguntas = linhas ?? (tipo === "pergunta" ? perguntasDaCaixa(t, motivo) : []);
    itens.push({
      chave: t.address,
      vez: vezDe(t, pergunta ?? tela, soNaTela),
      tipo,
      terminal: t,
      titulo: titulo(t),
      ...(dele && { papel: nomeDoPapel(dele.role), tarefa: dele.run }),
      time: time(t, all, projetos, lideres, pastas),
      motivo,
      opcoes: pergunta ? [] : separarOpcoes(partir(t.status_msg).options),
      codigos: [...new Set(dasPerguntas.flatMap((p) => p.codigos))],
      perguntas: dasPerguntas,
    });
  }
  for (const p of pendentes.filter(semEscolha)) {
    const m = /^(.+)-([a-z][a-z0-9]{1,10})$/.exec(p.terminal);
    itens.push({
      chave: `modelo:${p.terminal}`,
      vez: p.em,
      tipo: "modelo",
      pendente: p,
      titulo: m ? tituloDoPapel(m[2], m[1]) : p.terminal,
      ...(m && { papel: nomeDoPapel(m[2]), tarefa: m[1] }),
      time: "",
      motivo: motivoDoPendente(p, uso),
      opcoes: [],
      codigos: [],
      perguntas: [],
    });
  }
  return itens.filter((i) => i.vez === null || responderDepois[i.chave] !== i.vez);
}
