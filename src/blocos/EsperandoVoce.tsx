import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { useDux, type Dux, type Resposta } from "../estado/useDux";
import { ha } from "../regras/datas";
import { idDoPedido, mensagemDe, nomeDaEscolha, nomeDaTarefa, pastaDe, pedidoDe, type ItemEspera, type TipoEspera } from "../regras/espera";
import { rotuloDoModelo } from "../regras/limites";
import { orgDoItem } from "../regras/organizacoes";
import { isCto } from "../regras/painel";
import { donoDaSegurada, runDaSegurada } from "../regras/times";
import { deAntes } from "../regras/volta";
import type { Modelo } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, Estado, lerDeNovo, LetraDoProjeto, PERGUNTAS_VOLTAM, SEM_CONEXAO } from "./comum";
import { alvoDe, BLOCOS } from "./registro";
import { RepetirEscolha } from "./RepetirEscolha";
import { useIrALinha } from "./Times";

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
export function desde({ pendente: p, terminal: t, tipo }: ItemEspera, { travados, volta }: Pick<Dux, "travados" | "volta">): number | null {
  if (p) return p.em * 1000;
  if (!t) return null;
  if (travados.has(t.address)) return deAntes(t, volta) ? null : t.created_ms;
  // Um diálogo que só a tela mostra: ninguém sabe quando ele apareceu.
  return tipo === "permissao" && t.status !== "blocked" ? null : t.status_ms;
}

/** Como o agente marca, no texto da opção, a que ele recomenda. */
const RECOMENDADA = /\(recomendad[oa]\)/i;

/** `item.motivo` é cortado para caber numa linha; aqui há espaço para o texto todo. */
const motivoInteiro = ({ motivo, terminal: t }: ItemEspera) =>
  (motivo.endsWith("…") && t && mensagemDe(t)) || motivo;

function EscolherModelo({ cadeia, uso, de, preso, escolher }: { cadeia: string[]; uso: unknown; de: string; preso: boolean; escolher(escolha: string, rotulo: string): void }) {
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
              <button key={template} type="button" aria-label={`Usar ${nome}: ${de}`} aria-disabled={preso} data-escreve onClick={() => preso || escolher(`usar:${template}`, `Usar ${nome}`)}>
                {nome}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Só a partir de um clique. Se o pedido já tinha resposta, nada vai. */
async function mandar(dux: Dux, item: ItemEspera, comando: string, dados: InvokeArgs): Promise<Resposta> {
  let resposta: Resposta = { preso: false, texto: "Já tinha resposta." };
  await dux.escrever(item, async () => (resposta = await invoke<{ enviado: boolean; incerto: boolean; motivo: string | null }>(comando, dados).then(
    // Incerto: pode ter ido, e outra tecla cairia na pergunta seguinte. Fora isso, uma recusa não mandou nada.
    ({ enviado, incerto, motivo }) => ({ preso: enviado || incerto, enviado, texto: motivo ?? "Enviado." }),
    (e) => ({ preso: true, texto: String(e) }),
  )));
  return resposta;
}
/** O núcleo recusa se o pedido desta tarefa mudou. */
export const escolherModelo = (dux: Dux, item: ItemEspera, escolha: string) =>
  mandar(dux, item, "escolher_modelo", { terminal: item.pendente?.terminal, em: item.pendente?.em, escolha });

/**
 * A pergunta, os botões e a resposta de um pedido. `naTarefa`: dentro da tarefa dele, que já diz o time e o nome dela, e
 * onde só os botões clicam. `comComplemento`: a tarefa tem mais de uma parte, e ele diz de qual é.
 */
export function Pedido({ item, naTarefa, comComplemento }: { item: ItemEspera; naTarefa?: boolean; comComplemento?: boolean }) {
  const dux = useDux();
  const { abrirBloco } = useArranjo();
  const { pendente: p, terminal: t } = item;
  const inicio = desde(item, dux), agora = dux.agora / 1000, uso = dux.limites?.uso;
  const adiado = dux.adiados.includes(item), resposta = dux.respostas[idDoPedido(item)], preso = !!resposta?.preso;
  const dono = p && donoDaSegurada(p.terminal, dux.runs ?? [], dux.terminais ?? [], dux.ctx, dux.pastas);
  const time = dono?.time ?? item.time, tarefa = dono?.tarefa ?? nomeDaTarefa(item, dux.runs ?? []);
  const run = p && runDaSegurada(p.terminal, dux.runs ?? []), pasta = t ? pastaDe(t) : run && (run.project || run.folder);
  // O líder é o time dele, e só outro igual pede o nome do terminal.
  const doLider = t && isCto(t) && time && [time, dux.lideres.filter((l) => l.nome === time).length > 1 && t.name].filter(Boolean).join(", ");
  const de = doLider || [item.papel ? `${item.papel}, ${tarefa}` : item.titulo, time].filter(Boolean).join(", ");

  const responder = (numero: number, rotulo: string) =>
    void mandar(dux, item, "responder_opcao", { terminal: t?.address, numero, rotulo, pedido: pedidoDe(item) });
  async function escolher(escolha: string, rotulo: string) {
    const quando = Date.now() / 1000;
    const { enviado } = await escolherModelo(dux, item, escolha);
    if (enviado) dux.lembrarEscolha({ terminal: p!.terminal, tipo: p!.tipo, modelo: p!.modelo, escolha, rotulo, quando });
  }
  const abrir = () => t && abrirBloco("terminal", alvoDe(t));
  // A falha fica em `naoAdiou`.
  const adiar = () => void (adiado ? dux.trazerDeVolta : dux.responderDepois)(item).catch(() => {});
  return (
    <li
      data-chave={item.chave}
      data-pedido={`${idDoPedido(item)} ${item.vez}`}
      tabIndex={-1}
      className={t && !naTarefa ? "pedido abre" : "pedido"}
      onClick={(e) => {
        // Com o teclado, é o botão que abre o terminal. Selecionar o texto do motivo não é um clique no item.
        if (!naTarefa && !(e.target as Element).closest("button") && getSelection()?.isCollapsed !== false) abrir();
      }}
    >
      <div className="quem">
        {!naTarefa && time && pasta !== undefined && <LetraDoProjeto pasta={pasta} nome={time} />}
        {/* Fora da tarefa, o bloco inteiro é de quem espera. */}
        {(naTarefa || adiado) && <Estado texto={adiado ? "Para depois" : "Esperando você"} />}
        <h3 className="menor">{(naTarefa ? [comComplemento && tarefa, item.papel ?? item.titulo] : doLider ? [doLider] : [time, tarefa ?? item.titulo, item.papel]).filter(Boolean).join(", ")}</h3>
        {inicio !== null && <p className="menor hora">{ha(dux.agora - inicio)}</p>}
      </div>
      <p className="pergunta">{motivoInteiro(item)}</p>
      {/* Um pedido novo troca os botões: um clique começado no velho não vale para ele. */}
      <div className="botoes" key={idDoPedido(item)}>
        {/* Permissão, login e aviso de confiança só se respondem no terminal, mesmo com opções no texto. */}
        {item.tipo === "pergunta" && item.opcoes.map((rotulo, i) => (
          <Botao key={i} nome={rotulo} de={de} preso={preso} escreve principal={RECOMENDADA.test(rotulo)} aoClicar={() => responder(i + 1, rotulo)} />
        ))}
        {t && <Botao nome={item.tipo === "permissao" ? "Responder no terminal" : "Abrir terminal"} de={de} quieto={item.tipo !== "permissao"} aoClicar={abrir} />}
        {t && item.vez !== null && <Botao nome={adiado ? "Voltar para a lista" : "Responder depois"} de={adiado ? `o pedido, ${de}` : de} escreve quieto aoClicar={adiar} />}
        {p && p.tipo !== "sem-modelo" && ["continuar", ...(p.proximo ? ["proximo"] : []), "esperar"].map((escolha) => {
          const nome = nomeDaEscolha(p, escolha, uso, agora);
          return <Botao key={escolha} nome={nome} de={de} preso={preso} escreve aoClicar={() => escolher(escolha, nome)} />;
        })}
        {p && <EscolherModelo cadeia={p.cadeia} uso={uso} de={de} preso={preso} escolher={escolher} />}
      </div>
      <p role="status">{resposta?.texto}</p>
    </li>
  );
}

/**
 * Leva ao pedido `chave`, na linha dele em Times ou no bloco Esperando você, se ele está aberto; sem `chave`, abre o
 * bloco. O foco vai para o item, nunca para um botão dele: um Enter repetido responderia. O de outra organização não está
 * em nenhum dos dois: abre o terminal dele ou, sem terminal, vai para ela.
 */
export function useIrAosPedidos() {
  const { api, abrirBloco } = useArranjo();
  const irALinha = useIrALinha();
  const { itens, adiados, todosItens, runs, terminais, orgs, escolherOrganizacao } = useDux();
  return (chave?: string) => {
    const fora = [...itens, ...adiados].some((i) => i.chave === chave) ? undefined : todosItens.find((i) => i.chave === chave);
    if (fora?.terminal) return abrirBloco("terminal", alvoDe(fora.terminal));
    // A falha fica em `naoTrocou`.
    if (fora) escolherOrganizacao(orgDoItem(fora, runs ?? [], terminais ?? [], orgs), true).catch(() => {});
    const separado = !chave || !!api?.getPanel("esperando");
    abrirBloco(separado ? "esperando" : "times");
    if (!chave) return;
    const linha = [...document.querySelectorAll<HTMLElement>("[data-pedidos]")].find((li) => li.dataset.pedidos!.split("\n").includes(chave));
    if (!separado && linha) irALinha(linha.dataset.chave!);
    // Com os dois blocos à vista, o mesmo pedido está nos dois.
    const bloco = api?.getPanel(separado ? "esperando" : "times")?.view.content.element;
    const item = [...bloco?.querySelectorAll<HTMLElement>(".pedido[data-chave]") ?? []].find((li) => li.dataset.chave === chave);
    // O que ficou para depois está atrás do "Mostrar".
    if (item) item.focus();
    else if (separado) document.getElementById("adiados")?.scrollIntoView();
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
    itens.find((li) => li.dataset.chave === alvo)?.focus();
    // Onde só cabe um dos dois, o vizinho pode ser o detalhe, escondido.
    if (document.activeElement === document.body) raiz.current.focus();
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
 *
 * Uma linha que leva a outro lugar (`data-linha`) só não pode ter acabado de sair do dela por um dado novo: rolar a lista
 * não conta, porque quem a moveu foi a pessoa. O segundo clique de um duplo não faz nada: o primeiro já mudou a lista.
 */
export function useCliqueCerto(raiz: RefObject<HTMLElement | null>) {
  const medir = useRef((_rolou?: boolean) => {});
  const parado = useRef(new WeakMap<Element, { como: string; desde: number }>());
  const [recusa, setRecusa] = useState<{ embaixo: boolean }>();
  useEffect(() => {
    const bloco = raiz.current!;
    const tamanhos = new ResizeObserver(() => medir.current());
    const conferir = (b: Element, como: string, rolou?: boolean) => {
      const antes = parado.current.get(b);
      if (antes?.como === como) return;
      if (antes && rolou) return void (antes.como = como);
      const novo = { como, desde: Infinity };
      parado.current.set(b, novo);
      // O segundo quadro prova que o primeiro foi pintado. Outra mudança troca o `novo`, e este não vale mais nada.
      // `performance.now`: a origem de `timeStamp`, e o relógio do Windows pode ser acertado para trás.
      requestAnimationFrame(() => requestAnimationFrame(() => { novo.desde = performance.now(); }));
    };
    medir.current = (rolou) => {
      const tela = [bloco.clientWidth, bloco.clientHeight, window.screenX, window.screenY];
      bloco.querySelectorAll<HTMLElement>("[data-escreve]").forEach((b, i) => {
        const cartao = b.closest<HTMLElement>("[data-pedido]") ?? b;
        const { left, top, width, height } = b.getBoundingClientRect();
        const aVista = PONTOS.map(([x, y]) => +b.contains(document.elementFromPoint(left + x * width, top + y * height)));
        conferir(b, [cartao.dataset.pedido, b.textContent, i, left, top, width, height, ...tela, ...aVista].join(" "));
        tamanhos.observe(b);
        tamanhos.observe(cartao);
      });
      // Podem ser centenas no menu: só o lugar.
      bloco.querySelectorAll("[data-linha]").forEach((b) => {
        const { left, top } = b.getBoundingClientRect();
        conferir(b, [left, top, ...tela].join(" "), rolou);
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
      if (type !== "scroll" || (target as Node).contains(bloco) || bloco.contains(target as Node)) medir.current(type === "scroll");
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
    // O segundo de um clique duplo também levaria o foco.
    const apertou = (e: globalThis.MouseEvent) => { if (e.detail > 1 && (e.target as Element).closest("[data-linha]")) e.preventDefault(); };
    bloco.addEventListener("mousedown", apertou);
    return () => {
      vigia.disconnect();
      tamanhos.disconnect();
      for (const aviso of AVISOS) window.removeEventListener(aviso, avisado, true);
      bloco.removeEventListener("pointerenter", avisado);
      bloco.removeEventListener("pointerover", entrou);
      bloco.removeEventListener("mousedown", apertou);
    };
  }, [raiz]);
  useEffect(() => {
    if (!recusa) return;
    const relogio = setTimeout(() => setRecusa(undefined), 5000);
    return () => clearTimeout(relogio);
  }, [recusa]);
  function aoClicar(e: MouseEvent) {
    const botao = (e.target as Element).closest("[data-escreve], [data-linha]");
    // Num que já respondeu, "clique de novo" seria um convite a responder duas vezes.
    if (!botao || botao.ariaDisabled === "true") return;
    medir.current();
    const feito = e.nativeEvent.timeStamp;
    const parou = feito - parado.current.get(botao)!.desde >= A_CAMINHO && performance.now() - feito <= TRAVADA;
    if (!e.detail || (e.detail === 1 && parou)) return setRecusa(undefined);
    e.stopPropagation();
    // O de enviar ainda enviaria o formulário.
    e.preventDefault();
    if (e.detail > 1 && botao.hasAttribute("data-linha")) return;
    // Do lado oposto ao do clique, para não cobrir o botão que a pessoa vai clicar de novo.
    const { top, height } = raiz.current!.getBoundingClientRect();
    setRecusa({ embaixo: e.clientY < top + height / 2 });
  }
  return { aoClicar, recusa };
}

/** Por cima, e não no meio da lista: nenhum botão sai do lugar. */
export const Recusa = ({ recusa }: { recusa?: { embaixo: boolean } }) =>
  <p role="status" className="recusa" data-embaixo={recusa?.embaixo}>{recusa && "Espere um instante e clique de novo."}</p>;

/** `emTimes`: a lista já diz que está lendo e que ninguém espera. */
function situacao({ itens, adiados, conexao, terminais, runs, limites, erroTarefas, erro, semLer, orgs }: Dux, emTimes?: boolean): string {
  if (itens.length) return `${itens.length} esperando você.`;
  if (erro || conexao?.ok === false || erroTarefas || limites?.erro) return "";
  // Sem as tarefas, os papéis de um modelo cadastrado ainda não são reconhecidos.
  if (!conexao || !terminais || !runs || !limites?.pendentes) return emTimes ? "" : "Lendo…";
  if (semLer) return `Não deu para ler a tela de ${semLer} ${semLer === 1 ? "agente" : "agentes"}. Pode haver pergunta sem aparecer aqui.`;
  if (adiados.length || emTimes) return "";
  return orgs.na_tela !== null && orgs.lista.length > 1 ? "Ninguém esperando você nesta organização." : "Ninguém esperando você.";
}

/** O que se diz dos pedidos além de cada um deles, no bloco Esperando você e em Times. */
export function SobreOsPedidos({ emTimes }: { emTimes?: boolean }) {
  const dux = useDux();
  return (
    <>
      {dux.limites?.erro && <Aviso titulo="Não deu para ler os limites" erro={dux.limites.erro} tentar={lerDeNovo.limites} />}
      {dux.naoAdiou && <Aviso titulo="Não deu para salvar o “Responder depois”. A lista pode voltar como estava quando o Dux abrir de novo." erro={dux.naoAdiou} />}
      {dux.naoTrocou && <Aviso titulo="Não deu para trocar de organização." erro={dux.naoTrocou} />}
      {/* Com itens, só para leitores de tela: quem vê tem a contagem no menu. */}
      <p aria-live="polite" className={dux.itens.length ? "so-leitor no-fluxo" : "menor"}>{situacao(dux, emTimes)}</p>
      <RepetirEscolha />
    </>
  );
}

export function EsperandoVoce({ api }: Pick<IDockviewPanelProps, "api">) {
  const dux = useDux();
  const [mostrando, setMostrando] = useState(false);
  const mostrados = mostrando ? dux.adiados : [];

  const quando = (item: ItemEspera) => desde(item, dux);
  const grupos = GRUPOS.map(([tipo, nome]) => ({
    tipo,
    nome,
    // Quem espera há mais tempo primeiro; um novo entra no fim e não empurra o que a pessoa ia clicar.
    itens: dux.itens.filter((i) => i.tipo === tipo).sort((a, b) => (quando(a) ?? dux.agora) - (quando(b) ?? dux.agora)),
  })).filter(({ itens }) => itens.length);
  const total = dux.itens.length;

  useEffect(() => {
    api.setTitle(total ? `${total} esperando você` : BLOCOS.esperando);
  }, [api, total]);
  const foco = useFocoQueFica([...grupos.flatMap(({ itens }) => itens), ...mostrados].map((i) => i.chave));
  const { aoClicar, recusa } = useCliqueCerto(foco.ref);

  const lista = (itens: ItemEspera[]) => <ul>{itens.map((i) => <Pedido key={i.chave} item={i} />)}</ul>;

  return (
    <>
      <div className="bloco coluna" {...foco} onClickCapture={aoClicar}>
        {dux.erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={dux.erro} />}
        {dux.conexao?.ok === false && (
          <>
            <Aviso titulo={SEM_CONEXAO} erro={dux.conexao.erro} tentar={lerDeNovo.conexao} />
            <p>{PERGUNTAS_VOLTAM}</p>
          </>
        )}
        {dux.erroTarefas && <Aviso titulo="Não deu para ler as tarefas" erro={dux.erroTarefas} tentar={lerDeNovo.tarefas} />}
        <SobreOsPedidos />
        {grupos.map(({ tipo, nome, itens }) => (
          <section key={tipo} className="grupo" aria-labelledby={`grupo-${tipo}`}>
            <h2 id={`grupo-${tipo}`}>{nome} ({itens.length})</h2>
            {lista(itens)}
          </section>
        ))}
        {dux.adiados.length > 0 && (
          <section aria-labelledby="adiados">
            <div className="cabecalho">
              <h2 id="adiados">{dux.adiados.length} para depois</h2>
              <Botao nome={mostrando ? "Esconder" : "Mostrar"} de="o que ficou para depois" quieto aoClicar={() => setMostrando(!mostrando)} />
            </div>
            {mostrando && lista(mostrados)}
          </section>
        )}
      </div>
      <Recusa recusa={recusa} />
    </>
  );
}
