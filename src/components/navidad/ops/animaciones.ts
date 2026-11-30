/**
 * Animaciones GSAP puntuales de la escena de Navidad (copiadas de WiWO Ops): la ola de luces, el destello de la estrella del árbol,
 * el salto del sombrero del muñeco, el parpadeo de las ventanas con su bocanada de humo, la estrella
 * fugaz, el trineo con reno y el cruce del zorrito o el pingüino.
 *
 * Cada función arma una línea de tiempo sobre la escena (`EscenaNavidad`) y devuelve una `Corrida`:
 * la línea y lo que hay que deshacer al terminar. Quien las llama (`lanzarCorrida` de `gsap.ts`) decide cuándo
 * arrancar, reserva el cupo de eventos y duerme el reloj de GSAP al final. Nada corre en reposo.
 */
import type { Corrida, Gsap } from "./gsap";

/** Segundos entre bombilla y bombilla en la ola de luces. */
const PASO_DE_LA_OLA_S = 0.05;
/** Cuánto crece una bombilla al pasar la ola. */
const CRECIMIENTO_DE_BOMBILLA = 1.9;
/** Alto (px) al que salta el sombrero del muñeco (en unidades del lienzo 1600x900). */
const SALTO_DEL_SOMBRERO = 70;
/** Parpadeos de las ventanas de la casa. */
const PARPADEOS_DE_VENTANA = 3;
/** Cuánto sube una bocanada de humo extra (px) y cuánto crece. */
const SUBIDA_DEL_HUMO_PX = 110;
const CRECIMIENTO_DEL_HUMO = 2.6;
/** Estrella fugaz: recorrido (fracción del ancho) y duración (s). */
const RECORRIDO_DE_LA_FUGAZ = 0.34;
const DURACION_DE_LA_FUGAZ_S = 0.95;
/** Trineo: duración del cruce (s) y vaivén vertical (px). */
const DURACION_DEL_TRINEO_S = 15;
const VAIVEN_DEL_TRINEO_PX = 26;
/** Margen (px) fuera de la pantalla por donde entra y sale el trineo. */
const MARGEN_FUERA_PX = 80;

type Azar = () => number;

/** Elementos de `selector` dentro de `raiz`, como lista. */
function buscar(raiz: ParentNode, selector: string): Element[] {
  return Array.from(raiz.querySelectorAll(selector));
}

/** Ordena bombillas de izquierda a derecha según su posición en pantalla. */
function deIzquierdaADerecha(lista: Element[]): Element[] {
  return lista
    .map(el => ({ el, x: el.getBoundingClientRect().left }))
    .sort((a, b) => a.x - b.x)
    .map(({ el }) => el);
}

/**
 * Ola de luces: las bombillas de la guirnalda y luego las del árbol crecen una tras otra, de
 * izquierda a derecha.
 *
 * @param gsap GSAP ya cargado
 * @param escena raíz de la escena
 * @returns la corrida, o `null` si no hay bombillas
 */
export function olaDeLuces(gsap: Gsap, escena: Element): Corrida | null {
  const guirnalda = deIzquierdaADerecha(buscar(document, "[data-guirnalda] [data-bombilla]"));
  const arbol = buscar(escena, "#ne-arbol-luces circle");
  if (guirnalda.length === 0 && arbol.length === 0) return null;
  const linea = gsap.timeline();
  const pulso = { scale: CRECIMIENTO_DE_BOMBILLA, duration: 0.22, yoyo: true, repeat: 1, ease: "sine.inOut" };
  if (guirnalda.length > 0) linea.to(guirnalda, { ...pulso, stagger: PASO_DE_LA_OLA_S }, 0);
  if (arbol.length > 0) linea.to(arbol, { ...pulso, stagger: PASO_DE_LA_OLA_S * 0.7 }, guirnalda.length * PASO_DE_LA_OLA_S * 0.6);
  return {
    linea,
    limpiar: () => { gsap.set([...guirnalda, ...arbol], { clearProps: "transform,scale" }); }
  };
}

/**
 * Destello de la estrella del árbol: gira una vuelta y crece un instante.
 *
 * @param gsap GSAP ya cargado
 * @param escena raíz de la escena
 * @returns la corrida, o `null` si no hay estrella
 */
export function destelloDeLaEstrella(gsap: Gsap, escena: Element): Corrida | null {
  const estrella = escena.querySelector("#ne-estrella-forma");
  if (!estrella) return null;
  const linea = gsap.timeline();
  linea
    .to(estrella, { rotation: 360, duration: 1.1, ease: "power2.inOut" }, 0)
    .to(estrella, { scale: 1.6, duration: 0.45, ease: "sine.out", yoyo: true, repeat: 1 }, 0);
  return { linea, limpiar: () => { gsap.set(estrella, { clearProps: "transform,rotation,scale" }); } };
}

/**
 * Salto del sombrero: el sombrero del muñeco brinca y vuelve a su lugar con un rebote, y los
 * brazos saludan.
 *
 * @param gsap GSAP ya cargado
 * @param escena raíz de la escena
 * @returns la corrida, o `null` si no hay muñeco
 */
export function saltoDelSombrero(gsap: Gsap, escena: Element): Corrida | null {
  const sombrero = escena.querySelector("#ne-sombrero");
  const brazos = escena.querySelector("#ne-muneco-brazos");
  if (!sombrero) return null;
  const linea = gsap.timeline();
  linea
    .to(sombrero, { y: -SALTO_DEL_SOMBRERO, rotation: 14, duration: 0.32, ease: "power2.out" })
    .to(sombrero, { y: 0, rotation: 0, duration: 0.7, ease: "bounce.out" });
  if (brazos) linea.to(brazos, { rotation: 6, duration: 0.18, yoyo: true, repeat: 5, ease: "sine.inOut", transformOrigin: "50% 60%" }, 0);
  return { linea, limpiar: () => { gsap.set([sombrero, brazos].filter(Boolean), { clearProps: "transform,rotation" }); } };
}

/**
 * Casa: las ventanas parpadean (la luz sube y baja tres veces) y sale una bocanada de humo extra.
 *
 * @param gsap GSAP ya cargado
 * @param escena raíz de la escena
 * @returns la corrida, o `null` si la casa no tiene ventanas
 */
export function parpadeoDeVentanas(gsap: Gsap, escena: Element): Corrida | null {
  const luces = buscar(escena, "#ne-casa-ventanas [data-luz]") as SVGElement[];
  if (luces.length === 0) return null;
  const humo = buscar(escena, "[data-humo-extra]");
  const guardadas = luces.map(el => ({ el, inline: el.style.opacity, base: Number.parseFloat(getComputedStyle(el).opacity) || 0 }));
  const linea = gsap.timeline();
  for (let i = 0; i < PARPADEOS_DE_VENTANA; i++) {
    linea
      .to(luces, { opacity: 1, duration: 0.12, ease: "power1.out" })
      .to(luces, { opacity: (indice: number) => (guardadas[indice]?.base ?? 0) * 0.25, duration: 0.2, ease: "power1.in" });
  }
  linea.to(luces, { opacity: (indice: number) => guardadas[indice]?.base ?? 0, duration: 0.3 });
  if (humo.length > 0) {
    linea.fromTo(humo,
      { y: 0, scale: 0.5, opacity: 0.75 },
      { y: -SUBIDA_DEL_HUMO_PX, scale: CRECIMIENTO_DEL_HUMO, opacity: 0, duration: 2.2, ease: "power1.out", stagger: 0.28 }, 0);
  }
  return {
    linea,
    limpiar: () => {
      for (const { el, inline } of guardadas) el.style.opacity = inline;
      gsap.set(humo, { clearProps: "transform,opacity" });
    }
  };
}

/**
 * Estrella fugaz: una raya que cruza la parte alta del cielo en diagonal.
 *
 * @param gsap GSAP ya cargado
 * @param escena raíz de la escena
 * @param azar fuente de números en [0, 1)
 * @returns la corrida, o `null` si la escena no trae el elemento
 */
export function estrellaFugaz(gsap: Gsap, escena: Element, azar: Azar = Math.random): Corrida | null {
  const raya = escena.querySelector("[data-fugaz]");
  if (!raya) return null;
  const ancho = window.innerWidth;
  const alto = window.innerHeight;
  const haciaLaDerecha = azar() < 0.5;
  const x0 = ancho * (haciaLaDerecha ? 0.1 + azar() * 0.35 : 0.55 + azar() * 0.35);
  const y0 = alto * (0.05 + azar() * 0.22);
  const dx = ancho * RECORRIDO_DE_LA_FUGAZ * (haciaLaDerecha ? 1 : -1);
  const dy = Math.abs(dx) * 0.4;
  const angulo = (Math.atan2(dy, dx) * 180) / Math.PI;
  gsap.set(raya, { x: x0, y: y0, rotation: angulo, autoAlpha: 0, transformOrigin: "100% 50%" });
  const linea = gsap.timeline();
  linea
    .to(raya, { autoAlpha: 1, duration: 0.08 }, 0)
    .to(raya, { x: x0 + dx, y: y0 + dy, duration: DURACION_DE_LA_FUGAZ_S, ease: "power1.in" }, 0)
    .to(raya, { autoAlpha: 0, duration: 0.25 }, DURACION_DE_LA_FUGAZ_S - 0.3);
  return { linea, limpiar: () => { gsap.set(raya, { autoAlpha: 0 }); } };
}

/**
 * Trineo con reno que cruza el cielo nocturno de izquierda a derecha, con un vaivén suave.
 *
 * @param gsap GSAP ya cargado
 * @param escena raíz de la escena
 * @returns la corrida, o `null` si la escena no trae el trineo
 */
export function cruzarTrineo(gsap: Gsap, escena: Element): Corrida | null {
  const trineo = escena.querySelector("[data-trineo]");
  if (!trineo) return null;
  const ancho = trineo.getBoundingClientRect().width || 200;
  const inicio = -ancho - MARGEN_FUERA_PX;
  const fin = window.innerWidth + MARGEN_FUERA_PX;
  gsap.set(trineo, { x: inicio, y: 0, autoAlpha: 0 });
  const linea = gsap.timeline();
  linea
    .to(trineo, { autoAlpha: 1, duration: 1.2 }, 0)
    .to(trineo, { x: fin, duration: DURACION_DEL_TRINEO_S, ease: "none" }, 0)
    .to(trineo, { y: VAIVEN_DEL_TRINEO_PX, rotation: 2.5, duration: 2.5, ease: "sine.inOut", yoyo: true, repeat: Math.floor(DURACION_DEL_TRINEO_S / 2.5) - 1 }, 0)
    .to(trineo, { autoAlpha: 0, duration: 1.2 }, DURACION_DEL_TRINEO_S - 1.2);
  return { linea, limpiar: () => { gsap.set(trineo, { autoAlpha: 0, x: 0, y: 0, rotation: 0 }); } };
}

/** Tipos de animal que cruzan la nieve y su manera de andar. */
export type TipoDeAnimal = "zorrito" | "pinguino";

const ANDAR: Record<TipoDeAnimal, { velocidad: number, ciclo: number, patas: string, balanceo: number; }> = {
  zorrito: { velocidad: 170, ciclo: 0.2, patas: "[data-pata]", balanceo: 0 },
  pinguino: { velocidad: 62, ciclo: 0.42, patas: "[data-pie]", balanceo: 9 }
};

/**
 * Cruza un animal por el borde inferior de la pantalla (de lado a lado) moviendo patas y cuerpo.
 *
 * @param gsap GSAP ya cargado
 * @param animal contenedor del animal (con `[data-pata]` o `[data-pie]`, y `[data-cuerpo]` el pingüino)
 * @param tipo cuál es, para su velocidad y su andar
 * @param haciaLaDerecha dirección del cruce
 * @returns la corrida
 */
export function cruzarAnimal(gsap: Gsap, animal: Element, tipo: TipoDeAnimal, haciaLaDerecha: boolean): Corrida {
  const { velocidad, ciclo, patas, balanceo } = ANDAR[tipo];
  const ancho = animal.getBoundingClientRect().width || 90;
  const largo = window.innerWidth + ancho * 2;
  const duracion = largo / velocidad;
  const inicio = haciaLaDerecha ? -ancho : window.innerWidth + ancho;
  const fin = haciaLaDerecha ? window.innerWidth + ancho : -ancho;
  const cuerpo = animal.querySelector("[data-cuerpo]");
  const extremidades = buscar(animal, patas);
  gsap.set(animal, { x: inicio, scaleX: haciaLaDerecha ? 1 : -1, autoAlpha: 1 });
  const pasos = Math.max(1, Math.ceil(duracion / ciclo));
  const linea = gsap.timeline();
  linea.to(animal, { x: fin, duration: duracion, ease: "none" }, 0);
  linea.to(extremidades, { y: -3, rotation: (i: number) => (i % 2 === 0 ? 22 : -22), duration: ciclo / 2, yoyo: true, repeat: pasos * 2 - 1, ease: "sine.inOut" }, 0);
  if (cuerpo && balanceo > 0) {
    linea.fromTo(cuerpo, { rotation: -balanceo }, { rotation: balanceo, duration: ciclo, yoyo: true, repeat: pasos - 1, ease: "sine.inOut", transformOrigin: "50% 100%" }, 0);
  }
  return {
    linea,
    limpiar: () => {
      gsap.set(animal, { autoAlpha: 0, x: 0, scaleX: 1 });
      gsap.set(extremidades, { clearProps: "transform,rotation,y" });
      if (cuerpo) gsap.set(cuerpo, { clearProps: "transform,rotation" });
    }
  };
}
