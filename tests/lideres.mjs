// Testes do team.js do painel (o arquivo vivo em ~/.config/herdr-app/mods/orquestracao): líderes (CTO, CMO) e fases.
// Rode: node tests/lideres.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert";

const src = readFileSync(process.env.USERPROFILE + "/.config/herdr-app/mods/orquestracao/team.js", "utf8");
const m = await import("data:text/javascript," + encodeURIComponent(
  "const shared=()=>null,setShared=()=>{},hc=async()=>({});\n" + src.replace(/^import .*$/gm, "")));

assert.equal(m.leaderKind({ template: "cmo" }), "CMO");
assert.equal(m.leaderKind({ name: "cmo-padaria" }), "CMO", "voltou sem template depois de reiniciar");
assert.equal(m.leaderKind({ name: "cto-loja" }), "CTO");
assert.equal(m.leaderKind({ template: "claude-dev", name: "x-redator-claude" }), null);
assert.ok(m.isCto({ template: "cmo" }));
assert.deepEqual(m.phases([{ role: "revisor", phase: "Revisão" }, { role: "redator", phase: "Criação" }, { role: "estrategia", phase: "Estratégia" }]).map((p) => p[0]),
  ["Estratégia", "Criação", "Revisão"]);
const s = m.leaderStart("cmo", "G:/Marcas/Padaria Ção", "");
assert.equal(s.template, "cmo");
assert.equal(s.stem, "cmo-padaria-cao");
assert.match(s.prompt, /CMO da marca em G:\/Marcas\/Padaria Ção/);
assert.match(s.prompt, /Sua marca/);
assert.match(m.leaderStart("cto", "C:/p", "fazer X").prompt, /CTO do projeto em C:\/p.*fazer X/);
assert.equal(m.leaderKind({ template: "lider", labels: { "herdr.frente": "Jurídico e Contratos" } }), "Jurídico e Contratos");
assert.equal(m.leaderKind({ name: "lider-loja" }), "Líder", "sem rótulo nem template");
assert.equal(m.leaderKind({ name: "lider-loja-back-claude", parent: "t1" }), null, "papel não é líder");
const l = m.leaderStart("lider", "C:/Empresa/Vendas", "", "Vendas");
assert.equal(l.template, "lider"); assert.equal(l.stem, "lider-vendas");
assert.match(l.prompt, /líder da frente Vendas em C:\/Empresa\/Vendas/); assert.match(l.prompt, /Sua frente/);
assert.equal(m.frontOfTeam(null), null);
assert.deepEqual(m.frontOfTeam("# Projeto\nsem frontmatter"), { kind: "cto" });
assert.deepEqual(m.frontOfTeam("---\narea: marketing\n---\n# Marca"), { kind: "cmo" });
assert.deepEqual(m.frontOfTeam("---\r\nfrente: Vendas\r\narea: vendas\r\n---\r\n"), { kind: "lider", front: "Vendas" });
assert.deepEqual(m.frontOfTeam("---\narea: financeiro\n---\n"), { kind: "lider", front: "Financeiro" });
assert.deepEqual(m.frontOfTeam("\uFEFF---\r\nfrente: Vendas\r\n---\r\n"), { kind: "lider", front: "Vendas" }, "team.md com BOM");
assert.deepEqual(m.frontOfTeam('---\nfrente: "Vendas: B2B"\n---\n'), { kind: "lider", front: "Vendas: B2B" }, "aspas saem do nome");
assert.deepEqual(m.frontOfTeam("---\nfrente: Marketing\narea: marketing\n---\n"), { kind: "lider", front: "Marketing" }, "frente livre chamada Marketing");
assert.deepEqual(m.phases([{ role: "rev", phase: "Revisão" }, { role: "pro", phase: "Prospecção" }, { role: "prop", phase: "Proposta" }], [],
  ["Prospecção", "Proposta", "Revisão"]).map((p) => p[0]), ["Prospecção", "Proposta", "Revisão"]);
assert.deepEqual(m.phases([{ role: "revisor", phase: "Revisão" }, { role: "estrategia", phase: "Estratégia" }], [], ["Revisão", "Estratégia"]).map((p) => p[0]),
  ["Revisão", "Estratégia"], "frente livre: a ordem dela vale até para fases da lista fixa");
assert.deepEqual(m.phases([{ role: "r", phase: "Revisão" }, { role: "d", phase: "Dados" }, { role: "c", phase: "Construção" }, { role: "p", phase: "Produto" }], [], ["Dados"]).map((p) => p[0]),
  ["Dados", "Produto", "Construção", "Revisão"], "fora da ordem: segue a ordem fixa");
assert.deepEqual(m.runOrder({ etapas: ["Dados"], fases: null }), [], "CTO/CMO: sem ordem própria");
assert.deepEqual(m.runOrder({ etapas: [], fases: ["A", "B"] }), ["A", "B"]);
assert.deepEqual(m.runOrder({ etapas: ["B"], fases: ["A", "B"] }), ["B"]);
assert.equal(m.leaderStart("lider", "C:/Empresa/Jurídico", "", "Jurídico").stem, "lider-juridico", "sem acento no nome do terminal");
// Tamanho da tarefa na linha do papel.
assert.equal(m.sizeText({ pedido: "leve", efetivo: "leve" }), "leve");
assert.equal(m.sizeText({ pedido: "leve", efetivo: "medio" }), "médio · subiu de leve");
assert.equal(m.sizeText({ pedido: "pesado", efetivo: "pesado" }), "pesado");
// Terminal escondido (sem aba): o clique põe ele numa aba antes de focar, no espaço da pasta dele ou no aberto.
const sps = [{ id: "sA", folder: "C:\\Repos\\loja", active: false }, { id: "sB", folder: "C:\\Outro", active: true }];
const pns = [{ pane: "p1", terminal: "t1", tab: "x" }];
assert.equal(m.placeFor({ address: "t1", cwd: "C:/Repos/loja" }, pns, sps), null, "já tem aba: só foca");
assert.equal(m.placeFor({ address: "t2", cwd: "C:/Repos/loja/sub" }, pns, sps), "sA", "pasta dentro do espaço");
assert.equal(m.placeFor({ address: "t2", cwd: "c:\\repos\\LOJA" }, pns, sps), "sA", "barras e maiúsculas não importam");
assert.equal(m.placeFor({ address: "t2", cwd: "C:/Repos/lojinha" }, pns, sps), "sB", "prefixo sem barra não é a pasta: vai para o aberto");
assert.equal(m.placeFor({ address: "t2", cwd: "D:/x" }, pns, []), null, "sem espaço nenhum: nada a fazer");
assert.equal(m.placeFor(undefined, pns, sps), null, "terminal que sumiu");
// Resumo de economia: as tarefas delegadas hoje (desde a meia-noite local), por tamanho.
const meia = new Date(2026, 11, 17).getTime() / 1000, agora = meia + 10 * 3600;
const rr = [{ roles: [{ tamanho: { efetivo: "leve", em: meia + 60 } }, { tamanho: { efetivo: "medio", em: meia + 120 } }, { tamanho: { efetivo: "leve", em: meia - 60 } }, {}] },
  { roles: [{ tamanho: { efetivo: "leve", em: meia + 3600 } }, { tamanho: { efetivo: "pesado", em: meia + 7200 } }] }];
assert.equal(m.sizeSummary(rr, agora), "Hoje: 2 leve · 1 médio · 1 pesado");
assert.equal(m.sizeSummary([{ roles: [{ tamanho: { efetivo: "medio", em: meia + 1 } }] }], agora), "Hoje: 1 médio", "só os tamanhos que apareceram");
assert.equal(m.sizeSummary(rr, agora + 86400), null, "nada hoje: sem linha");
assert.equal(m.sizeSummary([], agora), null);
assert.equal(m.sizeText(null), null);
assert.equal(m.sizeText({ pedido: "leve", efetivo: "leve" }, "codex"), null, "outro agente fez a tarefa: o tamanho do Claude não vale");
assert.equal(m.sizeText({ pedido: "leve", efetivo: "leve" }, "claude"), "leve");

// Vários times no mesmo projeto: cada frente na sua pasta (a do projeto se estiver livre, senão uma subpasta).
{
  const cto = { address: "t1", name: "cto-loja", template: "cto", state: "live", labels: { "herdr.project": "C:/x/loja" } };
  const cmo = { address: "t2", name: "cmo-loja", template: "cmo", state: "live", labels: { "herdr.project": "C:/x/loja/marketing" } };
  const T = m.leaderTarget;
  assert.deepEqual(T([], "C:/x/loja", null, "cmo"), { folder: "C:/x/loja", kind: "cmo", front: "", label: "criar CMO" }, "pasta livre");
  assert.deepEqual(T([], "C:/x/loja", { kind: "cto" }, "cmo"),
    { folder: "C:/x/loja/marketing", kind: "cmo", front: "", label: "criar CMO em marketing/", parent: "C:/x/loja" }, "team.md de dev: CMO na subpasta");
  assert.equal(T([cto], "C:/x/loja", null, "cmo").folder, "C:/x/loja/marketing", "CTO vivo sem team.md ainda: CMO na subpasta");
  assert.equal(T([cto], "C:/x/loja", { kind: "cto" }, "cto").open, cto, "o mesmo time abre o líder que já existe");
  assert.equal(T([cto, cmo], "C:/x/loja", { kind: "cto" }, "cmo").open, cmo, "o CMO da subpasta abre em vez de criar outro");
  assert.equal(T([cto, cmo], "C:/x/loja", { kind: "cto" }, "cto").open, cto, "o CMO não esconde o CTO");
  assert.deepEqual(T([], "G:/Marcas/Padaria", { kind: "cmo" }, "cmo").folder, "G:/Marcas/Padaria", "pasta de marca continua do CMO");
  assert.deepEqual(T([], "C:/x/loja", { kind: "cto" }, "lider", ""), { wait: true }, "frente livre sem nome espera");
  assert.equal(T([], "C:/x/loja", { kind: "lider", front: "Vendas" }, "lider", "").folder, "C:/x/loja", "pasta da frente usa o nome do team.md");
  assert.deepEqual(T([cto], "C:/x/loja", { kind: "cto" }, "lider", "Vendas Sul").label, "criar líder de Vendas Sul em vendas-sul/");
  const sub = m.leaderStart("cmo", "C:/x/loja/marketing", "", "", "C:/x/loja");
  assert.equal(sub.stem, "cmo-loja", "o nome vem do projeto, não de marketing/");
  assert.match(sub.prompt, /dentro de C:\/x\/loja/);
}
console.log("lideres ok");
