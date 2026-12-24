import { describe, expect, test } from "vitest";
import { destino, entregou, mensagem, papel, pedido, run, terminal } from "../../tests/exemplos";
import type { Envio, PedidoDaCentral, Run, Terminal } from "../tipos";
import { esperando, perguntasDosPedidos } from "./espera";
import { lastQuestion } from "./painel";
import { cartoesDePedido, codigosDe, destinoDe, lideresSemCartao, precisaAtualizar, semCodigo, vivoDe } from "./pedidos";
import type { ContextoTarefa } from "./tarefas";

/** Em segundos. O pedido dos exemplos saiu em 1000. */
const AGORA = 1010;
const cto = (t: Partial<Terminal> = {}) => terminal({ address: "t1", name: "cto-loja", template: "cto", status: "idle", status_ms: 900_000, ...t });
const front = (t: Partial<Terminal> = {}) => terminal({ address: "t2", name: "login-front-claude", parent: "t1", ...t });

/** O `ctx` com as perguntas marcadas, como `useDux` o monta. */
const ctxDe = (all: Terminal[], agora = AGORA, soltas: Record<string, string> = {}): ContextoTarefa => ({
  esperando: new Set(), pendentes: [], agora,
  perguntas: perguntasDosPedidos(esperando(all, [], new Set(), new Map(), new Map(Object.entries(soltas)), {})),
});
const cartao = (p: PedidoDaCentral, runs: Run[] = [], all: Terminal[] = [cto()], ctx = ctxDe(all)) => {
  const { abertos, concluidos } = cartoesDePedido([p], runs, all, ctx);
  return [...abertos, ...concluidos][0];
};
const situacao = (...a: Parameters<typeof cartao>) => { const { estado, motivo } = cartao(...a); return [estado, motivo]; };

const dela = (r: Partial<Run> = {}) => run({ pedidos: ["r8d3"], mtime: 1005, ...r });
const pronta = (r: Partial<Run> = {}) => dela({ roles: [entregou("front")], ...r });
const enviada = (envio: Partial<Envio>, em = 1_000_000) => pedido({ mensagens: [mensagem(1, em, ["r8d3"], envio)] });
const resposta = (em = 1006) => ({ "r8d3-1": { texto: "São 3.", em } });

describe("o estado, na ordem da tabela", () => {
  const recusada = { estado: "recusado", motivo: "O líder está esperando você." } as const;

  test("Esperando você: uma tarefa dele espera, mesmo com a última mensagem recusada", () => {
    const all = [cto(), front({ status: "blocked", status_msg: "answer: Posso publicar? (Sim · Não)" })];
    expect(situacao(enviada(recusada), [dela({ roles: [papel("front")] })], all)).toEqual(["Esperando você", "Posso publicar?"]);
  });

  test("Esperando você: o líder fez uma pergunta com o código", () => {
    const all = [cto({ status: "blocked", status_kind: "question", status_msg: "answer: Qual cor? [pedido r8d3] (Azul · Verde)" })];
    expect(situacao(enviada(recusada), [pronta()], all)).toEqual(["Esperando você", "Qual cor?"]);
    expect(cartao(pedido(), [], all).partes[0].pergunta).toBe(true);
    expect(cartao(pedido()).partes[0].pergunta).toBe(false);
  });

  test("Enviando, e depois de 5 s por que pode demorar", () => {
    const p = enviada({ estado: "enviando" });
    expect(situacao(p, [], [cto()], ctxDe([], 1005))).toEqual(["Enviando", undefined]);
    expect(situacao(p, [], [cto()], ctxDe([], 1005.5))).toEqual(["Enviando", "Pode haver um texto por enviar no terminal do líder."]);
  });

  test("Não enviado, com o motivo", () => {
    expect(situacao(enviada(recusada), [pronta()])).toEqual(["Não enviado", recusada.motivo]);
  });

  test("Não sei se chegou, até haver a prova de que chegou", () => {
    const motivo = "O Dux fechou antes de saber se chegou.";
    const p = enviada({ estado: "incerto", motivo });
    expect(situacao(p)).toEqual(["Não sei se chegou", motivo]);
    expect(situacao({ ...p, respostas: resposta() })[0]).toBe("Respondido");
    // O código só estava nessa mensagem.
    expect(situacao(p, [pronta()])[0]).toBe("Entregue");
    // O `hc` pode levar um minuto para desistir, e a tarefa já andou nesse tempo.
    expect(situacao(enviada({ estado: "incerto", motivo, em: 1_009_000 }), [pronta()])[0]).toBe("Entregue");
    // Numa seguinte, a tarefa pode andar por causa da primeira.
    const duas = { ...p, mensagens: [mensagem(1, 900_000, ["r8d3"]), mensagem(2, 1_000_000, ["r8d3"], { estado: "incerto", motivo })] };
    expect(situacao({ ...duas, respostas: resposta() }, [pronta()])[0]).toBe("Não sei se chegou");
    expect(situacao({ ...duas, respostas: { "r8d3-2": { texto: "Feito.", em: 1006 } } }, [pronta()])[0]).toBe("Entregue");
  });

  test("Com o líder: nada voltou depois da última mensagem", () => {
    expect(situacao(pedido())).toEqual(["Com o líder", undefined]);
    expect(situacao(pedido(), [], [])).toEqual(["Com o líder", undefined]);
  });

  test("o das tarefas é o mais urgente entre elas", () => {
    const all = [cto(), front({ name: "r-back-claude", status: "working" }), front({ address: "t3", name: "v-qa-claude", status: "working" })];
    const runs = [
      dela({ run: "f", roles: [entregou("qa", { verdict: "REPROVADO" })] }),
      dela({ run: "z", roles: [papel("back"), entregou("qa", { verdict: "REPROVADO", verdict_old: true })], refazendo: { quem: ["back"], por: ["qa"] } }),
      dela({ run: "r", roles: [papel("back")] }),
      dela({ run: "v", roles: [entregou("back"), papel("qa", { phase: "Revisão" })] }),
      pronta({ run: "e" }),
    ];
    const estados = ["Falhou", "Refazendo", "Rodando", "Em revisão", "Entregue"];
    estados.forEach((estado, i) => {
      expect(situacao(pedido(), runs.slice(i), all)[0]).toBe(estado);
      expect(situacao(pedido(), runs.slice(i).reverse(), all)[0]).toBe(estado);
    });
    expect(situacao(pedido(), runs, all)[1]).toBe("Qa reprovou");
  });

  test("Respondido: há resposta e nenhuma tarefa", () => {
    expect(situacao(pedido({ respostas: resposta() }))).toEqual(["Respondido", undefined]);
    expect(situacao(pedido({ respostas: resposta() }), [pronta()])[0]).toBe("Entregue");
  });
});

describe("uma falha já refeita não segura o cartão", () => {
  const falhou = (r: Partial<Run> = {}) => dela({ roles: [entregou("qa", { verdict: "REPROVADO" })], ...r });
  const login2 = { run: "login2", grupo: "login", mtime: 1007 };
  const ver = (runs: Run[], all = [cto()]) => {
    const [estado] = situacao(pedido(), runs, all);
    expect(situacao(pedido(), [...runs].reverse(), all)[0]).toBe(estado);
    return estado;
  };

  test("a continuação que entregou, ou que está rodando, vale no lugar dela", () => {
    expect(ver([falhou(), pronta(login2)])).toBe("Entregue");
    expect(ver([falhou(), dela({ ...login2, roles: [papel("back")] })], [cto(), front({ name: "login2-back-claude", status: "working" })])).toBe("Rodando");
    // Guardada depois de entregar, também.
    expect(ver([falhou(), pronta({ ...login2, archived: true })])).toBe("Entregue");
  });

  test("a de outra tarefa, de outro projeto ou mais nova que a entrega continua valendo", () => {
    expect(ver([falhou(), pronta({ run: "vitrine", grupo: "vitrine", mtime: 1007 })])).toBe("Falhou");
    expect(ver([falhou(), pronta({ ...login2, project: "C:/projetos/padaria" })])).toBe("Falhou");
    expect(ver([pronta(), falhou(login2)])).toBe("Falhou");
  });

  test("uma continuação de fora do pedido não conta: a ligação é só pelo código", () => {
    expect(ver([falhou(), pronta({ ...login2, pedidos: [] })])).toBe("Falhou");
  });

  test("se as duas falharam, o motivo é o da mais nova", () => {
    const runs = [falhou(), falhou({ ...login2, roles: [entregou("security", { verdict: "BLOQUEIO" })] })];
    expect(situacao(pedido(), runs)).toEqual(["Falhou", "Security bloqueou"]);
  });
});

test("falar de novo num pedido entregue o põe em Com o líder até a resposta nova ou um movimento", () => {
  const p = pedido({ mensagens: [mensagem(1, 1_000_000, ["r8d3"]), mensagem(2, 1_008_000, ["r8d3"])], respostas: resposta() });
  expect(situacao(p, [pronta()])[0]).toBe("Com o líder");
  // A primeira resposta regravada não responde à segunda mensagem.
  expect(situacao({ ...p, respostas: resposta(1009) }, [pronta()])[0]).toBe("Com o líder");
  expect(situacao({ ...p, respostas: { ...resposta(), "r8d3-2": { texto: "Feito.", em: 1009 } } }, [pronta()])[0]).toBe("Entregue");
  expect(situacao(p, [pronta({ mtime: 1009 })])[0]).toBe("Entregue");
});

test("o mtime em segundos e o envio em ms são comparados na mesma unidade", () => {
  expect(situacao(pedido(), [pronta({ mtime: 999.9 })])[0]).toBe("Com o líder");
  expect(situacao(pedido(), [pronta({ mtime: 1000.1 })])[0]).toBe("Entregue");
});

describe("por que está com o líder", () => {
  const motivo = (t: Partial<Terminal>, agora = AGORA) => situacao(pedido(), [], [cto(t)], ctxDe([], agora))[1];

  test("no meio de outra coisa, só se já trabalhava antes do envio", () => {
    expect(motivo({ status: "working", status_ms: 999_000 })).toBe("O líder está no meio de outra coisa.");
    expect(motivo({ status: "working", status_ms: 1_001_000 })).toBeUndefined();
    expect(motivo({ status: "working", status_ms: null })).toBeUndefined();
  });

  test("a confirmação do hc chega depois de ele começar: isso não é outra coisa", () => {
    const p = enviada({ em: 1_000_300 });
    expect(situacao(p, [], [cto({ status: "working", status_ms: 1_000_100 })])).toEqual(["Com o líder", undefined]);
  });

  test("parou há mais de 30 s sem marcar nada", () => {
    const parou = "O líder parou sem marcar uma resposta.";
    expect(motivo({ status: "done", status_ms: 1_005_000 }, 1035)).toBeUndefined();
    expect(motivo({ status: "done", status_ms: 1_005_000 }, 1035.5)).toBe(parou);
    // Já parado antes: conta desde o envio.
    expect(motivo({ status: "idle", status_ms: 1 }, 1030)).toBeUndefined();
    expect(motivo({ status: "idle", status_ms: null }, 1031)).toBe(parou);
    expect(motivo({ status: null }, 1100)).toBeUndefined();
    expect(motivo({ status: "blocked" }, 1100)).toBeUndefined();
  });
});

test("dois líderes: cada parte tem o seu, e o cartão, o mais urgente", () => {
  const p = pedido({
    destinos: [destino("r8d3"), destino("m4x9", { terminal: "t5", nome: "padaria (CTO)", pastas: ["C:/projetos/padaria"] })],
    // A segunda mensagem só foi para um deles.
    mensagens: [mensagem(1, 1_000_000, ["r8d3", "m4x9"]), mensagem(2, 1_008_000, ["m4x9"])],
    respostas: { ...resposta(), "m4x9-1": { texto: "Sim.", em: 1006 } },
  });
  const padaria = cto({ address: "t5", name: "cto-padaria", cwd: "C:/projetos/padaria" });
  const { estado, partes } = cartao(p, [], [cto(), padaria]);
  expect([estado, partes.map((x) => [x.destino.codigo, x.lider?.address, x.estado])])
    .toEqual(["Com o líder", [["r8d3", "t1", "Respondido"], ["m4x9", "t5", "Com o líder"]]]);
});

describe("a ligação é só pelo código", () => {
  const partes = (p: PedidoDaCentral, runs: Run[]) => cartao(p, runs).partes.map((x) => x.runs.map((r) => r.run));

  test("um run só com o grupo parecido, ou de um herdr-runs antigo, não entra", () => {
    expect(partes(pedido(), [dela(), run({ run: "login2", pedidos: [] }), run({ run: "login3" }), run({ run: "login4", pedidos: ["zzzz"] })])).toEqual([["login"]]);
  });

  test("um run com dois códigos entra nos dois pedidos", () => {
    const outro = pedido({ id: "m4x9", destinos: [destino("m4x9")], mensagens: [mensagem(1, 1_000_000, ["m4x9"])] });
    const runs = [pronta({ pedidos: ["r8d3", "m4x9"] })];
    expect(cartoesDePedido([pedido(), outro], runs, [cto()], ctxDe([])).abertos.map((c) => [c.partes[0].runs, c.estado]))
      .toEqual([[runs, "Entregue"], [runs, "Entregue"]]);
  });

  test("os que passaram do limite e os arquivados entram", () => {
    expect(partes(pedido(), [dela({ fora_do_limite: true }), dela({ run: "velha", archived: true })])).toEqual([["login", "velha"]]);
  });

  test("um arquivado não toma o terminal de uma tarefa nova de mesmo nome, nem decide se há outra", () => {
    const all = [cto(), front({ status: "working" })];
    const guardada = pronta({ archived: true });
    expect(situacao(pedido(), [guardada], all)[0]).toBe("Entregue");
    expect(situacao(pedido(), [dela({ run: "base", archived: true, roles: [papel("front")], mtime: 900 }), pronta({ run: "base2" })])[0]).toBe("Entregue");
  });

  test("uma tarefa que sumiu do disco vale pela cópia do resumo", () => {
    const copia = { codigo: "r8d3", titulo: "Vitrine", texto: "Pronto.", em: 1006 };
    expect(situacao(pedido({ resumos: { "C:/wt/x": copia } }))[0]).toBe("Entregue");
    expect(situacao(pedido({ resumos: { "C:/wt/x": { ...copia, em: 900 } } }))[0]).toBe("Com o líder");
    // Ainda no disco, vale a tarefa.
    expect(situacao(pedido({ resumos: { [dela().dir]: copia } }), [dela({ roles: [entregou("qa", { verdict: "REPROVADO" })] })])[0]).toBe("Falhou");
  });
});

describe("o líder de agora", () => {
  const lider = (all: Terminal[], p = pedido()) => cartao(p, [], all).partes.map((x) => x.lider?.address);

  test("reaberto: outro endereço, mesma pasta e mesmo tipo, um só", () => {
    expect(lider([cto()])).toEqual(["t1"]);
    expect(lider([cto({ address: "t9", cwd: "c:\\projetos\\Loja\\", created_ms: 7 })])).toEqual(["t9"]);
    expect(lider([cto({ address: "t8" }), cto({ address: "t9" })])).toEqual([undefined]);
    expect(lider([cto(), cto({ address: "t9" })])).toEqual(["t1"]);
  });

  test("outra pasta, outro tipo, um papel ou um que terminou não são ele", () => {
    expect(lider([cto({ address: "t9", cwd: "C:/projetos/loja/site" })])).toEqual([undefined]);
    expect(lider([cto({ address: "t9", name: "cmo-loja", template: "cmo" })])).toEqual([undefined]);
    expect(lider([front(), cto({ state: "finished" })])).toEqual([undefined]);
    expect(lider([cto({ address: "t9", cwd: null })], pedido({ destinos: [destino("r8d3", { pastas: [] })] }))).toEqual([undefined]);
  });

  test("o mesmo endereço com outra criação é outro terminal", () => {
    expect(lider([cto({ created_ms: 7, cwd: "C:/projetos/padaria" })])).toEqual([undefined]);
    expect(lider([cto({ created_ms: 7 })], pedido({ destinos: [destino("r8d3", { created_ms: null })] }))).toEqual(["t1"]);
  });

  test("sem a hora da criação, só o endereço não basta", () => {
    const semHora = pedido({ destinos: [destino("r8d3", { created_ms: null })] });
    expect(lider([front({ address: "t1", cwd: "C:/projetos/loja" })], semHora)).toEqual([undefined]);
    expect(lider([cto({ cwd: "C:/projetos/padaria" })], semHora)).toEqual([undefined]);
    expect(lider([cto({ name: "cmo-loja", template: "cmo" })], semHora)).toEqual([undefined]);
    expect(lider([cto({ cwd: "C:/projetos/padaria" }), cto({ address: "t9" })], semHora)).toEqual(["t9"]);
  });

  test("um só reaberto não serve a dois que fecharam: não dá para saber qual é", () => {
    const com = (d: Parameters<typeof destino>[1]) =>
      pedido({ destinos: [destino("r8d3"), destino("m4x9", { terminal: "t5", ...d })], mensagens: [mensagem(1, 1_000_000, ["r8d3", "m4x9"])] });
    expect(lider([cto({ address: "t9" })], com({}))).toEqual([undefined, undefined]);
    expect(lider([cto({ address: "t9" })], com({ tipo: "CMO" }))).toEqual(["t9", undefined]);
    expect(lider([cto({ address: "t9" })], com({ pastas: ["C:/projetos/padaria"] }))).toEqual(["t9", undefined]);
  });

  test("o outro líder do mesmo pedido não faz as vezes do que fechou", () => {
    const p = pedido({ destinos: [destino("r8d3"), destino("m4x9", { terminal: "t5" })], mensagens: [mensagem(1, 1_000_000, ["r8d3", "m4x9"])] });
    expect(lider([cto({ address: "t5" })], p)).toEqual([undefined, "t5"]);
  });
});

describe("a pergunta de um líder", () => {
  const itens = (all: Terminal[], soltas: Record<string, string> = {}) => esperando(all, [], new Set(), new Map(), new Map(Object.entries(soltas)), {});
  const pergunta = (status_msg: string) => cto({ status: "blocked", status_kind: "question", status_msg });
  const sem = (all: Terminal[], pedidos: PedidoDaCentral[], soltas?: Record<string, string>) => lideresSemCartao(itens(all, soltas), pedidos).map((i) => i.chave);

  test("uma pergunta sem cartão põe o líder no alto, mesmo se outra dele tem", () => {
    const all = [cto({ status: "done" })];
    const com = (t1: string) => sem(all, [pedido()], { t1 });
    expect(com("Qual cor? [pedido r8d3]")).toEqual([]);
    expect(com("Qual cor? [pedido r8d3]\nSigo?")).toEqual(["t1"]);
    expect(com("Qual cor? [pedido r8d3]\nPublico agora? [pedido zzzz]")).toEqual(["t1"]);
  });

  test("a que ficou solta no fim do texto também aponta o cartão", () => {
    const all = [cto({ status: "done" })];
    expect(situacao(pedido(), [], all, ctxDe(all, AGORA, { t1: "Publico agora? (+1 pergunta) [pedido r8d3]" }))).toEqual(["Esperando você", "Publico agora? (+1 pergunta)"]);
  });

  test("da tela ao cartão: ele mostra a pergunta dele, e a outra põe o líder no alto", () => {
    const all = [cto({ status: "done" })];
    const t1 = lastQuestion("● Publico a loja agora? Qual cor uso? [pedido r8d3]\n✻ Cogitated for 2m 52s")!;
    expect(situacao(pedido(), [], all, ctxDe(all, AGORA, { t1 }))).toEqual(["Esperando você", "Qual cor uso?"]);
    expect(sem(all, [pedido()], { t1 })).toEqual(["t1"]);
  });

  test("sem cartão: sem marca, com um código que o Dux não conhece ou com o de um concluído", () => {
    expect(sem([pergunta("answer: Qual cor? [pedido r8d3] (Azul · Verde)")], [pedido()])).toEqual([]);
    expect(sem([pergunta("answer: Qual cor? (Azul · Verde)")], [pedido()])).toEqual(["t1"]);
    expect(sem([pergunta("answer: Qual cor? [pedido zzzz]")], [pedido()])).toEqual(["t1"]);
    expect(sem([pergunta("answer: Qual cor? [pedido r8d3]")], [pedido({ concluido: 1_009_000 })])).toEqual(["t1"]);
  });

  test("um líder numa permissão também; um papel, não", () => {
    expect(sem([cto({ status: "blocked", status_kind: "permission" }), front({ status: "blocked" })], [pedido()])).toEqual(["t1"]);
  });
});

test("codigosDe e semCodigo", () => {
  expect(codigosDe("Qual cor? [pedido p7k2]")).toEqual(["p7k2"]);
  expect(codigosDe("Qual? [pedido p7k2-1] (A · B) [Pedido  M4X9] [pedido p7k2]")).toEqual(["p7k2", "m4x9"]);
  for (const nada of [null, undefined, "", "pedido p7k2", "[pedido p7k]", "[pedido p7k22]", "[pedido novo]", "[pedido p7k1]", "[pedido p7k2-1, regras em ~/.config/dux/pedidos.md]"])
    expect(codigosDe(nada)).toEqual([]);
  expect(semCodigo("Qual cor? [pedido p7k2-1] (A · B)")).toBe("Qual cor? (A · B)");
  expect(semCodigo("[pedido p7k2] Qual cor?")).toBe("Qual cor?");
});

describe("Novo e a ordem", () => {
  const resumos = (em: number) => ({ "C:/wt/x": { codigo: "r8d3", titulo: "Vitrine", texto: "Pronto.", em } });
  const ver = (p: Partial<PedidoDaCentral>) => { const { novo, ate } = cartao(pedido(p)); return [novo, ate]; };

  test("uma resposta ou um resumo depois do visto; regravado, volta a ser novo", () => {
    expect(ver({})).toEqual([false, 0]);
    expect(ver({ respostas: resposta(1006.25), visto: 0 })).toEqual([true, 1006.25]);
    expect(ver({ respostas: resposta(1006.25), visto: 1006.25 })).toEqual([false, 1006.25]);
    expect(ver({ respostas: resposta(1006.5), visto: 1006.25 })).toEqual([true, 1006.5]);
    expect(ver({ respostas: resposta(1006), resumos: resumos(1007), visto: 1006 })).toEqual([true, 1007]);
  });

  test("concluir não o tira: quem conclui na tela também chama verPedido", () => {
    expect(ver({ respostas: resposta(1006), concluido: 1_007_000 })).toEqual([true, 1006]);
    expect(ver({ respostas: resposta(1006), concluido: 1_007_000, visto: 1006 })).toEqual([false, 1006]);
  });

  test("quem espera, depois os novos, depois os outros, e o mais novo primeiro em cada grupo", () => {
    const p = (codigo: string, criado: number, resto: Partial<PedidoDaCentral> = {}) =>
      pedido({ id: codigo, criado, destinos: [destino(codigo)], mensagens: [mensagem(1, criado, [codigo])], ...resto });
    const novo = (codigo: string) => ({ respostas: { [`${codigo}-1`]: { texto: "Sim.", em: 5000 } } });
    const lista = [
      p("aaaa", 1), p("bbbb", 2, novo("bbbb")), p("cccc", 3), p("dddd", 4), p("eeee", 5, novo("eeee")), p("ffff", 6),
      p("gggg", 7, { concluido: 20 }), p("hhhh", 8, { concluido: 10 }),
    ];
    const ctx = { ...ctxDe([]), perguntas: new Map([["aaaa", "Qual?"], ["cccc", "Qual?"]]) };
    const { abertos, concluidos } = cartoesDePedido(lista, [], [cto()], ctx);
    expect(abertos.map((c) => c.pedido.id)).toEqual(["cccc", "aaaa", "eeee", "bbbb", "ffff", "dddd"]);
    expect(concluidos.map((c) => c.pedido.id)).toEqual(["gggg", "hhhh"]);
    expect(cartoesDePedido([], [], [], ctx)).toEqual({ abertos: [], concluidos: [] });
  });
});

test("precisaAtualizar: um herdr-runs que não conhece os pedidos", () => {
  expect(precisaAtualizar([run()])).toBe(true);
  expect(precisaAtualizar([run({ pedidos: [] })])).toBe(false);
  expect([precisaAtualizar([]), precisaAtualizar(null)]).toEqual([false, false]);
});

test("destinoDe e vivoDe: o que vai para o núcleo", () => {
  const labels = { "herdr.project": "C:/projetos/loja" };
  expect(destinoDe({ terminal: cto({ labels, cwd: "C:/wt/loja" }), nome: "loja (CTO)" }))
    .toEqual({ terminal: "t1", nome: "loja (CTO)", tipo: "CTO", pastas: ["C:/projetos/loja", "C:/wt/loja"], created_ms: 1 });
  expect(destinoDe({ terminal: cto({ labels, cwd: "C:\\projetos\\loja\\" }), nome: "" }).pastas).toEqual(["C:/projetos/loja"]);
  expect(destinoDe({ terminal: cto({ cwd: null }), nome: "" }).pastas).toEqual([]);
  expect(vivoDe(cto({ address: "t9", created_ms: null }))).toEqual({ terminal: "t9", created_ms: null });
});
