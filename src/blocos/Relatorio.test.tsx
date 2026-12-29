import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { run } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { Arranjo } from "./Arranjo";
import { lerTexto } from "./formatador";

const caminho = "C:\\projetos\\Padaria Ção\\.herdr\\runs\\vitrine\\qa.md";

/** Um arranjo guardado com o relatório aberto: ele reabre sem ninguém clicar. */
function guardado() {
  const arranjo = tresBlocos();
  const id = `relatorio:${caminho}`;
  arranjo.panels[id] = { id, contentComponent: "relatorio", title: "QA, vitrine", params: { caminho, titulo: "QA, vitrine" } };
  const [{ data: [folha] }] = arranjo.grid.root.data as { data: { data: { views: string[]; activeView: string } }[] }[];
  folha.data.views.push(id);
  folha.data.activeView = id;
  return arranjo;
}
async function montar(ler_relatorio: unknown, respostas: Record<string, unknown> = {}) {
  const nucleo = nucleoFalso({ estado_atual: tudoLido, ler_relatorio, ...respostas });
  await act(async () => {
    render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={guardado()} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>);
  });
  return nucleo;
}
const painel = () => screen.getByRole("tabpanel", { name: "QA, vitrine" });
const bloco = () => within(painel());
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(bloco().getByRole("button", { name: nome })); });

beforeEach(() => void workerFalso());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("um relatório guardado no arranjo reabre sozinho, com títulos abaixo do dele", async () => {
  const { de } = await montar("# Resultado\n\n## Testes\n\n| caso | ok |\n| --- | --- |\n| login | sim |\n\n- [x] feito");
  expect(de("ler_relatorio")[0]).toEqual({ caminho });
  expect(bloco().getByRole("heading", { level: 2, name: "QA, vitrine" })).toBeTruthy();
  expect(bloco().getByRole("heading", { level: 3, name: "Resultado" })).toBeTruthy();
  expect(bloco().getByRole("heading", { level: 4, name: "Testes" })).toBeTruthy();
  expect(bloco().getByRole("cell", { name: "login" })).toBeTruthy();
  expect(bloco().getByText(caminho)).toBeTruthy();
});

test("nada do que um agente escreve fica ativo", async () => {
  const { chamadas } = await montar([
    "<script>window.invadido = 1</script>",
    "texto <b onclick=\"alert(1)\">cru</b> <img src=x onerror=\"window.invadido = 1\">",
    "<iframe src=\"https://exemplo.test\"></iframe>",
    "![logo da loja](https://exemplo.test/pixel.png) ![](file:///C:/x.png)",
    "[um](javascript:alert(1)) [dois](file:///C:/Windows/win.ini) [três](data:text/html,oi) [quatro](outro.md) [cinco](mailto:a@exemplo.test) [seis](#fim) [sete](//exemplo.test/x)",
    "[oito][ref]\n\n[ref]: JaVaScRiPt:alert(1)",
  ].join("\n\n"));
  expect(painel().querySelectorAll("script, img, iframe, b, a, [href], [src], [onclick], [onerror]")).toHaveLength(0);
  expect(bloco().queryAllByRole("link")).toHaveLength(0);
  expect((window as { invadido?: number }).invadido).toBeUndefined();
  for (const visivel of ["logo da loja", "um dois três quatro cinco seis sete", "oito"]) expect(painel().textContent).toContain(visivel);
  expect(chamadas.some(([c]) => c.startsWith("plugin:opener"))).toBe(false);
});

test("um link http(s) só abre no navegador, e só com um clique", async () => {
  const { de } = await montar("[a documentação](https://exemplo.test/guia?a=1&b=2) e http://exemplo.test/");
  const abertos = () => de("plugin:opener|open_url").map((d) => d.url);
  expect(abertos()).toEqual([]);
  const link = bloco().getByRole("link", { name: "a documentação" });
  // O destino à vista: o texto do link pode dizer outra coisa.
  expect([link.title, link.getAttribute("href")]).toEqual(["https://exemplo.test/guia?a=1&b=2", null]);
  await act(async () => link.click());
  await act(async () => bloco().getByRole("link", { name: "http://exemplo.test/" }).click());
  expect(abertos()).toEqual(["https://exemplo.test/guia?a=1&b=2", "http://exemplo.test/"]);
});

test("um link que não abre diz por quê", async () => {
  await montar("[guia](https://exemplo.test/)", { "plugin:opener|open_url": () => { throw "sem navegador"; } });
  await act(async () => bloco().getByRole("link", { name: "guia" }).click());
  expect(bloco().getByRole("alert").textContent).toContain("sem navegador");
  // Com o que fazer, e o endereço à vista para copiar.
  expect(bloco().getByRole("alert").textContent).toContain("Copie o endereço e abra no navegador.");
  expect(bloco().getByText("https://exemplo.test/")).toBeTruthy();
});

test("Recarregar lê de novo; se o arquivo sumiu, diz e guarda o texto de antes", async () => {
  const nucleo = await montar("primeira versão");
  nucleo.respostas.ler_relatorio = "segunda versão";
  await clicar(/^Recarregar/);
  expect(painel().textContent).toContain("segunda versão");
  nucleo.respostas.ler_relatorio = () => { throw "Este relatório não existe mais."; };
  await clicar(/^Recarregar/);
  expect(bloco().getByRole("alert").textContent).toContain("Este relatório não existe mais.");
  expect(painel().textContent).toContain("segunda versão");
  nucleo.respostas.ler_relatorio = "terceira versão";
  await clicar(/^Tentar de novo/);
  expect(bloco().queryByRole("alert")).toBeNull();
  expect(painel().textContent).toContain("terceira versão");
});

test("o de uma worktree só abre depois de o núcleo saber das tarefas, sem ninguém clicar", async () => {
  const nucleo = await montar(() => { throw "Este arquivo não é um relatório."; }, { estado_atual: { ...tudoLido, tarefas: null } });
  expect(bloco().queryByRole("alert")).toBeNull();
  expect(painel().textContent).toContain("Lendo o relatório…");
  nucleo.respostas.ler_relatorio = "achei";
  await nucleo.emitir("tarefas", { runs: [run()] });
  expect(painel().textContent).toContain("achei");
  // Já lido, um evento das tarefas não o relê: o texto não pula debaixo de quem lê.
  const vezes = nucleo.de("ler_relatorio").length;
  await nucleo.emitir("tarefas", { runs: [run()] });
  expect(nucleo.de("ler_relatorio")).toHaveLength(vezes);
});

test("a resposta de uma leitura velha não cobre a mais nova", async () => {
  vi.useFakeTimers();
  const respostas: ((texto: string) => void)[] = [];
  await montar(() => new Promise((r) => respostas.push(r)), { estado_atual: { ...tudoLido, tarefas: null } });
  await act(() => vi.advanceTimersByTimeAsync(10_100));
  await clicar(/^Tentar de novo/);
  expect(respostas).toHaveLength(2);
  await act(async () => respostas[respostas.length - 1]("nova"));
  await act(async () => respostas[0]("velha"));
  expect(painel().textContent).toContain("nova");
});

describe("uma leitura que não acaba", () => {
  const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const DEMOROU = "A leitura passou de 10 segundos.";

  test("diz isso e deixa tentar de novo; a resposta que chega depois ainda vale", async () => {
    vi.useFakeTimers();
    const respostas: ((texto: string) => void)[] = [];
    await montar(() => new Promise((r) => respostas.push(r)));
    await passar(9_900);
    expect(painel().textContent).toContain("Lendo o relatório…");
    await passar(200);
    expect(painel().textContent).not.toContain("Lendo");
    expect(bloco().getByRole("alert").textContent).toContain(DEMOROU);
    const antes = respostas.length;
    await clicar(/^Tentar de novo/);
    expect(respostas).toHaveLength(antes + 1);
    expect(painel().textContent).toContain("Lendo o relatório…");
    await passar(10_100);
    expect(bloco().getByRole("alert").textContent).toContain(DEMOROU);
    await act(async () => respostas[antes]("chegou"));
    expect(painel().textContent).toContain("chegou");
    expect(bloco().queryByRole("alert")).toBeNull();
  });

  describe("com as tarefas chegando a cada 8 s, sem parar", () => {
    const comEventos = async (ler_relatorio: unknown) => {
      vi.useFakeTimers();
      const nucleo = await montar(ler_relatorio);
      return { nucleo, evento: () => nucleo.emitir("tarefas", { runs: [run({ mtime: Date.now() })] }) };
    };

    test("presa: avisa aos 10 s, e só o botão começa outra", async () => {
      const { nucleo, evento } = await comEventos(() => new Promise(() => {}));
      await passar(8_000);
      await evento();
      await passar(2_100);
      expect(bloco().getByRole("alert").textContent).toContain(DEMOROU);
      for (let i = 0; i < 3; i++) {
        await evento();
        await passar(8_000);
      }
      expect(bloco().getByRole("alert").textContent).toContain(DEMOROU);
      expect(nucleo.de("ler_relatorio")).toHaveLength(1);
      await clicar(/^Tentar de novo/);
      expect(nucleo.de("ler_relatorio")).toHaveLength(2);
    });

    test("lenta, de 9 s: abre", async () => {
      const { nucleo, evento } = await comEventos(() => new Promise((r) => setTimeout(r, 9_000, "chegou")));
      await passar(8_000);
      await evento();
      await passar(1_100);
      expect(painel().textContent).toContain("chegou");
      expect(nucleo.de("ler_relatorio")).toHaveLength(1);
    });

    test("se ela falha, a chegada que ficou esperando vale uma leitura nova", async () => {
      let ler: () => unknown = () => new Promise((_, nao) => setTimeout(nao, 5_000, "Este arquivo não é um relatório."));
      const { nucleo, evento } = await comEventos(() => ler());
      await evento();
      ler = () => "achei";
      await passar(5_100);
      expect(painel().textContent).toContain("achei");
      expect(nucleo.de("ler_relatorio")).toHaveLength(2);
    });
  });

  test("Tentar de novo guarda o foco, também quando o aviso some", async () => {
    vi.useFakeTimers();
    const nucleo = await montar(() => { throw "Sumiu."; });
    const tentar = () => bloco().getByRole("button", { name: /^Tentar de novo/ });
    nucleo.respostas.ler_relatorio = "voltou";
    tentar().focus();
    await clicar(/^Tentar de novo/);
    expect(painel().textContent).toContain("voltou");
    expect(document.activeElement).toBe(bloco().getByRole("button", { name: /^Recarregar/ }));
  });

  test("também ao recarregar, com o texto de antes à vista", async () => {
    vi.useFakeTimers();
    const nucleo = await montar("primeira versão");
    nucleo.respostas.ler_relatorio = () => new Promise(() => {});
    await clicar(/^Recarregar/);
    await passar(10_100);
    expect(bloco().getByRole("alert").textContent).toContain(DEMOROU);
    expect(painel().textContent).toContain("primeira versão");
    expect(bloco().getByRole("button", { name: /^Recarregar/ }).getAttribute("aria-disabled")).not.toBe("true");
  });

  test("também quando o que falta são as tarefas, que nunca chegam", async () => {
    vi.useFakeTimers();
    await montar(() => { throw "Este arquivo não é um relatório."; }, { estado_atual: () => { throw "sem núcleo"; } });
    expect(painel().textContent).toContain("Lendo o relatório…");
    await passar(10_100);
    expect(painel().textContent).not.toContain("Lendo");
    expect(bloco().getByRole("button", { name: /^Tentar de novo/ })).toBeTruthy();
  });
});

describe("um relatório vazio", () => {
  test("diz que está vazio", async () => {
    await montar("  \n");
    expect(painel().textContent).toContain("Este relatório está vazio.");
  });
});

describe("um relatório que não dá para formatar", () => {
  const cru = () => painel().querySelector("pre")?.textContent;

  // O arranjo guardado já traz o relatório: é o que acontece quando o Dux abre de novo.
  // Uma lista também estoura a pilha, mas só com 2000 níveis, que levam 25 s para ler; a citação estoura em 2 s.
  test.each([
    ["uma citação que estoura a pilha do react-markdown", ">".repeat(4000) + "fim"],
    ["uma lista que o React desenha, mas derrubaria o WebView2", "- ".repeat(60) + "fim"],
  ])("um texto fundo demais (%s) aparece sem formatação, e os outros blocos seguem", async (_, fundo) => {
    const registro = vi.spyOn(console, "error").mockImplementation(() => {});
    const nucleo = await montar(fundo);
    registro.mockRestore();
    expect(cru()).toBe(fundo);
    expect(painel().textContent).toContain("Não deu para formatar este relatório.");
    expect(screen.getByRole("tabpanel", { name: "Times" }).textContent).toContain("Nenhum time ainda.");
    // Um texto novo tem outra chance.
    nucleo.respostas.ler_relatorio = "- ".repeat(20) + "raso";
    await clicar(/^Recarregar/);
    expect(cru()).toBeUndefined();
    expect(bloco().getAllByRole("listitem")).toHaveLength(20);
  }, 30_000);

  test("acima de 100 KB nem tenta: o texto como ele é, sem nada ativo", async () => {
    const comeco = "# Título <script>1</script> [x](https://exemplo.test/)\n";
    const grande = (comeco + "\n" + "Uma linha comum. ".repeat(6200)).slice(0, 100 * 1024 + 1);
    const nucleo = await montar(grande);
    expect(cru()).toBe(grande);
    expect(painel().textContent).toContain("mais de 100 KB");
    expect(painel().querySelectorAll("script, a, [href]")).toHaveLength(0);
    expect(bloco().queryAllByRole("link")).toHaveLength(0);
    nucleo.respostas.ler_relatorio = grande.slice(0, -1);
    await clicar(/^Recarregar/);
    expect(cru()).toBeUndefined();
    expect(bloco().getByRole("heading", { level: 3 }).textContent).toContain("Título");
  }, 30_000);
});

describe("a tentativa fora da tela", () => {
  const texto = "# Título\n\ntexto";
  const cru = () => painel().querySelector("pre")?.textContent;
  const formatado = () => bloco().queryByRole("heading", { name: "Título" }) !== null;
  const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  async function tentando(relatorio = texto) {
    vi.useFakeTimers();
    const feitos = workerFalso({ mudo: true });
    const nucleo = await montar(relatorio);
    return { nucleo, feitos };
  }

  test("enquanto ela roda o texto já aparece como é, sem aviso de falha, com o cabeçalho e os botões; lido, formata", async () => {
    const { feitos } = await tentando();
    expect([cru(), formatado()]).toEqual([texto, false]);
    expect(painel().textContent).not.toContain("Não deu");
    expect(bloco().getByRole("heading", { level: 2, name: "QA, vitrine" })).toBeTruthy();
    expect(bloco().getByRole("button", { name: /^Recarregar/ }).getAttribute("aria-disabled")).not.toBe("true");
    await feitos[0].diz("pronto");
    expect(feitos[0].recebidos).toEqual([texto]);
    await feitos[0].diz(lerTexto(texto));
    expect([cru(), formatado(), feitos[0].encerrado]).toEqual([undefined, true, true]);
  });

  test.each<[string, (w: ReturnType<typeof workerFalso>[number]) => Promise<unknown>]>([
    ["não dá", async (w) => { await w.diz("pronto"); await w.diz(null); }],
    ["um erro ao abrir", (w) => w.quebra()],
    ["um erro no meio", async (w) => { await w.diz("pronto"); await w.quebra(); }],
    ["mais de 10 s", async (w) => { await w.diz("pronto"); await passar(10_000); }],
    ["um worker que nunca abre", () => passar(10_000)],
  ])("%s: o texto cru, e o worker encerrado", async (_, acontece) => {
    const { feitos } = await tentando();
    await acontece(feitos[0]);
    expect([cru(), formatado(), feitos[0].encerrado]).toEqual([texto, false, true]);
    expect(painel().textContent).toContain("Não deu para formatar este relatório.");
  });

  // Com o computador ocupado, um texto comum passa de 3 s.
  test("demorar para abrir não conta no prazo do texto, que vai até 10 s", async () => {
    const { feitos } = await tentando();
    await passar(9_000);
    await feitos[0].diz("pronto");
    await passar(9_900);
    expect(painel().textContent).not.toContain("Não deu");
    await feitos[0].diz(lerTexto(texto));
    expect(formatado()).toBe(true);
    await passar(20_000);
    expect(formatado()).toBe(true);
  });

  test("sem poder criar um worker, o texto cru", async () => {
    vi.stubGlobal("Worker", class { constructor() { throw new Error("bloqueado"); } });
    await montar(texto);
    expect(cru()).toBe(texto);
  });

  test("fechar a tela no meio encerra o worker", async () => {
    const { feitos } = await tentando();
    await feitos[0].diz("pronto");
    cleanup();
    expect(feitos[0].encerrado).toBe(true);
  });

  test("um texto novo no meio encerra a tentativa velha, e a resposta dela não vale", async () => {
    const { nucleo, feitos } = await tentando();
    await feitos[0].diz("pronto");
    nucleo.respostas.ler_relatorio = "# Outro";
    await clicar(/^Recarregar/);
    expect(feitos.map((w) => w.encerrado)).toEqual([true, false]);
    await feitos[0].diz(lerTexto(texto));
    expect([cru(), formatado()]).toEqual(["# Outro", false]);
    await feitos[1].diz("pronto");
    expect(feitos[1].recebidos).toEqual(["# Outro"]);
    await feitos[1].diz(lerTexto("# Outro"));
    expect(bloco().getByRole("heading", { name: "Outro" })).toBeTruthy();
  });

  test("o mesmo texto nunca é tentado de novo, nem com o relógio, os eventos ou Recarregar", async () => {
    const { nucleo, feitos } = await tentando();
    await feitos[0].diz("pronto");
    await feitos[0].diz(null);
    await passar(15_000);
    await nucleo.emitir("tarefas", { runs: [run()] });
    await clicar(/^Recarregar/);
    expect(feitos).toHaveLength(1);
    expect(cru()).toBe(texto);
  });

  test("vazio ou acima de 100 KB nem cria um worker", async () => {
    const { nucleo, feitos } = await tentando(" ");
    nucleo.respostas.ler_relatorio = "a ".repeat(60_000);
    await clicar(/^Recarregar/);
    expect(cru()).toBeDefined();
    expect(feitos).toEqual([]);
  });
});
