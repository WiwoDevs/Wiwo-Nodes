/**
 * Los eventos de fondo de la escena de Navidad (copiados de WiWO Ops:
 * componentes/modos/navidad/AnimacionesNavidad.tsx), uno a uno y a intervalos irregulares: una ola
 * de luces con destello de la estrella del árbol (cada 2,5 a 4 min) y, solo con efectos completos,
 * estrellas fugaces de noche y el trineo con reno al anochecer. Todo lo hace GSAP cargado bajo
 * demanda; en reposo no hay nada corriendo, el reloj de GSAP duerme y los eventos respetan el tope
 * global de dos simultáneos. Con `prefers-reduced-motion` no hay eventos.
 */
import { useEffect, useRef } from "react";
import type { FaseDelCielo } from "../../../lib/navidad/cielo";
import type { NivelDeEfectos } from "../../../lib/navidad/efectos";
import { cruzarTrineo, destelloDeLaEstrella, estrellaFugaz, olaDeLuces } from "./animaciones";
import { lanzarCorrida, type Corrida, type CorridaViva, type Gsap } from "./gsap";
import { MENOS_MOVIMIENTO, useConsultaDeMedios, useFaseDelCielo } from "./hooks";

/** Cuándo (min y max, en segundos) ocurre por primera vez y luego cada evento ambiental. */
interface Cadencia {
  primera: [number, number];
  cada: [number, number];
}

const OLA_DE_LUCES: Cadencia = { primera: [25, 45], cada: [150, 240] };
const ESTRELLA_FUGAZ: Cadencia = { primera: [20, 50], cada: [40, 90] };
const TRINEO: Cadencia = { primera: [70, 120], cada: [180, 300] };
/** Si la pestaña está oculta o el evento no toca, se vuelve a mirar a los 15 s. */
const REINTENTO_MS = 15_000;

/** Raíz de la escena de Navidad montada, o `null`. */
function escenaActual(): Element | null {
  return document.querySelector("[data-escena=\"navidad\"]");
}

/** Número al azar entre `a` y `b` (segundos) llevado a milisegundos. */
function entreSegundos([a, b]: [number, number]): number {
  return (a + Math.random() * (b - a)) * 1000;
}

/**
 * @param nivel nivel de efectos
 * @param minutoSimulado minuto del día simulado (sin uso en wiwo.sac; se conserva por compatibilidad con Ops)
 */
export function AnimacionesNavidad({ nivel, minutoSimulado }: { nivel: NivelDeEfectos; minutoSimulado?: number }) {
  const reducido = useConsultaDeMedios(MENOS_MOVIMIENTO);
  const fase = useFaseDelCielo(minutoSimulado);
  const faseRef = useRef<FaseDelCielo>(fase);
  useEffect(() => {
    faseRef.current = fase;
  }, [fase]);
  const activo = nivel !== "off" && !reducido;
  const completo = nivel === "full";

  useEffect(() => {
    if (!activo) return;
    const temporizadores = new Set<ReturnType<typeof setTimeout>>();
    const vivas = new Set<CorridaViva>();
    let cerrado = false;

    const correr = (crear: (gsap: Gsap) => Corrida | null): void => {
      const viva = lanzarCorrida(crear, { reservar: true, alTerminar: () => vivas.delete(viva as CorridaViva) });
      if (viva !== null) vivas.add(viva);
    };
    const programar = (cadencia: Cadencia, toca: () => boolean, accion: (escena: Element) => void): void => {
      const esperar = (ms: number): void => {
        const id = setTimeout(() => {
          temporizadores.delete(id);
          if (cerrado) return;
          const escena = escenaActual();
          if (document.hidden || escena === null || !toca()) {
            esperar(REINTENTO_MS);
            return;
          }
          accion(escena);
          esperar(entreSegundos(cadencia.cada));
        }, ms);
        temporizadores.add(id);
      };
      esperar(entreSegundos(cadencia.primera));
    };

    programar(OLA_DE_LUCES, () => true, (escena) => {
      correr((gsap) => olaDeLuces(gsap, escena));
      correr((gsap) => destelloDeLaEstrella(gsap, escena));
    });
    if (completo) {
      programar(ESTRELLA_FUGAZ, () => faseRef.current === "noche", (escena) => {
        correr((gsap) => estrellaFugaz(gsap, escena));
      });
      programar(TRINEO, () => faseRef.current !== "dia", (escena) => {
        correr((gsap) => cruzarTrineo(gsap, escena));
      });
    }
    return () => {
      cerrado = true;
      for (const id of temporizadores) clearTimeout(id);
      for (const viva of vivas) viva.cancelar();
    };
  }, [activo, completo]);

  return null;
}
