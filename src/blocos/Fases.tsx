import { useDux } from "../estado/useDux";
import { phases, roleLabel, runOrder } from "../regras/painel";
import { faseDoPapel, papeisDe } from "../regras/papeis";
import type { Run } from "../tipos";
import { IconeDoEstado } from "./comum";

/** Os papéis de uma tarefa, na ordem das fases. */
export function Fases({ run }: { run: Run }) {
  const { terminais, ctx } = useDux();
  const papeis = papeisDe([run], run.archived ? [] : terminais ?? []);
  if (!papeis.length) return null;
  return (
    <ol className="fases" aria-label="Fases">
      {phases(papeis, [], runOrder(run)).flatMap(([, da]) => da).map((p) => {
        const [cor, estado] = faseDoPapel(p, terminais ?? [], ctx);
        return <li key={p.role} data-fase={cor} title={estado}><IconeDoEstado estado={estado} />{roleLabel(p.papel)}<span className="so-leitor">, {estado}</span></li>;
      })}
    </ol>
  );
}
