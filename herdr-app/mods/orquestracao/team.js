// The team of a run, shared by the panel and the canvas (the copy in mods/orquestracao-canvas/team.js
// must stay equal to this one). Roles are whatever the run delegated: the global team or roles the
// project's CTO created; herdr-runs gives each one its label and phase.
import { shared, setShared, hc } from "herdr";

export const PHASE_ORDER = ["Produto", "Estratégia", "Design", "Criação", "Construção", "Revisão", "Entrega"];
export const ROLE = { po: "PO", uiux: "UI/UX", back: "Back", front: "Front", qa: "QA", security: "Segurança", devops: "DevOps" };
const KNOWN = "orquestracao.roles";   // role -> label of every role seen, for the "Papéis" chips
const AGENTS = "orquestracao.agents"; // agent -> model name: the built-in ones and those of herdr-models
const BUILTIN_AGENTS = ["claude", "deepseek", "antigravity"];

// Remember the agents herdr-runs knows (its "models" map), only when the set changes.
export function rememberAgents(models) {
  if (!models || JSON.stringify(models) === JSON.stringify(shared(AGENTS))) return;
  setShared(AGENTS, models);
}

export function knownAgents() {
  const a = shared(AGENTS);
  return [...new Set([...BUILTIN_AGENTS, ...Object.keys(a && typeof a === "object" ? a : {})])];
}

// The leaders: the template that starts each one and what the panel calls it. A new front adds a line.
export const LEADERS = { cto: "CTO", cmo: "CMO", lider: "Líder" };

// A leader terminal (CTO, CMO...): started from a leader template, or named "cto-..."/"cmo-..." (after Herdr
// restarts, the terminal comes back as a plain shell without its template, and the person may start it again).
// A free front's leader ("lider") is called by its front: the herdr.frente label, given when it is created.
export function leaderType(t) {   // "cto", "cmo", "lider" or null
  const m = /^([a-z]+)-/.exec(t.name ?? "");
  return LEADERS[t.template] ? t.template : m && LEADERS[m[1]] && !roleName(t.name) ? m[1] : null;
}
export function leaderKind(t) {
  const kind = leaderType(t);
  return kind === "lider" ? t.labels?.["herdr.frente"] || LEADERS.lider : kind && LEADERS[kind];
}
export function isCto(t) {   // any leader; the name stays because the whole panel uses it
  return leaderKind(t) !== null;
}

// What "Novo líder" starts: the template, the terminal name stem and the first prompt.
const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// parent: the project folder when the leader's folder is a subfolder of it (marketing/): the name comes from the project.
export function leaderStart(kind, folder, task, front = "", parent = "") {
  const base = slug((parent || folder).split(/[\\/]/).filter(Boolean).pop() ?? "");
  const stem = `${kind}-${base}`;
  const first = kind === "lider"
    ? `Você é o líder da frente ${front} em ${folder}. Comece pela seção "Sua frente" das suas instruções (vínculo, .herdr/team.md e entrevista se ele não existir).`
    : kind === "cmo"
    ? `Você é o CMO da marca em ${folder}. Comece pela seção "Sua marca" das suas instruções de CMO (vínculo, marca.md e entrevista se ele não existir).`
    : `Você é o CTO do projeto em ${folder}. Comece pela seção "Seu projeto" das suas instruções de CTO (vínculo, team.md e entrevista se ele não existir, outros CTOs).`;
  const inside = parent ? ` Esta pasta fica dentro de ${parent}, que tem outro time: trabalhe só nela.` : "";
  return { template: kind, stem: stem.length > 29 ? stem.slice(0, 29).replace(/-[^-]*$/, "") : stem,
    prompt: first + inside + (task ? ` Depois disso, a primeira tarefa da pessoa: ${task}` : " Depois, espere a primeira tarefa da pessoa.") };
}

// What a row of "Novo líder" does for a project folder (fixed: frontOfTeam of its team.md) and the front picked on top.
// Each front keeps its own folder: the project's when it is free or already that front's, else a subfolder (marketing/),
// so a CTO and a CMO share a project without sharing a team.md.
// { open: <the front's live leader> } | { wait: true } (a free front with no name) | { folder, kind, front, label[, parent] }
export function leaderTarget(all, folder, fixed, kind, front = "") {
  front = kind !== "lider" ? "" : front.trim() || (fixed?.kind === "lider" ? fixed.front : "");
  if (kind === "lider" && !front) return { wait: true };
  const ours = (fx) => fx?.kind === kind && (kind !== "lider" || fx.front.toLowerCase() === front.toLowerCase());
  const live = (f) => all.find((t) => t.state === "live" && ours({ kind: leaderType(t), front: t.labels?.["herdr.frente"] || front })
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

// Which front a folder belongs to, from its .herdr/team.md: null without one; "frente:" or an area other than
// dev/marketing is a free front; "area: marketing" the CMO's; anything else (no frontmatter, area: dev) the CTO's.
export function frontOfTeam(text) {
  if (text == null) return null;
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";   // a BOM from Windows editors
  const field = (k) => new RegExp(`^${k}:\\s*(.+?)\\s*$`, "m").exec(head)?.[1]?.replace(/^(["'])(.*)\1$/, "$2");
  const front = field("frente"), area = (field("area") ?? "dev").toLowerCase();
  if (front) return { kind: "lider", front };
  if (area === "marketing") return { kind: "cmo" };
  if (area !== "dev") return { kind: "lider", front: area[0].toUpperCase() + area.slice(1) };
  return { kind: "cto" };
}

// Agents a CTO opened outside a run (a /bunshin session, a helper): its children with no role name.
export function isSide(t, all) {
  return !!t.parent && !isCto(t) && !roleName(t.name) && all.some((c) => c.address === t.parent && isCto(c));
}
export function sideAgents(all, cto) {
  return all.filter((x) => x.state === "live" && x.parent === cto?.address && isSide(x, all));
}

// A dialog waiting for the person at the bottom of a screen: Claude Code's trust, MCP and permission
// prompts and its questions, Codex's approvals. Only the last lines count: older ones were answered.
export function onDialog(text) {
  const lines = (text ?? "").split(/\r?\n/).filter((l) => l.trim()).slice(-8);
  return lines.some((l) => /Enter to (confirm|select)|Esc to (cancel|reject)|Do you trust|trust (this|the) (folder|directory)|Yes, proceed|\(y\/n\)|Allow (once|always)|Press enter to continue/i.test(l));
}

// A role terminal's name: <run>-<role>-<agent>, with any agent the team knows.
export function roleName(name) {
  const m = /^([a-z0-9-]+)-([a-z][a-z0-9]{1,10})-([a-z][a-z0-9]*)$/.exec(name ?? "");
  return m && knownAgents().includes(m[3]) ? { run: m[1], role: m[2], agent: m[3] } : null;
}

// Live role terminals of a run, by role: named <run>-<role>-<agent> (herdr-role + herdr-delegate).
export function roleTerminals(all, runId, roles) {
  const names = (roles ?? []).map((x) => x.role ?? x).filter((n) => /^[a-z][a-z0-9]{1,10}$/.test(n));
  if (!names.length) return {};
  const re = new RegExp(`^${runId.replace(/[^a-z0-9-]/g, "")}-(${names.join("|")})-([a-z][a-z0-9]*)$`);
  const out = {};
  for (const t of all) {
    const m = t.state === "live" && re.exec(t.name ?? "");
    if (m) out[m[1]] = { address: t.address, agent: m[2], status: t.status };
  }
  return out;
}

// [phase, roles] in phase order, without the hidden roles. Unknown phases go after the known ones, unless the
// run gives an order (its "Etapas:", or the front's "fases:"): a free front's phases follow that order.
export function phases(roles, hidden = [], order = []) {
  const groups = new Map();
  for (const x of roles) {
    if (hidden.includes(x.role)) continue;
    const ph = x.phase || "Outros";
    if (!groups.has(ph)) groups.set(ph, []);
    groups.get(ph).push(x);
  }
  const rank = phaseRank(order);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
}

// A free front's own order (runOrder) wins; phases outside it follow the fixed order after it.
export const phaseRank = (order = []) => order.length
  ? (ph) => { const i = order.indexOf(ph), f = PHASE_ORDER.indexOf(ph); return i >= 0 ? i : ph === "Outros" ? 999 : 500 + (f >= 0 ? f : 99); }
  : (ph) => { const i = PHASE_ORDER.indexOf(ph); return i >= 0 ? i : ph === "Outros" ? 99 : 50; };

// The task size a leader gave the role (herdr-role TAMANHO), and the size it was raised from on a retry.
export const sizeText = (tm, agent) => {
  if (agent && agent !== "claude") return null;   // the size picks Claude's model only
  const name = (s) => (s === "medio" ? "médio" : s);
  return tm?.efetivo ? name(tm.efetivo) + (tm.pedido && tm.pedido !== tm.efetivo ? ` · subiu de ${name(tm.pedido)}` : "") : null;
};
// "Hoje: 6 leve · 3 médio · 2 pesado": the tasks the leaders delegated since local midnight, by size; null when none.
export const sizeSummary = (runs, now = Date.now() / 1000) => {
  const d = new Date(now * 1000), start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
  const n = { leve: 0, medio: 0, pesado: 0 };
  for (const r of runs) for (const x of r.roles ?? []) {
    const tm = x.tamanho;
    if (tm?.em >= start && tm.em <= now && tm.efetivo in n) n[tm.efetivo]++;
  }
  const parts = Object.entries(n).filter(([, c]) => c).map(([k, c]) => `${c} ${k === "medio" ? "médio" : k}`);
  return parts.length ? `Hoje: ${parts.join(" · ")}` : null;
};

// A terminal with no pane (hc run outside the window) can't be focused: the space to show it in (its folder's,
// else the active one), or null when it already has a pane. herdr.space=<id> on a live terminal gives it a tab.
export const placeFor = (term, paneList, spaceList) => {
  if (!term || paneList.some((p) => p.terminal === term.address)) return null;
  const norm = (f) => (f ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const cwd = norm(term.cwd);
  const own = spaceList.find((s) => s.folder && (cwd === norm(s.folder) || cwd.startsWith(norm(s.folder) + "/")));
  return (own ?? spaceList.find((s) => s.active))?.id ?? null;
};

// Phase order of a run: only free fronts (team.md with fases:) have one; dev and marketing keep the fixed order.
export const runOrder = (r) => r.fases ? (r.etapas?.length ? r.etapas : r.fases) : [];

export const roleLabel = (x) => x.label || ROLE[x.role] || x.role;

// Remember the roles seen in the runs (only when the set changes: setShared redraws every mod).
export function rememberRoles(runs) {
  const seen = { ...knownRoles() };
  for (const r of runs) for (const x of r.roles) seen[x.role] = roleLabel(x);
  if (JSON.stringify(seen) !== JSON.stringify(knownRoles())) setShared(KNOWN, seen);
}

export function knownRoles() {
  const k = shared(KNOWN);
  return { ...ROLE, ...(k && typeof k === "object" ? k : {}) };
}

// The CTO a run belongs to: its cto.json name; for older runs, the live CTO of its project, else
// the project's name.
export function ctoKey(r, all) {
  const project = r.project || r.folder;
  return ctoName(r, all) || ctoOfProject(all, project)?.name || project.split(/[\\/]/).filter(Boolean).pop();
}

// The run's CTO name: the live terminal's own name (cto.json may hold an old or wrong one).
export function ctoName(r, all) {
  const live = r.cto?.address && all.find((t) => t.address === r.cto.address && isCto(t));
  return live?.name || r.cto?.name || null;
}

const norm = (p) => (p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
// The live CTO of a project folder: by its herdr.project label, else by where it runs.
export function ctoOfProject(all, folder) {
  const f = norm(folder);
  return all.find((t) => t.state === "live" && isCto(t)
    && (norm(t.labels?.["herdr.project"]) === f || (!t.labels?.["herdr.project"] && (norm(t.cwd) === f || norm(t.cwd).startsWith(f + "/")))));
}

// The last lines of an agent's screen for the previews, without the TUI's own chrome: box rules,
// timers ("Cooked for 1s"), hc notices, key hints and update banners say nothing about the work.
const CHROME_LINE = /^\[hc\]|^[*·✻✽]?\s*[A-Z][a-z]+ed for \d|^[─━═│┃╭╮╰╯>❯\s]*$|esc to (dismiss|interrupt)|ctrl\+[a-z] |shift\+tab|\? for shortcuts|auto mode on|Update available|^\s*\d+ shells? (still )?running/;
export function screenLines(text, n = 14) {
  return (text ?? "").split(/\r?\n/).map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() && !CHROME_LINE.test(l.trim())).slice(-n);
}

// The question an agent ended its turn with, from its screen: anywhere in its last answer (from the last
// "●" line, or what is left of the answer on screen, to Claude Code's end-of-turn line, "✻ Cogitated for 2m 52s"), outside code blocks, quotes and URLs.
// The first question, with "(+N perguntas)" when there are more; null when it asks nothing.
export function lastQuestion(text) {
  const lines = (text ?? "").split(/\r?\n/).map((l) => l.replace(/\s+$/, ""));
  let end = lines.length - 1;
  while (end >= 0 && !/^\s*[*·✻✽✢✳∗]\s*[A-Z][a-z]+ed for \d/.test(lines[end])) end--;
  if (end < 0) return null;
  // From the answer's "●" line; when it scrolled off the screen, from after the person's prompt (❯ or >) or the top.
  let start = end - 1;
  while (start >= 0 && !/^\s*[●⏺❯>]/.test(lines[start])) start--;
  if (start < 0 || /^\s*[❯>]/.test(lines[start])) start++;
  const paras = [[]];
  let code = false;
  for (const l of lines.slice(start, end).map((x) => x.trim().replace(/^[●⏺]\s*/, ""))) {
    if (l.startsWith("```") || l.startsWith("~~~")) { code = !code; continue; }
    if (code || l.startsWith(">")) continue;
    if (!l) { paras.push([]); continue; }
    paras.at(-1).push(l);
  }
  // A "?" that ends a sentence (same rule as herdr-pergunta); inline code and URLs are no questions.
  const asks = paras.flatMap((p) => p.join(" ").replace(/`[^`]*`|https?:\/\/\S+/g, "")
    .match(/[^.!?]*\w[)"'*_”»]*\?(?=[\s)"'*_”»]|$)/g) ?? []).map((q) => q.trim());
  if (!asks.length) return null;
  const more = asks.length - 1;
  return more ? `${asks[0]} (+${more} ${more > 1 ? "perguntas" : "pergunta"})` : asks[0];
}

// A CTO that ended its turn with a question waits for the person even though its status is only "done".
// readQuestions reads the screens of the stopped CTOs (once per turn, keyed by status_ms); proseAsk(t) is
// { q, since, key } while the question stands; "Responder depois" (dismissAsk) hides it until the next turn.
const PROSE = {}, DISMISSED = new Set();
let proseBusy = false;
export async function readQuestions(list) {
  if (proseBusy) return false;
  proseBusy = true;
  let changed = false;
  try {
    for (const a of Object.keys(PROSE)) if (!list.some((t) => t.address === a)) { delete PROSE[a]; changed = true; }
    for (const t of list) {
      try {
        const d = JSON.parse((await hc(["get", "--json", t.address])).stdout || "{}");
        const key = `${t.address}@${d.status_ms}`;
        if (PROSE[t.address]?.key === key) continue;
        const q = lastQuestion((await hc(["read", t.address, "--lines", "60"])).stdout);
        PROSE[t.address] = { q, since: d.status_ms ?? null, key };
        changed = true;
      } catch { /* gone between listing and reading */ }
    }
  } finally { proseBusy = false; }
  return changed;
}
export const proseAsk = (t) => {
  const a = t && t.state === "live" && (t.status === "done" || t.status === "idle") ? PROSE[t.address] : null;
  return a?.q && !DISMISSED.has(a.key) ? a : null;
};
export const dismissAsk = (t) => { const a = PROSE[t?.address]; if (a) DISMISSED.add(a.key); };

// herdr-runs "refazendo": who redoes work after a failed review, in one line.
// "Refazendo: Back, porque QA reprovou e Segurança bloqueou". busy(role) says who is at work now;
// with nobody at work it lists every role the correction went to.
export function reworkLine(r, busy) {
  const f = r.refazendo;
  if (!f?.quem?.length) return null;
  const by = (id) => r.roles.find((x) => x.role === id) ?? { role: id };
  const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} e ${a.at(-1)}` : a[0]);
  const now = f.quem.filter(busy);
  const who = list((now.length ? now : f.quem).map((q) => roleLabel(by(q))));
  const why = list(f.por.map((q) => `${roleLabel(by(q))} ${/BLOQUEI/i.test(by(q).verdict ?? "") ? "bloqueou" : "reprovou"}`));
  return `${now.length ? "Refazendo" : "Correção pedida a"}: ${who}${why ? `, porque ${why}` : ""}`;
}

// The run's CTO (cto.json, inherited within the task by herdr-runs) is live and at work.
export function ctoWorking(r, all) {
  return !!r.cto?.address && all.some((x) => x.address === r.cto.address && isCto(x) && x.state === "live" && x.status === "working");
}

// hc get's status of the agents at work or waiting for the person: since when they are in that
// state (status_ms) and what they say they are doing (status.msg). readStatus refreshes, true when read.
const STATUS = {};
let statusBusy = false;
export async function readStatus(list) {
  if (statusBusy) return false;
  statusBusy = true;
  try {
    for (const a of Object.keys(STATUS)) if (!list.some((t) => t.address === a)) delete STATUS[a];
    for (const t of list) {
      try {
        const d = JSON.parse((await hc(["get", "--json", t.address])).stdout || "{}");
        STATUS[t.address] = { since: d.status_ms ?? null, msg: d.status?.msg ?? null };
      } catch { /* gone between listing and reading */ }
    }
  } finally { statusBusy = false; }
  return true;
}

// " há 12 min", " há 1 h 5 min": how long it has been in this state ("" when unknown).
export function since(ms, now = Date.now()) {
  if (!ms) return "";
  const m = Math.floor((now - ms) / 60000);
  return m < 1 ? " há menos de 1 min" : m < 60 ? ` há ${m} min` : ` há ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
export const forHow = (t) => (t ? since(STATUS[t.address]?.since) : "");
// What an agent at work says it does now ("Running the tests"); null when it says nothing.
export const nowDoing = (t) => (t?.status === "working" ? STATUS[t.address]?.msg?.trim() || null : null);

// A review verdict that fails the run ("PRONTO", "CONCLUÍDO" and the like are just a status).
export const verdictFails = (v) => !/^(APROVADO|SEM BLOQUEIO)/i.test(v ?? "") && /REPROVAD|BLOQUEI|FALHOU|N[ÃA]O APROVADO|NEGAD/i.test(v ?? "");

// Where a click on a role goes: its live terminal; when its current review failed and its terminal
// already closed, the run's CTO, who asks for the fix. null: no agent to go to (open the report).
export function roleTarget(r, info, live, all) {
  if (live) return { address: live.address, label: `Ir ao terminal: ${roleLabel(info ?? { role: "" })}` };
  if (!failWord(info)) return null;
  const cto = runCto(r, all);
  return cto ? { address: cto.address, label: `O terminal do ${roleLabel(info)} já fechou: ir ao CTO, que pede a correção` } : null;
}

// The run's live CTO: the one that started it (cto.json), else the project's.
export function runCto(r, all) {
  return (r.cto?.address && all.find((t) => t.address === r.cto.address && t.state === "live" && isCto(t)))
    || ctoOfProject(all, r.project || r.folder);
}

// A role whose current review failed: "reprovou" or "bloqueou"; null otherwise.
export const failWord = (info) => (info?.verdict && !info.verdict_old && verdictFails(info.verdict)
  ? (/BLOQUEI/i.test(info.verdict) ? "bloqueou" : "reprovou") : null);

// "Pedir correção ao CTO": { cto, text } when a review failed and the CTO can take a message
// (live, not waiting for the person); the caller shows it only while nobody works on the run.
export function fixRequest(r, all) {
  const failed = r.roles.filter(failWord);
  const cto = runCto(r, all);
  if (!failed.length || !cto?.status || cto.status === "blocked") return null;   // no status: a bare shell, no agent
  const why = failed.map((x) => `${roleLabel(x)} ${failWord(x)}${x.report ? ` (relatório: ${x.report})` : ""}`).join("; ");
  return { cto, text: `A revisão do run ${r.run} não passou: ${why}. Leia o relatório e peça a correção aos papéis certos; depois, a revisão de novo.` };
}

// A current review failed and no role redoes it: who failed it and whether the CTO is on it.
// "QA reprovou" (the card already says "CTO corrigindo") | "QA reprovou: falta corrigir" | null.
export function reviewNote(r, cto) {
  const failed = r.roles.filter(failWord);
  if (!failed.length) return null;
  const who = failed.map((x) => `${roleLabel(x)} ${failWord(x)}`).join(" e ");
  return cto ? who : `${who}: falta corrigir`;
}

// A Dux Herdr update made by an older updater can leave the install half done (herdr-atualizar
// --verificar says "incompleta"): the panel finishes it alone, once per version. Returns the version to
// finish, or null; after one try the strip with its button stays, so a failure never loops.
export const finishFor = (info, tried) => (info?.incompleta && info.nova && tried !== info.nova ? info.nova : null);
