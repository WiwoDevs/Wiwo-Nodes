import type { CSSProperties } from "react";
import { aleatorio } from "./lienzo";

/**
 * Arte de la escena de Navidad, todo en el lienzo de 1600 x 900 de `EscenaNavidad`: cordillera
 * nevada, bosque de pinos, pueblito, árbol de Navidad, muñeco de nieve y los animalitos de los
 * eventos. Los colores son `var(--ne-*)` (la paleta de la escena, que el cielo oscurece de noche) y
 * las luces de colores son literales: lo que brilla no se apaga con la hora.
 *
 * Los `<symbol>` (pino, casita) se declaran una vez en `DefsNavidad` y se usan con `<use href>`; el
 * `<use>` hereda las variables CSS de su raíz, por eso la paleta llega adentro.
 */

/** Opacidad de las luces encendidas del pueblo: se prenden en cuanto oscurece. */
export const OPACIDAD_DE_VENTANA = "min(1, calc(var(--oscuridad, 0) * 1.8))";
/** Opacidad de los halos de luz: solo de noche. */
export const OPACIDAD_DE_HALO = "min(1, calc(var(--oscuridad, 0) * 1.4))";

const COLOR_ESTRELLA = "#fff2a8";
const LUCES = { rojo: "#ff5a66", dorado: "#ffd34e", azul: "#5aa8ff", verde: "#5be08f" };

/** Definiciones compartidas: degradados de halo, el pino y la casita. Va en el `<defs>` del primer `<svg>`. */
export function DefsNavidad() {
  return (
    <>
      <radialGradient id="ne-g-halo">
        <stop offset="0" stopColor="#ffe9a8" stopOpacity="0.9" />
        <stop offset="1" stopColor="#ffe9a8" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="ne-g-luna">
        <stop offset="0" stopColor="#dfe9ff" stopOpacity="0.55" />
        <stop offset="1" stopColor="#dfe9ff" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="ne-g-sol">
        <stop offset="0" stopColor="var(--ne-sol-color)" stopOpacity="0.85" />
        <stop offset="1" stopColor="var(--ne-sol-color)" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="ne-g-aurora" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#7cf3c0" stopOpacity="0" />
        <stop offset="0.45" stopColor="#7cf3c0" stopOpacity="0.55" />
        <stop offset="0.8" stopColor="#9a8cff" stopOpacity="0.28" />
        <stop offset="1" stopColor="#9a8cff" stopOpacity="0" />
      </linearGradient>
      <symbol id="ne-pino" viewBox="0 0 60 100" overflow="visible">
        <rect x="26" y="84" width="8" height="14" fill="var(--ne-tronco)" />
        <path d="M30 46 L56 88 L4 88 Z" fill="var(--ne-pino, var(--ne-bosque))" />
        <path d="M30 24 L52 64 L8 64 Z" fill="var(--ne-pino, var(--ne-bosque))" />
        <path d="M30 2 L47 40 L13 40 Z" fill="var(--ne-pino, var(--ne-bosque))" />
        <path d="M30 2 L38 20 L33 17 L30 23 L27 17 L22 20 Z" fill="var(--ne-pino-nieve)" />
        <path d="M30 24 L41 47 L35 43 L30 49 L25 43 L19 47 Z" fill="var(--ne-pino-nieve)" opacity="0.9" />
        <path d="M30 46 L45 72 L38 68 L30 75 L22 68 L15 72 Z" fill="var(--ne-pino-nieve)" opacity="0.85" />
      </symbol>
      <symbol id="ne-casita" viewBox="0 0 120 110" overflow="visible">
        <rect x="86" y="14" width="14" height="30" fill="var(--ne-chimenea)" />
        <rect x="84" y="10" width="18" height="7" rx="2" fill="var(--ne-techo-nieve)" />
        <rect x="10" y="50" width="100" height="58" fill="var(--ne-casa-pared)" />
        <rect x="10" y="98" width="100" height="10" fill="var(--ne-casa-pared-oscura)" />
        <path d="M0 54 L60 8 L120 54 Z" fill="var(--ne-techo)" />
        <path d="M0 54 L60 8 L120 54 L112 54 L60 16 L8 54 Z" fill="var(--ne-techo-nieve)" />
        <rect x="50" y="72" width="20" height="36" rx="2" fill="var(--ne-puerta)" />
        <rect x="20" y="64" width="22" height="22" rx="2" fill="var(--ne-ventana-fria)" stroke="var(--ne-ventana-marco)" strokeWidth="3" />
        <rect x="78" y="64" width="22" height="22" rx="2" fill="var(--ne-ventana-fria)" stroke="var(--ne-ventana-marco)" strokeWidth="3" />
        <rect x="20" y="64" width="22" height="22" rx="2" fill="#ffd27a" style={{ opacity: OPACIDAD_DE_VENTANA }} />
        <rect x="78" y="64" width="22" height="22" rx="2" fill="#ffd27a" style={{ opacity: OPACIDAD_DE_VENTANA }} />
      </symbol>
    </>
  );
}

/** Picos de una cordillera y de sus casquetes de nieve. */
function Cumbres({ picos, base, relleno }: {
  picos: ReadonlyArray<readonly [number, number]>;
  base: number;
  relleno: string;
}) {
  const perfil = picos.map(([x, y]) => `L${x} ${y}`).join(" ");
  const primero = picos[0];
  const ultimo = picos[picos.length - 1];
  if (!primero || !ultimo) return null;
  const casquete = ([x, y]: readonly [number, number], ancho: number) => (
    `M${x} ${y} L${x - ancho} ${y + ancho * 1.15} L${x - ancho * 0.4} ${y + ancho * 0.95} L${x} ${y + ancho * 1.4} L${x + ancho * 0.4} ${y + ancho * 0.95} L${x + ancho} ${y + ancho * 1.15} Z`
  );
  return (
    <>
      <path d={`M${primero[0]} ${base} ${perfil} L${ultimo[0]} ${base} Z`} fill={relleno} />
      {picos.filter(([, y]) => y < base - 140).map(pico => (
        <path key={`${pico[0]}-${pico[1]}`} d={casquete(pico, 46)} fill="var(--ne-cumbre)" opacity="0.95" />
      ))}
    </>
  );
}

const CORDILLERA_LEJANA: ReadonlyArray<readonly [number, number]> = [
  [-20, 470], [120, 400], [210, 440], [330, 320], [440, 420], [520, 380], [650, 290], [780, 410],
  [860, 370], [990, 300], [1120, 420], [1220, 380], [1340, 306], [1470, 400], [1620, 340]
];

const CORDILLERA_CERCANA: ReadonlyArray<readonly [number, number]> = [
  [-20, 490], [150, 420], [260, 490], [400, 396], [540, 500], [700, 440], [820, 520],
  [960, 426], [1100, 510], [1250, 416], [1400, 500], [1500, 446], [1620, 490]
];

/** Las dos hileras de montañas con cumbres nevadas, de la más lejana a la más cercana. */
export function Cordillera() {
  return (
    <>
      <Cumbres picos={CORDILLERA_LEJANA} base={560} relleno="var(--ne-cordillera-lejos)" />
      <Cumbres picos={CORDILLERA_CERCANA} base={620} relleno="var(--ne-cordillera-cerca)" />
    </>
  );
}

const azarBosque = aleatorio(31);

/** Pinos del bosque: posición, tamaño y tono, de lejos a cerca. */
const PINOS = Array.from({ length: 52 }, () => {
  const y = 560 + Math.round(azarBosque() * 82);
  const escala = 0.55 + ((y - 560) / 82) * 0.6 + azarBosque() * 0.18;
  return {
    x: Math.round(azarBosque() * 1640 - 20),
    y,
    ancho: Math.round(54 * escala),
    alto: Math.round(98 * escala),
    oscuro: azarBosque() < 0.5
  };
}).sort((a, b) => a.y - b.y);

/** Colina nevada con el bosque de pinos encima. */
export function Bosque() {
  return (
    <>
      <path d="M-20 662 Q300 590 700 628 T1400 614 T1640 606 L1640 720 L-20 720 Z" fill="var(--ne-colina-bosque)" />
      {PINOS.map(p => (
        <use
          key={`${p.x}-${p.y}`}
          href="#ne-pino"
          x={p.x - p.ancho / 2}
          y={p.y - p.alto + 18}
          width={p.ancho}
          height={p.alto}
          style={{ "--ne-pino": p.oscuro ? "var(--ne-bosque-oscuro)" : "var(--ne-bosque)" } as CSSProperties}
        />
      ))}
    </>
  );
}

/** Casitas del pueblo (todas menos la grande): posición del vértice superior izquierdo y escala. */
const CASITAS: ReadonlyArray<readonly [number, number, number]> = [
  [150, 628, 0.8], [330, 640, 0.95], [520, 622, 0.72], [700, 636, 0.88], [1330, 626, 0.8], [1490, 640, 0.92]
];

/** Posición de la casa grande (`data-huevo="casa"`) y escala; el humo de la escena se coloca sobre su chimenea. */
export const CASA_GRANDE = { x: 960, y: 548, escala: 1.5 };

/** Chimenea de la casa grande, en porcentaje del lienzo (para colocar el humo). */
export const CHIMENEA_GRANDE = {
  izquierda: ((CASA_GRANDE.x + 93 * CASA_GRANDE.escala) / 1600) * 100,
  arriba: ((CASA_GRANDE.y + 12 * CASA_GRANDE.escala) / 900) * 100
};

/** Pueblito: lomo nevado, casitas con ventanas que se encienden de noche y una casa grande clicable. */
export function Pueblo() {
  const { x, y, escala } = CASA_GRANDE;
  return (
    <>
      <path d="M-20 700 Q240 660 520 684 T1060 672 T1640 664 L1640 760 L-20 760 Z" fill="var(--ne-colina-pueblo)" />
      {CASITAS.map(([cx, cy, e]) => (
        <use key={cx} href="#ne-casita" x={cx} y={cy} width={120 * e} height={110 * e} />
      ))}
      <g id="ne-casa" data-huevo="casa" transform={`translate(${x} ${y}) scale(${escala})`}>
        <rect x="86" y="14" width="14" height="30" fill="var(--ne-chimenea)" />
        <rect x="84" y="10" width="18" height="7" rx="2" fill="var(--ne-techo-nieve)" />
        <rect x="10" y="50" width="100" height="58" fill="var(--ne-casa-pared)" />
        <rect x="10" y="98" width="100" height="10" fill="var(--ne-casa-pared-oscura)" />
        <path d="M-4 54 L60 4 L124 54 Z" fill="var(--ne-techo)" />
        <path d="M-4 54 L60 4 L124 54 L114 54 L60 14 L6 54 Z" fill="var(--ne-techo-nieve)" />
        <rect x="50" y="72" width="20" height="36" rx="2" fill="var(--ne-puerta)" />
        <circle cx="64" cy="91" r="1.8" fill="#ffd27a" />
        <g id="ne-casa-ventanas">
          <rect x="20" y="64" width="22" height="22" rx="2" fill="var(--ne-ventana-fria)" stroke="var(--ne-ventana-marco)" strokeWidth="3" />
          <rect x="78" y="64" width="22" height="22" rx="2" fill="var(--ne-ventana-fria)" stroke="var(--ne-ventana-marco)" strokeWidth="3" />
          <rect data-luz="" x="20" y="64" width="22" height="22" rx="2" fill="#ffd27a" style={{ opacity: OPACIDAD_DE_VENTANA }} />
          <rect data-luz="" x="78" y="64" width="22" height="22" rx="2" fill="#ffd27a" style={{ opacity: OPACIDAD_DE_VENTANA }} />
        </g>
        <path d="M-6 56 Q60 46 126 56 L126 60 Q60 52 -6 60 Z" fill="var(--ne-techo-nieve)" opacity="0.9" />
      </g>
    </>
  );
}

/** Montículos de nieve del primer plano. */
export function NieveDelFrente() {
  return (
    <>
      <path d="M-20 770 Q250 722 540 756 T1060 744 T1640 730 L1640 910 L-20 910 Z" fill="var(--ne-nieve)" />
      <path d="M-20 810 Q300 770 640 804 T1280 790 T1640 780 L1640 910 L-20 910 Z" fill="var(--ne-nieve-sombra)" opacity="0.55" />
      <path d="M-20 850 Q400 818 820 846 T1640 836 L1640 910 L-20 910 Z" fill="var(--ne-nieve-brillo)" />
    </>
  );
}

/** Bombillas del árbol: tres grupos que titilan a destiempo (`data-titileo`), dos por piso. */
const BOMBILLAS_DEL_ARBOL: ReadonlyArray<ReadonlyArray<readonly [number, number, string]>> = [
  [[-70, -52, LUCES.rojo], [30, -78, LUCES.dorado], [78, -38, LUCES.azul], [-24, -128, LUCES.verde], [62, -158, LUCES.rojo], [-52, -170, LUCES.azul]],
  [[-44, -82, LUCES.dorado], [66, -96, LUCES.verde], [-92, -36, LUCES.azul], [10, -188, LUCES.rojo], [-30, -228, LUCES.dorado], [36, -236, LUCES.verde]],
  [[-8, -48, LUCES.verde], [96, -30, LUCES.rojo], [-72, -118, LUCES.rojo], [40, -140, LUCES.azul], [-14, -268, LUCES.azul], [20, -214, LUCES.rojo]]
];

/** Estrella de cinco puntas centrada en el origen, de radio `r`. */
function puntosDeEstrella(r: number): string {
  return Array.from({ length: 10 }, (_, i) => {
    const radio = i % 2 === 0 ? r : r * 0.45;
    const angulo = -Math.PI / 2 + (i * Math.PI) / 5;
    return `${(Math.cos(angulo) * radio).toFixed(1)},${(Math.sin(angulo) * radio).toFixed(1)}`;
  }).join(" ");
}

/** Árbol de Navidad al pie, a la derecha: pisos nevados, bombillas, estrella y regalos (`data-huevo="arbol"`). */
export function ArbolDeNavidad() {
  return (
    <g id="ne-arbol" data-huevo="arbol" transform="translate(1340 806)">
      <ellipse cx="0" cy="8" rx="170" ry="16" fill="var(--ne-nieve-sombra)" opacity="0.7" />
      <rect x="-16" y="-34" width="32" height="46" fill="var(--ne-tronco)" />
      <g id="ne-arbol-copa">
        <path d="M0 -140 Q60 -76 128 -22 Q0 -4 -128 -22 Q-60 -76 0 -140 Z" fill="var(--ne-abeto)" />
        <path d="M0 -226 Q46 -170 104 -108 Q0 -92 -104 -108 Q-46 -170 0 -226 Z" fill="var(--ne-abeto-claro)" />
        <path d="M0 -312 Q34 -262 78 -200 Q0 -186 -78 -200 Q-34 -262 0 -312 Z" fill="var(--ne-abeto)" />
        <path d="M-128 -22 Q0 -4 128 -22 Q0 -34 -128 -22 Z" fill="var(--ne-abeto-sombra)" />
        <path d="M-104 -108 Q0 -92 104 -108 Q0 -120 -104 -108 Z" fill="var(--ne-abeto-sombra)" />
        <path d="M0 -312 Q10 -296 24 -278 Q0 -270 -24 -278 Q-10 -296 0 -312 Z" fill="var(--ne-pino-nieve)" />
        <path d="M-40 -150 Q0 -138 40 -150 Q0 -156 -40 -150 Z" fill="var(--ne-pino-nieve)" opacity="0.85" />
        <path d="M-70 -64 Q0 -50 70 -64 Q0 -74 -70 -64 Z" fill="var(--ne-pino-nieve)" opacity="0.85" />
      </g>
      <g id="ne-arbol-luces">
        {BOMBILLAS_DEL_ARBOL.map((grupo, i) => (
          <g key={i} data-titileo={i}>
            {grupo.map(([x, y, color]) => (
              <g key={`${x}-${y}`}>
                <circle cx={x} cy={y} r="13" fill={color} opacity="0.28" />
                <circle cx={x} cy={y} r="5.5" fill={color} />
              </g>
            ))}
          </g>
        ))}
      </g>
      <g id="ne-estrella" transform="translate(0 -318)">
        <circle r="46" fill="url(#ne-g-halo)" style={{ opacity: "calc(0.35 + var(--oscuridad, 0) * 0.65)" }} />
        <polygon id="ne-estrella-forma" points={puntosDeEstrella(22)} fill={COLOR_ESTRELLA} stroke="#e9b949" strokeWidth="2" strokeLinejoin="round" />
      </g>
      <g id="ne-regalos">
        <rect x="-150" y="-30" width="46" height="38" rx="3" fill="var(--ne-regalo-rojo)" />
        <rect x="-130" y="-30" width="8" height="38" fill="var(--ne-cinta)" />
        <rect x="-150" y="-16" width="46" height="8" fill="var(--ne-cinta)" />
        <rect x="-96" y="-18" width="34" height="26" rx="3" fill="var(--ne-regalo-azul)" />
        <rect x="-82" y="-18" width="6" height="26" fill="var(--ne-cinta)" />
        <rect x="92" y="-24" width="40" height="32" rx="3" fill="var(--ne-regalo-verde)" />
        <rect x="108" y="-24" width="7" height="32" fill="var(--ne-cinta)" />
        <rect x="140" y="-14" width="28" height="22" rx="3" fill="var(--ne-regalo-rojo)" />
        <rect x="151" y="-14" width="6" height="22" fill="var(--ne-cinta)" />
      </g>
    </g>
  );
}

/** Muñeco de nieve a la izquierda, con bufanda y sombrero (`data-huevo="muneco"`). */
export function MunecoDeNieve() {
  return (
    <g id="ne-muneco" data-huevo="muneco" transform="translate(300 818)">
      <ellipse cx="0" cy="6" rx="82" ry="12" fill="var(--ne-nieve-sombra)" opacity="0.75" />
      <circle cx="0" cy="-60" r="62" fill="var(--ne-muneco)" />
      <circle cx="0" cy="-148" r="46" fill="var(--ne-muneco)" />
      <circle cx="0" cy="-222" r="34" fill="var(--ne-muneco)" />
      <path d="M-62 -60 A62 62 0 0 0 40 -2 A62 62 0 0 1 -50 -22 Z" fill="var(--ne-muneco-sombra)" opacity="0.7" />
      <path d="M-46 -148 A46 46 0 0 0 28 -112 A46 46 0 0 1 -36 -126 Z" fill="var(--ne-muneco-sombra)" opacity="0.7" />
      <g id="ne-muneco-brazos" stroke="var(--ne-ramas)" strokeWidth="5" strokeLinecap="round" fill="none">
        <path d="M-44 -156 L-104 -196 M-84 -184 L-98 -210" />
        <path d="M44 -156 L100 -126 M82 -138 L98 -112" />
      </g>
      <path d="M-38 -190 Q0 -176 38 -190 L38 -176 Q0 -162 -38 -176 Z" fill="var(--ne-bufanda)" />
      <path d="M20 -182 L34 -150 L48 -154 L38 -184 Z" fill="var(--ne-bufanda)" />
      <path d="M26 -170 L40 -166" stroke="var(--ne-bufanda-b)" strokeWidth="4" />
      <path d="M-6 -224 L36 -216 L-4 -208 Z" fill="var(--ne-nariz)" />
      <circle cx="-12" cy="-232" r="3.4" fill="var(--ne-carbon)" />
      <circle cx="12" cy="-232" r="3.4" fill="var(--ne-carbon)" />
      <g fill="var(--ne-carbon)">
        <circle cx="-12" cy="-206" r="2.4" />
        <circle cx="-4" cy="-201" r="2.4" />
        <circle cx="6" cy="-201" r="2.4" />
        <circle cx="0" cy="-130" r="3.6" />
        <circle cx="0" cy="-112" r="3.6" />
        <circle cx="0" cy="-70" r="4" />
        <circle cx="0" cy="-48" r="4" />
      </g>
      <g id="ne-sombrero">
        <rect x="-32" y="-260" width="64" height="9" rx="3" fill="var(--ne-sombrero)" />
        <rect x="-21" y="-304" width="42" height="48" rx="3" fill="var(--ne-sombrero)" />
        <rect x="-21" y="-272" width="42" height="9" fill="var(--ne-bufanda)" />
      </g>
    </g>
  );
}

/** Zorrito que cruza la nieve cuando no hay actividad: mira hacia la derecha; el componente lo voltea. */
export function Zorrito({ clase }: { clase?: string; }) {
  return (
    <svg viewBox="0 0 120 70" className={clase} focusable="false" aria-hidden>
      <g data-cola="">
        <path d="M18 40 Q-4 30 2 12 Q22 14 34 36 Z" fill="#e8742f" />
        <path d="M2 12 Q8 12 12 18 Q6 20 2 12 Z" fill="#fff6ec" />
      </g>
      <ellipse cx="50" cy="42" rx="30" ry="15" fill="#e8742f" />
      <path d="M30 46 Q50 56 72 46 Q60 52 30 46 Z" fill="#fff6ec" />
      <g data-pata="a"><rect x="32" y="50" width="6" height="16" rx="3" fill="#4a2f26" /></g>
      <g data-pata="b"><rect x="62" y="50" width="6" height="16" rx="3" fill="#4a2f26" /></g>
      <g data-pata="c"><rect x="42" y="52" width="6" height="14" rx="3" fill="#4a2f26" /></g>
      <path d="M70 34 Q86 20 104 30 L112 40 Q100 48 82 48 Z" fill="#e8742f" />
      <path d="M76 24 L82 8 L92 24 Z" fill="#e8742f" />
      <path d="M81 22 L83 13 L88 22 Z" fill="#4a2f26" />
      <path d="M92 40 Q104 46 112 40 Q104 50 92 44 Z" fill="#fff6ec" />
      <circle cx="112" cy="39" r="3" fill="#2a1a16" />
      <circle cx="96" cy="32" r="2.2" fill="#2a1a16" />
    </svg>
  );
}

/** Pingüino que se bambolea por la nieve: mira hacia la derecha. */
export function Pinguino({ clase }: { clase?: string; }) {
  return (
    <svg viewBox="0 0 70 100" className={clase} focusable="false" aria-hidden>
      <g data-cuerpo="">
        <ellipse cx="35" cy="56" rx="24" ry="34" fill="#243247" />
        <ellipse cx="38" cy="62" rx="15" ry="26" fill="#f4f8fc" />
        <path d="M12 52 Q2 66 8 78 Q18 70 18 56 Z" fill="#1c2738" />
        <path d="M58 52 Q68 66 62 78 Q52 70 52 56 Z" fill="#1c2738" />
        <circle cx="35" cy="26" r="17" fill="#243247" />
        <circle cx="41" cy="26" r="11" fill="#f4f8fc" />
        <circle cx="42" cy="24" r="2.6" fill="#101a28" />
        <path d="M46 28 L60 32 L46 35 Z" fill="#f2a63b" />
        <path d="M22 12 Q35 -2 50 12 L44 18 Q35 12 26 18 Z" fill="#c8323f" />
        <circle cx="35" cy="2" r="4.5" fill="#f4f8fc" />
      </g>
      <g data-pie="a"><ellipse cx="26" cy="92" rx="10" ry="4.5" fill="#f2a63b" /></g>
      <g data-pie="b"><ellipse cx="46" cy="92" rx="10" ry="4.5" fill="#f2a63b" /></g>
    </svg>
  );
}

/** Trineo con reno, mirando hacia la derecha; cruza el cielo nocturno. */
export function Trineo({ clase }: { clase?: string; }) {
  return (
    <svg viewBox="0 0 260 100" className={clase} focusable="false" aria-hidden>
      <path d="M92 60 Q140 56 186 52" stroke="#7a4a2a" strokeWidth="2.4" fill="none" />
      <path d="M96 56 Q130 44 150 38" stroke="#7a4a2a" strokeWidth="2" fill="none" />
      <path d="M118 72 L206 72 Q216 72 218 62 L220 50 Q196 54 170 52 L132 52 Q122 56 118 72 Z" fill="#c8323f" />
      <path d="M112 80 L224 80 Q236 80 236 70" stroke="#e7c36a" strokeWidth="4" strokeLinecap="round" fill="none" />
      <rect x="130" y="76" width="4" height="6" fill="#e7c36a" />
      <rect x="196" y="76" width="4" height="6" fill="#e7c36a" />
      <circle cx="170" cy="40" r="10" fill="#f4d3b6" />
      <path d="M160 36 Q170 22 182 34 L186 22 L176 24 Z" fill="#c8323f" />
      <rect x="156" y="46" width="28" height="12" rx="5" fill="#c8323f" />
      <g data-reno="">
        <ellipse cx="52" cy="54" rx="26" ry="12" fill="#8a5a3c" />
        <rect x="32" y="60" width="4" height="22" fill="#6a4228" />
        <rect x="44" y="62" width="4" height="22" fill="#6a4228" />
        <rect x="62" y="60" width="4" height="22" fill="#6a4228" />
        <rect x="72" y="58" width="4" height="22" fill="#6a4228" />
        <path d="M70 48 Q82 34 90 38 L92 48 Q82 54 70 54 Z" fill="#8a5a3c" />
        <circle cx="92" cy="40" r="4.4" fill="#ff4d58" />
        <path d="M80 36 L76 22 M80 36 L88 20 M78 28 L68 26 M84 28 L94 24" stroke="#5a3a24" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      </g>
    </svg>
  );
}
