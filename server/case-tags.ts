/**
 * Etiquetas libres en los casos (pedido del usuario, diciembre 2026: «cambio de talla», «pedido
 * atrasado», «influencer»), para contarlas y filtrar Reportes y el Excel del mes.
 *
 * Las escribe el equipo a mano (quien puede clasificar casos, `inbox.triage`) y se sugieren las ya
 * usadas en la marca para que no aparezcan variantes. Viven en `metricoolRef.tags` del mensaje del
 * cliente y se guardan con `updateMessageDetail`: no cambian el estado, la versión ni Metricool.
 * Se normalizan para que «Cambio de Talla » y «cambio de talla» sean la misma.
 */
import type { Interaction } from "./types.js";

export const MAX_TAGS_PER_CASE = 8;
export const MAX_TAG_LENGTH = 40;

/** Minúsculas, sin `#` inicial ni espacios repetidos; vacía si no queda texto. */
export function normalizeTag(value: string): string {
  return value
    .normalize("NFC")
    .replace(/^[\s#]+/, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("es-CL")
    .slice(0, MAX_TAG_LENGTH)
    .trim();
}

/** Normaliza, quita vacías y repetidas, y respeta el orden en que se escribieron. */
export function normalizeTags(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const tag = normalizeTag(value);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
  }
  return result;
}

/** Etiquetas del mensaje, solo si es del cliente (los mensajes del equipo no se etiquetan). */
export function tagsOf(interaction: Partial<Pick<Interaction, "direction" | "metricoolRef">>): string[] {
  if (interaction.direction !== "inbound") return [];
  const values = interaction.metricoolRef?.tags?.values;
  return Array.isArray(values) ? values.filter((value): value is string => typeof value === "string" && value.length > 0) : [];
}

export function hasTag(interaction: Partial<Pick<Interaction, "direction" | "metricoolRef">>, tag: string): boolean {
  const wanted = normalizeTag(tag);
  return Boolean(wanted) && tagsOf(interaction).includes(wanted);
}

/** Cuántos mensajes llevan cada etiqueta, de más a menos usada (empate por nombre). */
export function countTags(interactions: Iterable<Partial<Pick<Interaction, "direction" | "metricoolRef">>>): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const interaction of interactions) {
    for (const tag of tagsOf(interaction)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((left, right) => right.count - left.count || left.tag.localeCompare(right.tag, "es"));
}

/** Fila de la tabla de etiquetas de Reportes: mensajes del cliente con la etiqueta y cuántos son caso SAC. */
export interface TagReportRow {
  etiqueta: string;
  mensajes: number;
  casosSac: number;
}

/** Suma las tablas de varias marcas en una sola, de más a menos mensajes. */
export function sumTagCounts(lists: Iterable<readonly TagReportRow[]>): TagReportRow[] {
  const totals = new Map<string, TagReportRow>();
  for (const list of lists) {
    for (const row of list) {
      const current = totals.get(row.etiqueta) ?? { etiqueta: row.etiqueta, mensajes: 0, casosSac: 0 };
      current.mensajes += row.mensajes;
      current.casosSac += row.casosSac;
      totals.set(row.etiqueta, current);
    }
  }
  return [...totals.values()].sort((left, right) => right.mensajes - left.mensajes || left.etiqueta.localeCompare(right.etiqueta, "es"));
}
