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

// Nem o que está à vista: tudo.
globalThis.IntersectionObserver ??= class {
  constructor(private aoMudar: (vistos: { target: Element; isIntersecting: boolean }[]) => void) {}
  observe(target: Element) { this.aoMudar([{ target, isIntersecting: true }]); }
  unobserve() {}
  disconnect() {}
} as unknown as typeof IntersectionObserver;

// O jsdom não sabe o tema do Windows: claro.
if (typeof window !== "undefined") globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;

// O jsdom não desenha: nunca há nada em ponto nenhum.
if (typeof window !== "undefined") document.elementFromPoint ??= () => null;

// Nem anima.
if (typeof window !== "undefined") Element.prototype.getAnimations ??= () => [];

// O xterm mede cores e letras num canvas, que o jsdom não tem, e sabe seguir sem ele.
if (typeof window !== "undefined") HTMLCanvasElement.prototype.getContext = () => null;

// Nem tem a caixa: `showModal`, com o Esc e o foco que volta a quem a abriu.
if (typeof window !== "undefined") {
  const antes = new WeakMap<HTMLDialogElement, Element | null>();
  HTMLDialogElement.prototype.showModal ??= function () {
    antes.set(this, document.activeElement);
    this.open = true;
    this.addEventListener("keydown", (e) => { if (e.key === "Escape") this.close(); });
  };
  HTMLDialogElement.prototype.close ??= function () {
    if (!this.open) return;
    this.open = false;
    (antes.get(this) as HTMLElement | null)?.focus();
    queueMicrotask(() => this.dispatchEvent(new Event("close")));
  };
}
