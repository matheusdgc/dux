/** Os ajustes do Dux num lugar só: as seções à esquerda e, à direita, todas numa rolagem só. */
import { invoke } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useAbrirLider } from "../estado/useAbrirLider";
import { useDux, useTodosTimes } from "../estado/useDux";
import { orgDaPasta } from "../regras/organizacoes";
import { norm } from "../regras/painel";
import { nomeNaCaixa, projetosDaCaixa } from "../regras/projetos";
import { podeTirar } from "../regras/times";
import { responde, semMotor } from "../regras/volta";
import { Aparencia } from "./Aparencia";
import { Atualizacao } from "./Atualizacao";
import { aoAbrirUm, Botao, LetraDoProjeto, SEM_CONEXAO, SEM_MOTOR } from "./comum";
import "./configuracoes.css";
import { Recusa, useCliqueCerto, useFocoQueFica } from "./EsperandoVoce";
import { Memoria } from "./Memoria";
import { Motor } from "./Motor";
import { Mover, nomeDaPasta, Tirar, useMudarProjetos } from "./MudarProjetos";
import { Apagar, Mudar, NomeDaOrganizacao, Nova, soOPrimeiro, useUmaPorVez } from "./Organizacao";

const SECOES = { aparencia: "Aparência", organizacoes: "Organizações", projetos: "Projetos", motor: "Motor", memoria: "Memória dos agentes", atualizacao: "Atualização" };
export type Secao = keyof typeof SECOES;

/** `foco`: o de `useFocoQueFica`, que pode levar o foco ao título. `aoLado`: o que se diz ao lado do título, sem ser o nome da seção. */
function Parte({ secao, foco, aoLado, children }: { secao: Secao; foco?: ReturnType<typeof useFocoQueFica>; aoLado?: string; children: ReactNode }) {
  const id = useId(), titulo = <h3 id={id} data-chave={secao} tabIndex={-1}>{SECOES[secao]}</h3>;
  return (
    <section data-secao={secao} aria-labelledby={id} {...foco}>
      {aoLado ? <div className="cabecalho">{titulo} <span id={`${secao}-ao-lado`} className="menor">{aoLado}</span></div> : titulo}
      {children}
    </section>
  );
}

/** A pasta que contém uma, por `norm`; nenhuma para a raiz de um disco. */
const acima = (chave: string) => chave.replace(/\/?[^/]*$/, "");
const porNome = (a: { nome: string }, b: { nome: string }) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true });

/** Os projetos da lista, de todas as organizações; nada até ler os times, que dizem quais pastas são frentes. Uma frente vai com o projeto dela, e só tem linha se é de outra organização. */
function useProjetos() {
  const { conhecidos, orgs, pastas } = useDux(), { equipes, lendo, naoLeu } = useAbrirLider();
  const pronto = !lendo || !!naoLeu;
  return useMemo(() => {
    if (!pronto) return;
    const org = (pasta: string) => orgDaPasta(pasta, orgs), chaves = (pastas: string[]) => new Set(pastas.map(norm));
    const lidas = chaves(equipes.map((e) => e.pasta)), ficam = chaves(projetosDaCaixa(equipes).map((e) => e.pasta)), sabidas = chaves(conhecidos);
    // Uma que acabou de voltar ainda não foi lida: dentro de um projeto da lista, é frente dele.
    const frente = (chave: string) => (lidas.has(chave) ? !ficam.has(chave) : sabidas.has(acima(chave))) && org(chave) === org(acima(chave));
    const semPasta = new Set(equipes.filter((e) => !e.existe).map((e) => norm(e.pasta)));
    return conhecidos.filter((p) => !frente(norm(p))).map((pasta) => ({ pasta, nome: nomeNaCaixa(pasta, equipes, pastas), org: org(pasta), existe: !semPasta.has(norm(pasta)) })).sort(porNome);
  }, [conhecidos, orgs, pastas, equipes, pronto]);
}

const quantos = (n: number) => (n === 1 ? "1 projeto" : `${n || "nenhum"} ${n ? "projetos" : "projeto"}`);

function Organizacoes() {
  const { orgs: { lista } } = useDux(), projetos = useProjetos();
  /** O que está aberto: criar, ou mudar e apagar a `id`. */
  const [aberto, setAberto] = useState<{ parte: "nova" | "mudar" | "apagar"; id?: string }>();
  const { erro, limparErro, fazer } = useUmaPorVez(() => setAberto(undefined));
  const foco = useFocoQueFica([...lista.map((o) => o.id), ""]);
  const ir = (novo?: typeof aberto) => { soOPrimeiro(true); limparErro(); setAberto(novo); };
  const daParte = { erro, limparErro, voltar: () => ir(), fazer };
  return (
    <Parte secao="organizacoes" foco={foco}>
      <ul className="linhas" aria-label="Organizações">
        {lista.map((org) => {
          const parte = aberto?.id === org.id ? aberto.parte : undefined;
          return (
            <li key={org.id} data-chave={org.id} tabIndex={-1}>
              <div className="linha">
                <p className="quem-e"><b><NomeDaOrganizacao org={org} /></b> <span className="menor">{projetos && quantos(projetos.filter((p) => p.org === org.id).length)}</span></p>
                {!parte && <Botao nome="Mudar" de={org.nome} quieto aoClicar={() => ir({ parte: "mudar", id: org.id })} />}
              </div>
              {parte === "mudar" && <Mudar {...daParte} org={org} apagar={() => ir({ parte: "apagar", id: org.id })} />}
              {parte === "apagar" && <><h4>Apagar {org.nome}?</h4><Apagar {...daParte} org={org} voltar={() => ir({ parte: "mudar", id: org.id })} /></>}
            </li>
          );
        })}
      </ul>
      <div className="nova" data-chave="" tabIndex={-1}>
        {aberto?.parte === "nova"
          ? <><h4>Nova organização</h4><Nova {...daParte} criar={(nome) => invoke("criar_organizacao", { nome })} /></>
          : <><button type="button" onClick={() => ir({ parte: "nova" })}>Nova organização</button><p className="menor">Por enquanto, todas usam as contas deste computador.</p></>}
      </div>
    </Parte>
  );
}

/** As pastas fora da lista, escritas como estavam nela. Uma frente que saiu com o projeto volta com ele. */
function useTirados() {
  const { tirados } = useDux();
  const [escritos, setEscritos] = useState<string[]>([]);
  useEffect(() => {
    let vale = true;
    // Sem resposta, ficam por `norm`.
    invoke<string[]>("projetos_tirados").then((lidos) => { if (vale) setEscritos(lidos); }, () => {});
    return () => { vale = false; };
  }, [tirados]);
  return Object.keys(tirados).filter((chave) => tirados[acima(chave)] !== tirados[chave]).map((chave) => {
    const pasta = escritos.find((p) => norm(p) === chave) ?? chave;
    return { chave, pasta, nome: nomeDaPasta(pasta) };
  }).sort(porNome);
}

function Projetos() {
  const dux = useDux(), { orgs, herdrCaiu, leuTudo } = dux, times = useTodosTimes();
  const projetos = useProjetos(), fora = useTirados(), mudar = useMudarProjetos(true), id = useId();
  // O foco de um projeto tirado vai para o "Desfazer"; o do último devolvido, para o título.
  const foco = useFocoQueFica([...fora.map(({ chave }) => chave), "projetos"]);
  return (
    <Parte secao="projetos" foco={foco}>
      <p className="menor">Tirar da lista não mexe na pasta nem nos agentes.</p>
      {herdrCaiu ? <p>{SEM_CONEXAO}. Para mover ou tirar um projeto, abra o Herdr.</p>
        : !leuTudo && semMotor(dux) && <p>{SEM_MOTOR}. Para mover ou tirar um projeto, espere ele voltar.</p>}
      {mudar.aviso}
      {mudar.desfazer}
      {!projetos ? <p>Lendo os projetos…</p> : !projetos.length ? <p>Nenhum projeto ainda. Ele aparece {aoAbrirUm(dux)}</p> : (
        <ul className="linhas" aria-label="Projetos">
          {projetos.map(({ pasta, nome, org, existe }) => {
            const chave = norm(pasta), de = `${nome} e frentes`;
            return (
              <li key={chave} className="projeto">
                <LetraDoProjeto pasta={pasta} nome={nome} />
                <div className="linha">
                  <p className="quem-e"><b>{nome}</b> <span className="menor pasta">{pasta}{!existe && ". Não achei esta pasta."}</span></p>
                  <p className="menor org"><NomeDaOrganizacao org={orgs.lista.find((o) => o.id === org)!} /></p>
                  {responde("", dux) && leuTudo && (
                    <div className="acoes">
                      {orgs.lista.length > 1 && <Mover pasta={pasta} de={de} recusa={mudar.recusaDe(chave)} aoMover={(para) => mudar.mover({ chave, pasta, nome }, para)} />}
                      {times && podeTirar(pasta, times) && <Tirar de={de} aoTirar={() => mudar.tirar(pasta)} />}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {fora.length > 0 && (
        <>
          <h4 id={id}>Fora da lista</h4>
          <p className="menor">Um projeto também volta sozinho quando um líder abre nele.</p>
          <ul className="linhas" aria-labelledby={id}>
            {fora.map(({ chave, pasta, nome }) => (
              <li key={chave} className="linha" data-chave={chave} tabIndex={-1}>
                <p className="quem-e"><b>{nome}</b> <span className="menor pasta">{pasta}</span></p>
                <Botao nome="Devolver" de={nome} escreve quieto aoClicar={() => mudar.devolver(pasta)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Parte>
  );
}

/** Rola até a seção e leva o foco ao título dela. */
export function irParaSecao(secao: Secao) {
  const alvo = document.querySelector<HTMLElement>(`.configuracoes [data-secao=${secao}]`);
  alvo?.scrollIntoView();
  alvo?.querySelector("h3")!.focus({ preventScroll: true });
}

/** Quanto o alto de uma seção pode faltar para chegar ao alto da rolagem: as medidas do navegador têm fração. */
const FOLGA = 8;

export function Configuracoes({ api }: Pick<IDockviewPanelProps, "api">) {
  const [atual, setAtual] = useState<Secao>("aparencia");
  const raiz = useRef<HTMLDivElement>(null), corpo = useRef<HTMLDivElement>(null);
  const { aoClicar, recusa } = useCliqueCerto(raiz);
  function aoRolar() {
    const alto = corpo.current!.getBoundingClientRect().top + FOLGA;
    const passaram = [...corpo.current!.querySelectorAll<HTMLElement>("[data-secao]")].filter((s) => s.getBoundingClientRect().top <= alto);
    setAtual((passaram[passaram.length - 1]?.dataset.secao as Secao | undefined) ?? "aparencia");
  }
  return (
    <>
      <div className="bloco configuracoes" ref={raiz} onClickCapture={aoClicar}>
        <div className="topo">
          <h2>Configurações</h2>
          <p className="menor">Ajustes do Dux neste computador.</p>
        </div>
        <nav aria-label="Seções">
          <ul>
            {(Object.keys(SECOES) as Secao[]).map((secao) => <li key={secao}><button type="button" data-quieto aria-current={secao === atual || undefined} onClick={() => irParaSecao(secao)}>{SECOES[secao]}</button></li>)}
          </ul>
        </nav>
        <div className="corpo" ref={corpo} onScroll={aoRolar}>
          <Parte secao="aparencia"><Aparencia /></Parte>
          <Organizacoes />
          <Projetos />
          <Parte secao="motor" aoLado="em teste"><Motor /></Parte>
          <Parte secao="memoria"><Memoria api={api} /></Parte>
          <Parte secao="atualizacao"><Atualizacao /></Parte>
        </div>
      </div>
      <Recusa recusa={recusa} />
    </>
  );
}
