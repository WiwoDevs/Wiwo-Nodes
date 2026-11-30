/**
 * Responsabilidad: aviso de bienvenida del estilo Navidad a pantalla completa. Al abrir corre una
 *   sola secuencia orquestada: el cielo aparece, la guirnalda "enciende" en cascada, la estrella del
 *   árbol hace un pop y el texto entra. Le pregunta a la persona si quiere activar el estilo o
 *   quedarse con el predeterminado (dos botones). Se cierra con Escape o tocando el fondo.
 * Usado por: NavidadTheme.tsx, que decide cuándo mostrarlo (copiado de WiwoLab, components/navidad/navidad-greeting.tsx).
 * NO hace: decidir cuándo aparece, recordar la decisión ni aplicar el estilo.
 */
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Cabin, ChristmasTree, FarMountains, LightsGarland, NavidadMoon, SnowGround, Snowflake, SnowyPine } from './NavidadArt';

/** Cuánto dura el fundido de salida. */
const LEAVE_MS = 500;

/** Copos del aviso (algo más que en el decorado, para que se sienta la nevada). */
const FLAKES = [
  { x: 8, size: 15, duration: 13, delay: -2, drift: 28 },
  { x: 22, size: 10, duration: 17, delay: -8, drift: -22 },
  { x: 35, size: 17, duration: 15, delay: -5, drift: 32 },
  { x: 48, size: 9, duration: 19, delay: -12, drift: -26 },
  { x: 60, size: 14, duration: 14, delay: -6, drift: 24 },
  { x: 72, size: 11, duration: 18, delay: -3, drift: -30 },
  { x: 84, size: 16, duration: 16, delay: -10, drift: 28 },
  { x: 93, size: 10, duration: 20, delay: -7, drift: -20 },
];

/**
 * @param onActivate     La persona eligió ver el estilo Navidad.
 * @param onKeepDefault  La persona eligió quedarse con el predeterminado (o cerró el aviso).
 */
export function NavidadGreeting({ onActivate, onKeepDefault }: { onActivate: () => void; onKeepDefault: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const [pending, setPending] = useState<null | (() => void)>(null);

  const dismiss = useCallback((after: () => void) => {
    setPending(() => after);
    setLeaving(true);
  }, []);
  const keep = useCallback(() => dismiss(onKeepDefault), [dismiss, onKeepDefault]);
  const activate = useCallback(() => dismiss(onActivate), [dismiss, onActivate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') keep();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keep]);

  useEffect(() => {
    if (!leaving || !pending) return;
    const timer = window.setTimeout(pending, LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, pending]);

  return (
    <div className={`nv-greeting ${leaving ? 'nv-leaving' : ''}`} role="dialog" aria-modal="true" aria-label="Estilo Navidad" onClick={keep}>
      <div className="nv-greeting-bg" aria-hidden />
      {/* Cielo: aurora + estrellas + luna (noche). */}
      <div className="nv-sky" aria-hidden>
        <div className="nv-aurora" />
        <div className="nv-aurora nv-aurora-2" />
        <div className="nv-night">
          <NavidadMoon className="nv-moon" />
        </div>
      </div>
      {/* Cordillera lejana. */}
      <FarMountains className="nv-mountains" />
      <LightsGarland className="nv-garland" />
      {/* Nieve. */}
      <div className="nv-snowfall" aria-hidden>
        {FLAKES.map((f) => (
          <Snowflake
            key={f.x}
            className="nv-flake"
            style={{ left: `${f.x}%`, width: f.size, height: f.size, ['--nv-drift' as string]: `${f.drift}px`, animationDuration: `${f.duration}s`, animationDelay: `${f.delay}s` } as CSSProperties}
          />
        ))}
      </div>
      {/* Pie del aviso: pueblito nevado + árbol decorado sobre la franja de nieve. */}
      <div className="nv-greeting-scene" aria-hidden>
        <SnowyPine className="nv-village-item nv-village-back" style={{ left: '30%', ['--nv-item-scale' as string]: 0.7 } as CSSProperties} />
        <Cabin className="nv-village-item nv-village-back" style={{ left: '40%', ['--nv-item-scale' as string]: 0.8 } as CSSProperties} />
        <Cabin tall className="nv-village-item" style={{ left: '58%', ['--nv-item-scale' as string]: 1 } as CSSProperties} />
        <SnowyPine className="nv-village-item" style={{ left: '72%', ['--nv-item-scale' as string]: 0.9 } as CSSProperties} />
        <Cabin className="nv-village-item" style={{ left: '84%', ['--nv-item-scale' as string]: 0.85 } as CSSProperties} />
        <ChristmasTree className="nv-tree" />
        <SnowGround className="nv-snowground" />
      </div>
      <div className="nv-greeting-veil" aria-hidden />
      {/* stopPropagation: tocar los botones no cuenta como "tocar el fondo". */}
      <div className="nv-greeting-center" onClick={(e) => e.stopPropagation()}>
        <p className="nv-greeting-title">Feliz Navidad</p>
        <div className="nv-greeting-actions">
          <button type="button" className="nv-greeting-btn nv-greeting-btn-primary" onClick={activate}>
            🎄 Activar Navidad
          </button>
          <button type="button" className="nv-greeting-btn nv-greeting-btn-ghost" onClick={keep}>
            Usar estilo predeterminado
          </button>
        </div>
      </div>
    </div>
  );
}
