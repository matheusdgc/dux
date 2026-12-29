/** O texto que um agente escreveu, formatado sem que nada nele aja sozinho. */
import { openUrl } from "@tauri-apps/plugin-opener";
import { memo, useEffect, useState, type ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import { Amparo, AvisoDoLink } from "./comum";
import { FORMATO } from "./formatador";

/** shortcut: um texto que passa na tentativa ainda é formatado na tela, formatar só no worker se isso incomodar. */
const MAXIMO_FORMATADO = 100 * 1024;
/**
 * Quanto a tentativa pode levar, em ms, e quanto o worker pode levar para abrir, que não é culpa do texto. O prazo é
 * folgado porque uma tabela de 100 KB leva 1,3 s, e um texto comum leva quase isso com o computador ocupado.
 */
const PRAZO = 3_000;
const PRAZO_PARA_ABRIR = 10_000;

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
const Texto = memo(function Texto({ texto, titulos, aoFalhar }: { texto: string; titulos: Components; aoFalhar: AoFalhar }) {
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
      <Markdown {...FORMATO} components={componentes}>{texto}</Markdown>
    </div>
  );
});

/** Se dá para formatar este texto, tentado num worker: um texto feito para isso prenderia a tela por minutos. */
function useTentativa(texto: string) {
  const [da, setDa] = useState<boolean>();
  useEffect(() => {
    let worker: Worker | undefined;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    const parar = () => {
      clearTimeout(prazo);
      worker?.terminate();
    };
    const acabar = (resultado: boolean) => {
      parar();
      setDa(resultado);
    };
    try {
      worker = new Worker(new URL("./formatador.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return acabar(false);
    }
    prazo = setTimeout(acabar, PRAZO_PARA_ABRIR, false);
    worker.onerror = () => acabar(false);
    worker.onmessage = ({ data }) => {
      if (data !== "pronto") return acabar(data);
      clearTimeout(prazo);
      prazo = setTimeout(acabar, PRAZO, false);
      worker.postMessage(texto);
    };
    return parar;
  }, [texto]);
  return da;
}

function Tentado({ texto, nome, titulos, aoFalhar }: { texto: string; nome: string; titulos: Components; aoFalhar: AoFalhar }) {
  const da = useTentativa(texto);
  if (da === undefined) return <p>Carregando…</p>;
  const cru = <Cru aviso={`Não deu para formatar este ${nome}. O texto está como o agente gravou.`} texto={texto} />;
  return da ? <Amparo falhou={() => cru}><Texto texto={texto} titulos={titulos} aoFalhar={aoFalhar} /></Amparo> : cru;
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
