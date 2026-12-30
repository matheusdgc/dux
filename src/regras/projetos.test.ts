import { describe, expect, test } from "vitest";
import { terminal } from "../../tests/exemplos";
import type { Equipe } from "../tipos";
import { alvoDoTime, comSemLider, corDoProjeto, nomeNaCaixa, projetosDaCaixa, semLider } from "./projetos";
import type { Time } from "./times";

const TRES = ["C:/projetos/loja", "C:/projetos/loja/marketing", "C:/projetos/padaria", "C:/projetos/horta"];

test("cada projeto tem a cor da vez em que o Dux o conheceu, e as frentes não contam", () => {
  expect([TRES[0], TRES[2], TRES[3]].map((p) => corDoProjeto(p, TRES))).toEqual([0, 1, 2]);
});

test("uma frente tem a cor do projeto dela, conhecida ou não, e mesmo que tenha chegado antes", () => {
  expect(corDoProjeto("C:/projetos/loja/marketing", TRES)).toBe(0);
  expect(corDoProjeto("C:/projetos/horta/vendas", TRES)).toBe(2);
  expect(corDoProjeto("C:/projetos/loja/marketing", ["C:/projetos/loja/marketing", "C:/projetos/padaria", "C:/projetos/loja"])).toBe(1);
});

test("só a pasta de cima conta: um nome que começa igual é outro projeto", () => {
  expect(corDoProjeto("C:/projetos/loja-2", TRES)).toBe(7);
  expect(corDoProjeto("C:/projetos/loja-2", [...TRES, "C:/projetos/loja-2"])).toBe(3);
});

test("a pasta escrita de outro jeito é a mesma", () => {
  expect(corDoProjeto("c:\\Projetos\\PADARIA\\", TRES)).toBe(1);
  expect(corDoProjeto("C:\\projetos\\Loja\\Marketing", TRES)).toBe(0);
});

test("o nono tem a cor do primeiro", () => {
  const nove = Array.from({ length: 9 }, (_, i) => `C:/projetos/p${i}`);
  expect(nove.map((p) => corDoProjeto(p, nove))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0]);
});

test("as cores de uma mesma lista são calculadas uma vez só", () => {
  let lidas = 0;
  const lista = new Proxy([...TRES], { get: (alvo, chave) => { lidas += Number(chave === "1"); return Reflect.get(alvo, chave); } });
  const uma = corDoProjeto(TRES[2], lista), antes = lidas;
  expect([uma, corDoProjeto(TRES[3], lista), corDoProjeto(TRES[1], lista), lidas - antes]).toEqual([1, 2, 0, 0]);
});

test("um desconhecido tem a última", () => {
  expect(corDoProjeto("C:/projetos/jardim", TRES)).toBe(7);
  expect(corDoProjeto("", TRES)).toBe(7);
  expect(corDoProjeto("C:/projetos/loja", [])).toBe(7);
});

const LOJA = "C:/projetos/loja", JARDIM = "C:/projetos/jardim";
const DEV = "# Loja", MKT = "---\narea: marketing\n---\n# Marca", VENDAS = "---\nfrente: Vendas\n---\n";
const equipe = (pasta: string, time: string | null, existe = true): Equipe => ({ pasta, existe, time, erro: null });
const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", cwd: LOJA });
const cmo = terminal({ address: "t2", name: "cmo-loja", template: "cmo", cwd: `${LOJA}/marketing` });

describe("os times sem líder", () => {
  test("um projeto com time e sem líder daquela frente", () => {
    expect(semLider([equipe(LOJA, DEV), equipe(JARDIM, VENDAS)], [], {})).toEqual([
      { pasta: LOJA, projeto: "loja", tipo: "cto", frente: "", rotulo: "CTO" },
      { pasta: JARDIM, projeto: "jardim", tipo: "lider", frente: "Vendas", rotulo: "Vendas" },
    ]);
    expect(semLider([equipe(LOJA, DEV)], [cto], {})).toEqual([]);
    // Fechou, e o Herdr ainda o tem na lista.
    expect(semLider([equipe(LOJA, DEV)], [{ ...cto, state: "exited" }], {})).toHaveLength(1);
  });

  test("com o CMO vivo, o time do CTO continua sem líder; e a frente leva o nome do projeto junto", () => {
    const equipes = [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT)];
    expect(semLider(equipes, [cmo], {}).map((s) => [s.projeto, s.rotulo])).toEqual([["loja", "CTO"]]);
    expect(semLider(equipes, [cto], {}).map((s) => [s.projeto, s.rotulo])).toEqual([["loja/marketing", "CMO"]]);
  });

  test("um que ainda não tem o agente tem líder", () => {
    expect(semLider([equipe(LOJA, DEV)], [{ ...cto, status: null, turn: 13 }], {})).toEqual([]);
  });

  test("não conta o tirado da lista, o sem team.md nem o da pasta que sumiu", () => {
    expect(semLider([equipe("C:\\projetos\\Loja\\", DEV)], [], { "c:/projetos/loja": 5 })).toEqual([]);
    expect(semLider([equipe(LOJA, null), equipe(JARDIM, null, false)], [], {})).toEqual([]);
  });
});

describe("dois projetos com o mesmo nome", () => {
  const nomes = (...pastas: string[]) => pastas.map((p) => nomeNaCaixa(p, pastas.map((pasta) => equipe(pasta, DEV))));

  test("cada um diz a pasta de cima; quem não se repete fica só com o nome", () => {
    expect(nomes("C:/projetos/clienteA/site", "C:\\projetos\\clienteB\\Site\\", LOJA)).toEqual(["site, em clienteA", "Site, em clienteB", "loja"]);
  });

  test("se a de cima também se repete, sobe até a que os separa", () => {
    expect(nomes("C:/a/cliente/site", "C:/b/cliente/site", "D:/c/outro/site")).toEqual(["site, em a/cliente", "site, em b/cliente", "site, em outro"]);
    expect(nomes("C:/site", "D:/site")).toEqual(["site, em C:", "site, em D:"]);
  });

  test("a frente de cada um leva o nome do projeto junto, e a pasta de cima dele", () => {
    expect(nomes("C:/a/site", "C:/a/site/marketing", "C:/b/site", "C:/b/site/marketing")).toEqual(["site, em a", "site/marketing, em a", "site, em b", "site/marketing, em b"]);
  });

  test("o time sem líder também, mesmo se o outro não tem um time montado", () => {
    const daB = (pastas?: string[]) => semLider([equipe("C:/b/site", DEV)], [], {}, pastas).map((s) => s.projeto);
    expect([daB(), daB(["C:/a/site", "C:/b/site"])]).toEqual([["site"], ["site, em b"]]);
  });
});

describe("onde o líder de um time abre", () => {
  const equipes = [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT), equipe(JARDIM, MKT)];
  const alvo = (pasta: string) => alvoDoTime(semLider(equipes, [], {}).find((s) => s.pasta === pasta)!, equipes);

  test("na pasta dele; e o de uma frente do projeto, pelo projeto, para o nome e o pedido saírem como no painel", () => {
    expect(alvo(LOJA)).toEqual({ folder: LOJA, kind: "cto", front: "", label: "criar CTO" });
    expect(alvo(JARDIM)).toEqual({ folder: JARDIM, kind: "cmo", front: "", label: "criar CMO" });
    expect(alvo(`${LOJA}/marketing`)).toEqual({ folder: `${LOJA}/marketing`, kind: "cmo", front: "", label: "criar CMO em marketing/", parent: LOJA });
  });

  test("na caixa, a frente que a linha do projeto já abre não é outro projeto; uma pasta de dentro com time próprio é", () => {
    expect(projetosDaCaixa(equipes).map((e) => e.pasta)).toEqual([LOJA, JARDIM]);
    const outras = [...equipes, equipe(`${LOJA}/site`, DEV), equipe(`${LOJA}/novo`, null)];
    expect(projetosDaCaixa(outras).map((e) => e.pasta)).toEqual([LOJA, JARDIM, `${LOJA}/site`, `${LOJA}/novo`]);
  });
});

describe("os times da tela com os que estão sem líder", () => {
  const sem = (pasta: string, time: string) => semLider([equipe(pasta, time)], [], {});
  const time = (t: Partial<Time> = {}): Time => ({ chave: "c:/projetos/loja|CTO", nome: "loja (CTO)", projeto: "loja", tipo: "CTO", pasta: LOJA, tiravel: true, cartoes: [], vistas: [], ...t });

  test("o que já tem grupo ganha a vaga nele; o outro entra no fim", () => {
    const daLoja = time(), [vaga] = sem(LOJA, DEV);
    expect(comSemLider([daLoja], [vaga])).toEqual([{ ...daLoja, vaga }]);
    const [doJardim] = sem(JARDIM, VENDAS);
    expect(comSemLider([daLoja], [doJardim])).toEqual([daLoja, {
      chave: "c:/projetos/jardim|Vendas", nome: "jardim (Vendas)", projeto: "jardim", tipo: "Vendas", pasta: JARDIM, tiravel: true, cartoes: [], vistas: [], vaga: doJardim,
    }]);
  });

  test("um grupo de quem não se sabe o líder é o do time da pasta, e o de outra frente não", () => {
    const [vaga] = sem(LOJA, DEV);
    expect(comSemLider([time({ nome: "loja", tipo: null })], [vaga]).map((t) => t.vaga)).toEqual([vaga]);
    expect(comSemLider([time({ nome: "loja (CMO)", tipo: "CMO" })], [vaga]).map((t) => [t.nome, !!t.vaga])).toEqual([["loja (CMO)", false], ["loja (CTO)", true]]);
    // Uma frente livre cujo nome ninguém gravou.
    expect(comSemLider([time({ nome: "loja (Líder)", tipo: "Líder" })], sem(LOJA, VENDAS))).toHaveLength(1);
  });

  test("com as tarefas de um líder que está noutra pasta, o time não aparece duas vezes", () => {
    const deFora = time({ lider: { ...cto, cwd: JARDIM } });
    expect(comSemLider([deFora], sem(LOJA, DEV))).toEqual([deFora]);
  });

  test("com um líder numa subpasta, não dá para tirar o projeto", () => {
    const daFrente = time({ chave: "x", nome: "loja/marketing (CMO)", projeto: "loja/marketing", tipo: "CMO", pasta: `${LOJA}/marketing`, tiravel: false, lider: cmo });
    expect(comSemLider([daFrente], sem(LOJA, DEV))[1].tiravel).toBe(false);
  });
});
