import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import logoClaro from "../../marca/SVG/Dux-Horizontal-Claro.svg";
import logoEscuro from "../../marca/SVG/Dux-Horizontal-Escuro.svg";
import simbolo from "../../marca/SVG/Dux-Simbolo-Claro.svg";
import { useAparencia } from "../estado/aparencia";
import { useAbrirLider, useTimesDaTela } from "../estado/useAbrirLider";
import { useCartoesDePedido, useDux } from "../estado/useDux";
import { comRamo, type GrupoDoMenu } from "../regras/aparencia";
import { linhasDeUso } from "../regras/limites";
import { dicaDaLinha, listaDeTimes, nomeDaLinha } from "../regras/lista";
import { achaTime, arvore, ramosDosTimes, tipoDoLider } from "../regras/menu";
import { alvoDoTime } from "../regras/projetos";
import { responde, semMotor } from "../regras/volta";
import { useArranjo, useNoArranjo } from "./Arranjo";
import { Amparo, Aviso, Botao, Contagem, LetraDoProjeto, Sinal, ultimoEstado, UmaLinha } from "./comum";
import { Recusa, useCliqueCerto, useFocoQueFica, useIrAosPedidos } from "./EsperandoVoce";
import { Icone } from "./Icone";
import { AbrirLider, Andamento } from "./NovoLider";
import { temProjeto, TrocaDeOrganizacao } from "./Organizacao";
import { alvoDe, BLOCOS, UNICOS } from "./registro";
import { LinhaDoPapel, useIrALinha, useIrAoTime } from "./Times";

/** Times usa as mesmas chaves nas linhas dele. */
const noMenu = (chave: string) => `menu:${chave}`;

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

/** Um grupo que abre e fecha pelo título. Na faixa não há título, e tudo aparece. */
function Grupo({ id, nome, faixa, aberto, aoAbrir, conta, botao, children }: { id: GrupoDoMenu; nome: string; faixa: boolean; aberto: boolean; aoAbrir(): void; /** Quem espera a pessoa lá dentro. */ conta?: ReactNode; botao?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="titulo">
        <h2 className={faixa ? "so-leitor" : undefined}>
          {faixa ? <span id={`menu-${id}`}>{nome}</span> : (
            <button type="button" aria-expanded={aberto} onClick={aoAbrir}>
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
  const dux = useDux(), { itens, adiados, runs, terminais, leuTudo, lendoAgentes, conexao, herdrCaiu, ctx, limites, erro, erroTarefas, agora, escolhida, orgs } = dux;
  const { atual: { menuFoco, menuFechados, ramosFechados }, mudar } = useAparencia();
  const { abrirBloco, novoLider } = useArranjo();
  const { equipes, motivo } = useAbrirLider();
  const irAosPedidos = useIrAosPedidos(), irALinha = useIrALinha(), irAoTime = useIrAoTime();
  const { times, todos } = useTimesDaTela();
  const cartoes = useCartoesDePedido();
  // Também os concluídos: uma resposta tardia não reabre o pedido, e só aqui a pessoa ficaria sabendo.
  const respondidos = cartoes ? [...cartoes.abertos, ...cartoes.concluidos].filter((c) => c.novo).length : 0;

  const [escrita, setEscrita] = useState("");
  // Na faixa o campo não está à vista: a busca deixada nele esconderia times sem dizer por quê.
  const busca = faixa ? "" : escrita.trim();
  /** O que a pessoa abriu ou fechou durante cada busca: não é guardado. */
  const [naBusca, setNaBusca] = useState<Record<string, boolean>>({});
  /** Os ramos que existem, também fora da tela. Sem o que os dois motores têm, não se sabe. */
  const existem = () => new Set(responde("", dux) && leuTudo && todos ? [...ramosDosTimes(todos).values(), ...todos.flatMap((t) => [...t.cartoes, ...t.vistas]).map((c) => c.chave)] : []);
  /** `achado`: a busca o achou por dentro, e o que ela acha tem de estar à vista. */
  const ramo = (chave: string, achado = false) => {
    const fechado = ramosFechados.includes(chave);
    if (!busca) return { aberto: !fechado, aoAbrir: () => mudar({ ramosFechados: fechado ? ramosFechados.filter((r) => r !== chave) : comRamo(ramosFechados, chave, existem()) }) };
    const nesta = `${busca}|${chave}`, aberto = naBusca[nesta] ?? (achado || !fechado);
    return { aberto, aoAbrir: () => setNaBusca({ ...naBusca, [nesta]: !aberto }) };
  };
  const grupo = (id: GrupoDoMenu) => {
    const fechado = menuFechados.includes(id);
    return { id, faixa, aberto: faixa || !fechado, aoAbrir: () => mudar({ menuFechados: fechado ? menuFechados.filter((g) => g !== id) : [...menuFechados, id] }) };
  };
  const grupoTimes = { ...grupo("times"), ...(busca && ramo("", true)) };
  const all = terminais ?? [];
  const { grupos } = listaDeTimes(times ?? [], itens, adiados, all, runs ?? []);
  const nos = arvore(grupos, adiados, all, ctx, { busca, foco: menuFoco }).map((no) => {
    const porTarefa = !!busca && !achaTime(no.time, busca), { aberto, aoAbrir } = ramo(no.ramo, porTarefa);
    // Com as tarefas à vista, cada um diz o seu; com alguma escondida, o time responde por ela.
    return { ...no, aberto, aoAbrir, estado: aberto && !porTarefa && !faixa ? no.doLider : no.estado };
  });
  const novos = (times ?? []).flatMap((t) => t.cartoes).flatMap((c) => c.retornos).filter((r) => r.novo).length;
  // Como em Esperando você: o que ficou para depois não conta.
  const esperam = grupos.filter((g) => g.linhas.some((l) => l.pedidos.some((p) => itens.includes(p)))).length;
  // Só o que está à vista: o foco de quem sumiu não cabe numa tarefa dobrada.
  const foco = useFocoQueFica(grupoTimes.aberto ? nos.flatMap((no) => [no.ramo, ...(no.aberto && !faixa ? no.tarefas.map(({ linha }) => linha.chave) : [])].map(noMenu)) : []);
  const { aoClicar, recusa } = useCliqueCerto(foco.ref);
  const completo = useRef<HTMLButtonElement>(null);
  // Com `erro`, só abrir o Dux de novo resolve, e a tela já diz isso.
  const naoLeu = (bloco: string) => `Não deu para ler agora.${erro ? "" : ` Abra ${bloco} para tentar de novo.`}`;
  // Com uma organização só, o menu é o de sempre.
  const semProjeto = orgs.lista.length > 1 && orgs.na_tela !== null && !times?.length && !temProjeto(dux, orgs.na_tela);
  const presos = useId(), abrirNovo = <Botao nome="Novo líder" de="Times" quieto icone="mais" aoClicar={novoLider} />;

  return (
    <div className="itens" {...foco} onClickCapture={aoClicar}>
      {!faixa && (
        <>
          <label className="busca">
            <Icone nome="lupa" />
            <span className="so-leitor">Buscar time ou tarefa</span>
            <input type="search" placeholder="Buscar time ou tarefa" spellCheck={false} value={escrita} onChange={(e) => setEscrita(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setEscrita(""); }} />
          </label>
          <div className="modo" role="group" aria-label="O que o menu mostra">
            <button type="button" aria-pressed={menuFoco} onClick={() => mudar({ menuFoco: true })}>Foco</button>
            <button type="button" aria-pressed={!menuFoco} ref={completo} onClick={() => mudar({ menuFoco: false })}>Completo</button>
          </div>
        </>
      )}
      <div className="rolagem">
        <Grupo {...grupo("telas")} nome="Telas" conta={<Contagem n={itens.length} um="pedido esperando você" varios="pedidos esperando você" espera />}>
          <ul aria-labelledby="menu-telas">
            <li><Item bloco="central"><Contagem n={respondidos} um="pedido com resposta nova" varios="pedidos com resposta nova" /></Item></li>
            <li><Item bloco="esperando" aoClicar={() => irAosPedidos()}><Contagem n={itens.length} um="pedido" varios="pedidos" espera /></Item></li>
            <li><Item bloco="times"><Contagem n={novos} um="retorno novo" varios="retornos novos" /></Item></li>
            <li><Item bloco="mapa" /></li>
          </ul>
        </Grupo>
        <Grupo {...grupoTimes} nome="Times" conta={<Contagem n={esperam} um="time esperando você" varios="times esperando você" espera />} botao={abrirNovo}>
          {faixa ? abrirNovo : nos.length > 0 && (
            // Com a árvore aberta são muitos Tab até Limites.
            <button type="button" data-pular onClick={(e) => e.currentTarget.closest("section")!.nextElementSibling!.querySelector("button")!.focus()}>Pular os times</button>
          )}
          <ul aria-labelledby="menu-times" className="arvore">
            {nos.map(({ time, nome, terminal, ramo: chave, estado, modelo, novos, tarefas, aberto, aoAbrir }) => {
              const tipo = tipoDoLider(time), inteiro = time.projeto.includes(", em ");
              // O de um líder que não voltou é em Times: lá está o "Trazer de volta".
              const lider = time.lider && ctx.semAgente?.get(time.lider.address) !== "não voltou" ? time.lider : undefined;
              const alvo = !faixa && time.vaga && alvoDoTime(time.vaga, equipes);
              return (
                <Ramo
                  key={chave}
                  chave={noMenu(chave)}
                  seta={!faixa && tarefas.length ? `Tarefas: ${nome}` : undefined}
                  aberto={aberto}
                  aoAbrir={aoAbrir}
                  item={<>
                    <button type="button" data-item title={`${[nome, modelo, faixa && estado].filter(Boolean).join(", ")}: ${lider ? "abrir terminal" : "ver em Times"}`} onClick={() => (lider ? abrirBloco("terminal", alvoDe(lider)) : irAoTime(time.chave))}>
                      <LetraDoProjeto pasta={time.pasta} nome={time.projeto} />
                      <UmaLinha estado={estado} modelo={modelo} terminal={terminal} inteiro={inteiro} conta={<Contagem n={novos} um="retorno novo" varios="retornos novos" />}>
                        <span className="texto"><span>{time.projeto}</span>{tipo && <><span className="so-leitor">,</span> <small>{tipo}</small></>}</span>
                      </UmaLinha>
                    </button>
                    {alvo && <><AbrirLider alvo={alvo} de={time.projeto} quieto motivoEm={motivo && presos} /><Andamento alvo={alvo} /></>}
                  </>}
                >
                  {tarefas.map(({ linha, estado, papeis }) => {
                    const nome = nomeDaLinha(linha), irATarefa = () => irALinha(linha.chave);
                    return (
                      <Ramo
                        key={linha.chave}
                        chave={noMenu(linha.chave)}
                        seta={papeis.length ? `Papéis: ${nome}` : undefined}
                        {...ramo(linha.chave)}
                        item={<button type="button" data-item aria-current={linha.chave === escolhida || undefined} title={`${dicaDaLinha(linha)}: ver em Times`} onClick={irATarefa}><span className="texto">{nome}</span><Sinal estado={estado} /></button>}
                      >
                        {papeis.map((papel) => <LinhaDoPapel key={papel.role} papel={papel} verTarefa={irATarefa} />)}
                      </Ramo>
                    );
                  })}
                </Ramo>
              );
            })}
          </ul>
          {!faixa && (
            <>
              {(herdrCaiu || semMotor(dux)) && terminais && <p>{ultimoEstado(dux)}</p>}
              {motivo && nos.some((no) => no.time.vaga) && <p id={presos}>{motivo}</p>}
              <p aria-live="polite">{times && busca && !nos.length ? `Nada com esse nome${orgs.na_tela !== null && orgs.lista.length > 1 ? " nesta organização" : ""}.` : ""}</p>
              {/* Sem um dos dois ter dito quem tem, um convite destes abriria um segundo líder. */}
              {times && leuTudo && !busca && !nos.length && (semProjeto ? <p>Nenhum projeto aqui ainda. Abra um líder no “+” ou mova um projeto em Configurações.</p> : menuFoco
                // O botão some com o clique, e o foco vai para o que ele fez.
                ? <p>Ninguém trabalhando agora. <Botao nome="Ver todos" de="times" aoClicar={() => { completo.current!.focus(); mudar({ menuFoco: false }); }} /></p>
                : <p>Nenhum time ainda. Abra um líder no “+”.</p>)}
              {(!times || (!leuTudo && !busca && !nos.length)) && <p>{erroTarefas || erro || times || (!terminais && conexao?.ok === false && !lendoAgentes) ? naoLeu("Times") : "Lendo…"}</p>}
            </>
          )}
        </Grupo>
        <Grupo {...grupo("limites")} nome="Limites" botao={<Botao nome="Abrir o bloco" de="Limites" quieto icone="limites" aoClicar={() => abrirBloco("limites")} />}>
          {faixa ? <Item bloco="limites" /> : (
            <>
              {erro || limites?.erro ? <p>{naoLeu("Limites")}</p> : limites?.uso == null && <p>Lendo…</p>}
              <ul aria-labelledby="menu-limites" className="uso">
                {linhasDeUso(limites?.uso, agora / 1000).map(({ nome, curto, usos, estado }, i) => (
                  <li key={i} title={[...usos, estado].filter(Boolean).join(", ")}>
                    <span>{nome}</span> <span className="menor">{curto}</span>
                    {/* "sem login" já está à vista: só o motivo. */}
                    {estado && <span className="so-leitor">{estado.startsWith(curto) ? estado.slice(curto.length) : `, ${estado}`}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Grupo>
      </div>
      <Recusa recusa={recusa} />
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
      <TrocaDeOrganizacao faixa={faixa} />
      <Amparo falhou={(erro, tentar) => <Aviso titulo="O menu falhou." erro={erro} tentar={tentar} />}><Itens faixa={faixa} /></Amparo>
      <ul className="rodape">
        <li>{children}</li>
        <li><Item bloco="configuracoes" /></li>
      </ul>
    </nav>
  );
}
