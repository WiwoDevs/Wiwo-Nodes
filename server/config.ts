import { createHmac } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import {
  ACTOR_ROLES,
  METRICOOL_INSTAGRAM_PROVIDERS,
  type ActorRole,
  type MetricoolAccountReference,
} from "./types.js";
import type { IdentityConfig } from "./identity.js";
import { ANTHROPIC_DEFAULT_MODEL, BYTEPLUS_DEFAULT_BASE_URL, BYTEPLUS_DEFAULT_MODEL } from "./ai-provider.js";

const modeSchema = z.enum(["demo", "live"]);
const repositoryDriverSchema = z.enum(["json", "postgres"]);
const autoReplyDispatchModeSchema = z.enum(["shadow", "live"]);

const accountMapSchema = z.record(
  z.string().min(1),
  z.object({
    userId: z.union([z.string(), z.number()]).transform(String),
    blogId: z.union([z.string(), z.number()]).transform(String),
    instagramProvider: z.enum(METRICOOL_INSTAGRAM_PROVIDERS).default("INSTAGRAMBUSINESS"),
  }),
);

export interface AppConfig {
  host: string;
  port: number;
  dataFile: string;
  persistence: {
    driver: "json" | "postgres";
    jsonFile: string;
    postgresUrl?: string;
    postgresEncryptionKey?: string;
    postgresOrganizationSlug: string;
    postgresOrganizationName: string;
    postgresSeedDemo: boolean;
    allowJsonInLive: boolean;
  };
  mode: "demo" | "live";
  requestedMode: "demo" | "live";
  demoMode: boolean;
  modeReason: "explicit_demo" | "credentials_missing" | "credentials_configured";
  metricool: {
    token?: string;
    baseUrl: string;
    /**
     * Identificador de la cuenta Metricool dueña del portafolio. Es independiente del
     * `blogId` de cada marca: se necesita para listar las marcas disponibles, que es
     * justamente el paso previo a conocer cualquier `blogId`.
     */
    userId?: string;
    fallbackAccount?: MetricoolAccountReference;
    allowFallbackAccount: boolean;
    accounts: Record<string, MetricoolAccountReference>;
    /** Proveedor de Instagram por defecto (METRICOOL_INSTAGRAM_PROVIDER). */
    defaultInstagramProvider: MetricoolAccountReference["instagramProvider"];
    /**
     * Vincula automáticamente, en cada sincronización, las marcas del catálogo de Metricool
     * con canales legibles. Activo por defecto en live (SAC_FLOW_METRICOOL_AUTO_LINK).
     */
    autoLink: boolean;
    /** blogIds que nunca se vinculan automáticamente (SAC_FLOW_METRICOOL_EXCLUDED_BLOG_IDS). */
    excludedBlogIds: string[];
  };
  /**
   * Correo saliente (avisos al equipo, p. ej. plazo prometido por la IA vencido). Apagado si no hay
   * SMTP. `appUrl` arma los enlaces a wiwo.sac en los correos.
   */
  /** MCP de wiwo.me (Live). La llave no va aquí: un admin la pega en Configuración y queda cifrada. */
  wiwoMeMcpUrl: string;
  mail: {
    smtpUrl?: string;
    from?: string;
    appUrl?: string;
  };
  /** Whisper interno para notas de voz (vacío = apagado). */
  transcription: {
    url?: string;
    key?: string;
    intervalMs: number;
  };
  operations: {
    inboxSyncEnabled: boolean;
    outboundSendsDisabled: boolean;
    externalNodesDisabled: boolean;
    metricoolMutationsDisabled: boolean;
    manualRepliesEnabled: boolean;
    autoReplyDispatchMode: "shadow" | "live";
    autoReplyMaxPending: number;
  };
  automation: {
    credentialEncryptionKey: string;
  };
  security: {
    apiKey?: string;
    requireApiKey: boolean;
    corsOrigins: boolean | string[];
    securityHeaders: boolean;
    /**
     * Proxies cuya cabecera X-Forwarded-* se acepta (IP real del cliente y protocolo). El
     * puerto se publica solo en 127.0.0.1, así que por defecto se confía en direcciones locales
     * y privadas (Apache en el host llega por el puente de Docker).
     */
    trustProxy: string | boolean;
    /** Detrás de un proxy, una solicitud que llegó por HTTP se redirige a HTTPS y se envía HSTS. */
    forceHttps: boolean;
    enforceOriginCheck: boolean;
    rateLimit: {
      enabled: boolean;
      windowMs: number;
      max: number;
    };
    actorContext: {
      require: boolean;
      trustHeaders: boolean;
      defaultRole: ActorRole;
    };
  };
  auth: IdentityConfig;
  /**
   * Clave de lectura servidor-a-servidor para las rutas de integración. Existe aparte de
   * la sesión de usuario porque un consumidor como METRIQ no tiene navegador ni cookie;
   * solo habilita lecturas y nunca alcanza al resto de la API.
   */
  /**
   * Claves de lectura de las rutas de integración (METRIQ). Admite varias, separadas por
   * comas, para rotar sin cortes: se agrega la nueva, METRIQ la adopta y se retira la vieja.
   */
  serviceApiKeys: string[];
  /**
   * Clasificación con IA en modo sombra. Apagada por defecto; sin clave no hace nada. La clave
   * nunca sale del servidor ni se publica en /api/ai/status.
   */
  /**
   * WhatsApp por Baileys (WhatsApp Web, no oficial). La sesión vive en el worker
   * (server/whatsapp-worker.ts); la API solo guarda los números y recibe lo que el worker le
   * entrega por las rutas internas, autenticadas con `workerKey`.
   */
  whatsapp: {
    /**
     * Clave compartida API ↔ worker (SAC_FLOW_WHATSAPP_WORKER_KEY, 32+ caracteres). Con ella,
     * WhatsApp queda en vivo; quién puede usarlo se decide por persona en la base
     * (`user_access.whatsapp_enabled`, activado por defecto), no con variables de entorno.
     */
    workerKey?: string;
    /** Carpeta de las sesiones de WhatsApp (credenciales), fuera del repositorio. */
    authDir: string;
    /** Pausas y topes por número para que el envío se vea humano y no dispare el antispam. */
    pacing: WhatsAppPacingConfig;
    /** Un mismo texto exacto a más de este número de chats en 30 minutos se bloquea. */
    repeatedTextLimit: number;
    /**
     * WiWO Talk: cada cuántos minutos se concilian las conversaciones recientes de cada conexión
     * (0 = solo webhook y "Sincronizar ahora"). Las claves de cada conexión viven en la base.
     */
    wiwoTalkSyncMinutes: number;
  };
  ai: {
    enabled: boolean;
    provider: "byteplus" | "anthropic";
    model: string;
    baseUrl: string;
    apiKey?: string;
    /** Marcas cuyos mensajes pueden salir al proveedor: "all" o la lista de ids autorizados. */
    brandIds: "all" | string[];
    batchSize: number;
    maxPerRun: number;
    intervalSeconds: number;
    lookbackDays: number;
    timeoutMs: number;
    /** Cada cuánto el asistente IA por marca mira los DMs nuevos (0 = no corre). */
    agentIntervalMs: number;
  };
  serveFrontend: boolean;
  frontendDir: string;
}

function parseAiBrandIds(raw: string | undefined): "all" | string[] {
  const value = (raw || "").trim();
  if (value === "*") return "all";
  return [...new Set(value.split(",").map((id) => id.trim()).filter(Boolean))];
}

export interface WhatsAppPacingConfig {
  /** Pausa mínima y máxima (al azar) entre dos envíos del mismo número. */
  minGapMs: number;
  maxGapMs: number;
  maxPerMinute: number;
  maxPerHour: number;
  /** Tope de mensajes por día y número (como WiWO Talk). */
  maxPerDay: number;
  /** Pausa extra al pasar a otro chat y al enviar un archivo, para no parecer un bot. */
  chatChangeExtraMs: number;
  attachmentExtraMs: number;
  /** "Escribiendo…" según el largo del texto, acotado entre un mínimo y un máximo. */
  typingMsPerChar: number;
  typingMinMs: number;
  typingMaxMs: number;
}

/**
 * Clave API ↔ worker de WhatsApp. Si no se define una propia, se deriva de SAC_FLOW_API_KEY, que
 * la API y los workers ya comparten: así WhatsApp funciona sin configurar nada más en el servidor.
 * La derivación es de un solo sentido (HMAC), no expone la clave del sitio y no sirve como ella.
 */
export function whatsappWorkerKey(env: NodeJS.ProcessEnv): string | undefined {
  const explicit = env.SAC_FLOW_WHATSAPP_WORKER_KEY?.trim() || undefined;
  if (explicit) {
    if (explicit.length < 32) throw new Error("SAC_FLOW_WHATSAPP_WORKER_KEY debe tener al menos 32 caracteres.");
    return explicit;
  }
  const siteKey = env.SAC_FLOW_API_KEY?.trim();
  if (!siteKey) return undefined;
  return createHmac("sha256", siteKey).update("wiwo.sac:whatsapp-worker:v1").digest("base64url");
}

function loadWhatsAppConfig(env: NodeJS.ProcessEnv, cwd: string): AppConfig["whatsapp"] {
  const workerKey = whatsappWorkerKey(env);
  const integer = (value: string | undefined, fallback: number, min: number, max: number) =>
    z.coerce.number().int().min(min).max(max).parse(value?.trim() || fallback);
  const minGapMs = integer(env.SAC_FLOW_WHATSAPP_MIN_GAP_MS, 4_000, 1_000, 600_000);
  const maxGapMs = Math.max(minGapMs, integer(env.SAC_FLOW_WHATSAPP_MAX_GAP_MS, 12_000, 1_000, 600_000));
  const typingMinMs = integer(env.SAC_FLOW_WHATSAPP_TYPING_MIN_MS, 1_500, 0, 60_000);
  return {
    workerKey,
    authDir: path.resolve(env.SAC_FLOW_WHATSAPP_AUTH_DIR?.trim() || path.join(cwd, "data", "whatsapp-auth")),
    pacing: {
      minGapMs,
      maxGapMs,
      maxPerMinute: integer(env.SAC_FLOW_WHATSAPP_MAX_PER_MINUTE, 6, 1, 60),
      maxPerHour: integer(env.SAC_FLOW_WHATSAPP_MAX_PER_HOUR, 60, 1, 1_000),
      maxPerDay: integer(env.SAC_FLOW_WHATSAPP_MAX_PER_DAY, 400, 1, 10_000),
      chatChangeExtraMs: integer(env.SAC_FLOW_WHATSAPP_CHAT_CHANGE_EXTRA_MS, 3_000, 0, 60_000),
      attachmentExtraMs: integer(env.SAC_FLOW_WHATSAPP_ATTACHMENT_EXTRA_MS, 4_000, 0, 60_000),
      typingMsPerChar: integer(env.SAC_FLOW_WHATSAPP_TYPING_MS_PER_CHAR, 45, 0, 500),
      typingMinMs,
      typingMaxMs: Math.max(typingMinMs, integer(env.SAC_FLOW_WHATSAPP_TYPING_MAX_MS, 8_000, 0, 60_000)),
    },
    repeatedTextLimit: integer(env.SAC_FLOW_WHATSAPP_REPEATED_TEXT_LIMIT, 5, 1, 100),
    wiwoTalkSyncMinutes: integer(env.SAC_FLOW_WIWO_TALK_SYNC_MINUTES, 10, 0, 1_440),
  };
}

function loadAiConfig(env: NodeJS.ProcessEnv): AppConfig["ai"] {
  const provider = z.enum(["byteplus", "anthropic"]).parse(env.SAC_FLOW_AI_PROVIDER?.trim() || "byteplus");
  const apiKey = (provider === "anthropic" ? env.ANTHROPIC_API_KEY : env.BYTEPLUS_API_KEY)?.trim() || undefined;
  return {
    enabled: parseBoolean(env.SAC_FLOW_AI_ENABLED, false),
    provider,
    model: env.SAC_FLOW_AI_MODEL?.trim()
      || (provider === "anthropic" ? ANTHROPIC_DEFAULT_MODEL : BYTEPLUS_DEFAULT_MODEL),
    baseUrl: (env.SAC_FLOW_AI_BASE_URL?.trim() || BYTEPLUS_DEFAULT_BASE_URL).replace(/\/$/, ""),
    apiKey,
    brandIds: parseAiBrandIds(env.SAC_FLOW_AI_BRAND_IDS),
    batchSize: z.coerce.number().int().min(1).max(50).parse(env.SAC_FLOW_AI_BATCH_SIZE || 20),
    maxPerRun: z.coerce.number().int().min(1).max(5_000).parse(env.SAC_FLOW_AI_MAX_PER_RUN || 100),
    intervalSeconds: z.coerce.number().int().min(30).max(86_400).parse(env.SAC_FLOW_AI_INTERVAL_SECONDS || 300),
    lookbackDays: z.coerce.number().int().min(1).max(400).parse(env.SAC_FLOW_AI_LOOKBACK_DAYS || 7),
    timeoutMs: z.coerce.number().int().min(5_000).max(300_000).parse(env.SAC_FLOW_AI_TIMEOUT_MS || 60_000),
    agentIntervalMs: z.coerce.number().int().min(0).max(3_600).parse(env.SAC_FLOW_AI_AGENT_INTERVAL_SECONDS ?? 20) * 1_000,
  };
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function parseAccounts(raw: string | undefined): Record<string, MetricoolAccountReference> {
  if (!raw) return {};
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new Error("METRICOOL_ACCOUNTS_JSON debe contener JSON válido.");
  }
  const result = accountMapSchema.safeParse(decoded);
  if (!result.success) {
    throw new Error("METRICOOL_ACCOUNTS_JSON no tiene el formato { accountId: { userId, blogId, instagramProvider? } }.");
  }
  return result.data;
}

function parseCorsOrigins(raw: string | undefined, fallback: boolean | string[]): boolean | string[] {
  const value = raw?.trim();
  if (!value) return fallback;
  if (value === "*") return true;

  const origins = value.split(",").map((origin) => origin.trim()).filter(Boolean);
  if (!origins.length) return fallback;
  for (const origin of origins) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error("SAC_FLOW_CORS_ORIGINS debe contener orígenes absolutos separados por coma.");
    }
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new Error("SAC_FLOW_CORS_ORIGINS solo acepta orígenes http(s).");
    }
  }
  return origins;
}

/** Lista de correos separada por comas, normalizada; rechaza entradas que no parecen correo. */
function parseEmailList(raw: string | undefined): string[] {
  const emails = (raw || "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
  const invalid = emails.filter((email) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email));
  if (invalid.length) throw new Error(`Correo inválido en la allowlist del entorno: ${invalid.join(", ")}`);
  return [...new Set(emails)];
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
): AppConfig {
  const token = (env.METRICOOL_API_TOKEN || env.METRICOOL_TOKEN)?.trim() || undefined;
  const requestedMode = modeSchema.parse(
    env.METRICOOL_MODE || (token ? "live" : "demo"),
  );
  const demoMode = requestedMode === "demo" || !token;
  const modeReason: AppConfig["modeReason"] = requestedMode === "demo"
    ? "explicit_demo"
    : token
      ? "credentials_configured"
      : "credentials_missing";
  if (requestedMode === "live" && !token) {
    throw new Error("METRICOOL_MODE=live requiere METRICOOL_API_TOKEN. Use METRICOOL_MODE=demo para el modo demo.");
  }

  const fallbackUserId = env.METRICOOL_USER_ID?.trim();
  const fallbackBlogId = env.METRICOOL_BLOG_ID?.trim();
  const fallbackInstagramProvider = z.enum(METRICOOL_INSTAGRAM_PROVIDERS).parse(
    env.METRICOOL_INSTAGRAM_PROVIDER || "INSTAGRAMBUSINESS",
  );
  const fallbackAccount = fallbackUserId && fallbackBlogId
    ? { userId: fallbackUserId, blogId: fallbackBlogId, instagramProvider: fallbackInstagramProvider }
    : undefined;

  const port = z.coerce.number().int().min(1).max(65_535).parse(env.PORT || 8787);
  const production = env.NODE_ENV === "production";
  const apiKey = env.SAC_FLOW_API_KEY?.trim() || undefined;
  // Con inicio de sesión (Google o prueba local) la sesión firmada reemplaza a la clave
  // compartida del sitio: no se le pide además SAC_FLOW_API_KEY al navegador.
  if (env.SAC_FLOW_AUTH_MODE?.trim() === "firebase") {
    throw new Error("SAC_FLOW_AUTH_MODE=firebase ya no existe: use SAC_FLOW_AUTH_MODE=google con GOOGLE_OAUTH_CLIENT_ID y GOOGLE_OAUTH_CLIENT_SECRET.");
  }
  const authMode = z.enum(["local", "google", "dev"]).parse(env.SAC_FLOW_AUTH_MODE || "local");
  if (authMode === "dev" && production) {
    throw new Error("SAC_FLOW_AUTH_MODE=dev es solo para pruebas locales y no puede usarse con NODE_ENV=production.");
  }
  const requireApiKey = authMode !== "local"
    ? false
    : parseBoolean(env.SAC_FLOW_REQUIRE_API_KEY, production || requestedMode === "live");
  if (requireApiKey && !apiKey) {
    throw new Error("SAC_FLOW_API_KEY debe estar configurado cuando SAC_FLOW_REQUIRE_API_KEY está activo.");
  }
  const corsOrigins = parseCorsOrigins(
    env.SAC_FLOW_CORS_ORIGINS,
    production || requestedMode === "live" ? false : true,
  );
  const securityHeaders = parseBoolean(env.SAC_FLOW_SECURITY_HEADERS, production || requestedMode === "live");
  const trustProxyRaw = env.SAC_FLOW_TRUST_PROXY?.trim();
  const trustProxy: string | boolean = !trustProxyRaw
    ? "loopback,linklocal,uniquelocal"
    : ["false", "0", "no", "off"].includes(trustProxyRaw.toLowerCase()) ? false : trustProxyRaw;
  const forceHttps = parseBoolean(env.SAC_FLOW_FORCE_HTTPS, production || requestedMode === "live");
  const enforceOriginCheck = parseBoolean(
    env.SAC_FLOW_ENFORCE_ORIGIN_CHECK,
    production || requestedMode === "live",
  );
  const rateLimitEnabled = parseBoolean(env.SAC_FLOW_RATE_LIMIT_ENABLED, production || requestedMode === "live");
  const rateLimitWindowMs = z.coerce.number().int().min(1_000).max(3_600_000).parse(
    env.SAC_FLOW_RATE_LIMIT_WINDOW_MS || 60_000,
  );
  const rateLimitMax = z.coerce.number().int().min(1).max(100_000).parse(env.SAC_FLOW_RATE_LIMIT_MAX || 600);
  const allowFallbackAccount = parseBoolean(env.METRICOOL_ALLOW_FALLBACK_ACCOUNT, demoMode);
  const requireActorContext = parseBoolean(env.SAC_FLOW_REQUIRE_ACTOR_CONTEXT, false);
  const trustActorHeaders = parseBoolean(env.SAC_FLOW_TRUST_ACTOR_HEADERS, requireActorContext);
  const defaultRole = z.enum(ACTOR_ROLES).parse(env.SAC_FLOW_DEFAULT_ROLE || "admin");

  // Identidad propia (Google o prueba local). Cuando está activa reemplaza tanto la clave
  // compartida como los headers de gateway: el actor sale de la sesión firmada.
  const googleClientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim() || undefined;
  const googleClientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || undefined;
  const googleRedirectUri = env.GOOGLE_OAUTH_REDIRECT_URI?.trim()
    || (production ? undefined : "http://localhost:5173/api/auth/google/callback");
  if (authMode === "google" && (!googleClientId || !googleClientSecret || !googleRedirectUri)) {
    throw new Error("SAC_FLOW_AUTH_MODE=google requiere GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET y, en producción, GOOGLE_OAUTH_REDIRECT_URI.");
  }
  // Correo saliente (opcional): smtp(s)://usuario:clave@servidor:puerto. Sin él no se envían correos.
  const smtpUrl = env.SAC_FLOW_SMTP_URL?.trim() || undefined;
  if (smtpUrl && !/^smtps?:\/\//i.test(smtpUrl)) throw new Error("SAC_FLOW_SMTP_URL debe empezar con smtp:// o smtps://.");
  const mailFrom = env.SAC_FLOW_MAIL_FROM?.trim() || undefined;
  if (smtpUrl && !mailFrom) throw new Error("SAC_FLOW_SMTP_URL requiere SAC_FLOW_MAIL_FROM (remitente, p. ej. \"wiwo.sac <avisos@dominio>\").");
  const appUrl = (env.SAC_FLOW_PUBLIC_URL?.trim() || (googleRedirectUri ? new URL(googleRedirectUri).origin : "")).replace(/\/$/, "") || undefined;
  // Whisper en el propio servidor para notas de voz: http(s)://servicio:puerto. Vacío = sin transcribir.
  const transcriptionUrl = env.SAC_FLOW_TRANSCRIPTION_URL?.trim() || undefined;
  if (transcriptionUrl && !/^https?:\/\//i.test(transcriptionUrl)) throw new Error("SAC_FLOW_TRANSCRIPTION_URL debe empezar con http:// o https://.");
  const transcriptionKey = env.SAC_FLOW_TRANSCRIPTION_KEY?.trim() || undefined;
  const transcriptionSeconds = Number(env.SAC_FLOW_TRANSCRIPTION_INTERVAL_SECONDS || 30);
  const sessionSecret = env.SAC_FLOW_AUTH_SESSION_SECRET?.trim() || undefined;
  if (sessionSecret && sessionSecret.length < 32) {
    throw new Error("SAC_FLOW_AUTH_SESSION_SECRET debe tener al menos 32 caracteres.");
  }
  if (authMode === "google" && production && !sessionSecret) {
    throw new Error("SAC_FLOW_AUTH_MODE=google en producción requiere SAC_FLOW_AUTH_SESSION_SECRET.");
  }
  const serviceApiKeys = (env.SAC_FLOW_SERVICE_API_KEY ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  if (serviceApiKeys.some((key) => key.length < 32)) {
    throw new Error("Cada clave de SAC_FLOW_SERVICE_API_KEY debe tener al menos 32 caracteres.");
  }
  const auth: IdentityConfig = {
    enabled: authMode !== "local",
    provider: authMode === "local" ? undefined : authMode,
    devUsersFile: authMode === "dev"
      ? path.resolve(cwd, env.SAC_FLOW_DEV_AUTH_USERS_FILE?.trim() || "dev-users.example.json")
      : undefined,
    allowedUsersFile: path.resolve(cwd, env.SAC_FLOW_AUTH_ALLOWED_USERS_FILE?.trim() || path.join("data", "allowed-users.json")),
    adminEmails: parseEmailList(env.SAC_FLOW_AUTH_ADMIN_EMAILS),
    supervisorEmails: parseEmailList(env.SAC_FLOW_AUTH_SUPERVISOR_EMAILS),
    allowedEmails: parseEmailList(env.SAC_FLOW_AUTH_ALLOWED_EMAILS),
    allowedDomains: (env.SAC_FLOW_AUTH_ALLOWED_DOMAINS || "")
      .split(",")
      .map((domain) => domain.trim().toLowerCase().replace(/^@/, ""))
      .filter(Boolean),
    google: authMode === "google" && googleClientId && googleClientSecret && googleRedirectUri
      ? { clientId: googleClientId, clientSecret: googleClientSecret, redirectUri: googleRedirectUri }
      : undefined,
    sessionSecret,
    postLoginRedirect: env.SAC_FLOW_AUTH_POST_LOGIN_REDIRECT?.trim() || env.VITE_APP_BASE_PATH?.trim() || "/",
    cookieName: env.SAC_FLOW_AUTH_COOKIE?.trim() || "wiwo_nodes_session",
    sessionTtlMs: z.coerce.number().int().min(3_600_000).max(1_209_600_000).parse(
      env.SAC_FLOW_AUTH_SESSION_TTL_MS || 5 * 24 * 60 * 60 * 1_000,
    ),
    requiredPermission: (env.SAC_FLOW_AUTH_REQUIRED_PERMISSION?.trim() || "sac").toLowerCase(),
    adminPermission: (env.SAC_FLOW_AUTH_ADMIN_PERMISSION?.trim() || "admin").toLowerCase(),
    defaultRole: z.enum(ACTOR_ROLES).parse(env.SAC_FLOW_AUTH_DEFAULT_ROLE || "agent"),
    tenantId: env.SAC_FLOW_AUTH_TENANT_ID?.trim() || "wiwo",
  };
  const repositoryDriver = repositoryDriverSchema.parse(
    env.SAC_FLOW_REPOSITORY || env.SAC_FLOW_STORAGE_DRIVER || "json",
  );
  const postgresUrl = (env.SAC_FLOW_POSTGRES_URL || env.DATABASE_URL)?.trim() || undefined;
  const postgresEncryptionKey = env.SAC_FLOW_POSTGRES_ENCRYPTION_KEY?.trim() || undefined;
  const postgresOrganizationSlug = (env.SAC_FLOW_POSTGRES_ORGANIZATION_SLUG || "techlab-sac").trim();
  const postgresOrganizationName = (env.SAC_FLOW_POSTGRES_ORGANIZATION_NAME || "Techlab SAC").trim();
  const postgresSeedDemo = parseBoolean(env.SAC_FLOW_POSTGRES_SEED_DEMO, demoMode && !production);
  const jsonFile = path.resolve(env.SAC_FLOW_DATA_FILE || path.join(cwd, "data", "sac-flow.json"));
  const allowJsonInLive = parseBoolean(env.SAC_FLOW_ALLOW_JSON_IN_LIVE, !production);
  const inboxSyncEnabled = parseBoolean(env.SAC_FLOW_INBOX_SYNC_ENABLED, false);
  const outboundSendsDisabled = parseBoolean(
    env.SAC_FLOW_DISABLE_OUTBOUND_SENDS || env.SAC_FLOW_OUTBOUND_SENDS_DISABLED,
    false,
  );
  const externalNodesDisabled = parseBoolean(env.SAC_FLOW_DISABLE_EXTERNAL_NODES, true);
  const metricoolMutationsDisabled = parseBoolean(env.SAC_FLOW_DISABLE_METRICOOL_MUTATIONS, true);
  const manualRepliesEnabled = parseBoolean(
    env.SAC_FLOW_ENABLE_MANUAL_REPLIES,
    !metricoolMutationsDisabled,
  );
  const autoReplyDispatchMode = autoReplyDispatchModeSchema.parse(
    env.SAC_FLOW_AUTO_REPLY_DISPATCH_MODE || "shadow",
  );
  const autoReplyMaxPending = z.coerce.number().int().min(1).max(2_000).parse(
    env.SAC_FLOW_AUTO_REPLY_MAX_PENDING || 1_000,
  );
  const credentialEncryptionKey = (
    env.SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY
    || postgresEncryptionKey
    || "local-development-credential-key-not-for-production"
  ).trim();
  if (repositoryDriver === "postgres" && !postgresUrl) {
    throw new Error("SAC_FLOW_REPOSITORY=postgres requiere SAC_FLOW_POSTGRES_URL o DATABASE_URL.");
  }
  if (repositoryDriver === "postgres" && !postgresEncryptionKey) {
    throw new Error("SAC_FLOW_REPOSITORY=postgres requiere SAC_FLOW_POSTGRES_ENCRYPTION_KEY para cifrar referencias Metricool.");
  }
  if (repositoryDriver === "postgres" && postgresOrganizationSlug.length < 2) {
    throw new Error("SAC_FLOW_POSTGRES_ORGANIZATION_SLUG debe tener al menos 2 caracteres.");
  }
  if (repositoryDriver === "json" && requestedMode === "live" && !allowJsonInLive) {
    throw new Error(
      "SAC_FLOW_REPOSITORY=json no está permitido con METRICOOL_MODE=live salvo que SAC_FLOW_ALLOW_JSON_IN_LIVE=true. El destino productivo es SAC_FLOW_REPOSITORY=postgres.",
    );
  }
  if (production && (credentialEncryptionKey === "local-development-credential-key-not-for-production" || credentialEncryptionKey.length < 32)) {
    throw new Error("NODE_ENV=production requiere SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY de al menos 32 caracteres.");
  }

  return {
    host: env.API_HOST?.trim() || "127.0.0.1",
    port,
    dataFile: jsonFile,
    persistence: {
      driver: repositoryDriver,
      jsonFile,
      postgresUrl,
      postgresEncryptionKey,
      postgresOrganizationSlug,
      postgresOrganizationName,
      postgresSeedDemo,
      allowJsonInLive,
    },
    mode: demoMode ? "demo" : "live",
    requestedMode,
    demoMode,
    modeReason,
    metricool: {
      token,
      baseUrl: (env.METRICOOL_BASE_URL || "https://app.metricool.com/api").replace(/\/$/, ""),
      userId: fallbackUserId,
      fallbackAccount,
      allowFallbackAccount,
      accounts: parseAccounts(env.METRICOOL_ACCOUNTS_JSON),
      defaultInstagramProvider: fallbackInstagramProvider,
      autoLink: parseBoolean(env.SAC_FLOW_METRICOOL_AUTO_LINK, !demoMode),
      excludedBlogIds: [...new Set((env.SAC_FLOW_METRICOOL_EXCLUDED_BLOG_IDS || "").split(",").map((id) => id.trim()).filter(Boolean))],
    },
    wiwoMeMcpUrl: parseWiwoMeUrl(env),
    mail: {
      ...(smtpUrl ? { smtpUrl } : {}),
      ...(mailFrom ? { from: mailFrom } : {}),
      ...(appUrl ? { appUrl } : {}),
    },
    transcription: {
      ...(transcriptionUrl ? { url: transcriptionUrl } : {}),
      ...(transcriptionKey ? { key: transcriptionKey } : {}),
      intervalMs: Number.isFinite(transcriptionSeconds) && transcriptionSeconds >= 5 ? transcriptionSeconds * 1000 : 30_000,
    },
    operations: {
      inboxSyncEnabled,
      outboundSendsDisabled,
      externalNodesDisabled,
      metricoolMutationsDisabled,
      manualRepliesEnabled,
      autoReplyDispatchMode,
      autoReplyMaxPending,
    },
    automation: {
      credentialEncryptionKey,
    },
    security: {
      apiKey,
      requireApiKey,
      corsOrigins,
      securityHeaders,
      trustProxy,
      forceHttps,
      enforceOriginCheck,
      rateLimit: {
        enabled: rateLimitEnabled,
        windowMs: rateLimitWindowMs,
        max: rateLimitMax,
      },
      actorContext: {
        require: requireActorContext,
        trustHeaders: trustActorHeaders,
        defaultRole,
      },
    },
    auth,
    serviceApiKeys,
    whatsapp: loadWhatsAppConfig(env, cwd),
    ai: loadAiConfig(env),
    serveFrontend: parseBoolean(env.SERVE_FRONTEND, production),
    frontendDir: path.resolve(env.FRONTEND_DIR || path.join(cwd, "dist", "client")),
  };
}

export function resolveMetricoolAccount(
  config: AppConfig,
  accountId: string,
  stored?: MetricoolAccountReference,
): MetricoolAccountReference | undefined {
  return config.metricool.accounts[accountId]
    || stored
    || (config.metricool.allowFallbackAccount ? config.metricool.fallbackAccount : undefined);
}

/** MCP de wiwo.me: https, o http solo en localhost (para probar con un wiwo.me local). */
function parseWiwoMeUrl(env: NodeJS.ProcessEnv): string {
  const value = (env.WIWO_ME_MCP_URL?.trim() || "https://wiwo.me/api/mcp").replace(/\/$/, "");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("WIWO_ME_MCP_URL no es una URL válida.");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("WIWO_ME_MCP_URL debe usar https (http solo en localhost).");
  }
  return value;
}
