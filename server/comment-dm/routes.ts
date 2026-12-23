/**
 * Rutas de la respuesta privada a comentarios (ver service.ts):
 *
 * - `GET /api/comment-dm/connections` — todas las marcas (Instagram/Facebook) con su conexión,
 *   para Configuración → Integraciones (solo admins).
 * - `GET /api/brands/:brandId/comment-dm/connection` — estado de la conexión, último resultado y
 *   si el servidor deja salir la respuesta (supervisores y admins; el secreto del aviso solo a admins).
 * - `PUT /api/brands/:brandId/comment-dm/connection` — conecta o cambia el token (solo admins: el
 *   token da acceso a los contactos de la subcuenta).
 * - `POST /api/brands/:brandId/comment-dm/connection/webhook-secret` — nueva clave del aviso.
 * - `DELETE /api/brands/:brandId/comment-dm/connection` — quita la conexión.
 * - `POST /api/webhooks/comment-dm/:brandId?key=…` — aviso del workflow «comentario → DM». Sin
 *   sesión: se autentica con el secreto de la conexión y responde de inmediato.
 *
 * Qué posts, la oferta y si está encendida se guardan con el asistente (`commentDm` en
 * `PUT /api/brands/:brandId/ai-agent`).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { ApiError } from "../api-error.js";
import type { ActorContext } from "../types.js";
import { COMMENT_DM_WEBHOOK_PREFIX, CommentDmServiceError, type CommentDmService } from "./service.js";

export function isCommentDmWebhookPath(url: string): boolean {
  return (url.split("?", 1)[0] || "/").startsWith(COMMENT_DM_WEBHOOK_PREFIX);
}

export interface CommentDmRouteDeps {
  service: CommentDmService;
  /** Supervisor o admin con acceso a la marca (y la marca visible). */
  requireSupervisorForBrand: (request: FastifyRequest, brandId: string) => Promise<ActorContext>;
  isAdmin: (actor: ActorContext) => boolean;
  /** El servidor deja salir la respuesta privada (si no, modo práctica). */
  sendsAllowed: () => boolean;
  /** Si el token alcanza para traer la foto de Instagram de quien escribe (server/instagram-avatars.ts). */
  photoAccess?: (brandId: string) => "ok" | "missing_permission" | undefined;
  /** Admin: las marcas que pueden usar la respuesta privada (Instagram/Facebook, visibles). */
  listBrandsForAdmin: (request: FastifyRequest) => Promise<{ actor: ActorContext; brands: Array<{ id: string; name: string }> }>;
}

const brandParams = z.object({ brandId: z.string().trim().min(1).max(120) }).strict();
const connectBody = z.object({
  locationId: z.string().trim().regex(/^[A-Za-z0-9_-]{6,64}$/, "Location ID inválido."),
  token: z.string().trim().min(16).max(256).regex(/^\S+$/, "El token no puede tener espacios."),
}).strict();
const webhookQuery = z.object({ key: z.string().max(200).optional() }).passthrough();

function meta() {
  return { generatedAt: new Date().toISOString(), externalWrites: false };
}

function asApiError(error: unknown): never {
  if (error instanceof CommentDmServiceError) throw new ApiError(error.statusCode, error.code, error.message);
  throw error;
}

export function registerCommentDmRoutes(app: FastifyInstance, deps: CommentDmRouteDeps): void {
  const { service } = deps;

  const requireAdmin = async (request: FastifyRequest, brandId: string) => {
    const actor = await deps.requireSupervisorForBrand(request, brandId);
    if (!deps.isAdmin(actor)) throw new ApiError(403, "ADMIN_REQUIRED", "Solo un admin puede conectar WiWO Talk: el token da acceso a los contactos de la subcuenta.");
    return actor;
  };

  const viewFor = async (brandId: string, actor: ActorContext) => {
    const connection = await service.find(brandId);
    return connection ? service.view(connection, deps.isAdmin(actor)) : null;
  };

  /** Configuración → Integraciones: todas las marcas con su conexión (solo admins). */
  app.get("/api/comment-dm/connections", async (request) => {
    const { brands } = await deps.listBrandsForAdmin(request);
    const connections = new Map((await service.list()).map((connection) => [connection.brandId, connection]));
    return {
      data: {
        sendsAllowed: deps.sendsAllowed(),
        brands: brands.map((brand) => {
          const connection = connections.get(brand.id);
          const photoAccess = connection ? deps.photoAccess?.(brand.id) : undefined;
          return {
            brandId: brand.id,
            brandName: brand.name,
            connection: connection ? service.view(connection, true) : null,
            ...(photoAccess ? { photoAccess } : {}),
          };
        }),
      },
      meta: meta(),
    };
  });

  app.get("/api/brands/:brandId/comment-dm/connection", async (request) => {
    const { brandId } = brandParams.parse(request.params);
    const actor = await deps.requireSupervisorForBrand(request, brandId);
    return { data: { connection: await viewFor(brandId, actor), pending: service.pendingCount(), sendsAllowed: deps.sendsAllowed() }, meta: meta() };
  });

  app.put("/api/brands/:brandId/comment-dm/connection", async (request) => {
    const { brandId } = brandParams.parse(request.params);
    const actor = await requireAdmin(request, brandId);
    const body = connectBody.parse(request.body);
    await service.connect({ brandId, ...body, by: actor.email ?? actor.userId }).catch(asApiError);
    request.log.info({ event: "comment_dm_connected", brandId, by: actor.userId }, "Marca conectada a WiWO Talk para comentarios.");
    return { data: { connection: await viewFor(brandId, actor) }, meta: meta() };
  });

  app.post("/api/brands/:brandId/comment-dm/connection/webhook-secret", async (request) => {
    const { brandId } = brandParams.parse(request.params);
    const actor = await requireAdmin(request, brandId);
    await service.rotateWebhookSecret(brandId).catch(asApiError);
    return { data: { connection: await viewFor(brandId, actor) }, meta: meta() };
  });

  app.delete("/api/brands/:brandId/comment-dm/connection", async (request) => {
    const { brandId } = brandParams.parse(request.params);
    const actor = await requireAdmin(request, brandId);
    await service.remove(brandId);
    request.log.info({ event: "comment_dm_disconnected", brandId, by: actor.userId }, "Conexión de comentarios quitada.");
    return { data: { connection: null }, meta: meta() };
  });

  /** Una clave incorrecta recibe 404, como una marca que no está conectada. */
  app.post(`${COMMENT_DM_WEBHOOK_PREFIX}:brandId`, { bodyLimit: 256 * 1024 }, async (request, reply) => {
    const params = brandParams.safeParse(request.params);
    const query = webhookQuery.safeParse(request.query);
    const headerKey = request.headers["x-wiwo-talk-key"];
    const key = typeof headerKey === "string" && headerKey ? headerKey : query.success ? query.data.key : undefined;
    const accepted = params.success ? await service.acceptWebhook(params.data.brandId, key, request.body).catch(() => false) : false;
    if (!accepted) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "Ruta no encontrada." }, meta: meta() });
    return { data: { received: true }, meta: meta() };
  });
}
