/**
 * Responsabilidad: escena de invierno de Navidad sobre el área de contenido, en capas con
 *   profundidad (como un lobby): cielo con aurora boreal y estrellas → cordillera lejana → trineo que
 *   cruza → pueblito nevado con humo de chimeneas → nieve cayendo y destellos. Arriba, la guirnalda
 *   de luces. No captura clics; el contenido de la app va por encima y legible.
 * Usado por: NavidadTheme.tsx (copiado de WiwoLab, components/navidad/navidad-decorations.tsx).
 * NO hace: decidir si el estilo está activo ni los colores (navidad.css, según claro u oscuro).
 */
import type { CSSProperties } from 'react';
import {
  Cabin, ChristmasTree, FarMountains, LightsGarland, NavidadMoon,
  SleighReindeer, SnowGround, Snowflake, SnowyPine,
} from './NavidadArt';

/** Copos que caen (AMBIENTE). Spec motion-design: ~10-20, caída lenta, deriva ±10-20px, op 30-70%. */
const FLAKES: { x: number; size: number; duration: number; delay: number; drift: number; spin: number; opacity: number }[] = [
  { x: 5, size: 13, duration: 14, delay: -2, drift: 24, spin: 0.6, opacity: 0.55 },
  { x: 15, size: 9, duration: 18, delay: -9, drift: -18, spin: -0.8, opacity: 0.4 },
  { x: 24, size: 15, duration: 16, delay: -5, drift: 28, spin: 0.7, opacity: 0.6 },
  { x: 36, size: 8, duration: 20, delay: -13, drift: -20, spin: -0.6, opacity: 0.38 },
  { x: 45, size: 12, duration: 15, delay: -7, drift: 20, spin: 0.9, opacity: 0.55 },
  { x: 55, size: 10, duration: 19, delay: -3, drift: -24, spin: -0.7, opacity: 0.45 },
  { x: 64, size: 14, duration: 17, delay: -11, drift: 26, spin: 0.6, opacity: 0.58 },
  { x: 74, size: 9, duration: 21, delay: -6, drift: -16, spin: -0.9, opacity: 0.4 },
  { x: 83, size: 13, duration: 15, delay: -15, drift: 22, spin: 0.7, opacity: 0.55 },
  { x: 92, size: 10, duration: 18, delay: -4, drift: -22, spin: -0.6, opacity: 0.45 },
  { x: 97, size: 11, duration: 16, delay: -10, drift: 18, spin: 0.8, opacity: 0.5 },
];

/** Destellos/brillos sobre la escena (sparkle): posición (% ancho / % alto), tamaño, ritmo. */
const SPARKLES = [
  { x: 14, y: 70, size: 5, dur: 2.6, delay: -0.4 },
  { x: 33, y: 82, size: 4, dur: 3.1, delay: -1.6 },
  { x: 52, y: 66, size: 6, dur: 2.3, delay: -0.9 },
  { x: 68, y: 86, size: 4, dur: 3.4, delay: -2.1 },
  { x: 81, y: 72, size: 5, dur: 2.8, delay: -1.2 },
  { x: 90, y: 88, size: 4, dur: 3.0, delay: -0.3 },
  { x: 25, y: 60, size: 4, dur: 3.3, delay: -2.4 },
  { x: 60, y: 90, size: 5, dur: 2.5, delay: -1.8 },
] as const;

/** Estrellas del cielo (sparkle tenue): posición (% ancho / % alto), tamaño, ritmo. */
const STARS = [
  { x: 8, y: 8, size: 2, dur: 4, delay: -1 },
  { x: 20, y: 16, size: 1.5, dur: 5.5, delay: -3 },
  { x: 34, y: 7, size: 2.5, dur: 4.8, delay: -2 },
  { x: 48, y: 14, size: 1.5, dur: 6, delay: -4 },
  { x: 60, y: 9, size: 2, dur: 5, delay: -1.5 },
  { x: 72, y: 17, size: 1.5, dur: 5.8, delay: -3.5 },
  { x: 84, y: 10, size: 2.5, dur: 4.6, delay: -2.5 },
  { x: 93, y: 18, size: 1.5, dur: 6.2, delay: -0.5 },
] as const;

/** Casitas del pueblo que echan humo (índice en orden de montaje). */
const CHIMNEYS = [
  { x: 27, delay: 0 },
  { x: 59, delay: -4 },
  { x: 77, delay: -8 },
] as const;

export function NavidadDecorations() {
  return (
    <div className="nv-decor" aria-hidden>
      {/* ── Cielo: aurora boreal + estrellas + luna (noche) ── */}
      <div className="nv-sky">
        <div className="nv-aurora" />
        <div className="nv-aurora nv-aurora-2" />
        <div className="nv-night">
          <NavidadMoon className="nv-moon" />
          {STARS.map((s) => (
            <span key={s.x} className="nv-star"
              style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.size, height: s.size, animationDuration: `${s.dur}s`, animationDelay: `${s.delay}s` }} />
          ))}
        </div>
      </div>

      {/* ── Cordillera lejana (fondo) ── */}
      <FarMountains className="nv-mountains" />

      {/* ── Trineo que cruza el cielo cada tanto ── */}
      <div className="nv-sleigh">
        <SleighReindeer className="nv-sleigh-svg" />
      </div>

      {/* ── Protagonista: guirnalda de luces arriba ── */}
      <LightsGarland className="nv-garland" />

      {/* ── Nieve cayendo (ambiente) ── */}
      <div className="nv-snowfall">
        {FLAKES.map((f) => (
          <Snowflake key={f.x} className="nv-flake"
            style={{ left: `${f.x}%`, width: f.size, height: f.size, opacity: f.opacity,
              ['--nv-drift' as string]: `${f.drift}px`, ['--nv-spin' as string]: `${f.spin}turn`,
              animationDuration: `${f.duration}s`, animationDelay: `${f.delay}s` } as CSSProperties} />
        ))}
      </div>

      {/* ── Pie: pueblito nevado + árbol decorado sobre la nieve ── */}
      <div className="nv-ground">
        <SnowyPine className="nv-village-item nv-village-back" style={{ left: '20%', ['--nv-item-scale' as string]: 0.6 } as CSSProperties} />
        <Cabin className="nv-village-item nv-village-back" style={{ left: '27%', ['--nv-item-scale' as string]: 0.7 } as CSSProperties} />
        <SnowyPine className="nv-village-item" style={{ left: '38%', ['--nv-item-scale' as string]: 0.8 } as CSSProperties} />
        <Cabin tall className="nv-village-item" style={{ left: '47%', ['--nv-item-scale' as string]: 0.9 } as CSSProperties} />
        <Cabin className="nv-village-item" style={{ left: '59%', ['--nv-item-scale' as string]: 1 } as CSSProperties} />
        <SnowyPine className="nv-village-item nv-village-back" style={{ left: '70%', ['--nv-item-scale' as string]: 0.7 } as CSSProperties} />
        <Cabin tall className="nv-village-item" style={{ left: '77%', ['--nv-item-scale' as string]: 0.85 } as CSSProperties} />
        <SnowyPine className="nv-village-item" style={{ left: '89%', ['--nv-item-scale' as string]: 0.95 } as CSSProperties} />

        {/* Humo de las chimeneas. */}
        {CHIMNEYS.map((c) => (
          <div key={c.x} className="nv-smoke" style={{ left: `${c.x}%`, animationDelay: `${c.delay}s` }}>
            <span /><span /><span />
          </div>
        ))}

        <ChristmasTree className="nv-tree" />
        <SnowGround className="nv-snowground" />
      </div>

      {/* ── Destellos sobre la escena ── */}
      <div className="nv-sparkles">
        {SPARKLES.map((s) => (
          <span key={`${s.x}-${s.y}`} className="nv-sparkle"
            style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.size, height: s.size, animationDuration: `${s.dur}s`, animationDelay: `${s.delay}s` }} />
        ))}
      </div>
    </div>
  );
}
