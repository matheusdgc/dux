/** Abrir um líder: o botão, também usado em Times e no menu, e a caixa que escolhe a frente e o projeto. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { chaveDoAlvo, naoAbriu, quem, useAbrirLider } from "../estado/useAbrirLider";
import { useDux } from "../estado/useDux";
import { orgDaPasta, pastaNaTela } from "../regras/organizacoes";
import { frontOfTeam, leaderTarget, norm, slug, type AlvoLider } from "../regras/painel";
import { nomeNaCaixa, projetosDaCaixa } from "../regras/projetos";
import type { Terminal } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, LetraDoProjeto, TrazerLider } from "./comum";
import { anotar, useEscrita } from "./EscreverPedido";
import { Recusa, useCliqueCerto, useFocoQueFica } from "./EsperandoVoce";
import { Icone, type NomeDoIcone } from "./Icone";
import { NomeDaOrganizacao } from "./Organizacao";
import { alvoDe } from "./registro";
import "./novo-lider.css";

const ESPERE = "Espere o outro líder abrir.";

/** "Abrir CTO", "Abrir CMO em marketing/". `de`: o projeto. `motivoEm`: o `id` de onde a tela já diz por que ele está preso. Com um `Andamento` ao lado. */
export function AbrirLider({ alvo, de, tarefa = "", motivoEm, quieto, aoAbrir }: {
  alvo: AlvoLider<Terminal>;
  de: string;
  tarefa?: string;
  motivoEm?: string;
  quieto?: boolean;
  /** Um líder novo abriu, e levou a tarefa. */
  aoAbrir?(): void;
}) {
  const { abrindo, motivo, abrir } = useAbrirLider();
  const id = useId(), porque = motivo ?? (abrindo && abrindo.chave !== chaveDoAlvo(alvo) && ESPERE);
  return (
    <>
      <Botao
        nome={alvo.wait ? "Abrir líder" : alvo.label!.replace("criar", "Abrir")}
        de={de}
        escreve
        quieto={quieto}
        preso={!!(alvo.wait || motivo || abrindo)}
        porque={alvo.wait || porque ? motivoEm ?? id : undefined}
        aoClicar={() => void abrir(alvo, de, tarefa).then((abriu) => { if (abriu) aoAbrir?.(); })}
      />
      {!motivoEm && porque && (motivo ? <p id={id} className="menor nao-voltou">{motivo}</p> : <span id={id} className="so-leitor">{porque}</span>)}
    </>
  );
}

/** "Abrindo o CTO de horta…", e por que ele não abriu. `projeto`, por `norm`: também o de outra frente dele. */
export function Andamento({ alvo, projeto }: { alvo: AlvoLider<Terminal>; projeto?: string }) {
  const { abrindo, resultado } = useAbrirLider();
  const chave = chaveDoAlvo(alvo), daqui = (x: typeof abrindo) => (projeto ? x?.projeto === projeto : x?.chave === chave);
  return (
    <>
      <p role="status" className="menor nao-voltou">{daqui(abrindo) && `Abrindo o ${abrindo!.lider}…`}</p>
      {resultado?.motivo && daqui(resultado) && <p role="alert" className="menor nao-voltou">{resultado.chave === chave ? resultado.motivo : naoAbriu(resultado)}</p>}
    </>
  );
}

/** O que o último pedido deu, no rodapé, quando nada mais na tela diz. `aoFechar`: o foco precisa de outro lugar. */
export function RecadoDoLider({ aoFechar }: { aoFechar(): void }) {
  const { resultado, dispensar } = useAbrirLider();
  const { abrirBloco } = useArranjo();
  if (!resultado?.recado) return null;
  const { recado, terminal, lider } = resultado;
  return (
    <p>
      {recado}{" "}
      {terminal && <Botao nome="Abrir terminal" de={lider} aoClicar={() => { abrirBloco("terminal", terminal); dispensar(); }} />}{" "}
      <Botao nome="Fechar aviso" de={lider} aoClicar={() => { dispensar(); aoFechar(); }} />
    </p>
  );
}

const FRENTES: { tipo: string; nome: string; faz: string; icone: NomeDoIcone }[] = [
  { tipo: "cto", nome: "CTO", faz: "Desenvolve o sistema: planeja, chama os papéis e revisa.", icone: "codigo" },
  { tipo: "cmo", nome: "CMO", faz: "Cuida do marketing: estratégia, textos e campanhas.", icone: "megafone" },
  { tipo: "lider", nome: "Outra", faz: "Um líder para outra área, com o nome que você der.", icone: "mais" },
];

/** A primeira tarefa, guardada como o que se escreve nos outros campos: ver `anotar`. */
const TAREFA = "novo-lider";
/** O nome da frente, do mesmo jeito. */
const FRENTE = "nova-frente";
const OUTRA = "outra-pasta";

export function NovoLider({ aoFechar }: { aoFechar(): void }) {
  const { terminais, tirados, ctx, pastas, orgs, motor, memoriaRespondida, responderMemoria } = useDux();
  const { abrirBloco, abrirConfiguracoes } = useArranjo();
  const { equipes, lendo, naoLeu, reler, abrindo, motivo } = useAbrirLider();
  const id = useId();
  const caixa = useRef<HTMLDialogElement>(null);
  const [tipo, setTipo] = useState("cto");
  const { texto: escrita } = useEscrita(FRENTE);
  // Sem letra nem número não há pasta para ela: é como não ter nome.
  const frente = slug(escrita) && escrita;
  const { texto } = useEscrita(TAREFA);
  /** O `norm` da pasta de "Outra pasta", e a organização pedida para ela, se fosse nova. */
  const [{ escolhida, pedida }, setEscolhida] = useState<{ escolhida?: string; pedida?: string | null }>({});
  /** Em Todas, a resposta da pessoa. */
  const [dela, setDela] = useState<string>();
  const [escolhendo, setEscolhendo] = useState(false);
  const [naoEscolheu, setNaoEscolheu] = useState<string>();

  useLayoutEffect(() => {
    const aberta = caixa.current!;
    aberta.showModal();
    aberta.querySelector<HTMLElement>(":checked")!.focus();
    return () => aberta.close();
  }, []);
  useEffect(reler, [reler]);

  const [semMemoria, setSemMemoria] = useState(false), [pronta, setPronta] = useState(false);
  const recomenda = pronta && !memoriaRespondida, recomendacao = useRef<HTMLDivElement>(null), viu = useRef(false);
  useEffect(() => {
    if (memoriaRespondida) return;
    invoke<boolean>("tem_memoria").then((tem) => setSemMemoria(tem === false), () => {});
  }, [memoriaRespondida]);
  // A caixa fica no meio da janela: sem prender o alto, a linha que chega moveria todos os botões. Já com os projetos, que também a fazem crescer, e até a janela mudar de tamanho.
  useLayoutEffect(() => {
    if (!semMemoria || lendo) return;
    const { style } = caixa.current!, soltar = () => { style.removeProperty("--alto"); };
    style.setProperty("--alto", `${caixa.current!.getBoundingClientRect().top}px`);
    setPronta(true);
    window.addEventListener("resize", soltar);
    return () => window.removeEventListener("resize", soltar);
  }, [semMemoria, lendo]);
  // Com muitos projetos, ela nasce abaixo do que se vê: quem não rolou até ela não a respondeu. Nem quem só a teve na tela enquanto um líder abria.
  useEffect(() => {
    if (!recomenda || abrindo) return;
    const vigia = new IntersectionObserver((vistos) => { if (vistos.some((v) => v.isIntersecting)) viu.current = true; }, { threshold: 0.5 });
    vigia.observe(recomendacao.current!);
    return () => vigia.disconnect();
  }, [recomenda, abrindo]);

  const varias = orgs.lista.length > 1, organizacao = varias ? orgs.na_tela ?? dela ?? null : null;
  const semOrg = varias && !organizacao;
  const daLista = equipes.filter((e) => !(norm(e.pasta) in tirados) && (pastaNaTela(e.pasta, orgs) || norm(e.pasta) === escolhida)), principais = projetosDaCaixa(daLista);
  const linhas = daLista.filter((e) => principais.includes(e) || norm(e.pasta) === escolhida).map(({ pasta, existe, time, erro: naoLeuDela }) => {
    const alvo = leaderTarget(terminais ?? [], pasta, frontOfTeam(time), tipo, frente);
    // A subpasta de uma frente que o Dux ainda não conhece passa por "sem time": o próprio líder descobre ao abrir.
    const { time: montado, erro: naoLeuDali } = equipes.find((e) => norm(e.pasta) === norm(alvo.folder)) ?? {}, dela = frontOfTeam(montado);
    const erro = !alvo.open && existe ? naoLeuDela ?? naoLeuDali : undefined;
    const deOutra = dela && (dela.kind !== alvo.kind || (dela.front ?? "").toLowerCase() !== alvo.front!.toLowerCase());
    const quemE = tipo === "lider" ? quem(tipo, alvo.open?.labels["herdr.frente"] || frente.trim() || frontOfTeam(time)?.front || "") : quem(tipo, "");
    // O líder pode abrir numa subpasta que é de outra.
    const esperada = (norm(pasta) === escolhida && pedida) || orgs.na_tela, outraOrg = esperada && [pasta, alvo.folder ?? pasta].map((p) => orgDaPasta(p, orgs)).find((o) => o !== esperada);
    const deOutraOrg = outraOrg && `projeto de ${orgs.lista.find((o) => o.id === outraOrg)!.nome}`;
    const situacao = alvo.open ? `${quemE} ${ctx.semAgente?.get(alvo.open.address) ?? "aberto"}`
      : !existe ? "não achei a pasta: escolha em Outra pasta"
      : erro ? "não consegui ler o time"
      : alvo.wait ? ""
      : deOutra ? `${alvo.folder!.split("/").pop()}/ já é do ${quem(dela.kind, dela.front ?? "")}`
      : montado ? "time montado" : "sem time: ele entrevista você";
    const diz = [deOutraOrg, situacao].filter(Boolean).join(", ");
    return { chave: norm(pasta), pasta, nome: nomeNaCaixa(pasta, equipes, pastas), alvo, diz, erro, abre: existe && !erro && !alvo.open };
  });
  const outro = abrindo && linhas.some(({ alvo, abre }) => abre && chaveDoAlvo(alvo) !== abrindo.chave) && ESPERE;
  const semNome = linhas.some(({ alvo, abre }) => abre && alvo.wait) && "Escreva o nome da frente.";
  const foco = useFocoQueFica([...linhas.map((l) => l.chave), OUTRA]);
  const { aoClicar, recusa } = useCliqueCerto(foco.ref);

  const escolher = useRef<HTMLLIElement>(null), porFocar = useRef(false);
  // A pasta escolhida chega com a próxima leitura. Só de quem ficou onde estava.
  useLayoutEffect(() => {
    const linha = porFocar.current && [...foco.ref.current!.querySelectorAll<HTMLElement>("[data-chave]")].find((li) => li.dataset.chave === escolhida);
    if (!linha) return;
    porFocar.current = false;
    if (escolher.current!.contains(document.activeElement)) linha.querySelector("button")?.focus();
  });
  async function escolherPasta() {
    setEscolhendo(true);
    setNaoEscolheu(undefined);
    try {
      const pasta = await invoke<string | null>("escolher_pasta", { organizacao });
      if (pasta) {
        porFocar.current = true;
        setEscolhida({ escolhida: norm(pasta), pedida: organizacao });
        reler();
      }
    } catch (e) {
      setNaoEscolheu(String(e));
    }
    setEscolhendo(false);
  }

  return (
    // Um `close` atrasado de outra vez em que ela esteve aberta não conta.
    <dialog ref={caixa} className="novo-lider" aria-labelledby={`${id}-titulo`} onClose={(e) => e.currentTarget.open || aoFechar()}>
      <div className="cabecalho">
        <h2 id={`${id}-titulo`} tabIndex={-1}>Novo líder</h2>
        <Botao nome="Fechar" de="Novo líder" quieto aoClicar={() => caixa.current!.close()} />
      </div>
      <div className="bloco" {...foco} onClickCapture={aoClicar}>
        <fieldset className="ajuste">
          <legend>Frente</legend>
          <div className="opcoes">
            {FRENTES.map((f) => (
              <label key={f.tipo}>
                <input type="radio" name={id} checked={tipo === f.tipo} onChange={() => setTipo(f.tipo)} />
                <Icone nome={f.icone} />
                <span><b>{f.nome}</b> <span className="menor">{f.faz}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        {tipo === "lider" && (
          <label className="escrito">
            <span className="menor">Nome da frente</span>
            <input type="text" spellCheck={false} maxLength={60} value={escrita} readOnly={!!abrindo} onChange={(e) => anotar(FRENTE, { texto: e.target.value })} />
          </label>
        )}
        <label className="escrito">
          <span className="menor">Primeira tarefa (opcional)</span>
          <textarea rows={2} value={texto} readOnly={!!abrindo} onChange={(e) => anotar(TAREFA, { texto: e.target.value })} />
        </label>
        {/* Na linha do título, para o motivo aparecer e sumir sem mexer nos botões. */}
        <div className="cabecalho">
          <h3 id={`${id}-projetos`} className="menor">Projeto</h3>
          <p id={`${id}-motivo`} className="menor">{motivo ?? (outro || semNome)}</p>
        </div>
        {motor?.ligado && <p className="menor">Abre no motor do Dux, em teste.</p>}
        {lendo && (naoLeu ? <Aviso titulo="Não deu para ler os projetos" erro={naoLeu} tentar={reler} /> : <p className="menor">Lendo os projetos…</p>)}
        <ul aria-labelledby={`${id}-projetos`}>
          {linhas.map(({ chave, pasta, nome, alvo, diz, erro, abre }) => (
            <li key={chave} data-chave={chave} title={pasta} tabIndex={-1}>
              <LetraDoProjeto pasta={pasta} nome={nome} />
              <span className="projeto">{nome}</span>
              <span className="menor" title={erro ?? undefined}>{diz}</span>
              {alvo.open ? (
                <>
                  <TrazerLider lider={alvo.open} de={nome} />
                  <Botao nome="Abrir terminal" de={nome} quieto aoClicar={() => { caixa.current!.close(); abrirBloco("terminal", alvoDe(alvo.open!)); }} />
                </>
              ) : abre && <AbrirLider alvo={alvo} de={nome} tarefa={texto} motivoEm={`${id}-motivo`} aoAbrir={() => { anotar(TAREFA, { texto: "" }); if (tipo === "lider") anotar(FRENTE, { texto: "" }); if (viu.current) responderMemoria(); }} />}
              <Andamento alvo={alvo} projeto={chave} />
            </li>
          ))}
          <li ref={escolher} data-chave={OUTRA} tabIndex={-1}>
            <span className="projeto">Outra pasta</span>
            {varias && orgs.na_tela === null && (
              <fieldset className="ajuste">
                <legend>De qual organização é, se for nova?</legend>
                <div className="opcoes">
                  {orgs.lista.map((o) => (
                    <label key={o.id}><input type="radio" name={`${id}-org`} checked={dela === o.id} onChange={() => setDela(o.id)} /><NomeDaOrganizacao org={o} /></label>
                  ))}
                </div>
              </fieldset>
            )}
            {semOrg && <p id={`${id}-sem-org`} className="menor">Escolha a organização.</p>}
            <Botao nome="Escolher" de="Outra pasta" preso={escolhendo || semOrg} porque={semOrg ? `${id}-sem-org` : undefined} aoClicar={() => void escolherPasta()} />
            {naoEscolheu && <p role="alert" className="menor nao-voltou">{naoEscolheu}</p>}
          </li>
        </ul>
        {recomenda && (
          <div className="recomendacao" ref={recomendacao}>
            <p id={`${id}-memoria`} className="menor">Seus agentes podem lembrar do que já fizeram, com o ai-memory. É opcional.</p>
            <div className="botoes">
              <Botao nome="Conhecer" de="ai-memory" quieto porque={`${id}-memoria`} aoClicar={() => { responderMemoria(); caixa.current!.close(); abrirConfiguracoes("memoria"); }} />
              <Botao nome="Agora não" de="ai-memory" quieto aoClicar={() => { caixa.current!.querySelector("h2")!.focus(); responderMemoria(); }} />
            </div>
          </div>
        )}
      </div>
      <Recusa recusa={recusa} />
    </dialog>
  );
}
