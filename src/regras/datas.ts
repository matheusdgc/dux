/** Datas e tempos do jeito que a pessoa lê. */

export const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const dois = (n: number) => String(n).padStart(2, "0");

/** "14:05" */
export const hora = (d: Date) => `${dois(d.getHours())}:${dois(d.getMinutes())}`;
/** "21/12" */
export const diaEMes = (d: Date) => `${dois(d.getDate())}/${dois(d.getMonth() + 1)}`;

export function ha(ms: number): string {
  const min = Math.floor(ms / 60_000), h = Math.floor(min / 60);
  if (min < 1) return "agora";
  return min < 60 ? `há ${min} min` : h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
}

/** Quantas meias-noites há entre as duas. */
function diasEntre(de: Date, ate: Date): number {
  const dia = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return (dia(ate) - dia(de)) / 86_400_000;
}

/** "ontem às 18:40" */
function diaEHora(em: number, agora: number): string {
  const d = new Date(em * 1000), dias = diasEntre(d, new Date(agora * 1000));
  const dia = dias === 0 ? "hoje" : dias === 1 ? "ontem" : dias > 1 && dias <= 6 ? DIAS[d.getDay()] : diaEMes(d);
  return `${dia} às ${hora(d)}`;
}

/** "há 4 min" na última hora; antes disso, "ontem às 18:40". As duas em segundos. */
export const quando = (em: number, agora: number) => (agora - em < 3600 ? ha((agora - em) * 1000) : diaEHora(em, agora));

/** Uma hora que ainda vem: "13:06", ou "qui 24/12 às 15:00" se falta um dia ou mais. As duas em segundos. */
export function proxima(em: number, agora: number): string {
  const d = new Date(em * 1000);
  return em - agora < 86_400 ? hora(d) : `${DIAS[d.getDay()].slice(0, 3)} ${diaEMes(d)} às ${hora(d)}`;
}

/** "Desde ontem às 18:40". As duas em segundos; `ultima` é `null` na primeira visita. */
export const desdeQuando = (ultima: number | null, agora: number) =>
  ultima === null ? "Últimas 24 horas" : `Desde ${diaEHora(ultima, agora)}`;
