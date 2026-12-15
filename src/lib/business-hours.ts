/**
 * Horario de atención por marca en la web (pedido del usuario, diciembre 2026): el resumen en
 * palabras y el aviso por defecto, iguales a los del servidor (`server/business-hours.ts`), para la
 * pantalla del Asistente IA.
 */
import type { BusinessHoursConfig } from "./api";

export const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"] as const;

export function defaultBusinessHours(): BusinessHoursConfig {
  return {
    enabled: false,
    days: [0, 1, 2, 3, 4, 5, 6].map((index) => (index < 5 ? { open: "09:00", close: "18:00" } : null)),
    afterHoursMessage: "",
    aiAnswersAfterHours: false,
  };
}

function clock(value: string): number | undefined {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour === 24 && minute === 0) return 1440;
  return hour <= 23 && minute <= 59 ? hour * 60 + minute : undefined;
}

/** El tramo del día es válido (cierre después de la apertura). */
export function validRange(range: { open: string; close: string } | null): boolean {
  if (!range) return true;
  const open = clock(range.open);
  const close = clock(range.close);
  return open !== undefined && close !== undefined && close > open;
}

const text = (value: string) => value.replace(/^0(\d)/, "$1");

/** «lunes a viernes de 9:00 a 18:00 y sábado de 10:00 a 14:00». */
export function hoursSummary(hours: BusinessHoursConfig | undefined): string {
  if (!hours?.enabled) return "";
  const names = WEEKDAYS.map((day) => day.toLocaleLowerCase("es-CL"));
  const groups: Array<{ from: number; to: number; text: string }> = [];
  hours.days.forEach((range, index) => {
    if (!range || !validRange(range)) return;
    const span = `de ${text(range.open)} a ${text(range.close)}`;
    const last = groups.at(-1);
    if (last && last.to === index - 1 && last.text === span) last.to = index;
    else groups.push({ from: index, to: index, text: span });
  });
  const parts = groups.map((group) => {
    const days = group.from === group.to
      ? names[group.from]
      : group.to === group.from + 1 ? `${names[group.from]} y ${names[group.to]}` : `${names[group.from]} a ${names[group.to]}`;
    return `${days} ${group.text}`;
  });
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;
}

/** Aviso que se envía si la marca no escribe el suyo (el mismo texto que arma el servidor). */
export function defaultAfterHoursText(hours: BusinessHoursConfig | undefined, formality: "tu" | "usted"): string {
  const summary = hoursSummary(hours);
  if (!summary) return "";
  return formality === "usted"
    ? `Gracias por escribirnos. En este momento estamos fuera de nuestro horario de atención (${summary}). Le responderemos apenas volvamos.`
    : `¡Gracias por escribirnos! En este momento estamos fuera de nuestro horario de atención (${summary}). Te responderemos apenas volvamos.`;
}
