/** O que vai para o Rust e o que identifica um pedido, com os valores de antes de os textos da tela mudarem. */
import { expect, test } from "vitest";
import { pendente, terminal } from "../../tests/exemplos";
import { esperando, idDoPedido, pedidoDe } from "./espera";

test("mudar o texto mostrado não muda o pedido, o número dele nem o que é respondido", () => {
  const papel = (address: string, resto: object) => terminal({ address, name: `login-${address}-claude`, parent: "t1", turn: 3, ...resto });
  const todos = [
    terminal({ address: "cto", name: "cto-loja", template: "cto", status: "done", status_ms: 700, turn: 2 }),
    papel("front", { status: "blocked", status_ms: 9000, status_msg: "answer: Posso publicar? (Sim · Não)" }),
    papel("back", { status: "blocked", status_ms: 9001, status_kind: "permission" }),
    papel("qa", { status: "error", status_ms: 9002 }),
    papel("po", { status: "blocked", status_ms: 9003, status_kind: "question" }),
    papel("pm", { status: "blocked", status_ms: 9004 }),
    papel("uiux", { turn: 0 }),
  ];
  const itens = esperando(
    todos, [pendente({ proximo: "codex", volta: 1_790_000_000 })], new Set(["uiux"]),
    new Map([["uiux", "Do you trust this folder?"]]), new Map([["cto", "Sigo com a vitrine?"]]), {},
  );
  const semTexto = (status_ms: number | null, turn = 3) => ({ status_ms, turn, status_msg: null });
  expect(itens.map((i) => [i.chave, i.vez, i.tipo, i.opcoes, pedidoDe(i)])).toEqual([
    ["cto", 51365713324, "pergunta", [], semTexto(700, 2)],
    ["front", 66787963258, "pergunta", ["Sim", "Não"], { status_ms: 9000, turn: 3, status_msg: "answer: Posso publicar? (Sim · Não)" }],
    ["back", 49716831752, "permissao", [], semTexto(9001)],
    ["qa", 27011722804, "erro", [], semTexto(9002)],
    ["po", 4306613856, "pergunta", [], semTexto(9003)],
    ["pm", 50320981639, "permissao", [], semTexto(9004)],
    ["uiux", 55116114727, "permissao", [], semTexto(null, 0)],
    ["modelo:login-front", 500, "modelo", [], { vez: 500 }],
  ]);
  expect(idDoPedido(itens[1])).toBe('front {"status_ms":9000,"turn":3,"status_msg":"answer: Posso publicar? (Sim · Não)"}');
  expect(idDoPedido(itens[3])).toBe('qa {"status_ms":9002,"turn":3,"status_msg":null}');
  expect(idDoPedido(itens[7])).toBe('modelo:login-front {"vez":500}');
});
