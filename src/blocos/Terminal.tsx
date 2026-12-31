import type { IDockviewPanelProps } from "dockview-react";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import "@xterm/xterm/css/xterm.css";
import { useAparencia } from "../estado/aparencia";
import { useDux } from "../estado/useDux";
import { nomeDoTerminal, time } from "../regras/espera";
import { roleName } from "../regras/painel";
import { estadoLider, liderDe } from "../regras/tarefas";
import { aberto as estaAberto, doMotorDoDux, eVigia, responde } from "../regras/volta";
import type { Terminal } from "../tipos";
import { Aviso, AvisoDoLink, Botao, Estado } from "./comum";
import { Recusa, useCliqueCerto, useFocoQueFica } from "./EsperandoVoce";
import { ligarTerminal, type Situacao } from "./ligarTerminal";
import { soOPrimeiro, useUmaPorVez } from "./Organizacao";
import { tituloDoTerminal, type AlvoTerminal } from "./registro";

const MODOS: Record<Situacao["modo"], string> = {
  parada: "Abrindo…",
  abrindo: "Abrindo…",
  vendo: "Só vendo. Clique ou digite para usar.",
  ativando: "Ativando…",
  ativa: "Em uso",
};

const CAIU = "Este agente caiu. Pode ter sido o computador reiniciando.";

/**
 * O cabeçalho de um agente do motor do Dux, que se encerra por aqui: o Herdr tem a janela dele para isso. A pergunta entra no lugar da
 * situação, que só leitores de tela seguem ouvindo. O foco vai para o grupo, nunca para um botão, que um Enter segurado apertaria.
 */
function CabecalhoDoMotor({ t, aberto, situacao, quem, aoEncerrar }: { t: Terminal; aberto: boolean; situacao: ReactNode; quem: ReactNode; aoEncerrar(): void }) {
  const dux = useDux(), { terminais } = dux;
  const [perguntando, setPerguntando] = useState(false), [indo, setIndo] = useState(false);
  const { erro, limparErro, fazer } = useUmaPorVez(aoEncerrar);
  const foco = useFocoQueFica([]), { aoClicar, recusa } = useCliqueCerto(foco.ref), id = useId();
  const nome = nomeDoTerminal(t, dux.runs ?? []), pergunta = aberto && perguntando;
  // Sem modelo nem nome de papel, é um programa que ele deixou rodando, como um servidor.
  const conta = (p: Terminal) => p !== t && estaAberto(p) && (p.template || roleName(p.name)) && !eVigia(p) && liderDe(p, terminais!)?.address === t.address;
  const outros = pergunta ? (terminais ?? []).filter(conta).length : 0;
  const voltou = useRef(false);
  useEffect(() => {
    if (!voltou.current) return;
    voltou.current = false;
    foco.ref.current!.querySelector("button")?.focus();
  });
  function perguntar(sim: boolean) {
    soOPrimeiro(true);
    limparErro();
    voltou.current = !sim;
    setPerguntando(sim);
  }
  const encerrar = () => {
    setIndo(true);
    return invoke("encerrar_terminal", { terminal: t.address, createdMs: t.created_ms }).finally(() => setIndo(false));
  };
  return (
    <div className="cabecalho">
      <div
        role="group" aria-labelledby={pergunta ? `${id}-pergunta` : `${id}-situacao`} {...foco} onClickCapture={aoClicar}
        onKeyDown={(e) => {
          if (e.repeat && e.key === "Enter") e.preventDefault();
          if (e.key === "Escape" && pergunta && !indo) perguntar(false);
        }}
      >
        <div>
          {quem}
          <p id={`${id}-situacao`} className={pergunta ? "so-leitor" : undefined}>{situacao}</p>
          {pergunta && <p id={`${id}-pergunta`}>Encerrar este agente? O que ele está fazendo para agora.{outros > 0 && (outros === 1 ? " O agente que ele abriu também para." : ` Os ${outros} agentes que ele abriu também param.`)}</p>}
          {pergunta && <p role="status">{indo && "Encerrando…"}</p>}
          {pergunta && <p role="alert">{erro}</p>}
        </div>
        {pergunta ? (
          <div key="pergunta" className="botoes">
            <Botao nome="Encerrar" de={nome} escreve preso={indo} aoClicar={() => fazer(encerrar)} />
            <Botao nome="Voltar" de="não encerrar" quieto preso={indo} aoClicar={() => perguntar(false)} />
          </div>
        ) : aberto && <Botao nome="Encerrar" de={nome} quieto preso={responde(t.address, dux) === false} porque={`${id}-situacao`} aoClicar={() => perguntar(true)} />}
      </div>
      <Recusa recusa={recusa} />
    </div>
  );
}

function Tela({ t, api }: { t: Terminal; api: IDockviewPanelProps["api"] }) {
  const dux = useDux(), { runs, terminais, ctx, projetos, lideres, pastas } = dux;
  const px = Number(useAparencia().atual.terminal);
  const area = useRef<HTMLDivElement>(null);
  const ligado = useRef<ReturnType<typeof ligarTerminal>>(null);
  const [{ modo, fim, caiu }, setSituacao] = useState<Situacao>({ modo: "parada", caiu: false });
  const [erroLink, setErroLink] = useState<{ endereco: string; erro: string }>();
  const nome = nomeDoTerminal(t, runs ?? []), vivo = t.state === "live";
  const doDux = doMotorDoDux(t.address), abrindo = doDux && t.state === "starting", perdido = doDux && t.state === "lost";
  const [encerrou, setEncerrou] = useState(false);
  const pode = responde(t.address, dux) === true && vivo && !t.lost;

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

  const terminou = encerrou || (!vivo && !abrindo && !perdido) || fim?.motivo === "terminou";
  const situacao = perdido ? CAIU : terminou ? "O agente terminou." : fim ? fim.mensagem : modo === "parada" && responde(t.address, dux) === false ? "Reconectando…"
    : modo === "vendo" && caiu ? "A sessão caiu. Clique ou aperte Enter para voltar a usar." : MODOS[modo];
  const quem = (
    <p>
      <strong>{nome}</strong> <span>{time(t, terminais ?? [], projetos, lideres, pastas)}</span> {doDux && <><span>Motor do Dux</span> </>}{vivo && !encerrou && <Estado texto={estadoLider(t, ctx)} />}
    </p>
  );
  const diz = <><span aria-live="polite">{situacao}</span>{modo === "ativa" && <span className="menor"> Ctrl+F6 sai do terminal</span>}</>;
  const aberto = (vivo || abrindo) && !terminou;
  return (
    <div className="bloco terminal">
      {doDux
        ? <CabecalhoDoMotor t={t} aberto={aberto} quem={quem} situacao={<>{diz}{t.solto === false && aberto && <span> Este agente fecha junto com o Dux.</span>}</>} aoEncerrar={() => setEncerrou(true)} />
        : <div className="cabecalho">{quem}<p>{diz}</p></div>}
      {fim?.motivo === "falhou" && !terminou && !perdido && <Aviso titulo="O terminal não abriu." erro={fim.mensagem} tentar={() => ligado.current!.abrir()} />}
      {erroLink && <AvisoDoLink {...erroLink} />}
      <div ref={area} className="tela" />
    </div>
  );
}

/** O endereço pode passar a ser de outro agente quando o core reinicia: só vale com o nome e a hora em que ele nasceu. */
export function BlocoTerminal({ params, api }: Pick<IDockviewPanelProps<AlvoTerminal>, "params" | "api">) {
  const { terminais, motor, herdrLido, semHerdr, herdrCaiu } = useDux();
  const { terminal, nome, created_ms } = params, doDux = doMotorDoDux(terminal);
  const t = terminais?.find((t) => t.address === terminal && t.name === nome && t.created_ms !== null && t.created_ms === created_ms);
  if (t) return <Tela key={`${terminal} ${created_ms}`} t={t} api={api} />;
  // Antes de o motor dele dizer quem tem, quem falta na lista pode só não ter chegado. O do Dux não espera a lista do Herdr.
  if (doDux ? motor?.lido : semHerdr || (terminais && herdrLido)) return <p className="bloco" role="status">Este agente não existe mais. Feche este bloco.</p>;
  return <p className="bloco">{doDux ? motor?.erro ?? "Abrindo…" : herdrCaiu ? "Reconectando…" : "Abrindo…"}</p>;
}
