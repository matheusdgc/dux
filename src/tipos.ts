/** Os dados que o Dux lê de fora: o `Terminal` do backend e o JSON dos scripts do Herdr. */

/** Espelho de `hc::terminais::Terminal`. `status`, `status_msg` e `status_kind` são o status efetivo. */
export interface Terminal {
  address: string;
  name: string | null;
  template: string | null;
  /** "live", "finished"... */
  state: string;
  /** "working", "blocked", "error", "done", "idle"... `null` antes do primeiro. */
  status: string | null;
  status_msg: string | null;
  /** O que ele espera quando `blocked`: "permission", "question" ou "auth". */
  status_kind: string | null;
  /** Quando o `status` mudou pela última vez, em ms; `null` se nunca. Não muda quando só um registro filho muda. */
  status_ms: number | null;
  turn: number;
  cwd: string | null;
  labels: Record<string, string>;
  parent: string | null;
  created_ms: number | null;
  cols: number | null;
  rows: number | null;
  /** Vivo mas sem programa: o hc espera poder abrir outro no lugar. */
  lost: boolean;
}

/** Espelho de `dados::estado::EstadoDux`, o que o Dux guarda entre uma abertura e outra. */
export interface EstadoDux {
  arranjo: unknown;
  /** Em segundos. */
  ultima_visita: number | null;
  /** O `dir` das tarefas que não estavam entregues na tela quando a pessoa marcou como visto. */
  em_andamento: string[];
  projetos: string[];
  /** Os que a pessoa tirou da lista: o `norm` da pasta e quando, em ms. A tela os recebe pelo `dux://tirados`. */
  tirados: Record<string, number>;
  /** Como a pasta de cada um dos `tirados` estava escrita em `projetos`. Só o Rust usa. */
  tirados_escritos: Record<string, string>;
  responder_depois: Record<string, number>;
  /** O que veio do arquivo, ainda por conferir: ver `normalizar`. */
  aparencia?: unknown;
}

/** A resposta de `estado_inicial`. */
export interface EstadoInicial extends EstadoDux {
  /** O que houve com o `estado.json` ao abrir: não deu para ler, e nada será salvo, ou estava danificado e recomeçou. */
  erro: string | null;
}

/** O `dux://conexao`. */
export interface Conexao {
  ok: boolean;
  erro: string | null;
}

/** O `dux://limites`. `uso` e `pendentes` são os últimos lidos, `null` antes disso; `erro` é o da última leitura. */
export interface Limites {
  uso: unknown;
  pendentes: Pendente[] | null;
  erro: string | null;
}

/** Um modelo do `herdr-uso`, só com o que a tela usa. Qualquer campo pode faltar. As horas em segundos. */
export interface UsoModelo {
  nome?: string | null;
  rotulo?: string | null;
  saldo?: { usado?: number | null; texto?: string | null } | null;
  estado?: { tipo?: string | null; texto?: string | null } | null;
  limites?: {
    em?: number | null;
    janelas?: ({ nome?: string | null; usado?: number | null; volta?: number | null } | null)[] | null;
  } | null;
  /** Fora `on`, a porcentagem em que o modelo para, por janela. */
  pausa?: { on?: boolean; [janela: string]: number | boolean | null | undefined } | null;
}

/** Um modelo cadastrado, como o `herdr-models list --json` devolve. */
export interface Modelo {
  name: string;
  /** O que vai em `usar:<template>`. */
  template: string;
  label: string;
  removed: boolean;
}

export interface Tamanho {
  pedido: string;
  efetivo: string;
  modelo?: string;
  /** Quando a tarefa foi delegada, em segundos. */
  em?: number;
}

/** Uma rodada anterior de um papel, guardada pelo `herdr-role`. */
export interface Rodada {
  n: number;
  /** Caminho do pedido (`<papel>-v<n>.task.md`); `null` se ninguém o guardou. */
  pedido: string | null;
  /** Caminho do relatório (`<papel>-v<n>.md`). */
  relatorio: string;
  /** Em segundos. */
  em: number;
}

/** O `resumo.md` que o líder escreve para a pessoa ao terminar. */
export interface Resumo {
  arquivo: string;
  /** Cortado em 8000 caracteres. */
  texto: string;
  /** Em segundos. */
  em: number;
}

/** Um papel de uma tarefa, como o `herdr-runs` devolve. */
export interface Papel {
  role: string;
  label: string;
  phase: string;
  /** Caminho do pedido (`<papel>.task.md`). */
  task: string | null;
  /** Caminho do relatório (`<papel>.md`). */
  report: string | null;
  /** Quando o relatório foi gravado, em segundos. Falta se o Dux não conseguiu ler. */
  report_em?: number;
  /** O relatório é mais novo que o pedido. */
  fresh: boolean;
  /** Quantos relatórios de rodadas anteriores (`<papel>-v*.md`) foram guardados. */
  rounds: number;
  /** Da mais nova à mais velha. Pode ter menos que `rounds`. Falta num `herdr-runs` antigo, como os três do `Run`. */
  rodadas?: Rodada[];
  verdict: string | null;
  /** Só existe com `verdict`: ele é da rodada anterior. */
  verdict_old?: boolean;
  excerpt?: string[];
  agent?: string | null;
  model?: string | null;
  first?: string | null;
  agent_first: string | null;
  agent_guess: string | null;
  tamanho?: Tamanho;
}

/** Uma tarefa de um time (`.herdr/runs/<run>/`), como o `herdr-runs` devolve. */
export interface Run {
  run: string;
  /** O nome mais curto entre as tarefas irmãs do mesmo projeto. */
  grupo: string;
  folder: string;
  dir: string;
  project: string;
  /** Em segundos, com fração. */
  mtime: number;
  archived: boolean;
  roles: Papel[];
  /** `{}` quando ninguém gravou o líder; `null`, ou outra coisa, se o `cto.json` está estragado. */
  cto: { address?: string; name?: string } | null;
  team: string | null;
  objetivo: string | null;
  etapas: string[] | null;
  fases: string[] | null;
  /** Quem refaz e quem reprovou. */
  refazendo: { quem: string[]; por: string[] } | null;
  decisions: string | null;
  decisions_tail: string[];
  /** Agente → nome do modelo. */
  models: Record<string, string>;
  padrao: Record<string, string>;
  /** Os códigos dos pedidos da Central a que a tarefa responde. */
  pedidos?: string[];
  /** `null`: o líder não escreveu um. */
  resumo?: Resumo | null;
  /** Passou do limite de tarefas, e só veio pelo código de um pedido. */
  fora_do_limite?: boolean;
}

/** Uma tarefa segurada antes do limite do modelo, como o `herdr-uso pendentes` devolve. */
export interface Pendente {
  /** `<run>-<papel>`: o terminal ainda não existe. */
  terminal: string;
  /** "sem-modelo": nenhum modelo sobrou, e só `usar:<template>` responde. */
  tipo?: string;
  modelo?: string;
  motivo: string;
  proximo?: string | null;
  /** Quando o limite zera, em segundos. */
  volta?: number | null;
  cadeia: string[];
  /** `null` até a pessoa escolher: "continuar", "proximo", "esperar" ou "usar:<template>". */
  escolha: string | null;
  /** Quando a pergunta foi feita, em segundos. */
  em: number;
}
