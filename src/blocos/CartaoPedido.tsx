/** Um pedido da Central: o que a pessoa mandou, o que cada líder respondeu e as tarefas que ele abriu. */
import { useId, useRef, useState } from "react";
import { useDux } from "../estado/useDux";
import { ha, quando } from "../regras/datas";
import { roleLabel } from "../regras/painel";
import { semCodigo, situacaoDaTarefa, vivoDe, type CartaoPedido as Cartao, type ParteDoLider } from "../regras/pedidos";
import { corrido, retornos } from "../regras/retornos";
import { nomeDoRun } from "../regras/times";
import type { ItemEspera } from "../regras/espera";
import type { Copia, Run } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, Novo, SEM_CONEXAO } from "./comum";
import { Campo } from "./EscreverPedido";
import { useIrAosPedidos } from "./EsperandoVoce";
import { alvoDe } from "./registro";
import { TarefaAberta } from "./TarefaAberta";
import { Formatado } from "./Texto";
import { Fases, papeisDe } from "./Times";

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

/** O que não foi enviado de cada pedido, por `id`. Fica aqui, e não no cartão, para sobreviver ao bloco fechado. */
const porEnviar = new Map<string, string>();

/** Quem espera a pessoa por causa desta parte: a pergunta com o código dela ou, sem ela, um papel de uma tarefa. */
const esperaDaParte = ({ destino, runs }: ParteDoLider, itens: ItemEspera[]) =>
  itens.find((i) => i.codigos.includes(destino.codigo)) ?? itens.find((i) => i.tarefa && runs.some((r) => !r.archived && r.run === i.tarefa));

/** `acima` e `dito`: o estado e o motivo que já estão escritos em cima dela. `abre`: o cartão está aberto. */
function Tarefa({ run, chave, time, acima, dito, abre, sozinha }: {
  run: Run;
  chave: string;
  time: string;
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
        <h4>{abre ? <button type="button" aria-expanded={aberta} onClick={() => abrirCartao(chave, !aberta)}>{nome}</button> : nome}</h4>
        {estado !== acima && <Estado texto={estado} />}
      </div>
      <Fases papeis={papeisDe([run], run.archived ? [] : terminais ?? [])} atual={run} />
      {motivo && motivo !== dito && <p>{motivo}</p>}
      {aberta ? <TarefaAberta run={run} time={time} /> : (
        <>
          {vale ? <Cortado quem="Resumo" texto={resumo} /> : ultimo && <p className="cortado retorno"><b>{roleLabel(ultimo.papel)}</b> {ultimo.texto}</p>}
          {/* Um herdr-runs antigo não manda o campo: aí ninguém sabe se há um resumo. */}
          {estado === "Entregue" && run.resumo !== undefined && !resumo && <p className="menor">O líder não escreveu um resumo.</p>}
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

function Parte({ cartao: { pedido, partes, estado: doCartao }, parte, aberto, seguido, titulo }: {
  cartao: Cartao;
  parte: ParteDoLider;
  aberto: boolean;
  seguido: boolean;
  titulo: string;
}) {
  const { itens, adiados, terminais, ctx, agora, conexao, todosRuns, tentarEnvio } = useDux();
  const { abrirBloco } = useArranjo();
  const irAosPedidos = useIrAosPedidos();
  const [erro, setErro] = useState<string>();
  const trava = useRef(false);
  const id = useId();
  const { destino: { codigo, nome }, lider, runs, estado, motivo } = parte;
  const varios = partes.length > 1, de = `${nome}, ${titulo}`;

  const mensagens = pedido.mensagens.filter((m) => m.envios[codigo]);
  const recusadas = mensagens.filter((m) => m.envios[codigo].estado === "recusado");
  const respostas = mensagens.flatMap((m) => pedido.respostas[`${codigo}-${m.n}`] ?? []);
  const copias = Object.entries(pedido.resumos).filter(([, c]) => c.codigo === codigo);
  const guardadas = copias.filter(([dir]) => !todosRuns?.some((r) => r.dir === dir));
  const vistos: Copia[] = [...respostas, ...copias.map(([, c]) => c)];
  const mudou = Math.max(...mensagens.map((m) => m.em), ...vistos.map((c) => c.em * 1000), ...runs.map((r) => r.mtime * 1000));
  const ultima = respostas[respostas.length - 1];
  const delas = [...runs].sort((a, b) => b.mtime - a.mtime);

  // O de uma tarefa fica junto dela, menos a pergunta, que fica junto do botão.
  const daTarefa = estado !== "Esperando você" && delas.some((r) => situacaoDaTarefa(r, terminais ?? [], ctx).motivo === motivo);
  const dito = estado === "Não enviado" || daTarefa ? undefined : motivo;

  const todos = [...itens, ...adiados];
  const espera = (estado === "Esperando você" ? esperaDaParte(parte, todos) : undefined)
    ?? (recusadas.length ? todos.find((i) => lider && i.terminal?.address === lider.address) : undefined);
  const verPedido = espera && <Botao nome="Ver o pedido dele" de={de} aoClicar={() => irAosPedidos(espera.chave)} />;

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
          {!lider && conexao?.ok && ", não achei este líder aberto"}
        </p>
        {varios && <Estado texto={estado} />}
        {varios && lider && <Botao nome="Terminal" de={de} quieto icone="terminal" aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />}
      </div>
      {dito && <p className={estado === "Esperando você" ? "pergunta" : undefined}>{dito}</p>}
      {recusadas.map((m, i) => (
        <div key={m.n} className="recusada">
          <p>{pedido.mensagens.length > 1 ? `Não enviado, “${curto(m.texto)}”: ` : estado !== "Não enviado" && "Não enviado: "}{m.envios[codigo].motivo ?? "O Herdr não disse por quê."}</p>
          <div className="botoes">
            <Botao nome="Tentar de novo" de={pedido.mensagens.length > 1 ? `${nome}, ${curto(m.texto)}` : de} escreve preso={!lider || !conexao?.ok} porque={id} aoClicar={() => tentar(m.n)} />
            {!i && verPedido}
          </div>
        </div>
      ))}
      {!recusadas.length && verPedido && <div className="botoes">{verPedido}</div>}
      {erro && <Aviso titulo="Não deu para tentar de novo" erro={erro} />}
      {!aberto && ultima && runs.every((r) => r.mtime <= ultima.em) && <Cortado quem="Resposta" texto={semCodigo(ultima.texto)} />}
      {delas.map((r) => (
        <Tarefa key={r.dir} run={r} chave={`${pedido.id}|${r.dir}`} time={nome} acima={delas.length > 1 ? undefined : varios ? estado : doCartao} dito={dito} abre={aberto} sozinha={partes.flatMap((p) => p.runs).length === 1} />
      ))}
      {guardadas.map(([dir, c]) => <Guardada key={dir} titulo={c.titulo} texto={c.texto} sumiu={seguido} abre={aberto} />)}
    </div>
  );
}

/** As mensagens da pessoa, na ordem, com o que cada líder respondeu a cada uma. A primeira já é o título do cartão. */
function Conversa({ pedido: { mensagens, destinos, respostas } }: Pick<Cartao, "pedido">) {
  const { agora } = useDux();
  const linhas = mensagens.map((m, i) => ({
    m,
    primeira: !i,
    dadas: destinos.flatMap(({ codigo, nome }) => {
      const r = respostas[`${codigo}-${m.n}`];
      return r ? [{ codigo, nome, ...r }] : [];
    }),
    // A última já está no estado do cartão.
    duvidas: i < mensagens.length - 1 ? destinos.filter(({ codigo }) => m.envios[codigo]?.estado === "incerto" && !respostas[`${codigo}-${m.n}`]) : [],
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
              <p className="menor"><b>{nome}</b>, {quando(em, agora / 1000)}</p>
              <Formatado texto={semCodigo(texto)} parte="texto" />
            </div>
          ))}
        </li>
      ))}
    </ol>
  );
}

/** `seguido`: o Dux ainda procura as tarefas dele no disco. `avisar`: o que os leitores de tela ouvem. */
export function CartaoPedido({ cartao, aberto, seguido, alternar, avisar }: {
  cartao: Cartao;
  aberto: boolean;
  seguido: boolean;
  alternar(): void;
  avisar(texto: string): void;
}) {
  const { conexao, falarDoPedido, concluirPedido, verPedido } = useDux();
  const { abrirBloco } = useArranjo();
  const { pedido, partes, novo, ate } = cartao, { id } = pedido;
  const [falando, setFalando] = useState(false);
  const [fala, setFala] = useState(() => porEnviar.get(id) ?? "");
  const [erro, setErro] = useState<string>();
  const trava = useRef(false);
  const motivo = useId();
  const texto = pedido.mensagens[0].texto, titulo = curto(texto), concluido = pedido.concluido !== null;
  const abertas = partes.flatMap(({ destino, lider }) => (lider ? [{ destino, lider }] : []));
  const semQuem = !conexao?.ok ? `${SEM_CONEXAO}.`
    : abertas.length ? undefined
    : partes.length > 1 ? "Não achei aberto nenhum líder deste pedido." : "Não achei aberto o líder deste pedido.";

  function escrever(novo: string) {
    setFala(novo);
    porEnviar.set(id, novo);
  }
  async function falar(limpo: string) {
    await falarDoPedido(id, limpo, Object.fromEntries(abertas.map(({ destino, lider }) => [destino.codigo, vivoDe(lider)])));
    escrever("");
    setFalando(false);
    avisar("Mensagem criada. O cartão mostra quando ela chegar.");
  }
  function concluir() {
    if (trava.current) return;
    trava.current = true;
    concluirPedido(id, !concluido).then(() => {
      setErro(undefined);
      avisar(concluido ? "O pedido voltou para a lista." : "Pedido concluído. Ele está em Concluídos.");
      // Se falhar, ele só continua "Novo".
      if (!concluido && novo) verPedido(id, ate).catch(() => {});
    }, (e) => setErro(String(e))).finally(() => { trava.current = false; });
  }

  return (
    <li className="tarefa do-pedido" data-chave={id} data-pedido={id} tabIndex={-1}>
      <div className="linha">
        <div className="alto">
          <h3><button type="button" aria-expanded={aberto} onClick={alternar}>{aberto ? <span className="fala">{texto}</span> : <span className="cortado">{comeco(texto)}</span>}</button></h3>
          <Estado texto={cartao.estado} />
        </div>
        {aberto && <Conversa pedido={pedido} />}
        {partes.map((parte) => <Parte key={parte.destino.codigo} cartao={cartao} parte={parte} aberto={aberto} seguido={seguido} titulo={titulo} />)}
        {falando && (
          <Campo
            rotulo={`Mensagem para ${new Intl.ListFormat("pt-BR").format((abertas.length ? abertas : partes).map(({ destino }) => destino.nome))}`}
            de={titulo}
            texto={fala}
            aoMudar={escrever}
            motivo={semQuem ?? (fala.trim() ? undefined : "Escreva a mensagem.")}
            foco
            enviar={falar}
          />
        )}
        {erro && <Aviso titulo={concluido ? "Não deu para desfazer" : "Não deu para concluir"} erro={erro} />}
        <div className="rodape">
          {semQuem && <p className="menor" id={motivo}>{semQuem}</p>}
          <div className="botoes">
            <Botao nome="Falar deste pedido" de={titulo} preso={!!semQuem && !falando} porque={semQuem && motivo} expandido={falando} aoClicar={() => setFalando(!falando)} />
            {partes.length === 1 && abertas.map(({ destino, lider }) => (
              <Botao key={destino.codigo} nome="Terminal" de={`${destino.nome}, ${titulo}`} quieto icone="terminal" aoClicar={() => abrirBloco("terminal", alvoDe(lider))} />
            ))}
            <Botao nome={concluido ? "Desfazer" : "Concluir"} de={titulo} escreve quieto icone={concluido ? undefined : "certo"} aoClicar={concluir} />
          </div>
        </div>
      </div>
    </li>
  );
}
