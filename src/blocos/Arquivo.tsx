/** Arquivar uma tarefa em Times, com "Desfazer", e ver e restaurar as arquivadas. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState } from "react";
import { useDux } from "../estado/useDux";
import { MAXIMO_DE_ARQUIVADAS, porqueNaoArquiva, type Arquivada } from "../regras/arquivo";
import { diaEMes } from "../regras/datas";
import { pastaNaTela } from "../regras/organizacoes";
import { norm } from "../regras/painel";
import { chaveDoCartao } from "../regras/tarefas";
import { listaCortada, MAXIMO_DE_TAREFAS, nomeDoRun, type CartaoTime } from "../regras/times";
import { semHerdrNoPC } from "../regras/volta";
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
  /** A última mudança na rodada mais antiga dela. */
  mtime: number;
}
/** `dirs`: onde elas ficaram, que só o núcleo sabe. `de`: onde estavam. `foco`: onde ele estava no clique. */
interface Mudou extends Pedido { de: string[]; foco: Element | null }

/** Se a lista ainda tem alguma destas pastas. O núcleo pode devolver as duas barras no mesmo caminho. */
const tem = (runs: Run[] | null, dirs: string[]) => !!runs?.some((r) => dirs.some((d) => norm(d) === norm(r.dir)));

const daTarefa = ({ chave, runs }: Pick<Arquivada, "chave" | "runs">) =>
  ({ chave, nome: nomeDoRun(runs[0]), pasta: runs[0].project || runs[0].folder, dirs: runs.map((r) => r.dir), mtime: Math.min(...runs.map((r) => r.mtime)) });

/** Uma gravação por vez. Quem diz se a tarefa pode mudar de lugar é o núcleo. */
export function useArquivo() {
  const { runs, orgs, escolhida } = useDux();
  const [foi, setFoi] = useState<Mudou>();
  const [falha, setFalha] = useState<Pedido & { erro: string }>();
  const [gravando, setGravando] = useState(false), ocupado = useRef(false), lugar = useRef<HTMLDivElement>(null);
  /** As que acabaram de ir, até a lista mostrar. */
  const [saindo, setSaindo] = useState<string[]>([]);
  if (saindo.some((d) => !tem(runs, [d]))) setSaindo(saindo.filter((d) => tem(runs, [d])));

  /** Uma leitura depois do último "Desfazer" já não tem a tarefa onde ela estava. */
  const [desfeita, setDesfeita] = useState(false);
  // A recusa sai com a leitura que não tem mais a tarefa no lugar, ou com a escolha de outra. O "Desfazer" pode falhar antes de a lista mostrar o lugar dele.
  const [antes, setAntes] = useState({ runs, escolhida });
  if (antes.runs !== runs || antes.escolhida !== escolhida) {
    setAntes({ runs, escolhida });
    if (antes.runs !== runs && foi && !tem(runs, foi.de)) setDesfeita(true);
    const mudou = falha && antes.runs !== runs && (!falha.desfaz || tem(antes.runs, falha.dirs)) && !tem(runs, falha.dirs);
    if (mudou || (antes.escolhida !== escolhida && falha?.chave !== escolhida)) setFalha(undefined);
  }

  async function gravar(pedido: Pedido) {
    if (ocupado.current) return;
    ocupado.current = true;
    setGravando(true);
    setFalha(undefined);
    const foco = document.activeElement;
    try {
      const dirs = await invoke<string[]>(pedido.comando, { dirs: pedido.dirs });
      setFoi({ ...pedido, dirs, de: pedido.dirs, foco });
      setDesfeita(false);
      // As que voltaram para um lugar de onde saíam não saem mais.
      setSaindo((s) => [...new Set([...s, ...pedido.dirs])].filter((d) => !dirs.some((foi) => norm(foi) === norm(d))));
    } catch (e) {
      setFalha({ ...pedido, erro: String(e) });
    }
    ocupado.current = false;
    setGravando(false);
  }

  const vai = (dirs: string[]) => dirs.some((d) => saindo.some((s) => norm(s) === norm(d)));
  /** Uma leitura já mostrou a última mudança. O "Desfazer" sai de um lugar que a lista pode nunca ter mostrado. */
  const leu = !!foi && !vai(foi.de) && (!foi.desfaz || desfeita);
  // Noutra organização, o nome da tarefa não aparece. E ela pode ter voltado sem o Dux.
  const dita = foi && pastaNaTela(foi.pasta, orgs) && !(leu && tem(runs, foi.de)) ? foi : undefined, desfazer = dita && !dita.desfaz ? dita : undefined;
  const cortada = dita?.comando === "restaurar_tarefa" && leu && !!runs && listaCortada(runs) && !runs.some((r) => !r.archived && chaveDoCartao(r) === dita.chave);
  // Uma rodada além das 8, ou das 20 arquivadas, só aparece quando estas dão lugar a ela.
  const sobrou = !!dita && leu && !!runs?.some((r) => r.archived === (dita.comando === "restaurar_tarefa") && chaveDoCartao(r) === dita.chave && r.mtime <= dita.mtime);
  return {
    /** `lugar`: o da linha na lista. */
    arquivar: (cartao: CartaoTime, lugar = 0) => gravar({ ...daTarefa(cartao), comando: "arquivar_tarefa", lugar }),
    restaurar: (tarefa: Arquivada) => gravar({ ...daTarefa(tarefa), comando: "restaurar_tarefa", lugar: 0 }),
    gravando,
    /** Estas já foram, e a lista ainda não mostra. */
    vai: (runs: Run[]) => vai(runs.map((r) => r.dir)),
    /** A última que valeu. */
    foi,
    leu,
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
            {cortada && ` O Herdr só mostra as ${MAXIMO_DE_TAREFAS} mais novas.`}
            {sobrou && ` Uma parte mais antiga dela continua ${dita.comando === "arquivar_tarefa" ? "na lista" : "no arquivo"}.`}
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
  const { terminais, leuTudo, ctx, conexao, motor } = useDux();
  const id = useId(), lugar = useRef<HTMLDivElement>(null);
  // O núcleo pergunta aos dois: um papel da tarefa pode estar em qualquer um.
  const semHerdr = semHerdrNoPC({ conexao, motor, terminais });
  const porque = (conexao?.ok || semHerdr) && motor && (motor.erro || !motor.lido) ? "Sem conexão com o motor do Dux, não dá para saber se alguém trabalha nela."
    : porqueNaoArquiva(cartao, terminais, ctx, semHerdr || (conexao?.ok === true && leuTudo));
  const aviso = arquivo.aviso(cartao.chave), recusou = !!aviso;
  // Ela aparece embaixo do botão, que pode estar no fim do que se vê. Quem volta à tarefa já recusada lê do começo.
  const recusada = useRef(recusou);
  useEffect(() => {
    if (recusou && !recusada.current) lugar.current!.scrollIntoView({ block: "nearest" });
    recusada.current = recusou;
  }, [recusou]);
  return (
    <div className="arquivar" ref={lugar}>
      <Botao nome="Arquivar" de={nomeDoRun(cartao.runs[0])} escreve quieto preso={!!porque || arquivo.gravando || arquivo.vai(cartao.runs)} porque={porque && id} aoClicar={() => aoArquivar(cartao)} />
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
              <Botao nome="Restaurar" de={a.nome} escreve quieto preso={arquivo.gravando || arquivo.vai(a.runs)} aoClicar={() => arquivo.restaurar(a)} />
            </li>
          ))}
        </ul>
      )}
      {aberta && cortou && <p className="menor">Só as {MAXIMO_DE_ARQUIVADAS} mais novas aparecem aqui.</p>}
    </section>
  );
}
