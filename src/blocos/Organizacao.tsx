/** A organização na tela: a troca, no alto do menu, e o que cria, muda e apaga uma, também em Configurações. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useDux, type Dux } from "../estado/useDux";
import { orgDaPasta } from "../regras/organizacoes";
import type { Organizacao } from "../tipos";
import { useArranjo } from "./Arranjo";
import { Botao, Contagem } from "./comum";
import { Recusa, useCliqueCerto, useFocoQueFica } from "./EsperandoVoce";
import { Icone } from "./Icone";
import "./organizacao.css";

/** Pela ordem de `--projeto-N`: a cor nunca aparece sem nome. */
const CORES = ["Verde", "Roxo", "Areia", "Rosa", "Azul", "Oliva", "Coral", "Cinza"];

/** Se algum projeto da lista do Dux é dela. */
export const temProjeto = ({ conhecidos, orgs }: Pick<Dux, "conhecidos" | "orgs">, id: string) => conhecidos.some((p) => orgDaPasta(p, orgs) === id);

/** A cor de uma organização; vazio, o de Todas. */
const Ponto = ({ cor }: { cor?: number }) => <span className="ponto" style={{ background: cor === undefined ? undefined : `var(--projeto-${cor})` }} aria-hidden="true" />;

/** O nome escrito, com o ponto da cor dela ao lado. */
export const NomeDaOrganizacao = ({ org }: { org: Organizacao }) => <><Ponto cor={org.cor} />{org.nome}</>;

const DO_CLIQUE = ["mousedown", "click"] as const;
/** Depois de um botão sair do lugar com o que o tinha, o segundo clique de um duplo cairia no que está atrás, e o foco iria junto. O próximo clique já vale. */
function segundoClique(e: globalThis.MouseEvent) {
  if (e.detail <= 1) return soOPrimeiro(false);
  e.preventDefault();
  e.stopPropagation();
}
export const soOPrimeiro = (sim: boolean) => DO_CLIQUE.forEach((tipo) => (sim ? window.addEventListener : window.removeEventListener)(tipo, segundoClique, true));

/** Uma ação por vez. `feito`: se ela der certo. */
export function useUmaPorVez(feito: () => void) {
  const [erro, setErro] = useState<string>(), trava = useRef(false);
  async function fazer(acao: () => Promise<unknown>) {
    // Na hora, sem esperar o React: o segundo clique de um duplo criaria outra.
    if (trava.current) return;
    trava.current = true;
    setErro(undefined);
    try {
      await acao();
      soOPrimeiro(true);
      feito();
    } catch (e) {
      setErro(String(e));
    }
    trava.current = false;
  }
  return { erro, limparErro: () => setErro(undefined), fazer: (acao: () => Promise<unknown>) => void fazer(acao), trava };
}

/** O que cada formulário recebe. */
interface Parte {
  erro?: string;
  limparErro(): void;
  voltar(): void;
  /** Ver `useUmaPorVez`. */
  fazer(acao: () => Promise<unknown>): void;
}

/** O nome e, junto dele, por que não deu: o foco volta para onde se corrige. */
function Nome({ nome, aoMudar, erro }: { nome: string; aoMudar(nome: string): void; erro?: string }) {
  const id = useId(), campo = useRef<HTMLInputElement>(null);
  useEffect(() => { if (erro) campo.current!.focus(); }, [erro]);
  return (
    <>
      <label className="escrito">
        <span className="menor">Nome</span>
        <input ref={campo} type="text" autoFocus spellCheck={false} value={nome} aria-invalid={erro ? true : undefined} aria-describedby={id} onChange={(e) => aoMudar(e.target.value)} />
      </label>
      <p id={id} role="alert">{erro}</p>
    </>
  );
}

export function Nova({ erro, limparErro, voltar, fazer, criar }: Parte & { criar(nome: string): Promise<unknown> }) {
  const [nome, setNome] = useState("");
  function enviar(e: FormEvent) {
    e.preventDefault();
    fazer(() => criar(nome));
  }
  return (
    <form className="organizacao" onSubmit={enviar}>
      <Nome nome={nome} aoMudar={(novo) => { limparErro(); setNome(novo); }} erro={erro} />
      <p className="menor">Por enquanto, todas usam as contas deste computador.</p>
      <div className="botoes">
        <button type="submit" data-principal data-escreve>Criar</button>
        <Botao nome="Voltar" de="organizações" quieto aoClicar={voltar} />
      </div>
    </form>
  );
}

export function Mudar({ org, erro, limparErro, voltar, fazer, apagar }: Parte & { org: Organizacao; apagar(): void }) {
  const dux = useDux(), id = useId();
  const [nome, setNome] = useState(org.nome), [cor, setCor] = useState(org.cor);
  // Só o que a tela sabe com certeza; o resto quem diz é o núcleo, depois do clique.
  const preso = org.id === "pessoal" ? "Pessoal não pode ser apagada." : temProjeto(dux, org.id) && "Mova os projetos dela antes.";
  function enviar(e: FormEvent) {
    e.preventDefault();
    fazer(() => invoke("mudar_organizacao", { id: org.id, nome, cor }));
  }
  return (
    <form className="organizacao" onSubmit={enviar}>
      <Nome nome={nome} aoMudar={(novo) => { limparErro(); setNome(novo); }} erro={erro} />
      <fieldset role="radiogroup" className="ajuste" aria-labelledby={`${id}-cor`}>
        <legend id={`${id}-cor`}>Cor</legend>
        <div className="opcoes">
          {CORES.map((escrita, i) => (
            <label key={escrita}><input type="radio" name={id} checked={cor === i} onChange={() => setCor(i)} /><Ponto cor={i} />{escrita}</label>
          ))}
        </div>
      </fieldset>
      <div className="botoes">
        <button type="submit" data-principal data-escreve>Salvar</button>
        <Botao nome="Voltar" de="organizações" quieto aoClicar={voltar} />
      </div>
      <div className="apagar">
        <Botao nome="Apagar organização" de={org.nome} quieto preso={!!preso} porque={preso ? `${id}-preso` : undefined} aoClicar={apagar} />
        {preso && <p id={`${id}-preso`} className="menor">{preso}</p>}
      </div>
    </form>
  );
}

export const Apagar = ({ org, erro, voltar, fazer }: Omit<Parte, "limparErro"> & { org: Organizacao }) => (
  <div className="organizacao">
    <p>O nome e a cor dela somem. Não dá para desfazer.</p>
    <p role="alert">{erro}</p>
    <div className="botoes">
      <Botao nome="Apagar" de={org.nome} escreve aoClicar={() => fazer(() => invoke("apagar_organizacao", { id: org.id }))} />
      <Botao nome="Voltar" de={org.nome} quieto aoClicar={voltar} />
    </div>
  </div>
);

/** Na `faixa`, só o ponto da cor e a contagem: o nome fica no `title` e para leitores de tela. */
export function TrocaDeOrganizacao({ faixa }: { faixa: boolean }) {
  const { orgs: { lista, na_tela }, esperamFora, escolherOrganizacao } = useDux();
  const { abrirConfiguracoes } = useArranjo();
  const [nova, setNova] = useState(false), titulo = useId();
  // O foco do que saiu com uma parte vai para a caixa, e nunca para o botão que apareceu no lugar.
  const foco = useFocoQueFica([]), { aoClicar, recusa } = useCliqueCerto(foco.ref);
  const { erro, limparErro, fazer, trava } = useUmaPorVez(() => {
    foco.ref.current?.hidePopover();
    setNova(false);
  });

  const atual = lista.find((o) => o.id === na_tela), nome = atual?.nome ?? "Todas";
  const fora = Object.values(esperamFora), n = fora.reduce((soma, x) => soma + x, 0), outra = fora.length > 1 ? "outras" : "outra";

  function ir(paraNova: boolean) {
    limparErro();
    setNova(paraNova);
  }
  async function criar(nome: string) {
    const id = await invoke<string>("criar_organizacao", { nome });
    await escolherOrganizacao(id).catch((e) => {
      // Ela já existe: no campo, "Criar" de novo só diria isso.
      setNova(false);
      throw e;
    });
  }

  return (
    <div className="troca">
      <button type="button" popoverTarget="menu-organizacoes" data-item title={n ? `${nome}, ${n} em ${outra}` : nome}>
        <Ponto cor={atual?.cor} />
        <span className="so-leitor">Organização:</span> <span className="texto">{nome}</span>
        {!faixa && <Icone nome="seta" />}
        <Contagem n={n} um={`pedido esperando você em ${outra} organização`} varios={`pedidos esperando você em ${outra} ${fora.length > 1 ? "organizações" : "organização"}`} espera depois={faixa ? undefined : `em ${outra}`} />
      </button>
      {/* O `popover` do navegador cuida do Esc, do clique fora e do foco que volta ao botão. Fechada durante um pedido, ela
          guarda a parte: o motivo de não ter dado ainda pode chegar. */}
      <div id="menu-organizacoes" popover="auto" role="group" aria-labelledby={titulo} {...foco} onClickCapture={aoClicar} onToggle={(e) => { if (e.newState === "closed" && !trava.current) ir(false); }}>
        <h2 id={titulo} className={nova ? undefined : "so-leitor"}>{nova ? "Nova organização" : "Organizações"}</h2>
        {nova ? <Nova erro={erro} limparErro={limparErro} voltar={() => ir(false)} fazer={fazer} criar={criar} /> : (
          <>
            <p role="alert">{erro}</p>
            <ul aria-labelledby={titulo}>
              <li>
                <button type="button" aria-current={!atual || undefined} onClick={() => fazer(() => escolherOrganizacao(null))}>
                  <Ponto /><span className="nome">Todas</span>{!atual && <Icone nome="certo" />}
                </button>
              </li>
              {lista.map((o) => (
                <li key={o.id}>
                  <button type="button" aria-current={o.id === na_tela || undefined} onClick={() => fazer(() => escolherOrganizacao(o.id))}>
                    <Ponto cor={o.cor} />
                    <span className="nome">{o.nome}</span>
                    <Contagem n={esperamFora[o.id] ?? 0} um="pedido esperando você" varios="pedidos esperando você" espera depois="esperando" />
                    {o.id === na_tela && <Icone nome="certo" />}
                  </button>
                </li>
              ))}
            </ul>
            <ul>
              <li><button type="button" onClick={() => ir(true)}>Nova organização</button></li>
              <li><button type="button" onClick={() => { soOPrimeiro(true); foco.ref.current?.hidePopover(); abrirConfiguracoes("organizacoes"); }}>Configurar organizações</button></li>
            </ul>
          </>
        )}
        <Recusa recusa={recusa} />
      </div>
    </div>
  );
}
