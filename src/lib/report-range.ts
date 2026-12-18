/**
 * Rango «desde–hasta» de Reportes (días de Chile, inclusive). El servidor valida lo mismo en
 * `sacMonthlyReportQuerySchema`; aquí se revisa antes de pedir el reporte para mostrar el
 * motivo junto a las fechas en vez de un error del servidor.
 */
import { chileDate } from "./chile-day";

/** Tope del rango, como el tablero de Clientes: un año (366 días contando ambos extremos). */
export const MAX_REPORT_RANGE_DAYS = 366;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isRealDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Días del rango contando ambos extremos. */
export function rangeDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Motivo por el que el rango no sirve, o `null` si se puede pedir. */
export function reportRangeError(from: string, to: string): string | null {
  if (!from || !to) return "Elige la fecha inicial y la final.";
  if (!isRealDay(from) || !isRealDay(to)) return "Usa fechas válidas.";
  if (from > to) return "La fecha inicial no puede ser posterior a la final.";
  if (rangeDays(from, to) > MAX_REPORT_RANGE_DAYS) return "El período no puede superar un año.";
  return null;
}

/** Rango con el que se abre «Elegir fechas»: del 1 del mes en curso de Chile a hoy. */
export function defaultReportRange(now: Date | number = new Date()): { from: string; to: string } {
  const today = chileDate(now);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}
