/** O texto que um agente escreveu, formatado sem que nada nele aja sozinho. */
import { openUrl } from "@tauri-apps/plugin-opener";
import { memo, useEffect, useState, type ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import { Amparo, AvisoDoLink } from "./comum";
import type { No } from "./formatador";

const MAXIMO_FORMATADO = 100 * 1024;
/** Quanto o worker pode levar, em ms, para abrir e depois para ler. É folgado porque a tela segue livre, com o texto cru. */
const PRAZO = 10_000;

type AoFalhar = (link: ComponentProps<typeof AvisoDoLink>) => void;

/** Os de um relatório inteiro ficam abaixo do título dele, um h2; os de uma parte, abaixo do h5 dela. */
const TITULOS: Components = { h1: "h3", h2: "h4", h3: "h5", h4: "h6", h5: "h6" };
const TITULOS_DA_PARTE: Components = { h1: "h6", h2: "h6", h3: "h6", h4: "h6", h5: "h6" };

const Cru = ({ aviso, texto }: { aviso: string; texto: string }) => <><p>{aviso}</p><pre className="cru">{texto}</pre></>;

/**
 * O texto vem de um agente, então nada nele age sozinho: o react-markdown mostra o HTML cru como texto, uma imagem
 * vira a descrição dela e um link só abre no navegador. O link é um botão, sem `href`, para nenhum tipo de clique
 * tirar a janela do Dux.
 */
const Texto = memo(function Texto({ arvore, titulos, aoFalhar }: { arvore: No; titulos: Components; aoFalhar: AoFalhar }) {
  const componentes: Components = {
    a: ({ href, children }) => (href && /^https?:\/\//i.test(href)
      ? <button type="button" role="link" title={href} onClick={() => openUrl(href).catch((e) => aoFalhar({ endereco: href, erro: String(e) }))}>{children}</button>
      : <>{children}</>),
    img: ({ alt }) => <>[imagem{alt && `: ${alt}`}]</>,
    table: ({ children }) => <div className="tabela"><table>{children}</table></div>,
    ...titulos,
  };
  return (
    <div className="texto">
      {/* Sem texto: o react-markdown só desenha a árvore que já veio lida. */}
      <Markdown rehypePlugins={[() => () => arvore as never]} components={componentes} />
    </div>
  );
});

/** O texto lido num worker, ou `null` se não deu: um texto feito para isso prenderia a tela por minutos. */
function useLido(texto: string) {
  const [lido, setLido] = useState<No | null>();
  useEffect(() => {
    let worker: Worker | undefined;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    const parar = () => {
      clearTimeout(prazo);
      worker?.terminate();
    };
    const acabar = (resultado: No | null) => {
      parar();
      setLido(resultado);
    };
    try {
      worker = new Worker(new URL("./formatador.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return acabar(null);
    }
    prazo = setTimeout(acabar, PRAZO, null);
    worker.onerror = () => acabar(null);
    worker.onmessage = ({ data }) => {
      if (data !== "pronto") return acabar(data);
      clearTimeout(prazo);
      prazo = setTimeout(acabar, PRAZO, null);
      worker.postMessage(texto);
    };
    return parar;
  }, [texto]);
  return lido;
}

function Tentado({ texto, nome, titulos, aoFalhar }: { texto: string; nome: string; titulos: Components; aoFalhar: AoFalhar }) {
  const lido = useLido(texto);
  if (lido === undefined) return <pre className="cru">{texto}</pre>;
  const cru = <Cru aviso={`Não deu para formatar este ${nome}. O texto está como o agente gravou.`} texto={texto} />;
  return lido ? <Amparo falhou={() => cru}><Texto arvore={lido} titulos={titulos} aoFalhar={aoFalhar} /></Amparo> : cru;
}

interface Props {
  texto: string;
  /** Um link que não abriu; sem ele, o aviso aparece aqui mesmo. */
  aoFalhar?: AoFalhar;
  /** Dentro de um cartão, e não um relatório inteiro. */
  parte?: "resumo" | "pedido" | "texto";
}

function Conteudo({ texto, aoFalhar, parte }: Props) {
  const [erroLink, setErroLink] = useState<ComponentProps<typeof AvisoDoLink>>();
  const nome = parte ?? "relatório";
  return (
    <>
      {erroLink && <AvisoDoLink {...erroLink} />}
      {texto.length > MAXIMO_FORMATADO
        ? <Cru aviso={`Este ${nome} tem mais de 100 KB, e aparece sem formatação.`} texto={texto} />
        : <Tentado texto={texto} nome={nome} titulos={parte ? TITULOS_DA_PARTE : TITULOS} aoFalhar={aoFalhar ?? setErroLink} />}
    </>
  );
}

/** Com `key`, nem o ok nem o aviso de link de um texto valem para o seguinte. */
export const Formatado = (props: Props) => <Conteudo key={props.texto} {...props} />;
