/**
 * Cielo de la escena de Navidad (copiada de WiWO Ops: dominio/primavera/cielo.ts, horario.ts y
 * dominio/navidad/cielo.ts, reunidos aquí): dado el minuto del día local, la fase, dónde están el
 * sol y la luna y los colores de invierno (azul hielo de día, malva y durazno en el crepúsculo,
 * marino de noche). También las variables CSS que lee la escena y el texto de la entrada diaria.
 *
 * Sin React ni DOM: lo ejecutan también las pruebas (tests/server/navidad-ops.test.ts).
 */

/** Minutos que tiene un día. */
export const MINUTOS_POR_DIA = 1440;

/** Amanecer: el sol toca el horizonte a las 06:45. */
export const AMANECER = 6 * 60 + 45;

/** Ocaso: el sol se pone a las 20:45. */
export const OCASO = 20 * 60 + 45;

/** Duración del crepúsculo (min): el cielo transiciona hasta este tiempo antes y después del amanecer y del ocaso. */
export const DURACION_CREPUSCULO = 60;

/** Desde qué minuto se saluda «Buenos días» (05:00). */
export const INICIO_SALUDO_MANANA = 5 * 60;

/** Desde qué minuto se saluda «Buenas tardes» (12:00). */
export const INICIO_SALUDO_TARDE = 12 * 60;

/** Desde qué minuto se saluda «Buenas noches» (19:00, como el saludo del Inicio de wiwo.sac; dura hasta las 04:59). */
export const INICIO_SALUDO_NOCHE = 19 * 60;

export type FaseDelCielo = "amanecer" | "dia" | "atardecer" | "noche";

export type Saludo = "Buenos días" | "Buenas tardes" | "Buenas noches";

/** Un punto del cielo, normalizado: `x` de 0 (izquierda) a 1 (derecha), `y` de 0 (cenit) a 1 (horizonte). */
export interface PosicionEnElCielo {
  x: number;
  y: number;
}

/** Degradado vertical del cielo, colores `#rrggbb`. */
export interface ColoresDelCielo {
  arriba: string;
  abajo: string;
}

export interface EstadoDelCielo {
  fase: FaseDelCielo;
  posSol: PosicionEnElCielo;
  posLuna: PosicionEnElCielo;
  /** `true` si el sol está sobre el horizonte (de `AMANECER` a `OCASO`). */
  solVisible: boolean;
  /** `true` si es de noche (de `OCASO` a `AMANECER`) y la luna recorre su arco. */
  lunaVisible: boolean;
  colores: ColoresDelCielo;
}

/** Fase y variables CSS de un minuto, listas para escribir en la raíz de la escena. */
export interface CieloCalculado {
  fase: FaseDelCielo;
  variables: Record<string, string>;
}

/**
 * Lleva un minuto cualquiera al rango [0, 1440).
 *
 * @param minuto minutos desde la medianoche; admite fracciones y valores fuera de rango
 * @returns el minuto dentro del día
 * @throws RangeError si no es un número finito
 */
export function normalizarMinuto(minuto: number): number {
  if (!Number.isFinite(minuto)) throw new RangeError("El minuto del día debe ser un número finito");
  return ((minuto % MINUTOS_POR_DIA) + MINUTOS_POR_DIA) % MINUTOS_POR_DIA;
}

/**
 * Minuto del día local de una fecha.
 *
 * @param fecha instante a convertir
 * @returns minutos desde la medianoche local, con fracción de segundos
 */
export function minutoDelDia(fecha: Date): number {
  return fecha.getHours() * 60 + fecha.getMinutes() + fecha.getSeconds() / 60;
}

/** Fase del cielo: amanecer y atardecer duran medio crepúsculo a cada lado de `AMANECER` y `OCASO`. */
function faseDelMinuto(minuto: number): FaseDelCielo {
  const medio = DURACION_CREPUSCULO / 2;
  if (minuto >= AMANECER - medio && minuto < AMANECER + medio) return "amanecer";
  if (minuto >= OCASO - medio && minuto < OCASO + medio) return "atardecer";
  if (minuto >= AMANECER + medio && minuto < OCASO - medio) return "dia";
  return "noche";
}

/**
 * Avance (0 a 1) de un arco entre dos minutos; fuera del arco se queda en el extremo más cercano por
 * el lado de entrada (0) o de salida (1). Soporta arcos que cruzan la medianoche.
 */
function avanceDelArco(minuto: number, inicio: number, duracion: number): { avance: number; dentro: boolean } {
  const transcurrido = (minuto - inicio + MINUTOS_POR_DIA) % MINUTOS_POR_DIA;
  if (transcurrido > duracion) return { avance: transcurrido - duracion < (MINUTOS_POR_DIA - duracion) / 2 ? 1 : 0, dentro: false };
  return { avance: transcurrido / duracion, dentro: true };
}

/** Posición en un arco: `x` crece con el avance y `y` baja al cenit a mitad de camino (seno). */
function posicionEnArco(avance: number): PosicionEnElCielo {
  return { x: avance, y: 1 - Math.sin(Math.PI * avance) };
}

function hexARgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function rgbAHex(canales: number[]): string {
  return "#" + canales.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
}

/** Mezcla lineal de dos colores `#rrggbb`; `t` en [0, 1]. */
function mezclar(a: string, b: string, t: number): string {
  const cb = hexARgb(b);
  return rgbAHex(hexARgb(a).map((c, i) => c + ((cb[i] ?? c) - c) * t));
}

/** Luminosidad percibida (0 a 1) de un color `#rrggbb`, sin gamma. */
function luminosidad(hex: string): number {
  const [r, g, b] = hexARgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function acotar(valor: number): number {
  return Math.min(1, Math.max(0, valor));
}

function redondear(valor: number): string {
  return String(Math.round(valor * 1000) / 1000);
}

/** Parada de color del cielo en un minuto del día. */
interface Parada {
  minuto: number;
  arriba: string;
  abajo: string;
}

const NOCHE = { arriba: "#07101f", abajo: "#1d3560" };
const AMANECER_ESCARCHA = { arriba: "#5d6fa8", abajo: "#f4c3b2" };
const DIA = { arriba: "#a6cbe9", abajo: "#eef5fb" };
const ATARDECER_ESCARCHA = { arriba: "#4f5a9c", abajo: "#f2a98c" };

/** Paradas ordenadas por minuto; antes de la primera y después de la última el cielo es de noche. */
const PARADAS: readonly Parada[] = [
  { minuto: AMANECER - DURACION_CREPUSCULO, ...NOCHE },
  { minuto: AMANECER, ...AMANECER_ESCARCHA },
  { minuto: AMANECER + DURACION_CREPUSCULO, ...DIA },
  { minuto: OCASO - DURACION_CREPUSCULO, ...DIA },
  { minuto: OCASO, ...ATARDECER_ESCARCHA },
  { minuto: OCASO + DURACION_CREPUSCULO, ...NOCHE },
];

/** Luminosidad media (0 a 1) del cielo a pleno día y de noche cerrada; fijan la escala de `--oscuridad`. */
const LUZ_DIA = 0.9;
const LUZ_NOCHE = 0.11;
/** `--oscuridad` desde la cual aparecen las estrellas. */
const OSCURIDAD_ESTRELLAS = 0.35;

/**
 * Colores del cielo invernal en un minuto: interpola con suavizado entre las paradas, sin saltos.
 *
 * @param minutoDelDia minutos desde la medianoche local; se normaliza a [0, 1440)
 * @returns degradado arriba/abajo, colores `#rrggbb`
 * @throws RangeError si el minuto no es un número finito
 */
export function coloresDeNavidad(minutoDelDia: number): ColoresDelCielo {
  const minuto = normalizarMinuto(minutoDelDia);
  for (let i = 1; i < PARADAS.length; i++) {
    const desde = PARADAS[i - 1];
    const hasta = PARADAS[i];
    if (!desde || !hasta || minuto > hasta.minuto) continue;
    if (minuto <= desde.minuto) return { arriba: desde.arriba, abajo: desde.abajo };
    const lineal = (minuto - desde.minuto) / (hasta.minuto - desde.minuto);
    const t = lineal * lineal * (3 - 2 * lineal);
    return { arriba: mezclar(desde.arriba, hasta.arriba, t), abajo: mezclar(desde.abajo, hasta.abajo, t) };
  }
  return { ...NOCHE };
}

/**
 * Estado del cielo de Navidad. El sol recorre su arco de `AMANECER` a `OCASO` y la luna el suyo de
 * `OCASO` a `AMANECER`; fuera de su arco cada astro queda en el horizonte (`y` = 1).
 *
 * @param minutoDelDia minutos desde la medianoche local; se normaliza a [0, 1440)
 * @returns fase, posiciones, visibilidad y colores del cielo
 * @throws RangeError si el minuto no es un número finito
 */
export function estadoDelCieloNavidad(minutoDelDia: number): EstadoDelCielo {
  const minuto = normalizarMinuto(minutoDelDia);
  const duracionDia = OCASO - AMANECER;
  const sol = avanceDelArco(minuto, AMANECER, duracionDia);
  const luna = avanceDelArco(minuto, OCASO, MINUTOS_POR_DIA - duracionDia);
  return {
    fase: faseDelMinuto(minuto),
    posSol: posicionEnArco(sol.avance),
    posLuna: posicionEnArco(luna.avance),
    solVisible: sol.dentro,
    lunaVisible: luna.dentro,
    colores: coloresDeNavidad(minuto),
  };
}

/**
 * Variables CSS del cielo de Navidad para un minuto del día: colores del degradado, posición del sol
 * y la luna (0 a 1), su visibilidad (0 o 1), `--oscuridad` (0 de día, 1 de noche cerrada),
 * `--calidez` (sube en el crepúsculo) y `--estrellas`.
 *
 * @param minuto minutos desde la medianoche local; se normaliza a [0, 1440)
 * @returns la fase y las variables, listas para escribir en el elemento raíz de la escena
 * @throws RangeError si el minuto no es un número finito
 */
export function variablesDeNavidad(minuto: number): CieloCalculado {
  const m = normalizarMinuto(minuto);
  const cielo = estadoDelCieloNavidad(m);
  const luz = (luminosidad(cielo.colores.arriba) + luminosidad(cielo.colores.abajo)) / 2;
  const oscuridad = acotar((LUZ_DIA - luz) / (LUZ_DIA - LUZ_NOCHE));
  const calidez = acotar(Math.max(
    1 - Math.abs(m - AMANECER) / DURACION_CREPUSCULO,
    1 - Math.abs(m - OCASO) / DURACION_CREPUSCULO,
  ));
  const estrellas = acotar((oscuridad - OSCURIDAD_ESTRELLAS) / (1 - OSCURIDAD_ESTRELLAS));
  return {
    fase: cielo.fase,
    variables: {
      "--cielo-arriba": cielo.colores.arriba,
      "--cielo-abajo": cielo.colores.abajo,
      "--sol-x": redondear(cielo.posSol.x),
      "--sol-y": redondear(cielo.posSol.y),
      "--luna-x": redondear(cielo.posLuna.x),
      "--luna-y": redondear(cielo.posLuna.y),
      "--sol-visible": cielo.solVisible ? "1" : "0",
      "--luna-visible": cielo.lunaVisible ? "1" : "0",
      "--oscuridad": redondear(oscuridad),
      "--calidez": redondear(calidez),
      "--estrellas": redondear(estrellas),
    },
  };
}

/**
 * Saludo de la entrada diaria: «Buenos días» de 05:00 a 11:59, «Buenas tardes» de 12:00 a 18:59 y
 * «Buenas noches» de 19:00 a 04:59.
 *
 * @param minuto minutos desde la medianoche local; se normaliza a [0, 1440)
 * @returns el saludo
 * @throws RangeError si el minuto no es un número finito
 */
export function saludoPorHora(minuto: number): Saludo {
  const m = normalizarMinuto(minuto);
  if (m >= INICIO_SALUDO_MANANA && m < INICIO_SALUDO_TARDE) return "Buenos días";
  if (m >= INICIO_SALUDO_TARDE && m < INICIO_SALUDO_NOCHE) return "Buenas tardes";
  return "Buenas noches";
}

/** Fecha del día de Navidad dentro del mes de diciembre (mes 11 base cero). */
const MES_DICIEMBRE = 11;
const DIA_NOCHEBUENA = 24;
const DIA_NAVIDAD = 25;
const DIA_FIN_DE_ANO = 31;

/**
 * Frase de temporada que acompaña al saludo de la entrada.
 *
 * @param fecha instante local
 * @returns «Feliz Nochebuena» el 24, «Feliz Navidad» el 25, «Feliz año nuevo» el 31, una cuenta
 * regresiva antes de Navidad y un deseo de fiestas el resto de diciembre
 */
export function fraseDeTemporada(fecha: Date): string {
  const mes = fecha.getMonth();
  const dia = fecha.getDate();
  if (mes !== MES_DICIEMBRE) return "Ya huele a Navidad";
  if (dia === DIA_NOCHEBUENA) return "Feliz Nochebuena";
  if (dia === DIA_NAVIDAD) return "Feliz Navidad";
  if (dia === DIA_FIN_DE_ANO) return "Feliz año nuevo";
  if (dia > DIA_NAVIDAD) return "Felices fiestas";
  const faltan = DIA_NAVIDAD - dia;
  return faltan === 1 ? "Mañana es Navidad" : `Faltan ${faltan} días para Navidad`;
}

/** Lo que dice la entrada diaria: un titular con el saludo de la hora y una frase de temporada. */
export interface TextoDeEntrada {
  titular: string;
  frase: string;
}

/**
 * Texto de la entrada diaria.
 *
 * @param fecha instante local (decide la frase de temporada)
 * @param minuto minuto del día que decide el saludo
 * @param nombre nombre de pila de la persona, o `null`
 * @returns titular («Buenas tardes, Ana») y frase de temporada
 * @throws RangeError si el minuto no es un número finito
 */
export function textoDeEntrada(fecha: Date, minuto: number, nombre: string | null): TextoDeEntrada {
  const saludo = saludoPorHora(minuto);
  return { titular: nombre === null ? saludo : `${saludo}, ${nombre}`, frase: fraseDeTemporada(fecha) };
}

/**
 * Día local como `YYYY-MM-DD` (para recordar la entrada «una vez al día»).
 *
 * @param fecha instante local
 * @returns el día
 */
export function diaLocal(fecha: Date): string {
  const dos = (n: number): string => String(n).padStart(2, "0");
  return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}`;
}
