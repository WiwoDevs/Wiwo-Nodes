/**
 * Vida en la nieve (copiada de WiWO Ops: componentes/modos/navidad/VidaNavidad.tsx): el pingüino
 * cruza de tanto en tanto y el zorrito cruza cuando la persona lleva un rato sin tocar nada (evento
 * `EVENTO_ZORRITO_NAVIDAD`, que lanza `HuevosNavidad`) y, muy rara vez, por su cuenta. Solo con
 * efectos completos y sin `prefers-reduced-motion`. En reposo no hay nada en marcha: los animales
 * esperan escondidos y GSAP se carga cuando uno sale.
 */
import { useEffect, useRef } from "react";
import type { NivelDeEfectos } from "../../../lib/navidad/efectos";
import { EVENTO_ZORRITO_NAVIDAD } from "../../../lib/navidad/huevos";
import { cruzarAnimal, type TipoDeAnimal } from "./animaciones";
import { Pinguino, Zorrito } from "./ArteNavidad";
import { lanzarCorrida, type CorridaViva } from "./gsap";
import { MENOS_MOVIMIENTO, useConsultaDeMedios } from "./hooks";

/** Primera salida y cadencia (s) del pingüino; el zorrito solo sale solo muy de vez en cuando. */
const PINGUINO: [number, number] = [90, 180];
const PINGUINO_CADA: [number, number] = [240, 420];
const ZORRITO_CADA: [number, number] = [480, 720];
const REINTENTO_MS = 15_000;

/** Segundos al azar entre `a` y `b`, en milisegundos. */
function entre([a, b]: [number, number]): number {
  return (a + Math.random() * (b - a)) * 1000;
}

/** @param nivel nivel de efectos; solo `full` monta */
export function VidaNavidad({ nivel }: { nivel: NivelDeEfectos }) {
  const reducido = useConsultaDeMedios(MENOS_MOVIMIENTO);
  const activo = nivel === "full" && !reducido;
  const raiz = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const contenedor = raiz.current;
    if (!activo || contenedor === null) return;
    const temporizadores = new Set<ReturnType<typeof setTimeout>>();
    const vivas = new Set<CorridaViva>();
    let enMarcha = false;
    let cerrado = false;

    const salir = (tipo: TipoDeAnimal): void => {
      const animal = contenedor.querySelector(`[data-animal="${tipo}"]`);
      if (animal === null || enMarcha || document.hidden) return;
      enMarcha = true;
      const viva = lanzarCorrida((gsap) => cruzarAnimal(gsap, animal, tipo, Math.random() < 0.5), {
        reservar: true,
        alTerminar: () => {
          enMarcha = false;
        },
      });
      if (viva === null) enMarcha = false;
      else vivas.add(viva);
    };
    const programar = (tipo: TipoDeAnimal, primera: [number, number], cada: [number, number]): void => {
      const esperar = (ms: number): void => {
        const id = setTimeout(() => {
          temporizadores.delete(id);
          if (cerrado) return;
          if (document.hidden || enMarcha) {
            esperar(REINTENTO_MS);
            return;
          }
          salir(tipo);
          esperar(entre(cada));
        }, ms);
        temporizadores.add(id);
      };
      esperar(entre(primera));
    };
    const alPedirZorrito = (): void => {
      salir("zorrito");
    };

    programar("pinguino", PINGUINO, PINGUINO_CADA);
    programar("zorrito", ZORRITO_CADA, ZORRITO_CADA);
    window.addEventListener(EVENTO_ZORRITO_NAVIDAD, alPedirZorrito);
    return () => {
      cerrado = true;
      window.removeEventListener(EVENTO_ZORRITO_NAVIDAD, alPedirZorrito);
      for (const id of temporizadores) clearTimeout(id);
      for (const viva of vivas) viva.cancelar();
    };
  }, [activo]);

  if (!activo) return null;
  return (
    <div ref={raiz} aria-hidden="true" className="vida-navidad">
      <div className="vn-animal vn-pinguino" data-animal="pinguino"><Pinguino /></div>
      <div className="vn-animal vn-zorrito" data-animal="zorrito"><Zorrito /></div>
    </div>
  );
}
