import { describe, expect, it } from "vitest";
import { inboxCountLabel } from "../../src/lib/inbox-count-label.js";

describe("contador de la Bandeja SAC", () => {
  it("separa mensajes, comentarios y reseñas", () => {
    expect(inboxCountLabel({ messageCount: 1, dmCount: 0, commentCount: 1, reviewCount: 0 })).toBe("1 comentario");
    expect(inboxCountLabel({ messageCount: 3, dmCount: 3, commentCount: 0, reviewCount: 0 })).toBe("3 mensajes");
    expect(inboxCountLabel({ messageCount: 4, dmCount: 1, commentCount: 2, reviewCount: 1 })).toBe("1 mensaje · 2 comentarios · 1 reseña");
    expect(inboxCountLabel({ messageCount: 2, dmCount: 0, commentCount: 0, reviewCount: 0 })).toBe("2 mensajes");
    expect(inboxCountLabel(undefined)).toBe("1 mensaje");
  });
});
