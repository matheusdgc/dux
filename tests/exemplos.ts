import type { Conferidos, Destino, Envio, Mensagem, Organizacoes, Papel, PapeisDoTime, PapeisLidos, PedidoDaCentral, Pendente, Rodada, Run, Terminal } from "../src/tipos";
import { ROLE } from "../src/regras/painel";

export const terminal = (t: Partial<Terminal> = {}): Terminal => ({
  address: "t1", name: null, template: null, state: "live", status: null, status_msg: null, status_kind: null, status_ms: null,
  turn: 1, cwd: "C:/projetos/loja", labels: {}, parent: null, created_ms: 1, cols: 80, rows: 24, lost: false, agente: "claude", ...t,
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

export const destino = (codigo: string, d: Partial<Destino> = {}): Destino => ({
  codigo, terminal: "t1", nome: "loja (CTO)", tipo: "CTO", pastas: ["C:/projetos/loja"], created_ms: 1, ...d,
});

/** Que chegou a todos estes códigos em `em`, em ms. */
export const mensagem = (n: number, em: number, codigos: string[], envio: Partial<Envio> = {}): Mensagem => ({
  n, texto: `Mensagem ${n}`, em, envios: Object.fromEntries(codigos.map((c) => [c, { estado: "enviado", motivo: null, em, ...envio }])),
});

/** Um pedido ao CTO da loja, com o código `r8d3`, enviado em 1000 s. */
export const pedido = (p: Partial<PedidoDaCentral> = {}): PedidoDaCentral => ({
  id: "r8d3", criado: 1_000_000, destinos: [destino("r8d3")], mensagens: [mensagem(1, 1_000_000, ["r8d3"])],
  respostas: {}, resumos: {}, visto: 0, concluido: null, ...p,
});

/** Os papéis do CTO da loja, por etapa. */
export const papeisDoTime = (etapas: Record<string, string[]>, p: Partial<PapeisDoTime> = {}): PapeisDoTime => ({
  pasta: "C:/projetos/loja", tipo: "cto", fases: null, erro: null,
  papeis: Object.entries(etapas).flatMap(([phase, roles]) => roles.map((role) => ({ role, label: ROLE[role] ?? role, phase, fila: ["claude-dev"], comum: true }))), ...p,
});

export const papeisLidos = (times: PapeisDoTime[] = [], principais: Record<string, string> = {}): PapeisLidos => ({ times, principais, erro_globais: null });

/** Um modelo do `herdr-uso`, com a semana neste uso; sem ele, nenhuma janela. */
export const usoDe = (nome: string, rotulo: string, usado?: number, volta: number | null = null) => ({
  nome, rotulo, pausa: { on: true, semana: 95 }, limites: { em: 1, janelas: usado === undefined ? [] : [{ nome: "semana", usado, volta }] },
});

/** Estes modelos, prontos para abrir. */
export const conferidos = (templates: string[], c: Partial<Conferidos> = {}): Conferidos => ({
  continuar: {}, reservas: {}, ...c, modelos: { ...Object.fromEntries(templates.map((t) => [t, { existe: true, login: true }])), ...c.modelos },
});

/** O de quem nunca criou uma organização. */
export const soPessoal: Organizacoes = { lista: [{ id: "pessoal", nome: "Pessoal", cor: 0 }], projetos: {}, na_tela: null };

/** A padaria é de Empresa; o resto, de Pessoal. */
export const duasOrganizacoes = (na_tela: string | null = null, projetos: Record<string, string> = { "c:/projetos/padaria": "empresa" }): Organizacoes => ({
  lista: [...soPessoal.lista, { id: "empresa", nome: "Empresa", cor: 1 }], projetos, na_tela,
});
