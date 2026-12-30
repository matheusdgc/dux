import { expect, test } from "vitest";
import type * as Painel from "../../src/regras/painel";

/** Os casos de `dux-herdr/tests/lideres.mjs`, para rodar contra o `team.js` do Herdr e o porte do Dux. */
export function casos(m: typeof Painel) {
  test("líderes pelo template, pelo nome e pela frente", () => {
    expect(m.leaderKind({ template: "cmo" })).toBe("CMO");
    expect(m.leaderKind({ name: "cmo-padaria" }), "voltou sem template depois de reiniciar").toBe("CMO");
    expect(m.leaderKind({ name: "cto-loja" })).toBe("CTO");
    expect(m.leaderKind({ template: "claude-dev", name: "x-redator-claude" })).toBe(null);
    expect(m.isCto({ template: "cmo" })).toBe(true);
    expect(m.leaderKind({ template: "lider", labels: { "herdr.frente": "Jurídico e Contratos" } })).toBe("Jurídico e Contratos");
    expect(m.leaderKind({ name: "lider-loja" }), "sem rótulo nem template").toBe("Líder");
    expect(m.leaderKind({ name: "lider-loja-back-claude", parent: "t1" }), "papel não é líder").toBe(null);
  });

  test("ordem das fases", () => {
    const fases = (...a: Parameters<typeof m.phases>) => m.phases(...a).map((p) => p[0]);
    expect(fases([{ role: "revisor", phase: "Revisão" }, { role: "redator", phase: "Criação" }, { role: "estrategia", phase: "Estratégia" }]))
      .toEqual(["Estratégia", "Criação", "Revisão"]);
    expect(fases([{ role: "rev", phase: "Revisão" }, { role: "pro", phase: "Prospecção" }, { role: "prop", phase: "Proposta" }], [],
      ["Prospecção", "Proposta", "Revisão"])).toEqual(["Prospecção", "Proposta", "Revisão"]);
    expect(fases([{ role: "revisor", phase: "Revisão" }, { role: "estrategia", phase: "Estratégia" }], [], ["Revisão", "Estratégia"]),
      "frente livre: a ordem dela vale até para fases da lista fixa").toEqual(["Revisão", "Estratégia"]);
    expect(fases([{ role: "r", phase: "Revisão" }, { role: "d", phase: "Dados" }, { role: "c", phase: "Construção" }, { role: "p", phase: "Produto" }], [], ["Dados"]),
      "fora da ordem: segue a ordem fixa").toEqual(["Dados", "Produto", "Construção", "Revisão"]);
    expect(m.runOrder({ etapas: ["Dados"], fases: null }), "CTO/CMO: sem ordem própria").toEqual([]);
    expect(m.runOrder({ etapas: [], fases: ["A", "B"] })).toEqual(["A", "B"]);
    expect(m.runOrder({ etapas: ["B"], fases: ["A", "B"] })).toEqual(["B"]);
  });

  test("como um líder começa", () => {
    const s = m.leaderStart("cmo", "G:/Marcas/Padaria Ção", "");
    expect(s.template).toBe("cmo");
    expect(s.stem).toBe("cmo-padaria-cao");
    expect(s.prompt).toMatch(/CMO da marca em G:\/Marcas\/Padaria Ção/);
    expect(s.prompt).toMatch(/Sua marca/);
    expect(m.leaderStart("cto", "C:/p", "fazer X").prompt).toMatch(/CTO do projeto em C:\/p.*fazer X/);
    const l = m.leaderStart("lider", "C:/Empresa/Vendas", "", "Vendas");
    expect(l.template).toBe("lider");
    expect(l.stem).toBe("lider-vendas");
    expect(l.prompt).toMatch(/líder da frente Vendas em C:\/Empresa\/Vendas/);
    expect(l.prompt).toMatch(/Sua frente/);
    expect(m.leaderStart("lider", "C:/Empresa/Jurídico", "", "Jurídico").stem, "sem acento no nome do terminal").toBe("lider-juridico");
  });

  test("a frente de um team.md", () => {
    expect(m.frontOfTeam(null)).toBe(null);
    expect(m.frontOfTeam("# Projeto\nsem frontmatter")).toEqual({ kind: "cto" });
    expect(m.frontOfTeam("---\narea: marketing\n---\n# Marca")).toEqual({ kind: "cmo" });
    expect(m.frontOfTeam("---\r\nfrente: Vendas\r\narea: vendas\r\n---\r\n")).toEqual({ kind: "lider", front: "Vendas" });
    expect(m.frontOfTeam("---\narea: financeiro\n---\n")).toEqual({ kind: "lider", front: "Financeiro" });
    expect(m.frontOfTeam("\uFEFF---\r\nfrente: Vendas\r\n---\r\n"), "team.md com BOM").toEqual({ kind: "lider", front: "Vendas" });
    expect(m.frontOfTeam('---\nfrente: "Vendas: B2B"\n---\n'), "aspas saem do nome").toEqual({ kind: "lider", front: "Vendas: B2B" });
    expect(m.frontOfTeam("---\nfrente: Marketing\narea: marketing\n---\n"), "frente livre chamada Marketing").toEqual({ kind: "lider", front: "Marketing" });
  });

  test("tamanho da tarefa na linha do papel", () => {
    expect(m.sizeText({ pedido: "leve", efetivo: "leve" })).toBe("leve");
    expect(m.sizeText({ pedido: "leve", efetivo: "medio" })).toBe("médio · subiu de leve");
    expect(m.sizeText({ pedido: "pesado", efetivo: "pesado" })).toBe("pesado");
    expect(m.sizeText(null)).toBe(null);
    expect(m.sizeText({ pedido: "leve", efetivo: "leve" }, "codex"), "outro agente fez a tarefa: o tamanho do Claude não vale").toBe(null);
    expect(m.sizeText({ pedido: "leve", efetivo: "leve" }, "claude")).toBe("leve");
  });

  test("terminal escondido: o espaço da pasta dele ou o aberto", () => {
    const sps = [{ id: "sA", folder: "C:\\Repos\\loja", active: false }, { id: "sB", folder: "C:\\Outro", active: true }];
    const pns = [{ pane: "p1", terminal: "t1", tab: "x" }];
    expect(m.placeFor({ address: "t1", cwd: "C:/Repos/loja" }, pns, sps), "já tem aba: só foca").toBe(null);
    expect(m.placeFor({ address: "t2", cwd: "C:/Repos/loja/sub" }, pns, sps), "pasta dentro do espaço").toBe("sA");
    expect(m.placeFor({ address: "t2", cwd: "c:\\repos\\LOJA" }, pns, sps), "barras e maiúsculas não importam").toBe("sA");
    expect(m.placeFor({ address: "t2", cwd: "C:/Repos/lojinha" }, pns, sps), "prefixo sem barra não é a pasta: vai para o aberto").toBe("sB");
    expect(m.placeFor({ address: "t2", cwd: "D:/x" }, pns, []), "sem espaço nenhum: nada a fazer").toBe(null);
    expect(m.placeFor(undefined, pns, sps), "terminal que sumiu").toBe(null);
  });

  test("tarefas delegadas hoje, por tamanho", () => {
    const meia = new Date(2026, 11, 17).getTime() / 1000, agora = meia + 10 * 3600;
    const tam = (efetivo: string, em: number) => ({ tamanho: { pedido: efetivo, efetivo, em } });
    const rr = [{ roles: [tam("leve", meia + 60), tam("medio", meia + 120), tam("leve", meia - 60), {}] },
      { roles: [tam("leve", meia + 3600), tam("pesado", meia + 7200)] }];
    expect(m.sizeSummary(rr, agora)).toBe("Hoje: 2 leve · 1 médio · 1 pesado");
    expect(m.sizeSummary([{ roles: [tam("medio", meia + 1)] }], agora), "só os tamanhos que apareceram").toBe("Hoje: 1 médio");
    expect(m.sizeSummary(rr, agora + 86400), "nada hoje: sem linha").toBe(null);
    expect(m.sizeSummary([], agora)).toBe(null);
  });

  test("vários times no mesmo projeto: cada frente na sua pasta", () => {
    const cto = { address: "t1", name: "cto-loja", template: "cto", state: "live", labels: { "herdr.project": "C:/x/loja" } };
    const cmo = { address: "t2", name: "cmo-loja", template: "cmo", state: "live", labels: { "herdr.project": "C:/x/loja/marketing" } };
    const T = m.leaderTarget;
    expect(T([], "C:/x/loja", null, "cmo"), "pasta livre").toEqual({ folder: "C:/x/loja", kind: "cmo", front: "", label: "criar CMO" });
    expect(T([], "C:/x/loja", { kind: "cto" }, "cmo"), "team.md de dev: CMO na subpasta")
      .toEqual({ folder: "C:/x/loja/marketing", kind: "cmo", front: "", label: "criar CMO em marketing/", parent: "C:/x/loja" });
    expect(T([cto], "C:/x/loja", null, "cmo").folder, "CTO vivo sem team.md ainda: CMO na subpasta").toBe("C:/x/loja/marketing");
    expect(T([cto], "C:/x/loja", { kind: "cto" }, "cto").open, "o mesmo time abre o líder que já existe").toBe(cto);
    expect(T([cto, cmo], "C:/x/loja", { kind: "cto" }, "cmo").open, "o CMO da subpasta abre em vez de criar outro").toBe(cmo);
    expect(T([cto, cmo], "C:/x/loja", { kind: "cto" }, "cto").open, "o CMO não esconde o CTO").toBe(cto);
    expect(T([], "G:/Marcas/Padaria", { kind: "cmo" }, "cmo").folder, "pasta de marca continua do CMO").toBe("G:/Marcas/Padaria");
    expect(T([], "C:/x/loja", { kind: "cto" }, "lider", ""), "frente livre sem nome espera").toEqual({ wait: true });
    expect(T([], "C:/x/loja", { kind: "lider", front: "Vendas" }, "lider", "").folder, "pasta da frente usa o nome do team.md").toBe("C:/x/loja");
    expect(T([cto], "C:/x/loja", { kind: "cto" }, "lider", "Vendas Sul").label).toBe("criar líder de Vendas Sul em vendas-sul/");
    const sub = m.leaderStart("cmo", "C:/x/loja/marketing", "", "", "C:/x/loja");
    expect(sub.stem, "o nome vem do projeto, não de marketing/").toBe("cmo-loja");
    expect(sub.prompt).toMatch(/dentro de C:\/x\/loja/);
  });

  test("o que o Dux usa para dizer onde o líder abre", () => {
    const T = m.leaderTarget, JARDIM = "C:/x/jardim";
    expect(T([], JARDIM, null, "cto"), "pasta livre").toEqual({ folder: JARDIM, kind: "cto", front: "", label: "criar CTO" });
    expect(T([], JARDIM, { kind: "cmo" }, "cto"), "pasta de outra frente: o CTO vai para dev/")
      .toEqual({ folder: `${JARDIM}/dev`, kind: "cto", front: "", label: "criar CTO em dev/", parent: JARDIM });
    expect(T([], `${JARDIM}/`, m.frontOfTeam("\uFEFF---\r\narea: marketing\r\n---\r\n"), "lider", " Jurídico e Ação "), "frente livre com acento, team.md com BOM")
      .toEqual({ folder: `${JARDIM}/juridico-e-acao`, kind: "lider", front: "Jurídico e Ação", label: "criar líder de Jurídico e Ação em juridico-e-acao/", parent: `${JARDIM}/` });
    const cmo = { address: "t2", name: "cmo-jardim", template: "cmo", state: "live", labels: { "herdr.project": `${JARDIM}/marketing` } };
    expect(T([cmo], JARDIM, { kind: "cto" }, "cto"), "líder vivo só na subpasta: a pasta é do time dela").toEqual({ folder: JARDIM, kind: "cto", front: "", label: "criar CTO" });
    expect(T([{ ...cmo, state: "exited" }], JARDIM, { kind: "cto" }, "cmo").parent, "um que fechou não conta").toBe(JARDIM);
    const sul = m.leaderStart("lider", `${JARDIM}/juridico-e-acao`, "rever os contratos", "Jurídico e Ação", JARDIM);
    expect(sul.stem).toBe("lider-jardim");
    expect(sul.prompt).toMatch(/frente Jurídico e Ação em .*dentro de C:\/x\/jardim.*rever os contratos/);
  });
}
