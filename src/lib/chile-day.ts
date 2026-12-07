/**
 * Días de Chile (America/Santiago) en la web: el tablero de Mensajes recibidos de Clientes y
 * Reportes cuentan por día de Chile, igual que el servidor (`santiagoDate` en server/figures.ts).
 */
const CHILE_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" });

/** Día de Chile (AAAA-MM-DD) de un instante; por defecto, hoy. */
export function chileDate(value: Date | number = new Date()): string {
  return CHILE_DATE.format(typeof value === "number" ? new Date(value) : value);
}

/** Mes de Chile (AAAA-MM) de un instante; por defecto, el mes en curso. */
export function chileMonth(value: Date | number = new Date()): string {
  return chileDate(value).slice(0, 7);
}

function dayStart(day: string): number {
  const midnightUtc = Date.parse(`${day}T00:00:00.000Z`);
  for (let hours = 0; hours <= 8; hours += 1) {
    const candidate = midnightUtc + hours * 3_600_000;
    if (chileDate(candidate) === day) return candidate;
  }
  return midnightUtc;
}

/** Límites exactos (ISO) de los días de Chile `from`..`to`, inclusive (Excel del mes en Reportes). */
export function chileDayRange(from: string, to: string): { from: string; to: string } {
  const next = new Date(Date.parse(`${to}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
  return { from: new Date(dayStart(from)).toISOString(), to: new Date(dayStart(next) - 1).toISOString() };
}
