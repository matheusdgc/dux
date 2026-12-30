/** Arquivar uma tarefa em Times, com "Desfazer", e ver e restaurar as arquivadas. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState } from "react";
import { useDux } from "../estado/useDux";
import { MAXIMO_DE_ARQUIVADAS, porqueNaoArquiva, type Arquivada } from "../regras/arquivo";
import { diaEMes } from "../regras/datas";
import { pastaNaTela } from "../regras/organizacoes";
import { nomeDoRun, type CartaoTime } from "../regras/times";
import type { Run } from "../tipos";
import { Aviso, Botao } from "./comum";

interface Pedido {
  comando: "arquivar_tarefa" | "restaurar_tarefa";
  /** A do cartão. */
  chave: string;
  nome: string;
  pasta: string;
  /** Onde estão as pastas que vão. */
  dirs: string[];
  /** Veio do "Desfazer": o foco volta para onde ela estava, e não há outro. */
  desfaz?: boolean;
  /** O lugar da linha na lista. */
  lugar: number;
}
/** `dirs`: onde elas ficaram, que só o núcleo sabe. `foco`: onde ele estava no clique. */
interface Mudou extends Pedido { foco: Element | null }

const daTarefa = ({ chave, runs }: Pick<Arquivada, "chave" | "runs">) =>
  ({ chave, nome: nomeDoRun(runs[0]), pasta: runs[0].project || runs[0].folder, dirs: runs.map((r) => r.dir) });

/** Uma gravação por vez. Quem diz se a tarefa pode mudar de lugar é o núcleo. */
export function useArquivo() {
  const { runs, orgs } = useDux();
  const [foi, setFoi] = useState<Mudou>();
  const [falha, setFalha] = useState<Pedido & { erro: string }>();
  const [gravando, setGravando] = useState(false), ocupado = useRef(false), lugar = useRef<HTMLDivElement>(null);
  /** As que acabaram de ir, até a lista mostrar. */
  const [saindo, setSaindo] = useState<string[]>([]);
  if (saindo.length && !runs?.some((r) => saindo.includes(r.dir))) setSaindo([]);

  async function gravar(pedido: Pedido) {
    if (ocupado.current) return;
    ocupado.current = true;
    setGravando(true);
    setFalha(undefined);
    const foco = document.activeElement;
    try {
      const dirs = await invoke<string[]>(pedido.comando, { dirs: pedido.dirs });
      setFoi({ ...pedido, dirs, foco });
      setSaindo(pedido.dirs);
    } catch (e) {
      setFalha({ ...pedido, erro: String(e) });
    }
    ocupado.current = false;
    setGravando(false);
  }

  // Noutra organização, o nome da tarefa não aparece.
  const dita = foi && pastaNaTela(foi.pasta, orgs) ? foi : undefined, desfazer = dita && !dita.desfaz ? dita : undefined;
  return {
    /** `lugar`: o da linha na lista. */
    arquivar: (cartao: CartaoTime, lugar = 0) => gravar({ ...daTarefa(cartao), comando: "arquivar_tarefa", lugar }),
    restaurar: (tarefa: Arquivada) => gravar({ ...daTarefa(tarefa), comando: "restaurar_tarefa", lugar: 0 }),
    gravando,
    preso: ([{ dir }]: Run[]) => gravando || saindo.includes(dir),
    /** A última que valeu. */
    foi,
    /** Onde está o "Desfazer". */
    lugar,
    temDesfazer: !!desfazer,
    /** Por que a última não foi. Com `chave`, só se foi no "Arquivar" desta tarefa. */
    aviso(chave?: string) {
      if (!falha || !pastaNaTela(falha.pasta, orgs)) return;
      const arquivar = falha.comando === "arquivar_tarefa";
      if (chave && (!arquivar || falha.desfaz || falha.chave !== chave)) return;
      return <Aviso titulo={`Não deu para ${arquivar ? "arquivar" : "restaurar"} ${falha.nome}`} erro={falha.erro} />;
    },
    frase: (
      <div aria-live="polite" ref={lugar}>
        {dita && (
          <p>
            {dita.nome} {dita.comando === "arquivar_tarefa" ? "foi arquivada" : "voltou para a lista"}.
            {desfazer && <> <Botao nome="Desfazer" de={desfazer.nome} escreve preso={gravando} aoClicar={() => gravar({ ...desfazer, comando: desfazer.comando === "arquivar_tarefa" ? "restaurar_tarefa" : "arquivar_tarefa", desfaz: true })} /></>}
          </p>
        )}
      </div>
    ),
  };
}
export type Arquivo = ReturnType<typeof useArquivo>;

/** No fim do detalhe, longe dos botões que respondem. */
export function Arquivar({ cartao, arquivo, aoArquivar }: { cartao: CartaoTime; arquivo: Arquivo; aoArquivar(cartao: CartaoTime): void }) {
  const { terminais, ctx, conexao } = useDux();
  const id = useId(), lugar = useRef<HTMLDivElement>(null);
  const porque = porqueNaoArquiva(cartao, terminais, ctx, conexao?.ok === true), aviso = arquivo.aviso(cartao.chave), recusou = !!aviso;
  // Ela aparece embaixo do botão, que pode estar no fim do que se vê.
  useEffect(() => {
    if (recusou) lugar.current!.scrollIntoView({ block: "nearest" });
  }, [recusou]);
  return (
    <div className="arquivar" ref={lugar}>
      <Botao nome="Arquivar" de={nomeDoRun(cartao.runs[0])} escreve quieto preso={!!porque || arquivo.preso(cartao.runs)} porque={porque && id} aoClicar={() => aoArquivar(cartao)} />
      {porque && <p id={id} className="menor">{porque}</p>}
      {aviso}
    </div>
  );
}

/** O `data-chave` de cada linha: a do cartão pode ser a de uma tarefa aberta. */
export const noArquivo = (chave: string) => `arquivada:${chave}`;

/** Nasce fechada, no fim da lista. `cortou`: pode haver outras mais antigas. */
export function Arquivadas({ lista, cortou, aberta, aoMostrar, arquivo }: { lista: Arquivada[]; cortou: boolean; aberta: boolean; aoMostrar(): void; arquivo: Arquivo }) {
  const id = useId();
  if (!lista.length) return null;
  return (
    <section className="time arquivadas" data-chave="arquivadas" tabIndex={-1} aria-labelledby={id}>
      <div className="vistas">
        <h2 id={id}>Arquivadas ({lista.length})</h2>
        <Botao nome={aberta ? "Esconder" : "Mostrar"} de="tarefas arquivadas" quieto expandido={aberta} aoClicar={aoMostrar} />
      </div>
      {aberta && (
        <ul>
          {lista.map((a) => (
            // O foco de uma linha que voltou para a lista vem para a seguinte, e não para o botão dela.
            <li key={a.chave} data-chave={noArquivo(a.chave)} tabIndex={-1}>
              <p title={a.dica}><b>{a.nome}</b> <span className="menor">{[a.time, a.em && diaEMes(new Date(a.em * 1000))].filter(Boolean).join(", ")}</span></p>{" "}
              <Botao nome="Restaurar" de={a.nome} escreve quieto preso={arquivo.preso(a.runs)} aoClicar={() => arquivo.restaurar(a)} />
            </li>
          ))}
        </ul>
      )}
      {aberta && cortou && <p className="menor">Só as {MAXIMO_DE_ARQUIVADAS} mais novas aparecem aqui.</p>}
    </section>
  );
}
