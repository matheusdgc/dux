"""Um `hc connect` falso para os testes da conexão.

Uso: python falso_hc.py '<roteiro JSON>' [connect | server status --json]. Chaves do roteiro (todas opcionais):
  hello:      o `result` da resposta ao hello (padrão: geração 1 com framed/attach/events)
  sair_apos:  segundos depois do hello até sair sem responder mais nada
  neto:       com sair_apos, deixa um neto vivo por tantos segundos segurando o stdout
  respostas:  {metodo: {"result": ...} ou {"error": ...}}; método ausente fica sem resposta
  antes:      quadros [canal, tipo, texto, vezes?] ou notificações {..} mandados antes de cada resposta
  fim_apos:   método depois de cuja resposta o processo sai
  mudo:       método que fica sem resposta; se for também o `fim_apos`, o processo sai sem responder
  credito:    [canal, total, texto]: quando os CREDIT do canal somam o total, manda o texto nele
  registro:   arquivo que ganha uma linha por comando e por pedido: `connect`, `terminal.keys {...}`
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
        with open(roteiro["registro"], "a", encoding="utf-8") as arquivo:
            arquivo.write(linha + "\n")


subcomando = " ".join(a for a in sys.argv[2:] if a != "--json") or "connect"
registrar(subcomando)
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


def quadro(canal, tipo, dados, vezes=1):
    saida.write((struct.pack("<IBI", canal, tipo, len(dados)) + dados) * vezes)
    saida.flush()


def ler(n):
    dados = entrada.read(n)
    if len(dados) < n:
        sys.exit(0)
    return dados


hello = json.loads(entrada.readline())
assert hello["method"] == "hello", hello
assert hello["params"] == {"generation": 1, "framed": True}, hello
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
    for item in roteiro.get("antes", []):
        if isinstance(item, dict):
            quadro(0, 0, json.dumps(item).encode())
        else:
            quadro(item[0], item[1], item[2].encode(), *item[3:])
    quadro(0, 0, json.dumps({"jsonrpc": "2.0", "id": pedido["id"], **resposta}).encode())
    if roteiro.get("fim_apos") == pedido["method"]:
        sys.exit(0)
