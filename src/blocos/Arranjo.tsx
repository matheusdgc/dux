import {
  DockviewReact,
  type DockviewApi,
  type DockviewMessages,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewPanel,
  type IDockviewPanelProps,
  type SerializedDockview,
} from "dockview-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type FunctionComponent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import "dockview-react/dist/styles/dockview.css";
import logoClaro from "../../marca/SVG/Dux-Horizontal-Claro.svg";
import logoEscuro from "../../marca/SVG/Dux-Horizontal-Escuro.svg";
import { BlocoAparencia } from "./Aparencia";
import "./arranjo.css";
import { BotaoAtualizar, useAtualizacao, Versao } from "./Atualizacao";
import { Amparo, Aviso, Botao } from "./comum";
import { EsperandoVoce } from "./EsperandoVoce";
import { Limites } from "./Limites";
import { Relatorio } from "./Relatorio";
import { BlocoTerminal } from "./Terminal";
import { Times } from "./Times";
import { abrir, alargar, arranjoInicial, BLOCOS, mover, UNICOS, type AbrirBloco, type TipoBloco } from "./registro";

interface ControleArranjo {
  /** Abre, ou mostra o que já está aberto, e leva o foco para ele. */
  abrirBloco: AbrirBloco;
}

const Contexto = createContext<ControleArranjo | null>(null);

/** Abre blocos de dentro de qualquer bloco. */
export function useArranjo(): ControleArranjo {
  const controle = useContext(Contexto);
  if (!controle) throw new Error("useArranjo só funciona dentro do Arranjo");
  return controle;
}

/** Um bloco que quebra diz isso no lugar dele, e os outros seguem. */
function amparado(Bloco: FunctionComponent<IDockviewPanelProps>) {
  const falhou = (erro: string, tentar: () => void) => (
    <div className="bloco"><Aviso titulo="Este bloco falhou." erro={erro} tentar={tentar} /></div>
  );
  return (props: IDockviewPanelProps) => <Amparo falhou={falhou}><Bloco {...props} /></Amparo>;
}

const COMPONENTES: Record<TipoBloco, FunctionComponent<IDockviewPanelProps>> = {
  esperando: amparado(EsperandoVoce),
  times: amparado(Times),
  limites: amparado(Limites),
  aparencia: amparado(BlocoAparencia),
  relatorio: amparado(Relatorio),
  terminal: amparado(BlocoTerminal),
};

/** As cores e medidas dele estão no arranjo.css. */
const TEMA: DockviewTheme = { name: "dux", className: "dockview-theme-dux" };

/** O que o dockview diz a leitores de tela; o padrão dele é em inglês. */
const MENSAGENS: Partial<DockviewMessages> = {
  panelOpened: (titulo) => `${titulo}: aberto`,
  panelClosed: (titulo) => `${titulo}: fechado`,
  groupFloated: (titulo) => `${titulo}: solto numa janela`,
  groupDocked: (titulo) => `${titulo}: encaixado`,
  closeTab: (titulo) => `Fechar ${titulo}`,
  closeTabPlain: () => "Fechar",
};

/** A etiqueta que segue o mouse ao arrastar um grupo inteiro; a padrão também é em inglês. */
function etiquetaDoGrupo() {
  const element = document.createElement("div");
  element.className = "etiqueta-grupo";
  return {
    element,
    init: ({ group }: { group: { size: number } }) => {
      element.textContent = `Blocos: ${group.size}`;
    },
  };
}

/** Num terminal, o foco vai para a aba: no campo de digitação, a tecla seguinte já seria do agente. */
function focar({ view }: IDockviewPanel) {
  const painel = view.content.element.closest<HTMLElement>("[role=tabpanel]");
  const aba = view.contentComponent === "terminal" && document.getElementById(painel?.getAttribute("aria-labelledby") ?? "");
  (aba || painel?.querySelector<HTMLElement>(".ajuste :checked") || painel)?.focus();
}

const PASSOS: [string, (api: DockviewApi, painel: IDockviewPanel) => string][] = [
  ["Mover para a esquerda", (api, painel) => mover(api, painel, "left")],
  ["Mover para a direita", (api, painel) => mover(api, painel, "right")],
  ["Mais largo", (api, painel) => alargar(api, painel, 1)],
  ["Mais estreito", (api, painel) => alargar(api, painel, -1)],
];

function Menu({ api, voltarAoInicial, atualizacao }: { api?: DockviewApi; voltarAoInicial(): void; atualizacao: ReturnType<typeof useAtualizacao> }) {
  const { abrirBloco } = useArranjo();
  const [feito, setFeito] = useState<string>();
  const [, reler] = useState({});
  // O `popover` do navegador cuida do foco, do Esc e do clique fora.
  const item = { type: "button", popoverTarget: "menu-blocos", popoverTargetAction: "hide" } as const;
  return (
    <>
      <button type="button" popoverTarget="menu-blocos">
        Blocos
      </button>
      {/* Ao abrir, a lista dos blocos é a de agora. */}
      <div id="menu-blocos" popover="auto" onBeforeToggle={() => { setFeito(undefined); reler({}); }}>
        <ul>
          {UNICOS.map((tipo) => (
            <li key={tipo}>
              <button {...item} onClick={() => abrirBloco(tipo)}>
                {BLOCOS[tipo]}
              </button>
            </li>
          ))}
          <li>
            <button {...item} onClick={voltarAoInicial}>
              Voltar ao arranjo inicial
            </button>
          </li>
        </ul>
        {/* O que o dockview só faz arrastando com o mouse. */}
        <details>
          <summary>Mover e redimensionar</summary>
          <p aria-live="polite">{feito}</p>
          <ul>
            {/* Por `id`: a ordem do dockview muda a cada passo, e o botão em uso sairia do lugar. */}
            {api && [...api.panels].sort((a, b) => (a.id < b.id ? -1 : 1)).map((painel) => (
              <li key={painel.id}>
                <p>{painel.title}</p>
                <div className="botoes">
                  {PASSOS.map(([nome, dar]) => <Botao key={nome} nome={nome} de={painel.title ?? ""} aoClicar={() => setFeito(dar(api, painel))} />)}
                </div>
              </li>
            ))}
          </ul>
        </details>
        <Versao {...atualizacao} />
      </div>
    </>
  );
}

/** O dockview fecha o bloco da aba também com Backspace, e não deixa desligar: quem abre um terminal e já digita o perderia. Delete continua. */
function semBackspace(e: KeyboardEvent) {
  if (e.key === "Backspace" && (e.target as Element).matches("[role=tab]")) e.stopPropagation();
}

export function Arranjo({ salvo, aoMudar }: { salvo: unknown | null; aoMudar(arranjo: unknown): void }) {
  const [api, setApi] = useState<DockviewApi>();
  /** O arranjo de antes de voltar ao inicial; se foram duas vezes, o de antes da primeira. */
  const [antes, setAntes] = useState<SerializedDockview>();
  const atualizacao = useAtualizacao();
  const cabecalho = useRef<HTMLElement>(null);
  const avisar = useRef(aoMudar);
  useEffect(() => {
    avisar.current = aoMudar;
  }, [aoMudar]);

  const controle = useMemo<ControleArranjo>(
    () => ({
      abrirBloco: (tipo: TipoBloco, params?: object) => {
        if (!api) return;
        setAntes(undefined);
        // Já desenhado, para o foco ter onde cair.
        focar(flushSync(() => abrir(api, tipo, params)));
      },
    }),
    [api],
  );
  function voltarAoInicial() {
    setAntes(antes ?? api?.toJSON());
    api?.fromJSON(arranjoInicial());
  }
  function desfazer() {
    api?.fromJSON(antes!);
    setAntes(undefined);
    // Este botão some com o aviso.
    cabecalho.current?.querySelector<HTMLElement>("[popovertarget]")?.focus();
  }

  function aoPronto({ api }: DockviewReadyEvent) {
    api.updateOptions({ createGroupDragGhostComponent: etiquetaDoGrupo });
    api.onDidLayoutChange(({ reasons }) => {
      // Só a contagem no título de um bloco: não há arranjo novo para guardar.
      if (reasons.size === 1 && reasons.has("panelTitle")) return;
      avisar.current(api.toJSON());
    });
    try {
      api.fromJSON((salvo ?? arranjoInicial()) as SerializedDockview);
    } catch {
      // Um arranjo estragado, ou com um bloco que esta versão não tem.
      api.fromJSON(arranjoInicial());
    }
    setApi(api);
  }

  return (
    <Contexto value={controle}>
      <div className="arranjo" onKeyDownCapture={semBackspace}>
        <header ref={cabecalho}>
          <h1>
            <span className="so-leitor">Dux</span>
            {/* O CSS mostra o do tema. */}
            <img className="claro" src={logoClaro} alt="" />
            <img className="escuro" src={logoEscuro} alt="" />
          </h1>
          <div aria-live="polite">
            {antes && <>Arranjo inicial aplicado. <Botao nome="Desfazer" de="arranjo inicial" aoClicar={desfazer} /></>}
            {atualizacao.baixando && " No fim, o Dux fecha e abre de novo. Os agentes continuam."}
            {atualizacao.falha && ` ${atualizacao.falha}`}
          </div>
          <BotaoAtualizar {...atualizacao} />
          <button type="button" onClick={() => controle.abrirBloco("aparencia")}>{BLOCOS.aparencia}</button>
          <Menu api={api} voltarAoInicial={voltarAoInicial} atualizacao={atualizacao} />
        </header>
        <DockviewReact
          components={COMPONENTES}
          messages={MENSAGENS}
          onReady={aoPronto}
          theme={TEMA}
        />
      </div>
    </Contexto>
  );
}
