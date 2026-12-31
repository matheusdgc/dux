/** A linha escolhida em Times, inteira: quem espera e a resposta, o que voltou, o plano, os papéis e o campo para falar com o líder. */
import { useEffect, useState, type Ref } from "react";
import { useDux } from "../estado/useDux";
import { ha } from "../regras/datas";
import { nomeDaLinha, situacaoDaLinha, type Linha } from "../regras/lista";
import { roleLabel } from "../regras/painel";
import { destinoDe } from "../regras/pedidos";
import { ANTERIOR, horaDe } from "../regras/retornos";
import { estadoTarefa, type SituacaoTarefa } from "../regras/tarefas";
import { dicaDoRun, nomeDoRun, type CartaoTime, type Time } from "../regras/times";
import { motivoSemAgente, responde } from "../regras/volta";
import type { Run } from "../tipos";
import { Arquivar, type Arquivo } from "./Arquivo";
import { Amparo, Aviso, Botao, Estado, Novo, semResposta, TrazerLider } from "./comum";
import { anotar, Campo, useEscrita } from "./EscreverPedido";
import { Pedido } from "./EsperandoVoce";
import { TarefaAberta } from "./TarefaAberta";

/** "há 5 min, 2ª rodada, líder fechado" */
const detalhes = (hora: string | false, { rodada }: SituacaoTarefa, liderFechado?: boolean) =>
  [hora, rodada && `${rodada}ª rodada`, liderFechado && "líder fechado"].filter(Boolean).join(", ");

/** O nome de uma tarefa no título. Se é a sigla, clicar copia, para colar num pedido ao líder. */
function NomeDaTarefa({ run }: { run: Run }) {
  const [copia, setCopia] = useState<"Copiada" | "Não copiou">();
  useEffect(() => {
    if (!copia) return;
    const relogio = setTimeout(() => setCopia(undefined), 1500);
    return () => clearTimeout(relogio);
  }, [copia]);
  if (!run.sigla) return nomeDoRun(run);
  const copiar = () => navigator.clipboard.writeText(run.sigla!).then(() => setCopia("Copiada"), () => setCopia("Não copiou"));
  return (
    <>
      <button type="button" className="sigla" title={`${dicaDoRun(run)}\nClique para copiar a sigla`} onClick={copiar}>{run.sigla}</button>
      <span role="status" className="menor">{copia}</span>
    </>
  );
}

/** O motivo do estado e o retorno mais novo, com quem o escreveu. */
function OQueVoltou({ situacao: { motivo }, retornos: [ultimo] }: CartaoTime) {
  return (
    <>
      {motivo && <p>{motivo}</p>}
      {ultimo && <p className="pergunta retorno">{ultimo.novo && <Novo />}<b>{roleLabel(ultimo.papel)}</b>{!ultimo.atual && `, ${ANTERIOR}:`} {ultimo.texto}</p>}
    </>
  );
}

function Partes({ runs, time }: { runs: Run[]; time: Time }) {
  const { terminais, ctx, agora } = useDux();
  if (runs.length === 1) return <TarefaAberta run={runs[0]} time={time.nome} lider={time.lider} />;
  return runs.map((r) => {
    const dele = estadoTarefa(r, terminais ?? [], ctx);
    return (
      <div key={r.dir} className="parte">
        <div className="alto">
          <h3>{r.run === r.grupo ? "Tarefa inicial" : <NomeDaTarefa run={r} />}</h3>
          <Estado texto={dele.estado} />
        </div>
        {dele.motivo && <p>{dele.motivo}</p>}
        <p className="menor">{detalhes(ha(agora - r.mtime * 1000), dele)}</p>
        <TarefaAberta run={r} time={time.nome} lider={time.lider} />
      </div>
    );
  });
}

function FalarComOLider({ chave, run, time }: { chave: string; run: Run; time: Time }) {
  const dux = useDux(), { lideres, ctx, enviarPedido } = dux;
  const campo = `time:${chave}`, nome = nomeDoRun(run);
  const { texto } = useEscrita(campo);
  const lider = lideres.find((l) => l.terminal.address === time.lider?.address), semAgente = lider && ctx.semAgente?.get(lider.terminal.address);
  const endereco = time.lider?.address ?? run.cto?.address ?? "";
  const motivo = responde(endereco, dux) === false ? `${semResposta(endereco)}.`
    : !lider ? "O líder deste time está fechado."
    : semAgente ? motivoSemAgente([semAgente])
    : !texto.trim() ? "Escreva a mensagem."
    : undefined;
  return (
    <div className="pe">
      <Campo
        chave={campo}
        rotulo={`Falar com o líder sobre ${nome}`}
        de={`${nome}, ${time.nome}`}
        aoMudar={(texto) => anotar(campo, { texto })}
        motivo={motivo}
        pronto="Enviado. A resposta chega na Central."
        enviar={async (limpo) => {
          await enviarPedido(`${limpo}\n\nSobre a tarefa "${nome}" (${run.run}).`, [destinoDe(lider!)]);
          anotar(campo, { texto: "" });
        }}
      />
      {lider && <TrazerLider lider={lider.terminal} de={`${nome}, ${time.nome}`} />}
    </div>
  );
}

/** Para guardar a tarefa do detalhe. */
interface ComArquivo { arquivo: Arquivo; aoArquivar(cartao: CartaoTime): void }

function Conteudo({ linha, time, ...comArquivo }: { linha: Linha; time?: Time } & ComArquivo) {
  const { terminais, adiados, ctx, agora } = useDux();
  const { chave, cartao, pedidos } = linha, ultimo = cartao?.retornos[0];
  const onde = [
    time?.nome ?? pedidos[0].time,
    cartao && situacaoDaLinha(linha, adiados, terminais ?? [], ctx).longo,
    // Um pedido já diz a hora dele, e a de cada retorno está no papel.
    cartao && detalhes(!pedidos.length && (ultimo ? horaDe(ultimo, agora) : ha(agora - cartao.situacao.run.mtime * 1000)), cartao.situacao, cartao.liderFechado),
  ];
  return (
    <>
      <div className="corpo">
        <h2 tabIndex={-1}>{cartao ? <NomeDaTarefa run={cartao.runs[0]} /> : nomeDaLinha(linha)}</h2>
        <p className="menor">{onde.filter(Boolean).join(", ")}</p>
        {pedidos.length > 0 ? <ul>{pedidos.map((i) => <Pedido key={i.chave} item={i} naTarefa comComplemento={!!cartao && cartao.runs.length > 1} />)}</ul> : <OQueVoltou {...cartao!} />}
        {cartao && time && (
          // Um dado estranho numa parte não pode levar junto a lista e os botões de resposta.
          <Amparo falhou={(erro, tentar) => <Aviso titulo="Não deu para mostrar os detalhes desta tarefa." erro={erro} tentar={tentar} />}>
            <Partes runs={cartao.runs} time={time} />
          </Amparo>
        )}
        {cartao && <Arquivar cartao={cartao} {...comArquivo} />}
      </div>
      {cartao && time && <FalarComOLider chave={chave} run={cartao.runs[0]} time={time} />}
    </>
  );
}

/** Sem `linha`, a pessoa ainda não escolheu ou a que ela escolheu sumiu. `time` falta em quem não é de nenhum. */
export const Detalhe = ({ ref, linha, time, sumiu, voltar, ...comArquivo }: { ref: Ref<HTMLElement>; linha?: Linha; time?: Time; sumiu: boolean; voltar(): void } & ComArquivo) => (
  <section ref={ref} className="detalhe" data-chave="detalhe" tabIndex={-1} aria-label="Tarefa escolhida">
    <div className="volta"><Botao nome="Voltar para a lista" de="Times" quieto aoClicar={voltar} /></div>
    {/* Pela chave: outra tarefa não herda o "Enviado" nem os papéis abertos desta. */}
    {linha ? <Conteudo key={linha.chave} linha={linha} time={time} {...comArquivo} /> : sumiu && <p className="menor">Escolha uma tarefa na lista.</p>}
  </section>
);
