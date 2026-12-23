import Markdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

/** Como um relatório é formatado, na tentativa e na tela. */
export const FORMATO: Options = {
  remarkPlugins: [remarkGfm],
  rehypePlugins: [() => (arvore: No) => conferirNiveis(arvore)],
  remarkRehypeOptions: { footnoteLabel: "Notas" },
};

/** Com umas mil listas uma dentro da outra o React ainda desenha, mas o WebView2 cai ao calcular o layout. */
const MAXIMO_DE_NIVEIS = 100;

type No = { children?: No[] };
function conferirNiveis(no: No, nivel = 0) {
  if (nivel > MAXIMO_DE_NIVEIS) throw new Error("níveis demais");
  no.children?.forEach((filho) => conferirNiveis(filho, nivel + 1));
}

/** O componente não usa hooks, então aqui ele é só uma função: o mesmo caminho da tela, sem desenhar. */
export function daParaFormatar(texto: string): boolean {
  try {
    Markdown({ ...FORMATO, children: texto });
    return true;
  } catch {
    return false;
  }
}
