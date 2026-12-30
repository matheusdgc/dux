import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useRef, useState } from "react";
import "@xterm/xterm/css/xterm.css";
import { useAparencia } from "../estado/aparencia";
import { useDux } from "../estado/useDux";
import { nomeDoTerminal, time } from "../regras/espera";
import { estadoLider } from "../regras/tarefas";
import type { Terminal } from "../tipos";
import { Aviso, AvisoDoLink, Estado } from "./comum";
import { ligarTerminal, type Situacao } from "./ligarTerminal";
import { tituloDoTerminal, type AlvoTerminal } from "./registro";

const MODOS: Record<Situacao["modo"], string> = {
  parada: "Abrindo…",
  abrindo: "Abrindo…",
  vendo: "Só vendo. Clique ou digite para usar.",
  ativando: "Ativando…",
  ativa: "Em uso",
};

function Tela({ t, api }: { t: Terminal; api: IDockviewPanelProps["api"] }) {
  const { runs, terminais, conexao, ctx, projetos, lideres, pastas } = useDux();
  const px = Number(useAparencia().atual.terminal);
  const area = useRef<HTMLDivElement>(null);
  const ligado = useRef<ReturnType<typeof ligarTerminal>>(null);
  const [{ modo, fim, caiu }, setSituacao] = useState<Situacao>({ modo: "parada", caiu: false });
  const [erroLink, setErroLink] = useState<{ endereco: string; erro: string }>();
  const nome = nomeDoTerminal(t, runs ?? []), vivo = t.state === "live";
  const pode = conexao?.ok === true && vivo && !t.lost;

  useEffect(() => {
    const este = ligado.current = ligarTerminal(area.current!, t, px, setSituacao, setErroLink);
    return () => este.fechar();
    // O bloco é deste agente até o fim: os outros campos dele mudam sem trocar a sessão.
  }, []);
  useEffect(() => {
    ligado.current!.nomear(`${tituloDoTerminal(nome)}. Ctrl+F6 sai do terminal.`);
    api.setTitle(tituloDoTerminal(nome));
  }, [api, nome]);
  useEffect(() => ligado.current!.letra(px), [px]);
  useEffect(() => ligado.current!.seguir(pode, t.cols, t.rows), [pode, t.cols, t.rows]);

  const terminou = !vivo || fim?.motivo === "terminou";
  const situacao = terminou ? "O agente terminou." : fim ? fim.mensagem : modo === "parada" && conexao?.ok === false ? "Reconectando…"
    : modo === "vendo" && caiu ? "A sessão caiu. Clique ou aperte Enter para voltar a usar." : MODOS[modo];
  return (
    <div className="bloco terminal">
      <div className="cabecalho">
        <p>
          <strong>{nome}</strong> <span>{time(t, terminais ?? [], projetos, lideres, pastas)}</span> {vivo && <Estado texto={estadoLider(t, ctx)} />}
        </p>
        <p><span aria-live="polite">{situacao}</span>{modo === "ativa" && <span className="menor"> Ctrl+F6 sai do terminal</span>}</p>
      </div>
      {fim?.motivo === "falhou" && !terminou && <Aviso titulo="O terminal não abriu." erro={fim.mensagem} tentar={() => ligado.current!.abrir()} />}
      {erroLink && <AvisoDoLink {...erroLink} />}
      <div ref={area} className="tela" />
    </div>
  );
}

/** O endereço pode passar a ser de outro agente quando o core reinicia: só vale com o nome e a hora em que ele nasceu. */
export function BlocoTerminal({ params, api }: Pick<IDockviewPanelProps<AlvoTerminal>, "params" | "api">) {
  const { terminais, conexao } = useDux();
  if (!terminais) return <p className="bloco">{conexao?.ok === false ? "Reconectando…" : "Abrindo…"}</p>;
  const { terminal, nome, created_ms } = params;
  const t = terminais.find((t) => t.address === terminal && t.name === nome && t.created_ms !== null && t.created_ms === created_ms);
  return t ? <Tela key={`${terminal} ${created_ms}`} t={t} api={api} /> : <p className="bloco" role="status">Este agente não existe mais. Feche este bloco.</p>;
}
