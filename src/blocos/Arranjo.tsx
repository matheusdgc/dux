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
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FunctionComponent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import "dockview-react/dist/styles/dockview.css";
import { AbrirLiderProvider } from "../estado/useAbrirLider";
import { useDux } from "../estado/useDux";
import { aberto, doMotorDoDux, responde } from "../regras/volta";
import "./arranjo.css";
import { Central } from "./Central";
import { BotaoAtualizar, DaAtualizacao, useAtualizacao } from "./Atualizacao";
import { Amparo, Aviso, Botao, SEM_CONEXAO, SEM_MOTOR } from "./comum";
import { Configuracoes, irParaSecao, type Secao } from "./Configuracoes";
import { EsperandoVoce } from "./EsperandoVoce";
import { Icone } from "./Icone";
import { Lateral } from "./Lateral";
import { Limites } from "./Limites";
import { Mapa } from "./Mapa";
import { NovoLider, RecadoDoLider } from "./NovoLider";
import { Relatorio } from "./Relatorio";
import { BlocoTerminal } from "./Terminal";
import { Times } from "./Times";
import { abrir, alargar, arranjoInicial, BLOCOS, mover, semAparencia, UNICOS, type AbrirBloco, type TipoBloco } from "./registro";

interface ControleArranjo {
  /** Falta enquanto a janela abre. */
  api?: DockviewApi;
  /** Abre, ou mostra o que já está aberto, e leva o foco para ele. */
  abrirBloco: AbrirBloco;
  /** Abre Configurações, com o foco no título da `secao`. */
  abrirConfiguracoes(secao?: Secao): void;
  /** Abre a caixa de Novo líder. */
  novoLider(): void;
}

const Contexto = createContext<ControleArranjo | null>(null);

/** Abre blocos de dentro de qualquer bloco. */
export function useArranjo(): ControleArranjo {
  const controle = useContext(Contexto);
  if (!controle) throw new Error("useArranjo só funciona dentro do Arranjo");
  return controle;
}

/** O que `ler` diz do arranjo agora, e de novo a cada mudança. Um valor simples, que se compara com `===`. */
export function useNoArranjo<T>(api: DockviewApi | undefined, ler: (api: DockviewApi) => T): T | undefined {
  const seguir = useCallback((mudou: () => void) => {
    const seguindo = api?.onDidLayoutChange(mudou);
    return () => seguindo?.dispose();
  }, [api]);
  return useSyncExternalStore(seguir, () => api && ler(api));
}

/** Um bloco que quebra diz isso no lugar dele, e os outros seguem. */
function amparado<P extends object>(Bloco: FunctionComponent<P>) {
  const falhou = (erro: string, tentar: () => void) => (
    <div className="bloco"><Aviso titulo="Este bloco falhou." erro={erro} tentar={tentar} /></div>
  );
  return (props: P) => <Amparo falhou={falhou}><Bloco {...props} /></Amparo>;
}

/** Um bloco da coluna da direita: o CSS dá a ela o fundo do menu. */
function deLado(Bloco: FunctionComponent<IDockviewPanelProps>) {
  const Amparado = amparado(Bloco);
  return (props: IDockviewPanelProps) => <div className="de-lado"><Amparado {...props} /></div>;
}

const COMPONENTES: Record<TipoBloco, FunctionComponent<IDockviewPanelProps>> = {
  central: amparado(Central),
  esperando: amparado(EsperandoVoce),
  times: amparado(Times),
  mapa: amparado(Mapa),
  limites: amparado(Limites),
  configuracoes: deLado(Configuracoes),
  relatorio: deLado(Relatorio),
  terminal: deLado(BlocoTerminal),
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

function Menu({ api, voltarAoInicial }: { api?: DockviewApi; voltarAoInicial(): void }) {
  const { abrirBloco } = useArranjo();
  const [feito, setFeito] = useState<string>();
  const [, reler] = useState({});
  // O `popover` do navegador cuida do foco, do Esc e do clique fora.
  const item = { type: "button", popoverTarget: "menu-blocos", popoverTargetAction: "hide" } as const;
  return (
    <>
      <button type="button" popoverTarget="menu-blocos" data-item title="Blocos">
        <Icone nome="blocos" />
        <span className="texto">Blocos</span>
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
      </div>
    </>
  );
}

/** A ligação com o Herdr ou, sem ele no computador, com o motor do Dux, e quantos agentes trabalham no que responde. */
function Ligacao() {
  const dux = useDux(), { conexao, semHerdr, motor, terminais } = dux;
  const n = (terminais ?? []).filter((t) => t.state === "live" && t.status === "working" && responde(t.address, dux)).length;
  const doDux = motor?.erro === null, conta = conexao?.ok || (doDux && (semHerdr || terminais?.some((t) => aberto(t) && doMotorDoDux(t.address))));
  const [ok, diz] = !semHerdr ? [conexao?.ok, !conexao ? "Conectando…" : conexao.ok ? "Ligado ao Herdr" : SEM_CONEXAO]
    : !doDux ? [false, SEM_MOTOR] : motor?.lido ? [true, "Ligado ao motor do Dux"] : [undefined, "Conectando…"];
  return (
    <>
      <p className="ligacao" data-ok={ok}>{diz}</p>
      {conta && terminais && <p>{n === 1 ? "1 agente" : `${n || "Nenhum"} ${n ? "agentes" : "agente"}`} trabalhando</p>}
    </>
  );
}

/** O dockview fecha o bloco da aba também com Backspace, e não deixa desligar: quem abre um terminal e já digita o perderia. Delete continua. */
function semBackspace(e: KeyboardEvent) {
  if (e.key === "Backspace" && (e.target as Element).matches("[role=tab]")) e.stopPropagation();
}

/** O dockview tira da página o bloco que sai da frente, e o navegador esquece até onde ele e as partes dele estavam rolados. */
function lembrarRolagem({ api, view }: IDockviewPanel) {
  const rolados = new Map<Element, number>();
  view.content.element.addEventListener("scroll", ({ target }) => {
    const area = target as Element;
    if (area.isConnected && area.matches(".bloco, .lista, .detalhe, .corpo, .tela")) rolados.set(area, area.scrollTop);
  }, true);
  api.onDidVisibilityChange(({ isVisible }) => {
    if (!isVisible) return;
    for (const [area, ate] of rolados) {
      // O detalhe de outra tarefa: já não existe.
      if (view.content.element.contains(area)) area.scrollTop = ate;
      else rolados.delete(area);
    }
  });
}

export function Arranjo({ salvo, aoMudar }: { salvo: unknown | null; aoMudar(arranjo: unknown): void }) {
  const [api, setApi] = useState<DockviewApi>();
  /** O arranjo de antes de voltar ao inicial; se foram duas vezes, o de antes da primeira. */
  const [antes, setAntes] = useState<SerializedDockview>();
  const [novo, setNovo] = useState(false);
  const atualizacao = useAtualizacao();
  const raiz = useRef<HTMLDivElement>(null);
  const avisar = useRef(aoMudar);
  useEffect(() => {
    avisar.current = aoMudar;
  }, [aoMudar]);

  const controle = useMemo<ControleArranjo>(() => {
    const abrirBloco = (tipo: TipoBloco, params?: object) => {
      if (!api) return;
      setAntes(undefined);
      // Já desenhado, para o foco ter onde cair.
      focar(flushSync(() => abrir(api, tipo, params)));
    };
    return {
      api,
      abrirBloco,
      abrirConfiguracoes: (secao) => {
        abrirBloco("configuracoes");
        if (secao) irParaSecao(secao);
      },
      novoLider: () => setNovo(true),
    };
  }, [api]);
  function fecharNovoLider() {
    // Já fora da tela, para o foco que se perdeu com ela aparecer: o botão que a abriu pode ter sumido com a chegada de um time.
    flushSync(() => setNovo(false));
    if (document.activeElement === document.body && api?.activePanel) focar(api.activePanel);
  }
  function voltarAoInicial() {
    setAntes(antes ?? api?.toJSON());
    api?.fromJSON(arranjoInicial());
  }
  /** De um botão do rodapé que some com o aviso dele. */
  const focarOMenu = () => raiz.current?.querySelector<HTMLElement>("[popovertarget=menu-blocos]")?.focus();
  function desfazer() {
    api?.fromJSON(antes!);
    setAntes(undefined);
    focarOMenu();
  }

  function aoPronto({ api }: DockviewReadyEvent) {
    api.updateOptions({ createGroupDragGhostComponent: etiquetaDoGrupo });
    api.onDidAddPanel(lembrarRolagem);
    api.onDidLayoutChange(({ reasons }) => {
      // Só a contagem no título de um bloco: não há arranjo novo para guardar.
      if (reasons.size === 1 && reasons.has("panelTitle")) return;
      avisar.current(api.toJSON());
    });
    try {
      api.fromJSON((semAparencia(salvo) ?? arranjoInicial()) as SerializedDockview);
    } catch {
      // Um arranjo estragado, ou com um bloco que esta versão não tem.
      api.fromJSON(arranjoInicial());
    }
    setApi(api);
  }

  return (
    <Contexto value={controle}>
      <DaAtualizacao value={atualizacao}>
      <AbrirLiderProvider>
        <div className="arranjo" ref={raiz} onKeyDownCapture={semBackspace}>
          <Lateral>
            <Menu api={api} voltarAoInicial={voltarAoInicial} />
          </Lateral>
          <DockviewReact
            components={COMPONENTES}
            messages={MENSAGENS}
            onReady={aoPronto}
            theme={TEMA}
          />
          <footer>
            <Ligacao />
            <div aria-live="polite">
              {/* Atrás da caixa ninguém o alcança, nem o leitor de tela o diz: ele espera ela fechar. */}
              {!novo && <RecadoDoLider aoFechar={focarOMenu} />}
              {antes && <>Arranjo inicial aplicado. <Botao nome="Desfazer" de="arranjo inicial" aoClicar={desfazer} /></>}
              {atualizacao.baixando && " No fim, o Dux fecha e abre de novo. Os agentes continuam."}
              {atualizacao.falha && ` ${atualizacao.falha}`}
            </div>
            <BotaoAtualizar {...atualizacao} />
            {atualizacao.versoes && <p>Dux {atualizacao.versoes.atual}</p>}
          </footer>
        </div>
        {novo && <NovoLider aoFechar={fecharNovoLider} />}
      </AbrirLiderProvider>
      </DaAtualizacao>
    </Contexto>
  );
}
