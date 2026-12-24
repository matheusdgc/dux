import { expect, test } from "vitest";
import { soATarefa } from "./textoDaTarefa";

const arquivo = (pedido: string) => `Você é o Front deste time.

## Como trabalhar

Siga o padrão do projeto.

## Tarefa (orquestração "login")

${pedido}

## Economia de tokens

Leia só o necessário.

## Entrega

Grave o relatório.
`;

test("só o que o líder escreveu, sem as instruções do papel nem o que vem depois", () => {
  expect(soATarefa(arquivo("Arrume o login.\n\nTeste no celular."))).toBe("Arrume o login.\n\nTeste no celular.");
});

test("um título do próprio líder fica, mesmo igual ao que vem depois", () => {
  const pedido = "Arrume o login.\n\n## Economia de tokens\n\nMostre o gasto na tela.\n\n## Entrega\n\nUma tela só.";
  expect(soATarefa(arquivo(pedido))).toBe(pedido);
});

test("com as quebras de linha do Windows", () => {
  expect(soATarefa(arquivo("Arrume o login.\n\nTeste.").replace(/\n/g, "\r\n"))).toBe("Arrume o login.\r\n\r\nTeste.");
});

test("sem a seção, o texto inteiro; sem o que vem depois dela, até o fim", () => {
  for (const texto of ["Arrume o login.\n", "Fale da ## Tarefa (login)\n\n## Economia de tokens\n", ""]) expect(soATarefa(texto)).toBe(texto);
  expect(soATarefa("Regras\n\n## Tarefa (login)\n\nArrume.\n")).toBe("Arrume.");
});

test("uma tarefa sem texto", () => {
  expect(soATarefa(arquivo(""))).toBe("");
});
