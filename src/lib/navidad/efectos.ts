/**
 * Nivel de efectos de la escena de Navidad (copiado de WiWO Ops: dominio/efectos.ts, recortado a lo
 * que usa Navidad): qué tanto se anima y se dibuja.
 *
 * - `full`: todo (aurora, parallax, estrellas fugaces, trineo, pingüino, zorrito y entrada diaria).
 * - `lite`: la escena, la nevada ligera, la guirnalda, la ola de luces y los huevos de pascua.
 * - `off`: nada (en wiwo.sac lo decide el botón del árbol: con el estilo apagado no se monta la escena).
 *
 * A diferencia de Ops no hay selector por persona: el nivel sale del equipo. Con
 * `prefers-reduced-motion` cada pieza se limita sola (sin nieve, sin eventos, sin entrada).
 *
 * Sin React ni DOM: lo ejecutan también las pruebas.
 */

export const NIVELES_DE_EFECTOS = ["full", "lite", "off"] as const;

export type NivelDeEfectos = (typeof NIVELES_DE_EFECTOS)[number];

/** Ancho (px) bajo el cual el equipo se trata como móvil y arranca en `lite`. */
export const UMBRAL_ANCHO_MOVIL = 768;

/** Núcleos lógicos de CPU desde los cuales el equipo arranca en `lite` (menos o igual). */
export const UMBRAL_NUCLEOS_LITE = 4;

/** Memoria (GB, `navigator.deviceMemory`) desde la cual el equipo arranca en `lite` (menos o igual). */
export const UMBRAL_MEMORIA_LITE = 4;

/** Lo que se sabe del equipo para elegir el nivel. */
export interface DatosDelEquipo {
  /** `navigator.hardwareConcurrency`; puede faltar. */
  nucleos?: number;
  /** `navigator.deviceMemory` en GB; muchos navegadores no lo exponen. */
  memoria?: number;
  /** `window.innerWidth` en px. */
  ancho: number;
  /** `navigator.connection.saveData`: la persona pidió ahorrar datos (suele ir con equipos modestos). */
  ahorroDeDatos?: boolean;
}

/**
 * Dice si un valor es un nivel de efectos válido.
 *
 * @param valor lo que sea que haya llegado
 * @returns `true` si es `full`, `lite` u `off`
 */
export function esNivelDeEfectos(valor: unknown): valor is NivelDeEfectos {
  return typeof valor === "string" && (NIVELES_DE_EFECTOS as readonly string[]).includes(valor);
}

/** Un dato de hardware sirve solo si es un número finito mayor que cero. */
function esDatoValido(valor: number | undefined): valor is number {
  return typeof valor === "number" && Number.isFinite(valor) && valor > 0;
}

/**
 * Elige el nivel de efectos del equipo: `lite` en anchos móviles, equipos lentos (pocos núcleos o
 * poca memoria) o con ahorro de datos; `full` en el resto. Un dato que falta o no es un número
 * positivo se ignora (no cuenta como equipo lento).
 *
 * @param equipo lo que se sabe del equipo
 * @returns `lite` o `full`
 */
export function nivelPorDefecto(equipo: DatosDelEquipo): NivelDeEfectos {
  const { nucleos, memoria, ancho, ahorroDeDatos } = equipo;
  if (Number.isFinite(ancho) && ancho < UMBRAL_ANCHO_MOVIL) return "lite";
  if (esDatoValido(nucleos) && nucleos <= UMBRAL_NUCLEOS_LITE) return "lite";
  if (esDatoValido(memoria) && memoria <= UMBRAL_MEMORIA_LITE) return "lite";
  if (ahorroDeDatos === true) return "lite";
  return "full";
}
