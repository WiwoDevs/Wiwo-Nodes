import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import cors from "@fastify/cors";
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import { z, ZodError } from "zod";
import { loadConfig, resolveMetricoolAccount, type AppConfig } from "./config.js";
import { PostImageRecovery } from "./post-image-recovery.js";
import { createSmtpMailer, PromisedContactAlerts, type Mailer } from "./promised-contact-alerts.js";
import { CriticalAlerts } from "./critical-alerts.js";
import { createWhisperTranscriber, TranscriptionRunner, type Transcriber } from "./transcription.js";
import { buildInteractionsWorkbook, buildMentionsWorkbook } from "./excel-export.js";
import { buildAutomationCounts } from "./automation-counts.js";
import { automationStats } from "./automations.js";
import { buildBrandMentions, mentionPersonKey, isStoryMention, type MentionProfile } from "./brand-mentions.js";
import { buildBrandWorkbookExport, inspectBrandWorkbook } from "./brand-workbook.js";
import {
  buildManualRecords,
  buildManualRecordsTemplate,
  MAX_MANUAL_RECORDS_BYTES,
  readManualRecordsWorkbook,
} from "./manual-records.js";
import { buildBrandQaTemplate, inspectBrandQaWorkbook } from "./brand-qa-workbook.js";
import {
  MetricoolClient,
  MetricoolRequestError,
  type MetricoolGateway,
} from "./metricool-client.js";
import { createRepository } from "./repository-factory.js";
import type { SacFlowRepository } from "./repository-contract.js";
import {
  ensureMandatoryHumanReviewCategories,
  requiresHumanReview,
} from "./safety-policy.js";
import {
  INTERACTION_STATUS_REASON_CATALOG,
  LOCAL_REMOVAL_REASONS,
  statusReasonFor,
} from "./status-policy.js";
import {
  accountMetricoolUpdateSchema,
  accountParamsSchema,
  apiSessionSchema,
  googleCallbackQuerySchema,
  devPasswordSessionSchema,
  userAccessRoleSchema,
  userPermissionsSchema,
  archiveExpiredSchema,
  accessRoleCreateSchema,
  accessRoleIdParamsSchema,
  accessRoleUpdateSchema,
  metricoolBrandImportSchema,
  sacRowsQuerySchema,
  brandCreateSchema,
  brandParamsSchema,
  brandQaWorkbookUpdateSchema,
  brandResourceCreateSchema,
  brandResourceParamsSchema,
  brandUpdateSchema,
  brandVisibilitySchema,
  brandSacUsageSchema,
  userHiddenBrandsSchema,
  brandAiAgentSchema,
  brandAiAgentPreviewSchema,
  brandAiAgentImproveSchema,
  brandAutomationsSchema,
  brandAiAgentLearnSchema,
  brandAiAgentPersonaSchema,
  commentDmSuggestSchema,
  userWhatsAppSchema,
  notificationsSeenSchema,
  myAccountsSchema,
  messageVolumeQuerySchema,
  brandWorkbookUpdateSchema,
  manualRecordsQuerySchema,
  liveSyncSchema,
  executionListQuerySchema,
  executionParamsSchema,
  idempotencyKeySchema,
  inboxContactListQuerySchema,
  inboxPostCommentsQuerySchema,
  inboxPostListQuerySchema,
  inboxPostParamsSchema,
  interactionAssignmentSchema,
  interactionConversationQuerySchema,
  interactionDraftDeleteSchema,
  interactionFiltersSchema,
  interactionListQuerySchema,
  interactionNoteCreateSchema,
  interactionParamsSchema,
  interactionStatusUpdateSchema,
  interactionLevelSchema,
  interactionTagsSchema,
  brandAiAgentFilesSchema,
  interactionLocalActionSchema,
  jobListQuerySchema,
  jobParamsSchema,
  replySchema,
  replyDeliveryListQuerySchema,
  replyDeliveryParamsSchema,
  replyDeliveryReconcileSchema,
  sacProtocolRunSchema,
  syncSchema,
  workflowPublishSchema,
  workflowRollbackSchema,
  workflowRunSchema,
  workflowUpdateSchema,
  sacMonthlyReportQuerySchema,
  brandMentionsQuerySchema,
  mentionProfileSchema,
  aiAgreementQuerySchema,
  aiDraftBodySchema,
  clientErrorSchema,
  discardNoiseSchema,
  inboxChangesQuerySchema,
  integrationMonthQuerySchema,
  integrationTotalsQuerySchema,
  interactionTriageSchema,
  interactionBulkTriageSchema,
} from "./schemas.js";
import { buildSacReport, duplicateAccountGroups, esCasoSac, esMensajeGestionado, esTriajeManual, monthPeriod, reportPeriod } from "./sac-report.js";
import { countTags, MAX_TAGS_PER_CASE, normalizeTags, sumTagCounts, tagsOf } from "./case-tags.js";
import {
  brandPictureKey,
  downloadPostThumbnail,
  isCacheableThumbnailUrl,
  contactAvatarKey,
  isDefaultProfilePicture,
  largeProfilePictureUrl,
  registeredPostThumbnail,
  type StoredPostThumbnail,
  type ThumbnailFetcher,
} from "./post-thumbnails.js";
import { createGooglePictureCache } from "./google-picture.js";
import { applySacUsagePlan, messageVolumeRows, planSacUsageForNewAccounts, planSacUsageSeed, shouldSeedSacUsage, type SacUsageSeedPlan } from "./sac-usage.js";
import { buildAiAgreement } from "./ai-shadow-triage.js";
import { detectNoise, isDiscardableNoise } from "./noise-detection.js";
import { isLowValueDm, mentionAttachments } from "./low-value.js";
import {
  askHelpAssistant,
  HelpAssistantError,
  HelpRateLimiter,
  helpRequestSchema,
  helpFeedbackSchema,
  HELP_PROMPT_VERSION,
  streamHelpAssistant,
  offlineHelpAnswer,
  offlineHelpSections,
} from "./help-assistant.js";
import { isMetricoolContentUnavailable } from "./metricool-content.js";
import { createAiProvider, type AiProvider } from "./ai-provider.js";
import {
  applicableApprovedAnswers,
  approvedRepliesFor,
  draftAiReply,
  draftCacheKey,
  ReplyDraftCache,
  ReplyDraftError,
  threadHistory,
} from "./ai-reply-draft.js";
import {
  ConversationSummaryCache,
  ConversationSummaryError,
  summarizeConversation,
  summaryCacheKey,
  summaryThread,
} from "./ai-conversation-summary.js";
import {
  AGENT_CHANNELS,
  AGENT_META_CHANNELS,
  agentWhatsAppAllowed,
  AgentReplyError,
  AiAgentRunner,
  agentNoticeTexts,
  assignedFallbackReached,
  dataRequestText,
  defaultAgent,
  generateAgentReply,
  improveAgentText,
  isDelicateTheme,
  sensitiveForAgent,
  wantsHuman,
} from "./ai-agent.js";
import { PersonaSuggestionError, suggestAgentPersona } from "./ai-agent-persona.js";
import { setBrandHours, updateBrandHours } from "./business-hours.js";
import { learnFromWebsite, WebsiteKnowledgeError, type LookupFn } from "./website-knowledge.js";
import { buildSmartDisplay, criticalReasonOf, openCriticalCases } from "./smart-display.js";
import { AGENT_FILE_MAX_BYTES, AGENT_FILES_MAX, AgentFilesError, learnFromAgentFiles } from "./agent-files.js";
import { SiteKnowledgeRefresher } from "./site-knowledge-refresh.js";
import { santiagoDate, santiagoDayRange, santiagoDayStart, sacNetworkScope } from "./figures.js";

/** La alerta de críticos permite archivar los de más de 7 días. */
const CRITICAL_ARCHIVE_AFTER_MS = 7 * 24 * 60 * 60_000;
import { InboxChangeLog, MAX_LIVE_CLIENTS, trackInteractionChanges } from "./inbox-live.js";
import type {
  ActorContext,
  ActorRole,
  Brand,
  BrandAiAgent,
  CatalogStore,
  Channel,
  ConversationMessage,
  DataStore,
  Interaction,
  InteractionFilters,
  MetricoolAccountReference,
  MetricoolInboxProvider,
  PublicBrand,
  PublicMetricoolAccountState,
  RunAuditStep,
  StoredIdempotencyRecord,
  WorkflowRun,
  WorkflowVersion,
} from "./types.js";
import {
  CHANNELS,
  metricoolInboxSurfacesForChannel,
  metricoolProviderForChannel,
  metricoolProviderForSurface,
  type MetricoolInboxSurface,
  type MetricoolInstagramProvider,
} from "./types.js";
import {
  createAccessDirectory,
  customRoleId,
  isMasterAdmin,
  listAccessControl,
  lockedReason,
  newlyGrantedMasterOnly,
  permissionsWithRole,
} from "./user-access.js";
import { expiredOpenInteractions, isSensitiveCase } from "./reply-window.js";
import { applyCourtesyClosures, conversationSiblings, isCourtesyOnly, OPEN_CASE_STATUSES } from "./conversation-resolve.js";
import {
  actorCan,
  applyPermissionOverrides,
  PERMISSION_CATALOG,
  PERMISSION_KEYS,
  normalizePermissions,
  permissionOverridesFor,
  permissionLabel,
  permissionsForActor,
  type AccessRoleRecord,
  type Permission,
} from "./permissions.js";
import {
  createDemoSyncInteractions,
  normalizeMetricoolComments,
  normalizeMetricoolConnectedChannels,
  normalizeMetricoolConversations,
  normalizeMetricoolReviews,
  simulateWorkflow,
} from "./workflow-service.js";
import { validateWorkflow } from "./workflow-validation.js";
import { buildSecurityAudit } from "./security-audit.js";
import { normalizeDiscoveredBrands, type DiscoveredMetricoolBrand } from "./metricool-brands.js";
import { createDemoStore } from "./seed.js";
import { buildSacRows } from "./sac-rows.js";
import { IdentityError, normalizeEmail, type CreatedSession, type IdentityService } from "./identity.js";
import { createGoogleIdentity, type GoogleOAuthClient } from "./google-auth.js";
import { createDevAuth } from "./dev-auth.js";
import {
  conversationKey,
  detectConversationResponses,
  evaluateSacInteraction,
  processSacInteractions,
  reconcileConversationResponses,
  ruleWouldMarkNegative,
} from "./sac-automation.js";
import { queueEligibleAutoReplies } from "./auto-reply-outbox.js";
import { registerAutomationRoutes } from "./automation-routes.js";
import { ApiError } from "./api-error.js";
import { isWhatsAppWorkerPath, registerWhatsAppRoutes, whatsappMode } from "./whatsapp-routes.js";
import { CredentialVault } from "./credential-vault.js";
import { WiwoTalkError, type FetchLike } from "./wiwo-talk/client.js";
import { isWiwoTalkWebhookPath, registerWiwoTalkRoutes } from "./wiwo-talk/routes.js";
import { CommentDmService } from "./comment-dm/service.js";
import { InstagramAvatarSync } from "./instagram-avatars.js";
import { PostSuggestionError, suggestPostInstructions } from "./comment-dm/suggest.js";
import { registerWiwoMeRoutes, WiwoMeLiveReporter } from "./wiwo-me-live.js";
import { isCommentDmWebhookPath, registerCommentDmRoutes } from "./comment-dm/routes.js";
import { WiwoTalkService, WiwoTalkServiceError } from "./wiwo-talk/service.js";
import { WhatsAppLineService } from "./whatsapp/line-service.js";
import { buildSentWhatsAppInteraction, buildWhatsAppInteraction, historyMessageIds } from "./whatsapp/ingest.js";
import { AutomationServiceError } from "./automation-service.js";
import {
  contactKeyFor,
  groupInboxContacts,
  groupInboxPosts,
  interactionsForInboxPost,
  interactionsForContact,
  pendingCommentsForInboxPost,
  postKeyFor,
  publicInboxInteraction,
  publicPostContext,
} from "./inbox-contacts.js";

export interface BuildAppOptions {
  config?: AppConfig;
  repository?: SacFlowRepository;
  metricoolClient?: MetricoolGateway;
  logger?: FastifyServerOptions["logger"];
  serveFrontend?: boolean;
  /** Permite inyectar una identidad simulada en pruebas sin contactar a Google. */
  identity?: IdentityService;
  /** Cliente OAuth simulado para la identidad Google que arma la app (pruebas). */
  googleClient?: GoogleOAuthClient;
  /** Proveedor de IA simulado (pruebas); por defecto se arma desde `config.ai`. */
  aiProvider?: AiProvider;
  /** Descarga de miniaturas simulada (pruebas); por defecto `fetch`. */
  thumbnailFetcher?: ThumbnailFetcher;
  /** API de WiWO Talk (HighLevel) simulada (pruebas); por defecto `fetch`. */
  wiwoTalkFetch?: FetchLike;
  /** Pruebas: descarga y DNS de «Leer el sitio con IA». */
  websiteFetch?: (input: string, init?: RequestInit) => Promise<Response>;
  websiteLookup?: LookupFn;
  /** Pruebas: correo saliente simulado (por defecto SMTP desde config.mail). */
  mailer?: Mailer;
  /** Pruebas: MCP de wiwo.me simulado; por defecto `fetch`. */
  wiwoMeFetch?: typeof fetch;
  /** Transcriptor de notas de voz (pruebas); sin él se usa SAC_FLOW_TRANSCRIPTION_URL. */
  transcriber?: Transcriber;
}

export interface SacFlowApp extends FastifyInstance {
  sacFlow: {
    config: AppConfig;
    repository: SacFlowRepository;
    /** Asistente IA por marca (en pruebas se llama a runOnce). */
    aiAgent?: AiAgentRunner;
    siteRefresher?: SiteKnowledgeRefresher;
    /** Respuesta privada a comentarios (en pruebas se llama a runDue). */
    commentDm?: CommentDmService;
    /** Fotos de perfil de Instagram desde WiWO Talk (en pruebas se llama a runOnce). */
    instagramAvatars?: InstagramAvatarSync;
    /** Correos del plazo prometido por la IA vencido (en pruebas se llama a runOnce). */
    promisedContact?: PromisedContactAlerts;
    wiwoMeLive?: WiwoMeLiveReporter;
    criticalAlerts?: CriticalAlerts;
    transcription?: TranscriptionRunner;
  };
}

function apiMeta(config: AppConfig): { demoMode: boolean; mode: "demo" | "live" } {
  return { demoMode: config.demoMode, mode: config.mode };
}

function metricoolAccountState(
  config: AppConfig,
  accountId: string,
  stored?: MetricoolAccountReference,
): PublicMetricoolAccountState {
  const storedConfigured = Boolean(stored?.userId && stored?.blogId);
  const envConfigured = Boolean(config.metricool.accounts[accountId]);
  const fallbackConfigured = Boolean(config.metricool.fallbackAccount && config.metricool.allowFallbackAccount);
  const source = envConfigured
    ? "env"
    : storedConfigured
      ? "stored"
      : fallbackConfigured
        ? "fallback"
        : "none";
  const effectiveReferenceConfigured = source !== "none";
  const effectiveReference = resolveMetricoolAccount(config, accountId, stored);

  return {
    referenceStored: storedConfigured,
    tokenConfigured: Boolean(config.metricool.token),
    liveReady: !config.demoMode && Boolean(config.metricool.token) && effectiveReferenceConfigured,
    source,
    configurationLocked: source === "env" || source === "fallback",
    instagramProvider: effectiveReference?.instagramProvider || "INSTAGRAMBUSINESS",
  };
}

function publicAccountMetricoolDetail(
  config: AppConfig,
  brand: Brand,
) {
  const state = metricoolAccountState(
    config,
    brand.account.id,
    brand.account.metricool,
  );
  return {
    accountId: brand.account.id,
    brandId: brand.id,
    brandName: brand.name,
    accountName: brand.account.name,
    accountHandle: brand.account.handle,
    active: brand.active && brand.account.active,
    metricoolConfigured: state.liveReady,
    metricool: state,
  };
}

function publicBrand(config: AppConfig, brand: Brand): PublicBrand {
  const { metricool, ...account } = brand.account;
  const state = metricoolAccountState(
    config,
    account.id,
    metricool,
  );
  return {
    ...brand,
    account: {
      ...account,
      metricoolConfigured: state.liveReady,
      metricool: state,
    },
  };
}

function safeTokenEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function headerString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return undefined;
}

function extractApiKey(headers: Record<string, unknown>): string | undefined {
  const explicit = headerString(headers["x-api-key"])?.trim();
  if (explicit) return explicit;
  const authorization = headerString(headers.authorization)?.trim();
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  return bearer || undefined;
}

const API_SESSION_COOKIE = "sac_flow_session";
const API_SESSION_TTL_SECONDS = 8 * 60 * 60;

function apiSessionToken(signingKey: Buffer, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({
    expiresAt: now + API_SESSION_TTL_SECONDS * 1_000,
    nonce: randomUUID(),
  })).toString("base64url");
  const signature = createHmac("sha256", signingKey).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function requestCookie(headers: Record<string, unknown>, name: string): string | undefined {
  const cookie = headerString(headers.cookie);
  if (!cookie) return undefined;
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return decodeURIComponent(part.slice(separator + 1).trim());
  }
  return undefined;
}

function validApiSession(headers: Record<string, unknown>, signingKey: Buffer, now = Date.now()): boolean {
  const token = requestCookie(headers, API_SESSION_COOKIE);
  const [payload, signature, ...extra] = token?.split(".") ?? [];
  if (!payload || !signature || extra.length) return false;
  const expected = createHmac("sha256", signingKey).update(payload).digest("base64url");
  if (!safeTokenEqual(signature, expected)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { expiresAt?: unknown };
    return typeof parsed.expiresAt === "number" && Number.isFinite(parsed.expiresAt) && parsed.expiresAt > now;
  } catch {
    return false;
  }
}

/**
 * Únicas rutas que un proceso interno puede invocar con la clave del sitio cuando el inicio
 * de sesión está activo: la sincronización del worker y el envío del despachador.
 */
const SERVICE_ACTOR_ROUTES: Array<{ method: string; path: RegExp }> = [
  { method: "POST", path: /^\/api\/sync$/ },
  { method: "POST", path: /^\/api\/interactions\/[^/]+\/reply$/ },
];

function isServiceActorRoute(method: string, url: string): boolean {
  const routePath = url.split("?", 1)[0] || "/";
  return SERVICE_ACTOR_ROUTES.some((route) => route.method === method.toUpperCase() && route.path.test(routePath));
}

function isMutationMethod(method: string): boolean {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
}

function browserMutationOriginAllowed(config: AppConfig, request: FastifyRequest): boolean {
  const headers = request.headers as Record<string, unknown>;
  const fetchSite = headerString(headers["sec-fetch-site"])?.trim().toLowerCase();
  if (fetchSite === "cross-site") return false;

  const origin = headerString(headers.origin)?.trim();
  if (!origin) return true;
  if (config.security.corsOrigins === true) return true;
  const host = headerString(headers.host)?.trim().toLowerCase();
  let isSameOrigin = false;
  try {
    isSameOrigin = Boolean(host && new URL(origin).host.toLowerCase() === host);
  } catch {
    return false;
  }
  if (Array.isArray(config.security.corsOrigins)) {
    return isSameOrigin || config.security.corsOrigins.includes(origin);
  }
  return isSameOrigin;
}

const ROLE_RANK: Record<ActorRole, number> = {
  viewer: 0,
  agent: 1,
  supervisor: 2,
  admin: 3,
};

function parseBrandScope(value: string | undefined): ActorContext["brandIds"] {
  if (!value || value.trim() === "" || value.trim() === "*") return "all";
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}

function actorContextFromHeaders(config: AppConfig, headers: Record<string, unknown>): ActorContext {
  if (!config.security.actorContext.trustHeaders) {
    return {
      userId: "local-admin",
      displayName: "Administrador local",
      tenantId: "local",
      role: config.security.actorContext.defaultRole,
      brandIds: "all",
      source: "local",
    };
  }

  const userId = headerString(headers["x-sac-user-id"])?.trim();
  const displayName = headerString(headers["x-sac-user-name"])?.trim() || userId || "Usuario gateway";
  const tenantId = headerString(headers["x-sac-tenant-id"])?.trim();
  const roleHeader = headerString(headers["x-sac-role"])?.trim().toLowerCase();
  const role = roleHeader && roleHeader in ROLE_RANK ? roleHeader as ActorRole : undefined;
  const brandIds = parseBrandScope(headerString(headers["x-sac-brand-ids"]));

  if (config.security.actorContext.require && (!userId || !tenantId || !role)) {
    throw new ApiError(
      401,
      "ACTOR_CONTEXT_REQUIRED",
      "La API requiere contexto de usuario, tenant y rol entregado por el gateway.",
    );
  }

  return {
    userId: userId || "local-admin",
    displayName,
    tenantId: tenantId || "local",
    role: role || config.security.actorContext.defaultRole,
    brandIds,
    source: userId || tenantId || role ? "trusted_headers" : "local",
  };
}

/**
 * Actores resueltos por la sesión de inicio de sesión durante el ciclo de vida de la solicitud.
 * Se usa un WeakMap en vez de decorar `FastifyRequest` para no ampliar el tipo público
 * del framework desde este módulo.
 */
const sessionActors = new WeakMap<FastifyRequest, ActorContext>();

function requestActor(config: AppConfig, request: FastifyRequest): ActorContext {
  // La sesión firmada manda sobre los headers: con inicio de sesión activo, el gateway
  // deja de ser la fuente de identidad.
  const sessionActor = sessionActors.get(request);
  if (sessionActor) return sessionActor;
  if (config.auth.enabled) {
    throw new ApiError(401, "SESSION_REQUIRED", "Inicia sesión para usar wiwo.sac.");
  }
  return actorContextFromHeaders(config, request.headers as Record<string, unknown>);
}

function requireRole(config: AppConfig, request: FastifyRequest, minimumRole: ActorRole): ActorContext {
  const actor = requestActor(config, request);
  if (ROLE_RANK[actor.role] < ROLE_RANK[minimumRole]) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      `Esta acción requiere rol ${minimumRole} o superior.`,
    );
  }
  return actor;
}

/** Exige un permiso concreto; Admin los tiene todos. */
function requirePermission(config: AppConfig, request: FastifyRequest, permission: Permission): ActorContext {
  const actor = requestActor(config, request);
  if (!actorCan(actor, permission)) {
    throw new ApiError(403, "FORBIDDEN", `Tu rol no permite: ${permissionLabel(permission)}.`);
  }
  return actor;
}

/**
 * Operación SAC (Dashboard, Reportes, Asistente IA, Comentarios a DM): admins, supervisores y quien
 * tenga «Usar Operación SAC» (los agentes por defecto). Las cuentas siguen siendo las de su alcance.
 */
function canUseOperation(actor: ActorContext): boolean {
  return actor.role === "admin" || actor.role === "supervisor" || actorCan(actor, "operation.use");
}

function requireOperation(config: AppConfig, request: FastifyRequest): ActorContext {
  const actor = requestActor(config, request);
  if (!canUseOperation(actor)) throw new ApiError(403, "FORBIDDEN", "Tu rol no permite: Usar Operación SAC.");
  return actor;
}

/** Dashboard y Reportes: «Ver métricas» o «Usar Operación SAC». */
function requireMetricsOrOperation(config: AppConfig, request: FastifyRequest): ActorContext {
  const actor = requestActor(config, request);
  if (!actorCan(actor, "metrics.read") && !canUseOperation(actor)) {
    throw new ApiError(403, "FORBIDDEN", `Tu rol no permite: ${permissionLabel("metrics.read")}.`);
  }
  return actor;
}

function interactionVersion(interaction: Interaction): number {
  return Number.isInteger(interaction.version) && interaction.version > 0 ? interaction.version : 1;
}

function assertInteractionVersion(interaction: Interaction, expectedVersion: number): void {
  const currentVersion = interactionVersion(interaction);
  if (currentVersion !== expectedVersion) {
    throw new ApiError(
      409,
      "INTERACTION_VERSION_CONFLICT",
      "El caso cambió desde que fue abierto. Recargue antes de guardar para no sobrescribir trabajo de otro agente.",
      { expectedVersion, currentVersion, updatedAt: interaction.updatedAt },
    );
  }
}

function assertPortfolioAdmin(actor: ActorContext): void {
  if (actor.brandIds !== "all") {
    throw new ApiError(403, "FORBIDDEN", "Esta acción requiere scope completo de marcas.");
  }
}

function slugify(value: string): string {
  const normalized = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || `brand-${Date.now()}`;
}

function uniqueSlug(base: string, used: Set<string>): string {
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

function canAccessBrand(actor: ActorContext, brandId: string): boolean {
  return actor.brandIds === "all" || actor.brandIds.includes(brandId);
}

function assertBrandAccess(actor: ActorContext, brandId: string): void {
  if (!canAccessBrand(actor, brandId)) {
    throw new ApiError(403, "FORBIDDEN", "El usuario no tiene acceso a esta marca.");
  }
}

function assertAccountAccess(actor: ActorContext, brands: Brand[], accountId: string): void {
  const brand = brands.find((item) => item.account.id === accountId);
  if (!brand) throw new ApiError(400, "UNKNOWN_ACCOUNTS", "Hay cuentas inexistentes o inactivas.", { accountIds: [accountId] });
  assertBrandAccess(actor, brand.id);
}

function assertRequestedAccess(actor: ActorContext, brands: Brand[], filters: InteractionFilters): void {
  if (filters.brandId) assertBrandAccess(actor, filters.brandId);
  if (filters.accountId) assertAccountAccess(actor, brands, filters.accountId);
}

function scopedInteractionFilters(actor: ActorContext, brands: Brand[], filters: InteractionFilters): InteractionFilters {
  assertRequestedAccess(actor, brands, filters);
  if (actor.brandIds === "all" || filters.brandId || filters.accountId) return filters;
  const knownBrandIds = new Set(brands.map((brand) => brand.id));
  return {
    ...filters,
    brandIds: actor.brandIds.filter((brandId) => knownBrandIds.has(brandId)),
  };
}

/**
 * Lo que se opera en la bandeja, Inicio y el resumen: sin los registros cargados a mano desde
 * el Excel BD SAC. Esos casos ya se atendieron fuera de wiwo.sac (TikTok, LinkedIn) y no se pueden
 * responder desde aquí; cuentan en Reportes y METRIQ, no como trabajo pendiente.
 */
const OPERATIONAL_EXCLUDED_SOURCES: Interaction["source"][] = ["planilla"];

const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function operationalInteractionFilters(actor: ActorContext, brands: Brand[], filters: InteractionFilters): InteractionFilters {
  return { ...scopedInteractionFilters(actor, brands, filters), excludeSources: OPERATIONAL_EXCLUDED_SOURCES };
}

/**
 * Quien tiene WhatsApp apagado (Usuarios y roles) no ve DM WhatsApp: sus chats tampoco cuentan en
 * su Inicio, el menú, la Bandeja ni la campana, igual que en la alerta de críticos.
 */
function withoutDisabledWhatsApp<T extends { channel: Interaction["channel"] }>(actor: ActorContext, rows: T[]): T[] {
  return actor.whatsappEnabled === false ? rows.filter((row) => row.channel !== "whatsapp") : rows;
}

function filterBrandsForActor(actor: ActorContext, brands: Brand[]): Brand[] {
  if (actor.brandIds === "all") return brands;
  return brands.filter((brand) => actor.brandIds.includes(brand.id));
}

function isProtectedApiPath(url: string): boolean {
  const routePath = url.split("?", 1)[0] || "/";
  return routePath.startsWith("/api/")
    && routePath !== "/api/session"
    // Las puertas de entrada del inicio de sesión no pueden exigir una sesión previa.
    && routePath !== "/api/auth/session"
    && routePath !== "/api/auth/dev-session"
    && routePath !== "/api/auth/google/start"
    && routePath !== "/api/auth/google/callback"
    && routePath !== "/api/auth/config"
    && !isServiceApiPath(routePath)
    // El worker de WhatsApp no tiene sesión: sus rutas exigen su propia clave (whatsapp-routes.ts).
    && !isWhatsAppWorkerPath(routePath)
    // Avisos del workflow de WiWO Talk: cada conexión los firma con su propio secreto.
    && !isWiwoTalkWebhookPath(routePath)
    && !isCommentDmWebhookPath(routePath)
    && !isOperationalProbePath(routePath);
}

/**
 * Rutas de integración servidor-a-servidor. No pasan por la sesión de usuario porque el
 * consumidor no tiene navegador; se autentican con `SAC_FLOW_SERVICE_API_KEY` y son de
 * solo lectura. Mantenerlas en un prefijo propio deja explícito qué superficie queda
 * expuesta a una clave estática.
 */
function isServiceApiPath(url: string): boolean {
  const routePath = url.split("?", 1)[0] || "/";
  return routePath.startsWith("/api/integrations/");
}

function isApiPath(url: string): boolean {
  const routePath = url.split("?", 1)[0] || "/";
  return routePath.startsWith("/api/");
}

function isOperationalProbePath(url: string): boolean {
  const routePath = url.split("?", 1)[0] || "/";
  return routePath === "/api/health" || routePath === "/api/ready";
}

/**
 * Cupo por persona: con sesión, la cookie de sesión (hasheada) identifica a la persona; sin
 * ella, la IP real del cliente (trustProxy). Nunca una clave sin verificar: una clave inventada
 * por solicitud abría un cupo nuevo cada vez.
 */
function rateLimitKey(requestHeaders: Record<string, unknown>, requestIp: string, cookieNames: string[]): string {
  for (const name of cookieNames) {
    const value = requestCookie(requestHeaders, name);
    if (value) return `session:${createHash("sha256").update(value).digest("hex").slice(0, 32)}`;
  }
  return `ip:${requestIp || "unknown"}`;
}

type AutoReplyScope = Pick<import("./types.js").Workflow, "autoReplyEnabled" | "autoReplyAccountIds" | "minimumConfidence">;

/**
 * Un cambio amplía el envío automático si lo enciende, le suma cuentas o le baja la confianza
 * mínima mientras está encendido. Activarlo es solo de admin, así que ampliarlo también: por
 * edición, al volver a una versión anterior o al publicar.
 */
function widensAutoReply(before: AutoReplyScope | undefined, after: AutoReplyScope): boolean {
  if (!after.autoReplyEnabled) return false;
  if (!before?.autoReplyEnabled) return true;
  return after.autoReplyAccountIds.some((id) => !before.autoReplyAccountIds.includes(id))
    || after.minimumConfidence < before.minimumConfidence;
}

/** HTTPS según el socket o según el proxy (X-Forwarded-Proto tal como llega, sin depender de trustProxy). */
function arrivedOverHttps(request: { protocol: string; headers: Record<string, unknown> }): boolean {
  return request.protocol === "https" || headerString(request.headers["x-forwarded-proto"])?.split(",")[0]?.trim() === "https";
}

/** Host seguro para armar la redirección a HTTPS (sin rutas, credenciales ni caracteres raros). */
function safeRedirectHost(hostname: string): string | undefined {
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(hostname) ? hostname : undefined;
}

function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function providerResponseReference(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const object = value as Record<string, unknown>;
  for (const key of ["id", "messageId", "commentId", "responseId"]) {
    const candidate = object[key];
    if (typeof candidate === "string" || typeof candidate === "number") {
      return String(candidate).slice(0, 200);
    }
  }
  return providerResponseReference(object.data);
}

function explicitProviderRejection(error: unknown): boolean {
  return error instanceof MetricoolRequestError
    && error.status >= 400
    && error.status < 500
    && error.status !== 408;
}

function sacAutomationOptions(config: AppConfig) {
  return {
    outboundSendsDisabled: config.operations.outboundSendsDisabled,
    metricoolMutationsDisabled: config.operations.metricoolMutationsDisabled,
    autoReplyDispatchMode: config.demoMode ? "shadow" as const : config.operations.autoReplyDispatchMode,
    autoSendInfrastructureReady: true,
  };
}

function publicReplyDelivery(delivery: Awaited<ReturnType<SacFlowRepository["findReplyDelivery"]>>) {
  if (!delivery) return delivery;
  const { idempotencyKey: _idempotencyKey, ...safe } = delivery;
  return safe;
}

function publicSyncResult(result: { run: WorkflowRun; newInteractions: Interaction[] }) {
  return {
    run: result.run,
    newInteractions: result.newInteractions.length,
  };
}

/** Cómo cuenta el mensaje en el reporte mensual y quién lo decidió. */
function reportTriageOf(interaction: Interaction) {
  const triage = interaction.sacTriage;
  return {
    esCasoSac: esCasoSac(interaction),
    requiereDerivacion: Boolean(triage?.requiereDerivacion),
    source: !triage ? "reglas" as const : esTriajeManual(interaction) ? "manual" as const : "ia" as const,
    ...(triage?.marcadoPor ? { marcadoPor: triage.marcadoPor } : {}),
    ...(triage ? { clasificadoEn: triage.clasificadoEn } : {}),
  };
}

/** Escribe (o quita) la marca manual y deja la auditoría. */
function applyManualTriage(
  item: Interaction,
  value: boolean | null,
  requiereDerivacion: boolean,
  actor: ActorContext,
): void {
  const at = new Date().toISOString();
  if (value === null) {
    if (item.sacTriage?.modelo === "manual") item.sacTriage = undefined;
  } else {
    item.sacTriage = {
      categoria: item.sacTriage?.categoria ?? item.category ?? "no_aplica",
      esCasoSac: value,
      requiereDerivacion: value && requiereDerivacion,
      confianza: 1,
      clasificadoEn: at,
      modelo: "manual",
      marcadoPor: actor.displayName,
    };
  }
  item.audit.push({
    id: randomUUID(),
    at,
    action: "classified",
    actor: "agent",
    detail: value === null
      ? `${actor.displayName} quitó la marca manual de caso SAC.`
      : `${actor.displayName} marcó el mensaje como ${value ? "caso SAC" : "ruido (no es caso)"}${value && requiereDerivacion ? " que requiere derivación" : ""}.`,
    metadata: { actorId: actor.userId, esCasoSac: value === null ? "auto" : value, requiereDerivacion: value === true && requiereDerivacion },
  });
}

function publicInteractionMutationState(interaction: Interaction | undefined) {
  if (!interaction) return interaction;
  return {
    id: interaction.id,
    status: interaction.status,
    version: interaction.version,
    updatedAt: interaction.updatedAt,
    ...(interaction.respondedAt ? { respondedAt: interaction.respondedAt } : {}),
  };
}

function sanitizeSyncResponse(response: unknown): unknown {
  if (!response || typeof response !== "object" || Array.isArray(response)) return response;
  const envelope = response as Record<string, unknown>;
  if (!envelope.data || typeof envelope.data !== "object" || Array.isArray(envelope.data)) return response;
  const data = envelope.data as Record<string, unknown>;
  if (!Array.isArray(data.newInteractions)) return response;
  return {
    ...envelope,
    data: {
      ...data,
      newInteractions: data.newInteractions.length,
    },
  };
}

function sanitizeSacProtocolResponse(response: unknown): unknown {
  if (!response || typeof response !== "object" || Array.isArray(response)) return response;
  const envelope = response as Record<string, unknown>;
  if (!envelope.data || typeof envelope.data !== "object" || Array.isArray(envelope.data)) return response;
  const { interactions: _interactions, ...data } = envelope.data as Record<string, unknown>;
  return { ...envelope, data };
}

function sanitizeReplyResponse(response: unknown): unknown {
  if (!response || typeof response !== "object" || Array.isArray(response)) return response;
  const envelope = response as Record<string, unknown>;
  if (!envelope.data || typeof envelope.data !== "object" || Array.isArray(envelope.data)) return response;
  const interaction = envelope.data as Partial<Interaction>;
  if (typeof interaction.id !== "string" || typeof interaction.version !== "number") return response;
  return {
    ...envelope,
    data: publicInteractionMutationState(interaction as Interaction),
  };
}

function idempotencyKey(headers: Record<string, unknown>): string | undefined {
  const raw = headers["idempotency-key"];
  if (raw === undefined) return undefined;
  if (Array.isArray(raw)) throw new ApiError(400, "INVALID_IDEMPOTENCY_KEY", "Use un único Idempotency-Key.");
  return idempotencyKeySchema.parse(String(raw));
}

function requireIdempotencyKey(headers: Record<string, unknown>, operation: string): string {
  const key = idempotencyKey(headers);
  if (!key) {
    throw new ApiError(
      428,
      "IDEMPOTENCY_KEY_REQUIRED",
      `${operation} requiere Idempotency-Key en modo live para evitar operaciones duplicadas.`,
    );
  }
  return key;
}

async function replayIdempotent(
  repository: SacFlowRepository,
  scope: string,
  key: string | undefined,
  hash: string,
  reply: FastifyReply,
  sanitizeResponse?: (response: unknown) => unknown,
): Promise<boolean> {
  if (!key) return false;
  const record = await repository.claimIdempotency({
    key,
    scope,
    requestHash: hash,
    statusCode: 102,
    response: null,
    createdAt: new Date().toISOString(),
  });
  if (!record) return false;
  if (record.requestHash !== hash) {
    throw new ApiError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "El Idempotency-Key ya fue usado con un payload diferente.",
    );
  }
  if (record.statusCode === 102) {
    reply.header("Retry-After", "3");
    throw new ApiError(409, "IDEMPOTENCY_IN_PROGRESS", "Ya hay una solicitud en curso con este Idempotency-Key.");
  }
  const response = sanitizeResponse ? sanitizeResponse(record.response) : record.response;
  if (sanitizeResponse) await repository.saveIdempotency({ ...record, response });
  reply.header("Idempotent-Replay", "true").code(record.statusCode).send(response);
  return true;
}

async function rememberIdempotent(
  repository: SacFlowRepository,
  scope: string,
  key: string | undefined,
  hash: string,
  statusCode: number,
  response: unknown,
): Promise<void> {
  if (!key) return;
  const record: StoredIdempotencyRecord = {
    key,
    scope,
    requestHash: hash,
    statusCode,
    response,
    createdAt: new Date().toISOString(),
  };
  await repository.saveIdempotency(record);
}

function selectBrands(brands: Brand[], requestedIds?: string[]): Brand[] {
  const active = brands.filter((brand) => brand.active && brand.account.active);
  if (!requestedIds?.length) return active;
  const requested = new Set(requestedIds);
  const found = active.filter((brand) => requested.has(brand.account.id));
  const foundIds = new Set(found.map((brand) => brand.account.id));
  const missing = requestedIds.filter((id) => !foundIds.has(id));
  if (missing.length) {
    throw new ApiError(400, "UNKNOWN_ACCOUNTS", "Hay cuentas inexistentes o inactivas.", { accountIds: missing });
  }
  return found;
}

function selectBrandsForActor(actor: ActorContext, brands: Brand[], requestedIds?: string[]): Brand[] {
  const selected = selectBrands(brands, requestedIds);
  if (requestedIds?.length) {
    for (const brand of selected) assertBrandAccess(actor, brand.id);
    return selected;
  }
  return filterBrandsForActor(actor, selected);
}

function auditStep(
  node: string,
  status: RunAuditStep["status"],
  detail: string,
  count?: number,
): RunAuditStep {
  return { id: randomUUID(), node, status, detail, count, at: new Date().toISOString() };
}

function selectSyncItems(
  items: Interaction[],
  limit?: number,
  since?: string,
): Interaction[] {
  const sinceTime = since ? Date.parse(since) : undefined;
  const selected = items
    .filter((item) => sinceTime === undefined || Date.parse(item.createdAt) >= sinceTime)
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  return limit === undefined ? selected : selected.slice(0, limit);
}

function metricoolProviderCandidates(
  channel: Channel,
  surface: MetricoolInboxSurface,
  account: MetricoolAccountReference,
): MetricoolInboxProvider[] {
  const primary = metricoolProviderForSurface(channel, surface, account);
  if (channel !== "instagram" || surface !== "conversations") return [primary];
  const alternate: MetricoolInboxProvider = primary === "INSTAGRAM" ? "INSTAGRAMBUSINESS" : "INSTAGRAM";
  return [primary, alternate];
}

function metricoolListItemCount(payload: unknown): number {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return 0;
  const data = (payload as Record<string, unknown>).data;
  return Array.isArray(data) ? data.length : 0;
}

/**
 * Proveedor de Metricool que entregó datos la última vez por cuenta, red y superficie (p. ej.
 * Instagram por credenciales en vez de por Facebook). Se prueba primero en la siguiente
 * lectura: la lectura en vivo cada pocos segundos no gasta una llamada en el que viene vacío.
 */
const workingMetricoolProvider = new Map<string, MetricoolInboxProvider>();

async function readMetricoolSurface(
  client: MetricoolGateway,
  account: MetricoolAccountReference,
  channel: Channel,
  surface: MetricoolInboxSurface,
): Promise<{
  payload: unknown;
  provider: MetricoolInboxProvider;
  fallbackUsed: boolean;
}> {
  const configured = metricoolProviderCandidates(channel, surface, account);
  const cacheKey = `${account.blogId}|${channel}|${surface}`;
  const remembered = workingMetricoolProvider.get(cacheKey);
  const candidates = remembered && configured.includes(remembered)
    ? [remembered, ...configured.filter((provider) => provider !== remembered)]
    : configured;
  let firstEmpty: { payload: unknown; provider: MetricoolInboxProvider } | undefined;
  let lastError: unknown;

  for (const provider of candidates) {
    try {
      const payload = surface === "conversations"
        ? await client.listConversations(account, provider)
        : surface === "comments"
          ? await client.listPostComments(account, provider)
          : await client.listReviews(account, provider);
      if (metricoolListItemCount(payload) > 0) {
        workingMetricoolProvider.set(cacheKey, provider);
        return { payload, provider, fallbackUsed: provider !== configured[0] };
      }
      firstEmpty ||= { payload, provider };
    } catch (error) {
      lastError = error;
    }
  }

  if (firstEmpty) {
    return {
      ...firstEmpty,
      fallbackUsed: firstEmpty.provider !== configured[0],
    };
  }
  throw lastError || new Error("Metricool no devolvió una respuesta utilizable.");
}

async function reconcileDetectedTeamResponses(
  repository: SacFlowRepository,
  accountIds: string[],
): Promise<number> {
  const accountScope = new Set(accountIds);
  const snapshot = await repository.snapshot();
  const detected = detectConversationResponses(snapshot.interactions, accountScope);
  if (!detected.length) return 0;
  const interactionIds = detected.map((response) => response.interactionId);
  const reconciled = await repository.mutateInteractions(interactionIds, (store) =>
    reconcileConversationResponses(store, accountScope));
  return reconciled.length;
}

/**
 * Mensajes nuevos que solo agradecen o confirman («gracias», «ok», «👍») poco después de que una
 * persona resolvió la conversación: quedan resueltos solos con su motivo propio, sin abrir trabajo
 * (server/conversation-resolve.ts). Lo demás entra como un caso nuevo, como siempre.
 */
async function closeCourtesyFollowUps(
  repository: SacFlowRepository,
  created: Interaction[],
): Promise<Set<string>> {
  const ids = created
    .filter((interaction) => interaction.direction === "inbound" && OPEN_CASE_STATUSES.has(interaction.status))
    .filter((interaction) => isCourtesyOnly(interaction.text))
    .map((interaction) => interaction.id);
  if (!ids.length) return new Set();
  return new Set(await repository.mutateInteractions(ids, (store) => applyCourtesyClosures(store, ids)));
}

function makeSyncRun(
  startedAt: string,
  demoMode: boolean,
  accountIds: string[],
  workflowVersion: number,
  totals: WorkflowRun["totals"],
  auditTrail: RunAuditStep[],
): WorkflowRun {
  return {
    id: randomUUID(),
    kind: "sync",
    startedAt,
    finishedAt: new Date().toISOString(),
    status: totals.errors ? (totals.created || totals.duplicates ? "partial" : "failed") : "success",
    workflowVersion,
    demoMode,
    accountIds,
    totals,
    auditTrail,
  };
}

interface SyncRequestBody {
  accountIds?: string[];
  limit?: number;
  since?: string;
}

/**
 * Lectura en vivo: solo las superficies pedidas (p. ej. DMs de la cuenta abierta), con los
 * canales ya conocidos de la cuenta y sin dejar un run en el historial de sincronizaciones.
 */
interface SyncExecutionOptions {
  surfaces?: MetricoolInboxSurface[];
  detectChannels?: boolean;
  recordRun?: boolean;
  /**
   * Lectura liviana: si no entró nada nuevo no se reconcilia ni se relee la base, y lo nuevo
   * se lee por id en vez de cargar toda la base (la lectura en vivo corre cada pocos segundos).
   */
  lightweight?: boolean;
}

/** "@Marca_CL " -> "marca_cl"; vacío si no hay usuario. */
function normalizeInstagramHandle(value: string | undefined): string {
  return (value ?? "").trim().replace(/^@/, "").toLowerCase();
}

type MetricoolLinkResult = {
  created: Array<{ blogId: string; brandId: string; accountId: string; name: string; channels: Channel[] }>;
  skipped: Array<{ blogId: string; reason: string }>;
};

/**
 * Crea marcas locales para marcas del catálogo de Metricool y guarda su referencia.
 * Idempotente por blogId: una marca ya vinculada (activa o desactivada) no se duplica, y
 * así una marca que un admin desactivó no vuelve a aparecer sola.
 */
async function linkMetricoolBrands(
  config: AppConfig,
  repository: SacFlowRepository,
  sources: DiscoveredMetricoolBrand[],
  options: { instagramProvider: MetricoolInstagramProvider; color: string; active: boolean },
  snapshot?: CatalogStore,
): Promise<MetricoolLinkResult> {
  // Solo marcas y workflow: no se leen las interacciones.
  const store = snapshot ?? await repository.snapshotCatalog();
  const alreadyLinked = new Set<string>();
  // Instagram ya vinculado por otra marca de Metricool: dos marcas de Metricool conectadas
  // a la misma cuenta traerían los mismos mensajes dos veces (pasó con FlixBus).
  const linkedInstagram = new Set<string>();
  for (const brand of store.brands) {
    const reference = resolveMetricoolAccount(config, brand.account.id, brand.account.metricool);
    if (!reference) continue;
    alreadyLinked.add(reference.blogId);
    const handle = normalizeInstagramHandle(brand.account.handle);
    if (handle) linkedInstagram.add(handle);
  }

  const created: MetricoolLinkResult["created"] = [];
  const skipped: MetricoolLinkResult["skipped"] = [];

  for (const source of sources) {
    if (alreadyLinked.has(source.blogId)) {
      skipped.push({ blogId: source.blogId, reason: "ALREADY_LINKED" });
      continue;
    }
    const instagram = normalizeInstagramHandle(source.instagramHandle);
    if (instagram && linkedInstagram.has(instagram)) {
      skipped.push({ blogId: source.blogId, reason: "DUPLICATE_INSTAGRAM" });
      continue;
    }
    // Solo se vinculan marcas con al menos un canal que el inbox sepa leer; el resto
    // generaría una cuenta que nunca sincroniza.
    const channels = source.channels.filter((channel) => metricoolInboxSurfacesForChannel(channel).length);
    if (!channels.length) {
      skipped.push({ blogId: source.blogId, reason: "NO_SUPPORTED_CHANNELS" });
      continue;
    }

    const brand = await repository.mutateCatalog((current) => {
      const usedBrandIds = new Set(current.brands.map((item) => item.id));
      const usedAccountIds = new Set(current.brands.map((item) => item.account.id));
      const usedHandles = new Set(current.brands.map((item) => item.account.handle.toLowerCase()));
      const brandId = uniqueSlug(slugify(source.label), usedBrandIds);
      const accountId = uniqueSlug(`${brandId}-account`, usedAccountIds);
      const baseHandle = `@${(source.instagramHandle || slugify(source.label)).replace(/^@/, "")}`;
      const handle = usedHandles.has(baseHandle.toLowerCase()) ? `${baseHandle}-${brandId}` : baseHandle;
      const record: Brand = {
        id: brandId,
        name: source.label,
        color: options.color,
        active: options.active,
        resources: [],
        account: {
          id: accountId,
          brandId,
          name: source.label,
          handle,
          channels,
          active: options.active,
        },
      };
      current.brands.push(record);
      current.workflow.updatedAt = new Date().toISOString();
      return record;
    });

    await repository.updateAccountMetricool(brand.account.id, {
      userId: source.userId,
      blogId: source.blogId,
      instagramProvider: options.instagramProvider,
    });
    alreadyLinked.add(source.blogId);
    if (instagram) linkedInstagram.add(instagram);
    created.push({ blogId: source.blogId, brandId: brand.id, accountId: brand.account.id, name: brand.name, channels });
  }
  return { created, skipped };
}

/** IDs de las marcas ficticias del seed de demostración. */
const DEMO_SEED_BRAND_IDS = new Set(createDemoStore(new Date(0)).brands.map((brand) => brand.id));

type MetricoolAutoLinkOutcome = {
  created: MetricoolLinkResult["created"];
  retired: Array<{ brandId: string; accountId: string; name: string }>;
  audit: RunAuditStep[];
};

/**
 * En live, antes de sincronizar: vincula las marcas nuevas del catálogo de Metricool y
 * desactiva las marcas de ejemplo del seed que nunca tuvieron referencia. Solo lee
 * Metricool. Si el catálogo no responde, la sincronización sigue con las marcas actuales.
 */
async function autoLinkMetricoolCatalog(
  config: AppConfig,
  repository: SacFlowRepository,
  metricoolClient: MetricoolGateway | undefined,
): Promise<MetricoolAutoLinkOutcome | null> {
  if (config.demoMode || !config.metricool.autoLink || !metricoolClient?.listBrands) return null;
  const userId = config.metricool.userId
    || config.metricool.fallbackAccount?.userId
    || Object.values(config.metricool.accounts)[0]?.userId;
  if (!userId) {
    return {
      created: [],
      retired: [],
      audit: [auditStep("Catálogo Metricool", "failed", "Falta METRICOOL_USER_ID en el servidor: no se puede leer el catálogo para vincular marcas.")],
    };
  }

  let discovered: DiscoveredMetricoolBrand[];
  try {
    discovered = normalizeDiscoveredBrands(await metricoolClient.listBrands(userId));
  } catch {
    return {
      created: [],
      retired: [],
      audit: [auditStep("Catálogo Metricool", "failed", "No se pudo leer el catálogo; se sincronizan las marcas ya vinculadas.")],
    };
  }

  const excluded = new Set(config.metricool.excludedBlogIds);
  // Una sola lectura del catálogo (marcas y workflow, sin interacciones) por ciclo, y
  // escritura solo cuando hay un cambio real.
  const current = await repository.snapshotCatalog();
  const linkedBlogIds = new Set(current.brands
    .map((brand) => resolveMetricoolAccount(config, brand.account.id, brand.account.metricool)?.blogId)
    .filter((blogId): blogId is string => Boolean(blogId)));
  const pending = discovered.filter((brand) => !excluded.has(brand.blogId) && !linkedBlogIds.has(brand.blogId));
  const { created, skipped } = pending.length
    ? await linkMetricoolBrands(
      config,
      repository,
      pending,
      { instagramProvider: config.metricool.defaultInstagramProvider ?? "INSTAGRAMBUSINESS", color: "#4242ff", active: true },
      current,
    )
    : { created: [] as MetricoolLinkResult["created"], skipped: [] as MetricoolLinkResult["skipped"] };
  const duplicates = skipped.filter((item) => item.reason === "DUPLICATE_INSTAGRAM").length;

  const retired = await retireDemoSeedBrands(config, repository, current);
  if (created.length) await markNewSacAccounts(repository);

  const audit: RunAuditStep[] = [
    auditStep(
      "Catálogo Metricool",
      "success",
      `${discovered.length} marcas en el catálogo; ${created.length} vinculadas nuevas${excluded.size ? `; ${excluded.size} excluidas por configuración` : ""}${duplicates ? `; ${duplicates} omitidas porque su Instagram ya está vinculado a otra marca` : ""}.`,
      created.length,
    ),
  ];
  if (retired.length) {
    audit.push(auditStep("Marcas de ejemplo", "success", `${retired.length} marcas de ejemplo desactivadas en live.`, retired.length));
  }
  return { created, retired, audit };
}

/**
 * En live, las marcas ficticias del seed de demostración nunca son reales: se desactivan
 * las que no tienen referencia de Metricool (una marca de ejemplo que alguien vinculó a
 * una cuenta real se respeta). Corre al arrancar y antes de cada sincronización, sin
 * depender de que el catálogo de Metricool responda. Solo escribe si hay algo que cambiar.
 */
/**
 * Precarga la marca «En SAC» (server/sac-usage.ts) la primera vez: solo si ninguna cuenta la tiene
 * y hay cuentas que calzan por nombre y red. Después solo la cambia un admin principal en Clientes.
 */
/**
 * Corrige, una vez por arranque, el tono negativo que una regla anterior puso mal (reporte del
 * usuario, diciembre 2026: «Los molesto para hacerles una consulta» quedaba como Reclamo y Alta).
 * Solo toca mensajes entrantes que el protocolo clasificó (auditoría `classified` del flujo) y que
 * las reglas actuales ya no marcarían negativos; los vuelve a neutral sin cambiar su estado ni su
 * versión. Lo que una persona decidió no pasa por aquí: el tono solo lo ponen las reglas.
 */
async function repairRuleSentiment(repository: SacFlowRepository): Promise<number> {
  const needsRepair = (interaction: Interaction) => interaction.direction === "inbound"
    && interaction.sentiment === "negative"
    && interaction.audit.some((entry) => entry.action === "classified" && entry.actor === "workflow")
    && !ruleWouldMarkNegative(interaction);
  const ids = (await repository.listInteractions({ sentiment: "negative" })).filter(needsRepair).map((interaction) => interaction.id);
  if (!ids.length) return 0;
  const wanted = new Set(ids);
  return repository.mutateInteractions(ids, (store) => {
    let fixed = 0;
    for (const interaction of store.interactions) {
      if (!wanted.has(interaction.id) || !needsRepair(interaction)) continue;
      interaction.sentiment = "neutral";
      fixed += 1;
    }
    return fixed;
  });
}

async function seedSacUsage(repository: SacFlowRepository): Promise<SacUsageSeedPlan | undefined> {
  const catalog = await repository.snapshotCatalog();
  if (!shouldSeedSacUsage(catalog)) {
    await markNewSacAccounts(repository, catalog);
    return undefined;
  }
  const plan = planSacUsageSeed(catalog.brands);
  if (!plan.matches.length) return undefined;
  await repository.mutateCatalog((store) => {
    if (!shouldSeedSacUsage(store)) return;
    applySacUsagePlan(store, plan);
  });
  return plan;
}

/** Marca «En SAC» las cuentas de la lista que se vincularon después de la precarga. */
async function markNewSacAccounts(repository: SacFlowRepository, current?: CatalogStore): Promise<number> {
  const catalog = current ?? await repository.snapshotCatalog();
  const matches = planSacUsageForNewAccounts(catalog.brands);
  if (!matches.length) return 0;
  return repository.mutateCatalog((store) => {
    const fresh = planSacUsageForNewAccounts(store.brands);
    return applySacUsagePlan(store, { matches: fresh, unmatched: [] });
  });
}

export async function retireDemoSeedBrands(
  config: AppConfig,
  repository: SacFlowRepository,
  current?: CatalogStore,
): Promise<MetricoolAutoLinkOutcome["retired"]> {
  if (config.demoMode) return [];
  const catalog = current ?? await repository.snapshotCatalog();
  const hasDemoToRetire = catalog.brands.some((brand) => DEMO_SEED_BRAND_IDS.has(brand.id)
    && brand.active
    && !resolveMetricoolAccount(config, brand.account.id, brand.account.metricool));
  if (!hasDemoToRetire) return [];
  return repository.mutateCatalog((store) => {
    const removed: MetricoolAutoLinkOutcome["retired"] = [];
    for (const brand of store.brands) {
      if (!DEMO_SEED_BRAND_IDS.has(brand.id) || !brand.active) continue;
      if (resolveMetricoolAccount(config, brand.account.id, brand.account.metricool)) continue;
      brand.active = false;
      brand.account.active = false;
      store.workflow.autoReplyAccountIds = store.workflow.autoReplyAccountIds.filter((id) => id !== brand.account.id);
      removed.push({ brandId: brand.id, accountId: brand.account.id, name: brand.name });
    }
    if (removed.length) {
      if (store.workflow.autoReplyEnabled && store.workflow.autoReplyAccountIds.length === 0) {
        store.workflow.autoReplyEnabled = false;
      }
      store.workflow.updatedAt = new Date().toISOString();
    }
    return removed;
  });
}

async function executeSync(
  config: AppConfig,
  repository: SacFlowRepository,
  metricoolClient: MetricoolGateway | undefined,
  actor: ActorContext,
  body: SyncRequestBody,
  retryOf?: string,
  preludeAudit: RunAuditStep[] = [],
  options: SyncExecutionOptions = {},
): Promise<{ run: WorkflowRun; newInteractions: Interaction[] }> {
  const startedAt = new Date().toISOString();
  const store = await repository.snapshotCatalog();
  const brands = selectBrandsForActor(actor, store.brands, body.accountIds);
  const accountIds = brands.map((brand) => brand.account.id);
  const auditTrail: RunAuditStep[] = [...preludeAudit];
  let incoming: Interaction[] = [];
  let errors = 0;

  if (config.demoMode) {
    incoming = createDemoSyncInteractions(brands, randomUUID());
    auditTrail.push(auditStep(
      "Metricool (demo)",
      "success",
      `${incoming.length} interacciones simuladas para ${brands.length} cuentas.`,
      incoming.length,
    ));
  } else {
    if (!metricoolClient) {
      throw new ApiError(503, "METRICOOL_NOT_CONFIGURED", "Metricool no está configurado para modo live.");
    }
    for (const brand of brands) {
      const credentials = resolveMetricoolAccount(config, brand.account.id, brand.account.metricool);
      if (!credentials) {
        errors += 1;
        auditTrail.push(auditStep(`Metricool · ${brand.name}`, "failed", "Faltan userId/blogId para esta cuenta."));
        continue;
      }
      let syncChannels = brand.account.channels;
      if (metricoolClient.getBrand && options.detectChannels !== false) {
        try {
          const detected = normalizeMetricoolConnectedChannels(await metricoolClient.getBrand(credentials));
          if (detected.length) {
            syncChannels = detected;
            auditTrail.push(auditStep(
              `Plataformas · ${brand.name}`,
              "success",
              `${detected.length} plataformas conectadas detectadas en Metricool.`,
              detected.length,
            ));
          }
        } catch {
          auditTrail.push(auditStep(
            `Plataformas · ${brand.name}`,
            "warning",
            "No fue posible detectar conexiones; se usó la configuración local de la cuenta.",
          ));
        }
      }
      for (const channel of syncChannels) {
        const surfaces = metricoolInboxSurfacesForChannel(channel)
          .filter((surface) => !options.surfaces || options.surfaces.includes(surface));
        if (!surfaces.length) continue;
        const requests = surfaces.map((surface) =>
          readMetricoolSurface(metricoolClient, credentials, channel, surface));
        const results = await Promise.allSettled(requests);
        results.forEach((result, index) => {
          const surface = surfaces[index] as MetricoolInboxSurface;
          const label = surface === "conversations" ? "Mensajes" : surface === "comments" ? "Comentarios" : "Reseñas";
          if (result.status === "rejected") {
            errors += 1;
            auditTrail.push(auditStep(`${label} · ${brand.name} · ${channel}`, "failed", `No fue posible leer ${label.toLocaleLowerCase("es-CL")}.`));
            return;
          }
          const { payload, provider, fallbackUsed } = result.value;
          const normalized = selectSyncItems(
            surface === "conversations"
              ? normalizeMetricoolConversations(payload, brand, provider)
              : surface === "comments"
                ? normalizeMetricoolComments(payload, brand, provider)
                : normalizeMetricoolReviews(payload, brand, provider),
            body.limit,
            body.since,
          );
          incoming.push(...normalized);
          auditTrail.push(auditStep(
            `${label} · ${brand.name} · ${provider}`,
            "success",
            `${normalized.length} interacciones normalizadas${fallbackUsed ? " mediante proveedor alternativo" : ""}.`,
            normalized.length,
          ));
        });
      }
    }
  }

  const inserted = await repository.insertInteractions(incoming);
  auditTrail.push(auditStep(
    "Persistencia",
    "success",
    `${inserted.created.length} nuevas; ${inserted.duplicates} duplicadas.`,
    inserted.created.length,
  ));
  if (options.lightweight && !inserted.created.length) {
    // Nada nuevo: no cambió ningún hilo, así que no hay respuestas que reconciliar ni casos que evaluar.
    const run = makeSyncRun(startedAt, config.demoMode, accountIds, store.workflow.version, {
      fetched: incoming.length,
      created: 0,
      duplicates: inserted.duplicates,
      drafted: 0,
      replied: 0,
      escalated: 0,
      errors,
    }, auditTrail);
    run.requestedBy = actor.userId;
    return { run, newInteractions: [] };
  }
  const reconciledTeamResponses = await reconcileDetectedTeamResponses(repository, accountIds);
  if (reconciledTeamResponses) {
    auditTrail.push(auditStep(
      "Respuestas del equipo",
      "success",
      `${reconciledTeamResponses} casos quedaron respondidos al detectar un mensaje saliente posterior.`,
      reconciledTeamResponses,
    ));
  }
  const courtesyClosed = await closeCourtesyFollowUps(repository, inserted.created);
  if (courtesyClosed.size) {
    auditTrail.push(auditStep(
      "Agradecimientos tras resolver",
      "success",
      `${courtesyClosed.size} mensajes de solo cortesía quedaron resueltos sin abrir trabajo.`,
      courtesyClosed.size,
    ));
  }
  const createdIds = new Set(inserted.created.map((interaction) => interaction.id));
  // La lectura liviana trae pocas novedades: se leen por id en vez de cargar toda la base.
  const readCreated = async () => options.lightweight
    ? (await Promise.all([...createdIds].map((id) => repository.findInteraction(id))))
      .filter((interaction): interaction is Interaction => Boolean(interaction))
    : (await repository.snapshot()).interactions.filter((interaction) => createdIds.has(interaction.id));
  const protocolIds = (await readCreated())
    .filter((interaction) => interaction.direction === "inbound")
    .filter((interaction) => ["new", "pending", "drafted", "escalated"].includes(interaction.status))
    .map((interaction) => interaction.id);
  const protocol = protocolIds.length
    ? await repository.mutateInteractions(protocolIds, (current) => processSacInteractions(
        current,
        protocolIds,
        sacAutomationOptions(config),
      ))
    : {
        interactions: [] as Interaction[],
        evaluated: 0,
        drafted: 0,
        escalated: 0,
        autoReplyCandidates: 0,
        queuedAutoReplies: 0,
        quarantined: 0,
      };
  const queued = protocol.queuedAutoReplies
    ? await queueEligibleAutoReplies(
        repository,
        protocol.interactions,
        { userId: actor.userId, displayName: actor.displayName },
        `sync:${retryOf || startedAt}`,
        store.workflow.publishedVersion,
        config.operations.autoReplyMaxPending,
      )
    : {
        eligible: 0,
        created: 0,
        alreadyPresent: 0,
        skippedCapacity: 0,
        pendingBefore: 0,
        maxPending: config.operations.autoReplyMaxPending,
      };
  auditTrail.push(auditStep(
    "Protocolo SAC",
    "success",
    `${protocol.evaluated} evaluadas; ${protocol.drafted} borradores; ${protocol.queuedAutoReplies} en cola; ${protocol.escalated} revisiones humanas.`,
    protocol.evaluated,
  ));
  if (queued.eligible) {
    auditTrail.push(auditStep(
      "Cola de auto-respuestas",
      queued.skippedCapacity ? "warning" : "success",
      `${queued.created} entregas encoladas; ${queued.alreadyPresent} ya estaban registradas; ${queued.skippedCapacity} retenidas por capacidad.`,
      queued.created,
    ));
  } else if (protocol.autoReplyCandidates) {
    auditTrail.push(auditStep(
      "Candidatas a auto-respuesta",
      "warning",
      `${protocol.autoReplyCandidates} candidatas quedaron en modo sombra o retenidas por los cortacorrientes operativos.`,
      protocol.autoReplyCandidates,
    ));
  }
  const run = makeSyncRun(startedAt, config.demoMode, accountIds, store.workflow.version, {
    fetched: incoming.length,
    created: inserted.created.length,
    duplicates: inserted.duplicates,
    drafted: protocol.drafted,
    replied: reconciledTeamResponses,
    escalated: protocol.escalated,
    errors,
  }, auditTrail);
  run.requestedBy = actor.userId;
  run.retryOf = retryOf;
  if (options.recordRun !== false) await repository.recordRun(run);
  return {
    run,
    newInteractions: await readCreated(),
  };
}

function assertDateRange(from?: string, to?: string): void {
  if (from && to && Date.parse(from) > Date.parse(to)) {
    throw new ApiError(400, "INVALID_DATE_RANGE", "La fecha 'from' no puede ser posterior a 'to'.");
  }
}

function metricLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\n/g, "\\n");
}

function labels(values: Record<string, string | boolean | number>): string {
  const entries = Object.entries(values);
  if (!entries.length) return "";
  return `{${entries.map(([key, value]) => `${key}="${metricLabel(String(value))}"`).join(",")}}`;
}

function renderMetrics(
  config: AppConfig,
  store: DataStore,
  replyQueue?: { pending: number; saturated: boolean },
): string {
  const nowMs = Date.now();
  const lines: string[] = [
    "# HELP sac_flow_up Whether the SAC Flow API can produce metrics.",
    "# TYPE sac_flow_up gauge",
    "sac_flow_up 1",
    "# HELP sac_flow_brands_total Number of configured brands by active state.",
    "# TYPE sac_flow_brands_total gauge",
  ];

  for (const active of [true, false]) {
    lines.push(`sac_flow_brands_total${labels({ active })} ${store.brands.filter((brand) => brand.active === active).length}`);
  }

  lines.push(
    "# HELP sac_flow_accounts_total Number of configured social accounts by active state.",
    "# TYPE sac_flow_accounts_total gauge",
  );
  for (const active of [true, false]) {
    lines.push(`sac_flow_accounts_total${labels({ active })} ${store.brands.filter((brand) => brand.account.active === active).length}`);
  }

  const interactionGroups = new Map<string, number>();
  for (const interaction of store.interactions) {
    const key = JSON.stringify({
      channel: interaction.channel,
      type: interaction.type,
      status: interaction.status,
      source: interaction.source,
    });
    interactionGroups.set(key, (interactionGroups.get(key) ?? 0) + 1);
  }
  lines.push(
    "# HELP sac_flow_interactions_total Number of stored interactions by channel, type, status and source.",
    "# TYPE sac_flow_interactions_total gauge",
  );
  for (const [key, count] of [...interactionGroups.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    lines.push(`sac_flow_interactions_total${labels(JSON.parse(key) as Record<string, string>)} ${count}`);
  }

  const pending = store.interactions.filter((interaction) => ["new", "pending", "drafted"].includes(interaction.status)).length;
  const evaluated = store.interactions.filter((interaction) => interaction.automation);
  lines.push(
    "# HELP sac_flow_pending_interactions_total Number of interactions still needing attention.",
    "# TYPE sac_flow_pending_interactions_total gauge",
    `sac_flow_pending_interactions_total ${pending}`,
    "# HELP sac_flow_protocol_evaluated_total Number of interactions evaluated by the SAC protocol.",
    "# TYPE sac_flow_protocol_evaluated_total gauge",
    `sac_flow_protocol_evaluated_total ${evaluated.length}`,
    "# HELP sac_flow_protocol_routes_total Number of evaluated interactions by effective route.",
    "# TYPE sac_flow_protocol_routes_total gauge",
    ...["auto_reply", "draft", "human_review", "quarantine", "ignore"].map((route) =>
      `sac_flow_protocol_routes_total${labels({ route })} ${evaluated.filter((interaction) => interaction.automation?.effectiveRoute === route).length}`,
    ),
    "# HELP sac_flow_protocol_knowledge_total Number of evaluated interactions by knowledge state.",
    "# TYPE sac_flow_protocol_knowledge_total gauge",
    ...["approved", "missing", "live_source_required", "not_required"].map((status) =>
    `sac_flow_protocol_knowledge_total${labels({ status })} ${evaluated.filter((interaction) => interaction.automation?.knowledge.status === status).length}`,
    ),
    "# HELP sac_flow_reply_deliveries_total Durable reply deliveries by state.",
    "# TYPE sac_flow_reply_deliveries_total gauge",
    ...["pending", "sending", "sent", "failed", "uncertain", "cancelled", "demo_simulated"].map((status) =>
      `sac_flow_reply_deliveries_total${labels({ status })} ${store.deliveries.filter((delivery) => delivery.status === status).length}`,
    ),
    "# HELP sac_flow_reply_deliveries_deferred_total Pending deliveries waiting for provider Retry-After.",
    "# TYPE sac_flow_reply_deliveries_deferred_total gauge",
    `sac_flow_reply_deliveries_deferred_total ${store.deliveries.filter((delivery) =>
      delivery.status === "pending" && delivery.nextAttemptAt && Date.parse(delivery.nextAttemptAt) > nowMs).length}`,
    "# HELP sac_flow_reply_rate_limit_exhausted_total Deliveries stopped after exhausting provider rate-limit retries.",
    "# TYPE sac_flow_reply_rate_limit_exhausted_total gauge",
    `sac_flow_reply_rate_limit_exhausted_total ${store.deliveries.filter((delivery) =>
      delivery.errorCode === "METRICOOL_RATE_LIMIT_RETRIES_EXHAUSTED").length}`,
    "# HELP sac_flow_auto_reply_queue_pending_total Durable automatic replies waiting for dispatch.",
    "# TYPE sac_flow_auto_reply_queue_pending_total gauge",
    `sac_flow_auto_reply_queue_pending_total ${replyQueue?.pending ?? 0}`,
    "# HELP sac_flow_auto_reply_queue_max_pending Configured pending auto-reply saturation limit.",
    "# TYPE sac_flow_auto_reply_queue_max_pending gauge",
    `sac_flow_auto_reply_queue_max_pending ${config.operations.autoReplyMaxPending}`,
    "# HELP sac_flow_auto_reply_queue_saturated Whether the pending auto-reply queue reached its limit.",
    "# TYPE sac_flow_auto_reply_queue_saturated gauge",
    `sac_flow_auto_reply_queue_saturated ${replyQueue?.saturated ? 1 : 0}`,
    "# HELP sac_flow_workflow_auto_reply_enabled Whether global auto-reply is enabled.",
    "# TYPE sac_flow_workflow_auto_reply_enabled gauge",
    `sac_flow_workflow_auto_reply_enabled ${store.workflow.autoReplyEnabled ? 1 : 0}`,
    "# HELP sac_flow_workflow_allowlisted_accounts_total Number of accounts allowlisted for auto-reply.",
    "# TYPE sac_flow_workflow_allowlisted_accounts_total gauge",
    `sac_flow_workflow_allowlisted_accounts_total ${store.workflow.autoReplyAccountIds.length}`,
    "# HELP sac_flow_outbound_sends_disabled Whether outbound sends are blocked by the operational kill switch.",
    "# TYPE sac_flow_outbound_sends_disabled gauge",
    `sac_flow_outbound_sends_disabled ${config.operations.outboundSendsDisabled ? 1 : 0}`,
    "# HELP sac_flow_auto_reply_dispatch_mode Auto-reply dispatch mode (shadow or live).",
    "# TYPE sac_flow_auto_reply_dispatch_mode gauge",
    `sac_flow_auto_reply_dispatch_mode${labels({ mode: config.operations.autoReplyDispatchMode })} 1`,
    "# HELP sac_flow_automation_workflows_total Number of general automation workflows.",
    "# TYPE sac_flow_automation_workflows_total gauge",
    `sac_flow_automation_workflows_total ${store.automation.workflows.length}`,
    "# HELP sac_flow_automation_active_workflows_total Number of active general automation workflows.",
    "# TYPE sac_flow_automation_active_workflows_total gauge",
    `sac_flow_automation_active_workflows_total ${store.automation.workflows.filter((workflow) => workflow.active).length}`,
    "# HELP sac_flow_automation_executions_total Number of retained general automation executions by status.",
    "# TYPE sac_flow_automation_executions_total gauge",
    ...["success", "error", "running", "waiting", "queued", "canceled"].map((status) => `sac_flow_automation_executions_total${labels({ status })} ${store.automation.executions.filter((execution) => execution.status === status).length}`),
    "# HELP sac_flow_external_nodes_disabled Whether generic outbound HTTP nodes are disabled.",
    "# TYPE sac_flow_external_nodes_disabled gauge",
    `sac_flow_external_nodes_disabled ${config.operations.externalNodesDisabled ? 1 : 0}`,
    "# HELP sac_flow_metricool_mutations_disabled Whether general Metricool mutations are disabled.",
    "# TYPE sac_flow_metricool_mutations_disabled gauge",
    `sac_flow_metricool_mutations_disabled ${config.operations.metricoolMutationsDisabled ? 1 : 0}`,
    "# HELP sac_flow_manual_replies_enabled Whether human-approved SAC replies may be sent to Metricool.",
    "# TYPE sac_flow_manual_replies_enabled gauge",
    `sac_flow_manual_replies_enabled ${config.operations.manualRepliesEnabled ? 1 : 0}`,
    "# HELP sac_flow_mode_info Runtime mode information.",
    "# TYPE sac_flow_mode_info gauge",
    `sac_flow_mode_info${labels({ mode: config.mode, repository: config.persistence.driver })} 1`,
  );

  if (store.workflow.lastRunStatus) {
    for (const status of ["success", "partial", "failed"] as const) {
      lines.push(`sac_flow_last_run_status${labels({ status })} ${store.workflow.lastRunStatus === status ? 1 : 0}`);
    }
  }

  const syncRuns = store.runs.filter((run) => run.kind === "sync");
  lines.push(
    "# HELP sac_flow_sync_runs_total Number of persisted synchronization runs by final status.",
    "# TYPE sac_flow_sync_runs_total counter",
  );
  for (const status of ["success", "partial", "failed"] as const) {
    lines.push(`sac_flow_sync_runs_total${labels({ status })} ${syncRuns.filter((run) => run.status === status).length}`);
  }

  lines.push(
    "# HELP sac_flow_jobs_total Durable scheduler jobs by state.",
    "# TYPE sac_flow_jobs_total gauge",
  );
  for (const status of ["queued", "running", "retry", "succeeded", "dead"] as const) {
    lines.push(`sac_flow_jobs_total${labels({ status })} ${store.jobs.filter((job) => job.status === status).length}`);
  }
  lines.push(
    "# HELP sac_flow_oldest_job_state_age_seconds Age in seconds of the oldest durable job currently in an actionable failure state.",
    "# TYPE sac_flow_oldest_job_state_age_seconds gauge",
  );
  for (const status of ["retry", "dead"] as const) {
    const timestamps = store.jobs
      .filter((job) => job.status === status)
      .map((job) => Date.parse(job.updatedAt))
      .filter(Number.isFinite);
    const ageSeconds = timestamps.length ? Math.max(0, Math.floor((nowMs - Math.min(...timestamps)) / 1_000)) : 0;
    lines.push(`sac_flow_oldest_job_state_age_seconds${labels({ status })} ${ageSeconds}`);
  }
  lines.push(
    "# HELP sac_flow_jobs_overdue_total Durable queued or retry jobs whose next attempt time has elapsed.",
    "# TYPE sac_flow_jobs_overdue_total gauge",
  );
  for (const status of ["queued", "retry"] as const) {
    const overdue = store.jobs.filter((job) => {
      const nextAttemptAt = Date.parse(job.nextAttemptAt);
      return job.status === status && Number.isFinite(nextAttemptAt) && nextAttemptAt <= nowMs;
    }).length;
    lines.push(`sac_flow_jobs_overdue_total${labels({ status })} ${overdue}`);
  }
  lines.push(
    "# HELP sac_flow_sync_items_total Persisted synchronization item outcomes.",
    "# TYPE sac_flow_sync_items_total counter",
    `sac_flow_sync_items_total${labels({ outcome: "fetched" })} ${syncRuns.reduce((sum, run) => sum + run.totals.fetched, 0)}`,
    `sac_flow_sync_items_total${labels({ outcome: "created" })} ${syncRuns.reduce((sum, run) => sum + run.totals.created, 0)}`,
    `sac_flow_sync_items_total${labels({ outcome: "duplicate" })} ${syncRuns.reduce((sum, run) => sum + run.totals.duplicates, 0)}`,
    `sac_flow_sync_items_total${labels({ outcome: "error" })} ${syncRuns.reduce((sum, run) => sum + run.totals.errors, 0)}`,
  );

  const lastSuccessfulSync = syncRuns
    .filter((run) => run.status === "success")
    .map((run) => Date.parse(run.finishedAt))
    .filter(Number.isFinite)
    .sort((left, right) => right - left)[0];
  lines.push(
    "# HELP sac_flow_last_successful_sync_timestamp_seconds Unix timestamp of the latest successful synchronization.",
    "# TYPE sac_flow_last_successful_sync_timestamp_seconds gauge",
    `sac_flow_last_successful_sync_timestamp_seconds ${lastSuccessfulSync ? Math.floor(lastSuccessfulSync / 1000) : 0}`,
  );

  const pendingTimes = store.interactions
    .filter((interaction) => ["new", "pending", "drafted", "escalated"].includes(interaction.status))
    .map((interaction) => Date.parse(interaction.createdAt))
    .filter(Number.isFinite);
  const oldestPendingAgeSeconds = pendingTimes.length
    ? Math.max(0, Math.floor((nowMs - Math.min(...pendingTimes)) / 1000))
    : 0;
  lines.push(
    "# HELP sac_flow_oldest_pending_age_seconds Age in seconds of the oldest interaction needing attention.",
    "# TYPE sac_flow_oldest_pending_age_seconds gauge",
    `sac_flow_oldest_pending_age_seconds ${oldestPendingAgeSeconds}`,
    "# HELP sac_flow_assigned_interactions_total Number of interactions currently assigned to an agent.",
    "# TYPE sac_flow_assigned_interactions_total gauge",
    `sac_flow_assigned_interactions_total ${store.interactions.filter((interaction) => interaction.assignedTo).length}`,
  );

  return `${lines.join("\n")}\n`;
}

async function registerFrontend(app: FastifyInstance, config: AppConfig): Promise<void> {
  const indexFile = path.join(config.frontendDir, "index.html");
  try {
    await access(indexFile);
  } catch {
    app.log.warn({ frontendDir: config.frontendDir }, "SERVE_FRONTEND activo, pero dist/client no existe.");
    return;
  }
  const staticModule = await import("@fastify/static");
  await app.register(staticModule.default, {
    root: config.frontendDir,
    prefix: "/",
    wildcard: false,
  });
}

export async function buildApp(options: BuildAppOptions = {}): Promise<SacFlowApp> {
  const config = options.config || loadConfig();
  const aiProviderState = options.aiProvider
    ? { ready: true as const, provider: options.aiProvider }
    : createAiProvider(config.ai);
  const replyDraftCache = new ReplyDraftCache();
  const summaryCache = new ConversationSummaryCache();
  const baseRepository = options.repository || createRepository(config);
  await baseRepository.initialize();
  // Bandeja en vivo: cada escritura de casos queda anotada para avisar a los navegadores.
  const inboxChanges = new InboxChangeLog();
  const repository = trackInteractionChanges(baseRepository, inboxChanges);
  await repository.recoverStaleReplyDeliveries();
  // En live, las marcas de ejemplo no deben verse ni contar como cuentas sin conectar.
  const retiredDemoBrands = await retireDemoSeedBrands(config, repository);
  const sacUsageSeed = await seedSacUsage(repository);
  const repairedSentiments = await repairRuleSentiment(repository);
  // Horario de atención por marca, en memoria para la bandeja y las cifras (server/business-hours.ts).
  setBrandHours(await repository.listBrandAiAgents());
  // Cuentas «En SAC» para acotar a los agentes: en memoria (60 s) para no sumar una lectura del
  // almacén a cada pedido; se refresca al marcar, importar o conectar cuentas.
  let sacScopeCache: { at: number; all: string[]; inSac: Set<string> } | undefined;
  const rememberSacScope = (brands: Brand[]) => {
    sacScopeCache = {
      at: Date.now(),
      all: brands.map((brand) => brand.id),
      inSac: new Set(brands.filter((brand) => brand.account.sacChannels?.length).map((brand) => brand.id)),
    };
    return sacScopeCache;
  };
  const sacScope = async () => (sacScopeCache && Date.now() - sacScopeCache.at < 60_000
    ? sacScopeCache
    : rememberSacScope((await repository.snapshotCatalog()).brands));
  await sacScope();

  const metricoolClient = options.metricoolClient
    || (!config.demoMode && config.metricool.token
      ? new MetricoolClient({ token: config.metricool.token, baseUrl: config.metricool.baseUrl })
      : undefined);

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 1_048_576,
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
    trustProxy: config.security.trustProxy,
  }) as unknown as SacFlowApp;
  const apiSessionSigningKey = randomBytes(32);
  if (retiredDemoBrands.length) {
    app.log.info({ event: "demo_brands_retired", count: retiredDemoBrands.length }, "Marcas de ejemplo desactivadas en live.");
  }
  if (sacUsageSeed) {
    // Solo nombres de cliente y redes: nada de IDs de Metricool en el registro.
    app.log.info({
      event: "sac_usage_seeded",
      marked: sacUsageSeed.matches.length,
      unmatched: sacUsageSeed.unmatched.map((item) => `${item.cliente} (${item.redes.join(", ")}): ${item.motivo === "sin_cuenta" ? "sin cuenta" : "red no conectada"}`),
    }, "Marca «En SAC» precargada en Clientes.");
  }
  if (repairedSentiments) {
    app.log.info({ event: "rule_sentiment_repaired", count: repairedSentiments }, "Tono negativo corregido en mensajes que ya no son reclamo.");
  }
  // Números de WhatsApp: estado vivo (QR, código, señal del worker) en memoria de este proceso.
  const whatsappLines = new WhatsAppLineService(repository, { demoMode: config.demoMode });
  /**
   * Mensajes de WhatsApp ya armados → bandeja: los guarda (sin duplicar), cierra como respondidos
   * los casos que la cuenta contestó después y pasa lo nuevo por el protocolo SAC. Nunca encola
   * respuestas automáticas: WhatsApp solo envía lo que aprobó una persona.
   */
  const ingestWhatsAppInteractions = async (brand: Brand, incoming: Interaction[]) => {
    const inserted = await repository.insertInteractions(incoming);
    if (!inserted.created.length) return { created: 0, duplicates: inserted.duplicates, history: 0 };
    const historyCreated = inserted.created.filter((interaction) => interaction.metricoolRef?.whatsapp?.history).length;
    if (inserted.created.some((interaction) => interaction.direction === "outbound")) {
      await reconcileDetectedTeamResponses(repository, [brand.account.id]);
    }
    const courtesyClosed = await closeCourtesyFollowUps(repository, inserted.created);
    const protocolIds = inserted.created
      .filter((interaction) => interaction.direction === "inbound" && !courtesyClosed.has(interaction.id))
      .filter((interaction) => ["new", "pending", "drafted", "escalated"].includes(interaction.status))
      .map((interaction) => interaction.id);
    if (protocolIds.length) {
      await repository.mutateInteractions(protocolIds, (current) => processSacInteractions(
        current,
        protocolIds,
        sacAutomationOptions(config),
      ));
    }
    return { created: inserted.created.length, duplicates: inserted.duplicates, history: historyCreated };
  };
  // WiWO Talk: claves por conexión, cifradas en la base con la clave de credenciales de la API.
  const wiwoTalk = new WiwoTalkService({
    repository,
    vault: new CredentialVault(config.automation.credentialEncryptionKey),
    ingest: ingestWhatsAppInteractions,
    demoMode: config.demoMode,
    // Solo eventos y datos técnicos (ids de conexión, hosts, motivos): nunca texto ni números.
    log: (event, detail) => app.log.info({ event, ...detail }, event),
    ...(options.wiwoTalkFetch ? { fetchImpl: options.wiwoTalkFetch } : {}),
  });
  // Roles asignados desde "Usuarios y roles": la identidad los consulta en cada solicitud.
  const accessDirectory = createAccessDirectory(repository);
  const identityConfig = { ...config.auth, accessDirectory };
  const identity: IdentityService | undefined = options.identity ?? (
    !config.auth.enabled
      ? undefined
      : config.auth.provider === "dev" && config.auth.devUsersFile
        ? createDevAuth(identityConfig, config.auth.devUsersFile)
        : createGoogleIdentity(identityConfig, options.googleClient)
  );
  /** Registra el ingreso para "Usuarios y roles"; un fallo aquí no impide entrar. */
  const recordSignIn = async (request: FastifyRequest, created: CreatedSession) => {
    try {
      await repository.recordUserSignIn({ email: created.user.email, name: created.user.name, at: new Date().toISOString() });
    } catch (error) {
      request.log.warn({ err: error instanceof Error ? error.message : "desconocido" }, "No se pudo registrar el último ingreso.");
    }
  };
  let syncInProgress = false;
  /**
   * La lista de contactos de la bandeja se arma agrupando TODAS las interacciones del alcance
   * y luego se pagina. El frontend pide muchas páginas a la vez (decenas con miles de
   * contactos), así que solicitudes con los mismos filtros comparten un único cálculo durante
   * unos segundos, incluido el que está en curso. Se invalida al terminar una sincronización.
   */
  const INBOX_CONTACTS_CACHE_MS = 10_000;
  const inboxContactsCache = new Map<string, { at: number; contacts: Promise<ReturnType<typeof groupInboxContacts>> }>();
  const cachedInboxContacts = (filters: InteractionFilters) => {
    const key = JSON.stringify(filters);
    const now = Date.now();
    const cached = inboxContactsCache.get(key);
    if (cached && now - cached.at < INBOX_CONTACTS_CACHE_MS) return cached.contacts;
    const contacts = repository.listInteractions(filters).then(groupInboxContacts);
    inboxContactsCache.set(key, { at: now, contacts });
    contacts.catch(() => inboxContactsCache.delete(key));
    for (const [entryKey, entry] of inboxContactsCache) {
      if (now - entry.at >= INBOX_CONTACTS_CACHE_MS) inboxContactsCache.delete(entryKey);
    }
    return contacts;
  };
  /**
   * Revisión de la bandeja: cambia con cada escritura exitosa (sincronización, borrador,
   * respuesta, asignación, estado, marcas…). El navegador la consulta cada 30 s (una
   * respuesta mínima) y solo vuelve a descargar marcas y contactos cuando cambió. El prefijo
   * aleatorio evita que un reinicio de la API repita una revisión anterior.
   */
  const inboxRevision = () => inboxChanges.revision();
  inboxChanges.onBump(() => inboxContactsCache.clear());
  const REVISION_NEUTRAL_PATHS = /^\/api\/(auth\/|session(\?|$))/;
  /** Escrituras que terminaron sin cambiar nada (p. ej. una lectura en vivo sin mensajes nuevos). */
  const unchangedRequests = new WeakSet<FastifyRequest>();
  // Cualquier escritura exitosa invalida la lista cacheada y avanza la revisión antes de
  // responder, para que el navegador que la pidió ya vea la revisión nueva.
  app.addHook("onSend", async (request, reply, payload) => {
    if (
      request.method !== "GET"
      && request.method !== "HEAD"
      && reply.statusCode < 400
      && request.url.startsWith("/api/")
      && !REVISION_NEUTRAL_PATHS.test(request.url)
      && !unchangedRequests.has(request)
    ) {
      inboxChanges.bump();
    }
    return payload;
  });
  app.sacFlow = { config, repository };
  app.addHook("onClose", async () => {
    const closeable = repository as SacFlowRepository & { close?: () => Promise<void> | void };
    await closeable.close?.();
  });
  await app.register(cors, { origin: config.security.corsOrigins, credentials: false });
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, async (_request: FastifyRequest, body: string) =>
    Object.fromEntries(new URLSearchParams(body)),
  );
  // El Excel BD SAC de la carga manual llega como archivo crudo (sin multipart).
  app.addContentTypeParser(
    XLSX_CONTENT_TYPE,
    { parseAs: "buffer", bodyLimit: MAX_MANUAL_RECORDS_BYTES },
    async (_request: FastifyRequest, body: Buffer) => body,
  );

  const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Request-Id", request.id);
    // Solo detrás del proxy (trae X-Forwarded-For): las sondas internas de Docker siguen por HTTP.
    if (config.security.forceHttps && request.headers["x-forwarded-for"] && !arrivedOverHttps(request)) {
      const host = safeRedirectHost(request.hostname);
      if (host && (request.method === "GET" || request.method === "HEAD")) {
        return reply.code(301).header("Location", `https://${host}${request.url}`).send();
      }
      return reply.code(403).send({
        error: { code: "HTTPS_REQUIRED", message: "Usa https:// para conectarte a wiwo.sac.", requestId: request.id },
      });
    }
    if (
      config.security.enforceOriginCheck
      && isApiPath(request.url)
      && isMutationMethod(request.method)
      && !browserMutationOriginAllowed(config, request)
    ) {
      return reply.code(403).send({
        error: {
          code: "ORIGIN_NOT_ALLOWED",
          message: "El origen del navegador no está autorizado para modificar SAC Flow.",
          requestId: request.id,
        },
      });
    }
    if (
      config.security.rateLimit.enabled
      && isApiPath(request.url)
      && !isOperationalProbePath(request.url)
      && !isWhatsAppWorkerPath(request.url)
      && !isWiwoTalkWebhookPath(request.url)
      && !isCommentDmWebhookPath(request.url)
    ) {
      const now = Date.now();
      const key = rateLimitKey(request.headers as Record<string, unknown>, request.ip, [config.auth.cookieName, API_SESSION_COOKIE]);
      const current = rateLimitBuckets.get(key);
      const bucket = current && current.resetAt > now
        ? current
        : { count: 0, resetAt: now + config.security.rateLimit.windowMs };
      bucket.count += 1;
      rateLimitBuckets.set(key, bucket);
      if (rateLimitBuckets.size > 10_000) {
        for (const [bucketKey, value] of rateLimitBuckets) {
          if (value.resetAt <= now) rateLimitBuckets.delete(bucketKey);
        }
      }
      if (bucket.count > config.security.rateLimit.max) {
        return reply
          .header("Retry-After", Math.max(1, Math.ceil((bucket.resetAt - now) / 1_000)))
          .code(429)
          .send({
            error: { code: "RATE_LIMITED", message: "Demasiadas solicitudes. Intente nuevamente más tarde." },
            meta: apiMeta(config),
          });
      }
    }
    const protectedPath = isProtectedApiPath(request.url);
    if (config.security.requireApiKey && protectedPath) {
      const received = extractApiKey(request.headers as Record<string, unknown>);
      const headerAuthorized = Boolean(
        received && config.security.apiKey && safeTokenEqual(received, config.security.apiKey),
      );
      const sessionAuthorized = validApiSession(
        request.headers as Record<string, unknown>,
        apiSessionSigningKey,
      );
      if (!headerAuthorized && !sessionAuthorized) {
        return reply.code(401).send({
          error: { code: "UNAUTHORIZED", message: "Credenciales de API requeridas." },
          meta: apiMeta(config),
        });
      }
    }
    if (config.security.actorContext.require && protectedPath) {
      actorContextFromHeaders(config, request.headers as Record<string, unknown>);
    }
    if (isServiceApiPath(request.url)) {
      // Solo lectura: cualquier otro método sobre este prefijo es un error de integración.
      if (request.method !== "GET") {
        return reply.code(405).send({
          error: { code: "METHOD_NOT_ALLOWED", message: "Las rutas de integración son de solo lectura.", requestId: request.id },
          meta: apiMeta(config),
        });
      }
      const received = extractApiKey(request.headers as Record<string, unknown>);
      if (!received || !config.serviceApiKeys.some((key) => safeTokenEqual(received, key))) {
        return reply.code(401).send({
          error: { code: "SERVICE_KEY_REQUIRED", message: "Clave de integración inválida o ausente.", requestId: request.id },
          meta: apiMeta(config),
        });
      }
      return;
    }
    // Procesos internos (worker y despachador de respuestas) llaman a la API sin navegador:
    // con inicio de sesión activo, la clave del sitio abre SOLO estas dos rutas y crea un
    // actor de servicio. Cualquier otra ruta sigue exigiendo la cookie de una persona.
    if (identity && protectedPath && isServiceActorRoute(request.method, request.url)) {
      const received = extractApiKey(request.headers as Record<string, unknown>);
      if (received) {
        if (!config.security.apiKey || !safeTokenEqual(received, config.security.apiKey)) {
          return reply.code(401).send({
            error: { code: "UNAUTHORIZED", message: "Clave de servicio inválida.", requestId: request.id },
            meta: apiMeta(config),
          });
        }
        sessionActors.set(request, {
          userId: "service:worker",
          displayName: "SAC Flow Worker",
          tenantId: config.persistence.postgresOrganizationSlug,
          role: "agent",
          roleName: "Servicio interno",
          permissions: ["sync.run", "inbox.reply"],
          brandIds: "all",
          source: "service",
        });
        request.log.info({ event: "service_actor", method: request.method, route: request.url.split("?", 1)[0] }, "Solicitud interna con actor de servicio.");
        return;
      }
    }
    if (identity && protectedPath) {
      const cookie = requestCookie(request.headers as Record<string, unknown>, config.auth.cookieName);
      if (!cookie) {
        return reply.code(401).send({
          error: { code: "SESSION_REQUIRED", message: "Inicia sesión para usar wiwo.sac.", requestId: request.id },
          meta: apiMeta(config),
        });
      }
      try {
        sessionActors.set(request, await identity.resolveActor(cookie));
      } catch (error) {
        if (error instanceof IdentityError) {
          return reply.code(error.status).send({
            error: { code: error.code, message: error.message, requestId: request.id },
            meta: apiMeta(config),
          });
        }
        request.log.error(error, "Falló la verificación de la sesión.");
        return reply.code(503).send({
          error: {
            code: "AUTH_UNAVAILABLE",
            message: "El servicio de identidad no está disponible.",
            requestId: request.id,
          },
          meta: apiMeta(config),
        });
      }
    }
  });

  /**
   * Adjunta al actor los permisos de su rol según el catálogo vigente (roles de base con sus
   * ajustes y roles propios). Si el contexto de headers es inválido se deja sin resolver y la
   * ruta responde el mismo error de siempre.
   */
  app.addHook("preHandler", async (request) => {
    if (!isProtectedApiPath(request.url)) return;
    let actor = sessionActors.get(request);
    if (!actor) {
      if (config.auth.enabled) return;
      try {
        actor = actorContextFromHeaders(config, request.headers as Record<string, unknown>);
      } catch {
        return;
      }
    }
    if (!actor.permissions) {
      const resolved = permissionsForActor(actor, await accessDirectory.roles());
      // Ajustes personales de la persona sobre los permisos de su rol (nunca para Admin).
      if (actor.email && actor.role !== "admin") {
        const record = await accessDirectory.find(actor.email);
        resolved.permissions = applyPermissionOverrides(resolved.permissions, record);
      }
      actor = { ...actor, ...resolved };
    }
    // Clientes que un admin le ocultó a esta persona: salen de su alcance de marcas, así que todas
    // las rutas (bandeja, Inicio, Clientes, Reportes, exportes) dejan de mostrarlos. Un admin ve todo.
    if (actor.email && actor.role !== "admin" && !isMasterAdmin(identityConfig, actor.email)) {
      const hidden = (await accessDirectory.find(actor.email))?.hiddenBrandIds ?? [];
      if (hidden.length) {
        const blocked = new Set(hidden);
        const base = actor.brandIds === "all"
          ? (await repository.snapshotCatalog()).brands.map((brand) => brand.id)
          : actor.brandIds;
        actor = { ...actor, brandIds: base.filter((brandId) => !blocked.has(brandId)) };
      }
    }
    // Agentes: solo ven las cuentas marcadas «En SAC» (pedido del usuario, diciembre 2026). Si
    // ninguna cuenta está marcada, ven todas, como el alcance de trabajo de Inicio.
    if (actor.role === "agent") {
      const { all, inSac } = await sacScope();
      if (inSac.size) {
        const base = actor.brandIds === "all" ? all : actor.brandIds;
        actor = { ...actor, brandIds: base.filter((brandId) => inSac.has(brandId)) };
      }
    }
    // WhatsApp por persona (Usuarios y roles): activado salvo que un admin principal lo apague.
    if (actor.email) {
      const whatsappEnabled = (await accessDirectory.find(actor.email))?.whatsappEnabled !== false;
      if (!whatsappEnabled) actor = { ...actor, whatsappEnabled: false };
    }
    sessionActors.set(request, actor);
  });

  /**
   * Frescura de los datos para METRIQ: la última sincronización con Metricool registrada,
   * para que el consumidor muestre "datos al …" y detecte una sincronización detenida.
   */
  const integrationFreshness = async () => {
    const runs = await repository.listRuns();
    const latest = runs
      .filter((run) => run.kind === "sync")
      .sort((left, right) => Date.parse(right.finishedAt || right.startedAt) - Date.parse(left.finishedAt || left.startedAt))[0];
    return {
      generatedAt: new Date().toISOString(),
      lastSyncAt: latest ? latest.finishedAt || latest.startedAt : null,
      lastSyncStatus: latest?.status ?? null,
    };
  };

  /**
   * Filas SAC para METRIQ. Devuelve la bandeja de una marca proyectada al mismo formato
   * que hoy leen sus planillas de Google Sheets, de modo que el consumidor no cambia su
   * manera de trabajar: solo cambia de dónde vienen las filas.
   */
  app.get("/api/integrations/sac-rows", async (request) => {
    const query = sacRowsQuerySchema.parse(request.query);
    const store = await repository.snapshot();
    const brand = store.brands.find((item) => item.id === query.brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    if (!brand.active || !brand.account.active) {
      throw new ApiError(409, "BRAND_INACTIVE", "La marca está desactivada en wiwo.sac.");
    }
    const { rows, droppedNoDate, droppedNoise } = buildSacRows(brand, store.interactions, {
      from: query.from,
      to: query.to,
      incluirRuido: query.incluirRuido === "true",
    });
    return {
      data: {
        brandKey: brand.id,
        brandLabel: brand.name,
        rows,
      },
      meta: {
        ...apiMeta(config),
        count: rows.length,
        droppedNoDate,
        droppedNoise,
        incluirRuido: query.incluirRuido === "true",
        from: query.from,
        to: query.to,
        ...(await integrationFreshness()),
      },
    };
  });

  /** Catálogo de marcas disponibles como fuente SAC, para configurar el mapeo en METRIQ. */
  app.get("/api/integrations/sac-brands", async () => {
    const store = await repository.snapshot();
    const brands = store.brands
      .filter((brand) => brand.active && brand.account.active)
      .map((brand) => {
        const inbound = store.interactions.filter((item) => item.brandId === brand.id && item.direction === "inbound");
        const dates = inbound.map((item) => santiagoDate(item.createdAt)).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort();
        return {
          brandKey: brand.id,
          brandLabel: brand.name,
          handle: brand.account.handle,
          channels: brand.account.channels,
          interactions: inbound.length,
          // Desde cuándo wiwo.sac tiene mensajes de la marca: antes, METRIQ sigue con la planilla.
          datosDesde: dates[0] ?? null,
          datosHasta: dates.at(-1) ?? null,
        };
      })
      .sort((left, right) => left.brandLabel.localeCompare(right.brandLabel, "es"));
    return { data: brands, meta: { ...apiMeta(config), count: brands.length, ...(await integrationFreshness()) } };
  });

  /** Marcas activas pedidas: una (404 si no existe o está desactivada) o todas. */
  const integrationBrands = async (brandId: string | undefined) => {
    const catalog = await repository.snapshotCatalog();
    const active = catalog.brands.filter((brand) => brand.active && brand.account.active);
    if (!brandId) return active;
    const brand = catalog.brands.find((item) => item.id === brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    if (!brand.active || !brand.account.active) {
      throw new ApiError(409, "BRAND_INACTIVE", "La marca está desactivada en wiwo.sac.");
    }
    return [brand];
  };

  /**
   * Reporte SAC del mes para METRIQ: las mismas cifras que la sección Reportes (casos,
   * recibidos, ruido, respondidos, cobertura, variación, motivos, tono, canales, avisos y
   * origen de la clasificación). Solo agregados: sin mensajes ni datos de clientes.
   */
  app.get("/api/integrations/sac-report", async (request) => {
    const query = integrationMonthQuerySchema.parse(request.query);
    const period = monthPeriod(query.month);
    const brands = await integrationBrands(query.brandId);
    const interactions = await repository.listInteractions(query.brandId ? { brandId: query.brandId } : {});
    const reports = brands
      .map((brand) => ({
        brandKey: brand.id,
        brandLabel: brand.name,
        handle: brand.account.handle,
        figures: buildSacReport(brand, interactions, {
          from: period.from,
          to: period.to,
          previous: period.previous,
          label: period.label,
          volumen: query.volumen,
        }),
      }))
      .sort((left, right) => right.figures.casosSac - left.figures.casosSac || left.brandLabel.localeCompare(right.brandLabel, "es"));
    return {
      data: {
        ...period,
        volumen: query.volumen,
        brands: reports,
        warnings: duplicateAccountGroups(brands).map((names) =>
          `Cuentas con el mismo usuario: ${names.join(", ")}. Sus mensajes se cuentan dos veces.`),
      },
      meta: { ...apiMeta(config), count: reports.length, ...(await integrationFreshness()) },
    };
  });

  /**
   * Totales por mes para METRIQ (reemplaza la pestaña "Total interacciones" de las planillas):
   * recibidos, casos SAC, ruido, respondidos y cobertura de cada mes del rango, por marca.
   */
  app.get("/api/integrations/sac-totals", async (request) => {
    const query = integrationTotalsQuerySchema.parse(request.query);
    const brands = await integrationBrands(query.brandId);
    const interactions = await repository.listInteractions(query.brandId ? { brandId: query.brandId } : {});
    const months: string[] = [];
    for (let key = query.from; key <= query.to;) {
      months.push(key);
      const [year, month] = key.split("-").map(Number) as [number, number];
      key = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
    }
    const data = brands.map((brand) => ({
      brandKey: brand.id,
      brandLabel: brand.name,
      months: months.map((monthKey) => {
        const period = monthPeriod(monthKey);
        const figures = buildSacReport(brand, interactions, { from: period.from, to: period.to, label: period.label });
        return {
          monthKey,
          label: period.label,
          recibidos: figures.volumenBruto,
          casosSac: figures.casosSac,
          ruido: Math.max(0, figures.volumenBruto - figures.casosSac),
          respondidos: figures.respondidos,
          coberturaPct: figures.coberturaPct,
          derivados: figures.derivados,
        };
      }),
    }));
    return {
      data,
      meta: { ...apiMeta(config), from: query.from, to: query.to, count: data.length, ...(await integrationFreshness()) },
    };
  });

  /** Excel del mes para METRIQ: el mismo archivo que se descarga desde Reportes (días de Chile). */
  app.get("/api/integrations/sac-export", async (request, reply) => {
    const query = integrationMonthQuerySchema.parse(request.query);
    const period = monthPeriod(query.month);
    if (query.brandId) await integrationBrands(query.brandId);
    const workbook = await buildInteractionsWorkbook(repository, {
      ...santiagoDayRange(period.from, period.to),
      ...(query.brandId ? { brandId: query.brandId } : {}),
    });
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="sac-${query.brandId ?? "todas"}-${query.month}.xlsx"`)
      .header("Cache-Control", "no-store")
      .send(workbook);
  });

  /** Configuración pública del inicio de sesión. No contiene secretos. */
  app.get("/api/auth/config", async () => ({
    data: {
      enabled: config.auth.enabled,
      provider: config.auth.enabled ? config.auth.provider ?? null : null,
      requiredPermission: config.auth.requiredPermission,
    },
    meta: apiMeta(config),
  }));

  const oauthFlowCookie = `${config.auth.cookieName}_oauth`;

  function requestIsSecure(request: FastifyRequest): boolean {
    const forwardedProtocol = headerString((request.headers as Record<string, unknown>)["x-forwarded-proto"]);
    return request.protocol === "https" || forwardedProtocol === "https";
  }

  function sessionCookieHeader(request: FastifyRequest, created: CreatedSession): string {
    return `${config.auth.cookieName}=${encodeURIComponent(created.cookie)}; Path=/; Max-Age=${Math.floor(config.auth.sessionTtlMs / 1_000)}; HttpOnly; SameSite=Lax${requestIsSecure(request) ? "; Secure" : ""}`;
  }

  /** Inicio de sesión con Google: redirige a la pantalla de consentimiento de Google. */
  app.get("/api/auth/google/start", async (request, reply) => {
    if (!identity?.google) {
      throw new ApiError(404, "NOT_FOUND", "El inicio de sesión con Google no está habilitado en este entorno.");
    }
    const { url, flowCookie } = await identity.google.start();
    reply.header(
      "Set-Cookie",
      `${oauthFlowCookie}=${encodeURIComponent(flowCookie)}; Path=/api/auth/google; Max-Age=600; HttpOnly; SameSite=Lax${requestIsSecure(request) ? "; Secure" : ""}`,
    );
    return reply.redirect(url, 302);
  });

  /** Vuelta desde Google: valida, aplica la allowlist, emite la sesión y regresa a la app. */
  app.get("/api/auth/google/callback", async (request, reply) => {
    if (!identity?.google) {
      throw new ApiError(404, "NOT_FOUND", "El inicio de sesión con Google no está habilitado en este entorno.");
    }
    const query = googleCallbackQuerySchema.parse(request.query);
    const flowCookie = requestCookie(request.headers as Record<string, unknown>, oauthFlowCookie);
    const clearFlow = `${oauthFlowCookie}=; Path=/api/auth/google; Max-Age=0; HttpOnly; SameSite=Lax`;
    const target = config.auth.postLoginRedirect;
    try {
      const created = await identity.google.complete(query, flowCookie);
      await recordSignIn(request, created);
      reply.header("Set-Cookie", [clearFlow, sessionCookieHeader(request, created)]);
      return reply.redirect(target, 302);
    } catch (error) {
      const code = error instanceof IdentityError ? error.code : "AUTH_UNAVAILABLE";
      if (!(error instanceof IdentityError)) request.log.error(error, "Falló el inicio de sesión con Google.");
      reply.header("Set-Cookie", clearFlow);
      const separator = target.includes("?") ? "&" : "?";
      return reply.redirect(`${target}${separator}login_error=${encodeURIComponent(code)}`, 302);
    }
  });

  /** Modo de prueba local: correo y contraseña contra usuarios ficticios (nunca en producción). */
  app.post("/api/auth/dev-session", async (request, reply) => {
    if (!identity?.createPasswordSession) {
      throw new ApiError(404, "NOT_FOUND", "El inicio de sesión de prueba no está habilitado en este entorno.");
    }
    const body = devPasswordSessionSchema.parse(request.body);
    let created: CreatedSession;
    try {
      created = await identity.createPasswordSession(body.email, body.password);
    } catch (error) {
      if (error instanceof IdentityError) throw new ApiError(error.status, error.code, error.message);
      throw error;
    }
    await recordSignIn(request, created);
    reply.header("Set-Cookie", sessionCookieHeader(request, created));
    return {
      data: {
        userId: created.actor.userId,
        displayName: created.actor.displayName,
        email: created.user.email,
        role: created.actor.role,
        brandIds: created.actor.brandIds,
        source: created.actor.source,
      },
      meta: apiMeta(config),
    };
  });

  app.delete("/api/auth/session", async (_request, reply) => {
    reply.header("Set-Cookie", `${config.auth.cookieName}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
    return reply.code(204).send();
  });

  app.post("/api/session", async (request, reply) => {
    if (!config.security.requireApiKey || !config.security.apiKey) {
      return reply.code(204).send();
    }
    const body = apiSessionSchema.parse(request.body);
    if (!safeTokenEqual(body.apiKey, config.security.apiKey)) {
      throw new ApiError(401, "UNAUTHORIZED", "La clave de acceso no es válida.");
    }
    const forwardedProtocol = headerString((request.headers as Record<string, unknown>)["x-forwarded-proto"]);
    const secure = request.protocol === "https" || forwardedProtocol === "https";
    reply.header(
      "Set-Cookie",
      `${API_SESSION_COOKIE}=${encodeURIComponent(apiSessionToken(apiSessionSigningKey))}; Path=/api; Max-Age=${API_SESSION_TTL_SECONDS}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`,
    );
    return reply.code(204).send();
  });

  app.delete("/api/session", async (_request, reply) => {
    reply.header("Set-Cookie", `${API_SESSION_COOKIE}=; Path=/api; Max-Age=0; HttpOnly; SameSite=Strict`);
    return reply.code(204).send();
  });

  app.addHook("onSend", async (request, reply, payload) => {
    if (isProtectedApiPath(request.url)) reply.header("Cache-Control", "no-store");
    if (!config.security.securityHeaders) return payload;
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    // HSTS solo cuando la solicitud llegó por HTTPS; sin includeSubDomains para no afectar otros sitios del dominio.
    if (config.security.forceHttps && arrivedOverHttps(request)) {
      reply.header("Strict-Transport-Security", "max-age=15552000");
    }
    reply.header("X-Frame-Options", "SAMEORIGIN");
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; img-src 'self' data: https:; media-src 'self' https:; font-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'",
    );
    return payload;
  });

  /**
   * /api/health y /api/ready son públicos para las sondas, pero su detalle (modo, conteos,
   * cortacorrientes, última sincronización) solo lo ven las sondas internas (sin proxy: Docker,
   * worker, desarrollo) y las personas con sesión. Desde internet sin sesión: solo el estado.
   */
  const minimalProbe = new WeakSet<FastifyRequest>();
  app.addHook("onRequest", async (request) => {
    if (!isOperationalProbePath(request.url) || !identity || !request.headers["x-forwarded-for"]) return;
    const cookie = requestCookie(request.headers as Record<string, unknown>, config.auth.cookieName);
    if (cookie) {
      try {
        await identity.resolveActor(cookie);
        return;
      } catch {
        // Sesión vencida o inválida: se trata como anónima.
      }
    }
    minimalProbe.add(request);
  });
  app.addHook("onSend", async (request, _reply, payload) => {
    if (!minimalProbe.has(request) || typeof payload !== "string") return payload;
    try {
      const body = JSON.parse(payload) as { status?: unknown; service?: unknown; timestamp?: unknown };
      return JSON.stringify({ status: body.status, service: body.service, timestamp: body.timestamp ?? new Date().toISOString() });
    } catch {
      return payload;
    }
  });

  app.get("/api/health", async () => ({
    status: "ok",
    service: "sac-flow-api",
    timestamp: new Date().toISOString(),
    mode: config.mode,
    demoMode: config.demoMode,
    modeReason: config.modeReason,
    metricool: {
      configured: Boolean(config.metricool.token),
      accountOverrides: Object.keys(config.metricool.accounts).length,
      fallbackAccountConfigured: Boolean(config.metricool.fallbackAccount),
      fallbackAccountActive: Boolean(config.metricool.fallbackAccount && config.metricool.allowFallbackAccount),
    },
    operations: {
      outboundSendsDisabled: config.operations.outboundSendsDisabled,
      externalNodesDisabled: config.operations.externalNodesDisabled,
      metricoolMutationsDisabled: config.operations.metricoolMutationsDisabled,
      manualRepliesEnabled: config.operations.manualRepliesEnabled,
      inboxSyncEnabled: config.operations.inboxSyncEnabled,
      autoReplyDispatchMode: config.operations.autoReplyDispatchMode,
      autoReplyMaxPending: config.operations.autoReplyMaxPending,
      whatsapp: whatsappMode(config),
    },
    security: {
      apiKeyRequired: config.security.requireApiKey,
      cors: config.security.corsOrigins === true ? "any" : config.security.corsOrigins === false ? "same-origin" : "allowlist",
      securityHeaders: config.security.securityHeaders,
      originCheckEnabled: config.security.enforceOriginCheck,
      rateLimitEnabled: config.security.rateLimit.enabled,
      actorContextRequired: config.security.actorContext.require,
      trustedActorHeaders: config.security.actorContext.trustHeaders,
      identity: config.auth.enabled ? config.auth.provider ?? "local" : "local",
      defaultRole: config.security.actorContext.trustHeaders ? undefined : config.security.actorContext.defaultRole,
    },
    persistence: {
      ready: true,
      driver: config.persistence.driver,
      jsonLiveAllowed: config.persistence.driver === "json" ? config.persistence.allowJsonInLive : undefined,
    },
  }));

  app.get("/api/ready", async (request, reply) => {
    try {
      const [catalog, runs, counts] = await Promise.all([
        repository.snapshotCatalog(),
        repository.listRuns(),
        repository.countRecords(),
      ]);
      const latestSyncRun = runs
        .filter((run) => run.kind === "sync")
        .sort((left, right) => {
          const leftAt = Date.parse(left.finishedAt || left.startedAt);
          const rightAt = Date.parse(right.finishedAt || right.startedAt);
          return rightAt - leftAt;
        })[0];
      const pendingReplyDeliveries = await repository.listReplyDeliveries({
        status: "pending",
        automaticOnly: true,
        limit: config.operations.autoReplyMaxPending,
      });
      const pendingAutoReplyCount = pendingReplyDeliveries.length;
      return {
        status: "ready",
        service: "sac-flow-api",
        timestamp: new Date().toISOString(),
        checks: {
          repository: {
            status: "ok",
            driver: config.persistence.driver,
            brands: counts.brands,
            interactions: counts.interactions,
            deliveries: counts.deliveries,
          },
          metricool: {
            status: config.demoMode || config.metricool.token ? "ok" : "warning",
            mode: config.mode,
            configured: Boolean(config.metricool.token),
          },
          inboxSync: {
            enabled: config.operations.inboxSyncEnabled,
            intervalMinutes: Math.max(5, catalog.workflow.pollIntervalMinutes),
            lastRunAt: latestSyncRun?.finishedAt || latestSyncRun?.startedAt,
            lastRunStatus: latestSyncRun?.status ?? "never",
          },
          outboundSends: {
            status: config.operations.outboundSendsDisabled ? "disabled" : "enabled",
          },
          manualReplies: {
            status: config.operations.manualRepliesEnabled && !config.operations.outboundSendsDisabled
              ? "enabled"
              : "disabled",
          },
          replyOutbox: {
            status: pendingAutoReplyCount >= config.operations.autoReplyMaxPending
              ? "saturated"
              : "ok",
            pending: pendingAutoReplyCount,
            maxPending: config.operations.autoReplyMaxPending,
          },
          automationEgress: {
            externalNodes: config.operations.externalNodesDisabled ? "disabled" : "enabled",
            metricoolMutations: config.operations.metricoolMutationsDisabled ? "disabled" : "enabled",
          },
        },
        meta: apiMeta(config),
      };
    } catch (error) {
      request.log.error({ err: error }, "Readiness check failed");
      return reply.code(503).send({
        status: "not_ready",
        service: "sac-flow-api",
        timestamp: new Date().toISOString(),
        checks: {
          repository: {
            status: "failed",
            driver: config.persistence.driver,
          },
        },
        meta: apiMeta(config),
      });
    }
  });

  app.get("/api/metrics", async (request, reply) => {
    requirePermission(config, request, "metrics.read");
    const snapshot = await repository.snapshot();
    const pendingAutoReplies = (await repository.listReplyDeliveries({
      status: "pending",
      automaticOnly: true,
      limit: config.operations.autoReplyMaxPending,
    })).length;
    return reply
      .type("text/plain; version=0.0.4; charset=utf-8")
      .header("Cache-Control", "no-store")
      .send(renderMetrics(config, snapshot, {
        pending: pendingAutoReplies,
        saturated: pendingAutoReplies >= config.operations.autoReplyMaxPending,
      }));
  });

  app.get("/api/security/audit", async (request) => {
    requireRole(config, request, "admin");
    const [catalog, automation] = await Promise.all([repository.snapshotCatalog(), repository.snapshotAutomation()]);
    return { data: buildSecurityAudit(config, { ...catalog, automation }), meta: apiMeta(config) };
  });

  /**
   * Todo admin tiene las funciones completas (por pedido del usuario, noviembre 2026): un admin
   * asignado en la app puede lo mismo que uno de SAC_FLOW_AUTH_ADMIN_EMAILS. Esa lista solo
   * protege a esas personas: su rol no se cambia desde la app (lockedReason).
   */
  const isFullAdmin = (actor: Pick<ActorContext, "role">) => actor.role === "admin";
  /** Crear, editar o restablecer roles cambia a todas sus personas: solo un admin. */
  const requireMasterAdmin = (actor: ActorContext) => {
    if (!isFullAdmin(actor)) {
      throw new ApiError(403, "MASTER_ADMIN_REQUIRED", "Solo un admin puede crear, editar o restablecer roles.");
    }
  };
  /**
   * Ocultar o mostrar clientes define qué marcas existen para todo el equipo (sincronización,
   * operación, Reportes y METRIQ): solo un admin.
   */
  const canHideBrands = (actor: ActorContext) => isFullAdmin(actor);
  const requireBrandVisibilityAdmin = (actor: ActorContext) => {
    if (!canHideBrands(actor)) {
      throw new ApiError(403, "MASTER_ADMIN_REQUIRED", "Solo un admin puede ocultar o mostrar clientes.");
    }
  };
  const masterOnlyError = (granted: Permission[], subject: string) => {
    const labels = granted.map((key) => PERMISSION_CATALOG.find((permission) => permission.key === key)?.label ?? key);
    return new ApiError(403, "MASTER_ONLY_PERMISSION", `${subject} da permisos que solo un admin principal puede otorgar: ${labels.join(", ")}.`);
  };

  /** Usuarios y roles (solo admin): personas, su rol efectivo y de dónde sale, y el catálogo de roles. */
  app.get("/api/admin/users", async (request) => {
    const actor = requireRole(config, request, "admin");
    return { data: await listAccessControl(identityConfig, repository, actor.email), meta: apiMeta(config) };
  });

  /**
   * Asigna o quita el rol de una persona. El correo va en el cuerpo, no en la URL, para que
   * no quede en registros de acceso. Rige en la siguiente solicitud de esa persona.
   */
  app.put("/api/admin/users/role", async (request) => {
    const actor = requireRole(config, request, "admin");
    const body = userAccessRoleSchema.parse(request.body);
    const reason = await lockedReason(identityConfig, body.email, actor.email);
    if (reason) throw new ApiError(409, "ACCESS_LOCKED", reason);
    const roleCatalog = await accessDirectory.roles();
    if (body.role && body.role !== "none" && !roleCatalog.some((role) => role.id === body.role)) {
      throw new ApiError(400, "ROLE_NOT_FOUND", "El rol elegido no existe.");
    }
    if (!isFullAdmin(actor)) {
      // Defensa adicional (la ruta ya exige Admin): quien no es admin no reparte el rol Admin ni
      // permisos sensibles.
      if (body.role === "admin") {
        throw new ApiError(403, "MASTER_ADMIN_REQUIRED", "Solo un admin puede dar el rol Admin.");
      }
      const listing = await listAccessControl(identityConfig, repository, actor.email);
      const person = listing.users.find((user) => user.email === normalizeEmail(body.email));
      const nextRole = body.role ?? person?.serverRole ?? "none";
      const granted = newlyGrantedMasterOnly(person?.permissions ?? [], permissionsWithRole(roleCatalog, nextRole, person ?? {}));
      if (granted.length) throw masterOnlyError(granted, "Ese rol");
    }
    await repository.setUserAccessRole({
      email: body.email,
      role: body.role,
      assignedBy: actor.displayName,
      at: new Date().toISOString(),
    });
    accessDirectory.invalidate();
    request.log.info({ event: "user_role_changed", role: body.role ?? "server_default", by: actor.userId }, "Rol de usuario actualizado.");
    const listing = await listAccessControl(identityConfig, repository, actor.email);
    const user = listing.users.find((item) => item.email === body.email);
    return { data: { ...listing, user }, meta: apiMeta(config) };
  });

  /**
   * Ajusta lo que puede hacer una persona en específico, sobre los permisos de su rol. Se
   * guarda como permisos agregados y quitados, así un cambio posterior del rol se respeta.
   * `permissions: null` quita los ajustes. El correo va en el cuerpo, no en la URL.
   */
  app.put("/api/admin/users/permissions", async (request) => {
    const actor = requireRole(config, request, "admin");
    const body = userPermissionsSchema.parse(request.body);
    const reason = await lockedReason(identityConfig, body.email, actor.email);
    if (reason) throw new ApiError(409, "ACCESS_LOCKED", reason);
    const before = await listAccessControl(identityConfig, repository, actor.email);
    const person = before.users.find((user) => user.email === body.email);
    if (!person) throw new ApiError(404, "USER_NOT_FOUND", "Esa persona no está en la lista. Asígnale un rol primero.");
    if (person.effectiveRole === "admin") throw new ApiError(409, "ADMIN_HAS_ALL", "Admin ya tiene todos los permisos.");
    if (person.effectiveRole === "none") throw new ApiError(409, "ACCESS_REVOKED", "Esta persona no tiene acceso; asígnale un rol primero.");
    const overrides = body.permissions === null
      ? { add: [], remove: [] }
      : permissionOverridesFor(person.rolePermissions, body.permissions);
    if (!isFullAdmin(actor)) {
      const after = applyPermissionOverrides(person.rolePermissions, { permissionsAdd: overrides.add, permissionsRemove: overrides.remove });
      const granted = newlyGrantedMasterOnly(person.permissions, after);
      if (granted.length) throw masterOnlyError(granted, "Ese ajuste");
    }
    await repository.setUserPermissionOverrides({
      email: body.email,
      add: overrides.add,
      remove: overrides.remove,
      updatedBy: actor.displayName,
      at: new Date().toISOString(),
    });
    accessDirectory.invalidate();
    request.log.info({ event: "user_permissions_changed", added: overrides.add.length, removed: overrides.remove.length, by: actor.userId }, "Permisos personales actualizados.");
    const listing = await listAccessControl(identityConfig, repository, actor.email);
    return { data: { ...listing, user: listing.users.find((item) => item.email === body.email) }, meta: apiMeta(config) };
  });

  /**
   * Oculta clientes a una persona (solo admin principal). Esos clientes salen de su alcance de
   * marcas en todas las rutas; su historial no se toca y se ven de nuevo al quitarlos de la lista.
   * A un admin principal no se le pueden ocultar clientes.
   */
  app.put("/api/admin/users/hidden-brands", async (request) => {
    const actor = requireRole(config, request, "admin");
    if (!isFullAdmin(actor)) {
      throw new ApiError(403, "MASTER_ADMIN_REQUIRED", "Solo un admin puede ocultar clientes a una persona.");
    }
    const body = userHiddenBrandsSchema.parse(request.body);
    const before = await listAccessControl(identityConfig, repository, actor.email);
    const target = before.users.find((user) => user.email === body.email);
    if (isMasterAdmin(identityConfig, body.email) || target?.effectiveRole === "admin") {
      throw new ApiError(409, "MASTER_ADMIN_SEES_ALL", "Un admin ve todos los clientes; no se le pueden ocultar.");
    }
    if (!target) {
      throw new ApiError(404, "USER_NOT_FOUND", "Esa persona no está en la lista. Asígnale un rol primero.");
    }
    const known = new Set((await repository.snapshotCatalog()).brands.map((brand) => brand.id));
    const unknown = body.brandIds.filter((brandId) => !known.has(brandId));
    if (unknown.length) throw new ApiError(422, "BRAND_NOT_FOUND", "Algún cliente de la lista no existe.", { brandIds: unknown });
    await repository.setUserHiddenBrands({
      email: body.email,
      brandIds: body.brandIds,
      updatedBy: actor.displayName,
      at: new Date().toISOString(),
    });
    accessDirectory.invalidate();
    request.log.info({ event: "user_hidden_brands_changed", hidden: new Set(body.brandIds).size, by: actor.userId }, "Clientes ocultos de una persona actualizados.");
    const listing = await listAccessControl(identityConfig, repository, actor.email);
    return { data: { ...listing, user: listing.users.find((item) => item.email === body.email) }, meta: apiMeta(config) };
  });

  /**
   * Clientes por persona para supervisores y admins (pedido del usuario, noviembre 2026): ocultar
   * a alguien del equipo los chats de ciertos clientes. Solo saca esos clientes de su alcance; la
   * sincronización, los casos y los reportes del resto siguen igual. Un admin puede con cualquiera
   * que no sea admin; un supervisor, solo con agentes y lectores, y solo con los clientes que él
   * ve (lo que esté fuera de su alcance queda como estaba). Nunca con uno mismo.
   */
  const teamClientVisibility = async (actor: ActorContext) => {
    const listing = await listAccessControl(identityConfig, repository, actor.email);
    const baseOf = new Map(listing.roles.map((role) => [role.id, role.id === "admin" ? "admin" : role.baseRole]));
    const people = listing.users.filter((user) => !user.isSelf
      && !user.masterAdmin
      && user.effectiveRole !== "none"
      && baseOf.get(user.effectiveRole) !== "admin"
      && (isFullAdmin(actor) || ["agent", "viewer"].includes(baseOf.get(user.effectiveRole) ?? "")));
    const catalog = (await repository.snapshotCatalog()).brands
      .filter((brand) => brand.active !== false && (actor.brandIds === "all" || actor.brandIds.includes(brand.id)));
    const scope = new Set(catalog.map((brand) => brand.id));
    return {
      people,
      scope,
      data: {
        people: people.map((user) => ({
          email: user.email,
          name: user.name,
          roleName: listing.roles.find((role) => role.id === user.effectiveRole)?.name ?? user.effectiveRole,
          ...(user.lastSignInAt ? { lastSignInAt: user.lastSignInAt } : {}),
          hiddenBrandIds: user.hiddenBrandIds.filter((brandId) => scope.has(brandId)),
          ...(user.hiddenBrandsUpdatedBy ? { hiddenBrandsUpdatedBy: user.hiddenBrandsUpdatedBy } : {}),
          ...(user.hiddenBrandsUpdatedAt ? { hiddenBrandsUpdatedAt: user.hiddenBrandsUpdatedAt } : {}),
        })),
        brands: catalog
          .map((brand) => ({ id: brand.id, name: brand.name, handle: brand.account.handle }))
          .sort((left, right) => left.name.localeCompare(right.name, "es")),
        canManageAll: isFullAdmin(actor),
      },
    };
  };

  app.get("/api/team/client-visibility", async (request) => {
    const actor = requireRole(config, request, "supervisor");
    return { data: (await teamClientVisibility(actor)).data, meta: apiMeta(config) };
  });

  app.put("/api/team/hidden-brands", async (request) => {
    const actor = requireRole(config, request, "supervisor");
    const body = userHiddenBrandsSchema.parse(request.body);
    const before = await teamClientVisibility(actor);
    const target = before.people.find((user) => user.email === body.email);
    if (!target) {
      throw new ApiError(403, "TEAM_MEMBER_REQUIRED", isFullAdmin(actor)
        ? "A esa persona no se le pueden ocultar clientes (no tiene acceso, es admin o eres tú)."
        : "Solo puedes ocultar clientes a agentes y lectores, y no a ti.");
    }
    const outside = body.brandIds.filter((brandId) => !before.scope.has(brandId));
    if (outside.length) throw new ApiError(422, "BRAND_NOT_FOUND", "Algún cliente de la lista no existe o no lo ves.", { brandIds: outside });
    // Lo que está fuera del alcance de quien edita (p. ej. ocultado por un admin) se conserva.
    const kept = target.hiddenBrandIds.filter((brandId) => !before.scope.has(brandId));
    await repository.setUserHiddenBrands({
      email: body.email,
      brandIds: [...new Set([...kept, ...body.brandIds])],
      updatedBy: actor.displayName,
      at: new Date().toISOString(),
    });
    accessDirectory.invalidate();
    request.log.info({ event: "user_hidden_brands_changed", hidden: new Set(body.brandIds).size, by: actor.userId, via: "team" }, "Clientes ocultos de una persona actualizados.");
    return { data: (await teamClientVisibility(actor)).data, meta: apiMeta(config) };
  });

  /**
   * Campana de notificaciones: guarda hasta cuándo leyó la persona sus avisos. Solo avanza y
   * nunca más allá de ahora. Sin correo de sesión (modo local sin inicio de sesión) no hay dónde
   * guardarlo por persona y responde `stored: false`: la web lo recuerda en el navegador.
   */
  app.put("/api/me/notifications", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const body = notificationsSeenSchema.parse(request.body);
    if (!actor.email) return { data: { stored: false }, meta: apiMeta(config) };
    const seenAt = new Date(Math.min(Date.parse(body.seenAt), Date.now())).toISOString();
    const stored = await repository.setUserNotificationsSeen({ email: actor.email, name: actor.displayName, seenAt });
    accessDirectory.invalidate();
    return { data: { stored: true, notificationsSeenAt: stored ?? seenAt }, meta: apiMeta(config) };
  });

  /**
   * «Mis cuentas»: guarda por persona las cuentas que eligió atender (revisión de diciembre 2026:
   * vivían solo en el navegador). Es solo una preferencia de orden y filtro: nunca da acceso a
   * nada (cada lectura sigue limitada a las marcas de la persona), y se guardan también las que hoy
   * no ve, para no perderlas si un admin se las vuelve a mostrar. Sin correo de sesión (modo local)
   * responde `stored: false` y la web lo recuerda en el navegador.
   */
  app.put("/api/me/my-accounts", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const body = myAccountsSchema.parse(request.body);
    if (!actor.email) return { data: { stored: false, myAccountIds: body.accountIds }, meta: apiMeta(config) };
    const stored = await repository.setUserMyAccounts({ email: actor.email, name: actor.displayName, accountIds: body.accountIds });
    accessDirectory.invalidate();
    return { data: { stored: true, myAccountIds: stored }, meta: apiMeta(config) };
  });

  /**
   * Activa o apaga WhatsApp para una persona (solo admin principal). Apagado, no ve Gestión
   * WhatsApp y la API rechaza sus envíos por WhatsApp; sus casos y el historial no cambian.
   */
  app.put("/api/admin/users/whatsapp", async (request) => {
    const actor = requireRole(config, request, "admin");
    if (!isFullAdmin(actor)) {
      throw new ApiError(403, "MASTER_ADMIN_REQUIRED", "Solo un admin puede activar o apagar WhatsApp a una persona.");
    }
    const body = userWhatsAppSchema.parse(request.body);
    const before = await listAccessControl(identityConfig, repository, actor.email);
    if (!before.users.some((user) => user.email === body.email)) {
      throw new ApiError(404, "USER_NOT_FOUND", "Esa persona no está en la lista. Asígnale un rol primero.");
    }
    await repository.setUserWhatsApp({
      email: body.email,
      enabled: body.enabled,
      updatedBy: actor.displayName,
      at: new Date().toISOString(),
    });
    accessDirectory.invalidate();
    request.log.info({ event: "user_whatsapp_changed", enabled: body.enabled, by: actor.userId }, "WhatsApp de una persona actualizado.");
    const listing = await listAccessControl(identityConfig, repository, actor.email);
    return { data: { ...listing, user: listing.users.find((item) => item.email === body.email) }, meta: apiMeta(config) };
  });

  /** Crea un rol propio a partir de un rol de base. */
  app.post("/api/admin/roles", async (request) => {
    const actor = requireRole(config, request, "admin");
    requireMasterAdmin(actor);
    const body = accessRoleCreateSchema.parse(request.body);
    const catalog = await accessDirectory.roles();
    const name = body.name.trim();
    if (catalog.some((role) => role.name.toLocaleLowerCase("es") === name.toLocaleLowerCase("es"))) {
      throw new ApiError(409, "ROLE_NAME_TAKEN", "Ya existe un rol con ese nombre.");
    }
    const record: AccessRoleRecord = {
      id: customRoleId(name, new Set([...catalog.map((role) => role.id), "none"])),
      name,
      baseRole: body.baseRole,
      permissions: normalizePermissions(body.permissions),
      builtIn: false,
      updatedBy: actor.displayName,
      updatedAt: new Date().toISOString(),
    };
    await repository.saveAccessRole(record);
    accessDirectory.invalidate();
    request.log.info({ event: "access_role_created", roleId: record.id, by: actor.userId }, "Rol creado.");
    return { data: { ...(await listAccessControl(identityConfig, repository, actor.email)), roleId: record.id }, meta: apiMeta(config) };
  });

  /** Cambia los permisos (y el nombre, si es propio) de un rol. Admin no se edita. */
  app.put("/api/admin/roles/:roleId", async (request) => {
    const actor = requireRole(config, request, "admin");
    requireMasterAdmin(actor);
    const { roleId } = accessRoleIdParamsSchema.parse(request.params);
    const body = accessRoleUpdateSchema.parse(request.body);
    if (roleId === "admin") throw new ApiError(409, "ROLE_LOCKED", "Admin tiene siempre todos los permisos y no se edita.");
    const catalog = await accessDirectory.roles();
    const current = catalog.find((role) => role.id === roleId);
    if (!current) throw new ApiError(404, "ROLE_NOT_FOUND", "El rol no existe.");
    const name = current.builtIn ? current.name : (body.name?.trim() || current.name);
    if (!current.builtIn && catalog.some((role) => role.id !== roleId && role.name.toLocaleLowerCase("es") === name.toLocaleLowerCase("es"))) {
      throw new ApiError(409, "ROLE_NAME_TAKEN", "Ya existe un rol con ese nombre.");
    }
    await repository.saveAccessRole({
      id: roleId,
      name,
      baseRole: current.baseRole,
      permissions: normalizePermissions(body.permissions),
      builtIn: current.builtIn,
      updatedBy: actor.displayName,
      updatedAt: new Date().toISOString(),
    });
    accessDirectory.invalidate();
    request.log.info({ event: "access_role_updated", roleId, by: actor.userId }, "Rol actualizado.");
    return { data: await listAccessControl(identityConfig, repository, actor.email), meta: apiMeta(config) };
  });

  /** Borra un rol propio sin personas asignadas, o restablece un rol de base. */
  app.delete("/api/admin/roles/:roleId", async (request) => {
    const actor = requireRole(config, request, "admin");
    requireMasterAdmin(actor);
    const { roleId } = accessRoleIdParamsSchema.parse(request.params);
    if (roleId === "admin") throw new ApiError(409, "ROLE_LOCKED", "Admin no se puede borrar ni restablecer.");
    const catalog = await accessDirectory.roles();
    const current = catalog.find((role) => role.id === roleId);
    if (!current) throw new ApiError(404, "ROLE_NOT_FOUND", "El rol no existe.");
    if (!current.builtIn) {
      const assigned = (await repository.listUserAccess()).filter((user) => user.role === roleId).length;
      if (assigned) {
        throw new ApiError(409, "ROLE_IN_USE", `Hay ${assigned} persona${assigned === 1 ? "" : "s"} con este rol. Cámbiales el rol antes de borrarlo.`);
      }
    }
    await repository.deleteAccessRole(roleId);
    accessDirectory.invalidate();
    request.log.info({ event: current.builtIn ? "access_role_reset" : "access_role_deleted", roleId, by: actor.userId }, "Rol restablecido o borrado.");
    return { data: await listAccessControl(identityConfig, repository, actor.email), meta: apiMeta(config) };
  });

  app.get("/api/me", async (request) => {
    const actor = requireRole(config, request, "viewer");
    // Campana: hasta cuándo leyó sus notificaciones (por persona, en la base).
    const accessRecord = actor.email ? await accessDirectory.find(actor.email) : undefined;
    const notificationsSeenAt = accessRecord?.notificationsSeenAt;
    return {
      data: {
        ...(notificationsSeenAt ? { notificationsSeenAt } : {}),
        // «Mis cuentas» guardadas por persona; ausente = nunca eligió (la web migra lo del navegador).
        ...(accessRecord?.myAccountIds ? { myAccountIds: accessRecord.myAccountIds } : {}),
        userId: actor.userId,
        displayName: actor.displayName,
        tenantId: actor.tenantId,
        role: actor.role,
        roleId: actor.roleId ?? actor.role,
        roleName: actor.roleName,
        permissions: actor.role === "admin" ? undefined : actor.permissions,
        brandIds: actor.brandIds,
        source: actor.source,
        ...(actor.email ? { email: actor.email } : {}),
        // Admin principal (SAC_FLOW_AUTH_ADMIN_EMAILS): el único que oculta o muestra clientes.
        masterAdmin: actor.role === "admin",
        // Ajuste individual de WhatsApp (activado por defecto).
        whatsappEnabled: actor.whatsappEnabled !== false,
        // Hay foto de la cuenta de Google: la web la pide a /api/me/picture (nunca el enlace).
        ...(actor.pictureUrl ? { hasPicture: true } : {}),
      },
      meta: apiMeta(config),
    };
  });

  // Foto de la cuenta de Google de cada persona, en memoria (ver server/google-picture.ts).
  const googlePictures = createGooglePictureCache();
  app.get("/api/me/picture", async (request, reply) => {
    const actor = requireRole(config, request, "viewer");
    const picture = actor.pictureUrl ? await googlePictures.get(actor.userId, actor.pictureUrl) : null;
    if (!picture) throw new ApiError(404, "PROFILE_PICTURE_NOT_FOUND", "La foto de la cuenta de Google no está disponible.");
    return reply
      .header("Content-Type", picture.contentType)
      .header("Cache-Control", "private, max-age=3600")
      .header("X-Content-Type-Options", "nosniff")
      .send(picture.data);
  });

  app.get("/api/status-reasons", async (request) => {
    requireRole(config, request, "viewer");
    return { data: INTERACTION_STATUS_REASON_CATALOG, meta: apiMeta(config) };
  });

  app.get("/api/brands", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const brands = await repository.listBrands((accountId, _storedConfigured, stored) =>
      metricoolAccountState(config, accountId, stored),
    );
    const scoped = actor.brandIds === "all"
      ? brands
      : brands.filter((brand) => actor.brandIds.includes(brand.id));
    // Un cliente oculto no existe para el equipo: solo el admin principal lo ve, para poder
    // volver a mostrarlo.
    const visibleBrands = canHideBrands(actor)
      ? scoped
      : scoped.filter((brand) => brand.active && brand.account.active);
    return { data: visibleBrands, meta: { ...apiMeta(config), count: visibleBrands.length } };
  });

  app.post("/api/brands", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    assertPortfolioAdmin(actor);
    const body = brandCreateSchema.parse(request.body);
    const created = await repository.mutateCatalog((store) => {
      const usedBrandIds = new Set(store.brands.map((brand) => brand.id));
      const usedAccountIds = new Set(store.brands.map((brand) => brand.account.id));
      const usedHandles = new Set(store.brands.map((brand) => brand.account.handle.toLowerCase()));
      const brandId = body.id || uniqueSlug(slugify(body.name), usedBrandIds);
      const accountId = body.accountId || uniqueSlug(`${brandId}-account`, usedAccountIds);
      if (usedBrandIds.has(brandId)) {
        throw new ApiError(409, "BRAND_ALREADY_EXISTS", "Ya existe una marca con ese id.", { brandId });
      }
      if (usedAccountIds.has(accountId)) {
        throw new ApiError(409, "ACCOUNT_ALREADY_EXISTS", "Ya existe una cuenta con ese id.", { accountId });
      }
      if (usedHandles.has(body.accountHandle.toLowerCase())) {
        throw new ApiError(
          409,
          "ACCOUNT_HANDLE_ALREADY_EXISTS",
          "Ya existe una cuenta con ese handle.",
          { accountHandle: body.accountHandle },
        );
      }
      const now = new Date().toISOString();
      const brand: Brand = {
        id: brandId,
        name: body.name,
        color: body.color,
        active: body.active,
        resources: [],
        account: {
          id: accountId,
          brandId,
          name: body.accountName || body.name,
          handle: body.accountHandle,
          channels: [...new Set(body.channels)],
          active: body.accountActive ?? body.active,
        },
      };
      store.brands.push(brand);
      store.workflow.updatedAt = now;
      return brand;
    });
    return {
      data: publicBrand(config, created),
      meta: { ...apiMeta(config), created: true, externalWrites: false },
    };
  });

  /**
   * Catálogo de marcas reales visibles para el token de Metricool, con el estado de
   * vinculación local de cada una. Solo lectura: no crea ni modifica nada.
   */
  app.get("/api/metricool/brands", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    assertPortfolioAdmin(actor);
    if (!metricoolClient?.listBrands) {
      throw new ApiError(503, "METRICOOL_NOT_CONFIGURED", "Metricool no está configurado para modo live.");
    }
    const userId = config.metricool.userId
      || config.metricool.fallbackAccount?.userId
      || Object.values(config.metricool.accounts)[0]?.userId;
    if (!userId) {
      throw new ApiError(
        503,
        "METRICOOL_USER_ID_MISSING",
        "Configure METRICOOL_USER_ID para descubrir las marcas del portafolio.",
      );
    }

    let payload: unknown;
    try {
      payload = await metricoolClient.listBrands(userId);
    } catch (error) {
      if (error instanceof MetricoolRequestError) {
        throw new ApiError(502, "METRICOOL_ERROR", "Metricool no respondió al listar las marcas.", {
          status: error.status,
        });
      }
      throw error;
    }

    const discovered = normalizeDiscoveredBrands(payload);
    const store = await repository.snapshotCatalog();
    // Un blogId ya vinculado no debe volver a importarse: duplicaría el inbox de esa marca.
    const linked = new Map<string, { brandId: string; brandName: string; active: boolean }>();
    for (const brand of store.brands) {
      const reference = resolveMetricoolAccount(config, brand.account.id, brand.account.metricool);
      if (reference) linked.set(reference.blogId, { brandId: brand.id, brandName: brand.name, active: brand.active && brand.account.active });
    }

    const data = discovered.map((brand) => ({
      ...brand,
      linkedTo: linked.get(brand.blogId),
    }));
    return {
      data,
      meta: {
        ...apiMeta(config),
        count: data.length,
        linked: data.filter((brand) => brand.linkedTo).length,
        available: data.filter((brand) => !brand.linkedTo).length,
        externalWrites: false,
        autoLink: config.metricool.autoLink,
        excludedBlogIds: config.metricool.excludedBlogIds.length,
      },
    };
  });

  /**
   * Da de alta marcas locales a partir del catálogo de Metricool y guarda su referencia.
   * Es idempotente por `blogId`: repetir la importación no duplica marcas.
   */
  app.post("/api/metricool/brands/import", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    assertPortfolioAdmin(actor);
    if (!metricoolClient?.listBrands) {
      throw new ApiError(503, "METRICOOL_NOT_CONFIGURED", "Metricool no está configurado para modo live.");
    }
    const body = metricoolBrandImportSchema.parse(request.body);
    const userId = config.metricool.userId
      || config.metricool.fallbackAccount?.userId
      || Object.values(config.metricool.accounts)[0]?.userId;
    if (!userId) {
      throw new ApiError(
        503,
        "METRICOOL_USER_ID_MISSING",
        "Configure METRICOOL_USER_ID para importar marcas.",
      );
    }

    const discovered = normalizeDiscoveredBrands(await metricoolClient.listBrands(userId));
    const byBlogId = new Map(discovered.map((brand) => [brand.blogId, brand]));
    const requested = body.blogIds.map((blogId) => {
      const brand = byBlogId.get(blogId);
      if (!brand) {
        throw new ApiError(404, "METRICOOL_BRAND_NOT_FOUND", `El token no ve la marca ${blogId}.`, { blogId });
      }
      return brand;
    });

    const { created, skipped } = await linkMetricoolBrands(config, repository, requested, {
      instagramProvider: body.instagramProvider,
      color: body.color,
      active: body.active,
    });
    // «Agregar a En SAC» al importar: las marcas nuevas quedan En SAC con todas sus redes.
    if (body.addToSac && created.length) {
      const createdIds = new Set(created.map((item) => item.brandId));
      await repository.mutateCatalog((store) => {
        for (const brand of store.brands) {
          if (createdIds.has(brand.id)) brand.account.sacChannels = [...new Set(brand.account.channels)];
        }
        sacScopeCache = undefined;
        return undefined;
      });
    }

    return {
      data: { created, skipped },
      meta: {
        ...apiMeta(config),
        created: created.length,
        skipped: skipped.length,
        credentialsStored: created.length > 0,
        externalWrites: false,
      },
    };
  });

  app.patch("/api/brands/:brandId", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const body = brandUpdateSchema.parse(request.body);
    const updated = await repository.mutateCatalog((store) => {
      const brand = store.brands.find((item) => item.id === brandId);
      if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
      if (body.accountHandle) {
        const duplicatedHandle = store.brands.find((item) =>
          item.id !== brandId && item.account.handle.toLowerCase() === body.accountHandle!.toLowerCase()
        );
        if (duplicatedHandle) {
          throw new ApiError(
            409,
            "ACCOUNT_HANDLE_ALREADY_EXISTS",
            "Ya existe una cuenta con ese handle.",
            { accountHandle: body.accountHandle },
          );
        }
      }
      const visibilityChanges = (body.active !== undefined && body.active !== brand.active)
        || (body.accountActive !== undefined && body.accountActive !== brand.account.active);
      if (visibilityChanges) requireBrandVisibilityAdmin(actor);
      if (body.name !== undefined) brand.name = body.name;
      if (body.color !== undefined) brand.color = body.color;
      if (body.active !== undefined) brand.active = body.active;
      if (body.accountName !== undefined) brand.account.name = body.accountName;
      if (body.accountHandle !== undefined) brand.account.handle = body.accountHandle;
      if (body.channels !== undefined) {
        brand.account.channels = [...new Set(body.channels)];
      }
      if (body.accountActive !== undefined) brand.account.active = body.accountActive;
      store.workflow.updatedAt = new Date().toISOString();
      return brand;
    });
    return {
      data: publicBrand(config, updated),
      meta: { ...apiMeta(config), updated: true, externalWrites: false },
    };
  });

  /**
   * Oculta o vuelve a mostrar un cliente. Oculto deja de sincronizar con Metricool y sale de
   * la operación, de Reportes y de METRIQ; su historial se conserva y vuelve entero al
   * mostrarlo (la sincronización siguiente lo pone al día). La referencia a Metricool se
   * conserva para que la vinculación automática no lo vuelva a crear.
   */
  const setBrandHidden = (brandId: string, hidden: boolean) => repository.mutateCatalog((store) => {
    const brand = store.brands.find((item) => item.id === brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    brand.active = !hidden;
    brand.account.active = !hidden;
    if (hidden) {
      store.workflow.autoReplyAccountIds = store.workflow.autoReplyAccountIds.filter((id) => id !== brand.account.id);
      if (store.workflow.autoReplyEnabled && store.workflow.autoReplyAccountIds.length === 0) {
        store.workflow.autoReplyEnabled = false;
      }
    }
    store.workflow.updatedAt = new Date().toISOString();
    return brand;
  });

  app.put("/api/brands/:brandId/visibility", async (request) => {
    const actor = requireRole(config, request, "admin");
    requireBrandVisibilityAdmin(actor);
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const body = brandVisibilitySchema.parse(request.body);
    const updated = await setBrandHidden(brandId, body.hidden);
    return {
      data: publicBrand(config, updated),
      meta: { ...apiMeta(config), hidden: body.hidden, externalWrites: false },
    };
  });

  /**
   * Marca qué redes de la cuenta se usan hoy en SAC (filtro «En SAC» de Clientes). Es solo una
   * etiqueta: no oculta, no deja de sincronizar y no cambia la bandeja ni Reportes. Como la
   * visibilidad, la edita solo un admin principal.
   */
  app.put("/api/brands/:brandId/sac-usage", async (request) => {
    // Admins y supervisores (pedido del usuario, diciembre 2026): los agentes solo ven las cuentas
    // En SAC, así que quien coordina al equipo decide cuáles entran.
    const actor = requireRole(config, request, "supervisor");
    if (actor.role !== "supervisor" && !canHideBrands(actor)) {
      throw new ApiError(403, "SAC_USAGE_FORBIDDEN", "Solo un admin o un supervisor puede marcar qué cuentas se usan en SAC.");
    }
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const body = brandSacUsageSchema.parse(request.body);
    const updated = await repository.mutateCatalog((store) => {
      const brand = store.brands.find((item) => item.id === brandId);
      if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
      // Se puede marcar una red aún no conectada en Metricool: queda pendiente y vale sola al conectarse.
      brand.account.sacChannels = CHANNELS.filter((channel) => (body.channels as Channel[]).includes(channel));
      rememberSacScope(store.brands);
      return brand;
    });
    return {
      data: publicBrand(config, updated),
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  /** Equivale a ocultar el cliente (se conserva por compatibilidad). */
  app.delete("/api/brands/:brandId", async (request) => {
    const actor = requireRole(config, request, "admin");
    requireBrandVisibilityAdmin(actor);
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const updated = await setBrandHidden(brandId, true);
    return {
      data: publicBrand(config, updated),
      meta: { ...apiMeta(config), deactivated: true, hidden: true, autoReplyRemoved: true, externalWrites: false },
    };
  });

  /**
   * Carga manual del Excel BD SAC de una marca (TikTok y LinkedIn, que Metricool no trae).
   * `dryRun=true` (por defecto) solo revisa y cuenta; `dryRun=false` guarda los registros
   * nuevos. No escribe en Metricool ni crea trabajo en la bandeja: cuentan en Reportes y METRIQ.
   */
  app.post("/api/brands/:brandId/manual-records", { bodyLimit: MAX_MANUAL_RECORDS_BYTES }, async (request) => {
    const actor = requirePermission(config, request, "records.import");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const query = manualRecordsQuerySchema.parse(request.query);
    if (!Buffer.isBuffer(request.body)) {
      throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", `Sube el archivo como Excel .xlsx (${XLSX_CONTENT_TYPE}).`);
    }
    const catalog = await repository.snapshotCatalog();
    const brand = catalog.brands.find((item) => item.id === brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    if (!brand.active || !brand.account.active) {
      throw new ApiError(409, "BRAND_INACTIVE", "La marca está oculta: vuelve a mostrarla antes de cargarle registros.");
    }
    const leido = await readManualRecordsWorkbook(request.body).catch((error) => {
      throw new ApiError(422, "MANUAL_RECORDS_FORMAT_INVALID", error instanceof Error ? error.message : "No se pudo leer el archivo.");
    });
    const result = buildManualRecords({
      brand,
      hoja: leido.hoja,
      filas: leido.filas,
      existentes: await repository.listInteractions({ brandId }),
      redPorDefecto: query.red,
      archivo: (query.archivo || "Excel BD SAC").replace(/[\u0000-\u001f"]/g, ""),
      actor: { userId: actor.userId, displayName: actor.displayName },
    });
    const { nuevas, ...resumen } = result;
    let creadas = 0;
    let yaCargadas = resumen.yaCargadas;
    if (!query.dryRun && nuevas.length) {
      const inserted = await repository.insertInteractions(nuevas);
      creadas = inserted.created.length;
      // Otra carga simultánea pudo guardar las mismas filas: también cuentan como ya cargadas.
      yaCargadas += inserted.duplicates;
    }
    return {
      data: { ...resumen, yaCargadas, nuevas: nuevas.length, creadas, dryRun: query.dryRun },
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  /** Plantilla vacía del Excel BD SAC para la carga manual. */
  app.get("/api/manual-records/template", async (request, reply) => {
    requirePermission(config, request, "records.import");
    const bytes = await buildManualRecordsTemplate();
    return reply
      .header("Content-Disposition", 'attachment; filename="plantilla-bd-sac-tiktok-linkedin.xlsx"')
      .type(XLSX_CONTENT_TYPE)
      .send(bytes);
  });

  app.get("/api/brands/:brandId/workbook", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const store = await repository.snapshotCatalog();
    const brand = store.brands.find((item) => item.id === brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    return { data: brand.workbook ?? null, meta: { ...apiMeta(config), externalWrites: false } };
  });

  app.put("/api/brands/:brandId/workbook", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const body = brandWorkbookUpdateSchema.parse(request.body);
    const inspected = await inspectBrandWorkbook(body.spreadsheetUrl, actor).catch((error) => {
      throw new ApiError(
        422,
        "WORKBOOK_FORMAT_INVALID",
        error instanceof Error ? error.message : "No se pudo validar el libro.",
      );
    });
    const updated = await repository.mutateCatalog((store) => {
      const brand = store.brands.find((item) => item.id === brandId);
      if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
      brand.workbook = inspected;
      brand.resources = brand.resources ?? [];
      const existingResource = brand.resources.find((resource) => resource.kind === "records");
      if (existingResource) {
        existingResource.name = "Excel de registros SAC";
        existingResource.url = inspected.spreadsheetUrl;
      } else {
        brand.resources.push({
          id: randomUUID(),
          name: "Excel de registros SAC",
          url: inspected.spreadsheetUrl,
          kind: "records",
          addedAt: new Date().toISOString(),
          addedBy: actor.userId,
        });
      }
      const excelNode = store.workflow.nodes.find((node) => node.type === "excel");
      if (excelNode) {
        excelNode.config = {
          ...excelNode.config,
          source: "brand_workbook",
          formatPolicy: "strict",
          preserveTemplate: true,
        };
      }
      store.workflow.updatedAt = new Date().toISOString();
      return brand.workbook;
    });
    return {
      data: updated,
      meta: {
        ...apiMeta(config),
        validated: true,
        externalWrites: false,
        sourceRowsChanged: false,
      },
    };
  });

  app.get("/api/brands/:brandId/workbook/export", async (request, reply) => {
    const actor = requireRole(config, request, "viewer");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const store = await repository.snapshot();
    const brand = store.brands.find((item) => item.id === brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    if (!brand.workbook) throw new ApiError(409, "WORKBOOK_NOT_CONFIGURED", "La marca no tiene un Excel conectado.");
    const interactions = store.interactions.filter((interaction) => interaction.brandId === brandId);
    const exported = await buildBrandWorkbookExport(brand.workbook, interactions).catch((error) => {
      throw new ApiError(
        422,
        "WORKBOOK_EXPORT_FAILED",
        error instanceof Error ? error.message : "No se pudo generar la copia.",
      );
    });
    const safeName = brand.id.replace(/[^a-z0-9-]/g, "-");
    return reply
      .header("Content-Disposition", `attachment; filename="${safeName}-registros.xlsx"`)
      .header("X-Workbook-Rows-Appended", String(exported.appended))
      .header("X-Workbook-Total-Rows", String(exported.totalRows))
      .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .send(exported.bytes);
  });

  app.get("/api/brands/:brandId/qa-workbook", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const store = await repository.snapshotCatalog();
    const brand = store.brands.find((item) => item.id === brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    return { data: brand.qaWorkbook ?? null, meta: { ...apiMeta(config), externalWrites: false } };
  });

  app.put("/api/brands/:brandId/qa-workbook", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const body = brandQaWorkbookUpdateSchema.parse(request.body);
    const inspected = await inspectBrandQaWorkbook(body.spreadsheetUrl, actor).catch((error) => {
      throw new ApiError(
        422,
        "QA_WORKBOOK_FORMAT_INVALID",
        error instanceof Error ? error.message : "No se pudo validar el Excel QA.",
      );
    });
    const updated = await repository.mutateCatalog((store) => {
      const brand = store.brands.find((item) => item.id === brandId);
      if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
      brand.qaWorkbook = inspected.config;
      brand.sacPolicy = {
        enabled: brand.sacPolicy?.enabled ?? false,
        locale: brand.sacPolicy?.locale ?? "es-CL",
        tone: brand.sacPolicy?.tone ?? "claro, cercano y profesional",
        timeZone: brand.sacPolicy?.timeZone ?? "America/Santiago",
        ...(brand.sacPolicy?.businessHours ? { businessHours: brand.sacPolicy.businessHours } : {}),
        approvedAnswers: inspected.approvedAnswers,
      };
      brand.resources = brand.resources ?? [];
      const existingResource = brand.resources.find((resource) => resource.kind === "qa");
      if (existingResource) {
        existingResource.name = "Excel QA aprobado";
        existingResource.url = inspected.config.spreadsheetUrl;
      } else {
        brand.resources.push({
          id: randomUUID(),
          name: "Excel QA aprobado",
          url: inspected.config.spreadsheetUrl,
          kind: "qa",
          addedAt: new Date().toISOString(),
          addedBy: actor.userId,
        });
      }
      store.workflow.updatedAt = new Date().toISOString();
      return brand.qaWorkbook;
    });
    return {
      data: updated,
      meta: {
        ...apiMeta(config),
        approvedAnswers: inspected.approvedAnswers.length,
        sourceRowsChanged: false,
        externalWrites: false,
      },
    };
  });

  app.get("/api/brands/:brandId/qa-workbook/template", async (request, reply) => {
    const actor = requireRole(config, request, "viewer");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const store = await repository.snapshotCatalog();
    const brand = store.brands.find((item) => item.id === brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    const bytes = await buildBrandQaTemplate(brand.name);
    return reply
      .header("Content-Disposition", `attachment; filename="${brand.id}-qa-aprobado.xlsx"`)
      .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .send(bytes);
  });

  app.get("/api/brands/:brandId/resources", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const store = await repository.snapshotCatalog();
    const brand = store.brands.find((item) => item.id === brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    return { data: brand.resources ?? [], meta: { ...apiMeta(config), count: brand.resources?.length ?? 0 } };
  });

  app.post("/api/brands/:brandId/resources", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const body = brandResourceCreateSchema.parse(request.body);
    const created = await repository.mutateCatalog((store) => {
      const brand = store.brands.find((item) => item.id === brandId);
      if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
      brand.resources = brand.resources ?? [];
      if (brand.resources.length >= 100) throw new ApiError(409, "RESOURCE_LIMIT_REACHED", "La marca alcanzó el máximo de 100 archivos enlazados.");
      if (brand.resources.some((resource) => resource.url === body.url)) {
        throw new ApiError(409, "RESOURCE_ALREADY_EXISTS", "Este archivo ya está registrado para la marca.");
      }
      const resource = {
        id: randomUUID(),
        ...body,
        addedAt: new Date().toISOString(),
        addedBy: actor.userId,
      };
      brand.resources.push(resource);
      return resource;
    });
    return { data: created, meta: { ...apiMeta(config), created: true, externalWrites: false } };
  });

  app.delete("/api/brands/:brandId/resources/:resourceId", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    const { brandId, resourceId } = brandResourceParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const removed = await repository.mutateCatalog((store) => {
      const brand = store.brands.find((item) => item.id === brandId);
      if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
      const resource = (brand.resources ?? []).find((item) => item.id === resourceId);
      if (!resource) throw new ApiError(404, "RESOURCE_NOT_FOUND", "El archivo no existe.");
      if (resource.kind === "records" || resource.kind === "qa") {
        throw new ApiError(409, "MANAGED_RESOURCE", "Desconecta el Excel correspondiente antes de retirar este archivo administrado.");
      }
      brand.resources = (brand.resources ?? []).filter((item) => item.id !== resourceId);
      return resource;
    });
    return { data: removed, meta: { ...apiMeta(config), deleted: true, externalWrites: false } };
  });

  app.get("/api/accounts/:accountId/metricool", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { accountId } = accountParamsSchema.parse(request.params);
    const brand = await repository.findBrandByAccountId(accountId);
    if (!brand) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "La cuenta no existe.");
    assertBrandAccess(actor, brand.id);
    return {
      data: publicAccountMetricoolDetail(config, brand),
      meta: apiMeta(config),
    };
  });

  app.put("/api/accounts/:accountId/metricool", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    const { accountId } = accountParamsSchema.parse(request.params);
    const existing = await repository.findBrandByAccountId(accountId);
    if (!existing) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "La cuenta no existe.");
    assertBrandAccess(actor, existing.id);
    // El token de Metricool es compartido: vincular una marca es leer sus mensajes. Solo quien
    // ve todas las marcas puede hacerlo, y una marca de Metricool no se vincula a dos cuentas.
    assertPortfolioAdmin(actor);
    const body = accountMetricoolUpdateSchema.parse(request.body);
    const catalog = await repository.snapshotCatalog();
    const linkedElsewhere = catalog.brands.find((brand) => brand.account.id !== accountId
      && resolveMetricoolAccount(config, brand.account.id, brand.account.metricool)?.blogId === body.blogId);
    if (linkedElsewhere) {
      throw new ApiError(409, "METRICOOL_BRAND_ALREADY_LINKED", `Esa marca de Metricool ya está vinculada a ${linkedElsewhere.name}. Desvincúlala allí primero.`);
    }
    const updated = await repository.updateAccountMetricool(accountId, {
      userId: body.userId,
      blogId: body.blogId,
      instagramProvider: body.instagramProvider,
    });
    if (!updated) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "La cuenta no existe.");
    const detail = publicAccountMetricoolDetail(config, updated);
    return {
      data: detail,
      meta: {
        ...apiMeta(config),
        credentialsStored: true,
        externalWrites: false,
        warning: detail.metricool.configurationLocked
          ? "La referencia guardada quedó persistida, pero esta cuenta sigue resuelta por configuración de entorno/fallback."
          : undefined,
      },
    };
  });

  app.delete("/api/accounts/:accountId/metricool", async (request) => {
    const actor = requirePermission(config, request, "brands.manage");
    const { accountId } = accountParamsSchema.parse(request.params);
    const existing = await repository.findBrandByAccountId(accountId);
    if (!existing) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "La cuenta no existe.");
    assertBrandAccess(actor, existing.id);
    const updated = await repository.clearAccountMetricool(accountId);
    if (!updated) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "La cuenta no existe.");
    const detail = publicAccountMetricoolDetail(config, updated);
    return {
      data: detail,
      meta: {
        ...apiMeta(config),
        credentialsStored: false,
        autoReplyRemoved: true,
        externalWrites: false,
        warning: detail.metricool.configurationLocked
          ? "Se eliminó la referencia guardada, pero la cuenta aún puede resolverse por configuración de entorno/fallback."
          : undefined,
      },
    };
  });

  /** Revisión de la bandeja: barata de consultar; cambia cuando hay algo nuevo que recargar. */
  app.get("/api/inbox/revision", async (request) => {
    requireRole(config, request, "viewer");
    return { data: { revision: inboxRevision() }, meta: apiMeta(config) };
  });

  /**
   * Bandeja en vivo: los contactos que cambiaron desde `since` (una revisión anterior). Si la
   * revisión es de otro arranque, muy antigua o el cambio no dice qué casos tocó, responde
   * `full: true` y el navegador descarga la bandeja completa.
   */
  let deltaSource: { revision: string; interactions: Promise<Interaction[]> } | undefined;
  app.get("/api/inbox/changes", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { since } = inboxChangesQuerySchema.parse(request.query);
    const changes = inboxChanges.changesSince(since);
    if (changes.full || !changes.interactionIds.length) {
      return {
        data: { revision: changes.revision, full: changes.full, contacts: [] },
        meta: apiMeta(config),
      };
    }
    // Una sola lectura por revisión, compartida por todos los navegadores que piden el cambio.
    if (!deltaSource || deltaSource.revision !== changes.revision) {
      const interactions = repository.listInteractions({ excludeSources: OPERATIONAL_EXCLUDED_SOURCES });
      deltaSource = { revision: changes.revision, interactions };
      interactions.catch(() => { if (deltaSource?.interactions === interactions) deltaSource = undefined; });
    }
    const all = await deltaSource.interactions;
    const visible = actor.brandIds === "all" ? all : all.filter((item) => actor.brandIds.includes(item.brandId));
    const byId = new Map(visible.map((item) => [item.id, item]));
    const keys = new Set<string>();
    for (const id of changes.interactionIds) {
      const item = byId.get(id);
      if (item) keys.add(contactKeyFor(item));
    }
    // El ruido se mide sobre toda la bandeja visible: la repetición y la coordinación cruzan personas.
    const contacts = withoutDisabledWhatsApp(actor, keys.size
      ? groupInboxContacts(visible.filter((item) => keys.has(contactKeyFor(item))), detectNoise(visible))
      : []);
    return {
      data: { revision: changes.revision, full: false, contacts },
      meta: apiMeta(config),
    };
  });

  /**
   * Avisos en vivo (Server-Sent Events): manda la revisión actual al conectar y cada vez que
   * cambia; el navegador pide el detalle a /api/inbox/changes con su sesión. Un latido
   * cada 25 s mantiene la conexión abierta a través de proxies.
   */
  const liveClients = new Set<import("node:http").ServerResponse>();
  inboxChanges.onBump((revision) => {
    const chunk = `event: revision\ndata: ${JSON.stringify({ revision })}\n\n`;
    for (const client of liveClients) client.write(chunk);
  });
  app.get("/api/inbox/stream", async (request, reply) => {
    requireRole(config, request, "viewer");
    if (liveClients.size >= MAX_LIVE_CLIENTS) {
      throw new ApiError(503, "LIVE_CAPACITY_REACHED", "Demasiadas conexiones en vivo; la bandeja seguirá actualizándose cada pocos segundos.");
    }
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": request.id,
    });
    raw.write(`retry: 5000\nevent: revision\ndata: ${JSON.stringify({ revision: inboxRevision() })}\n\n`);
    liveClients.add(raw);
    // Latido como evento (no comentario): el navegador lo ve y sabe que la conexión sigue viva.
    const heartbeat = setInterval(() => raw.write("event: ping\ndata: {}\n\n"), 25_000);
    heartbeat.unref?.();
    const close = () => {
      clearInterval(heartbeat);
      liveClients.delete(raw);
    };
    request.raw.on("close", close);
    raw.on("close", close);
  });
  app.addHook("onClose", async () => {
    for (const client of liveClients) client.end();
    liveClients.clear();
    inboxChanges.close();
  });

  /**
   * Alerta de críticos de la barra superior: los casos críticos abiertos de todas las cuentas que la
   * persona puede ver; la web muestra los de «En SAC» o todos según su alcance. Cualquier rol; WhatsApp
   * solo para quien lo tiene activado. Ver openCriticalCases en server/smart-display.ts.
   */
  app.get("/api/inbox/critical", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const snapshot = await repository.snapshotCatalog();
    const contacts = await cachedInboxContacts(operationalInteractionFilters(actor, snapshot.brands, {}));
    const cases = openCriticalCases({
      brands: filterBrandsForActor(actor, snapshot.brands),
      contacts: withoutDisabledWhatsApp(actor, contacts),
    });
    const olderThan = Date.now() - CRITICAL_ARCHIVE_AFTER_MS;
    return {
      data: cases,
      meta: { ...apiMeta(config), total: cases.length, olderThan7Days: cases.filter((item) => Date.parse(item.createdAt) < olderThan).length },
    };
  });

  /**
   * Archiva los críticos abiertos de más de 7 días (pedido del usuario, diciembre 2026: «un lugar
   * para poder archivar los que muestren más de 7 días en la notificación parpadeante»). Mismo
   * permiso que archivar vencidos; primero `dryRun`. Resuelve cada mensaje crítico abierto de más
   * de 7 días del alcance (motivo `critical_archived`, auditado, se puede reabrir), sin tocar
   * Metricool ni WhatsApp. Lo más nuevo de la misma persona sigue abierto.
   */
  app.post("/api/inbox/critical/archive", async (request) => {
    const actor = requirePermission(config, request, "inbox.archive_expired");
    const body = z.object({
      dryRun: z.boolean().default(false),
      /** Solo estas cuentas (la alerta en «En SAC»); sin esto, todo el alcance de la persona. */
      accountIds: z.array(z.string().trim().min(1).max(120)).min(1).max(500).optional(),
    }).strict().parse(request.body ?? {});
    const onlyAccounts = body.accountIds ? new Set(body.accountIds) : undefined;
    const snapshot = await repository.snapshotCatalog();
    const visible = new Set(filterBrandsForActor(actor, snapshot.brands)
      .filter((brand) => brand.active && brand.account.active).map((brand) => brand.id));
    const olderThan = Date.now() - CRITICAL_ARCHIVE_AFTER_MS;
    const candidates = (await repository.listInteractions(operationalInteractionFilters(actor, snapshot.brands, {})))
      .filter((item) => visible.has(item.brandId)
        && (!onlyAccounts || onlyAccounts.has(item.accountId))
        && (actor.whatsappEnabled !== false || item.channel !== "whatsapp")
        && Date.parse(item.createdAt) < olderThan
        && criticalReasonOf(item));
    if (body.dryRun || !candidates.length) {
      return { data: { dryRun: body.dryRun, archived: 0, eligible: candidates.length }, meta: apiMeta(config) };
    }
    const reason = statusReasonFor("resolved", "critical_archived")!;
    const ids = new Set(candidates.map((item) => item.id));
    const at = new Date().toISOString();
    const archived = await repository.mutateInteractions([...ids], (store) => {
      let count = 0;
      for (const item of store.interactions) {
        if (!ids.has(item.id) || !["new", "pending", "drafted", "escalated"].includes(item.status)) continue;
        item.status = "resolved";
        item.statusReason = {
          code: reason.code,
          label: reason.label,
          changedAt: at,
          changedBy: { userId: actor.userId, displayName: actor.displayName },
        };
        item.audit.push({
          id: randomUUID(),
          at,
          action: "status_changed",
          actor: "agent",
          detail: `${reason.label} (desde la alerta de críticos)`,
          metadata: { status: "resolved", reasonCode: reason.code, actorId: actor.userId, bulk: true },
        });
        item.version = (Number.isInteger(item.version) && item.version > 0 ? item.version : 1) + 1;
        item.updatedAt = at;
        count += 1;
      }
      return count;
    });
    request.log.info({ event: "old_critical_cases_archived", count: archived, by: actor.userId }, "Críticos de más de 7 días archivados.");
    return { data: { dryRun: false, archived, eligible: candidates.length }, meta: apiMeta(config) };
  });

  app.get("/api/inbox/contacts", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const query = inboxContactListQuerySchema.parse(request.query);
    const { page, pageSize, ...filters } = query;
    assertDateRange(filters.from, filters.to);
    const snapshot = await repository.snapshotCatalog();
    const scopedFilters = operationalInteractionFilters(actor, snapshot.brands, filters);
    const contacts = withoutDisabledWhatsApp(actor, await cachedInboxContacts(scopedFilters));
    const total = contacts.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;
    return {
      data: contacts.slice(offset, offset + pageSize),
      pagination: { page, pageSize, total, totalPages },
      meta: apiMeta(config),
    };
  });

  app.get("/api/inbox/posts", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const query = inboxPostListQuerySchema.parse(request.query);
    const { page, pageSize, pendingOnly, ...filters } = query;
    const snapshot = await repository.snapshotCatalog();
    const scopedFilters = operationalInteractionFilters(actor, snapshot.brands, {
      ...filters,
      type: "comment",
    });
    const grouped = groupInboxPosts(await repository.listInteractions(scopedFilters));
    const posts = pendingOnly ? grouped.filter((post) => post.pendingCount > 0) : grouped;
    const total = posts.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;
    return {
      data: posts.slice(offset, offset + pageSize),
      pagination: { page, pageSize, total, totalPages },
      meta: {
        ...apiMeta(config),
        ordering: "newest_first",
        primarySort: "published_at",
        fallbackSort: "latest_comment_at",
        pendingOnly,
        externalWrites: false,
      },
    };
  });

  app.get("/api/inbox/posts/:postKey/comments", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { postKey } = inboxPostParamsSchema.parse(request.params);
    const { page, pageSize, pendingOnly } = inboxPostCommentsQuerySchema.parse(request.query);
    const snapshot = await repository.snapshotCatalog();
    const scopedFilters = operationalInteractionFilters(actor, snapshot.brands, { type: "comment" });
    const allComments = await repository.listInteractions(scopedFilters);
    const post = groupInboxPosts(allComments).find((item) => item.postKey === postKey);
    if (!post) throw new ApiError(404, "INBOX_POST_NOT_FOUND", "La publicación no existe o no está disponible para este usuario.");
    const noise = detectNoise(allComments);
    // En la fila de trabajo el spam señalado va al final: primero lo que hay que responder.
    const exactComments = pendingOnly
      ? [...pendingCommentsForInboxPost(allComments, postKey)].sort((left, right) => Number(noise.has(left.id)) - Number(noise.has(right.id)))
      : interactionsForInboxPost(allComments, postKey);
    const total = exactComments.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;
    return {
      // `contactKey` separa los comentarios por persona, con la misma identidad que la bandeja.
      data: exactComments.slice(offset, offset + pageSize).map((item) => ({
        ...publicInboxInteraction(item, noise.get(item.id)),
        contactKey: contactKeyFor(item),
      })),
      pagination: { page, pageSize, total, totalPages },
      meta: {
        ...apiMeta(config),
        post,
        pendingOnly,
        ordering: "oldest_first",
        externalWrites: false,
      },
    };
  });

  app.get("/api/interactions", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const query = interactionListQuerySchema.parse(request.query);
    const { page, pageSize, ...filters } = query;
    assertDateRange(filters.from, filters.to);
    const snapshot = await repository.snapshotCatalog();
    const scopedFilters = operationalInteractionFilters(actor, snapshot.brands, filters);
    const interactions = await repository.listInteractions(scopedFilters);
    const total = interactions.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;
    return {
      data: interactions.slice(offset, offset + pageSize).map((interaction) => ({
        ...publicInboxInteraction(interaction),
        audit: interaction.audit,
        internalNotes: interaction.internalNotes,
        postContext: publicPostContext(interaction),
      })),
      pagination: { page, pageSize, total, totalPages },
      meta: apiMeta(config),
    };
  });

  app.get("/api/interactions/:id", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { id } = interactionParamsSchema.parse(request.params);
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    const store = await repository.snapshotCatalog();
    const brand = store.brands.find((item) => item.id === interaction.brandId);
    const publicInteraction = publicInboxInteraction(interaction);
    return {
      data: {
        ...publicInteraction,
        audit: interaction.audit,
        internalNotes: interaction.internalNotes,
        brandName: brand?.name ?? interaction.brandId,
        accountHandle: brand?.account.handle ?? interaction.accountId,
        postContext: publicPostContext(interaction),
        reportTriage: reportTriageOf(interaction),
      },
      meta: apiMeta(config),
    };
  });

  /**
   * Marca a mano si el mensaje es un caso SAC para el reporte mensual (y si requiere derivación).
   * Manda sobre la IA y las reglas; `esCasoSac: null` vuelve a la decisión automática. No toca
   * el estado del caso ni escribe en Metricool.
   */
  app.put("/api/interactions/:id/triage", async (request) => {
    const actor = requirePermission(config, request, "inbox.triage");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = interactionTriageSchema.parse(request.body);
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    if (interaction.direction !== "inbound") {
      throw new ApiError(409, "INVALID_DIRECTION", "Solo se clasifican mensajes entrantes.");
    }
    const updated = await repository.updateInteraction(id, (item) => {
      assertInteractionVersion(item, body.expectedVersion);
      applyManualTriage(item, body.esCasoSac, body.requiereDerivacion, actor);
    });
    return {
      data: { ...publicInteractionMutationState(updated), reportTriage: updated ? reportTriageOf(updated) : undefined },
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  /**
   * Marca en lote las conversaciones elegidas en la Bandeja: todos los mensajes entrantes de
   * esas personas que nadie haya marcado a mano antes (una decisión manual previa no se pisa).
   */
  app.post("/api/interactions/triage", async (request) => {
    const actor = requirePermission(config, request, "inbox.triage");
    const body = interactionBulkTriageSchema.parse(request.body);
    const snapshot = await repository.snapshotCatalog();
    const keys = new Set(body.contactKeys);
    const targets = (await repository.listInteractions(operationalInteractionFilters(actor, snapshot.brands, {})))
      .filter((item) => item.direction === "inbound" && keys.has(contactKeyFor(item)) && !esTriajeManual(item));
    const ids = targets.map((item) => item.id);
    const updated = ids.length
      ? await repository.mutateInteractions(ids, (store) => {
        const wanted = new Set(ids);
        let count = 0;
        for (const item of store.interactions) {
          if (!wanted.has(item.id)) continue;
          applyManualTriage(item, body.esCasoSac, false, actor);
          count += 1;
        }
        return count;
      })
      : 0;
    request.log.info({ event: "bulk_triage", contacts: keys.size, updated, esCasoSac: body.esCasoSac, by: actor.userId }, "Clasificación manual en lote.");
    return { data: { updated, contacts: keys.size }, meta: { ...apiMeta(config), externalWrites: false } };
  });

  app.get("/api/interactions/:id/conversation", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { id } = interactionParamsSchema.parse(request.params);
    const { limit, scope } = interactionConversationQuerySchema.parse(request.query);
    const selected = await repository.findInteraction(id);
    if (!selected) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, selected.brandId);
    const key = conversationKey(selected);
    const store = await repository.snapshot();
    const selectedInteractions = scope === "contact"
      ? interactionsForContact(
          store.interactions.filter((item) => item.brandId === selected.brandId),
          selected,
        )
      : store.interactions.filter((item) => item.brandId === selected.brandId && conversationKey(item) === key);
    // La respuesta enviada desde wiwo.sac queda anotada en el caso y, cuando Metricool la
    // sincroniza, también llega como mensaje saliente: se muestra una sola vez.
    const sameText = (left: string, right: string) => left.replace(/\s+/g, " ").trim() === right.replace(/\s+/g, " ").trim();
    const syncedOutbound = selectedInteractions.filter((item) => item.direction === "outbound");
    const alreadySynced = (text: string, at: string) => syncedOutbound.some((item) =>
      sameText(item.text, text) && Math.abs(Date.parse(item.createdAt) - Date.parse(at)) <= 10 * 60_000);
    const allMessages = selectedInteractions
      .flatMap<ConversationMessage>((item) => {
        const publicItem = publicInboxInteraction(item);
        const base: ConversationMessage = {
          id: item.id,
          direction: item.direction,
          text: publicItem.text,
          createdAt: item.createdAt,
          channel: item.channel,
          type: item.type,
          status: item.status,
          contentContext: publicItem.contentContext,
          postContext: publicPostContext(item),
          ...(item.direction === "inbound" && publicItem.respondedBy ? { respondedBy: publicItem.respondedBy } : {}),
          ...(publicItem.voiceTranscript ? { voiceTranscript: publicItem.voiceTranscript } : {}),
          ...(item.direction === "inbound" && item.metricoolRef?.aiAgent ? {
            aiAgent: {
              ...(item.metricoolRef.aiAgent.repliedAt ? { repliedBy: item.metricoolRef.aiAgent.personaName || "Asistente IA" } : {}),
              ...(item.metricoolRef.aiAgent.handoffReason ? { handoffReason: item.metricoolRef.aiAgent.handoffReason } : {}),
              ...(item.metricoolRef.aiAgent.practiceText ? { practiceText: item.metricoolRef.aiAgent.practiceText } : {}),
              ...(item.metricoolRef.aiAgent.automationName ? { automationName: item.metricoolRef.aiAgent.automationName } : {}),
            },
          } : {}),
          ...(item.metricoolRef?.whatsapp ? {
            whatsapp: {
              ...(item.metricoolRef.whatsapp.status ? { status: item.metricoolRef.whatsapp.status } : {}),
              ...(item.metricoolRef.whatsapp.quotedText ? { quotedText: item.metricoolRef.whatsapp.quotedText } : {}),
              ...(item.metricoolRef.whatsapp.reactions?.length
                ? { reactions: item.metricoolRef.whatsapp.reactions.map(({ emoji, fromMe }) => ({ emoji, fromMe })) }
                : {}),
              ...(item.metricoolRef.whatsapp.editedAt ? { edited: true } : {}),
              ...(item.metricoolRef.whatsapp.deletedAt ? { deleted: true } : {}),
              ...(item.metricoolRef.whatsapp.sentBy ? { sentBy: item.metricoolRef.whatsapp.sentBy } : {}),
              ...(item.metricoolRef.whatsapp.provider ? { provider: item.metricoolRef.whatsapp.provider } : {}),
            },
          } : {}),
        };
        const sentReply = item.direction === "inbound" && item.responseText && item.respondedAt
          && !alreadySynced(item.responseText, item.respondedAt)
          ? [{
              id: `${item.id}-reply`,
              direction: "outbound" as const,
              text: item.responseText,
              createdAt: item.respondedAt,
              channel: item.channel,
              type: item.type,
              status: item.status,
              contentContext: { kind: "text" as const },
              postContext: publicPostContext(item),
            }]
          : [];
        return [base, ...sentReply];
      })
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
    const messages = allMessages.slice(-limit);
    return {
      data: messages,
      meta: {
        ...apiMeta(config),
        scope,
        conversationKey: scope === "thread"
          ? createHash("sha256").update(key).digest("hex").slice(0, 16)
          : undefined,
        contactKey: scope === "contact" ? contactKeyFor(selected) : undefined,
        // Publicación del comentario: Inicio abre Comentarios en esa publicación.
        postKey: selected.type === "dm" ? undefined : postKeyFor(selected),
        total: allMessages.length,
        returned: messages.length,
        hasHistory: allMessages.length > 1,
      },
    };
  });

  /**
   * Cifras del reporte SAC de cada marca activa en un mes o en un rango desde–hasta de días de
   * Chile (las mismas que llena la plantilla del informe), con advertencias de datos para revisar antes de presentar. Solo lectura.
   */
  app.get("/api/reports/sac", async (request) => {
    const actor = requireMetricsOrOperation(config, request);
    const query = sacMonthlyReportQuerySchema.parse(request.query);
    // Un mes (el atajo) o un rango libre de días de Chile de hasta un año.
    const { anterior, ...period } = reportPeriod(query);
    const snapshot = await repository.snapshotCatalog();
    const brands = filterBrandsForActor(actor, snapshot.brands).filter((brand) => brand.active && brand.account.active);
    const interactions = await repository.listInteractions(scopedInteractionFilters(actor, snapshot.brands, {}));
    const allReports = brands.map((brand) => ({
      brandId: brand.id,
      brandName: brand.name,
      accountHandle: brand.account.handle,
      figures: buildSacReport(brand, interactions, {
        from: period.from,
        to: period.to,
        previous: period.previous,
        label: period.label,
        anterior,
        volumen: query.volumen,
        ...(query.etiqueta ? { etiqueta: query.etiqueta } : {}),
      }),
    }));
    // Etiquetas del mes en todas las marcas visibles (sin el filtro), para elegir en Reportes.
    const etiquetas = sumTagCounts(allReports.map((report) => report.figures.etiquetas));
    // Con una etiqueta elegida las marcas siguen todas (la web elige cuentas sobre esta lista); las
    // que no la usaron quedan en cero.
    const reports = allReports
      .sort((left, right) => right.figures.casosSac - left.figures.casosSac || left.brandName.localeCompare(right.brandName, "es"));
    const warnings = duplicateAccountGroups(brands).map((names) =>
      `Cuentas con el mismo usuario: ${names.join(", ")}. Sus mensajes se cuentan dos veces; oculta la duplicada en Clientes.`);
    return {
      data: {
        ...period,
        volumen: query.volumen,
        ...(query.etiqueta ? { etiqueta: normalizeTags([query.etiqueta])[0] ?? query.etiqueta } : {}),
        etiquetas,
        brands: reports,
        warnings,
        generatedAt: new Date().toISOString(),
      },
      meta: apiMeta(config),
    };
  });

  /**
   * Menciones e influencers por marca (Reportes → Menciones): quién mencionó a cada marca en una
   * historia en el mes, cuántas veces y cuándo, con la marca manual de influencer. Solo lectura de
   * lo que ya trajo Metricool; nunca escribe en Metricool.
   */
  const mentionsFor = async (actor: ActorContext, month: string, rawBrandIds: string | undefined, itemsPerPerson?: number) => {
    const period = monthPeriod(month);
    const snapshot = await repository.snapshotCatalog();
    const chosen = rawBrandIds
      ? [...new Set(rawBrandIds.split(",").map((id) => id.trim()).filter(Boolean))].slice(0, 200)
      : [];
    for (const brandId of chosen) assertRequestedAccess(actor, snapshot.brands, { brandId });
    const visible = filterBrandsForActor(actor, snapshot.brands).filter((brand) => brand.active && brand.account.active);
    const brands = chosen.length ? visible.filter((brand) => chosen.includes(brand.id)) : visible;
    const [interactions, profiles] = await Promise.all([
      repository.listInteractions(scopedInteractionFilters(actor, snapshot.brands, {})),
      repository.listMentionProfiles(),
    ]);
    const report = buildBrandMentions(brands, interactions, { from: period.from, to: period.to, profiles, itemsPerPerson });
    return { period, brands, report, chosen };
  };

  /**
   * Contador de automatización (Reportes → Automatización): mensajes que salieron sin una persona,
   * por marca y mes de Chile. Ver server/automation-counts.ts.
   */
  app.get("/api/reports/automation", async (request) => {
    const actor = requireMetricsOrOperation(config, request);
    const query = brandMentionsQuerySchema.parse(request.query);
    const period = monthPeriod(query.month);
    const snapshot = await repository.snapshotCatalog();
    const chosen = query.brandIds
      ? [...new Set(query.brandIds.split(",").map((id) => id.trim()).filter(Boolean))].slice(0, 200)
      : [];
    for (const brandId of chosen) assertRequestedAccess(actor, snapshot.brands, { brandId });
    const visible = filterBrandsForActor(actor, snapshot.brands).filter((brand) => brand.active && brand.account.active);
    const brands = chosen.length ? visible.filter((brand) => chosen.includes(brand.id)) : visible;
    const brandIds = brands.map((brand) => brand.id);
    const [interactions, deliveries] = await Promise.all([
      repository.listInteractions(scopedInteractionFilters(actor, snapshot.brands, {})),
      repository.listReplyDeliveries({ brandIds }),
    ]);
    const counts = buildAutomationCounts(brands, interactions, deliveries, period);
    return {
      data: { month: period.month, label: period.label, ...counts, generatedAt: new Date().toISOString() },
      meta: apiMeta(config),
    };
  });

  app.get("/api/reports/mentions", async (request) => {
    const actor = requireMetricsOrOperation(config, request);
    const query = brandMentionsQuerySchema.parse(request.query);
    const { period, report } = await mentionsFor(actor, query.month, query.brandIds);
    return {
      data: { month: period.month, label: period.label, ...report, generatedAt: new Date().toISOString() },
      meta: { ...apiMeta(config), source: "metricool_story_mentions", followersFromProvider: false },
    };
  });

  app.get("/api/reports/mentions/export", async (request, reply) => {
    const actor = requirePermission(config, request, "export.xlsx");
    const query = brandMentionsQuerySchema.parse(request.query);
    const { period, brands, report, chosen } = await mentionsFor(actor, query.month, query.brandIds, Number.POSITIVE_INFINITY);
    const workbook = await buildMentionsWorkbook(report, period.label, new Map(brands.map((brand) => [brand.id, brand.name])));
    const label = chosen.length === 1 ? `-${chosen[0]}` : chosen.length ? `-${chosen.length}-cuentas` : "";
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="menciones${label}-${period.month}.xlsx"`)
      .header("Cache-Control", "no-store")
      .send(workbook);
  });

  /**
   * Marca manual de quien menciona (influencer, seguidores, nota). Solo para personas que mencionan
   * a alguna marca que quien edita puede ver; la tabla guarda solo la clave, nunca el usuario.
   */
  app.put("/api/reports/mentions/profiles", async (request) => {
    const actor = requirePermission(config, request, "metrics.read");
    const body = mentionProfileSchema.parse(request.body);
    const snapshot = await repository.snapshotCatalog();
    const visible = new Set(filterBrandsForActor(actor, snapshot.brands).map((brand) => brand.id));
    const interactions = await repository.listInteractions(scopedInteractionFilters(actor, snapshot.brands, {}));
    const known = interactions.some((item) => visible.has(item.brandId) && isStoryMention(item) && mentionPersonKey(item) === body.personKey);
    if (!known) throw new ApiError(404, "MENTION_PERSON_NOT_FOUND", "No encontramos a esa persona entre las menciones de tus cuentas.");
    const profile: MentionProfile = {
      personKey: body.personKey,
      influencer: body.influencer,
      ...(typeof body.followers === "number" ? { followers: body.followers } : {}),
      ...(body.note ? { note: body.note } : {}),
      updatedAt: new Date().toISOString(),
      updatedBy: actor.email ?? actor.displayName,
    };
    await repository.saveMentionProfile(profile);
    request.log.info({ event: "mention_profile_saved", influencer: profile.influencer, hasFollowers: profile.followers !== undefined }, "Marca de influencer guardada.");
    return { data: profile, meta: { ...apiMeta(config), externalWrites: false } };
  });

  /**
   * Estado de la clasificación con IA (modo sombra). Nunca devuelve la clave ni textos: solo si
   * está encendida, qué proveedor y modelo usa, a qué marcas alcanza y cuánto clasificó.
   */
  app.get("/api/ai/status", async (request) => {
    const actor = requirePermission(config, request, "metrics.read");
    const snapshot = await repository.snapshotCatalog();
    const brands = filterBrandsForActor(actor, snapshot.brands).filter((brand) => brand.active && brand.account.active);
    const allowed = config.ai.brandIds;
    const authorizedBrands = brands.filter((brand) => allowed === "all" || allowed.includes(brand.id));
    const reason = !config.ai.enabled ? "disabled" : !config.ai.apiKey ? "missing_api_key" : undefined;
    return {
      data: {
        enabled: config.ai.enabled,
        ready: !reason,
        ...(reason ? { reason } : {}),
        mode: "shadow" as const,
        provider: config.ai.provider,
        model: config.ai.model,
        endpointHost: config.ai.provider === "byteplus" ? new URL(config.ai.baseUrl).host : "api.anthropic.com",
        brandScope: allowed === "all" ? "all" as const : "list" as const,
        authorizedBrands: authorizedBrands.map((brand) => ({ brandId: brand.id, brandName: brand.name })),
        intervalSeconds: config.ai.intervalSeconds,
        maxPerRun: config.ai.maxPerRun,
        lookbackDays: config.ai.lookbackDays,
      },
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  /**
   * Concordancia de la IA en sombra con las marcas manuales y con las reglas en un mes (días
   * de Chile, como Reportes). Es la evidencia para decidir si la clasificación pasa a contar.
   */
  app.get("/api/ai/agreement", async (request) => {
    const actor = requirePermission(config, request, "metrics.read");
    const query = aiAgreementQuerySchema.parse(request.query);
    const period = monthPeriod(query.month);
    const snapshot = await repository.snapshotCatalog();
    const brands = filterBrandsForActor(actor, snapshot.brands).filter((brand) => brand.active && brand.account.active);
    const visible = new Set(brands.map((brand) => brand.id));
    if (query.brandId && !visible.has(query.brandId)) {
      throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe o no está a tu alcance.");
    }
    const interactions = (await repository.listInteractions(scopedInteractionFilters(actor, snapshot.brands, {
      ...(query.brandId ? { brandId: query.brandId } : {}),
    }))).filter((item) => visible.has(item.brandId)
      && santiagoDate(item.createdAt) >= period.from
      && santiagoDate(item.createdAt) <= period.to);
    return {
      data: {
        month: period.month,
        label: period.label,
        ...(query.brandId ? { brandId: query.brandId } : {}),
        ...buildAiAgreement(interactions, esMensajeGestionado),
        generatedAt: new Date().toISOString(),
      },
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  /**
   * Si la recomendación de respuesta con IA está disponible y para qué marcas del alcance del
   * actor. La web la usa para decidir entre la sugerencia con IA y la de reglas.
   */
  /**
   * Marcas para las rutas de IA, guardadas un minuto. Con el repositorio JSON cada lectura
   * recorre el archivo completo y las lecturas van en fila: consultarlo en cada caso abierto
   * retrasaba la carga de Gestión DMs y de la Bandeja.
   */
  let aiCatalogCache: { at: number; brands: Brand[] } | undefined;
  const aiCatalogBrands = async (): Promise<Brand[]> => {
    if (aiCatalogCache && Date.now() - aiCatalogCache.at < 60_000) return aiCatalogCache.brands;
    const snapshot = await repository.snapshotCatalog();
    aiCatalogCache = { at: Date.now(), brands: snapshot.brands };
    return snapshot.brands;
  };

  /**
   * Asistente de ayuda (el orbe): responde cómo se usa wiwo.sac según el rol y los permisos
   * verificados de la sesión. SOLO ORIENTA: no ejecuta acciones ni ve casos. Al proveedor de IA
   * solo salen la guía de uso, el rol, los permisos, la sección abierta y la conversación
   * enmascarada; no depende de las marcas autorizadas porque no lleva datos de clientes. Sin
   * IA, las preguntas sugeridas tienen respuestas escritas a mano.
   */
  /**
   * Errores de la interfaz que la pantalla de recuperación informa (antes la página quedaba en
   * blanco sin rastro). Solo deja un registro `client_error` con mensaje, pila acotada y sección;
   * no guarda nada ni lleva datos de clientes. Comparte el límite de las preguntas de ayuda.
   */
  app.post("/api/client-errors", async (request, reply) => {
    const actor = requireRole(config, request, "viewer");
    const body = clientErrorSchema.parse(request.body ?? {});
    if (helpRateLimiter.take(`client-error:${actor.userId}`)) {
      request.log.warn({
        event: "client_error",
        by: actor.userId,
        view: body.view,
        path: body.path,
        name: body.name,
        message: body.message,
        stack: body.stack,
        componentStack: body.componentStack,
      }, "Error de la interfaz informado por el navegador.");
    }
    return reply.code(204).send();
  });

  const helpRateLimiter = new HelpRateLimiter();
  /** Quién pregunta, como lo ve el asistente: rol, permisos efectivos y si es admin. */
  const helpActorOf = (actor: ActorContext) => ({
    role: actor.role,
    roleName: actor.roleName ?? actor.role,
    permissions: PERMISSION_KEYS.filter((permission) => actorCan(actor, permission)),
    masterAdmin: actor.role === "admin",
  });
  const AI_HELP_OFF_MESSAGE = "El asistente con IA está apagado en este servidor. Prueba con las preguntas sugeridas o consulta a un Admin.";

  app.post("/api/help/ask", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const body = helpRequestSchema.parse(request.body ?? {});
    if (!helpRateLimiter.take(actor.userId)) {
      throw new ApiError(429, "HELP_RATE_LIMITED", "Alcanzaste el límite de consultas. Intenta nuevamente en unos minutos.");
    }
    const helpActor = helpActorOf(actor);
    const question = body.messages.at(-1)!.content;
    const offline = offlineHelpAnswer(question, helpActor);
    const meta = { ...apiMeta(config), externalWrites: false };
    if (!aiProviderState.ready) {
      if (offline) return { data: { answer: offline, source: "guia" as const, sections: offlineHelpSections(question) }, meta };
      throw new ApiError(503, "AI_NOT_AVAILABLE", AI_HELP_OFF_MESSAGE);
    }
    const startedAt = Date.now();
    try {
      const { answer, sections, usage } = await askHelpAssistant(body.messages, helpActor, body.view, aiProviderState.provider);
      // Solo cifras: ni la pregunta ni la respuesta van al registro.
      request.log.info({
        event: "help_assistant",
        by: actor.userId,
        view: body.view,
        turns: body.messages.length,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        ms: Date.now() - startedAt,
      }, "Consulta al asistente de ayuda.");
      return { data: { answer, source: "ia" as const, sections }, meta };
    } catch (error) {
      if (!(error instanceof HelpAssistantError)) throw error;
      request.log.warn({ event: "help_assistant_failed", by: actor.userId }, "El asistente de ayuda no respondió.");
      if (offline) return { data: { answer: offline, source: "guia" as const, sections: offlineHelpSections(question) }, meta };
      throw new ApiError(503, "AI_HELP_FAILED", "El asistente no pudo responder en este momento. Puedes volver a intentar.");
    }
  });

  /**
   * El asistente en streaming (Server-Sent Events por POST), con el contrato del orbe de WiWO Ops:
   * los errores ANTES de abrir el stream vuelven como JSON con su código HTTP real (400, 401, 429,
   * 503); una vez abierto todo viaja como eventos: `inicio`, `delta` (texto), `fin` (fuente,
   * secciones validadas, consumo) o `error`. Un comentario `: ping` cada 15 s mantiene la conexión a
   * través de proxies, y si la persona se va (cierra o detiene) se corta la generación para no gastar
   * tokens en una respuesta que nadie lee.
   */
  app.post("/api/help/stream", async (request, reply) => {
    const actor = requireRole(config, request, "viewer");
    const body = helpRequestSchema.parse(request.body ?? {});
    if (!helpRateLimiter.take(actor.userId)) {
      throw new ApiError(429, "HELP_RATE_LIMITED", "Alcanzaste el límite de consultas. Intenta nuevamente en unos minutos.");
    }
    const helpActor = helpActorOf(actor);
    const question = body.messages.at(-1)!.content;
    const offline = offlineHelpAnswer(question, helpActor);
    if (!aiProviderState.ready && !offline) throw new ApiError(503, "AI_NOT_AVAILABLE", AI_HELP_OFF_MESSAGE);

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": request.id,
    });
    const send = (event: string, data: unknown) => {
      if (!raw.writableEnded && !raw.destroyed) raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    raw.write("retry: 15000\n\n");
    const ping = setInterval(() => {
      if (!raw.writableEnded && !raw.destroyed) raw.write(": ping\n\n");
    }, 15_000);
    ping.unref?.();
    // Se escucha el cierre de la RESPUESTA: el de la petición llega en un POST apenas se termina de
    // leer el cuerpo y cortaría todas las respuestas.
    const abort = new AbortController();
    raw.on("close", () => {
      clearInterval(ping);
      if (!raw.writableEnded) abort.abort();
    });
    const finish = () => {
      clearInterval(ping);
      if (!raw.writableEnded) raw.end();
    };

    if (!aiProviderState.ready) {
      send("inicio", { fuente: "guia" });
      send("delta", { t: offline });
      send("fin", { fuente: "guia", secciones: offlineHelpSections(question) });
      finish();
      return;
    }

    send("inicio", { fuente: "ia" });
    const startedAt = Date.now();
    let streamed = 0;
    try {
      const { sections, usage } = await streamHelpAssistant(
        body.messages,
        helpActor,
        body.view,
        aiProviderState.provider,
        (text) => {
          streamed += text.length;
          send("delta", { t: text });
        },
        abort.signal,
      );
      // Solo cifras: ni la pregunta ni la respuesta van al registro.
      request.log.info({
        event: "help_assistant",
        by: actor.userId,
        view: body.view,
        turns: body.messages.length,
        streamed: true,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        ms: Date.now() - startedAt,
      }, "Consulta al asistente de ayuda.");
      send("fin", { fuente: "ia", secciones: sections, uso: { entrada: usage.inputTokens, salida: usage.outputTokens } });
    } catch (error) {
      if (abort.signal.aborted) {
        request.log.info({ event: "help_assistant_stopped", by: actor.userId, ms: Date.now() - startedAt }, "La persona detuvo la respuesta del asistente.");
      } else {
        request.log.warn({ event: "help_assistant_failed", by: actor.userId, streamed: streamed > 0 }, "El asistente de ayuda no respondió.");
        // Sin texto enviado todavía, la respuesta escrita (si la hay) reemplaza al error.
        if (!streamed && offline) {
          send("delta", { t: offline });
          send("fin", { fuente: "guia", secciones: offlineHelpSections(question) });
        } else {
          send("error", {
            code: error instanceof HelpAssistantError ? "AI_HELP_FAILED" : "INTERNAL_ERROR",
            message: streamed
              ? "La respuesta se cortó antes de terminar. Puedes volver a preguntar."
              : "El asistente no pudo responder en este momento. Puedes volver a intentar.",
          });
        }
      }
    } finally {
      finish();
    }
  });

  /** «¿Te sirvió?» de cada respuesta: solo el valor, la fuente y la sección van al registro. */
  app.post("/api/help/feedback", async (request, reply) => {
    const actor = requireRole(config, request, "viewer");
    const body = helpFeedbackSchema.parse(request.body ?? {});
    if (helpRateLimiter.take(`feedback:${actor.userId}`)) {
      request.log.info({
        event: "help_feedback",
        by: actor.userId,
        value: body.value,
        source: body.source,
        view: body.view,
        prompt: HELP_PROMPT_VERSION,
      }, "Valoración del asistente de ayuda.");
    }
    return reply.code(204).send();
  });

  // ── Asistente IA por marca (pedido del usuario, noviembre 2026) ───────────────────────────
  // Supervisores y admins ajustan la personalidad, la prueban y deciden si responde sola los DMs.
  // Envía por la ruta de respuesta con el actor de servicio; sin envíos automáticos permitidos en el
  // servidor queda en modo práctica (deja escrito lo que habría respondido). Ver server/ai-agent.ts.
  // WhatsApp (WiWO Talk) no pasa por Metricool: solo manda el interruptor general de envíos.
  const aiAgentCanSend = (interaction?: Pick<Interaction, "channel">) => !config.demoMode
    && !config.operations.outboundSendsDisabled
    && (interaction?.channel === "whatsapp" || !config.operations.metricoolMutationsDisabled)
    && Boolean(config.security.apiKey);
  const aiAllowedForBrand = (brandId: string) => config.ai.brandIds === "all" || config.ai.brandIds.includes(brandId);
  const aiAgentStatus = () => ({
    aiReady: aiProviderState.ready,
    ...(aiProviderState.ready ? {} : { aiReason: aiProviderState.reason }),
    sendsAllowed: aiAgentCanSend(),
  });
  const agentFor = async (brand: Brand): Promise<BrandAiAgent> =>
    (await repository.listBrandAiAgents()).find((item) => item.brandId === brand.id) ?? defaultAgent(brand);
  const brandForAgent = async (actor: ActorContext, brandId: string): Promise<Brand> => {
    assertBrandAccess(actor, brandId);
    const brand = (await repository.snapshotCatalog()).brands.find((item) => item.id === brandId && item.active && item.account.active);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "El cliente no existe o está oculto.");
    return brand;
  };

  app.get("/api/ai-agents", async (request) => {
    const actor = requireOperation(config, request);
    const saved = new Map((await repository.listBrandAiAgents()).map((agent) => [agent.brandId, agent]));
    const brands = filterBrandsForActor(actor, (await repository.snapshotCatalog()).brands)
      .filter((brand) => brand.active && brand.account.active)
      .filter((brand) => brand.account.channels.some((channel) => AGENT_CHANNELS.includes(channel)));
    return {
      data: {
        ...aiAgentStatus(),
        agents: brands.map((brand) => ({
          brandName: brand.name,
          accountId: brand.account.id,
          aiAllowed: aiAllowedForBrand(brand.id),
          // Redes de la cuenta donde el asistente puede responder (las casillas de la pantalla).
          channels: AGENT_CHANNELS.filter((channel) => brand.account.channels.includes(channel)),
          // Una cuenta solo de WhatsApp (WiWO Talk) envía aunque Metricool esté bloqueado.
          sendsAllowed: brand.account.channels.some((channel) => channel !== "whatsapp" && AGENT_CHANNELS.includes(channel))
            ? aiAgentCanSend()
            : aiAgentCanSend({ channel: "whatsapp" }),
          agent: saved.get(brand.id) ?? defaultAgent(brand),
        })),
      },
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  app.put("/api/brands/:brandId/ai-agent", async (request) => {
    const actor = requireOperation(config, request);
    const { brandId } = brandParamsSchema.parse(request.params);
    const brand = await brandForAgent(actor, brandId);
    const body = brandAiAgentSchema.parse(request.body);
    if (body.enabled && !aiAllowedForBrand(brand.id)) {
      throw new ApiError(409, "AI_BRAND_NOT_AUTHORIZED", "Este cliente no está autorizado para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS).");
    }
    if (body.enabled && !aiProviderState.ready) {
      throw new ApiError(409, "AI_DISABLED", "La IA no está configurada en el servidor.");
    }
    const previous = await agentFor(brand);
    const at = new Date().toISOString();
    const agent: BrandAiAgent = {
      ...body,
      brandId: brand.id,
      // La lectura diaria del sitio la escribe solo el servidor: se conserva al guardar.
      ...(previous.siteKnowledge ? { siteKnowledge: previous.siteKnowledge } : {}),
      // Las automatizaciones se guardan desde su propia pantalla (PUT …/automations).
      ...(previous.automations ? { automations: previous.automations } : {}),
      // Desde que se enciende: nunca contesta mensajes anteriores.
      ...(body.enabled ? { enabledAt: previous.enabled && previous.enabledAt ? previous.enabledAt : at } : {}),
      // Igual para la respuesta privada a comentarios.
      ...(body.commentDm ? {
        commentDm: {
          ...body.commentDm,
          ...(body.commentDm.enabled
            ? { enabledAt: previous.commentDm?.enabled && previous.commentDm.enabledAt ? previous.commentDm.enabledAt : at }
            : {}),
        },
      } : {}),
      updatedBy: actor.displayName,
      updatedAt: at,
    };
    await repository.saveBrandAiAgent(agent);
    updateBrandHours(agent.brandId, agent.hours);
    request.log.info({ event: "ai_agent_saved", brandId: brand.id, enabled: agent.enabled, by: actor.userId }, "Asistente IA actualizado.");
    return { data: { ...aiAgentStatus(), agent }, meta: { ...apiMeta(config), externalWrites: false } };
  });

  app.post("/api/brands/:brandId/ai-agent/preview", async (request) => {
    const actor = requireOperation(config, request);
    const { brandId } = brandParamsSchema.parse(request.params);
    const brand = await brandForAgent(actor, brandId);
    const body = brandAiAgentPreviewSchema.parse(request.body);
    if (!aiProviderState.ready) throw new ApiError(409, "AI_DISABLED", "La IA no está configurada en el servidor.");
    if (!aiAllowedForBrand(brand.id)) throw new ApiError(409, "AI_BRAND_NOT_AUTHORIZED", "Este cliente no está autorizado para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS).");
    const agent: BrandAiAgent = { ...body.agent, brandId: brand.id };
    const sample = { channel: "instagram", type: "dm" } as Interaction;
    if (wantsHuman(body.message, agent.handoff.keywords)) {
      return { data: { action: "handoff", reason: "Pidió hablar con una persona.", text: agent.handoff.message }, meta: { ...apiMeta(config), externalWrites: false } };
    }
    // Lo delicado (reclamo, pagos, temas legales…) se pasa al equipo pidiendo los datos, sin llamar a la IA.
    if (isDelicateTheme({ text: body.message, category: "", sentiment: "neutral" } as Interaction)) {
      return {
        data: { action: "handoff", reason: "Es un caso delicado: se lo pasa al equipo.", text: dataRequestText(agent) || agent.handoff.message, urgent: true },
        meta: { ...apiMeta(config), externalWrites: false },
      };
    }
    try {
      const reply = await generateAgentReply({
        brand,
        agent,
        message: body.message,
        history: [],
        answers: applicableApprovedAnswers(brand, sample),
        firstReply: true,
      }, aiProviderState.provider);
      const handoff = reply.requiereHumano || reply.sinRespuesta || reply.advertencias.length > 0;
      const notice = reply.requiereHumano ? dataRequestText(agent) || agent.handoff.message : agent.handoff.message;
      return {
        data: handoff
          ? { action: "handoff", reason: reply.advertencias[0] ?? (reply.motivo || "Necesita a una persona."), text: notice, draft: reply.texto }
          : { action: "reply", text: reply.texto, reason: reply.motivo },
        meta: { ...apiMeta(config), externalWrites: false },
      };
    } catch (error) {
      if (error instanceof AgentReplyError) throw new ApiError(502, "AI_AGENT_FAILED", error.message);
      throw error;
    }
  });

  app.post("/api/brands/:brandId/ai-agent/improve", async (request) => {
    const actor = requireOperation(config, request);
    const { brandId } = brandParamsSchema.parse(request.params);
    const brand = await brandForAgent(actor, brandId);
    const body = brandAiAgentImproveSchema.parse(request.body);
    if (!aiProviderState.ready) throw new ApiError(409, "AI_DISABLED", "La IA no está configurada en el servidor.");
    if (!aiAllowedForBrand(brand.id)) throw new ApiError(409, "AI_BRAND_NOT_AUTHORIZED", "Este cliente no está autorizado para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS).");
    try {
      const text = await improveAgentText({ brand, agent: { ...body.agent, brandId: brand.id }, text: body.text, instruction: body.instruction }, aiProviderState.provider);
      return { data: { text }, meta: { ...apiMeta(config), externalWrites: false } };
    } catch (error) {
      if (error instanceof AgentReplyError) throw new ApiError(502, "AI_AGENT_FAILED", error.message);
      throw error;
    }
  });

  // «Ajustar con IA» la personalidad: la IA lee cómo responde el equipo a los clientes de esta marca,
  // sus publicaciones y lo que puede contar, y propone tono, trato, emojis, saludo, despedida y
  // palabras a evitar. No guarda nada (lo aplica y guarda una persona). Una propuesta cada 20 s por persona.
  const personaCooldown = new Map<string, number>();
  app.post("/api/brands/:brandId/ai-agent/persona-suggest", async (request) => {
    const actor = requireOperation(config, request);
    const { brandId } = brandParamsSchema.parse(request.params);
    const brand = await brandForAgent(actor, brandId);
    const body = brandAiAgentPersonaSchema.parse(request.body ?? {});
    if (!aiProviderState.ready) throw new ApiError(409, "AI_DISABLED", "La IA no está configurada en el servidor.");
    if (!aiAllowedForBrand(brand.id)) throw new ApiError(409, "AI_BRAND_NOT_AUTHORIZED", "Este cliente no está autorizado para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS).");
    const last = personaCooldown.get(actor.userId) ?? 0;
    if (Date.now() - last < 20_000) throw new ApiError(429, "PERSONA_TOO_SOON", "Espera unos segundos antes de pedir otra propuesta.");
    personaCooldown.set(actor.userId, Date.now());
    const interactions = await repository.listInteractions({ brandId: brand.id });
    try {
      const suggestion = await suggestAgentPersona({ brand, agent: { ...body.agent, brandId: brand.id }, interactions }, aiProviderState.provider);
      // Solo cifras: ni las respuestas leídas ni la propuesta van al registro.
      request.log.info({ event: "ai_agent_persona_suggested", brandId: brand.id, replies: suggestion.stats.replies, posts: suggestion.stats.posts }, "Personalidad propuesta con IA.");
      return { data: suggestion, meta: { ...apiMeta(config), externalWrites: false } };
    } catch (error) {
      if (error instanceof PersonaSuggestionError) throw new ApiError(error.code === "PERSONA_NO_DATA" ? 422 : 502, error.code, error.message);
      throw error;
    }
  });

  // «Sugerir con IA» para un post elegido en la respuesta privada a comentarios: la IA lee el texto
  // del post (de Metricool) y lo que la marca puede contar y redacta oferta, enlaces y palabras
  // clave. No guarda nada. Una sugerencia cada 5 s por persona.
  const suggestCooldown = new Map<string, number>();
  app.post("/api/brands/:brandId/ai-agent/comment-dm/suggest", async (request) => {
    const actor = requireOperation(config, request);
    const { brandId } = brandParamsSchema.parse(request.params);
    const brand = await brandForAgent(actor, brandId);
    const body = commentDmSuggestSchema.parse(request.body);
    if (!aiProviderState.ready) throw new ApiError(409, "AI_DISABLED", "La IA no está configurada en el servidor.");
    if (!aiAllowedForBrand(brand.id)) throw new ApiError(409, "AI_BRAND_NOT_AUTHORIZED", "Este cliente no está autorizado para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS).");
    const last = suggestCooldown.get(actor.userId) ?? 0;
    if (Date.now() - last < 5_000) throw new ApiError(429, "SUGGEST_TOO_SOON", "Espera unos segundos antes de pedir otra sugerencia.");
    suggestCooldown.set(actor.userId, Date.now());
    const comments = await repository.listInteractions({ brandId: brand.id, type: "comment" });
    const postText = comments
      .map((item) => item.metricoolRef?.post && (item.metricoolRef.post.id === body.postId || item.metricoolRef.postId === body.postId) ? item.metricoolRef.post.text ?? "" : "")
      .find((text) => text.trim()) ?? "";
    try {
      const suggestion = await suggestPostInstructions({ brand, agent: await agentFor(brand), postText }, aiProviderState.provider);
      request.log.info({ event: "comment_dm_post_suggested", brandId: brand.id, links: suggestion.links.length }, "Sugerencia de post con IA.");
      return { data: suggestion, meta: { ...apiMeta(config), externalWrites: false } };
    } catch (error) {
      if (error instanceof PostSuggestionError) {
        throw new ApiError(error.code === "POST_WITHOUT_TEXT" ? 422 : 502, error.code, error.message);
      }
      throw error;
    }
  });

  // Leer el sitio de la marca: como mucho una lectura cada 30 s por persona (descarga páginas y llama a la IA).
  const learnCooldown = new Map<string, number>();
  app.post("/api/brands/:brandId/ai-agent/learn", async (request) => {
    const actor = requireOperation(config, request);
    const { brandId } = brandParamsSchema.parse(request.params);
    const brand = await brandForAgent(actor, brandId);
    const body = brandAiAgentLearnSchema.parse(request.body);
    if (!aiProviderState.ready) throw new ApiError(409, "AI_DISABLED", "La IA no está configurada en el servidor.");
    if (!aiAllowedForBrand(brand.id)) throw new ApiError(409, "AI_BRAND_NOT_AUTHORIZED", "Este cliente no está autorizado para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS).");
    const last = learnCooldown.get(actor.userId) ?? 0;
    if (Date.now() - last < 30_000) throw new ApiError(429, "LEARN_TOO_SOON", "Espera unos segundos antes de volver a leer un sitio.");
    learnCooldown.set(actor.userId, Date.now());
    try {
      const result = await learnFromWebsite({ brandName: brand.name, urls: body.urls }, aiProviderState.provider, {
        ...(options.websiteFetch ? { fetchImpl: options.websiteFetch } : {}),
        ...(options.websiteLookup ? { lookup: options.websiteLookup } : {}),
      });
      request.log.info({ event: "ai_agent_learned", brandId: brand.id, pages: result.pages.length, read: result.pages.filter((page) => page.ok).length }, "Sitio leído para el asistente.");
      return { data: result, meta: { ...apiMeta(config), externalWrites: false } };
    } catch (error) {
      if (error instanceof WebsiteKnowledgeError) throw new ApiError(422, error.code, error.message);
      throw error;
    }
  });

  // «Alimentar con archivos»: Word, Excel, CSV o texto de la marca; la IA propone «Lo que puede contar»
  // integrado y la personalidad. No guarda nada. Una lectura cada 20 s por persona.
  const filesCooldown = new Map<string, number>();
  app.post("/api/brands/:brandId/ai-agent/learn-files", { bodyLimit: AGENT_FILES_MAX * AGENT_FILE_MAX_BYTES * 1.4 + 200_000 }, async (request) => {
    const actor = requireOperation(config, request);
    const { brandId } = brandParamsSchema.parse(request.params);
    const brand = await brandForAgent(actor, brandId);
    const body = brandAiAgentFilesSchema.parse(request.body);
    if (!aiProviderState.ready) throw new ApiError(409, "AI_DISABLED", "La IA no está configurada en el servidor.");
    if (!aiAllowedForBrand(brand.id)) throw new ApiError(409, "AI_BRAND_NOT_AUTHORIZED", "Este cliente no está autorizado para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS).");
    const files = body.files.map((file) => ({ name: file.name, bytes: Buffer.from(file.contentBase64, "base64") }));
    const tooBig = files.find((file) => file.bytes.length > AGENT_FILE_MAX_BYTES);
    if (tooBig) throw new ApiError(413, "FILE_TOO_LARGE", `«${tooBig.name}» pesa más de ${AGENT_FILE_MAX_BYTES / 1024 / 1024} MB.`);
    const last = filesCooldown.get(actor.userId) ?? 0;
    if (Date.now() - last < 20_000) throw new ApiError(429, "LEARN_TOO_SOON", "Espera unos segundos antes de volver a subir archivos.");
    filesCooldown.set(actor.userId, Date.now());
    try {
      const result = await learnFromAgentFiles({ brandName: brand.name, agent: { ...body.agent, brandId: brand.id }, files }, aiProviderState.provider);
      // Solo conteos: ni nombres de hojas ni texto de los archivos van al registro.
      request.log.info({ event: "ai_agent_files_learned", brandId: brand.id, files: files.length, read: result.files.filter((file) => file.ok).length, skippedSheets: result.files.reduce((sum, file) => sum + file.skipped.length, 0) }, "Archivos leídos para el asistente.");
      return { data: result, meta: { ...apiMeta(config), externalWrites: false } };
    } catch (error) {
      if (error instanceof AgentFilesError) throw new ApiError(error.code === "AI_FAILED" ? 502 : 422, error.code === "AI_FAILED" ? "AI_AGENT_FAILED" : error.code, error.message);
      throw error;
    }
  });

  // Lectura diaria del sitio de cada marca a las 23:59 (Chile), aparte de «Lo que puede contar».
  const siteRefresher = new SiteKnowledgeRefresher({
    repository,
    provider: () => (aiProviderState.ready ? aiProviderState.provider : undefined),
    brandAllowed: aiAllowedForBrand,
    ...(options.websiteFetch ? { fetchImpl: options.websiteFetch } : {}),
    ...(options.websiteLookup ? { lookup: options.websiteLookup } : {}),
    log: (event, detail) => app.log.info({ event, ...detail }, event),
  });
  app.sacFlow.siteRefresher = siteRefresher;
  if (!config.demoMode) siteRefresher.start();
  app.addHook("onClose", async () => siteRefresher.stop());

  const aiAgentRunner = new AiAgentRunner({
    repository,
    provider: () => (aiProviderState.ready ? aiProviderState.provider : undefined),
    canSend: aiAgentCanSend,
    send: async (interaction, text, sendOptions) => {
      const current = await repository.findInteraction(interaction.id);
      if (!current) return false;
      const response = await app.inject({
        method: "POST",
        url: `/api/interactions/${encodeURIComponent(current.id)}/reply`,
        headers: {
          "content-type": "application/json",
          "x-api-key": config.security.apiKey ?? "",
          "idempotency-key": `ai-agent:${current.id}:${createHash("sha256").update(text).digest("hex").slice(0, 16)}`,
        },
        payload: {
          text,
          mode: "send",
          approvedByHuman: false,
          aiAgent: true,
          ...(sendOptions?.notice ? { aiAgentNotice: true } : {}),
          ...(sendOptions?.automationId ? { aiAutomationId: sendOptions.automationId } : {}),
          expectedVersion: current.version,
        },
      });
      if (response.statusCode >= 400) {
        app.log.warn({ event: "ai_agent_send_failed", status: response.statusCode, code: (response.json() as { error?: { code?: string } })?.error?.code }, "El asistente IA no pudo enviar.");
      }
      return response.statusCode < 400;
    },
    // Solo eventos y conteos: nunca texto de clientes.
    log: (event, detail) => app.log.info({ event, ...detail }, event),
  });
  app.sacFlow.aiAgent = aiAgentRunner;
  if (!config.demoMode) aiAgentRunner.start(config.ai.agentIntervalMs);
  app.addHook("onClose", async () => aiAgentRunner.stop());

  // Plazo prometido por la IA vencido: correo al responsable y a los supervisores (si hay SMTP).
  const mailer = options.mailer
    ?? (config.mail.smtpUrl && config.mail.from ? createSmtpMailer(config.mail.smtpUrl, config.mail.from) : undefined);
  const promisedContact = new PromisedContactAlerts({
    repository,
    ...(mailer ? { mailer } : {}),
    ...(config.mail.appUrl ? { appUrl: config.mail.appUrl } : {}),
    log: (event, detail) => app.log.info({ event, ...detail }, event),
  });
  app.sacFlow.promisedContact = promisedContact;
  if (!config.demoMode) promisedContact.start();
  app.addHook("onClose", async () => promisedContact.stop());

  // Live de wiwo.me: al cerrar cada día, cuántos mensajes se respondieron y quién respondió (solo
  // conteos). Sin la llave de Configuración no envía nada, y en modo demo tampoco (datos ficticios).
  const wiwoMeLive = new WiwoMeLiveReporter({
    repository,
    vault: new CredentialVault(config.automation.credentialEncryptionKey),
    mcpUrl: config.wiwoMeMcpUrl,
    ...(options.wiwoMeFetch ? { fetch: options.wiwoMeFetch } : {}),
    log: (event, detail) => app.log.info({ event, ...detail }, event),
  });
  app.sacFlow.wiwoMeLive = wiwoMeLive;
  registerWiwoMeRoutes(app, { reporter: wiwoMeLive, demoMode: config.demoMode, requireActor: (request) => requestActor(config, request) });
  if (!config.demoMode) wiwoMeLive.start();
  app.addHook("onClose", async () => wiwoMeLive.stop());

  // Críticos nuevos: correo a supervisores y admins (si hay SMTP), con la regla de la alerta roja.
  const criticalAlerts = new CriticalAlerts({
    repository,
    loadCases: async () => {
      const snapshot = await repository.snapshotCatalog();
      const contacts = await cachedInboxContacts({ excludeSources: OPERATIONAL_EXCLUDED_SOURCES });
      return openCriticalCases({ brands: snapshot.brands, contacts });
    },
    serverRoles: { adminEmails: config.auth.adminEmails, supervisorEmails: config.auth.supervisorEmails },
    ...(mailer ? { mailer } : {}),
    ...(config.mail.appUrl ? { appUrl: config.mail.appUrl } : {}),
    log: (event, detail) => app.log.info({ event, ...detail }, event),
  });
  app.sacFlow.criticalAlerts = criticalAlerts;
  if (!config.demoMode) criticalAlerts.start();
  app.addHook("onClose", async () => criticalAlerts.stop());

  // Notas de voz: Whisper en el propio VPS (contenedor `whisper`); el audio no sale del servidor.
  const transcriber = options.transcriber
    ?? (config.transcription.url ? createWhisperTranscriber(config.transcription.url, config.transcription.key) : undefined);
  const transcription = new TranscriptionRunner({
    repository,
    ...(transcriber ? { transcriber } : {}),
    log: (event, detail) => app.log.info({ event, ...detail }, event),
  });
  app.sacFlow.transcription = transcription;
  if (!config.demoMode) transcription.start(config.transcription.intervalMs);
  app.addHook("onClose", async () => transcription.stop());

  // ── Respuesta privada a comentarios por WiWO Talk (pedido del usuario, diciembre 2026) ─────
  // El workflow de la subcuenta avisa de cada comentario; wiwo.sac decide y deja la respuesta en el
  // campo «respuesta_ia» del contacto, y el workflow la envía como respuesta privada. Ver
  // server/comment-dm/service.ts.
  const commentDmCanSend = () => !config.demoMode && !config.operations.outboundSendsDisabled;
  const commentDm = new CommentDmService({
    repository,
    vault: new CredentialVault(config.automation.credentialEncryptionKey),
    demoMode: config.demoMode,
    provider: () => (aiProviderState.ready ? aiProviderState.provider : undefined),
    aiAllowedForBrand,
    // El DM sale por WiWO Talk, no por Metricool: solo manda el interruptor general de envíos.
    canSend: commentDmCanSend,
    // Lectura en vivo de los comentarios de la cuenta (la misma de Comentarios, como mucho cada 10 s).
    refreshComments: async (brand) => {
      if (config.demoMode || !config.security.apiKey) return;
      await app.inject({
        method: "POST",
        url: "/api/sync/live",
        headers: { "content-type": "application/json", "x-api-key": config.security.apiKey },
        payload: { accountId: brand.account.id, surface: "comments" },
      });
    },
    ...(options.wiwoTalkFetch ? { fetchImpl: options.wiwoTalkFetch } : {}),
    // Solo eventos y ids de marca: nunca texto de comentarios ni contactos.
    log: (event, detail) => app.log.info({ event, ...detail }, event),
  });
  app.sacFlow.commentDm = commentDm;

  /**
   * Automatizaciones por palabras clave (Operación SAC → Automatizaciones, server/automations.ts):
   * la lista por marca con cuántas veces respondió cada una, y guardar las de una marca.
   */
  app.get("/api/automations", async (request) => {
    const actor = requireOperation(config, request);
    const catalog = await repository.snapshotCatalog();
    const brands = filterBrandsForActor(actor, catalog.brands)
      .filter((brand) => brand.active && brand.account.active)
      .filter((brand) => brand.account.channels.some((channel) => AGENT_CHANNELS.includes(channel)))
      .sort((left, right) => left.name.localeCompare(right.name, "es"));
    const [saved, connections, interactions] = await Promise.all([
      repository.listBrandAiAgents(),
      commentDm.list(),
      repository.listInteractions(scopedInteractionFilters(actor, catalog.brands, {})),
    ]);
    const agents = new Map(saved.map((agent) => [agent.brandId, agent]));
    const connected = new Set(connections.filter((item) => item.status === "active").map((item) => item.brandId));
    const stats = automationStats(interactions);
    return {
      data: {
        aiReady: aiProviderState.ready,
        brands: brands.map((brand) => {
          const automations = agents.get(brand.id)?.automations ?? [];
          return {
            brandId: brand.id,
            brandName: brand.name,
            channels: AGENT_CHANNELS.filter((channel) => brand.account.channels.includes(channel)),
            aiAllowed: aiAllowedForBrand(brand.id),
            sendsAllowed: brand.account.channels.some((channel) => channel !== "whatsapp" && AGENT_CHANNELS.includes(channel))
              ? aiAgentCanSend()
              : aiAgentCanSend({ channel: "whatsapp" }),
            commentSendsAllowed: commentDmCanSend(),
            commentDmConnected: connected.has(brand.id),
            assistantEnabled: Boolean(agents.get(brand.id)?.enabled),
            automations: automations.map((automation) => ({ ...automation, stats: stats.get(automation.id) ?? { sent: 0, practice: 0 } })),
          };
        }),
      },
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  app.put("/api/brands/:brandId/automations", async (request) => {
    const actor = requireOperation(config, request);
    const { brandId } = brandParamsSchema.parse(request.params);
    const brand = await brandForAgent(actor, brandId);
    const body = brandAutomationsSchema.parse(request.body);
    const usesAi = body.automations.some((item) => item.active && item.action === "ai");
    if (usesAi && !aiAllowedForBrand(brand.id)) {
      throw new ApiError(409, "AI_BRAND_NOT_AUTHORIZED", "Este cliente no está autorizado para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS). Usa un texto fijo o pide que lo autoricen.");
    }
    if (usesAi && !aiProviderState.ready) throw new ApiError(409, "AI_DISABLED", "La IA no está configurada en el servidor. Usa un texto fijo.");
    const ids = new Set<string>();
    for (const item of body.automations) {
      if (ids.has(item.id)) throw new ApiError(422, "AUTOMATION_DUPLICATED", "Hay dos automatizaciones con el mismo identificador.");
      ids.add(item.id);
    }
    const previous = await agentFor(brand);
    const before = new Map((previous.automations ?? []).map((item) => [item.id, item]));
    const at = new Date().toISOString();
    const editable = (item: { name: string; active: boolean; surface: string; channels: string[]; keywords: string[]; action: string; instruction: string; text: string }) =>
      JSON.stringify([item.name, item.active, item.surface, item.channels, item.keywords, item.action, item.instruction, item.text]);
    const automations = body.automations.map((item) => {
      const old = before.get(item.id);
      const changed = !old || editable(old) !== editable(item);
      return {
        ...item,
        // Desde que se activa: nunca responde mensajes anteriores.
        ...(item.active ? { activeSince: old?.active && old.activeSince ? old.activeSince : at } : {}),
        createdAt: old?.createdAt ?? at,
        ...(old?.createdBy || !old ? { createdBy: old?.createdBy ?? actor.displayName } : {}),
        ...(changed ? { updatedAt: at, updatedBy: actor.displayName } : old?.updatedAt ? { updatedAt: old.updatedAt, updatedBy: old.updatedBy } : {}),
      };
    });
    await repository.saveBrandAiAgent({ ...previous, brandId: brand.id, automations });
    request.log.info({ event: "automations_saved", brandId: brand.id, count: automations.length, active: automations.filter((item) => item.active).length, by: actor.userId }, "Automatizaciones guardadas.");
    return { data: { brandId: brand.id, automations }, meta: { ...apiMeta(config), externalWrites: false } };
  });

  registerCommentDmRoutes(app, {
    photoAccess: (brandId) => app.sacFlow.instagramAvatars?.access(brandId),
    service: commentDm,
    requireSupervisorForBrand: async (request, brandId) => {
      const actor = requireOperation(config, request);
      await brandForAgent(actor, brandId);
      return actor;
    },
    isAdmin: (actor) => actor.role === "admin",
    sendsAllowed: commentDmCanSend,
    listBrandsForAdmin: async (request) => {
      const actor = requireRole(config, request, "admin");
      const brands = filterBrandsForActor(actor, (await repository.snapshotCatalog()).brands)
        .filter((brand) => brand.active && brand.account.active)
        .filter((brand) => brand.account.channels.some((channel) => AGENT_META_CHANNELS.includes(channel)))
        .map((brand) => ({ id: brand.id, name: brand.name }))
        .sort((a, b) => a.name.localeCompare(b.name, "es"));
      return { actor, brands };
    },
  });
  commentDm.start();
  app.addHook("onClose", async () => commentDm.stop());

  app.get("/api/ai/availability", async (request) => {
    const actor = requireRole(config, request, "viewer");
    // Apagada (lo habitual en desarrollo) responde sin leer el almacén.
    if (!aiProviderState.ready) {
      return {
        data: { replyDrafts: false, reason: aiProviderState.reason, brandIds: [], accountIds: [], helpAssistant: "guia" as const },
        meta: { ...apiMeta(config), externalWrites: false },
      };
    }
    const allowed = config.ai.brandIds;
    const authorized = filterBrandsForActor(actor, await aiCatalogBrands())
      .filter((brand) => brand.active && brand.account.active && (allowed === "all" || allowed.includes(brand.id)));
    const brandIds = authorized.map((brand) => brand.id);
    const reason = !brandIds.length ? "no_brands" as const : undefined;
    return {
      data: {
        replyDrafts: !reason && actorCan(actor, "inbox.reply"),
        ...(reason ? { reason } : {}),
        provider: aiProviderState.provider.name,
        model: aiProviderState.provider.model,
        brandIds,
        accountIds: authorized.map((brand) => brand.account.id),
        helpAssistant: "ia" as const,
      },
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  /**
   * Recomendación de respuesta con IA para un mensaje entrante, basada en el QA aprobado de la
   * marca. Solo devuelve texto: no guarda borradores, no cambia el caso ni su versión y nunca
   * envía. El agente decide si la usa en el compositor.
   */
  /**
   * Respuestas aprobadas (QA de la marca) que aplican al caso, para insertarlas a mano desde el
   * compositor. No usa IA ni depende de `SAC_FLOW_AI_BRAND_IDS`: es el mismo libro de QA que ya ve
   * el equipo. Nunca escribe nada.
   */
  app.get("/api/interactions/:id/approved-replies", async (request) => {
    const actor = requirePermission(config, request, "inbox.reply");
    const { id } = interactionParamsSchema.parse(request.params);
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    const brand = (await aiCatalogBrands()).find((item) => item.id === interaction.brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");
    return { data: approvedRepliesFor(brand, interaction), meta: { ...apiMeta(config), externalWrites: false } };
  });

  app.post("/api/interactions/:id/ai/draft", async (request) => {
    const actor = requirePermission(config, request, "inbox.reply");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = aiDraftBodySchema.parse(request.body ?? {});
    if (!aiProviderState.ready) {
      throw new ApiError(
        503,
        "AI_NOT_AVAILABLE",
        aiProviderState.reason === "disabled"
          ? "La recomendación con IA está apagada en este servidor."
          : "Falta la clave del proveedor de IA en el servidor.",
      );
    }
    const provider = aiProviderState.provider;
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    if (interaction.direction !== "inbound") {
      throw new ApiError(409, "INVALID_DIRECTION", "Solo se sugieren respuestas a mensajes entrantes.");
    }
    if (!interaction.text?.trim() || isMetricoolContentUnavailable(interaction.text)) {
      throw new ApiError(409, "AI_NO_TEXT", "Este mensaje no tiene texto que la IA pueda leer.");
    }
    const allowed = config.ai.brandIds;
    if (allowed !== "all" && !allowed.includes(interaction.brandId)) {
      throw new ApiError(403, "AI_BRAND_NOT_AUTHORIZED", "Esta marca no está autorizada para usar la IA.");
    }
    const brand = (await aiCatalogBrands()).find((item) => item.id === interaction.brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");

    // La caché se consulta antes de leer el historial: reabrir un caso no agrega lecturas.
    const answers = applicableApprovedAnswers(brand, interaction);
    const guidance = { instruction: body.instruction, currentDraft: body.currentDraft };
    const key = draftCacheKey(interaction, answers, provider, guidance);
    const cached = body.regenerate ? undefined : replyDraftCache.get(key);
    if (cached) {
      return { data: { ...cached, cached: true }, meta: { ...apiMeta(config), externalWrites: false } };
    }
    const history = threadHistory(interaction, await repository.listInteractions({ brandId: brand.id }));

    const startedAt = Date.now();
    try {
      const { draft, usage } = await draftAiReply({ brand, interaction, history, answers, guidance }, provider);
      replyDraftCache.set(key, draft);
      // Solo cifras y ids: el texto del cliente y la sugerencia nunca van al registro.
      request.log.info({
        event: "ai_reply_draft",
        interactionId: interaction.id,
        brandId: brand.id,
        by: actor.userId,
        provider: provider.name,
        model: provider.model,
        sources: draft.fuentes.length,
        warnings: draft.advertencias.length,
        requiresHuman: draft.requiereHumano,
        // Solo si hubo indicación del equipo (desde el orbe); su texto nunca va al registro.
        guided: Boolean(guidance.instruction),
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        ms: Date.now() - startedAt,
      }, "Recomendación de respuesta con IA.");
      return { data: { ...draft, cached: false }, meta: { ...apiMeta(config), externalWrites: false } };
    } catch (error) {
      if (error instanceof ReplyDraftError) {
        request.log.warn({
          event: "ai_reply_draft_failed",
          interactionId: interaction.id,
          code: error.cause instanceof Error && "code" in error.cause ? String((error.cause as { code: unknown }).code) : "invalid_output",
        }, "Falló la recomendación de respuesta con IA.");
        throw new ApiError(502, "AI_DRAFT_FAILED", `${error.message} Puedes reintentar o escribir la respuesta a mano.`);
      }
      throw error;
    }
  });

  // Resumen de la conversación con IA, solo a pedido. Lee el hilo y nunca escribe el caso.
  app.post("/api/interactions/:id/ai/summary", async (request) => {
    const actor = requirePermission(config, request, "inbox.reply");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = aiDraftBodySchema.parse(request.body ?? {});
    if (!aiProviderState.ready) {
      throw new ApiError(
        503,
        "AI_NOT_AVAILABLE",
        aiProviderState.reason === "disabled"
          ? "El resumen con IA no está disponible: la IA está apagada en este servidor."
          : "El resumen con IA no está disponible: falta la clave del proveedor de IA en el servidor.",
      );
    }
    const provider = aiProviderState.provider;
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    const allowed = config.ai.brandIds;
    if (allowed !== "all" && !allowed.includes(interaction.brandId)) {
      throw new ApiError(403, "AI_BRAND_NOT_AUTHORIZED", "El resumen con IA no está disponible: esta marca no está autorizada para usar la IA.");
    }
    const brand = (await aiCatalogBrands()).find((item) => item.id === interaction.brandId);
    if (!brand) throw new ApiError(404, "BRAND_NOT_FOUND", "La marca no existe.");

    const thread = summaryThread(interaction, await repository.listInteractions({ brandId: brand.id }));
    const key = summaryCacheKey(thread, provider);
    const cached = body.regenerate ? undefined : summaryCache.get(key);
    if (cached) return { data: { ...cached, cached: true }, meta: { ...apiMeta(config), externalWrites: false } };

    const startedAt = Date.now();
    try {
      const { summary, usage } = await summarizeConversation({ brand, interaction, thread }, provider);
      summaryCache.set(key, summary);
      // Solo cifras y ids: los mensajes y el resumen nunca van al registro.
      request.log.info({
        event: "ai_conversation_summary",
        interactionId: interaction.id,
        brandId: brand.id,
        by: actor.userId,
        provider: provider.name,
        model: provider.model,
        messages: summary.mensajes,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        ms: Date.now() - startedAt,
      }, "Resumen de conversación con IA.");
      return { data: { ...summary, cached: false }, meta: { ...apiMeta(config), externalWrites: false } };
    } catch (error) {
      if (error instanceof ConversationSummaryError) {
        request.log.warn({ event: "ai_conversation_summary_failed", interactionId: interaction.id }, "Falló el resumen de conversación con IA.");
        throw new ApiError(502, "AI_SUMMARY_FAILED", `${error.message} Puedes reintentar más tarde.`);
      }
      throw error;
    }
  });

  /**
   * Mensajes recibidos del tablero de Clientes: entrantes de clientes visibles entre `from` y `to`
   * (días de Chile, inclusive), por día, cuenta y red. Sin los registros cargados a mano (`planilla`).
   * Mismo acceso que la sección Clientes: `brands.manage` o `metrics.read`.
   */
  /**
   * Smart Display de SAC (Resumen SAC): cuentas activas, mensajes del período por tema y casos
   * críticos abiertos por cuenta. `scope=sac` cuenta solo las cuentas marcadas En SAC (si hay).
   * `period`: `today` (desde la medianoche de Chile), `24h` o `7d`. Ver server/smart-display.ts.
   */
  app.get("/api/stats/smart-display", async (request) => {
    const actor = requireMetricsOrOperation(config, request);
    const query = z.object({
      scope: z.enum(["sac", "all"]).default("sac"),
      period: z.enum(["today", "24h", "7d"]).default("today"),
    }).parse(request.query);
    const snapshot = await repository.snapshotCatalog();
    const visible = filterBrandsForActor(actor, snapshot.brands).filter((brand) => brand.active && brand.account.active);
    const marked = visible.filter((brand) => brand.account.sacChannels?.length);
    const brands = query.scope === "sac" && marked.length ? marked : visible;
    const now = new Date();
    const from = query.period === "today" ? santiagoDayStart(now)
      : new Date(now.getTime() - (query.period === "24h" ? 24 : 7 * 24) * 60 * 60_000);
    const since = new Date(Math.min(from.getTime(), now.getTime() - 7 * 24 * 60 * 60_000));
    const interactions = await repository.listInteractions(scopedInteractionFilters(actor, snapshot.brands, {
      from: since.toISOString(),
      to: now.toISOString(),
      excludeSources: ["planilla"],
    }));
    // Críticos con la regla de la Bandeja y de la alerta (una persona por fila, sin límite de antigüedad).
    const criticalCases = openCriticalCases({
      brands: visible,
      contacts: withoutDisabledWhatsApp(actor, await cachedInboxContacts(operationalInteractionFilters(actor, snapshot.brands, {}))),
    });
    return {
      data: buildSmartDisplay({
        brands,
        allBrands: visible,
        interactions,
        criticalCases,
        // En SAC: solo las redes marcadas, como el tablero de Mensajes recibidos que rota con él.
        ...(query.scope === "sac" && marked.length ? { networkScope: sacNetworkScope(marked) } : {}),
        from,
        to: now,
        now,
      }),
      meta: { ...apiMeta(config), scope: query.scope, period: query.period },
    };
  });

  app.get("/api/stats/messages", async (request) => {
    const actor = requestActor(config, request);
    if (!actorCan(actor, "metrics.read") && !actorCan(actor, "brands.manage") && !canUseOperation(actor)) {
      throw new ApiError(403, "FORBIDDEN", "Tu rol no permite ver las métricas de Clientes.");
    }
    const query = messageVolumeQuerySchema.parse(request.query);
    const snapshot = await repository.snapshotCatalog();
    const brands = filterBrandsForActor(actor, snapshot.brands).filter((brand) => brand.active && brand.account.active);
    const interactions = await repository.listInteractions(scopedInteractionFilters(actor, snapshot.brands, {
      ...santiagoDayRange(query.from, query.to),
      excludeSources: ["planilla"],
    }));
    const rows = messageVolumeRows(interactions, new Set(brands.map((brand) => brand.id)), query.from, query.to);
    return {
      data: { from: query.from, to: query.to, rows, generatedAt: new Date().toISOString() },
      meta: { ...apiMeta(config), excludedSources: ["planilla"] },
    };
  });

  /**
   * Miniatura de una publicación desde la copia que guarda wiwo.sac (post-thumbnails.ts). La
   * primera vez se descarga del último enlace que trajo Metricool; después se sirve guardada,
   * aunque el enlace de Meta ya haya vencido. Sigue el alcance de marcas de quien la pide; si no
   * hay copia ni enlace vigente responde 404 y la web muestra el ícono.
   */
  const thumbnailDownloads = new Map<string, Promise<StoredPostThumbnail | undefined>>();
  /** Miniaturas vencidas: enlace fresco desde la analítica de Metricool (post-image-recovery.ts). */
  const postImageRecovery = metricoolClient
    ? new PostImageRecovery(
      metricoolClient,
      async (brandId) => {
        const brand = (await repository.snapshotCatalog()).brands.find((item) => item.id === brandId);
        return brand ? resolveMetricoolAccount(config, brand.account.id, brand.account.metricool) : undefined;
      },
      Date.now,
      (event, detail) => app.log.info({ event, ...detail }, event),
    )
    : undefined;
  /** Descarga (una sola vez a la vez por clave) y guarda la copia; undefined si no se pudo. */
  const downloadAndStore = (
    key: string,
    brandId: string,
    url: string,
    log: { warn: (obj: object, msg: string) => void },
    accept: (data: Buffer) => boolean = () => true,
  ) => {
    let pending = thumbnailDownloads.get(key);
    if (!pending) {
      pending = (async () => {
        const downloaded = await downloadPostThumbnail(url, options.thumbnailFetcher);
        if (!downloaded || !accept(downloaded.data)) return undefined;
        const record: StoredPostThumbnail = { key, brandId, ...downloaded, fetchedAt: new Date().toISOString() };
        try {
          await repository.savePostThumbnail(record);
        } catch (error) {
          log.warn({ err: error instanceof Error ? error.message : "desconocido" }, "No se pudo guardar la imagen.");
        }
        return record;
      })().finally(() => thumbnailDownloads.delete(key));
      thumbnailDownloads.set(key, pending);
    }
    return pending;
  };
  const sendStoredImage = (reply: FastifyReply, stored: StoredPostThumbnail, maxAge = 604800) => reply
    .header("Cache-Control", `private, max-age=${maxAge}`)
    .header("X-Content-Type-Options", "nosniff")
    .type(stored.contentType)
    .send(stored.data);
  /** Miniaturas de publicaciones y fotos de perfil de quien escribe: misma copia, mismas reglas. */
  const serveRegisteredImage = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = requestActor(config, request);
    const key = String((request.params as { key?: unknown }).key ?? "");
    const notFound = () => new ApiError(404, "THUMBNAIL_NOT_FOUND", "La imagen no está disponible.");
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) throw notFound();
    let stored = await repository.getPostThumbnail(key);
    if (!stored) {
      const known = registeredPostThumbnail(key);
      if (!known || !canAccessBrand(actor, known.brandId)) throw notFound();
      stored = await downloadAndStore(key, known.brandId, known.url, request.log);
      // El enlace de Meta venció antes de guardar la copia: se busca uno fresco en la analítica de
      // Metricool (solo lectura) y se guarda con la misma clave, así sirve en todas las vistas.
      if (!stored && known.post && postImageRecovery?.available) {
        const fresh = await postImageRecovery.find(known.brandId, known.post.network, known.post.postId, known.post.publishedAt)
          .catch(() => undefined);
        if (fresh) {
          stored = await downloadAndStore(key, known.brandId, fresh, request.log);
          if (stored) request.log.info({ event: "post_thumbnail_recovered", network: known.post.network }, "Miniatura recuperada desde Metricool.");
        }
      }
      if (!stored) throw notFound();
    }
    if (!canAccessBrand(actor, stored.brandId)) throw notFound();
    return sendStoredImage(reply, stored);
  };
  app.get("/api/media/post-thumbnail/:key", serveRegisteredImage);
  /**
   * Foto de perfil de quien escribe (`imageProfileUrl` del participante en Metricool), con la
   * clave por persona que entrega `customerAvatarUrl` en los contactos de la bandeja.
   */
  app.get("/api/media/image/:key", serveRegisteredImage);

  // Metricool no trae la foto de quien escribe por Instagram: se toma de WiWO Talk (solo lectura) y
  // se guarda la copia con la misma clave por persona.
  const instagramAvatars = new InstagramAvatarSync({
    repository,
    connections: () => commentDm.list(),
    client: (connection) => commentDm.client(connection),
    store: async ({ accountId, contactKey, brandId }, url) => Boolean(await downloadAndStore(
      contactAvatarKey(accountId, contactKey), brandId, url, app.log, (data) => !isDefaultProfilePicture(data),
    )),
    log: (event, detail) => app.log.info({ event, ...detail }, event),
  });
  app.sacFlow.instagramAvatars = instagramAvatars;
  if (!config.demoMode) instagramAvatars.start();
  app.addHook("onClose", async () => instagramAvatars.stop());

  /**
   * Foto de perfil de la marca: el campo `picture` del catálogo de marcas de Metricool (lectura),
   * guardada como las miniaturas y renovada cada 7 días. El catálogo se lee como mucho una vez
   * cada 6 horas. Sin copia ni foto, 404 y la web muestra las iniciales.
   */
  const BRAND_PICTURE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
  const BRAND_CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
  let brandCatalog: { at: number; pictures: Promise<Map<string, string[]>> } | undefined;
  /** Enlaces que resultaron ser la silueta genérica: no se vuelven a descargar. */
  const defaultBrandPictures = new Set<string>();
  const brandCatalogPictures = () => {
    if (brandCatalog && Date.now() - brandCatalog.at < BRAND_CATALOG_TTL_MS) return brandCatalog.pictures;
    defaultBrandPictures.clear();
    const userId = config.metricool.userId
      || config.metricool.fallbackAccount?.userId
      || Object.values(config.metricool.accounts)[0]?.userId;
    const pictures = (async () => {
      // Por cuenta, los enlaces a probar en orden: la foto del catálogo y, de respaldo, la foto
      // pública de su página de Facebook (Metricool guarda a veces enlaces de Facebook ya vencidos).
      const map = new Map<string, string[]>();
      if (!userId || !metricoolClient?.listBrands) return map;
      for (const brand of normalizeDiscoveredBrands(await metricoolClient.listBrands(userId))) {
        const candidates: string[] = [];
        if (isCacheableThumbnailUrl(brand.pictureUrl)) candidates.push(largeProfilePictureUrl(brand.pictureUrl));
        if (brand.facebookPageId) {
          const page = largeProfilePictureUrl(`https://graph.facebook.com/${brand.facebookPageId}/picture`);
          if (!candidates.includes(page)) candidates.push(page);
        }
        if (candidates.length) map.set(brand.blogId, candidates);
      }
      return map;
    })();
    const entry = { at: Date.now(), pictures };
    brandCatalog = entry;
    // Si la lectura falla no se guarda el error: se reintenta en la próxima petición.
    pictures.catch(() => { if (brandCatalog === entry) brandCatalog = undefined; });
    return pictures;
  };
  app.get("/api/media/brand-picture/:brandId", async (request, reply) => {
    const actor = requestActor(config, request);
    const brandId = String((request.params as { brandId?: unknown }).brandId ?? "");
    const notFound = () => new ApiError(404, "BRAND_PICTURE_NOT_FOUND", "La foto de esta cuenta no está disponible.");
    if (!brandId || brandId.length > 128 || !canAccessBrand(actor, brandId)) throw notFound();
    const key = brandPictureKey(brandId);
    const saved = await repository.getPostThumbnail(key);
    // Una copia de la silueta genérica (guardada antes de reconocerla) no cuenta como foto.
    const stored = saved && !isDefaultProfilePicture(saved.data) ? saved : undefined;
    const fresh = stored && Date.now() - Date.parse(stored.fetchedAt) < BRAND_PICTURE_MAX_AGE_MS;
    if (stored && fresh) return sendStoredImage(reply, stored, 86400);
    let refreshed: StoredPostThumbnail | undefined;
    if (!config.demoMode) {
      try {
        const snapshot = await repository.snapshotCatalog();
        const brand = snapshot.brands.find((item) => item.id === brandId);
        const blogId = brand ? resolveMetricoolAccount(config, brand.account.id, brand.account.metricool)?.blogId : undefined;
        const candidates = blogId ? (await brandCatalogPictures()).get(blogId) ?? [] : [];
        for (const url of candidates) {
          if (defaultBrandPictures.has(url)) continue;
          refreshed = await downloadAndStore(key, brandId, url, request.log, (data) => {
            if (!isDefaultProfilePicture(data)) return true;
            defaultBrandPictures.add(url);
            return false;
          });
          if (refreshed) break;
        }
      } catch (error) {
        request.log.warn({ err: error instanceof Error ? error.message : "desconocido" }, "No se pudo leer la foto de la cuenta.");
      }
    }
    const image = refreshed ?? stored;
    if (!image) throw notFound();
    return sendStoredImage(reply, image, 86400);
  });

  app.get("/api/stats/summary", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const filters = interactionFiltersSchema.parse(request.query);
    assertDateRange(filters.from, filters.to);
    const snapshot = await repository.snapshotCatalog();
    const scopedFilters = operationalInteractionFilters(actor, snapshot.brands, filters);
    return { data: await repository.stats(scopedFilters), meta: apiMeta(config) };
  });

  app.get("/api/workflow", async (request) => {
    requireRole(config, request, "viewer");
    return {
      data: await repository.getWorkflow(),
      meta: apiMeta(config),
    };
  });

  app.get("/api/workflow/versions", async (request) => {
    requireRole(config, request, "viewer");
    const store = await repository.snapshotCatalog();
    return {
      data: [...store.workflowVersions].sort((left, right) => right.version - left.version),
      meta: { ...apiMeta(config), count: store.workflowVersions.length },
    };
  });

  app.post("/api/workflow/validate", async (request) => {
    requireRole(config, request, "viewer");
    const workflow = await repository.getWorkflow();
    return { data: validateWorkflow(workflow), meta: apiMeta(config) };
  });

  app.put("/api/workflow", async (request) => {
    const parsed = workflowUpdateSchema.parse(request.body);
    const actor = parsed.autoReplyEnabled === true
      ? requireRole(config, request, "admin")
      : requirePermission(config, request, "workflow.edit");
    const { confirmAutoReply: _confirmation, ...patch } = parsed;
    if (patch.requireHumanFor) {
      patch.requireHumanFor = ensureMandatoryHumanReviewCategories(patch.requireHumanFor);
    }
    const snapshot = await repository.snapshotCatalog();
    if (actor.role !== "admin" && widensAutoReply(snapshot.workflow, { ...snapshot.workflow, ...patch })) {
      throw new ApiError(403, "ADMIN_REQUIRED", "Solo un admin puede activar o ampliar el envío automático (cuentas o confianza mínima).");
    }
    if (patch.autoReplyAccountIds) {
      const validIds = new Set(snapshot.brands.map((brand) => brand.account.id));
      const unknown = patch.autoReplyAccountIds.filter((id) => !validIds.has(id));
      if (unknown.length) {
        throw new ApiError(400, "UNKNOWN_ACCOUNTS", "La allowlist contiene cuentas desconocidas.", { accountIds: unknown });
      }
      for (const accountId of patch.autoReplyAccountIds) assertAccountAccess(actor, snapshot.brands, accountId);
    }
    if (!config.demoMode && patch.autoReplyEnabled === true) {
      const allowlist = patch.autoReplyAccountIds || snapshot.workflow.autoReplyAccountIds;
      if (!parsed.confirmAutoReply || !allowlist.length) {
        throw new ApiError(
          409,
          "AUTO_REPLY_CONFIRMATION_REQUIRED",
          "En modo live debe confirmar el autoenvío y seleccionar al menos una cuenta.",
        );
      }
    }
    const workflow = await repository.mutateCatalog((store) => {
      const now = new Date().toISOString();
      const nextVersion = store.workflow.version + 1;
      const next = {
        ...store.workflow,
        ...patch,
        id: store.workflow.id,
        version: nextVersion,
        updatedAt: now,
      };
      store.workflow = next;
      store.workflowVersions.forEach((item) => {
        if (item.status === "draft") item.status = "archived";
      });
      const version: WorkflowVersion = {
        id: `${next.id}-v${nextVersion}`,
        workflowId: next.id,
        version: nextVersion,
        status: "draft",
        snapshot: structuredClone(next),
        createdAt: now,
        createdBy: actor.userId,
        changeNote: "Cambios guardados desde el editor.",
      };
      store.workflowVersions.unshift(version);
      store.workflowVersions = store.workflowVersions.slice(0, 50);
      return next;
    });
    const validation = validateWorkflow(workflow);
    return {
      data: workflow,
      meta: {
        ...apiMeta(config),
        validation,
        publicationRequired: workflow.version !== workflow.publishedVersion,
        warning: workflow.autoReplyEnabled
          ? "El autoenvío solo aplica a cuentas allowlisted y nunca evita los guardrails."
          : undefined,
      },
    };
  });

  app.post("/api/workflow/publish", async (request) => {
    const actor = requirePermission(config, request, "workflow.publish");
    const body = workflowPublishSchema.parse(request.body ?? {});
    const current = await repository.getWorkflow();
    const validation = validateWorkflow(current);
    if (!validation.valid) {
      throw new ApiError(409, "WORKFLOW_INVALID", "El workflow tiene errores y no puede publicarse.", validation);
    }
    if (!config.demoMode && current.autoReplyEnabled && !body.confirmAutoReply) {
      throw new ApiError(409, "AUTO_REPLY_CONFIRMATION_REQUIRED", "Confirme expresamente el autoenvío antes de publicar.");
    }
    if (actor.role !== "admin") {
      const published = (await repository.snapshotCatalog()).workflowVersions.find((item) => item.status === "published")?.snapshot;
      if (widensAutoReply(published, current)) {
        throw new ApiError(403, "ADMIN_REQUIRED", "Esta versión activa o amplía el envío automático: solo un admin puede publicarla.");
      }
    }
    const workflow = await repository.mutateCatalog((store) => {
      const now = new Date().toISOString();
      store.workflow.publishedVersion = store.workflow.version;
      store.workflow.publishedAt = now;
      store.workflow.publishedBy = actor.userId;
      store.workflow.updatedAt = now;
      store.workflowVersions.forEach((item) => {
        if (item.status === "published") item.status = "archived";
        if (item.version === store.workflow.version) {
          item.status = "published";
          item.changeNote = body.changeNote ?? item.changeNote;
          item.snapshot = structuredClone(store.workflow);
        }
      });
      return store.workflow;
    });
    return { data: workflow, meta: { ...apiMeta(config), validation, published: true } };
  });

  app.post("/api/workflow/rollback", async (request) => {
    const actor = requirePermission(config, request, "workflow.publish");
    const body = workflowRollbackSchema.parse(request.body);
    const workflow = await repository.mutateCatalog((store) => {
      const source = store.workflowVersions.find((item) => item.version === body.version);
      if (!source) throw new ApiError(404, "WORKFLOW_VERSION_NOT_FOUND", "La versión solicitada no existe.");
      const now = new Date().toISOString();
      const nextVersion = store.workflow.version + 1;
      if (actor.role !== "admin" && widensAutoReply(store.workflow, source.snapshot)) {
        throw new ApiError(403, "ADMIN_REQUIRED", "Esa versión tenía el envío automático más amplio: solo un admin puede restaurarla.");
      }
      const restored = {
        ...structuredClone(source.snapshot),
        version: nextVersion,
        publishedVersion: store.workflow.publishedVersion,
        publishedAt: store.workflow.publishedAt,
        publishedBy: store.workflow.publishedBy,
        updatedAt: now,
      };
      store.workflowVersions.forEach((item) => {
        if (item.status === "draft") item.status = "archived";
      });
      store.workflow = restored;
      store.workflowVersions.unshift({
        id: `${restored.id}-v${nextVersion}`,
        workflowId: restored.id,
        version: nextVersion,
        status: "draft",
        snapshot: structuredClone(restored),
        createdAt: now,
        createdBy: actor.userId,
        changeNote: body.changeNote ?? `Rollback preparado desde la versión ${body.version}.`,
      });
      return restored;
    });
    return {
      data: workflow,
      meta: { ...apiMeta(config), restoredFrom: body.version, publicationRequired: true, validation: validateWorkflow(workflow) },
    };
  });

  app.post("/api/workflow/run", async (request, reply) => {
    const actor = requirePermission(config, request, "automations.run");
    const body = workflowRunSchema.parse(request.body ?? {});
    const key = idempotencyKey(request.headers as Record<string, unknown>);
    const hash = requestHash(body);
    if (await replayIdempotent(repository, "workflow-run", key, hash, reply)) return reply;
    const store = await repository.snapshot();
    const brands = selectBrandsForActor(actor, store.brands, body.accountIds);
    const run = simulateWorkflow(
      store,
      brands.map((brand) => brand.account.id),
      body.sampleSize,
      config.demoMode,
      config.operations.outboundSendsDisabled,
    );
    run.requestedBy = actor.userId;
    await repository.recordRun(run);
    const response = {
      data: run,
      meta: { ...apiMeta(config), simulated: true, externalWrites: false },
    };
    await rememberIdempotent(repository, "workflow-run", key, hash, 200, response);
    return response;
  });

  app.post("/api/sac/protocol/evaluate", async (request, reply) => {
    const actor = requirePermission(config, request, "inbox.triage");
    const body = sacProtocolRunSchema.parse(request.body ?? {});
    const key = config.demoMode
      ? idempotencyKey(request.headers as Record<string, unknown>)
      : requireIdempotencyKey(request.headers as Record<string, unknown>, "La evaluación del protocolo SAC");
    const hash = requestHash(body);
    if (await replayIdempotent(
      repository,
      "sac-protocol-evaluate",
      key,
      hash,
      reply,
      sanitizeSacProtocolResponse,
    )) return reply;
    let snapshot = await repository.snapshot();
    const brands = selectBrandsForActor(actor, snapshot.brands, body.accountIds);
    const allowedAccountIds = new Set(brands.map((brand) => brand.account.id));
    const reconciledTeamResponses = await reconcileDetectedTeamResponses(repository, [...allowedAccountIds]);
    if (reconciledTeamResponses) snapshot = await repository.snapshot();
    const requestedIds = body.interactionIds ? new Set(body.interactionIds) : undefined;
    const candidates = snapshot.interactions
      .filter((interaction) => allowedAccountIds.has(interaction.accountId))
      .filter((interaction) => !requestedIds || requestedIds.has(interaction.id))
      .filter((interaction) => interaction.direction === "inbound")
      .filter((interaction) => ["new", "pending", "drafted", "escalated"].includes(interaction.status))
      .filter((interaction) => body.force || !interaction.automation)
      .slice(0, body.limit);
    if (requestedIds) {
      const visibleRequested = new Set(candidates.map((interaction) => interaction.id));
      const inaccessible = [...requestedIds].filter((id) => {
        const interaction = snapshot.interactions.find((item) => item.id === id);
        return interaction && !allowedAccountIds.has(interaction.accountId);
      });
      if (inaccessible.length) {
        throw new ApiError(403, "BRAND_ACCESS_DENIED", "Una o más interacciones no pertenecen al alcance del actor.");
      }
      if (body.force && [...requestedIds].some((id) => !visibleRequested.has(id))) {
        throw new ApiError(422, "INTERACTION_NOT_ELIGIBLE", "Una o más interacciones no pueden pasar por el protocolo SAC.");
      }
    }
    const protocol = candidates.length
      ? await repository.mutateInteractions(candidates.map((interaction) => interaction.id), (store) => processSacInteractions(
          store,
          candidates.map((interaction) => interaction.id),
          sacAutomationOptions(config),
        ))
      : {
          interactions: [] as Interaction[],
          evaluated: 0,
          drafted: 0,
          escalated: 0,
          autoReplyCandidates: 0,
          queuedAutoReplies: 0,
          quarantined: 0,
        };
    const queued = protocol.queuedAutoReplies
      ? await queueEligibleAutoReplies(
          repository,
          protocol.interactions,
          { userId: actor.userId, displayName: actor.displayName },
          `protocol:${request.id}`,
          snapshot.workflow.publishedVersion,
          config.operations.autoReplyMaxPending,
        )
      : {
          eligible: 0,
          created: 0,
          alreadyPresent: 0,
          skippedCapacity: 0,
          pendingBefore: 0,
          maxPending: config.operations.autoReplyMaxPending,
        };
    const { interactions: _interactions, ...protocolSummary } = protocol;
    const response = {
      data: {
        ...protocolSummary,
        reconciledTeamResponses,
        queuedAutoReplies: queued.created,
        queueSkippedCapacity: queued.skippedCapacity,
      },
      meta: {
        ...apiMeta(config),
        externalWrites: false,
        localWrites: protocol.evaluated > 0 || reconciledTeamResponses > 0,
        outboundSendsDisabled: config.operations.outboundSendsDisabled,
        autoReplyDispatchMode: config.operations.autoReplyDispatchMode,
        queuedAutoReplies: queued.created,
        queueSkippedCapacity: queued.skippedCapacity,
        autoReplyMaxPending: config.operations.autoReplyMaxPending,
      },
    };
    await rememberIdempotent(repository, "sac-protocol-evaluate", key, hash, 200, response);
    return response;
  });

  /**
   * Lectura en vivo de la cuenta que alguien tiene abierta en Gestión DMs/comentarios: solo esa
   * superficie y sin detectar plataformas, así tarda un par de segundos. No espera ni bloquea
   * la sincronización completa, no deja un run en el historial y corre como mucho una vez cada
   * 10 s por cuenta y superficie aunque la miren varias personas. Solo lee Metricool.
   */
  const LIVE_SYNC_MIN_INTERVAL_MS = 10_000;
  /**
   * Ventana de lo que procesa la lectura en vivo: lo nuevo es reciente por definición, y lo
   * anterior lo cubre la sincronización completa del worker cada pocos minutos. Así cada lectura
   * guarda unas pocas filas en vez de revisar el historial entero de la cuenta.
   */
  const LIVE_SYNC_WINDOW_MS = 6 * 60 * 60_000;
  const liveSyncs = new Map<string, { at: number; running: boolean }>();
  app.post("/api/sync/live", async (request) => {
    const actor = requirePermission(config, request, "sync.run");
    const body = liveSyncSchema.parse(request.body);
    const key = `${body.accountId}|${body.surface}`;
    const previous = liveSyncs.get(key);
    const now = Date.now();
    if (previous && (previous.running || now - previous.at < LIVE_SYNC_MIN_INTERVAL_MS)) {
      unchangedRequests.add(request);
      return {
        data: { skipped: true, reason: previous.running ? "in_progress" : "recent", lastAt: new Date(previous.at).toISOString(), created: 0 },
        meta: { ...apiMeta(config), externalWrites: false },
      };
    }
    liveSyncs.set(key, { at: now, running: true });
    try {
      const result = await executeSync(
        config,
        repository,
        metricoolClient,
        actor,
        { accountIds: [body.accountId], limit: 5_000, since: new Date(now - LIVE_SYNC_WINDOW_MS).toISOString() },
        undefined,
        [],
        { surfaces: [body.surface], detectChannels: false, recordRun: false, lightweight: true },
      );
      const { created, replied, errors } = result.run.totals;
      if (!created && !replied) unchangedRequests.add(request);
      return {
        data: { skipped: false, created, replied, errors, checkedAt: new Date().toISOString() },
        meta: { ...apiMeta(config), externalWrites: false },
      };
    } finally {
      // El intervalo cuenta desde el inicio de la lectura: con lecturas de unos segundos, el
      // ritmo de 15 s del navegador no se salta una de cada dos.
      liveSyncs.set(key, { at: now, running: false });
    }
  });

  app.post("/api/sync", async (request, reply) => {
    const actor = requirePermission(config, request, "sync.run");
    const body = syncSchema.parse(request.body ?? {});
    const key = config.demoMode
      ? idempotencyKey(request.headers as Record<string, unknown>)
      : requireIdempotencyKey(request.headers as Record<string, unknown>, "La sincronización");
    const hash = requestHash(body);
    if (syncInProgress) {
      throw new ApiError(
        409,
        "SYNC_IN_PROGRESS",
        "Ya hay una sincronización de la bandeja en curso. Intente nuevamente cuando finalice.",
      );
    }
    syncInProgress = true;
    try {
      if (await replayIdempotent(repository, "sync", key, hash, reply, sanitizeSyncResponse)) return reply;
      // Solo una sincronización de portafolio completo descubre marcas nuevas.
      const autoLink = actor.brandIds === "all"
        ? await autoLinkMetricoolCatalog(config, repository, metricoolClient)
        : null;
      let syncBody = body;
      if (!config.demoMode && body.accountIds?.length) {
        // Una pestaña abierta desde antes puede pedir cuentas de ejemplo ya retiradas (al
        // arrancar o en este ciclo): se quitan del pedido en vez de rechazarlo.
        const catalog = await repository.snapshotCatalog();
        const retiredIds = new Set([
          ...(autoLink?.retired ?? []).map((brand) => brand.accountId),
          ...catalog.brands
            .filter((brand) => DEMO_SEED_BRAND_IDS.has(brand.id) && !brand.active)
            .map((brand) => brand.account.id),
        ]);
        syncBody = {
          ...body,
          accountIds: [
            ...body.accountIds.filter((id) => !retiredIds.has(id)),
            ...(autoLink?.created ?? []).map((brand) => brand.accountId),
          ],
        };
      }
      const result = await executeSync(config, repository, metricoolClient, actor, syncBody, undefined, autoLink?.audit ?? []);
      inboxContactsCache.clear();
      const response = {
        data: publicSyncResult(result),
        meta: { ...apiMeta(config), externalWrites: false },
      };
      await rememberIdempotent(repository, "sync", key, hash, 200, response);
      return response;
    } finally {
      syncInProgress = false;
    }
  });

  app.get("/api/executions", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const query = executionListQuerySchema.parse(request.query);
    const [store, runs] = await Promise.all([repository.snapshotCatalog(), repository.listRuns()]);
    const allowedAccounts = actor.brandIds === "all"
      ? undefined
      : new Set(store.brands.filter((brand) => actor.brandIds.includes(brand.id)).map((brand) => brand.account.id));
    const filtered = runs
      .filter((run) => !query.kind || run.kind === query.kind)
      .filter((run) => !query.status || run.status === query.status)
      .filter((run) => !allowedAccounts || run.accountIds.every((accountId) => allowedAccounts.has(accountId)));
    const start = (query.page - 1) * query.pageSize;
    return {
      data: filtered.slice(start, start + query.pageSize),
      meta: { ...apiMeta(config), page: query.page, pageSize: query.pageSize, total: filtered.length },
    };
  });

  app.get("/api/executions/:id", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { id } = executionParamsSchema.parse(request.params);
    const [store, runs] = await Promise.all([repository.snapshotCatalog(), repository.listRuns()]);
    const run = runs.find((item) => item.id === id);
    if (!run) throw new ApiError(404, "EXECUTION_NOT_FOUND", "La ejecución no existe.");
    const visibleAccounts = new Set(selectBrandsForActor(actor, store.brands).map((brand) => brand.account.id));
    if (!run.accountIds.every((accountId) => visibleAccounts.has(accountId))) {
      throw new ApiError(403, "BRAND_SCOPE_FORBIDDEN", "La ejecución contiene cuentas fuera de su alcance.");
    }
    return { data: run, meta: apiMeta(config) };
  });

  app.post("/api/executions/:id/retry", async (request, reply) => {
    const actor = requirePermission(config, request, "automations.run");
    const { id } = executionParamsSchema.parse(request.params);
    const key = config.demoMode
      ? idempotencyKey(request.headers as Record<string, unknown>)
      : requireIdempotencyKey(request.headers as Record<string, unknown>, "El reintento");
    const hash = requestHash({ executionId: id });
    if (await replayIdempotent(
      repository,
      `execution-retry:${id}`,
      key,
      hash,
      reply,
      sanitizeSyncResponse,
    )) return reply;
    const [catalog, runs] = await Promise.all([repository.snapshotCatalog(), repository.listRuns()]);
    const previous = runs.find((item) => item.id === id);
    if (!previous) throw new ApiError(404, "EXECUTION_NOT_FOUND", "La ejecución no existe.");
    const brands = selectBrandsForActor(actor, catalog.brands, previous.accountIds);
    let data: WorkflowRun | { run: WorkflowRun; newInteractions: number };
    if (previous.kind === "simulation") {
      // Solo la simulación necesita las interacciones; reintentar una sync no las lee aquí.
      const run = simulateWorkflow(
        await repository.snapshot(),
        brands.map((brand) => brand.account.id),
        Math.max(1, previous.totals.fetched || 25),
        config.demoMode,
        config.operations.outboundSendsDisabled,
      );
      run.retryOf = previous.id;
      run.requestedBy = actor.userId;
      await repository.recordRun(run);
      data = run;
    } else {
      data = publicSyncResult(await executeSync(config, repository, metricoolClient, actor, {
        accountIds: previous.accountIds,
        limit: 100,
      }, previous.id));
    }
    const response = { data, meta: { ...apiMeta(config), retryOf: previous.id } };
    await rememberIdempotent(repository, `execution-retry:${id}`, key, hash, 200, response);
    return response;
  });

  app.get("/api/jobs", async (request) => {
    requirePermission(config, request, "metrics.read");
    const query = jobListQuerySchema.parse(request.query);
    const jobs = await repository.listJobs(query.status);
    return { data: jobs, meta: { ...apiMeta(config), count: jobs.length } };
  });

  app.post("/api/jobs/:id/retry", async (request, reply) => {
    requireRole(config, request, "admin");
    const { id } = jobParamsSchema.parse(request.params);
    const key = config.demoMode
      ? idempotencyKey(request.headers as Record<string, unknown>)
      : requireIdempotencyKey(request.headers as Record<string, unknown>, "El reintento del job");
    const hash = requestHash({ jobId: id });
    if (await replayIdempotent(repository, `job-retry:${id}`, key, hash, reply)) return reply;
    const job = await repository.retryJob(id);
    if (!job) throw new ApiError(409, "JOB_NOT_RETRYABLE", "El job no existe o no está en estado dead/retry.");
    const response = { data: job, meta: { ...apiMeta(config), requeued: true } };
    await rememberIdempotent(repository, `job-retry:${id}`, key, hash, 200, response);
    return response;
  });

  app.post("/api/interactions/:id/reply", async (request, reply) => {
    const actor = requirePermission(config, request, "inbox.reply");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = replySchema.parse(request.body);
    const key = !config.demoMode && body.mode === "send" && !config.operations.outboundSendsDisabled
      ? requireIdempotencyKey(request.headers as Record<string, unknown>, "El envío de respuestas")
      : idempotencyKey(request.headers as Record<string, unknown>);
    const hash = requestHash({ id, ...body });
    if (body.mode === "draft" && await replayIdempotent(
      repository,
      `reply:${id}`,
      key,
      hash,
      reply,
      sanitizeReplyResponse,
    )) return reply;
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    assertInteractionVersion(interaction, body.expectedVersion);
    if (interaction.direction !== "inbound") {
      throw new ApiError(409, "INVALID_DIRECTION", "Solo se puede responder a interacciones entrantes.");
    }
    // Solo cuenta si fue el último cambio de estado: una persona pudo reabrir el caso después.
    const lastStatusChange = [...interaction.audit].reverse().find((entry) => entry.action === "status_changed");
    const answeredByDetectedTeamResponse = lastStatusChange?.metadata?.reason === "OUTBOUND_MESSAGE_DETECTED";
    // Un borrador sobre un caso respondido o resuelto lo devolvería a "borrador", borraría el
    // registro de lo enviado y abriría la puerta a una segunda respuesta al cliente.
    if (body.mode === "draft" && (answeredByDetectedTeamResponse || ["replied", "resolved"].includes(interaction.status))) {
      throw new ApiError(409, "CASE_ALREADY_CLOSED", "La interacción ya fue respondida o cerrada.");
    }
    // La clave interna del worker no es una persona: no puede declarar aprobación humana (que
    // salta las reglas de casos sensibles y del protocolo automático).
    if (body.approvedByHuman && actor.source === "service") {
      throw new ApiError(403, "HUMAN_APPROVAL_REQUIRED", "La aprobación humana solo puede darla una persona con sesión iniciada.");
    }
    const store = await repository.snapshot();
    const brand = store.brands.find((item) => item.id === interaction.brandId);
    if (!brand) throw new ApiError(409, "BRAND_NOT_FOUND", "La marca asociada ya no existe.");
    const confidence = body.confidence ?? interaction.confidence;
    // Asistente IA de la marca: solo el actor de servicio, solo DMs de Instagram/Facebook de una
    // marca con el asistente encendido, y nunca un caso delicado (sin la regla de claridad del tema:
    // la IA entiende el mensaje; si no sabe, se lo pasa a una persona antes de llegar aquí).
    const agentSend = body.aiAgent === true;
    // Aviso fijo al pasar un caso al equipo (traspaso o pedido de datos): puede salir aunque el caso
    // sea delicado, porque no lo escribe la IA y el caso igual queda para una persona.
    let agentNotice = false;
    let agentAssignedFallback = false;
    if (body.aiAgentNotice && !agentSend) {
      throw new ApiError(422, "AI_AGENT_NOTICE_INVALID", "El aviso del asistente solo lo envía el asistente IA.");
    }
    if (agentSend) {
      if (actor.source !== "service" || body.approvedByHuman) {
        throw new ApiError(403, "AI_AGENT_SERVICE_ONLY", "Solo el asistente IA interno puede enviar como asistente.");
      }
      const agent = (await repository.listBrandAiAgents()).find((item) => item.brandId === interaction.brandId);
      // Una automatización activa de mensajes directos también puede enviar, aunque el asistente esté apagado.
      const automation = body.aiAutomationId
        ? (agent?.automations ?? []).find((item) => item.id === body.aiAutomationId && item.active && item.surface === "dm" && item.channels.includes(interaction.channel))
        : undefined;
      const allowed = Boolean(automation) || Boolean(agent?.enabled && agent.channels.includes(interaction.channel));
      if (!agent || !allowed || interaction.type !== "dm" || !AGENT_CHANNELS.includes(interaction.channel)
        || !agentWhatsAppAllowed(interaction)) {
        throw new ApiError(409, "AI_AGENT_NOT_ENABLED", "El asistente IA no está encendido para esta conversación.");
      }
      if (body.aiAgentNotice) {
        if (!agentNoticeTexts(agent).includes(body.text.trim())) {
          throw new ApiError(422, "AI_AGENT_NOTICE_INVALID", "El aviso no coincide con los mensajes fijos del asistente.");
        }
        agentNotice = true;
      }
      agentAssignedFallback = assignedFallbackReached(interaction, agent, Date.now(), store.workflow);
    }
    const sensitive = agentSend
      ? !agentNotice && sensitiveForAgent(interaction, store.workflow)
      : requiresHumanReview(interaction, store.workflow, confidence);
    let updatedAfterDelivery: Interaction | undefined;
    let replyDeliveryId: string | undefined;
    let replyDeliveryStatus: "sent" | "demo_simulated" | "queued" | undefined;
    let liveCredentials: MetricoolAccountReference | undefined;
    // WhatsApp no pasa por Metricool: con un número vinculado la API deja la entrega en cola y el
    // worker la envía; con WiWO Talk la API la envía a HighLevel en la misma solicitud.
    const isWhatsApp = interaction.channel === "whatsapp";
    const talkReference = isWhatsApp && interaction.metricoolRef?.whatsapp?.provider === "wiwo_talk"
      ? interaction.metricoolRef.whatsapp
      : undefined;
    const whatsappQueued = isWhatsApp && !talkReference && !config.demoMode;
    const talkLive = Boolean(talkReference) && !config.demoMode;
    if ((body.attachmentKey || body.quote) && !isWhatsApp) {
      throw new ApiError(422, "WHATSAPP_ONLY_OPTION", "Los adjuntos y las citas solo están disponibles en WhatsApp.");
    }
    if ((body.attachmentKey || body.quote) && talkReference) {
      throw new ApiError(422, "WIWO_TALK_TEXT_ONLY", "Por WiWO Talk, por ahora, solo se responde con texto.");
    }

    if (body.mode === "send") {
      // WhatsApp (live) tiene su propio cortacorriente: los de Metricool no lo abren ni lo
      // cierran, así se puede probar WhatsApp sin habilitar respuestas a Metricool.
      if (whatsappQueued || talkLive) {
        // WhatsApp se habilita por persona en la base (Usuarios y roles), no por variable de entorno.
        if (actor.whatsappEnabled === false) {
          throw new ApiError(
            403,
            "WHATSAPP_DISABLED_FOR_USER",
            "Un admin principal te desactivó WhatsApp; solo puedes guardar borradores.",
          );
        }
      } else if (config.operations.outboundSendsDisabled) {
        throw new ApiError(
          423,
          "OUTBOUND_SENDS_DISABLED",
          "El cortacorriente de envíos está activo; solo se pueden guardar borradores.",
        );
      }
      // El asistente IA de la marca puede responder WhatsApp de WiWO Talk (pedido del usuario,
      // diciembre 2026), respetando el interruptor general de envíos; nada más envía solo.
      if (agentSend && talkReference && config.operations.outboundSendsDisabled) {
        throw new ApiError(423, "OUTBOUND_SENDS_DISABLED", "El cortacorriente de envíos está activo; solo se pueden guardar borradores.");
      }
      if (isWhatsApp && !(agentSend && talkReference) && (!body.approvedByHuman || actor.source === "service")) {
        throw new ApiError(
          409,
          "WHATSAPP_HUMAN_ONLY",
          "WhatsApp no tiene envío automático: cada respuesta la aprueba y envía una persona.",
        );
      }
      if (!config.demoMode && !whatsappQueued && !talkLive) {
        if (body.approvedByHuman && !config.operations.manualRepliesEnabled) {
          throw new ApiError(
            423,
            "MANUAL_REPLIES_DISABLED",
            "Las respuestas manuales reales están desactivadas en este entorno.",
          );
        }
        if (!body.approvedByHuman && config.operations.metricoolMutationsDisabled) {
          throw new ApiError(
            423,
            "METRICOOL_MUTATIONS_DISABLED",
            "Las mutaciones automáticas de Metricool están bloqueadas por el protocolo de desarrollo.",
          );
        }
      }
      // Un DM es un chat siempre abierto (pedido del usuario, noviembre 2026): respondido o
      // resuelto, una persona puede seguir escribiendo; es otro mensaje a la misma conversación,
      // pedido a propósito (`followUp`) y confirmado por ella. Un comentario recibe una sola respuesta.
      const followUpAllowed = body.followUp
        && body.approvedByHuman
        && interaction.type === "dm"
        && ["replied", "resolved"].includes(interaction.status);
      if (["replied", "resolved"].includes(interaction.status) && !followUpAllowed) {
        throw new ApiError(409, "CASE_ALREADY_CLOSED", "La interacción ya fue respondida o cerrada.");
      }
      const accountAllowlisted = store.workflow.autoReplyAccountIds.includes(interaction.accountId);
      const workflowPublished = store.workflow.version === store.workflow.publishedVersion;
      const currentAssessment = evaluateSacInteraction(interaction, store, {
        outboundSendsDisabled: false,
        autoSendInfrastructureReady: true,
      });
      const autoSendAllowed = agentSend
        // El asistente IA tiene sus propias reglas (server/ai-agent.ts); aquí solo se exige que el
        // caso siga abierto, sin responsable y no sea delicado.
        ? !sensitive && ["new", "pending", "drafted"].includes(interaction.status)
          && (!interaction.assignedTo || agentNotice || agentAssignedFallback)
        : store.workflow.autoReplyEnabled
          && accountAllowlisted
          && !sensitive
          && workflowPublished
          && ["new", "pending", "drafted"].includes(interaction.status)
          && !interaction.assignedTo
          && currentAssessment.recommendedRoute === "auto_reply";
      if (sensitive && !body.approvedByHuman) {
        throw new ApiError(
          409,
          "HUMAN_REVIEW_REQUIRED",
          "Esta interacción es sensible y requiere aprobación humana antes de enviar.",
        );
      }
      if (!config.demoMode && !body.approvedByHuman && !autoSendAllowed) {
        throw new ApiError(
          409,
          "SEND_NOT_ALLOWED",
          workflowPublished
            ? `El protocolo SAC bloqueó el autoenvío: ${currentAssessment.reasonCodes.join(", ")}.`
            : "El workflow tiene cambios sin publicar. Publíquelo o apruebe el envío manualmente.",
        );
      }

      if (whatsappQueued || talkLive) {
        if (talkReference) {
          const connection = await wiwoTalk.find(talkReference.lineId);
          if (!connection) {
            throw new ApiError(422, "WIWO_TALK_CONNECTION_NOT_FOUND", "La conexión de WiWO Talk de esta conversación ya no existe.");
          }
          if (connection.status === "paused") {
            throw new ApiError(409, "WIWO_TALK_PAUSED", "La conexión de WiWO Talk de esta conversación está en pausa.");
          }
        } else {
          if (whatsappMode(config) !== "live") {
            throw new ApiError(503, "WHATSAPP_DISABLED", "WhatsApp no está habilitado en este servidor.");
          }
          const reference = interaction.metricoolRef?.whatsapp;
          const line = reference ? await whatsappLines.find(reference.lineId) : undefined;
          if (!reference || !line) {
            throw new ApiError(422, "WHATSAPP_LINE_NOT_FOUND", "El número de WhatsApp de esta conversación ya no existe.");
          }
          if (line.desiredState !== "linked") {
            throw new ApiError(409, "WHATSAPP_LINE_UNLINKED", "El número de WhatsApp de esta conversación está desvinculado.");
          }
        }
        // Un mismo texto exacto a muchos chats en poco tiempo es lo que más marca un número como spam.
        const since = Date.now() - 30 * 60_000;
        const recent = await repository.listReplyDeliveries({ accountId: interaction.accountId, limit: 300 });
        const sameText = new Set(recent
          // Un envío que es solo un archivo (sin texto) no cuenta como texto repetido.
          .filter((delivery) => body.text.length > 0 && delivery.bodyText === body.text
            && delivery.interactionId !== interaction.id
            && !["failed", "cancelled"].includes(delivery.status)
            && Date.parse(delivery.createdAt) >= since)
          .map((delivery) => delivery.interactionId));
        if (sameText.size >= config.whatsapp.repeatedTextLimit) {
          throw new ApiError(
            409,
            "WHATSAPP_REPEATED_TEXT",
            `Este mismo texto ya salió a ${sameText.size} chats en la última media hora. Personalízalo para que WhatsApp no marque el número como spam.`,
          );
        }
      } else if (!config.demoMode) {
        if (!metricoolClient) {
          throw new ApiError(503, "METRICOOL_NOT_CONFIGURED", "Metricool no está configurado para modo live.");
        }
        liveCredentials = resolveMetricoolAccount(config, brand.account.id, brand.account.metricool);
        if (!liveCredentials) {
          throw new ApiError(422, "ACCOUNT_NOT_CONFIGURED", "Faltan userId/blogId para la cuenta.");
        }
        if (interaction.type === "dm" && !interaction.metricoolRef?.recipient) {
          throw new ApiError(
            422,
            "METRICOOL_RECIPIENT_MISSING",
            "La conversación no contiene el recipient requerido por Metricool; vuelva a sincronizarla.",
          );
        }
      }

      await repository.recoverStaleReplyDeliveries();
      if (!config.demoMode) {
        // WhatsApp y Metricool comparten la cuenta de la marca, pero son proveedores distintos:
        // una entrega incierta de uno no frena al otro.
        const uncertainCandidates = await repository.listReplyDeliveries({
          status: "uncertain",
          accountId: interaction.accountId,
          limit: 20,
        });
        let uncertainForAccount: (typeof uncertainCandidates)[number] | undefined;
        for (const candidate of uncertainCandidates) {
          const owner = candidate.interactionId === interaction.id
            ? interaction
            : await repository.findInteraction(candidate.interactionId);
          if ((owner?.channel === "whatsapp") === isWhatsApp) {
            uncertainForAccount = candidate;
            break;
          }
        }
        if (uncertainForAccount) {
          const sameInteraction = uncertainForAccount.interactionId === interaction.id;
          throw new ApiError(
            409,
            sameInteraction
              ? "DELIVERY_RECONCILIATION_REQUIRED"
              : "ACCOUNT_DELIVERY_RECONCILIATION_REQUIRED",
            sameInteraction
              ? "Existe una entrega incierta para este caso; verifíquela y concíliela antes de intentar otra respuesta."
              : "La cuenta tiene una entrega incierta. Concíliela antes de enviar otra respuesta por esta cuenta.",
            {
              deliveryId: uncertainForAccount.id,
              deliveryStatus: uncertainForAccount.status,
              deliveryVersion: uncertainForAccount.version,
            },
          );
        }
      }
      const operationKey = key || `demo:${request.id}`;
      const prepared = await repository.prepareReplyDelivery({
        id: randomUUID(),
        interactionId: interaction.id,
        brandId: interaction.brandId,
        accountId: interaction.accountId,
        bodyText: body.text,
        approvedByHuman: body.approvedByHuman,
        requestedBy: { userId: actor.userId, displayName: actor.displayName },
        idempotencyKey: operationKey,
        requestId: request.id,
        createdAt: new Date().toISOString(),
      });
      const delivery = prepared.delivery;
      replyDeliveryId = delivery.id;
      // WhatsApp: el adjunto y la cita viajan aparte de la entrega común (whatsapp_delivery_options).
      if (prepared.created && isWhatsApp && (body.attachmentKey || body.quote)) {
        const attachment = body.attachmentKey ? await repository.getWhatsAppMedia(body.attachmentKey) : undefined;
        if (body.attachmentKey && (!attachment || attachment.brandId !== interaction.brandId)) {
          throw new ApiError(422, "MEDIA_NOT_FOUND", "El adjunto no existe o es de otra marca; vuelve a subirlo.");
        }
        const reference = interaction.metricoolRef?.whatsapp;
        await repository.saveWhatsAppDeliveryOptions(delivery.id, {
          ...(attachment ? {
            attachment: {
              key: attachment.key,
              mimeType: attachment.mimeType,
              kind: attachment.kind,
              size: attachment.size,
              ...(attachment.fileName ? { fileName: attachment.fileName } : {}),
            },
          } : {}),
          ...(body.quote && reference ? { quote: { messageId: reference.messageId, text: interaction.text.slice(0, 300) } } : {}),
        });
      }
      if (!prepared.created && delivery.idempotencyKey !== operationKey) {
        throw new ApiError(
          409,
          delivery.status === "uncertain" ? "DELIVERY_RECONCILIATION_REQUIRED" : "DELIVERY_ALREADY_ACTIVE",
          delivery.status === "uncertain"
            ? "Existe una entrega incierta para este caso; verifíquela y concíliela antes de intentar otra respuesta."
            : "Ya existe una entrega activa para este caso.",
          { deliveryId: delivery.id, deliveryStatus: delivery.status, deliveryVersion: delivery.version },
        );
      }
      if (
        delivery.interactionId !== interaction.id
        || delivery.bodyText !== body.text
        || delivery.approvedByHuman !== body.approvedByHuman
      ) {
        throw new ApiError(
          409,
          "IDEMPOTENCY_KEY_REUSED",
          "El Idempotency-Key ya fue usado con una entrega diferente.",
        );
      }
      if (!prepared.created) {
        if (delivery.status === "sent" || delivery.status === "demo_simulated") {
          const response = {
            data: publicInteractionMutationState(await repository.findInteraction(interaction.id)),
            meta: {
              ...apiMeta(config),
              delivery: delivery.status,
              deliveryId: delivery.id,
              idempotentReplay: true,
            },
          };
          await rememberIdempotent(repository, `reply:${id}`, key, hash, 200, response);
          return response;
        }
        if (delivery.status === "pending" && whatsappQueued) {
          const response = {
            data: publicInteractionMutationState(interaction),
            meta: { ...apiMeta(config), delivery: "queued", deliveryId: delivery.id, idempotentReplay: true },
          };
          await rememberIdempotent(repository, `reply:${id}`, key, hash, 200, response);
          return response;
        }
        if (delivery.status !== "pending") {
          const errorCode = delivery.status === "uncertain"
            ? "DELIVERY_RECONCILIATION_REQUIRED"
            : delivery.status === "sending"
              ? "DELIVERY_IN_PROGRESS"
              : "DELIVERY_NOT_RETRYABLE";
          throw new ApiError(
            409,
            errorCode,
            delivery.status === "uncertain"
              ? "No se reenviará: la entrega debe verificarse en Metricool y conciliarse manualmente."
              : delivery.status === "sending"
                ? "La entrega ya está en curso."
                : "Esta entrega ya finalizó sin envío; revise la causa antes de crear otra operación.",
            { deliveryId: delivery.id, deliveryStatus: delivery.status, deliveryVersion: delivery.version },
          );
        }
      }
      if (delivery.nextAttemptAt && Date.parse(delivery.nextAttemptAt) > Date.now()) {
        throw new ApiError(
          429,
          "DELIVERY_DEFERRED",
          "La cuenta está temporalmente en pausa por límite del proveedor.",
          { deliveryId: delivery.id, retryAt: delivery.nextAttemptAt },
        );
      }

      if (config.demoMode) {
        const settled = await repository.settleReplyDelivery(delivery.id, {
          status: "demo_simulated",
          at: new Date().toISOString(),
        });
        if (!settled?.interaction) {
          throw new ApiError(500, "DELIVERY_STATE_ERROR", "No se pudo confirmar la simulación local.");
        }
        updatedAfterDelivery = settled.interaction;
        replyDeliveryStatus = "demo_simulated";
      } else if (whatsappQueued) {
        // Queda en cola: el worker la toma cuando el número está conectado y cumplió su pausa,
        // muestra "escribiendo…" y confirma el envío por la ruta interna.
        updatedAfterDelivery = interaction;
        replyDeliveryStatus = "queued";
      } else if (talkReference) {
        // WiWO Talk: se envía a HighLevel ahora. Un rechazo explícito (token, permisos, ventana de
        // 24 h) falla; si no hay respuesta clara queda incierta y una persona la concilia.
        const claimed = await repository.claimReplyDelivery(delivery.id, 2 * 60_000);
        if (!claimed) {
          throw new ApiError(409, "DELIVERY_IN_PROGRESS", "La entrega no pudo reservarse para envío.", { deliveryId: delivery.id });
        }
        let sent: { messageId: string; conversationId?: string };
        try {
          sent = await wiwoTalk.sendReply(talkReference.lineId, talkReference.chatId, body.text);
        } catch (error) {
          const explicit = error instanceof WiwoTalkServiceError
            || (error instanceof WiwoTalkError && error.status >= 400 && error.status < 500);
          const errorCode = error instanceof WiwoTalkError || error instanceof WiwoTalkServiceError ? error.code : "WIWO_TALK_DELIVERY_UNKNOWN";
          await repository.settleReplyDelivery(delivery.id, {
            status: explicit ? "failed" : "uncertain",
            errorCode,
            at: new Date().toISOString(),
          });
          request.log.warn({ event: "wiwo_talk_reply_failed", deliveryId: delivery.id, errorCode }, "WiWO Talk no aceptó la respuesta.");
          if (!explicit) {
            throw new ApiError(502, "DELIVERY_UNCERTAIN", "WiWO Talk no confirmó el resultado. No se reenviará hasta verificar y conciliar la entrega.", { deliveryId: delivery.id });
          }
          throw new ApiError(
            error instanceof WiwoTalkServiceError ? error.statusCode : 422,
            errorCode,
            error instanceof Error ? error.message : "WiWO Talk rechazó la respuesta.",
            { deliveryId: delivery.id },
          );
        }
        const settled = await repository.settleReplyDelivery(delivery.id, {
          status: "sent",
          providerResponseRef: sent.messageId,
          at: new Date().toISOString(),
        });
        if (!settled?.interaction) {
          throw new ApiError(502, "DELIVERY_UNCERTAIN", "WiWO Talk respondió, pero no se pudo confirmar el estado local. La entrega requiere conciliación.", { deliveryId: delivery.id });
        }
        // El mensaje enviado queda en la conversación; la conciliación lo reconoce por su id.
        const outbound = buildSentWhatsAppInteraction({
          inbound: settled.interaction,
          lineId: talkReference.lineId,
          chatId: talkReference.chatId,
          messageId: sent.messageId,
          text: body.text,
          sentBy: actor.displayName,
          at: new Date().toISOString(),
        });
        outbound.metricoolRef!.whatsapp!.provider = "wiwo_talk";
        const conversationId = sent.conversationId ?? talkReference.talkConversationId;
        if (conversationId) outbound.metricoolRef!.whatsapp!.talkConversationId = conversationId;
        outbound.audit = outbound.audit.map((entry) => ({ ...entry, detail: `Mensaje enviado por WhatsApp (WiWO Talk) desde wiwo.sac por ${actor.displayName}.` }));
        await repository.insertInteractions([outbound]);
        updatedAfterDelivery = settled.interaction;
        replyDeliveryStatus = "sent";
        request.log.info({ event: "wiwo_talk_reply_sent", deliveryId: delivery.id }, "Respuesta enviada por WiWO Talk.");
      } else {
        const claimed = await repository.claimReplyDelivery(delivery.id, 2 * 60_000);
        if (!claimed) {
          const current = await repository.findReplyDelivery(delivery.id);
          if (current?.status === "pending" && current.nextAttemptAt && Date.parse(current.nextAttemptAt) > Date.now()) {
            throw new ApiError(
              429,
              "DELIVERY_DEFERRED",
              "La cuenta está temporalmente en pausa por límite del proveedor.",
              { deliveryId: current.id, retryAt: current.nextAttemptAt },
            );
          }
          throw new ApiError(
            409,
            "DELIVERY_IN_PROGRESS",
            "La entrega no pudo reservarse para envío.",
            { deliveryId: delivery.id },
          );
        }
      }

      if (!config.demoMode && !whatsappQueued && !talkReference) {
        if (!metricoolClient || !liveCredentials) {
          throw new ApiError(500, "DELIVERY_STATE_ERROR", "La entrega perdió su configuración validada.");
        }
        let providerResponse: unknown;
        try {
          if (interaction.type === "dm") {
            const recipient = interaction.metricoolRef?.recipient;
            if (!recipient) throw new Error("validated recipient missing");
            providerResponse = await metricoolClient.replyToConversation(liveCredentials, {
              text: body.text,
              conversationId: interaction.metricoolRef?.conversationId || interaction.externalId,
              recipient,
              provider: interaction.metricoolRef?.provider
                || metricoolProviderForChannel(interaction.channel, liveCredentials),
            });
          } else if (interaction.type === "comment") {
            providerResponse = await metricoolClient.replyToPostComment(liveCredentials, {
              text: body.text,
              objectId: interaction.metricoolRef?.objectId
                || interaction.metricoolRef?.commentId
                || interaction.externalId,
              provider: interaction.metricoolRef?.provider
                || metricoolProviderForChannel(interaction.channel, liveCredentials),
            });
          } else {
            providerResponse = await metricoolClient.replyToReview(liveCredentials, {
              text: body.text,
              reviewId: interaction.metricoolRef?.objectId || interaction.externalId,
              provider: interaction.metricoolRef?.provider
                || metricoolProviderForChannel(interaction.channel, liveCredentials),
            });
          }
        } catch (error) {
          if (error instanceof MetricoolRequestError && error.status === 429) {
            const current = await repository.findReplyDelivery(delivery.id);
            const at = new Date();
            if ((current?.attemptCount ?? 0) >= 5) {
              await repository.settleReplyDelivery(delivery.id, {
                status: "failed",
                errorCode: "METRICOOL_RATE_LIMIT_RETRIES_EXHAUSTED",
                at: at.toISOString(),
              });
              throw new ApiError(
                429,
                "METRICOOL_RATE_LIMIT_RETRIES_EXHAUSTED",
                "La entrega agotó sus reintentos por límite del proveedor y requiere revisión.",
                { deliveryId: delivery.id },
              );
            }
            const backoffMs = Math.min(60 * 60_000, Math.max(1_000, error.retryAfterMs ?? 60_000));
            const retryAt = new Date(at.getTime() + backoffMs).toISOString();
            const deferred = await repository.deferReplyDelivery(delivery.id, {
              errorCode: "METRICOOL_HTTP_429",
              nextAttemptAt: retryAt,
              at: at.toISOString(),
            });
            if (deferred) {
              throw new ApiError(
                429,
                "METRICOOL_RATE_LIMITED",
                "Metricool aplicó un límite temporal; la entrega quedó reprogramada sin duplicarse.",
                { deliveryId: delivery.id, retryAt },
              );
            }
          }
          const deliveryStatus = explicitProviderRejection(error) ? "failed" : "uncertain";
          await repository.settleReplyDelivery(delivery.id, {
            status: deliveryStatus,
            errorCode: error instanceof MetricoolRequestError
              ? `METRICOOL_HTTP_${error.status}`
              : "METRICOOL_DELIVERY_UNKNOWN",
            at: new Date().toISOString(),
          });
          if (deliveryStatus === "uncertain") {
            throw new ApiError(
              502,
              "DELIVERY_UNCERTAIN",
              "Metricool no confirmó el resultado. No se reenviará hasta verificar y conciliar la entrega.",
              { deliveryId: delivery.id },
            );
          }
          throw error;
        }
        const settled = await repository.settleReplyDelivery(delivery.id, {
          status: "sent",
          providerResponseRef: providerResponseReference(providerResponse),
          at: new Date().toISOString(),
        });
        if (!settled?.interaction) {
          throw new ApiError(
            502,
            "DELIVERY_UNCERTAIN",
            "Metricool respondió, pero no se pudo confirmar el estado local. La entrega requiere conciliación.",
            { deliveryId: delivery.id },
          );
        }
        updatedAfterDelivery = settled.interaction;
        replyDeliveryStatus = "sent";
      }
    }

    const updated = body.mode === "send" ? updatedAfterDelivery : await repository.updateInteraction(id, (item) => {
      assertInteractionVersion(item, body.expectedVersion);
      const at = new Date().toISOString();
      item.responseText = body.text;
      item.status = "drafted";
      item.audit.push({
        id: randomUUID(),
        at,
        action: "draft_created",
        actor: body.approvedByHuman ? "agent" : "workflow",
        detail: "Borrador guardado para revisión.",
        metadata: { demoMode: config.demoMode, approvedByHuman: body.approvedByHuman },
      });
    });
    if (!updated) throw new ApiError(500, "DELIVERY_STATE_ERROR", "No se pudo persistir la respuesta.");
    const response = {
      data: publicInteractionMutationState(updated),
      meta: {
        ...apiMeta(config),
        delivery: body.mode === "draft" ? "draft_saved" : replyDeliveryStatus,
        ...(replyDeliveryId ? { deliveryId: replyDeliveryId } : {}),
      },
    };
    await rememberIdempotent(repository, `reply:${id}`, key, hash, 200, response);
    return response;
  });

  app.delete("/api/interactions/:id/draft", async (request) => {
    const actor = requirePermission(config, request, "inbox.reply");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = interactionDraftDeleteSchema.parse(request.body);
    const current = await repository.findInteraction(id);
    if (!current) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, current.brandId);
    const updated = await repository.updateInteraction(id, (item) => {
      assertInteractionVersion(item, body.expectedVersion);
      if (["replied", "resolved"].includes(item.status)) {
        throw new ApiError(409, "CASE_ALREADY_CLOSED", "No se puede borrar el texto de una respuesta ya enviada o resuelta.");
      }
      const at = new Date().toISOString();
      delete item.responseText;
      if (item.status === "drafted") item.status = "pending";
      item.audit.push({
        id: randomUUID(),
        at,
        action: "draft_deleted",
        actor: "agent",
        detail: "El agente borró el borrador local. El mensaje original del cliente no fue modificado.",
      });
    });
    if (!updated) throw new ApiError(500, "DRAFT_DELETE_FAILED", "No se pudo borrar el borrador.");
    return {
      data: publicInteractionMutationState(updated),
      meta: { ...apiMeta(config), deleted: true, externalWrites: false },
    };
  });

  app.get("/api/deliveries", async (request) => {
    const actor = requirePermission(config, request, "inbox.reply");
    const query = replyDeliveryListQuerySchema.parse(request.query);
    const deliveries = await repository.listReplyDeliveries({
      ...query,
      brandIds: actor.brandIds === "all" ? undefined : actor.brandIds,
    });
    return { data: deliveries.map(publicReplyDelivery), meta: { ...apiMeta(config), total: deliveries.length } };
  });

  app.get("/api/deliveries/:id", async (request) => {
    const actor = requirePermission(config, request, "inbox.reply");
    const { id } = replyDeliveryParamsSchema.parse(request.params);
    const delivery = await repository.findReplyDelivery(id);
    if (!delivery) throw new ApiError(404, "DELIVERY_NOT_FOUND", "La entrega no existe.");
    assertBrandAccess(actor, delivery.brandId);
    return { data: publicReplyDelivery(delivery), meta: apiMeta(config) };
  });

  app.post("/api/deliveries/:id/reconcile", async (request) => {
    const actor = requirePermission(config, request, "deliveries.reconcile");
    const { id } = replyDeliveryParamsSchema.parse(request.params);
    const body = replyDeliveryReconcileSchema.parse(request.body);
    const delivery = await repository.findReplyDelivery(id);
    if (!delivery) throw new ApiError(404, "DELIVERY_NOT_FOUND", "La entrega no existe.");
    assertBrandAccess(actor, delivery.brandId);
    if (delivery.status !== "uncertain") {
      throw new ApiError(409, "DELIVERY_NOT_RECONCILABLE", "Solo una entrega incierta puede conciliarse.");
    }
    if (delivery.version !== body.expectedVersion) {
      throw new ApiError(409, "VERSION_CONFLICT", "La entrega cambió; actualice la vista antes de conciliar.");
    }
    const reconciled = await repository.reconcileReplyDelivery(id, {
      outcome: body.outcome,
      expectedVersion: body.expectedVersion,
      actor: { userId: actor.userId, displayName: actor.displayName },
      note: body.note,
      at: new Date().toISOString(),
    });
    if (!reconciled) {
      throw new ApiError(409, "DELIVERY_RECONCILE_CONFLICT", "La entrega cambió durante la conciliación.");
    }
    return {
      data: {
        delivery: publicReplyDelivery(reconciled.delivery),
        interaction: publicInteractionMutationState(reconciled.interaction),
      },
      meta: apiMeta(config),
    };
  });

  app.patch("/api/interactions/:id/status", async (request) => {
    const actor = requirePermission(config, request, "inbox.triage");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = interactionStatusUpdateSchema.parse(request.body);
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    const statusReason = statusReasonFor(body.status, body.reasonCode);
    if (!statusReason) {
      throw new ApiError(
        400,
        "INVALID_STATUS_REASON",
        "El motivo no pertenece al catálogo permitido para el estado seleccionado.",
        { status: body.status, allowedCodes: INTERACTION_STATUS_REASON_CATALOG[body.status].map((item) => item.code) },
      );
    }
    if (statusReason.noteRequired && !body.reasonNote) {
      throw new ApiError(400, "STATUS_REASON_NOTE_REQUIRED", "Este motivo requiere una nota explicativa.");
    }

    const applyStatus = (item: Interaction, at: string, together?: { resolvedWith: string }) => {
      item.status = body.status;
      item.statusReason = {
        code: statusReason.code,
        label: statusReason.label,
        note: body.reasonNote,
        changedAt: at,
        changedBy: { userId: actor.userId, displayName: actor.displayName },
      };
      const detail = body.reasonNote ? `${statusReason.label}: ${body.reasonNote}` : statusReason.label;
      item.audit.push({
        id: randomUUID(),
        at,
        action: "status_changed",
        actor: "agent",
        detail: together ? `${detail} (resuelto junto con el resto de la conversación)` : detail,
        metadata: {
          status: body.status,
          reasonCode: statusReason.code,
          actorId: actor.userId,
          ...(together ? { conversation: true, resolvedWith: together.resolvedWith } : {}),
        },
      });
    };

    // «Resolver» cierra la conversación entera (server/conversation-resolve.ts): los demás mensajes
    // abiertos de esa persona en el chat (o en la misma publicación) con el mismo motivo, en una
    // sola escritura. El caso elegido mantiene su control de versión; los demás se vuelven a
    // comprobar abiertos dentro de la transacción.
    const siblingIds = body.status === "resolved" && body.wholeConversation
      ? conversationSiblings(
        await repository.listInteractions({ accountId: interaction.accountId, type: interaction.type }),
        interaction,
        body.throughAt,
      ).map((item) => item.id)
      : [];
    if (!siblingIds.length) {
      const updated = await repository.updateInteraction(id, (item) => {
        assertInteractionVersion(item, body.expectedVersion);
        applyStatus(item, new Date().toISOString());
      });
      return {
        data: publicInteractionMutationState(updated),
        meta: { ...apiMeta(config), statusChanged: true, resolvedTogether: 0 },
      };
    }
    const siblingSet = new Set(siblingIds);
    const result = await repository.mutateInteractions([id, ...siblingIds], (store) => {
      const target = store.interactions.find((item) => item.id === id);
      if (!target) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
      assertInteractionVersion(target, body.expectedVersion);
      const at = new Date().toISOString();
      const bump = (item: Interaction) => {
        item.version = (Number.isInteger(item.version) && item.version > 0 ? item.version : 1) + 1;
        item.updatedAt = at;
      };
      applyStatus(target, at);
      bump(target);
      let together = 0;
      for (const item of store.interactions) {
        if (!siblingSet.has(item.id) || !OPEN_CASE_STATUSES.has(item.status)) continue;
        applyStatus(item, at, { resolvedWith: id });
        bump(item);
        together += 1;
      }
      return { target, together };
    });
    request.log.info({ event: "conversation_resolved", count: result.together + 1, by: actor.userId }, "Conversación resuelta completa.");
    return {
      data: publicInteractionMutationState(result.target),
      meta: { ...apiMeta(config), statusChanged: true, resolvedTogether: result.together },
    };
  });

  /**
   * Archiva como histórico (resuelto, motivo "Fuera de plazo de respuesta") los casos abiertos
   * cuyo plazo de Meta venció. Nunca toca Metricool, nunca archiva casos sensibles (quedan para
   * revisión humana) y respeta el alcance de marcas. `dryRun` (por defecto) solo cuenta.
   */
  /**
   * Descarta en lote lo señalado como spam o ruido (reglas y, si se pide, la IA en sombra):
   * cierra cada caso abierto como "Spam o contenido no válido" y lo marca a mano como ruido
   * para el reporte, con la persona que lo confirmó. Primero se consulta con `dryRun` y una
   * persona confirma. Nunca toca casos sensibles ni marcados a mano como caso, nunca escribe
   * en Metricool (el comentario sigue publicado en la red) y cada caso se puede reabrir.
   */
  app.post("/api/interactions/discard-noise", async (request) => {
    const actor = requirePermission(config, request, "inbox.triage");
    if (!actorCan(actor, "inbox.assign_others")) {
      throw new ApiError(403, "FORBIDDEN", "Descartar spam en lote requiere rol supervisor.");
    }
    const body = discardNoiseSchema.parse(request.body ?? {});
    const snapshot = await repository.snapshotCatalog();
    const scoped = operationalInteractionFilters(actor, snapshot.brands, {
      ...(body.accountId ? { accountId: body.accountId } : {}),
    });
    const accountIds = body.accountIds ? new Set(body.accountIds) : undefined;
    const all = (await repository.listInteractions(scoped)).filter((item) => !accountIds || accountIds.has(item.accountId));
    const noise = detectNoise(all);
    const open = new Set<Interaction["status"]>(["new", "pending", "drafted", "escalated"]);
    const candidates = all.filter((item) => {
      if (item.direction !== "inbound" || !open.has(item.status)) return false;
      if (body.type && item.type !== body.type) return false;
      if (body.postKey && postKeyFor(item) !== body.postKey) return false;
      const signal = noise.get(item.id);
      if (!signal || (signal.origen === "ia" && !body.includeAi)) return false;
      return isDiscardableNoise(item, signal);
    });
    const sensitive = candidates.filter(isSensitiveCase);
    const toDiscard = candidates.filter((item) => !isSensitiveCase(item));
    const count = (key: (item: Interaction) => string) => toDiscard.reduce<Record<string, number>>((acc, item) => {
      const value = key(item);
      acc[value] = (acc[value] ?? 0) + 1;
      return acc;
    }, {});
    const summary = {
      eligible: toDiscard.length,
      skippedSensitive: sensitive.length,
      byKind: count((item) => noise.get(item.id)!.kind),
      byOrigin: count((item) => noise.get(item.id)!.origen),
    };
    if (body.dryRun || !toDiscard.length) {
      return { data: { dryRun: body.dryRun, discarded: 0, ...summary }, meta: { ...apiMeta(config), externalWrites: false } };
    }
    const reason = statusReasonFor("resolved", "spam")!;
    const byId = new Map(toDiscard.map((item) => [item.id, noise.get(item.id)!]));
    const at = new Date().toISOString();
    const discarded = await repository.mutateInteractions([...byId.keys()], (store) => {
      let changed = 0;
      for (const item of store.interactions) {
        const signal = byId.get(item.id);
        if (!signal || !open.has(item.status) || isSensitiveCase(item)) continue;
        if (item.sacTriage?.modelo === "manual" && item.sacTriage.esCasoSac) continue;
        item.status = "resolved";
        item.statusReason = {
          code: reason.code,
          label: reason.label,
          changedAt: at,
          changedBy: { userId: actor.userId, displayName: actor.displayName },
        };
        if (item.sacTriage?.modelo !== "manual") {
          item.sacTriage = {
            categoria: item.sacTriage?.categoria ?? item.category ?? "no_aplica",
            esCasoSac: false,
            requiereDerivacion: false,
            confianza: 1,
            clasificadoEn: at,
            modelo: "manual",
            marcadoPor: actor.displayName,
          };
        }
        item.audit.push({
          id: randomUUID(),
          at,
          action: "status_changed",
          actor: "agent",
          detail: `${reason.label} (descartado en lote: ${signal.label}).`,
          metadata: { status: "resolved", reasonCode: reason.code, actorId: actor.userId, bulk: true, noiseKind: signal.kind, noiseOrigin: signal.origen },
        });
        item.version = (Number.isInteger(item.version) && item.version > 0 ? item.version : 1) + 1;
        item.updatedAt = at;
        changed += 1;
      }
      return changed;
    });
    request.log.info({ event: "noise_discarded", count: discarded, skippedSensitive: sensitive.length, byKind: summary.byKind, by: actor.userId }, "Spam descartado en lote.");
    return { data: { dryRun: false, discarded, ...summary }, meta: { ...apiMeta(config), externalWrites: false } };
  });

  /**
   * Ocultar, marcar como spam o eliminar UN comentario (o reseña) solo dentro de wiwo.sac:
   * cierra el caso sin responder, queda auditado con la persona y nunca escribe en Metricool ni en
   * la red (el comentario sigue publicado). «spam» lo marca a mano como ruido para el reporte;
   * «delete» además lo saca de las cifras, Reportes, Excel y METRIQ. Los mensajes directos no
   * aplican (son un chat siempre abierto).
   */
  // Nivel a mano (Crítico, Alta, Normal) o de vuelta a la regla automática. No cambia el estado, la
  // versión ni Metricool: solo cómo se ordena y alerta el mensaje para todo el equipo.
  app.put("/api/interactions/:id/level", async (request) => {
    const actor = requirePermission(config, request, "inbox.triage");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = interactionLevelSchema.parse(request.body);
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    if (interaction.direction !== "inbound") {
      throw new ApiError(422, "INBOUND_ONLY", "Solo se puede cambiar el nivel de un mensaje del cliente.");
    }
    const labels = { critical: "Crítico", high: "Alta", normal: "Normal" } as const;
    let previous: string | undefined;
    await repository.updateMessageDetail(id, (item) => {
      previous = item.metricoolRef?.levelOverride?.level;
      if ((previous ?? null) === body.level) return false;
      const at = new Date().toISOString();
      const ref = { ...(item.metricoolRef ?? {}) };
      if (body.level) ref.levelOverride = { level: body.level, at, byId: actor.userId, by: actor.displayName };
      else delete ref.levelOverride;
      item.metricoolRef = ref;
      item.audit.push({
        id: randomUUID(),
        at,
        action: "note_added",
        actor: "agent",
        detail: body.level ? `Nivel puesto a mano: ${labels[body.level]}.` : "Nivel devuelto a la regla automática.",
        metadata: { levelOverride: body.level ?? "auto", actorId: actor.userId },
      });
      return true;
    });
    request.log.info({ event: "interaction_level_set", level: body.level ?? "auto", by: actor.userId }, "Nivel de un mensaje cambiado a mano.");
    const updated = (await repository.findInteraction(id)) ?? interaction;
    return {
      data: publicInboxInteraction(updated),
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  // Etiquetas libres del caso para Reportes y el Excel (server/case-tags.ts). Como el nivel, no
  // cambian el estado, la versión ni Metricool; la lista enviada reemplaza a la anterior.
  app.put("/api/interactions/:id/tags", async (request) => {
    const actor = requirePermission(config, request, "inbox.triage");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = interactionTagsSchema.parse(request.body);
    const tags = normalizeTags(body.tags);
    if (tags.length > MAX_TAGS_PER_CASE) {
      throw new ApiError(422, "TOO_MANY_TAGS", `Un caso puede tener hasta ${MAX_TAGS_PER_CASE} etiquetas.`);
    }
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    if (interaction.direction !== "inbound") {
      throw new ApiError(422, "INBOUND_ONLY", "Solo se pueden etiquetar mensajes del cliente.");
    }
    await repository.updateMessageDetail(id, (item) => {
      const previous = tagsOf(item);
      if (previous.length === tags.length && previous.every((tag, index) => tag === tags[index])) return false;
      const at = new Date().toISOString();
      const ref = { ...(item.metricoolRef ?? {}) };
      if (tags.length) ref.tags = { values: tags, at, byId: actor.userId, by: actor.displayName };
      else delete ref.tags;
      item.metricoolRef = ref;
      const added = tags.filter((tag) => !previous.includes(tag));
      const removed = previous.filter((tag) => !tags.includes(tag));
      const parts = [
        added.length ? `agregó ${added.map((tag) => `«${tag}»`).join(", ")}` : "",
        removed.length ? `quitó ${removed.map((tag) => `«${tag}»`).join(", ")}` : "",
      ].filter(Boolean);
      item.audit.push({
        id: randomUUID(),
        at,
        action: "note_added",
        actor: "agent",
        detail: `Etiquetas: ${parts.join(" y ") || "orden cambiado"}.`,
        metadata: { tags: tags.join(", "), added: added.join(", "), removed: removed.join(", "), actorId: actor.userId },
      });
      return true;
    });
    // Solo la cantidad: las etiquetas las escribe el equipo y podrían nombrar a alguien.
    request.log.info({ event: "interaction_tags_set", count: tags.length, by: actor.userId }, "Etiquetas de un caso cambiadas.");
    const updated = (await repository.findInteraction(id)) ?? interaction;
    return {
      data: publicInboxInteraction(updated),
      meta: { ...apiMeta(config), externalWrites: false },
    };
  });

  // Etiquetas ya usadas en la marca, para sugerirlas al escribir y evitar variantes.
  app.get("/api/brands/:brandId/tags", async (request) => {
    const actor = requireRole(config, request, "viewer");
    const { brandId } = brandParamsSchema.parse(request.params);
    assertBrandAccess(actor, brandId);
    const interactions = await repository.listInteractions({ brandId });
    const data = countTags(interactions).slice(0, 100);
    return { data, meta: { ...apiMeta(config), count: data.length, externalWrites: false } };
  });

  app.post("/api/interactions/:id/local-action", async (request) => {
    const actor = requirePermission(config, request, "inbox.triage");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = interactionLocalActionSchema.parse(request.body);
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    if (interaction.type === "dm" || interaction.direction !== "inbound") {
      throw new ApiError(422, "COMMENTS_ONLY", "Solo se pueden ocultar, marcar como spam o eliminar comentarios y reseñas de clientes.");
    }
    const reason = body.action === "spam"
      ? statusReasonFor("resolved", "spam")!
      : body.action === "hide"
        ? { code: "hidden_local", label: LOCAL_REMOVAL_REASONS.hidden_local }
        : { code: "deleted_local", label: LOCAL_REMOVAL_REASONS.deleted_local };
    const updated = await repository.updateInteraction(id, (item) => {
      assertInteractionVersion(item, body.expectedVersion);
      const at = new Date().toISOString();
      item.status = "resolved";
      item.statusReason = {
        code: reason.code,
        label: reason.label,
        changedAt: at,
        changedBy: { userId: actor.userId, displayName: actor.displayName },
      };
      // Spam y eliminado no son casos SAC: la marca manual gana sobre las reglas en Reportes.
      if (body.action !== "hide") {
        item.sacTriage = {
          categoria: item.sacTriage?.categoria ?? item.category ?? "no_aplica",
          esCasoSac: false,
          requiereDerivacion: false,
          confianza: 1,
          clasificadoEn: at,
          modelo: "manual",
          marcadoPor: actor.displayName,
        };
      }
      item.audit.push({
        id: randomUUID(),
        at,
        action: "status_changed",
        actor: "agent",
        detail: `${reason.label} (solo en wiwo.sac; el comentario sigue publicado en la red).`,
        metadata: { status: "resolved", reasonCode: reason.code, actorId: actor.userId, localAction: body.action },
      });
    });
    request.log.info({ event: "comment_local_action", action: body.action, by: actor.userId }, "Acción local sobre un comentario.");
    return {
      data: publicInteractionMutationState(updated),
      meta: { ...apiMeta(config), statusChanged: true, externalWrites: false },
    };
  });

  app.post("/api/interactions/archive-expired", async (request) => {
    const actor = requirePermission(config, request, "inbox.archive_expired");
    const body = archiveExpiredSchema.parse(request.body ?? {});
    const snapshot = await repository.snapshotCatalog();
    const scoped = operationalInteractionFilters(actor, snapshot.brands, {
      ...(body.accountId ? { accountId: body.accountId } : {}),
    });
    const accountIds = body.accountIds ? new Set(body.accountIds) : undefined;
    // Misma regla que la pestaña «Vencidos»: el plazo corre desde el último mensaje de la persona,
    // y las menciones/reacciones sin contenido y el spam detectado por reglas no son trabajo
    // (el spam se descarta aparte con «Descartar spam»).
    const all = (await repository.listInteractions(scoped)).filter((interaction) => !accountIds || accountIds.has(interaction.accountId));
    const noise = detectNoise(all);
    const attachments = mentionAttachments(all);
    const candidates = expiredOpenInteractions(all, Date.now(), contactKeyFor)
      .filter((interaction) => !body.type || interaction.type === body.type)
      .filter((interaction) => !isLowValueDm(interaction, attachments) && noise.get(interaction.id)?.origen !== "reglas");
    const sensitive = candidates.filter(isSensitiveCase);
    const toArchive = candidates.filter((interaction) => !isSensitiveCase(interaction));
    const conversations = new Set(toArchive.map(contactKeyFor)).size;
    if (body.dryRun || !toArchive.length) {
      return { data: { dryRun: body.dryRun, archived: 0, eligible: toArchive.length, conversations, skippedSensitive: sensitive.length }, meta: apiMeta(config) };
    }
    const reason = statusReasonFor("resolved", "reply_window_expired")!;
    const ids = new Set(toArchive.map((interaction) => interaction.id));
    const at = new Date().toISOString();
    const archived = await repository.mutateInteractions([...ids], (store) => {
      let count = 0;
      for (const item of store.interactions) {
        if (!ids.has(item.id) || !["new", "pending", "drafted", "escalated"].includes(item.status)) continue;
        item.status = "resolved";
        item.statusReason = {
          code: reason.code,
          label: reason.label,
          changedAt: at,
          changedBy: { userId: actor.userId, displayName: actor.displayName },
        };
        item.audit.push({
          id: randomUUID(),
          at,
          action: "status_changed",
          actor: "agent",
          detail: `${reason.label} (archivado en lote)`,
          metadata: { status: "resolved", reasonCode: reason.code, actorId: actor.userId, bulk: true },
        });
        item.version = (Number.isInteger(item.version) && item.version > 0 ? item.version : 1) + 1;
        item.updatedAt = at;
        count += 1;
      }
      return count;
    });
    request.log.info({ event: "expired_cases_archived", count: archived, skippedSensitive: sensitive.length, by: actor.userId }, "Casos fuera de plazo archivados.");
    return { data: { dryRun: false, archived, eligible: toArchive.length, conversations, skippedSensitive: sensitive.length }, meta: apiMeta(config) };
  });

  app.put("/api/interactions/:id/assignment", async (request) => {
    const actor = requirePermission(config, request, "inbox.assign");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = interactionAssignmentSchema.parse(request.body);
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);
    if (body.action === "assign" && !actorCan(actor, "inbox.assign_others")) {
      throw new ApiError(403, "FORBIDDEN", "Asignar un caso a otra persona requiere rol supervisor.");
    }

    const updated = await repository.updateInteraction(id, (item) => {
      assertInteractionVersion(item, body.expectedVersion);
      const at = new Date().toISOString();

      if (body.action === "release") {
        if (!item.assignedTo) {
          throw new ApiError(409, "INTERACTION_NOT_ASSIGNED", "El caso no tiene una persona asignada.");
        }
        if (!actorCan(actor, "inbox.assign_others") && item.assignedTo.userId !== actor.userId) {
          throw new ApiError(403, "FORBIDDEN", "Un agente solo puede liberar casos asignados a sí mismo.");
        }
        const previousAssigneeId = item.assignedTo.userId;
        delete item.assignedTo;
        item.audit.push({
          id: randomUUID(),
          at,
          action: "unassigned",
          actor: "agent",
          detail: `Caso liberado por ${actor.displayName}.`,
          metadata: { actorId: actor.userId, previousAssigneeId },
        });
        return;
      }

      const assignee = body.action === "claim"
        ? { userId: actor.userId, displayName: actor.displayName }
        : { userId: body.userId, displayName: body.displayName };
      if (body.action === "claim" && item.assignedTo && item.assignedTo.userId !== actor.userId) {
        throw new ApiError(
          409,
          "INTERACTION_ALREADY_ASSIGNED",
          `El caso ya está asignado a ${item.assignedTo.displayName}.`,
          { assigneeUserId: item.assignedTo.userId },
        );
      }
      item.assignedTo = assignee;
      item.audit.push({
        id: randomUUID(),
        at,
        action: "assigned",
        actor: "agent",
        detail: `Caso asignado a ${assignee.displayName} por ${actor.displayName}.`,
        metadata: { actorId: actor.userId, assigneeUserId: assignee.userId },
      });
    });
    return { data: publicInteractionMutationState(updated), meta: { ...apiMeta(config), assignmentChanged: true } };
  });

  app.post("/api/interactions/:id/notes", async (request) => {
    const actor = requirePermission(config, request, "inbox.triage");
    const { id } = interactionParamsSchema.parse(request.params);
    const body = interactionNoteCreateSchema.parse(request.body);
    const interaction = await repository.findInteraction(id);
    if (!interaction) throw new ApiError(404, "INTERACTION_NOT_FOUND", "La interacción no existe.");
    assertBrandAccess(actor, interaction.brandId);

    const noteId = randomUUID();
    const updated = await repository.updateInteraction(id, (item) => {
      assertInteractionVersion(item, body.expectedVersion);
      item.internalNotes = Array.isArray(item.internalNotes) ? item.internalNotes : [];
      if (item.internalNotes.length >= 500) {
        throw new ApiError(409, "INTERNAL_NOTE_LIMIT_REACHED", "El caso alcanzó el límite de notas internas.");
      }
      const at = new Date().toISOString();
      item.internalNotes.push({
        id: noteId,
        authorId: actor.userId,
        authorName: actor.displayName,
        text: body.text,
        createdAt: at,
      });
      item.audit.push({
        id: randomUUID(),
        at,
        action: "note_added",
        actor: "agent",
        detail: `Nota interna agregada por ${actor.displayName}.`,
        metadata: { actorId: actor.userId, noteId },
      });
    });
    return {
      data: publicInteractionMutationState(updated),
      meta: { ...apiMeta(config), noteCreated: true, externalWrites: false },
    };
  });

  app.get("/api/export/xlsx", async (request, reply) => {
    const actor = requirePermission(config, request, "export.xlsx");
    const snapshot = await repository.snapshotCatalog();
    // El export honra los mismos filtros que la bandeja: sin esto, pedir "agosto de una
    // marca" devolvía el histórico completo de todas y había que recortarlo a mano.
    // `brandIds` (separadas por coma): varias cuentas a la vez, desde Reportes.
    const { brandIds: rawBrandIds, ...rest } = (request.query ?? {}) as Record<string, unknown>;
    const requested = interactionFiltersSchema.parse(rest);
    const chosen = typeof rawBrandIds === "string"
      ? [...new Set(rawBrandIds.split(",").map((id) => id.trim()).filter(Boolean))].slice(0, 200)
      : [];
    for (const brandId of chosen) assertRequestedAccess(actor, snapshot.brands, { brandId });
    const scoped = scopedInteractionFilters(actor, snapshot.brands, requested);
    const filters = chosen.length && !requested.brandId ? { ...scoped, brandIds: chosen } : scoped;
    const workbook = await buildInteractionsWorkbook(repository, filters);
    const date = new Date().toISOString().slice(0, 10);
    // El nombre del archivo refleja el recorte para no confundir dos exports en disco.
    const brandLabel = requested.brandId
      ? `-${snapshot.brands.find((brand) => brand.id === requested.brandId)?.id ?? requested.brandId}`
      : chosen.length === 1 ? `-${chosen[0]}` : chosen.length ? `-${chosen.length}-cuentas` : "";
    const rangeLabel = requested.from || requested.to
      ? `-${(requested.from ?? "inicio").slice(0, 10)}_${(requested.to ?? date).slice(0, 10)}`
      : `-${date}`;
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="sac-flow${brandLabel}${rangeLabel}.xlsx"`)
      .header("Cache-Control", "no-store")
      .send(workbook);
  });

  registerAutomationRoutes(app, {
    repository,
    config,
    requireRole: (request, role) => requireRole(config, request, role),
    requirePermission: (request, permission) => requirePermission(config, request, permission),
  });

  registerWhatsAppRoutes(app, {
    config,
    repository,
    lines: whatsappLines,
    requireActor: (request) => requestActor(config, request),
    requirePermission: (request, permission) => requirePermission(config, request, permission),
    isMasterAdmin: (actor) => actor.role === "admin",
    wiwoTalk,
    ingest: async (line, brand, messages, historyMode) => {
      // Historial antiguo: llega cerrado y no pasa por el protocolo SAC (no es un caso). Solo el
      // último mensaje reciente sin responder de cada chat queda abierto (historyMessageIds).
      // Una respuesta escrita desde el teléfono cierra el caso como "Respondido por el equipo".
      const historyIds = historyMode ? historyMessageIds(messages, historyMode) : new Set<string>();
      return ingestWhatsAppInteractions(brand, messages.map((message) => buildWhatsAppInteraction(message, line, brand, {
        history: historyIds.has(message.messageId),
      })));
    },
  });

  registerWiwoTalkRoutes(app, {
    service: wiwoTalk,
    demoMode: config.demoMode,
    requireActor: (request) => requestActor(config, request),
    isMasterAdmin: (actor) => actor.role === "admin",
    // Cada conexión de WiWO Talk trae su propia cuenta en wiwo.sac, con el nombre que se escribió.
    createBrand: async (name, options) => repository.mutateCatalog((store) => {
      const usedBrandIds = new Set(store.brands.map((brand) => brand.id));
      const usedAccountIds = new Set(store.brands.map((brand) => brand.account.id));
      const usedHandles = new Set(store.brands.map((brand) => brand.account.handle.toLowerCase()));
      const slug = slugify(name) || "whatsapp";
      const brandId = uniqueSlug(`wt-${slug}`, usedBrandIds);
      const accountId = uniqueSlug(`${brandId}-account`, usedAccountIds);
      let handle = `wiwo-talk-${slug}`;
      for (let suffix = 2; usedHandles.has(handle.toLowerCase()); suffix += 1) handle = `wiwo-talk-${slug}-${suffix}`;
      store.brands.push({
        id: brandId,
        name,
        color: "#3bff00",
        active: true,
        resources: [],
        account: { id: accountId, brandId, name, handle, channels: ["whatsapp"], active: true, ...(options?.addToSac ? { sacChannels: ["whatsapp" as const] } : {}) },
      });
      if (options?.addToSac) sacScopeCache = undefined;
      store.workflow.updatedAt = new Date().toISOString();
      return brandId;
    }),
  });
  wiwoTalk.startScheduler(config.whatsapp.wiwoTalkSyncMinutes);
  app.addHook("onClose", async () => wiwoTalk.stop());

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "La solicitud contiene datos inválidos.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        meta: apiMeta(config),
      });
    }
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
        meta: apiMeta(config),
      });
    }
    if (error instanceof AutomationServiceError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message },
        meta: apiMeta(config),
      });
    }
    if (error instanceof MetricoolRequestError) {
      request.log.warn({ status: error.status, endpoint: error.endpoint }, "Metricool request failed");
      return reply.code(502).send({
        error: { code: "METRICOOL_ERROR", message: "Metricool rechazó la operación." },
        meta: apiMeta(config),
      });
    }
    request.log.error({ err: error }, "Unhandled API error");
    return reply.code(500).send({
      error: { code: "INTERNAL_ERROR", message: "Ocurrió un error interno." },
      meta: apiMeta(config),
    });
  });

  if (options.serveFrontend ?? config.serveFrontend) await registerFrontend(app, config);

  app.setNotFoundHandler(async (request, reply) => {
    if ((options.serveFrontend ?? config.serveFrontend)
      && request.method === "GET"
      && !request.url.startsWith("/api/")
      && request.headers.accept?.includes("text/html")) {
      const staticReply = reply as FastifyReply & { sendFile: (filename: string) => FastifyReply };
      if (typeof staticReply.sendFile === "function") return staticReply.sendFile("index.html");
    }
    return reply.code(404).send({
      error: { code: "NOT_FOUND", message: "Ruta no encontrada." },
      meta: apiMeta(config),
    });
  });

  // Las escrituras de arranque (marcas de ejemplo retiradas, entregas recuperadas) cierran
  // en una revisión propia: ningún navegador conectado después las verá como cambio pendiente.
  inboxChanges.bump();
  return app;
}
