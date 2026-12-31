import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act } from "@testing-library/react";
import { conferidos, papeisLidos, soPessoal } from "./exemplos";

type Dados = Record<string, unknown>;

export const conectado = { ok: true, erro: null };
export const semTarefas = { runs: [] };
export const semLimites = { uso: {}, pendentes: [], pausas: {}, pausas_em: 0, erro: null, erro_pausas: null };
/** O `estado_atual` de um Dux que já leu tudo e não achou nada. */
export const tudoLido = { conexao: conectado, terminais: [], tarefas: semTarefas, limites: semLimites, projetos: [], volta: { rodando: false, ate_ms: 0, erro: null, nucleo_ms: null }, motor: { ligado: false, erro: null, lido: true, herdr_lido: true }, organizacoes: soPessoal };

/** O que as telas leem assim que aparecem: os papéis, os modelos e os times. */
const PADRAO: Record<string, unknown> = { papeis_dos_times: papeisLidos(), modelos: [], conferir_modelos: conferidos([]), equipes: [], projetos_tirados: [], tem_memoria: true, ler_memoria: { estado: "funcionando", versao: "3.8.4", esperando: 0 } };

/** O Tauri falso: `respostas` por comando (valor ou função, que pode mudar no meio do teste), e tudo o que foi chamado. */
export function nucleoFalso(respostas: Record<string, unknown> = {}) {
  const chamadas: [string, Dados][] = [];
  let assinaturas = 0;
  mockIPC((comando, dados) => {
    chamadas.push([comando, dados as Dados]);
    const resposta = respostas[comando] ?? PADRAO[comando];
    return typeof resposta === "function" ? resposta(dados) : (resposta ?? null);
  }, { shouldMockEvents: true });
  const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, d?: Dados): Promise<unknown> } }).__TAURI_INTERNALS__;
  const invocar = tauri.invoke;
  tauri.invoke = (comando, dados) => {
    if (comando === "plugin:event|listen") assinaturas++;
    if (comando === "plugin:event|unlisten") assinaturas--;
    return invocar(comando, dados);
  };
  return {
    respostas,
    chamadas,
    /** Os argumentos de cada chamada de um comando. */
    de: (comando: string) => chamadas.filter(([c]) => c === comando).map(([, dados]) => dados),
    /** Quantas estão de pé agora. */
    assinaturas: () => assinaturas,
    emitir: (evento: string, valor: unknown) => act(async () => { await emit(`dux://${evento}`, valor); }),
  };
}
