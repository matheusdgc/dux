import { Orientation, type SerializedDockview } from "dockview-react";

/** O arranjo inicial até a 0.1.1, como ficou guardado: Esperando você e, embaixo, Limites; à direita, Times. */
export function tresBlocos(): SerializedDockview {
  const nomes = { esperando: "Esperando você", times: "Times", limites: "Limites" };
  const folha = (tipo: keyof typeof nomes, size: number) => ({ type: "leaf" as const, size, data: { id: tipo, views: [tipo], activeView: tipo } });
  return {
    grid: {
      orientation: Orientation.HORIZONTAL,
      width: 1300,
      height: 800,
      root: {
        type: "branch",
        size: 800,
        data: [
          { type: "branch", size: 500, data: [folha("esperando", 560), folha("limites", 240)] },
          folha("times", 800),
        ],
      },
    },
    panels: Object.fromEntries(Object.entries(nomes).map(([tipo, title]) => [tipo, { id: tipo, contentComponent: tipo, title }])),
    activeGroup: "esperando",
  };
}
