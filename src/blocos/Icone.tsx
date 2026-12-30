const PAINEL = <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M10 4v16" /></>;

/** Os ícones do Dux: traço de 1,6 numa grade de 24. Sempre ao lado de um texto, ou num botão com nome. */
const DESENHOS = {
  esperando: <><path d="M3 13h4l2 3h6l2-3h4" /><path d="M5.5 5h13L21 13v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5z" /></>,
  central: <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9h8M8 12h5" />,
  times: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2" /></>,
  mapa: <><rect x="9" y="4" width="6" height="5" rx="1" /><rect x="3" y="15" width="6" height="5" rx="1" /><rect x="15" y="15" width="6" height="5" rx="1" /><path d="M12 9v3M6 15v-3h12v3" /></>,
  limites: <><path d="M4 18a9 9 0 1 1 16 0" /><path d="m12 14 4-5" /></>,
  configuracoes: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  blocos: PAINEL,
  recolher: PAINEL,
  lupa: <><circle cx="11" cy="11" r="6" /><path d="m16 16 4 4" /></>,
  mais: <path d="M12 5v14M5 12h14" />,
  codigo: <><path d="m8 8-4 4 4 4M16 8l4 4-4 4" /><path d="m13.5 6-3 12" /></>,
  megafone: <><path d="M4 10v4h3l9 4V6l-9 4z" /><path d="m8 14.5 1 4.5h2l-.8-3.5M19 10.5v3" /></>,
  envia: <path d="M12 19V5M6 11l6-6 6 6" />,
  seta: <path d="m9 6 6 6-6 6" />,
  roda: <path d="M12 4a8 8 0 1 1-7 4" />,
  espera: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4.5M12 15.8v.2" /></>,
  fila: <circle cx="12" cy="12" r="8" strokeDasharray="2.5 3.8" />,
  parado: <circle cx="12" cy="12" r="8" />,
  certo: <path d="m6 12.5 4 4 8-9" />,
  erro: <path d="m7 7 10 10M17 7 7 17" />,
};
export type NomeDoIcone = keyof typeof DESENHOS;

export const Icone = ({ nome }: { nome: NomeDoIcone }) => <svg className="icone" viewBox="0 0 24 24" aria-hidden="true">{DESENHOS[nome]}</svg>;
