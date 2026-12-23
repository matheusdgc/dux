/** Tenta um relatório fora da tela. Só responde se dá: quem formata para mostrar é a tela. */
import { daParaFormatar } from "./formatador";

self.onmessage = ({ data }: MessageEvent<string>) => self.postMessage(daParaFormatar(data));
self.postMessage("pronto");
