import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { IDockviewPanelProps } from "dockview-react";
import { memo, useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import { useDux } from "../estado/useDux";
import { hora } from "../regras/datas";
import type { Run } from "../tipos";
import { Amparo, Aviso, AvisoDoLink, Botao } from "./comum";
import { FORMATO } from "./formatador";
import type { AlvoRelatorio } from "./registro";

/** shortcut: um texto que passa na tentativa ainda é formatado na tela, formatar só no worker se isso incomodar. */
const MAXIMO_FORMATADO = 100 * 1024;
/** Quanto a tentativa pode levar, em ms, e quanto o worker pode levar para abrir, que não é culpa do texto. */
const PRAZO = 1_000;
const PRAZO_PARA_ABRIR = 10_000;

/** Quanto uma leitura pode levar, em ms, antes de a tela dizer isso: um disco de rede que caiu não responde nunca. */
const PRAZO_DA_LEITURA = 10_000;

type AoFalhar = (link: ComponentProps<typeof AvisoDoLink>) => void;

const Cru = ({ aviso, texto }: { aviso: string; texto: string }) => <><p>{aviso}</p><pre>{texto}</pre></>;

/**
 * O texto vem de um agente, então nada nele age sozinho: o react-markdown mostra o HTML cru como texto, uma imagem
 * vira a descrição dela e um link só abre no navegador. O link é um botão, sem `href`, para nenhum tipo de clique
 * tirar a janela do Dux.
 */
const Texto = memo(function Texto({ texto, aoFalhar }: { texto: string; aoFalhar: AoFalhar }) {
  const componentes: Components = {
    a: ({ href, children }) => (href && /^https?:\/\//i.test(href)
      ? <button type="button" role="link" title={href} onClick={() => openUrl(href).catch((e) => aoFalhar({ endereco: href, erro: String(e) }))}>{children}</button>
      : <>{children}</>),
    img: ({ alt }) => <>[imagem{alt && `: ${alt}`}]</>,
    table: ({ children }) => <div className="tabela"><table>{children}</table></div>,
    // O título do relatório é um h2.
    h1: "h3", h2: "h4", h3: "h5", h4: "h6", h5: "h6",
  };
  return (
    <div className="texto">
      <Markdown {...FORMATO} components={componentes}>{texto}</Markdown>
    </div>
  );
});

/** Se dá para formatar este texto, tentado num worker: um texto feito para isso prenderia a tela por minutos. */
function useTentativa(texto: string) {
  const [da, setDa] = useState<boolean>();
  useEffect(() => {
    let worker: Worker | undefined;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    const parar = () => {
      clearTimeout(prazo);
      worker?.terminate();
    };
    const acabar = (resultado: boolean) => {
      parar();
      setDa(resultado);
    };
    try {
      worker = new Worker(new URL("./formatador.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return acabar(false);
    }
    prazo = setTimeout(acabar, PRAZO_PARA_ABRIR, false);
    worker.onerror = () => acabar(false);
    worker.onmessage = ({ data }) => {
      if (data !== "pronto") return acabar(data);
      clearTimeout(prazo);
      prazo = setTimeout(acabar, PRAZO, false);
      worker.postMessage(texto);
    };
    return parar;
  }, [texto]);
  return da;
}

function Formatado({ texto, aoFalhar }: { texto: string; aoFalhar: AoFalhar }) {
  const da = useTentativa(texto);
  if (da === undefined) return <p>Carregando…</p>;
  const cru = <Cru aviso="Não deu para formatar este relatório. O texto está como o agente gravou." texto={texto} />;
  return da ? <Amparo falhou={() => cru}><Texto texto={texto} aoFalhar={aoFalhar} /></Amparo> : cru;
}

function Conteudo({ texto, aoFalhar }: { texto: string; aoFalhar: AoFalhar }) {
  if (!texto.trim()) return <p>Este relatório está vazio.</p>;
  if (texto.length > MAXIMO_FORMATADO) return <Cru aviso="Este relatório tem mais de 100 KB, e aparece sem formatação." texto={texto} />;
  return <Formatado texto={texto} aoFalhar={aoFalhar} />;
}

export function Relatorio({ params: { caminho, titulo, time } }: IDockviewPanelProps<AlvoRelatorio>) {
  const { runs, erroTarefas } = useDux();
  const [lido, setLido] = useState<{ texto: string; em: Date }>();
  const [erro, setErro] = useState<string>();
  const [erroLink, setErroLink] = useState<ComponentProps<typeof AvisoDoLink>>();
  const [lendo, setLendo] = useState(false);
  const [demorou, setDemorou] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const vez = useRef(0);
  const deuCerto = useRef(false);

  const ler = useCallback(async () => {
    const minha = ++vez.current;
    setTentativa(minha);
    setDemorou(false);
    setLendo(true);
    const fim = await invoke<string>("ler_relatorio", { caminho }).then(
      (texto) => ({ texto }),
      (e) => ({ erro: String(e) }),
    );
    if (minha !== vez.current) return;
    setLendo(false);
    deuCerto.current = "texto" in fim;
    if ("texto" in fim) setLido({ texto: fim.texto, em: new Date() });
    setErro("erro" in fim ? fim.erro : undefined);
  }, [caminho]);

  // Ao abrir e, até dar certo, uma vez a cada leitura das tarefas: antes da primeira, o núcleo não conhece as
  // worktrees. Nunca com outra leitura em andamento, que recomeçaria sem fim; só os botões fazem isso.
  const tentadas = useRef<Run[] | null>(undefined);
  useEffect(() => {
    if (deuCerto.current || lendo || tentadas.current === runs) return;
    tentadas.current = runs;
    void ler();
  }, [ler, runs, lendo]);

  const cedo = !runs && !erroTarefas;
  const esperando = lendo || (!!erro && cedo);
  // Só a tela desiste: a resposta que chegar depois ainda vale.
  useEffect(() => {
    if (!esperando) return;
    const relogio = setTimeout(() => setDemorou(true), PRAZO_DA_LEITURA);
    return () => clearTimeout(relogio);
  }, [esperando, tentativa]);
  const cabecalho = useRef<HTMLDivElement>(null);
  const falha = esperando && demorou ? "A leitura passou de 10 segundos." : cedo ? undefined : erro;
  return (
    <div className="bloco">
      <div className="cabecalho" ref={cabecalho}>
        <div className="origem">
          {/* À vista, ele já está na aba. */}
          <h2 className="so-leitor">{titulo}</h2>
          <p className="menor" title={caminho}>{time ?? caminho}</p>
          {lido && <p className="menor">Lido às {hora(lido.em)}</p>}
        </div>
        <Botao nome={lendo && !demorou ? "Lendo…" : "Recarregar"} de={titulo} preso={lendo && !demorou} aoClicar={ler} />
      </div>
      {falha && <Aviso titulo="Não deu para abrir o relatório" erro={falha} tentar={() => {
        // Este botão some com o aviso, e o foco se perderia.
        cabecalho.current?.querySelector("button")?.focus();
        void ler();
      }} />}
      {erroLink && <AvisoDoLink {...erroLink} />}
      {falha && lido && <p>O texto abaixo é o da última leitura que deu certo.</p>}
      {!lido && !falha && <p>Lendo o relatório…</p>}
      {lido && <Conteudo key={lido.texto} texto={lido.texto} aoFalhar={setErroLink} />}
    </div>
  );
}
