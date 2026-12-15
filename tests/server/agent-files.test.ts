/**
 * «Alimentar con archivos» y la lectura diaria del sitio del Asistente IA. Datos ficticios.
 */
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { extractAgentFileText, learnFromAgentFiles } from "../../server/agent-files.js";
import type { AiProvider } from "../../server/ai-provider.js";
import { SiteKnowledgeRefresher, siteUrlsOf } from "../../server/site-knowledge-refresh.js";
import type { BrandAiAgent } from "../../server/types.js";

async function docx(body: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer" });
}
const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

async function xlsx(sheets: Record<string, string[][]>): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = workbook.addWorksheet(name);
    rows.forEach((row) => sheet.addRow(row));
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const agent: BrandAiAgent = {
  brandId: "b1", enabled: false, channels: ["instagram"],
  persona: { name: "", tone: "", formality: "tu", emojis: false, greeting: "", signOff: "", knowledge: "Despacho en 3 días.", neverSay: [] },
  handoff: { keywords: [], message: "", maxAiReplies: 6 }, defaultMessages: [],
} as BrandAiAgent;

describe("lectura de archivos de la marca", () => {
  it("lee párrafos y tablas de un Word", async () => {
    const bytes = await docx(`${p("Flujo SAC – Marca Demo")}${p("Horario: lunes a viernes 09:00 a 18:30")}<w:tbl><w:tr><w:tc>${p("Pregunta")}</w:tc><w:tc>${p("Respuesta")}</w:tc></w:tr><w:tr><w:tc>${p("¿Hacen envíos?")}</w:tc><w:tc>${p("Sí, a todo el país &amp; más")}</w:tc></w:tr></w:tbl>`);
    const { text } = await extractAgentFileText({ name: "Flujo.docx", bytes });
    expect(text).toContain("Horario: lunes a viernes 09:00 a 18:30");
    expect(text).toContain("¿Hacen envíos? | Sí, a todo el país & más");
  });

  it("lee las hojas de preguntas y salta las que traen datos de clientes", async () => {
    const bytes = await xlsx({
      "Q&A": [["", ""], ["Consultas", "Respuestas"], ["¿Tienen tienda?", "Sí, en el centro."]],
      "Reclamos ENE": [[""], ["URGENCIA", "FECHA", "USUARIO", "Nº PEDIDO", "NOMBRE", "RUT", "MAIL", "TELÉFONO"], ["alta", "1/1", "@persona", "123", "Persona Demo", "1-9", "demo@example.invalid", "+00 1"]],
    });
    const { text, skipped } = await extractAgentFileText({ name: "SAC.xlsx", bytes });
    expect(text).toContain("¿Tienen tienda? | Sí, en el centro.");
    expect(text).not.toContain("demo@example.invalid");
    expect(skipped).toEqual(["Reclamos ENE"]);
  });

  it("CSV de clientes no se lee; PDF pide convertirlo", async () => {
    const csv = Buffer.from("nombre cliente,correo,telefono\nPersona,demo@example.invalid,+00 1\n");
    expect((await extractAgentFileText({ name: "clientes.csv", bytes: csv })).skipped).toEqual(["clientes.csv"]);
    await expect(extractAgentFileText({ name: "guia.pdf", bytes: Buffer.from("%PDF") })).rejects.toThrow(/Word/);
  });

  it("la IA recibe el texto y lo que ya sabía, y la propuesta se limpia", async () => {
    let sent = "";
    const provider = {
      name: "test", model: "test",
      completeJson: async (request: { user: string }) => {
        sent = request.user;
        return {
          json: { conocimiento: "HORARIO\n- Lunes a viernes 09:00 a 18:30", tono: "Cercano y claro; 1 a 3 frases", trato: "usted", emojis: true, saludo: "¡Hola! 👋", despedida: "Equipo Demo", nunca_decir: ["Gratis"], razones: ["La guía pide usted"] },
          usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 },
        };
      },
    } as unknown as AiProvider;
    const result = await learnFromAgentFiles({
      brandName: "Marca Demo", agent,
      files: [
        { name: "Flujo.docx", bytes: await docx(p("Horario: lunes a viernes 09:00 a 18:30")) },
        { name: "viejo.doc", bytes: Buffer.from("x") },
      ],
    }, provider);
    expect(sent).toContain("Despacho en 3 días.");
    expect(sent).toContain("Horario: lunes a viernes");
    expect(result.knowledge).toContain("HORARIO");
    expect(result.persona).toMatchObject({ formality: "usted", emojis: true, signOff: "Equipo Demo", neverSay: ["gratis"], basis: "el archivo Flujo.docx" });
    expect(result.files.find((file) => file.name === "viejo.doc")).toMatchObject({ ok: false });
  });
});

describe("lectura diaria del sitio", () => {
  it("arma las direcciones como la web", () => {
    expect(siteUrlsOf({ persona: { ...agent.persona, website: "marca.cl, http://marca.cl/tiendas" } })).toEqual(["https://marca.cl", "https://marca.cl/tiendas"]);
  });

  it("lee una vez al día desde las 23:59 de Chile y guarda aparte de «Lo que puede contar»", async () => {
    let saved: BrandAiAgent | undefined;
    const stored: BrandAiAgent = { ...agent, persona: { ...agent.persona, website: "https://marca.example" } };
    const repository = {
      snapshotCatalog: async () => ({ brands: [{ id: "b1", name: "Marca Demo", active: true, account: { active: true } }] }),
      listBrandAiAgents: async () => [saved ?? stored],
      saveBrandAiAgent: async (value: BrandAiAgent) => { saved = value; },
    };
    const page = `<html><body><main>${"Tiendas: Calle Demo 123, horario 10 a 20. ".repeat(20)}</main></body></html>`;
    let now = new Date("2026-12-15T23:00:00-03:00");
    const refresher = new SiteKnowledgeRefresher({
      repository: repository as never,
      provider: () => ({
        name: "test", model: "test",
        completeJson: async () => ({ json: { conocimiento: "TIENDAS\n- Calle Demo 123" }, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 } }),
      }) as unknown as AiProvider,
      brandAllowed: () => true,
      fetchImpl: async () => new Response(page, { status: 200, headers: { "content-type": "text/html" } }),
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      now: () => now,
    });
    expect(await refresher.tick()).toBe(0);
    now = new Date("2026-12-15T23:59:30-03:00");
    expect(await refresher.tick()).toBe(1);
    expect(saved?.siteKnowledge).toMatchObject({ text: "TIENDAS\n- Calle Demo 123", pagesRead: 1 });
    expect(saved?.persona.knowledge).toBe("Despacho en 3 días.");
    // El mismo día no vuelve a leer.
    expect(await refresher.tick()).toBe(0);
  });
});

describe("correos escondidos por Cloudflare", () => {
  it("se reponen al leer el sitio", async () => {
    const { htmlToText } = await import("../../server/website-knowledge.js");
    const email = "contacto@marca.example";
    const key = 0x42;
    const hex = key.toString(16) + [...email].map((char) => (char.charCodeAt(0) ^ key).toString(16).padStart(2, "0")).join("");
    const html = `<p>Escríbenos a <a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="${hex}">[email&#160;protected]</a></p>`
      + `<p><a href="/cdn-cgi/l/email-protection#${hex}">Correo</a></p><p>Otro: [email&#160;protected]</p>`;
    const text = htmlToText(html);
    expect(text).toContain(`Escríbenos a ${email}`);
    expect(text).toContain(`Correo (${email})`);
    expect(text).not.toContain("protected");
  });
});
