import { Orientation, type AddPanelPositionOptions, type DockviewApi, type IDockviewPanel, type SerializedDockview } from "dockview-react";
import type { Terminal } from "../tipos";

/** Os tipos de bloco e o nome de cada um na tela. */
export const BLOCOS = {
  central: "Central",
  esperando: "Esperando você",
  times: "Times",
  mapa: "Mapa",
  limites: "Limites",
  configuracoes: "Configurações",
  relatorio: "Relatório",
  terminal: "Terminal",
} as const;

export type TipoBloco = keyof typeof BLOCOS;

export const tituloDoTerminal = (nome: string) => `${BLOCOS.terminal}: ${nome}`;

/** Os blocos de que só existe um, na ordem do menu. O id do painel é o próprio tipo. */
export const UNICOS = ["central", "esperando", "times", "mapa", "limites", "configuracoes"] as const;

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

/** Os que dividem a mesma área, na ordem das abas. */
const CENTRO = ["central", "times", "mapa"] as const;
const doCentro = (tipo: TipoBloco) => CENTRO.some((id) => id === tipo);

/** A Central na frente e, atrás, Times, onde se responde a quem espera, e o Mapa. Os limites estão no menu lateral. */
export function arranjoInicial(): SerializedDockview {
  const [width, height] = [1000, 800];
  return {
    grid: {
      orientation: Orientation.HORIZONTAL,
      width,
      height,
      root: { type: "branch", size: height, data: [{ type: "leaf", size: width, data: { id: "central", views: [...CENTRO], activeView: "central" } }] },
    },
    panels: Object.fromEntries(CENTRO.map((id) => [id, { id, contentComponent: id, title: BLOCOS[id] }])),
    activeGroup: "central",
  };
}

/** Até a 0.6.0, Configurações era o bloco Aparência: num arranjo de antes, ele abre no lugar dela, do mesmo tamanho. */
export function semAparencia(salvo: unknown): unknown {
  if (!(salvo as Partial<SerializedDockview> | null)?.panels?.aparencia) return salvo;
  const id = "configuracoes", novo = (antes: unknown) => (antes === "aparencia" ? id : antes);
  // Os `views` e o `activeView` de cada grupo, também dos soltos numa janela, são os ids dos painéis.
  const lido = JSON.parse(JSON.stringify(salvo), (chave, valor) => (chave === "views" && Array.isArray(valor) ? valor.map(novo) : chave === "activeView" ? novo(valor) : valor));
  const panels = Object.entries<object>(lido.panels).map(([de, painel]) => (de === "aparencia" ? [id, { ...painel, id, contentComponent: id, title: BLOCOS[id] }] : [de, painel]));
  return { ...lido, panels: Object.fromEntries(panels) };
}

/** Quanto da largura toma uma coluna que se abre ao lado do `CENTRO`. */
const COLUNA = 0.35;
/** A de Configurações: na janela de sempre, a lista das seções cabe ao lado delas. */
const COLUNA_LARGA = 0.6;

/** Cada um volta para o lado dele. Relatórios, terminais e Configurações dividem a coluna da direita, para não cobrir as listas. */
function lugar(api: DockviewApi, tipo: TipoBloco): AddPanelPositionOptions {
  const [esperando, limites] = [api.getPanel("esperando"), api.getPanel("limites")];
  const vizinho = api.panels.find(({ id }) => id === "configuracoes" || id.startsWith("relatorio:") || id.startsWith("terminal:"));
  // O arranjo inicial já foi uma pilha, com ele no alto.
  const times = api.getPanel("times"), pilha = api.toJSON().grid.orientation === Orientation.VERTICAL;
  if (tipo === "esperando" && times && pilha) return { referencePanel: times, direction: "above" };
  if (tipo === "esperando") return limites ? { referencePanel: limites, direction: "above" } : { direction: "left" };
  if (tipo === "limites") return esperando ? { referencePanel: esperando, direction: "below" } : { direction: "left" };
  const par = doCentro(tipo) && CENTRO.map((id) => api.getPanel(id)).find(Boolean);
  if (par) return { referencePanel: par, direction: "within" };
  if (doCentro(tipo)) return vizinho ? { referencePanel: vizinho, direction: "left" } : { direction: "right" };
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
  const position = lugar(api, tipo);
  // Num grupo que já existe, a largura é a que a pessoa deixou.
  const nova = !("referencePanel" in position) && !doCentro(tipo);
  return api.addPanel({ id, component: tipo, title, params, position, initialWidth: nova ? api.width * (tipo === "configuracoes" ? COLUNA_LARGA : COLUNA) : undefined });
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
