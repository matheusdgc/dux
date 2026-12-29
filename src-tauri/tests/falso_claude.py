"""Um `claude` falso: grava ao lado dele, em `claude.py.recebido`, os argumentos e a pasta em que abriu."""

import json
import os
import sys

with open(sys.argv[0] + ".recebido", "w", encoding="utf-8") as arquivo:
    json.dump({"args": sys.argv[1:], "pasta": os.getcwd()}, arquivo)
