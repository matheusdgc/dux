"""Um `herdr-retomar` falso. Cada teste usa uma cópia, na pasta dele, e tudo fica ao lado dela:
  retomar.py.chamadas  ganha os argumentos de cada chamada, um JSON por linha, e `fim` quando ela acaba
  retomar.py.ordem     o que fazer: `falhar` sai com 1; `esperar` só acaba quando o arquivo some
"""

import json
import os
import sys
import time


def anotar(linha):
    with open(sys.argv[0] + ".chamadas", "a", encoding="utf-8") as arquivo:
        arquivo.write(linha + "\n")


anotar(json.dumps(sys.argv[1:]))
ordem = sys.argv[0] + ".ordem"
if os.path.exists(ordem):
    with open(ordem, encoding="utf-8") as arquivo:
        if arquivo.read() == "falhar":
            sys.exit(1)
while os.path.exists(ordem):
    time.sleep(0.05)
anotar("fim")
