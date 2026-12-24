import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useDux } from "../estado/useDux";
import { hora } from "../regras/datas";
import type { Run } from "../tipos";
import { Aviso, AvisoDoLink, Botao } from "./comum";
import { useLeitura } from "./leitura";
import type { AlvoRelatorio } from "./registro";
import { Formatado } from "./Texto";

export function Relatorio({ params: { caminho, titulo, time } }: IDockviewPanelProps<AlvoRelatorio>) {
  const { runs, erroTarefas } = useDux();
  const cedo = !runs && !erroTarefas;
  const { lido, deuCerto, lendo, demorou, falha, ler } = useLeitura(caminho, cedo);
  const [erroLink, setErroLink] = useState<ComponentProps<typeof AvisoDoLink>>();

  // Ao abrir e, até dar certo, uma vez a cada leitura das tarefas: antes da primeira, o núcleo não conhece as
  // worktrees. Nunca com outra leitura em andamento, que recomeçaria sem fim; só os botões fazem isso.
  const tentadas = useRef<Run[] | null>(undefined);
  useEffect(() => {
    if (deuCerto || lendo || tentadas.current === runs) return;
    tentadas.current = runs;
    void ler();
  }, [ler, runs, lendo, deuCerto]);

  const cabecalho = useRef<HTMLDivElement>(null);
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
