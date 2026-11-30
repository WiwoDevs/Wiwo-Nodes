/**
 * Estilo Navidad en wiwo.sac. Durante la temporada (lib/navidad-season.ts):
 * - si la persona lo activó, agrega `nv-season` al <html> (paleta de navidad.css sobre los tokens
 *   Neo) y monta la escena de Navidad de WiWO Ops (components/navidad/ops, cargada bajo demanda con
 *   React.lazy: ni la escena ni GSAP viajan en el paquete base) detrás de toda la interfaz;
 * - si todavía no decidió, muestra el aviso «Feliz Navidad» de WiwoLab para activarlo o seguir con
 *   el predeterminado.
 * Apagarlo con el árbol desmonta la escena entera (animaciones, canvas y audio). Fuera de temporada
 * no hace nada.
 */
import { lazy, Suspense, useEffect } from "react";
import { createPortal } from "react-dom";
import { TreeEvergreen } from "@phosphor-icons/react";
import { useNavidad } from "../../lib/navidad-season";
import { NavidadGreeting } from "./NavidadGreeting";
import "../../styles/navidad.css";

/** La escena de Ops va en un chunk aparte, con su CSS y GSAP: solo se descarga con el estilo encendido. */
const NavidadOpsRaiz = lazy(() => import("./ops/NavidadOpsRaiz"));

export interface NavidadThemeProps {
  /** Nombre de pila de quien tiene la sesión, para el saludo de la entrada diaria; `null` sin nombre. */
  nombre?: string | null;
  /** Aviso breve y sin sonido en la interfaz (los huevos de pascua del sonido lo usan). */
  onAviso?: (texto: string) => void;
}

/** Va como primer hijo de `.app-main`; la escena se monta por portal en <body>, detrás de todo. */
export function NavidadTheme({ nombre = null, onAviso }: NavidadThemeProps) {
  const { active, asking, setDecision } = useNavidad();

  // El aviso también se ve con la paleta de Navidad (sus fondos dependen de las variables --nv-*).
  useEffect(() => {
    if (!active && !asking) return;
    document.documentElement.classList.add("nv-season");
    return () => document.documentElement.classList.remove("nv-season");
  }, [active, asking]);

  return (
    <>
      {active ? (
        <Suspense fallback={null}>
          <NavidadOpsRaiz nombre={nombre} onAviso={onAviso} />
        </Suspense>
      ) : null}
      {asking
        ? createPortal(
          <NavidadGreeting onActivate={() => setDecision("activate")} onKeepDefault={() => setDecision("keep-default")} />,
          document.body,
        )
        : null}
    </>
  );
}

/** Botón del árbol en la barra superior: solo en temporada, prende o apaga el estilo Navidad. */
export function NavidadToggle() {
  const { inSeason, active, setDecision } = useNavidad();
  if (!inSeason) return null;
  return (
    <button
      type="button"
      className={`icon-button navidad-toggle${active ? " is-active" : ""}`}
      aria-label="Estilo Navidad"
      aria-pressed={active}
      title={active ? "Volver al estilo predeterminado" : "Activar el estilo Navidad"}
      onClick={() => setDecision(active ? "keep-default" : "activate")}
    >
      <TreeEvergreen size={19} weight={active ? "fill" : "regular"} />
    </button>
  );
}
