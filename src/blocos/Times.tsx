import { invoke } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useAbrirLider, useTimesDaTela } from "../estado/useAbrirLider";
import { useDux } from "../estado/useDux";
import { arquivadas, MAXIMO_DE_ARQUIVADAS } from "../regras/arquivo";
import { desdeQuando, ha } from "../regras/datas";
import { dicaDaLinha, emAndamento, estadoDoLider, listaDeTimes, modeloDoLider, nomeDaLinha, situacaoDaLinha, type GrupoDaLista, type Linha } from "../regras/lista";
import { pastaNaTela } from "../regras/organizacoes";
import { norm } from "../regras/painel";
import { papeisDaLinha, terminalQueSepara, type PapelDaLinha } from "../regras/menu";
import { alvoDoTime } from "../regras/projetos";
import { DEMORANDO, doMotorDoDux, responde, semMotor } from "../regras/volta";
import { liderDentro, listaCortada, MAXIMO_DE_TAREFAS, podeTirar, resumo } from "../regras/times";
import { useArranjo, useNoArranjo } from "./Arranjo";
import { Arquivadas, noArquivo, useArquivo } from "./Arquivo";
import { aoAbrirUm, Aviso, Botao, IconeDoEstado, lerDeNovo, LetraDoProjeto, Novo, SemConexao, TrazerLider, ultimoEstado, UmaLinha, useAlturaPresa } from "./comum";
import { Detalhe } from "./Detalhe";
import { desde, Recusa, SobreOsPedidos, useCliqueCerto, useFocoQueFica } from "./EsperandoVoce";
import { Mover, nomeDaPasta, Tirar, useMudarProjetos } from "./MudarProjetos";
import { AbrirLider, Andamento } from "./NovoLider";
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

/** Um papel na linha dele, no menu e em Times: abre o terminal ou, sem ele, leva à tarefa. */
export function LinhaDoPapel({ papel: { nome, estado, modelo, terminal }, verTarefa }: { papel: PapelDaLinha; verTarefa(): void }) {
  const { abrirBloco } = useArranjo();
  return (
    <li>
      <button type="button" data-item data-linha title={`${[nome, modelo].filter(Boolean).join(", ")}: ${terminal ? "abrir terminal" : "ver a tarefa"}`} onClick={terminal ? () => abrirBloco("terminal", alvoDe(terminal)) : verTarefa}>
        <UmaLinha estado={estado} modelo={modelo}><span className="texto">{nome}</span></UmaLinha>
      </button>
    </li>
  );
}

/** Uma tarefa e, na escolhida e nas que andam, quem trabalha nela. `solta`: fora do grupo de um time. */
function LinhaDaLista({ linha, atual, solta, vista, escolher }: { linha: Linha; atual: boolean; solta?: boolean; /** Uma entrega já vista: só o nome. */ vista?: boolean; escolher(chave: string): void }) {
  const dux = useDux(), { terminais, adiados, ctx, agora } = dux;
  const { chave, cartao, pedidos } = linha, ultimo = cartao?.retornos[0];
  const { estado, curto } = situacaoDaLinha(linha, adiados, terminais ?? [], ctx);
  const papeis = !vista && (atual || emAndamento(linha)) ? papeisDaLinha(linha, adiados, terminais ?? [], ctx) : [];
  // Ao lado de "QA espera você", a hora é a da espera, ou nenhuma: a do último retorno mentiria.
  const em = pedidos.length > 0 ? desde(pedidos[0], dux) : (ultimo?.em ?? cartao!.situacao.run.mtime) * 1000;
  return (
    // O foco de uma linha que sumiu vem para a vizinha, e não para o botão dela.
    <li className="linha-do-time" data-chave={chave} data-pedidos={pedidos.map((i) => i.chave).join("\n")} data-estado={estado.toLowerCase()} tabIndex={-1}>
      <button type="button" data-linha aria-current={atual || undefined} title={cartao && dicaDaLinha(linha)} onClick={() => escolher(chave)}>
        <span className="lugar-do-icone"><IconeDoEstado estado={estado} /></span>
        <b>{nomeDaLinha(linha, solta)}</b>{" "}
        {em !== null && <span className="menor hora">{ha(agora - em)}</span>}{" "}
        <span className="menor dito">{ultimo?.novo && <Novo />}{curto}</span>
      </button>
      {papeis.length > 0 && <ul aria-label={`Papéis: ${nomeDaLinha(linha)}`}>{papeis.map((papel) => <LinhaDoPapel key={papel.role} papel={papel} verTarefa={() => escolher(chave)} />)}</ul>}
    </li>
  );
}

/** `completo`: nenhuma tarefa ficou sem ler. `aoTirar`: só se dá para tirar. */
function Grupo({ time, linhas, vistas, terminal, mostrando, aoMostrar, completo, atual, escolher, recusa, aoMover, aoTirar }: GrupoDaLista & {
  vistas: Linha[];
  /** Ver `terminalQueSepara`. */
  terminal?: string;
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
  const { abrirBloco } = useArranjo();
  const id = useId(), alvo = vaga && alvoDoTime(vaga, equipes);
  const lista = (linhas: Linha[], vista?: boolean) => <ul>{linhas.map((l) => <LinhaDaLista key={l.chave} linha={l} vista={vista} atual={l.chave === atual} escolher={escolher} />)}</ul>;
  // Só com líder: o foco de um projeto tirado da lista vai para o "Desfazer", e não para um vizinho.
  return (
    <section className="time" data-time={chave} data-chave={lider && chave} tabIndex={-1} aria-labelledby={id}>
      <div className="nome-do-time">
        <LetraDoProjeto pasta={pasta} nome={projeto} />
        <UmaLinha como="div" inteiro estado={estadoDoLider(time, ctx)} modelo={modeloDoLider(time, ctx)} terminal={terminal}><h2 id={id}>{nome}</h2></UmaLinha>
      </div>
      <div className="do-lider">
        {cartoes.length > 0 && <p className="menor resumo">{resumo(cartoes, (c) => linhas.some((l) => l.paraDepois && l.cartao === c)).join(", ")}</p>}
        {lider && <TrazerLider lider={lider} de={nome} />}
        {lider && <Botao nome="Abrir terminal" de={nome} quieto aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />}
        {alvo && <><AbrirLider alvo={alvo} de={projeto} /><Andamento alvo={alvo} /></>}
        {aoMover && <Mover pasta={pasta} de={`${projeto} e frentes, ${nome}`} recusa={recusa} aoMover={aoMover} />}
        {aoTirar && <Tirar de={`${projeto} e frentes, ${nome}`} aoTirar={aoTirar} />}
      </div>
      {linhas.length > 0 && lista(linhas)}
      {lider && !linhas.length && !vistas.length && completo && <p className="menor">Sem tarefas desde a última visita.</p>}
      {vistas.length > 0 && (
        <div className="vistas">
          <p className="menor">{vistas.length === 1 ? "1 entrega já vista" : `${vistas.length} entregas já vistas`}</p>
          <Botao nome={mostrando ? "Esconder" : "Mostrar"} de={`entregas já vistas, ${nome}`} quieto expandido={mostrando} aoClicar={aoMostrar} />
        </div>
      )}
      {mostrando && vistas.length > 0 && lista(vistas, true)}
    </section>
  );
}

/** Uma lista à esquerda e, ao lado, a linha escolhida inteira. O que chega muda a lista, nunca a escolha, a rolagem ou o foco da pessoa. */
export function Times({ api, containerApi }: IDockviewPanelProps) {
  const dux = useDux(), {
    runs, ausentes, terminais, leuTudo, lendoAgentes, erroTarefas, erro, conexao, herdrCaiu, agora, ultima, naTela, tirados, volta, ctx, marcarVisto, itens, adiados, escolhida, escolher, naoLidas, ler, orgs, pastas,
  } = dux;
  const [marcando, setMarcando] = useState(false);
  const [naoSalvou, setNaoSalvou] = useState<string>();
  /** Os times com as entregas já vistas abertas, por `chave`. */
  const [mostrando, setMostrando] = useState<Record<string, boolean>>({});
  const [arquivoAberto, setArquivoAberto] = useState(false);
  /** Onde só cabe um dos dois, é o detalhe que está na tela. */
  const [abriu, setAbriu] = useState(false);
  const separado = useNoArranjo(containerApi, (api) => !!api.getPanel("esperando"));
  const { novoLider } = useArranjo();
  const { times: lista } = useTimesDaTela();
  const faltam = ausentes.filter((p) => !(norm(p) in tirados) && pastaNaTela(p, orgs));
  const cortou = !!runs && listaCortada(runs);
  const falhou = erro || erroTarefas || (!terminais && conexao?.ok === false && !lendoAgentes);
  const motorCaiu = semMotor(dux), completo = !falhou && !herdrCaiu && !motorCaiu && !faltam.length && !cortou;
  // Um líder aberto na pasta pode ser de quem ainda não disse quem tem.
  const podeMudar = responde("", dux) && leuTudo;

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

  const guardadas = useMemo(() => {
    // As de um projeto tirado ainda chegam, como em `times`.
    const naLista = (pasta: string) => !(norm(pasta) in tirados) || lista?.some((t) => norm(t.pasta) === norm(pasta));
    return arquivadas((runs ?? []).filter((r) => naLista(r.project || r.folder)), orgs, pastas);
  }, [runs, orgs, pastas, tirados, lista]);
  const arquivo = useArquivo(), { foi: moveu } = arquivo, [viu, setViu] = useState(moveu);
  if (viu !== moveu) {
    setViu(moveu);
    // A lista volta antes de o foco ir para o "Desfazer", que fica nela.
    if (moveu?.comando === "arquivar_tarefa" && moveu.chave === escolhida) setAbriu(false);
  }

  /** Sem as que já foram, e a lista ainda não mostra. */
  const ficam = naLista.filter(({ linha: { cartao } }) => !cartao || !arquivo.vai(cartao.runs));

  const mudar = useMudarProjetos(), { foi, lugar: desfazer } = mudar;
  const presa = useRef<HTMLDivElement>(null);
  useAlturaPresa(presa, "--altura-do-desfazer");
  const coluna = useRef<HTMLDivElement>(null), detalhe = useRef<HTMLElement>(null);
  // Antes do `useFocoQueFica`, que só conhece os times com líder: o foco que saiu com o time vai para o vizinho.
  useLayoutEffect(() => {
    if (!foi || document.activeElement !== document.body) return;
    const times = coluna.current!.querySelectorAll<HTMLElement>("[data-time]");
    (times[Math.min(foi.lugar, times.length - 1)] ?? desfazer.current!.querySelector("button")).focus();
  }, [foi, desfazer]);

  // As arquivadas antes: o foco de uma tarefa que some não desce para elas. Sem mais nenhuma, ele fica no bloco até a linha da que voltou aparecer.
  const foco = useFocoQueFica([...(arquivoAberto ? guardadas.map((a) => noArquivo(a.chave)) : []), "arquivadas", ...grupos.flatMap(({ time }) => (time.lider ? time.chave : [])), ...(atual?.linha.pedidos ?? []).map((i) => i.chave), "detalhe", ...naLista.map(({ linha }) => linha.chave)]);
  const { aoClicar, recusa } = useCliqueCerto(foco.ref);

  // Só o foco que ainda está no clique, ou se perdeu com ele: a pessoa já pode estar noutro lugar.
  const semDono = () => [document.body, foco.ref.current].includes(document.activeElement as HTMLDivElement);
  useLayoutEffect(() => {
    if (moveu?.comando !== "arquivar_tarefa") return;
    if (!moveu.desfaz && (semDono() || [moveu.foco, detalhe.current].includes(document.activeElement))) {
      // Já está à vista, preso no alto.
      arquivo.lugar.current!.querySelector("button")?.focus({ preventScroll: true });
    }
    if (escolhida === moveu.chave && ficam.length) escolher(ficam[Math.min(moveu.lugar, ficam.length - 1)].linha.chave);
  }, [moveu]);
  /** A que voltou para onde estava e já teve o foco, ou não veio na leitura que a traria: mais tarde, seria por outro motivo. */
  const voltou = useRef<typeof moveu>(undefined);
  useLayoutEffect(() => {
    const restaurou = moveu?.comando === "restaurar_tarefa";
    if (!moveu || !(restaurou || moveu.desfaz) || voltou.current === moveu) return;
    const chave = restaurou ? moveu.chave : noArquivo(moveu.chave);
    const linha = [...coluna.current!.querySelectorAll<HTMLElement>("[data-chave]")].find((li) => li.dataset.chave === chave);
    const fechado = restaurou && !linha && grupos.find(({ vistas }) => vistas.some((v) => v.chave === chave))?.time.chave;
    // Com ele aberto, isto roda de novo e acha a linha.
    if (fechado) return setMostrando((m) => ({ ...m, [fechado]: true }));
    if (linha || arquivo.leu) voltou.current = moveu;
    if (!linha) return;
    if (!semDono()) return;
    linha.focus();
    if (restaurou && moveu.desfaz) escolher(moveu.chave);
  });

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

  // A recusa do "Arquivar" fica ao lado dele, se a tarefa ainda está aberta; as outras, com o "Desfazer".
  const naoFoi = atual && arquivo.aviso(atual.linha.chave) ? undefined : arquivo.aviso();

  function marcar() {
    setMarcando(true);
    marcarVisto().then(() => setNaoSalvou(undefined), (e) => setNaoSalvou(String(e))).finally(() => setMarcando(false));
  }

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
              {lista && podeMudar && podeTirar(pasta, lista) && <Tirar de={`${nomeDaPasta(pasta)} e frentes, pasta que não achei`} aoTirar={() => mudar.tirar(pasta)} />}
            </div>
          ))}
          {erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={erro} />}
          <SemConexao perguntas />
          {volta?.erro && [...ctx.semAgente!.keys()].some((a) => !doMotorDoDux(a)) && (volta.erro === DEMORANDO
            ? <Aviso titulo="Os líderes estão demorando a voltar" erro={null} />
            : <Aviso titulo="Não deu para trazer os líderes de volta" saida="Use “Trazer de volta” em cada time." erro={volta.erro} />)}
          {erroTarefas && <Aviso titulo="Não deu para ler as tarefas" erro={erroTarefas} tentar={lerDeNovo.tarefas} />}
          {naoSalvou && <Aviso titulo="Não deu para marcar como visto. As entregas continuam aqui." erro={naoSalvou} />}
          {mudar.aviso}
          {/* Com o bloco Esperando você aberto, é ele que diz. */}
          {!separado && <SobreOsPedidos emTimes />}
          {/* Juntos, para um não ficar atrás do outro no alto. O foco chega aqui no meio de um Enter segurado, que desfaria. */}
          <div ref={presa} className="desfazer" onKeyDown={(e) => { if (e.repeat && e.key === "Enter") e.preventDefault(); }} data-foi={mudar.temDesfazer || arquivo.temDesfazer || !!naoFoi || undefined}>
            {mudar.desfazer}
            {arquivo.frase}
            {naoFoi}
          </div>
          {erroTarefas && lista && <p>As tarefas abaixo são da última leitura que deu certo.</p>}
          {(herdrCaiu || motorCaiu) && lista && <p>{ultimoEstado(dux)}</p>}
          {!lista && !falhou && <p>Lendo as tarefas dos times…</p>}
          {lista?.every((t) => !t.lider && !t.cartoes.length) && completo && (
            runs?.some((r) => pastaNaTela(r.project || r.folder, orgs)) ? <p>Nada novo desde a última visita.</p>
              : !lista.length && <p>Nenhum time ainda. Ele aparece {aoAbrirUm(dux)} <Botao nome="Novo líder" de="Times" aoClicar={novoLider} /></p>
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
              terminal={terminalQueSepara(g.time, grupos)}
              mostrando={!!mostrando[g.time.chave]}
              aoMostrar={() => setMostrando((m) => ({ ...m, [g.time.chave]: !m[g.time.chave] }))}
              completo={completo}
              atual={escolhida}
              escolher={escolherLinha}
              recusa={mudar.recusaDe(g.time.chave)}
              aoMover={orgs.lista.length > 1 && podeMudar && g.time.pasta && !liderDentro(g.time.pasta, terminais ?? []) ? (para) => mudar.mover({ ...g.time, nome: g.time.projeto }, para, i) : undefined}
              aoTirar={podeMudar && g.time.tiravel ? () => mudar.tirar(g.time.pasta) : undefined}
            />
          ))}
          <Arquivadas lista={guardadas} cortou={(runs ?? []).filter((r) => r.archived).length >= MAXIMO_DE_ARQUIVADAS} aberta={arquivoAberto} aoMostrar={() => setArquivoAberto(!arquivoAberto)} arquivo={arquivo} />
        </div>
        <Detalhe ref={detalhe} linha={atual?.linha} time={atual?.time} sumiu={escolhida !== null} voltar={voltar} arquivo={arquivo} aoArquivar={(cartao) => arquivo.arquivar(cartao, ficam.indexOf(atual!))} />
      </div>
      <Recusa recusa={recusa} />
    </>
  );
}
