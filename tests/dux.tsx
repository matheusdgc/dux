/** O `DuxProvider` montado com o Tauri falso e um relógio parado em `AGORA`, para os testes de `src/estado`. */
import { act, render } from "@testing-library/react";
import { StrictMode } from "react";
import { vi } from "vitest";
import { DuxProvider, useDux, useTodosTimes, type Dux } from "../src/estado/useDux";
import type { Time } from "../src/regras/times";
import type { Terminal } from "../src/tipos";
import { terminal } from "./exemplos";
import type { nucleoFalso } from "./nucleo";

export const AGORA = 1_766_400_000_000;

export const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", status: "working", ...t });
export const front = (t: Partial<Terminal> = {}) => terminal({ address: "t2", name: "login-front-claude", status: "working", ...t });
export const lado = (t: Partial<Terminal> = {}) => terminal({ address: "t3", name: "ajudante", parent: "t1", turn: 0, ...t });
export const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

export let dux: Dux;
export let times: Time[] | null;
function Ver() {
  dux = useDux();
  times = useTodosTimes();
  return null;
}
/** O provider com dois blocos dentro. */
export async function montar(responderDepois: Record<string, number> = {}) {
  const tela = render(<StrictMode><DuxProvider responderDepois={responderDepois}><Ver /><Ver /></DuxProvider></StrictMode>);
  await passar(0);
  return tela;
}
export const chaves = () => dux.itens.map((i) => i.chave);

export const lidas = (nucleo: ReturnType<typeof nucleoFalso>) => nucleo.de("ler_tela").length;
export const janela = (estado: DocumentVisibilityState) => act(async () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(estado);
  document.dispatchEvent(new Event("visibilitychange"));
});
