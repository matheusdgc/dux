/** Escrever a líderes: o campo que envia, também usado dentro de um cartão, e o quadro no alto da Central. */
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useDux } from "../estado/useDux";
import { destinoDe } from "../regras/pedidos";
import type { Pedidos, Terminal } from "../tipos";
import { Aviso, Botao, SEM_CONEXAO } from "./comum";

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
  const { lideres, terminais, conexao, enviarPedido, salvarRascunho } = useDux();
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

  const marcados = lideres.filter(({ terminal }) => para.includes(marcaDe(terminal)));
  const repetido = (nome: string) => lideres.filter((l) => l.nome === nome).length > 1;
  const rotuloDe = ({ terminal, nome }: (typeof lideres)[number]) => (repetido(nome) ? `${nome}, ${terminal.name}` : nome);
  useEffect(() => {
    for (const l of lideres) nomes.set(marcaDe(l.terminal), rotuloDe(l));
  });
  const fechados = para.filter((marca) => !marcados.some((l) => marcaDe(l.terminal) === marca));
  const vazio = !texto.trim();
  const motivo = conexao?.ok === false ? `${SEM_CONEXAO}.`
    : !conexao || !terminais ? "Conectando ao Herdr…"
    : !lideres.length ? "Nenhum líder aberto no Herdr."
    : vazio && !marcados.length ? "Escreva o pedido e marque um líder."
    : !marcados.length ? "Marque pelo menos um líder."
    : vazio ? "Escreva o pedido."
    : undefined;

  // Durante um envio, quem fecha pode já ter recebido; sem texto, "não vai receber" pareceria falar do que já saiu.
  const semReceber = motivo || enviando ? [] : fechados.flatMap((marca) => nomes.get(marca) ?? []);

  async function enviar(limpo: string) {
    await enviarPedido(limpo, marcados.map(destinoDe));
    // Quem já tinha fechado não recebeu este, e não pode voltar marcado para o próximo. O que mudou durante o envio fica.
    mudar({ texto: "", para: escritas.get(NOVO)!.para.filter((marca) => !fechados.includes(marca)) });
    guardar();
  }

  return (
    <section className="escrever" aria-label="Novo pedido">
      {lideres.length > 0 && (
        <fieldset className="ajuste">
          <legend>Para</legend>
          <div className="opcoes">
            {lideres.map(({ terminal, nome }) => (
              <label key={terminal.address}>
                <input
                  type="checkbox"
                  checked={para.includes(marcaDe(terminal))}
                  // A partir dos marcados, e não de `para`: as marcas de quem já fechou saem.
                  onChange={(e) => mudar({ para: [...marcados.map((l) => l.terminal).filter((t) => t !== terminal), ...(e.target.checked ? [terminal] : [])].map(marcaDe) })}
                />
                {rotuloDe({ terminal, nome })}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p role="status">
        {semReceber.length > 0 && `${new Intl.ListFormat("pt-BR").format(semReceber)} ${semReceber.length > 1 ? "fecharam e não vão" : "fechou e não vai"} receber.`}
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
      {naoGuardou && <Aviso titulo="Não deu para guardar o que você escreveu. O texto vale até o Dux fechar." erro={naoGuardou} />}
    </section>
  );
}
