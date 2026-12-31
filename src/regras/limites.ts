/** O uso de cada modelo, do `herdr-uso`, em palavras. Qualquer campo pode faltar. */
import type { Limites, UsoModelo } from "../tipos";
import { ha, proxima } from "./datas";

const VELHO_S = 10 * 60;
/** O `STATE_WORD` do painel. */
const PALAVRA: Record<string, string> = { limite: "sem cota", "sem-login": "sem login" };

const nomeCurto = (nome: string) => (nome === "5 horas" ? "5 h" : nome);

export interface LinhaDeUso {
  nome: string;
  /** "5 h: 55% usado", ou "semana: 100% usado, volta às 14:00" */
  usos: string[];
  /** Para o menu, o da janela mais cheia: "30%", ou "volta sex, 11:17" se acabou. Um modelo parado diz isso antes: "sem login", "pausado: 85%". */
  curto: string;
  /** De 0 a 100, o da mesma janela; falta se ninguém informou. */
  parte?: number;
  /** Vazio se está tudo bem. */
  estado: string;
  /** "lido há 20 min", ou vazio se é recente. */
  lido: string;
}

/** ", volta às 14:00", ou vazio se ninguém disse quando. As duas em segundos. */
export function volta(quando: number | null | undefined, agora: number): string {
  return quando ? `, volta ${quando - agora < 86_400 ? "às " : ""}${proxima(quando, agora)}` : "";
}

/** As janelas de um modelo, a mais usada e a que o pausa, com a porcentagem do `corte`. */
export function janelasDe(m: UsoModelo, agora: number) {
  const janelas = (m.limites?.janelas ?? []).flatMap((j) => {
    if (!j?.nome || typeof j.usado !== "number") return [];
    // Já virou, e ninguém leu de novo: vazia, como no `herdr-uso`.
    return [j.volta && j.volta <= agora ? { nome: j.nome, usado: 0 } : { nome: j.nome, usado: j.usado, volta: j.volta }];
  });
  // O `paused_by` do `herdr-uso`: a mais usada das que passaram da porcentagem.
  const cortes = (nome: string) => (m.pausa?.on ? Number(m.pausa[nome] ?? NaN) : NaN);
  const porUso = [...janelas].sort((a, b) => b.usado - a.usado);
  const pausada = porUso.find((j) => cortes(j.nome) <= j.usado && j.usado < 100);
  return { janelas, cheia: porUso[0], pausada, corte: pausada && cortes(pausada.nome) };
}

function linha(m: UsoModelo, agora: number): LinhaDeUso {
  const { janelas, cheia, pausada, corte } = janelasDe(m, agora);
  const { tipo, texto } = m.estado ?? {};
  const ruim = !!tipo && tipo !== "ok";
  const palavra = (ruim && PALAVRA[tipo]) || (janelas.some((j) => j.usado >= 100) ? PALAVRA.limite : "");
  const motivo = ruim ? texto || (palavra ? "" : tipo) : "";
  const estado = palavra && !motivo.toLowerCase().includes(palavra) ? [palavra, motivo].filter(Boolean).join(": ") : motivo;

  const usos = janelas.map((j) =>
    `${nomeCurto(j.nome)}: ${Math.round(j.usado)}% usado${j.usado >= 100 || j === pausada ? volta(j.volta, agora) : ""}`);
  const saldo = m.saldo?.texto && `${m.saldo.usado == null ? "" : "saldo "}${m.saldo.texto}`;
  const em = m.limites?.em;
  return {
    nome: m.rotulo || m.nome || "Modelo sem nome",
    curto: tipo !== "sem-login" && cheia?.usado >= 100 && cheia.volta ? volta(cheia.volta, agora).slice(2)
      : palavra || (cheia ? `${pausada ? "pausado: " : ""}${Math.round((pausada ?? cheia).usado)}%` : saldo || "sem limite informado"),
    parte: cheia && Math.min(100, Math.max(0, cheia.usado)),
    usos: usos.length ? usos : [saldo || "sem limite informado"],
    estado: [estado, pausada && `pausado em ${corte}%`].filter(Boolean).join(", "),
    lido: em && agora - em > VELHO_S ? `lido ${ha((agora - em) * 1000)}` : "",
  };
}

export const modelosDe = (uso: unknown) => (Array.isArray(uso) ? uso as (UsoModelo | null)[] : []).flatMap((m) => m ?? []);

/** O `uso` com a pausa que vale agora: a dele é a de quando o uso foi lido, minutos atrás. */
export const comPausas = (uso: unknown, pausas: Limites["pausas"]): unknown =>
  Array.isArray(uso) && pausas ? (uso as (UsoModelo | null)[]).map((m) => (m?.nome && pausas[m.nome] ? { ...m, pausa: { ...pausas[m.nome] } } : m)) : uso;

/** Só com as janelas que o modelo informa; sem nenhuma, com as duas. */
export function fraseDaPausa({ limites, pausa }: UsoModelo): string {
  if (!pausa?.on) return "Não pergunta antes de usar.";
  const duas = [["5 horas", "nas 5 h"], ["semana", "na semana"]];
  const informadas = duas.filter(([janela]) => limites?.janelas?.some((j) => j?.nome === janela && typeof j.usado === "number"));
  return `Pergunta antes de usar: ${(informadas.length ? informadas : duas).map(([janela, onde]) => `${pausa[janela]}% ${onde}`).join(", ")}`;
}

/** `agora` em segundos. */
export const linhasDeUso = (uso: unknown, agora: number): LinhaDeUso[] => modelosDe(uso).map((m) => linha(m, agora));

/** O nome que "Limites" mostra para um modelo, se ele está lá. */
export const rotuloDoModelo = (modelo: string, uso: unknown) => modelosDe(uso).find((m) => m.nome === modelo)?.rotulo || undefined;
