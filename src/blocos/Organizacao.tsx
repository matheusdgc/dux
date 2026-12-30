/** A organização na tela: a troca, no alto do menu, e o que cria, muda e apaga uma. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { useDux, type Dux } from "../estado/useDux";
import { orgDaPasta } from "../regras/organizacoes";
import type { Organizacao } from "../tipos";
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

/** O que cada parte da caixa recebe. */
interface Parte {
  erro?: string;
  limparErro(): void;
  voltar(): void;
  /** Uma ação por vez, que fecha a caixa se der certo. */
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

function Nova({ erro, limparErro, voltar, fazer, criar }: Parte & { criar(nome: string): Promise<unknown> }) {
  const [nome, setNome] = useState("");
  function enviar(e: FormEvent) {
    e.preventDefault();
    fazer(() => criar(nome));
  }
  return (
    <form onSubmit={enviar}>
      <Nome nome={nome} aoMudar={(novo) => { limparErro(); setNome(novo); }} erro={erro} />
      <p className="menor">Por enquanto, todas usam as contas deste computador.</p>
      <div className="botoes">
        <button type="submit" data-principal data-escreve>Criar</button>
        <Botao nome="Voltar" de="organizações" quieto aoClicar={voltar} />
      </div>
    </form>
  );
}

function Mudar({ org, erro, limparErro, voltar, fazer, apagar }: Parte & { org: Organizacao; apagar(): void }) {
  const dux = useDux(), id = useId();
  const [nome, setNome] = useState(org.nome), [cor, setCor] = useState(org.cor);
  // Só o que a tela sabe com certeza; o resto quem diz é o núcleo, depois do clique.
  const preso = org.id === "pessoal" ? "Pessoal não pode ser apagada." : temProjeto(dux, org.id) && "Mova os projetos dela antes.";
  function enviar(e: FormEvent) {
    e.preventDefault();
    fazer(() => invoke("mudar_organizacao", { id: org.id, nome, cor }));
  }
  return (
    <form onSubmit={enviar}>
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

const DO_CLIQUE = ["mousedown", "click"] as const;
/** Depois de a caixa fechar, o segundo clique de um duplo cairia no que estava atrás dela, e o foco iria junto. O próximo clique já vale. */
function segundoClique(e: globalThis.MouseEvent) {
  if (e.detail <= 1) return DO_CLIQUE.forEach((tipo) => window.removeEventListener(tipo, segundoClique, true));
  e.preventDefault();
  e.stopPropagation();
}

/** `id`: a de "mudar" e "apagar". */
interface Vista { parte: "lista" | "nova" | "qual" | "mudar" | "apagar"; id?: string }
const LISTA: Vista = { parte: "lista" };

/** Na `faixa`, só o ponto da cor e a contagem: o nome fica no `title` e para leitores de tela. */
export function TrocaDeOrganizacao({ faixa }: { faixa: boolean }) {
  const { orgs: { lista, na_tela }, esperamFora, escolherOrganizacao } = useDux();
  const [vista, setVista] = useState(LISTA), [erro, setErro] = useState<string>();
  const trava = useRef(false), titulo = useId();
  // O foco do que saiu com uma parte vai para a caixa, e nunca para o botão que apareceu no lugar.
  const foco = useFocoQueFica([]), { aoClicar, recusa } = useCliqueCerto(foco.ref);

  const atual = lista.find((o) => o.id === na_tela), nome = atual?.nome ?? "Todas";
  const fora = Object.values(esperamFora), n = fora.reduce((soma, x) => soma + x, 0), outra = fora.length > 1 ? "outras" : "outra";
  const org = lista.find((o) => o.id === vista.id);
  // A que estava sendo mudada pode ter sumido.
  const parte = (vista.parte === "mudar" || vista.parte === "apagar") && !org ? "lista" : vista.parte;

  function ir(nova: Vista) {
    setErro(undefined);
    setVista(nova);
  }
  async function fazer(acao: () => Promise<unknown>) {
    // Na hora, sem esperar o React: o segundo clique de um duplo criaria outra.
    if (trava.current) return;
    trava.current = true;
    setErro(undefined);
    try {
      await acao();
      DO_CLIQUE.forEach((tipo) => window.addEventListener(tipo, segundoClique, true));
      foco.ref.current?.hidePopover();
      setVista(LISTA);
    } catch (e) {
      setErro(String(e));
    }
    trava.current = false;
  }
  async function criar(nome: string) {
    const id = await invoke<string>("criar_organizacao", { nome });
    await escolherOrganizacao(id).catch((e) => {
      // Ela já existe: no campo, "Criar" de novo só diria isso.
      setVista(LISTA);
      throw e;
    });
  }
  function aoClicarNaCaixa(e: MouseEvent) {
    aoClicar(e);
    // Um clique recusado em "Criar" ou "Salvar" ainda enviaria o formulário.
    if (e.isPropagationStopped()) e.preventDefault();
  }
  const daParte = { erro, limparErro: () => setErro(undefined), voltar: () => ir(LISTA), fazer: (acao: () => Promise<unknown>) => void fazer(acao) };
  const mudar = na_tela ?? (lista.length === 1 ? lista[0].id : undefined);
  const linhas = (escolher: (id: string) => void, marca?: boolean) => lista.map((o) => (
    <li key={o.id}>
      <button type="button" aria-current={(marca && o.id === na_tela) || undefined} onClick={() => escolher(o.id)}>
        <Ponto cor={o.cor} />
        <span className="nome">{o.nome}</span>
        {marca && <Contagem n={esperamFora[o.id] ?? 0} um="pedido esperando você" varios="pedidos esperando você" espera depois="esperando" />}
        {marca && o.id === na_tela && <Icone nome="certo" />}
      </button>
    </li>
  ));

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
      <div id="menu-organizacoes" popover="auto" role="group" aria-labelledby={titulo} {...foco} onClickCapture={aoClicarNaCaixa} onToggle={(e) => { if (e.newState === "closed" && !trava.current) ir(LISTA); }}>
        <h2 id={titulo} className={parte === "lista" ? "so-leitor" : undefined}>
          {{ lista: "Organizações", nova: "Nova organização", qual: "Qual delas?", mudar: `Mudar ${org?.nome}`, apagar: `Apagar ${org?.nome}?` }[parte]}
        </h2>
        {parte === "lista" && (
          <>
            <p role="alert">{erro}</p>
            <ul aria-labelledby={titulo}>
              <li>
                <button type="button" aria-current={!atual || undefined} onClick={() => void fazer(() => escolherOrganizacao(null))}>
                  <Ponto /><span className="nome">Todas</span>{!atual && <Icone nome="certo" />}
                </button>
              </li>
              {linhas((id) => void fazer(() => escolherOrganizacao(id)), true)}
            </ul>
            <ul>
              <li><button type="button" onClick={() => ir({ parte: "nova" })}>Nova organização</button></li>
              <li><button type="button" onClick={() => ir(mudar ? { parte: "mudar", id: mudar } : { parte: "qual" })}>Mudar nome, cor ou apagar</button></li>
            </ul>
          </>
        )}
        {parte === "nova" && <Nova {...daParte} criar={criar} />}
        {parte === "qual" && (
          <>
            <ul aria-labelledby={titulo}>{linhas((id) => ir({ parte: "mudar", id }))}</ul>
            <Botao nome="Voltar" de="organizações" quieto aoClicar={daParte.voltar} />
          </>
        )}
        {parte === "mudar" && <Mudar key={org!.id} {...daParte} org={org!} apagar={() => ir({ parte: "apagar", id: org!.id })} />}
        {parte === "apagar" && (
          <>
            <p>O nome e a cor dela somem. Não dá para desfazer.</p>
            <p role="alert">{erro}</p>
            <div className="botoes">
              <Botao nome="Apagar" de={org!.nome} escreve aoClicar={() => void fazer(() => invoke("apagar_organizacao", { id: org!.id }))} />
              <Botao nome="Voltar" de={org!.nome} quieto aoClicar={() => ir({ parte: "mudar", id: org!.id })} />
            </div>
          </>
        )}
        <Recusa recusa={recusa} />
      </div>
    </div>
  );
}
