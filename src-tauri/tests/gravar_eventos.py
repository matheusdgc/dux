"""Grava tests/fixtures/eventos.jsonl do hc de verdade. Uso único: python tests/gravar_eventos.py

Linha 1: a resposta do events.subscribe (a foto). As outras: cada notificação do canal de eventos.
Só entram o heartbeat e os eventos do `duxteste-grava`, criado e apagado aqui; os terminais da foto
são inventados. Nada dos terminais de quem roda pode parar no arquivo.
"""

import base64
import json
import os
import pathlib
import queue
import struct
import subprocess
import threading
import time

NOME = "duxteste-grava"
ROTULOS = {"dux": NOME}
SEGUNDOS = 16  # um heartbeat a cada 15 s
SAIDA = pathlib.Path(__file__).parent / "fixtures" / "eventos.jsonl"

# O programa do terminal: conta o próprio status por OSC 7501 e fica vivo até o kill.
PERGUNTA = base64.b64encode("answer: Pode? (Sim · Não)".encode()).decode()
FALA = ";".join(
    ["import time"]
    + [
        f"time.sleep(1);print(chr(27)+']7501;{campos}'+chr(27)+chr(92),end='',flush=True)"
        for campos in ("state=working", f"state=blocked:kind=question:msg={PERGUNTA}", "state=done")
    ]
    + ["time.sleep(60)"]
)

hc = subprocess.Popen(["hc", "connect"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
respostas = queue.Queue()
outros = []  # (canal, dados) de todo canal que não é o 0


def ler():
    while len(cabeca := hc.stdout.read(9)) == 9:
        canal, tipo, tamanho = struct.unpack("<IBI", cabeca)
        dados = hc.stdout.read(tamanho)
        if tipo != 0:
            continue
        if canal == 0:
            respostas.put(json.loads(dados))
        else:
            outros.append((canal, dados))


def quadro(canal, tipo, dados):
    hc.stdin.write(struct.pack("<IBI", canal, tipo, len(dados)) + dados)
    hc.stdin.flush()


def chamar(metodo, **params):
    quadro(0, 0, json.dumps({"jsonrpc": "2.0", "id": 9, "method": metodo, "params": params}).encode())
    while True:
        r = respostas.get(timeout=20)
        if "id" not in r:
            print("notificação no canal 0:", r.get("method"))
            continue
        assert "error" not in r, r["error"]["data"]
        return r["result"]


try:
    ola = {"jsonrpc": "2.0", "id": 1, "method": "hello", "params": {"generation": 1, "framed": True}}
    hc.stdin.write(json.dumps(ola).encode() + b"\n")
    hc.stdin.flush()
    hc.stdout.readline()
    threading.Thread(target=ler, daemon=True).start()

    # O filtro por rótulo já deixa os outros terminais de fora.
    foto = chamar("events.subscribe", labels=ROTULOS)
    fim = time.time() + SEGUNDOS
    chamar(
        "terminal.run",
        argv=["cmd", "/c", "python", "-c", FALA],
        name=NOME,
        cwd="C:/",
        labels=ROTULOS,
        no_parent=True,
        no_notify=True,
    )
    time.sleep(5)
    chamar("terminal.label", terminal=NOME, labels={"etapa": "2"})
    visao = chamar("terminal.attach", terminal=NOME, cols=100, rows=30)
    time.sleep(1)
    quadro(visao["channel"], 2, b"")
    chamar("terminal.kill", terminal=NOME)
    chamar("terminal.rm", terminal=NOME)
    time.sleep(max(0, fim - time.time()))
finally:
    for acao in ("kill", "rm"):
        subprocess.run(["hc", acao, NOME], capture_output=True)
    hc.kill()

quadros = [dados for canal, dados in outros if canal == foto["channel"]]
print("canal de eventos:", foto["channel"], "| quadros:", len(quadros))
print("quadros que não terminam em \\n:", sum(not q.endswith(b"\n") for q in quadros))
print("quadros com mais de uma linha:", sum(q.count(b"\n") > 1 for q in quadros))

avisos = [json.loads(linha) for linha in b"".join(quadros).splitlines()]
registro = next(
    a["params"]["data"]
    for a in avisos
    if a["params"].get("type") == "created" and a["params"]["data"]["name"] == NOME
)
meus = [
    a for a in avisos if a["method"] == "heartbeat" or a["params"].get("terminal") == registro["address"]
]
foto["terminals"] = [
    {
        **registro,
        "address": "t1",
        "name": "cto-loja",
        "argv": ["claude"],
        "cwd": "C:/projetos/loja",
        "foreground": None,
        "labels": {"time": "loja"},
        "pid": 1234,
        "title": "loja",
    }
]
texto = "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in [foto, *meus])
for segredo in (os.environ["USERNAME"], os.environ["COMPUTERNAME"], "users"):
    assert segredo.lower() not in texto.lower(), "dado pessoal na gravação; nada foi escrito"
SAIDA.write_text(texto, encoding="utf-8", newline="\n")
print("linhas:", texto.count("\n"))
