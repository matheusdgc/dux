/** Abrir um líder: os times que cada projeto tem montados e o pedido ao núcleo, um por vez para a janela inteira. */
import { invoke } from "@tauri-apps/api/core";
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useArranjo } from "../blocos/Arranjo";
import { SEM_CONEXAO } from "../blocos/comum";
import { lideresVivos, pastaDe } from "../regras/espera";
import { leaderStart, leaderTarget, norm, type AlvoLider } from "../regras/painel";
import { pastaNaTela } from "../regras/organizacoes";
import { comSemLider, semLider } from "../regras/projetos";
import type { Time } from "../regras/times";
import { semHerdrNoPC, voltando } from "../regras/volta";
import type { Equipe, LiderAberto, NovoLider, Terminal } from "../tipos";
import { useDux, useTodosTimes } from "./useDux";

/** Um líder que a pessoa mandou abrir. */
interface Mandado {
  /** A `chaveDoAlvo`. */
  chave: string;
  /** O projeto onde ele fica, por `norm`; numa frente, o que a contém. */
  projeto: string;
  /** "CTO de horta" */
  lider: string;
}
interface Resultado extends Mandado {
  alvo: AlvoLider<Terminal>;
  /** Por que não abriu. */
  motivo?: string;
  /** O que o rodapé diz, se nada mais na tela diz. */
  recado?: string;
  /** O terminal que não foi aberto, para não tomar o lugar da pessoa. */
  terminal?: { terminal: string; nome: string; created_ms: number | null };
}

interface AbrirLider {
  /** Os projetos do Dux, com o `team.md` de cada um. Os da última leitura que deu certo. */
  equipes: Equipe[];
  /** Nenhuma leitura deu certo ainda. */
  lendo: boolean;
  /** Por que a última não deu. */
  naoLeu?: string;
  reler(): void;
  abrindo?: Mandado;
  /** O do último pedido, se ainda há o que dizer dele. */
  resultado?: Resultado;
  dispensar(): void;
  /** Por que não dá para abrir nenhum agora. */
  motivo?: string;
  /** `de`: o projeto, como está na tela. Verdadeiro quando um líder novo abriu, com a `tarefa`. Um que já estava aberto só é mostrado. */
  abrir(alvo: AlvoLider<Terminal>, de: string, tarefa: string): Promise<boolean>;
}

const Contexto = createContext<AbrirLider | null>(null);

export const chaveDoAlvo = ({ folder, kind, front }: AlvoLider<Terminal>) => `${norm(folder)}|${kind}|${front}`;

/** "CTO" ou "líder de Vendas". */
export const quem = (kind: string, front: string) => (kind === "lider" ? `líder de ${front}` : kind.toUpperCase());
/** "CTO de horta" ou, com a pasta de cima, "CTO de site, em clienteB,": o começo de uma frase. */
const sujeito = (lider: string) => (lider.includes(", em ") ? `${lider},` : lider);
export const naoAbriu = ({ lider, motivo }: Resultado) => `O ${sujeito(lider)} não abriu: ${motivo}`;

const NENHUMA: Equipe[] = [];

/** Diz se o foco ainda está onde a pessoa clicou: longe dali, o terminal que acabou de abrir tomaria o lugar dela. */
function deOndeEsta() {
  const botao = document.activeElement, bloco = botao?.closest(".bloco, nav");
  return () => {
    const agora = document.activeElement as HTMLElement | null;
    // O botão some se o líder aparece antes da resposta, e `useFocoQueFica` leva o foco a um item, nunca a um controle.
    return botao?.isConnected ? agora === botao : agora === document.body || (!!bloco?.contains(agora) && agora!.tabIndex < 0);
  };
}

export function AbrirLiderProvider({ children }: { children: ReactNode }) {
  const { conhecidos, terminais, conexao, motor, herdrLido, volta, agora } = useDux();
  const { abrirBloco } = useArranjo();
  const [lidas, setLidas] = useState<Equipe[]>();
  const [naoLeu, setNaoLeu] = useState<string>();
  const [abrindo, setAbrindo] = useState<Mandado>();
  const [resultado, setResultado] = useState<Resultado>();
  const leitura = useRef(0), trava = useRef(false);

  const reler = useCallback(() => {
    const esta = ++leitura.current;
    const seForAUltima = (fazer: () => void) => { if (esta === leitura.current) fazer(); };
    // Uma que falha não apaga a anterior: a próxima vem com o foco da janela.
    invoke<Equipe[]>("equipes").then(
      (lidas) => seForAUltima(() => { setLidas(lidas); setNaoLeu(undefined); }),
      (e) => seForAUltima(() => setNaoLeu(String(e))),
    );
  }, []);
  // Um líder que abre ou fecha pode ter montado o time.
  const mudou = JSON.stringify([conhecidos, lideresVivos(terminais ?? []).map((t) => [t.address, t.created_ms, pastaDe(t)]).sort()]);
  useEffect(reler, [reler, mudou]);
  useEffect(() => {
    window.addEventListener("focus", reler);
    return () => window.removeEventListener("focus", reler);
  }, [reler]);

  const semHerdr = semHerdrNoPC({ conexao, motor, terminais });
  const motivo = conexao?.ok === false && !semHerdr ? `${SEM_CONEXAO}.`
    : !semHerdr && (!conexao || !terminais || !herdrLido) ? "Conectando ao Herdr…"
    // O núcleo recusaria: ligado, um líder novo não vai ao Herdr sem a pessoa saber.
    : motor?.ligado && motor.erro ? motor.erro
    : motor?.lido === false && !motor.erro ? "Ligando o motor do Dux…"
    : !semHerdr && voltando(volta, agora) ? "Espere os líderes voltarem."
    : undefined;

  // O time ganhou um líder: o que não abriu antes já não interessa, nem se ele fechar depois.
  if (resultado?.motivo) {
    const { folder = "", kind = "", front } = resultado.alvo;
    if (leaderTarget(terminais ?? [], folder, { kind, front }, kind, front).open) setResultado(undefined);
  }

  const abrir = useCallback(async (alvo: AlvoLider<Terminal>, de: string, tarefa: string) => {
    const { folder, kind, front = "", parent } = alvo;
    // Na hora, sem esperar o React: o segundo clique de um duplo pediria outro.
    if (motivo || trava.current || !folder || !kind) return false;
    trava.current = true;
    const mandado = { chave: chaveDoAlvo(alvo), projeto: norm(parent ?? folder), lider: `${quem(kind, front)} de ${de}` };
    setAbrindo(mandado);
    setResultado(undefined);
    const caixa = document.querySelector<HTMLDialogElement>("dialog[open]"), noLugar = deOndeEsta();
    const { stem, prompt } = leaderStart(kind, folder, tarefa.trim(), front, parent);
    // Quem fechou a caixa já faz outra coisa.
    const saiu = () => !!caixa && !caixa.open;
    const pedido: NovoLider = { pasta: parent ?? folder, sub: parent ? folder.split("/").pop()! : null, tipo: kind as NovoLider["tipo"], frente: front, nome: stem, mensagem: prompt };
    try {
      const { terminal, nome, created_ms, ja_aberto } = await invoke<LiderAberto>("abrir_lider", { pedido });
      const mostra = !saiu() && noLugar(), naoFoi = ja_aberto && !!tarefa.trim();
      caixa?.close();
      if (mostra) abrirBloco("terminal", { terminal, nome, created_ms });
      if (!mostra || naoFoi) {
        const recado = naoFoi ? `O ${sujeito(mandado.lider)} já estava aberto. A primeira tarefa não foi enviada.` : `${sujeito(mandado.lider).replace(/^l/, "L")} aberto`;
        setResultado({ ...mandado, alvo, recado, terminal: mostra ? undefined : { terminal, nome, created_ms } });
      }
      return !ja_aberto;
    } catch (e) {
      const falha = { ...mandado, alvo, motivo: String(e) };
      setResultado({ ...falha, recado: saiu() ? naoAbriu(falha) : undefined });
      return false;
    } finally {
      trava.current = false;
      setAbrindo(undefined);
    }
  }, [motivo, abrirBloco]);

  const dispensar = useCallback(() => setResultado(undefined), []);
  const valor = useMemo(() => ({ equipes: lidas ?? NENHUMA, lendo: !lidas, naoLeu, reler, abrindo, resultado, dispensar, motivo, abrir }), [lidas, naoLeu, reler, abrindo, resultado, dispensar, motivo, abrir]);
  return createElement(Contexto, { value: valor }, children);
}

export function useAbrirLider(): AbrirLider {
  const abrir = useContext(Contexto);
  if (!abrir) throw new Error("useAbrirLider só funciona dentro do AbrirLiderProvider");
  return abrir;
}

/** Os times da organização da tela e os de todas (`todos`), com os que estão montados e sem líder: a lista de Times e a árvore do menu. */
export function useTimesDaTela(): { times: Time[] | null; todos: Time[] | null } {
  const { terminais, leuTudo, tirados, pastas, orgs } = useDux();
  const { equipes } = useAbrirLider();
  const lidos = useTodosTimes();
  return useMemo(() => {
    // Um time sem líder na lista pode ter o dele no motor que ainda não disse quem tem.
    const todos = lidos && (leuTudo ? comSemLider(lidos, semLider(equipes, terminais ?? [], tirados, pastas)) : lidos);
    return { times: todos && todos.filter((t) => pastaNaTela(t.pasta, orgs)), todos };
  }, [lidos, equipes, terminais, leuTudo, tirados, pastas, orgs]);
}
