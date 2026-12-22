import { describe, expect, it } from "vitest";
import { isExternalEmail } from "../../src/lib/company-email.js";

describe("isExternalEmail", () => {
  it("avisa por correos fuera de la empresa y de los dominios del servidor", () => {
    expect(isExternalEmail("persona@gmail.com")).toBe(true);
    expect(isExternalEmail(" Persona@WIWO.me ")).toBe(false);
    expect(isExternalEmail("persona@mgcglobalgroup.com")).toBe(false);
    expect(isExternalEmail("persona@cliente.test", ["Cliente.test"])).toBe(false);
  });

  it("no confunde dominios parecidos con los de la empresa", () => {
    expect(isExternalEmail("persona@wiwo.me.ejemplo.test")).toBe(true);
    expect(isExternalEmail("persona@otrowiwo.me")).toBe(true);
    expect(isExternalEmail("persona@wiwo.mee")).toBe(true);
  });
});
