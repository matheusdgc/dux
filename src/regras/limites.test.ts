import { describe, expect, test } from "vitest";
import uso from "../../tests/fixtures/uso.json";
import type { UsoModelo } from "../tipos";
import { comPausas, fraseDaPausa, linhasDeUso } from "./limites";

const AGORA = new Date(2026, 11, 21, 10).getTime() / 1000;
const as = (h: number, dia = 21) => new Date(2026, 11, dia, h).getTime() / 1000;
const janela = (nome: string, usado: unknown, volta: unknown = as(14)) => ({ nome, usado, volta });
const PAUSA = { on: true, "5 horas": 80, semana: 80 };
const de = (m: object) => linhasDeUso([{ nome: "codex", rotulo: "Codex", ...m }], AGORA)[0];
const comJanelas = (janelas: unknown[], m: object = {}) => de({ limites: { em: AGORA, janelas }, pausa: PAUSA, ...m });

test("o exemplo: uso, estado e um modelo de que só se sabe o nome", () => {
  expect(linhasDeUso(uso, 1790000060)).toEqual([
    { nome: "Codex", usos: ["5 h: 55% usado", "semana: 41% usado"], curto: "55%", parte: 55, estado: "", lido: "" },
    { nome: "Modelo A", usos: ["saldo R$ 12,00 de R$ 20,00"], curto: "sem cota", estado: "pulado às 15:01: sem cota", lido: "" },
    { nome: "modelo-b", usos: ["sem limite informado"], curto: "sem limite informado", estado: "", lido: "" },
  ]);
});

describe("quando volta", () => {
  test("esgotada", () => {
    expect(comJanelas([janela("5 horas", 100), janela("semana", 41)])).toMatchObject({ usos: ["5 h: 100% usado, volta às 14:00", "semana: 41% usado"], estado: "sem cota" });
  });
  test("outro dia, ou sem a hora", () => {
    expect(comJanelas([janela("semana", 100, as(15, 24)), janela("5 horas", 100, null)]).usos).toEqual(["semana: 100% usado, volta qui 24/12 às 15:00", "5 h: 100% usado"]);
  });
  test("pausada: a mais usada que passou da porcentagem, e ainda não esgotou", () => {
    expect(comJanelas([janela("5 horas", 82), janela("semana", 90, as(15))])).toMatchObject({ usos: ["5 h: 82% usado", "semana: 90% usado, volta às 15:00"], estado: "pausado em 80%" });
    expect(comJanelas([janela("5 horas", 80)]).estado).toBe("pausado em 80%");
    expect(comJanelas([janela("5 horas", 79)]).estado).toBe("");
    expect(comJanelas([janela("outra", 99)]).estado).toBe("");
    expect(comJanelas([janela("5 horas", 90)], { pausa: { ...PAUSA, on: false } }).estado).toBe("");
    expect(comJanelas([janela("5 horas", 90)], { pausa: null }).estado).toBe("");
  });
  test("uma janela que já virou conta como vazia", () => {
    expect(comJanelas([janela("5 horas", 100, as(9))])).toMatchObject({ usos: ["5 h: 0% usado"], estado: "" });
  });
});

test("no menu, só a janela mais cheia: quanto foi usado ou, se acabou, quando volta", () => {
  const curto = (...janelas: unknown[]) => { const { curto, parte } = comJanelas(janelas); return [curto, parte]; };
  expect(curto(janela("5 horas", 12.4), janela("semana", 30))).toEqual(["30%", 30]);
  expect(curto(janela("5 horas", 100), janela("semana", 41))).toEqual(["volta às 14:00", 100]);
  expect(curto(janela("5 horas", 104, null))).toEqual(["sem cota", 100]);
  expect(curto(janela("5 horas", 100, as(9)))).toEqual(["0%", 0]);
});

test("no menu, um modelo parado diz isso antes de quanto foi usado", () => {
  const curto = (janelas: unknown[], resto = {}) => comJanelas(janelas, resto).curto;
  expect(curto([janela("5 horas", 30)], { estado: { tipo: "sem-login" } })).toBe("sem login");
  expect(curto([janela("5 horas", 100)], { estado: { tipo: "limite" } })).toBe("volta às 14:00");
  expect(curto([janela("5 horas", 85)])).toBe("pausado: 85%");
});

test("o estado em palavras, sem dizer duas vezes", () => {
  const estado = (tipo: string, texto: string | null) => de({ estado: { tipo, texto, em: AGORA } }).estado;
  expect(estado("ok", "ok")).toBe("");
  expect(estado("limite", "o provedor recusou")).toBe("sem cota: o provedor recusou");
  expect(estado("limite", "Sem cota até amanhã")).toBe("Sem cota até amanhã");
  expect(estado("limite", null)).toBe("sem cota");
  expect(estado("sem-login", "entre de novo")).toBe("sem login: entre de novo");
  expect(estado("erro", "não respondeu")).toBe("não respondeu");
  expect(estado("erro", null)).toBe("erro");
  expect(comJanelas([janela("5 horas", 100)], { estado: { tipo: "limite", texto: "sem cota" } }).estado).toBe("sem cota");
});

test("sem janelas, o saldo; sem um valor, só o texto dele", () => {
  const usos = (saldo: object) => de({ saldo }).usos;
  expect(usos({ usado: 0, texto: "R$ 5,00" })).toEqual(["saldo R$ 5,00"]);
  expect(usos({ usado: null, texto: "sem acesso ao saldo" })).toEqual(["sem acesso ao saldo"]);
});

test("um dado de mais de 10 minutos diz a idade", () => {
  const lido = (s: number) => de({ limites: { em: AGORA - s, janelas: [janela("5 horas", 5)] } }).lido;
  expect([lido(600), lido(1200)]).toEqual(["", "lido há 20 min"]);
});

test("campos que faltam ou vêm vazios não quebram", () => {
  const nada = { usos: ["sem limite informado"], curto: "sem limite informado", estado: "", lido: "" };
  for (const m of [
    { limites: { em: null, janelas: null }, estado: null, pausa: null, saldo: null },
    { limites: {}, estado: {}, pausa: {}, saldo: {} },
    { limites: { janelas: [null, {}, janela("5 horas", null)] } },
  ]) expect(de(m)).toEqual({ nome: "Codex", ...nada });
  expect(linhasDeUso([{}, null], AGORA)).toEqual([{ nome: "Modelo sem nome", ...nada }]);
  for (const x of [null, undefined, {}, "texto"]) expect(linhasDeUso(x, AGORA)).toEqual([]);
});

describe("a pausa que o Dux leu do Herdr", () => {
  const velho = [{ nome: "codex", rotulo: "Codex", limites: { em: AGORA, janelas: [janela("5 horas", 75)] }, pausa: PAUSA }, { nome: "modelo-a", pausa: null }, null];
  test("sem ela, o uso é o mesmo", () => {
    expect(comPausas(velho, null)).toBe(velho);
    expect(comPausas(velho, undefined)).toBe(velho);
    expect(comPausas({}, { codex: { ...PAUSA } })).toEqual({});
  });
  test("vale no lugar da que veio com o uso, só nos modelos que ela traz", () => {
    const novo = comPausas(velho, { codex: { ...PAUSA, "5 horas": 70 }, "modelo-z": { ...PAUSA } });
    expect(novo).toEqual([{ ...velho[0], pausa: { ...PAUSA, "5 horas": 70 } }, velho[1], null]);
    expect(linhasDeUso(velho, AGORA)[0].estado).toBe("");
    expect(linhasDeUso(novo, AGORA)[0].estado).toBe("pausado em 70%");
  });
});

test("a frase da pausa diz só as janelas que o modelo informa; sem nenhuma, as duas", () => {
  const frase = (janelas: unknown[], pausa: object = { ...PAUSA, semana: 70 }) => fraseDaPausa({ limites: { em: AGORA, janelas }, pausa } as UsoModelo);
  expect(frase([janela("5 horas", 10), janela("semana", 20)])).toBe("Pergunta antes de usar: 80% nas 5 h, 70% na semana");
  expect(frase([janela("semana", 20)])).toBe("Pergunta antes de usar: 70% na semana");
  expect(frase([janela("5 horas", 10), janela("semana", null)])).toBe("Pergunta antes de usar: 80% nas 5 h");
  expect(frase([])).toBe("Pergunta antes de usar: 80% nas 5 h, 70% na semana");
  expect(fraseDaPausa({ pausa: PAUSA })).toBe("Pergunta antes de usar: 80% nas 5 h, 80% na semana");
  expect(frase([janela("5 horas", 10)], { ...PAUSA, on: false })).toBe("Não pergunta antes de usar.");
});
