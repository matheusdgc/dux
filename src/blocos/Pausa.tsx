/** Quando o Herdr pergunta antes de usar um modelo, na linha dele em Limites: a frase, os campos que a mudam e o que aconteceu. */
import { useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { useDux } from "../estado/useDux";
import type { PausaDoModelo } from "../tipos";
import { Aviso, Botao } from "./comum";

type Campo = keyof PausaDoModelo;
interface Mudanca { campo: Campo; de: boolean | number; para: boolean | number }

const JANELAS = [["5 horas", "Nas 5 horas"], ["semana", "Na semana"]] as const;
const ONDE = { on: "", "5 horas": " nas 5 horas", semana: " na semana" };
const NADA = { feitas: [] as Mudanca[], mudaram: [] as Mudanca[], falhas: [] as (Mudanca & { motivo: string })[], desfazer: [] as Mudanca[], voltou: false };

const so = <T extends object>(valores: T, fica: (campo: Campo) => boolean) => Object.fromEntries(Object.entries(valores).filter(([c]) => fica(c as Campo))) as T;
const serve = (escrito: string) => /^\d+$/.test(escrito) && +escrito >= 1 && +escrito <= 99;

function oQueGravou(nome: string, feitas: Mudanca[]): string[] {
  const ligou = feitas.find((m) => m.campo === "on");
  const partes = feitas.flatMap((m) => (m === ligou ? [] : `${m.para}%${ONDE[m.campo]}`));
  return [
    ...(ligou ? [ligou.para ? `${nome} voltou a perguntar perto do limite.` : `${nome} não pergunta mais perto do limite.`] : []),
    ...(partes.length ? [`${nome} pergunta a partir de ${new Intl.ListFormat("pt-BR").format(partes)}.`] : []),
  ];
}

/** `preso` e `umaPorVez`: os de todos os modelos, que o Herdr guarda no mesmo arquivo. */
export function Pausa({ modelo, nome, pausa, frase, aberta, abrir, fechar, preso, umaPorVez }: {
  modelo: string;
  nome: string;
  pausa: PausaDoModelo;
  frase: string;
  aberta: boolean;
  abrir(): void;
  fechar(): void;
  preso: boolean;
  umaPorVez(gravar: () => Promise<void>): void;
}) {
  const { mudarPausa, limites } = useDux();
  const id = useId(), raiz = useRef<HTMLDivElement>(null);
  /** O que a tela mostrava quando a pessoa abriu: é o `de` de cada gravação, e um dado novo não o troca. */
  const [base, setBase] = useState<Partial<PausaDoModelo>>({});
  const [escrito, setEscrito] = useState<{ on?: boolean; "5 horas"?: string; semana?: string }>({});
  const [errados, setErrados] = useState<Campo[]>([]);
  const [gravando, setGravando] = useState(false);
  const [{ feitas, mudaram, desfazer, voltou, ...resultado }, setResultado] = useState(NADA);
  // Sem a que ninguém sabia se tinha gravado, quando se vê que gravou.
  const falhas = resultado.falhas.filter((f) => pausa[f.campo] !== f.para);

  const de = { ...pausa, ...base }, liga = escrito.on ?? de.on;
  const da = `a pausa do ${nome}`;
  /** "080" é o mesmo 80. */
  const mudou = (campo: Campo) => {
    const novo = `${escrito[campo] ?? de[campo]}`;
    return novo !== `${de[campo]}` && !(serve(novo) && +novo === de[campo]);
  };
  // Mudou de novo no Herdr: nem a frase nem "Desfazer" servem mais.
  const vale = gravando || [...feitas, ...desfazer].every((m) => pausa[m.campo] === m.para);

  function comecar() {
    setBase(pausa);
    setEscrito({});
    setErrados([]);
    setResultado(NADA);
    abrir();
  }
  function cancelar() {
    if (preso) return;
    flushSync(fechar);
    raiz.current!.querySelector("button")!.focus();
  }
  function escrever(campo: Campo, valor: string | boolean) {
    if (preso) return;
    // Com a caixa: se o Herdr desligar a pausa agora, o campo em que ela escreve não some.
    setBase((b) => ({ on: pausa.on, [campo]: pausa[campo], ...b }));
    setEscrito((e) => ({ ...e, [campo]: valor }));
    setErrados((e) => e.filter((c) => c !== campo));
  }

  /** Uma depois da outra. A que falha não impede as seguintes. */
  const gravar = (mudancas: Mudanca[], depois: (r: Pick<typeof NADA, "feitas" | "mudaram" | "falhas">) => void) => umaPorVez(async () => {
    setGravando(true);
    const r = { feitas: [] as Mudanca[], mudaram: [] as Mudanca[], falhas: [] as typeof falhas };
    for (const m of mudancas) {
      try {
        (await mudarPausa(modelo, m.campo, m.de, m.para) ? r.feitas : r.mudaram).push(m);
      } catch (e) {
        r.falhas.push({ ...m, motivo: String(e) });
      }
      // Sem ligar, as porcentagens não valeriam.
      if (m.campo === "on" && m.para && !r.feitas.length) break;
    }
    setGravando(false);
    depois(r);
  });
  function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (preso) return;
    const mudancas: Mudanca[] = [
      ...(mudou("on") ? [{ campo: "on" as const, de: de.on, para: liga }] : []),
      ...(liga ? JANELAS : []).flatMap(([campo]) => (mudou(campo) ? [{ campo, de: de[campo], para: serve(escrito[campo]!) ? +escrito[campo]! : NaN }] : [])),
    ];
    if (!mudancas.length) return cancelar();
    const ruins = mudancas.filter((m) => Number.isNaN(m.para)).map((m) => m.campo);
    if (ruins.length) {
      const formulario = e.currentTarget;
      flushSync(() => setErrados(ruins));
      return formulario.querySelector<HTMLElement>("[aria-invalid]")!.focus();
    }
    gravar(mudancas, (r) => {
      // Só o que ela escreveu e não gravou fica como estava, para tentar de novo; o resto passa a mostrar o de agora.
      const fica = (c: Campo) => mudou(c) && ![...r.feitas, ...r.mudaram].some((m) => m.campo === c);
      setEscrito((e) => so(e, fica));
      setBase((b) => so(b, fica));
      setResultado({ ...r, desfazer: r.feitas, voltou: false });
      if (r.feitas.length === mudancas.length) fechar();
    });
  }
  const voltar = () => gravar(desfazer.map((m) => ({ ...m, de: m.para, para: m.de })), (r) => {
    // O que ela já escreveu de novo por cima fica, contado do que voltou.
    setBase((b) => so({ ...b, ...Object.fromEntries(r.feitas.map((m) => [m.campo, m.para])) }, (c) => c in escrito && !r.mudaram.some((m) => m.campo === c)));
    // O que não gravou ainda pode ser desfeito.
    setResultado({ ...r, desfazer: desfazer.filter((m) => r.falhas.some((f) => f.campo === m.campo)), voltou: true });
  });

  const dito = gravando ? ["Gravando…"] : [
    ...(!vale || !feitas.length ? [] : voltou && !falhas.length && !mudaram.length ? [`A pausa do ${nome} voltou a ser a de antes.`] : oQueGravou(nome, feitas)),
    ...(mudaram.length ? [`A pausa do ${nome} mudou no Herdr enquanto isso.`] : []),
    // O valor novo chega depois da resposta, ou não chega, e o aviso de Limites diz por quê.
    ...(!mudaram.length ? [] : !mudaram.some((m) => pausa[m.campo] === m.de) ? ["Esta é a de agora."] : limites?.erro_pausas ? [] : ["Lendo a de agora…"]),
  ];
  return (
    <div className="pausa" ref={raiz}>
      {/* Se não gravou, a pessoa confere o número que vale ao lado do que escreveu. */}
      {(!aberta || falhas.length > 0 || mudaram.length > 0) && <p>{frase}</p>}
      {!aberta ? <Botao nome="Mudar" de={da} escreve quieto preso={preso} aoClicar={comecar} /> : (
        <form aria-label={`Pausa do ${nome}`} noValidate onSubmit={salvar} onKeyDown={(e) => { if (e.key === "Escape") cancelar(); }}>
          <div className="opcoes">
            {/* `data-escreve`: ela aparece perto de "Mudar", e o segundo clique de um duplo a desmarcaria. */}
            <label data-escreve><input type="checkbox" autoFocus aria-disabled={preso} checked={liga} onChange={(e) => escrever("on", e.target.checked)} />Perguntar antes de usar este modelo perto do limite</label>
          </div>
          {liga && JANELAS.map(([campo, rotulo]) => {
            const errado = errados.includes(campo);
            return (
              <div key={campo} className="outra">
                <label>
                  <span>{rotulo}, a partir de</span>
                  <span className="numero"><input type="number" min="1" max="99" readOnly={preso} value={escrito[campo] ?? de[campo]} aria-invalid={errado || undefined} aria-describedby={errado ? `${id}-${campo}` : undefined} onChange={(e) => escrever(campo, e.target.value)} /> %</span>
                </label>
                {errado && <p id={`${id}-${campo}`} className="errado">Use um número de 1 a 99.</p>}
              </div>
            );
          })}
          <p>Vale a partir da próxima tarefa.</p>
          <div className="botoes">
            <button type="submit" aria-label={`Gravar: ${da}`} aria-disabled={preso} data-principal data-escreve>Gravar</button>
            <Botao nome="Cancelar" de={da} escreve quieto preso={preso} aoClicar={cancelar} />
          </div>
        </form>
      )}
      <div className="resultado">
        {/* Sempre aqui: uma região que nasce junto com o texto não é lida. */}
        <p role="status">{dito.join(" ")}</p>
        {desfazer.length > 0 && vale && <Botao nome="Desfazer" de={da} escreve preso={preso} aoClicar={voltar} />}
        {/* Depois dele: "Desfazer" é do que gravou. */}
        {!gravando && falhas.map((f) => <Aviso key={f.campo} titulo={`Não deu para mudar a pausa do ${nome}${ONDE[f.campo]}`} erro={f.motivo} />)}
      </div>
    </div>
  );
}
