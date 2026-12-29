/** Uma tarefa aberta: o resumo do líder, o plano e, por papel, o que foi pedido e o que voltou. */
import { useEffect, useRef, useState } from "react";
import { useDux } from "../estado/useDux";
import { phases, roleLabel, runOrder, type PapelVivo } from "../regras/painel";
import { faseDoPapel } from "../regras/papeis";
import { ANTERIOR, corrido, horaDe, retorno, retornos } from "../regras/retornos";
import { estadoPapel, estadoTarefa, faltaResumo, vivosDoRun } from "../regras/tarefas";
import { soATarefa } from "../regras/textoDaTarefa";
import { nomeDoRun } from "../regras/times";
import type { Papel, Rodada, Run, Terminal } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, IconeDoEstado, Novo } from "./comum";
import { useLeitura } from "./leitura";
import { alvoDe } from "./registro";
import { Formatado } from "./Texto";

/** Bem mais do que cabe em 3 linhas: um pedido enorme não vai inteiro para a tela só para ser cortado. */
const COMECO_DO_PEDIDO = 2000;

/** `mtime`: o do run. Quando ele muda, o líder pode ter regravado o pedido. `de`: "Back, Trocar a vitrine, loja (CTO)". */
function Pedido({ caminho, mtime, de }: { caminho: string; mtime: number; de: string }) {
  const { lido, falha, ler } = useLeitura(caminho);
  const [inteiro, setInteiro] = useState(false);
  const rotulo = useRef<HTMLParagraphElement>(null);
  useEffect(() => void ler(), [ler, mtime]);
  const texto = lido && soATarefa(lido.texto).trim(), comeco = texto?.slice(0, COMECO_DO_PEDIDO) ?? "";
  return (
    <>
      <p className="rotulo" ref={rotulo} tabIndex={-1}>O que foi pedido</p>
      {falha && <Aviso titulo="Não deu para ler o pedido" erro={falha} tentar={() => {
        // O botão some com o aviso, e o foco se perderia.
        rotulo.current?.focus();
        void ler();
      }} />}
      {falha && lido && <p>O texto abaixo é o da última leitura que deu certo.</p>}
      {!lido && !falha && <p>Lendo o pedido…</p>}
      {texto === "" && <p>O pedido está vazio.</p>}
      {texto && (
        <>
          {/* Cortado, sem formatação: um link escondido pelo corte ainda receberia o foco. */}
          {inteiro ? <Formatado texto={texto} parte="pedido" /> : <p className="cortado">{corrido(comeco.split("\n")) || comeco}</p>}
          <div className="botoes">
            <Botao nome={inteiro ? "Mostrar menos" : "Mostrar tudo"} de={`o que foi pedido, ${de}`} quieto expandido={inteiro} aoClicar={() => setInteiro(!inteiro)} />
          </div>
        </>
      )}
    </>
  );
}

/** Onde o herdr-runs corta o resumo. */
const LIMITE_DO_RESUMO = 8000;

/** `quem`: "Back, Trocar a vitrine". Pode haver menos rodadas guardadas do que o `rounds` do papel conta. */
function Anteriores({ rodadas, quem, time }: { rodadas: Rodada[]; quem: string; time: string }) {
  const { agora } = useDux();
  const { abrirBloco } = useArranjo();
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <div className="botoes">
        <Botao nome={`Rodadas anteriores (${rodadas.length})`} de={`${quem}, ${time}`} quieto icone="relogio" expandido={aberto} aoClicar={() => setAberto(!aberto)} />
      </div>
      {aberto && (
        <ul className="rodadas">
          {rodadas.map((r) => {
            const { n, pedido, relatorio } = r, titulo = `${quem}, rodada ${n}`, de = `${titulo}, ${time}`;
            return (
              <li key={n}>
                <p className="menor">Rodada {n}, {horaDe(r, agora)}</p>
                <div className="botoes">
                  {pedido && <Botao nome="Pedido" de={de} quieto icone="relatorio" aoClicar={() => abrirBloco("relatorio", { caminho: pedido, titulo: `Pedido: ${titulo}`, time })} />}
                  <Botao nome="Relatório" de={de} quieto icone="relatorio" aoClicar={() => abrirBloco("relatorio", { caminho: relatorio, titulo, time })} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** Uma linha que abre no que foi pedido, no relatório, no terminal e nas rodadas. */
function LinhaDoPapel({ papel: x, run, vivo, time }: { papel: Papel; run: Run; vivo?: PapelVivo; time: string }) {
  const { terminais, ctx, desde, agora } = useDux();
  const { abrirBloco } = useArranjo();
  const [aberto, setAberto] = useState(false);
  const t = vivo && terminais?.find((t) => t.address === vivo.address), { report } = x, quem = `${roleLabel(x)}, ${nomeDoRun(run)}`, de = `${quem}, ${time}`;
  const r = retorno(x, desde, agora / 1000);
  // Estes dois só a tarefa sabe: o papel está segurado, sem terminal, ou o agente dele sumiu.
  const [, fase] = faseDoPapel({ role: x.role, phase: x.phase, papel: x, run, vivo }, terminais ?? [], ctx);
  const estado = fase === "esperando você" || fase === "parou sem entregar" ? fase : estadoPapel(x, vivo, ctx.esperando);
  return (
    <li>
      <button type="button" className="papel" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
        <span className="lugar-do-icone"><IconeDoEstado estado={estado} /></span>
        <b>{roleLabel(x)}</b> <Estado texto={estado} />{" "}
        {r?.novo && <Novo />}
        {r && !r.atual && estado !== ANTERIOR && <span className="menor">{ANTERIOR} </span>}
        {r && <span className="menor hora">{horaDe(r, agora)}</span>}
      </button>
      {r && !aberto && <p className="cortado retorno">{r.texto}</p>}
      {aberto && (
        <div className="do-papel">
          {x.task && <Pedido key={x.task} caminho={x.task} mtime={run.mtime} de={de} />}
          {r && (
            <>
              <p className="rotulo">O que voltou</p>
              <p>{r.texto}</p>
            </>
          )}
          {!x.task && !r && !t && !x.rodadas?.length && <p className="menor">Ainda não foi chamado.</p>}
          {(t || report) && (
            <div className="botoes">
              {report && <Botao nome="Abrir relatório" de={de} quieto icone="relatorio" aoClicar={() => abrirBloco("relatorio", { caminho: report, titulo: quem, time })} />}
              {t && <Botao nome="Abrir terminal" de={de} quieto icone="terminal" aoClicar={() => abrirBloco("terminal", alvoDe(t))} />}
            </div>
          )}
          {!!x.rodadas?.length && <Anteriores rodadas={x.rodadas} quem={quem} time={time} />}
        </div>
      )}
    </li>
  );
}

function Papeis({ run, time }: { run: Run; time: string }) {
  const { terminais, desde, agora } = useDux();
  const vivos = vivosDoRun(terminais ?? [], run);
  const semRetorno = phases(run.roles, [], runOrder(run)).flatMap(([, papeis]) => papeis).filter((x) => !x.report);
  return (
    <ul className="papeis">
      {[...retornos([run], desde, agora / 1000).map((r) => r.papel), ...semRetorno].map((x) => <LinhaDoPapel key={x.role} papel={x} run={run} vivo={vivos[x.role]} time={time} />)}
    </ul>
  );
}

/** `lider`: o de agora; sem ele, fechou. */
export function TarefaAberta({ run, time, lider }: { run: Run; time: string; lider: Terminal | undefined }) {
  const { terminais, ctx, desde, agora } = useDux();
  const { resumo, objetivo, etapas } = run;
  const texto = resumo?.texto.trim();
  const [ultimo] = retornos([run], desde, agora / 1000);
  // Ou alguém já entregou depois dele, ou foi chamado de novo e ainda não entregou.
  const antigo = !!resumo && (resumo.em < (ultimo?.em ?? 0) || run.roles.some((x) => x.task && !x.fresh));
  const falta = faltaResumo(run, estadoTarefa(run, terminais ?? [], ctx).estado, lider, terminais);
  return (
    <>
      {(texto || falta) && (
        <div className="trecho">
          <h5>Resumo</h5>
          {texto && antigo && <p className="menor">de uma rodada anterior</p>}
          {texto ? <Formatado texto={texto} parte="resumo" /> : <p>O líder não escreveu um resumo.</p>}
          {texto && resumo!.texto.length >= LIMITE_DO_RESUMO && <p className="menor">O resumo foi cortado aqui.</p>}
        </div>
      )}
      {(objetivo || !!etapas?.length) && (
        <div className="trecho">
          <h5>Plano</h5>
          {objetivo && <p>{objetivo}</p>}
          {!!etapas?.length && <p className="menor">Etapas: {etapas.join(", ")}</p>}
        </div>
      )}
      {/* Uma tarefa que o líder fez sozinho não tem nenhum. */}
      {run.roles.length > 0 && <Papeis run={run} time={time} />}
    </>
  );
}
