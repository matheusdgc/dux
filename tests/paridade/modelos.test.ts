// @vitest-environment node
// @ts-expect-error o projeto não tem @types/node
import { execFileSync } from "node:child_process";
// @ts-expect-error o projeto não tem @types/node
import { existsSync, readFileSync } from "node:fs";
// @ts-expect-error o projeto não tem @types/node
import { homedir } from "node:os";
import { describe, expect, test } from "vitest";
import { filaDe, PADRAO, type Tipo } from "../../src/regras/modelos";
import { conferidos } from "../exemplos";

const SCRIPTS = `${homedir()}/.local/bin`;
const DELEGATE = `${SCRIPTS}/herdr-delegate`, USO = `${SCRIPTS}/herdr-uso`;

/** O `can_use` do `herdr-uso`, com uma pasta de dados temporária por caso. As janelas passam pela leitura dele, que zera as que já viraram. */
const PYTHON = `
import importlib.machinery, importlib.util, json, sys, tempfile
from pathlib import Path
sys.dont_write_bytecode = True
carga = importlib.machinery.SourceFileLoader('herdr_uso', sys.argv[1])
uso = importlib.util.module_from_spec(importlib.util.spec_from_loader('herdr_uso', carga))
carga.exec_module(uso)
uso.limits_of = lambda nome, cache: uso.agy_limits()
codigos = []
for caso in json.loads(sys.argv[2]):
    with tempfile.TemporaryDirectory() as core:
        uso.CORE, uso.CACHE = Path(core), Path(core, 'uso-cache.json')
        gravar = lambda nome, dados: Path(core, nome).write_text(json.dumps(dados), encoding='utf-8')
        gravar('agy-limites.json', {'janelas': caso['janelas']})
        gravar('pausas.json', {caso['nome']: caso['pausa']})
        gravar('pausa-continuar.json', caso['continuar'])
        gravar('reservas.json', caso['reservas'])
        codigos.append(uso.can_use(caso['nome'] + '-dev')[0])
print(json.dumps(codigos))
`;
const CODIGO: Partial<Record<Tipo, number>> = { livre: 0, "perto do limite": 3, "sem cota": 4, pausado: 5 };

const agora = Date.now() / 1000, HORA = 3600;
const PAUSA = { on: true, "5 horas": 95, semana: 95 }, SEM_PAUSA = { ...PAUSA, on: false };
const semana = (usado: number, volta = agora + HORA) => [{ nome: "semana", usado, volta }];
const base = { nome: "claude", janelas: semana(0), pausa: PAUSA, continuar: {}, reservas: {} };
const casos: Record<string, Partial<typeof base>> = {
  "0%": {},
  "79%": { janelas: semana(79) },
  "80%": { janelas: semana(80) },
  "95%, pausado": { janelas: semana(95) },
  "100%": { janelas: semana(100) },
  "100% numa janela que virou": { janelas: semana(100, agora - HORA) },
  "95% com a pausa desligada": { janelas: semana(95), pausa: SEM_PAUSA },
  "95% com continuar valendo": { janelas: semana(95), continuar: { claude: agora + HORA } },
  "95% com continuar vencido": { janelas: semana(95), continuar: { claude: agora - HORA } },
  "95% com a pausa desligada e continuar valendo": { janelas: semana(95), pausa: SEM_PAUSA, continuar: { claude: agora + HORA } },
  "80% com reserva própria": { janelas: semana(80), reservas: { claude: 85 } },
  "Antigravity em 90%": { nome: "antigravity", janelas: semana(90) },
  "sem janelas": { janelas: [] },
};

describe.skipIf(!existsSync(DELEGATE) || !existsSync(USO))("os scripts do Herdr deste PC", () => {
  test("a ordem de um papel sem fila", () => {
    expect(PADRAO.join(" ")).toBe(/\$\{CHAIN:-([^}]*)\}/.exec(readFileSync(DELEGATE, "utf8"))?.[1]);
  });
  test("a situação de um modelo", () => {
    const completos = Object.entries(casos).map(([caso, c]) => ({ caso, ...base, ...c }));
    const codigos: number[] = JSON.parse(execFileSync("python", ["-c", PYTHON, USO, JSON.stringify(completos)], { encoding: "utf8" }));
    const doDux = completos.map(({ caso, nome, janelas, pausa, continuar, reservas }) => {
      const template = `${nome}-dev`;
      const [{ tipo }] = filaDe([template], { uso: [{ nome, limites: { janelas }, pausa }], conferidos: conferidos([template], { continuar, reservas }), modelos: null, agora });
      return [caso, CODIGO[tipo]];
    });
    expect(doDux).toEqual(completos.map(({ caso }, i) => [caso, codigos[i]]));
    expect(new Set(codigos)).toEqual(new Set([0, 3, 4, 5]));
  }, 30_000);   // o Python demora a abrir numa máquina ocupada
});
