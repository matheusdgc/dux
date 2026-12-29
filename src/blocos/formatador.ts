import Markdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

const FORMATO: Options = {
  remarkPlugins: [remarkGfm],
  remarkRehypeOptions: { footnoteLabel: "Notas" },
};

/** Com umas mil listas uma dentro da outra o React ainda desenha, mas o WebView2 cai ao calcular o layout. */
const MAXIMO_DE_NIVEIS = 100;
/** Cada linha de uma tabela ganha todas as colunas do cabeçalho: 4 KB viram 800 mil nós, e a tela para por 4 s ao desenhar. */
const MAXIMO_DE_NOS = 150_000;

/** O texto já lido: só dados, que passam do worker para a tela. */
export type No = { type: string; children?: No[] };

/** Quantos nós há em `no`, contando com ele. */
function contar(no: No, nivel = 0): number {
  if (nivel > MAXIMO_DE_NIVEIS) throw new Error("níveis demais");
  return (no.children ?? []).reduce((nos, filho) => nos + contar(filho, nivel + 1), 1);
}

/** `null` se não dá. O componente não usa hooks, então aqui ele é só uma função: o mesmo caminho da tela, sem desenhar. */
export function lerTexto(texto: string): No | null {
  let lido: No | null = null;
  const guardar = () => (arvore: No) => {
    if (contar(arvore) > MAXIMO_DE_NOS) throw new Error("nós demais");
    lido = arvore;
  };
  try {
    Markdown({ ...FORMATO, rehypePlugins: [guardar], children: texto });
    return lido;
  } catch {
    return null;
  }
}
