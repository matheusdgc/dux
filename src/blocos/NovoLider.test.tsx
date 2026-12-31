import { emit } from "@tauri-apps/api/event";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { duasOrganizacoes, soPessoal, terminal } from "../../tests/exemplos";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { workerFalso } from "../../tests/worker";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import { leaderStart } from "../regras/painel";
import type { Equipe, LiderAberto, NovoLider, Terminal } from "../tipos";
import { Arranjo } from "./Arranjo";
import { esquecerEscritas } from "./EscreverPedido";

const AGORA = new Date(2026, 11, 22, 10).getTime();
beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  workerFalso();
  esquecerEscritas();
});

const LOJA = "C:/projetos/loja", JARDIM = "C:/projetos/jardim", HORTA = "C:/projetos/horta";
const DEV = "# Time", MKT = "---\narea: marketing\n---\n";
const equipe = (pasta: string, time: string | null = null, existe = true): Equipe => ({ pasta, existe, time, erro: null });
const cto = terminal({ address: "t1", name: "cto-loja", template: "cto", status: "idle", cwd: LOJA, created_ms: 5 });
const PARADA = { rodando: false, ate_ms: 0, erro: null, nucleo_ms: null };
const aberto = (l: Partial<LiderAberto> = {}): LiderAberto => ({ terminal: "t9", nome: "cto-jardim", created_ms: AGORA, ja_aberto: false, ...l });

interface Inicio { respondida?: boolean; terminais?: Terminal[]; equipes?: Equipe[] | (() => Promise<Equipe[]>); estado?: object; [comando: string]: unknown }
async function montar({ respondida, terminais = [cto], equipes = [equipe(LOJA, DEV), equipe(JARDIM, DEV), equipe(HORTA)], estado = {}, ...respostas }: Inicio = {}) {
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, terminais, projetos: Array.isArray(equipes) ? equipes.map((e) => e.pasta) : [], volta: PARADA, ...estado }, equipes, abrir_lider: aberto(), ler_tela: "", ...respostas,
  });
  await act(async () => { render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}} memoriaRespondida={respondida}><Arranjo salvo={null} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return nucleo;
}
const MAIS = "Novo líder: Times";
const mais = () => within(screen.getByRole("navigation", { name: "Menu" })).getByRole("button", { name: MAIS });
const abrirCaixa = async () => {
  mais().focus();
  await act(async () => { fireEvent.click(mais()); });
};
const caixa = () => within(screen.getByRole("dialog", { name: "Novo líder" }));
const fechada = () => expect(screen.queryByRole("dialog")).toBeNull();
const botao = (nome: string | RegExp) => caixa().getByRole("button", { name: nome });
const clicar = (nome: string | RegExp) => act(async () => { fireEvent.click(botao(nome)); });
const frente = (nome: RegExp) => act(async () => { fireEvent.click(caixa().getByRole("radio", { name: nome })); });
const campo = (nome: string) => caixa().getByRole<HTMLInputElement>("textbox", { name: nome });
const escrever = (nome: string, value: string) => act(async () => { fireEvent.change(campo(nome), { target: { value } }); });
const TAREFA = "Primeira tarefa (opcional)", NOME = "Nome da frente";
/** "jardim: time montado [Abrir CTO]" */
const linhas = () => caixa().getAllByRole("listitem").map((li) => {
  const texto = (seletor: string) => li.querySelector(seletor)?.textContent ?? "";
  return `${texto(".projeto")}: ${texto(".menor")} [${texto("button")}]`;
});
const preso = (b: HTMLElement) => b.getAttribute("aria-disabled") === "true";
const porque = (b: HTMLElement) => document.getElementById(b.getAttribute("aria-describedby")!)?.textContent;
const abas = () => screen.queryAllByRole("tab").map((aba) => aba.getAttribute("aria-label"));
const pedidos = ({ de }: { de(c: string): unknown[] }) => de("abrir_lider").map((d) => (d as { pedido: NovoLider }).pedido);
/** Uma resposta que o teste dá quando quer. */
function adiada<T>() {
  let dar!: (valor: T) => void, negar!: (erro: string) => void;
  const promessa = new Promise<T>((r, n) => { dar = r; negar = n; });
  return { responder: () => promessa, dar: (v: T) => act(async () => dar(v)), negar: (e: string) => act(async () => negar(e)) };
}

describe("cada linha diz o que vai acontecer", () => {
  test("CTO: aberto, time montado, sem time e pasta que sumiu", async () => {
    await montar({ equipes: [equipe(LOJA, DEV), equipe(JARDIM, DEV), equipe(HORTA), equipe("C:/projetos/padaria", null, false)] });
    await abrirCaixa();
    expect(linhas()).toEqual([
      "loja: CTO aberto [Abrir terminal]", "jardim: time montado [Abrir CTO]", "horta: sem time: ele entrevista você [Abrir CTO]", "padaria: não achei a pasta: escolha em Outra pasta []", "Outra pasta:  [Escolher]",
    ]);
    expect(caixa().getAllByRole("radio").map((r) => r.closest("label")!.textContent)).toEqual([
      "CTO Desenvolve o sistema: planeja, chama os papéis e revisa.", "CMO Cuida do marketing: estratégia, textos e campanhas.", "Outra Um líder para outra área, com o nome que você der.",
    ]);
  });

  test("um team.md que não deu para ler: diz isso, com o motivo, e não abre, nem pelo projeto que o contém", async () => {
    const MOTIVO = "O arquivo não é texto.", falhou = (pasta: string): Equipe => ({ pasta, existe: true, time: null, erro: MOTIVO });
    await montar({ terminais: [cto], equipes: [falhou(LOJA), falhou(JARDIM), equipe(HORTA, DEV), falhou(`${HORTA}/marketing`)] });
    await abrirCaixa();
    expect(linhas()).toEqual(["loja: CTO aberto [Abrir terminal]", "jardim: não consegui ler o time []", "horta: time montado [Abrir CTO]", "horta/marketing: não consegui ler o time []", "Outra pasta:  [Escolher]"]);
    expect(caixa().getAllByText("não consegui ler o time").map((e) => e.title)).toEqual([MOTIVO, MOTIVO]);
    await frente(/^CMO/);
    expect(linhas().slice(1, 3)).toEqual(["jardim: não consegui ler o time []", "horta: não consegui ler o time []"]);
  });

  test("CMO: na subpasta de quem já tem outro time, e na pasta de quem não tem", async () => {
    const nucleo = await montar({ equipes: [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT), equipe(JARDIM, DEV), equipe(HORTA)] });
    await abrirCaixa();
    await frente(/^CMO/);
    expect(linhas().slice(0, 3)).toEqual([
      "loja: time montado [Abrir CMO em marketing/]", "jardim: sem time: ele entrevista você [Abrir CMO em marketing/]", "horta: sem time: ele entrevista você [Abrir CMO]",
    ]);
    await clicar("Abrir CMO em marketing/: jardim");
    expect(pedidos(nucleo)).toEqual([{
      pasta: JARDIM, sub: "marketing", tipo: "cmo", frente: "", nome: "cmo-jardim", mensagem: leaderStart("cmo", `${JARDIM}/marketing`, "", "", JARDIM).prompt,
    }]);
  });

  test("outra frente: presa até ter nome, menos no projeto que já é de uma", async () => {
    const nucleo = await montar({ equipes: [equipe(LOJA, DEV), equipe(HORTA), equipe(JARDIM, "---\nfrente: Vendas\n---\n")] });
    await abrirCaixa();
    expect(caixa().queryByRole("textbox", { name: NOME })).toBeNull();
    await frente(/^Outra/);
    expect(linhas().slice(0, 3)).toEqual(["loja:  [Abrir líder]", "horta:  [Abrir líder]", "jardim: time montado [Abrir líder de Vendas]"]);
    const daHorta = botao("Abrir líder: horta");
    expect([preso(daHorta), porque(daHorta), preso(botao(/: jardim$/))]).toEqual([true, "Escreva o nome da frente.", false]);
    fireEvent.click(daHorta);
    expect(pedidos(nucleo)).toEqual([]);
    await escrever(NOME, "Jurídico");
    expect(linhas()[0]).toBe("loja: sem time: ele entrevista você [Abrir líder de Jurídico em juridico/]");
    await clicar("Abrir líder de Jurídico: horta");
    expect(pedidos(nucleo)).toEqual([expect.objectContaining({ pasta: HORTA, sub: null, tipo: "lider", frente: "Jurídico", nome: "lider-horta" })]);
  });
});

describe("o que a pessoa precisa saber antes de escolher", () => {
  test("dois projetos de mesmo nome dizem a pasta de cima, e o `title` traz o caminho inteiro", async () => {
    const [A, B] = ["C:/projetos/clienteA/site", "C:/projetos/clienteB/site"];
    const nucleo = await montar({ equipes: [equipe(LOJA, DEV), equipe(A), equipe(B)] });
    await abrirCaixa();
    expect(linhas().slice(0, 3).map((l) => l.split(":")[0])).toEqual(["loja", "site, em clienteA", "site, em clienteB"]);
    expect(caixa().getAllByRole("listitem").map((li) => li.title)).toEqual([LOJA, A, B, ""]);
    await clicar("Abrir CTO: site, em clienteB");
    expect(pedidos(nucleo).map((p) => p.pasta)).toEqual([B]);
  });

  test("uma frente cujo nome cai na pasta de outro time diz de quem ela é, e o destino não muda", async () => {
    const nucleo = await montar({ equipes: [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT), equipe(`${LOJA}/vendas`, "---\nfrente: Vendas\n---\n")] });
    await abrirCaixa();
    await frente(/^Outra/);
    await escrever(NOME, "Marketing");
    expect(linhas()[0]).toBe("loja: marketing/ já é do CMO [Abrir líder de Marketing em marketing/]");
    await escrever(NOME, "vendas");
    expect(linhas()[0]).toBe("loja: time montado [Abrir líder de vendas em vendas/]");
    await escrever(NOME, "Marketing");
    await clicar(/^Abrir líder de Marketing/);
    expect(pedidos(nucleo)).toEqual([expect.objectContaining({ pasta: LOJA, sub: "marketing", tipo: "lider", frente: "Marketing" })]);
  });

  test("um nome de frente sem letra nem número é como nenhum, e o campo vai até 60", async () => {
    const nucleo = await montar();
    await abrirCaixa();
    await frente(/^Outra/);
    expect(campo(NOME).maxLength).toBe(60);
    await escrever(NOME, " !!! ");
    for (const projeto of ["loja", "horta"]) {
      const abre = botao(`Abrir líder: ${projeto}`);
      expect([preso(abre), porque(abre)]).toEqual([true, "Escreva o nome da frente."]);
      fireEvent.click(abre);
    }
    expect(pedidos(nucleo)).toEqual([]);
  });

  test("um líder aberto num disco que não respondeu continua com Abrir terminal", async () => {
    await montar({ equipes: [equipe(LOJA, null, false), equipe(JARDIM, DEV)] });
    await abrirCaixa();
    expect(linhas()[0]).toBe("loja: CTO aberto [Abrir terminal]");
  });

  test("até a primeira resposta, diz que está lendo; se ela falha, o motivo e Tentar de novo", async () => {
    const { responder, negar } = adiada<Equipe[]>();
    const nucleo = await montar({ estado: { projetos: [] }, equipes: responder });
    await abrirCaixa();
    expect(caixa().getByText("Lendo os projetos…")).toBeTruthy();
    await negar("O Dux não respondeu.");
    expect(caixa().queryByText("Lendo os projetos…")).toBeNull();
    expect(caixa().getByRole("alert").textContent).toContain("O Dux não respondeu.");
    nucleo.respostas.equipes = [equipe(LOJA, DEV)];
    await clicar(/^Tentar de novo/);
    expect([linhas()[0], caixa().queryByRole("alert")]).toEqual(["loja: CTO aberto [Abrir terminal]", null]);
  });
});

describe("abrir", () => {
  test("diz que está abrindo, chama uma vez com clique duplo, e no fim fecha a caixa e abre o terminal", async () => {
    const { responder, dar } = adiada<LiderAberto>();
    const nucleo = await montar({ abrir_lider: responder });
    await abrirCaixa();
    await escrever(TAREFA, "  Fazer o site ");
    act(() => { fireEvent.click(botao("Abrir CTO: jardim")); fireEvent.click(botao("Abrir CTO: jardim")); });
    await clicar("Abrir CTO: horta");
    expect(pedidos(nucleo)).toEqual([{ pasta: JARDIM, sub: null, tipo: "cto", frente: "", nome: "cto-jardim", mensagem: leaderStart("cto", JARDIM, "Fazer o site").prompt }]);
    expect(caixa().getByText("Abrindo o CTO de jardim…").getAttribute("role")).toBe("status");
    expect(["Abrir CTO: jardim", "Abrir CTO: horta"].map((b) => preso(botao(b)))).toEqual([true, true]);
    expect(campo(TAREFA).readOnly).toBe(true);
    await dar(aberto());
    fechada();
    expect(abas()).toContain("Terminal: cto-jardim");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Terminal: cto-jardim" }));
    // A tarefa foi com ele.
    await abrirCaixa();
    expect(campo(TAREFA).value).toBe("");
  });

  test("a falha fica na linha do projeto, com a caixa e o texto; e some no clique seguinte", async () => {
    const nucleo = await montar({ abrir_lider: () => { throw "O disco desta pasta não respondeu."; } });
    await abrirCaixa();
    await escrever(TAREFA, "Fazer o site");
    await clicar("Abrir CTO: jardim");
    const alerta = caixa().getByRole("alert");
    expect([alerta.textContent, alerta.closest("li")!.querySelector(".projeto")!.textContent]).toEqual(["O disco desta pasta não respondeu.", "jardim"]);
    expect([campo(TAREFA).value, preso(botao("Abrir CTO: jardim"))]).toEqual(["Fazer o site", false]);
    const { responder } = adiada<LiderAberto>();
    nucleo.respostas.abrir_lider = responder;
    await clicar("Abrir CTO: jardim");
    expect(caixa().queryByRole("alert")).toBeNull();
  });

  test("um que já estava aberto abre o terminal dele, e a tarefa que não foi continua escrita", async () => {
    await montar({ abrir_lider: aberto({ terminal: "t4", nome: "cto-jardim-2", ja_aberto: true }) });
    await abrirCaixa();
    await escrever(TAREFA, "Fazer o site");
    await clicar("Abrir CTO: jardim");
    fechada();
    expect(abas()).toContain("Terminal: cto-jardim-2");
    await abrirCaixa();
    expect(campo(TAREFA).value).toBe("Fazer o site");
  });

  test("Abrir terminal leva ao líder que está ali, sem abrir outro", async () => {
    const nucleo = await montar();
    await abrirCaixa();
    await clicar("Abrir terminal: loja");
    fechada();
    expect([abas(), pedidos(nucleo)]).toEqual([expect.arrayContaining(["Terminal: CTO, cto-loja"]), []]);
  });

  test("se a pessoa fechou a caixa e já escreve noutro lugar, o terminal não toma o lugar dela", async () => {
    const { responder, dar } = adiada<LiderAberto>();
    await montar({ abrir_lider: responder });
    await abrirCaixa();
    await clicar("Abrir CTO: jardim");
    await clicar("Fechar: Novo líder");
    const busca = screen.getByRole("searchbox", { name: "Buscar time ou tarefa" });
    busca.focus();
    await dar(aberto());
    expect([document.activeElement, abas().includes("Terminal: cto-jardim")]).toEqual([busca, false]);
  });

  test("com a caixa aberta, se a pessoa já foi a outro lugar dela, o terminal não abre sozinho; se o próprio botão sumiu, abre", async () => {
    const primeiro = adiada<LiderAberto>();
    const { emitir, respostas } = await montar({ abrir_lider: primeiro.responder });
    await abrirCaixa();
    botao("Abrir CTO: jardim").focus();
    await clicar("Abrir CTO: jardim");
    caixa().getByRole("radio", { name: /^CMO/ }).focus();
    await primeiro.dar(aberto());
    expect(abas()).not.toContain("Terminal: cto-jardim");
    expect(within(screen.getByRole("contentinfo")).getByRole("button", { name: "Abrir terminal: CTO de jardim" })).toBeTruthy();

    const segundo = adiada<LiderAberto>();
    respostas.abrir_lider = segundo.responder;
    await abrirCaixa();
    botao("Abrir CTO: horta").focus();
    await clicar("Abrir CTO: horta");
    await emitir("terminais", [cto, terminal({ address: "t9", name: "cto-horta", template: "cto", status: "idle", cwd: HORTA })]);
    expect(caixa().queryByRole("button", { name: "Abrir CTO: horta" })).toBeNull();
    await segundo.dar(aberto({ nome: "cto-horta" }));
    expect(abas()).toContain("Terminal: cto-horta");
  });

  test("com um abrindo, o motivo dos outros está à vista uma vez só; e Abrindo… fica na linha dele em qualquer frente, como a falha", async () => {
    const { responder, negar } = adiada<LiderAberto>();
    await montar({ abrir_lider: responder });
    await abrirCaixa();
    await clicar("Abrir CTO: jardim");
    const linhaDe = (texto: string) => caixa().getByText(texto).closest("li")!.querySelector(".projeto")!.textContent;
    const outro = caixa().getByText("Espere o outro líder abrir.");
    expect([outro.className, porque(botao("Abrir CTO: horta"))]).toEqual(["menor", outro.textContent]);
    await frente(/^CMO/);
    expect(linhaDe("Abrindo o CTO de jardim…")).toBe("jardim");
    await frente(/^Outra/);
    expect(linhaDe("Abrindo o CTO de jardim…")).toBe("jardim");
    expect(caixa().getAllByText("Espere o outro líder abrir.")).toHaveLength(1);
    await negar("O disco desta pasta não respondeu.");
    expect(linhaDe("O CTO de jardim não abriu: O disco desta pasta não respondeu.")).toBe("jardim");
    await frente(/^CTO/);
    expect(caixa().getByRole("alert").textContent).toBe("O disco desta pasta não respondeu.");
  });

  test("um clique do mouse que já estava a caminho não abre nada", async () => {
    const nucleo = await montar();
    await abrirCaixa();
    await act(async () => { fireEvent.click(botao("Abrir CTO: jardim"), { detail: 1 }); });
    expect(pedidos(nucleo)).toEqual([]);
    expect(caixa().getByText("Espere um instante e clique de novo.")).toBeTruthy();
  });
});

describe("o resultado que chega com a caixa fechada fica no rodapé", () => {
  const rodape = () => within(screen.getByRole("contentinfo"));
  const noRodape = (nome: string | RegExp) => rodape().getByRole("button", { name: nome });
  /** Pede, fecha a caixa e devolve quem responde. */
  async function pedirEFechar(preparar: () => Promise<void>, qual: string) {
    const resposta = adiada<LiderAberto>();
    await montar({ abrir_lider: resposta.responder });
    await abrirCaixa();
    await preparar();
    await clicar(qual);
    await clicar("Fechar: Novo líder");
    return resposta;
  }

  test("abriu: diz, sem abrir o terminal nem tomar o foco, até a pessoa ir a ele", async () => {
    const { dar } = await pedirEFechar(() => escrever(TAREFA, "Fazer o site"), "Abrir CTO: horta");
    expect(rodape().queryByText(/CTO de horta/)).toBeNull();
    await dar(aberto({ nome: "cto-horta" }));
    expect(rodape().getByText(/CTO de horta aberto/).closest("[aria-live=polite]")).toBeTruthy();
    expect([document.activeElement, abas().includes("Terminal: cto-horta")]).toEqual([mais(), false]);
    await act(async () => { fireEvent.click(noRodape("Abrir terminal: CTO de horta")); });
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Terminal: cto-horta" }));
    expect(rodape().queryByText(/CTO de horta/)).toBeNull();
    await abrirCaixa();
    expect(campo(TAREFA).value).toBe("");
  });

  test("não abriu, numa frente de Outra: diz por quê até a pessoa fechar, e a tarefa continua escrita", async () => {
    const { negar } = await pedirEFechar(async () => {
      await frente(/^Outra/);
      await escrever(NOME, "Vendas");
      await escrever(TAREFA, "Vender");
    }, "Abrir líder de Vendas: horta");
    await negar("O disco desta pasta não respondeu.");
    expect(rodape().getByText(/O líder de Vendas de horta não abriu: O disco desta pasta não respondeu\./)).toBeTruthy();
    expect(rodape().queryByRole("button", { name: /^Abrir terminal/ })).toBeNull();
    await act(async () => { fireEvent.click(noRodape("Fechar aviso: líder de Vendas de horta")); });
    expect(rodape().queryByText(/não abriu/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Blocos" }));
    await abrirCaixa();
    expect(campo(TAREFA).value).toBe("Vender");
  });

  test("já estava aberto: diz que a tarefa não foi, com a caixa aberta ou fechada, e só se havia uma", async () => {
    const ja = aberto({ terminal: "t4", nome: "cto-horta", ja_aberto: true }), NAO_FOI = /O CTO de horta já estava aberto\. A primeira tarefa não foi enviada\./;
    const { dar } = await pedirEFechar(() => escrever(TAREFA, "Fazer o site"), "Abrir CTO: horta");
    await dar(ja);
    expect(rodape().getByText(NAO_FOI)).toBeTruthy();
    expect(noRodape("Abrir terminal: CTO de horta")).toBeTruthy();
    // De novo, sem fechar a caixa: o terminal abre, e o recado não oferece abri-lo.
    await abrirCaixa();
    await clicar("Abrir CTO: horta");
    fechada();
    expect(rodape().getByText(NAO_FOI)).toBeTruthy();
    expect([abas().includes("Terminal: cto-horta"), rodape().queryByRole("button", { name: /^Abrir terminal/ })]).toEqual([true, null]);
    await abrirCaixa();
    await escrever(TAREFA, " ");
    await clicar("Abrir CTO: horta");
    expect(rodape().queryByText(/CTO de horta/)).toBeNull();
  });

  test("com outra caixa já aberta, o recado espera ela fechar: atrás dela, ninguém o alcança", async () => {
    const { negar } = await pedirEFechar(async () => {}, "Abrir CTO: horta");
    await abrirCaixa();
    await negar("O disco desta pasta não respondeu.");
    expect([caixa().getByRole("alert").textContent, rodape().queryByText(/não abriu/)]).toEqual(["O disco desta pasta não respondeu.", null]);
    await clicar("Fechar: Novo líder");
    expect(rodape().getByText(/O CTO de horta não abriu/)).toBeTruthy();
  });

  test("com a pasta de cima no nome, a frase continua clara", async () => {
    const resposta = adiada<LiderAberto>();
    await montar({ equipes: [equipe("C:/a/site"), equipe("C:/b/site")], abrir_lider: resposta.responder });
    await abrirCaixa();
    await clicar("Abrir CTO: site, em b");
    expect(caixa().getByText("Abrindo o CTO de site, em b…")).toBeTruthy();
    await clicar("Fechar: Novo líder");
    await resposta.negar("O Herdr não respondeu.");
    expect(rodape().getByText(/O CTO de site, em b, não abriu: O Herdr não respondeu\./)).toBeTruthy();
  });
});

describe("presa, com o motivo", () => {
  test.each([
    ["Espere os líderes voltarem.", { volta: { ...PARADA, rodando: true } }],
    ["Espere os líderes voltarem.", { volta: null }],
    ["Sem conexão com o Herdr.", { conexao: { ok: false, erro: "Parado." } }],
    ["Conectando ao Herdr…", { terminais: null }],
  ])("%s", async (motivo, estado) => {
    const nucleo = await montar({ estado });
    await abrirCaixa();
    const abre = botao("Abrir CTO: jardim");
    expect([preso(abre), porque(abre)]).toEqual([true, motivo]);
    await clicar("Abrir CTO: jardim");
    expect(pedidos(nucleo)).toEqual([]);
  });
});

describe("Outra pasta", () => {
  test("a escolhida entra na lista, com o foco no botão dela, e nada abre sozinho", async () => {
    const nucleo = await montar({ escolher_pasta: "C:/projetos/oficina" });
    await abrirCaixa();
    botao("Escolher: Outra pasta").focus();
    nucleo.respostas.equipes = [equipe(LOJA, DEV), equipe("C:/projetos/oficina")];
    await clicar("Escolher: Outra pasta");
    expect(document.activeElement).toBe(botao("Abrir CTO: oficina"));
    expect(pedidos(nucleo)).toEqual([]);
  });

  test("uma que é só a frente de outro projeto também aparece, se foi ela a escolhida", async () => {
    await montar({ equipes: [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT)], escolher_pasta: `${LOJA}/marketing` });
    await abrirCaixa();
    expect(linhas()).toHaveLength(2);
    await clicar("Escolher: Outra pasta");
    expect(linhas()[1]).toMatch(/^loja\/marketing: /);
  });

  test("desistir não muda nada, e uma falha é dita", async () => {
    const nucleo = await montar({ escolher_pasta: null });
    await abrirCaixa();
    const antes = linhas();
    await clicar("Escolher: Outra pasta");
    expect([linhas(), caixa().queryByRole("alert")]).toEqual([antes, null]);
    nucleo.respostas.escolher_pasta = () => { throw "O Dux não consegue usar uma pasta com este nome."; };
    await clicar("Escolher: Outra pasta");
    expect(caixa().getByRole("alert").textContent).toBe("O Dux não consegue usar uma pasta com este nome.");
  });
});

describe("com organizações", () => {
  const PADARIA = "C:/projetos/padaria", OFICINA = "C:/projetos/oficina";
  const equipes = [equipe(LOJA, DEV), equipe(JARDIM, DEV), equipe(PADARIA, DEV)];
  const nomes = () => linhas().map((l) => l.split(":")[0]);
  const pergunta = () => caixa().queryByRole("group", { name: "De qual organização é, se for nova?" });
  const organizacao = (nome: string) => act(async () => { fireEvent.click(within(pergunta()!).getByRole("radio", { name: nome })); });

  test("com uma só, nada muda: nenhuma pergunta, e a pasta vai sem organização", async () => {
    const { de } = await montar({ equipes, estado: { organizacoes: soPessoal }, escolher_pasta: null });
    await abrirCaixa();
    expect([nomes(), pergunta(), preso(botao("Escolher: Outra pasta"))]).toEqual([["loja", "jardim", "padaria", "Outra pasta"], null, false]);
    await clicar("Escolher: Outra pasta");
    expect(de("escolher_pasta")).toEqual([{ organizacao: null }]);
  });

  test("numa organização, a caixa só tem os projetos dela, e uma pasta nova já nasce dela", async () => {
    const nucleo = await montar({ equipes, estado: { organizacoes: duasOrganizacoes("empresa") }, escolher_pasta: OFICINA });
    await abrirCaixa();
    expect([nomes(), pergunta()]).toEqual([["padaria", "Outra pasta"], null]);
    nucleo.respostas.equipes = [...equipes, equipe(OFICINA)];
    nucleo.respostas.escolher_pasta = async () => {
      await emit("dux://organizacoes", duasOrganizacoes("empresa", { "c:/projetos/padaria": "empresa", [OFICINA.toLowerCase()]: "empresa" }));
      return OFICINA;
    };
    await clicar("Escolher: Outra pasta");
    expect(nucleo.de("escolher_pasta")).toEqual([{ organizacao: "empresa" }]);
    expect(linhas().slice(0, 2)).toEqual(["padaria: time montado [Abrir CTO]", "oficina: sem time: ele entrevista você [Abrir CTO]"]);
  });

  test("uma frente cujo projeto é de outra organização aparece na dela", async () => {
    const orgs = duasOrganizacoes("empresa", { "c:/projetos/loja/marketing": "empresa" });
    await montar({ equipes: [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT)], estado: { organizacoes: orgs } });
    await abrirCaixa();
    expect(nomes()).toEqual(["loja/marketing", "Outra pasta"]);
  });

  test("em Todas, Outra pasta pergunta de quem ela é antes de abrir a janela, e Escolher espera a resposta", async () => {
    const { de } = await montar({ equipes, estado: { organizacoes: duasOrganizacoes() }, escolher_pasta: null });
    await abrirCaixa();
    expect(nomes()).toEqual(["loja", "jardim", "padaria", "Outra pasta"]);
    expect(within(pergunta()!).getAllByRole<HTMLInputElement>("radio").map((r) => [r.closest("label")!.textContent, r.closest("label")!.querySelector<HTMLElement>(".ponto")!.style.background, r.checked])).toEqual([
      ["Pessoal", "var(--projeto-0)", false], ["Empresa", "var(--projeto-1)", false],
    ]);
    const escolher = botao("Escolher: Outra pasta");
    expect([preso(escolher), porque(escolher)]).toEqual([true, "Escolha a organização."]);
    await clicar("Escolher: Outra pasta");
    expect(de("escolher_pasta")).toEqual([]);
    await organizacao("Empresa");
    expect([preso(escolher), escolher.getAttribute("aria-describedby"), caixa().queryByText("Escolha a organização.")]).toEqual([false, null, null]);
    expect(caixa().getByRole<HTMLInputElement>("radio", { name: /^CTO/ }).checked).toBe(true);
    await clicar("Escolher: Outra pasta");
    expect([de("escolher_pasta"), de("mover_projeto")]).toEqual([[{ organizacao: "empresa" }], []]);
  });

  test("a que já é projeto de outra organização diz de qual, abre e não muda de lugar", async () => {
    const nucleo = await montar({ equipes, estado: { organizacoes: duasOrganizacoes("pessoal") }, escolher_pasta: PADARIA });
    await abrirCaixa();
    expect(nomes()).toEqual(["loja", "jardim", "Outra pasta"]);
    botao("Escolher: Outra pasta").focus();
    await clicar("Escolher: Outra pasta");
    expect(linhas()[2]).toBe("padaria: projeto de Empresa, time montado [Abrir CTO]");
    expect(document.activeElement).toBe(botao("Abrir CTO: padaria"));
    await clicar("Abrir CTO: padaria");
    expect([pedidos(nucleo).map((p) => p.pasta), nucleo.de("mover_projeto")]).toEqual([[PADARIA], []]);
  });

  test("diz também quando é a subpasta em que o líder vai abrir que é de outra", async () => {
    const orgs = duasOrganizacoes("pessoal", { "c:/projetos/loja/marketing": "empresa" });
    const nucleo = await montar({ equipes: [equipe(LOJA, DEV), equipe(`${LOJA}/marketing`, MKT)], estado: { organizacoes: orgs } });
    await abrirCaixa();
    expect(linhas()[0]).toBe("loja: CTO aberto [Abrir terminal]");
    await frente(/^CMO/);
    expect(linhas()[0]).toBe("loja: projeto de Empresa, time montado [Abrir CMO em marketing/]");
    await nucleo.emitir("organizacoes", { ...orgs, na_tela: null });
    expect(linhas()[0]).toBe("loja: time montado [Abrir CMO em marketing/]");
  });

  test("em Todas também, e mudar a resposta depois não muda o que a linha diz", async () => {
    await montar({ equipes, estado: { organizacoes: duasOrganizacoes() }, escolher_pasta: PADARIA });
    await abrirCaixa();
    await organizacao("Pessoal");
    await clicar("Escolher: Outra pasta");
    expect(linhas()[2]).toBe("padaria: projeto de Empresa, time montado [Abrir CTO]");
    await organizacao("Empresa");
    expect(linhas()[2]).toBe("padaria: projeto de Empresa, time montado [Abrir CTO]");
    await clicar("Escolher: Outra pasta");
    expect(linhas()[2]).toBe("padaria: time montado [Abrir CTO]");
  });

  test("diz de qual é também a que está com o líder aberto", async () => {
    await montar({ terminais: [{ ...cto, name: "cto-padaria", cwd: PADARIA }], equipes, estado: { organizacoes: duasOrganizacoes("pessoal") }, escolher_pasta: PADARIA });
    await abrirCaixa();
    await clicar("Escolher: Outra pasta");
    expect(linhas()[2]).toBe("padaria: projeto de Empresa, CTO aberto [Abrir terminal]");
  });
});

describe("o foco e o que ficou escrito", () => {
  test("o nome da frente sobrevive a fechar a caixa, e sai com o líder que abriu", async () => {
    await montar();
    await abrirCaixa();
    await frente(/^Outra/);
    await escrever(NOME, "Vendas");
    await clicar("Fechar: Novo líder");
    await abrirCaixa();
    await frente(/^Outra/);
    expect(campo(NOME).value).toBe("Vendas");
    await clicar("Abrir líder de Vendas: horta");
    fechada();
    await abrirCaixa();
    await frente(/^Outra/);
    expect(campo(NOME).value).toBe("");
  });

  test("começa na frente marcada; Esc e Fechar o devolvem ao botão que abriu, e a tarefa sobrevive", async () => {
    await montar();
    await abrirCaixa();
    expect(document.activeElement).toBe(caixa().getByRole("radio", { name: /^CTO/ }));
    await escrever(TAREFA, "Fazer o site");
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); });
    fechada();
    expect(document.activeElement).toBe(mais());
    await abrirCaixa();
    expect(campo(TAREFA).value).toBe("Fazer o site");
    await clicar("Fechar: Novo líder");
    fechada();
    expect(document.activeElement).toBe(mais());
  });

  test("o que chega não tira o foco nem troca ninguém de lugar", async () => {
    const { emitir } = await montar();
    await abrirCaixa();
    campo(TAREFA).focus();
    await emitir("terminais", [cto, { ...cto, address: "t3", name: "cto-jardim", cwd: JARDIM }]);
    expect(document.activeElement).toBe(campo(TAREFA));
    expect(linhas().slice(0, 2)).toEqual(["loja: CTO aberto [Abrir terminal]", "jardim: CTO aberto [Abrir terminal]"]);
  });
});

test("os times são lidos ao abrir o Dux e a caixa, quando muda a lista ou um líder, e quando a janela volta ao foco", async () => {
  const { de, emitir } = await montar();
  let antes = de("equipes").length;
  expect(antes).toBeGreaterThan(0);
  const leu = () => { const n = de("equipes").length - antes; antes += n; return n; };
  await emitir("terminais", [{ ...cto, status: "working" }]);
  expect(leu()).toBe(0);
  await emitir("terminais", []);
  expect(leu()).toBe(1);
  await emitir("projetos", [LOJA]);
  expect(leu()).toBe(1);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(leu()).toBe(1);
  await abrirCaixa();
  expect(leu()).toBe(1);
});

test("uma leitura que falha, ou que chega fora de ordem, não troca a lista que já se tinha", async () => {
  const nucleo = await montar(), velha = adiada<Equipe[]>();
  await abrirCaixa();
  const reler = () => act(async () => { window.dispatchEvent(new Event("focus")); });
  nucleo.respostas.equipes = () => { throw "não deu"; };
  await reler();
  expect(linhas()).toHaveLength(4);
  nucleo.respostas.equipes = velha.responder;
  await reler();
  nucleo.respostas.equipes = [equipe(LOJA, DEV)];
  await reler();
  await velha.dar([]);
  expect(linhas()).toHaveLength(2);
});

describe("com os líderes novos no motor do Dux", () => {
  const MOTOR = { ligado: true, erro: null, lido: true, herdr_lido: true }, DIZ = "Abre no motor do Dux, em teste.";
  test("a caixa diz onde ele abre, e só com a opção ligada", async () => {
    const nucleo = await montar({ estado: { motor: MOTOR } });
    await abrirCaixa();
    expect(caixa().getByText(DIZ)).toBeTruthy();
    await nucleo.emitir("motor", { ...MOTOR, ligado: false });
    expect(caixa().queryByText(DIZ)).toBeNull();
  });
  test("se ele não responde, diz por quê antes do clique; desligado, isso não interessa", async () => {
    const NAO = "Não achei o motor do Dux. Instale o Dux de novo.";
    const nucleo = await montar({ estado: { motor: { ...MOTOR, erro: NAO, lido: false } } });
    await abrirCaixa();
    expect([preso(botao("Abrir CTO: jardim")), porque(botao("Abrir CTO: jardim"))]).toEqual([true, NAO]);
    await clicar("Abrir CTO: jardim");
    expect(pedidos(nucleo)).toEqual([]);
    await nucleo.emitir("motor", { ...MOTOR, ligado: false, erro: NAO });
    expect(preso(botao("Abrir CTO: jardim"))).toBe(false);
  });
  test("sem o Herdr no computador, ele não faz falta: quem recusa é o núcleo", async () => {
    const SEM_HC = { ok: false, erro: "O núcleo do Herdr (hc) não foi encontrado.", falta: true };
    const nucleo = await montar({ terminais: [], estado: { motor: MOTOR, conexao: SEM_HC, volta: null } });
    await abrirCaixa();
    expect(preso(botao("Abrir CTO: jardim"))).toBe(false);
    // Uma atualização tira o hc por um instante, e os agentes dele continuam.
    await nucleo.emitir("terminais", [cto]);
    expect([preso(botao("Abrir CTO: jardim")), porque(botao("Abrir CTO: jardim"))]).toEqual([true, "Sem conexão com o Herdr."]);
    await nucleo.emitir("terminais", []);
    await nucleo.emitir("conexao", { ok: false, erro: "O Herdr parou." });
    expect(preso(botao("Abrir CTO: jardim"))).toBe(true);
    await nucleo.emitir("conexao", SEM_HC);
    await nucleo.emitir("motor", { ...MOTOR, ligado: false });
    expect(preso(botao("Abrir CTO: jardim"))).toBe(true);
  });
  test("um que não avisa o estado abre o terminal, e nunca é trazido de volta", async () => {
    await montar({ terminais: [terminal({ ...cto, address: "d1", status: null })], estado: { motor: MOTOR } });
    await abrirCaixa();
    expect(linhas()[0]).toBe("loja: CTO não avisa o estado [Abrir terminal]");
  });
});

describe("recomenda o ai-memory uma vez", () => {
  const FRASE = "Seus agentes podem lembrar do que já fizeram, com o ai-memory. É opcional.";
  const SEM = { tem_memoria: false }, CONHECER = "Conhecer: ai-memory", AGORA_NAO = "Agora não: ai-memory";
  const aLinha = () => caixa().queryByText(FRASE);
  const respondeu = ({ de }: { de(c: string): unknown[] }) => de("responder_memoria").length;

  test("só a quem não o tem, no fim da caixa, com os dois botões quietos", async () => {
    await montar(SEM);
    await abrirCaixa();
    expect(aLinha()!.compareDocumentPosition(caixa().getByRole("list")) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect([CONHECER, AGORA_NAO].map((b) => botao(b).dataset.quieto)).toEqual(["true", "true"]);
  });

  test.each<[string, unknown]>([["quem já o tem", true], ["o núcleo que ainda não respondeu", () => new Promise(() => {})], ["um erro", () => { throw "não deu"; }]])("não com %s", async (_, tem_memoria) => {
    const { de } = await montar({ tem_memoria });
    await abrirCaixa();
    expect([de("tem_memoria").length, aLinha()]).toEqual([1, null]);
  });

  test("já respondida, nem procura", async () => {
    const { de } = await montar({ ...SEM, respondida: true });
    await abrirCaixa();
    expect([de("tem_memoria").length, aLinha()]).toEqual([0, null]);
  });

  test("Conhecer responde, fecha a caixa e leva à seção, sem perder a tarefa", async () => {
    // O jsdom não rola nada.
    Element.prototype.scrollIntoView ??= () => {};
    const nucleo = await montar({ ...SEM, ler_memoria: { estado: "sem_programa" } });
    await abrirCaixa();
    await escrever(TAREFA, "Fazer o site");
    await clicar(CONHECER);
    fechada();
    expect(respondeu(nucleo)).toBe(1);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Memória dos agentes" }));
    await abrirCaixa();
    expect([campo(TAREFA).value, aLinha(), nucleo.de("tem_memoria").length]).toEqual(["Fazer o site", null, 1]);
  });

  test("Agora não responde e tira a linha, com o foco no título; e ela não volta, nem se não deu para gravar", async () => {
    const nucleo = await montar({ ...SEM, responder_memoria: () => { throw "O disco está cheio."; } });
    await abrirCaixa();
    botao(AGORA_NAO).focus();
    await clicar(AGORA_NAO);
    expect([respondeu(nucleo), aLinha(), document.activeElement]).toEqual([1, null, caixa().getByRole("heading", { name: "Novo líder" })]);
    await clicar("Fechar: Novo líder");
    await abrirCaixa();
    expect([aLinha(), nucleo.de("tem_memoria").length]).toEqual([null, 1]);
  });

  test("fechar a caixa não é resposta: na próxima, ela está lá", async () => {
    const nucleo = await montar(SEM);
    await abrirCaixa();
    await clicar("Fechar: Novo líder");
    await abrirCaixa();
    expect([respondeu(nucleo), !!aLinha()]).toEqual([0, true]);
  });

  test("abrir um líder com ela à vista é resposta; um que não abriu, não", async () => {
    const nucleo = await montar({ ...SEM, abrir_lider: () => { throw "O disco desta pasta não respondeu."; } });
    await abrirCaixa();
    await clicar("Abrir CTO: jardim");
    expect([respondeu(nucleo), !!aLinha()]).toEqual([0, true]);
    nucleo.respostas.abrir_lider = aberto();
    await clicar("Abrir CTO: jardim");
    fechada();
    expect(respondeu(nucleo)).toBe(1);
    await abrirCaixa();
    expect(aLinha()).toBeNull();
  });

  test("sem ela à vista, abrir um líder não responde por ninguém: ou não há linha, ou ninguém rolou até ela", async () => {
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    try {
      const nucleo = await montar({ tem_memoria: true });
      await abrirCaixa();
      await clicar("Abrir CTO: jardim");
      nucleo.respostas.tem_memoria = false;
      await abrirCaixa();
      expect(aLinha()).toBeTruthy();
      await clicar("Abrir CTO: horta");
      fechada();
      expect(respondeu(nucleo)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("a que chega com a caixa já aberta não tira o foco, e a caixa só cresce para baixo", async () => {
    const { responder, dar } = adiada<boolean>();
    await montar({ tem_memoria: responder });
    await abrirCaixa();
    const dialogo = screen.getByRole<HTMLDialogElement>("dialog"), antes = linhas();
    dialogo.getBoundingClientRect = () => ({ top: 120 }) as DOMRect;
    campo(TAREFA).focus();
    await dar(false);
    expect(aLinha()).toBeTruthy();
    expect([document.activeElement, linhas(), dialogo.style.getPropertyValue("--alto")]).toEqual([campo(TAREFA), antes, "120px"]);
    // Com outro tamanho de janela tudo já se move: a caixa volta para o meio.
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(dialogo.style.getPropertyValue("--alto")).toBe("");
  });

  test("espera a lista de projetos: antes dela, a caixa ainda é pequena, e ficaria presa baixo demais", async () => {
    const { responder, dar } = adiada<Equipe[]>();
    await montar({ ...SEM, equipes: responder });
    await abrirCaixa();
    const dialogo = screen.getByRole<HTMLDialogElement>("dialog");
    // O alto depende do que já está na caixa, e a linha não pode estar nela ao medir.
    dialogo.getBoundingClientRect = () => ({ top: aLinha() ? 1 : linhas().length > 1 ? 40 : 200 }) as DOMRect;
    expect([aLinha(), dialogo.style.getPropertyValue("--alto")]).toEqual([null, ""]);
    await dar([equipe(JARDIM, DEV)]);
    expect([!!aLinha(), dialogo.style.getPropertyValue("--alto")]).toEqual([true, "40px"]);
  });

  test("a que chega no meio de uma abertura não foi lida: não é resposta; a que a pessoa já via antes do clique é", async () => {
    const tem = adiada<boolean>(), primeiro = adiada<LiderAberto>(), segundo = adiada<LiderAberto>();
    const nucleo = await montar({ tem_memoria: tem.responder, abrir_lider: primeiro.responder });
    await abrirCaixa();
    await clicar("Abrir CTO: jardim");
    await tem.dar(false);
    expect(aLinha()).toBeTruthy();
    await primeiro.dar(aberto());
    fechada();
    expect(respondeu(nucleo)).toBe(0);
    Object.assign(nucleo.respostas, { ...SEM, abrir_lider: segundo.responder });
    await abrirCaixa();
    expect(aLinha()).toBeTruthy();
    await clicar("Abrir CTO: horta");
    await segundo.dar(aberto());
    fechada();
    expect(respondeu(nucleo)).toBe(1);
  });

  test("uma resposta que chega com a caixa já fechada não faz nada", async () => {
    const { responder, dar } = adiada<boolean>();
    await montar({ tem_memoria: responder });
    await abrirCaixa();
    await clicar("Fechar: Novo líder");
    await dar(false);
    fechada();
  });
});
