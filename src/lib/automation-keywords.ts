/**
 * Palabras clave de una automatización (Operación SAC → Automatizaciones), como se escriben en el
 * formulario: separadas por comas, punto y coma o una por línea (también una lista pegada con viñetas).
 * Los límites son los del servidor (`brandAutomationsSchema`); aquí se avisa antes de guardar.
 */
export const KEYWORD_MAX_LENGTH = 60;
export const KEYWORDS_MAX = 30;

export function parseKeywords(value: string): string[] {
  const seen = new Map<string, string>();
  for (const part of value.split(/[,;\n\r]+/)) {
    const keyword = part.replace(/^[\s\-–•*¿¡"“«]+/, "").replace(/[\s?!."”»]+$/, "");
    const key = keyword.toLocaleLowerCase("es");
    if (keyword && !seen.has(key)) seen.set(key, keyword);
  }
  return [...seen.values()];
}

/** Qué impide guardar estas palabras clave, en palabras simples, o null si están bien. */
export function keywordsProblem(keywords: string[]): string | null {
  const long = keywords.find((keyword) => keyword.length > KEYWORD_MAX_LENGTH);
  if (long) {
    return `En las palabras clave hay un texto muy largo («${long.slice(0, 40).trim()}…»). Van solo palabras o frases cortas, de hasta ${KEYWORD_MAX_LENGTH} letras, como «horario, abren, atienden». Las explicaciones van en «Instrucción para la IA».`;
  }
  if (keywords.length > KEYWORDS_MAX) return `Son ${keywords.length} palabras clave y el máximo es ${KEYWORDS_MAX}. Quita ${keywords.length - KEYWORDS_MAX}.`;
  return null;
}
