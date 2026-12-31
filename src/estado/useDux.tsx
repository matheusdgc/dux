/** O que chega do núcleo, numa assinatura só para o app inteiro, e as listas que os blocos tiram daí. */
import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { esperando, idDoPedido, lideresVivos, pastaDe, perguntasDosPedidos, type ItemEspera, type Lider, type UltimaEscolha } from "../regras/espera";
import { comPausas } from "../regras/limites";
import { naTela, orgDoItem, orgDoLider, pastaNaTela } from "../regras/organizacoes";
import { fimDaTela, isCto, isSide, lastQuestion, onDialog, rememberAgents, rememberRoles, roleName } from "../regras/painel";
import { cartoesDePedido, type CartaoPedido } from "../regras/pedidos";
import { retornos } from "../regras/retornos";
import { comOutras, estadoTarefa, type ContextoTarefa } from "../regras/tarefas";
import { lideresComNome, times, type Time } from "../regras/times";
import { deAntes, leu, mesmaVolta, responde, semAgente, semHerdrNoPC } from "../regras/volta";
import type { Conexao, Copia, Limites, Motor, NovoDestino, Organizacoes, PausaDoModelo, PedidoDaCentral, Pedidos, Pendente, Run, Terminal, Vivo, Volta } from "../tipos";
import { FOLGA, leitorDeTelas } from "./leitorDeTelas";

/** Um agente que não começou nesse tempo depois de abrir parou num aviso. */
const COMECO = 20_000;
const RELOGIO = 5_000;

interface Dados {
  /** `null` antes do primeiro valor, como os três seguintes. */
  conexao: Conexao | null;
  /** Os dos dois motores: ver `leuTudo`. */
  terminais: Terminal[] | null;
  /** O motor do Dux. Se ele caiu, ver `semMotor`: o `erro` pode ser só o de um clique recusado. */
  motor: Motor | null;
  /** O Herdr não está no computador e não faz falta: vale como um Herdr sem ninguém. Ver `semHerdrNoPC`. */
  semHerdr: boolean;
  /** O Herdr não responde, e faz falta. */
  herdrCaiu: boolean;
  /** O Herdr já disse uma vez quais são os dele, ou não tem nenhum: antes disso, um que falta em `terminais` pode existir. */
  herdrLido: boolean;
  /** O que a pessoa pediu à chave do motor do Dux, até o núcleo responder: pode levar mais de um minuto. Aqui, e não no bloco, que pode fechar antes. */
  motorPedido?: boolean;
  /** Por que o último clique na chave não valeu. */
  naoLigou?: string;
  /** As últimas lidas: um `erroTarefas` não as apaga. */
  runs: Run[] | null;
  /** Com as que só vieram pelo código de um pedido, que não são de Times. */
  todosRuns: Run[] | null;
  /** As pastas de projeto que essa leitura não achou. */
  ausentes: string[];
  /** Quando a leitura que deu `runs` começou, em segundos. */
  lidoEm: number | null;
  limites: Limites | null;
  /** Os projetos que a pessoa tirou da lista, por `norm` da pasta, e quando, em ms. */
  tirados: Record<string, number>;
  /** As pastas de projeto da lista do Dux, na ordem em que ele as conheceu. */
  conhecidos: string[];
  erroTarefas: string | null;
  /** Os da Central. Os últimos bons, como os `runs`; `null` antes do primeiro valor. */
  pedidos: Pedidos | null;
  /** Não deu para ler ou gravar os pedidos. */
  erroPedidos: string | null;
  /** Os líderes que o Dux traz de volta ao ligar o núcleo; `null` antes do primeiro valor. */
  volta: Volta | null;
  /** Antes do primeiro valor, só Pessoal e todas na tela. */
  orgs: Organizacoes;
  /** Por que a tela não conseguiu falar com o núcleo do Dux. */
  erro: string | null;
  /** Endereço → o fim da tela, de quem pode estar parado num diálogo que só ela mostra. */
  telas: Map<string, string>;
  /** Endereço de um líder parado → a pergunta no fim da resposta dele. */
  perguntas: Map<string, string>;
  /** Quantos agentes têm a tela que o Dux não está conseguindo ler. */
  semLer: number;
}

/** O que houve com o clique num pedido. */
export interface Resposta {
  /** Os botões que escrevem ficam desligados até o pedido mudar. */
  preso: boolean;
  texto: string;
  /** Chegou, com certeza. `preso` sem isto: pode ter chegado. */
  enviado?: boolean;
  /** Ainda não se sabe no que deu. */
  aCaminho?: boolean;
}

/** A mesma escolha a caminho das outras tarefas ou, com `resultado`, no que deu. */
export interface Repeticao {
  de: UltimaEscolha;
  itens: ItemEspera[];
  resultado?: string;
}

/**
 * Um comando do núcleo cada uma. As três primeiras escrevem num líder: só a partir de um clique ou Enter. A rejeição é
 * um texto para a tela, e com ela nada saiu nem mudou. O que mudou chega em `pedidos`.
 */
const acoesDosPedidos = {
  /** Devolve o `id` do pedido. `destinos`: ver `destinoDe`. */
  enviarPedido: (texto: string, destinos: NovoDestino[]) => invoke<string>("enviar_pedido", { texto, destinos }),
  /** `vivos`: por código, o terminal de agora de cada líder que ainda está aberto. */
  falarDoPedido: (id: string, texto: string, vivos: Record<string, Vivo>) => invoke<void>("falar_do_pedido", { id, texto, vivos }),
  /** Só para uma mensagem "recusado". */
  tentarEnvio: (id: string, n: number, codigo: string, vivo: Vivo) => invoke<void>("tentar_envio", { id, n, codigo, vivo }),
  concluirPedido: (id: string, concluido: boolean) => invoke<void>("concluir_pedido", { id, concluido }),
  /** `ate`: o do cartão, em segundos. */
  verPedido: (id: string, ate: number) => invoke<void>("ver_pedido", { id, ate }),
  /** `para`: "endereço|created_ms" de cada líder. */
  salvarRascunho: (texto: string, para: string[]) => invoke<void>("salvar_rascunho", { texto, para }),
};

type AcoesDosPedidos = typeof acoesDosPedidos;

export interface Dux extends Dados, AcoesDosPedidos {
  /** O relógio da tela, em ms. Anda a cada 5 s. */
  agora: number;
  /** `terminais` tem os dos dois motores: ver `leu`. */
  leuTudo: boolean;
  /** Falta um dos dois dizer quem tem, e ele ainda pode dizer. O que não responde não segura os do outro. */
  lendoAgentes: boolean;
  /** A chave dos líderes novos. Só a partir de um clique, uma vez por vez, e nunca rejeita: ver `naoLigou`. */
  ligarMotor(ligado: boolean): Promise<void>;
  /** Líderes e papéis que não começaram. */
  travados: Set<string>;
  /** Quem espera a pessoa na organização da tela, sem os que ela deixou para depois. Sem conexão, só as tarefas seguradas. */
  itens: ItemEspera[];
  /** Os `itens` e, depois, os `adiados`, de todas as organizações. */
  todosItens: ItemEspera[];
  /** Os que estariam em `itens` se a organização deles, que é a chave, estivesse na tela. */
  esperamFora: Record<string, number>;
  /** As pastas das tarefas: ver `time`. */
  projetos: string[];
  /** As de todos os projetos que o Dux conhece, e as dos líderes: ver `times`. */
  pastas: string[];
  /** Os vivos, com o nome que têm em Times, de todas as organizações. */
  lideres: Lider[];
  /** Os da organização da tela. */
  lideresDaTela: Lider[];
  /** `null`: todas. Só a partir de um clique. O que mudou chega em `orgs`. Rejeita se não deu para salvar. */
  escolherOrganizacao(id: string | null, avisar?: boolean): Promise<void>;
  /** Por que a última troca não aconteceu, se quem pediu não tem onde dizer (`avisar`). */
  naoTrocou?: string;
  /** Os da tela que ela deixou para depois, enquanto o pedido é o mesmo. */
  adiados: ItemEspera[];
  /** O `ctx` de `estadoTarefa`: ignora o "Responder depois". */
  ctx: ContextoTarefa;
  /** Esconde o item na hora, até o pedido mudar. Rejeita se não deu para salvar. Só a partir de um clique. */
  responderDepois(item: ItemEspera): Promise<void>;
  /** Desfaz o `responderDepois`. Rejeita se não deu para salvar. Só a partir de um clique. */
  trazerDeVolta(item: ItemEspera): Promise<void>;
  /** Por que o último dos dois não foi salvo. Fica aqui porque o pedido pode já ter saído da tela. */
  naoAdiou?: string;
  /** Por `idDoPedido`. Fica aqui, e não no bloco, para a trava valer mesmo com ele fechado e aberto de novo. */
  respostas: Record<string, Resposta>;
  /** Só a partir de um clique. Não faz nada se o pedido está preso. `mandar` diz como ele fica depois. */
  escrever(item: ItemEspera, mandar: () => Promise<Resposta>): Promise<void>;
  /** A que se pode repetir nas outras tarefas; `null` sem nenhuma, ou depois de a pessoa responder. Fica aqui para valer em Esperando você e em Times. */
  ultimaEscolha: UltimaEscolha | null;
  lembrarEscolha(u: UltimaEscolha | null): void;
  /** Aqui também: o bloco que a mandou pode fechar antes de se saber no que deu. */
  repeticao: Repeticao | null;
  setRepeticao(r: Repeticao): void;
  /** Traz o agente de um líder que não voltou. Só a partir de um clique. Uma vez por vez, e nunca rejeita: ver `naoVoltou`. */
  retomarLider(t: Terminal): Promise<void>;
  /** Os endereços dos que `retomarLider` está trazendo. */
  retomando: Set<string>;
  /** Endereço → por que `retomarLider` não o trouxe, até o próximo clique ou ele sair de "não voltou". */
  naoVoltou: Record<string, string>;
  /** Em segundos, como a pessoa a deixou ao marcar; `null` na primeira visita. */
  ultima: number | null;
  /** As entregas até esta hora, em segundos, já foram vistas. Só muda com `marcarVisto`: senão elas sumiriam sozinhas. */
  desde: number;
  /** Por `dir`, o `desde` de cada tarefa que estava fora da tela quando a pessoa marcou: os retornos dela continuam novos. */
  antes: Record<string, number>;
  /** O `dir` das tarefas que não estavam entregues quando a pessoa marcou, ou não lidas em outra organização: ainda têm de aparecer. */
  emAndamento: string[];
  /** Até onde a leitura que está na tela mostra, em segundos, e o `dir` das tarefas dela ainda não entregues ou não lidas. */
  naTela: { ate: number | null; emAndamento: string[] };
  /** Marca até onde a tela mostra, também as não lidas, menos as de uma organização fora dela. Só a partir de um clique. Rejeita se não deu para salvar, e aí nada some. */
  marcarVisto(): Promise<void>;
  /** O `dir` de cada entrega que a pessoa ainda não leu e a hora do retorno mais novo dela, em segundos. */
  naoLidas: Record<string, number>;
  /** Algumas das `naoLidas`, com a hora que foi lida: um retorno mais novo volta a contar. */
  ler(lidas: Record<string, number>): void;
  /** A `chave` da linha escolhida em Times. Só muda com `escolher`; a linha pode já não existir. */
  escolhida: string | null;
  escolher(chave: string): void;
  /**
   * Um campo da pausa de um modelo. Só a partir de um clique, uma por vez. `de`: o que a tela mostrava. `false`: o Herdr
   * mudou antes, e nada foi gravado. A rejeição é um texto para a tela. O que gravou já está em `limites` na resposta.
   */
  mudarPausa<C extends keyof PausaDoModelo>(modelo: string, campo: C, de: PausaDoModelo[C], para: PausaDoModelo[C]): Promise<boolean>;
  /** Os cartões que a pessoa abriu (`true`) ou fechou na Central, por `chave`. Vale enquanto o Dux está aberto. */
  abertos: Record<string, boolean>;
  abrirCartao(chave: string, aberto: boolean): void;
  /** A pessoa já respondeu à recomendação do ai-memory: ela não volta. */
  memoriaRespondida: boolean;
  /** Só a partir de um clique. Se não deu para salvar, vale enquanto o Dux está aberto. */
  responderMemoria(): void;
}

const NADA: Dados = {
  conexao: null, terminais: null, motor: null, semHerdr: false, herdrCaiu: false, herdrLido: false, runs: null, todosRuns: null, ausentes: [], lidoEm: null, limites: null, tirados: {}, conhecidos: [], erroTarefas: null, pedidos: null, erroPedidos: null, volta: null, orgs: { lista: [{ id: "pessoal", nome: "Pessoal", cor: 0 }], projetos: {}, na_tela: null }, erro: null, telas: new Map(), perguntas: new Map(), semLer: 0,
};

/** Os scripts mudam sem o Dux: o que os blocos leem sem perguntar tem de estar lá. */
const eTarefa = (r: Run | null) => typeof r?.run === "string" && Array.isArray(r.roles) && r.roles.every((x) => typeof x?.role === "string" && (!x.rodadas || (Array.isArray(x.rodadas) && x.rodadas.every((v) => typeof v?.relatorio === "string"))))
  && (!r.resumo || typeof r.resumo.texto === "string") && (!r.pedidos || Array.isArray(r.pedidos))
  && (!r.refazendo || (Array.isArray(r.refazendo.quem) && Array.isArray(r.refazendo.por)));
const ePendente = (p: Pendente | null) => typeof p?.terminal === "string" && Array.isArray(p.cadeia);
const ePausa = (p: PausaDoModelo | null) => typeof p?.on === "boolean" && typeof p["5 horas"] === "number" && typeof p.semana === "number";
const todos = <X,>(mapa: Record<string, X> | null, serve: (x: X | null) => boolean) => !!mapa && typeof mapa === "object" && Object.values(mapa).every(serve);
const eCopia = (c: Copia | null) => typeof c?.texto === "string" && typeof c.em === "number";
const ePedido = (p: PedidoDaCentral | null) => typeof p?.id === "string" && typeof p.visto === "number"
  && Array.isArray(p.destinos) && p.destinos.length > 0 && p.destinos.every((d) => typeof d?.codigo === "string" && typeof d.nome === "string" && Array.isArray(d.pastas) && d.pastas.every((x) => typeof x === "string"))
  && Array.isArray(p.mensagens) && p.mensagens.every((m) => typeof m?.texto === "string" && todos(m.envios, (e) => typeof e?.estado === "string"))
  && todos(p.respostas, eCopia) && todos(p.resumos, eCopia);
const estranho = <X,>(lista: X[] | null | undefined, serve: (x: X | null) => boolean) => !!lista && !(Array.isArray(lista) && lista.every(serve));
const naoEntende = (script: string) => `O ${script} devolveu dados que o Dux não entende.`;

/** Assina os eventos e só depois pergunta o que já se sabia. `parar` desfaz tudo. */
function ligar(mudou: (dados: Dados) => void): { parar(): void } & Pick<Dux, "mudarPausa" | "ligarMotor"> {
  let ligado = true;
  let dados = NADA;
  function publicar(parte: Partial<Dados> = {}) {
    if (!ligado) return;
    dados = { ...dados, ...parte, telas: telas.valores(), perguntas: perguntas.valores(), semLer: telas.semLer() + perguntas.semLer() };
    const semHerdr = semHerdrNoPC(dados);
    dados = { ...dados, semHerdr, herdrCaiu: dados.conexao?.ok === false && !semHerdr, herdrLido: semHerdr || dados.motor?.herdr_lido !== false };
    mudou(dados);
  }
  // Sem conexão, cada leitura só chamaria o `hc` para falhar.
  const pausado = (t: Terminal) => document.visibilityState === "hidden" || responde(t.address, dados) === false;
  const telas = leitorDeTelas({
    linhas: 30,
    candidato: (t, all) => t.status !== "working" && (isSide(t, all) || (daEquipe(t) && soATelaDiz(t))),
    versao: (t) => JSON.stringify(t),
    // Sem status e recém-aberto, ele ainda está desenhando a tela.
    pronta: (t) => (t.status ? 0 : (t.created_ms ?? 0) + COMECO),
    // A de um paralelo sem diálogo não interessa, e muda à toa.
    entender: (tela, t) => (daEquipe(t) || pedeAtencao(t) || onDialog(tela) ? fimDaTela(tela).join("\n") : null),
    // O hc não avisa quando um diálogo aparece na tela de quem não tem status.
    repete: true,
    pausado,
  }, publicar);
  const perguntas = leitorDeTelas({
    linhas: 60,
    candidato: (t) => isCto(t) && (t.status === "done" || t.status === "idle"),
    versao: (t) => t.status_ms ?? t.turn,
    pronta: (t) => (t.status_ms ?? 0) + FOLGA,
    entender: lastQuestion,
    soNaVez: true,
    pausado,
  }, publicar);
  function reagendar() {
    telas.reagendar();
    perguntas.reagendar();
  }
  function seguir(terminais: Terminal[]) {
    telas.seguir(terminais);
    perguntas.seguir(terminais);
  }

  /** Por modelo e campo, o que a pessoa gravou e quando: uma leitura que começou antes não traz de volta o que havia. */
  const gravadas = new Map<string, { de: unknown; para: unknown; em: number }>();
  const asPausas = ({ pausas: lidas, pausas_em }: Limites) => lidas && Object.fromEntries(Object.entries(lidas).filter(([, p]) => ePausa(p))
    .map(([modelo, p]) => [modelo, Object.fromEntries(Object.entries(p).map(([campo, valor]) => {
      const g = gravadas.get(`${modelo} ${campo}`);
      return [campo, g && valor === g.de && (pausas_em ?? 0) < g.em ? g.para : valor];
    }))])) as Record<string, PausaDoModelo>;
  const publicarLimites = (limites: Limites) => publicar({ limites: { ...limites, uso: comPausas(limites.uso, limites.pausas) } });
  const mudarPausa: Dux["mudarPausa"] = async (modelo, campo, de, para) => {
    const chave = `${modelo} ${campo}`;
    // Se esta não gravou, ou ninguém sabe, vale o que for lido.
    const gravou = await invoke<boolean>("mudar_pausa", { modelo, campo: campo === "5 horas" ? "5h" : campo, de, para }).finally(() => gravadas.delete(chave));
    if (!gravou) return false;
    gravadas.set(chave, { de, para, em: Date.now() });
    const { limites } = dados, pausa = limites?.pausas?.[modelo];
    if (limites && pausa) publicarLimites({ ...limites, pausas: { ...limites.pausas, [modelo]: { ...pausa, [campo]: para } } });
    return true;
  };

  const ligarMotor: Dux["ligarMotor"] = async (ligado) => {
    if (dados.motorPedido !== undefined) return;
    publicar({ motorPedido: ligado, naoLigou: undefined });
    const naoLigou = await invoke("ligar_motor", { ligado }).then(() => undefined, String);
    publicar({ motorPedido: undefined, naoLigou });
  };

  const receber: Record<string, (valor: never) => void> = {
    conexao(conexao: Conexao) {
      publicar({ conexao });
      reagendar();
    },
    // Antes de `terminais`: diz de quem pode ser uma lista vazia.
    motor(motor: Motor) {
      publicar({ motor });
      reagendar();
    },
    tarefas({ runs, ausentes = [], lido_em, erro }: { runs?: Run[]; ausentes?: string[]; lido_em?: number; erro?: string }) {
      if (estranho(runs, eTarefa)) return publicar({ erroTarefas: naoEntende("herdr-runs") });
      if (runs) {
        // Sem isto, `roleName` não reconhece os papéis de um modelo cadastrado.
        rememberAgents(runs[0]?.models);
        rememberRoles(runs);
        seguir(dados.terminais ?? []);
        runs = comOutras(runs);
      }
      publicar({ ...(runs && { runs: runs.filter((r) => !r.fora_do_limite), todosRuns: runs, ausentes, lidoEm: lido_em ?? null }), erroTarefas: erro ?? null });
    },
    terminais(terminais: Terminal[]) {
      seguir(terminais);
      publicar({ terminais });
    },
    limites(limites: Limites) {
      const pausas = asPausas(limites);
      if (estranho(limites.pendentes, ePendente)) {
        return publicarLimites({ ...limites, pendentes: dados.limites?.pendentes ?? null, pausas: pausas ?? dados.limites?.pausas, erro: naoEntende("herdr-uso") });
      }
      publicarLimites({ ...limites, pausas });
    },
    tirados: (tirados: Record<string, number>) => publicar({ tirados }),
    projetos: (conhecidos: string[]) => publicar({ conhecidos }),
    volta: (volta: Volta) => mesmaVolta(dados.volta, volta) || publicar({ volta }),
    // Uma que não existe deixaria todas as telas vazias.
    organizacoes: (orgs: Organizacoes) => publicar({ orgs: { ...orgs, na_tela: orgs.lista.some((o) => o.id === orgs.na_tela) ? orgs.na_tela : null } }),
    pedidos(valor: (Pedidos & { erro: string | null }) | null) {
      const { lista, rascunho, erro = null } = valor ?? {};
      if (!Array.isArray(lista) || !lista.every(ePedido) || typeof rascunho?.texto !== "string" || !Array.isArray(rascunho.para)) {
        return publicar({ erroPedidos: "O Dux recebeu pedidos que não entende." });
      }
      publicar({ pedidos: { lista, rascunho }, erroPedidos: erro });
    },
  };

  function entregar(evento: string, valor: never) {
    try {
      receber[evento](valor);
    } catch (e) {
      publicar({ erro: String(e) });
    }
  }
  const recebidos = new Set<string>();
  const desligar: (() => void)[] = [];
  async function assinar(evento: string) {
    const parar = await listen<never>(`dux://${evento}`, ({ payload }) => {
      if (!ligado) return;
      recebidos.add(evento);
      entregar(evento, payload);
    });
    if (ligado) desligar.push(parar);
    else parar();
  }
  async function comecar() {
    await Promise.all(Object.keys(receber).map(assinar));
    if (!ligado) return;
    const atual = await invoke<Record<string, never>>("estado_atual");
    for (const evento of Object.keys(receber)) {
      if (ligado && atual[evento] != null && !recebidos.has(evento)) entregar(evento, atual[evento]);
    }
  }
  document.addEventListener("visibilitychange", reagendar);
  comecar().catch((e) => publicar({ erro: String(e) }));

  const parar = () => {
    ligado = false;
    document.removeEventListener("visibilitychange", reagendar);
    desligar.forEach((parar) => parar());
    telas.parar();
    perguntas.parar();
  };
  return { parar, mudarPausa, ligarMotor };
}

const daEquipe = (t: Terminal) => isCto(t) || !!roleName(t.name);
const pedeAtencao = (t: Terminal) => t.status === "blocked" || t.status === "error";
/** Um líder volta do reinício com o `turn` de antes, e pode parar numa pergunta como um novo. */
const semComeco = (t: Terminal) => !t.status && (!t.turn || isCto(t)) && t.created_ms !== null;
/** Travado, ou bloqueado por um registro filho, que não mexe no `status_ms`: outro diálogo só muda a tela. */
const soATelaDiz = (t: Terminal) => semComeco(t) || (t.status_ms === null && pedeAtencao(t));
/** Um papel interrompido volta do reinício como um terminal vazio: ele, como um líder, só espera a pessoa com um diálogo na tela. */
const naoComecou = (t: Terminal, agora: number, { volta, telas }: Dados) =>
  t.state === "live" && semComeco(t) && agora - t.created_ms! > COMECO && daEquipe(t) && (isCto(t) || !deAntes(t, volta) || onDialog(telas.get(t.address)));

/** Esquece os pedidos que sumiram, menos os que ainda esperam o núcleo: se o mesmo voltar, continua preso. */
function soOsQueExistem(respostas: Record<string, Resposta>, { terminais, limites }: Dados): Record<string, Resposta> {
  const existem = new Set([
    ...(terminais ?? []).map((t) => idDoPedido({ chave: t.address, terminal: t, vez: null })),
    ...(limites?.pendentes ?? []).map((p) => idDoPedido({ chave: `modelo:${p.terminal}`, vez: p.em })),
  ]);
  const ficam = Object.entries(respostas).filter(([id, r]) => r.aCaminho || existem.has(id));
  return ficam.length === Object.keys(respostas).length ? respostas : Object.fromEntries(ficam);
}

/** Depois de o Herdr recomeçar, o mesmo endereço pode ser de outro líder. */
const idDoLider = (t: Terminal) => `${t.address}|${t.created_ms}`;

const Contexto = createContext<Dux | null>(null);

/** `responderDepois`, `ultimaVisita`, `emAndamento` e `memoriaRespondida`: o que o `estado_inicial` trouxe. */
export function DuxProvider({ responderDepois: inicial, ultimaVisita = null, emAndamento: salvas = [], memoriaRespondida: respondida = false, children }: {
  responderDepois: Record<string, number>;
  ultimaVisita?: number | null;
  emAndamento?: string[];
  memoriaRespondida?: boolean;
  children: ReactNode;
}) {
  const [dados, setDados] = useState(NADA);
  const [agora, setAgora] = useState(Date.now);
  const [depois, setDepois] = useState(inicial);
  // Uma hora no futuro, de um relógio que foi acertado, esconderia entregas que ninguém viu.
  const [visto, setVisto] = useState({ ultima: ultimaVisita !== null && ultimaVisita * 1000 > Date.now() ? null : ultimaVisita, emAndamento: salvas, antes: {} as Record<string, number> });
  const [abertura] = useState(() => Date.now() / 1000);
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const [escolhida, escolher] = useState<string | null>(null);
  const [lidas, setLidas] = useState<Record<string, number>>({});
  const [memoriaRespondida, setMemoriaRespondida] = useState(respondida);
  const [naoAdiou, setNaoAdiou] = useState<string>();
  const [naoTrocou, setNaoTrocou] = useState<string>();
  const [ultimaEscolha, setUltimaEscolha] = useState<UltimaEscolha | null>(null);
  const [repeticao, setRepeticao] = useState<Repeticao | null>(null);
  const lembrarEscolha = useCallback((u: UltimaEscolha | null) => {
    setUltimaEscolha(u);
    // O resultado sai com a próxima escolha; o que está a caminho, não.
    if (u) setRepeticao((r) => (r?.resultado ? null : r));
  }, []);
  const [respostas, setRespostas] = useState<Record<string, Resposta>>({});
  // As mesmas, mas na hora, sem esperar o React: um segundo clique poderia responder ao pedido seguinte.
  const jaRespostas = useRef(respostas);
  /** Por `idDoLider`: `true` enquanto ele volta, ou por que não voltou. */
  const [voltas, setVoltas] = useState<Record<string, true | string>>({});
  const jaVoltas = useRef(voltas);
  const guardarVoltas = useCallback((novas: Record<string, true | string>) => setVoltas(jaVoltas.current = novas), []);
  const guardar = useCallback((novas: Record<string, Resposta>) => setRespostas(jaRespostas.current = novas), []);

  const nucleo = useRef<ReturnType<typeof ligar>>(null);
  useEffect(() => {
    const ligacao = nucleo.current = ligar((novos) => {
      setDados(novos);
      guardar(soOsQueExistem(jaRespostas.current, novos));
      setAgora(Date.now());
    });
    const relogio = setInterval(() => setAgora(Date.now()), RELOGIO);
    return () => {
      clearInterval(relogio);
      ligacao.parar();
    };
  }, [guardar]);

  const salvarAdiar = useCallback((comando: string, dados: InvokeArgs) => invoke<void>(comando, dados).then(() => setNaoAdiou(undefined), (e) => {
    setNaoAdiou(String(e));
    throw e;
  }), []);
  const responderDepois = useCallback(async ({ chave, vez }: ItemEspera) => {
    if (vez === null) return;
    setDepois((d) => ({ ...d, [chave]: vez }));
    await salvarAdiar("responder_depois", { chave, numero: vez });
  }, [salvarAdiar]);
  const trazerDeVolta = useCallback(async ({ chave }: ItemEspera) => {
    setDepois(({ [chave]: _, ...outros }) => outros);
    await salvarAdiar("trazer_de_volta", { chave });
  }, [salvarAdiar]);

  const escrever = useCallback(async (item: ItemEspera, mandar: () => Promise<Resposta>) => {
    const id = idDoPedido(item);
    if (jaRespostas.current[id]?.preso) return;
    guardar({ ...jaRespostas.current, [id]: { preso: true, texto: "Enviando…", aCaminho: true } });
    const resposta = await mandar();
    guardar({ ...jaRespostas.current, [id]: resposta });
  }, [guardar]);

  const retomarLider = useCallback(async (t: Terminal) => {
    const id = idDoLider(t);
    if (jaVoltas.current[id] === true) return;
    guardarVoltas({ ...jaVoltas.current, [id]: true });
    try {
      await invoke("retomar_lider", { terminal: t.address, createdMs: t.created_ms });
      // A resposta pode chegar antes da lista com o agente: sem a folga, ele passaria por "não voltou".
      await new Promise((r) => setTimeout(r, FOLGA));
      const { [id]: _, ...outras } = jaVoltas.current;
      guardarVoltas(outras);
    } catch (e) {
      guardarVoltas({ ...jaVoltas.current, [id]: String(e) });
    }
  }, [guardarVoltas]);

  const ler = useCallback((novas: Record<string, number>) => setLidas((l) => ({ ...l, ...novas })), []);
  const escolherOrganizacao = useCallback((id: string | null, avisar?: boolean) => invoke<void>("escolher_organizacao", { id }).then(() => setNaoTrocou(undefined), (e) => {
    setNaoTrocou(avisar ? String(e) : undefined);
    throw e;
  }), []);
  const mudarPausa = useCallback<Dux["mudarPausa"]>((...mudanca) => nucleo.current!.mudarPausa(...mudanca), []);
  const ligarMotor = useCallback<Dux["ligarMotor"]>((ligado) => nucleo.current!.ligarMotor(ligado), []);
  const abrirCartao = useCallback((chave: string, aberto: boolean) => setAbertos((a) => ({ ...a, [chave]: aberto })), []);
  const responderMemoria = useCallback(() => {
    setMemoriaRespondida(true);
    invoke("responder_memoria").catch(() => {});
  }, []);

  const comAgente = useRef(new Set<string>());
  const dux = useMemo<Dux>(() => {
    const all = dados.terminais ?? [];
    const pendentes = dados.limites?.pendentes ?? [];
    const travados = new Set(all.filter((t) => naoComecou(t, agora, dados)).map((t) => t.address));
    const projetos = (dados.runs ?? []).filter((r) => !r.archived).map((r) => r.project || r.folder);
    const pastas = [...dados.conhecidos, ...projetos, ...lideresVivos(all).map(pastaDe)];
    const lideres = lideresComNome(dados.runs ?? [], all, pastas);
    const lista = (terminais: Terminal[], adiados: Record<string, number>) =>
      esperando(terminais, pendentes, travados, dados.telas, dados.perguntas, adiados, projetos, dados.limites?.uso, lideres, pastas);
    const semAdiar = lista(all, {}), comAdiar = lista(all, depois);
    const ficou = semAdiar.filter(({ chave }) => !comAdiar.some((i) => i.chave === chave));
    const comPedido = new Set(semAdiar.flatMap((i) => i.terminal?.address ?? []));
    // Com o núcleo parado, todos ficam sem agente: quem tinha um não deixou de voltar, só não se sabe dele.
    all.filter((t) => t.status).forEach((t) => comAgente.current.add(idDoLider(t)));
    const naoSei = (t: Terminal) => responde(t.address, dados) === false && comAgente.current.has(idDoLider(t));
    const retomando = new Set(all.filter((t) => voltas[idDoLider(t)] === true).map((t) => t.address));
    const ctx: ContextoTarefa = {
      esperando: comPedido, adiados: new Set(ficou.flatMap((i) => i.terminal?.address ?? [])), semAgente: semAgente(all.filter((t) => !naoSei(t)), comPedido, dados.volta, retomando, agora), pendentes, uso: dados.limites?.uso, agora: agora / 1000,
      perguntas: perguntasDosPedidos(semAdiar),
    };
    const abertas = (dados.runs ?? []).filter((r) => !r.archived);
    const emAndamento = abertas.filter((r) => estadoTarefa(r, all, ctx).estado !== "Entregue").map((r) => r.dir);
    const desde = visto.ultima ?? abertura - 86_400;
    // Também as que vieram de uma visita anterior sem ser lidas: a hora delas já é de antes de `desde`.
    const naoLidas = Object.fromEntries(abertas.filter((r) => !emAndamento.includes(r.dir)).flatMap((r) => {
      const [ultimo] = retornos([r], desde, ctx.agora, visto.antes), em = ultimo?.em ?? 0;
      return (ultimo?.novo || visto.emAndamento.includes(r.dir)) && !(lidas[r.dir] >= em) ? [[r.dir, em]] : [];
    }));
    // Uma tarefa segurada se responde sem o Herdr.
    const aVista = (itens: ItemEspera[]) => itens.filter((i) => !i.terminal || responde(i.terminal.address, dados) !== false);
    // O filtro só vem agora: com menos do que tudo, os nomes, as cores e os estados mudariam com a organização.
    const { orgs } = dados;
    const orgDe = new Map([...comAdiar, ...ficou].map((i) => [i, orgDoItem(i, dados.runs ?? [], all, orgs)]));
    const daTela = (itens: ItemEspera[]) => itens.filter((i) => naTela(orgDe.get(i)!, orgs));
    const esperam = aVista(comAdiar), paraDepois = aVista(ficou), esperamFora: Record<string, number> = {};
    for (const i of esperam) {
      const org = orgDe.get(i)!;
      if (!naTela(org, orgs)) esperamFora[org] = (esperamFora[org] ?? 0) + 1;
    }
    return {
      ...dados,
      agora,
      leuTudo: leu("", dados) && leu("d1", dados),
      lendoAgentes: (!dados.herdrLido && dados.conexao?.ok !== false) || (dados.motor?.lido === false && dados.motor.erro === null),
      ligarMotor,
      travados,
      itens: daTela(esperam),
      todosItens: [...esperam, ...paraDepois],
      esperamFora,
      projetos,
      pastas,
      lideres,
      lideresDaTela: lideres.filter((l) => naTela(orgDoLider(l.terminal, dados.runs ?? [], all, orgs), orgs)),
      escolherOrganizacao,
      naoTrocou,
      adiados: daTela(paraDepois),
      ctx,
      responderDepois,
      trazerDeVolta,
      naoAdiou,
      respostas,
      escrever,
      ultimaEscolha,
      lembrarEscolha,
      repeticao,
      setRepeticao,
      retomarLider,
      retomando,
      naoVoltou: Object.fromEntries(all.flatMap((t) => {
        const motivo = voltas[idDoLider(t)];
        return typeof motivo === "string" ? [[t.address, motivo]] : [];
      })),
      ...visto,
      desde,
      naTela: { ate: dados.lidoEm, emAndamento: [...emAndamento, ...Object.keys(naoLidas)] },
      async marcarVisto() {
        // A hora é uma só para todas as organizações: o que a pessoa não viu nas outras vai como por terminar.
        const fora = abertas.filter((r) => !pastaNaTela(r.project || r.folder, orgs)).map((r) => r.dir);
        const ficam = [...emAndamento, ...fora.filter((dir) => dir in naoLidas)];
        // shortcut: só nesta sessão. Com o Dux aberto de novo, elas continuam na lista, mas sem o "Novo"; para guardar, `marcar_visto` teria de levar a hora de cada uma.
        const antes = Object.fromEntries(fora.filter((dir) => ficam.includes(dir)).map((dir) => [dir, visto.antes[dir] ?? desde]));
        setVisto({ ultima: await invoke<number>("marcar_visto", { ate: dados.lidoEm, emAndamento: ficam }), emAndamento: ficam, antes });
      },
      naoLidas,
      ler,
      escolhida,
      escolher,
      abertos,
      abrirCartao,
      memoriaRespondida,
      responderMemoria,
      mudarPausa,
      ...acoesDosPedidos,
    };
  }, [dados, agora, depois, responderDepois, trazerDeVolta, naoAdiou, respostas, escrever, ultimaEscolha, lembrarEscolha, repeticao, voltas, retomarLider, visto, abertura, lidas, ler, escolhida, abertos, abrirCartao, memoriaRespondida, responderMemoria, mudarPausa, ligarMotor, escolherOrganizacao, naoTrocou]);

  // Um motivo de antes não vale para um líder que voltou, ou que está voltando, e parou de novo. Um que esta tela ainda não mostrou fica.
  useEffect(() => {
    const paradas = new Set((dux.terminais ?? []).filter((t) => dux.ctx.semAgente!.get(t.address) === "não voltou").map(idDoLider));
    const ficam = Object.entries(jaVoltas.current).filter(([id, volta]) => volta === true || volta !== voltas[id] || paradas.has(id));
    if (ficam.length < Object.keys(jaVoltas.current).length) guardarVoltas(Object.fromEntries(ficam));
  }, [dux, voltas, guardarVoltas]);

  return <Contexto value={dux}>{children}</Contexto>;
}

export function useDux(): Dux {
  const dux = useContext(Contexto);
  if (!dux) throw new Error("useDux só funciona dentro do DuxProvider");
  return dux;
}

/** Sem as tarefas de um líder cujo motor ainda não disse quem tem: elas pareceriam paradas, e ele, fechado. */
const comMotorLido = (runs: Run[], dux: Pick<Dux, "terminais" | "motor" | "herdrLido">) => (dux.terminais ? runs.filter((r) => r.archived || leu(r.cto?.address ?? "", dux)) : runs);

/** Os times de todas as organizações, na ordem da tela. Sem os terminais, toda tarefa em andamento pareceria parada, e todo líder, fechado. */
export function useTodosTimes(): Time[] | null {
  const { runs, terminais, motor, herdrLido, lendoAgentes, desde, ctx, emAndamento, tirados, pastas, antes } = useDux();
  return useMemo(() => (runs && terminais && !lendoAgentes ? times(comMotorLido(runs, { terminais, motor, herdrLido }), terminais, desde, ctx, emAndamento, tirados, pastas, antes) : null), [runs, terminais, motor, herdrLido, lendoAgentes, desde, ctx, emAndamento, tirados, pastas, antes]);
}

/**
 * Os cartões da Central, com um líder ou uma tarefa da organização da tela. Se falta o que não deu para ler, com o que já se sabe: um pedido não some da tela.
 * `lugares`: ver `cartoesDePedido`.
 */
export function useCartoesDePedido(lugares?: Record<string, number>) {
  const { pedidos, todosRuns, terminais, motor, herdrLido, lendoAgentes, erroTarefas, conexao, ctx, lideres, pastas, orgs } = useDux();
  return useMemo(() => {
    const lidos = todosRuns ?? (erroTarefas === null ? null : []), all = terminais ?? (conexao?.ok === false ? [] : null);
    if (!pedidos || !lidos || !all || (terminais && lendoAgentes)) return null;
    const runs = comMotorLido(lidos, { terminais, motor, herdrLido });
    const { abertos, concluidos } = cartoesDePedido(pedidos.lista, runs, all, ctx, lugares, lideres, pastas);
    const abertas = runs.filter((r) => !r.fora_do_limite);
    // A pasta que recebeu só conta sem líder e sem tarefa: ele pode comandar o time de outra.
    const daTela = ({ partes }: CartaoPedido) => partes.some(({ destino, lider, runs: dele }) => dele.some((r) => pastaNaTela(r.project || r.folder, orgs))
      || (lider ? naTela(orgDoLider(lider, abertas, all, orgs), orgs) : !dele.length && pastaNaTela(destino.pastas[0], orgs)));
    return { abertos: abertos.filter(daTela), concluidos: concluidos.filter(daTela) };
  }, [pedidos, todosRuns, terminais, motor, herdrLido, lendoAgentes, erroTarefas, conexao, ctx, lugares, lideres, pastas, orgs]);
}
