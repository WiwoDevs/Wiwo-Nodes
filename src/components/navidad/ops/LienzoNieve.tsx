/**
 * Nevada de fondo en un `<canvas>` fijo (copiada de WiWO Ops: componentes/modos/navidad/LienzoNieve.tsx),
 * con un tope de copos por nivel de efectos (`full` 80 de fondo y hasta 190 con ráfagas; `lite` 24 y
 * hasta 50). Cuida el costo: resolución de hasta 1,5x, un máximo de 20 cuadros por segundo, copos
 * estampados desde sprites prerenderizados, pausa del `requestAnimationFrame` con la pestaña oculta y
 * nada que dibujar con `prefers-reduced-motion`. Las ráfagas llegan por el evento de `window`
 * `EVENTO_RAFAGA_NAVIDAD` (`dispararRafagaNavidad`).
 */
import { useEffect, useRef } from "react";
import type { NivelDeEfectos } from "../../../lib/navidad/efectos";
import {
  crearMotor, detalleDeRafaga, EVENTO_RAFAGA_NAVIDAD, type DetalleDeRafaga, type MotorDeNieve,
} from "../../../lib/navidad/nieve";
import { MENOS_MOVIMIENTO, useConsultaDeMedios } from "./hooks";

/** Resolución máxima del lienzo respecto de los píxeles CSS: más no se nota en nieve y cuesta relleno. */
const DPR_MAXIMO = 1.5;
/** Cuadros por segundo máximos: la nieve cae despacio, 20 bastan. */
const FPS_MAXIMO = 20;
/** Lado (px CSS) del sprite del copo, sin contar la resolución. */
const LADO_DE_SPRITE_PX = 32;
/** Cuántas veces el radio del copo mide el sprite del punto (incluye el halo suave). */
const FACTOR_DE_PUNTO = 4;
/** Cuántas veces el radio del copo mide el cristal. */
const FACTOR_DE_CRISTAL = 3.2;
/** Brazos de un cristal de nieve. */
const BRAZOS_DEL_CRISTAL = 6;

/**
 * Pide una ráfaga de nieve al lienzo de Navidad (si está montado).
 *
 * @param detalle tipo de ráfaga y, para `local`, el punto del viewport (px)
 */
export function dispararRafagaNavidad(detalle: DetalleDeRafaga): void {
  window.dispatchEvent(new CustomEvent<DetalleDeRafaga>(EVENTO_RAFAGA_NAVIDAD, { detail: detalle }));
}

/** Sprites prerenderizados: dibujar un copo es una sola llamada a `drawImage`. */
interface Sprites {
  punto: HTMLCanvasElement;
  cristal: HTMLCanvasElement;
}

function crearHoja(lado: number): { hoja: HTMLCanvasElement; pincel: CanvasRenderingContext2D | null } {
  const hoja = document.createElement("canvas");
  hoja.width = lado;
  hoja.height = lado;
  return { hoja, pincel: hoja.getContext("2d") };
}

/** Dibuja el punto suave y el cristal de seis brazos que se estampan después. */
function crearSprites(dpr: number): Sprites {
  const lado = Math.ceil(LADO_DE_SPRITE_PX * dpr);
  const centro = lado / 2;
  const punto = crearHoja(lado);
  if (punto.pincel) {
    const degradado = punto.pincel.createRadialGradient(centro, centro, 0, centro, centro, centro);
    degradado.addColorStop(0, "rgba(255,255,255,1)");
    degradado.addColorStop(0.4, "rgba(255,255,255,0.88)");
    degradado.addColorStop(1, "rgba(214,232,255,0)");
    punto.pincel.fillStyle = degradado;
    punto.pincel.fillRect(0, 0, lado, lado);
  }
  const cristal = crearHoja(lado);
  const p = cristal.pincel;
  if (p) {
    p.translate(centro, centro);
    p.strokeStyle = "rgba(255,255,255,0.96)";
    p.lineCap = "round";
    p.lineWidth = Math.max(1.4, lado / 14);
    for (let i = 0; i < BRAZOS_DEL_CRISTAL; i++) {
      p.save();
      p.rotate((i * Math.PI * 2) / BRAZOS_DEL_CRISTAL);
      p.beginPath();
      p.moveTo(0, 0);
      p.lineTo(0, -centro * 0.86);
      p.moveTo(0, -centro * 0.5);
      p.lineTo(-centro * 0.22, -centro * 0.7);
      p.moveTo(0, -centro * 0.5);
      p.lineTo(centro * 0.22, -centro * 0.7);
      p.stroke();
      p.restore();
    }
  }
  return { punto: punto.hoja, cristal: cristal.hoja };
}

function pintar(ctx: CanvasRenderingContext2D, motor: MotorDeNieve, sprites: Sprites, dpr: number, ancho: number, alto: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ancho * dpr, alto * dpr);
  for (const c of motor.copos) {
    const desvanecer = c.vida >= 0 ? Math.min(1, c.vida / 1.2) : 1;
    ctx.globalAlpha = c.alfa * desvanecer;
    if (c.forma === 1) {
      const lado = c.r * FACTOR_DE_CRISTAL * dpr;
      const giro = c.fase + c.y * 0.012;
      const cos = Math.cos(giro);
      const sen = Math.sin(giro);
      ctx.setTransform(cos, sen, -sen, cos, c.x * dpr, c.y * dpr);
      ctx.drawImage(sprites.cristal, -lado / 2, -lado / 2, lado, lado);
    } else {
      const lado = c.r * FACTOR_DE_PUNTO * dpr * 0.5;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(sprites.punto, c.x * dpr - lado / 2, c.y * dpr - lado / 2, lado, lado);
    }
  }
  ctx.globalAlpha = 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** @param nivel nivel de efectos (con `off` no se monta) */
export function LienzoNieve({ nivel }: { nivel: NivelDeEfectos }) {
  const lienzoRef = useRef<HTMLCanvasElement>(null);
  const reducido = useConsultaDeMedios(MENOS_MOVIMIENTO);
  const activo = nivel !== "off" && !reducido;
  const nivelDeNieve = nivel === "full" ? "full" : "lite";

  useEffect(() => {
    const lienzo = lienzoRef.current;
    const ctx = lienzo?.getContext("2d");
    if (!activo || !lienzo || !ctx) return;
    const msPorCuadro = 1000 / FPS_MAXIMO;
    let dpr = 1;
    let ancho = Math.max(1, lienzo.clientWidth);
    let alto = Math.max(1, lienzo.clientHeight);
    let sprites = crearSprites(dpr);
    const motor = crearMotor(ancho, alto, nivelDeNieve);
    let idCuadro: number | null = null;
    let anterior = 0;

    const medir = (): void => {
      ancho = Math.max(1, lienzo.clientWidth);
      alto = Math.max(1, lienzo.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, DPR_MAXIMO);
      lienzo.width = Math.round(ancho * dpr);
      lienzo.height = Math.round(alto * dpr);
      sprites = crearSprites(dpr);
      motor.redimensionar(ancho, alto);
    };
    const cuadro = (ahora: number): void => {
      idCuadro = requestAnimationFrame(cuadro);
      if (anterior === 0) anterior = ahora;
      const pasado = ahora - anterior;
      if (pasado < msPorCuadro - 1) return;
      anterior = ahora;
      motor.paso(pasado / 1000);
      pintar(ctx, motor, sprites, dpr, ancho, alto);
    };
    const arrancar = (): void => {
      if (idCuadro !== null || document.hidden) return;
      anterior = 0;
      idCuadro = requestAnimationFrame(cuadro);
    };
    const detener = (): void => {
      if (idCuadro !== null) cancelAnimationFrame(idCuadro);
      idCuadro = null;
    };
    const alCambiarVisibilidad = (): void => {
      if (document.hidden) detener();
      else arrancar();
    };
    const alPedirRafaga = (evento: Event): void => {
      const pedido = detalleDeRafaga((evento as CustomEvent<unknown>).detail);
      if (pedido !== null) motor.rafaga(pedido.tipo, pedido.x, pedido.y);
    };
    const observador = new ResizeObserver(() => {
      medir();
      pintar(ctx, motor, sprites, dpr, ancho, alto);
    });
    observador.observe(lienzo);
    medir();
    document.addEventListener("visibilitychange", alCambiarVisibilidad);
    window.addEventListener(EVENTO_RAFAGA_NAVIDAD, alPedirRafaga);
    arrancar();
    return () => {
      detener();
      observador.disconnect();
      document.removeEventListener("visibilitychange", alCambiarVisibilidad);
      window.removeEventListener(EVENTO_RAFAGA_NAVIDAD, alPedirRafaga);
    };
  }, [activo, nivelDeNieve]);

  if (!activo) return null;
  return <canvas ref={lienzoRef} aria-hidden="true" className="nieve-navidad" />;
}
