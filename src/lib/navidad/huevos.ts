/**
 * Huevos de pascua de la escena de Navidad (copiados de WiWO Ops: dominio/navidad/huevos.ts y la
 * parte pura de componentes/modos/primavera/huevos-primavera.ts): las piezas clicables, el contador
 * de clics al logo, el vigía de inactividad que suelta al zorrito, la regla que decide qué clic se le
 * entrega a la escena y dónde se recuerda el sonido ambiente.
 *
 * Sin React ni DOM: lo ejecutan también las pruebas. `HuevosNavidad.tsx` solo traduce los eventos
 * del navegador a estas funciones.
 */

/** Piezas de la escena con `data-huevo`: el árbol de Navidad, el muñeco de nieve y la casa del pueblo. */
export type HuevoDeNavidad = "arbol" | "muneco" | "casa";

export const HUEVOS_DE_NAVIDAD: readonly HuevoDeNavidad[] = ["arbol", "muneco", "casa"];

/** Clave de `localStorage` donde se recuerda si la persona dejó encendidas las campanillas (prefijo interno de wiwo.sac). */
export const CLAVE_AMBIENTE_NAVIDAD = "wiwo-nodes-navidad-ambiente";

/** Evento de `window` con el que la inactividad pide que cruce el zorrito (`VidaNavidad` lo escucha). */
export const EVENTO_ZORRITO_NAVIDAD = "wiwo:zorrito-navidad";

/** Clics seguidos sobre el logo que disparan la ventisca. */
export const CLICS_AL_LOGO = 5;

/** Tiempo (ms) en que tienen que darse esos clics. */
export const VENTANA_DE_CLICS_MS = 3000;

/** Tiempo (ms) con la pestaña visible y sin interacción tras el cual cruza el zorrito. */
export const INACTIVIDAD_MS = 2 * 60 * 1000;

/** Cada cuánto (ms) se mira si la persona lleva quieta el tiempo suficiente. */
export const REVISION_DE_INACTIVIDAD_MS = 5000;

/**
 * Indica si un valor es el nombre de un huevo de Navidad.
 *
 * @param valor texto leído de `data-huevo`
 * @returns `true` si es `arbol`, `muneco` o `casa`
 */
export function esHuevoDeNavidad(valor: string | null | undefined): valor is HuevoDeNavidad {
  return valor !== null && valor !== undefined && (HUEVOS_DE_NAVIDAD as readonly string[]).includes(valor);
}

/** Contador de clics dentro de una ventana de tiempo. Los clics fuera de la ventana se olvidan. */
export interface ContadorDeClics {
  /** Anota un clic; `true` cuando este clic completa la cantidad pedida (y el contador se reinicia). */
  registrar: (ahora: number) => boolean;
  /** Olvida los clics anotados. */
  reiniciar: () => void;
}

/**
 * Crea un contador de clics.
 *
 * @param clics cuántos clics hacen falta (por omisión `CLICS_AL_LOGO`)
 * @param ventanaMs en cuánto tiempo tienen que darse (por omisión `VENTANA_DE_CLICS_MS`)
 * @returns el contador, con su propio estado
 * @throws RangeError si `clics` no es un entero positivo o `ventanaMs` no es positivo
 */
export function crearContadorDeClics(clics = CLICS_AL_LOGO, ventanaMs = VENTANA_DE_CLICS_MS): ContadorDeClics {
  if (!Number.isInteger(clics) || clics < 1) throw new RangeError("clics debe ser un entero positivo");
  if (!(ventanaMs > 0)) throw new RangeError("ventanaMs debe ser positivo");
  let marcas: number[] = [];
  return {
    registrar(ahora) {
      marcas = [...marcas.filter((t) => ahora - t < ventanaMs), ahora];
      if (marcas.length < clics) return false;
      marcas = [];
      return true;
    },
    reiniciar() {
      marcas = [];
    },
  };
}

/** Vigía de inactividad: avisa una sola vez por tramo de quietud. */
export interface VigiaDeInactividad {
  /** La persona hizo algo (mover, tocar, teclear, desplazarse): reinicia la cuenta y rearma el aviso. */
  actividad: (ahora: number) => void;
  /** `true` solo la primera vez que se cumple el tiempo de quietud de este tramo; oculta no cuenta. */
  revisar: (ahora: number, visible: boolean) => boolean;
}

/**
 * Crea un vigía de inactividad. La cuenta solo corre con la pestaña visible: al ocultarse se
 * reinicia, así que volver a la pestaña empieza de cero en vez de soltar al zorrito de inmediato.
 *
 * @param inicio instante en que empieza a contar, en ms
 * @param umbralMs quietud necesaria (por omisión `INACTIVIDAD_MS`)
 * @returns el vigía, con su propio estado
 * @throws RangeError si `umbralMs` no es positivo
 */
export function crearVigiaDeInactividad(inicio: number, umbralMs = INACTIVIDAD_MS): VigiaDeInactividad {
  if (!(umbralMs > 0)) throw new RangeError("umbralMs debe ser positivo");
  let desde = inicio;
  let avisado = false;
  return {
    actividad(ahora) {
      desde = ahora;
      avisado = false;
    },
    revisar(ahora, visible) {
      if (!visible) {
        desde = ahora;
        return false;
      }
      if (avisado || ahora - desde < umbralMs) return false;
      avisado = true;
      return true;
    },
  };
}

/** Un elemento de la pila de `document.elementsFromPoint`, ya reducido a lo que importa decidir. */
export interface ElementoDeLaPila {
  /** Valor de `data-huevo` si lo tiene (propio o de un ancestro). */
  huevo: string | null;
  /** Si tapa lo que hay debajo: fondo casi opaco, que no deja ver la escena. */
  opaco: boolean;
}

/**
 * Busca, de arriba hacia abajo, el huevo de la escena que hay bajo un clic. Se detiene en el primer
 * elemento opaco: si una tarjeta tapa la escena, el clic es de la tarjeta. Lo translúcido deja pasar.
 *
 * @param pila elementos bajo el punto, del más alto al más bajo
 * @param nombres nombres de huevo que la escena entiende
 * @returns el nombre del huevo, o `null` si no hay ninguno visible
 */
export function huevoBajoElClic(
  pila: readonly ElementoDeLaPila[],
  nombres: readonly string[] = HUEVOS_DE_NAVIDAD,
): HuevoDeNavidad | null {
  for (const elemento of pila) {
    if (elemento.huevo !== null && nombres.includes(elemento.huevo)) return esHuevoDeNavidad(elemento.huevo) ? elemento.huevo : null;
    if (elemento.opaco) return null;
  }
  return null;
}

/**
 * Dice si el color de fondo calculado de un elemento tapa lo que hay debajo.
 *
 * @param fondo valor de `getComputedStyle(el).backgroundColor` (`rgb()`/`rgba()`, `color(...)` o `transparent`)
 * @param umbral opacidad desde la cual se considera que tapa (por omisión 0.9)
 * @returns `true` si el fondo es casi opaco; los formatos que no se reconocen cuentan como transparentes
 */
export function fondoEsOpaco(fondo: string, umbral = 0.9): boolean {
  const texto = fondo.trim().toLowerCase();
  if (texto === "" || texto === "transparent") return false;
  const alfa = /\/\s*([\d.]+)(%?)\s*\)\s*$/.exec(texto) ?? /^rgba?\(\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+\s*,\s*([\d.]+)(%?)\s*\)$/.exec(texto);
  if (alfa === null) return /^(rgb|color|oklch|oklab|lab|lch|hsl)/.test(texto);
  const valor = Number(alfa[1]) / (alfa[2] === "%" ? 100 : 1);
  return valor >= umbral;
}

/**
 * Lee si las campanillas quedaron encendidas en este navegador.
 *
 * @returns `true` solo si la persona las encendió; sin valor o sin almacenamiento, `false`
 */
export function leerAmbienteGuardado(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(CLAVE_AMBIENTE_NAVIDAD) === "activo";
  } catch {
    return false;
  }
}

/**
 * Recuerda si las campanillas quedan encendidas o apagadas.
 *
 * @param activo `true` para recordarlas encendidas, `false` para olvidarlas
 */
export function guardarAmbiente(activo: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (activo) window.localStorage.setItem(CLAVE_AMBIENTE_NAVIDAD, "activo");
    else window.localStorage.removeItem(CLAVE_AMBIENTE_NAVIDAD);
  } catch {
    // Rige en esta pestaña aunque no se pueda recordar.
  }
}
