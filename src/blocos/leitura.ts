import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

/** Quanto uma leitura pode levar, em ms, antes de a tela dizer isso: um disco de rede que caiu não responde nunca. */
const PRAZO_DA_LEITURA = 10_000;

/**
 * A leitura de um `.md` de uma tarefa, que só começa com `ler`. Uma falha não apaga o último texto lido, e a resposta
 * de uma leitura velha não cobre a mais nova. `cedo`: uma falha de agora ainda pode se resolver sozinha, então não é dita.
 */
export function useLeitura(caminho: string, cedo = false) {
  const [lido, setLido] = useState<{ texto: string; em: Date }>();
  const [erro, setErro] = useState<string>();
  const [lendo, setLendo] = useState(false);
  const [demorou, setDemorou] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const vez = useRef(0);

  const ler = useCallback(async () => {
    const minha = ++vez.current;
    setTentativa(minha);
    setDemorou(false);
    setLendo(true);
    const fim = await invoke<string>("ler_relatorio", { caminho }).then(
      (texto) => ({ texto }),
      (e) => ({ erro: String(e) }),
    );
    if (minha !== vez.current) return;
    setLendo(false);
    if ("texto" in fim) setLido({ texto: fim.texto, em: new Date() });
    setErro("erro" in fim ? fim.erro : undefined);
  }, [caminho]);

  const esperando = lendo || (!!erro && cedo);
  // Só a tela desiste: a resposta que chegar depois ainda vale.
  useEffect(() => {
    if (!esperando) return;
    const relogio = setTimeout(() => setDemorou(true), PRAZO_DA_LEITURA);
    return () => clearTimeout(relogio);
  }, [esperando, tentativa]);

  return {
    lido,
    /** A última leitura que acabou deu certo. */
    deuCerto: !!lido && erro === undefined,
    lendo,
    demorou,
    falha: esperando && demorou ? "A leitura passou de 10 segundos." : cedo ? undefined : erro,
    ler,
  };
}
