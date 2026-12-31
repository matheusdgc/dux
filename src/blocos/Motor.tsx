/** Onde os líderes novos abrem: no Herdr ou, em teste, no motor do próprio Dux. */
import { useId } from "react";
import { useDux } from "../estado/useDux";
import { doMotorDoDux } from "../regras/volta";

export function Motor() {
  const { motor, terminais, motorPedido, naoLigou, ligarMotor } = useDux();
  const id = useId(), mudando = motorPedido !== undefined;
  const abertos = terminais?.filter((t) => doMotorDoDux(t.address) && (t.state === "live" || t.state === "starting")).length ?? 0;
  return (
    <>
      <div className="opcoes">
        <label>
          {/* A marca é o que o núcleo diz, e não o clique, que pode ser recusado. */}
          <input type="checkbox" checked={motor?.ligado ?? false} aria-disabled={mudando || !motor} aria-describedby={`motor-ao-lado ${id}-diz ${id}-muda ${id}-erro`} onChange={(e) => { if (motor) void ligarMotor(e.target.checked); }} />
          Abrir líderes novos no motor do Dux
        </label>
      </div>
      <p id={`${id}-diz`} className="menor">Os papéis vão junto com o líder. <br />Os que já estão abertos continuam onde estão.</p>
      {abertos > 0 && <p className="menor">{abertos === 1 ? "1 agente aberto" : `${abertos} agentes abertos`} no motor do Dux.</p>}
      <p id={`${id}-muda`} role="status" className="menor">{!motor ? "Lendo…" : mudando && (motorPedido ? "Ligando o motor do Dux… Pode levar mais de um minuto." : "Desligando…")}</p>
      <p id={`${id}-erro`} role="alert">{naoLigou ?? motor?.erro}</p>
    </>
  );
}
