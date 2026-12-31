/** As peças que os blocos dividem. */
import { invoke } from "@tauri-apps/api/core";
import { Icone, type NomeDoIcone } from "./Icone";
import { Component, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useDux, type Dux } from "../estado/useDux";
import { corDoProjeto } from "../regras/projetos";
import { doMotorDoDux, dosAgentes, semMotor } from "../regras/volta";
import type { Terminal } from "../tipos";
import "./bloco.css";

/** `aria-disabled` em vez de `disabled`, que tiraria o foco do botão que a pessoa acabou de usar. */
export function Botao({ nome, de, preso, porque, escreve, principal, quieto, icone, expandido, aoClicar }: {
  nome: string;
  /** A quem o botão se refere, para quem não vê o item em volta. */
  de: string;
  preso?: boolean;
  /** O `id` do texto que explica o botão, ou por que ele está `preso`. */
  porque?: string;
  /** Ver `useCliqueCerto`, no Esperando você. */
  escreve?: boolean;
  /** Um por vez: a resposta que o agente recomendou, ou o envio de um campo. */
  principal?: boolean;
  /** Sem fundo nem contorno: abre ou adia, e pesa menos que o que está em volta. */
  quieto?: boolean;
  /** No lugar do texto, que só leitores de tela e o mouse em cima dizem: um botão com texto não tem ícone. */
  icone?: NomeDoIcone;
  expandido?: boolean;
  aoClicar(): void;
}) {
  return (
    <button type="button" aria-label={`${nome}: ${de}`} title={icone && nome} aria-disabled={preso} aria-describedby={porque} aria-expanded={expandido} data-escreve={escreve} data-principal={principal || undefined} data-quieto={quieto || undefined} data-so-icone={icone && true} onClick={() => preso || aoClicar()}>
      {icone ? <Icone nome={icone} /> : nome}
    </button>
  );
}

/** Copiar com um clique, e o que dizer ao lado logo depois. `copiou`: "Copiado" ou "Copiada". */
export function useCopia(texto: string, copiou: string) {
  const [copia, setCopia] = useState<string>();
  useEffect(() => {
    if (!copia) return;
    const relogio = setTimeout(() => setCopia(undefined), 1500);
    return () => clearTimeout(relogio);
  }, [copia]);
  const copiar = () => {
    // Sem sair antes, o mesmo texto não seria dito de novo nem ganharia mais tempo.
    setCopia(undefined);
    return navigator.clipboard.writeText(texto).then(() => setCopia(copiou), () => setCopia("Não copiou"));
  };
  return { copia, copiar };
}

/** O que acompanha a rolagem tem a altura do texto e da largura: quem rola precisa saber, em `nome`, quanto ele cobre. */
export function useAlturaPresa(caixa: RefObject<HTMLElement | null>, nome: string) {
  useLayoutEffect(() => {
    const presa = caixa.current!;
    const altura = new ResizeObserver(() => {
      const rola = presa.parentElement!, foco = document.activeElement!;
      rola.style.setProperty(nome, `${presa.offsetHeight}px`);
      // Ele pode nascer em cima do botão que a pessoa acabou de clicar.
      const dela = presa.getBoundingClientRect(), dele = foco.getBoundingClientRect();
      if (foco !== rola && rola.contains(foco) && !presa.contains(foco) && dele.top < dela.bottom && dele.bottom > dela.top) foco.scrollIntoView({ block: "nearest" });
    });
    altura.observe(presa, { box: "border-box" });
    return () => altura.disconnect();
  }, [caixa, nome]);
}

/** O estado escrito, com a cor dele no CSS. */
export const Estado = ({ texto }: { texto: string }) => <span className="estado" data-estado={texto.toLowerCase()}>{texto}</span>;

const ICONES: [NomeDoIcone, RegExp][] = [
  ["roda", /^(rodando|trabalhando|refazendo|em revisão|voltando…|abrindo…)$/],
  ["espera", /^espera(ndo)? você$/],
  ["certo", /^entreg(ou|ue)$/],
  ["erro", /^(falhou|não enviado|reprovou|bloqueou|parou sem entregar|entregou e .+)$/],
  ["fila", /^(na fila|aguardando|agendada)$/],
];

/** O ícone de um estado escrito, com as palavras de `Estado`, que fica ao lado. Um que não está na tabela tem o de `senao`, ou fica sem: um ícone errado mentiria. */
export function IconeDoEstado({ estado, senao }: { estado: string; senao?: NomeDoIcone }) {
  const nome = ICONES.find(([, serve]) => serve.test(estado.toLowerCase()))?.[0] ?? senao;
  const [antes, setAntes] = useState({ nome, entregou: false });
  // Só quem viu o anel girar o vê fechar: um certo que já aparece pronto não se mexe.
  if (antes.nome !== nome) setAntes({ nome, entregou: antes.nome === "roda" && nome === "certo" });
  const icone = useRef<HTMLSpanElement>(null);
  // Com a marca, a linha que sai da vista e volta fecharia o anel de novo. Sem animação (fora da vista ou com menos
  // movimento), ela sai antes de aparecer; `finished` rejeita quando a linha some no meio.
  useLayoutEffect(() => {
    if (!antes.entregou) return;
    void Promise.allSettled(icone.current!.getAnimations({ subtree: true }).map((a) => a.finished))
      .then(() => setAntes((agora) => (agora === antes ? { ...antes, entregou: false } : agora)));
  }, [antes]);
  return nome && <span ref={icone} className="icone-do-estado" data-icone={nome} data-entregou={antes.entregou || undefined}><Icone nome={nome} /></span>;
}

/** O estado numa forma só, no fim da linha. `escrito`: as palavras já estão nela, e não se dizem de novo. */
export const Sinal = ({ estado, escrito }: { estado: string; escrito?: boolean }) => (
  <span className="sinal" title={estado}><IconeDoEstado estado={estado} senao={estado === "não voltou" ? "erro" : "parado"} />{!escrito && <span className="so-leitor">, {estado}</span>}</span>
);

/** Os estados de um líder sem o agente: escritos no lugar do modelo, que ele não tem. */
const SEM_MODELO = /^(não voltou|voltando…|abrindo…|não avisa o estado|líder fechado|sem líder)$/;
/**
 * Um líder ou um papel numa linha só, no menu e em Times: o nome, o modelo e o sinal. Sem lugar, o modelo some antes de
 * o nome ser cortado; "fechado" não, porque o sinal dele é o de quem está parado. `terminal`: no lugar do modelo, o que separa dois líderes iguais, e esse só some se ele espera a pessoa: aí o lugar é do nome do projeto, e o `title` diz o terminal. `como`: onde cabe um título.
 */
export function UmaLinha({ children, estado, modelo, terminal, conta, inteiro, como: Tag = "span" }: { children: ReactNode; estado: string; modelo?: string; terminal?: string; conta?: ReactNode; /** O nome quebra a linha em vez de ser cortado. */ inteiro?: boolean; como?: "span" | "div" }) {
  const espera = estado === "esperando você", sem = SEM_MODELO.test(estado), virgula = <><span className="so-leitor">,</span> </>;
  return (
    <>
      <Tag className="uma-linha" data-fica={(!!terminal && !espera) || estado === "líder fechado" || undefined} data-inteiro={inteiro || undefined}>
        <Tag className="quem-e">{children}{espera && <>{" "}<Estado texto="espera você" /></>}</Tag>
        {(terminal ?? modelo) && <span className="com-que">{virgula}{terminal ?? modelo}</span>}
        {sem && <span className="com-que">{virgula}<Estado texto={estado.replace("líder ", "")} /></span>}
      </Tag>
      {conta}
      <Sinal estado={estado} escrito={espera || sem} />
    </>
  );
}

/** O estado do líder de um time, por `estadoLider`. O anel é só de quem ainda vem: os outros estados dele ficam escritos. */
export const EstadoDoLider = ({ texto }: { texto: string }) => <>{texto.endsWith("…") && <IconeDoEstado estado={texto} />}<Estado texto={texto} /></>;

/** O botão de um líder que não voltou, com o motivo se ele falhar. `de`: o time. Fica, preso, enquanto o líder volta: sumir levaria o foco. */
export function TrazerLider({ lider, de }: { lider: Terminal; de: string }) {
  const { ctx, conexao, retomando, naoVoltou, retomarLider } = useDux();
  const id = useId(), semConexao = conexao?.ok === false;
  const estado = ctx.semAgente?.get(lider.address), trazendo = retomando.has(lider.address), motivo = naoVoltou[lider.address];
  if (!estado || (estado !== "não voltou" && !trazendo)) return null;
  return (
    <>
      <Botao nome="Trazer de volta" de={`o líder, ${de}`} escreve preso={trazendo || semConexao} porque={semConexao ? id : undefined} aoClicar={() => void retomarLider(lider)} />
      {semConexao && <p id={id} className="menor nao-voltou">{SEM_CONEXAO}.</p>}
      {motivo && <p role="alert" className="menor nao-voltou">{motivo}</p>}
    </>
  );
}

/** O quadrado com a cor do projeto. O nome dele vem ao lado. */
export function LetraDoProjeto({ pasta, nome }: { pasta: string; nome: string }) {
  const { conhecidos } = useDux();
  return <span className="letra-do-projeto" style={{ background: `var(--projeto-${corDoProjeto(pasta, conhecidos)})` }} aria-hidden="true">{[...nome][0]?.toUpperCase()}</span>;
}

/** O número à vista e, para leitores de tela, com o que ele conta. `depois`: a palavra que quem vê lê ao lado dele. */
export function Contagem({ n, um, varios, espera, depois }: { n: number; um: string; varios: string; espera?: boolean; depois?: string }) {
  if (!n) return null;
  return (
    <>
      <span className="conta" data-espera={espera} aria-hidden="true">{n}</span>
      {depois && <small aria-hidden="true">{depois}</small>}
      <span className="so-leitor">, {n} {n === 1 ? um : varios}</span>
    </>
  );
}

/** Ao lado do que chegou depois da última visita. */
export const Novo = () => <><span className="novo">Novo</span>{" "}</>;

/** Uma falha, com "Tentar de novo" se há o que tentar. `saida`: o que mais a pessoa pode fazer. */
export function Aviso({ titulo, erro, tentar, saida }: { titulo: string; erro: string | null; tentar?(): void; saida?: string }) {
  const [tentando, setTentando] = useState(false);
  // O mesmo erro de novo não traz evento: o próprio botão mostra que o clique valeu.
  useEffect(() => {
    if (!tentando) return;
    const relogio = setTimeout(() => setTentando(false), 3000);
    return () => clearTimeout(relogio);
  }, [tentando]);
  return (
    <div role="alert">
      <p className="titulo">{titulo}</p>
      {saida && <p>{saida}</p>}
      {erro && <p>{erro}</p>}
      {tentar && (
        <Botao
          nome={tentando ? "Tentando de novo…" : "Tentar de novo"}
          de={titulo}
          preso={tentando}
          aoClicar={() => {
            setTentando(true);
            tentar();
          }}
        />
      )}
    </div>
  );
}

/** Um link que não abriu, com o endereço à vista para a pessoa copiar. */
export const AvisoDoLink = ({ endereco, erro }: { endereco: string; erro: string }) => (
  <div role="alert">
    <p className="titulo">Não deu para abrir o link. Copie o endereço e abra no navegador.</p>
    <p>{endereco}</p>
    <p>{erro}</p>
  </div>
);

/** Segura um erro ao desenhar o que está dentro: sem isto, o React apaga a janela inteira. */
export class Amparo extends Component<{ falhou(erro: string, tentar: () => void): ReactNode; children: ReactNode }, { erro?: string }> {
  state: { erro?: string } = {};
  static getDerivedStateFromError(e: unknown) {
    return { erro: String(e) };
  }
  render() {
    const { erro } = this.state;
    return erro === undefined ? this.props.children : this.props.falhou(erro, () => this.setState({ erro: undefined }));
  }
}

const pedir = (qual: string) => () => void invoke("tentar_de_novo", { qual });
export const SEM_CONEXAO = "Sem conexão com o Herdr";
export const SEM_MOTOR = "Sem conexão com o motor do Dux";
/** O que dizer quando o motor deste endereço não responde. */
export const semResposta = (address: string) => (doMotorDoDux(address) ? SEM_MOTOR : SEM_CONEXAO);
export const ultimoEstado = (dux: Dux) => `O estado ${dosAgentes(dux)} é o último que se sabia.`;
export const perguntasVoltam = (dux: Dux) => `As perguntas ${dosAgentes(dux)} voltam quando a conexão voltar.`;
/** Quando o que ainda não existe aparece na tela. */
export const aoAbrirUm = ({ motor }: Dux) => `quando um líder abre${motor?.ligado ? "" : " no Herdr"}.`;
/** Qual dos dois motores não responde. `perguntas`: o bloco mostra as dos agentes. */
export function SemConexao({ perguntas }: { perguntas?: boolean }) {
  const dux = useDux(), { conexao, motor, herdrCaiu } = dux, doDux = semMotor(dux);
  return (
    <>
      {herdrCaiu && <Aviso titulo={SEM_CONEXAO} erro={conexao!.erro} tentar={lerDeNovo.conexao} />}
      {/* Ele tenta de novo sozinho. */}
      {doDux && <Aviso titulo={SEM_MOTOR} erro={motor!.erro} />}
      {perguntas && (herdrCaiu || doDux) && <p>{perguntasVoltam(dux)}</p>}
    </>
  );
}

/** O "Tentar de novo" do que o núcleo lê. */
export const lerDeNovo = { conexao: pedir("conexao"), tarefas: pedir("tarefas"), limites: pedir("limites"), pausas: pedir("pausas") };
