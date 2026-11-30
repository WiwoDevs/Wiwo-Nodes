/**
 * Piezas del lienzo de 1600 x 900 de la escena de Navidad (copiadas de WiWO Ops:
 * componentes/modos/primavera/Paisaje.tsx, solo lo que usa Navidad).
 *
 * Cada capa es un `<div data-capa data-profundidad>` (0 lejos, 1 cerca, para el parallax) con uno o
 * más `<svg>` del mismo lienzo apilados. Separar en varios `<svg>` es deliberado: lo estático no se
 * repinta cuando algo se anima. Los bucles ambientales (humo) son CSS sobre cajas HTML
 * (`CajaDeLienzo`): animar el `transform` CSS no pasa por el layout de SVG.
 */
import type { ReactNode } from "react";

/**
 * Generador pseudoaleatorio determinista (mulberry32): la escena es idéntica entre cargas.
 *
 * @param semilla entero de partida
 * @returns función que devuelve números en [0, 1)
 */
export function aleatorio(semilla: number): () => number {
  let a = semilla;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Un `<svg>` del lienzo de 1600 x 900 (`xMidYMax slice`: cubre cualquier pantalla y ancla el suelo
 * abajo). Todos los `<svg>` de la escena comparten esta geometría, de modo que apilados coinciden
 * punto por punto. No recibe el puntero (lo recuperan las piezas con `data-huevo`).
 *
 * @param viva true si algo dentro se anima: pide su propia capa de composición (`pr-viva`)
 * @param children dibujo del lienzo
 */
export function LienzoSvg({ viva = false, children }: { viva?: boolean; children?: ReactNode }) {
  return (
    <svg
      viewBox="0 0 1600 900"
      preserveAspectRatio="xMidYMax slice"
      focusable="false"
      aria-hidden
      className={viva ? "pr-viva" : undefined}
    >
      {children}
    </svg>
  );
}

/**
 * Caja con la misma geometría que el lienzo tras el ajuste `xMidYMax slice`: 16:9, al menos del
 * tamaño de la escena, centrada y anclada abajo. Sirve para poner piezas HTML por porcentaje o por
 * `cqw` (1 cqw = 16 unidades del lienzo) y animarlas con CSS.
 *
 * @param children piezas colocadas dentro
 */
export function CajaDeLienzo({ children }: { children?: ReactNode }) {
  return <div className="pr-caja">{children}</div>;
}

/**
 * Capa de profundidad: caja del tamaño de la escena que el parallax desplaza como un todo.
 *
 * @param id identificador de la capa
 * @param nombre valor de `data-capa`
 * @param profundidad valor de `data-profundidad` (0 lejos, 1 cerca)
 * @param children los `<svg>` de la capa
 */
export function Capa({ id, nombre, profundidad, children }: {
  id: string;
  nombre: string;
  profundidad: number;
  children: ReactNode;
}) {
  return (
    <div id={id} className="pr-capa" data-capa={nombre} data-profundidad={profundidad}>
      {children}
    </div>
  );
}
