/// <reference types="vitest/config" />
import { defaultClientConditions, defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react()],
  // O markdown também roda num worker, e a versão "browser" de uma dependência dele usa `document`.
  resolve: { conditions: ["worker", ...defaultClientConditions] },
  build: {
    // A CSP só aceita arquivos do app: um logo ou uma fonte dentro de um `data:` não apareceria.
    assetsInlineLimit: 0,
    // O WebView2 se atualiza sozinho. Num alvo mais velho, o `light-dark()` seria trocado e o bloco Terminal perderia o escuro dele.
    cssTarget: "chrome123",
  },
  test: { environment: "jsdom", setupFiles: "tests/preparo.ts", testTimeout: 15_000 },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
