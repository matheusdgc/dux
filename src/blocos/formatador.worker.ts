/** Lê um texto fora da tela, que recebe só o que desenhar. */
import { lerTexto } from "./formatador";

self.onmessage = ({ data }: MessageEvent<string>) => self.postMessage(lerTexto(data));
self.postMessage("pronto");
