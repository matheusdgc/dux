// Canvas da orquestração: um run do time como diagrama de fluxo. O CTO à esquerda, os papéis por
// fase em colunas, ligados por curvas tracejadas. Cada card tem uma faixa com a cor do estado, o
// modelo, a tela ao vivo (ou o começo do relatório) e uma nota com as últimas decisões do CTO.
// Só o que está acontecendo se mexe: a curva que chega num papel trabalhando pulsa, o card que
// espera a pessoa pulsa a borda. Tudo segue as preferências de "Exibir" (prefs.js, as mesmas do painel).
// Arraste para mover, Ctrl+roda para zoom. Clicar num card vivo vai ao terminal; num card
// terminado, abre o relatório na gaveta da direita. Dados: herdr-runs (disco) e hc read (telas).
import { View, div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { exec, hc, home, spaces, terminals, panes, focused, run, theme, settings, readTextFile, checking, openOverlay, closeOverlay, props, window as win } from "herdr";
import { modelOf, modelTag } from "./model.js";
import { prefs, stateColors, splitArgs, splitCanvas, orderRuns } from "./prefs.js";
import { screenLines, phases, roleLabel, reworkLine, reviewNote, ctoWorking, ctoKey, phaseRank, runOrder, leaderKind, isCto, roleTarget, failWord, fixRequest, readStatus, forHow, nowDoing, readQuestions, proseAsk } from "./team.js";

const ASKED = new Set();   // runs whose failed review was already sent to the CTO (askFix)

const CHROME = "mods/workspace-chrome";
const GAP = 120, ROW_GAP = 90, VGAP = 44, NOTE_W = 260, NOTE_H = 170, DOT = 22, TOOL = 52, HEAD = 46, BAR = TOOL + HEAD;   // BAR: the toolbar plus the run headline
const ZOOM_MAX = 1.25;   // the fit stays readable: below prefs().zoomMin the canvas scrolls instead
const STATE = { blocked: "esperando você", working: "trabalhando", done: "entregou", idle: "parado", old: "rodada anterior", none: "sem relatório", gone: "sem CTO aberto", ctoIdle: "parado: veja a resposta", asked: "fez uma pergunta" };

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return "agora";
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
}

const word = (s) => (s === "error" ? "blocked" : s);
const good = (v) => /^(APROVADO|SEM BLOQUEIO)/i.test(v ?? "");
const bad = (v) => !good(v) && /REPROVAD|BLOQUEI|FALHOU|N[ÃA]O APROVADO|NEGAD/i.test(v ?? "");   // same rule as the panel

// The run's live terminals: roles by name (<run>-<role>-<agent>), the CTO by its herdr.run label
// (herdr-role sets it), else the address saved in cto.json, else the parent of a live role.
// Someone of the run works or waits for the person.
const busyRun = (all, r) => Object.values(liveOf(all, r).roles).some((y) => y.status === "working" || y.status === "blocked");

function liveOf(all, r) {
  const names = r.roles.map((x) => x.role).filter((n) => /^[a-z][a-z0-9]{1,10}$/.test(n));
  const re = names.length && new RegExp(`^${r.run.replace(/[^a-z0-9-]/g, "")}-(${names.join("|")})-([a-z][a-z0-9]*)$`);
  const roles = {};
  for (const t of all) {
    const m = re && t.state === "live" && re.exec(t.name ?? "");
    if (m) roles[m[1]] = { address: t.address, agent: m[2], status: word(t.status), parent: t.parent };
  }
  const ctos = all.filter((t) => t.state === "live" && isCto(t));
  const cto = ctos.find((t) => t.labels?.["herdr.run"] === r.run)
    ?? ctos.find((t) => t.address === r.cto?.address && (!r.cto?.name || t.name === r.cto.name))
    ?? ctos.find((t) => Object.values(roles).some((x) => x.parent === t.address));
  return { roles, cto: cto ? { address: cto.address, name: cto.name, status: word(cto.status) } : null };
}

// Same rule as the panel: Claude Code asks some things (trust this folder, MCP servers) before its
// first turn, while the terminal has no status; 20 s after it opened, that agent waits for the person.
const STUCK = new Set();
const unstarted = (t) => t.state === "live" && !t.status && !t.turn && !!t.template;
async function pollStuck() {
  for (const t of terminals().filter(unstarted)) {
    if (STUCK.has(t.address)) continue;
    try {
      const d = JSON.parse((await hc(["get", "--json", t.address])).stdout || "{}");
      if (d.created_ms && Date.now() - d.created_ms > 20000) STUCK.add(t.address);
    } catch { /* gone between listing and reading */ }
  }
  for (const a of [...STUCK]) if (!terminals().some((t) => t.address === a && unstarted(t))) STUCK.delete(a);
}
const isBlocked = (t) => t.status === "blocked" || t.status === "error" || STUCK.has(t.address);

function roleState(info, live) {
  if (live) return isBlocked(live) ? "blocked" : live.status === "working" ? "working" : info?.fresh ? "done" : "idle";
  if (!info) return null;
  return info.report && info.fresh ? "done" : info.report ? "old" : "none";
}

// The run's state in a few words, like the panel's card: [key, label].
function runHead(r, states) {
  const s = Object.values(states).filter(Boolean);
  const verdicts = r.roles.filter((x) => x.verdict && !x.verdict_old).map((x) => x.verdict);   // the previous round's no longer count
  return s.includes("blocked") ? ["blocked", "precisa de você"]
    : s.includes("working") ? ["working", "em andamento"]
    : verdicts.some(bad) ? (ctoWorking(r, terminals()) ? ["working", "CTO corrigindo"] : ["blocked", "reprovado na revisão", "review"])
    : verdicts.length ? ["done", "aprovado"]
    : s.length && s.every((x) => x === "done") ? ["done", "entregue"]
    : ["idle", "parado"];
}

// Where the run is, as in the panel: "Etapa 2 de 3: Construção (Front) · depois: Revisão".
function progressLine(r, cols, states) {
  const real = cols.filter((c) => !c.ghost);
  const busy = (c) => c.roles.filter((k) => states[k] === "working" || states[k] === "blocked");
  const now = real.find((c) => busy(c).length) ?? real.find((c) => c.roles.some((k) => states[k] !== "done"));
  const plan = r.etapas?.length ? r.etapas : real.map((c) => c.phase);
  if (!now) {
    const note = reviewNote(r, ctoWorking(r, terminals()));   // a failed review, not "all delivered"
    if (note) return note;
    const last = real.at(-1)?.phase, next = plan[plan.indexOf(last) + 1];
    return next ? `${last} entregue · depois: ${next}` : "Todas as etapas entregues";
  }
  const i = plan.indexOf(now.phase);
  const who = busy(now).map((k) => roleLabel(r.roles.find((x) => x.role === k) ?? { role: k })).join(", ");
  const at = r.etapas?.length && i >= 0 ? `Etapa ${i + 1} de ${plan.length}: ${now.phase}` : now.phase;
  return (who ? (r.etapas?.length && i >= 0 ? at : `Agora: ${at}`) : `Parou em ${at}`)
    + (who ? ` (${who})` : "") + (i >= 0 && plan[i + 1] ? ` · depois: ${plan[i + 1]}` : "");
}

// The most urgent state among live terminals: "blocked", "working" or null.
function urgency(lives) {
  const sts = lives.flatMap((l) => [l.cto?.status, ...Object.values(l.roles).map((x) => x.status)]);
  const stuck = lives.some((l) => [l.cto, ...Object.values(l.roles)].some((x) => x && STUCK.has(x.address)));
  return sts.includes("blocked") || stuck ? "blocked" : sts.includes("working") ? "working" : null;
}

// Card size in world units from the preferences: compact keeps title, state and model only.
function cardSize(p) {
  const k = p.text;
  const W = 300 * p.card;
  if (p.density === "compact") return { W, H: 90 * k };
  const preview = p.screen ? p.lines * 15 * k + 14 : 0;
  return { W, H: 70 * k + preview + (p.verdict ? 28 * k : 6) };
}

// A run tab's width in the toolbar: its title (12 px text, at most `max`) plus padding, border and gap.
// shortcut: 6.4 px per letter is an average; a title of wide letters may be cut by a few pixels.
export function chipWidth(title, max = 240) {
  return Math.min(max, Math.ceil((title ?? "").length * 6.4)) + 22;
}

// Which run tabs fit in `avail` px, in order; the rest go to the "+N" button (`more` px). The selected one
// always shows, taking the place of the last that fits; with no room at all, one tab still shows.
export function visibleChips(widths, avail, sel = -1, more = 44) {
  const sum = (l) => l.reduce((a, i) => a + widths[i], 0);
  const all = widths.map((_w, i) => i);
  if (sum(all) <= avail) return all;
  const shown = [];
  for (const i of all) { if (sum(shown) + widths[i] > avail - more) break; shown.push(i); }
  if (sel >= 0 && !shown.includes(sel)) {
    while (shown.length && sum(shown) + widths[sel] > avail - more) shown.pop();
    shown.push(sel);
  }
  return shown.length ? shown : all.length ? [Math.max(sel, 0)] : [];
}

export default class OrquestracaoCanvas extends View {
  init(_props, cx) {
    this.runs = [];
    this.sel = null;
    this.screens = {};        // address -> last lines
    this.zoom = 1;
    this.pan = { x: 40, y: BAR + 40 };
    this.placed = null;       // run whose zoom and position were set (fit or restored)
    this.doc = null;
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(5000, (cx) => { if (win()?.visible !== false) this.refresh(cx); });
    cx.timer.every(2500, (cx) => { if (win()?.visible !== false) this.readScreens(cx); });
    cx.timer.every(3000, (cx) => { if (win()?.visible !== false) this.pollStatus(cx); });
    cx.timer.every(3000, (cx) => cx.spawn(async (cx) => { const n = STUCK.size; await pollStuck(); if (STUCK.size !== n) cx.notify(); }));
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const folders = new Set(spaces().map((s) => s.folder).filter(Boolean));
        for (const t of terminals()) if (t.state === "live" && t.cwd) folders.add(t.cwd);
        const r = await exec("python", [`${home()}/.local/bin/herdr-runs`, ...folders], { timeout: 20000 });
        // No output is an error to show, not "no runs": herdr-runs always prints a list.
        if (!r.stdout) throw new Error((r.stderr || `herdr-runs sem saída (código ${r.code ?? r.exit_code})`).trim().split("\n").pop());
        this.runs = JSON.parse(r.stdout);
        this.error = null;
      } catch (e) { this.error = String(e?.message ?? e); }
      this.busy = false;
      cx.notify();
    });
  }

  // One flow per task: runs in the same folder whose names start alike (herdr-runs "grupo") show as
  // the newest, with the other runs in an "Outros runs desta tarefa" card on its left.
  visibleRuns() {
    const p = prefs(), all = terminals();
    const groups = new Map();
    const busy = (x) => busyRun(all, x);
    for (const r of this.runs.filter((r) => !r.archived)) {
      // Same task: same project (its folder or a worktree of it) and the same herdr-runs "grupo".
      const key = `${(r.project ?? r.folder).toLowerCase().replaceAll("\\", "/")}|${r.grupo ?? r.run}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const cards = [...groups.values()].map((list) => {
      // The main card: the run where someone works or waits for the person, else the newest.
      list.sort((a, b) => (busy(b) ? 1 : 0) - (busy(a) ? 1 : 0) || b.mtime - a.mtime);
      const base = list.find((x) => x.run === x.grupo) ?? list[0];
      return { ...list[0], earlier: list.slice(1), titulo: base.objetivo ?? list[0].objetivo ?? list[0].run };
    });
    const active = (r) => [r, ...r.earlier].some((x) => Object.values(liveOf(all, x).roles).some((y) => y.status === "working" || y.status === "blocked"));
    const runs = orderRuns(cards, active, p);
    return p.activeOnly ? runs.filter(active) : runs;
  }

  // The state of a run on its own, for the "Antes" card.
  headOf(x) {
    const live = liveOf(terminals(), x);
    return runHead(x, Object.fromEntries(x.roles.map((y) => [y.role, roleState(y, live.roles[y.role])])));
  }

  // Cards the person dragged, per run: { key: { dx, dy } } in world units, kept in localStorage.
  offsets(r) {
    if (this.dragOffsets?.dir === r.dir) return this.dragOffsets.map;
    try { return JSON.parse(localStorage.getItem(`cards:${r.dir}`) ?? "{}") ?? {}; } catch { return {}; }
  }

  saveOffsets(r, map) {
    try {
      if (Object.keys(map).length) localStorage.setItem(`cards:${r.dir}`, JSON.stringify(map));
      else localStorage.removeItem(`cards:${r.dir}`);
    } catch { /* storage off */ }
  }

  // Press on a card or the note: a drag moves it, a press without movement stays a click.
  grab(r, key) {
    return (e, cx) => {
      cx.stop_propagation();
      const k = settings().zoom || 1;
      const map = { ...this.offsets(r) };
      this.dragged = false;
      this.drag = { r, key, x: e.position.x / k, y: e.position.y / k, base: map[key] ?? { dx: 0, dy: 0 }, moved: false };
      this.dragOffsets = { dir: r.dir, map };
    };
  }

  // The runs grouped by their CTO, in run order: [{ key, runs, live }].
  groups() {
    const all = terminals(), by = new Map();
    for (const r of this.visibleRuns()) {
      const key = ctoKey(r, all);
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(r);
    }
    return [...by.entries()].map(([key, runs]) => ({ key, runs, live: runs.map((r) => liveOf(all, r)) }));
  }

  // The CTO of the tab in front: a CTO terminal there, or the CTO of a role terminal there.
  focusedCto(all, runs) {
    const f = focused();
    if (!f?.tab) return null;
    const ids = new Set(panes().filter((x) => x.tab === f.tab && x.terminal).map((x) => x.terminal));
    const here = all.filter((x) => x.state === "live" && (ids.has(x.address) || ids.has(x.id)));
    // After Herdr restarts, a CTO's terminal comes back as a plain shell: it is still known by its name.
    const names = new Set(runs.map((r) => ctoKey(r, all)));
    const cto = here.find((x) => isCto(x) || names.has(x.name));
    if (cto) return names.has(cto.name) ? cto.name : null;
    const addr = new Set(here.map((x) => x.address));
    const r = runs.find((r) => Object.values(liveOf(all, r).roles).some((x) => addr.has(x.address)));
    if (r) return ctoKey(r, all);
    // No CTO or role in the tab: the CTO of the shown space's project.
    const norm = (p) => (p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const folder = norm(spaces().find((s) => s.id === f.space)?.folder);
    const mine = folder && runs.find((x) => norm(x.project ?? x.folder) === folder);
    return mine ? ctoKey(mine, all) : null;
  }

  // The CTO shown: the one picked in the menu, else (canvasFollow) the tab in front's, else none.
  wantedCto(all, runs) {
    return this.selCto ?? (prefs().canvasFollow ? this.focusedCto(all, runs) : null);
  }

  // A run picked by hand, with the runs at work at that moment: the pick holds until another one starts working.
  choose(dir) {
    const all = terminals();
    this.sel = dir;
    this.selBusy = new Set(this.visibleRuns().filter((r) => busyRun(all, r)).map((r) => r.dir));
  }

  current() {
    const runs = this.visibleRuns();
    if (!runs.length) return null;
    const all = terminals(), want = this.wantedCto(all, runs);
    const scope = want ? runs.filter((r) => ctoKey(r, all) === want) : runs;
    if (this.sel && scope.some((r) => busyRun(all, r) && !this.selBusy?.has(r.dir))) { this.sel = null; this.selBusy = null; }
    const pick = runs.find((r) => r.dir === this.sel);
    if (pick && (!want || ctoKey(pick, all) === want)) return pick;
    // An older run of a task, opened from its "Antes" card: shown alone, with a way back.
    for (const g of runs) {
      const e = g.earlier.find((x) => x.dir === this.sel);
      if (e && (!want || ctoKey(g, all) === want)) return { ...e, earlier: [], titulo: e.objetivo ?? e.run, later: g };
    }
    // Default: in the wanted CTO (if any), a run with someone working or waiting, else the newest.
    const mine = want ? runs.filter((r) => ctoKey(r, all) === want) : [];
    const pool = mine.length ? mine : runs;
    return pool.find((r) => Object.values(liveOf(all, r).roles).some((x) => x.status === "working" || x.status === "blocked")) ?? pool[0];
  }

  // Since when the run's CTO and roles at work (or waiting) are in that state, and what they say they do.
  pollStatus(cx) {
    const r = this.current();
    if (!r) return;
    const live = liveOf(terminals(), r);
    const list = [...Object.values(live.roles), live.cto].filter((x) => x && (x.status === "working" || isBlocked(x)));
    cx.spawn(async (cx) => { if (await readStatus(list)) cx.notify(); });
    const stopped = live.cto && (live.cto.status === "done" || live.cto.status === "idle") ? [live.cto] : [];
    cx.spawn(async (cx) => { if (await readQuestions(stopped)) cx.notify(); });
  }

  readScreens(cx) {
    const r = this.current(), p = prefs();
    if (!r || this.reading || !p.screen || p.density === "compact") return;
    const live = liveOf(terminals(), r);
    const addrs = [...Object.values(live.roles).map((x) => x.address), live.cto?.address].filter(Boolean);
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

  // World layout: CTO in column 0, each phase with roles in the next column, centred vertically.
  layout(r, W, H) {
    const hidden = prefs().hideRoles;
    const byRole = Object.fromEntries(r.roles.filter((x) => !hidden.includes(x.role)).map((x) => [x.role, x]));
    const order = runOrder(r);
    const cols = phases(r.roles, hidden, order).map(([phase, roles]) => ({ phase, roles: roles.map((x) => x.role) }));
    // Phases the CTO planned (objetivo.md "Etapas:") that no role started yet: one dashed card each.
    const rank = phaseRank(order);
    for (const ph of r.etapas ?? []) if (!cols.some((c) => c.phase === ph)) cols.push({ phase: ph, roles: [`ghost:${ph}`], ghost: true });
    cols.sort((a, b) => rank(a.phase) - rank(b.phase));
    const tallest = Math.max(1, ...cols.map((c) => c.roles.length));
    const colH = (n) => n * H + (n - 1) * VGAP;
    const maxH = colH(tallest);
    const pos = { cto: { x: 0, y: (maxH - H) / 2 } };
    cols.forEach((c, i) => {
      const top = (maxH - colH(c.roles.length)) / 2;
      c.x = (i + 1) * (W + GAP);
      c.roles.forEach((k, j) => { pos[k] = { x: c.x, y: top + j * (H + VGAP) }; });
    });
    pos.note = { x: (W - NOTE_W) / 2, y: pos.cto.y + H + 48 };
    const moved = this.offsets(r);
    for (const [key, o] of Object.entries(moved)) if (pos[key]) pos[key] = { x: pos[key].x + o.dx, y: pos[key].y + o.dy };
    const edges = [];
    let prev = ["cto"];
    for (const c of cols) {
      for (const a of prev) for (const b of c.roles) edges.push([a, b]);
      prev = c.roles;
    }
    if (this.size && this.size.height - BAR > this.size.width * 1.15) {   // taller than wide: rows, top to bottom
      const HG = 40, VG = 70;
      const rowW = (n) => n * W + (n - 1) * HG;
      const maxW = rowW(Math.max(1, ...cols.map((c) => c.roles.length)));
      const vpos = { cto: { x: (maxW - W) / 2, y: 0 } };
      cols.forEach((c, i) => {
        const left = (maxW - rowW(c.roles.length)) / 2;
        c.roles.forEach((k, j) => { vpos[k] = { x: left + j * (W + HG), y: (i + 1) * (H + VG) }; });
      });
      vpos.note = { x: vpos.cto.x + W + HG, y: 0 };
      for (const [key, o] of Object.entries(moved)) if (vpos[key]) vpos[key] = { x: vpos[key].x + o.dx, y: vpos[key].y + o.dy };
      return this.withEarlier(r, { cols, pos: vpos, edges, byRole, vertical: true,
        width: Math.max(maxW, vpos.note.x + NOTE_W), height: Math.max((cols.length + 1) * (H + VG) - VG, NOTE_H) }, W, H, moved);
    }
    const hasNote = prefs().note && r.decisions_tail?.length;
    const rows = this.rowsFor(cols.length + 1 + (r.earlier?.length ? 1 : 0), W, maxH, hasNote);
    if (rows > 1) return this.wrapped(r, cols, rows, { W, H, maxH, colH, hasNote, edges, byRole, moved });
    const width = (cols.length + 1) * (W + GAP) - GAP;
    const height = hasNote ? Math.max(maxH, pos.note.y + NOTE_H) : maxH;
    return this.withEarlier(r, { cols, pos, edges, width, height, byRole }, W, H, moved);
  }

  // How many rows the flow reads best in: the count that lets the fit zoom be largest. One row
  // when it already fits; more when it is too wide for the stage and there is room below.
  rowsFor(n, W, maxH, hasNote) {
    const s = this.size;
    if (!s || n < 3) return 1;
    const sw = s.width - 64, sh = s.height - BAR - 64, note = hasNote ? 48 + NOTE_H : 0;
    const zoomOf = (rows) => {
      const per = Math.ceil(n / rows);
      return Math.min(ZOOM_MAX, sw / (per * (W + GAP) - GAP), sh / (rows * maxH + (rows - 1) * ROW_GAP + note));
    };
    let best = 1;
    for (let rows = 2; rows <= Math.ceil(n / 2); rows++) if (zoomOf(rows) > zoomOf(best) * 1.05) best = rows;
    return best;
  }

  // The flow in rows, read left to right like text: [Antes,] CTO, then each phase; a row's last
  // card links down to the next row's first. The decisions note goes under the last row.
  wrapped(r, cols, rows, { W, H, maxH, colH, hasNote, edges, byRole, moved }) {
    const units = [...(r.earlier?.length ? ["earlier"] : []), "cto", ...cols];
    const per = Math.ceil(units.length / rows), pos = {};
    units.forEach((u, i) => {
      const x = (i % per) * (W + GAP), top = Math.floor(i / per) * (maxH + ROW_GAP);
      if (typeof u === "string") pos[u] = { x, y: top + (maxH - H) / 2 };
      else {
        u.x = x;
        u.roles.forEach((k, j) => { pos[k] = { x, y: top + (maxH - colH(u.roles.length)) / 2 + j * (H + VGAP) }; });
      }
    });
    const used = Math.ceil(units.length / per), bottom = used * maxH + (used - 1) * ROW_GAP;
    pos.note = { x: 0, y: bottom + 48 };
    for (const [key, o] of Object.entries(moved)) if (pos[key]) pos[key] = { x: pos[key].x + o.dx, y: pos[key].y + o.dy };
    if (pos.earlier) edges.unshift(["earlier", "cto"]);
    // A row break between two phases draws one link (last card above to first card below), not every pair.
    const colOf = (k) => cols.find((c) => c.roles.includes(k)) ?? k;
    const row = (k) => Math.floor(units.indexOf(colOf(k)) / per);
    const breaks = new Set(), kept = edges.filter(([a, b]) => {
      if (row(a) === row(b)) return true;
      const A = colOf(a), B = colOf(b);
      if (breaks.has(A) || a !== (A.roles?.at(-1) ?? a) || b !== (B.roles?.[0] ?? b)) return false;
      breaks.add(A);
      return true;
    });
    return { cols, pos, edges: kept, byRole, wrapped: true,
      width: per * (W + GAP) - GAP, height: hasNote ? pos.note.y + NOTE_H : bottom };
  }

  // The older runs of the task: one card before the CTO (left, or above in the vertical layout).
  withEarlier(r, geo, W, H, moved) {
    if (!r.earlier?.length) return geo;
    const dx = geo.vertical ? 0 : W + GAP, dy = geo.vertical ? H + 70 : 0;
    for (const key of Object.keys(geo.pos)) geo.pos[key] = { x: geo.pos[key].x + dx, y: geo.pos[key].y + dy };
    geo.pos.earlier = geo.vertical ? { x: geo.pos.cto.x, y: 0 } : { x: 0, y: geo.pos.cto.y };
    if (moved.earlier) geo.pos.earlier = { x: geo.pos.earlier.x + moved.earlier.dx, y: geo.pos.earlier.y + moved.earlier.dy };
    geo.edges.unshift(["earlier", "cto"]);
    geo.width += dx;
    geo.height += dy;
    return geo;
  }

  saved(r) {
    try { return JSON.parse(localStorage.getItem(`view:${r.dir}`) ?? "null"); } catch { return null; }
  }

  remember(r) {
    if (prefs().fit !== "keep" || !r) return;
    try { localStorage.setItem(`view:${r.dir}`, JSON.stringify({ zoom: this.zoom, pan: this.pan })); } catch { /* storage off */ }
  }

  // Fill the stage: a zoom between 75% and 125%; content wider than that scrolls from the left.
  fit(geo) {
    const s = this.size;
    if (!s) return;
    const sw = s.width, sh = s.height - BAR;
    const z = Math.max(prefs().zoomMin, Math.min(ZOOM_MAX, Math.min((sw - 64) / geo.width, (sh - 64) / geo.height)));
    const w = geo.width * z, h = geo.height * z;
    this.zoom = z;
    this.pan = { x: w + 64 <= sw ? (sw - w) / 2 : 32, y: BAR + (h + 64 <= sh ? (sh - h) / 2 : 32) };
  }

  overflows(geo) {
    const z = this.zoom, s = this.size;
    return this.pan.x < 0 || this.pan.y < BAR || this.pan.x + geo.width * z > s.width + 1 || this.pan.y + geo.height * z > s.height + 1;
  }

  // Everything on screen, even below the readable zoom (zoom in again with the + button).
  showAll(geo) {
    const s = this.size, sw = s.width, sh = s.height - BAR;
    const z = Math.min(ZOOM_MAX, (sw - 48) / geo.width, (sh - 48) / geo.height);
    this.zoom = z;
    this.pan = { x: (sw - geo.width * z) / 2, y: BAR + (sh - geo.height * z) / 2 };
  }

  // At least 80 px of the flow stays on the stage, however far it is dragged or scrolled.
  clamp(geo) {
    const s = this.size;
    if (!s) return;
    const w = geo.width * this.zoom, h = geo.height * this.zoom, m = 80;
    this.pan = { x: Math.min(s.width - m, Math.max(m - w, this.pan.x)), y: Math.min(s.height - m, Math.max(BAR + m - h, this.pan.y)) };
  }

  place(r, geo) {
    const keep = prefs().fit === "keep" && this.saved(r);
    if (keep && typeof keep.zoom === "number") { this.zoom = keep.zoom; this.pan = keep.pan; this.clamp(geo); }
    else this.fit(geo);
    this.placed = `${r.dir}|${geo.width}x${geo.height}`;
  }

  edges(t, p, geo, states, W, H) {
    const z = this.zoom, c = stateColors(t, p);
    const quiet = [], active = [];
    for (const [a, b] of geo.edges) {
      const A = geo.pos[a], B = geo.pos[b];
      const v = geo.vertical || B.x <= A.x;
      const x1 = v ? A.x + W / 2 : A.x + W, y1 = v ? A.y + H : A.y + H / 2, x2 = v ? B.x + W / 2 : B.x - 6, y2 = v ? B.y - 6 : B.y + H / 2;
      const st = states[b];
      const color = st === "blocked" ? c.blocked : st === "working" ? c.working : t.input ?? t.border;
      const bend = v ? [x1, y1 + (geo.vertical ? 35 : ROW_GAP), x2, y2 - (geo.vertical ? 35 : ROW_GAP)] : [x1 + GAP / 2, y1, x2 - GAP / 2, y2];
      const line = PathBuilder.stroke(st === "working" || st === "blocked" ? 2 : 1.5).dash_array(st === "done" ? [6, 6] : [3, 7])
        .move_to(x1 * z, y1 * z).cubic_bezier_to(x2 * z, y2 * z, bend[0] * z, bend[1] * z, bend[2] * z, bend[3] * z).build();
      const tip = v ? [[x2 - 5, y2 - 9], [x2, y2 + 1], [x2 + 5, y2 - 9]] : [[x2 - 9, y2 - 5], [x2 + 1, y2], [x2 - 9, y2 + 5]];
      const head = PathBuilder.fill().add_polygon(tip.map(([x, y]) => [x * z, y * z]), true).build();
      (st === "working" ? active : quiet).push({ p: line, color }, { p: head, color });
    }
    const w = geo.width * z + 40, h = geo.height * z + 40;
    const layer = (list) => list.map(({ p: path, color }) => window.paint_path(path, color).absolute().left(0).top(0).w(w).h(h));
    return div().absolute().left(this.pan.x).top(this.pan.y).w(1).h(1)
      .children(layer(quiet))
      .children(active.length ? [div().absolute().left(0).top(0).w(w).h(h).children(layer(active))
        .when(p.anim, (el) => el.loop("opacity", { from: 0.45, to: 1, period: 1400 }))] : []);
  }

  grid(t) {
    const { width, height } = this.size;
    const key = `${width}x${height}|${t.border}`;
    if (this.gridCache?.key !== key) {
      let path = PathBuilder.stroke(1.5).dash_array([1.5, DOT - 1.5]);
      for (let y = 1; y < height; y += DOT) path = path.move_to(0, y).line_to(width, y);
      this.gridCache = { key, p: path.build() };
    }
    return window.paint_path(this.gridCache.p, t.border).absolute().left(0).top(0).size_full();
  }

  dot(t, p, key, z) {
    const c = stateColors(t, p), k = p.text;
    if (key === "working") {
      const s = svg(`${CHROME}/spinner.svg`).size(12 * z * k).flex_none().text_color(c.working);
      return p.anim ? s.spin(900) : s;
    }
    const color = { blocked: c.blocked, done: c.done }[key] ?? t.dim;
    return div().w(8 * z * k).h(8 * z * k).rounded(8 * z).flex_none().bg(color)
      .when(key === "blocked" && p.anim, (el) => el.loop("opacity", { from: 0.35, to: 1, period: 1200 }));
  }

  card(t, p, size, { id, key, run: r, x, y, title, sub, state, agent, guess, model, lines, footer, footerGood, onClick, onDoc, tip, accent, failed, note }) {
    const z = this.zoom, k = p.text, mono = settings().font_family, c = stateColors(t, p);
    const { W, H } = size;
    const tint = state === "blocked" ? c.blocked : state === "working" ? c.working : state === "done" ? c.done : t.dim;
    const compact = p.density === "compact";
    const body = !compact && p.screen
      ? [v_flex().flex_1().min_h(0).px(12 * z).py(6 * z).overflow_hidden().font_family(mono)
        .children((lines?.length ? lines.slice(-p.lines) : ["—"]).map((l) => div().truncate().text_size(11 * z * k).line_height(`${15 * z * k}px`).text_color(t.muted).child(l)))]
      : [div().flex_1()];
    const foot = !compact && p.verdict && footer
      ? [div().px(12 * z).py(5 * z).border_t(1).border_color(t.border).truncate().text_size(11.5 * z * k).text_color(footerGood === "bad" ? c.blocked : footerGood ? c.done : t.muted).child(footer)]
      : [];
    return div().id(id).absolute().left(this.pan.x + x * z).top(this.pan.y + y * z).w(W * z).h(H * z)
      .child(v_flex().id(`${id}-in`).size_full().rounded(10 * z).border(1)
        .border_color(state === "working" ? c.working : accent ? t.input ?? t.border : t.border).bg(t.background)
        .overflow_hidden().cursor_pointer().hover((s) => s.border_color(t.foreground))
        .when(Boolean(tip), (el) => el.tooltip(tip))
        .on_mouse_down("left", this.grab(r, key))
        .on_click((_e, cx) => { if (this.dragged) { this.dragged = false; return; } onClick?.(cx); })
        .child(div().h(3 * z).w_full().flex_none().bg(tint))
        .child(h_flex().px(12 * z).py(8 * z).gap(8 * z).items_center().bg(t.surface).border_b(1).border_color(t.border)
          .child(this.dot(t, p, state, z))
          .child(div().flex_1().min_w(0).truncate().text_size(15 * z * k).font_semibold().text_color(t.foreground).child(title))
          .children([p.model && agent && modelTag(t, agent, model, z * k, guess)].filter(Boolean))
          // The report, when the card itself goes to an agent: its own button, which neither drags nor clicks the card.
          .children(onDoc ? [div().id(`${id}-doc`).p(3 * z).rounded(5 * z).flex_none().cursor_pointer().hover((s) => s.bg(t.hover))
            .tooltip("Abrir o relatório").accessibility_label(`Relatório: ${title}`)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); onDoc(cx); })
            .child(svg(`${CHROME}/file-text.svg`).size(13 * z * k).text_color(t.muted))] : []))
        .child(div().px(12 * z).pt(6 * z).text_size(12 * z * k).text_color(state === "blocked" || failed ? c.blocked : t.muted).truncate().child(sub))
        .children(note && (compact || !p.screen) ? [div().px(12 * z).pt(2 * z).text_size(11 * z * k).text_color(t.muted).truncate().child(note)] : [])
        .children(body)
        .children(foot))
      // The waiting card's border pulses: a ring over the card, since only opacity can loop.
      .children(state === "blocked" ? [div().absolute().left(0).top(0).size_full().rounded(10 * z).border(2).border_color(c.blocked)
        .when(p.anim, (el) => el.loop("opacity", { from: 0.3, to: 1, period: 1200 }))] : []);
  }

  note(t, p, x, y, lines, path, r) {
    const z = this.zoom, k = p.text;
    // A sticky note like a whiteboard's: warm paper, dark ink, in light and dark themes alike.
    return v_flex().id("note").absolute().left(this.pan.x + x * z).top(this.pan.y + y * z).w(NOTE_W * z).h(NOTE_H * z)
      .rounded(4 * z).bg("#f6e7a6").p(10 * z).gap(3 * z).overflow_hidden().cursor_pointer()
      .on_mouse_down("left", this.grab(r, "note"))
      .on_click((_e, cx) => { if (this.dragged) { this.dragged = false; return; } this.open(`Decisões · ${r.run}`, path, cx); })
      .child(div().text_size(11.5 * z * k).font_semibold().text_color("#5c4a12").child("Decisões do CTO"))
      .children(lines.map((l) => div().text_size(10.5 * z * k).line_height(`${14 * z * k}px`).text_color("#4a3c10").truncate().child(l.replace(/^[-*]\s*/, "· "))));
  }

  open(title, path, cx) {
    cx.spawn(async (cx) => {
      const body = await readTextFile(path);
      this.doc = { title, body: body ?? "Não deu para ler o arquivo." };
      cx.notify();
    });
  }

  toolbar(t, r) {
    // Icon buttons (the orquestracao mod's icons), each with its name as a tooltip.
    // Exibir → Botões "Texto": the short name (the part before ":") instead of the icon.
    const text = prefs().buttons === "text";
    const btn = (id, icon, label, fn) => div().id(id).px(text ? 7 : 6).py(text ? 3 : 6).rounded(6).flex_none().cursor_pointer()
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(label).accessibility_label(label).on_click((e, cx) => { fn(e, cx); cx.notify(); })
      .child(text ? div().text_size(12).child(label.split(":")[0]) : svg(`mods/orquestracao/icons/${icon}.svg`).size(15).text_color(t.muted));
    return h_flex().h(TOOL).px(12).gap(6).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(this.runPicker(t, r))
      .child(btn("zoom-out", "zoom-out", "Diminuir o zoom", () => { this.zoomAt(1 / 1.2); this.remember(r); }))
      .child(div().w(40).text_center().text_size(11).text_color(t.muted).child(`${Math.round(this.zoom * 100)}%`))
      .child(btn("zoom-in", "zoom-in", "Aumentar o zoom", () => { this.zoomAt(1.2); this.remember(r); }))
      .children(r && Object.keys(this.offsets(r)).length ? [btn("tidy", "layout-grid", "Organizar: volta os cards ao arranjo automático", () => { this.saveOffsets(r, {}); this.placed = null; })] : [])
      .child(btn("fit", "maximize", "Ajustar à tela", () => { this.placed = null; try { if (r) localStorage.removeItem(`view:${r.dir}`); } catch { /* storage off */ } }))
      // As a window over the layout, "dividir" closes it and opens the canvas beside the focused pane.
      .children(props()?.overlay ? [btn("split", "columns-2", "Dividir: canvas ao lado do terminal", () => { const o = props().overlay; splitCanvas(run); closeOverlay(o); })] : [])
      .child(btn("prefs", "sliders", "Exibir: preferências e telas", () => openOverlay({ mod: "orquestracao", props: { role: "prefs" }, kind: "dialog", width: 440, height: 720 })));
  }

  // The state inside, in color and in words: "espera você" or the working spinner.
  mark(t, lives) {
    const u = urgency(lives), c = stateColors(t, prefs());
    if (u === "blocked") return [div().w(6).h(6).rounded(3).flex_none().bg(c.blocked), div().text_color(c.blocked).child("espera você")];
    if (u === "working") return [svg(`${CHROME}/spinner.svg`).size(11).flex_none().text_color(c.working)];
    return [];
  }

  // Two levels: a short CTO menu, then the tasks of that CTO, each by its sentence.
  runPicker(t, r) {
    const all = terminals(), c = stateColors(t, prefs());
    const groups = this.groups();
    const shown = r ? ctoKey(r.later ?? r, all) : null;
    const group = groups.find((g) => g.key === shown);
    const elsewhere = groups.filter((g) => g.key !== shown).flatMap((g) => g.live);
    const pick = (x) => (_e, cx) => { this.remember(r); this.choose(x.dir); this.placed = null; this.doc = null; cx.notify(); };
    const menuLabel = `Líder ${shown ?? ""}: trocar de líder${urgency(elsewhere) === "blocked" ? " (outro líder espera você)" : ""}`;
    return h_flex().flex_1().min_w(0).gap(6).items_center()
      .child(h_flex().id("cto-menu").px(9).py(3).gap(6).rounded(8).flex_none().items_center().cursor_pointer().text_size(12)
        .border(1).border_color(t.border).bg(t.surface).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .tooltip(menuLabel).accessibility_label(menuLabel)
        .on_click((_e, cx) => { this.ctoMenu = !this.ctoMenu; this.runsMenu = false; cx.notify(); })
        .child(div().max_w(180).truncate().child(shown ?? "Escolher líder"))
        .children(urgency(elsewhere) === "blocked" ? [div().w(6).h(6).rounded(3).flex_none().bg(c.blocked)] : [])
        .child(svg(`${CHROME}/chevron-down.svg`).size(11).flex_none().text_color(t.muted)))
      .child(h_flex().id("runs").flex_1().min_w(0).gap(4).items_center().overflow_hidden()
        .children(this.runChips(t, r, group, shown, pick)));
  }

  // The run tabs that fit, then "+N" with the others (runsMenuView). Widths are estimated (chipWidth): the
  // toolbar's own buttons take about 190 px as icons, 300 as text. Only the selected tab gets 240 px; the others 160.
  runChips(t, r, group, shown, pick) {
    const list = group?.runs ?? [], sel = list.findIndex((x) => x.dir === (r?.later ?? r)?.dir);
    const markW = (i) => ({ blocked: 86, working: 17 }[urgency([group.live[i]])] ?? 0);
    const ctoW = Math.min(180, Math.ceil((shown ?? "Escolher CTO").length * 6.4)) + 47;
    const avail = (this.size?.width ?? 900) - 24 - ctoW - (prefs().buttons === "text" ? 300 : 190);
    const widths = list.map((x, i) => chipWidth(x.titulo, i === sel ? 240 : 160) + markW(i));
    const vis = visibleChips(widths, avail, sel), hidden = list.filter((_x, i) => !vis.includes(i));
    this.hiddenRuns = { runs: hidden, live: list.map((_x, i) => i).filter((i) => !vis.includes(i)).map((i) => group.live[i]),
      left: Math.min(24 + ctoW + vis.reduce((a, i) => a + widths[i], 0), Math.max(12, (this.size?.width ?? 900) - 340)), pick };
    if (!hidden.length) this.runsMenu = false;
    return vis.map((i) => {
      const x = list[i], on = i === sel, what = `${x.titulo}. Run ${x.run} · ${x.folder.split(/[\\/]/).filter(Boolean).pop()}`;
      return h_flex().id(`chip-${x.dir}`).px(9).py(3).gap(6).rounded(12).flex_none().items_center().cursor_pointer().text_size(12)
        .border(1).border_color(on ? t.input ?? t.border : t.border).bg(on ? t.selected : t.surface)
        .text_color(on ? t.foreground : t.muted).hover((s) => s.text_color(t.foreground)).on_click(pick(x))
        .tooltip(what).accessibility_label(what)
        .child(div().max_w(on ? 240 : 160).truncate().child(x.titulo)).children(this.mark(t, [group.live[i]]));
    }).concat(hidden.length ? [h_flex().id("runs-more").px(9).py(3).gap(4).rounded(12).flex_none().items_center().cursor_pointer()
      .text_size(12).border(1).border_color(t.border).bg(t.surface).text_color(t.muted).hover((s) => s.text_color(t.foreground))
      .tooltip(`Mais ${hidden.length} tarefa${hidden.length === 1 ? "" : "s"} deste CTO`).accessibility_label(`Mais ${hidden.length} tarefas`)
      .on_click((_e, cx) => { this.runsMenu = !this.runsMenu; this.ctoMenu = false; cx.notify(); })
      .child(`+${hidden.length}`).children(this.mark(t, this.hiddenRuns.live).slice(0, 1))] : []);
  }

  // The runs that did not fit in the toolbar, as a list under "+N".
  runsMenuView(t) {
    const h = this.hiddenRuns;
    if (!h?.runs.length) return div();
    return v_flex().id("runs-list").absolute().left(h.left).top(TOOL - 4).w(320).py(4).rounded(8).border(1).border_color(t.border)
      .bg(t.popover ?? t.surface).shadow_lg()
      .children(h.runs.map((x, i) => h_flex().id(`more-${x.dir}`).mx(4).px(8).py(5).gap(8).rounded(6).items_center().cursor_pointer()
        .text_size(12.5).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click((e, cx) => { this.runsMenu = false; h.pick(x)(e, cx); })
        .child(div().flex_1().min_w(0).truncate().child(x.titulo))
        .children(this.mark(t, [h.live[i]]))));
  }

  // The CTO menu: every CTO with its number of tasks and whether someone there waits for the person.
  ctoMenuView(t, r) {
    const all = terminals(), shown = r ? ctoKey(r.later ?? r, all) : null;
    const following = !this.selCto && prefs().canvasFollow;
    return v_flex().id("cto-list").absolute().left(12).top(TOOL - 4).w(300).py(4).rounded(8).border(1).border_color(t.border)
      .bg(t.popover ?? t.surface).shadow_lg()
      .children(prefs().canvasFollow ? [h_flex().id("cto-follow").mx(4).px(8).py(5).gap(8).rounded(6).items_center().cursor_pointer()
        .text_size(12.5).text_color(t.foreground).when(following, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.remember(r); this.selCto = null; this.sel = null; this.placed = null; this.doc = null; this.ctoMenu = false; cx.notify(); })
        .child(div().flex_1().min_w(0).truncate().child("Seguir a aba em foco"))
        .child(div().flex_none().text_size(11.5).text_color(t.muted).child(following ? "ligado" : "")),
        div().mx(8).my(3).h(1).bg(t.border)] : [])
      .children(this.groups().map((g) => h_flex().id(`cto-${g.key}`).mx(4).px(8).py(5).gap(8).rounded(6).items_center().cursor_pointer()
        .text_size(12.5).text_color(t.foreground).when(g.key === shown, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.remember(r); this.selCto = g.key; this.sel = null; this.placed = null; this.doc = null; this.ctoMenu = false; cx.notify(); })
        .child(div().flex_1().min_w(0).truncate().child(g.key))
        .child(div().flex_none().text_size(11.5).text_color(t.muted).child(`${g.runs.length} tarefa${g.runs.length === 1 ? "" : "s"}`))
        .children(this.mark(t, g.live))));
  }

  // Under the toolbar: what the task delivers, where it is and its state, as on the panel's card.
  headline(t, p, r, geo, states) {
    const c = stateColors(t, p), head = runHead(r, states), folder = r.folder.split(/[\\/]/).filter(Boolean).pop();
    return h_flex().h(HEAD).px(14).gap(10).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(0)
        .child(div().id("headline-title").truncate().text_size(13.5).font_semibold().text_color(t.foreground)
          .tooltip(`${r.titulo ?? r.run}\nRun ${r.run} · ${folder} · ${ago(r.mtime * 1000)}`).child(r.titulo ?? r.objetivo ?? r.run))
        .child(this.whereLine(t, c, head, r, geo, states)))
      .children(((ask) => (ask ? [this.askFix(t, 1, r, ask)] : []))(head[2] === "review" && fixRequest(r, terminals())))
      .children(r.later ? [div().id("back-to-current").px(8).py(3).rounded(6).flex_none().cursor_pointer().border(1).border_color(t.border)
        .text_size(12).text_color(t.foreground).hover((s) => s.bg(t.hover)).accessibility_label("Voltar ao run atual desta tarefa")
        .on_click((_e, cx) => { this.choose(r.later.dir); this.placed = null; this.doc = null; cx.notify(); }).child("Voltar ao atual")] : [])
      .child(h_flex().gap(5).items_center().flex_none().child(this.dot(t, p, head[0], 1))
        .child(div().text_size(12).text_color(head[0] === "blocked" ? c.blocked : t.muted).child(head[1])));
  }

  // "Pedir correção ao CTO": sends the failed reports to the CTO once; the key changes when the run does.
  askFix(t, k, r, ask) {
    const key = `${r.dir}@${r.mtime}`, sent = ASKED.has(key);
    return h_flex().child(div().id(`ask-${r.dir}`).px(8).py(3).rounded(6).flex_none().border(1).border_color(t.border)
      .text_size(11.5 * k).text_color(sent ? t.muted : t.foreground)
      .when(!sent, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .tooltip(sent ? "Mensagem enviada: o CTO lê os relatórios e pede a correção" : `Manda ao ${ask.cto.name ?? "CTO"} o que a revisão reprovou e pede a correção`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (sent) return;
        ASKED.add(key); cx.notify();
        cx.spawn(async (cx) => {
          try { const out = await hc(["send", ask.cto.address, ask.text]); if (out.code && out.code !== 0) throw new Error(out.stderr); }
          catch { ASKED.delete(key); cx.notify(); }
        });
      })
      .child(sent ? "Pedido enviado ao CTO" : "Pedir correção ao CTO"));
  }

  // Where the run is and, after a failed review, who redoes what: "Etapa 2 de 3: … · Refazendo: Back, porque QA reprovou".
  whereLine(t, c, head, r, geo, states) {
    const where = progressLine(r, geo.cols, states);
    const redo = reworkLine(r, (q) => states[q] === "working" || states[q] === "blocked");
    return h_flex().id("headline-where").min_w(0).gap(6).text_size(11.5).tooltip(redo ? `${where}\n${redo}` : where)
      .child(div().truncate().flex_shrink_1().text_color(head[0] === "blocked" ? c.blocked : t.muted).child(where))
      .children(redo ? [div().truncate().flex_shrink_1().text_color(c.working).child(`· ${redo}`)] : []);
  }

  // A phase the CTO planned that no role started yet: dashed, quiet, centred where a card would be.
  ghostCard(t, p, { W, H }, phase, pos) {
    const z = this.zoom, k = p.text, gh = Math.min(H, 84 * k);
    return v_flex().id(`ghost-${phase}`).absolute().left(this.pan.x + pos.x * z).top(this.pan.y + (pos.y + (H - gh) / 2) * z)
      .w(W * z).h(gh * z).rounded(10 * z).border(1).border_dashed().border_color(t.border).px(12 * z).py(10 * z).gap(4 * z)
      .tooltip(`${phase}: etapa planejada pelo CTO, ainda sem papel`)
      .child(div().truncate().text_size(15 * z * k).font_semibold().text_color(t.muted).child(phase))
      .child(div().truncate().text_size(12 * z * k).text_color(t.dim).child("ainda não começou"));
  }

  // The older runs of the task, one line each; a click opens that run here.
  earlierCard(t, p, { W, H }, r, pos) {
    const z = this.zoom, k = p.text, c = stateColors(t, p);
    const gh = Math.min(H, (40 + 24 * r.earlier.length) * k);
    return v_flex().id("earlier").absolute().left(this.pan.x + pos.x * z).top(this.pan.y + (pos.y + (H - gh) / 2) * z)
      .w(W * z).h(gh * z).rounded(10 * z).border(1).border_color(t.border).bg(t.surface).px(12 * z).py(8 * z).gap(4 * z).overflow_hidden()
      .on_mouse_down("left", this.grab(r, "earlier"))
      .child(div().text_size(12 * z * k).text_color(t.muted).child("Outros runs desta tarefa"))
      .children(r.earlier.map((e) => {
        const h = this.headOf(e);
        return h_flex().id(`earlier-${e.dir}`).gap(6 * z).items_center().cursor_pointer().rounded(5 * z).hover((s) => s.bg(t.hover))
          .tooltip(`${e.objetivo ?? e.run}\nRun ${e.run}: abrir aqui`)
          .on_click((_e, cx) => { if (this.dragged) { this.dragged = false; return; } this.remember(r); this.choose(e.dir); this.placed = null; this.doc = null; cx.notify(); })
          .child(this.dot(t, p, h[0], z))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5 * z * k).text_color(t.foreground).child(e.objetivo ?? e.run))
          .child(div().flex_none().text_size(11 * z * k).text_color(h[0] === "blocked" ? c.blocked : t.muted).child(`${h[1]} · ${ago(e.mtime * 1000)}`));
      }));
  }

  zoomAt(f, point) {
    const s = this.size ?? { width: 800, height: 600 };
    const o = point ?? { x: s.width / 2, y: s.height / 2 };
    const next = Math.max(0.25, Math.min(2, this.zoom * f));
    this.pan = { x: o.x - ((o.x - this.pan.x) / this.zoom) * next, y: o.y - ((o.y - this.pan.y) / this.zoom) * next };
    this.zoom = next;
  }

  drawer(t, p) {
    return v_flex().id("drawer").absolute().right(0).top(BAR).bottom(0).w(460).bg(t.chrome).border_l(1).border_color(t.border)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .child(h_flex().px(12).py(8).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().truncate().text_size(13).text_color(t.foreground).child(this.doc.title))
        .child(div().id("close").px(6).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.doc = null; cx.notify(); }).child("✕")))
      .child(div().id("doc").flex_1().min_h(0).overflow_y_scrollbar().px(14).py(10).text_size(12.5 * p.text)
        .child(TextView.markdown(`doc-${this.doc.title}`, this.doc.body)));
  }

  render(cx) {
    const t = theme(), p = prefs();
    const r = this.current();
    const root = div().id("root").relative().size_full().bg(t.canvas ?? t.background).overflow_hidden()
      .on_size_change((size, cx) => {
        const k = settings().zoom || 1;
        this.size = { width: size.width / k, height: size.height / k };
        if (prefs().fit === "fit") this.placed = null;
        cx.notify();
      });
    if (!r) {
      return root.child(div().id("toolbar-wrap").child(this.toolbar(t, null)).children(this.ctoMenu ? [this.ctoMenuView(t, null)] : [])).child(div().p(20).pt(BAR + 20).text_size(13).text_color(t.muted)
        .child(this.error ? `Erro ao ler os runs: ${this.error}`
          : this.busy !== false ? "Lendo os runs…"
          : p.activeOnly && this.runs.length ? "Nenhum run ativo agora. Desligue \"Só runs ativos\" em Exibir para ver os outros."
          : "Nenhuma orquestração ainda. Comece com: hc run cto \"tarefa\" na pasta do projeto."));
    }
    const size = cardSize(p);
    const geo = this.layout(r, size.W, size.H);
    if (this.size && this.placed !== `${r.dir}|${geo.width}x${geo.height}`) this.place(r, geo);
    const all = terminals();
    const live = liveOf(all, r);
    const states = {};
    for (const c of geo.cols) if (!c.ghost) for (const k of c.roles) states[k] = roleState(geo.byRole[k], live.roles[k]);
    const ctoState = live.cto ? (isBlocked(live.cto) ? "blocked" : proseAsk(live.cto) ? "asked" : live.cto.status === "working" ? "working" : "ctoIdle") : "gone";
    const cards = [];
    const P = geo.pos.cto;
    cards.push(this.card(t, p, size, {
      id: "cto", key: "cto", run: r, x: P.x, y: P.y, agent: "claude", accent: true, state: ctoState === "asked" ? "blocked" : ctoState,
      ...((name) => ({ title: name.replace(/^(cto|cmo|lider)-/i, "") || name, tip: live.cto ? `${name}: ir ao terminal do líder` : name }))(live.cto?.name ?? r.cto?.name ?? "CTO"),
      model: modelOf("claude", { screen: live.cto && this.screens[live.cto.address], defaults: r.padrao ?? r.models }),
      note: nowDoing(live.cto),
      sub: `${leaderKind(live.cto ?? r.cto ?? {}) ?? "Líder"} · ${STATE[ctoState] ?? ctoState}${live.cto && (ctoState === "working" || ctoState === "blocked") ? forHow(live.cto) : ""} · ${r.folder.split(/[\\/]/).filter(Boolean).pop()} · ${ago(r.mtime * 1000)}`,
      lines: live.cto ? this.screens[live.cto.address] : ["O terminal do CTO desta orquestração foi fechado."],
      onClick: () => live.cto && run("agent.focus", { terminal: live.cto.address }),
    }));
    if (geo.pos.earlier) cards.push(this.earlierCard(t, p, size, r, geo.pos.earlier));
    for (const c of geo.cols) for (const k of c.roles) {
      if (c.ghost) { cards.push(this.ghostCard(t, p, size, c.phase, geo.pos[k])); continue; }
      const info = geo.byRole[k], lv = live.roles[k], st = states[k], pos = geo.pos[k];
      const agent = lv?.agent ?? info?.agent ?? info?.agent_guess;
      const guess = !lv && !info?.agent && !!info?.agent_guess;
      const fail = st !== "working" && st !== "blocked" && failWord(info);
      const when = lv && !fail && (st === "working" || st === "blocked") ? forHow(lv) : "";
      const sub = `${c.phase} · ${fail || STATE[st]}${when}${p.rounds && info?.rounds ? ` · refeito ${info.rounds}×` : ""}`;
      cards.push(this.card(t, p, size, {
        id: `role-${k}`, key: k, run: r, x: pos.x, y: pos.y, title: roleLabel(info), agent, guess, sub, failed: !!fail, note: nowDoing(lv),
        state: fail && !ctoWorking(r, all) ? "blocked" : st,
        model: modelOf(agent, { screen: lv && this.screens[lv.address], info, defaults: r.models }),
        lines: lv && (st === "working" || st === "blocked") ? this.screens[lv.address] : info?.excerpt?.length ? info.excerpt : lv && this.screens[lv.address],
        footer: info?.verdict && (info.verdict_old ? `${info.verdict} · rodada anterior` : info.verdict),
        footerGood: info?.verdict_old ? null : bad(info?.verdict) ? "bad" : good(info?.verdict),
        ...((go, doc) => ({
          tip: go ? go.label : doc ? "Abrir o relatório" : null,
          onClick: (cx) => (go ? run("agent.focus", { terminal: go.address }) : doc && this.open(`${roleLabel(info)} · ${r.run}`, doc, cx)),
          onDoc: go && doc ? (cx) => this.open(`${roleLabel(info)} · ${r.run}`, doc, cx) : null,
        }))(roleTarget(r, info, lv, terminals()), info?.report ?? info?.task),
      }));
    }
    return root
      .when(Boolean(this.press), (el) => el.cursor_grabbing())
      .on_mouse_down("left", (e, cx) => {
        if (this.ctoMenu || this.runsMenu) { this.ctoMenu = false; this.runsMenu = false; cx.notify(); }
        const k = settings().zoom || 1; this.press = { x: e.position.x / k, y: e.position.y / k, px: this.pan.x, py: this.pan.y };
      })
      .on_mouse_move((e, cx) => {
        if (this.drag) {
          const k = settings().zoom || 1, d = this.drag;
          const sx = e.position.x / k - d.x, sy = e.position.y / k - d.y;
          if (Math.abs(sx) + Math.abs(sy) > 3) d.moved = true;
          if (d.moved) { this.dragOffsets.map[d.key] = { dx: d.base.dx + sx / this.zoom, dy: d.base.dy + sy / this.zoom }; cx.notify(); }
          return;
        }
        if (!this.press) return;
        const k = settings().zoom || 1;
        this.pan = { x: this.press.px + e.position.x / k - this.press.x, y: this.press.py + e.position.y / k - this.press.y };
        this.clamp(geo);
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.drag) {
          if (this.drag.moved) { this.saveOffsets(this.drag.r, this.dragOffsets.map); this.dragged = true; }
          this.drag = null; this.dragOffsets = null;
        }
        if (this.press) this.remember(r);
        this.press = null;
        cx.notify();
      })
      .on_hover((h, cx) => {
        if (h) return;
        if (this.drag?.moved) this.saveOffsets(this.drag.r, this.dragOffsets.map);
        if (this.press || this.drag) { this.press = null; this.drag = null; this.dragOffsets = null; cx.notify(); }
      })
      .on_scroll_wheel((e, cx) => {
        const k = settings().zoom || 1;
        if (e.modifiers.control || e.modifiers.platform) this.zoomAt(Math.exp(Math.max(-60, Math.min(60, -e.delta.y)) * 0.004), e.local_position && { x: e.local_position.x / k, y: e.local_position.y / k });
        else this.pan = { x: this.pan.x + e.delta.x, y: this.pan.y + e.delta.y };
        this.clamp(geo);
        this.remember(r);
        cx.notify();
      })
      .children(this.size && p.grid ? [this.grid(t)] : [])
      .child(this.edges(t, p, geo, states, size.W, size.H))
      .children(p.note && r.decisions_tail?.length ? [this.note(t, p, geo.pos.note.x, geo.pos.note.y, r.decisions_tail, r.decisions, r)] : [])
      .children(cards)
      .children(this.size && this.overflows(geo) ? [div().id("see-all").absolute().right(12).bottom(12).px(10).py(5).rounded(12)
        .cursor_pointer().bg(t.surface).border(1).border_color(t.border).text_size(12).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .tooltip("Parte do fluxo está fora da tela: arraste o canvas, ou clique para ver tudo").on_click((_e, cx) => { this.showAll(geo); cx.notify(); })
        .child("Ver o fluxo inteiro")] : [])
      .child(div().id("toolbar-wrap").absolute().left(0).top(0).right(0).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_scroll_wheel((_e, cx) => cx.stop_propagation()).child(this.toolbar(t, r)).child(this.headline(t, p, r, geo, states))
        .children(this.ctoMenu ? [this.ctoMenuView(t, r)] : []).children(this.runsMenu ? [this.runsMenuView(t)] : []))
      .children(this.doc ? [this.drawer(t, p)] : []);
  }
}
