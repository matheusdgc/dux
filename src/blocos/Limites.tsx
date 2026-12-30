import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useState } from "react";
import { useDux } from "../estado/useDux";
import { fraseDaPausa, linhasDeUso, modelosDe } from "../regras/limites";
import { Aviso, lerDeNovo } from "./comum";
import { Recusa, useCliqueCerto, useFocoQueFica } from "./EsperandoVoce";
import { useAVista, useUmaPorVez } from "./Mapa";
import { Pausa } from "./Pausa";

export function Limites({ api }: Pick<IDockviewPanelProps, "api">) {
  const { limites, agora, erro } = useDux();
  const lido = limites?.uso != null;
  const falhou = !!(erro || limites?.erro);
  const modelos = modelosDe(limites?.uso), linhas = linhasDeUso(limites?.uso, agora / 1000);
  const aVista = useAVista(api);
  // A pausa também muda no painel do Herdr. O uso, não: lê-lo gasta a consulta de cada conta.
  useEffect(() => {
    if (!aVista) return;
    lerDeNovo.pausas();
    window.addEventListener("focus", lerDeNovo.pausas);
    return () => window.removeEventListener("focus", lerDeNovo.pausas);
  }, [aVista]);
  const [aberta, setAberta] = useState<string>();
  const gravacao = useUmaPorVez();
  const foco = useFocoQueFica(modelos.flatMap(({ nome }) => (nome && limites?.pausas?.[nome] ? nome : [])));
  const { aoClicar, recusa } = useCliqueCerto(foco.ref);
  return (
    <>
      <div className="bloco" {...foco} onClickCapture={aoClicar}>
        {erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={erro} />}
        {limites?.erro && <Aviso titulo="Não deu para ler os limites" erro={limites.erro} tentar={lerDeNovo.limites} />}
        {limites?.erro_pausas && <Aviso titulo="Não deu para ler as pausas" erro={limites.erro_pausas} tentar={lerDeNovo.pausas} />}
        {limites?.erro && lido && <p>Os números abaixo são da última leitura que deu certo.</p>}
        {!lido && !falhou && <p>Lendo os limites…</p>}
        {lido && !linhas.length && !falhou && <p>Nenhum modelo com uso para mostrar.</p>}
        {linhas.length > 0 && <>
          <p className="menor">Vale para todas as organizações, neste computador.</p>
          <ul aria-label="Uso de cada modelo">
            {linhas.map(({ nome, usos, estado, lido, parte }, i) => {
              const modelo = modelos[i].nome ?? "", pausa = limites?.pausas?.[modelo];
              return (
                <li key={modelo || i} className="modelo" {...(pausa && { "data-chave": modelo, tabIndex: -1 })}>
                  <p className="nome">{nome}</p>
                  <p className="usos">{usos.map((uso) => <span key={uso}>{uso} </span>)}</p>
                  {/* O número já está escrito. */}
                  {parte !== undefined && <meter min={0} max={100} value={parte} aria-hidden="true" />}
                  {estado && <p>{estado}</p>}
                  {lido && <p className="menor">{lido}</p>}
                  {pausa && <Pausa modelo={modelo} nome={nome} pausa={pausa} frase={fraseDaPausa(modelos[i])} aberta={aberta === modelo} abrir={() => setAberta(modelo)} fechar={() => setAberta(undefined)} {...gravacao} />}
                </li>
              );
            })}
          </ul>
        </>}
      </div>
      <Recusa recusa={recusa} />
    </>
  );
}
