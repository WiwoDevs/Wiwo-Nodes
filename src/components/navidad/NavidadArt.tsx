/**
 * Responsabilidad: dibujos SVG base del estilo Navidad. El elemento memorable es la guirnalda de
 *   luces del borde de arriba (bombillas tipo pera con casquillo, que titilan por capas); al pie, un
 *   árbol decorado con peso sobre una franja de nieve. Copo de nieve y luna completan la escena. Los
 *   colores salen de variables de navidad.css, así la misma escena es de día (claro) o de noche
 *   (oscuro).
 * Usado por: NavidadDecorations.tsx y NavidadGreeting.tsx (copiado de WiwoLab, components/navidad/navidad-art.tsx).
 * NO hace: posicionar ni animar (navidad.css).
 */
import type { SVGProps } from 'react';

/** Estrella de 5 puntas; (x,y)=centro, r=radio exterior. */
export function Star({ x, y, r, fill = 'var(--nv-gold)' }: { x: number; y: number; r: number; fill?: string }) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const ang = (Math.PI / 5) * i - Math.PI / 2;
    const rad = i % 2 === 0 ? r : r * 0.42;
    pts.push(`${(x + rad * Math.cos(ang)).toFixed(1)},${(y + rad * Math.sin(ang)).toFixed(1)}`);
  }
  return <polygon points={pts.join(' ')} fill={fill} />;
}

/**
 * Árbol de Navidad: cuatro niveles de follaje escalonados con borde inferior festoneado (no un
 * triángulo plano), tronco, estrella en la punta y esferas repartidas. Pensado para ir al pie,
 * anclado abajo. Las esferas llevan la clase `nv-orb` para el brillo por capas.
 */
export function ChristmasTree({ className, ...svg }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 170 240" className={className} aria-hidden {...svg}>
      {/* Tronco. */}
      <rect x="76" y="210" width="18" height="24" rx="3" fill="var(--nv-trunk)" />
      {/* Follaje: cuatro niveles, cada uno con el borde de abajo ondulado (ramas con nieve). */}
      <path d="M85 150 C72 180 58 198 40 212 Q85 224 130 212 C112 198 98 180 85 150 Z" fill="var(--nv-pine)" />
      <path d="M85 108 C74 138 62 156 48 170 Q85 182 122 170 C108 156 96 138 85 108 Z" fill="var(--nv-pine-2)" />
      <path d="M85 70 C76 98 66 114 56 128 Q85 138 114 128 C104 114 94 98 85 70 Z" fill="var(--nv-pine)" />
      <path d="M85 38 C79 62 72 78 66 90 Q85 98 104 90 C98 78 91 62 85 38 Z" fill="var(--nv-pine-2)" />
      {/* Nieve posada en el borde de cada nivel. */}
      <g fill="var(--nv-snow)" opacity="0.9">
        <path d="M66 90 Q85 98 104 90 Q85 94 66 90 Z" />
        <path d="M56 128 Q85 138 114 128 Q85 133 56 128 Z" />
        <path d="M48 170 Q85 182 122 170 Q85 175 48 170 Z" />
      </g>
      {/* Estrella de la punta (con brillo propio). */}
      <g className="nv-tree-star">
        <Star x={85} y={26} r={17} fill="var(--nv-gold)" />
      </g>
      {/* Esferas / luces. */}
      <g>
        <circle className="nv-orb" cx="74" cy="84" r="4.5" fill="var(--nv-red)" />
        <circle className="nv-orb" cx="96" cy="90" r="4.5" fill="var(--nv-gold)" />
        <circle className="nv-orb" cx="72" cy="120" r="5" fill="var(--nv-gold)" />
        <circle className="nv-orb" cx="100" cy="118" r="5" fill="var(--nv-red)" />
        <circle className="nv-orb" cx="85" cy="150" r="5" fill="var(--nv-red)" />
        <circle className="nv-orb" cx="64" cy="158" r="4.5" fill="var(--nv-gold)" />
        <circle className="nv-orb" cx="108" cy="156" r="4.5" fill="var(--nv-gold)" />
        <circle className="nv-orb" cx="76" cy="192" r="5" fill="var(--nv-gold)" />
        <circle className="nv-orb" cx="100" cy="194" r="5" fill="var(--nv-red)" />
        <circle className="nv-orb" cx="56" cy="200" r="4.5" fill="var(--nv-red)" />
        <circle className="nv-orb" cx="118" cy="198" r="4.5" fill="var(--nv-gold)" />
      </g>
    </svg>
  );
}

/** Una bombilla tipo pera (casquillo + bulbo + reflejo), proporción FIJA (no se deforma). */
export function Bulb({ color, className }: { color: string; className?: string }) {
  return (
    <svg viewBox="0 0 20 34" className={className} aria-hidden>
      {/* Casquillo. */}
      <rect x="7" y="2" width="6" height="5" rx="1.4" fill="var(--nv-cord)" />
      {/* Bulbo (pera): ancho arriba, se afina abajo. */}
      <path d="M10 33 C2 33 2 16 10 7 C18 16 18 33 10 33 Z" fill={color} />
      {/* Brillo interno + reflejo. */}
      <ellipse cx="7.6" cy="16" rx="2.2" ry="3.4" fill="#fff" opacity="0.35" />
      <circle cx="7" cy="13" r="1.4" fill="#fff" opacity="0.7" />
    </svg>
  );
}

/**
 * Guirnalda de luces para el borde de arriba. El CABLE va de fondo (navidad.css, estirable sin
 * deformar nada); aquí renderizamos las bombillas como una fila de piezas con proporción FIJA, cada
 * una colgando un poco distinto y con una fase (1..3) para titilar por capas. Repartimos muchas y el
 * flex las distribuye a cualquier ancho. `data-count` ayuda al CSS a espaciarlas.
 */
const GARLAND_BULBS = Array.from({ length: 14 }, (_, i) => ({
  color: ['var(--nv-red)', 'var(--nv-gold)', 'var(--nv-green-light)'][i % 3]!,
  ph: (i % 3) + 1,
  hang: i % 2 === 0 ? 0 : 5, // festón: pares cuelgan un poco más arriba que impares
}));

export function LightsGarland({ className }: { className?: string }) {
  return (
    <div className={`nv-garland ${className ?? ''}`} aria-hidden>
      <div className="nv-garland-cord" />
      <div className="nv-garland-bulbs">
        {GARLAND_BULBS.map((b, i) => (
          <span key={i} className={`nv-bulb nv-bulb-${b.ph}`} style={{ marginTop: b.hang }}>
            <Bulb color={b.color} className="nv-bulb-svg" />
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Casita de pueblo nevado: cuerpo con una o dos ventanas cálidas encendidas, puerta, techo a dos
 * aguas con nieve encima y chimenea. `warm` = color de la luz de las ventanas (se ve de día y, sobre
 * todo, de noche). Variantes de forma por `tall` (casa alta y angosta) para dar variedad al pueblo.
 */
export function Cabin({ className, tall = false, ...svg }: { tall?: boolean } & SVGProps<SVGSVGElement>) {
  if (tall) {
    return (
      <svg viewBox="0 0 70 90" className={className} aria-hidden {...svg}>
        {/* Cuerpo. */}
        <rect x="16" y="40" width="38" height="46" rx="2" fill="var(--nv-house)" />
        {/* Techo a dos aguas. */}
        <path d="M10 44 L35 20 L60 44 Z" fill="var(--nv-roof)" />
        {/* Nieve en el techo. */}
        <path d="M10 44 L35 20 L60 44 C50 41 44 44 35 42 C27 44 20 41 10 44 Z" fill="var(--nv-snow)" />
        {/* Chimenea. */}
        <rect x="46" y="26" width="7" height="12" fill="var(--nv-roof)" />
        <rect x="45" y="25" width="9" height="3" rx="1" fill="var(--nv-snow)" />
        {/* Ventanas cálidas (dos pisos). */}
        <rect x="24" y="48" width="9" height="10" rx="1" fill="var(--nv-warm)" />
        <rect x="38" y="48" width="9" height="10" rx="1" fill="var(--nv-warm)" />
        <rect x="24" y="64" width="9" height="10" rx="1" fill="var(--nv-warm)" />
        {/* Puerta. */}
        <rect x="38" y="66" width="10" height="20" rx="1" fill="var(--nv-door)" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 90 70" className={className} aria-hidden {...svg}>
      {/* Cuerpo. */}
      <rect x="14" y="34" width="62" height="34" rx="2" fill="var(--nv-house)" />
      {/* Techo a dos aguas. */}
      <path d="M8 38 L45 14 L82 38 Z" fill="var(--nv-roof)" />
      {/* Nieve sobre el techo. */}
      <path d="M8 38 L45 14 L82 38 C68 34 58 38 45 36 C33 38 22 34 8 38 Z" fill="var(--nv-snow)" />
      {/* Chimenea con nieve. */}
      <rect x="60" y="20" width="8" height="13" fill="var(--nv-roof)" />
      <rect x="59" y="19" width="10" height="3" rx="1" fill="var(--nv-snow)" />
      {/* Ventanas cálidas. */}
      <rect x="22" y="42" width="12" height="11" rx="1" fill="var(--nv-warm)" />
      <rect x="56" y="42" width="12" height="11" rx="1" fill="var(--nv-warm)" />
      {/* Puerta. */}
      <rect x="40" y="48" width="12" height="20" rx="1" fill="var(--nv-door)" />
      <circle cx="49" cy="58" r="1" fill="var(--nv-gold)" />
    </svg>
  );
}

/** Pino de bosque nevado (tres niveles con nieve en los hombros), para el pueblito. */
export function SnowyPine({ className, ...svg }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 70 110" className={className} aria-hidden {...svg}>
      <rect x="31" y="96" width="8" height="12" rx="2" fill="var(--nv-trunk)" />
      <path d="M35 64 L58 100 L12 100 Z" fill="var(--nv-pine)" />
      <path d="M35 40 L52 72 L18 72 Z" fill="var(--nv-pine-2)" />
      <path d="M35 18 L48 46 L22 46 Z" fill="var(--nv-pine)" />
      <g fill="var(--nv-snow)" opacity="0.92">
        <path d="M22 46 L48 46 L43 42 C39 45 31 45 27 42 Z" />
        <path d="M18 72 L52 72 L46 68 C40 71 30 71 24 68 Z" />
        <path d="M12 100 L58 100 L51 96 C43 99 27 99 19 96 Z" />
      </g>
    </svg>
  );
}

/** Copo de nieve (6 brazos) para los que caen; el color/tamaño/caída los pone el CSS. */
export function Snowflake({ className, ...svg }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden {...svg}>
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        {[0, 60, 120].map((deg) => (
          <g key={deg} transform={`rotate(${deg} 12 12)`}>
            <line x1="12" y1="3" x2="12" y2="21" />
            <line x1="12" y1="6.5" x2="9.2" y2="4" />
            <line x1="12" y1="6.5" x2="14.8" y2="4" />
            <line x1="12" y1="17.5" x2="9.2" y2="20" />
            <line x1="12" y1="17.5" x2="14.8" y2="20" />
          </g>
        ))}
      </g>
    </svg>
  );
}

/** Franja de nieve en el piso, a todo el ancho (ancla la escena, discreta). */
export function SnowGround({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 44" preserveAspectRatio="none" className={className} aria-hidden>
      <path d="M0 44 L0 24 C50 16 96 22 150 24 C210 26 258 18 310 22 C314 22 318 22 320 22 L320 44 Z"
        fill="var(--nv-snow-back)" />
      <path d="M0 44 L0 20 C40 12 74 14 110 20 C150 26 186 12 226 16 C266 20 296 24 320 18 L320 44 Z"
        fill="var(--nv-snow)" />
    </svg>
  );
}

/** Cordillera lejana nevada (silueta en dos capas, para dar profundidad al fondo). */
export function FarMountains({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 90" preserveAspectRatio="none" className={className} aria-hidden>
      {/* Cumbres de atrás (más claras/tenues). */}
      <path d="M0 90 L0 56 L42 30 L74 50 L110 22 L150 48 L190 26 L232 50 L270 30 L320 54 L320 90 Z"
        fill="var(--nv-mtn-back)" />
      {/* Cumbres del frente + nieve en las puntas. */}
      <path d="M0 90 L0 66 L40 44 L70 60 L104 36 L140 60 L178 40 L220 62 L262 44 L300 62 L320 58 L320 90 Z"
        fill="var(--nv-mtn)" />
      <g fill="var(--nv-snow)" opacity="0.85">
        <path d="M104 36 L114 48 L94 48 Z" />
        <path d="M178 40 L188 52 L168 52 Z" />
        <path d="M40 44 L49 55 L31 55 Z" />
        <path d="M262 44 L271 55 L253 55 Z" />
      </g>
    </svg>
  );
}

/** Un reno en silueta de perfil (mira a la derecha): cuerpo alargado, cuello, astas y patas al trote. */
function Reindeer({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 0)`} fill="var(--nv-silhouette)">
      {/* Cuerpo. */}
      <ellipse cx="16" cy="18" rx="14" ry="6.5" />
      {/* Pecho/ancas más marcados. */}
      <path d="M4 18 C2 12 8 12 10 16 Z M28 16 C32 13 32 20 28 20 Z" />
      {/* Cuello + cabeza. */}
      <path d="M26 14 C30 9 32 5 34 3 C36 1 39 2 38 5 C37 9 35 12 32 16 C30 19 26 18 26 14 Z" />
      <path d="M35 3 C39 1 42 3 40 6 C39 8 36 7 34 5 Z" />
      {/* Orejas + astas. */}
      <path d="M36 2 L38 -6 M38 -6 L35 -8 M38 -6 L42 -7 M32 3 L30 -4 M30 -4 L27 -5 M30 -4 L33 -6"
        stroke="var(--nv-silhouette)" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      {/* Patas al trote. */}
      <path d="M8 23 L4 33 M13 23 L13 33 M21 23 L25 33 M25 23 L21 32"
        stroke="var(--nv-silhouette)" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      {/* Cola. */}
      <path d="M3 14 C-1 13 -2 17 2 18 Z" />
    </g>
  );
}

/**
 * Trineo de Santa tirado por dos renos, en silueta, visto de perfil (mira a la derecha). Cruza el
 * cielo por CSS. El trineo va atrás (izquierda) y los renos tiran hacia adelante (derecha).
 */
export function SleighReindeer({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 210 56" className={className} aria-hidden>
      {/* Trineo con Santa y saco (izquierda). */}
      <g fill="var(--nv-silhouette)" transform="translate(4 18)">
        {/* Patín curvo. */}
        <path d="M2 30 C-3 30 -3 24 4 24 L46 24 C50 24 50 30 46 30 Z" />
        {/* Cuerpo del trineo, respaldo alto atrás. */}
        <path d="M6 24 L6 12 C6 7 9 5 15 5 L42 5 C46 5 46 9 42 11 L14 11 L14 24 Z" />
        {/* Saco de regalos. */}
        <path d="M8 11 C8 1 24 1 26 11 Z" />
        {/* Santa (cuerpo + cabeza + gorro). */}
        <path d="M28 11 C28 3 38 3 38 11 Z" />
        <circle cx="33" cy="3" r="3.6" />
        <path d="M30 -0.5 L37 -0.5 L34 -4 Z" />
      </g>
      {/* Riendas del trineo a los renos. */}
      <path d="M52 30 C74 24 96 23 114 23 C140 23 166 23 184 23"
        stroke="var(--nv-silhouette)" strokeWidth="1.3" fill="none" />
      {/* Dos renos tirando (el delantero más a la derecha). */}
      <Reindeer x={118} />
      <Reindeer x={158} />
    </svg>
  );
}

/** Luna llena de la nochebuena. */
export function NavidadMoon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      <defs>
        <radialGradient id="nv-moon-fill" cx="40%" cy="38%" r="66%">
          <stop offset="0%" stopColor="#FBF4E2" />
          <stop offset="100%" stopColor="#D9CBA6" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="40" fill="url(#nv-moon-fill)" />
      <circle cx="40" cy="42" r="6" fill="#C9B98E" opacity="0.5" />
      <circle cx="62" cy="58" r="8" fill="#C9B98E" opacity="0.4" />
      <circle cx="60" cy="36" r="3.5" fill="#C9B98E" opacity="0.45" />
    </svg>
  );
}
