/**
 * La entrada diaria de Navidad (copiada de WiWO Ops: componentes/modos/navidad/EntradaNavidad.tsx),
 * de ~3,2 s y solo con efectos completos: un telón azul noche sobre la escena, el sol (o la luna)
 * sale del horizonte, el árbol se afirma, sus luces se encienden y la estrella aparece con un rebote,
 * llega «Buenas tardes, Nombre» con la frase de temporada y un destello frío abre la interfaz con una
 * ráfaga de nieve.
 *
 * Una vez al día por navegador (`localStorage["wiwo-nodes-navidad-entrada"]`). Se salta con un clic
 * o cualquier tecla. No toma el foco; el saludo se anuncia a lectores de pantalla por una región
 * `status`. Con `prefers-reduced-motion` no se muestra. Carga GSAP bajo demanda y revierte todo al
 * terminar o al desmontarse (también si la persona apaga el estilo con el árbol a mitad de camino).
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { diaLocal, minutoDelDia, textoDeEntrada } from "../../../lib/navidad/cielo";
import type { NivelDeEfectos } from "../../../lib/navidad/efectos";
import { cargarGsap, pausarConPestana, type Gsap } from "./gsap";
import { cumpleConsulta, MENOS_MOVIMIENTO } from "./hooks";
import { dispararRafagaNavidad } from "./LienzoNieve";

/** Clave de `localStorage` (prefijo interno de wiwo.sac); el valor es el día local `YYYY-MM-DD`. */
const CLAVE_ENTRADA = "wiwo-nodes-navidad-entrada";
/** Capa de la escena mientras dura la entrada: justo bajo el telón (z 98, styles/navidad-ops.css). */
const CAPA_DE_ESCENA_EN_ENTRADA = "97";
/** Altura (0 cenit, 1 horizonte) desde la que parten el sol o la luna: bajo el horizonte, tapados por las colinas. */
const ALTURA_DE_PARTIDA = 1.45;
/** Factor de tiempo al saltar la entrada con un clic o una tecla. */
const FACTOR_AL_SALTAR = 5;
/** Teclas que no cuentan como «saltar»: solo modifican. */
const TECLAS_MODIFICADORAS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);
/** Centro de la base de la copa del árbol en el lienzo de la escena (para el `svgOrigin`). */
const BASE_DEL_ARBOL = "1340 790";

/** Decide si toca la entrada: una vez al día por navegador y nunca con menos movimiento. */
function tocaEntrada(): boolean {
  if (cumpleConsulta(MENOS_MOVIMIENTO)) return false;
  try {
    return window.localStorage.getItem(CLAVE_ENTRADA) !== diaLocal(new Date());
  } catch {
    return false;
  }
}

/** Anota que hoy ya se vio. Sin almacenamiento se repite en cada carga: molesto, no un error. */
function anotarEntradaVista(): void {
  try {
    window.localStorage.setItem(CLAVE_ENTRADA, diaLocal(new Date()));
  } catch {
    // Sin almacenamiento no hay dónde anotarlo.
  }
}

/**
 * @param nivel nivel de efectos (solo `full` la muestra)
 * @param nombre nombre de pila de quien tiene la sesión, o `null`
 */
export function EntradaNavidad({ nivel, nombre }: { nivel: NivelDeEfectos; nombre: string | null }) {
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    // Antes del primer pintado, para que la interfaz no destelle antes del telón. Solo al montar:
    // la escena se monta una vez por sesión (o al encender el estilo con el árbol).
    if (nivel === "full" && tocaEntrada()) setVisible(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!visible) return null;
  return createPortal(
    <Telon
      nombre={nombre}
      onTerminar={() => {
        setVisible(false);
      }}
    />,
    document.body,
  );
}

type Linea = ReturnType<Gsap["timeline"]>;

interface Montaje {
  telon: HTMLElement;
  escena: HTMLElement | null;
  onTerminar: () => void;
}

/**
 * Sube el sol o la luna desde el horizonte hasta su posición real. El tween va sobre la variable CSS
 * `--<astro>-y` del propio astro (no la de la raíz), así solo se recalcula el estilo de ese grupo.
 */
function subirAstros(linea: Linea, escena: HTMLElement): void {
  const estilo = getComputedStyle(escena);
  for (const astro of ["sol", "luna"] as const) {
    const el = escena.querySelector<SVGElement>(`[data-astro="${astro}"]`);
    const destino = Number.parseFloat(estilo.getPropertyValue(`--${astro}-y`));
    const visible = Number.parseFloat(estilo.getPropertyValue(`--${astro}-visible`));
    if (!el || !(visible > 0) || !Number.isFinite(destino)) continue;
    el.style.transition = "none";
    linea.fromTo(el, { [`--${astro}-y`]: ALTURA_DE_PARTIDA }, { [`--${astro}-y`]: destino, duration: 2.3, ease: "power2.out" }, 0.15);
  }
}

/** El árbol se afirma, se encienden sus luces (una tras otra, al azar) y la estrella aparece con un rebote. */
function encenderArbol(linea: Linea, escena: HTMLElement): void {
  const copa = escena.querySelector("#ne-arbol-copa");
  const luces = Array.from(escena.querySelectorAll("#ne-arbol-luces circle"));
  const estrella = escena.querySelector("#ne-estrella");
  if (copa) linea.fromTo(copa, { opacity: 0, scale: 0.94, svgOrigin: BASE_DEL_ARBOL }, { opacity: 1, scale: 1, duration: 1.4, ease: "power2.out" }, 0.4);
  if (luces.length > 0) {
    linea.fromTo(luces, { scale: 0, transformOrigin: "50% 50%" }, { scale: 1, duration: 0.5, ease: "back.out(2.6)", stagger: { each: 0.045, from: "random" } }, 1.0);
  }
  if (estrella) linea.fromTo(estrella, { scale: 0, rotation: -120 }, { scale: 1, rotation: 0, duration: 0.8, ease: "back.out(2)" }, 1.75);
}

/** Arma la entrada completa. En el destello devuelve la escena a su capa de fondo y pide la ráfaga de nieve. */
function armarEntrada(gsap: Gsap, m: Montaje): Linea {
  const { telon, escena } = m;
  const palabras = telon.querySelectorAll("[data-palabra]");
  const halo = telon.querySelector("[data-halo]");
  const destello = telon.querySelector("[data-destello]");
  const linea = gsap.timeline({ onComplete: m.onTerminar });
  linea.fromTo(telon.querySelector("[data-velo]"), { opacity: 1 }, { opacity: 0.6, duration: 0.8, ease: "power1.out" }, 0);
  if (escena) {
    subirAstros(linea, escena);
    encenderArbol(linea, escena);
  }
  linea.fromTo(halo, { opacity: 0 }, { opacity: 1, duration: 0.7, ease: "sine.out" }, 0.8);
  linea.fromTo(palabras, { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.85, ease: "expo.out", stagger: 0.1 }, 0.95);
  linea.to([...Array.from(palabras), halo], { opacity: 0, y: -10, duration: 0.35, ease: "power1.in" }, 2.3);
  linea.to(destello, { opacity: 0.9, duration: 0.3, ease: "power2.in" }, 2.5);
  linea.add(() => {
    if (escena) escena.style.zIndex = "";
    telon.querySelector("[data-velo]")?.setAttribute("hidden", "");
    dispararRafagaNavidad({ tipo: "entrada" });
  }, 2.82);
  linea.to(destello, { opacity: 0, duration: 0.6, ease: "power1.out" }, 2.84);
  return linea;
}

/** El telón: se monta sobre la escena, la anima y avisa cuando se debe retirar. */
function Telon({ nombre, onTerminar }: { nombre: string | null; onTerminar: () => void }) {
  const raizRef = useRef<HTMLDivElement>(null);
  const [texto] = useState(() => textoDeEntrada(new Date(), minutoDelDia(new Date()), nombre));
  const [anuncio, setAnuncio] = useState("");
  const lineaRef = useRef<Linea | null>(null);

  useEffect(() => {
    const aviso = window.setTimeout(() => {
      setAnuncio(`${texto.titular}. ${texto.frase}`);
    }, 150);
    return () => {
      window.clearTimeout(aviso);
    };
  }, [texto]);

  useEffect(() => {
    const telon = raizRef.current;
    if (telon === null) return;
    const escena = document.querySelector<HTMLElement>("[data-escena=\"navidad\"]");
    const zOriginal = escena?.style.zIndex ?? "";
    let cancelado = false;
    let limpiar: (() => void) | undefined;
    // Cubre la interfaz con la escena desde ya, mientras GSAP se descarga.
    if (escena) escena.style.zIndex = CAPA_DE_ESCENA_EN_ENTRADA;
    const restaurar = (): void => {
      if (!escena) return;
      escena.style.zIndex = zOriginal;
      for (const astro of ["sol", "luna"]) {
        const el = escena.querySelector<SVGElement>(`[data-astro="${astro}"]`);
        el?.style.removeProperty("transition");
        el?.style.removeProperty(`--${astro}-y`);
      }
    };
    cargarGsap().then((gsap) => {
      if (cancelado) return;
      anotarEntradaVista();
      const soltarPausa = pausarConPestana(gsap);
      const contexto = gsap.context(() => {
        lineaRef.current = armarEntrada(gsap, { telon, escena, onTerminar });
      });
      limpiar = () => {
        lineaRef.current?.kill();
        lineaRef.current = null;
        contexto.revert();
        soltarPausa();
      };
    }).catch(() => {
      // Sin GSAP no hay entrada: se abre la interfaz sin ella.
      if (!cancelado) onTerminar();
    });
    return () => {
      cancelado = true;
      limpiar?.();
      restaurar();
    };
    // La entrada se arma una sola vez por montaje.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const alTeclear = (evento: KeyboardEvent): void => {
      if (!TECLAS_MODIFICADORAS.has(evento.key)) lineaRef.current?.timeScale(FACTOR_AL_SALTAR);
    };
    window.addEventListener("keydown", alTeclear);
    return () => {
      window.removeEventListener("keydown", alTeclear);
    };
  }, []);

  return (
    <div
      ref={raizRef}
      data-entrada-navidad=""
      role="presentation"
      onClick={() => {
        lineaRef.current?.timeScale(FACTOR_AL_SALTAR);
      }}
      className="entrada-navidad"
    >
      <div data-velo="" aria-hidden="true" className="entrada-navidad__velo" />
      <p role="status" aria-live="polite" className="sr-only">{anuncio}</p>
      <div aria-hidden="true" className="entrada-navidad__centro">
        <div data-halo="" className="entrada-navidad__halo" />
        <p className="entrada-navidad__titular">
          {texto.titular.split(" ").map((palabra, i) => (
            <span key={i}>
              <span data-palabra="" className="entrada-navidad__palabra">{palabra}</span>{" "}
            </span>
          ))}
        </p>
        <p data-palabra="" className="entrada-navidad__frase">{texto.frase}</p>
      </div>
      <div data-destello="" aria-hidden="true" className="entrada-navidad__destello" />
    </div>
  );
}
