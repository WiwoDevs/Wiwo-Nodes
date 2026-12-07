import { describe, expect, it } from "vitest";
import { buildSacRows } from "../../server/sac-rows.js";
import type { Brand, Interaction } from "../../server/types.js";

const brand = {
  id: "colbun",
  name: "COLBÚN",
  active: true,
  account: { id: "colbun-account", handle: "@energiacolbun", name: "COLBÚN", active: true },
} as Brand;

function caso(overrides: Partial<Interaction>): Interaction {
  return {
    id: crypto.randomUUID(),
    brandId: "colbun",
    accountId: "colbun-account",
    direction: "inbound",
    channel: "instagram",
    type: "dm",
    status: "pending",
    sentiment: "negative",
    category: "reclamo",
    customerName: "Ana Cliente",
    customerHandle: "@ana",
    text: "No me llegó el pedido",
    createdAt: "2026-08-15T14:30:00.000Z",
    internalNotes: [],
    ...overrides,
  } as Interaction;
}

describe("buildSacRows", () => {
  it("proyecta una interacción al formato de planilla SAC", () => {
    const { rows } = buildSacRows(brand, [caso({})]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      brandKey: "colbun",
      brandLabel: "COLBÚN",
      fechaComentario: "2026-08-15",
      plataforma: "Instagram",
      canal: "@energiacolbun",
      usuario: "Ana Cliente (@ana)",
      reclamo: "No me llegó el pedido",
      categoria: "Reclamos",
      tonalidad: "Negativa",
      estado: "Pendiente",
      mes: "Agosto",
    });
  });

  it("descarta los mensajes salientes: una fila SAC es lo que dijo el cliente", () => {
    const { rows } = buildSacRows(brand, [caso({ direction: "outbound" })]);
    expect(rows).toHaveLength(0);
  });

  it("ignora interacciones de otra marca", () => {
    const { rows } = buildSacRows(brand, [caso({ brandId: "otra" })]);
    expect(rows).toHaveLength(0);
  });

  it("recorta por período usando días completos de Chile", () => {
    // Agosto en Chile es UTC−4: el 1 empieza a las 04:00 UTC y el 31 termina a las 03:59 UTC del 1/9.
    const casos = [
      caso({ createdAt: "2026-08-01T03:30:00.000Z" }),
      caso({ createdAt: "2026-08-01T04:30:00.000Z" }),
      caso({ createdAt: "2026-09-01T03:30:00.000Z" }),
      caso({ createdAt: "2026-09-01T04:30:00.000Z" }),
    ];
    const { rows } = buildSacRows(brand, casos, { from: "2026-08-01", to: "2026-08-31" });
    expect(rows.map((row) => row.fechaComentario)).toEqual(["2026-08-31", "2026-08-01"]);
  });

  it("cuenta los descartes por fecha inutilizable en vez de inventar una", () => {
    const { rows, droppedNoDate } = buildSacRows(brand, [caso({ createdAt: "sin fecha" })]);
    expect(rows).toHaveLength(0);
    expect(droppedNoDate).toBe(1);
  });

  it("ordena de más reciente a más antiguo", () => {
    const { rows } = buildSacRows(brand, [
      caso({ createdAt: "2026-08-01T10:00:00.000Z" }),
      caso({ createdAt: "2026-08-20T10:00:00.000Z" }),
      caso({ createdAt: "2026-08-10T10:00:00.000Z" }),
    ]);
    expect(rows.map((row) => row.fechaComentario)).toEqual(["2026-08-20", "2026-08-10", "2026-08-01"]);
  });

  it("traduce cada canal y sentimiento a la etiqueta de la planilla", () => {
    const { rows } = buildSacRows(brand, [
      caso({ channel: "facebook", sentiment: "positive", status: "replied" }),
      caso({ channel: "tiktok", sentiment: "neutral", status: "escalated" }),
    ]);
    expect(rows.map((row) => [row.plataforma, row.tonalidad, row.estado])).toEqual(
      expect.arrayContaining([
        ["Facebook", "Positiva", "Resuelto"],
        ["TikTok", "Neutra", "Derivado"],
      ]),
    );
  });

  it("resume el contexto interno sin copiar el texto de las notas", () => {
    const { rows } = buildSacRows(brand, [caso({
      type: "comment",
      respondedAt: "2026-08-16T09:00:00.000Z",
      internalNotes: [{ id: "n1", text: "dato sensible del cliente", authorId: "u1", at: "2026-08-15T15:00:00.000Z" }],
    } as Partial<Interaction>)]);
    const observacion = rows[0]!.observacion;
    expect(observacion).toContain("Comentario en publicación");
    expect(observacion).toContain("1 nota interna");
    expect(observacion).toContain("Respondido el 2026-08-16");
    expect(observacion).not.toContain("dato sensible");
  });

  it("no duplica el nombre cuando el handle coincide", () => {
    const { rows } = buildSacRows(brand, [caso({ customerName: "ana", customerHandle: "@ana" })]);
    expect(rows[0]!.usuario).toBe("ana");
  });

  it("entrega solo casos SAC: el ruido social se cuenta aparte salvo que se pida", () => {
    const interacciones = [
      caso({}),
      caso({ text: "😍😍" }),
      caso({ text: "@amiga mira" }),
      caso({ text: "😍", sacTriage: { categoria: "agradecimiento", esCasoSac: true, requiereDerivacion: false, confianza: 1, clasificadoEn: "", modelo: "manual" } }),
    ];
    const soloCasos = buildSacRows(brand, interacciones);
    expect(soloCasos.rows).toHaveLength(2);
    expect(soloCasos.droppedNoise).toBe(2);
    const conRuido = buildSacRows(brand, interacciones, { incluirRuido: true });
    expect(conRuido.rows).toHaveLength(4);
    expect(conRuido.droppedNoise).toBe(0);
  });

  it("usa los estados que reconoce METRIQ", () => {
    const estados = (["new", "pending", "drafted", "replied", "escalated", "resolved"] as const)
      .map((status) => buildSacRows(brand, [caso({ status })]).rows[0]!.estado);
    expect(estados).toEqual(["Pendiente", "Pendiente", "En proceso", "Resuelto", "Derivado", "Resuelto"]);
  });
});
