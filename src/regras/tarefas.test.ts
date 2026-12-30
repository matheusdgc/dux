import { describe, expect, test } from "vitest";
import { entregou, papel, pendente, run, terminal } from "../../tests/exemplos";
import type { Papel, Run, Terminal } from "../tipos";
import { cartoes, type ContextoTarefa, desdeUltimaVisita, estadoCartao, estadoPapel, comOutras, estadoTarefa, vivosDoRun } from "./tarefas";

// `run()` tem mtime 1000: em 1030 a tarefa é recente, em 2000 está parada.
const RECENTE = 1030, PARADA = 2000;
const ctx = (c: Partial<ContextoTarefa> = {}): ContextoTarefa => ({ esperando: new Set(), pendentes: [], agora: PARADA, ...c });
const vivo = (nome: string, status: string | null, t: Partial<Terminal> = {}) => terminal({ address: nome, name: nome, status, ...t });
const estado = (roles: Papel[], all: Terminal[] = [], c: Partial<ContextoTarefa> = {}, r: Partial<Run> = {}) =>
  estadoTarefa(run({ roles, ...r }), all, ctx(c));

const qa = (p: Partial<Papel> = {}) => papel("qa", { label: "QA", phase: "Revisão", ...p });
const qaCom = (verdict: string | null, p: Partial<Papel> = {}) => entregou("qa", { label: "QA", phase: "Revisão", verdict, ...p });

describe("1. Esperando você", () => {
  test("um papel vivo esperando vence tudo", () => {
    const t = vivo("login-front-claude", "blocked", { status_msg: "answer: Posso publicar? (Sim · Não)" });
    expect(estado([papel("front"), qaCom("REPROVADO")], [t], { esperando: new Set([t.address]) }))
      .toEqual({ estado: "Esperando você", motivo: "Posso publicar?" });
  });
  test("responder depois não muda o estado da tarefa: bloqueado ou com erro espera, mesmo fora do conjunto", () => {
    for (const status of ["blocked", "error"]) {
      const t = vivo("login-front-claude", status, { status_msg: "sem rede" });
      const r = run({ roles: [entregou("front")] });
      expect(estadoTarefa(r, [t], ctx()), status).toEqual({ estado: "Esperando você", motivo: "sem rede" });
      expect(desdeUltimaVisita([[r]], [t], 5000, 6000, ctx()), status).toEqual([[r]]);
    }
  });
  test("travado antes de começar só se sabe pelo conjunto", () => {
    const t = vivo("login-front-claude", null);
    expect(estado([papel("front")], [t]).estado).toBe("Rodando");
    expect(estado([papel("front")], [t], { esperando: new Set([t.address]) }).motivo).toMatch(/^Parou num aviso antes de começar/);
  });
  test("uma tarefa segurada sem escolha, com ou sem o agente no nome", () => {
    for (const nome of ["login-front", "login-front-claude"])
      expect(estado([papel("front")], [], { pendentes: [pendente({ terminal: nome })] }), nome)
        .toEqual({ estado: "Esperando você", motivo: "Claude está em 80% do limite de 5 horas. A tarefa espera você escolher." });
  });
  test("a tarefa segurada de outro run não conta", () => {
    for (const nome of ["login2-front", "login-qa-front", "login-back"])
      expect(estado([papel("front"), papel("qa")], [], { agora: RECENTE, pendentes: [pendente({ terminal: nome })] }).estado, nome).toBe("Rodando");
  });
});

test("2. Falhou: a revisão atual reprovou", () => {
  expect(estado([entregou("back"), qaCom("REPROVADO"), entregou("security", { label: "Segurança", verdict: "BLOQUEIA (2 achados)" })],
    [vivo("login-back-claude", "working")])).toEqual({ estado: "Falhou", motivo: "QA reprovou e Segurança bloqueou" });
});

test("3. Refazendo, com a rodada que está rodando", () => {
  const roles = (rounds: number) => [papel("back", { rounds }), qaCom("REPROVADO", { verdict_old: true })];
  const refazendo = { quem: ["back"], por: ["qa"] };
  const t = vivo("login-back-claude", "working");
  expect(estado(roles(1), [t], {}, { refazendo })).toEqual({ estado: "Refazendo", motivo: "Refazendo: Back, porque QA reprovou", rodada: 2 });
  expect(estado(roles(2), [vivo("login-back-claude", "idle")], {}, { refazendo })).toEqual({ estado: "Refazendo", motivo: "Correção pedida a: Back, porque QA reprovou", rodada: 3 });
  expect(estado(roles(0), [t], {}, { refazendo }).rodada, "o líder não guardou o relatório anterior").toBe(2);
});

test("3. a correção parou: Falhou, e não Refazendo para sempre", () => {
  const roles = [papel("back"), papel("front"), qaCom("REPROVADO", { verdict_old: true })];
  const ver = (all: Terminal[], c: Partial<ContextoTarefa> = {}) => estado(roles, all, c, { refazendo: { quem: ["back", "front"], por: ["qa"] } });
  expect(ver([])).toEqual({ estado: "Falhou", motivo: "parou sem entregar: Back, Front" });
  expect(ver([vivo("login-qa-claude", "idle")]).estado, "quem revisa não refaz").toBe("Falhou");
  expect(ver([], { agora: 1060 }).estado, "até 60 s ainda pode abrir").toBe("Refazendo");
  expect(ver([vivo("login-front-claude", "idle")]).estado, "um deles está vivo").toBe("Refazendo");
  for (const escolha of ["esperar", "proximo"])
    expect(ver([], { pendentes: [pendente({ escolha })] }).estado, `segurada: ${escolha}`).toBe("Refazendo");
});

describe("4. alguém trabalhando", () => {
  const t = (papel: string) => vivo(`login-${papel}-claude`, "working");
  test("só quem revisa: Em revisão", () => {
    expect(estado([papel("back"), qa()], [t("qa")])).toEqual({ estado: "Em revisão" });
    expect(estado([papel("back"), papel("leitor", { phase: "Revisão" })], [t("leitor")]).estado).toBe("Em revisão");
    for (const r of ["security", "revisor"]) expect(estado([papel(r)], [t(r)]).estado, r).toBe("Em revisão");
  });
  test("quem constrói também: Rodando", () => {
    expect(estado([papel("back"), qa()], [t("qa"), t("back")])).toEqual({ estado: "Rodando" });
  });
});

describe("5. Em revisão: falta o veredito", () => {
  test("a revisão acabou de ser pedida", () => {
    expect(estado([entregou("back"), qa()], [], { agora: RECENTE })).toEqual({ estado: "Em revisão" });
    expect(estado([entregou("back"), qa(), papel("security")], [], { agora: RECENTE }).estado, "duas revisões pendentes").toBe("Em revisão");
    expect(estado([entregou("back"), papel("front"), qa()], [], { agora: RECENTE }).estado, "falta o front").toBe("Rodando");
  });
  test("a reprovação é da rodada anterior", () => {
    expect(estado([entregou("back"), qaCom("REPROVADO", { verdict_old: true })]).estado).toBe("Em revisão");
  });
  test("a revisão foi pedida de novo", () => {
    expect(estado([entregou("back"), qaCom("APROVADO", { verdict_old: true, fresh: false })], [], { agora: RECENTE }).estado).toBe("Em revisão");
  });
  test("um relatório sem veredito diz isso", () => {
    expect(estado([entregou("back"), qaCom(null)])).toEqual({ estado: "Em revisão", motivo: "QA entregou sem veredito" });
  });
  test("a revisão espera o limite", () => {
    expect(estado([entregou("back"), qa()], [], { pendentes: [pendente({ terminal: "login-qa", escolha: "esperar" })] }))
      .toEqual({ estado: "Em revisão", motivo: "esperando o limite voltar" });
  });
});

describe("6. Entregue", () => {
  test("todos entregaram e a revisão aprovou", () => {
    expect(estado([entregou("back"), qaCom("APROVADO")])).toEqual({ estado: "Entregue" });
    expect(estado([entregou("back")]).estado, "sem revisão").toBe("Entregue");
  });
  test("relatório da rodada anterior não é entrega", () => {
    expect(estado([entregou("back", { fresh: false })], [], { agora: RECENTE }).estado).toBe("Rodando");
    expect(estado([entregou("po", { verdict: "REPROVADO", verdict_old: true })]).estado).toBe("Rodando");
  });
  test("uma aprovação continua valendo quando outro papel é chamado depois dela", () => {
    const aprovou = qaCom("APROVADO", { verdict_old: true });
    expect(estado([entregou("back"), aprovou, entregou("devops")])).toEqual({ estado: "Entregue" });
    expect(estado([entregou("back"), aprovou, entregou("security", { verdict: "SEM BLOQUEIO" })])).toEqual({ estado: "Entregue" });
    expect(estado([entregou("back"), aprovou, papel("security")], [], { agora: RECENTE })).toEqual({ estado: "Em revisão" });
  });
});

describe("7. Falhou: parou sem entregar", () => {
  test("papel sem terminal vivo e sem relatório novo", () => {
    expect(estado([papel("back"), papel("front"), entregou("po")])).toEqual({ estado: "Falhou", motivo: "parou sem entregar: Back, Front" });
    expect(estado([papel("back")], [vivo("login-back-claude", null, { state: "finished" })]).estado).toBe("Falhou");
    expect(estado([papel("back")], [], { agora: 1060 }).estado, "até 60 s ainda pode abrir").toBe("Rodando");
    expect(estado([papel("back")], [vivo("login-back-claude", "idle")]).estado, "o terminal está vivo").toBe("Rodando");
  });
  test("quem revisa e morreu não fica Em revisão para sempre", () => {
    expect(estado([entregou("back"), qa()])).toEqual({ estado: "Falhou", motivo: "parou sem entregar: QA" });
  });
  test("tarefa segurada não morreu", () => {
    const com = (escolha: string) => estado([papel("front")], [], { pendentes: [pendente({ escolha })] });
    expect(com("esperar")).toEqual({ estado: "Rodando", motivo: "esperando o limite voltar" });
    expect(com("proximo")).toEqual({ estado: "Rodando" });
  });
});

test("8. o resto é Rodando", () => {
  expect(estado([papel("back")], [], { agora: RECENTE })).toEqual({ estado: "Rodando" });
});

describe("cartoes", () => {
  const nomes = (c: Run[][]) => c.map((x) => x.map((r) => r.run));
  test("mesmo projeto e grupo num cartão, com a base primeiro", () => {
    expect(nomes(cartoes([
      run({ run: "login3", mtime: 30, project: "C:\\projetos\\loja" }),
      run({ run: "preco", grupo: "preco", mtime: 25 }),
      run({ run: "login-deploy", mtime: 20 }),
      run({ run: "login", mtime: 10, project: "c:/projetos/loja/" }),
      run({ run: "login", mtime: 5, project: "C:/projetos/Padaria Ção" }),
    ]))).toEqual([["login", "login3", "login-deploy"], ["preco"], ["login"]]);
  });
  test("arquivada nunca vira cartão", () => {
    expect(nomes(cartoes([run({ archived: true }), run({ run: "login2" })]))).toEqual([["login2"]]);
  });
});

describe("estadoCartao", () => {
  const feito = run({ run: "feito", mtime: 100, roles: [entregou("back")] });
  const falhou = run({ run: "falhou", mtime: 200, roles: [entregou("qa", { verdict: "REPROVADO" })] });
  const rodando = run({ run: "rodando", mtime: 300, roles: [papel("back")] });
  const revisando = run({ run: "revisando", mtime: 400, roles: [papel("qa")] });
  const all = [vivo("rodando-back-claude", "working"), vivo("revisando-qa-claude", "working")];
  const espera = (nome: string, mtime: number) => run({ run: nome, mtime, roles: [papel("front")] });
  const pendentes = ["e1", "e2"].map((r) => pendente({ terminal: `${r}-front`, motivo: r }));
  const ver = (card: Run[]) => { const { run: r, ...s } = estadoCartao(card, all, ctx({ pendentes })); return [r.run, s.estado]; };

  test("quem espera a pessoa vence, a mais nova primeiro", () => {
    expect(ver([espera("e1", 10), espera("e2", 20), revisando, rodando])).toEqual(["e2", "Esperando você"]);
    expect(estadoCartao([espera("e1", 10)], all, ctx({ pendentes })).motivo).toMatch(/e1/);
  });
  test("depois, a mais nova em andamento", () => {
    const maisNovo = { ...feito, mtime: 900 };
    expect(ver([maisNovo, rodando, revisando])).toEqual(["revisando", "Em revisão"]);
    expect(ver([maisNovo, falhou, rodando])).toEqual(["rodando", "Rodando"]);
  });
  test("senão, a tarefa mais nova", () => {
    expect(ver([falhou, { ...feito, mtime: 250 }]), "a continuação entregue substitui a base que falhou").toEqual(["feito", "Entregue"]);
    expect(ver([feito, falhou])).toEqual(["falhou", "Falhou"]);
  });
});

describe("desdeUltimaVisita", () => {
  const DIA = 86400, agora = 10 * DIA;
  const feito = (nome: string, mtime: number) => run({ run: nome, mtime, roles: [entregou("back")] });
  const parou = (nome: string, mtime: number) => run({ run: nome, mtime, roles: [papel("back")] });
  const ver = (cards: Run[][], ultima: number | null) => desdeUltimaVisita(cards, [], ultima, agora, ctx()).map((c) => c[0].run);

  test("só o Entregue já visto some", () => {
    const cards = [[feito("velho", 100)], [feito("novo", 300)], [parou("falhou", 100)]];
    expect(ver(cards, 200)).toEqual(["novo", "falhou"]);
  });
  test("primeira visita: últimas 24 h", () => {
    expect(ver([[feito("ontem", agora - DIA + 1)], [feito("antes", agora - DIA - 1)]], null)).toEqual(["ontem"]);
  });
  test("num cartão com várias tarefas, vale o estado do cartão", () => {
    expect(ver([
      [feito("a", 100), parou("a2", 150)], [feito("b", 100), feito("b2", 300)],
      [feito("c", 100), feito("c2", 150)], [parou("d", 100), feito("d2", 150)],
    ], 200)).toEqual(["a", "b"]);
  });
  test("o contexto vale: quem espera a pessoa continua", () => {
    const card = [run({ mtime: 100, roles: [entregou("front")] })];
    expect(desdeUltimaVisita([card], [], 200, agora, ctx())).toEqual([]);
    expect(desdeUltimaVisita([card], [], 200, agora, ctx({ pendentes: [pendente()] }))).toEqual([card]);
  });
  test("um Entregue que a pessoa marcou ainda em andamento aparece", () => {
    const comLista = (cards: Run[][], ...nomes: string[]) =>
      desdeUltimaVisita(cards, [], 200, agora, ctx(), nomes.map((n) => run({ run: n }).dir)).map((c) => c[0].run);
    expect(comLista([[feito("a", 100)], [feito("b", 100)]], "a")).toEqual(["a"]);
    // A base ou o complemento que faltava, mesmo se não é o mais novo do cartão.
    expect(comLista([[feito("a", 100), feito("a2", 150)]], "a2")).toEqual(["a"]);
    expect(comLista([[feito("a", 100), feito("a2", 150)]], "a")).toEqual(["a"]);
    // A base falhou e a continuação já estava entregue: nada mudou desde a marca.
    expect(comLista([[parou("a", 100), feito("a2", 150)]], "a")).toEqual([]);
  });
});

describe("vivosDoRun: duas tarefas de mesmo nome em projetos diferentes", () => {
  const PADARIA = "C:/projetos/padaria";
  const daLoja = run({ roles: [papel("front")], cto: { address: "t1", name: "cto-loja" } });
  const daPadaria = run({ ...daLoja, folder: PADARIA, project: PADARIA, cto: { address: "t9", name: "cto-padaria" } });
  const ctoLoja = terminal({ address: "t1", name: "cto-loja", template: "cto" });
  const ctoPadaria = terminal({ address: "t9", name: "cto-padaria", template: "cto", cwd: PADARIA });
  const front = (t: Partial<Terminal> = {}) => vivo("login-front-claude", "working", { parent: "t9", cwd: PADARIA, ...t });
  const acende = (r: Run, ...all: Terminal[]) => "front" in vivosDoRun(all, r);

  test("acende só na do líder que abriu o papel, e o estado de cada tarefa segue isso", () => {
    const all = [ctoLoja, ctoPadaria, front()];
    expect([acende(daLoja, ...all), acende(daPadaria, ...all)]).toEqual([false, true]);
    expect(estadoTarefa(daLoja, all, ctx()).estado).toBe("Falhou");
    expect(estadoTarefa(daPadaria, all, ctx()).estado).toBe("Rodando");
  });
  test("com um papel em cada projeto, cada tarefa fica com o seu, em qualquer ordem", () => {
    const outro = front({ address: "f1", parent: "t1", cwd: "C:/projetos/loja" });
    for (const all of [[ctoLoja, ctoPadaria, outro, front()], [front(), outro, ctoPadaria, ctoLoja]]) {
      expect(vivosDoRun(all, daLoja).front.address).toBe("f1");
      expect(vivosDoRun(all, daPadaria).front.address).toBe("login-front-claude");
    }
  });
  test("o líder reabriu com outro endereço, na mesma pasta", () => {
    const reaberto = terminal({ ...ctoLoja, address: "t5", cwd: "c:\\projetos\\Loja\\" });
    expect(acende(daLoja, reaberto, front({ parent: "t5", cwd: "C:/worktrees/login" }))).toBe(true);
  });
  test("numa worktree, aberto pelo líder da tarefa, mesmo que ele agora esteja em outra pasta", () => {
    expect(acende(daLoja, { ...ctoLoja, cwd: PADARIA }, front({ parent: "t1", cwd: "C:/worktrees/login" }))).toBe(true);
  });
  test("na pasta da tarefa ou dentro dela, seja quem for que o abriu; uma pasta que só começa igual não é dela", () => {
    const r = run({ ...daLoja, folder: "C:/worktrees/login" });
    for (const cwd of ["C:/projetos/loja", "c:\\projetos\\loja\\site", "C:/worktrees/login/"]) expect(acende(r, ctoPadaria, front({ cwd })), cwd).toBe(true);
    for (const cwd of ["C:/projetos/loja-antiga", "C:/projetos"]) expect(acende(r, ctoPadaria, front({ cwd })), cwd).toBe(false);
  });
  test("a frente de uma subpasta: o papel dela não acende na tarefa de mesmo nome do projeto, nem o contrário", () => {
    const MARKETING = "C:/projetos/loja/marketing";
    const cmo = terminal({ address: "t9", name: "cmo-loja", template: "cmo", cwd: MARKETING });
    const doCmo = run({ ...daLoja, folder: MARKETING, project: MARKETING, cto: { address: "t9", name: "cmo-loja" } });
    const ver = (t: Partial<Terminal>, r = daLoja) => acende(r, ctoLoja, cmo, front(t));
    for (const cwd of [MARKETING, `${MARKETING}/site`]) expect([ver({ cwd }), ver({ cwd }, doCmo)], cwd).toEqual([false, true]);
    expect([ver({ parent: "t1", cwd: "C:/projetos/loja" }), ver({ parent: "t1", cwd: "C:/projetos/loja" }, doCmo)], "o do CTO").toEqual([true, false]);
    expect(ver({ cwd: "C:/projetos/loja" }), "aberto pelo CMO na pasta do projeto: sem prova").toBe(true);
    expect(ver({ cwd: MARKETING }, run({ ...daLoja, folder: `${MARKETING}/site` })), "a tarefa também fica na subpasta: sem prova").toBe(true);
  });
  test("aberto por outro agente do líder: vale o líder", () => {
    const back = vivo("forno-back-claude", "idle", { parent: "t9", cwd: PADARIA }), papel = front({ parent: back.address });
    expect([acende(daLoja, ctoLoja, ctoPadaria, back, papel), acende(daPadaria, ctoLoja, ctoPadaria, back, papel)]).toEqual([false, true]);
    const emCirculo = { ...back, parent: papel.address };
    expect(acende(daLoja, ctoLoja, ctoPadaria, emCirculo, papel), "sem líder na cadeia").toBe(true);
  });
  test("sem um líder aberto que o diga, vale a pasta em que ele roda, se as duas tarefas estão na tela", () => {
    const [l, p] = comOutras([daLoja, daPadaria]), guardada = comOutras([daLoja, { ...daPadaria, archived: true }])[0];
    const casos: [string, Partial<Terminal>, boolean[]][] = [
      ["quem o abriu saiu da lista", { parent: "t99" }, [false, true]],
      ["ninguém diz quem o abriu", { parent: null }, [false, true]],
      ["na pasta da loja", { parent: "t99", cwd: "C:/projetos/loja/src" }, [true, false]],
      ["quem o abriu é o líder da tarefa, que fechou", { parent: "t1", cwd: "C:/worktrees/login" }, [true, true]],
      ["fora das duas: sem prova", { parent: "t99", cwd: "C:/worktrees/login" }, [true, true]],
      ["na pasta da padaria, com o endereço que era do líder da loja", { parent: "t1" }, [false, true]],
    ];
    for (const [caso, t, esperado] of casos) expect([acende(l, front(t)), acende(p, front(t))], caso).toEqual(esperado);
    expect([guardada.outras, acende(guardada, front({ parent: null }))]).toEqual([undefined, true]);
  });
  test("o núcleo reiniciou, e o endereço do líder da loja agora é o do da padaria", () => {
    const reusado = { ...ctoPadaria, address: "t1" }, voltou = { ...ctoLoja, address: "t5" };
    for (const cwd of [PADARIA, "C:/worktrees/login"]) {
      const all = [reusado, voltou, front({ parent: "t1", cwd })];
      expect([acende(daLoja, ...all), acende(daPadaria, ...all)], cwd).toEqual([false, true]);
    }
  });
  test("sem um dos nomes, ou renomeado na pasta do projeto, o líder continua o da tarefa", () => {
    const longe = { ...ctoLoja, cwd: PADARIA }, papelDele = front({ parent: "t1", cwd: "C:/worktrees/login" });
    expect(acende(run({ ...daLoja, cto: { address: "t1" } }), longe, papelDele), "a tarefa não gravou o nome").toBe(true);
    expect(acende(daLoja, { ...longe, name: null }, papelDele), "o terminal não diz o nome").toBe(true);
    expect(acende(daLoja, { ...ctoLoja, name: "cto-novo" }, papelDele), "renomeado").toBe(true);
  });
  test("sem prova de que é de outro, acende nas duas", () => {
    const casos: [string, Terminal[]][] = [
      ["ninguém diz quem o abriu", [ctoLoja, ctoPadaria, front({ parent: null })]],
      ["quem o abriu fechou", [ctoLoja, { ...ctoPadaria, state: "finished" }, front()]],
      ["quem o abriu não é um líder", [ctoLoja, terminal({ address: "t9", name: "ajudante", cwd: PADARIA }), front()]],
      ["o líder não diz a pasta", [ctoLoja, { ...ctoPadaria, cwd: null }, front()]],
      ["ele não diz a pasta", [ctoLoja, ctoPadaria, front({ cwd: null })]],
    ];
    for (const [caso, all] of casos) expect([acende(daLoja, ...all), acende(daPadaria, ...all)], caso).toEqual([true, true]);
  });
  test("um cto.json estragado não derruba a leitura", () => {
    expect(acende(run({ ...daLoja, cto: null }), ctoLoja, front({ parent: "t1", cwd: "C:/worktrees/login" }))).toBe(true);
  });
});

describe("estadoPapel", () => {
  const vivo = (status: string | null) => ({ address: "t2", agent: "claude", status });
  const velho = papel("back", { report: "back.md" });
  test.each([
    ["trabalhando", velho, vivo("working")],
    ["esperando você", velho, vivo("blocked")],
    ["esperando você", velho, vivo("error")],
    ["entregou", entregou("back"), vivo("done")],
    ["parado", velho, vivo("idle")],
    ["entregou", entregou("back"), undefined],
    ["rodada anterior", velho, undefined],
    ["sem relatório", papel("back"), undefined],
    ["entregou e reprovou", entregou("qa", { verdict: "REPROVADO" }), undefined],
    ["entregou e bloqueou", entregou("security", { verdict: "BLOQUEIA (1 achado)" }), vivo("done")],
    ["entregou", entregou("qa", { verdict: "APROVADO" }), undefined],
    ["trabalhando", entregou("qa", { verdict: "REPROVADO" }), vivo("working")],
  ])("%s", (estado, x, terminal) => {
    expect(estadoPapel(x, terminal, new Set())).toBe(estado);
  });

  test("um diálogo que só a tela mostra também espera a pessoa", () => {
    expect(estadoPapel(velho, vivo(null), new Set(["t2"]))).toBe("esperando você");
  });
});

test("o motivo de uma segurada usa o nome do modelo que Limites mostra", () => {
  expect(estado([papel("front")], [], { pendentes: [pendente()], uso: [{ nome: "claude", rotulo: "Conta da padaria" }] }).motivo)
    .toBe("Conta da padaria está em 80% do limite de 5 horas. A tarefa espera você escolher.");
});
