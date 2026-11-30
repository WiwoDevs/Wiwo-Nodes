/**
 * Escena de Navidad de WiWO Ops en wiwo.sac: la parte pura (cielo, nieve, huevos, sonido y nivel de
 * efectos), portada de las pruebas de Ops (pruebas/navidad-cielo, navidad-nieve, primavera-cielo,
 * primavera-huevos y efectos).
 */
import { describe, expect, it } from "vitest";
import {
  AMANECER, coloresDeNavidad, diaLocal, DURACION_CREPUSCULO, estadoDelCieloNavidad, fraseDeTemporada, MINUTOS_POR_DIA,
  minutoDelDia, normalizarMinuto, OCASO, saludoPorHora, textoDeEntrada, variablesDeNavidad,
} from "../../src/lib/navidad/cielo";
import {
  esNivelDeEfectos, nivelPorDefecto, NIVELES_DE_EFECTOS, UMBRAL_ANCHO_MOVIL, UMBRAL_MEMORIA_LITE, UMBRAL_NUCLEOS_LITE,
} from "../../src/lib/navidad/efectos";
import {
  CLAVE_AMBIENTE_NAVIDAD, CLICS_AL_LOGO, crearContadorDeClics, crearVigiaDeInactividad, esHuevoDeNavidad, fondoEsOpaco,
  guardarAmbiente, HUEVOS_DE_NAVIDAD, huevoBajoElClic, INACTIVIDAD_MS, leerAmbienteGuardado, VENTANA_DE_CLICS_MS,
} from "../../src/lib/navidad/huevos";
import {
  acotarDt, crearAzar, crearMotor, DT_MAXIMO, detalleDeRafaga, PRESUPUESTO_POR_NIVEL, type NivelDeNieve,
} from "../../src/lib/navidad/nieve";
import {
  ESCALA_DE_CAMPANILLAS, esperaEntreNotas, ESPERA_MAXIMA_S, ESPERA_MINIMA_S, siguienteNota,
} from "../../src/lib/navidad/sonido";

const HEX = /^#[0-9a-f]{6}$/;
const hm = (h: number, m: number) => h * 60 + m;

describe("cielo de Navidad", () => {
  it("el sol sale a las 06:45 y se pone a las 20:45", () => {
    expect(AMANECER).toBe(hm(6, 45));
    expect(OCASO).toBe(hm(20, 45));
    const alba = estadoDelCieloNavidad(AMANECER);
    expect(alba.posSol).toEqual({ x: 0, y: 1 });
    expect(alba.solVisible).toBe(true);
    const ocaso = estadoDelCieloNavidad(OCASO);
    expect(Math.abs(ocaso.posSol.x - 1)).toBeLessThan(1e-9);
    expect(Math.abs(ocaso.posSol.y - 1)).toBeLessThan(1e-9);
    expect(estadoDelCieloNavidad(AMANECER - 1).solVisible).toBe(false);
    expect(estadoDelCieloNavidad(OCASO + 1).solVisible).toBe(false);
  });

  it("a mediodía solar el sol está en el cenit y la luna recorre la noche cruzando la medianoche", () => {
    const medio = estadoDelCieloNavidad((AMANECER + OCASO) / 2);
    expect(Math.abs(medio.posSol.x - 0.5)).toBeLessThan(1e-9);
    expect(Math.abs(medio.posSol.y)).toBeLessThan(1e-9);
    const medianoche = estadoDelCieloNavidad(0);
    expect(medianoche.lunaVisible).toBe(true);
    expect(medianoche.posLuna.x).toBeGreaterThan(0);
    expect(medianoche.posLuna.x).toBeLessThan(1);
    expect(estadoDelCieloNavidad(hm(12, 0)).lunaVisible).toBe(false);
    expect(estadoDelCieloNavidad(AMANECER - 1).posLuna.x).toBeGreaterThan(0.99);
  });

  it("las fases cambian en los bordes del crepúsculo", () => {
    const medio = DURACION_CREPUSCULO / 2;
    expect(estadoDelCieloNavidad(0).fase).toBe("noche");
    expect(estadoDelCieloNavidad(AMANECER - medio - 1).fase).toBe("noche");
    expect(estadoDelCieloNavidad(AMANECER - medio).fase).toBe("amanecer");
    expect(estadoDelCieloNavidad(AMANECER + medio).fase).toBe("dia");
    expect(estadoDelCieloNavidad(hm(13, 0)).fase).toBe("dia");
    expect(estadoDelCieloNavidad(OCASO - medio).fase).toBe("atardecer");
    expect(estadoDelCieloNavidad(OCASO + medio).fase).toBe("noche");
    expect(estadoDelCieloNavidad(MINUTOS_POR_DIA - 1).fase).toBe("noche");
  });

  it("normaliza minutos fuera de rango y rechaza los no finitos", () => {
    expect(estadoDelCieloNavidad(MINUTOS_POR_DIA)).toEqual(estadoDelCieloNavidad(0));
    expect(estadoDelCieloNavidad(-60)).toEqual(estadoDelCieloNavidad(MINUTOS_POR_DIA - 60));
    expect(normalizarMinuto(1500)).toBe(60);
    expect(() => normalizarMinuto(Number.NaN)).toThrow(RangeError);
    expect(() => variablesDeNavidad(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(minutoDelDia(new Date(2026, 11, 1, 13, 30, 30))).toBe(hm(13, 30) + 0.5);
  });

  it("da colores hexadecimales válidos a cualquier minuto y la medianoche es más oscura que el mediodía", () => {
    for (const minuto of [0, 1, 405, 780, 1245, 1439, 1440, -30, 5000, 1e6]) {
      const { arriba, abajo } = coloresDeNavidad(minuto);
      expect(arriba).toMatch(HEX);
      expect(abajo).toMatch(HEX);
    }
    const luz = ({ arriba, abajo }: { arriba: string; abajo: string }) => [arriba, abajo]
      .reduce((s, h) => s + parseInt(h.slice(1, 3), 16) + parseInt(h.slice(3, 5), 16) + parseInt(h.slice(5, 7), 16), 0);
    expect(luz(coloresDeNavidad(0))).toBeLessThan(luz(coloresDeNavidad(13 * 60)));
    expect(coloresDeNavidad(0)).toEqual(coloresDeNavidad(1440));
    expect(estadoDelCieloNavidad(13 * 60).colores).toEqual(coloresDeNavidad(13 * 60));
  });

  it("variablesDeNavidad: de noche hay estrellas y oscuridad; de día no; nunca NaN", () => {
    const noche = variablesDeNavidad(23 * 60);
    const dia = variablesDeNavidad(13 * 60);
    expect(noche.fase).toBe("noche");
    expect(dia.fase).toBe("dia");
    expect(Number(noche.variables["--estrellas"])).toBeGreaterThan(0.5);
    expect(Number(dia.variables["--estrellas"])).toBe(0);
    expect(Number(noche.variables["--oscuridad"])).toBeGreaterThan(Number(dia.variables["--oscuridad"]));
    expect(Number(variablesDeNavidad(OCASO).variables["--calidez"])).toBe(1);
    for (const { variables } of [noche, dia]) {
      for (const [nombre, valor] of Object.entries(variables)) {
        expect(nombre.startsWith("--")).toBe(true);
        expect(valor).not.toBe("");
        expect(valor).not.toContain("NaN");
      }
    }
  });
});

describe("textos de la entrada diaria", () => {
  it("fraseDeTemporada: cuenta regresiva, fechas especiales y fuera de diciembre", () => {
    const frase = (mes: number, dia: number) => fraseDeTemporada(new Date(2026, mes, dia));
    expect(frase(10, 30)).toBe("Ya huele a Navidad");
    expect(frase(11, 1)).toBe("Faltan 24 días para Navidad");
    expect(frase(11, 23)).toBe("Faltan 2 días para Navidad");
    expect(frase(11, 24)).toBe("Feliz Nochebuena");
    expect(frase(11, 25)).toBe("Feliz Navidad");
    expect(frase(11, 26)).toBe("Felices fiestas");
    expect(frase(11, 31)).toBe("Feliz año nuevo");
  });

  it("saluda por la hora como el Inicio de wiwo.sac y con el nombre solo si lo hay", () => {
    expect(saludoPorHora(hm(4, 59))).toBe("Buenas noches");
    expect(saludoPorHora(hm(5, 0))).toBe("Buenos días");
    expect(saludoPorHora(hm(12, 0))).toBe("Buenas tardes");
    expect(saludoPorHora(hm(18, 59))).toBe("Buenas tardes");
    expect(saludoPorHora(hm(19, 0))).toBe("Buenas noches");
    const fecha = new Date(2026, 11, 10);
    const con = textoDeEntrada(fecha, 9 * 60, "Ana");
    const sin = textoDeEntrada(fecha, 9 * 60, null);
    expect(con.titular).toBe("Buenos días, Ana");
    expect(sin.titular).toBe("Buenos días");
    expect(con.frase).toBe(fraseDeTemporada(fecha));
  });

  it("diaLocal da la clave del día para recordar la entrada una vez al día", () => {
    expect(diaLocal(new Date(2026, 11, 5, 23, 59))).toBe("2026-12-05");
    expect(diaLocal(new Date(2026, 0, 9))).toBe("2026-01-09");
  });
});

describe("nevada", () => {
  const niveles: NivelDeNieve[] = ["full", "lite"];

  it("el presupuesto de lite es menor que el de full y la ráfaga cabe sobre la nevada", () => {
    for (const clave of ["ambiente", "rafaga", "maximo"] as const) {
      expect(PRESUPUESTO_POR_NIVEL.lite[clave]).toBeLessThan(PRESUPUESTO_POR_NIVEL.full[clave]);
    }
    for (const nivel of niveles) {
      const { ambiente, rafaga, maximo } = PRESUPUESTO_POR_NIVEL[nivel];
      expect(ambiente + rafaga).toBeLessThanOrEqual(maximo);
    }
  });

  it("el motor nace con la nevada de fondo repartida dentro del lienzo", () => {
    for (const nivel of niveles) {
      const motor = crearMotor(1280, 720, nivel, crearAzar(7));
      expect(motor.copos.length).toBe(PRESUPUESTO_POR_NIVEL[nivel].ambiente);
      for (const c of motor.copos) {
        expect(c.x >= 0 && c.x <= 1280 && c.y >= 0 && c.y <= 720).toBe(true);
        expect(c.vida).toBe(-1);
      }
    }
  });

  it("acotarDt corta pausas largas y descarta valores inválidos", () => {
    expect(acotarDt(0.016)).toBe(0.016);
    expect(acotarDt(5)).toBe(DT_MAXIMO);
    for (const malo of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) expect(acotarDt(malo)).toBe(0);
  });

  it("la nevada de fondo se recicla sin crecer ni vaciarse, y un dt inválido no mueve nada", () => {
    const motor = crearMotor(800, 600, "full", crearAzar(3));
    const total = motor.copos.length;
    for (let i = 0; i < 2000; i++) motor.paso(0.05);
    expect(motor.copos.length).toBe(total);
    for (const c of motor.copos) expect(c.y).toBeLessThan(600 + 60);
    const quieto = crearMotor(800, 600, "lite", crearAzar(5));
    const antes = JSON.stringify(quieto.copos);
    quieto.paso(Number.NaN);
    quieto.paso(-3);
    expect(JSON.stringify(quieto.copos)).toBe(antes);
  });

  it("una ráfaga suma copos sin pasar del tope y se apaga sola; la ventisca empuja el viento y se calma", () => {
    for (const nivel of niveles) {
      const { ambiente, maximo } = PRESUPUESTO_POR_NIVEL[nivel];
      const motor = crearMotor(1000, 600, nivel, crearAzar(11));
      for (let i = 0; i < 20; i++) motor.rafaga("tormenta");
      expect(motor.copos.length).toBeGreaterThan(ambiente);
      expect(motor.copos.length).toBeLessThanOrEqual(maximo);
      for (let i = 0; i < 400; i++) motor.paso(0.05);
      expect(motor.copos.length).toBe(ambiente);
    }
    const motor = crearMotor(1000, 600, "full", crearAzar(2));
    motor.rafaga("tormenta");
    expect(Math.abs(motor.viento())).toBeGreaterThan(100);
    for (let i = 0; i < 400; i++) motor.paso(0.05);
    expect(Math.abs(motor.viento())).toBeLessThan(20);
  });

  it("la ráfaga local nace en el punto pedido", () => {
    const motor = crearMotor(1000, 600, "full", crearAzar(4));
    const antes = motor.copos.length;
    motor.rafaga("local", 300, 200);
    const nuevos = motor.copos.slice(antes);
    expect(nuevos.length).toBeGreaterThan(0);
    for (const c of nuevos) expect(c.x === 300 && c.y === 200 && c.vida > 0).toBe(true);
  });

  it("redimensionar escala los copos, rechaza tamaños inválidos y crearMotor exige un lienzo con tamaño", () => {
    const motor = crearMotor(1000, 500, "lite", crearAzar(9));
    const primero = { ...motor.copos[0] };
    motor.redimensionar(500, 250);
    expect(motor.copos[0]?.x).toBe((primero.x ?? 0) / 2);
    expect(motor.copos[0]?.y).toBe((primero.y ?? 0) / 2);
    const estable = motor.copos[0]?.x;
    motor.redimensionar(0, 100);
    motor.redimensionar(Number.NaN, 100);
    expect(motor.copos[0]?.x).toBe(estable);
    for (const [ancho, alto] of [[0, 100], [100, 0], [-1, 100], [Number.NaN, 100], [100, Number.POSITIVE_INFINITY]]) {
      expect(() => crearMotor(ancho as number, alto as number, "full")).toThrow(RangeError);
    }
  });

  it("mismo azar, misma nevada (el motor es determinista)", () => {
    const a = crearMotor(640, 480, "full", crearAzar(42));
    const b = crearMotor(640, 480, "full", crearAzar(42));
    for (let i = 0; i < 50; i++) {
      a.paso(0.04);
      b.paso(0.04);
    }
    expect(a.copos).toEqual(b.copos);
  });

  it("detalleDeRafaga valida lo que llega por el evento", () => {
    expect(detalleDeRafaga({ tipo: "tormenta" })).toEqual({ tipo: "tormenta" });
    expect(detalleDeRafaga({ tipo: "entrada", x: 1 })).toEqual({ tipo: "entrada" });
    expect(detalleDeRafaga({ tipo: "local", x: 10, y: 20 })).toEqual({ tipo: "local", x: 10, y: 20 });
    for (const malo of [null, undefined, 3, "tormenta", {}, { tipo: "otra" }, { tipo: "local" }, { tipo: "local", x: 1 },
      { tipo: "local", x: Number.NaN, y: 2 }, { tipo: "local", x: "1", y: 2 }]) {
      expect(detalleDeRafaga(malo)).toBeNull();
    }
  });
});

describe("huevos de pascua", () => {
  it("son el árbol, el muñeco y la casa, y la clave del ambiente es interna de wiwo.sac", () => {
    expect([...HUEVOS_DE_NAVIDAD]).toEqual(["arbol", "muneco", "casa"]);
    for (const huevo of HUEVOS_DE_NAVIDAD) expect(esHuevoDeNavidad(huevo)).toBe(true);
    for (const malo of ["", "conejo", "ARBOL", null, undefined]) expect(esHuevoDeNavidad(malo)).toBe(false);
    expect(CLAVE_AMBIENTE_NAVIDAD.startsWith("wiwo-nodes-")).toBe(true);
  });

  it("cinco clics al logo dentro de la ventana disparan la ventisca y los viejos se olvidan", () => {
    expect(CLICS_AL_LOGO).toBe(5);
    const contador = crearContadorDeClics();
    expect([0, 500, 1000, 1500, 2000].map((t) => contador.registrar(t))).toEqual([false, false, false, false, true]);
    expect(contador.registrar(2100)).toBe(false);
    const lento = crearContadorDeClics();
    for (const t of [0, 1000, 2000, 3000]) expect(lento.registrar(t)).toBe(false);
    expect(lento.registrar(3500)).toBe(false);
    expect(lento.registrar(3600)).toBe(true);
    expect(VENTANA_DE_CLICS_MS).toBeGreaterThan(0);
    expect(() => crearContadorDeClics(0)).toThrow(RangeError);
    expect(() => crearContadorDeClics(2.5)).toThrow(RangeError);
    expect(() => crearContadorDeClics(3, 0)).toThrow(RangeError);
  });

  it("el vigía suelta al zorrito a los 2 minutos, una vez por tramo, y no cuenta con la pestaña oculta", () => {
    expect(INACTIVIDAD_MS).toBe(120000);
    const vigia = crearVigiaDeInactividad(0);
    expect(vigia.revisar(119999, true)).toBe(false);
    expect(vigia.revisar(120000, true)).toBe(true);
    expect(vigia.revisar(125000, true)).toBe(false);
    vigia.actividad(1000000);
    expect(vigia.revisar(1060000, true)).toBe(false);
    expect(vigia.revisar(1120000, true)).toBe(true);
    const oculto = crearVigiaDeInactividad(0);
    expect(oculto.revisar(500000, false)).toBe(false);
    expect(oculto.revisar(510000, true)).toBe(false);
    expect(oculto.revisar(620000, true)).toBe(true);
    expect(() => crearVigiaDeInactividad(0, 0)).toThrow(RangeError);
  });

  it("el clic llega al huevo a través de lo translúcido y se detiene en lo opaco", () => {
    const marco = { huevo: null, opaco: false };
    const tarjeta = { huevo: null, opaco: true };
    const arbol = { huevo: "arbol", opaco: false };
    expect(huevoBajoElClic([marco, marco, arbol])).toBe("arbol");
    expect(huevoBajoElClic([marco, tarjeta, arbol])).toBeNull();
    expect(huevoBajoElClic([{ huevo: "casa", opaco: true }])).toBe("casa");
    expect(huevoBajoElClic([marco, { huevo: "logo", opaco: false }])).toBeNull();
    expect(huevoBajoElClic([])).toBeNull();
  });

  it("un fondo cuenta como opaco solo si casi no deja ver lo de abajo (el velo de la página no tapa)", () => {
    for (const fondo of ["", "transparent", "rgba(0, 0, 0, 0)", "rgba(255, 255, 255, 0.5)", "rgb(10 20 30 / 40%)",
      "color(srgb 1 1 1 / 0.2)", "color(srgb 0.04 0.11 0.08 / 0.84)", "rgba(10, 27, 20, 0.8)"]) {
      expect(fondoEsOpaco(fondo)).toBe(false);
    }
    for (const fondo of ["rgb(255, 255, 255)", "rgba(10, 20, 30, 1)", "rgb(10 20 30 / 95%)", "color(srgb 1 1 1)", "oklch(0.9 0.02 90)"]) {
      expect(fondoEsOpaco(fondo)).toBe(true);
    }
  });

  it("sin navegador el ambiente queda apagado y guardarlo no falla", () => {
    expect(leerAmbienteGuardado()).toBe(false);
    expect(() => guardarAmbiente(true)).not.toThrow();
  });
});

describe("campanillas", () => {
  it("siguienteNota camina por la escala de a uno o dos grados y nunca se sale", () => {
    const azar = crearAzar(21);
    let nota = siguienteNota(null, azar);
    for (let i = 0; i < 500; i++) {
      const siguiente = siguienteNota(nota, azar);
      expect(Number.isInteger(siguiente) && siguiente >= 0 && siguiente < ESCALA_DE_CAMPANILLAS.length).toBe(true);
      expect(Math.abs(siguiente - nota)).toBeLessThanOrEqual(2);
      nota = siguiente;
    }
    for (const malo of [-1, 99, 150]) {
      const reinicio = siguienteNota(malo, () => 0.5);
      expect(reinicio >= 0 && reinicio < ESCALA_DE_CAMPANILLAS.length).toBe(true);
    }
  });

  it("la nota es un índice de la escala: la frecuencia que suena está en el rango audible", () => {
    const nota = siguienteNota(null, crearAzar(3));
    const frecuencia = ESCALA_DE_CAMPANILLAS[nota];
    expect(frecuencia).toBeGreaterThan(300);
    expect(frecuencia).toBeLessThan(1000);
  });

  it("esperaEntreNotas queda entre el mínimo y el máximo", () => {
    expect(esperaEntreNotas(() => 0)).toBe(ESPERA_MINIMA_S);
    const azar = crearAzar(5);
    for (let i = 0; i < 200; i++) {
      const espera = esperaEntreNotas(azar);
      expect(espera).toBeGreaterThanOrEqual(ESPERA_MINIMA_S);
      expect(espera).toBeLessThanOrEqual(ESPERA_MAXIMA_S);
    }
  });
});

describe("nivel de efectos", () => {
  const ESCRITORIO = { nucleos: 8, memoria: 8, ancho: 1440 };

  it("solo full, lite y off son niveles", () => {
    expect([...NIVELES_DE_EFECTOS]).toEqual(["full", "lite", "off"]);
    for (const n of NIVELES_DE_EFECTOS) expect(esNivelDeEfectos(n)).toBe(true);
    for (const x of ["", "FULL", "medio", null, undefined, 1, {}]) expect(esNivelDeEfectos(x)).toBe(false);
  });

  it("un escritorio potente arranca en full; pantallas chicas, equipos modestos o ahorro de datos en lite", () => {
    expect(nivelPorDefecto(ESCRITORIO)).toBe("full");
    expect(nivelPorDefecto({ ...ESCRITORIO, ancho: UMBRAL_ANCHO_MOVIL - 1 })).toBe("lite");
    expect(nivelPorDefecto({ ...ESCRITORIO, ancho: UMBRAL_ANCHO_MOVIL })).toBe("full");
    expect(nivelPorDefecto({ ...ESCRITORIO, nucleos: UMBRAL_NUCLEOS_LITE })).toBe("lite");
    expect(nivelPorDefecto({ ...ESCRITORIO, nucleos: UMBRAL_NUCLEOS_LITE + 1 })).toBe("full");
    expect(nivelPorDefecto({ ...ESCRITORIO, memoria: UMBRAL_MEMORIA_LITE })).toBe("lite");
    expect(nivelPorDefecto({ ...ESCRITORIO, ahorroDeDatos: true })).toBe("lite");
  });

  it("los datos que el navegador no expone o no son válidos no fuerzan lite", () => {
    expect(nivelPorDefecto({ ancho: 1440 })).toBe("full");
    expect(nivelPorDefecto({ nucleos: 0, memoria: Number.NaN, ancho: 1440 })).toBe("full");
    expect(nivelPorDefecto({ ...ESCRITORIO, ancho: Number.NaN })).toBe("full");
  });
});
