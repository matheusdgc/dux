import { expect, test } from "vitest";
import { entregou, papel, pendente, run, terminal } from "../../tests/exemplos";
import type { Run, Terminal } from "../tipos";
import { faseDoPapel, papeisDe, umPorPapel } from "./papeis";
import type { ContextoTarefa } from "./tarefas";

const ctx: ContextoTarefa = { esperando: new Set(), pendentes: [], agora: 5000 };
const base = (...roles: Run["roles"]) => run({ mtime: 1000, roles });
const nova = (...roles: Run["roles"]) => run({ run: "login-fotos", mtime: 2000, roles });
const vivo = (tarefa: string, role: string, status: string) => terminal({ address: `${tarefa}-${role}`, name: `${tarefa}-${role}-claude`, status });
/** "front: login", na ordem que sai. */
const ver = (runs: Run[], ...all: Terminal[]) => umPorPapel(papeisDe(runs, all), all, ctx).map((p) => `${p.role}: ${p.run.run}`);

test("quem trabalha na parte antiga não some atrás do que entregou na nova", () => {
  const runs = [base(papel("front")), nova(entregou("front"))];
  expect(ver(runs, vivo("login", "front", "working"))).toEqual(["front: login"]);
  expect(ver([base(entregou("front")), nova(entregou("front"))]), "os dois entregues").toEqual(["front: login-fotos"]);
  expect(ver(runs), "ninguém trabalha").toEqual(["front: login-fotos"]);
  expect(ver(runs, vivo("login", "front", "working"), vivo("login-fotos", "front", "working")), "trabalha nas duas").toEqual(["front: login-fotos"]);
});

test("esperar a pessoa vem antes de trabalhar, também na parte antiga", () => {
  const runs = [base(papel("front")), nova(papel("front"))];
  expect(ver(runs, vivo("login", "front", "blocked"), vivo("login-fotos", "front", "working"))).toEqual(["front: login"]);
});

test("um papel por vez: os outros seguem no mais novo, e a ordem deles não muda", () => {
  const runs = [base(papel("front"), entregou("po")), nova(entregou("back"), entregou("front"))];
  expect(ver(runs, vivo("login", "front", "working"))).toEqual(["back: login-fotos", "front: login", "po: login"]);
});

test("uma tarefa guardada não tem mais ninguém: um terminal ou uma segurada com o nome dela é de outra", () => {
  const guardada = { ...base(entregou("front")), archived: true }, all = [vivo("login", "front", "blocked")];
  const [p] = papeisDe([guardada], all);
  expect(faseDoPapel(p, all, ctx)).toEqual(["ok", "entregou"]);
  expect(faseDoPapel(p, [], { ...ctx, pendentes: [pendente()] })).toEqual(["ok", "entregou"]);
});

test("a fase de um papel que roda no projeto de outro líder é a da tarefa dele", () => {
  const PADARIA = "C:/projetos/padaria";
  const all = [terminal({ address: "t9", name: "cto-padaria", template: "cto", cwd: PADARIA }), { ...vivo("login", "front", "working"), parent: "t9", cwd: PADARIA }];
  const fase = (r: Run) => faseDoPapel(papeisDe([r], all)[0], all, ctx);
  expect(fase(base(papel("front")))).toEqual(["ruim", "parou sem entregar"]);
  expect(fase(run({ roles: [papel("front")], folder: PADARIA, project: PADARIA }))).toEqual(["roda", "trabalhando"]);
});
