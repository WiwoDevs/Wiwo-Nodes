/**
 * Hooks de la escena de Navidad (copiados de WiWO Ops: lib/useConsultaDeMedios.ts, lib/efectos.ts,
 * primavera/useRelojDelCielo.ts, primavera/useFaseDelCielo.ts y navidad/useParallaxNavidad.ts).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { estadoDelCieloNavidad, minutoDelDia, variablesDeNavidad, type FaseDelCielo } from "../../../lib/navidad/cielo";
import { nivelPorDefecto, type NivelDeEfectos } from "../../../lib/navidad/efectos";

/** La preferencia de menos movimiento, que toda animación hecha con JavaScript tiene que respetar. */
export const MENOS_MOVIMIENTO = "(prefers-reduced-motion: reduce)";

/**
 * Dice si una media query se cumple ahora, y se vuelve a pintar cuando cambia.
 *
 * @param consulta media query completa, por ejemplo `(pointer: coarse)`
 * @returns `true` si la consulta se cumple
 */
export function useConsultaDeMedios(consulta: string): boolean {
  const suscribir = useCallback((avisar: () => void) => {
    if (typeof window.matchMedia !== "function") return () => undefined;
    const lista = window.matchMedia(consulta);
    lista.addEventListener("change", avisar);
    return () => {
      lista.removeEventListener("change", avisar);
    };
  }, [consulta]);
  const leer = useCallback(() => typeof window.matchMedia === "function" && window.matchMedia(consulta).matches, [consulta]);
  return useSyncExternalStore(suscribir, leer, () => false);
}

/**
 * Lo mismo que el hook, para leer una sola vez desde un manejador de eventos.
 *
 * @param consulta media query completa
 * @returns `true` si se cumple
 */
export function cumpleConsulta(consulta: string): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(consulta).matches;
}

/**
 * Nivel de efectos de este equipo (`full` o `lite`), calculado una vez al montar la escena para que
 * no cambie solo al redimensionar la ventana (como el `data-efectos-equipo` de Ops).
 *
 * @returns el nivel
 */
export function useNivelDeEfectos(): NivelDeEfectos {
  const [nivel] = useState<NivelDeEfectos>(() => {
    const equipo = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    return nivelPorDefecto({
      nucleos: equipo.hardwareConcurrency,
      memoria: equipo.deviceMemory,
      ancho: window.innerWidth,
      ahorroDeDatos: equipo.connection?.saveData,
    });
  });
  return nivel;
}

/** Milisegundos de margen tras el cambio de minuto, para caer siempre dentro del minuto nuevo. */
const MARGEN_MS = 40;

/** Milisegundos que faltan para el siguiente cambio de minuto del reloj. */
function msHastaElSiguienteMinuto(ahora: Date): number {
  return 60_000 - (ahora.getSeconds() * 1000 + ahora.getMilliseconds()) + MARGEN_MS;
}

/** Escribe el cielo de un minuto en la raíz de la escena (variables CSS y `data-fase`). */
function aplicarCielo(el: HTMLElement, minuto: number): void {
  const { fase, variables } = variablesDeNavidad(minuto);
  for (const [nombre, valor] of Object.entries(variables)) el.style.setProperty(nombre, valor);
  el.dataset.fase = fase;
}

/**
 * Mantiene el cielo de la escena al día con la hora local: escribe `--cielo-arriba/abajo`,
 * `--sol-x/y`, `--luna-x/y`, visibilidad, `--oscuridad`, `--calidez`, `--estrellas` y `data-fase` en
 * el elemento que recibe el `ref` devuelto. Avanza una vez por minuto, alineado al cambio de minuto,
 * y se reajusta al volver a la pestaña. La primera escritura es inmediata y sin transición; después
 * se marca `data-listo` para que el CSS anime los cambios (nunca con `prefers-reduced-motion`).
 *
 * @param simulado minuto del día (0 a 1439) a mostrar en vez de la hora real
 * @returns ref para el elemento raíz de la escena
 */
export function useRelojDelCielo(simulado?: number): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sinMovimiento = cumpleConsulta(MENOS_MOVIMIENTO);
    const activarTransiciones = () => {
      if (!sinMovimiento) el.dataset.listo = "";
    };

    if (simulado !== undefined && Number.isFinite(simulado)) {
      aplicarCielo(el, simulado);
      const cuadro = requestAnimationFrame(activarTransiciones);
      return () => cancelAnimationFrame(cuadro);
    }

    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const marcar = () => {
      aplicarCielo(el, minutoDelDia(new Date()));
      clearTimeout(temporizador);
      temporizador = setTimeout(marcar, msHastaElSiguienteMinuto(new Date()));
    };
    const alVolver = () => {
      if (document.visibilityState === "visible") marcar();
    };
    marcar();
    const cuadro = requestAnimationFrame(activarTransiciones);
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      cancelAnimationFrame(cuadro);
      clearTimeout(temporizador);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [simulado]);

  return ref;
}

/**
 * Fase del cielo (amanecer, día, atardecer, noche) de la hora local. Se recalcula una vez por
 * minuto y al volver a la pestaña; solo cambia el estado cuando la fase cambia.
 *
 * @param minutoSimulado minuto del día (0 a 1439) a usar en vez de la hora real
 * @returns la fase vigente
 */
export function useFaseDelCielo(minutoSimulado?: number): FaseDelCielo {
  const [faseReal, establecerFaseReal] = useState<FaseDelCielo>(() => estadoDelCieloNavidad(minutoDelDia(new Date())).fase);
  const simulando = minutoSimulado !== undefined && Number.isFinite(minutoSimulado);

  useEffect(() => {
    if (simulando) return;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const marcar = () => {
      const ahora = new Date();
      establecerFaseReal(estadoDelCieloNavidad(minutoDelDia(ahora)).fase);
      clearTimeout(temporizador);
      temporizador = setTimeout(marcar, msHastaElSiguienteMinuto(ahora) + 200);
    };
    const alVolver = () => {
      if (document.visibilityState === "visible") marcar();
    };
    marcar();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearTimeout(temporizador);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [simulando]);

  return simulando && minutoSimulado !== undefined ? estadoDelCieloNavidad(minutoSimulado).fase : faseReal;
}

/** Desplazamiento máximo (px) de la capa más cercana cuando el puntero llega a un borde. */
export const AMPLITUD_DEL_PARALLAX_PX = 12;

/** Condición de entorno: escritorio, puntero fino y sin pedir menos movimiento. */
const CONSULTA_DE_ESCRITORIO = "(min-width: 768px) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

/**
 * Parallax de la escena: las capas con `data-capa` se desplazan en sentido contrario al puntero,
 * más cuanto más cerca (`data-profundidad`). Un solo listener de `pointermove` agrupado con
 * `requestAnimationFrame` escribe la propiedad `translate` (la transición la pone el CSS). Solo en
 * escritorio con puntero fino y sin `prefers-reduced-motion`; no hay trabajo continuo.
 *
 * @param escena ref de la raíz de la escena
 * @param activo `false` desactiva el efecto (nivel `lite`)
 */
export function useParallaxNavidad(escena: RefObject<HTMLElement | null>, activo: boolean): void {
  useEffect(() => {
    const raiz = escena.current;
    if (!activo || raiz === null) return;
    if (!cumpleConsulta(CONSULTA_DE_ESCRITORIO)) return;
    const capas = Array.from(raiz.querySelectorAll<HTMLElement>("[data-capa]")).map((el) => ({
      el,
      profundidad: Number.parseFloat(el.dataset.profundidad ?? "0") || 0,
    }));
    let nx = 0;
    let ny = 0;
    let cuadro = 0;
    const pintar = (): void => {
      cuadro = 0;
      for (const { el, profundidad } of capas) {
        const dx = (-nx * profundidad * AMPLITUD_DEL_PARALLAX_PX).toFixed(2);
        const dy = (-ny * profundidad * AMPLITUD_DEL_PARALLAX_PX * 0.5).toFixed(2);
        el.style.translate = `${dx}px ${dy}px`;
      }
    };
    const alMover = (evento: PointerEvent): void => {
      nx = (evento.clientX / window.innerWidth) * 2 - 1;
      ny = (evento.clientY / window.innerHeight) * 2 - 1;
      if (cuadro === 0) cuadro = requestAnimationFrame(pintar);
    };
    window.addEventListener("pointermove", alMover, { passive: true });
    return () => {
      window.removeEventListener("pointermove", alMover);
      if (cuadro !== 0) cancelAnimationFrame(cuadro);
      for (const { el } of capas) el.style.translate = "";
    };
  }, [escena, activo]);
}
