import { act } from "@testing-library/react";
import { vi } from "vitest";
import { lerTexto } from "../src/blocos/formatador";

/** O jsdom não tem Worker. Este responde na hora, com a função de verdade; com `mudo`, só diz o que o teste mandar. */
export function workerFalso({ mudo = false } = {}) {
  const feitos: Falso[] = [];
  class Falso {
    onmessage?: (e: { data: unknown }) => void;
    onerror?: () => void;
    recebidos: string[] = [];
    encerrado = false;
    constructor() {
      feitos.push(this);
      if (!mudo) queueMicrotask(() => this.onmessage?.({ data: "pronto" }));
    }
    postMessage(texto: string) {
      this.recebidos.push(texto);
      if (!mudo) queueMicrotask(() => this.onmessage?.({ data: structuredClone(lerTexto(texto)) }));
    }
    terminate() {
      this.encerrado = true;
    }
    diz = (data: unknown) => act(async () => this.onmessage?.({ data }));
    quebra = () => act(async () => this.onerror?.());
  }
  vi.stubGlobal("Worker", Falso);
  return feitos;
}
