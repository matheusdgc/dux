/** A leitura das telas dos agentes, quando só ela diz o que um deles espera. */
import { invoke } from "@tauri-apps/api/core";
import type { Terminal } from "../tipos";

/** Entre duas leituras da mesma tela, e entre um líder parar e a resposta dele acabar de ser desenhada. */
export const FOLGA = 3_000;

interface Leitura {
  /** O terminal como está agora; `undefined` se ele não é candidato. */
  alvo?: Terminal;
  /** O que foi, ou vai ser, lido; `undefined` se nada. */
  versao?: string | number;
  /** Esta versão ainda tem de ser lida. */
  falta: boolean;
  /** A última leitura desta versão falhou. */
  falhou: boolean;
  /** Quantas seguidas falharam, de qualquer versão. */
  falhas: number;
  turn: number;
  lidaEm: number;
  lendo: boolean;
  relogio?: ReturnType<typeof setTimeout>;
  valor: string | null;
}

/** Uma falha só pode ser de passagem. */
const semLer = (l: Leitura) => !!l.alvo && l.falhas > 1;

/**
 * Lê a tela de cada candidato quando a `versao` dele muda, e de novo se falhar. Nunca duas leituras do mesmo
 * ao mesmo tempo, nem mais de uma a cada `FOLGA`.
 */
export function leitorDeTelas(regra: {
  linhas: number;
  candidato(t: Terminal, all: Terminal[]): boolean;
  versao(t: Terminal): string | number;
  /** A hora a partir da qual a tela já diz a verdade. */
  pronta(t: Terminal): number;
  entender(tela: string, t: Terminal): string | null;
  /** O que foi lido numa vez não vale na seguinte. */
  soNaVez?: boolean;
  /** Relê a cada `FOLGA`, mesmo sem mudança. */
  repete?: boolean;
  /** Enquanto for verdade, ele não é relido. */
  pausado(t: Terminal): boolean;
}, aoMudar: () => void) {
  const leituras = new Map<string, Leitura>();

  function agendar(l: Leitura) {
    clearTimeout(l.relogio);
    if (!l.alvo || !l.falta || l.lendo || ((regra.repete || l.falhou) && regra.pausado(l.alvo))) return;
    // Nunca negativo: o navegador guarda o prazo em 32 bits, e um muito negativo vira uma espera de dias.
    l.relogio = setTimeout(ler, Math.max(0, Math.max(regra.pronta(l.alvo), l.lidaEm + FOLGA) - Date.now()), l, l.alvo);
  }

  async function ler(l: Leitura, t: Terminal) {
    const { versao } = l;
    l.lidaEm = Date.now();
    l.lendo = true;
    const contava = semLer(l);
    try {
      const valor = regra.entender(await invoke<string>("ler_tela", { terminal: t.address, linhas: regra.linhas }), t);
      l.falhas = 0;
      if (l.versao === versao) {
        l.falta = !!regra.repete;
        l.falhou = false;
        if (l.valor !== valor) {
          l.valor = valor;
          aoMudar();
        }
      }
    } catch {
      // Fica o que se sabia, até uma leitura dar certo.
      l.falhas++;
      if (l.versao === versao) l.falhou = true;
    }
    l.lendo = false;
    if (semLer(l) !== contava) aoMudar();
    agendar(l);
  }

  function soltar(l: Leitura) {
    clearTimeout(l.relogio);
    l.alvo = l.versao = undefined;
    l.falta = l.falhou = false;
    l.falhas = 0;
    l.valor = null;
  }

  return {
    seguir(all: Terminal[]) {
      for (const [endereco, l] of leituras) {
        const t = all.find((x) => x.address === endereco);
        if (t?.state === "live" && regra.candidato(t, all)) continue;
        soltar(l);
        // Um que só voltou a trabalhar guarda a hora da última leitura.
        if (!t) leituras.delete(endereco);
      }
      for (const t of all) {
        if (t.state !== "live" || !regra.candidato(t, all)) continue;
        const l = leituras.get(t.address) ?? { turn: t.turn, lidaEm: 0, lendo: false, falta: false, falhou: false, falhas: 0, valor: null };
        leituras.set(t.address, l);
        if (regra.soNaVez && l.turn !== t.turn) l.valor = null;
        l.turn = t.turn;
        l.alvo = t;
        const versao = regra.versao(t);
        if (l.versao === versao) continue;
        l.versao = versao;
        l.falta = true;
        l.falhou = false;
        agendar(l);
      }
    },
    /** Para quando `pausado` muda. */
    reagendar: () => leituras.forEach(agendar),
    valores: () => new Map([...leituras].flatMap(([endereco, { valor }]) => (valor === null ? [] : [[endereco, valor] as const]))),
    semLer: () => [...leituras.values()].filter(semLer).length,
    parar: () => leituras.forEach(soltar),
  };
}
