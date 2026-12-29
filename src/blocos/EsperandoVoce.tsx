import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { useDux, type Dux, type Resposta } from "../estado/useDux";
import { ha, proxima } from "../regras/datas";
import { idDoPedido, mensagemDe, nomeDaTarefa, nomeDoModelo, pedidoDe, type ItemEspera, type TipoEspera } from "../regras/espera";
import { rotuloDoModelo } from "../regras/limites";
import { donoDaSegurada } from "../regras/times";
import type { Modelo } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, lerDeNovo, PERGUNTAS_VOLTAM, SEM_CONEXAO } from "./comum";
import { alvoDe, BLOCOS } from "./registro";

const GRUPOS: [TipoEspera, string][] = [
  ["pergunta", "Perguntas"],
  ["permissao", "Permissões e avisos de confiança"],
  ["modelo", "Escolhas de modelo"],
  ["erro", "Erros"],
];

/** Quanto um clique do mouse pode já estar a caminho quando a tela se mexe, em ms. */
const A_CAMINHO = 500;

/** Quanto um clique pode demorar a ser visto, em ms. Mais que isso, a página travou, e a tela pode ter rolado sem ela saber. */
const TRAVADA = 200;

/** Desde quando ele espera, em ms; `null` se não dá para saber. */
function desde({ pendente: p, terminal: t, tipo }: ItemEspera, travados: Set<string>): number | null {
  if (p) return p.em * 1000;
  if (!t) return null;
  if (travados.has(t.address)) return t.created_ms;
  // Um diálogo que só a tela mostra: ninguém sabe quando ele apareceu.
  return tipo === "permissao" && t.status !== "blocked" ? null : t.status_ms;
}

/** Como o agente marca, no texto da opção, a que ele recomenda. */
const RECOMENDADA = /\(recomendad[oa]\)/i;

/** `item.motivo` é cortado para caber numa linha; aqui há espaço para o texto todo. */
const motivoInteiro = ({ motivo, terminal: t }: ItemEspera) =>
  (motivo.endsWith("…") && t && mensagemDe(t)) || motivo;

function EscolherModelo({ cadeia, uso, de, preso, escolher }: { cadeia: string[]; uso: unknown; de: string; preso: boolean; escolher(escolha: string): void }) {
  const [aberta, setAberta] = useState(false);
  const [modelos, setModelos] = useState<Modelo[]>();
  const [erro, setErro] = useState<string>();
  function alternar() {
    setAberta(!aberta);
    if (aberta) return;
    setErro(undefined);
    invoke<Modelo[]>("modelos").then(setModelos, (e) => setErro(String(e)));
  }
  const posicao = ({ name }: Modelo) => (cadeia.includes(name) ? cadeia.indexOf(name) : cadeia.length);
  const lista = modelos?.filter((m) => !m.removed).sort((a, b) => posicao(a) - posicao(b));
  return (
    <>
      <Botao nome="Escolher modelo" de={de} preso={preso} expandido={aberta} aoClicar={alternar} />
      {aberta && (
        <div className="modelos">
          <p>{erro ? `Não deu para ler os modelos: ${erro}` : !lista ? "Lendo os modelos…" : lista.length ? "Qual modelo? Só para esta tarefa." : "Nenhum modelo cadastrado."}</p>
          {!erro && lista?.map(({ name, template, label }) => {
            const nome = rotuloDoModelo(name, uso) ?? label;
            return (
              <button key={template} type="button" aria-label={`Usar ${nome}: ${de}`} aria-disabled={preso} data-escreve onClick={() => preso || escolher(`usar:${template}`)}>
                {nome}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

function Item({ item, time, tarefa, espera, volta, uso, resposta, adiado, abrir, responder, escolher, adiar }: {
  item: ItemEspera;
  time: string;
  /** O nome dela em Times. */
  tarefa?: string;
  /** "há 5 min" */
  espera: string | null;
  /** "13:06", quando o limite do modelo volta. */
  volta?: string;
  /** Ver `nomeDoModelo`. */
  uso: unknown;
  resposta?: Resposta;
  adiado: boolean;
  abrir(): void;
  responder(numero: number, rotulo: string): void;
  escolher(escolha: string): void;
  /** Deixa para depois ou, se já está, traz de volta. */
  adiar(): void;
}) {
  const { pendente: p, terminal: t } = item;
  const de = [item.papel ? `${item.papel}, ${tarefa}` : item.titulo, time].filter(Boolean).join(", ");
  const preso = !!resposta?.preso;
  return (
    <li
      data-chave={item.chave}
      data-pedido={`${idDoPedido(item)} ${item.vez}`}
      tabIndex={-1}
      className={t ? "pedido abre" : "pedido"}
      onClick={(e) => {
        // Com o teclado, é o botão que abre o terminal. Selecionar o texto do motivo não é um clique no item.
        if (t && !(e.target as Element).closest("button") && getSelection()?.isCollapsed !== false) abrir();
      }}
    >
      <div className="quem">
        <Estado texto="Esperando você" />
        <h3 className="menor">{[time, tarefa ?? item.titulo, item.papel].filter(Boolean).join(", ")}</h3>
        {espera && <p className="menor">{espera}</p>}
      </div>
      <p className="pergunta">{motivoInteiro(item)}</p>
      {/* Um pedido novo troca os botões: um clique começado no velho não vale para ele. */}
      <div className="botoes" key={idDoPedido(item)}>
        {/* Permissão, login e aviso de confiança só se respondem no terminal, mesmo com opções no texto. */}
        {item.tipo === "pergunta" && item.opcoes.map((rotulo, i) => (
          <Botao key={i} nome={rotulo} de={de} preso={preso} escreve principal={RECOMENDADA.test(rotulo)} aoClicar={() => responder(i + 1, rotulo)} />
        ))}
        {t && <Botao nome={item.tipo === "permissao" ? "Responder no terminal" : "Abrir terminal"} de={de} quieto icone="terminal" aoClicar={abrir} />}
        {t && item.vez !== null && <Botao nome={adiado ? "Trazer de volta" : "Responder depois"} de={de} escreve quieto icone={adiado ? undefined : "relogio"} aoClicar={adiar} />}
        {p && p.tipo !== "sem-modelo" && (
          <>
            <Botao nome={p.modelo ? `Continuar no ${nomeDoModelo(p.modelo, uso)}` : "Continuar"} de={de} preso={preso} escreve aoClicar={() => escolher("continuar")} />
            {p.proximo && <Botao nome={`Trocar para ${nomeDoModelo(p.proximo, uso)}`} de={de} preso={preso} escreve aoClicar={() => escolher("proximo")} />}
            <Botao nome={volta ? `Esperar até ${volta}` : "Esperar o limite"} de={de} preso={preso} escreve aoClicar={() => escolher("esperar")} />
          </>
        )}
        {p && <EscolherModelo cadeia={p.cadeia} uso={uso} de={de} preso={preso} escolher={escolher} />}
      </div>
      <p role="status">{resposta?.texto}</p>
    </li>
  );
}

/** Leva ao item `chave` de quem espera a pessoa ou, sem ela, ao primeiro. O item, nunca um botão dele: um Enter repetido responderia. */
export function useIrAosPedidos() {
  const { api, abrirBloco } = useArranjo();
  return (chave?: string) => {
    // Sem o bloco separado, os pedidos estão no alto de Times.
    const separado = !!api?.getPanel("esperando");
    abrirBloco(separado ? "esperando" : "times");
    if (separado && !chave) return;
    const rolagem = document.querySelector(".composto");
    if (rolagem) rolagem.scrollTop = 0;
    const itens = [...document.querySelectorAll<HTMLElement>(".pedido[data-chave]")];
    const item = chave ? itens.find((li) => li.dataset.chave === chave) : itens[0];
    // O que ficou para depois está atrás do "Mostrar".
    if (item) item.focus();
    else if (chave) document.getElementById("adiados")?.scrollIntoView();
  };
}

/** O foco que sumiu com um item, ou com um botão dele, vai para o próprio item ou o vizinho; nunca para um botão, que um Enter repetido apertaria. */
export function useFocoQueFica(chaves: string[]) {
  const raiz = useRef<HTMLDivElement>(null);
  const foco = useRef<{ el: Element; chave?: string } | null>(null);
  const antes = useRef<string[]>([]);
  useLayoutEffect(() => {
    const velhas = antes.current;
    antes.current = chaves;
    if (!raiz.current || !foco.current || raiz.current.contains(foco.current.el)) return;
    const { chave } = foco.current;
    const i = chave === undefined ? velhas.length : velhas.indexOf(chave);
    const alvo = chave && [...velhas.slice(i), ...velhas.slice(0, i).reverse()].find((c) => chaves.includes(c));
    const itens = [...raiz.current.querySelectorAll<HTMLElement>("[data-chave]")];
    (itens.find((li) => li.dataset.chave === alvo) ?? raiz.current).focus();
  });
  return {
    ref: raiz,
    tabIndex: -1,
    onFocus: ({ target }: { target: Element }) => {
      foco.current = { el: target, chave: target.closest<HTMLElement>("[data-chave]")?.dataset.chave };
    },
    // O React não chama isto quando é ele que tira o elemento da tela.
    onBlur: () => {
      foco.current = null;
    },
  };
}

/** O centro e perto de cada canto: algo em cima de um botão cobre ao menos um destes pontos. */
const PONTOS = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]];
/** O que pode mudar o que está debaixo do mouse sem mexer na árvore; o `pointerdown` mede antes de o gesto fechar algo. */
const AVISOS = ["scroll", "resize", "toggle", "pointerdown"];

/**
 * Um clique do mouse que já estava a caminho quando a tela se mexeu cairia noutro botão, que a pessoa não leu. Por
 * isso cada botão que escreve só vale se o que está debaixo do mouse está parado e à vista há um instante, contado do
 * quadro que o mostrou assim até a hora em que o clique foi feito: numa página travada, ele só é visto depois. Quem
 * recusa é a medida feita no próprio clique; os avisos só acertam desde quando. Os botões não são desligados, para o
 * foco ficar, e o teclado (`detail` 0) segue o foco, não o lugar.
 */
export function useCliqueCerto(raiz: RefObject<HTMLElement | null>) {
  const medir = useRef(() => {});
  const parado = useRef(new WeakMap<Element, { como: string; desde: number }>());
  const [recusa, setRecusa] = useState<{ embaixo: boolean }>();
  useEffect(() => {
    const bloco = raiz.current!;
    const tamanhos = new ResizeObserver(() => medir.current());
    medir.current = () => {
      const tela = [bloco.clientWidth, bloco.clientHeight, window.screenX, window.screenY];
      bloco.querySelectorAll<HTMLElement>("[data-escreve]").forEach((b, i) => {
        const cartao = b.closest<HTMLElement>("[data-pedido]") ?? b;
        const { left, top, width, height } = b.getBoundingClientRect();
        const aVista = PONTOS.map(([x, y]) => +b.contains(document.elementFromPoint(left + x * width, top + y * height)));
        const como = [cartao.dataset.pedido, b.textContent, i, left, top, width, height, ...tela, ...aVista].join(" ");
        if (parado.current.get(b)?.como !== como) {
          const novo = { como, desde: Infinity };
          parado.current.set(b, novo);
          // O segundo quadro prova que o primeiro foi pintado. Outra mudança troca o `novo`, e este não vale mais nada.
          // `performance.now`: a origem de `timeStamp`, e o relógio do Windows pode ser acertado para trás.
          requestAnimationFrame(() => requestAnimationFrame(() => { novo.desde = performance.now(); }));
        }
        tamanhos.observe(b);
        tamanhos.observe(cartao);
      });
    };
    medir.current();
    tamanhos.observe(bloco);
    const vigia = new MutationObserver(() => medir.current());
    // Do pai, para ver também o aviso da recusa, que pode cobrir um botão.
    vigia.observe(bloco.parentElement!, { childList: true, subtree: true, characterData: true, attributeFilter: ["data-pedido"] });
    // Os ajustes de Aparência.
    vigia.observe(document.documentElement, { attributes: true });
    const avisado = ({ type, target }: Event) => {
      // Os terminais rolam sem parar, e não mexem aqui.
      if (type !== "scroll" || (target as Node).contains(bloco)) medir.current();
    };
    for (const aviso of AVISOS) window.addEventListener(aviso, avisado, true);
    // A janela não avisa que mudou de lugar: mede quando o mouse volta.
    bloco.addEventListener("pointerenter", avisado);
    // O mouse que já entra na página em cima de um botão: saiu dali uma janela de outro programa, que o cobria.
    const entrou = ({ target, relatedTarget, pointerType }: PointerEvent) => {
      const botao = (target as Element).closest("[data-escreve]");
      if (!botao || relatedTarget || pointerType !== "mouse") return;
      parado.current.delete(botao);
      medir.current();
    };
    bloco.addEventListener("pointerover", entrou);
    return () => {
      vigia.disconnect();
      tamanhos.disconnect();
      for (const aviso of AVISOS) window.removeEventListener(aviso, avisado, true);
      bloco.removeEventListener("pointerenter", avisado);
      bloco.removeEventListener("pointerover", entrou);
    };
  }, [raiz]);
  useEffect(() => {
    if (!recusa) return;
    const relogio = setTimeout(() => setRecusa(undefined), 5000);
    return () => clearTimeout(relogio);
  }, [recusa]);
  function aoClicar(e: MouseEvent) {
    const botao = (e.target as Element).closest("[data-escreve]");
    // Num que já respondeu, "clique de novo" seria um convite a responder duas vezes.
    if (!botao || botao.ariaDisabled === "true") return;
    medir.current();
    const feito = e.nativeEvent.timeStamp;
    const parou = feito - parado.current.get(botao)!.desde >= A_CAMINHO && performance.now() - feito <= TRAVADA;
    if (!e.detail || (e.detail === 1 && parou)) return setRecusa(undefined);
    e.stopPropagation();
    // Do lado oposto ao do clique, para não cobrir o botão que a pessoa vai clicar de novo. Numa pilha, a área é a dela.
    const { top, height } = (raiz.current!.offsetParent ?? raiz.current!).getBoundingClientRect();
    setRecusa({ embaixo: e.clientY < top + height / 2 });
  }
  return { aoClicar, recusa };
}

/** Por cima, e não no meio da lista: nenhum botão sai do lugar. */
export const Recusa = ({ recusa }: { recusa?: { embaixo: boolean } }) =>
  <p role="status" className="recusa" data-embaixo={recusa?.embaixo}>{recusa && "Espere um instante e clique de novo."}</p>;

function situacao({ itens, adiados, conexao, terminais, runs, limites, erroTarefas, erro, semLer }: Dux): string {
  if (itens.length) return `${itens.length} esperando você.`;
  if (erro || conexao?.ok === false || erroTarefas || limites?.erro) return "";
  // Sem as tarefas, os papéis de um modelo cadastrado ainda não são reconhecidos.
  if (!conexao || !terminais || !runs || !limites?.pendentes) return "Carregando…";
  if (semLer) return `Não deu para ler a tela de ${semLer} ${semLer === 1 ? "agente" : "agentes"}. Pode haver pergunta sem aparecer aqui.`;
  return adiados.length ? "" : "Ninguém esperando você.";
}

/** `embutido`: no alto do bloco Times, que tem a rolagem e os avisos do que os dois leem. */
export function EsperandoVoce({ api, embutido }: Pick<IDockviewPanelProps, "api"> & { embutido?: boolean }) {
  const dux = useDux();
  const { abrirBloco } = useArranjo();
  const [naoSalvou, setNaoSalvou] = useState<string>();
  const [mostrando, setMostrando] = useState(false);
  const mostrados = mostrando ? dux.adiados : [];

  const quando = (item: ItemEspera) => desde(item, dux.travados);
  const grupos = GRUPOS.map(([tipo, nome]) => ({
    tipo,
    nome,
    // Quem espera há mais tempo primeiro; um novo entra no fim e não empurra o que a pessoa ia clicar.
    itens: dux.itens.filter((i) => i.tipo === tipo).sort((a, b) => (quando(a) ?? dux.agora) - (quando(b) ?? dux.agora)),
  })).filter(({ itens }) => itens.length);
  const total = dux.itens.length;

  useEffect(() => {
    if (!embutido) api.setTitle(total ? `${total} esperando você` : BLOCOS.esperando);
  }, [api, embutido, total]);
  const foco = useFocoQueFica([...grupos.flatMap(({ itens }) => itens), ...mostrados].map((i) => i.chave));
  const { aoClicar, recusa } = useCliqueCerto(foco.ref);

  const mandar = (item: ItemEspera, comando: string, dados: InvokeArgs) => dux.escrever(item, () =>
    invoke<{ enviado: boolean; incerto: boolean; motivo: string | null }>(comando, dados).then(
      // Incerto: pode ter ido, e outra tecla cairia na pergunta seguinte. Fora isso, uma recusa não mandou nada.
      ({ enviado, incerto, motivo }) => ({ preso: enviado || incerto, texto: motivo ?? "Enviado." }),
      (e) => ({ preso: true, texto: String(e) }),
    ));
  const responder = (item: ItemEspera, numero: number, rotulo: string) =>
    mandar(item, "responder_opcao", { terminal: item.terminal?.address, numero, rotulo, pedido: pedidoDe(item) });
  const escolher = (item: ItemEspera, escolha: string) =>
    mandar(item, "escolher_modelo", { terminal: item.pendente?.terminal, em: item.pendente?.em, escolha });

  const cartao = (item: ItemEspera) => {
    const inicio = quando(item), adiado = dux.adiados.includes(item), agora = dux.agora / 1000, volta = item.pendente?.volta;
    const dono = item.pendente && donoDaSegurada(item.pendente.terminal, dux.runs ?? [], dux.terminais ?? [], dux.ctx);
    return (
      <Item
        key={item.chave}
        item={item}
        time={dono?.time ?? item.time}
        tarefa={dono?.tarefa ?? nomeDaTarefa(item, dux.runs ?? [])}
        espera={inicio === null ? null : ha(dux.agora - inicio)}
        volta={volta && volta > agora ? proxima(volta, agora) : undefined}
        uso={dux.limites?.uso}
        resposta={dux.respostas[idDoPedido(item)]}
        adiado={adiado}
        abrir={() => item.terminal && abrirBloco("terminal", alvoDe(item.terminal))}
        responder={(numero, rotulo) => responder(item, numero, rotulo)}
        escolher={(escolha) => escolher(item, escolha)}
        adiar={() => (adiado ? dux.trazerDeVolta : dux.responderDepois)(item).then(() => setNaoSalvou(undefined), (e) => setNaoSalvou(String(e)))}
      />
    );
  };

  return (
    <>
      <div className="bloco" {...foco} onClickCapture={aoClicar}>
        {!embutido && dux.erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={dux.erro} />}
        {!embutido && dux.conexao?.ok === false && (
          <>
            <Aviso titulo={SEM_CONEXAO} erro={dux.conexao.erro} tentar={lerDeNovo.conexao} />
            <p>{PERGUNTAS_VOLTAM}</p>
          </>
        )}
        {!embutido && dux.erroTarefas && <Aviso titulo="Não deu para ler as tarefas" erro={dux.erroTarefas} tentar={lerDeNovo.tarefas} />}
        {dux.limites?.erro && <Aviso titulo="Não deu para ler os limites" erro={dux.limites.erro} tentar={lerDeNovo.limites} />}
        {naoSalvou && <Aviso titulo="Não deu para salvar o “Responder depois”. A lista pode voltar como estava quando o Dux abrir de novo." erro={naoSalvou} />}
        {/* Com itens, só para leitores de tela: quem vê tem a contagem no menu. */}
        <p aria-live="polite" className={total ? "so-leitor no-fluxo" : "menor"}>{situacao(dux)}</p>
        {grupos.map(({ tipo, nome, itens }) => (
          <section key={tipo} className="grupo" aria-labelledby={`grupo-${tipo}`}>
            <h2 id={`grupo-${tipo}`}>{nome} ({itens.length})</h2>
            <ul>{itens.map(cartao)}</ul>
          </section>
        ))}
        {dux.adiados.length > 0 && (
          <section aria-labelledby="adiados">
            <div className="cabecalho">
              <h2 id="adiados">{dux.adiados.length} para depois</h2>
              <Botao nome={mostrando ? "Esconder" : "Mostrar"} de="o que ficou para depois" quieto aoClicar={() => setMostrando(!mostrando)} />
            </div>
            {mostrando && <ul>{mostrados.map(cartao)}</ul>}
          </section>
        )}
      </div>
      <Recusa recusa={recusa} />
    </>
  );
}
