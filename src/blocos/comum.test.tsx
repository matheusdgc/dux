// @ts-expect-error o projeto não tem os tipos do Node
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { Arranjo } from "./Arranjo";
import { Botao, IconeDoEstado, LetraDoProjeto, Sinal, UmaLinha } from "./comum";

const limites = vi.hoisted(() => ({ quebrado: true }));
vi.mock("./Limites", () => ({
  Limites() {
    if (limites.quebrado) throw new Error("dado estranho");
    return <p>tudo certo</p>;
  },
}));

afterEach(() => vi.restoreAllMocks());

test("um botão só é o principal se pedem", () => {
  render(<>
    <Botao nome="Sim" de="loja" escreve principal aoClicar={() => {}} />
    <Botao nome="Não" de="loja" escreve principal={false} aoClicar={() => {}} />
    <Botao nome="Abrir" de="loja" aoClicar={() => {}} />
  </>);
  expect(screen.getAllByRole("button").map((b) => b.hasAttribute("data-principal"))).toEqual([true, false, false]);
  expect(screen.getAllByRole("button").map((b) => b.hasAttribute("data-escreve"))).toEqual([true, true, false]);
});

test.each([
  ["trabalhando", "roda"], ["Rodando", "roda"], ["Refazendo", "roda"], ["Em revisão", "roda"], ["voltando…", "roda"], ["abrindo…", "roda"],
  ["Esperando você", "espera"], ["espera você", "espera"],
  ["entregou", "certo"], ["Entregue", "certo"],
  ["Falhou", "erro"], ["Não enviado", "erro"], ["entregou e reprovou", "erro"], ["reprovou", "erro"], ["bloqueou", "erro"], ["parou sem entregar", "erro"],
  ["na fila", "fila"], ["aguardando", "fila"], ["Agendada", "fila"],
])("o ícone de %s é %s, e fica fora do que o leitor de tela lê", (estado, icone) => {
  const { container } = render(<IconeDoEstado estado={estado} />);
  expect(container.querySelector<HTMLElement>("[data-icone]")!.dataset.icone).toBe(icone);
  expect(container.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
});

test.each(["sem relatório", "reprovou na rodada anterior", "rodada anterior", "parado", "para depois", "não voltou", "um estado que ninguém previu"])("%s não tem ícone: nenhum seria verdade", (estado) => {
  const { container } = render(<IconeDoEstado estado={estado} />);
  expect(container.querySelector("svg")).toBeNull();
});

test("o sinal de um líder que não voltou é o X; o de qualquer outro sem ícone próprio, o de parado", () => {
  render(<>{["não voltou", "líder fechado", "sem relatório"].map((estado) => <Sinal key={estado} estado={estado} />)}</>);
  expect([...document.querySelectorAll<HTMLElement>("[data-icone]")].map((e) => e.dataset.icone)).toEqual(["erro", "parado", "parado"]);
});

test("numa linha apertada só ficam o terminal, que separa dois líderes iguais, e \"fechado\": o sinal dele é o de quem está parado", () => {
  const fica = (estado: string, terminal?: string) => {
    const { container, unmount } = render(<UmaLinha estado={estado} modelo="Claude" terminal={terminal}>loja</UmaLinha>);
    const ficou = container.querySelector(".uma-linha")!.hasAttribute("data-fica");
    unmount();
    return ficou;
  };
  expect([fica("líder fechado"), fica("parado", "cto-loja-2"), fica("não voltou"), fica("voltando…"), fica("parado")]).toEqual([true, true, false, false, false]);
  // "espera você" fica sempre: com o terminal também, não sobraria nada para o nome do projeto.
  expect(fica("esperando você", "cto-loja-2")).toBe(false);
});

/** Uma animação no ar, até `acabar` ou `interromper`, como ao sair da vista no meio. */
function animando() {
  let acabar!: () => void, interromper!: () => void;
  const finished = new Promise<void>((sim, nao) => { [acabar, interromper] = [sim, nao]; });
  vi.spyOn(Element.prototype, "getAnimations").mockReturnValue([{ finished }] as unknown as Animation[]);
  return { acabar, interromper };
}

test("o anel vira certo só quando o estado muda na tela, nunca ao aparecer nem vindo de outro estado", () => {
  animando();
  const { container, rerender } = render(<IconeDoEstado estado="Entregue" />);
  const virou = () => container.querySelector("[data-icone=certo]")!.hasAttribute("data-entregou");
  expect(virou()).toBe(false);
  rerender(<IconeDoEstado estado="Esperando você" />);
  rerender(<IconeDoEstado estado="Entregue" />);
  expect(virou()).toBe(false);
  rerender(<IconeDoEstado estado="trabalhando" />);
  rerender(<IconeDoEstado estado="entregou" />);
  expect(virou()).toBe(true);
  // O mesmo certo, desenhado de novo, não repete.
  const certo = container.querySelector("svg");
  rerender(<IconeDoEstado estado="Entregue" />);
  expect(container.querySelector("svg")).toBe(certo);
});

test.each(["acabar", "interromper"] as const)("a marca do anel que virou certo sai ao %s: a linha que sai da vista e volta não o repete", async (fim) => {
  const animacao = animando();
  const { container, rerender } = render(<IconeDoEstado estado="Rodando" />);
  rerender(<IconeDoEstado estado="Entregue" />);
  expect(container.querySelector("[data-entregou]")).toBeTruthy();
  await act(async () => animacao[fim]());
  expect([container.querySelector("[data-entregou]"), !!container.querySelector("[data-icone=certo]")]).toEqual([null, true]);
});

test("sem animação, com menos movimento ou com a linha fora da vista, a marca do anel não fica", async () => {
  const { container, rerender } = render(<IconeDoEstado estado="Rodando" />);
  await act(async () => rerender(<IconeDoEstado estado="Entregue" />));
  expect([container.querySelector("[data-entregou]"), !!container.querySelector("[data-icone=certo]")]).toEqual([null, true]);
});

test("o anel para com menos movimento, no Windows ou no Dux: os dois tempos dele viram zero", () => {
  const tokens = readFileSync("src/estilo.css", "utf8"), css = readFileSync("src/blocos/bloco.css", "utf8");
  expect(css).toMatch(/\[data-icone="roda"\] > \.icone \{[^}]*animation: gira var\(--volta\)[^;]*;/);
  expect(css).toMatch(/\[data-entregou\] > \.icone \{[^}]*animation: risca var\(--fase\);/);
  const parado = "\\{[^}]*--fase: 0s;[^}]*--volta: 0s;";
  expect(tokens).toMatch(new RegExp(`:root\\[data-movimento="reduzido"\\] ${parado}`));
  expect(tokens).toMatch(new RegExp(`@media \\(prefers-reduced-motion: reduce\\) \\{\\s*:root[^{]*${parado}`));
});

test("a letra de um projeto tem a cor dele, e o nome fica para o texto ao lado", async () => {
  nucleoFalso({ estado_atual: { ...tudoLido, projetos: ["C:/projetos/loja", "C:/projetos/padaria"] } });
  const { container } = render(<DuxProvider responderDepois={{}}><LetraDoProjeto pasta="C:/projetos/padaria/marketing" nome="água e pão" /></DuxProvider>);
  await act(async () => {});
  const letra = container.querySelector<HTMLElement>(".letra-do-projeto")!;
  expect([letra.textContent, letra.style.background, letra.getAttribute("aria-hidden")]).toEqual(["Á", "var(--projeto-1)", "true"]);
});

test("um bloco que quebra diz isso e volta com Tentar de novo, e os outros seguem", async () => {
  // O React registra todo erro que um limite segura.
  const registro = vi.spyOn(console, "error").mockImplementation(() => {});
  nucleoFalso({ estado_atual: tudoLido });
  await act(async () => { render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={tresBlocos()} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  const painel = (nome: string) => screen.getByRole("tabpanel", { name: nome });
  const tentar = () => act(async () => { fireEvent.click(within(painel("Limites")).getByRole("button", { name: /^Tenta/ })); });
  const outros = () => {
    expect(painel("Times").textContent).toContain("Nenhum time ainda.");
    expect(painel("Esperando você").textContent).not.toBe("");
  };

  const aviso = within(painel("Limites")).getByRole("alert").textContent;
  expect(aviso).toContain("Este bloco falhou.");
  expect(aviso).toContain("dado estranho");
  outros();
  await tentar();
  expect(within(painel("Limites")).getByRole("alert").textContent).toContain("Este bloco falhou.");
  limites.quebrado = false;
  await act(async () => { await new Promise((r) => setTimeout(r, 3100)); });
  registro.mockRestore();
  await tentar();
  expect(painel("Limites").textContent).toBe("tudo certo");
  outros();
}, 15_000);
