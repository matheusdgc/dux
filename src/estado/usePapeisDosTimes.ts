/** Os papéis de cada time, que só o Mapa mostra. */
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { aLer } from "../regras/mapa";
import type { PapeisDoTime, PapeisLidos } from "../tipos";
import { useDux, useTimes } from "./useDux";

/** Um papel novo é um arquivo, e nada avisa que ele chegou. */
const RELEITURA = 30_000;

/** `lidos`: os últimos bons de cada time, `null` antes da primeira leitura. `erro`: o da leitura inteira. */
export function usePapeisDosTimes(aVista: boolean): { lidos: PapeisLidos | null; erro: string | null; reler(): void } {
  const { terminais } = useDux();
  const times = useTimes();
  const [lidos, setLidos] = useState<PapeisLidos | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const bons = useRef(new Map<string, PapeisDoTime>());
  const pedidas = useRef(0), chegou = useRef(0);
  const pedido = terminais && JSON.stringify(aLer(times ?? [], terminais));

  const reler = useCallback(() => {
    if (!pedido) return;
    const vez = ++pedidas.current;
    /** Se nenhuma mais nova já chegou. */
    const receber = (usar: () => void) => {
      if (vez < chegou.current) return;
      chegou.current = vez;
      usar();
    };
    invoke<PapeisLidos>("papeis_dos_times", JSON.parse(pedido)).then((novos) => receber(() => {
      const times = novos.times.map((t) => {
        const chave = `${t.pasta}|${t.tipo}`;
        // Uma frente livre não tem papéis globais: sem eles, a lista dela está inteira.
        if (!t.erro && (!novos.erro_globais || t.tipo === "lider")) bons.current.set(chave, t);
        return { ...(bons.current.get(chave) ?? t), erro: t.erro };
      });
      setLidos((antes) => ({ ...novos, times, principais: { ...antes?.principais, ...novos.principais } }));
      setErro(null);
    }), (e) => receber(() => setErro(String(e))));
  }, [pedido]);

  useEffect(() => {
    if (!aVista) return;
    reler();
    const relogio = setInterval(reler, RELEITURA);
    return () => clearInterval(relogio);
  }, [aVista, reler]);

  return { lidos, erro, reler };
}
