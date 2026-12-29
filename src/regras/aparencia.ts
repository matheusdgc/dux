/** O que a pessoa pode mudar na aparência do Dux, e como isso vai e volta do `estado.json`. */

/** Cada ajuste vira o atributo `data-<ajuste>` no `<html>`; o que cada valor muda está no estilo.css. */
export const AJUSTES = {
  tema: { nome: "Tema", opcoes: { sistema: "Igual ao Windows", claro: "Claro", escuro: "Escuro" } },
  destaque: { nome: "Cor de destaque", opcoes: { laranja: "Laranja Dux", azul: "Azul", verde: "Verde", roxo: "Roxo", outra: "Outra cor" } },
  letra: { nome: "Letra", opcoes: { sistema: "Do Windows", outra: "Outra letra" } },
  tamanho: { nome: "Tamanho", opcoes: { menor: "Menor", normal: "Normal", maior: "Maior", "muito-maior": "Muito maior" } },
  espaco: { nome: "Espaço", opcoes: { compacto: "Compacto", normal: "Normal", folgado: "Folgado" } },
  cantos: { nome: "Cantos", opcoes: { retos: "Retos", suaves: "Suaves", redondos: "Redondos" } },
  movimento: { nome: "Movimento", opcoes: { sistema: "Igual ao Windows", reduzido: "Reduzido" } },
} as const;

export type Ajuste = keyof typeof AJUSTES;
export const TODOS = Object.keys(AJUSTES) as Ajuste[];

export type Aparencia = { [A in Ajuste]: keyof (typeof AJUSTES)[A]["opcoes"] } & {
  /** A de "Outra cor", em `#rrggbb`. Fica guardada mesmo com outro destaque. */
  cor: string;
  /** A de "Outra letra", como a pessoa escreveu. */
  nomeDaLetra: string;
  /** Os dois se escolhem no próprio Mapa, e não no bloco Aparência. */
  mapaParados: boolean;
  mapaModelos: boolean;
  /** Os três se escolhem no próprio menu. */
  menuFoco: boolean;
  menuRecolhido: boolean;
  menuFechados: GrupoDoMenu[];
};

export const GRUPOS_DO_MENU = ["telas", "times", "limites"] as const;
export type GrupoDoMenu = (typeof GRUPOS_DO_MENU)[number];

/** O bloco Aparência não os mostra: nem voltam com ele nem deixam de desfazer por causa deles. */
export const FORA_DO_BLOCO = ["mapaParados", "mapaModelos", "menuFoco", "menuRecolhido", "menuFechados"] as const satisfies (keyof Aparencia)[];

export const INICIAL: Aparencia = {
  tema: "sistema", destaque: "laranja", letra: "sistema", tamanho: "normal", espaco: "normal", cantos: "suaves", movimento: "sistema",
  cor: "#fd5d01", nomeDaLetra: "", mapaParados: true, mapaModelos: true, menuFoco: false, menuRecolhido: false, menuFechados: [],
};

export const MAXIMO_DO_NOME = 100;

/** O que veio do arquivo. O que esta versão não conhece volta só aquele ajuste ao inicial. */
export function normalizar(salvo: unknown): Aparencia {
  const lido = Object(salvo) as Record<string, unknown>;
  const escolhas = TODOS.map((ajuste) => {
    const valor = lido[ajuste];
    return [ajuste, typeof valor === "string" && Object.keys(AJUSTES[ajuste].opcoes).includes(valor) ? valor : INICIAL[ajuste]];
  });
  const a = { ...INICIAL, ...Object.fromEntries(escolhas) } as Aparencia;
  if (typeof lido.cor === "string" && /^#[\da-f]{6}$/i.test(lido.cor)) a.cor = lido.cor;
  else if (a.destaque === "outra") a.destaque = INICIAL.destaque;
  if (typeof lido.nomeDaLetra === "string" && lido.nomeDaLetra.trim()) a.nomeDaLetra = lido.nomeDaLetra.trim().slice(0, MAXIMO_DO_NOME);
  else if (a.letra === "outra") a.letra = INICIAL.letra;
  for (const campo of ["mapaParados", "mapaModelos", "menuFoco", "menuRecolhido"] as const) if (typeof lido[campo] === "boolean") a[campo] = lido[campo];
  const fechados = lido.menuFechados;
  if (Array.isArray(fechados)) a.menuFechados = GRUPOS_DO_MENU.filter((grupo) => fechados.includes(grupo));
  return a;
}

/** Um texto da pessoa como texto do CSS: nada dele fecha as aspas. */
export const citar = (nome: string) => `"${nome.replace(/["\\\p{Cc}]/gu, (c) => `\\${c.codePointAt(0)!.toString(16)} `)}"`;
