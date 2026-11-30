/**
 * Escena de fondo del estilo Navidad (copiada de WiWO Ops: componentes/modos/navidad/EscenaNavidad.tsx):
 * una cordillera nevada con cumbres, un bosque de pinos, un pueblito de casitas con humo de chimenea
 * y, al pie, un árbol de Navidad con regalos y un muñeco de nieve, bajo un cielo de invierno que sigue
 * la hora local (azul hielo de día, malva y durazno en el crepúsculo, marino con estrellas y aurora de
 * noche).
 *
 * Es SVG estático en un lienzo de 1600 x 900 (`xMidYMax slice`: cubre cualquier pantalla y ancla el
 * suelo abajo), partido en varios `<svg>` apilados dentro de capas de profundidad para que el
 * parallax las desplace y lo quieto no se repinte. El cielo manda por la hora, no por el tema:
 * `useRelojDelCielo` escribe en la raíz las variables del cielo y `data-fase`, y todos los colores de
 * la escena (`--ne-*`) se derivan de ellas en styles/navidad-ops.css (sin `<style>` en línea: la CSP
 * de producción no lo permite).
 *
 * Piezas clicables, las únicas con puntero: `[data-huevo]` = `arbol`, `muneco` y `casa`. Para los
 * eventos de GSAP: `[data-fugaz]` (estrella fugaz) y `[data-trineo]` (trineo con reno), ocultos
 * hasta que un evento los usa.
 *
 * @param simulado minuto del día (0 a 1439) a mostrar en vez de la hora real
 * @param nivel nivel de efectos; con `lite` no hay aurora, trineo ni parallax
 */
import type { CSSProperties } from "react";
import type { NivelDeEfectos } from "../../../lib/navidad/efectos";
import {
  ArbolDeNavidad, Bosque, CHIMENEA_GRANDE, Cordillera, DefsNavidad, MunecoDeNieve, NieveDelFrente, Pueblo, Trineo,
} from "./ArteNavidad";
import { useParallaxNavidad, useRelojDelCielo } from "./hooks";
import { aleatorio, Capa, CajaDeLienzo, LienzoSvg } from "./lienzo";

export function EscenaNavidad({ simulado, nivel }: { simulado?: number; nivel: NivelDeEfectos }) {
  const ref = useRelojDelCielo(simulado);
  const completo = nivel === "full";
  useParallaxNavidad(ref, completo);
  return (
    <div
      ref={ref}
      aria-hidden
      data-escena="navidad"
      data-nivel={nivel}
      data-fase="dia"
      className="escena-navidad"
    >
      <Cielo />
      {completo && <Aurora />}
      <Capa id="ne-capa-cordillera" nombre="cordillera" profundidad={0.12}>
        <LienzoSvg><Cordillera /></LienzoSvg>
      </Capa>
      <Capa id="ne-capa-bosque" nombre="bosque" profundidad={0.3}>
        <LienzoSvg><Bosque /></LienzoSvg>
      </Capa>
      <Capa id="ne-capa-pueblo" nombre="pueblo" profundidad={0.5}>
        <LienzoSvg><Pueblo /></LienzoSvg>
        <CajaDeLienzo>
          <HumoDeChimenea />
        </CajaDeLienzo>
      </Capa>
      <Capa id="ne-capa-frente" nombre="frente" profundidad={0.8}>
        <LienzoSvg viva>
          <NieveDelFrente />
          <ArbolDeNavidad />
          <MunecoDeNieve />
        </LienzoSvg>
      </Capa>
      {completo && (
        <>
          <div className="ne-fugaz" data-fugaz="" />
          <div className="ne-trineo" data-trineo=""><Trineo clase="ne-trineo-svg" /></div>
        </>
      )}
    </div>
  );
}

const azarCielo = aleatorio(17);

/** Estrellas fijas del cielo alto, repartidas en dos grupos que titilan a destiempo. */
const ESTRELLAS = Array.from({ length: 70 }, (_, i) => ({
  x: Math.round(azarCielo() * 1600),
  y: Math.round(azarCielo() * 430),
  r: Math.round((0.8 + azarCielo() * 1.5) * 10) / 10,
  brillo: Math.round((0.5 + azarCielo() * 0.5) * 100) / 100,
  grupo: i % 2,
}));

/** Cielo: degradado, brillo del horizonte, estrellas, sol y luna. Todo lo anima el reloj, nada por cuadro. */
function Cielo() {
  return (
    <LienzoSvg>
      <defs>
        <linearGradient id="ne-g-cielo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--cielo-arriba, #a6cbe9)" />
          <stop offset="0.72" stopColor="var(--cielo-abajo, #eef5fb)" />
        </linearGradient>
        <linearGradient id="ne-g-horizonte" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffb48a" stopOpacity="0" />
          <stop offset="0.6" stopColor="#ffb48a" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffb48a" stopOpacity="0" />
        </linearGradient>
        <DefsNavidad />
      </defs>
      <rect id="ne-cielo" width="1600" height="900" fill="url(#ne-g-cielo)" />
      <rect id="ne-horizonte" y="420" width="1600" height="200" fill="url(#ne-g-horizonte)" style={{ opacity: "var(--calidez, 0)" }} />
      <g id="ne-estrellas" style={{ opacity: "var(--estrellas, 0)" }}>
        {[0, 1].map((grupo) => (
          <g key={grupo} data-brillo={grupo}>
            {ESTRELLAS.filter((e) => e.grupo === grupo).map((e) => (
              <circle key={`${e.x}-${e.y}`} cx={e.x} cy={e.y} r={e.r} fill="#ffffff" opacity={e.brillo} />
            ))}
          </g>
        ))}
      </g>
      <g data-astro="sol" style={{ opacity: "var(--sol-visible, 0)" }}>
        <circle r="150" fill="url(#ne-g-sol)" />
        <circle r="34" fill="var(--ne-sol-color)" />
      </g>
      <g data-astro="luna" style={{ opacity: "var(--luna-visible, 0)" }}>
        <circle r="120" fill="url(#ne-g-luna)" />
        <circle r="30" fill="#eef3ff" />
        <circle cx="-9" cy="-6" r="6" fill="#d3dcf2" />
        <circle cx="10" cy="9" r="4.4" fill="#d3dcf2" />
        <circle cx="7" cy="-13" r="2.8" fill="#d3dcf2" />
      </g>
    </LienzoSvg>
  );
}

/** Aurora boreal: cortinas verdes y violetas que aparecen con las estrellas y respiran despacio. */
function Aurora() {
  return (
    <div className="ne-aurora-caja">
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" focusable="false" aria-hidden className="ne-aurora">
        <path d="M-40 330 Q200 120 420 250 T820 190 T1240 260 T1640 150 L1640 420 Q1380 330 1100 410 T560 380 T-40 440 Z" fill="url(#ne-g-aurora)" />
        <path d="M-40 380 Q260 210 560 320 T1080 250 T1640 330 L1640 470 Q1300 400 960 470 T300 440 T-40 490 Z" fill="url(#ne-g-aurora)" opacity="0.6" />
      </svg>
    </div>
  );
}

/** Cantidad de bocanadas de humo y su espaciado (s) a lo largo del ciclo. */
const BOCANADAS = 4;
const CICLO_DEL_HUMO_S = 8;

/** Humo de la chimenea de la casa grande: bocanadas que suben y se esfuman (CSS puro, en el compositor). */
function HumoDeChimenea() {
  return (
    <div
      className="ne-humo"
      data-humo=""
      style={{ left: `${CHIMENEA_GRANDE.izquierda.toFixed(2)}%`, top: `${CHIMENEA_GRANDE.arriba.toFixed(2)}%` }}
    >
      {Array.from({ length: BOCANADAS }, (_, i) => (
        <span
          key={i}
          className="ne-bocanada"
          style={{ animationDelay: `${(-i * CICLO_DEL_HUMO_S) / BOCANADAS}s`, "--lado": i % 2 === 0 ? 1 : -1 } as CSSProperties}
        />
      ))}
      {Array.from({ length: 3 }, (_, i) => <span key={`extra-${i}`} className="ne-bocanada-extra" data-humo-extra="" />)}
    </div>
  );
}
