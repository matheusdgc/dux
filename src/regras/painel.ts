/**
 * Porte do `team.js` do painel do Herdr: os mesmos nomes e o mesmo comportamento, conferidos por
 * `tests/paridade`. O estado que o painel guarda em `shared` entra por `ligar`.
 */
import type { Papel, Run, Tamanho, Terminal } from "../tipos";
import { MARCA, semCodigo } from "./codigo";

type T = Partial<Terminal>;

/** O que o `team.js` importa de "herdr". */
export interface Memoria {
  shared(chave: string): unknown;
  setShared(chave: string, valor: unknown): void;
}
const guardado = new Map<string, unknown>();
let memoria: Memoria = { shared: (k) => guardado.get(k), setShared: (k, v) => void guardado.set(k, v) };
export const ligar = (m: Memoria) => { memoria = m; };

export const PHASE_ORDER = ["Produto", "Estratégia", "Design", "Criação", "Construção", "Revisão", "Entrega"];
export const ROLE: Record<string, string> = { po: "PO", uiux: "UI/UX", back: "Back", front: "Front", qa: "QA", security: "Segurança", devops: "DevOps" };
const KNOWN = "orquestracao.roles";
const AGENTS = "orquestracao.agents";
const BUILTIN_AGENTS = ["claude", "deepseek", "antigravity"];

const objeto = (v: unknown) => (v && typeof v === "object" ? v : {});

/** Guarda os agentes do `models` de um run. Sem isso, só os de fábrica são reconhecidos em `roleName`. */
export function rememberAgents(models: Record<string, string> | null | undefined) {
  if (!models || JSON.stringify(models) === JSON.stringify(memoria.shared(AGENTS))) return;
  memoria.setShared(AGENTS, models);
}

export const knownAgents = (): string[] => [...new Set([...BUILTIN_AGENTS, ...Object.keys(objeto(memoria.shared(AGENTS)))])];

/** O template que abre cada líder e o nome dele no painel. */
export const LEADERS: Record<string, string> = { cto: "CTO", cmo: "CMO", lider: "Líder" };

/** "cto", "cmo", "lider" ou null. Pelo nome também: depois de reiniciar, o terminal volta sem o template. */
export function leaderType(t: T): string | null {
  const m = /^([a-z]+)-/.exec(t.name ?? "");
  return t.template && LEADERS[t.template] ? t.template : m && LEADERS[m[1]] && !roleName(t.name) ? m[1] : null;
}
/** Uma frente livre ("lider") é chamada pelo nome da frente. */
export function leaderKind(t: T): string | null {
  const kind = leaderType(t);
  return kind === "lider" ? t.labels?.["herdr.frente"] || LEADERS.lider : kind && LEADERS[kind];
}
/** Qualquer líder, não só o CTO. */
export const isCto = (t: T) => leaderKind(t) !== null;

export const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** O template, o começo do nome e o primeiro pedido de um líder novo. `parent`: o projeto, quando a pasta fica dentro dele. */
export function leaderStart(kind: string, folder: string, task: string, front = "", parent = "") {
  const base = slug((parent || folder).split(/[\\/]/).filter(Boolean).pop() ?? "");
  const stem = `${kind}-${base}`;
  const first = kind === "lider"
    ? `Você é o líder da frente ${front} em ${folder}. Comece pela seção "Sua frente" das suas instruções (vínculo, .herdr/team.md e entrevista se ele não existir).`
    : kind === "cmo"
    ? `Você é o CMO da marca em ${folder}. Comece pela seção "Sua marca" das suas instruções de CMO (vínculo, marca.md e entrevista se ele não existir).`
    : `Você é o CTO do projeto em ${folder}. Comece pela seção "Seu projeto" das suas instruções de CTO (vínculo, team.md e entrevista se ele não existir, outros CTOs).`;
  const inside = parent ? ` Esta pasta fica dentro de ${parent}, que tem outro time: trabalhe só nela.` : "";
  return {
    template: kind,
    stem: stem.length > 29 ? stem.slice(0, 29).replace(/-[^-]*$/, "") : stem,
    prompt: first + inside + (task ? ` Depois disso, a primeira tarefa da pessoa: ${task}` : " Depois, espere a primeira tarefa da pessoa."),
  };
}

export interface Frente {
  kind: string;
  front?: string;
}
/** `open`: o líder vivo da frente. `wait`: frente livre sem nome. Senão, a pasta onde criar. */
export interface AlvoLider<X> {
  open?: X;
  wait?: true;
  folder?: string;
  kind?: string;
  front?: string;
  label?: string;
  parent?: string;
}

/** Onde fica o líder de uma frente: a pasta do projeto se estiver livre ou já for dela, senão uma subpasta. */
export function leaderTarget<X extends T>(all: X[], folder: string, fixed: Frente | null, kind: string, front = ""): AlvoLider<X> {
  front = kind !== "lider" ? "" : front.trim() || (fixed?.kind === "lider" ? fixed.front ?? "" : "");
  if (kind === "lider" && !front) return { wait: true };
  const ours = (fx: { kind: string | null; front?: string } | null) =>
    fx?.kind === kind && (kind !== "lider" || fx.front?.toLowerCase() === front.toLowerCase());
  const live = (f: string) => all.find((t) => t.state === "live" && ours({ kind: leaderType(t), front: t.labels?.["herdr.frente"] || front })
    && norm(t.labels?.["herdr.project"] ?? t.cwd) === norm(f));
  const who = kind === "lider" ? `líder de ${front}` : kind.toUpperCase();
  const here = live(folder);
  if (here) return { open: here };
  if (fixed ? ours(fixed) : !ctoOfProject(all, folder)) return { folder, kind, front, label: `criar ${who}` };
  const sub = kind === "cmo" ? "marketing" : kind === "lider" ? slug(front) : "dev";
  const path = `${folder.replace(/[\\/]+$/, "")}/${sub}`;
  const there = live(path);
  return there ? { open: there } : { folder: path, kind, front, label: `criar ${who} em ${sub}/`, parent: folder };
}

/** A frente de uma pasta pelo texto do `.herdr/team.md`; null sem ele. */
export function frontOfTeam(text: string | null | undefined): Frente | null {
  if (text == null) return null;
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const field = (k: string) => new RegExp(`^${k}:\\s*(.+?)\\s*$`, "m").exec(head)?.[1]?.replace(/^(["'])(.*)\1$/, "$2");
  const front = field("frente"), area = (field("area") ?? "dev").toLowerCase();
  if (front) return { kind: "lider", front };
  if (area === "marketing") return { kind: "cmo" };
  if (area !== "dev") return { kind: "lider", front: area[0].toUpperCase() + area.slice(1) };
  return { kind: "cto" };
}

/** Agente paralelo: aberto por um líder fora de uma tarefa, sem nome de papel. */
export function isSide(t: T, all: T[]) {
  return !!t.parent && !isCto(t) && !roleName(t.name) && all.some((c) => c.address === t.parent && isCto(c));
}

/** As últimas linhas com texto. */
export const fimDaTela = (text: string | null | undefined) => (text ?? "").split(/\r?\n/).filter((l) => l.trim()).slice(-8);

/** Um diálogo esperando a pessoa no fim da tela. Só as últimas linhas: as de cima já foram respondidas. */
export function onDialog(text: string | null | undefined) {
  return fimDaTela(text).some((l) => /Enter to (confirm|select)|Esc to (cancel|reject)|Do you trust|trust (this|the) (folder|directory)|Yes, proceed|\(y\/n\)|Allow (once|always)|Press enter to continue/i.test(l));
}

/** O nome do terminal de um papel: `<run>-<papel>-<agente>`, com um agente conhecido. */
export function roleName(name: string | null | undefined) {
  const m = /^([a-z0-9-]+)-([a-z][a-z0-9]{1,10})-([a-z][a-z0-9]*)$/.exec(name ?? "");
  return m && knownAgents().includes(m[3]) ? { run: m[1], role: m[2], agent: m[3] } : null;
}

export interface PapelVivo {
  address: string;
  agent: string;
  status: string | null;
}
/** Os terminais vivos de um run, por papel. */
export function roleTerminals(all: Terminal[], runId: string, roles: { role: string }[]): Record<string, PapelVivo> {
  const names = roles.map((x) => x.role).filter((n) => /^[a-z][a-z0-9]{1,10}$/.test(n));
  if (!names.length) return {};
  const re = new RegExp(`^${runId.replace(/[^a-z0-9-]/g, "")}-(${names.join("|")})-([a-z][a-z0-9]*)$`);
  const out: Record<string, PapelVivo> = {};
  for (const t of all) {
    const m = t.state === "live" && re.exec(t.name ?? "");
    if (m) out[m[1]] = { address: t.address, agent: m[2], status: t.status };
  }
  return out;
}

/** `[fase, papéis]` na ordem das fases, sem os papéis escondidos. `order`: a ordem própria do run (`runOrder`). */
export function phases<X extends { role: string; phase?: string | null }>(roles: X[], hidden: string[] = [], order: string[] = []): [string, X[]][] {
  const groups = new Map<string, X[]>();
  for (const x of roles) {
    if (hidden.includes(x.role)) continue;
    const ph = x.phase || "Outros";
    groups.set(ph, [...(groups.get(ph) ?? []), x]);
  }
  const rank = phaseRank(order);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
}

export const phaseRank = (order: string[] = []) => order.length
  ? (ph: string) => { const i = order.indexOf(ph), f = PHASE_ORDER.indexOf(ph); return i >= 0 ? i : ph === "Outros" ? 999 : 500 + (f >= 0 ? f : 99); }
  : (ph: string) => { const i = PHASE_ORDER.indexOf(ph); return i >= 0 ? i : ph === "Outros" ? 99 : 50; };

/** "médio · subiu de leve". Só para o Claude: o tamanho escolhe o modelo dele. */
export const sizeText = (tm: Tamanho | null | undefined, agent?: string | null) => {
  if (agent && agent !== "claude") return null;
  const name = (s: string) => (s === "medio" ? "médio" : s);
  return tm?.efetivo ? name(tm.efetivo) + (tm.pedido && tm.pedido !== tm.efetivo ? ` · subiu de ${name(tm.pedido)}` : "") : null;
};

/** "Hoje: 6 leve · 3 médio": as tarefas delegadas desde a meia-noite local. `now` em segundos. */
export const sizeSummary = (runs: { roles: { tamanho?: Tamanho }[] }[], now = Date.now() / 1000) => {
  const d = new Date(now * 1000), start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
  const n: Record<string, number> = { leve: 0, medio: 0, pesado: 0 };
  for (const r of runs) for (const { tamanho: tm } of r.roles) {
    if (tm?.em && tm.em >= start && tm.em <= now && tm.efetivo in n) n[tm.efetivo]++;
  }
  const parts = Object.entries(n).filter(([, c]) => c).map(([k, c]) => `${c} ${k === "medio" ? "médio" : k}`);
  return parts.length ? `Hoje: ${parts.join(" · ")}` : null;
};

/** O espaço onde mostrar um terminal sem aba: o da pasta dele, senão o ativo; null se já tem aba. */
export const placeFor = (term: T | undefined, paneList: { terminal: string }[], spaceList: { id: string; folder?: string | null; active: boolean }[]) => {
  if (!term || paneList.some((p) => p.terminal === term.address)) return null;
  const cwd = norm(term.cwd);
  const own = spaceList.find((s) => s.folder && (cwd === norm(s.folder) || cwd.startsWith(`${norm(s.folder)}/`)));
  return (own ?? spaceList.find((s) => s.active))?.id ?? null;
};

/** A ordem das fases de um run: só as frentes livres têm uma própria. */
export const runOrder = (r: Pick<Run, "etapas" | "fases">) => (r.fases ? (r.etapas?.length ? r.etapas : r.fases) : []);

export const roleLabel = (x: { role: string; label?: string | null }) => x.label || ROLE[x.role] || x.role;

/** Guarda o nome de cada papel visto, para `knownRoles`. */
export function rememberRoles(runs: { roles: { role: string; label?: string | null }[] }[]) {
  const seen = knownRoles();
  for (const r of runs) for (const x of r.roles) seen[x.role] = roleLabel(x);
  if (JSON.stringify(seen) !== JSON.stringify(knownRoles())) memoria.setShared(KNOWN, seen);
}

/** Papel → nome. */
export const knownRoles = (): Record<string, string> => ({ ...ROLE, ...objeto(memoria.shared(KNOWN)) });

/** Compara pastas: barras, maiúsculas e a barra do fim não importam. */
export const norm = (p: string | null | undefined) => (p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** O líder vivo de um projeto: pelo rótulo `herdr.project`, senão por onde ele roda. */
export function ctoOfProject<X extends T>(all: X[], folder: string | null | undefined): X | undefined {
  const f = norm(folder);
  return all.find((t) => t.state === "live" && isCto(t)
    && (norm(t.labels?.["herdr.project"]) === f || (!t.labels?.["herdr.project"] && (norm(t.cwd) === f || norm(t.cwd).startsWith(`${f}/`)))));
}

/**
 * A pergunta com que um agente terminou a vez, pela tela; "(+N perguntas)" se há mais; null se não perguntou nada.
 * De propósito diferente do painel: aqui letra acentuada é letra ("Publico já?", "Sautéed for 3s"), e lá não; e com
 * perguntas marcadas para pedidos da Central vem uma linha para cada marca, com ela no fim, e uma para as sem marca.
 */
export function lastQuestion(text: string | null | undefined): string | null {
  const lines = (text ?? "").split(/\r?\n/).map((l) => l.replace(/\s+$/, ""));
  let end = lines.length - 1;
  while (end >= 0 && !/^\s*[*·✻✽✢✳∗]\s*\p{Lu}\p{Ll}+ed for \d/u.test(lines[end])) end--;
  if (end < 0) return null;
  // Da linha "●" da resposta; se ela já saiu da tela, de depois do pedido da pessoa (❯ ou >) ou do topo.
  let start = end - 1;
  while (start >= 0 && !/^\s*[●⏺❯>]/.test(lines[start])) start--;
  if (start < 0 || /^\s*[❯>]/.test(lines[start])) start++;
  const paras: string[][] = [[]];
  let code = false;
  for (const l of lines.slice(start, end).map((x) => x.trim().replace(/^[●⏺]\s*/, ""))) {
    if (l.startsWith("```") || l.startsWith("~~~")) { code = !code; continue; }
    if (code || l.startsWith(">")) continue;
    if (!l) { paras.push([]); continue; }
    paras[paras.length - 1].push(l);
  }
  const blocos = separarPorMarca(paras.map((p) => p.join(" "))).map(({ texto, codigos }) => ({ asks: perguntasEm(texto), codigos }));
  const resumir = ([primeira, ...outras]: string[]) =>
    (outras.length ? `${primeira} (+${outras.length} ${outras.length > 1 ? "perguntas" : "pergunta"})` : primeira);
  // A marca é só da última pergunta antes dela.
  const soltas = blocos.flatMap(({ asks, codigos }) => (codigos.length ? asks.slice(0, -1) : asks));
  const linhas = blocos.filter((b) => b.codigos.length && b.asks.length)
    .map(({ asks, codigos }) => asks[asks.length - 1] + codigos.map((c) => ` [pedido ${c}]`).join(""));
  if (soltas.length) linhas.push(resumir(soltas));
  return linhas.join("\n") || null;
}

/** Um "?" que fecha uma frase; código e URL não são pergunta. */
const perguntasEm = (texto: string) => (texto.replace(/`[^`]*`|https?:\/\/\S+/g, "")
  .match(/[^.!?]*[\p{L}\p{N}_][)"'*_”»]*\?(?=[\s)"'*_”»]|$)/gu) ?? []).map((q) => q.trim());

/** Uma pergunta no fim do texto, com as opções dela, "(Azul · Verde)", ou sem. Outra frase depois do "?" não serve. */
const FIM_DE_PERGUNTA = /(\?[\s)"'*_”»`]*)(?:\((?:[^()]|\([^()]*\))*·(?:[^()]|\([^()]*\))*\)[\s*_`]*)?$/;

/** Os trechos de uma resposta, cada um com os códigos que marcam a pergunta que o termina. Uma marca em outro lugar só cita um pedido. */
function separarPorMarca(paragrafos: string[]) {
  const blocos: { texto: string; codigos: string[] }[] = [];
  let texto = "";
  function fechar(...codigos: string[]) {
    blocos.push({ texto, codigos });
    texto = "";
  }
  for (const p of paragrafos) {
    // Um parágrafo só de marcas é da pergunta que vem antes dele.
    if (semCodigo(p)) fechar();
    const [antes, ...resto] = p.split(MARCA);
    texto += antes;
    for (let i = 0; i < resto.length; i += 2) {
      const codigo = resto[i].toLowerCase(), ultimo = blocos[blocos.length - 1];
      if (FIM_DE_PERGUNTA.test(texto)) {
        texto = texto.replace(FIM_DE_PERGUNTA, "$1");   // um "?" numa opção não é outra pergunta
        fechar(codigo);
      } else if (!texto.trim() && ultimo?.codigos.length) ultimo.codigos.push(codigo);
      texto += resto[i + 1];
    }
  }
  fechar();
  return blocos;
}

/** "Refazendo: Back, porque QA reprovou e Segurança bloqueou". `busy`: o papel está trabalhando agora. */
export function reworkLine(r: Pick<Run, "roles" | "refazendo">, busy: (role: string) => boolean): string | null {
  const f = r.refazendo;
  if (!f?.quem?.length) return null;
  const by = (id: string): Partial<Papel> & { role: string } => r.roles.find((x) => x.role === id) ?? { role: id };
  const list = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} e ${a[a.length - 1]}` : a[0]);
  const now = f.quem.filter(busy);
  const who = list((now.length ? now : f.quem).map((q) => roleLabel(by(q))));
  const why = list(f.por.map((q) => `${roleLabel(by(q))} ${/BLOQUEI/i.test(by(q).verdict ?? "") ? "bloqueou" : "reprovou"}`));
  return `${now.length ? "Refazendo" : "Correção pedida a"}: ${who}${why ? `, porque ${why}` : ""}`;
}

/** "PRONTO", "CONCLUÍDO" e parecidos são só um estado, não reprovam. */
export const verdictFails = (v: string | null | undefined) =>
  !/^(APROVADO|SEM BLOQUEIO)/i.test(v ?? "") && /REPROVAD|BLOQUEI|FALHOU|N[ÃA]O APROVADO|NEGAD/i.test(v ?? "");

/** "reprovou" ou "bloqueou" quando a revisão atual do papel não passou; senão null. */
export const failWord = (info: Pick<Papel, "verdict" | "verdict_old"> | null | undefined) =>
  (info?.verdict && !info.verdict_old && verdictFails(info.verdict) ? (/BLOQUEI/i.test(info.verdict) ? "bloqueou" : "reprovou") : null);
