/** As peças que os blocos dividem. */
import { invoke } from "@tauri-apps/api/core";
import { Icone, type NomeDoIcone } from "./Icone";
import { Component, useEffect, useState, type ReactNode } from "react";
import "./bloco.css";

/** `aria-disabled` em vez de `disabled`, que tiraria o foco do botão que a pessoa acabou de usar. */
export function Botao({ nome, de, preso, porque, escreve, responde, quieto, icone, expandido, aoClicar }: {
  nome: string;
  /** A quem o botão se refere, para quem não vê o item em volta. */
  de: string;
  preso?: boolean;
  /** O `id` do texto que explica o botão, ou por que ele está `preso`. */
  porque?: string;
  /** Ver `useCliqueCerto`, no Esperando você. */
  escreve?: boolean;
  /** Escreve e é uma resposta da pessoa: só ele tem a cor de destaque. */
  responde?: boolean;
  /** Sem fundo nem contorno: abre ou adia, e pesa menos que o que está em volta. */
  quieto?: boolean;
  icone?: NomeDoIcone;
  expandido?: boolean;
  aoClicar(): void;
}) {
  return (
    <button type="button" aria-label={`${nome}: ${de}`} aria-disabled={preso} aria-describedby={porque} aria-expanded={expandido} data-escreve={escreve || responde} data-responde={responde} data-quieto={quieto} onClick={() => preso || aoClicar()}>
      {icone && <Icone nome={icone} />}
      {nome}
    </button>
  );
}

/** O estado escrito, com a cor dele no CSS. */
export const Estado = ({ texto }: { texto: string }) => <span className="estado" data-estado={texto.toLowerCase()}>{texto}</span>;

/** Ao lado do que chegou depois da última visita. */
export const Novo = () => <><span className="novo">Novo</span>{" "}</>;

/** Uma falha, com "Tentar de novo" se há o que tentar. */
export function Aviso({ titulo, erro, tentar }: { titulo: string; erro: string | null; tentar?(): void }) {
  const [tentando, setTentando] = useState(false);
  // O mesmo erro de novo não traz evento: o próprio botão mostra que o clique valeu.
  useEffect(() => {
    if (!tentando) return;
    const relogio = setTimeout(() => setTentando(false), 3000);
    return () => clearTimeout(relogio);
  }, [tentando]);
  return (
    <div role="alert">
      <p className="titulo">{titulo}</p>
      {erro && <p>{erro}</p>}
      {tentar && (
        <Botao
          nome={tentando ? "Tentando de novo…" : "Tentar de novo"}
          de={titulo}
          preso={tentando}
          aoClicar={() => {
            setTentando(true);
            tentar();
          }}
        />
      )}
    </div>
  );
}

/** Um link que não abriu, com o endereço à vista para a pessoa copiar. */
export const AvisoDoLink = ({ endereco, erro }: { endereco: string; erro: string }) => (
  <div role="alert">
    <p className="titulo">Não deu para abrir o link. Copie o endereço e abra no navegador.</p>
    <p>{endereco}</p>
    <p>{erro}</p>
  </div>
);

/** Segura um erro ao desenhar o que está dentro: sem isto, o React apaga a janela inteira. */
export class Amparo extends Component<{ falhou(erro: string, tentar: () => void): ReactNode; children: ReactNode }, { erro?: string }> {
  state: { erro?: string } = {};
  static getDerivedStateFromError(e: unknown) {
    return { erro: String(e) };
  }
  render() {
    const { erro } = this.state;
    return erro === undefined ? this.props.children : this.props.falhou(erro, () => this.setState({ erro: undefined }));
  }
}

const pedir = (qual: string) => () => void invoke("tentar_de_novo", { qual });
export const SEM_CONEXAO = "Sem conexão com o Herdr";
export const PERGUNTAS_VOLTAM = "As perguntas dos agentes voltam quando a conexão voltar.";
/** O "Tentar de novo" do que o núcleo lê. */
export const lerDeNovo = { conexao: pedir("conexao"), tarefas: pedir("tarefas"), limites: pedir("limites") };
