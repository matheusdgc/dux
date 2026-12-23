/** A versão nova do Dux: procurada sozinha, instalada só com um clique. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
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
    // Sem resposta, só o menu diz: a pessoa não pediu nada.
    const olhar = () => void procurar().catch(() => {});
    olhar();
    const relogio = setInterval(olhar, DE_NOVO);
    return () => clearInterval(relogio);
  }, []);

  return { versoes, baixando, falha, procurar, atualizar };
}

type Atualizacao = ReturnType<typeof useAtualizacao>;

/** Na barra do alto, que não empurra os blocos. */
export function BotaoAtualizar({ versoes, baixando, atualizar }: Atualizacao) {
  if (!versoes?.nova) return null;
  return <Botao nome={baixando ? "Baixando…" : `Atualizar para ${versoes.nova}`} de="o Dux fecha e abre de novo" preso={baixando} aoClicar={atualizar} />;
}

/** No fim do menu. */
export function Versao({ versoes, procurar }: Atualizacao) {
  const [dito, setDito] = useState<string>();
  const [procurando, setProcurando] = useState(false);
  async function pedir() {
    setProcurando(true);
    setDito("Procurando…");
    const lido = await procurar().catch((e) => ({ nova: null, erro: String(e) }));
    setDito(lido?.erro ? `Não deu para procurar. ${lido.erro}` : lido?.nova ? `A ${lido.nova} está pronta: o botão está no alto.` : "Este é o mais novo.");
    setProcurando(false);
  }
  return (
    <div className="versao">
      <p>Dux {versoes?.atual}</p>
      <Botao nome="Procurar atualização" de="Dux" preso={procurando} aoClicar={pedir} />
      <p aria-live="polite">{dito}</p>
    </div>
  );
}
