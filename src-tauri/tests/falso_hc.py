"""Um `hc connect` falso para os testes da conexão.

Uso: python falso_hc.py '<roteiro JSON>' [connect | server status --json | run ...]. Chaves do roteiro (todas opcionais):
  hello:      o `result` da resposta ao hello (padrão: geração 1 com framed/attach/events)
  sair_apos:  segundos depois do hello até sair sem responder mais nada
  neto:       com sair_apos, deixa um neto vivo por tantos segundos segurando o stdout
  respostas:  {metodo: {"result": ...} ou {"error": ...}}; método ausente fica sem resposta
  antes:      quadros [canal, tipo, texto, vezes?] ou notificações {..} mandados antes de cada resposta
  fim_apos:   método depois de cuja resposta o processo sai
  mudo:       método que fica sem resposta; se for também o `fim_apos`, o processo sai sem responder
  credito:    [canal, total, texto]: quando os CREDIT do canal somam o total, manda o texto nele
  segura:     arquivo que, enquanto existe, segura a resposta ao hello
  registro:   pasta que ganha um arquivo por processo, com uma linha por comando e por pedido, e quando ela foi escrita:
              `<ns> connect`, `<ns> terminal.keys {...}`. Quem lê é o `comum/registro.rs`
  parado:     arquivo que, se existe, quer dizer core parado: o status sai com 5, um connect aberto cai, e um
              novo o apaga (liga o core, como o de verdade). Com texto nele, o core não liga: o connect sai com 5
  nucleo:     o que o status responde (padrão: um core ligado há uma hora)
  telas:      {"": tela inicial, tecla: a tela depois dela}: responde terminal.read e terminal.keys;
              tecla ausente não muda a tela
  registros:  igual a `telas`, com o registro do terminal: responde terminal.get
  terminais:  {endereço: registro}: responde terminal.get pelo endereço; quem não está aqui dá not_found
  envios:     um por terminal.send, na ordem, e o último vale para os seguintes: {"result"|"error": ...}.
              Com `depois`, este é o registro do terminal em `terminais` dali em diante
  atraso:     segundos até a tela e o registro mudarem depois da tecla
  attaches:   um por terminal.attach, na ordem: {"resposta": {"result"|"error": ...}, "depois": quadros
              como os de `antes`}, e então `depois mandado` no registro. Sem eco: só o CLOSE volta, vazio
  surdo:      com `attaches`, nem o CLOSE volta
  inundar:    [canal, total]: depois do attach desse canal, manda tantos bytes, só até onde o crédito vai,
              e no fim o texto "fim"
  cair_com:   sai quando este texto chega num canal que não é o 0
  parar_em:   para de ler a entrada diante de um quadro com mais bytes que isto, e registra `parou`
  run:        como o `run` responde: {"erro": {"kind", "message"}} recusa; com {"sh": caminho}, o programa pedido
              roda de verdade antes da resposta; {"espera": s} demora. Com `mudo: "run"`, ele não responde. O
              terminal aberto chega como evento a quem assinou, e na foto de quem assina depois
  endereco:   o começo do endereço dos terminais que o `run` abre (padrão: `novo-`)
  comandos:   {subcomando: resposta}, para os que não têm outra regra aqui, como `ls`; `null` sai com erro
  vigia:      porta local em que o connect fica ligado enquanto o processo vive
Quadros fora do canal 0 vão para o registro (`quadro 9 3 50001800`) e voltam como vieram (eco).
"""

import json
import os
import socket
import struct
import subprocess
import sys
import threading
import time

roteiro = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
entrada = sys.stdin.buffer
saida = sys.stdout.buffer


def registrar(linha):
    if "registro" in roteiro:
        os.makedirs(roteiro["registro"], exist_ok=True)
        # Este relógio é o mesmo em todos os processos.
        with open(os.path.join(roteiro["registro"], str(os.getpid())), "a", encoding="utf-8") as arquivo:
            arquivo.write(f"{time.perf_counter_ns()} {linha}\n")


if sys.argv[2:3] == ["run"]:
    pedido = sys.argv[3:]
    registrar("run " + json.dumps(pedido))
    como = roteiro.get("run") or {}
    if roteiro.get("mudo") == "run":
        time.sleep(120)
    time.sleep(como.get("espera", 0))
    if "erro" in como:
        print(json.dumps({"error": como["erro"]}), file=sys.stderr)
        sys.exit(1)
    assert pedido[:3] == ["--bg", "--json", "--no-parent"], pedido
    resto, opcoes = pedido[3:], {"--label": []}
    while resto[0].startswith("--"):
        if resto[0] == "--keep":
            resto = resto[1:]
            continue
        opcao, valor, *resto = resto
        opcoes[opcao] = opcoes[opcao] + [valor] if opcao == "--label" else valor
    if "sh" in como:
        subprocess.run([como["sh"], *resto[1:]], cwd=opcoes["--cwd"], check=True)
    abertos = roteiro["registro"] + ".abertos"
    n = len(open(abertos, encoding="utf-8").readlines()) if os.path.exists(abertos) else 0
    aberto = {"address": f"{roteiro.get('endereco', 'novo-')}{n}", "name": opcoes["--name"], "state": "live", "cwd": opcoes["--cwd"],
              "labels": dict(r.split("=", 1) for r in opcoes["--label"]), "created_ms": 1000 + n}
    with open(abertos, "a", encoding="utf-8") as arquivo:
        arquivo.write(json.dumps(aberto) + "\n")
    # O de verdade não diz a hora em que o terminal nasceu: ela só vem na lista.
    print(json.dumps({c: aberto[c] for c in ("address", "name", "state", "cwd")}))
    sys.exit(0)
subcomando = " ".join(a for a in sys.argv[2:] if a != "--json") or "connect"
registrar(subcomando)
if subcomando.split()[0] in roteiro.get("comandos", {}):
    resposta = roteiro["comandos"][subcomando.split()[0]]
    if resposta is None:
        sys.exit(1)
    print(json.dumps(resposta))
    sys.exit(0)
parado = "parado" in roteiro and os.path.exists(roteiro["parado"])
if subcomando == "server status":
    if parado:
        erro = {"kind": "unavailable", "message": "core parado"}
        print(json.dumps({"error": erro}), file=sys.stderr)
        sys.exit(5)
    print(json.dumps(roteiro.get("nucleo", {"pid": 1, "uptime_ms": 3600000})))
    sys.exit(0)
if parado:
    if os.path.getsize(roteiro["parado"]):
        sys.exit(5)
    os.remove(roteiro["parado"])


def cair_com_o_core():
    while not os.path.exists(roteiro["parado"]):
        time.sleep(0.05)
    os._exit(0)


if "parado" in roteiro:
    threading.Thread(target=cair_com_o_core, daemon=True).start()
if "vigia" in roteiro:
    vigia = socket.create_connection(("127.0.0.1", roteiro["vigia"]))


escrevendo = threading.Lock()


def quadro(canal, tipo, dados, vezes=1):
    with escrevendo:
        saida.write((struct.pack("<IBI", canal, tipo, len(dados)) + dados) * vezes)
        saida.flush()


def ler_abertos():
    if not os.path.exists(roteiro["registro"] + ".abertos"):
        return []
    with open(roteiro["registro"] + ".abertos", encoding="utf-8") as arquivo:
        return [json.loads(linha) for linha in arquivo if linha.endswith("\n")]


def contar_abertos(canal):
    """Conta a quem assinou cada terminal que um `run` abriu."""
    lidos = 0
    while True:
        abertos = ler_abertos()
        for n, aberto in enumerate(abertos[lidos:], lidos):
            params = {"seq": 1000 + n, "type": "created", "terminal": aberto["address"], "data": aberto}
            aviso = {"jsonrpc": "2.0", "method": "event", "params": params}
            quadro(canal, 0, json.dumps(aviso).encode() + b"\n")
        lidos = len(abertos)
        time.sleep(0.05)


def ler(n):
    dados = entrada.read(n)
    if len(dados) < n:
        sys.exit(0)
    return dados


hello = json.loads(entrada.readline())
assert hello["method"] == "hello", hello
assert hello["params"] == {"generation": 1, "framed": True}, hello
while os.path.exists(roteiro.get("segura", "")):
    time.sleep(0.05)
resultado = roteiro.get(
    "hello",
    {"generation": 1, "framed": True, "features": ["framed", "attach", "events"]},
)
saida.write(json.dumps({"jsonrpc": "2.0", "id": hello["id"], "result": resultado}).encode() + b"\n")
saida.flush()

if "sair_apos" in roteiro:
    if "neto" in roteiro:
        espera = f"import time; time.sleep({roteiro['neto']})"
        subprocess.Popen([sys.executable, "-c", espera], stdout=sys.stdout)
    time.sleep(roteiro["sair_apos"])
    sys.exit(0)

# O que muda com as teclas: para cada um, a lista de (desde quando, valor).
vivos = {nome: [(0, roteiro[nome][""])] for nome in ("telas", "registros") if nome in roteiro}


def responder_terminal(pedido):
    """A resposta de terminal.read, terminal.get ou terminal.keys, por `telas` e `registros`."""
    agora = time.monotonic()
    atual = {nome: [v for desde, v in lista if desde <= agora][-1] for nome, lista in vivos.items()}
    if pedido["method"] == "terminal.read" and "telas" in atual:
        return {"result": {"text": atual["telas"], "complete": True, "how": "screen"}}
    if pedido["method"] == "terminal.get" and "registros" in atual:
        return {"result": atual["registros"]}
    if pedido["method"] != "terminal.keys" or not vivos:
        return None
    for tecla in pedido["params"]["keys"]:
        for nome, lista in vivos.items():
            if tecla in roteiro[nome]:
                lista.append((agora + roteiro.get("atraso", 0), roteiro[nome][tecla]))
    return {"result": {"turn": 0, "status": None}}


terminais = roteiro.get("terminais")
envios = list(roteiro.get("envios", []))


def responder_envio(pedido):
    """A resposta de terminal.get, por `terminais`, ou de terminal.send, por `envios`."""
    endereco = pedido["params"].get("terminal")
    if pedido["method"] == "terminal.get" and terminais is not None:
        if endereco in terminais:
            return {"result": terminais[endereco]}
        return {"error": {"code": -32000, "message": "não existe", "data": {"kind": "not_found"}}}
    if pedido["method"] != "terminal.send" or not envios:
        return None
    envio = dict(envios.pop(0) if len(envios) > 1 else envios[0])
    terminais[endereco] = envio.pop("depois", terminais[endereco])
    return envio


creditado = 0
attaches = list(roteiro.get("attaches", []))
faltam, credito = 0, 256 * 1024


def inundar():
    """O que ainda cabe no crédito."""
    global faltam, credito
    canal = roteiro["inundar"][0]
    while faltam and credito:
        n = min(faltam, credito, 32 * 1024)
        quadro(canal, 0, b"x" * n)
        faltam -= n
        credito -= n
        if not faltam:
            quadro(canal, 0, b"fim")


while True:
    canal, tipo, tamanho = struct.unpack("<IBI", ler(9))
    if tamanho > roteiro.get("parar_em", tamanho):
        registrar("parou")
        time.sleep(30)
        sys.exit(0)
    dados = ler(tamanho)
    if canal != 0:
        registrar(f"quadro {canal} {tipo} {dados.hex()}")
        if "cair_com" in roteiro and roteiro["cair_com"].encode() in dados:
            sys.exit(0)
    if tipo == 1 and roteiro.get("inundar", [None])[0] == canal:
        credito += struct.unpack("<I", dados)[0]
        inundar()
        continue
    if tipo == 1 and roteiro.get("credito", [None])[0] == canal:
        creditado += struct.unpack("<I", dados)[0]
        if creditado == roteiro["credito"][1]:
            quadro(canal, 0, roteiro["credito"][2].encode())
        continue
    if canal != 0:
        if "attaches" not in roteiro:
            quadro(canal, tipo, dados)
        elif tipo == 2 and "surdo" not in roteiro:
            quadro(canal, 2, b"")
        continue
    pedido = json.loads(dados)
    registrar(pedido["method"] + " " + json.dumps(pedido["params"], sort_keys=True))
    resposta = roteiro.get("respostas", {}).get(pedido["method"])
    if pedido["method"] == "terminal.attach" and attaches:
        attach = attaches.pop(0)
        quadro(0, 0, json.dumps({"jsonrpc": "2.0", "id": pedido["id"], **attach["resposta"]}).encode())
        for canal, tipo, texto, *vezes in attach.get("depois", []):
            quadro(canal, tipo, texto.encode(), *vezes)
        registrar("depois mandado")
        if "inundar" in roteiro and roteiro["inundar"][0] == attach["resposta"].get("result", {}).get("channel"):
            faltam = roteiro["inundar"][1]
            inundar()
        continue
    if resposta is None:
        resposta = responder_envio(pedido) or responder_terminal(pedido)
    if pedido["method"] == roteiro.get("mudo"):
        if roteiro.get("fim_apos") == pedido["method"]:
            sys.exit(0)
        continue
    if resposta is None:
        continue
    if pedido["method"] == "events.subscribe" and roteiro.get("run") is not None:
        foto = resposta["result"]
        resposta = {"result": {**foto, "terminals": foto["terminals"] + ler_abertos()}}
    for item in roteiro.get("antes", []):
        if isinstance(item, dict):
            quadro(0, 0, json.dumps(item).encode())
        else:
            quadro(item[0], item[1], item[2].encode(), *item[3:])
    quadro(0, 0, json.dumps({"jsonrpc": "2.0", "id": pedido["id"], **resposta}).encode())
    if pedido["method"] == "events.subscribe" and roteiro.get("run") is not None:
        threading.Thread(target=contar_abertos, args=[resposta["result"]["channel"]], daemon=True).start()
    if roteiro.get("fim_apos") == pedido["method"]:
        sys.exit(0)
