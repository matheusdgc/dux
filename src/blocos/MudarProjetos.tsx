/** Mover, tirar da lista e devolver um projeto, com o "Desfazer" da última mudança: Times e Configurações. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState } from "react";
import { useDux } from "../estado/useDux";
import { orgDaPasta, pastaNaTela } from "../regras/organizacoes";
import { norm } from "../regras/painel";
import { dentro } from "../regras/tarefas";
import { liderDentro } from "../regras/times";
import type { Organizacoes } from "../tipos";
import { Aviso, Botao } from "./comum";
import { NomeDaOrganizacao } from "./Organizacao";

export const nomeDaPasta = (pasta: string) => pasta.split(/[\\/]/).filter(Boolean).pop() ?? pasta;

/** Sair da lista leva junto todos os times da pasta e as frentes dela. */
export const Tirar = ({ de, aoTirar }: { de: string; aoTirar(): void }) => <Botao nome="Tirar da lista" de={de} escreve quieto aoClicar={aoTirar} />;

/** Leva o projeto, com o que há dentro da pasta, a outra organização. `recusa`: por que a última vez não deu. */
export function Mover({ pasta, de, recusa, aoMover }: { pasta: string; de: string; recusa?: string; aoMover(para: string): void }) {
  const { orgs, terminais } = useDux();
  const id = useId(), tudo = useRef<HTMLDivElement>(null), [aberta, setAberta] = useState(false);
  const preso = liderDentro(pasta, terminais ?? []);
  function mover(para: string) {
    // Antes de a lista sumir com o foco dentro.
    tudo.current!.querySelector("button")!.focus();
    setAberta(false);
    aoMover(para);
  }
  return (
    <div className="mover" ref={tudo}>
      <Botao nome="Mover para" de={de} quieto preso={preso} porque={preso ? id : undefined} expandido={aberta && !preso} aoClicar={() => setAberta(!aberta)} />
      {preso ? <p id={id} className="menor">Feche o líder deste projeto antes de mover.</p>
        : aberta ? orgs.lista.filter((o) => o.id !== orgDaPasta(pasta, orgs)).map((o) => (
          <button key={o.id} type="button" aria-label={`Mover para ${o.nome}: ${de}`} data-escreve data-quieto onClick={() => mover(o.id)}><NomeDaOrganizacao org={o} /></button>
        ))
        : recusa && <p role="alert" className="menor">{recusa}</p>}
    </div>
  );
}

/** Um projeto que a pessoa levou, ou tentou levar, a outra organização. */
interface Mudanca {
  /** De onde ela clicou: em Times, outros podem ser da mesma pasta. */
  chave: string;
  pasta: string;
  nome: string;
  de: string;
  para: string;
  /** A organização que estava na tela: noutra, o nome do projeto não aparece. */
  tela: string | null;
  /** O lugar do time na lista. */
  lugar: number;
  /** Os registros que havia nele e dentro dele: mover os apaga. */
  antes: Record<string, string>;
  /** Por que ela não foi. */
  recusa?: string;
  naoDesfez?: string;
}

/** Se o projeto está onde a mudança o pôs e desfazer o leva mesmo de volta: nada mudou nele, nem na organização de antes. */
function valeu({ pasta, de, para, antes }: Mudanca, orgs: Organizacoes) {
  const { [norm(pasta)]: agora, ...outros } = orgs.projetos;
  return agora === para && !Object.keys(outros).some((p) => dentro(p, pasta)) && orgDaPasta(pasta, { ...orgs, projetos: { ...outros, ...antes } }) === de;
}
/** Depois de um erro: só o núcleo sabe se foi uma recusa ou se mudou sem salvar, e o evento da mudança pode chegar depois. */
const valeuNoNucleo = (mudanca: Mudanca) => invoke<{ organizacoes: Organizacoes }>("estado_atual").then((e) => valeu(mudanca, e.organizacoes), () => false);

/** As telas abertas: o que uma salva inclui o que a outra não tinha conseguido salvar. */
const telas = new Set<() => void>();
const salvou = () => telas.forEach((limpar) => limpar());

/** Cada tela tem a sua, com o seu "Desfazer". `todas`: ela mostra os projetos de todas as organizações. */
export function useMudarProjetos(todas = false) {
  const { orgs, tirados } = useDux();
  /** A pasta do último projeto tirado, para o "Desfazer". */
  const [tirada, setTirada] = useState<string>();
  const [naoSalvou, setNaoSalvou] = useState<string>();
  /** A última que valeu, para o "Desfazer". */
  const [movido, setMovido] = useState<Mudanca>();
  /** A que ainda não valeu, ou foi recusada. */
  const [tentativa, setTentativa] = useState<Mudanca>();
  const lugar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const limpar = () => setNaoSalvou(undefined);
    telas.add(limpar);
    return () => void telas.delete(limpar);
  }, []);

  // Quem diz que mudou é a lista: com o disco cheio, o pedido falha e o projeto muda até fechar o Dux.
  if (tentativa && !tentativa.recusa && valeu(tentativa, orgs)) {
    setTentativa(undefined);
    setMovido(tentativa);
    setTirada(undefined);
  }
  const foi = movido && (todas || movido.tela === orgs.na_tela) && valeu(movido, orgs) ? movido : undefined;
  const naoDesfez = foi?.naoDesfez, foiPara = foi && !naoDesfez && orgs.lista.find((o) => o.id === foi.para)?.nome;
  const nomeTirado = tirada && norm(tirada) in tirados && (todas || pastaNaTela(tirada, orgs)) && nomeDaPasta(tirada);
  // O botão clicado sumiu com o projeto. Só se o foco se perdeu: a pessoa já pode estar num terminal.
  useEffect(() => {
    if ((nomeTirado || naoDesfez) && document.activeElement?.contains(lugar.current)) {
      // O aviso fica preso no alto, à vista: o navegador ainda rolaria a lista para pô-lo no meio.
      lugar.current!.querySelector("button")?.focus({ preventScroll: true });
      // O texto da falha vem antes do botão.
      if (naoDesfez) lugar.current!.scrollIntoView({ block: "nearest" });
    }
  }, [nomeTirado, tirada, naoDesfez]);

  function mudarLista(comando: "tirar_projeto" | "devolver_projeto", pasta: string) {
    // Devolver um que saiu há dias não mexe no "Desfazer" da última mudança.
    if (comando === "tirar_projeto" || (tirada && norm(tirada) === norm(pasta))) {
      setTirada(pasta);
      setMovido(undefined);
      setTentativa(undefined);
    }
    invoke(comando, { pasta }).then(salvou, (e) => setNaoSalvou(String(e)));
  }
  function mover({ chave, pasta, nome }: Pick<Mudanca, "chave" | "pasta" | "nome">, para: string, lugar = 0) {
    const antes = Object.fromEntries(Object.entries(orgs.projetos).filter(([p]) => dentro(p, pasta)));
    const mudanca: Mudanca = { chave, pasta, nome, de: orgDaPasta(pasta, orgs), para, tela: orgs.na_tela, lugar, antes };
    setTentativa(mudanca);
    invoke("mover_projeto", { pasta, id: para }).then(salvou, async (e) => {
      if (await valeuNoNucleo(mudanca)) setNaoSalvou(String(e));
      else setTentativa((t) => (t === mudanca ? { ...t, recusa: String(e) } : t));
    });
  }
  function voltar(mudanca: Mudanca) {
    const { pasta, antes } = mudanca, trocar = (nova?: Mudanca) => setMovido((m) => (m === mudanca ? nova : m));
    invoke("desfazer_mover", { pasta, antes }).then(() => { trocar(); salvou(); }, async (e) => {
      if (await valeuNoNucleo(mudanca)) return trocar({ ...mudanca, naoDesfez: String(e) });
      trocar();
      setNaoSalvou(String(e));
    });
  }

  return {
    mover,
    tirar: (pasta: string) => mudarLista("tirar_projeto", pasta),
    devolver: (pasta: string) => mudarLista("devolver_projeto", pasta),
    /** A mudança que o aviso diz que valeu. */
    foi: foiPara ? foi : undefined,
    /** Onde está o "Desfazer". */
    lugar,
    temDesfazer: !!(foiPara || nomeTirado),
    /** Por que a última tentativa nele não deu, enquanto ele continua onde estava. */
    recusaDe: (chave: string) => (tentativa?.chave === chave && orgDaPasta(tentativa.pasta, orgs) === tentativa.de ? tentativa.recusa : undefined),
    aviso: naoSalvou && <Aviso titulo="Não deu para mudar a lista de projetos, ou a mudança pode valer só até fechar o Dux." erro={naoSalvou} />,
    desfazer: (
      <div className="desfazer" data-foi={!!(foiPara || nomeTirado) || undefined} ref={lugar}>
        <div aria-live="polite">
          {foiPara && <p>{movido!.nome} foi para {foiPara}. <Botao nome="Desfazer" de={movido!.nome} escreve aoClicar={() => voltar(movido!)} /></p>}
          {nomeTirado && <p>{nomeTirado} saiu da lista. <Botao nome="Desfazer" de={nomeTirado} escreve aoClicar={() => mudarLista("devolver_projeto", tirada)} /></p>}
        </div>
        {naoDesfez && <Aviso titulo={`Não deu para desfazer a mudança de ${movido!.nome}.`} erro={naoDesfez} tentar={() => voltar(movido!)} />}
      </div>
    ),
  };
}
