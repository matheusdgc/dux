/** A fila de modelos de um papel, aberta dentro da faixa do time no Mapa. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { aGravar, depoisDaTroca, descer, filaDe, mesmos, noLugar, semRepetir, subir, temMotivo, tirar, type ModeloNaFila } from "../regras/modelos";
import { useDux } from "../estado/useDux";
import type { useModelos } from "../estado/useModelos";
import { iguais } from "../estado/usePapeisDosTimes";
import type { Modelo, PapelDoTime } from "../tipos";
import { Aviso, Botao, lerDeNovo } from "./comum";

/** Os cadastrados que não estão na fila. */
const foraDela = (papel: PapelDoTime, modelos: Modelo[] | null) => (modelos ?? []).filter((m) => !m.removed && !semRepetir(papel.fila).includes(m.template)).map((m) => m.template);
const chaveDe = (template: string) => `fila ${template}`;
/** Para o `useFocoQueFica`: os modelos e, depois, a própria fila. */
export const chavesDaFila = (papel: PapelDoTime, modelos: Modelo[] | null) => [...[...semRepetir(papel.fila), ...foraDela(papel, modelos)].map(chaveDe), "fila"];

const juntos = (papeis: PapelDoTime[]) => new Intl.ListFormat("pt-BR").format(papeis.map((p) => p.label));
const alcance = ({ comum }: PapelDoTime) => (comum ? "para todos os times" : "só para este projeto");

interface Resultado {
  /** A do papel aberto que esta mudança gravou: as frases e "Fazer o mesmo" só valem enquanto ela é a dele. */
  gravada?: string[] | null;
  /** De "Usar no lugar". A frase dela muda se um limite acaba ou volta. */
  troca?: { fila: string[]; escolhido: string };
  frases: string[];
  falhas: { papel: PapelDoTime; motivo: string }[];
  /** Cada `papel` com a fila que ficou, e a de antes. */
  desfazer: { papel: PapelDoTime; antes: string[] | null }[];
}

function Linha({ modelo: { template, nome, tipo, texto, assume }, posicao, children }: { modelo: ModeloNaFila; posicao?: number; children: ReactNode }) {
  return (
    <li data-chave={chaveDe(template)} data-tipo={tipo} tabIndex={-1}>
      {posicao && <><span className="posicao">{posicao}º</span>{" "}</>}
      <span className="de-quem">{nome}</span>{" "}
      <span className="do-modelo">{[texto, assume && "assume agora"].filter(Boolean).join(", ")}</span>
      <span className="botoes">{children}</span>
    </li>
  );
}

export function FilaDoPapel({ papel, daFaixa, saber, preso, umaPorVez, mudar, fechar }: {
  papel: PapelDoTime;
  /** Todos os papéis da lista do time. */
  daFaixa: PapelDoTime[];
  saber: ReturnType<typeof useModelos>;
  preso: boolean;
  umaPorVez(gravar: () => Promise<void>): void;
  mudar(papel: PapelDoTime, para: string[] | null): Promise<boolean>;
  fechar(): void;
}) {
  const { limites, erro } = useDux();
  const id = useId();
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titulo.current?.focus({ preventScroll: true });
    // Só o foco traria o título, e a fila ficaria abaixo da borda.
    titulo.current?.closest("section")?.scrollIntoView({ block: "nearest" });
  }, []);
  const [resultado, setResultado] = useState<Resultado>({ frases: [], falhas: [], desfazer: [] });
  const { gravada, falhas, desfazer } = resultado;
  const vale = gravada === undefined || iguais(gravada, papel.fila);
  const troca = vale ? resultado.troca : undefined, frases = vale ? resultado.frases : [];

  const templates = semRepetir(papel.fila), fila = filaDe(papel.fila, saber), [primeiro] = fila;
  const outros = foraDela(papel, saber.modelos);
  const trocada = troca && filaDe(troca.fila, saber);
  const nomeDoEscolhido = trocada?.find((m) => m.template === troca!.escolhido)?.nome;
  // Com o escolhido parado, a mesma troca não adiantaria nos outros.
  const irmaos = trocada && temMotivo(trocada[0]) && trocada[1].tipo === "livre" ? mesmos(daFaixa, { ...papel, fila: troca!.fila }, troca!.escolhido) : [];
  const tambem = trocada ? desfazer.map((d) => d.papel).filter((p) => p.role !== papel.role && daFaixa.some((x) => x.role === p.role && iguais(x.fila, p.fila))) : [];
  const deOutroAlcance = irmaos.filter((p) => p.comum !== papel.comum);

  const semConferir = [...templates, ...outros].filter((t) => !saber.conferidos?.modelos[t]);
  const naoConferiu = !saber.conferindo && semConferir.some((t) => saber.semResposta.includes(t));

  /** Um depois do outro. O que falha não impede os seguintes. */
  async function gravar(mudancas: { papel: PapelDoTime; para: string[] | null }[]) {
    const feitas: Resultado["desfazer"] = [], falhas: Resultado["falhas"] = [], mudaram: string[] = [];
    for (const { papel: p, para } of mudancas) {
      try {
        if (await mudar(p, para)) feitas.push({ papel: { ...p, fila: para }, antes: p.fila && semRepetir(p.fila) });
        else mudaram.push(`A fila de ${p.label} mudou enquanto isso${p.role === papel.role ? ". Esta é a de agora." : ", e ficou como está."}`);
      } catch (e) {
        falhas.push({ papel: p, motivo: String(e) });
      }
    }
    return { feitas, falhas, mudaram, gravada: feitas.find((f) => f.papel.role === papel.role)?.papel.fila };
  }
  const seriaGravada = (nova: string[]) => aGravar(papel.fila, nova, saber.conferidos);
  const trocarPor = (nova: string[], deu: Pick<Resultado, "troca" | "frases"> & Partial<Pick<Resultado, "desfazer">>) => umaPorVez(async () => {
    const { feitas, falhas, mudaram, gravada } = await gravar([{ papel, para: seriaGravada(nova) }]);
    setResultado({ gravada, falhas, desfazer: feitas, ...(feitas.length ? deu : { frases: mudaram }) });
  });
  const usarNoLugar = (escolhido: string) => {
    const nova = noLugar(templates, escolhido);
    trocarPor(nova, { troca: { fila: nova, escolhido }, frases: [] });
  };
  /** Subir e Descer, só se a ordem gravada muda: a primeira fila de um papel não leva os removidos, e passar por um deles não muda nada. */
  const mover = ({ template, nome }: ModeloNaFila, botao: "Subir" | "Descer") => {
    const nova = (botao === "Subir" ? subir : descer)(templates, template), ordem = seriaGravada(nova);
    return !iguais(ordem, seriaGravada(templates)) && (
      <Botao nome={botao} de={nome} escreve preso={preso} aoClicar={() => trocarPor(nova, { frases: [`${nome} ${botao === "Subir" ? "subiu" : "desceu"} para ${ordem.indexOf(template) + 1}º.`] })} />
    );
  };
  const botaoTirar = ({ template, nome, tipo }: ModeloNaFila) => {
    const nova = tirar(templates, template);
    // O núcleo não aceita de volta um que não existe mais. Num papel sem fila, desfazer só tira a linha dela.
    const semVolta = papel.fila && tipo === "removido";
    return nova !== templates && seriaGravada(nova).length > 0 && (
      <Botao nome="Tirar" de={nome} escreve quieto preso={preso} aoClicar={() => trocarPor(nova, semVolta
        ? { frases: [`${nome} saiu da fila. Ele não existe mais no Herdr, e por isso não dá para desfazer.`], desfazer: [] }
        : { frases: [`${nome} saiu da fila.`] })} />
    );
  };
  const fazerOMesmo = () => umaPorVez(async () => {
    const { escolhido } = troca!;
    const { feitas, falhas, mudaram } = await gravar(irmaos.map((p) => ({ papel: p, para: aGravar(p.fila, noLugar(semRepetir(p.fila), escolhido), saber.conferidos) })));
    setResultado({ gravada, troca, frases: [...frases, ...mudaram], falhas, desfazer: [...desfazer, ...feitas] });
  });
  const voltar = () => umaPorVez(async () => {
    const { feitas, falhas, mudaram, gravada } = await gravar(desfazer.map(({ papel: p, antes }) => ({ papel: p, para: antes })));
    const quais = juntos(feitas.map((f) => f.papel));
    const deu = feitas.length ? [feitas.length > 1 ? `As filas de ${quais} voltaram a ser as de antes.` : `A fila de ${quais} voltou a ser a de antes.`] : [];
    // O que não gravou ainda pode ser desfeito.
    setResultado({ gravada, frases: [...deu, ...mudaram], falhas, desfazer: desfazer.filter((d) => falhas.some((f) => f.papel.role === d.papel.role)) });
  });

  const usar = ({ template, nome }: ModeloNaFila) => temMotivo(primeiro) && <Botao nome={`Usar no lugar do ${primeiro.nome}`} de={nome} escreve preso={preso} aoClicar={() => usarNoLugar(template)} />;
  return (
    <section
      className="fila"
      data-chave="fila"
      tabIndex={-1}
      aria-labelledby={id}
      onKeyDown={(e) => {
        if (e.key === "Escape") fechar();
      }}
    >
      <div className="cabecalho">
        <h3 id={id} ref={titulo} tabIndex={-1}>Modelos de {papel.label}</h3>
        <Botao nome="Fechar" de={`Modelos de ${papel.label}`} quieto aoClicar={fechar} />
      </div>
      <p>Vale {alcance(papel)}, a partir da próxima tarefa.</p>
      {naoConferiu ? <Aviso titulo="Não deu para conferir os modelos." erro={null} tentar={saber.reler} />
        : semConferir.length > 0 ? <p>Conferindo os modelos…</p>
        : !Array.isArray(saber.uso) && (limites?.erro || saber.uso !== null
          ? <Aviso titulo="Não deu para ler os limites" erro={limites?.erro ?? null} tentar={lerDeNovo.limites} />
          : !erro && <p>Lendo os limites…</p>)}
      {!papel.fila && <p>Ainda usa a ordem padrão</p>}
      <ol>
        {fila.map((m, i) => (
          <Linha key={m.template} modelo={m} posicao={i + 1}>
            {i > 1 && usar(m)}
            {mover(m, "Subir")}
            {mover(m, "Descer")}
            {botaoTirar(m)}
          </Linha>
        ))}
      </ol>
      {/* Sempre aqui: uma região que nasce junto com o texto não é lida. */}
      <p role="status">{[trocada && depoisDaTroca(trocada), tambem.length > 0 && `Em ${juntos(tambem)}, ${nomeDoEscolhido} também ficou em 2º.`, ...frases].filter(Boolean).join(" ")}</p>
      {falhas.map((f) => <Aviso key={f.papel.role} titulo={`Não deu para mudar os modelos de ${f.papel.label}`} erro={f.motivo} />)}
      {desfazer.length > 0 && (
        <div className="botoes">
          <Botao nome="Desfazer" de={`Modelos de ${juntos(desfazer.map((d) => d.papel))}`} escreve preso={preso} aoClicar={voltar} />
          {irmaos.length > 0 && <Botao nome={`Fazer o mesmo em ${juntos(irmaos)}`} de={`${nomeDoEscolhido} em 2º`} escreve preso={preso} aoClicar={fazerOMesmo} />}
        </div>
      )}
      {deOutroAlcance.length > 0 && <p>Em {juntos(deOutroAlcance)}, vale {alcance(deOutroAlcance[0])}.</p>}
      {outros.length > 0 && <>
        <h4>Outros modelos</h4>
        <ul>
          {outros.map((t) => filaDe([t], saber)[0]).map((m) => (
            // Sozinho na conta, ele sempre assumiria.
            <Linha key={m.template} modelo={{ ...m, assume: false }}>
              {usar(m)}
              <Botao nome="Acrescentar" de={m.nome} escreve preso={preso} aoClicar={() => trocarPor([...templates, m.template], { frases: [`${m.nome} entrou no fim da fila.`] })} />
            </Linha>
          ))}
        </ul>
      </>}
      {!saber.modelos && (saber.erroModelos !== null
        ? <Aviso titulo="Não deu para ler a lista de modelos" erro={saber.erroModelos} tentar={saber.reler} />
        : <p>Lendo os outros modelos…</p>)}
      <p>Quem já está trabalhando ou esperando segue como está.</p>
    </section>
  );
}
