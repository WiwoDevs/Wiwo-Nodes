/**
 * Estilo Navidad de WiwoLab en wiwo.sac. Durante la temporada (lib/navidad-season.ts):
 * - si la persona lo activó, agrega `nv-season` al <html> (paleta de navidad.css sobre los tokens
 *   Neo) y monta la escena detrás del contenido del área principal;
 * - si todavía no decidió, muestra el aviso «Feliz Navidad» para activarlo o seguir con el
 *   predeterminado.
 * Fuera de temporada no hace nada.
 */
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { TreeEvergreen } from "@phosphor-icons/react";
import { useNavidad } from "../../lib/navidad-season";
import { NavidadDecorations } from "./NavidadDecorations";
import { NavidadGreeting } from "./NavidadGreeting";
import "../../styles/navidad.css";

/** Va como primer hijo de `.app-main`: la escena queda detrás de la barra superior y del contenido. */
export function NavidadTheme() {
  const { active, asking, setDecision } = useNavidad();

  // El aviso también se ve con la paleta de Navidad (sus fondos dependen de las variables --nv-*).
  useEffect(() => {
    if (!active && !asking) return;
    document.documentElement.classList.add("nv-season");
    return () => document.documentElement.classList.remove("nv-season");
  }, [active, asking]);

  return (
    <>
      {active ? <NavidadDecorations /> : null}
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
