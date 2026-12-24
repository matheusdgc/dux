/** Escrever a líderes: o campo que envia, também usado dentro de um cartão, e o quadro no alto da Central. */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useDux } from "../estado/useDux";
import { destinoDe } from "../regras/pedidos";
import type { Pedidos } from "../tipos";
import { Aviso, Botao, SEM_CONEXAO } from "./comum";

/** Sai com Enter ou com o botão, uma vez só por vez. O texto é de quem usa: ele só o esvazia se `enviar` deu certo. */
export function Campo({ rotulo, de, texto, aoMudar, aoSair, motivo, foco, pronto, enviar }: {
  rotulo: string;
  /** Ver `Botao`. */
  de: string;
  texto: string;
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
  const [enviando, setEnviando] = useState(false);
  const [enviou, setEnviou] = useState(false);
  const [erro, setErro] = useState<string>();
  // Na hora, sem esperar o React: o segundo clique de um duplo mandaria de novo.
  const trava = useRef(false);
  useEffect(() => {
    // Só depois de a tela já ter o campo vazio.
    if (!enviando) trava.current = false;
  }, [enviando]);
  useEffect(() => {
    if (foco) campo.current?.focus();
  }, [foco]);

  async function mandar() {
    if (motivo || trava.current) return;
    trava.current = true;
    setEnviando(true);
    setErro(undefined);
    try {
      await enviar(texto.trim());
      setEnviou(true);
      // De quem clicou no botão; nunca de quem já foi para outro lugar.
      if (campo.current?.parentElement!.contains(document.activeElement)) campo.current.focus();
    } catch (e) {
      setErro(String(e));
    }
    setEnviando(false);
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
      <textarea
        ref={campo}
        id={`${id}-texto`}
        aria-describedby={id}
        rows={2}
        value={texto}
        readOnly={enviando}
        onChange={(e) => {
          setEnviou(false);
          aoMudar(e.target.value);
        }}
        onKeyDown={aoTeclar}
        onBlur={aoSair}
      />
      <div className="enviar">
        <p className="menor" id={id} hidden={!!recado}>{motivo ?? "Enter envia. Shift+Enter pula uma linha."}</p>
        <p className="menor" role="status">{recado}</p>
        <Botao nome="Enviar" de={de} preso={!!motivo || enviando} porque={id} escreve aoClicar={() => void mandar()} />
      </div>
      {erro && <Aviso titulo="Não deu para enviar. O texto continua aqui." erro={erro} />}
    </div>
  );
}

/** Quanto depois da última tecla o rascunho é guardado, em ms. */
const PAUSA = 500;

/** `rascunho`: só o do momento em que o quadro aparece. Depois, quem manda é o que está na tela. */
export function EscreverPedido({ rascunho }: { rascunho: Pedidos["rascunho"] }) {
  const { lideres, terminais, conexao, enviarPedido, salvarRascunho } = useDux();
  const [texto, setTexto] = useState(rascunho.texto);
  // shortcut: só o endereço, que pode passar a ser de outro líder se o Herdr recomeçar; guardar também a hora da criação se isso confundir.
  const [para, setPara] = useState(rascunho.para);
  const [naoGuardou, setNaoGuardou] = useState<string>();
  const porGuardar = useRef<Pedidos["rascunho"]>(null);
  const relogio = useRef<ReturnType<typeof setTimeout>>(undefined);

  const guardar = useCallback(() => {
    clearTimeout(relogio.current);
    const novo = porGuardar.current;
    if (!novo) return;
    porGuardar.current = null;
    salvarRascunho(novo.texto, novo.para).then(() => setNaoGuardou(undefined), (e) => setNaoGuardou(String(e)));
  }, [salvarRascunho]);
  useEffect(() => guardar, [guardar]);
  function mudar(parte: Partial<Pedidos["rascunho"]>) {
    const novo = { texto, para, ...parte };
    setTexto(novo.texto);
    setPara(novo.para);
    porGuardar.current = novo;
    clearTimeout(relogio.current);
    relogio.current = setTimeout(guardar, PAUSA);
  }

  const marcados = lideres.filter(({ terminal }) => para.includes(terminal.address));
  const repetido = (nome: string) => lideres.filter((l) => l.nome === nome).length > 1;
  const vazio = !texto.trim();
  const motivo = conexao?.ok === false ? `${SEM_CONEXAO}.`
    : !conexao || !terminais ? "Conectando ao Herdr…"
    : !lideres.length ? "Nenhum líder aberto no Herdr."
    : vazio && !marcados.length ? "Escreva o pedido e marque um líder."
    : !marcados.length ? "Marque pelo menos um líder."
    : vazio ? "Escreva o pedido."
    : undefined;

  async function enviar(limpo: string) {
    await enviarPedido(limpo, marcados.map(destinoDe));
    mudar({ texto: "", para: marcados.map(({ terminal }) => terminal.address) });
    guardar();
  }

  return (
    <section className="escrever" aria-label="Novo pedido">
      {lideres.length > 0 && (
        <fieldset className="ajuste">
          <legend>Para</legend>
          <div className="opcoes">
            {lideres.map(({ terminal: { address, name }, nome }) => (
              <label key={address}>
                <input
                  type="checkbox"
                  checked={para.includes(address)}
                  onChange={(e) => mudar({ para: e.target.checked ? [...para, address] : para.filter((p) => p !== address) })}
                />
                {repetido(nome) ? `${nome}, ${name}` : nome}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <Campo
        rotulo="O que você precisa"
        de="novo pedido"
        texto={texto}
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
