/**
 * Um xterm ligado a um terminal do hc. Só observa até um gesto da pessoa neste bloco: um clique, uma tecla ou um
 * colar. O Rust tem a mesma trava (`hc/sessao.rs`).
 */
import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as Xterm } from "@xterm/xterm";
import { doMotorDoDux } from "../regras/volta";
import type { Terminal } from "../tipos";

/** Espelho de `hc::sessao::Fim`. */
export interface Fim {
  motivo: "terminou" | "sumiu" | "perdido" | "caiu" | "atrasou" | "falhou";
  mensagem: string;
}

/** `parada`: sem sessão, antes da primeira ou depois do `fim` da última. */
export interface Situacao {
  modo: "parada" | "abrindo" | "vendo" | "ativando" | "ativa";
  fim?: Fim;
  /** A sessão caiu em uso: até a pessoa retomar, com um clique ou Enter, nenhuma tecla vale. */
  caiu: boolean;
}

type Tamanho = { cols: number; rows: number };
/** O que vem do Rust junto com os bytes, na ordem deles. */
type Recado = ({ tipo: "tamanho" } & Tamanho) | { tipo: "ativa" } | ({ tipo: "fim" } & Fim);

/** Os que passam sozinhos: a sessão volta, só vendo. */
const PASSAM: Fim["motivo"][] = ["perdido", "caiu", "atrasou"];
/** Antes de cada nova tentativa seguida; a última se repete. */
const ESPERAS = [1_000, 2_000, 5_000, 10_000];
const FOLGA_TAMANHO = 100;
/** Quanto a lista pode demorar a mostrar um tamanho que este bloco acabou de mandar. */
const FOLGA_LISTA = 500;
/** Ctrl+C e Esc, que param o trabalho de um agente. */
const INTERROMPEM = [3, 27];
const ENTER = "\r";
/** Sozinhos, só vendo, valem como o clique: um Enter poderia aceitar o que está na tela do agente. */
const SO_ATIVAM = [ENTER, "\x1b\r", " "];
/** Os modos em que o programa pede o mouse. Com um deles, o xterm não deixa selecionar texto. */
const MODOS_MOUSE = [9, 1000, 1002, 1003, 1005, 1006, 1015, 1016];
const MODO_FOCO = 1004;

/** O histórico e a tela, que começa na linha `ybase`. */
interface Tela {
  ybase: number;
  ydisp: number;
  y: number;
  lines: { length: number; maxLength: number; push(linha: unknown): void; pop(): void };
  getNullCell(): unknown;
  getBlankLine(cor: unknown): unknown;
}

/** O que o xterm não expõe. Se mudar numa versão nova, nada é digitado; por isso a versão é fixa. */
interface Interno {
  _core: {
    coreService: { onUserInput(ouvir: () => void): void };
    coreMouseService: { activeProtocol: string };
    _inputHandler: { setModePrivate(params: { length: number; params: number[] }): boolean };
    buffers: { normal: Tela };
    _syncTextArea(): void;
    _viewport: { _latestYDisp?: number };
  };
}

const igual = (a: Tamanho, b: Tamanho) => a.cols === b.cols && a.rows === b.rows;
const emBytes = (texto: string) => Array.from(new TextEncoder().encode(texto));

export function ligarTerminal(area: HTMLElement, { address, created_ms }: Terminal, fontSize: number, mudou: (s: Situacao) => void, aoFalhar: (link: { endereco: string; erro: string }) => void) {
  let situacao: Situacao = { modo: "parada", caiu: false };
  /** O número da sessão. Ainda pode estar abrindo. */
  let sessao: Promise<number> | undefined;
  /** Muda a cada abertura e a cada fim: o que chega de uma sessão velha não conta. */
  let vez = 0;
  /** O mesmo para os bytes: os da observação não contam no crédito do fluxo ativo. */
  let fluxo = 0;
  /** O que já chegou ao xterm é do fluxo ativo. */
  let fluxoAtivo = false;
  let doCore = false;
  let pode = false;
  let daLista: Tamanho = { cols: 80, rows: 24 };
  let pedido: Tamanho = daLista;
  /** Em uso, mas fora do tamanho do bloco, que espera um gesto: outra janela mudou, ou a do Dux estava em segundo plano. */
  let tomado = false;
  /** Quando saiu o último tamanho deste bloco. */
  let pedidoEm = 0;
  /** O que o core sabe do foco deste bloco. */
  let comFoco = false;
  /** O que a pessoa digitou enquanto a sessão ativa. */
  let fila: number[][] = [];
  let envios: Promise<unknown> = Promise.resolve();
  let relogio: ReturnType<typeof setTimeout> | undefined;
  /** Quantas vezes seguidas a sessão acabou sem ter aberto. */
  let falhas = 0;
  let relogioTamanho: ReturnType<typeof setTimeout> | undefined;
  let relogioLista: ReturnType<typeof setTimeout> | undefined;
  /** A sequência de cliques que ativou, ou que tomou o tamanho de volta, não é do agente. */
  let engolir = false;
  /** A tecla apertada só ativou: enquanto não solta, as repetições dela também não são do agente. */
  let soAtivou = false;

  const term = new Xterm({
    scrollback: 5_000,
    altClickMovesCursor: false,
    fontSize,
    // O xterm não lê o CSS: são o `--fundo`, a `--tinta`, a `--borda` e a `--letra-codigo` do escuro, nos dois temas.
    theme: { background: "#08090c", foreground: "#f1f1f3", cursor: "#f1f1f3", cursorAccent: "#08090c", selectionBackground: "#666972" },
    fontFamily: '"Cascadia Mono", Consolas, monospace',
    linkHandler: {
      // Sem isto o xterm abriria uma janela. O endereço aparece ao passar o mouse: o texto do link pode mentir.
      activate(e, uri) {
        if (e.ctrlKey && /^https?:\/\//i.test(uri)) openUrl(uri).catch((erro) => aoFalhar({ endereco: uri, erro: String(erro) }));
      },
      hover: (_, uri) => { area.title = `${uri} (Ctrl+clique abre)`; },
      leave: () => { area.title = ""; },
    },
  });
  const ajuste = new FitAddon();
  term.loadAddon(ajuste);
  term.open(area);
  const interno = (term as unknown as Interno)._core;

  function por(modo: Situacao["modo"], fim?: Fim, caiu = situacao.caiu) {
    situacao = { modo, fim, caiu };
    // Aqui, e não na tela: ao ativar, as barras de rolagem precisam sair antes da medida.
    area.classList.toggle("vendo", modo !== "ativando" && modo !== "ativa");
    mudou(situacao);
  }

  /** Um de cada vez: dois `invoke` juntos podem chegar trocados. */
  function enviar(comando: string, dados: object) {
    const destino = sessao;
    envios = envios
      .then(async () => invoke(comando, { sessao: await destino, ...dados }))
      // Só falha se a sessão acabou, e o fim dela chega pelo canal.
      .catch(() => {});
  }

  /**
   * O core dá o tamanho a quem ganha o foco: com ele em outra janela, o foco espera o gesto que o toma de volta. Com a do
   * Dux em segundo plano, o campo segue sendo o `activeElement`, mas o foco não é dele.
   */
  function dizerFoco(ganhou: boolean) {
    if (situacao.modo !== "ativa" || ganhou === comFoco || (ganhou && (tomado || !document.hasFocus()))) return;
    comFoco = ganhou;
    enviar("focar", { ganhou });
  }

  /** Quanto cabe no bloco. Nada se ele está escondido. */
  function medir(): Tamanho | undefined {
    if (!area.clientWidth || !area.clientHeight) return;
    const m = ajuste.proposeDimensions();
    return m && m.cols && m.rows ? { cols: m.cols, rows: m.rows } : undefined;
  }

  /**
   * O Windows redesenha a tela inteira depois de mudar o tamanho, e a dele começa na mesma linha de antes, ou mais abaixo
   * se o texto não couber. A do xterm tem de começar na mesma: acima dela, o desenho cobriria o histórico; abaixo, repetiria
   * linhas. Num terminal do Herdr só visto, quem redesenha é o Herdr, que desce linhas do histórico como o xterm.
   */
  function redimensionar(cols: number, rows: number) {
    const { active } = term.buffer, tela = interno.buffers.normal;
    if (!term.options.windowsPty?.backend || active.type !== "normal") return term.resize(cols, rows);
    const cursor = () => active.baseY + active.cursorY;
    const ultima = () => {
      let y = active.length - 1;
      while (y > cursor() && !active.getLine(y)!.translateToString(true)) y--;
      return y;
    };
    let topo = active.baseY;
    // shortcut: a linha cortada pelo alto da tela fica inteira no histórico, e o Windows repete na tela o fim dela.
    if (cols !== term.cols) while (topo < active.length - 1 && active.getLine(topo)!.isWrapped) topo++;
    const marca = term.registerMarker(topo - cursor()), abaixo = ultima() - cursor();
    term.resize(cols, rows);
    const fim = Math.max(ultima(), cursor() + abaixo);
    const certo = Math.min(Math.max(marca.line, fim + 1 - rows), tela.lines.maxLength - rows);
    marca.dispose();
    const noFim = tela.ydisp === tela.ybase;
    tela.y = Math.min(Math.max(cursor() - certo, 0), rows - 1);
    tela.ybase = certo;
    tela.ydisp = noFim ? certo : Math.min(tela.ydisp, certo);
    while (tela.lines.length < certo + rows) tela.lines.push(tela.getBlankLine(tela.getNullCell()));
    while (tela.lines.length > certo + rows) tela.lines.pop();
    // O xterm só leva o campo de texto até o cursor, e a barra até a vista, quando ele mesmo os muda.
    interno._syncTextArea();
    interno._viewport._latestYDisp = undefined;
  }

  /** Em uso. O xterm solta a seleção quando muda o número de linhas, e o Ctrl+C de quem ia copiar interromperia o agente. */
  function mudarTamanho({ cols, rows }: Tamanho) {
    const antes = term.getSelectionPosition();
    redimensionar(cols, rows);
    if (!antes || term.hasSelection()) return;
    const { start, end } = antes;
    term.select(start.x, start.y, (end.y - start.y) * cols + end.x - start.x);
  }

  /** `retomar`: um gesto toma de volta o tamanho que outra janela mudou. Sem ele, o tamanho continua dela. */
  function ajustar(retomar = false) {
    const cabe = medir();
    if (situacao.modo !== "ativa" || !cabe) return;
    if (!retomar && !document.hasFocus()) {
      // A pessoa está em outra janela, talvez neste mesmo terminal.
      tomado = !igual(cabe, pedido) || (tomado && !igual(daLista, pedido));
      return;
    }
    if (!retomar && (tomado || igual(cabe, pedido))) return;
    clearTimeout(relogioLista);
    tomado = false;
    pedido = cabe;
    pedidoEm = Date.now();
    mudarTamanho(cabe);
    enviar("redimensionar", cabe);
    if (document.activeElement === term.textarea) dizerFoco(true);
  }

  // shortcut: quem avisa é a lista, por outra conexão, e o que chegar antes dela é desenhado no tamanho velho; seguir o
  // SIZE_CONTROL quando o hc instalado tiver `size_control`.
  /** Outra janela pode mandar no tamanho com este bloco em uso: a tela segue, e nada é enviado. */
  function seguirLista() {
    if (situacao.modo !== "ativa") return;
    const eraDela = tomado, cabe = medir();
    // Se ela devolve o tamanho e o bloco mudou no meio, ainda falta um gesto para acertar.
    tomado = !igual(daLista, pedido) || (eraDela && !!cabe && !igual(cabe, pedido));
    if (tomado && !eraDela) soltarMouse();
    if (document.activeElement === term.textarea) dizerFoco(true);
    mudarTamanho(daLista);
    seguirCursor();
  }

  /**
   * Um botão que já estava apertado seria relatado ao soltar, até fora do bloco. Trocar o modo tira a escuta do xterm, e
   * também a seleção: com uma, não troca, senão o Ctrl+C seguinte seria do agente.
   */
  function soltarMouse() {
    const mouse = interno.coreMouseService, modo = mouse?.activeProtocol;
    if (!modo || modo === "NONE" || term.hasSelection()) return;
    mouse.activeProtocol = "NONE";
    mouse.activeProtocol = modo;
  }

  /** Na vez dele: depois de tudo o que já está na fila do xterm, e antes do que vier. */
  const depois = (fazer: () => void) => term.write("", fazer);

  /** A linha do cursor à vista: fora do tamanho do bloco, o terminal pode ser maior que ele. */
  function seguirCursor() {
    const alto = area.scrollHeight / term.rows, topo = term.buffer.active.cursorY * alto;
    if (topo < area.scrollTop) area.scrollTop = topo;
    else if (topo + alto > area.scrollTop + area.clientHeight) area.scrollTop = topo + alto - area.clientHeight;
  }

  function abrir() {
    clearTimeout(relogio);
    relogio = undefined;
    const minha = ++vez;
    let primeiro = true;
    doCore = false;
    por("abrindo");
    const saida = new Channel<ArrayBuffer | Recado>();
    saida.onmessage = (mensagem) => {
      if (minha !== vez) return;
      if (!(mensagem instanceof ArrayBuffer) && mensagem.tipo === "fim") return acabou(mensagem);
      if (primeiro) {
        primeiro = false;
        trocarFluxo(false, daLista);
      }
      if (mensagem instanceof ArrayBuffer) escrever(mensagem);
      else if (mensagem.tipo === "ativa") trocarFluxo(true, pedido);
      else {
        const { cols, rows } = mensagem;
        doCore = true;
        depois(() => redimensionar(cols, rows));
      }
    };
    sessao = invoke<number>("abrir_terminal", { terminal: address, criadoMs: created_ms, ...daLista, observar: true, saida });
    sessao.then(
      () => {
        if (minha !== vez || situacao.modo !== "abrindo") return;
        falhas = 0;
        por("vendo");
      },
      (fim: Fim) => minha === vez && acabou(fim),
    );
  }

  function trocarFluxo(ativo: boolean, { cols, rows }: Tamanho) {
    fluxo++;
    depois(() => {
      term.reset();
      // Ao crescer, o xterm não puxa linhas do histórico: o Windows redesenharia por cima delas. Sem `buildNumber`, só isso muda.
      term.options.windowsPty = ativo || doMotorDoDux(address) ? { backend: "conpty" } : {};
      term.resize(cols, rows);
      fluxoAtivo = ativo;
    });
  }

  function escrever(corpo: ArrayBuffer) {
    const bytes = new Uint8Array(corpo), deste = fluxo, destino = sessao;
    term.write(bytes, () => {
      if (!fluxoAtivo || tomado) seguirCursor();
      if (deste !== fluxo) return;
      // Sem confirmar, o hc para de mandar: é o que segura um agente que escreve mais do que a tela desenha.
      destino?.then((id) => invoke("confirmar", { sessao: id, bytes: bytes.length })).catch(() => {});
    });
  }

  function acabou({ motivo, mensagem }: Fim) {
    const emUso = situacao.modo === "ativa" || situacao.modo === "ativando";
    if (situacao.modo === "abrindo") falhas++;
    vez++;
    fila = [];
    sessao = undefined;
    tomado = false;
    fluxoAtivo = false;
    // Com o mouse ainda do programa, passar por cima da próxima sessão seria um gesto.
    term.write("\x1b[?9;1000;1002;1003l");
    por("parada", { motivo, mensagem }, situacao.caiu || (emUso && PASSAM.includes(motivo)));
    tentarDeNovo();
  }

  /** Volta sozinho do que passa, sempre em observação, quando a lista diz que dá. */
  function tentarDeNovo() {
    const { modo, fim } = situacao;
    if (!pode || modo !== "parada") {
      clearTimeout(relogio);
      relogio = undefined;
    } else if (!fim) abrir();
    else if (PASSAM.includes(fim.motivo)) relogio ??= setTimeout(abrir, ESPERAS[Math.min(falhas, ESPERAS.length - 1)]);
  }

  /** Só a partir de um gesto. */
  async function ativar() {
    if (situacao.modo !== "vendo") return;
    const minha = vez;
    por("ativando", undefined, false);
    tomado = false;
    comFoco = false;
    pedido = medir() ?? { cols: term.cols, rows: term.rows };
    pedidoEm = Date.now();
    try {
      await invoke("ativar", { sessao: await sessao, ...pedido });
      if (minha !== vez) return;
      por("ativa");
      for (const bytes of fila) enviar("digitar", { bytes });
      fila = [];
      if (document.activeElement === term.textarea) dizerFoco(true);
      ajustar();
    } catch (fim) {
      if (minha === vez) acabou(fim as Fim);
    }
  }

  function gesto(texto: string, bytes = emBytes(texto)) {
    if (situacao.modo === "ativa") {
      if (tomado) ajustar(true);
      return enviar("digitar", { bytes });
    }
    if (situacao.modo !== "vendo" && situacao.modo !== "ativando") return;
    if (situacao.modo === "vendo") {
      // O resto de uma frase que a queda cortou não pode ativar, e o Enter do fim dela não pode enviá-la.
      if (situacao.caiu && texto !== ENTER) return;
      // Quem erra uma seleção e aperta Ctrl+C só queria copiar.
      if (bytes.length === 1 && INTERROMPEM.includes(bytes[0])) return;
      soAtivou = SO_ATIVAM.includes(texto);
      if (soAtivou) return void ativar();
    }
    fila.push(bytes);
    void ativar();
  }

  // As teclas e as respostas do próprio xterm saem pelo mesmo `onData`. Ele avisa logo antes quando é um gesto: o que
  // vier sem esse aviso não foi a pessoa.
  let daPessoa = false;
  interno.coreService?.onUserInput(() => { daPessoa = true; });
  term.onData((texto) => {
    const foiGesto = daPessoa;
    daPessoa = false;
    if (foiGesto) gesto(texto);
    else if (situacao.modo === "ativa" && fluxoAtivo) enviar("responder_automatico", { bytes: emBytes(texto) });
  });
  // Só os relatos do mouse no formato antigo, um byte por letra.
  term.onBinary((texto) => { if (situacao.modo === "ativa") gesto(texto, Array.from(texto, (c) => c.charCodeAt(0))); });

  // O foco vai por `focar`, nunca como texto. O mouse só é do programa depois que a pessoa ativa.
  term.parser.registerCsiHandler({ prefix: "?", final: "h" }, (params) => {
    const modos = params.flat(), ficam = modos.filter((m) => m !== MODO_FOCO && (fluxoAtivo || !MODOS_MOUSE.includes(m)));
    if (ficam.length === modos.length) return false;
    if (ficam.length) interno._inputHandler?.setModePrivate({ length: ficam.length, params: ficam });
    return true;
  });

  term.attachCustomKeyEventHandler((e) => {
    if (e.type === "keydown") {
      if (!e.repeat) soAtivou = false;
      else if (soAtivou || situacao.caiu) {
        // Sem isto, o espaço ainda chegaria pelo keypress.
        e.preventDefault();
        return false;
      }
    }
    // Fecha a janela, e quem faz isso é o Windows: o xterm escreveria no agente e cancelaria a tecla.
    if (e.key === "F4" && e.altKey) return false;
    // O xterm mandaria um Enter comum, que envia a mensagem pela metade. O Claude Code lê Esc e Enter como quebra de linha.
    if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.altKey) {
      if (e.type === "keydown") {
        e.preventDefault();
        term.input("\x1b\r");
      }
      return false;
    }
    if (e.type !== "keydown") return true;
    if (e.ctrlKey && e.key === "F6") {
      e.preventDefault();
      term.blur();
      return false;
    }
    if (situacao.modo !== "ativa" && situacao.modo !== "ativando") {
      // Só vendo, Tab passa pelo bloco como por qualquer outro: ninguém quis usar o agente.
      if (e.key === "Tab") return false;
      // Em uso, F5 é do programa. Aqui recarregaria a janela, com os outros blocos.
      if (e.key === "F5") {
        e.preventDefault();
        return false;
      }
    }
    const letra = e.ctrlKey && !e.altKey ? e.key.toLowerCase() : "";
    // Deixadas para o navegador, que dispara o copiar e o colar; o xterm trata os dois.
    if (letra === "c" && term.hasSelection()) return false;
    return !(letra === "v" || (e.shiftKey && e.key === "Insert"));
  });
  // Sem histórico, o xterm transforma a roda em setas.
  term.attachCustomWheelEventHandler(() => situacao.modo === "ativa" && !tomado);

  const aoClicar = (e: MouseEvent) => {
    if (e.ctrlKey || term.hasSelection() || (e.target as Element).closest(".scrollbar")) return;
    void ativar();
  };
  const aoApertar = (e: MouseEvent) => {
    // O primeiro da sequência pode ter sido fora do bloco.
    if (situacao.modo !== "ativa") engolir = true;
    else if (e.detail === 1) engolir = false;
    // Sem o programa pedir o mouse, o clique só seleciona texto, e o xterm não manda nada.
    if (!tomado && !(engolir && term.modes.mouseTrackingMode !== "none")) return;
    e.stopPropagation();
    e.preventDefault();
    if (!tomado) return;
    // O clique mira a tela do outro tamanho, que vai mudar embaixo dele: só volta ao tamanho do bloco.
    engolir = true;
    ajustar(true);
    term.focus();
  };
  /** Passar o mouse não é usar o bloco, e o relato dele tomaria o tamanho da outra janela. */
  const aoMover = (e: MouseEvent) => { if (tomado) e.stopPropagation(); };
  // Sem retomar o tamanho: o foco também volta sozinho, com a janela.
  const focou = (ganhou: boolean) => () => dizerFoco(ganhou);
  area.addEventListener("click", aoClicar);
  area.addEventListener("mousemove", aoMover, true);
  area.addEventListener("mousedown", aoApertar, true);
  // Em uso, copiar solta a seleção, e o próximo Ctrl+C é do agente. Só vendo, copiar duas vezes não pode interrompê-lo.
  area.addEventListener("copy", () => { if (situacao.modo === "ativa") term.clearSelection(); });
  term.textarea?.addEventListener("focus", focou(true));
  term.textarea?.addEventListener("blur", focou(false));

  const vigia = new ResizeObserver(() => {
    clearTimeout(relogioTamanho);
    relogioTamanho = setTimeout(() => ajustar(), FOLGA_TAMANHO);
  });
  vigia.observe(area);

  return {
    nomear: (nome: string) => term.textarea?.setAttribute("aria-label", nome),
    abrir,
    /** O tamanho do texto. O bloco não muda, então quem mede de novo é isto, e não o `vigia`. */
    letra(px: number) {
      term.options.fontSize = px;
      ajustar();
    },
    /** O que a lista de terminais diz. `podeAbrir`: há conexão e o terminal está vivo. */
    seguir(podeAbrir: boolean, cols: number | null, rows: number | null) {
      pode = podeAbrir;
      if (cols && rows && (cols !== daLista.cols || rows !== daLista.rows)) {
        daLista = { cols, rows };
        clearTimeout(relogioLista);
        relogioLista = setTimeout(seguirLista, Math.max(0, pedidoEm + FOLGA_LISTA - Date.now()));
      }
      if (!doCore && !fluxoAtivo && situacao.modo === "vendo") depois(() => term.resize(daLista.cols, daLista.rows));
      tentarDeNovo();
    },
    fechar() {
      vez++;
      sessao?.then((id) => invoke("fechar_terminal", { sessao: id })).catch(() => {});
      clearTimeout(relogio);
      clearTimeout(relogioTamanho);
      clearTimeout(relogioLista);
      vigia.disconnect();
      area.removeEventListener("click", aoClicar);
      area.removeEventListener("mousemove", aoMover, true);
      area.removeEventListener("mousedown", aoApertar, true);
      term.dispose();
    },
  };
}
