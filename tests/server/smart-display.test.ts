/**
 * Smart Display de SAC: temas (social, reclamo, sensible, general, positivo, otros), críticos
 * abiertos por cuenta (uno por conversación) y cuentas activas. Datos ficticios.
 */
import { describe, expect, it } from "vitest";
import { buildSmartDisplay, isCritical, openCriticalCases, isSocialText, themeOf } from "../../server/smart-display.js";
import { groupInboxContacts } from "../../server/inbox-contacts.js";
import type { Brand, Interaction } from "../../server/types.js";

const NOW = new Date("2026-11-30T15:00:00.000Z");
const FROM = new Date("2026-11-30T03:00:00.000Z");

function brand(id: string, inSac: boolean): Brand {
  return {
    id,
    name: `Marca ${id}`,
    color: "#000",
    active: true,
    account: { id: `acc-${id}`, brandId: id, name: id, handle: `@${id}`, channels: ["instagram"], active: true, ...(inSac ? { sacChannels: ["instagram"] } : {}) },
  } as Brand;
}

let counter = 0;
function message(brandId: string, text: string, extra: Partial<Interaction> = {}): Interaction {
  counter += 1;
  const id = `m${counter}`;
  return {
    id,
    externalId: id,
    brandId,
    accountId: `acc-${brandId}`,
    channel: "instagram",
    type: "comment",
    direction: "inbound",
    customerName: "Cliente",
    customerHandle: id,
    text,
    category: "sin_clasificar",
    sentiment: "neutral",
    confidence: 0.5,
    status: "new",
    source: "metricool",
    createdAt: "2026-11-30T12:00:00.000Z",
    updatedAt: "2026-11-30T12:00:00.000Z",
    version: 1,
    internalNotes: [],
    audit: [],
    metricoolRef: { conversationId: id, threadId: id },
    ...extra,
  } as Interaction;
}

describe("Smart Display de SAC", () => {
  it("agrupa por tema", () => {
    expect(isSocialText("Vamos a funar a esta marca, qué vergüenza")).toBe(true);
    expect(themeOf(message("a", "Esto es una polémica total"))).toBe("social");
    expect(themeOf(message("a", "¿Cuánto cuesta?", { category: "precio" }))).toBe("general");
    expect(themeOf(message("a", "pésimo servicio", { category: "reclamo" }))).toBe("reclamo");
    expect(themeOf(message("a", "me cobraron dos veces", { category: "pago" }))).toBe("sensible");
    expect(themeOf(message("a", "¡Gracias!", { category: "agradecimiento" }))).toBe("positivo");
    expect(themeOf(message("a", "jaja"))).toBe("otros");
    expect(themeOf(message("a", "Ya van más de 20 días hábiles y no me han dado solución"))).toBe("reclamo");
    expect(themeOf(message("a", "", { metricoolRef: { contentContext: { kind: "story_mention" } } }))).toBe("menciones");
  });

  it("marca crítico solo lo abierto con una palabra gatillo", () => {
    expect(isCritical(message("a", "los voy a funar"))).toBe(true);
    expect(isCritical(message("a", "Llamaré a mi abogado"))).toBe(true);
    expect(isCritical(message("a", "Esto es un incumplimiento de contrato"))).toBe(true);
    expect(isCritical(message("a", "Voy a ir al SERNAC, conozco la ley"))).toBe(true);
    expect(isCritical(message("a", "los voy a funar", { status: "replied" }))).toBe(false);
    // Ya no por categoría, riesgo del protocolo ni la marca de la IA (casos comunes salían críticos).
    expect(isCritical(message("a", "hola", { category: "legal" }))).toBe(false);
    expect(isCritical(message("a", "hola", { aiTriage: { sensible: true } as Interaction["aiTriage"] }))).toBe(false);
    expect(isCritical(message("a", "Hola más información de cómo obtener un auto a cuotas y sin pie"))).toBe(false);
    expect(isCritical(message("a", "Muchas gracias, saludos"))).toBe(false);
    expect(isCritical(message("a", "Me encanta la leyenda de este modelo"))).toBe(false);
    expect(isCritical(message("a", "¿tienen talla 42?", { category: "stock" }))).toBe(false);
  });

  it("cuenta cuentas activas, temas del período y críticos por cuenta", () => {
    const brands = [brand("a", true), brand("b", true), brand("c", false)];
    const interactions = [
      message("a", "¿Precio?", { category: "precio" }),
      message("a", "Qué escándalo lo que hicieron", { type: "dm", metricoolRef: { conversationId: "dm-1" } }),
      message("a", "Y además los voy a funar", { type: "dm", metricoolRef: { conversationId: "dm-1" }, createdAt: "2026-11-30T13:00:00.000Z" }),
      message("b", "Llamaré a mi abogado", { category: "legal" }),
      message("b", "Antes del período", { createdAt: "2026-11-29T10:00:00.000Z" }),
      message("a", "Equipo", { direction: "outbound" }),
      message("a", "Cargado a mano", { source: "planilla" }),
      message("c", "Fuera del alcance funa"),
    ];
    const data = buildSmartDisplay({ brands: brands.slice(0, 2), allBrands: brands, interactions, from: FROM, to: NOW, now: NOW });
    expect(data.accounts).toEqual({ active: 2, inSac: 2, total: 3 });
    expect(data.totals).toEqual({ messages: 4, dms: 2, comments: 2, reviews: 0 });
    expect(data.themes.comments.general).toBe(1);
    expect(data.themes.comments.sensible).toBe(1);
    expect(data.themes.dms.social).toBe(2);
    // La conversación con dos mensajes críticos cuenta una vez.
    expect(data.critical).toMatchObject({ total: 2, dms: 1, comments: 1 });
    expect(data.critical.accounts.map((row) => [row.brandId, row.dms, row.comments])).toEqual([["a", 1, 0], ["b", 0, 1]]);
  });

  it("usa las palabras gatillo para el tema y muestra por qué; lo respondido deja de verse", () => {
    expect(themeOf(message("a", "Voy a ir al Sernac"))).toBe("sensible");
    expect(themeOf(message("a", "Esto es una estafa", { category: "precio" }))).toBe("sensible");
    expect(themeOf(message("a", "Los voy a exponer en redes"))).toBe("social");
    const brands = [brand("a", true)];
    const interactions = [
      message("a", "Los voy a funar", { type: "dm", metricoolRef: { conversationId: "c1" } }),
      message("a", "Llamaré a mi abogado", { metricoolRef: { conversationId: "c2", threadId: "c2" } }),
      message("a", "Voy a ir al Sernac", { status: "replied", metricoolRef: { conversationId: "c3", threadId: "c3" } }),
    ];
    const data = buildSmartDisplay({ brands, allBrands: brands, interactions, from: FROM, to: NOW, now: NOW });
    expect(data.critical).toMatchObject({ total: 2, dms: 1, comments: 1 });
    expect(data.critical.accounts[0]!.triggers.sort()).toEqual(["abogado", "funa"]);
  });

  it("cuenta los mensajes respondidos del período", () => {
    const brands = [brand("a", true)];
    const interactions = [
      message("a", "¿Precio?", { status: "replied" }),
      message("a", "Hola", { type: "dm", status: "replied" }),
      message("a", "¿Stock?"),
      message("a", "Respondido antes", { status: "replied", createdAt: "2026-11-29T10:00:00.000Z" }),
    ];
    const data = buildSmartDisplay({ brands, allBrands: brands, interactions, from: FROM, to: NOW, now: NOW });
    expect(data.answered).toEqual({ total: 2, dms: 1, comments: 1 });
    expect(data.totals.messages).toBe(3);
  });
});

describe("clasificación en las listas", () => {
  it("la bandeja envía el tema y si es crítico del mensaje del cliente", async () => {
    const { publicInboxInteraction } = await import("../../server/inbox-contacts.js");
    const critical = publicInboxInteraction(message("a", "Los voy a funar por esto", { type: "dm" }));
    expect(critical).toMatchObject({ theme: "social", critical: true });
    const general = publicInboxInteraction(message("a", "¿Tienen talla 40?", { type: "dm", category: "stock" }));
    expect(general.theme).toBe("general");
    expect(general.critical).toBeUndefined();
    expect(publicInboxInteraction(message("a", "Hola", { direction: "outbound" })).theme).toBeUndefined();
  });
});

describe("openCriticalCases (alerta de la barra superior)", () => {
  it("lista los críticos abiertos de todas las cuentas visibles, sin límite de antigüedad, sin los respondidos ni de cuentas ocultas", () => {
    const hidden = { ...brand("c", false), active: false } as Brand;
    const cases = openCriticalCases({
      brands: [brand("a", true), brand("b", false), hidden],
      contacts: groupInboxContacts([
        message("a", "Voy a poner una demanda", { customerName: "Ana Ficticia" }),
        message("b", "Esto es una funa", { type: "dm", createdAt: "2026-11-30T14:00:00.000Z" }),
        message("a", "Llamaré a mi abogado", { status: "replied" }),
        message("a", "Me estafaron", { createdAt: "2026-11-20T12:00:00.000Z" }),
        message("c", "Demanda colectiva"),
        message("a", "Hola, ¿tienen talla 40?"),
        // La misma persona con dos críticos y un mensaje más nuevo: una sola fila, el crítico más reciente.
        message("b", "Voy al Sernac", { customerHandle: "misma", metricoolRef: { actorId: "misma", conversationId: "x1", threadId: "x1" }, createdAt: "2026-11-29T10:00:00.000Z" }),
        message("b", "Esto es un robo", { customerHandle: "misma", metricoolRef: { actorId: "misma", conversationId: "x2", threadId: "x2" }, createdAt: "2026-11-29T11:00:00.000Z" }),
        message("b", "¿Y?", { customerHandle: "misma", metricoolRef: { actorId: "misma", conversationId: "x3", threadId: "x3" }, createdAt: "2026-11-29T12:00:00.000Z" }),
      ]),
    });
    expect(cases.map((item) => [item.brandId, item.type, item.trigger])).toEqual([["b", "dm", "funa"], ["a", "comment", "demanda"], ["b", "comment", "robo"], ["a", "comment", "estafa"]]);
    expect(cases[1]).toMatchObject({ brandName: "Marca a", customerName: "Ana Ficticia", accountId: "acc-a" });
  });
});
