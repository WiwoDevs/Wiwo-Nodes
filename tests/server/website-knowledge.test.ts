/**
 * «Leer el sitio con IA»: solo sitios públicos https (nunca direcciones internas, tampoco por
 * redirección), texto legible con los datos de tiendas, enlaces útiles del mismo sitio y un
 * resumen que vuelve para revisar. Sitios y datos ficticios.
 */
import { describe, expect, it } from "vitest";
import {
  assertPublicHttpsUrl,
  discoverUsefulLinks,
  htmlToText,
  isPrivateAddress,
  learnFromWebsite,
  type LookupFn,
} from "../../server/website-knowledge.js";
import { BYTEPLUS_DEFAULT_MODEL, type AiProvider } from "../../server/ai-provider.js";

const publicLookup: LookupFn = async (host) => [{ address: host.startsWith("interno") ? "10.0.0.5" : "93.184.216.34", family: 4 }];

const HOME = `<!doctype html><html><head><title>Marca Ficticia</title>
<script type="application/ld+json">{"@type":"Store","name":"Tienda Centro","address":{"@type":"PostalAddress","streetAddress":"Calle Falsa 123"},"openingHours":"Mo-Sa 10:00-20:00"}</script>
<script>window.tracking = "no";</script><style>.x{}</style></head>
<body><nav><a href="/tiendas">Nuestras tiendas</a><a href="https://otro-sitio.test/tiendas">Afuera</a><a href="/blog/moda">Blog</a><a href="/ayuda/cambios-y-devoluciones">Cambios</a></nav>
<p>Despacho gratis sobre $49.990 a todo Chile.</p></body></html>`;
const STORES = "<html><body><h1>Tiendas</h1><ul><li>Tienda Centro: Calle Falsa 123, Santiago. Lunes a sábado 10:00 a 20:00.</li><li>Tienda Costa: Av. Ficticia 456, Viña del Mar.</li></ul></body></html>";

function fakeFetch(pages: Record<string, { status?: number; body?: string; location?: string; type?: string }>) {
  const calls: string[] = [];
  const fetchImpl = async (input: string) => {
    calls.push(input);
    const page = pages[input];
    if (!page) return new Response("no", { status: 404 });
    return new Response(page.body ?? "", {
      status: page.status ?? 200,
      headers: { "content-type": page.type ?? "text/html; charset=utf-8", ...(page.location ? { location: page.location } : {}) },
    });
  };
  return { calls, fetchImpl };
}

describe("leer el sitio de la marca", () => {
  it("nunca consulta direcciones internas", async () => {
    expect(isPrivateAddress("127.0.0.1")).toBe(true);
    expect(isPrivateAddress("10.1.2.3")).toBe(true);
    expect(isPrivateAddress("172.20.0.1")).toBe(true);
    expect(isPrivateAddress("192.168.1.10")).toBe(true);
    expect(isPrivateAddress("169.254.169.254")).toBe(true);
    expect(isPrivateAddress("::1")).toBe(true);
    expect(isPrivateAddress("::ffff:10.0.0.1")).toBe(true);
    expect(isPrivateAddress("fd00::1")).toBe(true);
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    await expect(assertPublicHttpsUrl("http://www.marca.test", publicLookup)).rejects.toMatchObject({ code: "HTTPS_ONLY" });
    await expect(assertPublicHttpsUrl("https://localhost/", publicLookup)).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    await expect(assertPublicHttpsUrl("https://10.0.0.1/", publicLookup)).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    await expect(assertPublicHttpsUrl("https://interno.marca.test/", publicLookup)).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    await expect(assertPublicHttpsUrl("https://user:clave@www.marca.test/", publicLookup)).rejects.toMatchObject({ code: "INVALID_URL" });
    await expect(assertPublicHttpsUrl("https://www.marca.test:8443/", publicLookup)).rejects.toMatchObject({ code: "INVALID_URL" });
    expect((await assertPublicHttpsUrl("https://www.marca.test/tiendas#mapa", publicLookup)).toString()).toBe("https://www.marca.test/tiendas");
  });

  it("saca el texto visible y los datos de tiendas, sin scripts", () => {
    const text = htmlToText(HOME);
    expect(text).toContain("TÍTULO: Marca Ficticia");
    expect(text).toContain("Calle Falsa 123");
    expect(text).toContain("Despacho gratis sobre $49.990");
    expect(text).not.toContain("window.tracking");
  });

  it("sigue solo enlaces útiles del mismo sitio", () => {
    expect(discoverUsefulLinks(HOME, "https://www.marca.test/")).toEqual([
      "https://www.marca.test/tiendas",
      "https://www.marca.test/ayuda/cambios-y-devoluciones",
    ]);
  });

  it("lee el sitio, sigue los enlaces útiles, frena redirecciones internas y resume con IA", async () => {
    const { calls, fetchImpl } = fakeFetch({
      "https://www.marca.test/": { body: HOME },
      "https://www.marca.test/tiendas": { body: STORES },
      "https://www.marca.test/ayuda/cambios-y-devoluciones": { status: 302, location: "https://interno.marca.test/cambios" },
    });
    let prompt = "";
    const provider: AiProvider = {
      name: "byteplus",
      model: BYTEPLUS_DEFAULT_MODEL,
      async completeJson(request) {
        prompt = request.user;
        return { model: BYTEPLUS_DEFAULT_MODEL, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, json: { conocimiento: "TIENDAS\n- Tienda Centro: Calle Falsa 123, Santiago. Lu a sá 10:00-20:00." } };
      },
    };
    const result = await learnFromWebsite({ brandName: "Marca Ficticia", urls: ["https://www.marca.test/"] }, provider, { fetchImpl, lookup: publicLookup });
    expect(result.knowledge).toContain("Tienda Centro");
    expect(result.pages).toEqual([
      { url: "https://www.marca.test/", ok: true },
      { url: "https://www.marca.test/tiendas", ok: true },
      { url: "https://www.marca.test/ayuda/cambios-y-devoluciones", ok: false, reason: "Esa dirección no es un sitio público." },
    ]);
    expect(prompt).toContain("Tienda Costa");
    expect(calls.some((url) => url.includes("interno"))).toBe(false);
    expect(calls.some((url) => url.includes("otro-sitio"))).toBe(false);
  });
});

describe("resumen sin información útil", () => {
  it("avisa en vez de guardar un texto que dice que no hay información", async () => {
    const { fetchImpl } = fakeFetch({ "https://www.marca.test/": { body: "<html><body><h1>Bienvenido</h1><p>Selecciona tu idioma para continuar al sitio.</p><p>Español · English · Português</p></body></html>" } });
    const provider: AiProvider = {
      name: "byteplus",
      model: BYTEPLUS_DEFAULT_MODEL,
      async completeJson() {
        return { model: BYTEPLUS_DEFAULT_MODEL, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, json: { conocimiento: "No hay información suficiente en las páginas proporcionadas sobre tiendas ni contacto." } };
      },
    };
    await expect(learnFromWebsite({ brandName: "Marca", urls: ["https://www.marca.test/"] }, provider, { fetchImpl, lookup: publicLookup }))
      .rejects.toMatchObject({ code: "AI_EMPTY" });
  });
});
