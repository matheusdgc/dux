/** A aparência em vigor: quem a põe na janela, quem a guarda e o que dá para desfazer. */
import { invoke } from "@tauri-apps/api/core";
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { citar, INICIAL, TODOS, type Aparencia } from "../regras/aparencia";
import { destaqueDe } from "../regras/cor";

/** Muda o estilo da janela com as transições desligadas: um tema novo não passa de uma cor à outra aos poucos. */
function semAnimar(mudar: () => void) {
  const raiz = document.documentElement;
  raiz.dataset.parado = "";
  mudar();
  void raiz.offsetWidth;   // recalcula o estilo antes de as transições voltarem
  delete raiz.dataset.parado;
}

/** Põe a aparência na janela inteira: os atributos que o estilo.css lê, e a cor e a letra que só a pessoa sabe. */
export const aplicar = (a: Aparencia) => semAnimar(() => {
  const { dataset, style } = document.documentElement;
  for (const ajuste of TODOS) dataset[ajuste] = a[ajuste];
  const cor = a.destaque === "outra" && destaqueDe(a.cor);
  const proprias = {
    "--destaque": cor && `light-dark(${cor.claro.destaque}, ${cor.escuro.destaque})`,
    "--destaque-no-claro": cor && cor.claro.texto,
    "--destaque-no-escuro": cor && cor.escuro.texto,
    "--letra": a.letra === "outra" && `${citar(a.nomeDaLetra)}, var(--letra-sistema)`,
  };
  for (const [nome, valor] of Object.entries(proprias)) {
    if (valor) style.setProperty(nome, valor);
    else style.removeProperty(nome);
  }
});

/** Se a letra está neste PC: uma que não existe mede igual a cada reserva. */
export function temLetra(nome: string): boolean {
  const tela = document.createElement("canvas").getContext("2d");
  if (!tela) return false;
  const largura = (letra: string) => {
    tela.font = `72px ${letra}`;
    return tela.measureText("mmmmmlli WQ@ção 1234").width;
  };
  return ["monospace", "serif", "sans-serif"].some((reserva) => largura(`${citar(nome)}, ${reserva}`) !== largura(reserva));
}

const ESCURO = "(prefers-color-scheme: dark)";
function assinar(mudou: () => void) {
  const windows = matchMedia(ESCURO);
  // O CSS já troca sozinho com o Windows.
  const trocou = () => semAnimar(mudou);
  windows.addEventListener("change", trocou);
  return () => windows.removeEventListener("change", trocou);
}

interface Controle {
  atual: Aparencia;
  /** O tema que está à vista. */
  lado: "claro" | "escuro";
  mudar(parte: Partial<Aparencia>): void;
  voltarAoInicial(): void;
  /** Só existe logo depois de voltar ao inicial. */
  desfazer?(): void;
  erro: string | null;
  salvarDeNovo(): void;
}

const Contexto = createContext<Controle | null>(null);

export function useAparencia(): Controle {
  const controle = useContext(Contexto);
  if (!controle) throw new Error("useAparencia só funciona dentro do AparenciaProvider");
  return controle;
}

/** `salva` já está na janela: quem a leu a aplicou antes da primeira pintura. */
export function AparenciaProvider({ salva, children }: { salva: Aparencia; children: ReactNode }) {
  const [atual, setAtual] = useState(salva);
  const [antes, setAntes] = useState<Aparencia>();
  const [erro, setErro] = useState<string | null>(null);
  const windowsEscuro = useSyncExternalStore(assinar, () => matchMedia(ESCURO).matches);

  // O núcleo espera a pessoa parar antes de ir para o disco, e grava a última ao fechar.
  const salvar = (a: Aparencia) => void invoke("salvar_aparencia", { aparencia: a }).then(() => setErro(null), (e) => setErro(String(e)));
  function por(a: Aparencia, desfazivel?: Aparencia) {
    aplicar(a);
    setAtual(a);
    setAntes(desfazivel);
    salvar(a);
  }

  const lado = atual.tema === "sistema" ? (windowsEscuro ? "escuro" : "claro") : atual.tema;
  return (
    <Contexto value={{
      atual, lado, erro,
      // As do Mapa: o bloco Aparência não as mostra, então nem voltam com ele nem deixam de desfazer por causa delas.
      mudar: (parte) => por({ ...atual, ...parte }, "mapaParados" in parte || "mapaModelos" in parte ? antes && { ...antes, ...parte } : undefined),
      voltarAoInicial: () => por({ ...INICIAL, mapaParados: atual.mapaParados, mapaModelos: atual.mapaModelos }, atual),
      desfazer: antes && (() => por(antes)),
      salvarDeNovo: () => salvar(atual),
    }}>
      {children}
    </Contexto>
  );
}
