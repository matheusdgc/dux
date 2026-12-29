import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import logoClaro from "../../marca/SVG/Dux-Horizontal-Claro.svg";
import logoEscuro from "../../marca/SVG/Dux-Horizontal-Escuro.svg";
import simbolo from "../../marca/SVG/Dux-Simbolo-Claro.svg";
import { useAparencia } from "../estado/aparencia";
import { useCartoesDePedido, useDux, useTimes } from "../estado/useDux";
import type { GrupoDoMenu } from "../regras/aparencia";
import { linhasDeUso } from "../regras/limites";
import { listaDeTimes, nomeDaLinha } from "../regras/lista";
import { achaTime, arvore, tipoDoLider } from "../regras/menu";
import { timeEspera } from "../regras/times";
import { useArranjo, useNoArranjo } from "./Arranjo";
import { Amparo, Aviso, Botao, Estado, LetraDoProjeto } from "./comum";
import { useFocoQueFica, useIrAosPedidos } from "./EsperandoVoce";
import { Icone } from "./Icone";
import { alvoDe, BLOCOS, UNICOS } from "./registro";
import { useIrALinha, useIrAoTime } from "./Times";

/** Times usa as mesmas chaves nas linhas dele. */
const noMenu = (chave: string) => `menu:${chave}`;

/** O número à vista e, para leitores de tela, com o que ele conta. */
function Contagem({ n, um, varios, espera }: { n: number; um: string; varios: string; espera?: boolean }) {
  if (!n) return null;
  return (
    <>
      <span className="conta" data-espera={espera} aria-hidden="true">{n}</span>
      <span className="so-leitor">, {n} {n === 1 ? um : varios}</span>
    </>
  );
}

/** Um bloco no menu, marcado enquanto está à vista. */
function Item({ bloco, aoClicar, children }: { bloco: (typeof UNICOS)[number]; aoClicar?(): void; children?: ReactNode }) {
  const { api, abrirBloco } = useArranjo();
  const aVista = useNoArranjo(api, (api) => !!api.getPanel(bloco)?.api.isVisible);
  return (
    <button type="button" data-item aria-current={aVista || undefined} title={BLOCOS[bloco]} onClick={aoClicar ?? (() => abrirBloco(bloco))}>
      <Icone nome={bloco} />
      <span className="texto">{BLOCOS[bloco]}</span>
      {children}
    </button>
  );
}

/** Um grupo que abre e fecha pelo título, e fica assim guardado. Na faixa não há título, e tudo aparece. */
function Grupo({ id, nome, faixa, conta, botao, children }: { id: GrupoDoMenu; nome: string; faixa: boolean; /** Quem espera a pessoa lá dentro. */ conta?: ReactNode; botao?: ReactNode; children: ReactNode }) {
  const { atual: { menuFechados }, mudar } = useAparencia();
  const aberto = faixa || !menuFechados.includes(id);
  return (
    <section>
      <div className="titulo">
        <h2 className={faixa ? "so-leitor" : undefined}>
          {faixa ? <span id={`menu-${id}`}>{nome}</span> : (
            <button type="button" aria-expanded={aberto} onClick={() => mudar({ menuFechados: aberto ? [...menuFechados, id] : menuFechados.filter((g) => g !== id) })}>
              <Icone nome="seta" />
              {/* "grupo": há um item com o nome de cada um. */}
              <span id={`menu-${id}`}>{nome}</span><span className="so-leitor">, grupo</span>
              {!aberto && conta}
            </button>
          )}
        </h2>
        {!faixa && botao}
      </div>
      {aberto && children}
    </section>
  );
}

/** Um item da árvore e, se há o que abrir, a seta dele: outro botão, porque o item leva a outra tela. */
function Ramo({ chave, seta, aberto, aoAbrir, item, children }: { chave: string; /** O que ela abre; falta se não há nada. */ seta?: string; aberto: boolean; aoAbrir(): void; item: ReactNode; children: ReactNode }) {
  return (
    // O foco de um item que sumiu vem para o vizinho.
    <li data-chave={chave} tabIndex={-1}>
      <div className="ramo">
        {seta && <button type="button" data-seta aria-label={seta} aria-expanded={aberto} onClick={aoAbrir}><Icone nome="seta" /></button>}
        {item}
      </div>
      {seta && aberto && <ul aria-label={seta}>{children}</ul>}
    </li>
  );
}

function Itens({ faixa }: { faixa: boolean }) {
  const { itens, adiados, terminais, ctx, limites, erro, agora, escolhida } = useDux();
  const { atual: { menuFoco, menuFechados }, mudar } = useAparencia();
  const { abrirBloco } = useArranjo();
  const irAosPedidos = useIrAosPedidos(), irALinha = useIrALinha(), irAoTime = useIrAoTime();
  const times = useTimes();
  const cartoes = useCartoesDePedido();
  // Também os concluídos: uma resposta tardia não reabre o pedido, e só aqui a pessoa ficaria sabendo.
  const respondidos = cartoes ? [...cartoes.abertos, ...cartoes.concluidos].filter((c) => c.novo).length : 0;

  const [escrita, setEscrita] = useState("");
  // Na faixa o campo não está à vista: a busca deixada nele esconderia times sem dizer por quê.
  const busca = faixa ? "" : escrita.trim();
  /** Os times e as tarefas que a pessoa abriu ou fechou. Vale enquanto o Dux está aberto. */
  const [ramos, setRamos] = useState<Record<string, boolean>>({});
  const ramo = (chave: string, deInicio = false) => {
    const aberto = ramos[chave] ?? deInicio;
    return { aberto, aoAbrir: () => setRamos({ ...ramos, [chave]: !aberto }) };
  };
  const all = terminais ?? [];
  const nos = arvore(listaDeTimes(times ?? [], itens, adiados, all).grupos, all, ctx, { busca, foco: menuFoco });
  const novos = (times ?? []).flatMap((t) => t.cartoes).flatMap((c) => c.retornos).filter((r) => r.novo).length;
  const esperam = (times ?? []).filter((t) => timeEspera(t, ctx.esperando)).length;
  const foco = useFocoQueFica(nos.flatMap(({ time, tarefas }) => [time.chave, ...tarefas.map(({ linha }) => linha.chave)].map(noMenu)));
  const completo = useRef<HTMLButtonElement>(null);

  function buscar(texto: string) {
    setEscrita(texto);
    // O que a busca acha tem de estar à vista.
    if (texto.trim() && menuFechados.includes("times")) mudar({ menuFechados: menuFechados.filter((g) => g !== "times") });
  }

  return (
    <div className="itens" {...foco}>
      {!faixa && (
        <>
          <label className="busca">
            <Icone nome="lupa" />
            <span className="so-leitor">Buscar time ou tarefa</span>
            <input type="search" placeholder="Buscar time ou tarefa" spellCheck={false} value={escrita} onChange={(e) => buscar(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") buscar(""); }} />
          </label>
          <div className="modo" role="group" aria-label="O que o menu mostra">
            <button type="button" aria-pressed={menuFoco} onClick={() => mudar({ menuFoco: true })}>Foco</button>
            <button type="button" aria-pressed={!menuFoco} ref={completo} onClick={() => mudar({ menuFoco: false })}>Completo</button>
          </div>
        </>
      )}
      <div className="rolagem">
        <Grupo id="telas" nome="Telas" faixa={faixa} conta={<Contagem n={itens.length} um="pedido esperando você" varios="pedidos esperando você" espera />}>
          <ul aria-labelledby="menu-telas">
            <li><Item bloco="central"><Contagem n={respondidos} um="pedido com resposta nova" varios="pedidos com resposta nova" /></Item></li>
            <li><Item bloco="esperando" aoClicar={() => irAosPedidos()}><Contagem n={itens.length} um="pedido" varios="pedidos" espera /></Item></li>
            <li><Item bloco="times"><Contagem n={novos} um="retorno novo" varios="retornos novos" /></Item></li>
            <li><Item bloco="mapa" /></li>
          </ul>
        </Grupo>
        <Grupo id="times" nome="Times" faixa={faixa} conta={<Contagem n={esperam} um="time esperando você" varios="times esperando você" espera />}>
          <ul aria-labelledby="menu-times" className="arvore">
            {nos.map(({ time, estado, novos, tarefas }) => {
              const tipo = tipoDoLider(time), porTarefa = !!busca && !achaTime(time, busca);
              return (
                <Ramo
                  key={time.chave}
                  chave={noMenu(time.chave)}
                  seta={!faixa && tarefas.length ? `Tarefas: ${time.nome}` : undefined}
                  // Achado por uma tarefa, abre nela; fechar vale só para esta busca.
                  {...ramo(porTarefa ? `${busca}|${time.chave}` : time.chave, porTarefa)}
                  item={(
                    <button type="button" data-item title={`${time.nome}, ${estado}`} onClick={() => irAoTime(time.chave)}>
                      <LetraDoProjeto pasta={time.pasta} nome={time.projeto} />
                      <span className="texto"><span>{time.projeto}</span>{tipo && <><span className="so-leitor">,</span> <small>{tipo}</small></>}</span>
                      <span className="so-leitor">,</span> <Estado texto={estado} />
                      <Contagem n={novos} um="retorno novo" varios="retornos novos" />
                    </button>
                  )}
                >
                  {tarefas.map(({ linha, papeis }) => {
                    const nome = nomeDaLinha(linha), irATarefa = () => irALinha(linha.chave);
                    return (
                      <Ramo
                        key={linha.chave}
                        chave={noMenu(linha.chave)}
                        seta={papeis.length ? `Papéis: ${nome}` : undefined}
                        {...ramo(`${time.chave}|${linha.chave}`)}
                        item={<button type="button" data-item aria-current={linha.chave === escolhida || undefined} title={nome} onClick={irATarefa}><span className="texto">{nome}</span></button>}
                      >
                        {papeis.map(({ nome: papel, estado, terminal }, i) => (
                          <li key={i}>
                            <button type="button" data-item title={terminal ? "Abrir terminal" : "Ver em Times"} onClick={terminal ? () => abrirBloco("terminal", alvoDe(terminal)) : irATarefa}>
                              <span className="texto">{papel}</span><span className="so-leitor">,</span> <Estado texto={estado} />
                            </button>
                          </li>
                        ))}
                      </Ramo>
                    );
                  })}
                </Ramo>
              );
            })}
          </ul>
          {!faixa && (
            <>
              <p aria-live="polite">{times && busca && !nos.length ? "Nada com esse nome." : ""}</p>
              {times && !busca && !nos.length && (menuFoco
                // O botão some com o clique, e o foco vai para o que ele fez.
                ? <p>Ninguém trabalhando agora. <Botao nome="Ver todos" de="times" aoClicar={() => { completo.current!.focus(); mudar({ menuFoco: false }); }} /></p>
                : <p>Nenhum time ainda.</p>)}
            </>
          )}
        </Grupo>
        <Grupo id="limites" nome="Limites" faixa={faixa} botao={<Botao nome="Abrir o bloco" de="Limites" quieto icone="limites" aoClicar={() => abrirBloco("limites")} />}>
          {faixa ? <Item bloco="limites" /> : (
            <>
              {(erro || limites?.erro) && <p>Não deu para ler agora.</p>}
              <ul aria-labelledby="menu-limites" className="uso">
                {linhasDeUso(limites?.uso, agora / 1000).map(({ nome, curto, usos, estado }, i) => (
                  <li key={i} title={[...usos, estado].filter(Boolean).join(", ")}>
                    <span>{nome}</span> <span className="menor">{curto}</span>
                    {estado && <span className="so-leitor">, {estado}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Grupo>
      </div>
    </div>
  );
}

const ESTREITA = "(width < 900px)";
function seguirLargura(mudou: () => void) {
  const janela = matchMedia(ESTREITA);
  janela.addEventListener("change", mudou);
  return () => janela.removeEventListener("change", mudou);
}

/** O menu ao lado dos blocos. Recolhido ou numa janela estreita, uma faixa de ícones: o CSS esconde os textos, e os nomes ficam. `children`: o menu Blocos. */
export function Lateral({ children }: { children: ReactNode }) {
  const { atual: { menuRecolhido }, mudar } = useAparencia();
  const estreita = useSyncExternalStore(seguirLargura, () => matchMedia(ESTREITA).matches);
  const faixa = estreita || menuRecolhido, recolher = menuRecolhido ? "Abrir o menu" : "Recolher o menu";
  // O botão some quando a janela estreita.
  const foco = useFocoQueFica([]);
  return (
    <nav className="lateral" aria-label="Menu" data-faixa={faixa || undefined}>
      <div className="alto" {...foco}>
        <h1>
          <span className="so-leitor">Dux</span>
          {/* O CSS mostra o do tema, ou o símbolo na faixa. */}
          <img className="claro" src={logoClaro} alt="" />
          <img className="escuro" src={logoEscuro} alt="" />
          <img className="simbolo" src={simbolo} alt="" />
        </h1>
        {!estreita && <button type="button" data-quieto data-so-icone aria-label={recolher} title={recolher} onClick={() => mudar({ menuRecolhido: !menuRecolhido })}><Icone nome="recolher" /></button>}
      </div>
      <Amparo falhou={(erro, tentar) => <Aviso titulo="O menu falhou." erro={erro} tentar={tentar} />}><Itens faixa={faixa} /></Amparo>
      <ul className="rodape">
        <li>{children}</li>
        <li><Item bloco="aparencia" /></li>
      </ul>
    </nav>
  );
}
