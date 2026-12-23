import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Nesta ordem: ao desmontar, a tela ainda desfaz as assinaturas do Tauri falso.
afterEach(() => {
  cleanup();
  if (typeof window !== "undefined") clearMocks();   // a paridade roda sem janela
  vi.useRealTimers();
});

// O jsdom não mede nada, então o dockview só precisa que exista.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// O jsdom não sabe o tema do Windows: claro.
if (typeof window !== "undefined") globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;

// O jsdom não desenha: nunca há nada em ponto nenhum.
if (typeof window !== "undefined") document.elementFromPoint ??= () => null;

// O xterm mede cores e letras num canvas, que o jsdom não tem, e sabe seguir sem ele.
if (typeof window !== "undefined") HTMLCanvasElement.prototype.getContext = () => null;
