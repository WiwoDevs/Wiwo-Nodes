/**
 * Temporada del estilo Navidad (copiado de WiwoLab): mismas fechas que Lab, hora de Santiago y
 * extremos inclusivos.
 */
import { describe, expect, it } from "vitest";
import { NAVIDAD_SEASONS, navidadSeasonFor, santiagoDateKey } from "../../src/lib/navidad-season";

describe("temporada de Navidad", () => {
  it("usa las mismas fechas que WiwoLab, con los extremos incluidos", () => {
    expect(NAVIDAD_SEASONS).toContainEqual({ from: "2026-11-29", to: "2026-12-15" });
    expect(navidadSeasonFor("2026-11-28")).toBeNull();
    expect(navidadSeasonFor("2026-11-29")).toEqual({ from: "2026-11-29", to: "2026-12-15" });
    expect(navidadSeasonFor("2026-12-15")).not.toBeNull();
    expect(navidadSeasonFor("2026-12-16")).toBeNull();
  });

  it("cuenta el día en hora de Santiago, no en UTC", () => {
    // 02:00 UTC del 29/11 todavía es 28/11 en Santiago (UTC-3 en verano).
    expect(santiagoDateKey(new Date("2026-11-29T02:00:00Z"))).toBe("2026-11-28");
    expect(santiagoDateKey(new Date("2026-11-29T04:00:00Z"))).toBe("2026-11-29");
  });
});
