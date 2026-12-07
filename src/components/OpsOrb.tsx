/**
 * Thinking Orb de WiWO Ops (src/componentes/estado/Orbe.tsx de Ops), por pedido del usuario: es el orbe
 * del asistente de ayuda. Estilos en src/styles/ops-orb.css, generados desde los de Ops bajo
 * `.orbe-ops` para no mezclarse con el orbe del login (`.orbe-wiwo`) ni con el de Lab (`ThinkingOrb`).
 *
 * Es un campo de luz: capas que se suman en `screen` dentro de su propio escenario aislado, sin fondo
 * ni recorte, así que se ve igual sobre claro, sobre oscuro o sobre el degradado de marca del botón.
 *
 * Reglas de Ops que se conservan:
 * - Sin estado, el orbe está en reposo. Los tamaños que se repiten o están siempre a la vista (`chico`,
 *   `medio`) quedan quietos: nada de animaciones infinitas en elementos siempre visibles. Con un estado
 *   activo anima, porque dura lo que dura la operación.
 * - Hasta 32 px se dibuja la variante ligera (núcleo y una capa, sin filtros): a ese tamaño no se
 *   distinguen las demás capas y cada orbe pagaba unos treinta nodos animados.
 * - Es `aria-hidden`: lo que se anuncia es el texto que lo acompaña, no el adorno.
 */
import { memo, type CSSProperties } from "react";

export const OPS_ORB_STATES = ["idle", "listening", "thinking", "generating", "routing", "success", "error"] as const;
export type OpsOrbState = (typeof OPS_ORB_STATES)[number];
export type OpsOrbSize = "chico" | "medio" | "grande" | "marca";

const SIZE_CLASS: Record<OpsOrbSize, string> = {
  chico: "orbe-chico",
  medio: "orbe-medio",
  grande: "orbe-grande",
  marca: "orbe-marca",
};

/** Los cuatro destellos del orbe original; su tamaño va en unidades de orbe (`--orbe-u`). */
const SPARKS = [
  { "--sx": "70%", "--sy": "18%", "--spark-size": "calc(6 * var(--orbe-u))", "--spark-color": "rgba(248, 250, 215, .92)", "--spark-speed": "5600ms", "--spark-delay": "-900ms" },
  { "--sx": "25%", "--sy": "72%", "--spark-size": "calc(4 * var(--orbe-u))", "--spark-color": "rgba(66, 66, 255, .92)", "--spark-speed": "6800ms", "--spark-delay": "-2400ms" },
  { "--sx": "79%", "--sy": "68%", "--spark-size": "calc(8 * var(--orbe-u))", "--spark-color": "rgba(59, 255, 0, .9)", "--spark-speed": "6200ms", "--spark-delay": "-1800ms" },
  { "--sx": "34%", "--sy": "24%", "--spark-size": "calc(3 * var(--orbe-u))", "--spark-color": "rgba(248, 250, 215, .72)", "--spark-speed": "7400ms", "--spark-delay": "-3100ms" },
] as const;

/** Hasta 2rem (32 px) el orbe es un detalle de un botón o de una línea de texto. */
export function isLightOpsOrb(size: OpsOrbSize, measure?: string): boolean {
  if (measure === undefined) return size === "chico";
  const match = /^(\d*\.?\d+)(rem|px)$/.exec(measure.trim());
  if (!match) return false;
  const value = Number(match[1]);
  return match[2] === "rem" ? value <= 2 : value <= 32;
}

export const OpsOrb = memo(function OpsOrb({ state, size = "medio", measure, className }: {
  state?: OpsOrbState;
  size?: OpsOrbSize;
  /** Ancho libre en px o rem (nunca %): el alto sale de la proporción 245×205 del orbe. */
  measure?: string;
  className?: string;
}) {
  const still = state === undefined && measure === undefined && (size === "chico" || size === "medio");
  const light = isLightOpsOrb(size, measure);
  const style = measure === undefined ? undefined : ({ "--orbe-ancho": measure } as CSSProperties);
  const classes = ["orbe-ops", SIZE_CLASS[size], light ? "orbe-ligero" : "", still ? "orbe-quieto" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  if (light) {
    return (
      <span aria-hidden="true" data-thinking-state={state} style={style} className={classes}>
        <span className="orbe-escenario">
          <span className="orb-state-field">
            <span className="orb-state-ring" />
            <span className="orb-output-trail one" />
            <span className="orb-success-burst" />
            <span className="orb-retry-notch" />
          </span>
          <span className="wiwo-thinking-orb">
            <span className="orb-light-field" />
            <span className="orb-core" />
          </span>
        </span>
      </span>
    );
  }

  return (
    <span aria-hidden="true" data-thinking-state={state} style={style} className={classes}>
      <span className="orbe-escenario">
        <span className="orb-state-field">
          <span className="orb-state-ring" />
          <span className="orb-state-ring alt" />
          <span className="orb-scan-line" />
          <span className="orb-output-trail one" />
          <span className="orb-output-trail two" />
          <span className="orb-output-trail three" />
          <span className="orb-success-burst" />
          <span className="orb-retry-notch" />
        </span>
        <span className="wiwo-thinking-orb">
          <span className="orb-pulse" />
          <span className="orb-pulse" />
          <span className="orb-pulse" />
          <span className="orb-liquid-veil" />
          <span className="orb-caustic" />
          <span className="orb-light-field" />
          <span className="orb-aurora orb-aurora-one" />
          <span className="orb-aurora orb-aurora-two" />
          <span className="orb-aurora orb-aurora-three" />
          <span className="orb-rim" />
          <span className="orb-core" />
          <span className="orb-glint" />
        </span>
        <span className="orb-particle orb-particle-uno" />
        <span className="orb-particle orb-particle-dos" />
        <span className="orb-particle orb-particle-tres" />
        {SPARKS.map((spark, index) => (
          <span key={index} className="orb-spark" style={spark as CSSProperties} />
        ))}
      </span>
    </span>
  );
});
