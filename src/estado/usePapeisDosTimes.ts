/** Os papéis de cada time, que só o Mapa mostra, e a única coisa que ele grava: a fila de modelos de um papel. */
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { aLer } from "../regras/mapa";
import type { PapeisDoTime, PapeisLidos, PapelDoTime } from "../tipos";
import { useDux, useTodosTimes } from "./useDux";

/** Um papel novo é um arquivo, e nada avisa que ele chegou. */
const RELEITURA = 30_000;

type Fila = PapelDoTime["fila"];
/** Uma fila que o núcleo já gravou e a leitura ainda não trouxe. */
interface Gravada {
  fila: Fila;
  /** As que uma leitura atrasada ainda pode trazer. */
  velhas: Fila[];
  /** A primeira leitura pedida depois dela. */
  vez: number;
  releu?: boolean;
}

export const iguais = (a: Fila, b: Fila) => JSON.stringify(a) === JSON.stringify(b);
/** O arquivo de um papel comum é o mesmo em todos os times. */
const arquivoDe = (pasta: string, { role, comum }: PapelDoTime) => (comum ? role : `${pasta}|${role}`);
/** `undefined`: esta leitura não o trouxe. */
const filaEm = ({ times }: PapeisLidos, arquivo: string) =>
  times.filter((t) => !t.erro).flatMap((t) => t.papeis.filter((p) => arquivoDe(t.pasta, p) === arquivo))[0]?.fila;

/** `lidos`: os últimos bons de cada time, `null` antes da primeira leitura. `erro`: o da leitura inteira. */
export function usePapeisDosTimes(aVista: boolean): {
  lidos: PapeisLidos | null;
  erro: string | null;
  reler(): void;
  /** `false`: a fila não é mais a de `papel`, nada foi gravado, e `lidos` já é o de agora. Rejeita com o motivo se não gravou. */
  mudar(pasta: string, papel: PapelDoTime, para: string[] | null): Promise<boolean>;
} {
  const { terminais } = useDux();
  // De todas as organizações: trocar a da tela não lê nada de novo.
  const times = useTodosTimes();
  const [lidos, setLidos] = useState<PapeisLidos | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const bons = useRef(new Map<string, PapeisDoTime>());
  const pedidas = useRef(0), chegou = useRef(0);
  const crus = useRef<PapeisLidos | null>(null);
  const gravadas = useRef(new Map<string, Gravada>());
  const pedido = terminais && JSON.stringify(aLer(times ?? [], terminais));

  const mostrar = useCallback(() => {
    const times = crus.current?.times.map((t) => ({ ...t, papeis: t.papeis.map((p) => {
      const gravada = gravadas.current.get(arquivoDe(t.pasta, p));
      return gravada ? { ...p, fila: gravada.fila } : p;
    }) }));
    setLidos(crus.current && { ...crus.current, times: times! });
  }, []);

  const ler = useCallback(async (): Promise<PapeisLidos | null> => {
    if (!pedido) return null;
    const vez = ++pedidas.current;
    try {
      const novos = await invoke<PapeisLidos>("papeis_dos_times", JSON.parse(pedido));
      // Uma mais nova já chegou.
      if (vez < chegou.current) return novos;
      chegou.current = vez;
      const times = novos.times.map((t) => {
        const chave = `${t.pasta}|${t.tipo}`;
        // Uma frente livre não tem papéis globais: sem eles, a lista dela está inteira.
        if (!t.erro && (!novos.erro_globais || t.tipo === "lider")) bons.current.set(chave, t);
        return { ...(bons.current.get(chave) ?? t), erro: t.erro };
      });
      crus.current = { ...novos, times, principais: { ...crus.current?.principais, ...novos.principais } };
      let atrasada = false;
      for (const [arquivo, gravada] of gravadas.current) {
        const fila = filaEm(novos, arquivo);
        if (vez < gravada.vez || fila === undefined) continue;
        // O núcleo pode ter juntado o pedido a uma leitura que começou antes: a segunda tira a dúvida.
        if (!gravada.releu && gravada.velhas.some((velha) => iguais(velha, fila))) atrasada = gravada.releu = true;
        else gravadas.current.delete(arquivo);
      }
      mostrar();
      setErro(null);
      if (atrasada) void lerAgora.current();
      return novos;
    } catch (e) {
      if (vez >= chegou.current) {
        chegou.current = vez;
        setErro(String(e));
      }
      return null;
    }
  }, [pedido, mostrar]);
  /** Quem espera uma gravação lê os times de quando ela acaba. */
  const lerAgora = useRef(ler);
  useEffect(() => {
    lerAgora.current = ler;
  }, [ler]);
  const reler = useCallback(() => void ler(), [ler]);

  const mudar = useCallback(async (pasta: string, papel: PapelDoTime, para: Fila) => {
    const { role, comum, fila: de } = papel, arquivo = arquivoDe(pasta, papel);
    let gravou: boolean;
    try {
      gravou = await invoke<boolean>("mudar_fila", { pasta, papel: role, comum, de, para });
    } catch (e) {
      void lerAgora.current();
      throw e;
    }
    if (gravou) {
      const velhas = [...(gravadas.current.get(arquivo)?.velhas ?? []), de].filter((velha) => !iguais(velha, para));
      gravadas.current.set(arquivo, { fila: para, velhas, vez: pedidas.current + 1 });
      mostrar();
      void lerAgora.current();
      return true;
    }
    const novos = await lerAgora.current();
    if (novos && iguais(filaEm(novos, arquivo) ?? null, de)) await lerAgora.current();
    return false;
  }, [mostrar]);

  useEffect(() => {
    if (!aVista) return;
    reler();
    const relogio = setInterval(reler, RELEITURA);
    return () => clearInterval(relogio);
  }, [aVista, reler]);

  return { lidos, erro, reler, mudar };
}
