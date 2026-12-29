/** Abrir um líder: os times que cada projeto tem montados e o pedido ao núcleo, um por vez para a janela inteira. */
import { invoke } from "@tauri-apps/api/core";
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useArranjo } from "../blocos/Arranjo";
import { SEM_CONEXAO } from "../blocos/comum";
import { lideresVivos, pastaDe } from "../regras/espera";
import { leaderStart, norm, type AlvoLider } from "../regras/painel";
import { comSemLider, semLider } from "../regras/projetos";
import type { Time } from "../regras/times";
import { voltando } from "../regras/volta";
import type { Equipe, LiderAberto, NovoLider, Terminal } from "../tipos";
import { useDux, useTimes } from "./useDux";

interface AbrirLider {
  /** Os projetos do Dux, com o `team.md` de cada um. Os da última leitura que deu certo. */
  equipes: Equipe[];
  reler(): void;
  /** A `chaveDoAlvo` do líder que está abrindo. */
  abrindo: string | null;
  /** `chaveDoAlvo` → por que o último clique não abriu. */
  erro: Record<string, string>;
  /** Por que não dá para abrir nenhum agora. */
  motivo?: string;
  /** Verdadeiro quando um líder novo abriu, com a `tarefa`. Um que já estava aberto só é mostrado. */
  abrir(alvo: AlvoLider<Terminal>, tarefa: string): Promise<boolean>;
}

const Contexto = createContext<AbrirLider | null>(null);

export const chaveDoAlvo = ({ folder, kind, front }: AlvoLider<Terminal>) => `${norm(folder)}|${kind}|${front}`;

/** Onde o terminal que acabou de abrir tomaria o lugar de quem já faz outra coisa. */
const ocupada = () => !!document.querySelector("dialog[open]") || !!document.activeElement?.matches("textarea, input:not([type=checkbox], [type=radio])");

export function AbrirLiderProvider({ children }: { children: ReactNode }) {
  const { conhecidos, terminais, conexao, volta, agora } = useDux();
  const { abrirBloco } = useArranjo();
  const [equipes, setEquipes] = useState<Equipe[]>([]);
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const [erro, setErro] = useState<Record<string, string>>({});
  const leitura = useRef(0), trava = useRef(false);

  const reler = useCallback(() => {
    const esta = ++leitura.current;
    // Uma que falha não apaga a anterior: a próxima vem com o foco da janela.
    invoke<Equipe[]>("equipes").then((lidas) => { if (esta === leitura.current) setEquipes(lidas); }, () => {});
  }, []);
  // Um líder que abre ou fecha pode ter montado o time.
  const mudou = JSON.stringify([conhecidos, lideresVivos(terminais ?? []).map((t) => [t.address, t.created_ms, pastaDe(t)]).sort()]);
  useEffect(reler, [reler, mudou]);
  useEffect(() => {
    window.addEventListener("focus", reler);
    return () => window.removeEventListener("focus", reler);
  }, [reler]);

  const motivo = conexao?.ok === false ? `${SEM_CONEXAO}.`
    : !conexao || !terminais ? "Conectando ao Herdr…"
    : voltando(volta, agora) ? "Espere os líderes voltarem."
    : undefined;

  const abrir = useCallback(async (alvo: AlvoLider<Terminal>, tarefa: string) => {
    const { folder, kind, front = "", parent } = alvo;
    // Na hora, sem esperar o React: o segundo clique de um duplo pediria outro.
    if (motivo || trava.current || !folder || !kind) return false;
    trava.current = true;
    setAbrindo(chaveDoAlvo(alvo));
    setErro({});
    const caixa = document.querySelector<HTMLDialogElement>("dialog[open]");
    const { stem, prompt } = leaderStart(kind, folder, tarefa.trim(), front, parent);
    const pedido: NovoLider = { pasta: parent ?? folder, sub: parent ? folder.split("/").pop()! : null, tipo: kind as NovoLider["tipo"], frente: front, nome: stem, mensagem: prompt };
    try {
      const { terminal, nome, created_ms, ja_aberto } = await invoke<LiderAberto>("abrir_lider", { pedido });
      caixa?.close();
      if (!ocupada()) abrirBloco("terminal", { terminal, nome, created_ms });
      return !ja_aberto;
    } catch (e) {
      setErro({ [chaveDoAlvo(alvo)]: String(e) });
      return false;
    } finally {
      trava.current = false;
      setAbrindo(null);
    }
  }, [motivo, abrirBloco]);

  const valor = useMemo(() => ({ equipes, reler, abrindo, erro, motivo, abrir }), [equipes, reler, abrindo, erro, motivo, abrir]);
  return createElement(Contexto, { value: valor }, children);
}

export function useAbrirLider(): AbrirLider {
  const abrir = useContext(Contexto);
  if (!abrir) throw new Error("useAbrirLider só funciona dentro do AbrirLiderProvider");
  return abrir;
}

/** Os de `useTimes`, com os que estão montados e sem líder: a lista de Times e a árvore do menu. */
export function useTimesDaTela(): Time[] | null {
  const { terminais, tirados } = useDux();
  const { equipes } = useAbrirLider();
  const times = useTimes();
  return useMemo(() => times && comSemLider(times, semLider(equipes, terminais ?? [], tirados)), [times, equipes, terminais, tirados]);
}
