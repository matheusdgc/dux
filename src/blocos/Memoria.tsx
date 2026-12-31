/** O ai-memory, que é opcional: se ele responde e, sem ele, por que e como instalar. Conferido ao abrir e com um clique. */
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useId, useState } from "react";
import type { Memoria as Lida } from "../tipos";
import { AvisoDoLink, Botao, useCopia } from "./comum";
import { useFocoQueFica } from "./EsperandoVoce";

const PROJETO = "https://github.com/akitaonrails/ai-memory";
const PASSOS = [
  { nome: "Instale, no PowerShell:", de: "o comando que instala", comando: "irm https://github.com/akitaonrails/ai-memory/releases/latest/download/install.ps1 | iex" },
  { nome: "Ligue aos seus agentes:", de: "o comando que liga aos agentes", comando: "ai-memory setup" },
];

/** O motivo no fim da frase da tela. Os do Dux são frases inteiras, "O programa saiu…"; os do ai-memory vêm como ele os escreveu. */
const noFim = (motivo: string) => motivo.replace(/^O (?=programa )/, "o ") + (/[.!?…]$/.test(motivo) ? "" : ".");

function frases(lida: Lida): string[] {
  switch (lida.estado) {
    case "funcionando": return [
      lida.versao ? `Funcionando, versão ${lida.versao}.` : "Funcionando.",
      ...(lida.esperando ? [`${lida.esperando === 1 ? "1 anotação" : `${lida.esperando} anotações`} esperando para entrar.`] : []),
    ];
    case "sem_resposta": return ["Está ligado ou abrindo, mas não respondeu em 20 segundos. Os agentes trabalham sem ele enquanto isso."];
    case "parada": return [`Está instalado, mas não respondeu: ${noFim(lida.motivo)}`];
    case "sem_programa": return ["Não achei o ai-memory neste computador. O Dux funciona sem ele."];
  }
}

function Passo({ nome, de, comando }: typeof PASSOS[number]) {
  const { copia, copiar } = useCopia(comando, "Copiado");
  return (
    <li>
      <div className="linha">
        <p>{nome}</p>
        <Botao nome="Copiar" de={de} aoClicar={copiar} />
        <span role="status" className="menor">{copia}</span>
      </div>
      <code>{comando}</code>
    </li>
  );
}

export function Memoria() {
  const id = useId();
  /** `vez`: a mesma resposta de novo é outro parágrafo, para o leitor de telas dizer. */
  const [dito, setDito] = useState<{ vez: number; frases: string[]; falta?: boolean }>();
  const [conferindo, setConferindo] = useState(true);
  const [naoAbriu, setNaoAbriu] = useState<string>();
  async function conferir() {
    setConferindo(true);
    const novo = await invoke<Lida>("ler_memoria").then(
      (lida) => ({ frases: frases(lida), falta: lida.estado === "sem_programa" }),
      (e) => ({ frases: [`Não deu para conferir. ${e}`] }),
    );
    setDito((antes) => ({ ...novo, vez: (antes?.vez ?? 0) + 1 }));
    setConferindo(false);
  }
  useEffect(() => { void conferir(); }, []);
  // Os "Copiar" somem quando o ai-memory aparece.
  const foco = useFocoQueFica([...(dito?.falta ? ["passos"] : []), "estado"]);
  const espera = conferindo && <span id={id}>Conferindo…</span>;
  return (
    <div className="memoria" {...foco}>
      <p className="menor">O ai-memory guarda o que os agentes fazem. Quem assume uma tarefa sabe onde o outro parou.</p>
      <div role="status" data-chave="estado" tabIndex={-1}>
        {dito ? dito.frases.map((frase) => <p key={`${dito.vez} ${frase}`}>{frase}</p>) : espera}
      </div>
      {dito?.falta && (
        <>
          <p>Com ele, um agente que troca de modelo ou volta no dia seguinte continua de onde parou, e o que ele guarda fica neste computador. No Windows, o projeto ainda chama o suporte de experimental.</p>
          <ol data-chave="passos">{PASSOS.map((passo) => <Passo key={passo.comando} {...passo} />)}</ol>
          <p>O segundo mostra o que vai mudar nos agentes e pergunta antes.</p>
        </>
      )}
      <div className="botoes">
        <button type="button" role="link" aria-label="Ver o projeto: ai-memory" title={PROJETO} onClick={() => openUrl(PROJETO).then(() => setNaoAbriu(undefined), (e) => setNaoAbriu(String(e)))}>Ver o projeto</button>
        <Botao nome="Conferir de novo" de="ai-memory" preso={conferindo} porque={conferindo ? id : undefined} aoClicar={conferir} />
        <span role="status" className="menor">{dito && espera}</span>
      </div>
      {naoAbriu && <AvisoDoLink endereco={PROJETO} erro={naoAbriu} />}
    </div>
  );
}
