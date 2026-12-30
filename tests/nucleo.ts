import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act } from "@testing-library/react";
import { conferidos, papeisLidos, soPessoal } from "./exemplos";

type Dados = Record<string, unknown>;

export const conectado = { ok: true, erro: null };
export const semTarefas = { runs: [] };
export const semLimites = { uso: {}, pendentes: [], pausas: {}, erro: null };
/** O `estado_atual` de um Dux que já leu tudo e não achou nada. */
export const tudoLido = { conexao: conectado, terminais: [], tarefas: semTarefas, limites: semLimites, projetos: [], volta: { rodando: false, ate_ms: 0, erro: null, nucleo_ms: null }, organizacoes: soPessoal };

/** O que as telas leem assim que aparecem: os papéis, os modelos e os times. */
const PADRAO: Record<string, unknown> = { papeis_dos_times: papeisLidos(), modelos: [], conferir_modelos: conferidos([]), equipes: [], projetos_tirados: [] };

/** O Tauri falso: `respostas` por comando (valor ou função, que pode mudar no meio do teste), e tudo o que foi chamado. */
export function nucleoFalso(respostas: Record<string, unknown> = {}) {
  const chamadas: [string, Dados][] = [];
  let assinaturas = 0;
  let limites = (respostas.estado_atual as Dados | undefined)?.limites;
  mockIPC((comando, dados) => {
    chamadas.push([comando, dados as Dados]);
    // Como no núcleo: reler só as pausas traz os `limites` de novo, com o mesmo `erro` se ele é de outra leitura.
    if (comando === "tentar_de_novo" && (dados as Dados).qual === "pausas" && !respostas.tentar_de_novo && limites) void emit("dux://limites", limites);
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
    emitir: (evento: string, valor: unknown) => act(async () => {
      if (evento === "limites") limites = valor;
      await emit(`dux://${evento}`, valor);
    }),
  };
}
