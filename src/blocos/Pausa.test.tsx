import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { tresBlocos } from "../../tests/arranjo";
import { nucleoFalso, tudoLido } from "../../tests/nucleo";
import { AparenciaProvider } from "../estado/aparencia";
import { DuxProvider } from "../estado/useDux";
import { INICIAL } from "../regras/aparencia";
import type { PausaDoModelo } from "../tipos";
import { Arranjo } from "./Arranjo";

const AGORA = 1790000060_000;
const usoDo = (nome: string, rotulo: string) => ({ nome, rotulo, limites: { em: AGORA / 1000, janelas: [{ nome: "5 horas", usado: 10, volta: null }, { nome: "semana", usado: 20, volta: null }] }, pausa: null });
const uso = [usoDo("claude", "Claude"), usoDo("codex", "Codex")];
const PAUSA: PausaDoModelo = { on: true, "5 horas": 80, semana: 80 };

/** Com o arquivo das pausas de mentira: `arquivo` é o que está nele, e muda como no núcleo, que o relê depois de cada mudança. */
async function montar({ claude = {}, respostas = {} }: { claude?: Partial<PausaDoModelo>; respostas?: Record<string, unknown> } = {}) {
  vi.useFakeTimers({ now: AGORA });
  const arquivo: Record<string, PausaDoModelo> = { claude: { ...PAUSA, ...claude }, codex: { ...PAUSA } };
  const lidos = () => ({ uso, pendentes: [], pausas: structuredClone(arquivo), pausas_em: Date.now(), erro: null, erro_pausas: null });
  const nucleo = nucleoFalso({
    estado_atual: { ...tudoLido, limites: lidos() },
    tentar_de_novo: () => null,
    mudar_pausa: ({ modelo, campo, de, para }: { modelo: string; campo: string; de: unknown; para: unknown }) => {
      const chave = (campo === "5h" ? "5 horas" : campo) as "semana";
      if (arquivo[modelo][chave] !== de) return false;
      arquivo[modelo][chave] = para as number;
      return true;
    },
    ...respostas,
  });
  await act(async () => { render(<AparenciaProvider salva={INICIAL}><DuxProvider responderDepois={{}}><Arranjo salvo={tresBlocos()} aoMudar={vi.fn()} /></DuxProvider></AparenciaProvider>); });
  return { ...nucleo, arquivo, gravadas: () => nucleo.de("mudar_pausa"), reler: (resto: object = {}) => nucleo.emitir("limites", { ...lidos(), ...resto }) };
}

const linha = (nome = "Claude") => within(screen.getByRole("tabpanel", { name: "Limites" })).getAllByRole("listitem").find((li) => li.textContent!.startsWith(nome))!;
const na = (nome?: string) => within(linha(nome));
const botao = (nome: string, de = "Claude") => na(de).getByRole("button", { name: `${nome}: a pausa do ${de}` });
const semBotao = (nome: string) => expect(na().queryByRole("button", { name: `${nome}: a pausa do Claude` })).toBeNull();
const clicar = (el: HTMLElement) => act(async () => { el.focus(); fireEvent.click(el); });
const abrir = (nome?: string) => clicar(botao("Mudar", nome));
const caixa = () => na().getByRole("checkbox", { name: "Perguntar antes de usar este modelo perto do limite" }) as HTMLInputElement;
const campo = (qual: "Nas 5 horas" | "Na semana", nome?: string) => na(nome).getByRole("spinbutton", { name: new RegExp(`^${qual}, a partir de`) }) as HTMLInputElement;
const escrever = (qual: "Nas 5 horas" | "Na semana", valor: string) => act(async () => { fireEvent.change(campo(qual), { target: { value: valor } }); });
const gravar = () => clicar(botao("Gravar"));
const dito = () => na().getByRole("status").textContent;
const fechada = () => expect(na().queryByRole("checkbox")).toBeNull();

test("Mudar abre os campos com os valores de agora, com o foco na caixa", async () => {
  await montar({ claude: { "5 horas": 75 } });
  expect(linha().textContent).toContain("Pergunta antes de usar: 75% nas 5 h, 80% na semana");
  await abrir();
  expect([caixa().checked, campo("Nas 5 horas").value, campo("Na semana").value]).toEqual([true, "75", "80"]);
  expect(document.activeElement).toBe(caixa());
  expect(na().getByText("Vale a partir da próxima tarefa.")).toBeTruthy();
  expect(linha().textContent).not.toContain("Pergunta antes de usar:");
});

test.each(["Esc", "Cancelar"])("%s fecha sem gravar e devolve o foco a Mudar", async (como) => {
  const { gravadas } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  if (como === "Esc") await act(async () => { fireEvent.keyDown(campo("Nas 5 horas"), { key: "Escape" }); });
  else await clicar(botao("Cancelar"));
  fechada();
  expect(document.activeElement).toBe(botao("Mudar"));
  expect(gravadas()).toEqual([]);
  await abrir();
  expect(campo("Nas 5 horas").value).toBe("80");
});

test("um modelo aberto por vez", async () => {
  await montar();
  await abrir();
  await abrir("Codex");
  fechada();
  expect(campo("Nas 5 horas", "Codex").value).toBe("80");
});

test("as duas porcentagens: uma gravação depois da outra, cada uma com o que a tela mostrava", async () => {
  const soltar: (() => void)[] = [];
  const { gravadas, reler, arquivo } = await montar({ claude: { semana: 60 }, respostas: { mudar_pausa: () => new Promise((r) => soltar.push(() => r(true))) } });
  await abrir();
  await escrever("Nas 5 horas", "90");
  await escrever("Na semana", "70");
  await gravar();
  expect(dito()).toBe("Gravando…");
  expect(gravadas()).toEqual([{ modelo: "claude", campo: "5h", de: 80, para: 90 }]);
  await act(async () => soltar[0]());
  expect(gravadas().slice(1)).toEqual([{ modelo: "claude", campo: "semana", de: 60, para: 70 }]);
  await act(async () => soltar[1]());
  fechada();
  expect(dito()).toBe("Claude pergunta a partir de 90% nas 5 horas e 70% na semana.");
  expect(linha().textContent).toContain("Pergunta antes de usar: 90% nas 5 h, 70% na semana");
  expect(document.activeElement).toBe(linha());
  Object.assign(arquivo.claude, { "5 horas": 90, semana: 70 });
  await reler();
  expect(dito()).toContain("90% nas 5 horas");
  // Mudou de novo no Herdr: a frase não valeria mais.
  arquivo.claude.semana = 50;
  await reler();
  expect(dito()).toBe("");
});

test.each(["80", "080"])("sem mudança, nada é gravado: %s", async (valor) => {
  const { gravadas } = await montar();
  await abrir();
  await escrever("Nas 5 horas", valor);
  await gravar();
  fechada();
  expect(gravadas()).toEqual([]);
  expect(document.activeElement).toBe(botao("Mudar"));
});

test("desligar e ligar, cada um com a sua frase", async () => {
  const { gravadas } = await montar();
  await abrir();
  await clicar(caixa());
  expect(na().queryByRole("spinbutton")).toBeNull();
  await gravar();
  expect(gravadas()).toEqual([{ modelo: "claude", campo: "on", de: true, para: false }]);
  expect(dito()).toBe("Claude não pergunta mais perto do limite.");
  expect(linha().textContent).toContain("Não pergunta antes de usar.");
  await abrir();
  expect(dito()).toBe("");
  await clicar(caixa());
  await escrever("Nas 5 horas", "90");
  await gravar();
  expect(gravadas().slice(1).map((g) => g.campo)).toEqual(["on", "5h"]);
  expect(dito()).toBe("Claude voltou a perguntar perto do limite. Claude pergunta a partir de 90% nas 5 horas.");
});

test("uma porcentagem mudada e depois a pausa desligada: só a pausa é gravada", async () => {
  const { gravadas } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "");
  await clicar(caixa());
  await gravar();
  expect(gravadas().map((g) => g.campo)).toEqual(["on"]);
});

test.each(["0", "100", "", "8.5", "-3"])("%j não é gravado, e o campo diz por quê", async (valor) => {
  const { gravadas } = await montar();
  await abrir();
  await escrever("Na semana", valor);
  expect(linha().textContent).not.toContain("Use um número");
  await gravar();
  expect(gravadas()).toEqual([]);
  const errado = campo("Na semana");
  expect(document.getElementById(errado.getAttribute("aria-describedby")!)!.textContent).toBe("Use um número de 1 a 99.");
  expect([errado.getAttribute("aria-invalid"), document.activeElement]).toEqual(["true", errado]);
  expect(campo("Nas 5 horas").getAttribute("aria-invalid")).toBeNull();
  await escrever("Na semana", "99");
  expect(campo("Na semana").getAttribute("aria-describedby")).toBeNull();
  await gravar();
  expect(gravadas()).toEqual([{ modelo: "claude", campo: "semana", de: 80, para: 99 }]);
});

test("a segunda falha: diz a que gravou e a que não, e Desfazer volta só a que gravou", async () => {
  let falha = true;
  const { gravadas } = await montar({ respostas: { mudar_pausa: ({ campo }: { campo: string }) => { if (campo === "semana" && falha) throw "O Herdr não guardou a mudança. Tente de novo."; return true; } } });
  await abrir();
  await escrever("Nas 5 horas", "90");
  await escrever("Na semana", "70");
  await gravar();
  expect(dito()).toBe("Claude pergunta a partir de 90% nas 5 horas.");
  expect(na().getByRole("alert").textContent).toBe("Não deu para mudar a pausa do Claude na semanaO Herdr não guardou a mudança. Tente de novo.");
  // "Confira o número": ele está à vista, e o que a pessoa escreveu também.
  expect(linha().textContent).toContain("Pergunta antes de usar: 90% nas 5 h, 80% na semana");
  expect([campo("Nas 5 horas").value, campo("Na semana").value]).toEqual(["90", "70"]);
  await clicar(botao("Desfazer"));
  expect(gravadas().slice(2)).toEqual([{ modelo: "claude", campo: "5h", de: 90, para: 80 }]);
  expect([campo("Nas 5 horas").value, campo("Na semana").value]).toEqual(["80", "70"]);
  falha = false;
  await gravar();
  expect(gravadas().slice(3)).toEqual([{ modelo: "claude", campo: "semana", de: 80, para: 70 }]);
  expect(na().queryByRole("alert")).toBeNull();
});

test("se não deu para ligar, as porcentagens não são gravadas", async () => {
  const { gravadas } = await montar({ claude: { on: false }, respostas: { mudar_pausa: () => { throw "Este modelo não tem pausa."; } } });
  await abrir();
  await clicar(caixa());
  await escrever("Na semana", "70");
  await gravar();
  expect(gravadas()).toHaveLength(1);
  expect(na().getByRole("alert").textContent).toContain("Não deu para mudar a pausa do ClaudeEste modelo não tem pausa.");
  expect([caixa().checked, campo("Na semana").value]).toEqual([true, "70"]);
});

test("mudou no Herdr com os campos abertos: nada é gravado, e eles mostram o valor de agora", async () => {
  const { gravadas, arquivo, reler } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  arquivo.claude["5 horas"] = 70;
  await gravar();
  expect(gravadas()).toEqual([{ modelo: "claude", campo: "5h", de: 80, para: 90 }]);
  expect(dito()).toBe("A pausa do Claude mudou no Herdr enquanto isso. Lendo a de agora…");
  semBotao("Desfazer");
  await reler();
  expect(dito()).toBe("A pausa do Claude mudou no Herdr enquanto isso. Esta é a de agora.");
  expect(campo("Nas 5 horas").value).toBe("70");
  await escrever("Nas 5 horas", "90");
  await gravar();
  expect(gravadas()[1]).toEqual({ modelo: "claude", campo: "5h", de: 70, para: 90 });
  expect(arquivo.claude["5 horas"]).toBe(90);
});

test("um dado novo não troca o que a pessoa escreve nem o que a tela mostrava quando ela abriu", async () => {
  const { gravadas, arquivo, reler } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "9");
  campo("Nas 5 horas").focus();
  Object.assign(arquivo.claude, { "5 horas": 70, semana: 60 });
  await reler();
  expect([campo("Nas 5 horas").value, campo("Na semana").value]).toEqual(["9", "80"]);
  expect(document.activeElement).toBe(campo("Nas 5 horas"));
  await gravar();
  expect(gravadas()).toEqual([{ modelo: "claude", campo: "5h", de: 80, para: 9 }]);
  // Também o campo em que ela não escreveu: ao lado de "Esta é a de agora", um número velho enganaria.
  expect(dito()).toContain("Esta é a de agora.");
  expect([campo("Nas 5 horas").value, campo("Na semana").value]).toEqual(["70", "60"]);
});

test("o Herdr já tinha ligado: o que ela escreveu fica, com a pausa de agora à vista", async () => {
  const { gravadas, arquivo, reler } = await montar({ claude: { on: false } });
  await abrir();
  await clicar(caixa());
  await escrever("Nas 5 horas", "90");
  arquivo.claude.on = true;
  await gravar();
  await reler();
  expect(gravadas().map((g) => g.campo)).toEqual(["on"]);
  expect(dito()).toContain("Esta é a de agora.");
  expect(linha().textContent).toContain("Pergunta antes de usar: 80% nas 5 h, 80% na semana");
  expect(campo("Nas 5 horas").value).toBe("90");
});

test("a de agora não foi lida: a tela não fica esperando por ela", async () => {
  const { arquivo, reler } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  arquivo.claude["5 horas"] = 70;
  await gravar();
  await reler({ pausas: { claude: PAUSA }, erro_pausas: "O script do Herdr demorou demais e foi parado." });
  expect(dito()).toBe("A pausa do Claude mudou no Herdr enquanto isso.");
});

test("depois de uma gravação, o que ela volta a escrever guarda o que a tela mostrava ali, e não some", async () => {
  const { gravadas, arquivo, reler } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  arquivo.claude["5 horas"] = 70;
  await gravar();
  await reler();
  await escrever("Nas 5 horas", "95");
  Object.assign(arquivo.claude, { on: false, "5 horas": 60 });
  await reler();
  expect(campo("Nas 5 horas").value).toBe("95");
  await gravar();
  expect(gravadas()[1]).toEqual({ modelo: "claude", campo: "5h", de: 70, para: 95 });
  expect(arquivo.claude["5 horas"]).toBe(60);
});

test("tentar de novo depois de uma falha não pisa no que o Herdr mudou no meio", async () => {
  const { gravadas, arquivo, reler, respostas } = await montar();
  const certo = respostas.mudar_pausa;
  respostas.mudar_pausa = () => { throw "O Herdr não guardou a mudança. Tente de novo."; };
  await abrir();
  await escrever("Nas 5 horas", "90");
  await gravar();
  respostas.mudar_pausa = certo;
  arquivo.claude["5 horas"] = 70;
  await reler();
  await gravar();
  expect(gravadas()[1]).toEqual({ modelo: "claude", campo: "5h", de: 80, para: 90 });
  expect(arquivo.claude["5 horas"]).toBe(70);
  expect(dito()).toContain("Esta é a de agora.");
});

test("Desfazer com o mesmo campo já reescrito: o que ela escreveu fica, e o que o Herdr mudar depois não é pisado", async () => {
  const { gravadas, arquivo, reler, respostas } = await montar();
  const certo = respostas.mudar_pausa as (m: { campo: string }) => boolean;
  respostas.mudar_pausa = (m: { campo: string }) => { if (m.campo === "semana") throw "O Herdr não guardou a mudança. Tente de novo."; return certo(m); };
  await abrir();
  await escrever("Nas 5 horas", "90");
  await escrever("Na semana", "70");
  await gravar();
  await escrever("Nas 5 horas", "95");
  await clicar(botao("Desfazer"));
  expect(campo("Nas 5 horas").value).toBe("95");
  arquivo.claude["5 horas"] = 70;
  await reler();
  await gravar();
  expect(gravadas()[3]).toEqual({ modelo: "claude", campo: "5h", de: 80, para: 95 });
  expect(arquivo.claude["5 horas"]).toBe(70);
});

test("a falha de uma mudança que afinal gravou sai da tela", async () => {
  const { arquivo, reler } = await montar({ respostas: { mudar_pausa: () => { throw "Não deu para saber se gravou. Confira o número antes de tentar de novo."; } } });
  await abrir();
  await escrever("Nas 5 horas", "90");
  await gravar();
  expect(na().getByRole("alert").textContent).toContain("Não deu para saber se gravou.");
  arquivo.claude["5 horas"] = 90;
  await reler();
  expect(na().queryByRole("alert")).toBeNull();
});

test("Desfazer volta ao que era, com o foco na linha", async () => {
  const { gravadas, arquivo } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  await gravar();
  await clicar(botao("Desfazer"));
  expect(gravadas()[1]).toEqual({ modelo: "claude", campo: "5h", de: 90, para: 80 });
  expect(arquivo.claude).toEqual(PAUSA);
  expect(dito()).toBe("A pausa do Claude voltou a ser a de antes.");
  semBotao("Desfazer");
  expect(document.activeElement).toBe(linha());
});

test("Desfazer pela metade diz só o que voltou, e o resto ainda pode ser desfeito", async () => {
  const { arquivo, respostas } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  await escrever("Na semana", "70");
  await gravar();
  const certo = respostas.mudar_pausa as (m: { campo: string }) => boolean;
  respostas.mudar_pausa = (m: { campo: string }) => { if (m.campo === "semana") throw "O Herdr não guardou a mudança. Tente de novo."; return certo(m); };
  await clicar(botao("Desfazer"));
  expect(dito()).toBe("Claude pergunta a partir de 80% nas 5 horas.");
  expect(na().getByRole("alert").textContent).toContain("Não deu para mudar a pausa do Claude na semana");
  respostas.mudar_pausa = certo;
  await clicar(botao("Desfazer"));
  expect(dito()).toBe("A pausa do Claude voltou a ser a de antes.");
  expect(arquivo.claude).toEqual(PAUSA);
});

test("Desfazer com uma das duas já mudada no Herdr não diz que tudo voltou", async () => {
  const { arquivo } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  await escrever("Na semana", "70");
  await gravar();
  arquivo.claude.semana = 50;
  await clicar(botao("Desfazer"));
  expect(dito()).toBe("Claude pergunta a partir de 80% nas 5 horas. A pausa do Claude mudou no Herdr enquanto isso. Lendo a de agora…");
});

test("Desfazer que falhou sai se o Herdr muda o número", async () => {
  const { arquivo, reler, respostas } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  await gravar();
  respostas.mudar_pausa = () => { throw "Não deu para conferir a pausa."; };
  await clicar(botao("Desfazer"));
  expect(botao("Desfazer")).toBeTruthy();
  arquivo.claude["5 horas"] = 50;
  await reler();
  semBotao("Desfazer");
});

test("Desfazer o que o Herdr já mudou não grava nada; o que falhou ainda pode ser desfeito", async () => {
  const { arquivo, reler, respostas } = await montar();
  await abrir();
  await escrever("Nas 5 horas", "90");
  await gravar();
  const certo = respostas.mudar_pausa;
  respostas.mudar_pausa = () => { throw "Não deu para conferir a pausa."; };
  await clicar(botao("Desfazer"));
  expect(na().getByRole("alert").textContent).toContain("Não deu para mudar a pausa do Claude nas 5 horas");
  respostas.mudar_pausa = certo;
  arquivo.claude["5 horas"] = 50;
  await clicar(botao("Desfazer"));
  await reler();
  expect(dito()).toBe("A pausa do Claude mudou no Herdr enquanto isso. Esta é a de agora.");
  semBotao("Desfazer");
  expect(linha().textContent).toContain("50% nas 5 h");
});

test("dois cliques em Gravar gravam uma vez, e nada mais se aperta enquanto isso", async () => {
  let soltar!: (v: boolean) => void;
  const { gravadas } = await montar({ respostas: { mudar_pausa: () => new Promise((r) => { soltar = r; }) } });
  await abrir();
  await escrever("Nas 5 horas", "90");
  const o = botao("Gravar");
  await act(async () => { fireEvent.click(o); fireEvent.click(o); });
  expect(gravadas()).toHaveLength(1);
  expect(["Gravar", "Cancelar"].map((n) => botao(n).getAttribute("aria-disabled"))).toEqual(["true", "true"]);
  await act(async () => { fireEvent.keyDown(o, { key: "Escape" }); });
  await clicar(botao("Mudar", "Codex"));
  expect(campo("Nas 5 horas").readOnly).toBe(true);
  await escrever("Nas 5 horas", "95");
  await clicar(caixa());
  expect([campo("Nas 5 horas").value, caixa().checked]).toEqual(["90", true]);
  await act(async () => soltar(true));
  fechada();
  expect(botao("Mudar", "Codex").getAttribute("aria-disabled")).toBe("false");
});

test("o segundo de um clique duplo do mouse não aperta o botão que apareceu no lugar", async () => {
  const { gravadas } = await montar();
  await abrir();
  const apontar = (el: HTMLElement) => act(async () => {
    const clique = createEvent.click(el, { detail: 2 });
    Object.defineProperty(clique, "timeStamp", { value: performance.now() });
    fireEvent(el, clique);
  });
  await apontar(caixa());
  expect(caixa().checked).toBe(true);
  await escrever("Nas 5 horas", "90");
  await apontar(botao("Gravar"));
  expect(gravadas()).toEqual([]);
  await gravar();
  await apontar(botao("Desfazer"));
  await apontar(botao("Mudar"));
  expect(gravadas()).toHaveLength(1);
  fechada();
});
