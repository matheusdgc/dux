import { invoke } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useId, useRef, useState } from "react";
import { useDux } from "../estado/useDux";
import { desdeQuando, ha, quando } from "../regras/datas";
import { norm, phases, roleLabel, roleTerminals, runOrder } from "../regras/painel";
import { retorno, retornos, type Retorno } from "../regras/retornos";
import { estadoPapel, estadoTarefa, estadoVivo, type SituacaoTarefa } from "../regras/tarefas";
import { listaCortada, MAXIMO_DE_TAREFAS, nomeDoRun, podeTirar, resumo, timeEspera, times, type CartaoTime, type Time } from "../regras/times";
import type { Run } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, lerDeNovo, SEM_CONEXAO } from "./comum";
import { alvoDe } from "./registro";

/** Menos que isto é uma passada: quem clica no X de uma janela que estava atrás de outra não leu nada. */
const OLHADA = 1000;

/** Conta ao núcleo o que ficou à vista com a janela em foco, para fechar o Dux valer como visita. `naTela` em JSON. */
function useVisita(api: IDockviewPanelProps["api"], naTela: string | null) {
  useEffect(() => {
    if (!naTela) return;
    let relogio: ReturnType<typeof setTimeout> | undefined;
    function olhar() {
      clearTimeout(relogio);
      if (api.isVisible && document.hasFocus()) relogio = setTimeout(() => invoke("times_na_tela", JSON.parse(naTela!)).catch(() => {}), OLHADA);
    }
    olhar();
    const visibilidade = api.onDidVisibilityChange(olhar);
    window.addEventListener("focus", olhar);
    window.addEventListener("blur", olhar);
    return () => {
      clearTimeout(relogio);
      visibilidade.dispose();
      window.removeEventListener("focus", olhar);
      window.removeEventListener("blur", olhar);
    };
  }, [api, naTela]);
}

const nomeDaPasta = (pasta: string) => pasta.split(/[\\/]/).filter(Boolean).pop() ?? pasta;

/** "Refazendo", "2ª rodada", "há 5 min". */
function Situacao({ situacao: { estado, rodada }, run, liderFechado }: { situacao: SituacaoTarefa; run: Run; liderFechado?: boolean }) {
  const { agora } = useDux();
  const resto = [rodada && `${rodada}ª rodada`, ha(agora - run.mtime * 1000), liderFechado && "líder fechado"].filter(Boolean);
  return (
    <p className="situacao-tarefa"><Estado texto={estado} /> {resto.map((r) => <span key={String(r)} className="menor">{r} </span>)}</p>
  );
}

const Novo = () => <><span className="novo">Novo</span>{" "}</>;
const ANTERIOR = "rodada anterior";

/** A hora de um retorno, sempre dita: sem ela, a pessoa não saberia se ele é velho. */
const Hora = ({ em }: Pick<Retorno, "em">) => {
  const { agora } = useDux();
  return <span className="menor hora">{em === undefined ? "sem hora" : quando(em, agora / 1000)}</span>;
};

/** O que mais importa numa tarefa fechada: o motivo do estado e o retorno mais novo; sem nenhum dos dois, quem trabalha. */
function Resumida({ runs, situacao: { motivo }, retornos: [ultimo] }: Pick<CartaoTime, "runs" | "situacao" | "retornos">) {
  const { terminais, ctx } = useDux();
  const quem = motivo || ultimo ? [] : runs.flatMap((r) => {
    const vivos = roleTerminals(terminais ?? [], r.run, r.roles);
    return r.roles.filter((x) => vivos[x.role] && estadoVivo(vivos[x.role], ctx.esperando) === "trabalhando").map(roleLabel);
  });
  if (!motivo && !ultimo && !quem.length) return null;
  return (
    <div className="fechada">
      {motivo && <p className="cortado">{motivo}</p>}
      {ultimo && (
        <div className="retorno">
          <p className="cortado">{ultimo.novo && <Novo />}{roleLabel(ultimo.papel)}{!ultimo.atual && `, ${ANTERIOR}`}: {ultimo.texto}</p>{" "}
          <Hora em={ultimo.em} />
        </div>
      )}
      {quem.length > 0 && <p className="cortado">{new Intl.ListFormat("pt-BR").format(new Set(quem))} trabalhando</p>}
    </div>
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
              {r && <Hora em={r.em} />}
            </p>
            {r && <p>{r.texto}</p>}
            {(t || report) && (
              <div className="botoes">
                {report && <Botao nome="Abrir relatório" de={de} texto aoClicar={() => abrirBloco("relatorio", { caminho: report, titulo: quem, time })} />}
                {t && <Botao nome="Abrir terminal" de={de} aoClicar={() => abrirBloco("terminal", alvoDe(t))} />}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const Seta = () => <svg className="seta" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5L7 5L3 8.5" /></svg>;

function Cartao({ chave, runs, situacao, liderFechado, retornos, time }: CartaoTime & { time: string }) {
  const { terminais, ctx, abertos, abrirCartao } = useDux();
  const aberto = abertos[chave] ?? false;
  return (
    <li className="tarefa">
      <div className="linha">
        <h3>
          <button type="button" aria-expanded={aberto} onClick={() => abrirCartao(chave, !aberto)}><Seta />{nomeDoRun(runs[0])}</button>
        </h3>
        <Situacao situacao={situacao} run={situacao.run} liderFechado={liderFechado} />
        {aberto ? situacao.motivo && <p className="motivo">{situacao.motivo}</p> : <Resumida runs={runs} situacao={situacao} retornos={retornos} />}
      </div>
      {aberto && (runs.length === 1 ? <Papeis run={runs[0]} time={time} /> : runs.map((r) => {
        const dele = estadoTarefa(r, terminais ?? [], ctx);
        return (
          <div key={r.dir}>
            <h4>{r.run === r.grupo ? "Tarefa inicial" : nomeDoRun(r)}</h4>
            <Situacao situacao={dele} run={r} />
            {dele.motivo && <p>{dele.motivo}</p>}
            <Papeis run={r} time={time} />
          </div>
        );
      }))}
    </li>
  );
}

/** Uma ponta e o bico da chave, no traço de 5 px. O CSS estica o que há entre eles. */
const Ponta = () => <svg className="ponta" viewBox="0 0 22 16"><path d="M19.5 2.5C14 2.5 11 5.5 11 11V17" /></svg>;
const Bico = () => <svg className="bico" viewBox="0 0 22 28"><path d="M11 -1V4C11 10 8 13 2.5 14C8 15 11 18 11 24V29" /></svg>;
const Chave = () => <div className="chave" aria-hidden="true"><Ponta /><i /><Bico /><i /><Ponta /></div>;

/** Sair da lista leva junto todos os times da pasta e as frentes dela. */
const tirar = (projeto: string) => `Tirar ${projeto} e frentes da lista`;

/** `completo`: nenhuma tarefa ficou sem ler. `aoTirar`: só se dá para tirar. */
function Grupo({ nome, projeto, lider, cartoes, vistas, completo, aoTirar }: Time & { completo: boolean; aoTirar?(): void }) {
  const { ctx } = useDux();
  const { abrirBloco } = useArranjo();
  const [mostrando, setMostrando] = useState(false);
  const id = useId();
  return (
    <section className="time" aria-labelledby={id} data-espera={timeEspera({ lider, cartoes }, ctx.esperando) || undefined}>
      <div className="lider">
        <h2 id={id}>{nome}</h2>
        <p><Estado texto={lider ? estadoVivo(lider, ctx.esperando) : "líder fechado"} /></p>
        {cartoes.length > 0 && <p className="resumo menor">{resumo(cartoes).map((n) => <span key={n}>{n} </span>)}</p>}
        <div className="botoes">
          {lider && <Botao nome="Abrir terminal" de={nome} aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />}
          {aoTirar && <Botao nome={tirar(projeto)} de={nome} aoClicar={aoTirar} />}
        </div>
      </div>
      <Chave />
      <div className="tarefas">
        {cartoes.length > 0 && <ul>{cartoes.map((c) => <Cartao key={c.chave} {...c} time={nome} />)}</ul>}
        {!cartoes.length && !vistas.length && completo && <p>Sem tarefas desde a última visita.</p>}
        {vistas.length > 0 && (
          <div className="vistas">
            <p className="menor">{vistas.length === 1 ? "1 entrega já vista" : `${vistas.length} entregas já vistas`}</p>
            <Botao nome={mostrando ? "Esconder" : "Mostrar"} de={`entregas já vistas, ${nome}`} aoClicar={() => setMostrando(!mostrando)} />
          </div>
        )}
        {mostrando && vistas.length > 0 && <ul>{vistas.map((c) => <Cartao key={c.chave} {...c} time={nome} />)}</ul>}
      </div>
    </section>
  );
}

export function Times({ api }: IDockviewPanelProps) {
  const { runs, ausentes, terminais, erroTarefas, erro, conexao, ctx, agora, ultima, desde, emAndamento, naTela, tirados, marcarVisto } = useDux();
  const [marcando, setMarcando] = useState(false);
  const [naoSalvou, setNaoSalvou] = useState<string>();
  /** A pasta do último projeto tirado, para o "Desfazer". */
  const [tirada, setTirada] = useState<string>();
  const [listaNaoSalvou, setListaNaoSalvou] = useState<string>();
  // Sem os terminais, toda tarefa em andamento pareceria parada, e todo líder, fechado.
  const lista = runs && terminais && times(runs, terminais, desde, ctx, emAndamento, tirados);
  const faltam = ausentes.filter((p) => !(norm(p) in tirados));
  const cortou = !!runs && listaCortada(runs);
  const falhou = erro || erroTarefas || (!terminais && conexao?.ok === false);
  const completo = !falhou && conexao?.ok !== false && !faltam.length && !cortou;

  useVisita(api, lista && !erro && !erroTarefas && naTela.ate !== null ? JSON.stringify(naTela) : null);

  function marcar() {
    setMarcando(true);
    marcarVisto().then(() => setNaoSalvou(undefined), (e) => setNaoSalvou(String(e))).finally(() => setMarcando(false));
  }

  function mudarLista(comando: "tirar_projeto" | "devolver_projeto", pasta: string) {
    setTirada(pasta);
    invoke(comando, { pasta }).then(() => setListaNaoSalvou(undefined), (e) => setListaNaoSalvou(String(e)));
  }
  const nomeTirado = tirada && norm(tirada) in tirados && nomeDaPasta(tirada);
  const desfazer = useRef<HTMLDivElement>(null);
  // O botão clicado sumiu com o projeto. Só se o foco se perdeu: a pessoa já pode estar num terminal.
  useEffect(() => {
    if (nomeTirado && document.activeElement === document.body) desfazer.current?.querySelector("button")?.focus();
  }, [nomeTirado, tirada]);

  return (
    <div className="bloco times">
      <div className="cabecalho">
        <p aria-live="polite" className="menor">{desdeQuando(ultima, agora / 1000)}</p>
        {!!lista?.length && <Botao nome="Marcar como visto" de="as entregas dos times" preso={marcando} aoClicar={marcar} />}
      </div>
      {lista && cortou && <p>Mostrando só as {MAXIMO_DE_TAREFAS} tarefas mais novas. Pode haver outras mais antigas.</p>}
      {faltam.map((pasta) => (
        <div key={norm(pasta)} className="cabecalho">
          <p>Não achei a pasta de {nomeDaPasta(pasta)}.</p>
          {lista && conexao?.ok && podeTirar(pasta, lista) && <Botao nome={tirar(nomeDaPasta(pasta))} de="pasta que não achei" aoClicar={() => mudarLista("tirar_projeto", pasta)} />}
        </div>
      ))}
      {erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={erro} />}
      {conexao?.ok === false && <Aviso titulo={SEM_CONEXAO} erro={conexao.erro} tentar={lerDeNovo.conexao} />}
      {erroTarefas && <Aviso titulo="Não deu para ler as tarefas" erro={erroTarefas} tentar={lerDeNovo.tarefas} />}
      {naoSalvou && <Aviso titulo="Não deu para marcar como visto. As entregas continuam aqui." erro={naoSalvou} />}
      {listaNaoSalvou && <Aviso titulo="Não deu para mudar a lista de projetos, ou a mudança pode valer só até fechar o Dux." erro={listaNaoSalvou} />}
      <div aria-live="polite" ref={desfazer}>
        {nomeTirado && <p>{nomeTirado} saiu da lista. <Botao nome="Desfazer" de={nomeTirado} aoClicar={() => mudarLista("devolver_projeto", tirada)} /></p>}
      </div>
      {erroTarefas && lista && <p>As tarefas abaixo são da última leitura que deu certo.</p>}
      {conexao?.ok === false && lista && <p>O estado dos agentes é o último que se sabia.</p>}
      {!lista && !falhou && <p>Lendo as tarefas dos times…</p>}
      {lista?.every((t) => !t.lider && !t.cartoes.length) && completo && (
        <p>{runs?.length ? "Nada novo desde a última visita." : "Nenhum time ainda. Ele aparece quando um líder abre no Herdr."}</p>
      )}
      {lista?.map((t) => <Grupo key={t.chave} {...t} completo={completo} aoTirar={conexao?.ok && t.tiravel ? () => mudarLista("tirar_projeto", t.pasta) : undefined} />)}
    </div>
  );
}
