import { useDux } from "../estado/useDux";
import { linhasDeUso } from "../regras/limites";
import { Aviso, lerDeNovo } from "./comum";

export function Limites() {
  const { limites, agora, erro } = useDux();
  const lido = limites?.uso != null;
  const falhou = !!(erro || limites?.erro);
  const linhas = linhasDeUso(limites?.uso, agora / 1000);
  return (
    <div className="bloco">
      {erro && <Aviso titulo="A tela não conseguiu falar com o Dux. Feche e abra de novo." erro={erro} />}
      {limites?.erro && <Aviso titulo="Não deu para ler os limites" erro={limites.erro} tentar={lerDeNovo.limites} />}
      {limites?.erro && lido && <p>Os números abaixo são da última leitura que deu certo.</p>}
      {!lido && !falhou && <p>Lendo os limites…</p>}
      {lido && !linhas.length && !falhou && <p>Nenhum modelo com uso para mostrar.</p>}
      {linhas.length > 0 && (
        <ul aria-label="Uso de cada modelo">
          {linhas.map(({ nome, usos, estado, lido, parte }, i) => (
            <li key={i} className="modelo">
              <p className="nome">{nome}</p>
              <p className="usos">{usos.map((uso) => <span key={uso}>{uso} </span>)}</p>
              {/* O número já está escrito. */}
              {parte !== undefined && <meter min={0} max={100} value={parte} aria-hidden="true" />}
              {estado && <p>{estado}</p>}
              {lido && <p className="menor">{lido}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
