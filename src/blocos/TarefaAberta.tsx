/** Uma tarefa aberta: o resumo do líder, o plano e, por papel, o que foi pedido e o que voltou. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useDux } from "../estado/useDux";
import { phases, roleLabel, roleTerminals, runOrder } from "../regras/painel";
import { ANTERIOR, corrido, horaDe, retorno, retornos } from "../regras/retornos";
import { estadoPapel, estadoTarefa } from "../regras/tarefas";
import { soATarefa } from "../regras/textoDaTarefa";
import { nomeDoRun } from "../regras/times";
import type { Rodada, Run } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, Novo } from "./comum";
import { alvoDe } from "./registro";
import { Formatado } from "./Texto";

/** Bem mais do que cabe em 3 linhas: um pedido enorme não vai inteiro para a tela só para ser cortado. */
const COMECO_DO_PEDIDO = 2000;

/** `mtime`: o do run. Quando ele muda, o líder pode ter regravado o pedido. `de`: "Back, Trocar a vitrine, loja (CTO)". */
function Pedido({ caminho, mtime, de }: { caminho: string; mtime: number; de: string }) {
  const [lido, setLido] = useState<{ texto: string } | { erro: string }>();
  const [inteiro, setInteiro] = useState(false);
  useEffect(() => {
    let vale = true;
    invoke<string>("ler_relatorio", { caminho })
      .then((texto) => ({ texto: soATarefa(texto).trim() }))
      .catch((e) => ({ erro: String(e) }))
      .then((fim) => { if (vale) setLido(fim); });
    return () => { vale = false; };
  }, [caminho, mtime]);

  if (!lido) return <p>Lendo o pedido…</p>;
  if ("erro" in lido) return <Aviso titulo="Não deu para ler o pedido" erro={lido.erro} />;
  if (!lido.texto) return <p>O pedido está vazio.</p>;
  const comeco = lido.texto.slice(0, COMECO_DO_PEDIDO);
  return (
    <>
      {/* Cortado, sem formatação: um link escondido pelo corte ainda receberia o foco. */}
      {inteiro ? <Formatado texto={lido.texto} parte="pedido" /> : <p className="cortado">{corrido(comeco.split("\n")) || comeco}</p>}
      <div className="botoes">
        <Botao nome={inteiro ? "Mostrar menos" : "Mostrar tudo"} de={`o que foi pedido, ${de}`} quieto expandido={inteiro} aoClicar={() => setInteiro(!inteiro)} />
      </div>
    </>
  );
}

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

function Papeis({ run, time }: { run: Run; time: string }) {
  const { terminais, ctx, desde, agora } = useDux();
  const { abrirBloco } = useArranjo();
  const vivos = roleTerminals(terminais ?? [], run.run, run.roles);
  const semRetorno = phases(run.roles, [], runOrder(run)).flatMap(([, papeis]) => papeis).filter((x) => !x.report);
  return (
    <ul className="papeis">
      {[...retornos([run], desde, agora / 1000).map((r) => r.papel), ...semRetorno].map((x) => {
        const vivo = vivos[x.role], t = vivo && terminais?.find((t) => t.address === vivo.address), { report } = x, quem = `${roleLabel(x)}, ${nomeDoRun(run)}`, de = `${quem}, ${time}`;
        const r = retorno(x, desde, agora / 1000), estado = estadoPapel(x, vivo, ctx.esperando);
        return (
          <li key={x.role}>
            <p className="papel">
              <b>{roleLabel(x)}</b> <Estado texto={estado} />{" "}
              {r?.novo && <Novo />}
              {r && !r.atual && estado !== ANTERIOR && <span className="menor">{ANTERIOR} </span>}
              {r && <span className="menor hora">{horaDe(r, agora)}</span>}
            </p>
            {x.task && (
              <>
                <p className="rotulo">O que foi pedido</p>
                <Pedido key={x.task} caminho={x.task} mtime={run.mtime} de={de} />
              </>
            )}
            {r && (
              <>
                <p className="rotulo">O que voltou</p>
                <p>{r.texto}</p>
              </>
            )}
            {(t || report) && (
              <div className="botoes">
                {report && <Botao nome="Abrir relatório" de={de} quieto icone="relatorio" aoClicar={() => abrirBloco("relatorio", { caminho: report, titulo: quem, time })} />}
                {t && <Botao nome="Abrir terminal" de={de} quieto icone="terminal" aoClicar={() => abrirBloco("terminal", alvoDe(t))} />}
              </div>
            )}
            {!!x.rodadas?.length && <Anteriores rodadas={x.rodadas} quem={quem} time={time} />}
          </li>
        );
      })}
    </ul>
  );
}

export function TarefaAberta({ run, time }: { run: Run; time: string }) {
  const { terminais, ctx, desde, agora } = useDux();
  const { resumo, objetivo, etapas } = run;
  const texto = resumo?.texto.trim();
  const [ultimo] = retornos([run], desde, agora / 1000);
  // Um herdr-runs antigo não manda o campo: aí ninguém sabe se há um resumo.
  const falta = resumo !== undefined && !texto && estadoTarefa(run, terminais ?? [], ctx).estado === "Entregue";
  return (
    <>
      {(texto || falta) && (
        <div className="trecho">
          <h5>Resumo</h5>
          {texto && resumo!.em < (ultimo?.em ?? 0) && <p className="menor">de uma rodada anterior</p>}
          {texto ? <Formatado texto={texto} parte="resumo" /> : <p>O líder não escreveu um resumo.</p>}
        </div>
      )}
      {(objetivo || !!etapas?.length) && (
        <div className="trecho">
          <h5>Plano</h5>
          {objetivo && <p>{objetivo}</p>}
          {!!etapas?.length && <p className="menor">Etapas: {etapas.join(", ")}</p>}
        </div>
      )}
      <Papeis run={run} time={time} />
    </>
  );
}
