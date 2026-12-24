import { invoke } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { useDux } from "../estado/useDux";
import { hora } from "../regras/datas";
import type { Run } from "../tipos";
import { Aviso, AvisoDoLink, Botao } from "./comum";
import type { AlvoRelatorio } from "./registro";
import { Formatado } from "./Texto";

/** Quanto uma leitura pode levar, em ms, antes de a tela dizer isso: um disco de rede que caiu não responde nunca. */
const PRAZO_DA_LEITURA = 10_000;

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
          <p className="menor" title={caminho}>{time ?? caminho}</p>
          <h2>{titulo}</h2>
          {lido && <p className="menor">Lido às {hora(lido.em)}</p>}
        </div>
        <Botao nome={lendo && !demorou ? "Lendo…" : "Recarregar"} de={titulo} quieto preso={lendo && !demorou} aoClicar={ler} />
      </div>
      {falha && <Aviso titulo="Não deu para abrir o relatório" erro={falha} tentar={() => {
        // Este botão some com o aviso, e o foco se perderia.
        cabecalho.current?.querySelector("button")?.focus();
        void ler();
      }} />}
      {erroLink && <AvisoDoLink {...erroLink} />}
      {falha && lido && <p>O texto abaixo é o da última leitura que deu certo.</p>}
      {!lido && !falha && <p>Lendo o relatório…</p>}
      {lido && (lido.texto.trim() ? <Formatado texto={lido.texto} aoFalhar={setErroLink} /> : <p>Este relatório está vazio.</p>)}
    </div>
  );
}
