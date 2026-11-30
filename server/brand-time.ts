/**
 * Fecha y hora de ahora en la zona de la marca (por defecto Chile), en palabras, para los textos
 * que escribe la IA. Sin esto el modelo suponía el día («hoy domingo» un lunes: reporte del
 * usuario, noviembre 2026).
 */
import type { Brand } from "./types.js";

const FORMAT: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };

export function currentDateText(brand: Pick<Brand, "sacPolicy">, now = new Date()): string {
  const timeZone = brand.sacPolicy?.timeZone || "America/Santiago";
  try {
    return `${new Intl.DateTimeFormat("es-CL", { ...FORMAT, timeZone }).format(now)} (${timeZone})`;
  } catch {
    return `${new Intl.DateTimeFormat("es-CL", { ...FORMAT, timeZone: "America/Santiago" }).format(now)} (America/Santiago)`;
  }
}
