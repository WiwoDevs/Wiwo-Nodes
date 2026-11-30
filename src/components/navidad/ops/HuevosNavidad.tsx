/**
 * Los huevos de pascua de la escena de Navidad (copiados de WiWO Ops: componentes/modos/navidad/HuevosNavidad.tsx).
 *
 * - Cinco clics seguidos al logo wiwo.sac (barra lateral o barra superior): ventisca (ráfaga de
 *   nieve con viento), ola de luces y enciende o apaga las campanillas, con un aviso breve.
 * - Clic en el árbol: ola de luces por la guirnalda y el árbol, y la estrella destella.
 * - Clic en el muñeco de nieve: el sombrero salta, los brazos saludan y salta un puñado de nieve.
 * - Clic en la casa: las ventanas parpadean y sale una bocanada de humo extra.
 * - Dos minutos con la pestaña visible y sin interacción: el zorrito cruza la nieve (con efectos
 *   completos; lo hace `VidaNavidad`).
 *
 * La escena queda bajo la interfaz, así que escucha el documento en captura y, solo si el clic cae en
 * algo que no es un control ni algo opaco (el velo translúcido de la página o la barra de vidrio),
 * busca con `elementsFromPoint` el `[data-huevo]` que hay debajo. No cancela ni detiene ningún evento.
 * Con «menos movimiento» solo queda el interruptor del sonido.
 *
 * Sonido: respeta `Silenciar sonidos` (wiwo-sonidos). Silenciado, las campanillas no arrancan y, si
 * sonaban, se apagan; al volver a activar los sonidos retoman si la persona las había dejado
 * encendidas (ese clic ya es un gesto). Nunca suenan sin un gesto.
 */
import { useEffect, useRef } from "react";
import type { NivelDeEfectos } from "../../../lib/navidad/efectos";
import {
  crearContadorDeClics, crearVigiaDeInactividad, EVENTO_ZORRITO_NAVIDAD, fondoEsOpaco, guardarAmbiente, huevoBajoElClic,
  leerAmbienteGuardado, REVISION_DE_INACTIVIDAD_MS, type ElementoDeLaPila,
} from "../../../lib/navidad/huevos";
import { leerSonidosActivos, suscribirSonidos } from "../../../lib/sonidos-wiwo";
import { destelloDeLaEstrella, olaDeLuces, parpadeoDeVentanas, saltoDelSombrero } from "./animaciones";
import { lanzarCorrida, type Corrida, type CorridaViva, type Gsap } from "./gsap";
import { MENOS_MOVIMIENTO, useConsultaDeMedios } from "./hooks";
import { dispararRafagaNavidad } from "./LienzoNieve";
import type { AmbienteNavidad } from "./sonidoNavidad";

/** El logo wiwo.sac: el de la barra lateral (marca o wordmark) y el centrado de la barra superior. */
const LOGO = "[data-logo], .brand-lockup .brand-mark, .brand-lockup .brand-wordmark, .topbar-wordmark";
/**
 * Lo que es un control de verdad: un clic encima de esto nunca se le entrega a la escena, ni siquiera
 * si hay una pieza de la escena debajo.
 */
const INTERACTIVOS = "a, button, input, select, textarea, label, summary, details, dialog, [role], [contenteditable=\"\"], [contenteditable=\"true\"], [tabindex]:not([tabindex=\"-1\"])";
/** Eventos que cuentan como interacción para el zorrito. */
const EVENTOS_DE_ACTIVIDAD = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;

/** Reduce un elemento de la pila de `elementsFromPoint` a lo que decide `huevoBajoElClic`. */
function describirElemento(elemento: Element): ElementoDeLaPila {
  const tapa = elemento !== document.documentElement && elemento !== document.body
    && fondoEsOpaco(getComputedStyle(elemento).backgroundColor);
  return { huevo: elemento.closest("[data-huevo]")?.getAttribute("data-huevo") ?? null, opaco: tapa };
}

/**
 * @param nivel nivel de efectos
 * @param onAviso muestra un aviso breve (sin sonido) en la interfaz de wiwo.sac
 */
export function HuevosNavidad({ nivel, onAviso }: { nivel: NivelDeEfectos; onAviso?: (texto: string) => void }) {
  const reducido = useConsultaDeMedios(MENOS_MOVIMIENTO);
  const activo = nivel !== "off";
  const ambienteRef = useRef<AmbienteNavidad | null>(null);
  const avisoRef = useRef(onAviso);
  useEffect(() => {
    avisoRef.current = onAviso;
  }, [onAviso]);

  useEffect(() => {
    if (!activo) return;
    let cancelado = false;
    let cambiandoSonido = false;
    const vivas = new Set<CorridaViva>();
    const ocupados = new Set<string>();
    const contador = crearContadorDeClics();
    const vigia = crearVigiaDeInactividad(Date.now());
    const avisar = (texto: string): void => avisoRef.current?.(texto);

    /** Arranca una animación si no hay otra igual en marcha y la deja limpia al terminar. */
    const lanzar = (nombre: string, crear: (gsap: Gsap) => Corrida | null): void => {
      if (ocupados.has(nombre) || reducido) return;
      ocupados.add(nombre);
      const viva = lanzarCorrida(crear, {
        alTerminar: () => {
          ocupados.delete(nombre);
        },
      });
      if (viva !== null) vivas.add(viva);
    };
    const escenaActual = (): Element | null => document.querySelector("[data-escena=\"navidad\"]");
    const conEscena = (accion: (gsap: Gsap, escena: Element) => Corrida | null) => (gsap: Gsap): Corrida | null => {
      const escena = escenaActual();
      return escena === null ? null : accion(gsap, escena);
    };

    /** Obtiene (creando si hace falta) el ambiente de campanillas; el módulo de audio se pide recién aquí. */
    const obtenerAmbiente = async (): Promise<AmbienteNavidad | null> => {
      if (ambienteRef.current !== null) return ambienteRef.current;
      const { crearAmbienteNavidad } = await import("./sonidoNavidad");
      if (cancelado) return null;
      ambienteRef.current ??= crearAmbienteNavidad();
      return ambienteRef.current;
    };
    /** Enciende o apaga las campanillas, lo recuerda y lo avisa. */
    const alternarSonido = async (): Promise<void> => {
      if (cambiandoSonido) return;
      cambiandoSonido = true;
      try {
        const actual = ambienteRef.current;
        if (actual?.sonando === true) {
          actual.detener();
          guardarAmbiente(false);
          avisar("Campanillas de Navidad desactivadas");
        } else if (!leerSonidosActivos()) {
          avisar("Los sonidos están silenciados: actívalos en la barra superior.");
        } else {
          const ambiente = await obtenerAmbiente();
          if (ambiente === null) return;
          ambiente.iniciar();
          guardarAmbiente(true);
          avisar("Campanillas de Navidad activadas");
        }
      } catch {
        // Sin el módulo de audio el huevo se queda sin sonido; no hay nada que avisar.
      } finally {
        cambiandoSonido = false;
      }
    };
    const ventisca = (): void => {
      if (!reducido) {
        dispararRafagaNavidad({ tipo: "tormenta" });
        lanzar("luces", conEscena(olaDeLuces));
      }
      void alternarSonido();
    };
    const sacudirMuneco = (): void => {
      const sombrero = document.querySelector("#ne-sombrero")?.getBoundingClientRect();
      if (sombrero !== undefined && sombrero.width > 0) {
        dispararRafagaNavidad({ tipo: "local", x: sombrero.left + sombrero.width / 2, y: sombrero.top });
      }
      lanzar("muneco", conEscena(saltoDelSombrero));
    };
    const entregarALaEscena = (evento: MouseEvent): void => {
      const pila = document.elementsFromPoint(evento.clientX, evento.clientY);
      const huevo = huevoBajoElClic(pila.map(describirElemento));
      if (huevo === null || escenaActual() === null) return;
      if (huevo === "arbol") {
        lanzar("luces", conEscena(olaDeLuces));
        lanzar("estrella", conEscena(destelloDeLaEstrella));
      } else if (huevo === "muneco") sacudirMuneco();
      else lanzar("casa", conEscena(parpadeoDeVentanas));
    };
    const alHacerClic = (evento: MouseEvent): void => {
      const destino = evento.target;
      if (!(destino instanceof Element)) return;
      if (destino.closest(LOGO) !== null) {
        if (contador.registrar(Date.now())) ventisca();
        return;
      }
      if (reducido || evento.button !== 0 || evento.detail === 0) return;
      if (evento.ctrlKey || evento.metaKey || evento.shiftKey || evento.altKey) return;
      if (destino.closest(INTERACTIVOS) !== null) return;
      if ((window.getSelection()?.toString() ?? "") !== "") return;
      entregarALaEscena(evento);
    };
    const alHaberActividad = (): void => {
      vigia.actividad(Date.now());
    };
    const revisarQuietud = (): void => {
      if (reducido || !vigia.revisar(Date.now(), !document.hidden)) return;
      window.dispatchEvent(new Event(EVENTO_ZORRITO_NAVIDAD));
    };
    /** Las campanillas que la persona dejó encendidas vuelven con su primer gesto (antes el navegador no deja sonar). */
    const alPrimerGesto = (): void => {
      if (!leerAmbienteGuardado() || !leerSonidosActivos()) return;
      void obtenerAmbiente().then((ambiente) => {
        ambiente?.iniciar();
      }).catch(() => {
        // Sin el módulo de audio queda en silencio.
      });
    };
    /** `Silenciar sonidos` manda: silenciado se apaga todo; al reactivar vuelven si estaban encendidas. */
    const alCambiarSonidos = (): void => {
      if (!leerSonidosActivos()) ambienteRef.current?.detener();
      else if (leerAmbienteGuardado() && ambienteRef.current?.sonando !== true) alPrimerGesto();
    };

    document.addEventListener("click", alHacerClic, true);
    EVENTOS_DE_ACTIVIDAD.forEach((e) => {
      document.addEventListener(e, alHaberActividad, { capture: true, passive: true });
    });
    const reloj = window.setInterval(revisarQuietud, REVISION_DE_INACTIVIDAD_MS);
    window.addEventListener("pointerdown", alPrimerGesto, { once: true });
    window.addEventListener("keydown", alPrimerGesto, { once: true });
    const dejarDeEscucharSonidos = suscribirSonidos(alCambiarSonidos);
    return () => {
      cancelado = true;
      document.removeEventListener("click", alHacerClic, true);
      EVENTOS_DE_ACTIVIDAD.forEach((e) => {
        document.removeEventListener(e, alHaberActividad, true);
      });
      window.removeEventListener("pointerdown", alPrimerGesto);
      window.removeEventListener("keydown", alPrimerGesto);
      dejarDeEscucharSonidos();
      window.clearInterval(reloj);
      vivas.forEach((v) => {
        v.cancelar();
      });
      vivas.clear();
      ambienteRef.current?.detener();
      ambienteRef.current = null;
    };
  }, [activo, reducido]);

  return null;
}
