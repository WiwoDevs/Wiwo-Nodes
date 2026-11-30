/**
 * GSAP para la escena de Navidad (copiado de WiWO Ops: componentes/modos/primavera/cargarGsap.ts,
 * topeDeEventos.ts y el tipo `Corrida` de animacionesDeHuevos.ts; navidad/ejecutor.ts).
 *
 * GSAP se pide con `import()` dinámico: viaja en un chunk aparte y solo se descarga mientras el
 * estilo Navidad está encendido y algo lo necesita. Navidad usa solo el núcleo (sin MotionPath ni
 * MorphSVG). Licencia: GSAP 3.13+ es gratuito con la «Standard No Charge License»
 * (gsap.com/standard-license), que no es MIT.
 */
import type { gsap as GsapNucleo } from "gsap";

/** El objeto `gsap`. */
export type Gsap = typeof GsapNucleo;

type Linea = ReturnType<Gsap["timeline"]>;

/** Una animación en marcha y cómo dejarlo todo como estaba. */
export interface Corrida {
  linea: Linea;
  /** Deshace los efectos que no son del propio GSAP; no debe fallar si se llama dos veces. */
  limpiar: () => void;
}

let promesa: Promise<Gsap> | null = null;

/**
 * Carga GSAP bajo demanda. La promesa se cachea: el resto de las llamadas reciben la misma.
 *
 * @returns el objeto `gsap` listo para usar
 * @throws Error si el chunk no se puede descargar; en ese caso la próxima llamada reintenta
 */
export function cargarGsap(): Promise<Gsap> {
  promesa ??= import("gsap").then((nucleo) => nucleo.gsap).catch((error: unknown) => {
    promesa = null;
    throw error;
  });
  return promesa;
}

let usuariosDePausa = 0;
let quitarPausa: (() => void) | null = null;

/** Cuánto se espera, tras soltar el último usuario, antes de dormir el reloj de GSAP si no quedó nada vivo. */
const ESPERA_PARA_DORMIR_MS = 500;

/**
 * Duerme el reloj de GSAP cuando nadie lo usa y no queda ninguna animación viva: un reloj despierto
 * pide un cuadro en cada vsync aunque no haya nada que mover.
 */
function dormirSiOcioso(gsap: Gsap): void {
  if (usuariosDePausa > 0) return;
  if (gsap.globalTimeline.getChildren(false, true, true).length === 0) gsap.ticker.sleep();
}

/**
 * Detiene el reloj de GSAP mientras la pestaña está oculta y lo retoma al volver. Se comparte entre
 * componentes: el primero que la pide instala el listener y el último que la suelta lo retira.
 *
 * @param gsap el objeto `gsap` ya cargado
 * @returns función que suelta la pausa compartida
 */
export function pausarConPestana(gsap: Gsap): () => void {
  const alCambiar = (): void => {
    if (document.hidden) gsap.ticker.sleep();
    else gsap.ticker.wake();
  };
  if (usuariosDePausa === 0) {
    document.addEventListener("visibilitychange", alCambiar);
    quitarPausa = () => {
      document.removeEventListener("visibilitychange", alCambiar);
    };
  }
  usuariosDePausa += 1;
  alCambiar();

  let suelta = false;
  return () => {
    if (suelta) return;
    suelta = true;
    usuariosDePausa -= 1;
    if (usuariosDePausa === 0) {
      quitarPausa?.();
      quitarPausa = null;
      gsap.ticker.wake();
      window.setTimeout(() => {
        dormirSiOcioso(gsap);
      }, ESPERA_PARA_DORMIR_MS);
    }
  };
}

/** Cuántos eventos ambientales (olas de luces, estrellas fugaces, trineo, animales) pueden estar a la vez. */
export const EVENTOS_SIMULTANEOS_MAXIMOS = 2;

let eventosActivos = 0;

/**
 * Reserva un cupo para un evento ambiental nuevo.
 *
 * @returns función que libera el cupo (idempotente), o `null` si el tope ya está lleno
 */
export function reservarEvento(): (() => void) | null {
  if (eventosActivos >= EVENTOS_SIMULTANEOS_MAXIMOS) return null;
  eventosActivos += 1;
  let liberado = false;
  return () => {
    if (liberado) return;
    liberado = true;
    eventosActivos -= 1;
  };
}

/** Una corrida en curso: sirve para cancelarla (por ejemplo al desmontar el componente). */
export interface CorridaViva {
  cancelar: () => void;
}

/** Opciones de `lanzarCorrida`. */
export interface OpcionesDeCorrida {
  /** `true` para ocupar un cupo del tope global de eventos ambientales; los huevos tocados no lo piden. */
  reservar?: boolean;
  /** Se llama una vez cuando la corrida acaba (completa, cancelada o fallida). */
  alTerminar?: () => void;
}

/**
 * Lanza una animación de GSAP con todo el ciclo cuidado: reserva el cupo (si se pide), carga GSAP
 * bajo demanda, mantiene el reloj despierto solo mientras dura y deshace los efectos al terminar o
 * al cancelar. Un fallo al cargar GSAP no es grave: se descarta en silencio y se libera todo.
 *
 * @param crear arma la animación; devuelve `null` si no hay nada que animar
 * @param opciones ver `OpcionesDeCorrida`
 * @returns la corrida viva, o `null` si no hay cupo
 */
export function lanzarCorrida(crear: (gsap: Gsap) => Corrida | null, opciones: OpcionesDeCorrida = {}): CorridaViva | null {
  const liberar = opciones.reservar === true ? reservarEvento() : () => undefined;
  if (liberar === null) return null;
  let terminada = false;
  let corrida: Corrida | null = null;
  let soltarPausa: (() => void) | null = null;
  const terminar = (): void => {
    if (terminada) return;
    terminada = true;
    corrida?.linea.kill();
    corrida?.limpiar();
    soltarPausa?.();
    liberar();
    opciones.alTerminar?.();
  };
  cargarGsap().then((gsap) => {
    if (terminada) return;
    soltarPausa = pausarConPestana(gsap);
    corrida = crear(gsap);
    if (corrida === null) terminar();
    else corrida.linea.eventCallback("onComplete", terminar);
  }).catch(terminar);
  return { cancelar: terminar };
}
