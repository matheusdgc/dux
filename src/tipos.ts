/** Os dados que o Dux lê de fora: o `Terminal` do backend e o JSON dos scripts do Herdr. */

/** Espelho de `hc::terminais::Terminal`. `status`, `status_msg` e `status_kind` são o status efetivo. */
export interface Terminal {
  address: string;
  name: string | null;
  template: string | null;
  /** "starting", "live", "finished"... e, no motor do Dux, "lost": o agente caiu. */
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
  /** O agente que roda nele ("claude"), com o nome que o modelo tem em Limites; `null` se não se sabe. */
  agente: string | null;
  /** `false`: um agente do motor do Dux que fecha junto com ele. `null` no Herdr. */
  solto?: boolean | null;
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
  /** A pessoa já respondeu à recomendação do ai-memory. */
  memoria_respondida: boolean;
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
  /** O `hc` do Herdr não está no computador. */
  falta: boolean;
}

/** O `dux://motor`: o motor do próprio Dux, em teste. */
export interface Motor {
  /** Os líderes novos abrem nele. É o que o núcleo tem, e não o que a pessoa clicou. */
  ligado: boolean;
  /** Por que ele não responde, também com `ligado`. Com ele desligado e sem nenhum agente, é só o motivo de um clique recusado: não é queda. */
  erro: string | null;
  /** Falso enquanto os agentes dele ainda não estão em `dux://terminais`. */
  lido: boolean;
  /** Falso enquanto o Herdr ainda não disse quais são os dele, e também se ele não está no computador: ver `semHerdrNoPC`. */
  herdr_lido: boolean;
}

/** O `dux://volta`: os líderes que voltam depois de o núcleo ligar. `null` a cada conexão, até se saber: conta como voltando. */
export interface Volta {
  /** O Dux está trazendo os líderes. */
  rodando: boolean;
  /** Até quando, em ms, um líder sem agente ainda pode estar voltando, mesmo com `rodando` falso. 0: ninguém volta. */
  ate_ms: number;
  /** Por que não deu para trazê-los, ou que está demorando. */
  erro: string | null;
  /** Quando o núcleo de agora começou, em ms; `null` sem saber. Um terminal mais velho voltou de um reinício. */
  nucleo_ms: number | null;
}

/** Um projeto conhecido, na resposta de `equipes`. */
export interface Equipe {
  pasta: string;
  /** Falso também se o disco não respondeu. */
  existe: boolean;
  /** O texto do `.herdr/team.md`, até 64 KB; `null` sem ele. */
  time: string | null;
  /** Por que não deu para ler um `team.md` que existe. */
  erro: string | null;
}

/** O que o `abrir_lider` recebe em `pedido`: do `leaderTarget` e do `leaderStart`. */
export interface NovoLider {
  /** A do projeto, uma das conhecidas. */
  pasta: string;
  /** O nome da subpasta, se o líder abre numa; `null` se é na do projeto. */
  sub: string | null;
  tipo: "cto" | "cmo" | "lider";
  /** O nome da frente num "lider"; vazio nos outros. */
  frente: string;
  /** O `stem`, que começa pelo tipo. */
  nome: string;
  mensagem: string;
}

/** A resposta do `abrir_lider`. */
export interface LiderAberto {
  /** O endereço. */
  terminal: string;
  nome: string;
  created_ms: number | null;
  /** Já havia um daquela frente ali: é ele, e nada foi aberto. */
  ja_aberto: boolean;
}

/** O `dux://limites`. `uso` e `pendentes` são os últimos lidos, `null` antes disso; `erro` é o da última leitura. */
export interface Limites {
  uso: unknown;
  pendentes: Pendente[] | null;
  /** Por `nome` do `uso`, só dos modelos que têm uma. `null` antes da primeira leitura. */
  pausas?: Record<string, PausaDoModelo> | null;
  /** Quando começou a leitura que as deu, em ms. */
  pausas_em?: number | null;
  /** Do uso ou das pendências. */
  erro: string | null;
  erro_pausas?: string | null;
}

/** O Herdr pergunta antes de usar o modelo a partir destas porcentagens. */
export interface PausaDoModelo {
  on: boolean;
  "5 horas": number;
  semana: number;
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

/** O que o Herdr confere num modelo antes de abri-lo, além da cota. */
export interface Conferido {
  existe: boolean;
  /** Do provedor, no OpenCode; `null` se não deu para saber. */
  login: boolean | null;
}

/** A resposta de `conferir_modelos`. */
export interface Conferidos {
  /** Por template. Falta tudo se o disco não respondeu. */
  modelos: Record<string, Conferido>;
  /** Até quando vale o "Continuar" de cada modelo, em segundos. Pelo nome, sem o `-dev`, como em `reservas`. */
  continuar: Record<string, number>;
  /** A porcentagem em que o modelo vai para o fim da fila, se a pessoa a mudou. */
  reservas: Record<string, number>;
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
  /** "uxui-review-R05.2-261229": a tarefa, a vez dela no projeto, a rodada de correção e o dia, de trás para a frente. Falta num herdr-runs antigo. */
  sigla?: string | null;
  /** O objetivo inteiro, com o detalhe do líder e as etapas, já em linhas curtas. */
  descricao?: string | null;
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
  /** Do Dux, e não do herdr-runs: ver `comOutras`. */
  outras?: string[];
}

/** Um time de que a tela quer os papéis. */
export interface TimePedido {
  /** A do líder. */
  pasta: string;
  tipo: "cto" | "cmo" | "lider";
}

/** Um papel do time, trabalhando ou não. */
export interface PapelDoTime {
  role: string;
  label: string;
  phase: string;
  /** Os modelos, na ordem em que o Herdr tenta; `null` se o papel não tem uma fila própria. */
  fila: string[] | null;
  /** De todos os projetos, e não só do time. */
  comum: boolean;
}

export interface PapeisDoTime extends TimePedido {
  /** Em ordem de nome de arquivo, os do projeto primeiro. */
  papeis: PapelDoTime[];
  /** A ordem das etapas de uma frente livre; `null` nos outros times. */
  fases: string[] | null;
  /** Por que não deu para ler os papéis deste time. */
  erro: string | null;
}

/** A resposta de `papeis_dos_times`. */
export interface PapeisLidos {
  /** Na ordem dos pedidos. */
  times: PapeisDoTime[];
  /** A pasta do projeto de cada pasta pedida. Falta a que não respondeu a tempo. */
  principais: Record<string, string>;
  /** Os papéis globais não foram lidos; os do projeto vêm assim mesmo. */
  erro_globais: string | null;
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

/** O líder que recebe um pedido, como a tela o manda ao `enviar_pedido`. */
export interface NovoDestino {
  /** O endereço. */
  terminal: string;
  nome: string;
  /** O `leaderKind` dele. */
  tipo: string;
  /** A do projeto primeiro; depois, se for outra, a pasta onde ele roda. */
  pastas: string[];
  created_ms: number | null;
}

/** Um líder de um pedido, no terminal em que recebeu a última mensagem. */
export interface Destino extends NovoDestino {
  /** As 4 letras que ligam a ele as tarefas, as respostas e as perguntas deste pedido. */
  codigo: string;
}

/** O terminal em que um líder está agora: ele pode ter sido reaberto. */
export type Vivo = Pick<NovoDestino, "terminal" | "created_ms">;

export interface Envio {
  /** "recusado": não chegou, e dá para tentar de novo. "incerto": pode ter chegado. */
  estado: "enviando" | "enviado" | "recusado" | "incerto";
  motivo: string | null;
  /** Em ms: quando começou a sair e, depois, quando o `hc` respondeu. */
  em: number;
}

export interface Mensagem {
  /** De 1 em diante, dentro do pedido. */
  n: number;
  texto: string;
  /** Quando a pessoa a mandou, em ms. */
  em: number;
  /** Por código. */
  envios: Record<string, Envio>;
}

/** A última cópia de um texto que um líder gravou. */
export interface Copia {
  texto: string;
  /** Em segundos, com fração. */
  em: number;
}

/** O que a pessoa pediu a um ou mais líderes. */
export interface PedidoDaCentral {
  /** O código do primeiro líder. */
  id: string;
  /** Em ms. */
  criado: number;
  destinos: Destino[];
  /** Em ordem. */
  mensagens: Mensagem[];
  /** Por `<código>-<n>`. */
  respostas: Record<string, Copia>;
  /** Pelo `dir` da tarefa. */
  resumos: Record<string, Copia & { codigo: string; titulo: string }>;
  /** O maior `em` de resposta ou resumo que a pessoa já viu, em segundos. */
  visto: number;
  /** Em ms; `null` se está aberto. */
  concluido: number | null;
}

/** O `dux://pedidos`, que traz também um `erro`. */
export interface Pedidos {
  /** Do mais antigo ao mais novo. */
  lista: PedidoDaCentral[];
  /** `para`: "endereço|created_ms" de cada líder. */
  rascunho: { texto: string; para: string[] };
}

/** O que o `ler_memoria` devolve. */
export type Memoria =
  | { estado: "sem_programa" | "sem_resposta" }
  | { estado: "funcionando"; versao: string | null; /** As anotações que ainda não entraram. */ esperando: number | null }
  | { estado: "parada"; motivo: string };

/** Um grupo de projetos; a "pessoal" é a de quem não foi posto em nenhuma. */
export interface Organizacao {
  id: string;
  nome: string;
  cor: number;
}

/** O `dux://organizacoes`. */
export interface Organizacoes {
  lista: Organizacao[];
  /** O `norm` da pasta → o id. */
  projetos: Record<string, string>;
  /** `null`: todas. */
  na_tela: string | null;
}
