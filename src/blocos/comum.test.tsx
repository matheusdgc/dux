import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { DuxProvider } from "../estado/useDux";
import { Arranjo } from "./Arranjo";

const limites = vi.hoisted(() => ({ quebrado: true }));
vi.mock("./Limites", () => ({
  Limites() {
    if (limites.quebrado) throw new Error("dado estranho");
    return <p>tudo certo</p>;
  },
}));

afterEach(() => vi.restoreAllMocks());

test("um bloco que quebra diz isso e volta com Tentar de novo, e os outros seguem", async () => {
  // O React registra todo erro que um limite segura.
  const registro = vi.spyOn(console, "error").mockImplementation(() => {});
  nucleoFalso({ estado_atual: tudoLido });
  await act(async () => { render(<DuxProvider responderDepois={{}}><Arranjo salvo={tresBlocos()} aoMudar={vi.fn()} /></DuxProvider>); });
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
