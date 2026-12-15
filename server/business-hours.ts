/**
 * Horario de atención por marca (pedido del usuario, diciembre 2026).
 *
 * Cada marca puede tener un horario semanal (un tramo por día, en hora de Chile, sin feriados ni
 * otras zonas horarias: el usuario eligió lo simple). Se configura en el Asistente IA de la marca
 * (`BrandAiAgent.hours`) y sirve para tres cosas:
 * - marcar «Fuera de horario» los casos abiertos que llegaron con el equipo fuera de turno;
 * - con el Asistente IA encendido y fuera de horario, enviar UNA vez por conversación y por cierre
 *   un aviso fijo de la marca («te respondemos desde las 9:00»), auditable y en modo práctica si el
 *   servidor bloquea envíos (`server/ai-agent.ts`);
 * - mostrar, junto al tiempo de respuesta real, el tiempo contado solo en horario de atención.
 *
 * El horario vive en la configuración del asistente (JSON o `brand_ai_agents.config`); este módulo
 * guarda una copia en memoria por marca para las vistas que no leen esa tabla (bandeja, cifras).
 */
import type { BrandAiAgent, BrandBusinessHours, BusinessHoursRange } from "./types.js";

const MINUTE = 60_000;
const DAY_MINUTES = 24 * 60;
/** Lunes primero, como se muestra en la pantalla. */
export const WEEKDAY_LABELS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"] as const;

export function defaultBusinessHours(): BrandBusinessHours {
  const weekday: BusinessHoursRange = { open: "09:00", close: "18:00" };
  return {
    enabled: false,
    days: [weekday, weekday, weekday, weekday, weekday, null, null].map((day) => (day ? { ...day } : null)),
    afterHoursMessage: "",
    aiAnswersAfterHours: false,
  };
}

/** «09:30» → 570; «24:00» vale como cierre a medianoche. */
export function clockMinutes(value: string): number | undefined {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour === 24 && minute === 0) return DAY_MINUTES;
  return hour <= 23 && minute <= 59 ? hour * 60 + minute : undefined;
}

/** Tramo válido de un día (minutos desde medianoche) o undefined si ese día no se atiende. */
function dayRange(hours: BrandBusinessHours, mondayIndex: number): { open: number; close: number } | undefined {
  const range = hours.days[mondayIndex];
  if (!range) return undefined;
  const open = clockMinutes(range.open);
  const close = clockMinutes(range.close);
  if (open === undefined || close === undefined || close <= open) return undefined;
  return { open, close };
}

/** El horario está encendido y tiene al menos un día con atención. */
export function hoursActive(hours: BrandBusinessHours | undefined): hours is BrandBusinessHours {
  return Boolean(hours?.enabled && hours.days.some((_, index) => dayRange(hours, index)));
}

// ── Hora de Chile ────────────────────────────────────────────────────────────────────────────
// El huso de Santiago cambia en horas completas: el desfase se guarda por hora UTC.
const OFFSET_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const offsetByHour = new Map<number, number>();

/** Milisegundos que hay que sumar a un instante UTC para tener la hora de pared de Chile. */
function santiagoOffset(time: number): number {
  const hour = Math.floor(time / 3_600_000);
  let offset = offsetByHour.get(hour);
  if (offset === undefined) {
    const at = hour * 3_600_000;
    const parts = Object.fromEntries(OFFSET_FORMAT.formatToParts(new Date(at)).map((part) => [part.type, part.value]));
    const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
    offset = local - at;
    if (offsetByHour.size > 50_000) offsetByHour.clear();
    offsetByHour.set(hour, offset);
  }
  return offset;
}

/** Hora de pared de Chile como milisegundos «UTC» (se leen con getUTC*). */
function wallTime(time: number): number {
  return time + santiagoOffset(time);
}

/** Índice del día con lunes = 0, desde una hora de pared. */
function mondayIndexOf(wall: number): number {
  return (new Date(wall).getUTCDay() + 6) % 7;
}

/** La marca atiende en este instante. Sin horario activo, siempre «abierto». */
export function isOpenAt(hours: BrandBusinessHours | undefined, at: string | number | Date): boolean {
  if (!hoursActive(hours)) return true;
  const time = typeof at === "number" ? at : at instanceof Date ? at.getTime() : Date.parse(at);
  if (!Number.isFinite(time)) return true;
  const wall = wallTime(time);
  const range = dayRange(hours, mondayIndexOf(wall));
  if (!range) return false;
  const date = new Date(wall);
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return minutes >= range.open && minutes < range.close;
}

/**
 * Minutos de horario de atención entre dos instantes (para el tiempo de respuesta «en horario»).
 * Se cuenta en hora de pared de Chile; en los dos días de cambio de hora puede variar una hora.
 * Sin horario activo devuelve los minutos reales.
 */
export function businessMinutesBetween(hours: BrandBusinessHours | undefined, from: string | number, to: string | number): number {
  const start = typeof from === "number" ? from : Date.parse(from);
  const end = typeof to === "number" ? to : Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  if (!hoursActive(hours)) return (end - start) / MINUTE;
  const wallStart = wallTime(start);
  const wallEnd = wallTime(end);
  const dayMs = DAY_MINUTES * MINUTE;
  let total = 0;
  // Como mucho un año de días: un caso más viejo no cambia la mediana de forma útil.
  for (let day = Math.floor(wallStart / dayMs), last = Math.floor(wallEnd / dayMs), guard = 0; day <= last && guard < 370; day += 1, guard += 1) {
    const range = dayRange(hours, mondayIndexOf(day * dayMs));
    if (!range) continue;
    const open = day * dayMs + range.open * MINUTE;
    const close = day * dayMs + range.close * MINUTE;
    const overlap = Math.min(close, wallEnd) - Math.max(open, wallStart);
    if (overlap > 0) total += overlap;
  }
  return total / MINUTE;
}

function clockText(value: string): string {
  return value.replace(/^0(\d)/, "$1");
}

/** El horario en palabras: «lunes a viernes de 9:00 a 18:00 y sábado de 10:00 a 14:00». */
export function hoursSummary(hours: BrandBusinessHours | undefined): string {
  if (!hoursActive(hours)) return "";
  const groups: Array<{ from: number; to: number; text: string }> = [];
  hours.days.forEach((range, index) => {
    if (!dayRange(hours, index) || !range) return;
    const text = `de ${clockText(range.open)} a ${clockText(range.close)}`;
    const last = groups.at(-1);
    if (last && last.to === index - 1 && last.text === text) last.to = index;
    else groups.push({ from: index, to: index, text });
  });
  const parts = groups.map((group) => {
    const days = group.from === group.to
      ? WEEKDAY_LABELS[group.from]
      : group.to === group.from + 1
        ? `${WEEKDAY_LABELS[group.from]} y ${WEEKDAY_LABELS[group.to]}`
        : `${WEEKDAY_LABELS[group.from]} a ${WEEKDAY_LABELS[group.to]}`;
    return `${days} ${group.text}`;
  });
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;
}

/**
 * Aviso fijo fuera de horario (no lo escribe la IA). Con el mensaje propio de la marca, ese; si no,
 * uno armado con el horario y el trato. Vacío si el horario está apagado.
 */
export function afterHoursText(agent: Pick<BrandAiAgent, "hours" | "persona">): string {
  const hours = agent.hours;
  if (!hoursActive(hours)) return "";
  if (hours.afterHoursMessage.trim()) return hours.afterHoursMessage.trim();
  const summary = hoursSummary(hours);
  return agent.persona.formality === "usted"
    ? `Gracias por escribirnos. En este momento estamos fuera de nuestro horario de atención (${summary}). Le responderemos apenas volvamos.`
    : `¡Gracias por escribirnos! En este momento estamos fuera de nuestro horario de atención (${summary}). Te responderemos apenas volvamos.`;
}

// ── Copia en memoria por marca ──────────────────────────────────────────────────────────────
const registry = new Map<string, BrandBusinessHours>();

/** Reemplaza todos los horarios (al arrancar y en cada pasada del asistente). */
export function setBrandHours(agents: Array<Pick<BrandAiAgent, "brandId" | "hours">>): void {
  registry.clear();
  for (const agent of agents) if (hoursActive(agent.hours)) registry.set(agent.brandId, agent.hours);
}

/** Actualiza el horario de una marca (al guardar su asistente). */
export function updateBrandHours(brandId: string, hours: BrandBusinessHours | undefined): void {
  if (hoursActive(hours)) registry.set(brandId, hours);
  else registry.delete(brandId);
}

/** Horario activo de la marca, si tiene. */
export function brandHours(brandId: string): BrandBusinessHours | undefined {
  return registry.get(brandId);
}

/** El mensaje llegó fuera del horario de atención de su marca. */
export function arrivedAfterHours(brandId: string, createdAt: string): boolean {
  const hours = registry.get(brandId);
  return Boolean(hours) && !isOpenAt(hours, createdAt);
}
