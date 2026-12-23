import type { ReactNode } from "react";
import logoClaro from "../../marca/SVG/Dux-Horizontal-Claro.svg";
import logoEscuro from "../../marca/SVG/Dux-Horizontal-Escuro.svg";
import simbolo from "../../marca/SVG/Dux-Simbolo-Claro.svg";
import { useDux, useTimes } from "../estado/useDux";
import { linhasDeUso } from "../regras/limites";
import { estadoVivo } from "../regras/tarefas";
import { timeEspera, type Time } from "../regras/times";
import { useArranjo, useNoArranjo } from "./Arranjo";
import { Amparo, Aviso } from "./comum";
import { Icone } from "./Icone";
import { BLOCOS } from "./registro";

/** O número à vista e, para leitores de tela, com o que ele conta. */
function Contagem({ n, um, varios, espera }: { n: number; um: string; varios: string; espera?: boolean }) {
  if (!n) return null;
  return (
    <>
      <span className="conta" data-espera={espera} aria-hidden="true">{n}</span>
      <span className="so-leitor">, {n} {n === 1 ? um : varios}</span>
    </>
  );
}

/** Um bloco no menu, marcado enquanto está à vista. */
function Item({ bloco, aoClicar, children }: { bloco: "esperando" | "times" | "limites" | "aparencia"; aoClicar?(): void; children?: ReactNode }) {
  const { api, abrirBloco } = useArranjo();
  const aVista = useNoArranjo(api, (api) => !!api.getPanel(bloco)?.api.isVisible);
  return (
    <button type="button" data-item aria-current={aVista || undefined} title={BLOCOS[bloco]} onClick={aoClicar ?? (() => abrirBloco(bloco))}>
      <Icone nome={bloco} />
      <span className="texto">{BLOCOS[bloco]}</span>
      {children}
    </button>
  );
}

const RODANDO = ["Rodando", "Refazendo", "Em revisão"];

function estadoDoTime(t: Time, esperando: Set<string>): string {
  if (timeEspera(t, esperando)) return "esperando você";
  const roda = t.cartoes.some((c) => RODANDO.includes(c.situacao.estado)) || (t.lider && estadoVivo(t.lider, esperando) === "trabalhando");
  return roda ? "rodando" : "parado";
}

/** A mesma conta do `resumo`. */
const novos = (t: Time) => t.cartoes.flatMap((c) => c.retornos).filter((r) => r.novo).length;
/** "CTO": o que o nome do time tem a mais que o projeto, sem os parênteses. */
const tipoDoLider = ({ nome, projeto }: Time) => nome.slice(projeto.length).trim().slice(1, -1);

function Itens() {
  const { itens, ctx, limites, erro, agora } = useDux();
  const { api, abrirBloco } = useArranjo();
  const times = useTimes() ?? [];

  /** Sem o bloco separado, os pedidos estão no alto de Times. */
  function irAosPedidos() {
    if (api?.getPanel("esperando")) return abrirBloco("esperando");
    abrirBloco("times");
    const bloco = document.querySelector(".composto");
    if (!bloco) return;
    bloco.scrollTop = 0;
    // O item, nunca um botão dele: um Enter repetido responderia.
    bloco.querySelector<HTMLElement>("[data-chave]")?.focus();
  }
  function irAoTime(chave: string) {
    abrirBloco("times");
    const time = [...document.querySelectorAll<HTMLElement>("[data-time]")].find((t) => t.dataset.time === chave);
    time?.scrollIntoView();
    time?.focus({ preventScroll: true });
  }

  return (
    <>
      <ul>
        <li><Item bloco="esperando" aoClicar={irAosPedidos}><Contagem n={itens.length} um="pedido" varios="pedidos" espera /></Item></li>
        <li><Item bloco="times"><Contagem n={times.reduce((n, t) => n + novos(t), 0)} um="retorno novo" varios="retornos novos" /></Item></li>
      </ul>
      {times.length > 0 && (
        <section className="lista-times">
          <h2 id="menu-times">Times</h2>
          <ul aria-labelledby="menu-times">
            {times.map((t) => {
              const estado = estadoDoTime(t, ctx.esperando), tipo = tipoDoLider(t);
              return (
                <li key={t.chave}>
                  <button type="button" data-item onClick={() => irAoTime(t.chave)}>
                    <i data-estado={estado} />
                    <span className="texto">{t.projeto}{tipo && <><span className="so-leitor">,</span> <small>{tipo}</small></>}</span>
                    <span className="so-leitor">, {estado}</span>
                    <Contagem n={novos(t)} um="retorno novo" varios="retornos novos" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="lista-limites">
        <h2><Item bloco="limites" /></h2>
        {(erro || limites?.erro) && <p>Não deu para ler agora.</p>}
        <ul>
          {linhasDeUso(limites?.uso, agora / 1000).map(({ nome, curto, parte, estado }, i) => (
            <li key={i} title={estado || undefined}>
              <span>{nome}</span> <span className="menor">{curto}</span>
              {estado && <span className="so-leitor">, {estado}</span>}
              {parte !== undefined && <meter min={0} max={100} value={parte} aria-label={`Uso de ${nome}`} />}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/** O menu ao lado dos blocos. Numa janela estreita, uma faixa de ícones: o CSS esconde os textos, e os nomes ficam. `children`: o menu Blocos. */
export function Lateral({ children }: { children: ReactNode }) {
  return (
    <nav className="lateral" aria-label="Menu">
      <h1>
        <span className="so-leitor">Dux</span>
        {/* O CSS mostra o do tema, ou o símbolo na faixa. */}
        <img className="claro" src={logoClaro} alt="" />
        <img className="escuro" src={logoEscuro} alt="" />
        <img className="simbolo" src={simbolo} alt="" />
      </h1>
      <Amparo falhou={(erro, tentar) => <Aviso titulo="O menu falhou." erro={erro} tentar={tentar} />}><Itens /></Amparo>
      <ul className="rodape">
        <li>{children}</li>
        <li><Item bloco="aparencia" /></li>
      </ul>
    </nav>
  );
}
