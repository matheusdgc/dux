import { expect, test } from "vitest";
import { citar, INICIAL, MAXIMO_DE_RAMOS, normalizar, TODOS, type Aparencia } from "./aparencia";

const escolhida: Aparencia = {
  tema: "escuro", destaque: "outra", letra: "outra", tamanho: "muito-maior", espaco: "folgado", cantos: "redondos", movimento: "reduzido", terminal: "18",
  cor: "#12ab9f", nomeDaLetra: "Georgia", mapaParados: false, mapaModelos: false,
  menuFoco: true, menuRecolhido: true, menuFechados: ["telas", "limites"], ramosFechados: ["c:/projetos/loja|CTO|cto-loja", "login"],
};

test("o que foi guardado volta igual, também depois de ir e vir do arquivo", () => {
  expect(normalizar(JSON.parse(JSON.stringify(escolhida)))).toEqual(escolhida);
});

test("sem nada guardado, ou com outra coisa no lugar, é a inicial", () => {
  for (const nada of [undefined, null, 7, "escuro", [], {}]) expect(normalizar(nada)).toEqual(INICIAL);
});

test.each(Object.keys(INICIAL) as (keyof Aparencia)[])("um valor desconhecido em %s volta só ele ao inicial", (campo) => {
  for (const estranho of ["neon", "", 7, null, {}, "toString"]) {
    if (campo === "nomeDaLetra" && typeof estranho === "string" && estranho) continue;   // qualquer nome serve
    const esperado = { ...escolhida, [campo]: INICIAL[campo] };
    // "Outra" sem a cor ou sem o nome não quer dizer nada.
    if (campo === "cor") esperado.destaque = INICIAL.destaque;
    if (campo === "nomeDaLetra") esperado.letra = INICIAL.letra;
    expect(normalizar({ ...escolhida, [campo]: estranho }), String(estranho)).toEqual(esperado);
  }
});

test.each(["mapaParados", "mapaModelos"] as const)("%s, do Mapa, vem ligado, e não é um ajuste da Aparência", (campo) => {
  expect(INICIAL[campo]).toBe(true);
  expect(TODOS).not.toContain(campo);
});

test("o menu vem inteiro e aberto, não é da Aparência, e um grupo que esta versão não tem é ignorado", () => {
  expect([INICIAL.menuFoco, INICIAL.menuRecolhido, INICIAL.menuFechados]).toEqual([false, false, []]);
  for (const campo of ["menuFoco", "menuRecolhido", "menuFechados"]) expect(TODOS).not.toContain(campo);
  expect(normalizar({ menuFechados: ["times", "flows", 7, null, "telas", "times"] }).menuFechados).toEqual(["telas", "times"]);
});

test("dos ramos fechados do menu, só os textos, uma vez cada, e os mais novos: os de tarefas que acabaram não se acumulam", () => {
  expect(TODOS).not.toContain("ramosFechados");
  expect(normalizar({ ramosFechados: ["a", 7, null, "b", "a", ""] }).ramosFechados).toEqual(["a", "b"]);
  const muitos = Array.from({ length: MAXIMO_DE_RAMOS + 5 }, (_, i) => `t${i}`);
  const lidos = normalizar({ ramosFechados: muitos }).ramosFechados;
  expect([lidos.length, lidos[0], lidos[MAXIMO_DE_RAMOS - 1]]).toEqual([MAXIMO_DE_RAMOS, "t5", muitos[muitos.length - 1]]);
});

test("um arquivo que ainda traz a forma dos cartões perde só ela", () => {
  const lida = normalizar({ forma: "linhas", tema: "escuro" });
  expect(lida).toEqual({ ...INICIAL, tema: "escuro" });
  expect(lida).not.toHaveProperty("forma");
});

test("um campo que esta versão não conhece é ignorado", () => {
  expect(normalizar({ ...escolhida, brilho: "alto" })).toEqual(escolhida);
});

test("o nome de uma letra entra no CSS como um texto só", () => {
  expect(citar("Segoe UI")).toBe('"Segoe UI"');
  const ruim = 'x"; } body { display: none } \\ \n';
  document.body.style.fontFamily = `${citar(ruim)}, serif`;
  expect(citar(ruim).slice(1, -1)).not.toMatch(/["\n]|\\(?![0-9a-f]+ )/);
  expect(document.body.style.length).toBe(1);
  expect(document.body.style.display).toBe("");
});
