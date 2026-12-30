import { useId, useState, type FormEvent, type ReactNode } from "react";
import { temLetra, useAparencia } from "../estado/aparencia";
import { AJUSTES, INICIAL, MAXIMO_DO_NOME, TODOS, type Ajuste, type Aparencia as Escolhas } from "../regras/aparencia";
import { destaqueDe } from "../regras/cor";
import { Aviso, Botao } from "./comum";

/** Os ajustes que cada opção mostra nela mesma: o CSS lê o mesmo atributo do `<html>`. */
const AMOSTRAS: Partial<Record<Ajuste, "quadro" | "nome">> = { destaque: "quadro", cantos: "quadro", letra: "nome", tamanho: "nome" };

function Grupo<A extends Ajuste>({ ajuste, marcada, aoEscolher, children }: {
  ajuste: A;
  marcada: Escolhas[A];
  aoEscolher(valor: Escolhas[A]): void;
  children?: ReactNode;
}) {
  const id = useId();
  const { nome, frase, opcoes } = AJUSTES[ajuste];
  return (
    <fieldset role="radiogroup" className="ajuste" aria-labelledby={id} aria-describedby={`${id}-frase`}>
      <legend id={id}>{nome}</legend>
      <div className="opcoes">
        {Object.entries(opcoes).map(([valor, escrito]) => {
          const mostra = valor === "outra" ? undefined : AMOSTRAS[ajuste];
          const amostra = { [`data-${ajuste}`]: valor };
          return (
            <label key={valor}>
              <input type="radio" name={id} checked={valor === marcada} onChange={() => aoEscolher(valor as Escolhas[A])} />
              {mostra === "quadro" && <span className="amostra" {...amostra} />}
              {mostra === "nome" ? <span className="exemplo" {...amostra}>{escrito}</span> : escrito}
            </label>
          );
        })}
      </div>
      {children}
      <p id={`${id}-frase`} className="menor">{frase}</p>
    </fieldset>
  );
}

function OutraCor() {
  const { atual: { cor }, lado, mudar } = useAparencia();
  const mudou = destaqueDe(cor)[lado].destaque !== cor.toLowerCase();
  return (
    <div className="outra">
      <label>Cor escolhida <input type="color" value={cor} onChange={(e) => mudar({ destaque: "outra", cor: e.target.value })} /></label>
      <p role="status">{mudou && `${lado === "claro" ? "Escureci" : "Clareei"} um pouco a cor, para dar para ler.`}</p>
    </div>
  );
}

function OutraLetra({ aoUsar }: { aoUsar(nome: string): void }) {
  const { atual } = useAparencia();
  const [nome, setNome] = useState(atual.nomeDaLetra);
  const [falta, setFalta] = useState(false);
  function usar(e: FormEvent) {
    e.preventDefault();
    const limpo = nome.trim();
    const tem = !!limpo && temLetra(limpo);
    setFalta(!tem);
    if (tem) aoUsar(limpo);
  }
  return (
    <form className="outra" onSubmit={usar}>
      <label>Nome da letra <input type="text" value={nome} maxLength={MAXIMO_DO_NOME} spellCheck={false} onChange={(e) => setNome(e.target.value)} /></label>
      <button type="submit">Usar esta letra</button>
      <p role="status">{falta && "Não achei essa letra neste PC."}</p>
    </form>
  );
}

/** A seção de Configurações. O Dux inteiro é a prévia: cada escolha vale na hora. */
export function Aparencia() {
  const { atual, mudar, voltarAoInicial, desfazer, erro, salvarDeNovo } = useAparencia();
  // "Outra letra" foi marcada, mas ainda falta dizer qual.
  const [faltaNome, setFaltaNome] = useState(false);
  const grupo = <A extends Ajuste>(ajuste: A) => <Grupo ajuste={ajuste} marcada={atual[ajuste]} aoEscolher={(valor) => mudar({ [ajuste]: valor })} />;
  const outraLetra = faltaNome || atual.letra === "outra";
  return (
    <>
      <div className="cabecalho">
        <p>Cada escolha vale na hora, no Dux inteiro.</p>
        <Botao
          nome={desfazer ? "Desfazer" : "Voltar ao inicial"}
          de="aparência"
          quieto
          preso={!desfazer && TODOS.every((ajuste) => atual[ajuste] === INICIAL[ajuste])}
          aoClicar={() => {
            setFaltaNome(false);
            (desfazer ?? voltarAoInicial)();
          }}
        />
      </div>
      {erro && <Aviso titulo="Não deu para guardar a aparência. Ela vale até você fechar o Dux." erro={erro} tentar={salvarDeNovo} />}
      {grupo("tema")}
      <Grupo ajuste="destaque" marcada={atual.destaque} aoEscolher={(destaque) => mudar({ destaque })}>
        {atual.destaque === "outra" && <OutraCor />}
      </Grupo>
      <Grupo
        ajuste="letra"
        marcada={outraLetra ? "outra" : atual.letra}
        aoEscolher={(letra) => {
          const falta = letra === "outra" && !(atual.nomeDaLetra && temLetra(atual.nomeDaLetra));
          setFaltaNome(falta);
          if (!falta && letra !== atual.letra) mudar({ letra });
        }}
      >
        {outraLetra && <OutraLetra aoUsar={(nomeDaLetra) => { setFaltaNome(false); mudar({ letra: "outra", nomeDaLetra }); }} />}
      </Grupo>
      {grupo("tamanho")}
      {grupo("espaco")}
      {grupo("cantos")}
      {grupo("movimento")}
      {grupo("terminal")}
      <p className="menor">O terminal mantém a letra e o fundo escuro.</p>
    </>
  );
}
