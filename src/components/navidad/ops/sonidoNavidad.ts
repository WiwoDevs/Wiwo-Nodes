/**
 * Sonido ambiente de Navidad (copiado de WiWO Ops: componentes/modos/navidad/sonidoNavidad.ts):
 * campanillas suaves sobre un colchón grave, todo sintetizado con WebAudio, sin archivos.
 *
 * En wiwo.sac respeta la preferencia de sonidos de todo el ecosistema (`localStorage["wiwo-sonidos"]`,
 * el botón `Silenciar sonidos` de la barra superior): silenciado no suena ni una campanilla, y al
 * silenciar mientras suena se apaga entero (también el colchón). Nunca arranca sin un gesto de la
 * persona: lo enciende el huevo del logo (cinco clics) o, si lo dejó encendido, su primer toque o
 * tecla de la sesión. Este módulo se carga con `import()` solo cuando hace falta.
 */
import {
  ACORDE_GRAVE, COLA_DE_CAMPANILLA_S, ESCALA_DE_CAMPANILLAS, esperaEntreNotas, FUNDIDO_S, PARCIAL_DE_CAMPANILLA,
  siguienteNota, VOLUMEN_MAESTRO,
} from "../../../lib/navidad/sonido";
import { leerSonidosActivos } from "../../../lib/sonidos-wiwo";

/** Frecuencia de corte (Hz) del colchón grave: lo deja como un zumbido cálido, sin brillo. */
const CORTE_DEL_COLCHON_HZ = 420;
/** Volumen relativo del colchón frente a las campanillas. */
const NIVEL_DEL_COLCHON = 0.5;
/** Volumen relativo de una campanilla y de su parcial inarmónico. */
const NIVEL_DE_CAMPANILLA = 0.55;
const NIVEL_DEL_PARCIAL = 0.16;
/** Ataque (s) de una campanilla: casi instantáneo, con un poco de suavidad para no hacer clic. */
const ATAQUE_S = 0.012;
/** Cuánto se desafina (cents) cada voz del colchón para que respire. */
const DESAFINADO_CENTS = 5;

/** Manejador del sonido ambiente. */
export interface AmbienteNavidad {
  /** Arranca (con fundido). Llamarlo dentro de un gesto de la persona; si no, espera al primer toque. */
  iniciar: () => void;
  /** Se apaga con fundido y libera el contexto de audio. */
  detener: () => void;
  /** `true` entre `iniciar` y `detener`. */
  readonly sonando: boolean;
}

type ConstructorDeAudio = typeof AudioContext;

/** Constructor de `AudioContext` del navegador (con el prefijo de Safari antiguo), o `null` si no hay. */
function obtenerConstructor(): ConstructorDeAudio | null {
  if (typeof window === "undefined") return null;
  const conPrefijo = window as unknown as { webkitAudioContext?: ConstructorDeAudio };
  return window.AudioContext ?? conPrefijo.webkitAudioContext ?? null;
}

/** Toca una campanilla: un seno con un parcial inarmónico de menos volumen y un decaimiento exponencial. */
function tocarCampanilla(ctx: AudioContext, destino: AudioNode, frecuencia: number): void {
  const ahora = ctx.currentTime;
  const envolvente = ctx.createGain();
  envolvente.gain.setValueAtTime(0.0001, ahora);
  envolvente.gain.exponentialRampToValueAtTime(NIVEL_DE_CAMPANILLA, ahora + ATAQUE_S);
  envolvente.gain.exponentialRampToValueAtTime(0.0001, ahora + COLA_DE_CAMPANILLA_S);
  envolvente.connect(destino);
  const voces: Array<[number, number]> = [[frecuencia, 1], [frecuencia * PARCIAL_DE_CAMPANILLA, NIVEL_DEL_PARCIAL / NIVEL_DE_CAMPANILLA]];
  for (const [hz, nivel] of voces) {
    const oscilador = ctx.createOscillator();
    const volumen = ctx.createGain();
    oscilador.type = "sine";
    oscilador.frequency.value = hz;
    volumen.gain.value = nivel;
    oscilador.connect(volumen).connect(envolvente);
    oscilador.start(ahora);
    oscilador.stop(ahora + COLA_DE_CAMPANILLA_S + 0.1);
  }
}

/**
 * Crea el sonido ambiente: un colchón grave (acorde de tres senos con filtro pasa-bajos) y
 * campanillas de la escala pentatónica a intervalos irregulares. Se suspende con la pestaña oculta.
 *
 * @returns el manejador; no abre el contexto de audio hasta `iniciar`
 */
export function crearAmbienteNavidad(): AmbienteNavidad {
  let ctx: AudioContext | null = null;
  let maestro: GainNode | null = null;
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let ultimaNota: number | null = null;
  let activo = false;

  const programar = (): void => {
    temporizador = setTimeout(() => {
      if (!activo || ctx === null || maestro === null) return;
      if (ctx.state === "running" && !document.hidden && leerSonidosActivos()) {
        ultimaNota = siguienteNota(ultimaNota, Math.random);
        // `siguienteNota` da el índice dentro de la escala (en Ops se pasaba el índice como Hz).
        const frecuencia = ESCALA_DE_CAMPANILLAS[ultimaNota];
        if (frecuencia !== undefined) tocarCampanilla(ctx, maestro, frecuencia);
      }
      programar();
    }, esperaEntreNotas(Math.random) * 1000);
  };
  const reanudar = (): void => {
    if (ctx !== null && ctx.state === "suspended" && !document.hidden) void ctx.resume().catch(() => undefined);
  };
  const alCambiarVisibilidad = (): void => {
    if (ctx === null) return;
    if (document.hidden) void ctx.suspend().catch(() => undefined);
    else reanudar();
  };
  const quitarEscuchas = (): void => {
    document.removeEventListener("visibilitychange", alCambiarVisibilidad);
    window.removeEventListener("pointerdown", reanudar);
    window.removeEventListener("keydown", reanudar);
  };

  return {
    get sonando() {
      return activo;
    },
    iniciar(): void {
      if (activo || !leerSonidosActivos()) return;
      const Constructor = obtenerConstructor();
      if (Constructor === null) return;
      activo = true;
      ctx = new Constructor();
      maestro = ctx.createGain();
      maestro.gain.setValueAtTime(0.0001, ctx.currentTime);
      maestro.gain.exponentialRampToValueAtTime(VOLUMEN_MAESTRO, ctx.currentTime + FUNDIDO_S);
      maestro.connect(ctx.destination);
      const filtro = ctx.createBiquadFilter();
      filtro.type = "lowpass";
      filtro.frequency.value = CORTE_DEL_COLCHON_HZ;
      const colchon = ctx.createGain();
      colchon.gain.value = NIVEL_DEL_COLCHON / ACORDE_GRAVE.length;
      filtro.connect(colchon).connect(maestro);
      ACORDE_GRAVE.forEach((hz, i) => {
        const oscilador = ctx?.createOscillator();
        if (!oscilador) return;
        oscilador.type = "sine";
        oscilador.frequency.value = hz;
        oscilador.detune.value = (i - 1) * DESAFINADO_CENTS;
        oscilador.connect(filtro);
        oscilador.start();
      });
      document.addEventListener("visibilitychange", alCambiarVisibilidad);
      window.addEventListener("pointerdown", reanudar);
      window.addEventListener("keydown", reanudar);
      reanudar();
      programar();
    },
    detener(): void {
      if (!activo) return;
      activo = false;
      clearTimeout(temporizador);
      quitarEscuchas();
      const cerrando = ctx;
      ctx = null;
      if (cerrando === null) return;
      if (maestro !== null) {
        maestro.gain.cancelScheduledValues(cerrando.currentTime);
        maestro.gain.setValueAtTime(Math.max(maestro.gain.value, 0.0001), cerrando.currentTime);
        maestro.gain.exponentialRampToValueAtTime(0.0001, cerrando.currentTime + FUNDIDO_S);
      }
      maestro = null;
      setTimeout(() => {
        void cerrando.close().catch(() => undefined);
      }, FUNDIDO_S * 1000 + 200);
    },
  };
}
