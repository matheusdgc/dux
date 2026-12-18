// Testes do dux-agentes (o arquivo vivo em ~/.config/herdr-app/mods/dux-agentes): o selo de status nas linhas de cima.
// Rode: node tests/agentes.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert";

const src = readFileSync(process.env.USERPROFILE + "/.config/herdr-app/mods/dux-agentes/main.js", "utf8");
const stubs = "const View=class{},div=()=>null,image=()=>null,svg=()=>null,v_flex=()=>null,h_flex=()=>null;" +
  "const agents=()=>[],terminals=()=>[],panes=()=>[],focused=()=>null,spaces=()=>[],run=()=>{},theme=()=>({}),shared=()=>null," +
  "setShared=()=>{},setAgentOrder=()=>{},openOverlay=()=>{},closeOverlay=()=>{},props=()=>null,window=()=>null,layout=()=>null;\n";
const m = await import("data:text/javascript," + encodeURIComponent(stubs + src.replace(/^import .*$/gm, "")));

// "Needs you" uma vez só: na linha do terminal parado. Aberta, a linha de cima não repete o de um filho que aparece embaixo;
// recolhida, mostra (o filho está escondido). Os outros status seguem iguais.
assert.equal(m.parentBadge("blocked", true, ["blocked", "working"]), null, "aberto: o filho já mostra");
assert.equal(m.parentBadge("blocked", false, ["blocked"]), "blocked", "recolhido: o aviso sobe");
assert.equal(m.parentBadge("blocked", true, ["working"]), "blocked", "o próprio líder parado: mostra");
assert.equal(m.parentBadge("working", true, ["working"]), "working");
assert.equal(m.parentBadge("blocked", true, []), "blocked", "sem filhos: mostra");
console.log("agentes ok");
