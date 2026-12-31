/** A fila de modelos de um papel: se o Herdr abriria cada um agora, e quem assume se o 1º não abre. */
import type { Conferidos, Modelo, PapelDoTime } from "../tipos";
import { nomeDoModelo } from "./espera";
import { janelasDe, modelosDe, rotuloDoModelo, volta } from "./limites";

/** A ordem que o `herdr-delegate` usa para um papel sem fila. */
export const PADRAO = ["deepseek-dev", "claude-dev", "antigravity-dev"];
/** O `RESERVA` do `herdr-uso`; os outros, 100. */
const RESERVA: Record<string, number> = { claude: 80, antigravity: 90 };

/** A que vale para o Herdr: a padrão se o papel não tem uma, e um repetido à mão só na primeira vez. */
export const semRepetir = (fila: string[] | null): string[] => [...new Set(fila ?? PADRAO)];

export type Tipo = "removido" | "sem login" | "sem cota" | "pausado" | "perto do limite" | "livre" | "sem saber";
/** O Herdr passa por eles sem abrir. */
const PULADOS: Tipo[] = ["removido", "sem login", "sem cota"];

export interface ModeloNaFila {
  template: string;
  nome: string;
  tipo: Tipo;
  /** O da linha, ou vazio: "sem cota, volta sex 25/12 às 11:17". */
  texto: string;
  assume: boolean;
}
/** `null` no que ainda não foi lido. `agora` em segundos. */
export interface Sabido { uso: unknown; conferidos: Conferidos | null; modelos: Modelo[] | null; agora: number }

function situacao(template: string, { uso, conferidos, agora }: Sabido): { tipo: Tipo; texto: string } {
  const nome = template.replace(/-dev$/, "");
  const listado = modelosDe(uso).find((x) => x.nome === nome);
  const m = listado ?? {};
  const { janelas, cheia, pausada, corte } = janelasDe(m, agora);
  // O Herdr para nele, na vez dele, até a pessoa escolher.
  const pergunta = !!pausada && cheia.usado < 100 && !((conferidos?.continuar[nome] ?? 0) > agora);
  const e = (tipo: Tipo, texto: string = tipo) => ({ tipo, texto });

  const visto = conferidos?.modelos[template];
  if (visto?.existe === false) return e("removido");
  if (visto?.login === false) return e("sem login");
  if (cheia && cheia.usado >= 100) {
    // Só abre quando a última das esgotadas voltar.
    const voltas = janelas.filter((j) => j.usado >= 100).map((j) => j.volta);
    return e("sem cota", `sem cota${voltas.every((v) => v) ? volta(Math.max(...voltas.map(Number)), agora) : ""}`);
  }
  if (!Array.isArray(uso) || !visto) return e("sem saber", "");
  // O `herdr-uso` pode não listar um modelo e ainda assim ler a cota dele ao abrir.
  if (!listado) return e("sem saber", "não deu para saber a cota");
  if (pergunta) return e("pausado", `pausado em ${corte}%: o Herdr pergunta antes`);
  // Como no `herdr-uso`, "Continuar" vence a reserva só enquanto há uma pausa.
  if (!pausada && cheia && cheia.usado >= (conferidos?.reservas[nome] ?? RESERVA[nome] ?? 100)) return e("perto do limite", "perto do limite: fica por último");
  if (visto.login === null) return e("sem saber", "não deu para conferir o login");
  return e("livre", m.estado?.tipo === "limite" ? "o último aviso foi de falta de cota; o Herdr tenta de novo" : "");
}

export function filaDe(templates: string[] | null, s: Sabido): ModeloNaFila[] {
  const fila = semRepetir(templates).map((template) => {
    const nome = template.replace(/-dev$/, "");
    const rotulo = rotuloDoModelo(nome, s.uso) ?? s.modelos?.find((m) => m.template === template)?.label;
    return { template, nome: rotulo ?? nomeDoModelo(nome, null), ...situacao(template, s) };
  });
  const perto = (m: { tipo: Tipo }) => m.tipo === "perto do limite";
  const tentados = fila.filter((m) => !PULADOS.includes(m.tipo));
  // A ordem do `herdr-delegate`: os perto do limite ficam para o fim.
  const proximo = tentados.find((m) => !perto(m)) ?? tentados.find(perto);
  const abre = proximo?.tipo === "livre" || (!!proximo && perto(proximo) && !!s.conferidos?.modelos[proximo.template]?.login);
  const alguem = abre && fila[0].tipo !== "livre";
  return fila.map((m) => ({ ...m, assume: alguem && m === proximo }));
}

/** Se há um motivo para o Herdr não começar por ele agora. */
export const temMotivo = ({ tipo }: ModeloNaFila) => tipo !== "livre" && tipo !== "sem saber";

/** `escolhido` em 2º, atrás do 1º. */
export const noLugar = ([primeiro, ...resto]: string[], escolhido: string): string[] => [primeiro, escolhido, ...resto.filter((t) => t !== escolhido)];

/** Troca com o de cima. */
export function subir(fila: string[], template: string): string[] {
  const i = fila.indexOf(template);
  return i < 1 ? fila : [...fila.slice(0, i - 1), template, fila[i - 1], ...fila.slice(i + 1)];
}

/** Troca com o de baixo: é ele que sobe. Sem ninguém embaixo, ou sem o modelo na fila, nada muda. */
export const descer = (fila: string[], template: string): string[] => subir(fila, fila[fila.indexOf(template) + 1]);

/** Sem o `template`. O único fica: o núcleo não aceita uma fila vazia. */
export function tirar(fila: string[], template: string): string[] {
  const resto = fila.filter((t) => t !== template);
  return resto.length && resto.length < fila.length ? resto : fila;
}

/** O que mandar gravar no lugar de `de`. O núcleo não aceita como novo um modelo removido, e a ordem padrão pode ter um. */
export const aGravar = (de: string[] | null, fila: string[], conferidos: Conferidos | null): string[] =>
  de ? fila : fila.filter((t) => conferidos?.modelos[t]?.existe !== false);

/** O que dizer depois de "Usar no lugar". `fila`: a já trocada. */
export function depoisDaTroca(fila: ModeloNaFila[]): string {
  const [primeiro, segundo] = fila;
  if (segundo.assume) return `${segundo.nome} assume no lugar do ${primeiro.nome}.${primeiro.tipo === "removido" || primeiro.tipo === "sem login" ? "" : ` O ${primeiro.nome} volta sozinho.`}`;
  const ficou = `${segundo.nome} ficou em 2º`;
  if (segundo.tipo === "livre") return primeiro.tipo === "pausado" ? `Quando o Herdr perguntar, a troca sugerida é o ${segundo.nome}.` : `${ficou}.`;
  if (segundo.tipo === "pausado") return `${ficou}. Ele está pausado: na vez dele, o Herdr pergunta antes.`;
  const motivo = segundo.tipo === "sem saber" ? segundo.texto : `está ${segundo.tipo}`;
  const quem = fila.find((m) => m.assume);
  return `${ficou}${motivo && `, mas ${motivo}`}.${quem ? ` Quem assume agora é o ${quem.nome}.` : ""}`;
}

/** Os outros papéis da faixa a que a mesma troca serve. */
export function mesmos(papeis: PapelDoTime[], aberto: PapelDoTime, escolhido: string): PapelDoTime[] {
  const fila = (p: PapelDoTime) => semRepetir(p.fila);
  return papeis.filter((p) => p.role !== aberto.role && fila(p)[0] === fila(aberto)[0] && fila(p)[1] !== escolhido);
}
