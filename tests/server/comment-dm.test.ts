/**
 * Respuesta privada (DM) a comentarios de posts elegidos, por el workflow de WiWO Talk.
 * Datos ficticios; HighLevel simulado.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { defaultAgent } from "../../server/ai-agent.js";
import { BYTEPLUS_DEFAULT_MODEL, type AiProvider } from "../../server/ai-provider.js";
import { COMMENT_DM_SKIP, CommentDmService, commentWebhookPayload, decideCommentDm } from "../../server/comment-dm/service.js";
import { CredentialVault } from "../../server/credential-vault.js";
import { publicInboxInteraction } from "../../server/inbox-contacts.js";
import { verifiedLinks } from "../../server/comment-dm/suggest.js";
import type { BrandAiAgent, Interaction } from "../../server/types.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function headers(role: "viewer" | "agent" | "supervisor" | "admin") {
  return {
    "x-sac-user-id": `user-${role}`,
    "x-sac-user-name": `Usuario ${role}`,
    "x-sac-tenant-id": "tenant-test",
    "x-sac-role": role,
    "x-sac-brand-ids": "*",
  };
}

function provider(texto = "¡Hola {nombre}! La oferta de Speciali está acá: https://tienda.example/speciali") {
  const calls: string[] = [];
  const ai: AiProvider = {
    name: "byteplus",
    model: BYTEPLUS_DEFAULT_MODEL,
    async completeJson(request) {
      calls.push(request.user);
      return {
        model: BYTEPLUS_DEFAULT_MODEL,
        usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
        json: { texto, fuentesQa: [], usaConocimiento: true, sinRespuesta: false, requiereHumano: false, motivo: "Oferta del post." },
      };
    },
  };
  return { ai, calls };
}

async function makeApp(ai: AiProvider) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-comment-dm-"));
  directories.push(directory);
  const config = loadConfig({
    METRICOOL_MODE: "demo",
    SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
    SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
    SAC_FLOW_TRUST_ACTOR_HEADERS: "true",
    SAC_FLOW_AI_BRAND_IDS: "*",
  }, directory);
  const app = await buildApp({ config, aiProvider: ai });
  apps.push(app);
  return app;
}

const POST_ID = "post-speciali";

function agentBody(commentDm: Partial<NonNullable<BrandAiAgent["commentDm"]>> = {}) {
  const base = defaultAgent({ id: "brand-01" });
  const { brandId: _brandId, ...rest } = base;
  return {
    ...rest,
    persona: { ...base.persona, name: "Sofi" },
    commentDm: {
      enabled: true,
      posts: [{
        postId: POST_ID,
        label: "De la cancha a la calle",
        instructions: "20% de descuento en Speciali hasta el domingo.",
        links: ["https://tienda.example/speciali"],
        keywords: [],
        active: true,
      }],
      ...commentDm,
    },
  };
}

function comment(text: string, extra: Partial<Interaction> = {}): Interaction {
  const at = new Date(Date.now() - 10 * 60_000).toISOString();
  const id = randomUUID();
  return {
    id,
    externalId: `test-${id}`,
    brandId: "brand-01",
    accountId: "acc-brand-01",
    channel: "instagram",
    type: "comment",
    direction: "inbound",
    customerName: "ana.prueba",
    customerHandle: "ana.prueba",
    text,
    category: "",
    sentiment: "neutral",
    confidence: 0.5,
    status: "new",
    source: "metricool",
    createdAt: at,
    updatedAt: at,
    version: 1,
    internalNotes: [],
    audit: [],
    metricoolRef: { postId: POST_ID, post: { id: POST_ID, text: "De la cancha a la calle, las Speciali" }, commentId: `c-${id}`, threadId: `t-${id}` },
    ...extra,
  } as Interaction;
}

async function setUp(ai: AiProvider) {
  const app = await makeApp(ai);
  const brand = (await app.sacFlow.repository.snapshotCatalog()).brands.find((item) => item.id === "brand-01")!;
  const saved = await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("supervisor"), payload: agentBody() });
  expect(saved.statusCode).toBe(200);
  // El asistente se encendió hace un rato (los comentarios de la prueba son de hace 10 minutos).
  const agent = (await app.sacFlow.repository.listBrandAiAgents()).find((item) => item.brandId === "brand-01")!;
  await app.sacFlow.repository.saveBrandAiAgent({ ...agent, commentDm: { ...agent.commentDm!, enabledAt: new Date(Date.now() - 60 * 60_000).toISOString() } });
  return { app, accountId: brand.account.id };
}

describe("respuesta privada a comentarios", () => {
  it("lee el aviso del workflow de HighLevel", () => {
    expect(commentWebhookPayload({ contact_id: "contact123456", full_name: "ana.prueba", customData: { comment: "precio?" } }))
      .toEqual({ contactId: "contact123456", comment: "precio?", contactName: "ana.prueba" });
    expect(commentWebhookPayload({ contactId: "x" })).toEqual({});
  });

  it("decide por post, vigencia, palabra clave y tema", () => {
    const agent: BrandAiAgent = {
      ...defaultAgent({ id: "b" }),
      commentDm: { enabled: true, enabledAt: "2026-12-01T00:00:00.000Z", posts: [{ postId: "p1", label: "", instructions: "", links: [], keywords: ["precio"], active: true, endsAt: "2026-12-07T23:59:00.000Z" }] },
    };
    const workflow = { minimumConfidence: 0.82, requireHumanFor: [] };
    const base = comment("¿precio?", { createdAt: "2026-12-01T12:00:00.000Z", metricoolRef: { postId: "p1" } });
    const now = Date.parse("2026-12-01T12:05:00.000Z");
    expect(decideCommentDm(agent, base, workflow, now)).toMatchObject({ action: "ai" });
    expect(decideCommentDm(agent, { ...base, metricoolRef: { postId: "otro" } }, workflow, now)).toMatchObject({ action: "skip" });
    expect(decideCommentDm(agent, { ...base, text: "lindas!" }, workflow, now)).toMatchObject({ action: "skip", reason: expect.stringContaining("palabra clave") });
    expect(decideCommentDm(agent, base, workflow, Date.parse("2026-12-08T00:00:00.000Z"))).toMatchObject({ action: "skip", reason: expect.stringContaining("vigente") });
    expect(decideCommentDm(agent, { ...base, createdAt: "2026-11-30T12:00:00.000Z" }, workflow, now)).toMatchObject({ action: "skip" });
    expect(decideCommentDm(agent, { ...base, text: "precio? mi pedido nunca llegó y quiero reembolso" }, workflow, now))
      .toMatchObject({ action: "notice", text: expect.stringContaining("número de pedido") });
  });

  it("en «todas las publicaciones» responde cualquier post, respeta las pausadas y las palabras generales", () => {
    const agent: BrandAiAgent = {
      ...defaultAgent({ id: "b" }),
      commentDm: {
        enabled: true,
        enabledAt: "2026-12-01T00:00:00.000Z",
        allPosts: true,
        allKeywords: ["link"],
        posts: [
          { postId: "oferta", label: "", instructions: "20% off", links: [], keywords: [], active: true },
          { postId: "pausado", label: "", instructions: "", links: [], keywords: [], active: false },
        ],
      },
    };
    const workflow = { minimumConfidence: 0.82, requireHumanFor: [] };
    const now = Date.parse("2026-12-01T12:05:00.000Z");
    const at = (postId: string, text: string) => comment(text, { createdAt: "2026-12-01T12:00:00.000Z", metricoolRef: { postId } });
    // Un post cualquiera: responde con la regla general (palabra «link»).
    expect(decideCommentDm(agent, at("cualquiera", "pásame el link"), workflow, now)).toMatchObject({ action: "ai", post: { postId: "cualquiera", instructions: "" } });
    expect(decideCommentDm(agent, at("cualquiera", "lindo"), workflow, now)).toMatchObject({ action: "skip", reason: expect.stringContaining("palabra clave") });
    // El post con oferta propia usa su oferta y sus palabras (ninguna = todos).
    expect(decideCommentDm(agent, at("oferta", "lindo"), workflow, now)).toMatchObject({ action: "ai", post: { instructions: "20% off" } });
    // El pausado no responde ni con la regla general.
    expect(decideCommentDm(agent, at("pausado", "pásame el link"), workflow, now)).toMatchObject({ action: "skip", quiet: true });
    // Sin «todas», un post no elegido no responde.
    const selectedOnly = { ...agent, commentDm: { ...agent.commentDm!, allPosts: false } };
    expect(decideCommentDm(selectedOnly, at("cualquiera", "pásame el link"), workflow, now)).toMatchObject({ action: "skip", quiet: true });
  });

  it("Configuración lista las marcas con su conexión, solo para admins", async () => {
    const { ai } = provider();
    const { app } = await setUp(ai);
    expect((await app.inject({ method: "GET", url: "/api/comment-dm/connections", headers: headers("supervisor") })).statusCode).toBe(403);
    await app.inject({ method: "PUT", url: "/api/brands/brand-01/comment-dm/connection", headers: headers("admin"), payload: { locationId: "loc_umbro_01", token: "pit-0000000000000000demo" } });
    const listed = await app.inject({ method: "GET", url: "/api/comment-dm/connections", headers: headers("admin") });
    expect(listed.statusCode).toBe(200);
    const brands = listed.json().data.brands as Array<{ brandId: string; connection: { locationId: string } | null }>;
    expect(brands.find((brand) => brand.brandId === "brand-01")?.connection?.locationId).toBe("loc_umbro_01");
    expect(brands.some((brand) => brand.connection === null)).toBe(true);
    expect(listed.body).not.toContain("pit-0000");
  });

  it("solo un admin conecta la marca; el webhook exige la clave", async () => {
    const { ai } = provider();
    const { app } = await setUp(ai);
    const bySupervisor = await app.inject({ method: "PUT", url: "/api/brands/brand-01/comment-dm/connection", headers: headers("supervisor"), payload: { locationId: "loc_umbro_01", token: "pit-0000000000000000demo" } });
    expect(bySupervisor.statusCode).toBe(403);
    const connected = await app.inject({ method: "PUT", url: "/api/brands/brand-01/comment-dm/connection", headers: headers("admin"), payload: { locationId: "loc_umbro_01", token: "pit-0000000000000000demo" } });
    expect(connected.statusCode).toBe(200);
    const view = connected.json().data.connection;
    expect(view).toMatchObject({ brandId: "brand-01", locationId: "loc_umbro_01", tokenHint: "demo", fieldReady: true });
    expect(JSON.stringify(view)).not.toContain("pit-0000");
    // El supervisor ve el estado, pero no el secreto del aviso.
    const asSupervisor = (await app.inject({ method: "GET", url: "/api/brands/brand-01/comment-dm/connection", headers: headers("supervisor") })).json().data.connection;
    expect(asSupervisor.webhookSecret).toBeUndefined();

    const wrongKey = await app.inject({ method: "POST", url: `${view.webhookPath}?key=nope`, payload: { contact_id: "contact123456", customData: { comment: "precio?" } } });
    expect(wrongKey.statusCode).toBe(404);
    const ok = await app.inject({ method: "POST", url: `${view.webhookPath}?key=${encodeURIComponent(view.webhookSecret)}`, payload: { contact_id: "contact123456", customData: { comment: "precio?" } } });
    expect(ok.statusCode).toBe(200);
    expect(app.sacFlow.commentDm!.pendingCount()).toBe(1);
  });

  it("calza el comentario, redacta con la oferta del post y, sin envíos permitidos, deja escrito lo que enviaría", async () => {
    const { ai, calls } = provider();
    const { app, accountId } = await setUp(ai);
    const connected = (await app.inject({ method: "PUT", url: "/api/brands/brand-01/comment-dm/connection", headers: headers("admin"), payload: { locationId: "loc_umbro_01", token: "pit-0000000000000000demo" } })).json().data.connection;
    const question = comment("¿Cuánto cuestan las Speciali?", { accountId });
    const otherPost = comment("¿Tienen talla 40?", { accountId, metricoolRef: { postId: "post-otro", post: { id: "post-otro" } } });
    await app.sacFlow.repository.insertInteractions([question, otherPost]);
    const hook = (text: string, contactId: string) => app.inject({
      method: "POST",
      url: `${connected.webhookPath}?key=${encodeURIComponent(connected.webhookSecret)}`,
      payload: { contact_id: contactId, full_name: "ana.prueba", customData: { comment: text } },
    });
    await hook("¿Cuánto cuestan las Speciali?", "contact111111");
    await hook("¿Tienen talla 40?", "contact222222");
    expect(await app.sacFlow.commentDm!.runDue()).toBe(2);

    const answered = await app.sacFlow.repository.findInteraction(question.id);
    expect(answered?.metricoolRef?.aiAgent?.commentDm).toMatchObject({ practice: true, text: expect.stringContaining("https://tienda.example/speciali") });
    expect(calls.at(-1)).toContain("20% de descuento en Speciali");
    const skipped = await app.sacFlow.repository.findInteraction(otherPost.id);
    expect(skipped?.metricoolRef?.aiAgent?.commentDm).toMatchObject({ skippedReason: expect.stringContaining("no está elegido"), quiet: true });
    // La conexión guarda el último resultado y dice que el servidor no deja enviar (demo: práctica).
    const status = (await app.inject({ method: "GET", url: "/api/brands/brand-01/comment-dm/connection", headers: headers("supervisor") })).json().data;
    expect(status.sendsAllowed).toBe(false);
    expect(status.connection.lastResult).toMatchObject({ outcome: expect.stringMatching(/^(practice|skipped)$/) });

    // La Bandeja muestra lo que habría enviado por privado.
    const posts = await app.inject({ method: "GET", url: `/api/inbox/posts?accountId=${encodeURIComponent(accountId)}&pageSize=50`, headers: headers("supervisor") });
    const post = posts.json().data.find((item: { postContext: { postId: string } }) => item.postContext.postId === POST_ID);
    expect(post.latestComment.commentDm).toMatchObject({ practice: true });
  });

  it("en el comentario muestra lo enviado y, en los posts elegidos, por qué no respondió", () => {
    const base = comment("¿precio?");
    const withState = (state: NonNullable<NonNullable<Interaction["metricoolRef"]>["aiAgent"]>["commentDm"]) =>
      publicInboxInteraction({ ...base, metricoolRef: { ...base.metricoolRef, aiAgent: { commentDm: state } } });
    expect(withState({ at: "2026-12-01T12:00:00.000Z", text: "¡Hola!", practice: true }).commentDm).toEqual({ at: "2026-12-01T12:00:00.000Z", text: "¡Hola!", practice: true });
    expect(withState({ at: "2026-12-01T12:00:00.000Z", skippedReason: "La oferta del post no está vigente." }).commentDm)
      .toEqual({ at: "2026-12-01T12:00:00.000Z", skippedReason: "La oferta del post no está vigente." });
    expect(withState({ at: "2026-12-01T12:00:00.000Z", skippedReason: "El post no está elegido para respuesta privada.", quiet: true }).commentDm).toBeUndefined();
  });

  it("escribe la respuesta en el campo del contacto y «-» cuando no responde", async () => {
    const writes: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") writes.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
    };
    const { ai } = provider("¡Hola! Te dejo el enlace: https://tienda.example/speciali");
    const app = await makeApp(ai);
    const repository = app.sacFlow.repository;
    const agent = { ...defaultAgent({ id: "brand-01" }), ...agentBody(), brandId: "brand-01" } as BrandAiAgent;
    await repository.saveBrandAiAgent({ ...agent, commentDm: { ...agent.commentDm!, enabledAt: new Date(Date.now() - 60 * 60_000).toISOString() } });
    const vault = new CredentialVault("test-automation-credentials-key-32-chars");
    const service = new CommentDmService({
      repository,
      vault,
      demoMode: false,
      provider: () => ai,
      aiAllowedForBrand: () => true,
      canSend: () => true,
      fetchImpl,
    });
    const at = new Date().toISOString();
    await repository.saveCommentDmConnection({
      brandId: "brand-01",
      locationId: "loc_umbro_01",
      encryptedSecrets: vault.encrypt({ token: "pit-test-token-000000", webhookSecret: "secreto-de-prueba" }),
      tokenHint: "0000",
      fieldId: "field-respuesta",
      status: "active",
      createdBy: "admin",
      createdAt: at,
      updatedAt: at,
    });
    const question = comment("precio de las speciali?");
    await repository.insertInteractions([question]);
    expect(await service.acceptWebhook("brand-01", "secreto-de-prueba", { contact_id: "contact333333", customData: { comment: "precio de las speciali?" } })).toBe(true);
    expect(await service.acceptWebhook("brand-01", "secreto-de-prueba", { contact_id: "contact444444", customData: { comment: "comentario que no existe" } })).toBe(true);
    await service.runDue();
    expect(writes).toHaveLength(1);
    expect(writes[0]!.url).toContain("/contacts/contact333333");
    expect(writes[0]!.body).toEqual({ customFields: [{ id: "field-respuesta", field_value: "¡Hola! Te dejo el enlace: https://tienda.example/speciali" }] });
    // El que Metricool no trae sigue esperando (hasta 10 minutos) antes de responder «-».
    expect(service.pendingCount()).toBe(1);
    expect(COMMENT_DM_SKIP).toBe("-");
    service.stop();
  });

  it("si la persona repite el mismo texto, espera el comentario nuevo en vez de calzar con el ya atendido", async () => {
    const writes: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") writes.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
    };
    const { ai } = provider("¡Hola! Las encuentras en https://tienda.example/speciali");
    const app = await makeApp(ai);
    const repository = app.sacFlow.repository;
    const agent = { ...defaultAgent({ id: "brand-01" }), ...agentBody(), brandId: "brand-01", timing: { generalMinMinutes: 0, generalMaxMinutes: 0, assignedFallbackMinutes: 0 } } as BrandAiAgent;
    await repository.saveBrandAiAgent({ ...agent, commentDm: { ...agent.commentDm!, enabledAt: new Date(Date.now() - 60 * 60_000).toISOString() } });
    const vault = new CredentialVault("test-automation-credentials-key-32-chars");
    const service = new CommentDmService({ repository, vault, demoMode: false, provider: () => ai, aiAllowedForBrand: () => true, canSend: () => true, fetchImpl });
    const at = new Date().toISOString();
    await repository.saveCommentDmConnection({
      brandId: "brand-01",
      locationId: "loc_umbro_01",
      encryptedSecrets: vault.encrypt({ token: "pit-test-token-000000", webhookSecret: "secreto-de-prueba" }),
      tokenHint: "0000",
      fieldId: "field-respuesta",
      status: "active",
      createdBy: "admin",
      createdAt: at,
      updatedAt: at,
    });
    const text = "PRUEBAWIWO precio de las speciali blancas?";
    const earlier = comment(text);
    earlier.metricoolRef = { ...earlier.metricoolRef, aiAgent: { commentDm: { at, skippedReason: "El comentario es anterior a encender la respuesta privada." } } };
    await repository.insertInteractions([earlier]);

    await service.acceptWebhook("brand-01", "secreto-de-prueba", { contact_id: "contact555555", customData: { comment: text } });
    await service.runDue();
    // El anterior ya está atendido: no escribe «-», espera a que Metricool traiga el nuevo.
    expect(writes).toHaveLength(0);
    expect(service.pendingCount()).toBe(1);

    const repeated = comment(text, { createdAt: new Date().toISOString() });
    await repository.insertInteractions([repeated]);
    // Vuelve a intentar a los 30 s: se adelanta el reloj del aviso para la prueba.
    const now = Date.now();
    const later = new CommentDmService({ repository, vault, demoMode: false, provider: () => ai, aiAllowedForBrand: () => true, canSend: () => true, fetchImpl, now: () => now + 31_000 });
    await later.acceptWebhook("brand-01", "secreto-de-prueba", { contact_id: "contact555555", customData: { comment: text } });
    await later.runDue();
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body).toEqual({ customFields: [{ id: "field-respuesta", field_value: "¡Hola! Las encuentras en https://tienda.example/speciali" }] });
    expect((await repository.findInteraction(repeated.id))?.metricoolRef?.aiAgent?.commentDm).toMatchObject({ text: expect.stringContaining("speciali") });
    service.stop();
    later.stop();
  });

  it("«Sugerir con IA» solo deja enlaces que están en el post o en lo que la marca puede contar", () => {
    const sources = ["Black Days hasta 40% OFF. Compra en umbro.cl o en https://umbro.cl/black-days", "Tiendas en https://tiendas.example.cl/santiago"];
    expect(verifiedLinks(["https://umbro.cl", "https://umbro.cl/black-days", "https://tiendas.example.cl/santiago", "https://otro.cl/oferta", "http://umbro.cl", "https://umbro.cl/inventado"], sources))
      .toEqual(["https://umbro.cl", "https://umbro.cl/black-days", "https://tiendas.example.cl/santiago"]);
  });

  it("«Sugerir con IA» lee el texto del post y devuelve la sugerencia sin guardar nada", async () => {
    const calls: string[] = [];
    const ai: AiProvider = {
      name: "byteplus",
      model: BYTEPLUS_DEFAULT_MODEL,
      async completeJson(request) {
        calls.push(request.user);
        return {
          model: BYTEPLUS_DEFAULT_MODEL,
          usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
          json: {
            instrucciones: "Post de las Speciali con 20% de descuento hasta el domingo. Si preguntan por precio, deriva a la tienda.",
            enlaces: ["https://tienda.example/speciali", "https://inventado.example/x"],
            palabrasClave: ["Precio", "link", "precio"],
          },
        };
      },
    };
    const { app, accountId } = await setUp(ai);
    const withPost = comment("¿precio?", { accountId, metricoolRef: { postId: POST_ID, post: { id: POST_ID, text: "Speciali con 20% OFF hasta el domingo en https://tienda.example/speciali" } } });
    await app.sacFlow.repository.insertInteractions([withPost]);
    const before = (await app.sacFlow.repository.listBrandAiAgents()).find((item) => item.brandId === "brand-01");

    const forbidden = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/comment-dm/suggest", headers: headers("viewer"), payload: { postId: POST_ID } });
    expect(forbidden.statusCode).toBe(403);
    const response = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/comment-dm/suggest", headers: headers("supervisor"), payload: { postId: POST_ID } });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({
      instructions: expect.stringContaining("Speciali"),
      links: ["https://tienda.example/speciali"],
      keywords: ["precio", "link"],
    });
    expect(calls.at(-1)).toContain("20% OFF hasta el domingo");
    // No guarda nada.
    expect((await app.sacFlow.repository.listBrandAiAgents()).find((item) => item.brandId === "brand-01")).toEqual(before);

    const noText = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/comment-dm/suggest", headers: { ...headers("supervisor"), "x-sac-user-id": "otra-persona" }, payload: { postId: "post-sin-texto" } });
    expect(noText.statusCode).toBe(422);
    expect(noText.json().error.code).toBe("POST_WITHOUT_TEXT");
  });
});
