// Painel da orquestração do time de agentes: os CTOs vivos e cada run (.herdr/runs/<run>/) com
// seus papéis por fase, o agente e o modelo de cada um, quem espera a pessoa e os vereditos.
// Os papéis são os do time do projeto (globais ou criados pelo CTO na entrevista; team.js).
// Dados: terminals() (ao vivo) e ~/.local/bin/herdr-runs (os relatórios, lido a cada 5 s com a janela visível).
// Clicar num papel abre o relatório dele aqui mesmo; clicar num terminal vivo vai até ele.
// "Exibir" abre as preferências (prefs.js), que valem para este painel e para o canvas.
// Esta mesma view é também um diálogo, props.role "prefs" (Exibir) ou "newcto" (Novo líder), e o botão
// "toggle" da barra de abas, que mostra ou recolhe o painel (nó PANEL do layout).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextView, InputState, Input, Button } from "gpui-base";
import { exec, hc, home, spaces, panes, terminals, run, theme, window, readTextFile, checking, props, openOverlay, closeOverlay, pickFolder, layout, shared, setShared, nextCommand } from "herdr";
import { modelOf, modelTag } from "./model.js";
import { initModels, modelsView, CHANGED, pauseCard, pickOptions, sameTargets, tightest, STATE_WORD } from "./models.js";
import { prefs, setPref, resetPrefs, stateColors, splitArgs, splitCanvas, openCanvas, orderRuns, toggleRole } from "./prefs.js";
import { screenLines, roleTerminals, phases, roleLabel, reworkLine, reviewNote, ctoWorking, rememberRoles, knownRoles, ctoOfProject, ctoName, ctoKey, rememberAgents, roleName, isCto, leaderKind, runOrder, leaderStart, leaderTarget, frontOfTeam, roleTarget, placeFor, failWord, fixRequest, readStatus, forHow, nowDoing, readQuestions, proseAsk, dismissAsk, isSide, sideAgents, onDialog, finishFor, sizeText, sizeSummary } from "./team.js";

const c_blocked = (t, p) => stateColors(t, p).blocked;
const ASKED = new Set();   // runs whose failed review was already sent to the CTO (askFix)

const CHROME = "mods/workspace-chrome";
const USAGE = "sidebar-usage";   // the limits block in the sidebar (layouts), above Settings
const PANEL = "orquestracao-panel";   // this panel's node in layouts/orquestra.json; hidden state is the layout's

const find_narrow = () => (findNode(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const f = findNode(child, id); if (f) return f; }
  return null;
}

// A layout's fixed canvas block (tela-vertical). It hides while the tab in front has its own canvas pane, so the
// same canvas never shows twice.
const DOCK = "canvas";
// Go to a terminal; one with no pane first gets a tab (placeFor), then focus once the window shows it.
async function goTo(address) {
  const sp = placeFor(terminals().find((x) => x.address === address), panes(), spaces());
  if (sp) {
    await hc(["label", address, `herdr.space=${sp}`]);
    // The window adds the tab on its own: wait for it (each herdr-app ls is a fresh read) and name it like the terminal.
    for (let i = 0; i < 10; i++) {
      const ls = JSON.parse((await exec("herdr-app", ["ls"], { timeout: 5000 })).stdout || "{}");
      const tab = (ls.spaces ?? []).flatMap((s) => s.tabs).find((tb) => (tb.terminals ?? []).some((x) => x.terminal === address));
      if (tab) { const name = terminals().find((x) => x.address === address)?.name; if (name) run("tab.rename", { id: tab.id, name }); break; }
    }
  }
  run("agent.focus", { terminal: address });
}

export function tabHasCanvas(paneList, tab) {
  return !!tab && paneList.some((x) => x.tab === tab && x.mod === "orquestracao-canvas");
}

// Agents waiting for the person: CTOs and role terminals (<run>-<role>-<agent>) that are blocked.
// Claude Code asks some things (trust this folder, MCP servers) before its first turn, while the
// terminal still has no status: a CTO or role with no status 20 s after it opened waits for the person.
const STUCK = new Set();
const unstarted = (t) => t.state === "live" && !t.status && !t.turn && (isCto(t) || !!roleName(t.name));
async function pollStuck() {
  for (const t of terminals().filter(unstarted)) {
    if (STUCK.has(t.address)) continue;
    try {
      const d = JSON.parse((await hc(["get", "--json", t.address])).stdout || "{}");
      if (d.created_ms && Date.now() - d.created_ms > 20000) STUCK.add(t.address);
    } catch { /* gone between listing and reading */ }
  }
  for (const a of [...STUCK]) if (!terminals().some((t) => t.address === a && unstarted(t))) STUCK.delete(a);
  await pollDialogs();
}
// Agents a CTO opened outside a run (ux-bunshin, upsell) often have no status: their screen says when
// they stop at a dialog (an MCP server, trust this folder, a permission).
const ON_DIALOG = new Set();
async function pollDialogs() {
  const all = terminals(), side = all.filter((t) => t.state === "live" && t.status !== "working" && isSide(t, all));
  for (const t of side) {
    try {
      if (onDialog((await hc(["read", t.address, "--lines", "30"])).stdout)) ON_DIALOG.add(t.address);
      else ON_DIALOG.delete(t.address);
    } catch { /* gone between listing and reading */ }
  }
  for (const a of [...ON_DIALOG]) if (!side.some((t) => t.address === a)) ON_DIALOG.delete(a);
}
const isBlocked = (t) => t.status === "blocked" || t.status === "error" || STUCK.has(t.address) || ON_DIALOG.has(t.address);

function waitingAgents(all) {
  return all.filter((t) => t.state === "live" && ((isBlocked(t) && (isCto(t) || !!roleName(t.name) || isSide(t, all))) || (isCto(t) && !!proseAsk(t))));
}
// Tasks held before a model near its limit (herdr-uso pendentes): they wait for the person too.
let PAUSES = [], pausing = false;
async function readPauses() {
  if (pausing) return false;
  pausing = true;
  try {
    const r = await exec("python", [`${home()}/.local/bin/herdr-uso`, "pendentes"], { timeout: 30000 });
    const list = JSON.parse(r.stdout || "[]").filter((x) => !x.escolha || x.escolha === "esperar");
    const changed = JSON.stringify(list) !== JSON.stringify(PAUSES);
    PAUSES = list;
    return changed;
  } catch { return false; } finally { pausing = false; }
}
const asking = () => PAUSES.filter((x) => x.escolha !== "esperar");   // "esperar": waiting for the limit, not for the person
const waiting = (all) => waitingAgents(all).length + asking().length;

// "answer: <question> (<option> · <option>)" from the agent's status -> question and options, trimmed.
function splitAsk(msg) {
  let text = (msg ?? "").replace(/^\w+:\s*/, "").trim();
  if (!text) return {};
  let options = null;
  if (text.endsWith(")")) {   // the options' parenthesis may hold others, like "(Recommended)"
    let depth = 0, i = text.length - 1;
    for (; i >= 0; i--) {
      if (text[i] === ")") depth++;
      else if (text[i] === "(" && --depth === 0) break;
    }
    const inner = i > 0 ? text.slice(i + 1, -1) : "";
    if (inner.includes("·")) { options = inner.trim(); text = text.slice(0, i).trim(); }
  }
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  return { question: cut(text, 260), options: options && cut(options, 160) };
}
const baseName = (p) => (p ?? "").split(/[\\/]/).filter(Boolean).pop() ?? p;

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return "agora";
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
}

// 1234 -> "1,2 mil", 53186884 -> "53,2 M" tokens.
function fmtTokens(n) {
  const f = (x) => x.toFixed(1).replace(".", ",").replace(/,0$/, "");
  if (n < 1000) return `${n} tok`;
  return n < 1e6 ? `${f(n / 1e3)} mil tok` : `${f(n / 1e6)} M tok`;
}

// When a limit window resets: "zera às 18:40" today, "zera ter 08/12 15:55" later; "volta" when used up.
// The runtime ignores toLocale* options: format by hand.
function resetText(w) {
  if (!w?.volta) return "";
  const d = new Date(w.volta * 1000), hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const verb = w.usado >= 100 ? "volta" : "zera";
  if (w.volta - Date.now() / 1000 < 86400) return `${verb} às ${hhmm}`;
  return `${verb} ${["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][d.getDay()]} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${hhmm}`;
}

// An exhausted window in a few words: "volta às 14:00" today, else "volta sex 14h".
function backShort(w) {
  if (!w?.volta) return "esgotado";
  const d = new Date(w.volta * 1000);
  if (w.volta - Date.now() / 1000 < 86400) return `volta às ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `volta ${["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][d.getDay()]} ${d.getHours()}h`;
}

const USO = "dux-herdr.uso";   // agent -> { rotulo, why }, from herdr-uso

// "Claude no lugar de DeepSeek (sem cota)": the role's first agent was skipped and another one took the task.
export function swapNote(first, agent, uso = {}) {
  if (!first || !agent || first === agent) return null;
  const name = (a) => uso[a]?.rotulo || a[0].toUpperCase() + a.slice(1);
  return `${name(agent)} no lugar de ${name(first)}${uso[first]?.why ? ` (${uso[first].why})` : ""}`;
}

// What a role shows: a live terminal wins; otherwise its report on disk.
function roleState(r, live) {
  if (live) {
    if (isBlocked(live)) return { key: "blocked", label: "esperando você" };
    if (live.status === "working") return { key: "working", label: "trabalhando" };
    if (r?.fresh) return { key: "done", label: "entregou" };
    return { key: "idle", label: "parado" };
  }
  if (!r) return null;
  if (r.report && r.fresh) return { key: "done", label: "entregou" };
  return { key: "idle", label: r.report ? "rodada anterior" : "sem relatório" };
}

const verdictGood = (v) => /^(APROVADO|SEM BLOQUEIO)/i.test(v ?? "");
// Only a review that says so fails the run: "PRONTO", "CONCLUÍDO" and the like are just a status.
const verdictBad = (v) => !verdictGood(v) && /REPROVAD|BLOQUEI|FALHOU|N[ÃA]O APROVADO|NEGAD/i.test(v ?? "");

// Same task: same project (its folder or a worktree of it) and the same herdr-runs "grupo".
const taskKey = (r) => `${(r.project ?? r.folder).toLowerCase().replaceAll("\\", "/")}|${r.grupo ?? r.run}`;

function runHead(r, live) {
  const states = r.roles.map((x) => roleState(x, live[x.role])?.key).filter(Boolean);
  // QA, security or any reviewing role; a verdict from the previous round no longer decides the run.
  const verdicts = r.roles.filter((x) => x.verdict && !x.verdict_old).map((x) => x.verdict);
  return states.includes("blocked") ? ["blocked", "precisa de você"]
    : states.includes("working") ? ["working", "em andamento"]
    : verdicts.some(verdictBad) ? (ctoWorking(r, terminals()) ? ["working", "CTO corrigindo"] : ["blocked", "reprovado na revisão", "review"])
    : verdicts.length ? ["done", "aprovado"]
    : states.length && states.every((s) => s === "done") ? ["done", "entregue"]
    : ["idle", "parado"];
}

// Where the run is, in one line: the phase someone works in (or the first not yet delivered),
// counted against the phases the CTO planned (objetivo.md "Etapas:") or, without them, the ones
// delegated so far. "Etapa 2 de 3: Construção (Front) · depois: Revisão".
function progress(r, live, hidden) {
  const st = (x) => roleState(x, live[x.role])?.key;
  const delegated = phases(r.roles, hidden, runOrder(r));
  const busy = (roles) => roles.filter((x) => st(x) === "working" || st(x) === "blocked");
  const now = delegated.find(([, roles]) => busy(roles).length) ?? delegated.find(([, roles]) => roles.some((x) => st(x) !== "done"));
  const plan = r.etapas?.length ? r.etapas : delegated.map(([ph]) => ph);
  if (!now) {
    const note = reviewNote(r, ctoWorking(r, terminals()));   // a failed review, not "all delivered"
    if (note) return note;
    const last = delegated.at(-1)?.[0], next = plan[plan.indexOf(last) + 1];
    return next ? `${last} entregue · depois: ${next}` : "Todas as etapas entregues";
  }
  const i = plan.indexOf(now[0]), who = busy(now[1]).map(roleLabel).join(", ");
  // Nobody at work: say where it stopped, not "Agora".
  const at = r.etapas?.length && i >= 0 ? `Etapa ${i + 1} de ${plan.length}: ${now[0]}` : now[0];
  return (who ? (r.etapas?.length && i >= 0 ? at : `Agora: ${at}`) : `Parou em ${at}`)
    + (who ? ` (${who})` : "") + (i >= 0 && plan[i + 1] ? ` · depois: ${plan[i + 1]}` : "");
}

export function openPrefs() {
  return openOverlay({ mod: "orquestracao", props: { role: "prefs" }, kind: "dialog", width: 440, height: 720 });
}

// "Modelos do time": add or remove the models the roles use (herdr-models).
export function openModels() {
  return openOverlay({ mod: "orquestracao", props: { role: "models" }, kind: "dialog", width: 520, height: 680 });
}

export function openNewCto() {
  return openOverlay({ mod: "orquestracao", props: { role: "newcto" }, kind: "dialog", width: 480, height: 600 });
}

// Atualização do Dux Herdr: herdr-atualizar --verificar faz git fetch no clone. O resultado fica em
// shared, para a outra janela e o diálogo Exibir não repetirem o fetch.
// { em, codigo: 0 versão nova | 1 em dia | 2 erro, atual, nova, mudancas, resumo, erro? }
const UPDATE = "dux-herdr.update";
const UPDATE_EVERY = 6 * 3600 * 1000;
const FINISHED = "dux-herdr.finish";   // the version the panel already tried to finish alone (finishFor)
const MANIFEST = () => `${home()}/AppData/Roaming/herdr-core/dux-herdr-instalacao.json`;
// Due when the last check is older than 6 h; a check in progress (busy) counts for 5 min at most.
// The installed commit in the manifest changed (an update by the button, the terminal or exportar.sh,
// or one rolled back after a failed self-test): check again, so the strip goes away or comes back.
async function updateDue() {
  const u = shared(UPDATE), age = Date.now() - (u?.em ?? 0);
  if (u?.busy) return age > 300000;
  if (age > UPDATE_EVERY) return true;
  if (!u?.atual) return false;
  try {
    const m = JSON.parse((await readTextFile(MANIFEST())) ?? "null");
    return !!m?.commit && m.commit.slice(0, 7) !== u.atual;
  } catch { return false; }
}
const checkIfDue = async () => { if (await updateDue()) await checkUpdate(); };
async function checkUpdate() {
  setShared(UPDATE, { ...(shared(UPDATE) ?? {}), em: Date.now(), busy: true });   // the other window skips
  let info;
  try {
    const r = await exec("python", [`${home()}/.local/bin/herdr-atualizar`, "--verificar"], { timeout: 90000 });
    info = JSON.parse(r.stdout || "null") ?? { erro: (r.stderr || "sem resposta").trim().split("\n").pop() };
  } catch (e) {
    info = { erro: String(e?.message ?? e) };
  }
  const codigo = info.erro ? 2 : info.mudancas > 0 ? 0 : 1;
  setShared(UPDATE, { ...info, codigo, em: Date.now() });
  const finish = finishFor(info, shared(FINISHED));
  if (finish) { setShared(FINISHED, finish); startUpdate("Terminando a instalação do Dux Herdr"); }
}
function startUpdate(name = "Atualizando Dux Herdr") {
  // The strip stays until the manifest changes (updateDue): if the update fails, it is still there.
  // tab.new runs argv inside the person's shell, which stays open after it: the summary stays readable.
  run("tab.new", { name, argv: ["C:\\Program Files\\Git\\bin\\bash.exe", "-lc", "herdr-atualizar"], focus: true });
}
const changes = (n) => `${n} ${n === 1 ? "mudança" : "mudanças"}`;

export default class Orquestracao extends View {
  init(_props, cx) {
    this.role = props()?.role ?? "panel";
    // After the PC was turned off, the leaders come back as bare shells: herdr-retomar runs them
    // again on the same conversation (once per core start, whichever view loads first).
    if (!checking()) cx.spawn(async () => { try { await exec("python", [`${home()}/.local/bin/herdr-retomar`], { timeout: 150000 }); } catch { /* best effort */ } });
    if (this.role === "toggle" && !checking())
      cx.timer.every(3000, (cx) => cx.spawn(async (cx) => { const n = STUCK.size + ON_DIALOG.size * 1000; await pollStuck(); if (STUCK.size + ON_DIALOG.size * 1000 !== n) cx.notify(); }));
    if (this.role === "toggle" && props()?.side === "left" && !checking()) {
      // Before the tabs (which end in the window buttons), the block is as wide as what it shows: no gap.
      cx.timer.every(1500, () => {
        const w = (prefs().buttons === "text" ? 120 : 44) + (waiting(terminals()) ? 80 : 0);
        if (w !== this.fitW) { this.fitW = w; run("layout.resize", { id: "orquestracao-toggle", px: w }); }
      });
    }
    if (this.role === "prefs" || this.role === "toggle") return;
    if (this.role === "newcto") return this.initNewCto(cx);
    if (this.role === "models") return initModels(this, cx);
    if (props()?.view === "usage") {
      this.usage = null;
      if (checking()) return;
      this.readUsage(cx);
      cx.timer.every(300000, (cx) => { if (window()?.visible !== false) this.readUsage(cx); });
      cx.timer.every(1500, () => {
        const px = this.usageHeight();
        if (px !== this.fitUsage) { this.fitUsage = px; run("layout.resize", { id: USAGE, px }); }
        const changed = shared(CHANGED);   // a model was added or removed: read the limits again
        if (changed && changed !== this.seenChange) { this.seenChange = changed; this.readUsage(cx); }
      });
      return;
    }
    this.runs = [];
    this.loaded = false;
    this.doc = null;          // { title, body }
    this.toggled = new Map();   // run dir -> open (true) or folded (false), set by a click
    this.showDone = new Map();  // CTO group (or "all") -> "Terminados" open
    this.screens = {};          // address -> last lines, for the "Prévia da tela" under live roles
    this.teams = {};            // CTO project -> path of its team.md, or null before the interview
    this.foldCto = new Map();   // CTO group -> folded (true), set by a click
    this.handle = cx.focus_handle();   // keyboard: mod.json "focusable", pane.go gives it the keys
    this.nav = []; this.selId = null;
    if (checking()) { this.loaded = true; return; }
    this.refresh(cx);
    cx.timer.every(5000, (cx) => { if (window()?.visible !== false && !this.doc) this.refresh(cx); });
    cx.timer.every(2500, (cx) => { if (window()?.visible !== false && !this.doc) this.readScreens(cx); });
    this.asks = {};             // address -> { kind, msg, since } of an agent waiting for the person
    cx.timer.every(3000, (cx) => { if (window()?.visible !== false && !this.doc) this.readAsks(cx); });
    cx.timer.every(3000, (cx) => cx.spawn(async (cx) => { const n = STUCK.size + ON_DIALOG.size * 1000; await pollStuck(); if (STUCK.size + ON_DIALOG.size * 1000 !== n) cx.notify(); }));
    this.readAsks(cx);
    cx.timer.every(3000, (cx) => { if (window()?.visible !== false && !this.doc) this.pollStatus(cx); });
    this.pollStatus(cx);
    // The stopped CTOs' screens, for a question at the end of their turn (proseAsk).
    const questions = (cx) => cx.spawn(async (cx) => {
      if (await readQuestions(terminals().filter((x) => x.state === "live" && isCto(x) && (x.status === "done" || x.status === "idle")))) cx.notify();
    });
    cx.timer.every(5000, (cx) => { if (window()?.visible !== false && !this.doc) questions(cx); });
    const pauses = (cx) => cx.spawn(async (cx) => { if (await readPauses()) cx.notify(); });
    cx.timer.every(5000, (cx) => { if (window()?.visible !== false) pauses(cx); });
    pauses(cx);
    questions(cx);
    cx.spawn(async (cx) => { for (;;) { if ((await nextCommand()) === "focus") { this.handle.focus(); cx.notify(); } } });
    const auto = props()?.autosize;   // e.g. "esperando": one line when nobody waits, one card more per agent
    if (auto) cx.timer.every(2000, () => {
      const n = waiting(terminals());
      if (n !== this.autoN) { this.autoN = n; run("layout.resize", { id: auto, px: n ? Math.min(440, 46 + 80 * n) : 44 }); }
    });
    if (props()?.view === "tree") cx.timer.every(1000, () => {   // one block keeps the fixed canvas in step (DOCK)
      const node = findNode(layout(), DOCK);
      if (!node) return;
      const tab = spaces().find((s) => s.active)?.tabs?.find((x) => x.active)?.id;
      if (!!node.hidden !== tabHasCanvas(panes(), tab)) run("layout.toggle", { id: DOCK });
    });
    this.usage = null;          // herdr-uso: plan, usage and balance of each model
    this.readUsage(cx);
    cx.timer.every(300000, (cx) => { if (window()?.visible !== false) this.readUsage(cx); });
    if (!props()?.view) {   // one check per panel, not per block of the layout
      // Keys from before the rename to Dux Herdr: only Herdr can drop them (it rewrites shared.json from memory).
      for (const k of ["update", "leftovers", "reports", "tasks", "uso", "models-changed"])
        if (shared(`goat-herdr.${k}`) != null) setShared(`goat-herdr.${k}`, undefined);
      // On open, a check older than 10 min is done again (the 6 h rule alone survives a restart in shared.json).
      const u = shared(UPDATE);
      cx.spawn(!(u?.busy) && Date.now() - (u?.em ?? 0) > 600000 ? checkUpdate : checkIfDue);
      cx.timer.every(60000, (cx) => cx.spawn(checkIfDue));
    }
  }

  // "Dux Herdr: atualização disponível": under the header, only when the clone has a new version.
  updateStrip(t, p) {
    const u = shared(UPDATE);
    if (u?.codigo !== 0) return null;
    const title = u.incompleta ? "Dux Herdr: falta terminar a instalação" : `Dux Herdr: atualização disponível · ${changes(u.mudancas)}`;
    return h_flex().id("update").mx(12).mb(6).pl(10).pr(4).py(4).gap(8).items_center().rounded(8)
      .border(1).border_color(t.accent).bg(t.background)
      .child(div().id("update-text").flex_1().min_w(0).truncate().text_size(12 * p.text).text_color(t.foreground)
        .tooltip([title, ...(u.resumo ?? []).map((s) => `· ${s}`)].join("\n")).child(title))
      .child(div().id("update-go").px(8).py(3).rounded(6).flex_none().cursor_pointer().border(1).border_color(t.accent)
        .text_size(12 * p.text).font_semibold().text_color(t.foreground).hover((s) => s.bg(t.hover))
        .tooltip("Abre uma aba que baixa e instala a versão nova").accessibility_label("Atualizar o Dux Herdr")
        .on_click(() => startUpdate()).child("Atualizar"));
  }

  // Exibir → Versão: the installed version, check now and, with a new one, update.
  versionRows(t, p) {
    const u = shared(UPDATE) ?? {};
    const busy = u.busy && Date.now() - (u.em ?? 0) < 300000;
    const line = busy ? "Procurando atualização…"
      : u.codigo === 0 ? `${u.atual} · atualização disponível: ${changes(u.mudancas)}`
      : u.codigo === 1 ? `${u.atual} · em dia` : u.codigo === 2 ? "não foi possível conferir" : "ainda não conferida";
    const action = (id, label, fn) => div().id(id).px(8).py(3).rounded(5).flex_none().cursor_pointer().text_size(12)
      .border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover))
      .accessibility_label(label).on_click(fn).child(label);
    return [
      h_flex().px(10).py(5).gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(13).text_color(t.foreground).child(line))
        .children(busy ? [] : [action("version-check", "Procurar atualização", (_e, cx) => cx.spawn(checkUpdate))])
        .children(u.codigo === 0 && !busy ? [action("version-go", "Atualizar", () => startUpdate())] : []),
      ...(u.codigo === 2 && u.erro ? [div().px(10).pb(2).text_size(11).text_color(t.muted).child(u.erro)] : []),
    ];
  }

  // herdr-uso reads the agents' own logs (the first run of the day can take ~30 s) and asks
  // OpenRouter/DeepSeek for the balance at most every 10 min.
  readUsage(cx) {
    if (this.usageBusy || !prefs().showUsage) return;
    if (!props()?.view && findNode(layout(), USAGE)) return;   // the sidebar block reads it
    this.usageBusy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python", [`${home()}/.local/bin/herdr-uso`], { timeout: 120000 });
        if (r.stdout) {
          this.usage = JSON.parse(r.stdout); this.usageAt = Date.now(); this.usageError = null;
          // Each agent's name and, when skipped, why: the role rows say who took a task in its place.
          setShared(USO, Object.fromEntries(this.usage.map((e) => [e.agente, { rotulo: e.rotulo, why: e.estado?.tipo && e.estado.tipo !== "ok" ? STATE_WORD[e.estado.tipo] ?? e.estado.tipo : null, janelas: e.limites?.janelas ?? [] }])));
        }
        else this.usageError = (r.stderr || "sem resposta").trim().split("\n").pop();
      } catch (e) {
        this.usageError = String(e?.message ?? e);
      } finally {
        this.usageBusy = false;
        cx.notify();
      }
    });
  }

  // The sidebar block's height: header plus one row per model in the chosen style (full one scrolls).
  usageHeight() {
    const p = prefs(), n = (this.usage ?? []).length || 1, k = p.text;
    if (!p.showUsage) return 30;
    if (find_narrow()) return Math.round(30 + 20 * n);
    const head = 30, per = { simples: 22, compacta: 44 }[p.usageStyle];
    if (per) return Math.round((head + per * n + 8) * k);
    const full = (this.usage ?? []).reduce((h, e) => h + 48 + 26 * (e.limites?.janelas?.length ?? 0) + (e.saldo ? 22 : 0) + (e.limites?.nota ? 16 : 0) + (e.estado ? 16 : 0), 0);
    return Math.min(460, Math.round((head + Math.max(full, 48) + 8) * k));
  }

  // "Limites": the limits block in the sidebar, above Settings, in one of three styles (Exibir).
  usageView(t) {
    const p = prefs(), k = p.text, c = stateColors(t, p), list = this.usage ?? [];
    const box = v_flex().id("usage-block").size_full().bg(t.chrome).border_t(1).border_color(t.border);
    if (find_narrow()) {   // the rail: one dot per model, the detail on hover
      return box.items_center().pt(8).gap(6).children(list.map((e) => {
        const x = tightest(e);
        return div().id(`u-${e.agente}`).w(8).h(8).rounded(4).when(x.bad, (el) => el.bg(c.blocked)).when(!x.bad, (el) => el.border(1).border_color(c.done))
          .tooltip(`${e.rotulo}: ${x.text}`).accessibility_label(`${e.rotulo}: ${x.text}`);
      }));
    }
    const head = h_flex().px(14).pt(8).pb(4).gap(6).items_center()
      .child(svg("mods/orquestracao/icons/gauge.svg").size(12 * k).flex_none().text_color(t.dim))
      .child(div().flex_1().text_size(11.5 * k).text_color(t.muted).child("Limites dos modelos"))
      .children(this.usageBusy ? [div().text_size(10.5 * k).text_color(t.muted).child("lendo…")] : [])
      .child(this.iconBtn(t, k, "manage-models", "mods/orquestracao/icons/sliders.svg", "Gerenciar modelos: adicionar ou remover", () => openModels(), 12));
    if (!p.showUsage) return box.child(head.child(div().text_size(10.5 * k).text_color(t.muted).child("desligado em Exibir")));
    const body = this.usageError && !list.length
      ? [div().px(14).text_size(11.5 * k).text_color(c.blocked).child(`Não deu para ler os limites (${this.usageError}). Nova tentativa em 5 min.`)]
      : !list.length ? [div().px(14).text_size(11.5 * k).text_color(t.muted).child("Lendo o consumo…")]
      : p.usageStyle === "simples" ? list.map((e) => this.usageSimple(t, p, e))
      : p.usageStyle === "compacta" ? list.map((e) => this.usageCompact(t, p, e))
      : list.map((e) => this.usageRow(t, p, e));
    return box.child(head).child(div().id("usage-list").flex_1().min_h(0).overflow_y_scrollbar().pb(6).children(body));
  }

  // Simplificada: a dot, the model and its tightest number.
  // "fora do time": a model no role has in its chain (herdr-uso `time`), so the CTO never hands it a task.
  outTag(t, k, e) {
    if (e.time !== false) return [];
    return [div().id(`out-${e.agente}`).flex_none().text_size(10.5 * k).text_color(t.muted)
      .tooltip(`Nenhum papel usa o ${e.rotulo}: o CTO não delega para ele. Para usar, cadastre em Modelos do time e ponha no chain: de um papel.`)
      .child("fora do time")];
  }

  usageSimple(t, p, e) {
    const k = p.text, x = tightest(e), c = stateColors(t, p);
    const tip = [`${e.rotulo}: ${x.text}`, x.w && resetText(x.w), e.estado?.tipo !== "ok" && e.estado?.texto, e.limites?.nota].filter(Boolean).join("\n");
    return h_flex().id(`us-${e.agente}`).px(14).h(22 * k).gap(8).items_center().tooltip(tip)
      .child(div().w(7).h(7).rounded(4).flex_none().when(x.bad, (el) => el.bg(c.blocked)).when(!x.bad, (el) => el.border(1).border_color(c.done)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5 * k).text_color(t.foreground).child(e.rotulo))
      .children(this.outTag(t, k, e))
      .child(div().flex_none().max_w(120).truncate().text_size(11.5 * k).text_color(x.bad ? c.blocked : t.muted)
        .child(x.w && x.w.usado >= 100 && x.short === "esgotado" ? backShort(x.w) : x.short));
  }

  // Compacta: the model and its tightest limit, a bar, and when it resets (or its state).
  usageCompact(t, p, e) {
    const k = p.text, x = tightest(e), c = stateColors(t, p);
    const under = x.w ? resetText(x.w) : e.estado?.texto ?? "";
    return v_flex().id(`uc-${e.agente}`).px(14).py(3).gap(3).tooltip([e.rotulo, x.text, under].filter(Boolean).join(" · "))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12.5 * k).text_color(t.foreground).child(e.rotulo))
        .children(this.outTag(t, k, e))
        .child(div().flex_none().text_size(11.5 * k).text_color(x.bad ? c.blocked : t.foreground).child(x.text)))
      .children(x.pct != null ? [div().h(3).w_full().rounded(2).bg(t.border)
        .child(div().h(3).rounded(2).w(`${Math.min(100, x.pct)}%`).bg(x.bad ? c.blocked : t.accent))] : [])
      .children(under ? [div().truncate().text_size(10.5 * k).text_color(t.muted).child(under)] : []);
  }

  // "Modelos": each agent or model with its plan, today's and the week's usage, balance and limit.
  usageSection(t, p) {
    const k = p.text, c = stateColors(t, p), list = this.usage ?? [];
    const open = this.usageOpen !== false;
    const flipUsage = (cx) => { this.usageOpen = !open; cx.notify(); };
    const head = h_flex().id("usage").mx(6).px(6).py(4).gap(6).rounded(6).items_center().cursor_pointer()
      .when(this.navItem("usage", flipUsage), (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => flipUsage(cx))
      .child(svg(`${CHROME}/${open ? "chevron-down" : "chevron-right"}.svg`).size(12 * k).flex_none().text_color(t.dim))
      .child(svg("mods/orquestracao/icons/gauge.svg").size(12 * k).flex_none().text_color(t.dim))
      .child(div().flex_1().text_size(11.5 * k).text_color(t.muted).child("Modelos: plano, consumo e saldo"))
      .children(this.usageBusy ? [div().text_size(10.5 * k).text_color(t.muted).child("lendo…")] : []);
    const body = () => {
      if (this.usageError && !list.length) return [div().px(12).py(4).text_size(11.5 * k).text_color(c.blocked).child(`Não deu para ler o consumo (${this.usageError}). Clique em Atualizar.`)];
      if (!list.length) return [div().px(12).py(4).text_size(11.5 * k).text_color(t.muted).child("Lendo o consumo dos agentes…")];
      return list.map((e) => this.usageRow(t, p, e)).concat([
        div().px(12).pt(4).text_size(10.5 * k).text_color(t.muted)
          .child(`Tokens: entrada + saída, sem leitura de cache. Atualizado ${ago(this.usageAt)}. Plano: herdr-uso plano <nome> "<texto>".`)]);
    };
    return v_flex().pt(6).pb(10).child(head).when(open, (el) => el.children(body()));
  }

  usageRow(t, p, e) {
    const k = p.text, c = stateColors(t, p);
    const amount = (n) => e.unidade === "pedidos" ? `${n} ${n === 1 ? "pedido" : "pedidos"}` : fmtTokens(n);
    const st = e.estado, warn = st && st.tipo !== "ok";
    const max = Math.max(1, ...(e.dias ?? []));
    const lim = e.limites?.janelas;
    // The runtime ignores toLocale* options: format by hand.
    const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const resets = (w) => {
      if (!w.volta) return "";
      const d = new Date(w.volta * 1000);
      if (w.volta - Date.now() / 1000 < 86400) return ` · zera às ${hhmm(d)}`;
      return ` · zera ${["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][d.getDay()]} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${hhmm(d)}`;
    };
    return v_flex().mx(6).pl(12).pr(8).py(5).gap(3)
      .child(h_flex().gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).gap(6).items_center().child(modelTag(t, e.agente, e.rotulo, k)).children(this.outTag(t, k, e)))
        // With the plan's % (Claude), the headline is the 5-hour window; tokens go to the line below.
        .child(div().flex_none().text_size(11.5 * k).text_color(lim?.[0]?.usado >= 100 ? c.blocked : t.foreground)
          .child(lim?.length ? `${lim[0].nome}: ${lim[0].usado}%` : `hoje ${amount(e.hoje)}`)))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(10.5 * k).text_color(t.muted)
          .child([e.plano ?? "plano não informado", lim?.length ? `hoje ${amount(e.hoje)}` : null, `7 dias ${amount(e.semana)}`, e.custo ? `US$ ${e.custo.toFixed(2).replace(".", ",")}` : null].filter(Boolean).join(" · ")))
        // 7 bars, one per day, today on the right (only where the agent records usage per day).
        .children(e.dias ? [h_flex().h(14 * k).gap(1).items_end().flex_none()
          .tooltip(`Últimos 7 dias, hoje à direita: ${e.dias.map(amount).join(", ")}`)
          .children(e.dias.map((v, i) => div().w(3 * k).h(Math.max(1, (v / max) * 14 * k)).rounded(1)
            .bg(i === e.dias.length - 1 ? t.accent : t.dim).opacity(v ? 1 : 0.35)))] : []))
      // % of the plan's limit per window (Claude Code's status line writes it; see herdr-statusline).
      .children((lim ?? []).map((w) => v_flex().gap(2)
        .child(div().text_size(10.5 * k).text_color(t.muted).child(`${w.titulo ?? `Limite de ${w.nome}`}: ${w.usado >= 100 ? "esgotado" : `${w.usado}% usado`}${resets(w).replace("zera", w.usado >= 100 ? "volta" : "zera")}`))
        .child(div().h(3).w_full().rounded(2).bg(t.border)
          .child(div().h(3).rounded(2).w(`${Math.min(100, w.usado)}%`).bg(w.usado >= 100 ? c.blocked : t.accent)))))
      .children(e.limites?.nota ? [div().text_size(10.5 * k).text_color(t.muted).child(e.limites.nota)] : [])
      .children(lim?.length && e.agente !== "deepseek" && e.limites.em && Date.now() / 1000 - e.limites.em > 1800
        ? [div().text_size(10.5 * k).text_color(t.muted).child(`% lido ${ago(e.limites.em * 1000)}, da última vez que o ${e.rotulo} abriu`)] : [])
      .children(["claude", "antigravity"].includes(e.agente) && !lim?.length
        ? [div().text_size(10.5 * k).text_color(t.muted).child(`O % do limite aparece quando o ${e.rotulo} abrir de novo (vem da linha de status dele).`)] : [])
      .children(e.saldo ? [v_flex().gap(2)
        .child(div().text_size(10.5 * k).text_color(t.muted).child(`Saldo: ${e.saldo.texto}`))
        .children(e.saldo.usado != null ? [div().h(3).w_full().rounded(2).bg(t.border)
          .child(div().h(3).rounded(2).w(`${Math.min(100, Math.round(e.saldo.usado * 100))}%`).bg(e.saldo.usado >= 1 ? c.blocked : t.accent))] : [])] : [])
      .children(st ? [h_flex().gap(5).items_center()
        .child(div().w(6 * k).h(6 * k).rounded(4).flex_none().when(!!warn, (el) => el.bg(c.blocked)).when(!warn, (el) => el.border(1).border_color(c.done)))
        .child(div().id(`ust-${e.agente}`).truncate().text_size(10.5 * k).text_color(warn ? t.foreground : t.muted).tooltip(st.texto).child(st.texto))] : []);
  }

  // The runs the panel shows, in the chosen order and number.
  // One card per task: runs in the same folder whose names start alike (herdr-runs "grupo", e.g.
  // login and login-deploy) show as the newest one, with the older ones inside it.
  visibleRuns(p, all) {
    const groups = new Map();
    for (const r of this.runs.filter((r) => !r.archived)) {
      const key = taskKey(r);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const cards = [...groups.values()].map((list) => {
      // The main card: the run where someone works or waits for the person, else the newest.
      list.sort((a, b) => (this.runBusy(b, all) ? 1 : 0) - (this.runBusy(a, all) ? 1 : 0) || b.mtime - a.mtime);
      const base = list.find((x) => x.run === x.grupo) ?? list[0];
      return { ...list[0], earlier: list.slice(1), titulo: base.objetivo ?? list[0].objetivo ?? list[0].run };
    });
    const active = (r) => this.runBusy(r, all);
    const runs = orderRuns(cards, active, p);
    return (p.activeOnly ? runs.filter(active) : runs).slice(0, p.runs);
  }

  // Someone working or waiting for the person right now (a failed review alone is not).
  runBusy(r, all) {
    return [r, ...(r.earlier ?? [])].some((x) => {
      const h = runHead(x, roleTerminals(all, x.run, x.roles));
      return h[2] !== "review" && (h[0] === "blocked" || h[0] === "working");
    });
  }

  // Cards with nobody working or waiting and untouched for 30 min go to "Terminados", folded at the end.
  splitDone(all, runs) {
    // Still current: someone at work or waiting, touched in the last 30 min, or a failed review nobody fixed yet.
    const current = (r) => this.runBusy(r, all) || Date.now() - r.mtime * 1000 < 30 * 60000
      || runHead(r, roleTerminals(all, r.run, r.roles))[2] === "review";
    const now = runs.filter(current), done = runs.filter((r) => !current(r));
    // Nothing current: the latest task stays in sight, so each CTO still says where it stopped.
    return now.length || !done.length ? [now, done] : [[done[0]], done.slice(1)];
  }

  doneSection(t, p, key, list, all, inGroup) {
    if (!list.length) return null;
    const k = p.text, open = this.showDone.get(key) ?? false;
    const flip = (cx) => { this.showDone.set(key, !open); cx.notify(); };
    return v_flex().pt(2)
      .child(h_flex().id(`done-${key}`).mx(6).px(6).py(4).gap(6).rounded(6).items_center().cursor_pointer()
        .when(this.navItem(`done-${key}`, flip), (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => flip(cx))
        .accessibility_label(`${open ? "Recolher" : "Mostrar"} os ${list.length} terminados`)
        .child(svg(`${CHROME}/${open ? "chevron-down" : "chevron-right"}.svg`).size(12 * k).flex_none().text_color(t.dim))
        .child(div().text_size(12.5 * k).text_color(t.muted).child(`Terminados · ${list.length}`)))
      .when(open, (el) => el.children(list.map((r) => this.runCard(t, p, r, all, 1, inGroup))));
  }

  // "Outros agentes": what the CTO opened outside a run (a /bunshin session, a helper), each with its
  // state and a click to its terminal; nothing when there is none.
  sideSection(t, p, all, cto) {
    const list = sideAgents(all, cto);
    if (!list.length) return null;
    const k = p.text;
    return v_flex().pt(2)
      .child(div().mx(6).px(6).py(3).text_size(12.5 * k).text_color(t.muted).child(`Outros agentes · ${list.length}`))
      .children(list.map((x) => {
        const st = isBlocked(x) ? ["blocked", ON_DIALOG.has(x.address) ? "aviso na tela" : "esperando você"]
          : x.status === "working" ? ["working", "trabalhando"] : ["idle", "parado"];
        const go = () => goTo(x.address);
        return h_flex().id(`side-${x.address}`).mx(6).px(6).py(3).gap(8).rounded(6).items_center().cursor_pointer()
          .when(this.navItem(`side-${x.address}`, go), (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover)).on_click(go).tooltip(`${x.name ?? x.address}: ir ao terminal`).accessibility_label(`${x.name ?? x.address}, ${st[1]}: ir ao terminal`)
          .child(this.dot(t, p, st[0]))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5 * k).text_color(t.foreground).child(x.name ?? x.address))
          .child(div().flex_none().text_size(11.5 * k).text_color(st[0] === "blocked" ? c_blocked(t, p) : t.muted)
            .child([st[1], x.agent].filter(Boolean).join(" · ")));
      }));
  }

  // What each waiting agent asks: hc get gives the question (status.msg) and since when (status_ms).
  readAsks(cx) {
    if (this.asking || !prefs().showWaiting) return;
    const list = waitingAgents(terminals());
    for (const a of Object.keys(this.asks)) if (!list.some((t) => t.address === a)) delete this.asks[a];
    if (!list.length) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      for (const t of list) {
        try {
          const d = JSON.parse((await hc(["get", "--json", t.address])).stdout || "{}");
          this.asks[t.address] = { kind: d.status?.kind ?? null, msg: d.status?.msg ?? null, since: d.status_ms ?? null };
        } catch { /* gone between listing and reading */ }
      }
      this.asking = false;
      cx.notify();
    });
  }

  // "Esperando você": every CTO or role waiting for the person, the longest wait first, with the
  // question and its options. A click goes to the agent; the answer is always given there.
  waitingSection(t, p, all) {
    // A CTO that ended its turn with a question shows that question (proseAsk), with "Responder depois".
    const list = waitingAgents(all).map((x) => {
      const prose = !isBlocked(x) && proseAsk(x);
      return { t: x, prose, ask: prose ? { kind: "question", msg: prose.q, since: prose.since } : this.asks[x.address] ?? {} };
    })
      .sort((a, b) => (a.ask.since ?? Infinity) - (b.ask.since ?? Infinity));
    if (!list.length && !PAUSES.length) return null;
    const c = stateColors(t, p), k = p.text;
    return v_flex().gap(4).pb(6)
      .child(h_flex().px(12).pt(10).pb(2).gap(6).items_center()
        .child(div().text_size(11.5 * k).text_color(list.length + asking().length ? c.blocked : t.muted).child(list.length + asking().length ? "Esperando você" : "Esperando o limite"))
        .children(list.length + asking().length ? [div().text_size(11.5 * k).text_color(t.muted).child(String(list.length + asking().length))] : []))
      .children(PAUSES.map((x) => this.pauseCard(t, p, x)))
      .children([this.sameBar(t, p)].filter(Boolean))
      .children(list.map(({ t: x, ask, prose }) => {
        const rn = roleName(x.name), role = rn && [null, rn.run, rn.role, rn.agent];
        const who = isCto(x) ? `${leaderKind(x) ?? "Líder"} · ${x.name ?? x.address}` : role ? `${knownRoles()[role[2]] ?? role[2]} · ${role[1]}` : (x.name ?? x.address);
        const where = baseName(x.labels?.["herdr.project"] ?? x.cwd);
        const kind = x.status === "error" ? "erro" : STUCK.has(x.address) ? "aviso antes de começar" : ON_DIALOG.has(x.address) ? "aviso na tela"
          : ask.kind === "question" ? "pergunta" : ask.kind === "permission" ? "permissão" : "esperando";
        const { question, options } = STUCK.has(x.address) && !ask.msg
          ? { question: "Parou num aviso antes de começar. Clique para abrir o terminal e responder.", options: null }
          : ON_DIALOG.has(x.address) && !ask.msg ? { question: "Parou num aviso na tela. Clique para abrir o terminal e responder.", options: null }
          : prose ? { question: ask.msg, options: null } : splitAsk(ask.msg);
        const sel = this.navItem(`ask-${x.address}`, () => goTo(x.address));
        return v_flex().id(`ask-${x.address}`).mx(6).px(10).py(7).gap(3).rounded(8).cursor_pointer()
          .border(1).border_color(t.border).bg(sel ? t.selected : t.surface).hover((s) => s.bg(t.hover))
          .on_click(() => goTo(x.address))
          .child(h_flex().gap(6).items_center().min_w(0)
            .child(this.dot(t, p, "blocked"))
            .child(div().id(`ask-who-${x.address}`).flex_1().min_w(0).truncate().text_size(12.5 * k).font_semibold().text_color(t.foreground).tooltip(who).child(who)))
          // The kind, project and wait on a line of their own: beside the name they squeezed it at narrow widths.
          .child(div().id(`ask-meta-${x.address}`).truncate().text_size(10.5 * k).text_color(t.muted)
            .child([kind, where, ask.since ? ago(ask.since) : null].filter(Boolean).join(" · ")))
          .children(question ? [div().text_size(12.5 * k).line_height(1.45).text_color(t.muted).child(question)] : [])
          .children(options ? [div().text_size(11.5 * k).text_color(t.muted).child(options)] : [])
          .children(prose ? [h_flex().pt(2).child(this.cardBtn(t, k, `later-${x.address}`, "Responder depois", (cx) => { dismissAsk(x); cx.notify(); },
            false, "Responder depois: sai da lista até o CTO trabalhar de novo"))] : []);
      }));
  }

  // A small button of the "Esperando você" cards: reachable by Tab, with a focus ring and a name for screen readers.
  cardBtn(t, k, id, label, onClick, strong = false, name = label, color) {
    return Button.new(id).flex_none().px(8).py(3).rounded(6).cursor_pointer().text_size(11.5 * k)
      .border(1).border_color(t.border).bg(strong ? t.selected : t.surface).text_color(color ?? (strong ? t.foreground : t.muted))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).focus((s) => s.border_color(t.foreground))
      .accessibility_label(name).when(name !== label, (el) => el.tooltip(name))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(label);
  }

  // Sends a choice for a held task to herdr-uso (herdr-delegate, waiting for it, acts on it). "esperar" keeps the
  // card, now waiting for the limit; any other choice takes it off the list.
  answerPause(x, what, label, cx) {
    PAUSES = what[0] === "esperar" ? PAUSES.map((y) => y.terminal === x.terminal ? { ...y, escolha: "esperar" } : y)
      : PAUSES.filter((y) => y.terminal !== x.terminal);
    if (this.picking === x.terminal) this.picking = null;
    cx.spawn(async (cx) => { await exec("python", [`${home()}/.local/bin/herdr-uso`, "escolher", x.terminal, ...what], { timeout: 30000 }); cx.notify(); });
  }

  // A task held before a model near its limit: go on with it, wait for its limit to reset, pass to the next one
  // (or skip it), or use another model for this task only. A task with no model left lists the models to continue.
  pauseCard(t, p, x) {
    const c = stateColors(t, p), k = p.text, uso = shared(USO) ?? {}, card = pauseCard(x, uso, knownRoles());
    const choose = (what, label) => (cx) => {
      this.answerPause(x, what, label, cx);
      if (!card.waiting) this.lastChoice = { terminal: x.terminal, modelo: x.modelo, tipo: x.tipo, what, label };
      cx.notify();
    };
    const open = this.picking === x.terminal;
    const toggle = (cx) => {
      this.picking = open ? null : x.terminal;
      if (!open) cx.spawn(async (cx) => {
        const r = await exec("python", [`${home()}/.local/bin/herdr-models`, "list", "--json"], { timeout: 30000 });
        try { this.pickModels = JSON.parse(r.stdout); } catch { this.pickModels = []; }
        cx.notify();
      });
      cx.notify();
    };
    const b = (id, label, fn, strong, name) => this.cardBtn(t, k, `${id}-${x.terminal}`, label, fn, strong, name);
    const listLabel = card.pick ?? card.other;
    const buttons = [
      card.keep && b("keep", card.keep, choose(["continuar"], card.keep), false),
      card.wait && b("wait", card.wait, choose(["esperar"], card.wait), false, `${card.wait}: a tarefa começa sozinha quando o limite baixar`),
      card.next && b("next", card.next, choose(["proximo"], card.next), true),
      b("pick", open ? "Fechar a lista" : card.pick ? `${card.pick}…` : listLabel, toggle, !!card.pick && !open,
        open ? "Fechar a lista de modelos" : `${card.pick ?? "Usar outro modelo"}: escolher o modelo desta tarefa`),
    ].filter(Boolean);
    const opts = open ? pickOptions(this.pickModels, uso, x.cadeia ?? [], x.tipo === "sem-modelo" ? null : x.modelo) : [];
    const list = !open ? [] : [div().text_size(11.5 * k).text_color(t.muted).child(this.pickModels ? "Qual modelo? Só para esta tarefa; a ordem do papel não muda." : "Lendo os modelos…"),
      h_flex().gap(6).flex_wrap().children(opts.map((o) => {
        const label = o.hint ? `${o.label} · ${o.hint}` : o.label;
        return b(`use-${o.template}`, label, choose(["usar", o.template], `Usar ${o.label}`), false,
          `Usar ${o.label} nesta tarefa${o.hint ? ` (${o.hint})` : ""}${o.bad ? ", sem limite agora" : ""}`);
      }))];
    const kind = card.pick ? "tarefa parada" : card.waiting ? "esperando o limite" : "pausa de limite";
    return v_flex().id(`pause-${x.terminal}`).mx(6).px(10).py(7).gap(5).rounded(8)
      .border(1).border_color(t.border).bg(t.surface)
      .child(h_flex().gap(6).items_center().min_w(0)
        .child(this.dot(t, p, card.waiting ? "idle" : "blocked"))
        .child(div().id(`pause-who-${x.terminal}`).flex_1().min_w(0).truncate().text_size(12.5 * k).font_semibold().text_color(t.foreground).tooltip(card.who).child(card.who)))
      .child(div().truncate().text_size(10.5 * k).text_color(t.muted).child([kind, x.em ? ago(x.em * 1000) : null].filter(Boolean).join(" · ")))
      .child(div().text_size(12.5 * k).line_height(1.45).text_color(t.muted).child(card.question))
      .child(h_flex().gap(6).flex_wrap().children(buttons))
      .children(list);
  }

  // After answering one pause: "Fazer o mesmo nas outras" for the other pauses of the same model (or the other
  // stopped tasks), so a limit that holds several roles takes one decision.
  sameBar(t, p) {
    const k = p.text, last = this.lastChoice, targets = sameTargets(PAUSES, last);
    if (!targets.length) return null;
    const n = targets.length, apply = `Fazer o mesmo ${n === 1 ? "na outra" : `nas outras ${n}`}`;
    return v_flex().mx(6).px(10).py(6).gap(5).rounded(8).border(1).border_color(t.border).bg(t.surface)
      .child(div().text_size(11.5 * k).text_color(t.muted).child(`Você escolheu “${last.label}”. ${n === 1 ? "Outra tarefa espera" : `Outras ${n} tarefas esperam`} pelo mesmo motivo.`))
      .child(h_flex().gap(6)
        .child(this.cardBtn(t, k, "same-apply", apply, (cx) => {
          for (const y of targets) this.answerPause(y, last.what, last.label, cx);
          this.lastChoice = null; cx.notify();
        }, true, `${apply}: “${last.label}” em ${targets.map((y) => y.terminal).join(", ")}`))
        .child(this.cardBtn(t, k, "same-no", "Agora não", (cx) => { this.lastChoice = null; cx.notify(); })));
  }

  // Since when each CTO and role at work (or waiting) is in that state, and what it says it does.
  pollStatus(cx) {
    const list = terminals().filter((x) => x.state === "live" && (isCto(x) || roleName(x.name)) && (x.status === "working" || isBlocked(x)));
    cx.spawn(async (cx) => { if (await readStatus(list)) cx.notify(); });
  }

  // Same as the canvas: the last lines of each role that is working or waiting for the person.
  // A leader runs on Claude Code's default (its settings set no model): its screen if read, else that default,
  // never runs[0].models, which is the newest Claude session in a run's folder (a role, often on a smaller size).
  leaderModel(x) {
    return modelOf("claude", { screen: this.screens[x.address], defaults: this.runs[0]?.padrao ?? { claude: "Claude" } });
  }

  readScreens(cx) {
    const p = prefs();
    if (this.reading || !p.screen || p.density === "compact") return;
    const all = terminals();
    const addrs = this.visibleRuns(p, all).flatMap((r) => Object.entries(roleTerminals(all, r.run, r.roles))
      .filter(([role, x]) => !p.hideRoles.includes(role) && (x.status === "working" || isBlocked(x)))
      .map(([, x]) => x.address));
    if (!addrs.length) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      for (const a of addrs) {
        try {
          const out = await hc(["read", a, "--lines", "80"]);
          this.screens[a] = screenLines(out.stdout);
        } catch { /* gone between listing and reading */ }
      }
      this.reading = false;
      cx.notify();
    });
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const folders = new Set(spaces().map((s) => s.folder).filter(Boolean));
        for (const t of terminals()) if (t.state === "live" && t.cwd) folders.add(t.cwd);
        const r = await exec("python", [`${home()}/.local/bin/herdr-runs`, ...folders], { timeout: 20000 });
        if (r.code === 0 || r.exit_code === 0 || r.stdout) this.runs = JSON.parse(r.stdout || "[]");
        rememberRoles(this.runs);
        rememberAgents(this.runs[0]?.models);
        this.readTeams(cx);
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loaded = true;
      this.busy = false;
      cx.notify();
    });
  }

  // Archive or restore a run (herdr-runs moves its folder), then read the runs again.
  moveRun(r, flag, cx) {
    cx.spawn(async (cx) => {
      const out = await exec("python", [`${home()}/.local/bin/herdr-runs`, flag, r.dir], { timeout: 20000 });
      const why = out.code === 0 || out.exit_code === 0 ? null : (out.stderr || out.stdout || "").trim().split("\n").pop() || "sem resposta";
      this.moveError = why && `Não deu para ${flag === "--archive" ? "arquivar" : "restaurar"} ${r.run} (${why}). Tente de novo.`;
      this.refresh(cx);
    });
  }

  // Role terminals whose work is over: the agent left (a plain shell stayed) or it stopped after its report.
  leftovers(all) {
    const runs = [...this.runs, ...this.runs.flatMap((r) => r.earlier ?? [])];
    return all.filter((x) => {
      const rn = x.state === "live" && roleName(x.name);
      if (!rn || x.status === "working" || isBlocked(x) || unstarted(x)) return false;
      if (!x.status) return true;
      const info = runs.find((r) => r.run === rn.run)?.roles.find((y) => y.role === rn.role);
      return !!info?.report;
    });
  }

  // "Fechar N terminais de quem já entregou": lists them and asks before closing (the screen history goes too).
  leftoverSection(t, p, all) {
    const list = this.leftovers(all), k = p.text;
    // The tab bar (dux-abas) closes a team's finished tabs from its group button with this list.
    const addrs = list.map((x) => x.address);
    if (JSON.stringify(addrs) !== JSON.stringify(shared("dux-herdr.leftovers") ?? [])) setShared("dux-herdr.leftovers", addrs);
    // The tab bar and the Agents list show each role terminal's report and verdict on hover.
    const runs = [...this.runs, ...this.runs.flatMap((r) => r.earlier ?? [])], reports = {};
    for (const x of all) {
      const rn = x.state === "live" && roleName(x.name);
      const info = rn && runs.find((r) => r.run === rn.run)?.roles.find((y) => y.role === rn.role);
      if (info?.report) reports[x.address] = { report: info.report.replace(/\\/g, "/").replace(/^.*?(?=\.herdr\/)/, ""), verdict: info.verdict ? `${info.verdict}${info.verdict_old ? " (rodada anterior)" : ""}` : null };
    }
    if (JSON.stringify(reports) !== JSON.stringify(shared("dux-herdr.reports") ?? {})) setShared("dux-herdr.reports", reports);
    // The Agents list names each task under its CTO by the task's objective.
    const tasks = Object.fromEntries(runs.filter((r) => r.objetivo).map((r) => [r.run, r.objetivo]));
    if (JSON.stringify(tasks) !== JSON.stringify(shared("dux-herdr.tasks") ?? {})) setShared("dux-herdr.tasks", tasks);
    if (!list.length) { this.closing = null; return null; }
    if (!this.closing) {
      const label = `Fechar ${list.length} termina${list.length > 1 ? "is" : "l"} de quem já entregou`;
      const ask = (cx) => { this.closing = list.map((x) => x.address); cx.notify(); };
      return h_flex().id("leftovers").mx(6).mt(6).px(6).py(4).gap(6).rounded(6).items_center().cursor_pointer()
        .when(this.navItem("leftovers", ask), (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover)).tooltip(list.map((x) => x.name).join("\n")).accessibility_label(label)
        .on_click((_e, cx) => ask(cx))
        .child(svg(`${CHROME}/x.svg`).size(12 * k).flex_none().text_color(t.dim))
        .child(div().text_size(11.5 * k).text_color(t.muted).child(label));
    }
    // Only those still finished: one that went back to work since the click stays open.
    const chosen = list.filter((x) => this.closing.includes(x.address));
    const close = (cx) => {
      const addrs = chosen.map((x) => x.address);
      cx.spawn(async (cx) => {
        for (const a of addrs) { try { await hc(["kill", a]); await hc(["rm", a]); } catch { /* already gone */ } }
        this.closing = null; cx.notify();
      });
    };
    return v_flex().mx(6).mt(6).p(8).gap(6).rounded(6).border(1).border_color(t.border).bg(t.surface)
      .child(div().text_size(11.5 * k).text_color(t.foreground).child(chosen.length
        ? `Fechar ${chosen.map((x) => x.name).join(", ")}? O histórico da tela ${chosen.length > 1 ? "desses terminais" : "desse terminal"} some.`
        : "Esses terminais voltaram a trabalhar; nada para fechar."))
      .child(h_flex().gap(6)
        .children(chosen.length ? [this.cardBtn(t, k, "leftovers-close", chosen.length > 1 ? "Fechar terminais" : "Fechar terminal", close, false, undefined, c_blocked(t, p))] : [])
        .child(this.cardBtn(t, k, "leftovers-cancel", "Cancelar", (cx) => { this.closing = null; cx.notify(); })));
  }

  // "Arquivados": the archived runs at the end of the list, folded; each one can come back.
  archivedSection(t, p) {
    const list = this.runs.filter((r) => r.archived);
    if (!list.length) return null;
    const k = p.text;
    return v_flex().pt(6).pb(10)
      .child(h_flex().id("archived").mx(6).px(6).py(4).gap(6).rounded(6).items_center().cursor_pointer()
        .when(this.navItem("archived", (cx) => { this.showArchived = !this.showArchived; cx.notify(); }), (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.showArchived = !this.showArchived; cx.notify(); })
        .child(svg(`${CHROME}/${this.showArchived ? "chevron-down" : "chevron-right"}.svg`).size(12 * k).flex_none().text_color(t.dim))
        .child(svg(`${CHROME}/archive.svg`).size(12 * k).flex_none().text_color(t.dim))
        .child(div().text_size(11.5 * k).text_color(t.muted).child(`Arquivados · ${list.length}`)))
      .when(!!this.showArchived, (el) => el.children(list.map((r) => h_flex().mx(6).pl(30).pr(6).py(3).gap(8).items_center()
        .child(v_flex().flex_1().min_w(0)
          .child(div().id(`arch-n-${r.dir}`).truncate().text_size(12.5 * k).text_color(t.muted).tooltip(r.objetivo ? `${r.objetivo}\n${r.run}` : r.run).child(r.objetivo ?? r.run))
          .child(div().truncate().text_size(10.5 * k).text_color(t.muted).child(`${baseName(r.folder)} · ${ago(r.mtime * 1000)}`)))
        .child(this.cardBtn(t, k, `restore-${r.dir}`, "Restaurar", (cx) => this.moveRun(r, "--restore", cx), false, `Restaurar ${r.objetivo ?? r.run}`)))));
  }

  open(title, path, cx) {
    cx.spawn(async (cx) => {
      const body = await readTextFile(path);
      this.doc = { title, body: body ?? `Não deu para ler ${path}. Volte e clique em Atualizar.` };
      this.handle.focus();   // the report takes the keyboard: Esc goes back
      cx.notify();
    });
  }

  dot(t, p, key) {
    const c = stateColors(t, p);
    if (key === "working") {
      const s = svg(`${CHROME}/spinner.svg`).size(11 * p.text).flex_none().text_color(c.working);
      return p.anim ? s.spin(900) : s;
    }
    const color = { blocked: c.blocked, done: c.done }[key] ?? t.idle ?? t.dim;
    return div().w(7 * p.text).h(7 * p.text).mx(2).rounded(8).flex_none().bg(color);
  }

  // Tag for the agent that has (or had) the role; old runs without a record show the role's first agent, marked "?".
  roleModel(t, p, runObj, info, live) {
    const agent = live?.agent ?? info?.agent ?? info?.agent_guess;
    const guess = !live && !info?.agent && !!info?.agent_guess;   // run older than the agent record
    const screen = live && this.screens[live.address];
    if (!p.model || !agent) return null;
    const model = modelOf(agent, { screen, info, defaults: runObj.models });
    // The CTO's model is in the CTO's header: repeat it only for roles on another model.
    if (agent === "claude" && model && model === modelOf("claude", { defaults: runObj.models })) return null;
    return modelTag(t, agent, model, p.text, guess);
  }

  // "2 esperando você · 1 trabalhando": what the team needs, read before anything else.
  summary(t, p, all) {
    const c = stateColors(t, p), waitList = waitingAgents(all), n = waitList.length + PAUSES.length;
    const busyList = all.filter((x) => x.state === "live" && x.status === "working" && (isCto(x) || roleName(x.name)));
    const busy = busyList.length;
    const who = (x) => { const rn = roleName(x.name); return rn ? `${roleLabel({ role: rn.role, label: knownRoles()[rn.role] })} (${rn.run})` : x.name ?? x.address; };
    // Only the newest run of each task counts: a failed QA that a later run redid is not open.
    const newest = new Map();
    for (const r of this.runs.filter((r) => !r.archived)) if (!(newest.get(taskKey(r))?.mtime >= r.mtime)) newest.set(taskKey(r), r);
    const failed = [...newest.values()].filter((r) => runHead(r, roleTerminals(all, r.run, r.roles))[2] === "review");
    const f = failed.length;
    const parts = [n ? `${n} esperando você` : null, busy ? `${busy} trabalhando` : null,
      f ? `${f} reprovada${f > 1 ? "s" : ""} sem correção` : null].filter(Boolean);
    const show = (cx) => {
      const r = failed[0];
      this.foldCto.set(ctoKey(r, all), false); this.toggled.set(r.dir, true); this.selId = `run-${r.dir}`; cx.notify();
    };
    const first = waitList.length ? `ir a ${who(waitList[0])}` : f ? "abrir a tarefa reprovada" : busy ? `ir a ${who(busyList[0])}` : null;
    const tip = [n && `Esperando você: ${[...waitList.map(who), ...asking().map((x) => `${x.terminal} (${x.tipo === "sem-modelo" ? "tarefa parada" : "pausa de limite"})`)].join(", ")}`, busy && `Trabalhando: ${busyList.map(who).join(", ")}`,
      f && `Reprovada sem correção: ${failed.map((r) => r.titulo ?? r.run).join(", ")}`, first && `Clique: ${first}`].filter(Boolean).join("\n");
    const go = (cx) => (waitList.length ? goTo(waitList[0].address) : f ? show(cx) : busyList.length ? goTo(busyList[0].address) : null);
    const text = parts.length ? parts.join(" · ") : "Ninguém trabalhando agora";
    return div().id("summary").flex_1().min_w(0).truncate().text_size(13 * p.text).font_semibold()
      .text_color(n || f ? c.blocked : t.foreground)
      .when(Boolean(first), (el) => el.cursor_pointer().tooltip(tip).accessibility_label(`${text}. ${first}`).on_click((_e, cx) => go(cx))
        .when(this.navItem("summary", go), (el) => el.bg(t.selected)))
      .when(!first && parts.length > 0, (el) => el.tooltip(text))
      .child(parts.length ? parts.join(" · ") : "Ninguém trabalhando agora");
  }

  // Registers an item for the keyboard; true when it is the selected one (drawn with t.selected).
  navItem(id, act) {
    this.nav.push({ id, act });
    return this.selId === id;
  }

  onKey(e, cx) {
    const i = this.nav.findIndex((x) => x.id === this.selId);
    if (e.key === "down" || e.key === "j") this.selId = this.nav[Math.min(this.nav.length - 1, i + 1)]?.id ?? null;
    else if (e.key === "up" || e.key === "k") this.selId = this.nav[Math.max(0, i - 1)]?.id ?? null;
    else if ((e.key === "enter" || e.key === "space") && i >= 0) this.nav[i].act(cx);
    else if (e.key === "escape") { this.selId = null; run("pane.go", { direction: "left" }); }
    else return;
    cx.notify();
  }

  // A header button: the icon, or the short name when Exibir → Botões is "Texto". The full name
  // is always the tooltip (and the screen readers' name).
  iconButton(t, p, id, icon, label, fn, short = label) {
    const text = p.buttons === "text";
    return Button.new(id).px(text ? 6 : 5).py(text ? 3 : 5).rounded(6).flex_none().cursor_pointer().text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).focus((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(label).accessibility_label(label).on_click(fn)
      .child(text ? div().text_size(11.5 * p.text).child(short)
        : svg(`mods/orquestracao/icons/${icon}.svg`).size(15 * p.text).text_color(t.muted));
  }

  // A small icon button (24x24 at least): reachable by Tab, with a focus ring, a name and a tooltip.
  iconBtn(t, k, id, path, label, onClick, size = 13) {
    return Button.new(id).min_w(24).h(24).flex().items_center().justify_center().rounded(5).flex_none().cursor_pointer().text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).focus((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(label).accessibility_label(label).on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
      .child(svg(path).size(size * k));
  }

  // "Pedir correção ao CTO": sends the failed reports to the CTO once; the key changes when the run does.
  askFix(t, k, r, ask) {
    const key = `${r.dir}@${r.mtime}`, sent = ASKED.has(key);
    const label = sent ? "Pedido enviado ao CTO" : "Pedir correção ao CTO";
    const tip = sent ? "Mensagem enviada: o CTO lê os relatórios e pede a correção" : `Manda ao ${ask.cto.name ?? "CTO"} o que a revisão reprovou e pede a correção`;
    return h_flex().pt(4).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(this.cardBtn(t, k, `ask-${r.dir}`, label, (cx) => {
        if (sent) return;
        ASKED.add(key); cx.notify();
        cx.spawn(async (cx) => {
          try { const out = await hc(["send", ask.cto.address, ask.text]); if (out.code && out.code !== 0) throw new Error(out.stderr); }
          catch { ASKED.delete(key); cx.notify(); }
        });
      }, !sent, `${label}: ${tip}`));
  }

  // A live CTO's state: its own status, or "working" while a role it started works.
  ctoState(all, cto) {
    const asked = !isBlocked(cto) && !!proseAsk(cto);
    const st = isBlocked(cto) || asked ? "blocked" : cto.status === "working" ? "working" : cto.status === "done" ? "done" : "idle";
    const busy = all.filter((x) => x.state === "live" && x.parent === cto.address && x.status === "working").length;
    const label = asked ? "fez uma pergunta" : st === "blocked" ? "esperando você" : st === "working" ? "trabalhando" : busy ? `aguardando ${busy} ${busy === 1 ? "papel" : "papéis"}` : "parado: veja a resposta";
    return { key: busy && st !== "blocked" ? "working" : st, label, blocked: st === "blocked" };
  }

  ctoSection(t, p, all) {
    const ctos = all.filter((x) => x.state === "live" && isCto(x));
    if (!ctos.length) return null;
    const c = stateColors(t, p), k = p.text, dense = p.density === "compact";
    return v_flex().gap(2).pb(8)
      .child(div().px(12).pt(10).pb(4).text_size(11.5 * k).text_color(t.muted).child("Líderes"))
      .children(ctos.map((cto) => {
        const st = this.ctoState(all, cto);
        const line = `${st.label}${cto.status === "working" || isBlocked(cto) ? forHow(cto) : ""} · ${leaderKind(cto)} · ${baseName(cto.labels?.["herdr.project"] ?? cto.cwd) ?? cto.address}`;
        const go = () => goTo(cto.address);
        return h_flex().id(`cto-${cto.address}`).mx(6).px(6).py(dense ? 3 : 5).gap(8).rounded(6).items_center().cursor_pointer()
          .when(this.navItem(`cto-${cto.address}`, go), (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover)).tooltip(`${cto.name ?? cto.address}\n${line}`).accessibility_label(`${cto.name ?? cto.address}, ${line}: ir ao terminal`)
          .on_click(go)
          .child(this.dot(t, p, st.key))
          .child(v_flex().flex_1().min_w(0)
            .child(h_flex().gap(6).items_center().min_w(0)
              .child(div().truncate().text_size(13 * k).text_color(t.foreground).child(cto.name ?? cto.address))
              .children([p.model && modelTag(t, "claude", this.leaderModel(cto), k)].filter(Boolean)))
            .child(div().truncate().text_size(11.5 * k).text_color(st.blocked ? c.blocked : t.muted).child(dense ? st.label : line)));
      }));
  }

  // ---- The panel as a tree: each CTO, its runs, and each run's roles by phase.

  // [{ key, cto, project, runs }]: every live CTO (with or without runs) and the runs whose CTO is
  // gone, grouped by project. Waiting for you first, then working, then the most recent.
  ctoGroups(all, runs) {
    const groups = new Map();
    for (const cto of all.filter((x) => x.state === "live" && isCto(x))) {
      groups.set(cto.name ?? cto.address, { key: cto.name ?? cto.address, cto, project: cto.labels?.["herdr.project"] ?? cto.cwd, runs: [] });
    }
    for (const r of runs) {
      const key = ctoKey(r, all);
      if (!groups.has(key)) groups.set(key, { key, cto: null, project: r.project || r.folder, runs: [] });
      groups.get(key).runs.push(r);
    }
    const rank = (g) => {
      const heads = g.runs.map((r) => runHead(r, roleTerminals(all, r.run, r.roles))[0]);
      const st = g.cto ? this.ctoState(all, g.cto).key : null;
      return st === "blocked" || heads.includes("blocked") ? 0 : st === "working" || heads.includes("working") ? 1 : g.cto ? 2 : 3;
    };
    const newest = (g) => Math.max(0, ...g.runs.map((r) => r.mtime));
    // The CTO of the space on screen comes first: its terminal has a tab there, or it works in that space's folder.
    const space = spaces().find((s) => s.active), tabs = new Set((space?.tabs ?? []).map((x) => x.id));
    const norm = (f) => (f ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const here = (g) => (g.cto && panes().some((x) => x.terminal === g.cto.address && tabs.has(x.tab)))
      || (!!space?.folder && norm(g.project) === norm(space.folder)) ? 0 : 1;
    return [...groups.values()].sort((a, b) => here(a) - here(b) || rank(a) - rank(b) || newest(b) - newest(a));
  }

  // Whether each live CTO's project has its team (.herdr/team.md, written after the interview).
  readTeams(cx) {
    const projects = terminals().filter((x) => x.state === "live" && isCto(x))
      .map((x) => x.labels?.["herdr.project"] ?? x.cwd).filter(Boolean);
    cx.spawn(async (cx) => {
      for (const proj of projects) {
        const path = `${proj.replace(/[\\/]+$/, "")}/.herdr/team.md`;
        try { this.teams[proj] = (await readTextFile(path)) != null ? path : null; } catch { this.teams[proj] = null; }
      }
      cx.notify();
    });
  }

  ctoGroup(t, p, all, g, firstRun) {
    const c = stateColors(t, p), k = p.text, dense = p.density === "compact";
    const st = g.cto ? this.ctoState(all, g.cto) : null;
    const when = g.cto && (g.cto.status === "working" || isBlocked(g.cto)) ? forHow(g.cto) : "";
    const doing = nowDoing(g.cto);
    const folded = this.foldCto.get(g.key) ?? false;
    const team = g.cto ? this.teams[g.project] : undefined;   // path, null (no team yet) or undefined (not read)
    const line = [st ? `${st.label}${when}` : "sem líder aberto", baseName(g.project),
      team === null ? "entrevista pendente" : null, `${g.runs.length} ${g.runs.length === 1 ? "tarefa" : "tarefas"}`].filter(Boolean).join(" · ");
    const icon = (id, file, label, onClick) => this.iconBtn(t, k, id, `${CHROME}/${file}`, label, onClick);
    return v_flex().pb(6 * p.card)
      .child(h_flex().mx(6).gap(2).items_center()
        .child(h_flex().id(`grp-${g.key}`).flex_1().min_w(0).px(6).py(dense ? 3 : 5).gap(8).rounded(6).items_center().cursor_pointer()
          .when(this.navItem(`grp-${g.key}`, (cx) => { this.foldCto.set(g.key, !folded); cx.notify(); }), (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.foldCto.set(g.key, !folded); cx.notify(); })
          .child(svg(`${CHROME}/${folded ? "chevron-right" : "chevron-down"}.svg`).size(12 * k).flex_none().text_color(t.dim))
          .child(st ? this.dot(t, p, st.key) : div().w(7 * k).h(7 * k).mx(2).flex_none().rounded(8).border(1).border_color(t.dim))
          .child(v_flex().flex_1().min_w(0)
            .child(h_flex().gap(6).items_center().min_w(0)
              .child(div().truncate().text_size(13 * k).font_semibold().text_color(g.cto ? t.foreground : t.muted).child(((k) => k && k !== "CTO" ? `${k} · ${g.key}` : g.key)(g.cto && leaderKind(g.cto))))
              .children([g.cto && p.model && modelTag(t, "claude", this.leaderModel(g.cto), k)].filter(Boolean)))
            .children(dense && !st ? [] : [div().id(`grp-l-${g.key}`).truncate().text_size(11.5 * k).text_color(st?.blocked ? c.blocked : t.muted).tooltip(line).child(dense ? `${st.label}${when}` : line)])
            .children(doing ? [div().id(`doing-${g.key}`).truncate().text_size(11.5 * k).text_color(t.muted).tooltip(doing).child(doing)] : [])))
        .children(team ? [icon(`team-${g.key}`, "file-text.svg", "Ver o time do projeto", (_e, cx) => this.open(`Time · ${baseName(g.project)}`, team, cx))] : [])
        .children(g.cto ? [icon(`go-${g.key}`, "terminal.svg", "Ir ao terminal do CTO", () => goTo(g.cto.address))] : []))
      .when(!folded, (el) => el.child(v_flex().ml(17).pl(2).pt(4).border_l(1).border_color(t.border)
        .children(this.splitDone(all, g.runs)[0].map((r) => this.runCard(t, p, r, all, r === firstRun ? 0 : 1, true)))
        .children([this.doneSection(t, p, g.key, this.splitDone(all, g.runs)[1], all, true), g.cto && this.sideSection(t, p, all, g.cto)].filter(Boolean))
        .children(g.runs.length ? [] : [div().px(10).py(4).text_size(11.5 * k).text_color(t.muted)
          .child(team === null ? "Ainda sem time gravado: o CTO grava o time quando você aprovar a proposta da entrevista." : "Nenhuma tarefa ainda.")])));
  }

  roleRow(t, p, runObj, role, info, live) {
    const raw = roleState(info, live);
    if (!raw) return null;
    const fail = raw.key !== "working" && raw.key !== "blocked" && failWord(info);
    const st = fail ? { key: ctoWorking(runObj, terminals()) ? raw.key : "blocked", label: fail } : raw;
    const c = stateColors(t, p), k = p.text, z = p.card, dense = p.density === "compact";
    const v = p.verdict ? info?.verdict : null, oldV = info?.verdict_old;
    const when = live && (raw.key === "working" || raw.key === "blocked") && !fail ? forHow(live) : "";
    const label = p.rounds && info?.rounds ? `${st.label}${when} · refeito ${info.rounds}×` : `${st.label}${when}`;
    const lines = p.screen && !dense && live && (st.key === "working" || st.key === "blocked") ? this.screens[live.address] : null;
    const doing = lines?.length ? null : nowDoing(live);
    const swap = swapNote(info?.agent_first, live?.agent, shared(USO) ?? {});
    const doc = info?.report ?? info?.task;
    const read = (cx) => doc && this.open(`${roleLabel(info)} · ${runObj.run}`, doc, cx);
    const go = roleTarget(runObj, info, live, terminals());
    const act = (cx) => (go ? goTo(go.address) : read(cx));
    const main = h_flex().id(`${runObj.dir}-${role}`).flex_1().min_w(0).px(8 * z).py((dense ? 2 : 4) * z).gap(8).rounded(4 * z).items_center().cursor_pointer()
      .tooltip(go ? go.label : doc ? "Abrir o relatório" : roleLabel(info))
      .when(this.navItem(`${runObj.dir}-${role}`, act), (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => act(cx))
      .child(this.dot(t, p, st.key))
      .child(div().id(`${runObj.dir}-${role}-name`).min_w(64 * k).max_w(112 * k).flex_none().truncate().text_size(12.5 * k).text_color(t.foreground)
        .tooltip(roleLabel(info)).child(roleLabel(info)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(12.5 * k).text_color(st.key === "blocked" ? c.blocked : t.muted).child(label))
        .children(swap ? [div().id(`${runObj.dir}-${role}-swap`).truncate().text_size(11.5 * k).text_color(t.muted).tooltip(swap).child(swap)] : [])
        .children(doing ? [div().id(`${runObj.dir}-${role}-doing`).truncate().text_size(11.5 * k).text_color(t.muted).tooltip(doing).child(doing)] : [])
        // A failed verdict is already in the label ("reprovou"): the raw verdict only for the others.
        .children(v && !fail ? [div().text_size(11.5 * k).text_color(oldV ? t.muted : verdictGood(v) ? c.done : t.muted)
          .child(oldV ? `${v} · rodada anterior` : v)] : []))
      .children([this.roleModel(t, p, runObj, info, live)].filter(Boolean))
      // The task size the leader gave (leve, médio, pesado): shown even when the model is the CTO's own.
      .children(((s) => s ? [div().flex_none().text_size(10.5 * k).text_color(t.dim).child(s)] : [])(sizeText(info?.tamanho, live?.agent ?? info?.agent ?? info?.agent_guess)));
    // With an agent to go to, the report is a click away on its own icon.
    const row = !go || !doc ? main : h_flex().items_center().gap(2).child(main)
      .child(this.iconBtn(t, k, `${runObj.dir}-${role}-doc`, `${CHROME}/file-text.svg`, `Abrir o relatório: ${roleLabel(info)}`, (_e, cx) => read(cx)));
    if (!lines?.length) return row;
    // "Prévia da tela": the agent's last lines, indented under the role name.
    return v_flex().child(row)
      .child(v_flex().ml(30 * k).mr(8 * z).mb(4 * z).px(8).py(4).rounded(5).bg(t.chrome).border(1).border_color(t.border)
        .children(lines.slice(-p.lines).map((l) => div().truncate().text_size(10.5 * k).line_height(`${14 * k}px`).text_color(t.muted).child(l))));
  }

  runCard(t, p, r, all, index, inGroup = false) {
    const live = roleTerminals(all, r.run, r.roles);
    const head = runHead(r, live);
    const c = stateColors(t, p), k = p.text, z = p.card;
    // Open by default: the newest run and any run with a role working or waiting for the person.
    const folded = !(this.toggled.get(r.dir) ?? (index === 0 || head[0] === "blocked" || head[0] === "working"));
    const project = [inGroup ? null : ctoName(r, all), baseName(r.folder)].filter(Boolean).join(" · ");
    const title = r.titulo ?? r.objetivo ?? r.run;
    const runs = [r.run, ...(r.earlier ?? []).map((e) => e.run)].join(" + ");
    const where = progress(r, live, p.hideRoles);
    const redo = reworkLine(r, (q) => ["working", "blocked"].includes(roleState(r.roles.find((x) => x.role === q), live[q])?.key));
    return v_flex().mx(6).mb(8 * z).rounded(8 * z).border(1).border_color(head[0] === "blocked" ? c.blocked : t.border).bg(t.surface)
      .child(h_flex().id(`run-${r.dir}`).px(10 * z).py((p.density === "compact" ? 5 : 8) * z).gap(8).items_center().cursor_pointer().rounded(8 * z)
        .when(this.navItem(`run-${r.dir}`, (cx) => { this.toggled.set(r.dir, folded); cx.notify(); }), (el) => el.bg(t.selected))
        .on_click((_e, cx) => { this.toggled.set(r.dir, folded); cx.notify(); })
        .child(svg(`${CHROME}/${folded ? "chevron-right" : "chevron-down"}.svg`).size(12 * k).flex_none().text_color(t.dim))
        .child(v_flex().flex_1().min_w(0)
          .child(div().id(`title-${r.dir}`).truncate().text_size(12.5 * k).font_semibold().text_color(t.foreground)
            .tooltip(`${title}\n${runs} · ${project}`).child(title))
          .child(div().text_size(11.5 * k).text_color(head[0] === "blocked" ? c.blocked : t.foreground).child(where))
          .children(redo ? [div().id(`redo-${r.dir}`).truncate().text_size(11.5 * k).text_color(c.working).tooltip(redo).child(redo)] : [])
          .children(((ask) => (ask ? [this.askFix(t, k, r, ask)] : []))(head[2] === "review" && fixRequest(r, all)))
          .when(p.density !== "compact", (el) => el.child(div().id(`meta-${r.dir}`).truncate().text_size(10.5 * k).text_color(t.muted)
            .tooltip(`${runs} · ${project}`).child(`${runs} · ${project} · ${ago(r.mtime * 1000)}`))))
        .child(h_flex().gap(5).items_center().flex_none()
          .child(this.dot(t, p, head[0]))
          .child(div().text_size(11.5 * k).text_color(head[0] === "blocked" ? c.blocked : t.muted).child(head[1]))))
      .when(!folded, (el) => el.child(v_flex().px(4 * z).pb(8 * z)
        .children(phases(r.roles, p.hideRoles, runOrder(r)).map(([phase, roles]) => {
          const rows = roles.map((x) => this.roleRow(t, p, r, x.role, x, live[x.role])).filter(Boolean);
          if (!rows.length) return null;
          return v_flex().pt(p.density === "compact" ? 2 : 4)
            .child(div().px(8).pb(2).text_size(10.5 * k).text_color(t.muted).child(phase))
            .children(rows);
        }).filter(Boolean))
        .children((r.earlier ?? []).length ? [v_flex().pt(p.density === "compact" ? 2 : 4)
          .child(div().px(8).pb(2).text_size(10.5 * k).text_color(t.muted).child("Execuções anteriores"))
          .children(r.earlier.map((e) => {
            const eh = runHead(e, roleTerminals(all, e.run, e.roles));
            const open = this.toggled.get(e.dir) ?? false;
            const flip = (cx) => { this.toggled.set(e.dir, !open); cx.notify(); };
            return v_flex()
              .child(h_flex().id(`early-${e.dir}`).px(8 * z).py(3 * z).gap(8).rounded(6).items_center().cursor_pointer()
                .when(this.navItem(`early-${e.dir}`, flip), (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover)).on_click((_e, cx) => flip(cx))
                .child(this.dot(t, p, eh[0]))
                .child(div().id(`early-t-${e.dir}`).flex_1().min_w(0).truncate().text_size(12.5 * k).text_color(t.foreground)
                  .tooltip(`${e.objetivo ?? e.run}\n${e.run}`).child(e.objetivo ?? e.run))
                .child(div().flex_none().text_size(11.5 * k).text_color(eh[0] === "blocked" ? c.blocked : t.muted)
                  .child(`${eh[1]} · ${ago(e.mtime * 1000)}`)))
              .when(open, (el) => el.child(this.runCard(t, p, { ...e, earlier: [], titulo: e.objetivo ?? e.run }, all, 0, true)));
          }))] : [])
        // Finished runs can leave the list: moved to .herdr/runs/_arquivo, back with "restaurar".
        .when(head[2] === "review" || (head[0] !== "blocked" && head[0] !== "working"), (el) => el.child(h_flex().id(`arch-${r.dir}`).mx(4).mt(4 * z).px(8 * z).py(4 * z).gap(6).rounded(6)
          .items_center().cursor_pointer().hover((s) => s.bg(t.hover))
          .when(this.navItem(`arch-${r.dir}`, (cx) => [r, ...(r.earlier ?? [])].forEach((x) => this.moveRun(x, "--archive", cx))), (el) => el.bg(t.selected))
          .on_click((_e, cx) => [r, ...(r.earlier ?? [])].forEach((x) => this.moveRun(x, "--archive", cx)))
          .child(svg(`${CHROME}/archive.svg`).size(12 * k).flex_none().text_color(t.dim))
          .child(div().text_size(12.5 * k).text_color(t.muted).child("Arquivar esta tarefa"))))
        .when(p.note && !!r.decisions, (el) => el.child(h_flex().id(`dec-${r.dir}`).mx(4).mt(4 * z).px(8 * z).py(4 * z).gap(6).rounded(6)
          .items_center().cursor_pointer().hover((s) => s.bg(t.hover))
          .when(this.navItem(`dec-${r.dir}`, (cx) => this.open(`Decisões · ${r.run}`, r.decisions, cx)), (el) => el.bg(t.selected))
          .on_click((_e, cx) => this.open(`Decisões · ${r.run}`, r.decisions, cx))
          .child(svg(`${CHROME}/file-text.svg`).size(12 * k).flex_none().text_color(t.dim))
          .child(div().text_size(12.5 * k).text_color(t.muted).child("Decisões do CTO"))))
        .when(!!r.team, (el) => el.child(h_flex().id(`team-${r.dir}`).mx(4).px(8 * z).py(4 * z).gap(6).rounded(6)
          .items_center().cursor_pointer().hover((s) => s.bg(t.hover))
          .when(this.navItem(`team-${r.dir}`, (cx) => this.open(`Time · ${baseName(r.project)}`, r.team, cx)), (el) => el.bg(t.selected))
          .on_click((_e, cx) => this.open(`Time · ${baseName(r.project)}`, r.team, cx))
          .child(svg(`${CHROME}/file-text.svg`).size(12 * k).flex_none().text_color(t.dim))
          .child(div().text_size(12.5 * k).text_color(t.muted).child("Time do projeto"))))));
  }

  docView(t) {
    const k = prefs().text;
    const back = (cx) => { this.doc = null; this.handle.focus(); this.refresh(cx); cx.notify(); };
    return v_flex().size_full().bg(t.chrome).track_focus(this.handle).on_key_down((e, cx) => { if (e.key === "escape" || e.key === "backspace") back(cx); })
      .child(h_flex().px(6).py(4).gap(4).items_center().border_b(1).border_color(t.border)
        .child(this.iconBtn(t, k, "back", `${CHROME}/chevron-left.svg`, "Voltar ao painel (Esc)", (_e, cx) => back(cx), 12))
        .child(div().id("doc-title").flex_1().min_w(0).truncate().text_size(12.5 * k).text_color(t.foreground).tooltip(this.doc.title).child(this.doc.title)))
      .child(div().id("doc").flex_1().min_h(0).overflow_y_scrollbar().px(14).py(10).text_size(12.5 * k)
        .child(TextView.markdown(`doc-${this.doc.title}`, this.doc.body)));
  }

  // ---- the preferences dialog (props.role === "prefs")

  seg(t, p, key, label, options) {
    return h_flex().px(10).py(5).gap(8).items_center()
      .child(div().flex_1().text_size(13).text_color(t.foreground).child(label))
      .child(h_flex().gap(2).p(2).rounded(7).bg(t.chrome).border(1).border_color(t.border)
        .children(options.map(([value, text]) => {
          const on = p[key] === value;
          return div().id(`seg-${key}-${value}`).px(8).py(2).rounded(5).cursor_pointer().text_size(12)
            .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
            .when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
            .on_click(() => setPref(key, value)).child(text);
        })));
  }

  toggle(t, p, key, label, hint) {
    const on = !!p[key];
    return h_flex().id(`tg-${key}`).px(10).py(5).gap(10).rounded(6).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => setPref(key, !on))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(13).text_color(t.foreground).child(label))
        .children(hint ? [div().text_size(11).text_color(t.muted).child(hint)] : []))
      .child(div().w(30).h(17).rounded(9).flex_none().p(2).bg(on ? stateColors(t, p).working : t.border)
        .child(div().w(13).h(13).rounded(7).bg(t.background).ml(on ? 13 : 0)));
  }

  // Which roles show, in the panel and in the canvas: one chip per role, on or off.
  roleChips(t, p) {
    return v_flex().px(10).py(5).gap(6)
      .child(div().text_size(13).text_color(t.foreground).child("Papéis"))
      .child(h_flex().flex_wrap().gap(4).children(Object.entries(knownRoles()).map(([key, name]) => {
        const on = !p.hideRoles.includes(key);
        return div().id(`role-chip-${key}`).px(9).py(3).rounded(12).cursor_pointer().text_size(12).border(1)
          .border_color(on ? t.input ?? t.border : t.border).bg(on ? t.selected : t.chrome)
          .text_color(on ? t.foreground : t.dim).hover((s) => s.text_color(t.foreground))
          .on_click(() => toggleRole(key, p)).child(name);
      })));
  }

  // "Telas": two options for each way of using the screens (herdr-telas.ps1).
  screensRow(t) {
    const rows = [
      ["Uma tela", [["unica", "Visão geral", "terminais e o painel"], ["unica-foco", "Foco", "terminais largos; painel recolhido"]]],
      ["Uma tela vertical", [["vertical-unica", "Tudo numa coluna", "abas, terminais, painel e, embaixo, espaços e agentes"]]],
      ["Duas lado a lado", [["horizontal", "Acompanhar", "na 2ª tela, painel e canvas"], ["horizontal-canvas", "Canvas em foco", "na 2ª tela, espera e canvas grande"]]],
      ["Vertical + horizontal", [["vertical", "Acompanhar", "na vertical, painel e canvas"], ["vertical-lista", "Lista", "na vertical, o painel inteiro"]]],
    ];
    const current = shared("orquestracao.telas");
    const go = (mode) => (_e, cx) => cx.spawn(async () => {
      setShared("orquestracao.telas", mode);
      await exec("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${home()}/.local/bin/herdr-telas.ps1`, mode], { timeout: 60000 });
    });
    return v_flex().px(10).py(5).gap(8)
      .children(rows.map(([title, options]) => v_flex().gap(4)
        .child(div().text_size(12).text_color(t.foreground).child(title))
        .child(h_flex().gap(6).children(options.map(([mode, label, hint]) => v_flex().id(`screens-${mode}`).flex_1().min_w(0)
          .px(9).py(5).rounded(8).cursor_pointer().border(1).border_color(mode === current ? t.accent : t.border).bg(mode === current ? t.selected : t.chrome)
          .hover((s) => s.bg(t.hover)).on_click(go(mode))
          .child(div().text_size(12).text_color(t.foreground).child(mode === current ? `${label} · em uso` : label))
          .child(div().text_size(10.5).text_color(t.muted).child(hint)))))))
      .child(div().text_size(11).text_color(t.muted).child("Com duas telas, a orquestração abre numa segunda janela do Herdr, na outra tela."));
  }

  group(t, title, rows) {
    return v_flex().gap(1).pb(6)
      .child(div().px(10).pt(10).pb(4).text_size(11).text_color(t.muted).child(title))
      .children(rows);
  }

  prefsView(t) {
    const p = prefs();
    const S = (v) => String(v);
    return v_flex().size_full().bg(t.popover ?? t.surface)
      .child(h_flex().px(14).py(10).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(14).font_semibold().text_color(t.foreground).child("Exibir"))
        .child(div().id("reset").px(8).py(3).rounded(5).cursor_pointer().text_size(12)
          .text_color(this.confirmReset ? stateColors(t, p).blocked : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Volta todas as preferências ao padrão")
          .on_click((_e, cx) => { if (this.confirmReset) { resetPrefs(); this.confirmReset = false; } else this.confirmReset = true; cx.notify(); })
          .child(this.confirmReset ? "Confirmar: voltar ao padrão" : "Padrão"))
        .child(div().id("models").px(8).py(3).rounded(5).cursor_pointer().text_size(12).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Adicionar ou remover os modelos que os papéis usam")
          .on_click(() => { closeOverlay(props().overlay); openModels(); }).child("Modelos…"))
        .child(div().id("close").px(8).py(3).rounded(5).cursor_pointer().text_size(12).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => closeOverlay(props().overlay)).child("Fechar")))
      .child(div().id("prefs").flex_1().min_h(0).overflow_y_scrollbar().px(4).pb(10)
        .child(this.group(t, "Telas", [this.screensRow(t)]))
        .child(this.group(t, "Texto e tamanho", [
          this.seg(t, p, "text", "Tamanho do texto", [[0.9, "P"], [1, "M"], [1.15, "G"]]),
          this.seg(t, p, "card", "Tamanho do card", [[0.85, "P"], [1, "M"], [1.2, "G"]]),
          div().px(10).pb(2).text_size(11).text_color(t.muted).child("No painel, o card muda o espaço entre as linhas."),
          this.seg(t, p, "density", "Densidade", [["compact", "Compacta"], ["comfy", "Confortável"]]),
        ]))
        .child(this.group(t, "Botões", [
          this.seg(t, p, "buttons", "Botões do painel, do canvas e da barra", [["icons", "Ícones"], ["text", "Texto"]]),
          div().px(10).pb(2).text_size(11).text_color(t.muted).child("Com ícones, o nome aparece ao parar o mouse em cima."),
        ]))
        .child(this.group(t, "O que aparece", [
          this.toggle(t, p, "screen", "Prévia da tela", "últimas linhas do agente; no painel, só de quem trabalha ou espera você"),
          this.seg(t, p, "lines", "Linhas da prévia", [[4, S(4)], [9, S(9)], [14, S(14)]]),
          this.toggle(t, p, "model", "Tag do modelo"),
          this.toggle(t, p, "rounds", "\"Refeito N×\""),
          this.toggle(t, p, "verdict", "Veredito de QA e segurança"),
          this.toggle(t, p, "note", "Decisões do CTO", "nota no canvas e link no painel"),
        ]))
        .child(this.group(t, "Canvas e painel", [
          this.toggle(t, p, "canvasFollow", "Canvas segue a aba", "mostra o CTO da aba em foco; escolher um CTO no menu fixa o canvas nele"),
          this.toggle(t, p, "grid", "Grade de pontos", "fundo do canvas"),
          this.toggle(t, p, "anim", "Animações", "pulso e spinner; desligue para movimento reduzido"),
          this.toggle(t, p, "activeOnly", "Só tarefas ativas", "esconde as que terminaram"),
          this.seg(t, p, "runs", "Tarefas no painel", [[3, "3"], [5, "5"], [8, "8"]]),
          this.seg(t, p, "fit", "Ao abrir o canvas", [["fit", "Ajustar à tela"], ["keep", "Último zoom"]]),
        ]))
        .child(this.group(t, "O que aparece no painel", [
          this.toggle(t, p, "showWaiting", "Esperando você", "perguntas e permissões pendentes, no topo"),
          this.toggle(t, p, "groupByCto", "Agrupar por CTO", "cada CTO com as suas tarefas; desligado, uma lista só"),
          this.toggle(t, p, "showCtos", "CTOs no topo", "quando não agrupa por CTO"),
          this.toggle(t, p, "showUsage", "Limites dos modelos", "na barra lateral, acima de Settings (no fim do painel, se o layout não tiver o bloco)"),
          this.seg(t, p, "usageStyle", "Estilo dos limites", [["simples", "Simplificada"], ["compacta", "Compacta"], ["completa", "Completa"]]),
          this.seg(t, p, "runOrder", "Ordem das tarefas", [["recent", "Recentes"], ["active", "Ativos antes"], ["name", "Nome"]]),
          this.roleChips(t, p),
        ]))
        .child(this.group(t, "Onde o canvas abre", [
          this.seg(t, p, "canvasOpen", "Botão \"canvas\" abre", [["window", "Janela"], ["split", "Dividida"], ["tab", "Aba"]]),
          this.seg(t, p, "splitDir", "Canvas fica", [["right", "À direita"], ["down", "Embaixo"]]),
          this.seg(t, p, "zoomMin", "Zoom mínimo do ajuste", [[0.5, "50%"], [0.75, "75%"]]),
        ]))
        .child(this.group(t, "Cores de estado", [
          this.seg(t, p, "palette", "Paleta", [["herdr", "Do tema"], ["vivid", "Viva"], ["calm", "Discreta"]]),
        ]))
        .child(this.group(t, "Versão do Dux Herdr", this.versionRows(t, p))));
  }

  // ---- "Novo líder" (props.role === "newcto"): pick the front and the folder; the leader interviews you there

  initNewCto(cx) {
    this.kind = "cto";   // the front: "cto" (Desenvolvimento), "cmo" (Marketing) or "lider" (Outra frente)
    this.task = InputState.new({ value: "" });
    this.front = InputState.new({ value: "", placeholder: "ex.: Vendas" });
    this.front.on("change", (_e, cx) => cx.notify());
    this.fronts = {};   // folder (lower case) -> frontOfTeam of its .herdr/team.md: another front goes in a subfolder
    this.msg = null;
    this.handle = cx.focus_handle();
    cx.spawn(async (cx) => {
      for (const s of spaces().filter((x) => !x.machine && x.folder)) this.fronts[s.folder.toLowerCase()] = await this.folderFront(s.folder);
      cx.notify();
    });
  }

  // Read the folder's team.md at the click, not from the list loaded when the dialog opened: a fast click
  // or a space added since would otherwise open the wrong leader.
  startIn(folder, spaceId, cx) {
    cx.spawn(async (cx) => {
      const go = leaderTarget(terminals(), folder, await this.folderFront(folder), this.kind, this.front.value());
      if (go.wait) { this.msg = "Escreva o nome da frente antes de escolher a pasta."; cx.notify(); }
      else if (go.open) { goTo(go.open.address); closeOverlay(props().overlay); }
      else this.startLeader(go.kind, go.folder, spaceId, cx, go.front, go.parent);
    });
  }

  async folderFront(folder) {
    try { return frontOfTeam(await readTextFile(`${folder}/.herdr/team.md`)); } catch { return null; }
  }

  // Start the folder's leader (CTO or CMO) as a tab of the folder's space, tied to the folder by a label.
  // parent: the project when the folder is a subfolder of it for this front (marketing/): the tab goes in the project's space.
  startLeader(kind, folder, spaceId, cx, front = "", parent = "") {
    if (this.starting) return;
    this.starting = true;
    const who = kind === "lider" ? `líder de ${front}` : kind.toUpperCase();
    this.msg = `Abrindo o ${who}…`;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const project = parent || folder;
        const inSpace = () => spaces().find((s) => !s.machine && s.folder.toLowerCase() === project.toLowerCase())?.id;
        let space = spaceId ?? inSpace();
        if (!space) {   // a folder without a space: give it one first
          run("space.new", { folder: project, name: baseName(project), focus: true });
          for (let i = 0; i < 30 && !space; i++) {
            await cx.sleep(150);
            space = inSpace();
          }
        }
        if (parent) {   // the front's subfolder may not exist yet
          const mk = await exec("python", ["-c", "import os,sys; os.makedirs(sys.argv[1], exist_ok=True)", folder], { timeout: 10000 });
          if ((mk.code ?? mk.exit_code ?? 0) !== 0) throw new Error((mk.stderr || `não deu para criar ${folder}`).trim());
        }
        const taken = new Set(terminals().filter((x) => x.state === "live").map((x) => x.name));
        const start = leaderStart(kind, folder, this.task.value().trim(), front, parent);
        let name = start.stem;
        for (let i = 2; taken.has(name); i++) name = `${start.stem}-${i}`;
        const prompt = start.prompt;
        const args = ["run", "--bg", "--json", "--no-parent", "--name", name, "--cwd", folder, "--label", `herdr.project=${folder}`];
        if (space) args.push("--label", `herdr.space=${space}`);
        if (kind === "lider") args.push("--label", `herdr.frente=${front}`);
        const out = await hc([...args, start.template, prompt]);
        const address = /"address":\s*"([^"]+)"/.exec(out.stdout ?? "")?.[1];
        if (!address) throw new Error((out.stderr || out.stdout || "o hc não devolveu o terminal").trim());
        // Its tab takes the CTO's name (like the role tabs of herdr-delegate).
        for (let i = 0; i < 12; i++) {
          await cx.sleep(250);
          const ls = JSON.parse((await exec("herdr-app", ["ls"], { timeout: 5000 })).stdout || "{}");
          const tab = (ls.spaces ?? []).flatMap((s) => s.tabs).find((tb) => (tb.terminals ?? []).some((x) => x.name === name));
          if (tab) { run("tab.rename", { id: tab.id, name }); break; }
        }
        goTo(address);
        closeOverlay(props().overlay);
      } catch (e) {
        this.msg = `Não deu para abrir o ${who}: ${e?.message ?? e}`;
        this.starting = false;
        cx.notify();
      }
    });
  }

  newCtoView(t) {
    const all = terminals(), kind = this.kind;
    const seen = new Set();
    const projects = spaces().filter((s) => !s.machine && s.folder && !seen.has(s.folder.toLowerCase()) && seen.add(s.folder.toLowerCase()));
    const row = (id, title, sub, action, onClick) => h_flex().id(id).px(10).py(7).gap(10).rounded(7).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(onClick)
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).text_color(t.foreground).child(title))
        .child(div().truncate().text_size(11).text_color(t.muted).child(sub)))
      .child(div().flex_none().px(8).py(3).rounded(6).border(1).border_color(t.border).text_size(12).text_color(t.muted).child(action));
    // "Outra frente" with no name yet: the row says what is missing and does nothing.
    const waiting = (id, title, sub) => h_flex().id(id).px(10).py(7).gap(10).rounded(7).items_center()
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).text_color(t.muted).child(title))
        .child(div().truncate().text_size(11).text_color(t.muted).child(sub)))
      .child(div().flex_none().px(8).py(3).text_size(12).text_color(t.muted).child("Escreva o nome da frente"));
    return v_flex().id("newcto").size_full().bg(t.popover ?? t.surface).text_color(t.foreground)
      .child(h_flex().px(14).py(10).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(14).font_semibold().child("Novo líder"))
        .child(div().id("close").px(8).py(3).rounded(5).cursor_pointer().text_size(12).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => closeOverlay(props().overlay)).child("Fechar")))
      .child(v_flex().px(14).pt(10).gap(6)
        .child(h_flex().gap(4)
          .children([["cto", "Desenvolvimento"], ["cmo", "Marketing"], ["lider", "Outra frente"]].map(([k, label]) => Button.new(`front-${k}`).px(10).py(4).rounded(6).cursor_pointer().text_size(12.5).border(1)
            .border_color(kind === k ? t.foreground : t.border).bg(kind === k ? t.selected : t.surface)
            .text_color(kind === k ? t.foreground : t.muted).hover((s) => s.bg(t.hover)).selected(kind === k)
            .accessibility_label(`Frente: ${label}`).on_click((_e, cx) => { this.kind = k; this.msg = null; cx.notify(); }).child(label))))
        .child(div().pt(4).text_size(12).text_color(t.muted).child(kind === "lider"
          ? "Cada frente tem um líder, numa pasta. Na primeira vez ele entrevista você e monta os papéis e os fluxos daquela frente, só para essa pasta. Num projeto que já tem outro time, ele fica numa subpasta com o nome da frente."
          : kind === "cmo"
          ? "Cada marca tem um CMO, numa pasta comum (do computador ou do Drive). Na primeira vez ele entrevista você e escreve o marca.md: pilares, voz, público e ritmo da semana. Num projeto que já tem outro time, ele fica na subpasta marketing/."
          : "Cada projeto tem um CTO. Na primeira vez ele lê o projeto, entrevista você e monta o time: os papéis globais e os que ele criar para o projeto."))
        .children(kind === "lider" ? [
          div().pt(6).text_size(11.5).text_color(t.muted).child("Nome da frente"),
          Input.new(this.front).h(34).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.5).text_color(t.foreground)] : [])
        .child(div().pt(6).text_size(11.5).text_color(t.muted).child("Primeira tarefa (opcional)"))
        .child(Input.new(this.task).h(34).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.5).text_color(t.foreground))
        .child(div().pt(8).text_size(11.5).text_color(t.muted).child(kind === "cmo" ? "Pasta da marca" : kind === "lider" ? "Pasta da frente" : "Projeto")))
      .child(div().id("projects").flex_1().min_h(0).overflow_y_scrollbar().px(4).py(4)
        .children(projects.map((s) => {
          // Another front's leader in the folder does not take the row: this front goes in a subfolder (marketing/).
          const go = leaderTarget(all, s.folder, this.fronts[s.folder.toLowerCase()], kind, this.front.value());
          const other = ctoOfProject(all, s.folder);
          const sub = other ? `${s.folder} · ${leaderKind(other)}: ${other.name ?? other.address}` : s.folder;
          if (go.open) return row(`p-${s.id}`, s.name, `${go.open.labels?.["herdr.project"] ?? s.folder} · ${leaderKind(go.open)}: ${go.open.name ?? go.open.address}`,
            `abrir ${leaderKind(go.open)}`, () => { goTo(go.open.address); closeOverlay(props().overlay); });
          return go.wait ? waiting(`p-${s.id}`, s.name, s.folder)
            : row(`p-${s.id}`, s.name, sub, go.label, (_e, cx) => this.startIn(s.folder, s.id, cx));
        }))
        .child(row("other", "Outra pasta…", "abre um espaço novo para ela", "escolher", (_e, cx) => cx.spawn(async (cx) => {
          const folder = await pickFolder({ prompt: "Usar esta pasta" });
          if (folder) this.startIn(folder, null, cx);
        }))))
      .children(this.msg ? [div().px(14).py(8).border_t(1).border_color(t.border).text_size(12).text_color(t.muted).child(this.msg)] : []);
  }

  // The tab-bar button: shows or hides the panel; a dot with a count when agents wait for you.
  toggleView(t) {
    const node = findNode(layout(), PANEL), on = node && !node.hidden;
    const n = waiting(terminals()), c = stateColors(t, prefs());
    const text = prefs().buttons === "text";
    const label = `Dux Herdr: ${on ? "esconder" : "mostrar"} o painel${n ? ` · ${n} esperando você` : ""}`;
    const left = props()?.side === "left";   // before the tabs, like skillshare's "left"
    return h_flex().size_full().when(left, (el) => el.pl(10)).when(!left, (el) => el.pr(6).justify_end()).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(Button.new("toggle-orquestracao").h(26).px(text ? 8 : 6).gap(6).flex().flex_none().items_center().rounded(6).cursor_pointer()
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.hover)).tooltip(label).accessibility_label(label).on_click(() => {
          if (node) return run("layout.toggle", { id: PANEL });
          const first = waitingAgents(terminals())[0];
          return first ? goTo(first.address) : run("mod.open", { name: "orquestracao" });
        })
        .child(svg("mods/orquestracao/icons/dux.svg").size(18).flex_none().text_color(t.foreground))   // the Dux Herdr mark, white on the dark theme
        .children(text ? ["Dux Herdr"] : [])
        .children(n ? [h_flex().px(6).h(16).rounded(8).items_center().bg(c.blocked).text_size(10.5).text_color(t.background).child(`${n} esperando`)] : []));
  }

  // The "Esperando você" strip of a layout block (props.view "waiting"), scrolling when long.
  waitingView(t) {
    const p = prefs(), all = terminals();
    const section = this.waitingSection(t, p, all);
    return v_flex().size_full().bg(t.chrome)
      .child(div().id("waiting").flex_1().min_h(0).overflow_y_scrollbar()
        .child(section ?? h_flex().px(12).py(10).gap(8).items_center()
          .child(div().w(7).h(7).rounded(4).bg(stateColors(t, p).done))
          .child(div().text_size(12.5 * p.text).text_color(t.muted).child("Ninguém esperando você agora."))));
  }

  render(cx) {
    const t = theme();
    if (this.role === "prefs") return this.prefsView(t);
    if (this.role === "newcto") return this.newCtoView(t);
    if (this.role === "models") return modelsView(this, t);
    if (this.role === "toggle") return this.toggleView(t);
    if (this.doc) return this.docView(t);
    // Layout blocks can ask for one part: props.view "waiting" (only "Esperando você") or "tree"
    // (everything but it). Without view, the whole panel.
    const view = props()?.view;
    if (view === "waiting") return this.waitingView(t);
    if (view === "usage") return this.usageView(t);
    const p = prefs();
    const all = terminals();
    const runs = this.visibleRuns(p, all);
    const empty = this.loaded && !runs.length && !(p.groupByCto && all.some((x) => x.state === "live" && isCto(x)));
    this.nav = [];
    return v_flex().id("panel").size_full().bg(t.chrome).track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      // Text buttons don't fit beside the title in a narrow panel: they go on a row of their own, wrapping.
      .child((p.buttons === "text" ? v_flex().gap(4) : h_flex().items_center().justify_between()).px(12).pt(10).pb(6)
        .child(this.summary(t, p, all))
        .child(h_flex().gap(1).items_center().flex_wrap().when(p.buttons === "text", (el) => el.ml(-6))
          .child(this.iconButton(t, p, "newcto", "user-plus", "Novo líder", () => openNewCto(), "Novo líder (CTO, CMO ou outra frente)"))
          .child(this.iconButton(t, p, "canvas", "workflow", "Abrir o canvas", () => openCanvas(run, p), "Canvas"))
          .child(this.iconButton(t, p, "split", "columns-2", "Canvas ao lado (dividir a tela)", () => splitCanvas(run, p), "Dividir"))
          .child(this.iconButton(t, p, "reload", "refresh", "Atualizar", (_e, cx) => { this.refresh(cx); this.readUsage(cx); }, "Atualizar"))
          .child(this.iconButton(t, p, "prefs", "sliders", "Exibir: preferências e telas", () => openPrefs(), "Exibir"))
          // Collapse only where the tab bar has the button that brings the panel back.
          .children(findNode(layout(), "orquestracao-toggle") ? [this.iconButton(t, p, "collapse", "panel-right-close", "Recolher o painel", () => run("layout.hide", { id: PANEL }), "Recolher")] : [])))
      .children([this.updateStrip(t, p)].filter(Boolean))
      // Economy: how many of today's delegated tasks went to each size (the size picks Claude's model).
      .children(((s) => s ? [div().id("size-summary").px(12).pb(4).text_size(11.5 * p.text).text_color(t.muted)
        .tooltip("Tarefas que os líderes delegaram hoje, pelo tamanho: leve vai para o Haiku, médio para o Sonnet, pesado para o modelo padrão.")
        .accessibility_label(s).child(s)] : [])(sizeSummary(this.runs)))
      .child(div().id("list").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().max_w(760)
          .children([view !== "tree" && p.showWaiting && this.waitingSection(t, p, all), !p.groupByCto && p.showCtos && this.ctoSection(t, p, all)].filter(Boolean))
          .when(!!this.error, (el) => el.child(div().px(12).py(6).text_size(12.5 * p.text).text_color(stateColors(t, p).blocked).child(`Não deu para ler as tarefas (${this.error}). Clique em Atualizar.`)))
          .when(!!this.moveError, (el) => el.child(div().px(12).py(6).text_size(12.5 * p.text).text_color(stateColors(t, p).blocked).child(this.moveError)))
          .when(!this.loaded, (el) => el.child(div().px(12).py(6).text_size(12.5 * p.text).text_color(t.muted).child("Lendo as tarefas…")))
          .when(empty, (el) => el.child(div().px(12).py(6).text_size(12.5 * p.text).text_color(t.muted)
            .child(p.activeOnly && this.runs.length ? "Nenhuma tarefa ativa agora. Desligue “Só tarefas ativas” em Exibir para ver as outras."
              : "Nenhuma tarefa ainda. Comece com: hc run cto \"tarefa\" na pasta do projeto.")))
          .children(p.groupByCto
            ? this.ctoGroups(all, runs).map((g) => this.ctoGroup(t, p, all, g, runs[0]))
            : this.splitDone(all, runs)[0].map((r, i) => this.runCard(t, p, r, all, i)))
          .children(p.groupByCto ? [] : [this.doneSection(t, p, "all", this.splitDone(all, runs)[1], all, false)].filter(Boolean))
          .children([this.leftoverSection(t, p, terminals()), this.archivedSection(t, p), p.showUsage && !findNode(layout(), USAGE) && this.usageSection(t, p)].filter(Boolean))));
  }
}
