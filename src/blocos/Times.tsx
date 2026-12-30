import { invoke } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useAbrirLider, useTimesDaTela } from "../estado/useAbrirLider";
import { useDux } from "../estado/useDux";
import { desdeQuando, ha } from "../regras/datas";
import { estadoDoTime, listaDeTimes, nomeDaLinha, situacaoDaLinha, type GrupoDaLista, type Linha } from "../regras/lista";
import { orgDaPasta, pastaNaTela } from "../regras/organizacoes";
import { norm } from "../regras/painel";
import { alvoDoTime, estadoSemLider } from "../regras/projetos";
import { DEMORANDO } from "../regras/volta";
import { dentro } from "../regras/tarefas";
import { liderDentro, listaCortada, MAXIMO_DE_TAREFAS, podeTirar, resumo, type Time } from "../regras/times";
import type { Organizacoes } from "../tipos";
import { useArranjo, useNoArranjo } from "./Arranjo";
import { Aviso, Botao, EstadoDoLider, IconeDoEstado, lerDeNovo, LetraDoProjeto, Novo, PERGUNTAS_VOLTAM, SEM_CONEXAO, TrazerLider, ULTIMO_ESTADO } from "./comum";
import { Detalhe } from "./Detalhe";
import { desde, Recusa, SobreOsPedidos, useCliqueCerto, useFocoQueFica } from "./EsperandoVoce";
import { AbrirLider, Andamento, NomeDaOrganizacao } from "./NovoLider";
import { alvoDe } from "./registro";
import "./times.css";

/** Menos que isto é uma passada: quem clica no X de uma janela que estava atrás de outra não leu nada. */
const OLHADA = 1000;

/** Chama `feito` quando `alvo` ficou à vista com a janela em foco. `oQue`, em JSON: outro conta o tempo de novo. */
function useOlhada(api: IDockviewPanelProps["api"], alvo: RefObject<HTMLElement | null>, oQue: string | null, feito: (oQue: string) => void) {
  useEffect(() => {
    if (!oQue) return;
    let relogio: ReturnType<typeof setTimeout> | undefined, viu = false;
    function olhar() {
      clearTimeout(relogio);
      if (viu && api.isVisible && document.hasFocus()) relogio = setTimeout(() => feito(oQue!), OLHADA);
    }
    const vigia = new IntersectionObserver((mudou) => {
      const { isIntersecting } = mudou[mudou.length - 1];
      if (viu === isIntersecting) return;
      viu = isIntersecting;
      olhar();
    });
    vigia.observe(alvo.current!);
    const visibilidade = api.onDidVisibilityChange(olhar);
    window.addEventListener("focus", olhar);
    window.addEventListener("blur", olhar);
    return () => {
      clearTimeout(relogio);
      vigia.disconnect();
      visibilidade.dispose();
      window.removeEventListener("focus", olhar);
      window.removeEventListener("blur", olhar);
    };
  }, [api, alvo, oQue, feito]);
}

/** Conta ao núcleo o que a pessoa viu, para fechar o Dux valer como visita. */
const contarVisita = (naTela: string) => void invoke("times_na_tela", JSON.parse(naTela)).catch(() => {});

/** Abre Times, escolhe a linha e leva o foco a ela, ou ao nome no detalhe se só cabe um dos dois. */
export function useIrALinha() {
  const { abrirBloco } = useArranjo();
  return (chave: string) => {
    abrirBloco("times");
    const linha = [...document.querySelectorAll<HTMLElement>(".linha-do-time")].find((li) => li.dataset.chave === chave);
    const botao = linha?.querySelector("button");
    botao?.focus();
    botao?.click();
  };
}

/** Abre Times e leva a rolagem e o foco ao grupo de um time. */
export function useIrAoTime() {
  const { abrirBloco } = useArranjo();
  return (chave: string) => {
    abrirBloco("times");
    const time = [...document.querySelectorAll<HTMLElement>("[data-time]")].find((t) => t.dataset.time === chave);
    const lista = time?.closest(".lista");
    // Onde só cabe um dos dois, o detalhe pode estar na frente dela.
    if (lista && getComputedStyle(lista).display === "none") lista.parentElement!.querySelector<HTMLElement>(".detalhe > .volta button")?.click();
    time?.scrollIntoView();
    time?.focus({ preventScroll: true });
  };
}

const nomeDaPasta = (pasta: string) => pasta.split(/[\\/]/).filter(Boolean).pop() ?? pasta;

/** `solta`: fora do grupo de um time. */
function LinhaDaLista({ linha, atual, solta, escolher }: { linha: Linha; atual: boolean; solta?: boolean; escolher(chave: string): void }) {
  const dux = useDux(), { terminais, adiados, ctx, agora } = dux;
  const { chave, cartao, pedidos } = linha, ultimo = cartao?.retornos[0];
  const { estado, curto } = situacaoDaLinha(linha, adiados, terminais ?? [], ctx);
  // Ao lado de "QA espera você", a hora é a da espera, ou nenhuma: a do último retorno mentiria.
  const em = pedidos.length > 0 ? desde(pedidos[0], dux) : (ultimo?.em ?? cartao!.situacao.run.mtime) * 1000;
  return (
    // O foco de uma linha que sumiu vem para a vizinha, e não para o botão dela.
    <li className="linha-do-time" data-chave={chave} data-pedidos={pedidos.map((i) => i.chave).join("\n")} data-estado={estado.toLowerCase()} tabIndex={-1}>
      <button type="button" aria-current={atual || undefined} onClick={() => escolher(chave)}>
        <span className="lugar-do-icone"><IconeDoEstado estado={estado} /></span>
        <b>{nomeDaLinha(linha, solta)}</b>{" "}
        {em !== null && <span className="menor hora">{ha(agora - em)}</span>}{" "}
        <span className="menor dito">{ultimo?.novo && <Novo />}{curto}</span>
      </button>
    </li>
  );
}

/** Sair da lista leva junto todos os times da pasta e as frentes dela. */
const Tirar = ({ projeto, de, aoTirar }: { projeto: string; de: string; aoTirar(): void }) =>
  <Botao nome="Tirar da lista" de={`${projeto} e frentes, ${de}`} escreve quieto aoClicar={aoTirar} />;

/** Leva o projeto do time, com o que há dentro da pasta, a outra organização. `recusa`: por que a última vez não deu. */
function Mover({ time: { pasta, projeto, nome }, recusa, aoMover }: { time: Time; recusa?: string; aoMover(para: string): void }) {
  const { orgs, terminais } = useDux();
  const id = useId(), tudo = useRef<HTMLDivElement>(null), [aberta, setAberta] = useState(false);
  const preso = liderDentro(pasta, terminais ?? []);
  const de = `${projeto} e frentes, ${nome}`;
  function mover(para: string) {
    // Antes de a lista sumir com o foco dentro.
    tudo.current!.querySelector("button")!.focus();
    setAberta(false);
    aoMover(para);
  }
  return (
    <div className="mover" ref={tudo}>
      <Botao nome="Mover para" de={de} quieto preso={preso} porque={preso ? id : undefined} expandido={aberta && !preso} aoClicar={() => setAberta(!aberta)} />
      {preso ? <p id={id} className="menor">Feche o líder deste projeto antes de mover.</p>
        : aberta ? orgs.lista.filter((o) => o.id !== orgDaPasta(pasta, orgs)).map((o) => (
          <button key={o.id} type="button" aria-label={`Mover para ${o.nome}: ${de}`} data-escreve data-quieto onClick={() => mover(o.id)}><NomeDaOrganizacao org={o} /></button>
        ))
        : recusa && <p role="alert" className="menor">{recusa}</p>}
    </div>
  );
}

/** Um projeto que a pessoa levou, ou tentou levar, a outra organização. */
interface Mudanca {
  /** Do time em que ela clicou: outros podem ser da mesma pasta. */
  chave: string;
  pasta: string;
  nome: string;
  de: string;
  para: string;
  /** A organização que estava na tela: noutra, o nome do projeto não aparece. */
  tela: string | null;
  /** O lugar do time na lista. */
  lugar: number;
  /** Os registros que havia nele e dentro dele: mover os apaga. */
  antes: Record<string, string>;
  /** Por que ela não foi. */
  recusa?: string;
  naoDesfez?: string;
}

/** Se o projeto está onde a mudança o pôs e desfazer o leva mesmo de volta: nada mudou nele, nem na organização de antes. */
function valeu({ pasta, de, para, antes }: Mudanca, orgs: Organizacoes) {
  const { [norm(pasta)]: agora, ...outros } = orgs.projetos;
  return agora === para && !Object.keys(outros).some((p) => dentro(p, pasta)) && orgDaPasta(pasta, { ...orgs, projetos: { ...outros, ...antes } }) === de;
}

/** `completo`: nenhuma tarefa ficou sem ler. `aoTirar`: só se dá para tirar. */
function Grupo({ time, linhas, vistas, mostrando, aoMostrar, completo, atual, escolher, recusa, aoMover, aoTirar }: GrupoDaLista & {
  vistas: Linha[];
  mostrando: boolean;
  aoMostrar(): void;
  completo: boolean;
  atual: string | null;
  escolher(chave: string): void;
  /** Ver `Mover`. */
  recusa?: string;
  aoMover?(para: string): void;
  aoTirar?(): void;
}) {
  const { chave, nome, projeto, pasta, lider, vaga, cartoes } = time;
  const { ctx } = useDux();
  const { equipes } = useAbrirLider();
  const estado = estadoDoTime({ time, linhas }, ctx), semAgente = lider && ctx.semAgente?.get(lider.address);
  // O líder de um time que trabalha ou espera a pessoa pode estar fechado, ou ainda voltar.
  const doLider = lider ? semAgente && `líder ${semAgente}` : estadoSemLider(time);
  const { abrirBloco } = useArranjo();
  const id = useId(), alvo = vaga && alvoDoTime(vaga, equipes);
  const lista = (linhas: Linha[]) => <ul>{linhas.map((l) => <LinhaDaLista key={l.chave} linha={l} atual={l.chave === atual} escolher={escolher} />)}</ul>;
  // Só com líder: o foco de um projeto tirado da lista vai para o "Desfazer", e não para um vizinho.
  return (
    <section className="time" data-time={chave} data-chave={lider && chave} tabIndex={-1} aria-labelledby={id}>
      <div className="nome-do-time">
        <LetraDoProjeto pasta={pasta} nome={projeto} />
        <h2 id={id}>{nome}</h2>
      </div>
      <div className="do-lider">
        <p className="menor"><EstadoDoLider texto={estado} />{doLider && estado !== (semAgente ?? doLider) && <span>, {doLider}</span>}{cartoes.length > 0 && <span className="resumo">{resumo(cartoes, (c) => linhas.some((l) => l.paraDepois && l.cartao === c)).join(", ")}</span>}</p>
        {lider && <TrazerLider lider={lider} de={nome} />}
        {lider && <Botao nome="Abrir terminal" de={nome} quieto aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />}
        {alvo && <><AbrirLider alvo={alvo} de={projeto} /><Andamento alvo={alvo} /></>}
        {aoMover && <Mover time={time} recusa={recusa} aoMover={aoMover} />}
        {aoTirar && <Tirar projeto={projeto} de={nome} aoTirar={aoTirar} />}
      </div>
      {linhas.length > 0 && lista(linhas)}
      {lider && !linhas.length && !vistas.length && completo && <p className="menor">Sem tarefas desde a última visita.</p>}
      {vistas.length > 0 && (
        <div className="vistas">
          <p className="menor">{vistas.length === 1 ? "1 entrega já vista" : `${vistas.length} entregas já vistas`}</p>
          <Botao nome={mostrando ? "Esconder" : "Mostrar"} de={`entregas já vistas, ${nome}`} quieto expandido={mostrando} aoClicar={aoMostrar} />
        </div>
      )}
      {mostrando && vistas.length > 0 && lista(vistas)}
    </section>
  );
}

/** Uma lista à esquerda e, ao lado, a linha escolhida inteira. O que chega muda a lista, nunca a escolha, a rolagem ou o foco da pessoa. */
export function Times({ api, containerApi }: IDockviewPanelProps) {
  const {
    runs, ausentes, terminais, erroTarefas, erro, conexao, agora, ultima, naTela, tirados, volta, ctx, marcarVisto, itens, adiados, escolhida, escolher, naoLidas, ler, orgs,
  } = useDux();
  const [marcando, setMarcando] = useState(false);
  const [naoSalvou, setNaoSalvou] = useState<string>();
  /** A pasta do último projeto tirado, para o "Desfazer". */
  const [tirada, setTirada] = useState<string>();
  const [listaNaoSalvou, setListaNaoSalvou] = useState<string>();
  /** A última que valeu, para o "Desfazer". */
  const [movido, setMovido] = useState<Mudanca>();
  /** A que ainda não valeu, ou foi recusada. */
  const [tentativa, setTentativa] = useState<Mudanca>();
  /** Os times com as entregas já vistas abertas, por `chave`. */
  const [mostrando, setMostrando] = useState<Record<string, boolean>>({});
  /** Onde só cabe um dos dois, é o detalhe que está na tela. */
  const [abriu, setAbriu] = useState(false);
  const separado = useNoArranjo(containerApi, (api) => !!api.getPanel("esperando"));
  const { novoLider } = useArranjo();
  const lista = useTimesDaTela();
  const faltam = ausentes.filter((p) => !(norm(p) in tirados) && pastaNaTela(p, orgs));
  const cortou = !!runs && listaCortada(runs);
  const falhou = erro || erroTarefas || (!terminais && conexao?.ok === false);
  const completo = !falhou && conexao?.ok !== false && !faltam.length && !cortou;

  const { soltos, grupos } = useMemo(() => {
    const { soltos, grupos } = listaDeTimes(lista ?? [], itens, adiados, terminais ?? [], runs ?? []);
    return { soltos, grupos: grupos.map((g) => ({
      ...g, vistas: g.time.vistas.filter((c) => !g.linhas.some((l) => l.cartao === c)).map((cartao): Linha => ({ chave: cartao.chave, cartao, pedidos: [], paraDepois: false })),
    })) };
  }, [lista, itens, adiados, terminais, runs]);
  const naLista = [
    ...soltos.map((linha) => ({ linha, time: undefined })),
    ...grupos.flatMap(({ time, linhas, vistas }) => [...linhas, ...(mostrando[time.chave] ? vistas : [])].map((linha) => ({ linha, time }))),
  ];
  const atual = naLista.find(({ linha }) => linha.chave === escolhida);
  // Só a primeira vez, e com as tarefas lidas: antes delas, a linha de um pedido ainda muda de lugar.
  const primeira = lista || falhou ? naLista[0]?.linha.chave : undefined;
  useLayoutEffect(() => {
    if (escolhida === null && primeira !== undefined) escolher(primeira);
  }, [escolhida, primeira, escolher]);

  // Quem diz que mudou é a lista: com o disco cheio, o pedido falha e o projeto muda até fechar o Dux.
  if (tentativa && !tentativa.recusa && valeu(tentativa, orgs)) {
    setTentativa(undefined);
    setMovido(tentativa);
    setTirada(undefined);
  }
  const foi = movido?.tela === orgs.na_tela && valeu(movido, orgs) ? movido : undefined;
  const naoDesfez = foi?.naoDesfez, foiPara = foi && !naoDesfez && orgs.lista.find((o) => o.id === foi.para)?.nome;
  const coluna = useRef<HTMLDivElement>(null), detalhe = useRef<HTMLElement>(null), desfazer = useRef<HTMLDivElement>(null);
  // Antes do `useFocoQueFica`, que só conhece os times com líder: o foco que saiu com o time vai para o vizinho.
  useLayoutEffect(() => {
    if (!foiPara || document.activeElement !== document.body) return;
    const times = coluna.current!.querySelectorAll<HTMLElement>("[data-time]");
    (times[Math.min(movido!.lugar, times.length - 1)] ?? desfazer.current!.querySelector("button")).focus();
  }, [foiPara, movido]);

  const foco = useFocoQueFica([...grupos.flatMap(({ time }) => (time.lider ? time.chave : [])), ...(atual?.linha.pedidos ?? []).map((i) => i.chave), "detalhe", ...naLista.map(({ linha }) => linha.chave)]);
  const { aoClicar, recusa } = useCliqueCerto(foco.ref);

  useOlhada(api, foco.ref, lista && !erro && !erroTarefas && naTela.ate !== null ? JSON.stringify(naTela) : null, contarVisita);
  const porLer = (atual?.linha.cartao?.runs ?? []).filter((r) => r.dir in naoLidas).map((r) => [r.dir, naoLidas[r.dir]]);
  const foiLida = useCallback((lidas: string) => ler(JSON.parse(lidas)), [ler]);
  useOlhada(api, detalhe, porLer.length ? JSON.stringify(Object.fromEntries(porLer)) : null, foiLida);

  function escolherLinha(chave: string) {
    // Já desenhado, para o foco ter onde cair.
    flushSync(() => {
      escolher(chave);
      setAbriu(true);
    });
    if (getComputedStyle(coluna.current!).display === "none") detalhe.current!.querySelector("h2")?.focus();
  }
  function voltar() {
    flushSync(() => setAbriu(false));
    const linhas = [...coluna.current!.querySelectorAll<HTMLElement>(".linha-do-time")];
    ((linhas.find((li) => li.dataset.chave === escolhida) ?? linhas[0])?.querySelector("button") ?? foco.ref.current)?.focus();
  }

  function marcar() {
    setMarcando(true);
    marcarVisto().then(() => setNaoSalvou(undefined), (e) => setNaoSalvou(String(e))).finally(() => setMarcando(false));
  }

  function mudarLista(comando: "tirar_projeto" | "devolver_projeto", pasta: string) {
    setTirada(pasta);
    setMovido(undefined);
    setTentativa(undefined);
    invoke(comando, { pasta }).then(() => setListaNaoSalvou(undefined), (e) => setListaNaoSalvou(String(e)));
  }
  /** Depois de um erro: só o núcleo sabe se foi uma recusa ou se mudou sem salvar, e o evento da mudança pode chegar depois. */
  const valeuNoNucleo = (mudanca: Mudanca) => invoke<{ organizacoes: Organizacoes }>("estado_atual").then((e) => valeu(mudanca, e.organizacoes), () => false);
  function mover({ chave, pasta, projeto }: Time, lugar: number, para: string) {
    const antes = Object.fromEntries(Object.entries(orgs.projetos).filter(([p]) => dentro(p, pasta)));
    const mudanca: Mudanca = { chave, pasta, nome: projeto, de: orgDaPasta(pasta, orgs), para, tela: orgs.na_tela, lugar, antes };
    setTentativa(mudanca);
    invoke("mover_projeto", { pasta, id: para }).then(() => setListaNaoSalvou(undefined), async (e) => {
      if (await valeuNoNucleo(mudanca)) setListaNaoSalvou(String(e));
      else setTentativa((t) => (t === mudanca ? { ...t, recusa: String(e) } : t));
    });
  }
  function devolver(mudanca: Mudanca) {
    const { pasta, antes } = mudanca, trocar = (nova?: Mudanca) => setMovido((m) => (m === mudanca ? nova : m));
    invoke("desfazer_mover", { pasta, antes }).then(() => { trocar(); setListaNaoSalvou(undefined); }, async (e) => {
      if (await valeuNoNucleo(mudanca)) return trocar({ ...mudanca, naoDesfez: String(e) });
      trocar();
      setListaNaoSalvou(String(e));
    });
  }
  const nomeTirado = tirada && norm(tirada) in tirados && pastaNaTela(tirada, orgs) && nomeDaPasta(tirada);
  // O botão clicado sumiu com o projeto. Só se o foco se perdeu: a pessoa já pode estar num terminal.
  useEffect(() => {
    if ((nomeTirado || naoDesfez) && [document.body, foco.ref.current].includes(document.activeElement as HTMLDivElement)) {
      desfazer.current?.querySelector("button")?.focus();
      // O texto da falha vem antes do botão.
      if (naoDesfez) desfazer.current?.scrollIntoView({ block: "nearest" });
    }
  }, [nomeTirado, tirada, naoDesfez, foco.ref]);

  return (
    <>
      <div className="bloco times" data-abriu={abriu || undefined} {...foco} onClickCapture={aoClicar}>
        <div className="lista" ref={coluna}>
          <div className="cabecalho">
            <p aria-live="polite" className="menor">{desdeQuando(ultima, agora / 1000)}</p>
            {lista?.some((t) => t.lider || t.cartoes.length || t.vistas.length) && <Botao nome="Marcar como visto" de="as entregas dos times" escreve quieto preso={marcando} aoClicar={marcar} />}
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
          {conexao?.ok === false && <p>{PERGUNTAS_VOLTAM}</p>}
          {volta?.erro && !!ctx.semAgente?.size && (volta.erro === DEMORANDO
            ? <Aviso titulo="Os líderes estão demorando a voltar" erro={null} />
            : <Aviso titulo="Não deu para trazer os líderes de volta" saida="Use “Trazer de volta” em cada time." erro={volta.erro} />)}
          {erroTarefas && <Aviso titulo="Não deu para ler as tarefas" erro={erroTarefas} tentar={lerDeNovo.tarefas} />}
          {naoSalvou && <Aviso titulo="Não deu para marcar como visto. As entregas continuam aqui." erro={naoSalvou} />}
          {listaNaoSalvou && <Aviso titulo="Não deu para mudar a lista de projetos, ou a mudança pode valer só até fechar o Dux." erro={listaNaoSalvou} />}
          {/* Com o bloco Esperando você aberto, é ele que diz. */}
          {!separado && <SobreOsPedidos emTimes />}
          <div className="desfazer" data-foi={!!foiPara || undefined} ref={desfazer}>
            <div aria-live="polite">
              {foiPara && <p>{movido!.nome} foi para {foiPara}. <Botao nome="Desfazer" de={movido!.nome} escreve aoClicar={() => devolver(movido!)} /></p>}
              {nomeTirado && <p>{nomeTirado} saiu da lista. <Botao nome="Desfazer" de={nomeTirado} escreve aoClicar={() => mudarLista("devolver_projeto", tirada)} /></p>}
            </div>
            {naoDesfez && <Aviso titulo={`Não deu para desfazer a mudança de ${movido!.nome}.`} erro={naoDesfez} tentar={() => devolver(movido!)} />}
          </div>
          {erroTarefas && lista && <p>As tarefas abaixo são da última leitura que deu certo.</p>}
          {conexao?.ok === false && lista && <p>{ULTIMO_ESTADO}</p>}
          {!lista && !falhou && <p>Lendo as tarefas dos times…</p>}
          {lista?.every((t) => !t.lider && !t.cartoes.length) && completo && (
            runs?.some((r) => pastaNaTela(r.project || r.folder, orgs)) ? <p>Nada novo desde a última visita.</p>
              : !lista.length && <p>Nenhum time ainda. Ele aparece quando um líder abre no Herdr. <Botao nome="Novo líder" de="Times" aoClicar={novoLider} /></p>
          )}
          {soltos.length > 0 && (
            <section className="time" aria-labelledby="outros-agentes">
              <div className="nome-do-time"><h2 id="outros-agentes">Outros agentes</h2></div>
              <ul>{soltos.map((l) => <LinhaDaLista key={l.chave} linha={l} solta atual={l.chave === escolhida} escolher={escolherLinha} />)}</ul>
            </section>
          )}
          {grupos.map((g, i) => (
            <Grupo
              key={g.time.chave}
              {...g}
              mostrando={!!mostrando[g.time.chave]}
              aoMostrar={() => setMostrando((m) => ({ ...m, [g.time.chave]: !m[g.time.chave] }))}
              completo={completo}
              atual={escolhida}
              escolher={escolherLinha}
              recusa={tentativa?.chave === g.time.chave && orgDaPasta(tentativa.pasta, orgs) !== tentativa.para ? tentativa.recusa : undefined}
              aoMover={orgs.lista.length > 1 && conexao?.ok && g.time.pasta && !liderDentro(g.time.pasta, terminais ?? []) ? (para) => mover(g.time, i, para) : undefined}
              aoTirar={conexao?.ok && g.time.tiravel ? () => mudarLista("tirar_projeto", g.time.pasta) : undefined}
            />
          ))}
        </div>
        <Detalhe ref={detalhe} linha={atual?.linha} time={atual?.time} sumiu={escolhida !== null} voltar={voltar} />
      </div>
      <Recusa recusa={recusa} />
    </>
  );
}
