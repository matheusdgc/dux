import { useDux } from "../estado/useDux";
import { phases, roleLabel, runOrder } from "../regras/painel";
import { faseDoPapel, umPorPapel, type PapelDoCartao } from "../regras/papeis";
import { ANTERIOR } from "../regras/retornos";
import type { Run } from "../tipos";
import { Icone, type NomeDoIcone } from "./Icone";

/** Quem ainda não começou fica sem: a falta do ícone também diz. */
const ICONES: Record<string, NomeDoIcone | undefined> = { ok: "certo", roda: "seta", espera: "atencao", ruim: "erro" };

/** `atual`: o run mais novo do cartão. */
export function Fases({ papeis, atual }: { papeis: PapelDoCartao[]; atual: Run }) {
  const { terminais, ctx } = useDux();
  if (!papeis.length) return null;
  return (
    <ol className="fases" aria-label="Fases">
      {phases(umPorPapel(papeis, terminais ?? [], ctx), [], runOrder(papeis[0].run)).flatMap(([, da]) => da).map((p) => {
        let [cor, estado] = faseDoPapel(p, terminais ?? [], ctx);
        // O cartão já seguiu em frente: uma falha de antes não é a de agora.
        if (cor === "ruim" && p.run.mtime < atual.mtime) [cor, estado] = ["falta", ANTERIOR];
        const icone = ICONES[cor];
        return <li key={p.role} data-fase={cor} title={estado}>{icone && <Icone nome={icone} />}{roleLabel(p.papel)}<span className="so-leitor">, {estado}</span></li>;
      })}
    </ol>
  );
}
