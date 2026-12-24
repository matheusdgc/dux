import type { Papel, Pendente, Rodada, Run, Terminal } from "../src/tipos";

export const terminal = (t: Partial<Terminal> = {}): Terminal => ({
  address: "t1", name: null, template: null, state: "live", status: null, status_msg: null, status_kind: null, status_ms: null,
  turn: 1, cwd: "C:/projetos/loja", labels: {}, parent: null, created_ms: 1, cols: 80, rows: 24, lost: false, ...t,
});

export const papel = (role: string, p: Partial<Papel> = {}): Papel => ({
  role, label: role[0].toUpperCase() + role.slice(1), phase: "Construção", task: `${role}.task.md`, report: null,
  fresh: false, rounds: 0, verdict: null, agent_first: null, agent_guess: null, ...p,
});

export const entregou = (role: string, p: Partial<Papel> = {}): Papel =>
  papel(role, { report: `${role}.md`, fresh: true, ...(p.verdict ? { verdict_old: false } : {}), ...p });

export const rodada = (n: number, r: Partial<Rodada> = {}): Rodada => ({ n, pedido: `back-v${n}.task.md`, relatorio: `back-v${n}.md`, em: 500, ...r });

export const run = (r: Partial<Run> = {}): Run => ({
  run: "login", grupo: "login", folder: "C:/projetos/loja", dir: `C:/projetos/loja/.herdr/runs/${r.run ?? "login"}`,
  project: "C:/projetos/loja", mtime: 1000, archived: false, roles: [], cto: {}, team: null, objetivo: null,
  etapas: null, fases: null, refazendo: null, decisions: null, decisions_tail: [], models: {}, padrao: {}, ...r,
});

export const pendente = (p: Partial<Pendente> = {}): Pendente => ({
  terminal: "login-front", modelo: "claude", motivo: "80% do limite de 5 horas", proximo: null, volta: null,
  cadeia: ["claude"], escolha: null, em: 500, ...p,
});
