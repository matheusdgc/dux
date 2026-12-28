/** O que se sabe dos modelos para dizer se cada um começaria uma tarefa agora. Só o Mapa usa. */
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Sabido } from "../regras/modelos";
import type { Conferidos, Modelo } from "../tipos";
import { useDux } from "./useDux";

const cadastrados = (lista: Modelo[] | null) => (lista ?? []).filter((m) => !m.removed).map((m) => m.template);

/** `templates`: os das filas à vista. `reler` lê também a lista de modelos e confere os que não estão em nenhuma. */
export function useModelos(aVista: boolean, templates: string[]): Sabido & {
  erroModelos: string | null;
  conferindo: boolean;
  /** Os que a última conferência de cada um não trouxe. */
  semResposta: string[];
  reler(): void;
} {
  const { limites, agora } = useDux();
  const [conferidos, setConferidos] = useState<Conferidos | null>(null);
  const [modelos, setModelos] = useState<Modelo[] | null>(null);
  const [erroModelos, setErroModelos] = useState<string | null>(null);
  const atual = useRef({ aVista, templates });
  const [conferindo, setConferindo] = useState(false);
  const [semResposta, setSemResposta] = useState<string[]>([]);
  const rodando = useRef(false), outraVez = useRef(false);
  /** Os que não estão em nenhuma fila e esperam a próxima conferência. */
  const outros = useRef<string[]>([]);
  /** Os cadastrados que o último `reler` já pediu; `null` até ele. */
  const pedidos = useRef<string[] | null>(null);
  const usados = [...templates].sort().join(" ");

  /** Pode levar 35 s: o que muda enquanto uma roda vai numa só, depois dela. */
  const conferir = useCallback(async () => {
    const { aVista, templates } = atual.current;
    const quais = [...new Set([...templates, ...outros.current])];
    if (!aVista || !quais.length) return;
    if (rodando.current) {
      outraVez.current = true;
      return;
    }
    outros.current = [];
    rodando.current = true;
    setConferindo(true);
    const novos = await invoke<Conferidos>("conferir_modelos", { templates: quais }).catch(() => null);
    rodando.current = false;
    setConferindo(false);
    setSemResposta((antes) => [...antes.filter((t) => !quais.includes(t)), ...quais.filter((t) => !novos?.modelos[t])]);
    // Vazio: o disco não respondeu, e vale a de antes.
    if (novos && Object.keys(novos.modelos).length) setConferidos((antes) => ({ ...novos, modelos: { ...antes?.modelos, ...novos.modelos } }));
    const deNovo = outraVez.current;
    outraVez.current = false;
    if (deNovo) void conferir();
  }, []);
  const lerModelos = useCallback(() => {
    invoke<Modelo[]>("modelos").then((lidos) => {
      setModelos(lidos);
      setErroModelos(null);
      const novos = cadastrados(lidos).filter((t) => pedidos.current && !pedidos.current.includes(t));
      if (!novos.length) return;
      pedidos.current!.push(...novos);
      outros.current.push(...novos);
      void conferir();
    }, (e) => setErroModelos(String(e)));
  }, [conferir]);

  useEffect(() => {
    atual.current = { aVista, templates };
  });
  useEffect(() => void conferir(), [conferir, aVista, usados, limites]);
  const pediu = useRef(false);
  useEffect(() => {
    if (!aVista || pediu.current) return;
    pediu.current = true;
    lerModelos();
  }, [aVista, lerModelos]);

  return {
    uso: limites?.uso ?? null, conferidos, modelos, agora: agora / 1000, erroModelos, conferindo, semResposta,
    reler: () => {
      pedidos.current = cadastrados(modelos);
      outros.current.push(...pedidos.current);
      void conferir();
      lerModelos();
    },
  };
}
