import { invoke } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useDux, useTimes } from "../estado/useDux";
import { desdeQuando, ha } from "../regras/datas";
import { norm, phases, roleLabel, runOrder } from "../regras/painel";
import { faseDoPapel, papeisDe, umPorPapel, type PapelDoCartao } from "../regras/papeis";
import { ANTERIOR, horaDe } from "../regras/retornos";
import { estadoTarefa, estadoVivo, type SituacaoTarefa } from "../regras/tarefas";
import { listaCortada, MAXIMO_DE_TAREFAS, nomeDoRun, podeTirar, resumo, type CartaoTime, type Time } from "../regras/times";
import type { Run, Terminal } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, lerDeNovo, Novo, SEM_CONEXAO } from "./comum";
import { Recusa, useCliqueCerto } from "./EsperandoVoce";
import { Icone, type NomeDoIcone } from "./Icone";
import { alvoDe } from "./registro";
import { TarefaAberta } from "./TarefaAberta";

/** Menos que isto é uma passada: quem clica no X de uma janela que estava atrás de outra não leu nada. */
const OLHADA = 1000;

/** Conta ao núcleo o que ficou à vista com a janela em foco, para fechar o Dux valer como visita. `naTela` em JSON. */
function useVisita(api: IDockviewPanelProps["api"], naTela: string | null, raiz: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!naTela) return;
    let relogio: ReturnType<typeof setTimeout> | undefined;
    // Os pedidos no alto podem deixar todos os cartões fora da vista. Sem cartão nenhum, a lista é só isso.
    const nomes = raiz.current!.querySelectorAll(".tarefa h3"), aVista = new Set<Element>();
    let viu = !nomes.length;
    function olhar() {
      clearTimeout(relogio);
      if (viu && api.isVisible && document.hasFocus()) relogio = setTimeout(() => invoke("times_na_tela", JSON.parse(naTela!)).catch(() => {}), OLHADA);
    }
    olhar();
    const cartoes = new IntersectionObserver((mudaram) => {
      for (const { target, isIntersecting } of mudaram) aVista[isIntersecting ? "add" : "delete"](target);
      if (viu === aVista.size > 0) return;
      viu = !viu;
      olhar();
    });
    nomes.forEach((nome) => cartoes.observe(nome));
    const visibilidade = api.onDidVisibilityChange(olhar);
    window.addEventListener("focus", olhar);
    window.addEventListener("blur", olhar);
    return () => {
      clearTimeout(relogio);
      cartoes.disconnect();
      visibilidade.dispose();
      window.removeEventListener("focus", olhar);
      window.removeEventListener("blur", olhar);
    };
  }, [api, naTela, raiz]);
}

const nomeDaPasta = (pasta: string) => pasta.split(/[\\/]/).filter(Boolean).pop() ?? pasta;

/** "há 5 min, 2ª rodada, líder fechado" */
const detalhes = (hora: string, { rodada }: SituacaoTarefa, liderFechado?: boolean) =>
  [hora, rodada && `${rodada}ª rodada`, liderFechado && "líder fechado"].filter(Boolean).join(", ");

/** Quem ainda não começou fica sem: a falta do ícone também diz. */
const ICONES: Record<string, NomeDoIcone | undefined> = { ok: "certo", roda: "seta", espera: "atencao", ruim: "erro" };

/** `atual`: o run mais novo do cartão. */
export function Fases({ papeis, atual }: { papeis: PapelDoCartao[]; atual: Run }) {
  const { terminais, ctx } = useDux();
  if (!papeis.length) return null;
  return (
    <ol className="fases" aria-label="Fases">
      {phases(umPorPapel(papeis, terminais ?? [], ctx), [], runOrder(papeis[0].run)).flatMap(([, da]) => da).map((p) => {
        let [cor, estado] = faseDoPapel(p, terminais ?? [], ctx);
        // O cartão já seguiu em frente: uma falha de antes não é a de agora.
        if (cor === "ruim" && p.run.mtime < atual.mtime) [cor, estado] = ["falta", ANTERIOR];
        const icone = ICONES[cor];
        return <li key={p.role} data-fase={cor} title={estado}>{icone && <Icone nome={icone} />}{roleLabel(p.papel)}<span className="so-leitor">, {estado}</span></li>;
      })}
    </ol>
  );
}

/** O que mais importa numa tarefa fechada: o motivo do estado e o retorno mais novo; sem nenhum dos dois, quem trabalha. */
function Fechada({ papeis, situacao, liderFechado, retornos: [ultimo], time }: Omit<CartaoTime, "chave" | "runs"> & { papeis: PapelDoCartao[]; time: string }) {
  const { terminais, ctx, agora } = useDux();
  const { abrirBloco } = useArranjo();
  const { motivo, run } = situacao;
  const vivos = (estado: string) => papeis.filter(({ vivo }) => vivo && estadoVivo(vivo, ctx.esperando) === estado);
  const trabalhando = vivos("trabalhando");
  const autor = papeis.find(({ papel }) => papel === ultimo?.papel);
  // Quem espera a escolha de um modelo não tem terminal, e o de outro papel não ajudaria.
  const noTerminal = vivos("esperando você")[0] ?? trabalhando[0] ?? (situacao.estado === "Esperando você" ? undefined : autor);
  const t = noTerminal?.vivo && terminais?.find((t) => t.address === noTerminal.vivo!.address);
  const quem = (p: PapelDoCartao) => `${roleLabel(p.papel)}, ${nomeDoRun(p.run)}`;
  return (
    <>
      {motivo && <p className="cortado">{motivo}</p>}
      {ultimo && <p className="cortado retorno"><b>{roleLabel(ultimo.papel)}</b>{!ultimo.atual && `, ${ANTERIOR}:`} {ultimo.texto}</p>}
      {!motivo && !ultimo && trabalhando.length > 0 && (
        <p className="cortado">{new Intl.ListFormat("pt-BR").format(new Set(trabalhando.map((p) => roleLabel(p.papel))))} trabalhando</p>
      )}
      <div className="rodape">
        <p className="menor">{ultimo?.novo && <Novo />}{detalhes(ultimo ? horaDe(ultimo, agora) : ha(agora - run.mtime * 1000), situacao, liderFechado)}</p>
        <div className="botoes">
          {t && <Botao nome="Terminal" de={`${quem(noTerminal!)}, ${time}`} quieto icone="terminal" aoClicar={() => abrirBloco("terminal", alvoDe(t))} />}
          {autor?.papel.report && (
            <Botao nome="Relatório" de={`${quem(autor)}, ${time}`} quieto icone="relatorio" aoClicar={() => abrirBloco("relatorio", { caminho: autor.papel.report!, titulo: quem(autor), time })} />
          )}
        </div>
      </div>
    </>
  );
}

function Cartao({ chave, runs, situacao, liderFechado, retornos, time, lider }: CartaoTime & { time: string; lider?: Terminal }) {
  const { terminais, ctx, agora, abertos, abrirCartao } = useDux();
  const aberto = abertos[chave] ?? false;
  const papeis = papeisDe(runs, terminais ?? []);
  const mudou = (run: Run) => ha(agora - run.mtime * 1000);
  return (
    <li className="tarefa" data-cartao={chave} tabIndex={-1}>
      <div className="linha">
        <div className="alto">
          <h3><button type="button" aria-expanded={aberto} onClick={() => abrirCartao(chave, !aberto)}>{nomeDoRun(runs[0])}</button></h3>
          <Estado texto={situacao.estado} />
        </div>
        <Fases papeis={papeis} atual={runs.reduce((a, b) => (b.mtime > a.mtime ? b : a))} />
        {aberto ? (
          <>
            {situacao.motivo && <p>{situacao.motivo}</p>}
            <p className="menor">{detalhes(mudou(situacao.run), situacao, liderFechado)}</p>
          </>
        ) : <Fechada papeis={papeis} situacao={situacao} liderFechado={liderFechado} retornos={retornos} time={time} />}
      </div>
      {aberto && (runs.length === 1 ? <TarefaAberta run={runs[0]} time={time} lider={lider} /> : runs.map((r) => {
        const dele = estadoTarefa(r, terminais ?? [], ctx);
        return (
          <div key={r.dir} className="parte">
            <div className="alto">
              <h4>{r.run === r.grupo ? "Tarefa inicial" : nomeDoRun(r)}</h4>
              <Estado texto={dele.estado} />
            </div>
            {dele.motivo && <p>{dele.motivo}</p>}
            <p className="menor">{detalhes(mudou(r), dele)}</p>
            <TarefaAberta run={r} time={time} lider={lider} />
          </div>
        );
      }))}
    </li>
  );
}

/** Sair da lista leva junto todos os times da pasta e as frentes dela. */
const Tirar = ({ projeto, de, aoTirar }: { projeto: string; de: string; aoTirar(): void }) =>
  <Botao nome="Tirar da lista" de={`${projeto} e frentes, ${de}`} quieto aoClicar={aoTirar} />;

/** `completo`: nenhuma tarefa ficou sem ler. `aoTirar`: só se dá para tirar. */
function Grupo({ chave, nome, projeto, lider, cartoes, vistas, completo, aoTirar }: Time & { completo: boolean; aoTirar?(): void }) {
  const { ctx } = useDux();
  const { abrirBloco } = useArranjo();
  const [mostrando, setMostrando] = useState(false);
  const id = useId();
  const grade = (lista: CartaoTime[]) => <ul className="grade">{lista.map((c) => <Cartao key={c.chave} {...c} time={nome} lider={lider} />)}</ul>;
  return (
    <section className="time" data-time={chave} tabIndex={-1} aria-labelledby={id}>
      <div className="cabecalho">
        <div className="nome-time">
          <h2 id={id}>{nome}</h2>
          <Estado texto={lider ? estadoVivo(lider, ctx.esperando) : "líder fechado"} />
          {cartoes.length > 0 && <p className="resumo menor">{resumo(cartoes).join(", ")}</p>}
        </div>
        <div className="botoes">
          {lider && <Botao nome="Abrir terminal" de={nome} quieto icone="terminal" aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />}
          {aoTirar && <Tirar projeto={projeto} de={nome} aoTirar={aoTirar} />}
        </div>
      </div>
      {cartoes.length > 0 && grade(cartoes)}
      {!cartoes.length && !vistas.length && completo && <p className="menor">Sem tarefas desde a última visita.</p>}
      {vistas.length > 0 && (
        <div className="vistas">
          <p className="menor">{vistas.length === 1 ? "1 entrega já vista" : `${vistas.length} entregas já vistas`}</p>
          <Botao nome={mostrando ? "Esconder" : "Mostrar"} de={`entregas já vistas, ${nome}`} quieto aoClicar={() => setMostrando(!mostrando)} />
        </div>
      )}
      {mostrando && vistas.length > 0 && grade(vistas)}
    </section>
  );
}

export function Times({ api }: IDockviewPanelProps) {
  const { runs, ausentes, terminais, erroTarefas, erro, conexao, agora, ultima, naTela, tirados, marcarVisto } = useDux();
  const [marcando, setMarcando] = useState(false);
  const [naoSalvou, setNaoSalvou] = useState<string>();
  /** A pasta do último projeto tirado, para o "Desfazer". */
  const [tirada, setTirada] = useState<string>();
  const [listaNaoSalvou, setListaNaoSalvou] = useState<string>();
  const lista = useTimes();
  const faltam = ausentes.filter((p) => !(norm(p) in tirados));
  const cortou = !!runs && listaCortada(runs);
  const falhou = erro || erroTarefas || (!terminais && conexao?.ok === false);
  const completo = !falhou && conexao?.ok !== false && !faltam.length && !cortou;

  const raiz = useRef<HTMLDivElement>(null);
  useVisita(api, lista && !erro && !erroTarefas && naTela.ate !== null ? JSON.stringify(naTela) : null, raiz);
  // Um pedido que chega empurra "Marcar como visto", que não tem volta.
  const { aoClicar, recusa } = useCliqueCerto(raiz);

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
    <>
      <div className="bloco times" ref={raiz} onClickCapture={aoClicar}>
        <div className="cabecalho">
          <p aria-live="polite" className="menor">{desdeQuando(ultima, agora / 1000)}</p>
          {!!lista?.length && <Botao nome="Marcar como visto" de="as entregas dos times" escreve quieto icone="certo" preso={marcando} aoClicar={marcar} />}
        </div>
        {lista && cortou && <p>Mostrando só as {MAXIMO_DE_TAREFAS} tarefas mais novas. Pode haver outras mais antigas.</p>}
        {faltam.map((pasta) => (
          <div key={norm(pasta)} className="cabecalho">
            <p>Não achei a pasta de {nomeDaPasta(pasta)}.</p>
            {lista && conexao?.ok && podeTirar(pasta, lista) && <Tirar projeto={nomeDaPasta(pasta)} de="pasta que não achei" aoTirar={() => mudarLista("tirar_projeto", pasta)} />}
          </div>
        ))}
        {erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={erro} />}
        {conexao?.ok === false && <Aviso titulo={SEM_CONEXAO} erro={conexao.erro} tentar={lerDeNovo.conexao} />}
        {conexao?.ok === false && <p>As perguntas dos agentes voltam quando a conexão voltar.</p>}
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
      <Recusa recusa={recusa} />
    </>
  );
}
