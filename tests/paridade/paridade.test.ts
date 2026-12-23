// @vitest-environment node
// @ts-expect-error o projeto não tem @types/node
import { existsSync, readFileSync } from "node:fs";
// @ts-expect-error o projeto não tem @types/node
import { homedir } from "node:os";
import { describe, test } from "vitest";
import * as painel from "../../src/regras/painel";
import { casos } from "./casos-lideres";

const VIVO = `${homedir()}/.config/herdr-app/mods/orquestracao/team.js`;

describe("painel.ts do Dux", () => casos(painel));

if (existsSync(VIVO)) {
  // Como no lideres.mjs: os imports de "herdr" viram dependências falsas.
  const fonte = "const shared=()=>null,setShared=()=>{},hc=async()=>({});\n"
    + readFileSync(VIVO, "utf8").replace(/^import .*$/gm, "");
  const vivo = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(fonte)}`);
  describe("team.js vivo do Herdr", () => casos(vivo));
} else {
  test("team.js vivo do Herdr", (ctx) => ctx.skip("o painel do Herdr não está instalado neste PC"));
}
