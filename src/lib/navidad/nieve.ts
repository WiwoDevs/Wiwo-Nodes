/**
 * Motor de la nevada de Navidad (copiado de WiWO Ops): copos con deriva, viento, ráfagas y un tope de copos por nivel de
 * efectos. Sin React ni canvas: solo cuentas, para que lo ejecuten también las pruebas de Node.
 * El componente `LienzoNieve` lo dibuja.
 *
 * Coordenadas en pixeles CSS del lienzo; `y` crece hacia abajo.
 */

export type NivelDeNieve = "full" | "lite";

/** Cuantos copos admite cada nivel: la nevada de fondo, lo que suma una ráfaga y el tope total. */
export interface PresupuestoDeNieve {
  ambiente: number;
  rafaga: number;
  maximo: number;
}

export const PRESUPUESTO_POR_NIVEL: Readonly<Record<NivelDeNieve, PresupuestoDeNieve>> = {
  full: { ambiente: 80, rafaga: 36, maximo: 190 },
  lite: { ambiente: 24, rafaga: 10, maximo: 50 }
};

/** Tipo de ráfaga: la ventisca del logo, un estallido local (muñeco) o el puñado de la entrada. */
export type TipoDeRafaga = "tormenta" | "local" | "entrada";

/** Nombre del evento de `window` con el que el resto de la interfaz pide una ráfaga de nieve. */
export const EVENTO_RAFAGA_NAVIDAD = "wiwo:rafaga-navidad";

/** Lo que viaja en el evento de ráfaga; `x` e `y` (px de viewport) solo cuentan en `local`. */
export interface DetalleDeRafaga {
  tipo: TipoDeRafaga;
  x?: number;
  y?: number;
}

/**
 * Valida el `detail` de un evento de ráfaga recibido de afuera.
 *
 * @param detalle valor sin tipar
 * @returns el detalle limpio, o `null` si el tipo no existe o una ráfaga local no trae coordenadas finitas
 */
export function detalleDeRafaga(detalle: unknown): DetalleDeRafaga | null {
  if (typeof detalle !== "object" || detalle === null) return null;
  const { tipo, x, y } = detalle as Record<string, unknown>;
  if (tipo !== "tormenta" && tipo !== "local" && tipo !== "entrada") return null;
  if (tipo !== "local") return { tipo };
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { tipo, x, y };
}

/** Tope del paso de tiempo (s): tras una pausa larga la nieve no salta de golpe. */
export const DT_MAXIMO = 0.05;

/** Cuanto dura (s) un copo de ráfaga antes de apagarse. */
export const VIDA_DE_RAFAGA_S = 5;

/** Empuje inicial del viento (px/s) de una ventisca, y cuanto tarda (s) en calmarse. */
export const EMPUJE_DE_TORMENTA = 150;
export const CALMA_DE_TORMENTA_S = 2.6;

/** Un copo. `vida` es -1 en la nevada de fondo (se recicla) y los segundos restantes en una ráfaga. */
export interface Copo {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Radio en px. */
  r: number;
  fase: number;
  /** Frecuencia del vaivén (rad/s). */
  frecuencia: number;
  /** Amplitud del vaivén (px/s). */
  amplitud: number;
  /** 0 = punto suave, 1 = cristal. */
  forma: 0 | 1;
  alfa: number;
  vida: number;
}

export interface MotorDeNieve {
  readonly copos: Copo[];
  /** Viento actual (px/s), útil para inclinar el dibujo. */
  viento: () => number;
  paso: (dt: number) => void;
  rafaga: (tipo: TipoDeRafaga, x?: number, y?: number) => void;
  redimensionar: (ancho: number, alto: number) => void;
}

/**
 * Generador pseudoaleatorio determinista (mulberry32).
 *
 * @param semilla entero de partida
 * @returns función que devuelve números en [0, 1)
 */
export function crearAzar(semilla: number): () => number {
  let a = semilla | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Acota el paso de tiempo a [0, `DT_MAXIMO`].
 *
 * @param dt segundos desde el cuadro anterior
 * @returns paso seguro; 0 si `dt` no es un número finito
 */
export function acotarDt(dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return Math.min(dt, DT_MAXIMO);
}

function entre(azar: () => number, minimo: number, maximo: number): number {
  return minimo + azar() * (maximo - minimo);
}

/**
 * Copo de la nevada de fondo. Los pequeños son los lejanos (lentos, tenues); los grandes, los
 * cercanos (rápidos, más opacos y a veces cristales).
 */
function copoDeFondo(azar: () => number, ancho: number, alto: number, desdeArriba: boolean): Copo {
  const cercania = azar() ** 2;
  const r = 0.9 + cercania * 3.1;
  return {
    x: azar() * ancho,
    y: desdeArriba ? -r * 2 - azar() * 30 : azar() * alto,
    vx: entre(azar, -4, 4),
    vy: 14 + cercania * 46 + azar() * 8,
    r,
    fase: azar() * Math.PI * 2,
    frecuencia: entre(azar, 0.6, 1.8),
    amplitud: 6 + cercania * 12,
    forma: r > 2.6 && azar() < 0.55 ? 1 : 0,
    alfa: 0.45 + cercania * 0.5,
    vida: -1
  };
}

/** Copo de una ráfaga: sale con velocidad propia y se apaga al cabo de `VIDA_DE_RAFAGA_S`. */
function copoDeRafaga(azar: () => number, x: number, y: number, vx: number, vy: number): Copo {
  const r = 1.2 + azar() * 2.4;
  return {
    x, y, vx, vy, r,
    fase: azar() * Math.PI * 2,
    frecuencia: entre(azar, 0.8, 2),
    amplitud: 6 + azar() * 8,
    forma: r > 2.4 && azar() < 0.5 ? 1 : 0,
    alfa: 0.7 + azar() * 0.3,
    vida: VIDA_DE_RAFAGA_S * (0.6 + azar() * 0.4)
  };
}

/**
 * Crea el motor de nieve de un lienzo.
 *
 * @param ancho ancho del lienzo en px (mayor que 0)
 * @param alto alto del lienzo en px (mayor que 0)
 * @param nivel nivel de efectos; fija el presupuesto de copos
 * @param azar fuente de números en [0, 1) (inyectable para pruebas)
 * @returns el motor, con la nevada de fondo ya repartida por todo el lienzo
 * @throws RangeError si el tamaño no es positivo y finito
 */
export function crearMotor(ancho: number, alto: number, nivel: NivelDeNieve, azar: () => number = Math.random): MotorDeNieve {
  if (!(ancho > 0) || !(alto > 0) || !Number.isFinite(ancho) || !Number.isFinite(alto)) {
    throw new RangeError("El lienzo de nieve necesita un tamaño positivo");
  }
  const presupuesto = PRESUPUESTO_POR_NIVEL[nivel];
  let w = ancho;
  let h = alto;
  let tiempo = 0;
  let impulso = 0;
  const copos: Copo[] = Array.from({ length: presupuesto.ambiente }, () => copoDeFondo(azar, w, h, false));

  const viento = (): number => Math.sin(tiempo * 0.27) * 10 + Math.sin(tiempo * 0.71 + 1.3) * 4 + impulso;

  /** Suma copos de ráfaga hasta el tope total; devuelve cuantos cupieron. */
  const admitir = (cantidad: number): number => Math.max(0, Math.min(cantidad, presupuesto.maximo - copos.length));

  return {
    copos,
    viento,
    paso(dtBruto: number): void {
      const dt = acotarDt(dtBruto);
      if (dt === 0) return;
      tiempo += dt;
      impulso *= Math.exp(-dt / CALMA_DE_TORMENTA_S);
      if (Math.abs(impulso) < 0.5) impulso = 0;
      const empuje = viento();
      for (let i = copos.length - 1; i >= 0; i--) {
        const c = copos[i];
        if (!c) continue;
        const cercania = c.r / 4;
        c.x += (c.vx + empuje * (0.35 + cercania) + Math.sin(tiempo * c.frecuencia + c.fase) * c.amplitud) * dt;
        c.y += c.vy * dt;
        if (c.vida >= 0) {
          c.vida -= dt;
          c.vy += 6 * dt;
          if (c.vida <= 0) copos.splice(i, 1);
          continue;
        }
        if (c.y - c.r > h) Object.assign(c, copoDeFondo(azar, w, h, true));
        else if (c.x < -20) c.x = w + 20;
        else if (c.x > w + 20) c.x = -20;
      }
    },
    rafaga(tipo: TipoDeRafaga, x = w / 2, y = h / 2): void {
      if (tipo === "tormenta") {
        impulso = (azar() < 0.5 ? -1 : 1) * EMPUJE_DE_TORMENTA;
        const n = admitir(presupuesto.rafaga);
        for (let i = 0; i < n; i++) {
          copos.push(copoDeRafaga(azar, azar() * w, -azar() * h * 0.4, entre(azar, -20, 20), entre(azar, 60, 130)));
        }
      } else if (tipo === "local") {
        const n = admitir(Math.ceil(presupuesto.rafaga * 0.6));
        for (let i = 0; i < n; i++) {
          const angulo = -Math.PI / 2 + entre(azar, -1.2, 1.2);
          const rapidez = entre(azar, 60, 170);
          copos.push(copoDeRafaga(azar, x, y, Math.cos(angulo) * rapidez, Math.sin(angulo) * rapidez));
        }
      } else {
        const n = admitir(Math.ceil(presupuesto.rafaga * 0.7));
        for (let i = 0; i < n; i++) {
          copos.push(copoDeRafaga(azar, azar() * w, -10 - azar() * 40, entre(azar, -10, 10), entre(azar, 50, 100)));
        }
      }
    },
    redimensionar(nuevoAncho: number, nuevoAlto: number): void {
      if (!(nuevoAncho > 0) || !(nuevoAlto > 0)) return;
      const kx = nuevoAncho / w;
      const ky = nuevoAlto / h;
      for (const c of copos) {
        c.x *= kx;
        c.y *= ky;
      }
      w = nuevoAncho;
      h = nuevoAlto;
    }
  };
}
