/**
 * Guirnalda de luces que cuelga del borde superior de la pantalla (copiada de WiWO Ops:
 * componentes/modos/navidad/GuirnaldaNavidad.tsx): festones de cable y bombillas de colores que
 * titilan en tres grupos. Es puro CSS (animación de `opacity`, sin JavaScript en marcha); solo se
 * muestra en escritorio (≥768 px) y no recibe clics. La "ola de luces" anima cada `[data-bombilla]`
 * desde GSAP. Estilos y capa en styles/navidad-ops.css; colores (--ng-*) en navidad.css.
 */
import type { CSSProperties } from "react";

/** Cuántos festones (arcos) cruzan el ancho de la pantalla. */
const FESTONES = 8;
/** Bombillas por festón, repartidas por la curva. */
const BOMBILLAS_POR_FESTON = 3;
/** Alto de la franja de la guirnalda (px): baja poco para no tapar la interfaz. */
const ALTO_PX = 30;
/** Dónde cuelga el cable en los extremos de un festón y cuánto cae en el medio (px). */
const CABLE_ARRIBA_PX = 2;
const CABLE_CONTROL_PX = 31;
/** Ancho lógico de cada festón en el sistema del trazo (el SVG se estira al ancho de la pantalla). */
const ANCHO_DE_FESTON = 100;
/** Colores de las bombillas, en orden; cada bombilla toma el siguiente y el grupo de titileo por su posición. */
const COLORES = ["rojo", "dorado", "verde", "azul"] as const;
const GRUPOS_DE_TITILEO = 3;

interface Bombilla {
  id: string;
  /** Posición horizontal en % del ancho. */
  izquierda: number;
  /** Altura del cable en ese punto (px). */
  arriba: number;
  color: (typeof COLORES)[number];
  grupo: number;
}

/**
 * Altura del cable de un festón (curva de Bézier cuadrática simétrica) en el parámetro `t`.
 *
 * @param t posición dentro del festón, de 0 a 1
 * @returns distancia en px desde el borde superior de la guirnalda
 */
export function alturaDelCable(t: number): number {
  return CABLE_ARRIBA_PX + 2 * (CABLE_CONTROL_PX - CABLE_ARRIBA_PX) * t * (1 - t);
}

/**
 * Reparte las bombillas por los festones.
 *
 * @returns lista de bombillas con su posición, color y grupo de titileo
 */
export function crearBombillas(): Bombilla[] {
  const lista: Bombilla[] = [];
  for (let f = 0; f < FESTONES; f++) {
    for (let b = 0; b < BOMBILLAS_POR_FESTON; b++) {
      const t = (b + 1) / (BOMBILLAS_POR_FESTON + 1);
      const n = f * BOMBILLAS_POR_FESTON + b;
      lista.push({
        id: `${f}-${b}`,
        izquierda: ((f + t) / FESTONES) * 100,
        arriba: alturaDelCable(t),
        color: COLORES[n % COLORES.length] ?? "rojo",
        grupo: n % GRUPOS_DE_TITILEO,
      });
    }
  }
  return lista;
}

/** Trazo del cable: una cadena de festones. */
function trazoDelCable(): string {
  const partes = [`M0 ${CABLE_ARRIBA_PX}`];
  for (let f = 0; f < FESTONES; f++) {
    partes.push(`Q${f * ANCHO_DE_FESTON + ANCHO_DE_FESTON / 2} ${CABLE_CONTROL_PX} ${(f + 1) * ANCHO_DE_FESTON} ${CABLE_ARRIBA_PX}`);
  }
  return partes.join(" ");
}

const BOMBILLAS = crearBombillas();
const TRAZO = trazoDelCable();
const GRUPOS = Array.from({ length: GRUPOS_DE_TITILEO }, (_, g) => g);

export function GuirnaldaNavidad() {
  return (
    <div aria-hidden="true" data-guirnalda="" className="guirnalda-navidad">
      <svg
        viewBox={`0 0 ${FESTONES * ANCHO_DE_FESTON} ${ALTO_PX}`}
        preserveAspectRatio="none"
        focusable="false"
      >
        <path d={TRAZO} fill="none" stroke="var(--ng-cable)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      </svg>
      {GRUPOS.map((g) => (
        <div key={g} className="ng-grupo" data-grupo={g}>
          {BOMBILLAS.filter((b) => b.grupo === g).map((b) => (
            <span
              key={b.id}
              className="ng-bombilla"
              data-bombilla=""
              style={{ left: `${b.izquierda}%`, top: b.arriba, "--c": `var(--ng-bombilla-${b.color})` } as CSSProperties}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
