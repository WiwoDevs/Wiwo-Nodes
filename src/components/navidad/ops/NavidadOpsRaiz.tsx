/**
 * Todo lo que la escena de Navidad de WiWO Ops monta en wiwo.sac (copiado de
 * componentes/modos/navidad/NavidadRaiz.tsx), decidido por el nivel de efectos del equipo:
 *
 * - `lite`: la escena (cielo según la hora, cordillera, bosque, pueblo, árbol y muñeco), la nevada
 *   ligera, la guirnalda, la ola de luces y los huevos de pascua;
 * - `full`: además aurora, parallax, estrellas fugaces, trineo, pingüino y zorrito, y la entrada diaria.
 *
 * Con `prefers-reduced-motion` cada pieza se limita sola. Se carga con `React.lazy` desde
 * `NavidadTheme`, así que nada de esto (ni GSAP, ni styles/navidad-ops.css) viaja en el paquete base:
 * solo existe mientras el estilo Navidad está encendido, y apagarlo con el árbol lo desmonta todo
 * (animaciones, canvas y audio).
 *
 * Va por portal a <body>: la escena es una capa fija con z-index negativo en el contexto de
 * apilamiento raíz, bajo la barra lateral, la barra superior y el contenido (ver navidad-ops.css).
 * Además publica en <html> `--nv-alto-barra`, el alto real de la barra superior, para que el velo
 * de la página (navidad.css) empiece debajo de ella y la barra de vidrio deje ver la escena.
 */
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { AnimacionesNavidad } from "./AnimacionesNavidad";
import { EntradaNavidad } from "./EntradaNavidad";
import { EscenaNavidad } from "./EscenaNavidad";
import { GuirnaldaNavidad } from "./GuirnaldaNavidad";
import { useNivelDeEfectos } from "./hooks";
import { HuevosNavidad } from "./HuevosNavidad";
import { LienzoNieve } from "./LienzoNieve";
import { VidaNavidad } from "./VidaNavidad";
import "../../../styles/navidad-ops.css";

export interface PropsNavidadOpsRaiz {
  /** Nombre de pila de quien tiene la sesión (saludo de la entrada diaria), o `null`. */
  nombre: string | null;
  /** Aviso breve, sin sonido, en la interfaz (huevo del logo: campanillas encendidas o apagadas). */
  onAviso?: (texto: string) => void;
}

/** Mide la barra superior y publica su alto en `--nv-alto-barra` mientras la escena está montada. */
function useAltoDeLaBarra(): void {
  useEffect(() => {
    const raiz = document.documentElement;
    const barra = document.querySelector<HTMLElement>(".app-main > .topbar");
    if (!barra) return;
    const medir = (): void => {
      raiz.style.setProperty("--nv-alto-barra", `${Math.round(barra.getBoundingClientRect().height)}px`);
    };
    const observador = new ResizeObserver(medir);
    observador.observe(barra);
    medir();
    return () => {
      observador.disconnect();
      raiz.style.removeProperty("--nv-alto-barra");
    };
  }, []);
}

export default function NavidadOpsRaiz({ nombre, onAviso }: PropsNavidadOpsRaiz) {
  const nivel = useNivelDeEfectos();
  useAltoDeLaBarra();
  if (nivel === "off") return null;
  return createPortal(
    <>
      <EscenaNavidad nivel={nivel} />
      <LienzoNieve nivel={nivel} />
      <GuirnaldaNavidad />
      <AnimacionesNavidad nivel={nivel} />
      <HuevosNavidad nivel={nivel} onAviso={onAviso} />
      <VidaNavidad nivel={nivel} />
      <EntradaNavidad nivel={nivel} nombre={nombre} />
    </>,
    document.body,
  );
}
