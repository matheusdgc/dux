/** Um pedido da Central: o que a pessoa mandou, o que cada líder respondeu e as tarefas que ele abriu. */
import { Fragment, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { useDux } from "../estado/useDux";
import { ha, quando } from "../regras/datas";
import { norm, roleLabel } from "../regras/painel";
import { grupoDe, semCodigo, situacaoDaTarefa, vivoDe, type CartaoPedido as Cartao, type ParteDoLider } from "../regras/pedidos";
import { corrido, retornos } from "../regras/retornos";
import { dicaDoRun, nomeDoRun } from "../regras/times";
import type { ItemEspera } from "../regras/espera";
import { faltaResumo, vivosDoRun } from "../regras/tarefas";
import { doMotorDoDux, leu, motivoSemAgente, responde } from "../regras/volta";
import type { Copia, Run, Terminal } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, IconeDoEstado, Novo, semResposta, TrazerLider } from "./comum";
import { anotar, Campo, useEscrita } from "./EscreverPedido";
import { useIrAosPedidos } from "./EsperandoVoce";
import { Fases } from "./Fases";
import { alvoDe } from "./registro";
import { TarefaAberta } from "./TarefaAberta";
import { Formatado } from "./Texto";

/** Bem mais do que cabe em 3 linhas: um texto enorme não vai inteiro para a tela só para ser cortado. */
const COMECO = 1000;
const comeco = (texto: string) => (texto.length > COMECO ? `${texto.slice(0, COMECO)}…` : texto);
/** "Trocar a vitrine": para os nomes dos botões e para citar uma mensagem. */
const curto = (texto: string) => {
  const linha = texto.trim().split("\n")[0];
  return linha.length > 60 ? `${linha.slice(0, 60)}…` : linha;
};

/** O texto de um agente em três linhas, sem as marcas do Markdown. */
const Cortado = ({ quem, texto }: { quem: string; texto: string }) =>
  <p className="cortado retorno"><b>{quem}</b> {corrido(texto.slice(0, 2 * COMECO).split("\n")) || comeco(texto)}</p>;

/** Dois líderes de mesmo nome num cartão se distinguem pelo terminal, como nas caixas de "Para". */
const nomeDe = ({ nome, destino: { terminal }, lider }: ParteDoLider, partes: ParteDoLider[]) =>
  (partes.filter((p) => p.nome === nome).length > 1 ? `${nome}, ${lider?.name ?? terminal}` : nome);

/** Quem espera a pessoa por causa desta parte: a pergunta com o código dela ou, sem ela, um papel de uma tarefa. */
function esperaDaParte({ destino, runs }: ParteDoLider, itens: ItemEspera[], terminais: Terminal[]) {
  const abertas = runs.filter((r) => !r.archived);
  const vivos = abertas.flatMap((r) => Object.values(vivosDoRun(terminais, r)).map((v) => v.address));
  // Uma segurada só diz o nome da tarefa.
  const dela = ({ terminal: t, tarefa }: ItemEspera) => (t ? vivos.includes(t.address) : abertas.some((r) => r.run === tarefa));
  return itens.find((i) => i.codigos.includes(destino.codigo)) ?? itens.find(dela);
}

/** `acima` e `dito`: o estado e o motivo que já estão escritos em cima dela. `abre`: o cartão está aberto. */
function Tarefa({ run, chave, time, lider, acima, dito, abre, sozinha }: {
  run: Run;
  chave: string;
  time: string;
  lider: Terminal | undefined;
  acima?: string;
  dito?: string;
  abre: boolean;
  sozinha: boolean;
}) {
  const { terminais, ctx, desde, agora, abertos, abrirCartao } = useDux();
  const { estado, motivo } = situacaoDaTarefa(run, terminais ?? [], ctx);
  const aberta = abre && (abertos[chave] ?? sozinha);
  const nome = nomeDoRun(run), resumo = run.resumo?.texto.trim();
  const [ultimo] = retornos([run], desde, agora / 1000);
  // Quem entregou depois do resumo sabe mais que ele.
  const vale = estado === "Entregue" && !!resumo && run.resumo!.em >= (ultimo?.em ?? 0);
  return (
    <div className="tarefa-do-pedido">
      <div className="alto">
        <span className="lugar-do-icone"><IconeDoEstado estado={estado} /></span>
        <h4>{abre ? <button type="button" aria-expanded={aberta} title={dicaDoRun(run)} onClick={() => abrirCartao(chave, !aberta)}>{nome}</button> : nome}</h4>
        {estado !== acima && <Estado texto={estado} />}
      </div>
      <Fases run={run} />
      {motivo && motivo !== dito && <p>{motivo}</p>}
      {aberta ? <TarefaAberta run={run} time={time} lider={lider} /> : (
        <>
          {vale ? <Cortado quem="Resumo" texto={resumo} /> : ultimo && <p className="cortado retorno"><b>{roleLabel(ultimo.papel)}</b> {ultimo.texto}</p>}
          {faltaResumo(run, estado, lider, terminais) && <p className="menor">O líder não escreveu um resumo.</p>}
        </>
      )}
    </div>
  );
}

/** O resumo guardado de uma tarefa que não veio na leitura. `sumiu`: o Dux a procurou e não achou. */
const Guardada = ({ titulo, texto, sumiu, abre }: { titulo: string; texto: string; sumiu: boolean; abre: boolean }) => (
  <div className="tarefa-do-pedido">
    <h4>{titulo}</h4>
    {sumiu && <p className="menor">Resumo guardado: a tarefa não está mais no disco</p>}
    {abre ? <div className="trecho"><Formatado texto={texto} parte="resumo" /></div> : <Cortado quem="Resumo" texto={texto} />}
  </div>
);

function Parte({ cartao: { pedido, partes, estado: doCartao }, parte, aberto, seguido, titulo, semConexao }: {
  cartao: Cartao;
  parte: ParteDoLider;
  aberto: boolean;
  seguido: boolean;
  titulo: string;
  /** O `id` de onde o cartão diz por que ninguém dele recebe, se é assim. */
  semConexao?: string;
}) {
  const dux = useDux(), { todosItens, terminais, ctx, agora, todosRuns, ausentes, tentarEnvio } = dux;
  const { abrirBloco } = useArranjo();
  const irAosPedidos = useIrAosPedidos();
  const [erro, setErro] = useState<string>();
  const trava = useRef(false);
  const id = useId();
  const { destino: { codigo }, lider, runs, estado, motivo } = parte, nome = nomeDe(parte, partes);
  const semAgente = lider && ctx.semAgente?.get(lider.address);
  const endereco = lider?.address ?? parte.destino.terminal, fala = responde(endereco, dux);
  const varios = partes.length > 1, de = `${nome}, ${titulo}`;

  const mensagens = pedido.mensagens.filter((m) => m.envios[codigo]);
  const recusadas = mensagens.filter((m) => m.envios[codigo].estado === "recusado");
  const respostas = mensagens.flatMap((m) => {
    const r = pedido.respostas[`${codigo}-${m.n}`];
    return r ? [{ ...r, a: m }] : [];
  });
  const copias = Object.entries(pedido.resumos).filter(([, c]) => c.codigo === codigo);
  const guardadas = copias.filter(([dir]) => !todosRuns?.some((r) => r.dir === dir));
  // Uma pasta fora do ar não diz nada sobre as tarefas dela.
  const alcancou = (dir: string) => !ausentes.some((p) => norm(dir).startsWith(`${norm(p)}/`));
  const vistos: Copia[] = [...respostas, ...copias.map(([, c]) => c)];
  const mudou = Math.max(...mensagens.map((m) => m.em), ...vistos.map((c) => c.em * 1000), ...runs.map((r) => r.mtime * 1000));
  // Fechado: tudo o que a pessoa não leu. Já lida, só a última, e só enquanto uma tarefa não souber mais que ela.
  const naoLidas = respostas.filter((r) => r.em > pedido.visto);
  const aVista = naoLidas.length ? naoLidas : respostas.slice(-1).filter(({ em }) => runs.every((r) => r.mtime <= em));
  const delas = [...runs].sort((a, b) => b.mtime - a.mtime);

  // O de uma tarefa fica junto dela, menos a pergunta, que fica junto do botão.
  const daTarefa = estado !== "Esperando você" && delas.some((r) => situacaoDaTarefa(r, terminais ?? [], ctx).motivo === motivo);
  const dito = estado === "Não enviado" || daTarefa ? undefined : motivo;

  const espera = (estado === "Esperando você" ? esperaDaParte(parte, todosItens, terminais ?? []) : undefined)
    ?? (recusadas.length ? todosItens.find((i) => lider && i.terminal?.address === lider.address) : undefined);
  const verPedido = espera && <Botao nome="Ver o que ele espera" de={de} aoClicar={() => irAosPedidos(espera.chave)} />;

  function tentar(n: number) {
    if (!lider || trava.current) return;
    trava.current = true;
    tentarEnvio(pedido.id, n, codigo, vivoDe(lider)).then(() => setErro(undefined), (e) => setErro(String(e))).finally(() => { trava.current = false; });
  }

  // A conversa logo acima já traz o nome dele e a resposta.
  if (aberto && !varios && respostas.length && !dito && !recusadas.length && !delas.length && !guardadas.length && !verPedido) return null;
  return (
    <div className="parte-do-lider" role="group" aria-label={nome}>
      <div className="alto">
        <p className="menor" id={id}>
          <b>{nome}</b>{" "}
          {vistos.some((c) => c.em > pedido.visto) && <Novo />}
          {ha(agora - mudou)}
          {!lider && fala && leu(endereco, dux) && ", não achei este líder aberto"}
          {semAgente && `, ${semAgente}`}
          {!fala && !semConexao && `, ${semResposta(endereco).replace("S", "s")}`}
        </p>
        {varios && <Estado texto={estado} />}
        {varios && lider && <Botao nome="Terminal" de={de} quieto aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />}
        {varios && lider && <TrazerLider lider={lider} de={de} />}
      </div>
      {dito && <p className={estado === "Esperando você" ? "pergunta" : undefined}>{dito}</p>}
      {recusadas.map((m, i) => (
        <div key={m.n} className="recusada">
          <p>{pedido.mensagens.length > 1 ? `Não enviado, “${curto(m.texto)}”: ` : estado !== "Não enviado" && "Não enviado: "}{m.envios[codigo].motivo ?? `${doMotorDoDux(endereco) ? "O motor do Dux" : "O Herdr"} não disse por quê.`}</p>
          <div className="botoes">
            <Botao nome="Tentar de novo" de={pedido.mensagens.length > 1 ? `${nome}, ${curto(m.texto)}` : de} escreve preso={!lider || !!semAgente || !fala} porque={fala ? id : semConexao ?? id} aoClicar={() => tentar(m.n)} />
            {!i && verPedido}
          </div>
        </div>
      ))}
      {!recusadas.length && verPedido && <div className="botoes">{verPedido}</div>}
      {erro && <Aviso titulo="Não deu para tentar de novo" erro={erro} />}
      {!aberto && aVista.map((r) => (
        <Cortado key={r.a.n} quem={aVista.length > 1 || r.a !== mensagens[mensagens.length - 1] ? `Resposta a “${curto(r.a.texto)}”` : "Resposta"} texto={semCodigo(r.texto)} />
      ))}
      {delas.map((r) => (
        <Tarefa key={r.dir} run={r} chave={`${pedido.id}|${r.dir}`} time={nome} lider={lider} acima={delas.length > 1 ? undefined : varios ? estado : doCartao} dito={dito} abre={aberto} sozinha={partes.flatMap((p) => p.runs).length === 1} />
      ))}
      {guardadas.map(([dir, c]) => <Guardada key={dir} titulo={c.titulo} texto={c.texto} sumiu={seguido && alcancou(dir)} abre={aberto} />)}
    </div>
  );
}

/** As mensagens da pessoa, na ordem, com o que cada líder respondeu a cada uma. A primeira já é o título do cartão. */
function Conversa({ pedido: { mensagens, respostas, visto }, partes }: Pick<Cartao, "pedido" | "partes">) {
  const { agora } = useDux();
  const lideres = partes.map((p) => ({ codigo: p.destino.codigo, nome: nomeDe(p, partes) }));
  const linhas = mensagens.map((m, i) => ({
    m,
    primeira: !i,
    dadas: lideres.flatMap(({ codigo, nome }) => {
      const r = respostas[`${codigo}-${m.n}`];
      return r ? [{ codigo, nome, ...r }] : [];
    }),
    // A última já está no estado do cartão.
    duvidas: i < mensagens.length - 1 ? lideres.filter(({ codigo }) => m.envios[codigo]?.estado === "incerto" && !respostas[`${codigo}-${m.n}`]) : [],
  })).filter(({ primeira, dadas, duvidas }) => !primeira || dadas.length || duvidas.length);
  if (!linhas.length) return null;
  return (
    <ol className="conversa" aria-label="Mensagens">
      {linhas.map(({ m, primeira, dadas, duvidas }) => (
        <li key={m.n}>
          {!primeira && <><p className="menor"><b>Você</b>, {ha(agora - m.em)}</p><p className="fala">{m.texto}</p></>}
          {duvidas.map(({ codigo, nome }) => <p key={codigo} className="menor">{nome}: não sei se chegou</p>)}
          {dadas.map(({ codigo, nome, texto, em }) => (
            <div key={codigo} className="resposta">
              <p className="menor"><b>{nome}</b>, {quando(em, agora / 1000)}{em > visto && <>{" "}<Novo /></>}</p>
              <Formatado texto={semCodigo(texto)} parte="texto" />
            </div>
          ))}
        </li>
      ))}
    </ol>
  );
}

/** `seguido`: o Dux ainda procura as tarefas dele no disco. `segurar`: ver `lugares`; sem o grupo, solta. `avisar`: a linha do que acabou de acontecer. */
export function CartaoPedido({ cartao, aberto, seguido, alternar, segurar, avisar }: {
  cartao: Cartao;
  aberto: boolean;
  seguido: boolean;
  alternar(): void;
  segurar(id: string, grupo?: number): void;
  avisar(texto: string): void;
}) {
  const dux = useDux(), { ctx, falarDoPedido, concluirPedido, verPedido } = dux;
  const { abrirBloco } = useArranjo();
  const { pedido, partes, novo, ate } = cartao, { id } = pedido;
  // Fora do cartão: ele muda de lista enquanto a mensagem sai, e o campo que fecha é o que estiver na tela.
  const { texto: fala, falando = false, enviando = false } = useEscrita(id);
  // Um texto por enviar não fica escondido, e um campo vazio não volta aberto.
  useLayoutEffect(() => {
    const abre = !!fala || enviando;
    if (falando !== abre) anotar(id, { falando: abre });
    // Só ao aparecer: depois, a pessoa pode esconder o campo.
  }, [id]);
  // O foco só vai ao campo que ela abriu.
  const [pediu, setPediu] = useState(false);
  const [erro, setErro] = useState<string>();
  const trava = useRef(false);
  const motivo = useId();
  const texto = pedido.mensagens[0].texto, titulo = curto(texto), concluido = pedido.concluido !== null;
  // Medido, e não pela conta das letras: quantas cabem em três linhas depende da janela e da letra.
  const [cortou, setCortou] = useState(false);
  const medir = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const tamanho = new ResizeObserver(() => setCortou(el.scrollHeight > el.clientHeight + 1));
    tamanho.observe(el);
    return () => tamanho.disconnect();
  }, []);
  const temMais = cortou || pedido.mensagens.length > 1 || partes.some((p) => p.runs.length) || [pedido.respostas, pedido.resumos].some((o) => Object.keys(o).length);
  const abertas = partes.flatMap((p) => (p.lider ? [{ ...p, lider: p.lider }] : []));
  const semAgente = ({ lider }: (typeof abertas)[number]) => ctx.semAgente?.get(lider.address);
  const onde = (p: ParteDoLider) => p.lider?.address ?? p.destino.terminal;
  const prontas = abertas.filter((p) => !semAgente(p) && responde(onde(p), dux)), caida = partes.find((p) => !responde(onde(p), dux));
  const semQuem = prontas.length ? undefined
    : caida ? `${semResposta(onde(caida))}.`
    : abertas.length ? motivoSemAgente(abertas.flatMap((p) => semAgente(p) ?? []))
    : partes.length > 1 ? "Não achei aberto nenhum líder deste pedido." : "Não achei aberto o líder deste pedido.";

  const mexendo = aberto || falando;
  // Antes de a tela aparecer e só quando a pessoa começa ou para: o que chega no meio não conta.
  useLayoutEffect(() => segurar(id, mexendo ? grupoDe(cartao) : undefined), [id, mexendo, segurar]);

  async function falar(limpo: string) {
    await falarDoPedido(id, limpo, Object.fromEntries(prontas.map(({ destino, lider }) => [destino.codigo, vivoDe(lider)])));
    anotar(id, { texto: "", falando: false });
    avisar(`Mensagem sobre “${titulo}” criada. O cartão mostra quando ela chegar.`);
  }
  function concluir() {
    if (trava.current) return;
    trava.current = true;
    concluirPedido(id, !concluido).then(() => {
      setErro(undefined);
      avisar(concluido ? `O pedido “${titulo}” voltou para a lista.` : `Pedido “${titulo}” concluído. Ele está em Concluídos.`);
      if (concluido) return;
      // Fechar também marca como visto. Aberto entre os concluídos, o que chegasse depois nunca deixaria de ser "Novo".
      if (aberto) alternar();
      // Se falhar, ele só continua "Novo".
      else if (novo) verPedido(id, ate).catch(() => {});
    }, (e) => setErro(String(e))).finally(() => { trava.current = false; });
  }

  return (
    <li className="do-pedido" data-chave={id} data-pedido={id} tabIndex={-1}>
      <div className="alto">
        <h3><button type="button" aria-expanded={aberto} onClick={alternar}>{aberto ? <span className="fala">{texto}</span> : <span ref={medir} className="cortado">{comeco(texto)}</span>}</button></h3>
        <Estado texto={cartao.estado} />
      </div>
      {aberto && <Conversa pedido={pedido} partes={partes} />}
      {partes.map((parte) => <Parte key={parte.destino.codigo} cartao={cartao} parte={parte} aberto={aberto} seguido={seguido} titulo={titulo} semConexao={semQuem && motivo} />)}
      {falando && (
        <Campo
          chave={id}
          rotulo={`Mensagem para ${new Intl.ListFormat("pt-BR").format((prontas.length ? prontas : partes).map((p) => nomeDe(p, partes)))}`}
          de={titulo}
          aoMudar={(texto) => anotar(id, { texto })}
          motivo={semQuem ?? (fala.trim() ? undefined : "Escreva a mensagem.")}
          foco={pediu}
          enviar={falar}
        />
      )}
      {erro && <Aviso titulo={concluido ? "Não deu para desfazer" : "Não deu para concluir"} erro={erro} />}
      <div className="botoes">
        {temMais && <Botao nome={aberto ? "Mostrar menos" : "Mostrar tudo"} de={titulo} quieto expandido={aberto} aoClicar={alternar} />}
        <Botao nome="Falar deste pedido" de={titulo} preso={!!semQuem && !falando} porque={semQuem && motivo} expandido={falando} quieto aoClicar={() => { setPediu(true); anotar(id, { falando: !falando }); }} />
        {partes.length === 1 && abertas.map(({ destino, nome, lider }) => (
          <Fragment key={destino.codigo}>
            <Botao nome="Terminal" de={`${nome}, ${titulo}`} quieto aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />
            <TrazerLider lider={lider} de={`${nome}, ${titulo}`} />
          </Fragment>
        ))}
        <Botao nome={concluido ? "Desfazer" : "Concluir"} de={titulo} escreve quieto aoClicar={concluir} />
      </div>
      {semQuem && <p className="menor" id={motivo}>{semQuem}</p>}
    </li>
  );
}
