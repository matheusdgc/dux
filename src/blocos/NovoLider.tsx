/** Abrir um líder: o botão, também usado em Times e no menu, e a caixa que escolhe a frente e o projeto. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { chaveDoAlvo, useAbrirLider } from "../estado/useAbrirLider";
import { useDux } from "../estado/useDux";
import { frontOfTeam, leaderTarget, norm, type AlvoLider } from "../regras/painel";
import { nomeNaCaixa, projetosDaCaixa } from "../regras/projetos";
import type { Terminal } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Botao, LetraDoProjeto, TrazerLider } from "./comum";
import { anotar, useEscrita } from "./EscreverPedido";
import { Recusa, useCliqueCerto, useFocoQueFica } from "./EsperandoVoce";
import { Icone, type NomeDoIcone } from "./Icone";
import { alvoDe } from "./registro";
import "./novo-lider.css";

/** "CTO" ou "líder de Vendas". */
const quem = (kind: string, front: string) => (kind === "lider" ? `líder de ${front}` : kind.toUpperCase());

/** "Abrir CTO", "Abrir CMO em marketing/". `de`: o projeto. `motivoEm`: o `id` de onde a tela já diz por que ele está preso. */
export function AbrirLider({ alvo, de, tarefa = "", motivoEm, quieto, aoAbrir }: {
  alvo: AlvoLider<Terminal>;
  de: string;
  tarefa?: string;
  motivoEm?: string;
  quieto?: boolean;
  /** Um líder novo abriu, e levou a tarefa. */
  aoAbrir?(): void;
}) {
  const { abrindo, erro, motivo, abrir } = useAbrirLider();
  const id = useId(), chave = chaveDoAlvo(alvo), este = abrindo === chave;
  const doOutro = !motivo && !este && abrindo && "Espere o outro líder abrir.";
  return (
    <>
      <Botao
        nome={alvo.wait ? "Abrir líder" : alvo.label!.replace("criar", "Abrir")}
        de={de}
        escreve
        quieto={quieto}
        preso={!!(alvo.wait || motivo || abrindo)}
        porque={doOutro ? id : alvo.wait || motivo ? motivoEm ?? id : undefined}
        aoClicar={() => void abrir(alvo, tarefa).then((abriu) => { if (abriu) aoAbrir?.(); })}
      />
      {doOutro ? <span id={id} className="so-leitor">{doOutro}</span> : motivo && !motivoEm && <p id={id} className="menor nao-voltou">{motivo}</p>}
      <p role="status" className="menor nao-voltou">{este && `Abrindo o ${quem(alvo.kind!, alvo.front!)} de ${de}…`}</p>
      {erro[chave] && <p role="alert" className="menor nao-voltou">{erro[chave]}</p>}
    </>
  );
}

const FRENTES: { tipo: string; nome: string; faz: string; icone: NomeDoIcone }[] = [
  { tipo: "cto", nome: "CTO", faz: "Desenvolve o sistema: planeja, chama os papéis e revisa.", icone: "codigo" },
  { tipo: "cmo", nome: "CMO", faz: "Cuida do marketing: estratégia, textos e campanhas.", icone: "megafone" },
  { tipo: "lider", nome: "Outra", faz: "Um líder para outra área, com o nome que você der.", icone: "mais" },
];

/** A primeira tarefa, guardada como o que se escreve nos outros campos: ver `anotar`. */
const TAREFA = "novo-lider";
const OUTRA = "outra-pasta";

export function NovoLider({ aoFechar }: { aoFechar(): void }) {
  const { terminais, tirados, ctx } = useDux();
  const { abrirBloco } = useArranjo();
  const { equipes, reler, abrindo, motivo } = useAbrirLider();
  const id = useId();
  const caixa = useRef<HTMLDialogElement>(null);
  const [tipo, setTipo] = useState("cto");
  const [frente, setFrente] = useState("");
  const { texto } = useEscrita(TAREFA);
  const [escolhida, setEscolhida] = useState<string>();
  const [escolhendo, setEscolhendo] = useState(false);
  const [naoEscolheu, setNaoEscolheu] = useState<string>();

  useLayoutEffect(() => {
    const aberta = caixa.current!;
    aberta.showModal();
    aberta.querySelector<HTMLElement>(":checked")!.focus();
    return () => aberta.close();
  }, []);
  useEffect(reler, [reler]);

  const daLista = equipes.filter((e) => !(norm(e.pasta) in tirados)), principais = projetosDaCaixa(daLista);
  const linhas = daLista.filter((e) => principais.includes(e) || norm(e.pasta) === escolhida).map(({ pasta, existe, time }) => {
    const alvo = leaderTarget(terminais ?? [], pasta, frontOfTeam(time), tipo, frente);
    // A subpasta de uma frente que o Dux ainda não conhece passa por "sem time": o próprio líder descobre ao abrir.
    const montado = equipes.find((e) => norm(e.pasta) === norm(alvo.folder))?.time;
    const quemE = tipo === "lider" ? quem(tipo, alvo.open?.labels["herdr.frente"] || frente.trim() || frontOfTeam(time)?.front || "") : quem(tipo, "");
    const diz = !existe ? "não achei a pasta"
      : alvo.open ? `${quemE} ${ctx.semAgente?.get(alvo.open.address) ?? "aberto"}`
      : alvo.wait ? ""
      : montado ? "time montado" : "sem time: ele entrevista você";
    return { chave: norm(pasta), pasta, nome: nomeNaCaixa(pasta, equipes), alvo, existe, diz };
  });
  const semNome = linhas.some(({ alvo, existe }) => existe && alvo.wait) && "Escreva o nome da frente.";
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
      const pasta = await invoke<string | null>("escolher_pasta");
      if (pasta) {
        porFocar.current = true;
        setEscolhida(norm(pasta));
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
        <h2 id={`${id}-titulo`}>Novo líder</h2>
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
            <input type="text" spellCheck={false} value={frente} readOnly={!!abrindo} onChange={(e) => setFrente(e.target.value)} />
          </label>
        )}
        <label className="escrito">
          <span className="menor">Primeira tarefa (opcional)</span>
          <textarea rows={2} value={texto} readOnly={!!abrindo} onChange={(e) => anotar(TAREFA, { texto: e.target.value })} />
        </label>
        {/* Na linha do título, para o motivo aparecer e sumir sem mexer nos botões. */}
        <div className="cabecalho">
          <h3 id={`${id}-projetos`} className="menor">Projeto</h3>
          <p id={`${id}-motivo`} className="menor">{motivo ?? semNome}</p>
        </div>
        <ul aria-labelledby={`${id}-projetos`}>
          {linhas.map(({ chave, pasta, nome, alvo, existe, diz }) => (
            <li key={chave} data-chave={chave} tabIndex={-1}>
              <LetraDoProjeto pasta={pasta} nome={nome} />
              <span className="projeto">{nome}</span>
              <span className="menor">{diz}</span>
              {existe && (alvo.open ? (
                <>
                  <TrazerLider lider={alvo.open} de={nome} />
                  <Botao nome="Abrir terminal" de={nome} quieto aoClicar={() => { caixa.current!.close(); abrirBloco("terminal", alvoDe(alvo.open!)); }} />
                </>
              ) : <AbrirLider alvo={alvo} de={nome} tarefa={texto} motivoEm={`${id}-motivo`} aoAbrir={() => anotar(TAREFA, { texto: "" })} />)}
            </li>
          ))}
          <li ref={escolher} data-chave={OUTRA} tabIndex={-1}>
            <span className="projeto">Outra pasta</span>
            <Botao nome="Escolher" de="Outra pasta" preso={escolhendo} aoClicar={() => void escolherPasta()} />
            {naoEscolheu && <p role="alert" className="menor nao-voltou">{naoEscolheu}</p>}
          </li>
        </ul>
      </div>
      <Recusa recusa={recusa} />
    </dialog>
  );
}
