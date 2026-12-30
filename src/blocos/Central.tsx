/** Onde a pessoa escreve a um ou mais líderes e acha, num cartão por pedido, tudo o que voltou. */
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useState } from "react";
import { useCartoesDePedido, useDux } from "../estado/useDux";
import { lideresSemCartao, precisaAtualizar, type CartaoPedido as Cartao } from "../regras/pedidos";
import { CartaoPedido } from "./CartaoPedido";
import "./central.css";
import { Aviso, AvisoDoLink, Botao, lerDeNovo, Novo, SEM_CONEXAO } from "./comum";
import { EscreverPedido } from "./EscreverPedido";
import { Recusa, useCliqueCerto, useFocoQueFica, useIrAosPedidos } from "./EsperandoVoce";

/** De quantos concluídos, os últimos de todas as organizações, o Rust ainda procura as tarefas. */
const SEGUIDOS = 20;
const COMO_ATUALIZAR = "https://github.com/matheusdgc/dux/blob/main/docs/dux-herdr.md#atualizar";

export function Central() {
  const dux = useDux();
  const { pedidos, erroPedidos, erro, erroTarefas, conexao, todosRuns, itens, abertos: expandidos } = dux;
  const irAosPedidos = useIrAosPedidos();
  const [lugares, setLugares] = useState<Record<string, number>>({});
  const [mostrando, setMostrando] = useState(false);
  const [aviso, setAviso] = useState("");
  const [naoAbriu, setNaoAbriu] = useState<string>();
  const cartoes = useCartoesDePedido(lugares);
  const { abertos, concluidos } = cartoes ?? { abertos: [], concluidos: [] };
  const feitos = (pedidos?.lista ?? []).flatMap((p) => p.concluido ?? []).sort((a, b) => b - a);
  const seguido = ({ pedido }: Cartao) => pedido.concluido! >= (feitos[SEGUIDOS - 1] ?? 0);

  const foco = useFocoQueFica([...abertos, ...(mostrando ? concluidos : [])].map((c) => c.pedido.id));
  const { aoClicar, recusa } = useCliqueCerto(foco.ref);

  const segurar = useCallback((id: string, grupo?: number) => setLugares((todos) => {
    if (todos[id] === grupo) return todos;
    const { [id]: _, ...outros } = todos;
    return grupo === undefined ? outros : { ...outros, [id]: grupo };
  }), []);
  function alternar({ pedido: { id }, novo, ate }: Cartao, aberto: boolean) {
    dux.abrirCartao(id, aberto);
    // Também ao fechar: algo pode ter chegado com ele aberto. Se falhar, ele só continua "Novo".
    if (novo) dux.verPedido(id, ate).catch(() => {});
  }
  const cartao = (c: Cartao, seguido: boolean) => {
    const { id } = c.pedido, aberto = expandidos[id] ?? false;
    return <CartaoPedido key={id} cartao={c} aberto={aberto} seguido={seguido && !!todosRuns} alternar={() => alternar(c, !aberto)} segurar={segurar} avisar={setAviso} />;
  };

  return (
    <div className="com-situacao">
      <div className="bloco coluna central" {...foco} onClickCapture={aoClicar}>
        {erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={erro} />}
        {conexao?.ok === false && <Aviso titulo={SEM_CONEXAO} erro={conexao.erro} tentar={lerDeNovo.conexao} />}
        {erroTarefas && <Aviso titulo="Não deu para ler as tarefas" erro={erroTarefas} tentar={lerDeNovo.tarefas} />}
        {erroPedidos && <Aviso titulo="Um problema com os pedidos guardados" erro={erroPedidos} />}
        {pedidos && <EscreverPedido rascunho={pedidos.rascunho} />}
        {precisaAtualizar(todosRuns) && (
          <div className="recado">
            <p>O Dux Herdr precisa ser atualizado para as tarefas e os resumos chegarem aqui.</p>
            <button type="button" role="link" title={COMO_ATUALIZAR} onClick={() => openUrl(COMO_ATUALIZAR).then(() => setNaoAbriu(undefined), (e) => setNaoAbriu(String(e)))}>Como atualizar</button>
            {naoAbriu && <AvisoDoLink endereco={COMO_ATUALIZAR} erro={naoAbriu} />}
          </div>
        )}
        {pedidos && lideresSemCartao(itens, pedidos.lista).map((i) => (
          <div key={i.chave} className="recado">
            <p className="estado" data-estado="esperando você">{i.time || i.titulo} está esperando você</p>
            <Botao nome="Ver o que ele espera" de={i.time || i.titulo} aoClicar={() => irAosPedidos(i.chave)} />
          </div>
        ))}
        {!cartoes && !erro && !erroPedidos && <p className="menor">Lendo os pedidos…</p>}
        {cartoes && (
          <section aria-labelledby="pedidos-abertos">
            <h2 id="pedidos-abertos" className="so-leitor">Pedidos em aberto</h2>
            {abertos.length > 0 ? <ul className="cartoes">{abertos.map((c) => cartao(c, true))}</ul>
              : <p>{concluidos.length ? "Nenhum pedido em aberto." : "Escreva o que você precisa e marque um líder: cada pedido vira um cartão aqui, com as respostas e as tarefas dele."}</p>}
          </section>
        )}
        {concluidos.length > 0 && (
          <section aria-labelledby="pedidos-concluidos">
            <div className="cabecalho">
              <h2 id="pedidos-concluidos">Concluídos ({concluidos.length}){concluidos.some((c) => c.novo) && <>{" "}<Novo /></>}</h2>
              <Botao nome={mostrando ? "Esconder" : "Mostrar"} de="pedidos concluídos" quieto aoClicar={() => setMostrando(!mostrando)} />
            </div>
            {mostrando && <ul className="cartoes">{concluidos.map((c) => cartao(c, seguido(c)))}</ul>}
          </section>
        )}
        {cartoes && <p className="menor">As tarefas pedidas no terminal estão em Times.</p>}
      </div>
      {/* Fora do que rola e sempre na árvore: ela não cobre nada nem empurra a lista. Só o próximo clique da pessoa a troca. */}
      <p role="status" className="situacao">{aviso}</p>
      <Recusa recusa={recusa} />
    </div>
  );
}
