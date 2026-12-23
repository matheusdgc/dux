import { Orientation, type AddPanelPositionOptions, type DockviewApi, type IDockviewPanel, type SerializedDockview } from "dockview-react";
import type { Terminal } from "../tipos";

/** Os tipos de bloco e o nome de cada um na tela. */
export const BLOCOS = {
  esperando: "Esperando você",
  times: "Times",
  limites: "Limites",
  aparencia: "Aparência",
  relatorio: "Relatório",
  terminal: "Terminal",
} as const;

export type TipoBloco = keyof typeof BLOCOS;

export const tituloDoTerminal = (nome: string) => `${BLOCOS.terminal}: ${nome}`;

/** Os do arranjo inicial. */
const INICIAIS = ["esperando", "times", "limites"] as const;

/** Os blocos de que só existe um, na ordem do menu. O id do painel é o próprio tipo. */
export const UNICOS = [...INICIAIS, "aparencia"] as const;

/** Quem um bloco de terminal mostra: o endereço sozinho pode passar a ser de outro agente. */
export interface AlvoTerminal {
  terminal: string;
  nome: string | null;
  created_ms: number | null;
}

/** "QA, Busca de produtos" e "loja (CTO)": o nome que a tarefa tem em Times. */
export interface AlvoRelatorio {
  caminho: string;
  titulo: string;
  /** Falta num arranjo guardado por uma versão antiga. */
  time?: string;
}

export const alvoDe = (t: Terminal): AlvoTerminal => ({ terminal: t.address, nome: t.name, created_ms: t.created_ms });

/** Abre um bloco, ou mostra o que já está aberto: um relatório por caminho e um terminal por agente. */
export interface AbrirBloco {
  (tipo: (typeof UNICOS)[number]): void;
  (tipo: "relatorio", params: AlvoRelatorio): void;
  (tipo: "terminal", params: AlvoTerminal): void;
}

/** Esperando você e, embaixo, Limites; à direita, Times. As medidas valem como proporção. */
export function arranjoInicial(): SerializedDockview {
  const [esquerda, direita, height] = [500, 800, 800];
  const folha = (tipo: TipoBloco, size: number) => ({ type: "leaf" as const, size, data: { id: tipo, views: [tipo], activeView: tipo } });
  return {
    grid: {
      orientation: Orientation.HORIZONTAL,
      width: esquerda + direita,
      height,
      root: {
        type: "branch",
        size: height,
        data: [
          { type: "branch", size: esquerda, data: [folha("esperando", 560), folha("limites", 240)] },
          folha("times", direita),
        ],
      },
    },
    panels: Object.fromEntries(
      INICIAIS.map((tipo) => [tipo, { id: tipo, contentComponent: tipo, title: BLOCOS[tipo] }]),
    ),
    activeGroup: "esperando",
  };
}

/** Cada um volta para o lado dele. Relatórios, terminais e a aparência dividem a coluna da direita, para não cobrir as listas. */
function lugar(api: DockviewApi, tipo: TipoBloco): AddPanelPositionOptions {
  const [esperando, limites] = [api.getPanel("esperando"), api.getPanel("limites")];
  const vizinho = api.panels.find(({ id }) => id === "aparencia" || id.startsWith("relatorio:") || id.startsWith("terminal:"));
  // O arranjo inicial já foi uma pilha, com ele no alto.
  const times = api.getPanel("times"), pilha = api.toJSON().grid.orientation === Orientation.VERTICAL;
  if (tipo === "esperando" && times && pilha) return { referencePanel: times, direction: "above" };
  if (tipo === "esperando") return limites ? { referencePanel: limites, direction: "above" } : { direction: "left" };
  if (tipo === "limites") return esperando ? { referencePanel: esperando, direction: "below" } : { direction: "left" };
  if (tipo === "times") return vizinho ? { referencePanel: vizinho, direction: "left" } : { direction: "right" };
  return vizinho ? { referencePanel: vizinho, direction: "within" } : { direction: "right" };
}

export function abrir(
  api: DockviewApi,
  tipo: TipoBloco,
  params: Partial<AlvoRelatorio & AlvoTerminal> = {},
): IDockviewPanel {
  const { caminho, titulo, terminal, nome, created_ms } = params;
  const chave = caminho ?? (terminal && `${terminal}:${created_ms}`);
  const id = chave === undefined ? tipo : `${tipo}:${chave}`;
  const aberto = api.getPanel(id);
  if (aberto) {
    aberto.api.setActive();
    return aberto;
  }
  const title = titulo ?? (nome ? tituloDoTerminal(nome) : BLOCOS[tipo]);
  return api.addPanel({ id, component: tipo, title, params, position: lugar(api, tipo) });
}

const PONTAS = { left: "esquerda", right: "direita" } as const;

/** Leva um bloco para uma ponta da janela, numa coluna só dele. Diz o que houve. */
export function mover(api: DockviewApi, painel: IDockviewPanel, lado: keyof typeof PONTAS): string {
  const { orientation, root } = api.toJSON().grid;
  const colunas = orientation === Orientation.HORIZONTAL && Array.isArray(root.data) ? root.data : [root];
  const { data } = colunas[lado === "left" ? 0 : colunas.length - 1];
  if (!Array.isArray(data) && data.views.join() === painel.id) return `${painel.title}: já está na ponta ${PONTAS[lado]}.`;
  painel.api.moveTo({ group: api.addGroup({ direction: lado }) });
  return `${painel.title}: foi para a ponta ${PONTAS[lado]}.`;
}

const PASSO = 80;

/** Um passo mais largo (1) ou mais estreito (-1). Diz a largura nova, ou que não dá. */
export function alargar(api: DockviewApi, { title, group }: IDockviewPanel, sinal: 1 | -1): string {
  const antes = group.width;
  group.api.setSize({ width: antes + sinal * PASSO });
  if (group.width === antes) return `${title}: não dá para ficar mais ${sinal > 0 ? "largo" : "estreito"}.`;
  return `${title}: ${Math.round((group.width * 100) / api.width)}% da largura.`;
}
