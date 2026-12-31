/** Escrever a líderes: o campo que envia, também usado dentro de um cartão, e o quadro no alto da Central. */
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useDux } from "../estado/useDux";
import { destinoDe } from "../regras/pedidos";
import { leu, motivoSemAgente, responde, semMotor } from "../regras/volta";
import type { Pedidos, Terminal } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Aviso, Botao, SEM_CONEXAO, SEM_MOTOR, semResposta, TrazerLider } from "./comum";

/** O que está escrito num campo e o envio dele. */
interface Escrita {
  texto: string;
  /** Só no pedido novo. Ver `marcaDe`. */
  para: string[];
  enviando?: boolean;
  /** Por que o último envio falhou. */
  erro?: string;
  /** Por que o rascunho não foi para o disco. */
  naoGuardou?: string;
  /** Só num cartão: o campo está à vista. */
  falando?: boolean;
}

/** Por `id` de pedido, `time:` e a `chave` de uma tarefa em Times, e `NOVO`. Fica aqui, e não na tela: um bloco fechado e aberto de novo não perde o texto nem solta a trava de um envio. */
const escritas = new Map<string, Escrita>();
const NOVO = "";
const VAZIA: Escrita = { texto: "", para: [] };
const telas = new Set<() => void>();
/** Por `marcaDe`, o nome de cada líder da última vez em que ele estava aberto. */
const nomes = new Map<string, string>();

export function anotar(chave: string, parte: Partial<Escrita>) {
  escritas.set(chave, { ...(escritas.get(chave) ?? VAZIA), ...parte });
  telas.forEach((mudou) => mudou());
}

function assistir(mudou: () => void) {
  telas.add(mudou);
  return () => { telas.delete(mudou); };
}

export const useEscrita = (chave: string) => useSyncExternalStore(assistir, () => escritas.get(chave) ?? VAZIA);

/** Só para os testes: um não começa com o texto do outro. */
export const esquecerEscritas = () => {
  escritas.clear();
  nomes.clear();
};

/** Sai com Enter ou com o botão, uma vez só por vez. Quem usa esvazia o texto depois de enviar. */
export function Campo({ chave, rotulo, de, aoMudar, aoSair, motivo, foco, pronto, enviar }: {
  /** Ver `escritas`. */
  chave: string;
  rotulo: string;
  /** Ver `Botao`. */
  de: string;
  aoMudar(texto: string): void;
  aoSair?(): void;
  /** Por que não dá para enviar agora. */
  motivo?: string;
  /** Recebe o foco ao aparecer. */
  foco?: boolean;
  /** O que dizer depois de enviar. */
  pronto?: string;
  /** Rejeita com um texto para a tela. */
  enviar(texto: string): Promise<void>;
}) {
  const id = useId();
  const campo = useRef<HTMLTextAreaElement>(null);
  const { texto, enviando = false, erro } = useEscrita(chave);
  const [enviou, setEnviou] = useState(false);
  useEffect(() => {
    if (foco) campo.current?.focus();
  }, [foco]);

  async function mandar() {
    // Na hora, sem esperar o React: o segundo clique de um duplo mandaria de novo.
    // De propósito, um envio que nunca responde prende o campo até o Dux recomeçar: soltar poderia mandar duas vezes.
    if (motivo || escritas.get(chave)?.enviando) return;
    anotar(chave, { enviando: true, erro: undefined });
    try {
      await enviar(texto.trim());
      setEnviou(true);
      // De quem clicou no botão; nunca de quem já foi para outro lugar.
      if (campo.current?.parentElement!.contains(document.activeElement)) campo.current.focus();
    } catch (e) {
      anotar(chave, { erro: String(e) });
    }
    anotar(chave, { enviando: false });
  }
  function aoTeclar(e: KeyboardEvent) {
    // Enter também escolhe um acento ou uma sugestão do teclado.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (!e.repeat) void mandar();
  }
  const recado = enviando ? "Enviando…" : enviou ? pronto : undefined;
  return (
    <div className="campo">
      <label className="menor" htmlFor={`${id}-texto`}>{rotulo}</label>
      <div className="com-seta">
        <textarea
          ref={campo}
          id={`${id}-texto`}
          aria-describedby={id}
          rows={1}
          value={texto}
          readOnly={enviando}
          onChange={(e) => {
            setEnviou(false);
            anotar(chave, { erro: undefined });
            aoMudar(e.target.value);
          }}
          onKeyDown={aoTeclar}
          onBlur={aoSair}
        />
        <Botao nome="Enviar" de={de} preso={!!motivo || enviando} porque={id} escreve principal icone="envia" aoClicar={() => void mandar()} />
      </div>
      <p className="menor" id={id} hidden={!!recado}>{motivo ?? "Enter envia. Shift+Enter pula uma linha."}</p>
      <p className="menor" role="status">{recado}</p>
      {erro && <Aviso titulo="Não deu para enviar. O texto continua aqui." erro={erro} />}
    </div>
  );
}

/** Quanto depois da última tecla o rascunho é guardado, em ms. */
const PAUSA = 500;

/** O endereço e a hora da criação: depois de o Herdr recomeçar, o mesmo endereço pode ser de outro líder. Sem a hora, o nome faz as vezes dela. */
const marcaDe = ({ address, created_ms, name }: Terminal) => `${address}|${created_ms ?? `?${name}`}`;
/** Sem a hora não há certeza: a marca vale só enquanto o quadro está na tela. */
const certas = (para: string[]) => para.filter((marca) => /\|\d+$/.test(marca));

/** `rascunho`: só o do primeiro momento em que o quadro aparece. Depois, quem manda é o que a pessoa escreveu. */
export function EscreverPedido({ rascunho }: { rascunho: Pedidos["rascunho"] }) {
  const dux = useDux(), { lideres: abertos, lideresDaTela: lideres, terminais, conexao, semHerdr, herdrCaiu, motor, ctx, enviarPedido, salvarRascunho } = dux;
  const { novoLider } = useArranjo();
  useState(() => escritas.has(NOVO) || escritas.set(NOVO, { ...rascunho }));
  const { texto, para, enviando, naoGuardou } = useEscrita(NOVO);
  const porGuardar = useRef(false);
  const relogio = useRef<ReturnType<typeof setTimeout>>(undefined);

  const guardar = useCallback(() => {
    clearTimeout(relogio.current);
    if (!porGuardar.current) return;
    porGuardar.current = false;
    const { texto, para } = escritas.get(NOVO)!;
    salvarRascunho(texto, certas(para)).then(() => anotar(NOVO, { naoGuardou: undefined }), (e) => anotar(NOVO, { naoGuardou: String(e) }));
  }, [salvarRascunho]);
  useEffect(() => () => {
    guardar();
    anotar(NOVO, { para: certas(escritas.get(NOVO)!.para) });
  }, [guardar]);
  function mudar(parte: Partial<Pedidos["rascunho"]>) {
    anotar(NOVO, parte);
    porGuardar.current = true;
    clearTimeout(relogio.current);
    relogio.current = setTimeout(guardar, PAUSA);
  }

  const semAgente = ({ terminal }: (typeof lideres)[number]) => ctx.semAgente?.get(terminal.address);
  // Se nenhum responde, é o Enviar que diz, e as marcas ficam.
  const caiu = ({ terminal }: (typeof lideres)[number]) => responde(terminal.address, dux) === false, todosCairam = lideres.every(caiu);
  const semReceberDe = (l: (typeof lideres)[number]) => semAgente(l) ?? (caiu(l) && !todosCairam ? "sem conexão" : undefined);
  // A marca de um líder que ainda volta fica em `para`: o destino do rascunho vale de novo quando ele chega.
  const escolhidos = lideres.filter(({ terminal }) => para.includes(marcaDe(terminal))), marcados = escolhidos.filter((l) => !semReceberDe(l));
  // A marca de quem está em outra organização também fica: ele não fechou.
  const vivos = abertos.filter(({ terminal }) => para.includes(marcaDe(terminal))), deOutra = vivos.filter((l) => !escolhidos.includes(l));
  // Nem fechado nem na tela: o motor dele ainda não disse quem tem.
  const porLer = para.filter((marca) => !leu(marca.split("|")[0], dux)), esperados = !texto.trim() || enviando || !lideres.length ? 0 : porLer.length;
  const semAgentes = lideres.flatMap((l) => semAgente(l) ?? []);
  const repetido = (nome: string) => abertos.filter((l) => l.nome === nome).length > 1;
  const rotuloDe = ({ terminal, nome }: (typeof lideres)[number]) => (repetido(nome) ? `${nome}, ${terminal.name}` : nome);
  useEffect(() => {
    for (const l of abertos) nomes.set(marcaDe(l.terminal), rotuloDe(l));
  });
  const fora = (de: typeof lideres) => para.filter((marca) => !de.some((l) => marcaDe(l.terminal) === marca));
  const vazio = !texto.trim();
  const motivo = lideres.length && todosCairam ? `${semResposta(lideres[0].terminal.address)}.`
    : !lideres.length && herdrCaiu ? `${SEM_CONEXAO}.`
    : !lideres.length && semMotor(dux) ? `${SEM_MOTOR}.`
    : (!conexao || !terminais) && !lideres.some((l) => responde(l.terminal.address, dux)) ? semHerdr ? "Ligando o motor do Dux…" : "Conectando ao Herdr…"
    : !lideres.length ? `Nenhum líder aberto${abertos.length ? " nesta organização" : motor?.ligado ? "" : " no Herdr"}.`
    : semAgentes.length && lideres.every(semReceberDe) ? motivoSemAgente(semAgentes)
    : vazio && !marcados.length ? "Escreva o pedido e marque um líder."
    : !marcados.length ? "Marque pelo menos um líder."
    : vazio ? "Escreva o pedido."
    : undefined;

  // Durante um envio, quem fecha pode já ter recebido; sem texto, "não vai receber" pareceria falar do que já saiu.
  const semReceber = motivo || enviando ? [] : fora(vivos).flatMap((marca) => nomes.get(marca) ?? []);
  const quais = (serve: (l: (typeof lideres)[number]) => boolean) => (motivo || enviando ? [] : escolhidos.filter(serve).map(rotuloDe));
  const naoAvisam = quais((l) => semAgente(l) === "não avisa o estado"), semConexao = quais((l) => !semAgente(l) && !!semReceberDe(l));
  const naoProntos = quais((l) => !!semAgente(l) && semAgente(l) !== "não avisa o estado");
  // Também com o Enviar preso por falta de outro marcado.
  const deFora = vazio || enviando || (!responde("", dux) && !lideres.some((l) => responde(l.terminal.address, dux))) ? [] : deOutra.map(rotuloDe);
  const juntos = (quais: string[]) => new Intl.ListFormat("pt-BR").format(quais);

  async function enviar(limpo: string) {
    await enviarPedido(limpo, marcados.map(destinoDe));
    // Quem já tinha fechado, ou ainda voltava, não recebeu este, e não pode voltar marcado para o próximo. O de outra organização fica, como o que mudou durante o envio.
    const semEste = fora([...marcados, ...deOutra]);
    mudar({ texto: "", para: escritas.get(NOVO)!.para.filter((marca) => !semEste.includes(marca)) });
    guardar();
  }

  return (
    <section className="escrever" aria-label="Novo pedido">
      {lideres.length > 0 && (
        <fieldset className="ajuste">
          <legend>Para</legend>
          <div className="opcoes">
            {lideres.map(({ terminal, nome }) => (
              <div key={terminal.address}>
                <label>
                  <input
                    type="checkbox"
                    aria-disabled={!!semReceberDe({ terminal, nome })}
                    checked={marcados.some((l) => l.terminal === terminal)}
                    // A partir dos vivos, e não de `para`: as marcas de quem já fechou saem.
                    onChange={(e) => semReceberDe({ terminal, nome }) || mudar({ para: [...[...vivos.map((l) => l.terminal).filter((t) => t !== terminal), ...(e.target.checked ? [terminal] : [])].map(marcaDe), ...porLer] })}
                  />
                  {[rotuloDe({ terminal, nome }), semReceberDe({ terminal, nome })].filter(Boolean).join(", ")}
                </label>
                <TrazerLider lider={terminal} de={`${rotuloDe({ terminal, nome })}, novo pedido`} />
              </div>
            ))}
          </div>
        </fieldset>
      )}
      <p role="status">
        {[
          semReceber.length > 0 && `${juntos(semReceber)} ${semReceber.length > 1 ? "fecharam e não vão" : "fechou e não vai"} receber.`,
          deFora.length > 0 && `${juntos(deFora)} ${deFora.length > 1 ? "são de outra organização e não vão" : "é de outra organização e não vai"} receber.`,
          naoProntos.length > 0 && `${juntos(naoProntos)} ainda não ${naoProntos.length > 1 ? "estão prontos: só recebem se voltarem" : "está pronto: só recebe se voltar"} antes de você enviar.`,
          naoAvisam.length > 0 && `${juntos(naoAvisam)} ${naoAvisam.length > 1 ? "não avisam o que estão fazendo e não vão" : "não avisa o que está fazendo e não vai"} receber.`,
          semConexao.length > 0 && `${juntos(semConexao)} ${semConexao.length > 1 ? "estão sem conexão e não vão" : "está sem conexão e não vai"} receber.`,
          esperados > 0 && (esperados > 1 ? `${esperados} líderes marcados ainda não apareceram e não vão receber.` : "1 líder marcado ainda não apareceu e não vai receber."),
        ].filter(Boolean).join(" ")}
      </p>
      <Campo
        chave={NOVO}
        rotulo="O que você precisa"
        de="novo pedido"
        aoMudar={(texto) => mudar({ texto })}
        aoSair={guardar}
        motivo={motivo}
        pronto="Pedido criado. O cartão dele mostra quando chegar."
        enviar={enviar}
      />
      {responde("", dux) && terminais && !lideres.length && <Botao nome="Novo líder" de="Central" aoClicar={novoLider} />}
      {naoGuardou && <Aviso titulo="Não deu para guardar o que você escreveu. O texto vale até o Dux fechar." erro={naoGuardou} />}
    </section>
  );
}
