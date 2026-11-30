/**
 * Partitura del sonido ambiente de Navidad: campanillas en una escala pentatónica sobre un colchón
 * grave (copiada de WiWO Ops). No hay audio grabado: `components/navidad/ops/sonidoNavidad.ts` lo sintetiza con WebAudio a partir de estas cifras.
 * Aquí solo viven los números y las reglas (puras y testeables).
 */

/** Sol mayor pentatónica, de sol4 a la5 (Hz): cualquier orden suena consonante. */
export const ESCALA_DE_CAMPANILLAS: readonly number[] = [392, 440, 493.88, 587.33, 659.25, 783.99, 880];

/** Colchón grave: sol2, re3 y sol3 (Hz). */
export const ACORDE_GRAVE: readonly number[] = [98, 146.83, 196];

/** Volumen maestro (0 a 1) del ambiente: de fondo, nunca protagonista. */
export const VOLUMEN_MAESTRO = 0.06;

/** Fundido de entrada y salida (s) del ambiente. */
export const FUNDIDO_S = 2;

/** Espera (s) mínima y máxima entre campanillas. */
export const ESPERA_MINIMA_S = 2.4;
export const ESPERA_MAXIMA_S = 6;

/** Cuanto dura (s) la cola de una campanilla. */
export const COLA_DE_CAMPANILLA_S = 3.2;

/** Razón inarmónica del segundo parcial de una campanilla. */
export const PARCIAL_DE_CAMPANILLA = 2.76;

/**
 * Elige la nota siguiente caminando por la escala: sube o baja uno o dos grados sin repetir, y rebota
 * en los extremos, para que suene como una melodía lenta y no como un sorteo.
 *
 * @param anterior índice de la nota anterior, o `null` al empezar
 * @param azar fuente de números en [0, 1)
 * @returns índice de la nota siguiente dentro de `ESCALA_DE_CAMPANILLAS`
 */
export function siguienteNota(anterior: number | null, azar: () => number): number {
  const ultimo = ESCALA_DE_CAMPANILLAS.length - 1;
  if (anterior === null || anterior < 0 || anterior > ultimo) return Math.floor(azar() * (ultimo + 1));
  const paso = (azar() < 0.5 ? -1 : 1) * (azar() < 0.65 ? 1 : 2);
  const destino = anterior + paso;
  if (destino < 0 || destino > ultimo) return Math.min(ultimo, Math.max(0, anterior - paso));
  return destino;
}

/**
 * Espera hasta la siguiente campanilla.
 *
 * @param azar fuente de números en [0, 1)
 * @returns segundos entre `ESPERA_MINIMA_S` y `ESPERA_MAXIMA_S`
 */
export function esperaEntreNotas(azar: () => number): number {
  return ESPERA_MINIMA_S + azar() * (ESPERA_MAXIMA_S - ESPERA_MINIMA_S);
}
