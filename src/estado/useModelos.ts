/** O que se sabe dos modelos para dizer se cada um começaria uma tarefa agora. Só o Mapa usa. */
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Sabido } from "../regras/modelos";
import type { Conferidos, Modelo } from "../tipos";
import { useDux } from "./useDux";

/** `templates`: os das filas à vista. `reler` lê também a lista de modelos e confere os que não estão em nenhuma. */
export function useModelos(aVista: boolean, templates: string[]): Sabido & { erroModelos: string | null; reler(): void } {
  const { limites, agora } = useDux();
  const [conferidos, setConferidos] = useState<Conferidos | null>(null);
  const [modelos, setModelos] = useState<Modelo[] | null>(null);
  const [erroModelos, setErroModelos] = useState<string | null>(null);
  const atual = useRef({ aVista, templates });
  const conferindo = useRef(false), outraVez = useRef<string[] | null>(null);
  const usados = [...templates].sort().join(" ");

  /** Pode levar 15 s: o que muda enquanto uma roda vai numa só, depois dela. */
  const conferir = useCallback(async (tambem: string[] = []) => {
    const { aVista, templates } = atual.current;
    const quais = [...new Set([...templates, ...tambem])];
    if (!aVista || !quais.length) return;
    if (conferindo.current) {
      outraVez.current = [...(outraVez.current ?? []), ...tambem];
      return;
    }
    conferindo.current = true;
    const novos = await invoke<Conferidos>("conferir_modelos", { templates: quais }).catch(() => null);
    conferindo.current = false;
    // Vazio: o disco não respondeu, e vale a de antes.
    if (novos && Object.keys(novos.modelos).length) setConferidos((antes) => ({ ...novos, modelos: { ...antes?.modelos, ...novos.modelos } }));
    const faltou = outraVez.current;
    outraVez.current = null;
    if (faltou) void conferir(faltou);
  }, []);
  const lerModelos = useCallback(() => {
    invoke<Modelo[]>("modelos").then((lidos) => {
      setModelos(lidos);
      setErroModelos(null);
    }, (e) => setErroModelos(String(e)));
  }, []);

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
    uso: limites?.uso ?? null, conferidos, modelos, agora: agora / 1000, erroModelos,
    reler: () => {
      lerModelos();
      void conferir((modelos ?? []).filter((m) => !m.removed).map((m) => m.template));
    },
  };
}
