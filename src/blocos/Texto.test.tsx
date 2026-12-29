import { act, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { workerFalso } from "../../tests/worker";
import { lerTexto } from "./formatador";
import { Formatado } from "./Texto";

afterEach(() => void vi.unstubAllGlobals());

const HOSTIL = `# Título

<b onclick="alert(1)">cru</b> [um](javascript:alert(1)) [dois](https://exemplo.test/?a=1&b=2) ![logo](https://exemplo.test/x.png)

| caso | ok |
| :-- | --: |
| \`login\` | **sim** |

- [x] feito[^1]

[^1]: A nota.`;

test("HTML cru, javascript:, imagem, tabela e nota: o mesmo HTML de sempre, sem nada ativo", async () => {
  workerFalso();
  const { container } = render(<Formatado texto={HOSTIL} />);
  await act(async () => {});
  expect(container.innerHTML).toMatchInlineSnapshot(`
    "<div class="texto"><h3>Título</h3>
    <p>&lt;b onclick="alert(1)"&gt;cru&lt;/b&gt; um <button type="button" role="link" title="https://exemplo.test/?a=1&amp;b=2">dois</button> [imagem: logo]</p>
    <div class="tabela"><table><thead><tr><th style="text-align: left;">caso</th><th style="text-align: right;">ok</th></tr></thead><tbody><tr><td style="text-align: left;"><code>login</code></td><td style="text-align: right;"><strong>sim</strong></td></tr></tbody></table></div>
    <ul class="contains-task-list">
    <li class="task-list-item"><input disabled="" type="checkbox" checked=""> feito<sup>1</sup></li>
    </ul>
    <section data-footnotes="true" class="footnotes"><h4 class="sr-only" id="footnote-label">Notas</h4>
    <ol>
    <li id="user-content-fn-1">
    <p>A nota. ↩</p>
    </li>
    </ol>
    </section></div>"
  `);
});

test("a tela só desenha o que o worker leu: ela não lê o texto de novo", async () => {
  const feitos = workerFalso({ mudo: true });
  const { container } = render(<Formatado texto="# Um" />);
  await feitos[0].diz("pronto");
  await feitos[0].diz(lerTexto("# Outro"));
  expect(container.textContent).toBe("Outro");
});
