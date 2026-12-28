import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useId, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useAparencia } from "../estado/aparencia";
import { useDux, useTimes } from "../estado/useDux";
import { usePapeisDosTimes } from "../estado/usePapeisDosTimes";
import { ha } from "../regras/datas";
import { pastaDe } from "../regras/espera";
import { mapa, type Etapa, type EstadoNoMapa, type Faixa, type Linha, type PapelNoMapa } from "../regras/mapa";
import { leaderType } from "../regras/painel";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, lerDeNovo, PERGUNTAS_VOLTAM, SEM_CONEXAO } from "./comum";
import { useFocoQueFica, useIrAosPedidos } from "./EsperandoVoce";
import { Icone, type NomeDoIcone } from "./Icone";
import "./mapa.css";
import { alvoDe } from "./registro";

/** Quantas tarefas de um papel aparecem antes do "e mais". */
const LINHAS = 3;
const SEM_TIME = "Time não identificado";

const ICONES: Partial<Record<EstadoNoMapa, NomeDoIcone>> = { "esperando você": "atencao", trabalhando: "seta", falhou: "erro", entregou: "certo" };

function Situacao({ estado, motivo, desde }: Linha) {
  const { agora } = useDux();
  if (estado === "esperando você") return "espera você";
  const diz = motivo ?? (desde !== undefined && ha(agora - desde));
  return diz ? <><span className="so-leitor">{estado}, </span>{diz}</> : estado;
}

/** Leva a um cartão de Times, aberto. */
function useIrAoCartao() {
  const { abrirCartao } = useDux();
  const { abrirBloco } = useArranjo();
  return (chave: string) => {
    abrirCartao(chave, true);
    abrirBloco("times");
    const cartao = [...document.querySelectorAll<HTMLElement>("[data-cartao]")].find((c) => c.dataset.cartao === chave);
    cartao?.scrollIntoView();
    cartao?.focus({ preventScroll: true });
  };
}

/** Com `linhas`, uma caixa; sem elas, só o nome. O nome de um avulso é o texto da linha dele. */
function Papel({ nome, estado, linhas, time }: Omit<PapelNoMapa, "role"> & { time: string }) {
  const { abrirBloco } = useArranjo();
  const irAosPedidos = useIrAosPedidos();
  const irAoCartao = useIrAoCartao();
  const [todas, setTodas] = useState(false);
  const icone = ICONES[estado];
  const rotulo = <>{icone && <Icone nome={icone} />}{nome}</>;
  if (!linhas.length) return <li data-estado={estado}>{rotulo}<span className="so-leitor">, {estado}</span></li>;

  const abre = (l: Linha) => l.pedido || l.terminal;
  // A primeira linha pode ser a de uma falha, e a caixa ter a cor de quem trabalha.
  const alvo = linhas.find((l) => l.estado === estado && abre(l)) ?? linhas.find(abre);
  // Com mais de uma tarefa, diz de qual é o terminal.
  const abreO = alvo && `${alvo.pedido ? "Ver o que ele espera" : "Abrir terminal"}: ${[...new Set([nome, alvo.texto, time])].join(", ")}`;
  const sobram = linhas.length - LINHAS;
  return (
    <li className="caixa" data-estado={estado}>
      {!alvo ? <p className="nome">{rotulo}</p> : (
        <button
          type="button"
          data-quieto
          aria-label={abreO}
          title={abreO}
          onClick={() => (alvo.pedido ? irAosPedidos(alvo.pedido) : abrirBloco("terminal", alvoDe(alvo.terminal!)))}
        >
          {rotulo}
        </button>
      )}
      <ul>
        {(todas ? linhas : linhas.slice(0, LINHAS)).map((l) => {
          const veEm = `Ver em Times: ${l.texto}, ${time}`;
          return (
            <li key={`${l.cartao} ${l.terminal?.address} ${l.texto}`} data-estado={l.estado}>
              {l.cartao
                ? <button type="button" data-quieto aria-label={veEm} title={veEm} onClick={() => irAoCartao(l.cartao!)}><span className="cortado">{l.texto}</span></button>
                : l.texto !== nome && <p><span className="cortado" title={l.texto}>{l.texto}</span></p>}
              <p className="menor"><Situacao {...l} /></p>
            </li>
          );
        })}
      </ul>
      {sobram > 0 && <Botao nome={todas ? "Mostrar menos" : `e mais ${sobram}`} de={`tarefas de ${nome}, ${time}`} quieto expandido={todas} aoClicar={() => setTodas(!todas)} />}
    </li>
  );
}

function EtapaDaFaixa({ nome, estado, papeis, time }: Etapa & { time: string }) {
  const { mapaParados } = useAparencia().atual;
  const vistos = papeis.filter((p) => mapaParados || p.estado !== "parado");
  return (
    <li data-estado={estado}>
      <h3>{nome}</h3>
      {vistos.length > 0
        ? <ul className="elenco">{vistos.map(({ role, ...p }) => <Papel key={role} {...p} time={time} />)}</ul>
        : <p className="menor">{papeis.length} {papeis.length === 1 ? "parado" : "parados"}</p>}
    </li>
  );
}

/** `leitura`: a da lista de papéis deste time. */
function FaixaDoTime({ chave, nome, terminal, lider, estado, pedido, etapas, avulsos, resumo, erro, leitura, reler }: Faixa & { leitura: "lendo" | "lida" | "falhou"; reler(): void }) {
  const { abrirBloco } = useArranjo();
  const irAosPedidos = useIrAosPedidos();
  const id = useId();
  const time = [nome, terminal].filter(Boolean).join(", ");
  const colunas = [...etapas.map((e) => ({ ...e, qual: `etapa ${e.nome}` })), ...(avulsos.length ? [{
    qual: "avulsos", nome: "Avulsos", estado: avulsos[0].estado,
    papeis: avulsos.map((l) => ({ role: l.terminal!.address, nome: l.texto, estado: l.estado, linhas: [l] })),
  }] : [])];
  return (
    <section className="time" data-chave={chave} tabIndex={-1} aria-labelledby={id}>
      <div className="cabecalho">
        <div className="nome-time">
          <h2 id={id}>{nome}{terminal && <small>, {terminal}</small>}</h2>
          {lider && <span className="menor">líder</span>}
          <Estado texto={estado} />
          {resumo && <p className="menor">{resumo}</p>}
        </div>
        {pedido ? <Botao nome="Ver o que ele espera" de={time} aoClicar={() => irAosPedidos(pedido)} />
          : lider && <Botao nome="Abrir terminal" de={time} quieto icone="terminal" aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />}
      </div>
      {erro && <Aviso titulo="Não deu para ler os papéis deste time" erro={erro} tentar={reler} />}
      {leitura === "lendo" && <p className="menor">Lendo os papéis…</p>}
      {leitura === "lida" && !etapas.length && <p className="menor">Este time ainda não tem papéis.</p>}
      {colunas.length > 0 && (
        <ol className="etapas" aria-label="Etapas" style={{ "--etapas": colunas.length } as CSSProperties}>
          {colunas.map(({ qual, ...e }) => <EtapaDaFaixa key={qual} {...e} time={time} />)}
        </ol>
      )}
    </section>
  );
}

function useAVista(api: IDockviewPanelProps["api"]): boolean {
  const seguir = useCallback((mudou: () => void) => {
    const bloco = api.onDidVisibilityChange(mudou);
    document.addEventListener("visibilitychange", mudou);
    return () => {
      bloco.dispose();
      document.removeEventListener("visibilitychange", mudou);
    };
  }, [api]);
  return useSyncExternalStore(seguir, () => api.isVisible && document.visibilityState !== "hidden");
}

export function Mapa({ api }: IDockviewPanelProps) {
  const { runs, terminais, ctx, itens, lideres, conexao, erro, erroTarefas } = useDux();
  const { abrirBloco } = useArranjo();
  const { atual, mudar } = useAparencia();
  const times = useTimes();
  const { lidos, erro: erroPapeis, reler } = usePapeisDosTimes(useAVista(api));
  // Sem as tarefas, valem os papéis e o que os terminais dizem.
  const semTarefas = erroTarefas !== null;
  const desenho = useMemo(
    () => terminais && (runs || semTarefas) ? mapa({ times: times ?? [], runs: runs ?? [], terminais, ctx, itens, lideres, papeis: lidos }) : null,
    [times, runs, semTarefas, terminais, ctx, itens, lideres, lidos],
  );
  const { faixas = [], semTime = [], fechados = 0 } = desenho ?? {};
  const semConexao = conexao?.ok === false;
  const foco = useFocoQueFica([...faixas.map((f) => f.chave), ...(semTime.length ? [SEM_TIME] : [])]);

  /** Um líder que acabou de abrir ainda não está em `lidos`. */
  function leituraDe({ lider, erro }: Faixa) {
    const chegou = lidos && (!lider || lidos.times.some((t) => t.pasta === pastaDe(lider) && t.tipo === leaderType(lider)));
    if (!chegou) return erroPapeis ? "falhou" : "lendo";
    // Uma frente livre não usa os papéis globais.
    const semGlobais = lidos.erro_globais && !(lider && leaderType(lider) === "lider");
    return erro || semGlobais ? "falhou" : "lida";
  }

  return (
    <div className="bloco mapa" {...foco}>
      <div className="cabecalho opcoes">
        <label><input type="checkbox" checked={atual.mapaParados} onChange={(e) => mudar({ mapaParados: e.target.checked })} />Mostrar parados</label>
      </div>
      {erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={erro} />}
      {semConexao && <Aviso titulo={SEM_CONEXAO} erro={conexao.erro} tentar={lerDeNovo.conexao} />}
      {semTarefas && <Aviso titulo="Não deu para ler as tarefas" erro={erroTarefas} tentar={lerDeNovo.tarefas} />}
      {erroPapeis && <Aviso titulo="Não deu para ler os papéis dos times" erro={erroPapeis} tentar={reler} />}
      {lidos?.erro_globais && <Aviso titulo="Não deu para ler os papéis que valem para vários times" erro={lidos.erro_globais} tentar={reler} />}
      {semConexao && <p>{PERGUNTAS_VOLTAM}</p>}
      {semConexao && desenho && <p>O estado dos agentes é o último que se sabia.</p>}
      {!desenho && !erro && !semConexao && <p>Lendo os times…</p>}
      {desenho && !faixas.length && !semConexao && <p>Nenhum time aberto. Ele aparece aqui quando um líder abre no Herdr.</p>}
      {faixas.map((f) => <FaixaDoTime key={f.chave} {...f} leitura={leituraDe(f)} reler={reler} />)}
      {semTime.length > 0 && (
        <section className="time" data-chave={SEM_TIME} tabIndex={-1} aria-labelledby="sem-time">
          <div className="cabecalho"><h2 id="sem-time">{SEM_TIME}</h2></div>
          <p className="menor">O Dux não conseguiu saber de que time eles são.</p>
          <ul className="elenco" aria-label="Papéis">
            {semTime.map(({ papel, ...l }) => <Papel key={l.terminal?.address ?? `${papel} ${l.texto}`} nome={papel ?? l.texto} estado={l.estado} linhas={[l]} time={SEM_TIME} />)}
          </ul>
        </section>
      )}
      {fechados > 0 && (
        <p className="fechados">
          {fechados === 1 ? "1 time com o líder fechado está em Times." : `${fechados} times com o líder fechado estão em Times.`}{" "}
          <Botao nome="Ver em Times" de="times com o líder fechado" quieto aoClicar={() => abrirBloco("times")} />
        </p>
      )}
    </div>
  );
}
