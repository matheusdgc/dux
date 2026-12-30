/** Depois de uma escolha de modelo, a mesma nas outras tarefas paradas pelo mesmo motivo. Não tem volta: por isso mostra antes o que faz em cada uma. */
import { useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useDux, type Repeticao, type Resposta } from "../estado/useDux";
import { idDoPedido, mesmoMotivo, nomeDaEscolha, type ItemEspera } from "../regras/espera";
import { dicaDoRun, donoDaSegurada, nomeDoRun, runDaSegurada } from "../regras/times";
import { Botao } from "./comum";
import { escolherModelo } from "./EsperandoVoce";

const noMeio = (frase: string) => frase[0].toLowerCase() + frase.slice(1);
/** "O pedido mudou. Confira a lista." → "o pedido mudou.": o resto está no próprio pedido. */
const porque = (texto: string) => noMeio(texto.replace(/([.!?])\s.*$/s, "$1"));

function resultadoDe(respostas: { nome: string; resposta: Resposta }[]): string {
  const deu = respostas.filter(({ resposta }) => resposta.enviado).length;
  return [
    deu > 0 && (deu === 1 ? "1 tarefa recebeu a mesma escolha." : `${deu} tarefas receberam a mesma escolha.`),
    ...respostas.filter(({ resposta }) => !resposta.enviado).map(({ nome, resposta: { preso, texto } }) =>
      (preso ? `Não dá para saber se ${nome} recebeu: ` : `${nome} ficou como estava: `) + porque(texto)),
  ].filter(Boolean).join(" ");
}

export function RepetirEscolha() {
  const dux = useDux();
  const { ultimaEscolha, lembrarEscolha, repeticao, setRepeticao, itens, todosItens, respostas, limites } = dux;
  const runs = dux.runs ?? [];
  /** Como a pessoa a abriu: uma tarefa que chega depois não entra, e uma respondida em outro lugar o núcleo recusa. */
  const [aberta, setAberta] = useState<Repeticao>();
  const resultado = repeticao?.resultado, enviando = resultado ? undefined : repeticao;
  const caixa = useRef<HTMLDivElement>(null), id = useId();
  // Ela acompanha a rolagem, e a altura depende do texto e da largura: quem rola precisa saber quanto ela cobre.
  useLayoutEffect(() => {
    const oferta = caixa.current!;
    const altura = new ResizeObserver(() => {
      const rola = oferta.parentElement!, foco = document.activeElement!;
      rola.style.setProperty("--altura-da-oferta", `${oferta.offsetHeight}px`);
      // Ela pode nascer em cima do botão que a pessoa acabou de clicar.
      const dela = oferta.getBoundingClientRect(), dele = foco.getBoundingClientRect();
      if (foco !== rola && rola.contains(foco) && !oferta.contains(foco) && dele.top < dela.bottom && dele.bottom > dela.top) foco.scrollIntoView({ block: "nearest" });
    });
    altura.observe(oferta, { box: "border-box" });
    return () => altura.disconnect();
  }, []);

  const esta = (lista: ItemEspera[], item: ItemEspera) => lista.some((i) => idDoPedido(i) === idDoPedido(item));
  // A que ainda espera, mas a pessoa tirou da tela: outra organização, ou "Responder depois".
  const lidas = aberta?.de === ultimaEscolha ? aberta?.itens.filter((i) => esta(itens, i) || !esta(todosItens, i)) : undefined;
  const lista = enviando?.itens ?? (lidas?.length ? lidas : undefined), de = enviando?.de ?? ultimaEscolha;
  const alvos = lista ?? mesmoMotivo(ultimaEscolha, itens).filter((i) => !respostas[idDoPedido(i)]?.preso), n = alvos.length;

  const runDe = (item: ItemEspera) => runDaSegurada(item.pendente!.terminal, runs);
  function nomeCurto(item: ItemEspera) {
    const run = runDe(item);
    return item.papel ? `${run ? nomeDoRun(run) : item.tarefa}, ${item.papel}` : item.titulo;
  }
  /** Com o time, se outra da lista tem o mesmo nome. */
  function nomeDe(item: ItemEspera) {
    const nome = nomeCurto(item);
    const time = alvos.some((i) => i !== item && nomeCurto(i) === nome) && donoDaSegurada(item.pendente!.terminal, runs, dux.terminais ?? [], dux.ctx, dux.pastas)?.time;
    return time ? `${time}, ${nome}` : nome;
  }
  function abrir() {
    // Já desenhada, para o foco ir para o que há para ler, e não para "Confirmar".
    flushSync(() => setAberta({ de: ultimaEscolha!, itens: alvos }));
    caixa.current!.querySelector("ul")!.focus();
  }
  async function confirmar() {
    const feitas: { nome: string; resposta: Resposta }[] = [];
    const envio = { de: de!, itens: alvos };
    setRepeticao(envio);
    // Já, e não no fim: uma escolha feita enquanto isso é outra, e não pode sumir.
    lembrarEscolha(null);
    for (const item of alvos) feitas.push({ nome: nomeDe(item), resposta: await escolherModelo(dux, item, de!.escolha) });
    if (caixa.current?.contains(document.activeElement)) caixa.current.focus();
    setRepeticao({ ...envio, resultado: resultadoDe(feitas) });
  }

  const oferta = n > 0 && `Você escolheu “${de!.rotulo}”. ${n === 1 ? "Outra tarefa espera" : `Outras ${n} tarefas esperam`} pelo mesmo motivo.`;
  return (
    <div className="repetir" ref={caixa} tabIndex={-1}>
      {/* Sempre aqui: uma região que nasce junto com o texto não é lida. */}
      <p role="status">{enviando ? "Enviando…" : [resultado, oferta].filter(Boolean).join(" ")}</p>
      {lista && (
        <ul id={id} tabIndex={-1} aria-label="O que vai acontecer em cada tarefa">
          {lista.map((item) => {
            const run = runDe(item), { escolha, rotulo } = de!;
            return (
              <li key={item.chave}>
                <span title={run && dicaDoRun(run)}>{nomeDe(item)}</span>: {noMeio(escolha.startsWith("usar:") ? rotulo : nomeDaEscolha(item.pendente!, escolha, limites?.uso, dux.agora / 1000))}
              </li>
            );
          })}
        </ul>
      )}
      {n > 0 && (
        <div className="botoes">
          {lista
            ? <Botao key="confirmar" nome={n === 1 ? "Confirmar nela" : `Confirmar nas ${n}`} de={de!.rotulo} porque={id} preso={!!enviando} escreve aoClicar={confirmar} />
            : <Botao key="abrir" nome={n === 1 ? "Fazer o mesmo nela…" : "Fazer o mesmo nelas…"} de={de!.rotulo} escreve aoClicar={abrir} />}
          <Botao nome="Agora não" de={`repetir “${de!.rotulo}”`} preso={!!enviando} escreve quieto aoClicar={() => lembrarEscolha(null)} />
        </div>
      )}
    </div>
  );
}
