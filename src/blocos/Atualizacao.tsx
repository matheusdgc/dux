/** A versão nova do Dux: procurada sozinha, instalada só com um clique. */
import { invoke } from "@tauri-apps/api/core";
import { createContext, useContext, useEffect, useState } from "react";
import { Botao } from "./comum";

/** O que o `procurar_atualizacao` devolve. */
interface Versoes {
  atual: string;
  nova: string | null;
  erro: string | null;
}

const DE_NOVO = 6 * 3600 * 1000;

export function useAtualizacao() {
  const [versoes, setVersoes] = useState<Versoes | null>(null);
  const [baixando, setBaixando] = useState(false);
  const [falha, setFalha] = useState<string>();

  async function procurar() {
    const lido = await invoke<Versoes | null>("procurar_atualizacao");
    // Sem internet agora, a versão já achada continua valendo.
    setVersoes((antes) => (lido?.erro && antes?.nova ? antes : lido));
    return lido;
  }
  async function atualizar() {
    setBaixando(true);
    setFalha(undefined);
    // Se der certo, o processo acaba aqui.
    await invoke("atualizar").catch((e) => setFalha(`Não deu para atualizar. ${e}`));
    setBaixando(false);
  }

  useEffect(() => {
    // Sem resposta, só Configurações diz: a pessoa não pediu nada.
    const olhar = () => void procurar().catch(() => {});
    olhar();
    const relogio = setInterval(olhar, DE_NOVO);
    return () => clearInterval(relogio);
  }, []);

  return { versoes, baixando, falha, procurar, atualizar };
}

type Estado = ReturnType<typeof useAtualizacao>;

/** Uma só para a janela: a barra de baixo e Configurações dizem o mesmo. */
export const DaAtualizacao = createContext<Estado | null>(null);

/** Na barra de baixo, que não empurra os blocos. */
export function BotaoAtualizar({ versoes, baixando, atualizar }: Estado) {
  if (!versoes?.nova) return null;
  return <Botao nome={baixando ? "Baixando…" : `Atualizar para ${versoes.nova}`} de="o Dux fecha e abre de novo" preso={baixando} aoClicar={atualizar} />;
}

/** A seção de Configurações. */
export function Atualizacao() {
  const atualizacao = useContext(DaAtualizacao)!, { versoes, falha, procurar } = atualizacao;
  const [busca, setBusca] = useState<"procurando" | "respondeu" | { erro: string }>();
  async function pedir() {
    setBusca("procurando");
    const erro = await procurar().then((lido) => lido?.erro, String);
    setBusca(erro ? { erro } : "respondeu");
  }
  // O Dux também procura sozinho: o que achou sai sempre de `versoes`.
  const dito = !busca ? undefined
    : busca === "procurando" ? "Procurando…"
    : busca !== "respondeu" ? `Não deu para procurar. ${busca.erro}`
    : versoes?.nova ? `A ${versoes.nova} está pronta.` : "Este é o mais novo.";
  return (
    <>
      {versoes && <p>Versão {versoes.atual}</p>}
      <p className="menor">O Dux procura sozinho a cada 6 horas. Ao atualizar, ele fecha e abre de novo, e os agentes continuam.</p>
      <div className="botoes">
        <Botao nome="Procurar atualização" de="Dux" preso={busca === "procurando"} aoClicar={pedir} />
        <BotaoAtualizar {...atualizacao} />
      </div>
      <p aria-live="polite">{dito}</p>
      {/* Quem a lê em voz alta é a barra de baixo. */}
      {falha && <p>{falha}</p>}
    </>
  );
}
