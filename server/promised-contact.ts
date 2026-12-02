/**
 * Plazo prometido por el Asistente IA (pedido del usuario, diciembre 2026): cuando la IA le dice
 * al cliente «te contactaremos en 30 minutos», «en 2 horas», «en 1 día hábil» o «mañana», wiwo.sac
 * guarda ese plazo en el caso y, si vence sin que el equipo responda, avisa al responsable y a los
 * supervisores (campana, Bandeja y correo; ver promised-contact-alerts.ts).
 *
 * Solo plazos concretos: «a la brevedad» o «pronto» no crean temporizador. Los días hábiles
 * saltan sábados y domingos (en la hora de la marca no hace falta precisión: son días completos).
 */

const NUMBER_WORDS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50,
  sesenta: 60, noventa: 90, veinticuatro: 24, "cuarenta y ocho": 48, "setenta y dos": 72,
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Un plazo más largo que esto no es un temporizador útil (probablemente otra cosa). */
const MAX_DELAY_MS = 14 * DAY;

export interface PromisedContact {
  /** Cuándo vence (ISO). */
  dueAt: string;
  /** El plazo en palabras, p. ej. «30 minutos», «2 días hábiles», «mañana». */
  label: string;
}

function normalize(text: string): string {
  return text.toLocaleLowerCase("es-CL").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ");
}

function addBusinessDays(from: number, days: number): number {
  let at = from;
  let left = days;
  while (left > 0) {
    at += DAY;
    const weekday = new Date(at).getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return at;
}

const NUMBER = `(\\d{1,3}|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const UNIT = "(minutos?|mins?|horas?|hrs?|h|dias?)";
// «en 30 minutos», «dentro de 2 horas», «en las próximas 24 horas», «en un plazo de 2 días hábiles»,
// «antes de 48 horas», «en un máximo de 3 días».
const DELAY = new RegExp(
  `(?:\\ben|\\bdentro de|\\bantes de|\\bdurante)\\s+(?:(?:un )?(?:plazo|maximo) (?:de |maximo de )?)?(?:(?:las|los) )?(?:proxim[oa]s )?${NUMBER}\\s+${UNIT}(\\s+habil(?:es)?)?\\b`,
);

/** El plazo concreto que promete el texto, o undefined si no promete uno. */
export function parsePromisedContact(text: string, now: number = Date.now()): PromisedContact | undefined {
  if (!text) return undefined;
  const value = normalize(text);
  const match = DELAY.exec(value);
  if (match) {
    const raw = match[1]!;
    const amount = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
    if (!amount || amount <= 0) return undefined;
    const unit = match[2]!;
    const business = Boolean(match[3]);
    let dueAt: number;
    let label: string;
    if (unit.startsWith("min")) {
      dueAt = now + amount * MINUTE;
      label = `${amount} ${amount === 1 ? "minuto" : "minutos"}`;
    } else if (unit.startsWith("h")) {
      dueAt = now + amount * HOUR;
      label = `${amount} ${amount === 1 ? "hora" : "horas"}`;
    } else {
      dueAt = business ? addBusinessDays(now, amount) : now + amount * DAY;
      label = `${amount} ${amount === 1 ? "día" : "días"}${business ? (amount === 1 ? " hábil" : " hábiles") : ""}`;
    }
    if (dueAt - now > MAX_DELAY_MS) return undefined;
    return { dueAt: new Date(dueAt).toISOString(), label };
  }
  // «mañana» como plazo de contacto (no «mañana abrimos a las 10»): junto a contactar/responder.
  if (/\b(?:te|lo|la|los|las|le|les) (?:contact|respond|escrib|llam|comunic)[a-z]* (?:a primera hora de )?manana\b/.test(value)
    || /\bmanana (?:te|lo|la|le) (?:contact|respond|escrib|llam|comunic)/.test(value)) {
    return { dueAt: new Date(now + DAY).toISOString(), label: "mañana" };
  }
  return undefined;
}

/** Estados en que el caso sigue esperando a una persona (el plazo puede vencer). */
export const PROMISE_OPEN_STATUSES: ReadonlySet<string> = new Set(["new", "pending", "drafted", "escalated"]);
