# Contrato HTTP de Flow Studio y SAC Flow

## Alcance y estabilidad

Este documento describe la API Fastify de la beta actual. La base es `/api`; en desarrollo puede llamarse directamente en `http://localhost:8787/api` o a través del proxy Vite desde `http://localhost:5173/api`. El contrato contiene el módulo general `/api/platform/*`, webhooks y las rutas especializadas SAC.

El contrato es `v0`: Techlab debe versionarlo antes de habilitar clientes externos. El MVP incluye una barrera temporal por API key para live/staging y puede aplicar rol/scope de marca desde cabeceras de gateway, pero no implementa SSO nativo ni una identidad propia. OIDC/BFF, RBAC definitivo y aislamiento tenant productivo siguen siendo requisitos previos a producción.

## Convenciones

- JSON UTF-8 para solicitudes/respuestas, salvo la descarga XLSX.
- Fechas en ISO 8601 UTC. Los parámetros de día (`AAAA-MM-DD`) y de mes (`AAAA-MM`) de las cifras se leen en días de Chile (America/Santiago).
- Los IDs son strings opacos; el cliente no debe derivar significado de ellos.
- Todas las respuestas incluyen `X-Request-Id` con un UUID generado por la API. El gateway debe conservarlo en logs y propagarlo a workers/trazas; el valor no contiene PII.
- Un éxito JSON normal usa `{ "data": ..., "meta": ... }`.
- Salud responde un objeto directo y la exportación responde binario.
- `meta` contiene al menos `demoMode: boolean` y `mode: "demo" | "live"`.
- Ninguna respuesta incluye token, `userId` ni `blogId`.
- Los probes `/api/health` y `/api/ready` no están pensados para consumo de la UI y quedan fuera de API key, actor context y rate limit.

### Autenticación temporal

Con `SAC_FLOW_AUTH_MODE=google` (o `dev` en pruebas locales) esta clave compartida no se exige: la sesión de inicio de sesión (ver más abajo) es la única credencial del navegador y `SAC_FLOW_REQUIRE_API_KEY` se ignora. En modo `local`, cuando `SAC_FLOW_REQUIRE_API_KEY=true`, todos los endpoints `/api/*` salvo `/api/health`, `/api/ready` y el inicio de sesión requieren `X-API-Key: <key>`, `Authorization: Bearer <key>` o una sesión temporal válida. En live este requisito está activo por defecto. Es una protección de handoff, no un sustituto de SSO/RBAC.

`POST /api/session` recibe `{ "apiKey": "..." }`, valida la misma clave mediante comparación de tiempo constante y responde `204` con una cookie firmada `sac_flow_session`. La cookie dura 8 horas, usa `HttpOnly`, `SameSite=Strict`, `Path=/api` y agrega `Secure` sobre HTTPS. La firma vive solo en memoria, por lo que reiniciar la API revoca todas las sesiones locales. `DELETE /api/session` responde `204` y expira la cookie. Estas rutas siguen protegidas por same-origin y rate limit; no deben recibir el token de Metricool.

### Contexto temporal de usuario/tenant

Cuando `SAC_FLOW_TRUST_ACTOR_HEADERS=true`, la API lee contexto entregado por el gateway:

```http
X-SAC-User-Id: user-123
X-SAC-User-Name: Nombre visible
X-SAC-Tenant-Id: tenant-abc
X-SAC-Role: viewer | agent | supervisor | admin
X-SAC-Brand-Ids: brand-01,brand-02
```

`X-SAC-Brand-Ids: *` permite todas las marcas dentro del tenant validado por el gateway. Si `SAC_FLOW_REQUIRE_ACTOR_CONTEXT=true`, las rutas protegidas rechazan solicitudes sin usuario, tenant y rol con `401 ACTOR_CONTEXT_REQUIRED`. Los probes `/api/health` y `/api/ready` quedan fuera de esta barrera para que infraestructura pueda verificar liveness/readiness sin credenciales de usuario.

Esta es una frontera de integración, no un SSO propio. Solo debe activarse detrás de un gateway que elimine cabeceras `X-SAC-*` entrantes del navegador y las reconstruya desde una sesión validada.

Roles mínimos del MVP:

Cada ruta exige un **permiso**; los roles son conjuntos de permisos editables desde **Usuarios y roles** (ver más abajo). Cualquier rol puede leer marcas, bandeja, detalle, stats, workflow, catálogo, proyectos, workflows y ejecuciones de su alcance. Los permisos por defecto reproducen los niveles anteriores:

| Permiso | Qué abre | Por defecto |
| --- | --- | --- |
| `inbox.reply` | `POST /api/interactions/:id/reply`, `DELETE /api/interactions/:id/draft`, `GET /api/deliveries` | Agente, Supervisor |
| `inbox.triage` | Notas, `PATCH .../status`, `POST /api/sac/protocol/evaluate` | Agente, Supervisor |
| `inbox.assign` | `PUT .../assignment` sobre sí mismo | Agente, Supervisor |
| `inbox.assign_others` | Asignar a otra persona y soltar casos ajenos | Supervisor |
| `inbox.archive_expired` | `POST /api/interactions/archive-expired` | Supervisor |
| `sync.run` | `POST /api/sync` | Agente, Supervisor |
| `export.xlsx` | `GET /api/export/xlsx` | Supervisor |
| `metrics.read` | `GET /api/metrics`, `GET /api/jobs` | Supervisor |
| `deliveries.reconcile` | `POST /api/deliveries/:id/reconcile` | Supervisor |
| `workflow.edit` | `PUT /api/workflow` sin activar auto-respuesta | Supervisor |
| `workflow.publish` | `POST /api/workflow/publish` y `/rollback` | Admin |
| `automations.run` | Ejecutar/reintentar workflows y ejecuciones, webhooks | Agente, Supervisor |
| `automations.edit` | Crear/editar/publicar/importar/archivar workflows generales, proyectos, carpetas y tags | Admin |
| `brands.manage` | Marcas, referencias Metricool por cuenta, catálogo/importación Metricool, libros y recursos | Admin |

Solo Admin, sin delegación posible: usuarios y roles, credenciales y variables (incluida su lectura), activar la auto-respuesta, `GET /api/security/audit` y `POST /api/jobs/:id/retry`. Sin el permiso la API responde `403 FORBIDDEN` con el nombre del permiso. El actor de servicio del worker tiene fijos `sync.run` e `inbox.reply`.

Además del rol, la API aplica scope por marca en listados, métricas, sincronización, detalle, respuestas, estados, exportación y administración de cuentas. Si el usuario solicita una marca fuera de `X-SAC-Brand-Ids`, responde `403 FORBIDDEN`.

## Integración de solo lectura para MetriQ

Rutas `GET /api/integrations/*` con la clave `SAC_FLOW_SERVICE_API_KEY` (`Authorization: Bearer` o `X-API-Key`; admite varias claves separadas por comas para rotar), independientes de la sesión de usuario y de solo lectura (`405` para otros métodos): `sac-brands` (marcas activas con `datosDesde`/`datosHasta`), `sac-rows` (filas SAC con el formato de MetriQ; solo casos SAC salvo `incluirRuido=true`, estados `Pendiente | En proceso | Resuelto | Derivado`), `sac-totals` (totales por mes, máximo 24 meses), `sac-report` (cifras de Reportes del mes, solo agregados) y `sac-export` (Excel del mes). Todas informan `meta.lastSyncAt`, `meta.lastSyncStatus` y `meta.generatedAt`. Contrato completo con ejemplos: [INTEGRACION_METRIQ.md](INTEGRACION_METRIQ.md).

## Contrato de Automation Studio

Las respuestas del módulo general usan `{ data, meta }`. `meta` incluye `externalNodesDisabled` y `metricoolMutationsDisabled`. Las credenciales nunca incluyen `encryptedData`; las variables secretas muestran un placeholder; input, output y node runs redactan claves sensibles.

### Rutas de lectura

| Método | Ruta | Contenido |
| --- | --- | --- |
| GET | `/api/platform` | Estado público de proyectos, carpetas, tags, workflows, credenciales, variables, versiones y ejecuciones. Para roles distintos de `admin`, `credentials` y `variables` vuelven como `[]` |
| GET | `/api/platform/catalog` | Definiciones de nodos y tipos de credencial |
| GET | `/api/platform/templates` | Plantillas instaladas |
| GET | `/api/platform/workflows` | Lista filtrable por proyecto, archivo y búsqueda |
| GET | `/api/platform/workflows/:id` | Workflow, validación y versiones |
| GET | `/api/platform/executions` | Historial filtrable por workflow, status y mode |
| GET | `/api/platform/executions/:id` | Detalle redactado con recorrido por nodo |

### Lifecycle de workflows

| Método | Ruta | Rol | Efecto |
| --- | --- | --- | --- |
| POST | `/api/platform/workflows` | admin | Crea workflow vacío o desde template |
| PUT | `/api/platform/workflows/:id` | admin | Guarda borrador y crea una versión |
| POST | `/api/platform/workflows/:id/validate` | viewer | Valida sin modificar |
| POST | `/api/platform/workflows/:id/publish` | admin | Publica solo si no hay errores |
| POST | `/api/platform/workflows/:id/rollback` | admin | Crea un borrador nuevo desde un snapshot inmutable |
| POST | `/api/platform/workflows/:id/active` | admin | Activa solo una versión publicada con trigger automático |
| POST | `/api/platform/workflows/:id/archive` | admin | Archiva/restaura y desactiva |
| POST | `/api/platform/workflows/:id/duplicate` | admin | Clona nodos y remapea conexiones |
| POST | `/api/platform/workflows/:id/run` | agent | Ejecuta manualmente y persiste auditoría |
| GET | `/api/platform/workflows/:id/export` | admin | Descarga grafo sin secretos ni asignaciones de credencial |
| POST | `/api/platform/workflows/import` | admin | Importa y remapea IDs; exige validación/publicación posterior |
| POST | `/api/platform/executions/:id/retry` | agent | Reintenta con linaje `retryOf` |

### Recursos y secretos

| Método | Ruta | Rol | Nota |
| --- | --- | --- | --- |
| POST | `/api/platform/credentials` | admin | Cifra el objeto `data` con AES-256-GCM |
| PUT | `/api/platform/credentials/:id` | admin | Reemplaza nombre y/o secreto cifrado |
| DELETE | `/api/platform/credentials/:id` | admin | Rechaza credenciales en uso |
| PUT | `/api/platform/variables` | admin | Upsert por proyecto/clave; secreto opcional |
| DELETE | `/api/platform/variables/:id` | admin | Elimina variable |
| POST | `/api/platform/projects` | admin | Crea proyecto de equipo |
| POST | `/api/platform/folders` | admin | Crea carpeta |
| POST | `/api/platform/tags` | admin | Crea tag |

### Webhooks

`GET|POST|PUT|PATCH /api/webhooks/:path` busca un workflow activo y publicado con `core.webhook` o `core.formTrigger`, ruta y método coincidentes. Acepta JSON y formularios `application/x-www-form-urlencoded`. En la beta hereda API key, actor context, origin check y rate limit globales. Una solicitud del navegador marcada `Sec-Fetch-Site: cross-site` se rechaza con `403 CROSS_SITE_WEBHOOK`, para que un enlace desde otro sitio no lo dispare con la sesión de quien hace clic. La respuesta incluye la salida terminal y `meta.executionId`, o el campo `response` configurado por el workflow.

Un nodo webhook puede exigir además una credencial Bearer o Header Auth cifrada. Esta comprobación usa comparación en tiempo constante y responde `401 WEBHOOK_UNAUTHORIZED` sin revelar el secreto.

Antes de exponer webhooks a terceros se requieren autenticación por webhook, firma/HMAC, idempotencia, límites específicos, replay protection y política de payload/PII.

Crear marcas nuevas requiere rol `admin` y `X-SAC-Brand-Ids: *`, porque una marca nueva aún no pertenece al scope acotado de un actor. Editar o desactivar una marca existente requiere `admin` y acceso a esa marca.

### Errores

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "La solicitud contiene datos inválidos.",
    "details": [
      { "path": "pageSize", "message": "Too big: expected number to be <=200" }
    ]
  },
  "meta": { "demoMode": true, "mode": "demo" }
}
```

`details` es opcional. Los consumidores deben decidir por `error.code`, no por el texto traducido.

### Idempotencia

`POST /workflow/run`, `POST /sync`, `POST /sac/protocol/evaluate`, `POST /interactions/:id/reply`, runs/retries de Automation Studio y webhooks mutables aceptan:

```http
Idempotency-Key: client-operation-unique-id
```

Formato: 8–200 caracteres de `A-Z`, `a-z`, `0-9`, `.`, `_`, `:`, `-`.

- Misma key, mismo scope y mismo payload: devuelve la respuesta guardada con `Idempotent-Replay: true`.
- Misma key y payload distinto: `409 IDEMPOTENCY_KEY_REUSED`.
- Misma key mientras la primera solicitud sigue en curso: `409 IDEMPOTENCY_IN_PROGRESS` y `Retry-After: 3`; la reserva expira tras cinco minutos si el proceso no alcanza a guardar la respuesta final.
- Sin header: en demo la operación funciona, pero el cliente pierde protección contra reintentos.
- En live, sync, envíos, runs/retries generales y webhooks no-GET devuelven `428 IDEMPOTENCY_KEY_REQUIRED` si falta el header.

## Modelos

### PublicBrand

```ts
type PublicBrand = {
  id: string;
  name: string;
  color: string;
  active: boolean;
  sacPolicy?: {
    enabled: boolean;
    locale: string;
    tone: string;
    timeZone: string;
    businessHours?: Record<string, { start: string; end: string } | null>;
    approvedAnswers: Array<{
      id: string;
      intent: string;
      answer: string;
      sourceLabel: string;
      verifiedAt: string;
      expiresAt?: string;
    }>;
  };
  account: {
    id: string;
    brandId: string;
    name: string;
    handle: string;
    channels: Array<"instagram" | "facebook" | "x" | "tiktok" | "youtube" | "linkedin" | "google_business">;
    active: boolean;
    metricoolConfigured: boolean;
    metricool: {
      referenceStored: boolean;
      tokenConfigured: boolean;
      liveReady: boolean;
      source: "none" | "stored" | "env" | "fallback";
      configurationLocked: boolean;
      instagramProvider: "INSTAGRAMBUSINESS" | "INSTAGRAM";
    };
  };
};
```

`metricoolConfigured` y `metricool.liveReady` informan si la API puede resolver token + `userId`/`blogId` en live; no revelan esos valores. `referenceStored` indica si existe una referencia guardada en la persistencia local. `tokenConfigured` es solo un booleano de disponibilidad del token, no el token. `source` permite distinguir referencias por entorno, JSON local o fallback.

### Libro de registros por marca

| Método | Ruta | Rol | Efecto |
| --- | --- | --- | --- |
| GET | `/api/brands/:brandId/workbook` | viewer | Devuelve el contrato público o `null` |
| PUT | `/api/brands/:brandId/workbook` | admin | Descarga y valida en lectura un Google Sheet, luego fija pestañas, encabezados, mapeo y hash |
| GET | `/api/brands/:brandId/workbook/export` | viewer | Descarga una copia XLSX con interacciones de la marca agregadas sin alterar la fuente |

`PUT` acepta `{ "spreadsheetUrl": "https://docs.google.com/spreadsheets/d/.../edit" }`. La API solo permite HTTPS sobre `docs.google.com`, construye internamente la URL de exportación y limita tamaño/tiempo. No sigue URLs de otros hosts y nunca escribe en Google. Una exportación se bloquea con `WORKBOOK_EXPORT_FAILED` si el hash de pestañas o encabezados cambió desde la validación; el administrador debe revalidar explícitamente. Las columnas desconocidas se preservan vacías y no se inventan campos. El contrato de Converse usa exactamente `Histórico!A:I`.

### QA y centro documental por marca

| Método | Ruta | Rol | Efecto |
| --- | --- | --- | --- |
| GET/PUT | `/api/brands/:brandId/qa-workbook` | viewer/admin | Lee o valida el Google Sheet de respuestas aprobadas y actualiza la base de conocimiento local |
| GET | `/api/brands/:brandId/qa-workbook/template` | viewer | Descarga una plantilla XLSX vacía con el contrato QA |
| GET/POST | `/api/brands/:brandId/resources` | viewer/admin | Lista o registra enlaces HTTPS del centro documental |
| DELETE | `/api/brands/:brandId/resources/:resourceId` | admin | Elimina solo la referencia local; los libros gestionados se desconectan desde su flujo específico |

El importador QA solo incorpora filas con estado aprobado/activo y exige columnas de pregunta, respuesta y estado. Los recursos son metadatos y enlaces HTTPS; no se suben binarios ni se modifica el archivo fuente.

### Interaction

`GET /api/interactions/:id/conversation` devuelve el historial cronológico disponible en la persistencia local. `scope=thread` (default) conserva el hilo estricto del proveedor; `scope=contact` reúne la actividad de la persona dentro de la misma cuenta y plataforma sin cambiar las reglas de reconciliación. `meta.contactKey` (con `scope=contact`) y, para comentarios y reseñas, `meta.postKey` (la misma clave de publicación de `/api/inbox/posts`) permiten abrir el mensaje en su chat o publicación. `DELETE /api/interactions/:id/draft` exige `expectedVersion`, elimina únicamente el borrador local y devuelve `externalWrites: false`; nunca elimina el mensaje del cliente ni llama a Metricool.

```ts
type Interaction = {
  id: string;
  externalId: string;
  brandId: string;
  accountId: string;
  channel: "instagram" | "facebook" | "x" | "tiktok" | "youtube" | "linkedin" | "google_business" | "whatsapp";
  type: "dm" | "comment" | "review";
  direction: "inbound" | "outbound";
  customerName: string;
  customerHandle: string;
  text: string;
  category: string;
  sentiment: "positive" | "neutral" | "negative";
  confidence: number;
  status: "new" | "pending" | "drafted" | "replied" | "escalated" | "resolved";
  source: "demo" | "metricool" | "planilla" | "whatsapp";
  version: number;
  createdAt: string;
  updatedAt: string;
  assignedTo?: { userId: string; displayName: string };
  internalNotes: Array<{
    id: string;
    authorId: string;
    authorName: string;
    text: string;
    createdAt: string;
  }>;
  responseText?: string;
  automation?: {
    protocolVersion: "sac-v1";
    evaluatedAt: string;
    intent: string;
    risk: "low" | "medium" | "high" | "critical";
    classificationConfidence: number;
    knowledge: {
      status: "approved" | "missing" | "live_source_required" | "not_required";
      sourceIds: string[];
    };
    conversation: {
      key: string;
      messageCount: number;
      inboundCount: number;
      outboundCount: number;
      continuation: boolean;
    };
    replyWindow: { eligible: boolean; expiresAt: string };
    recommendedRoute: "auto_reply" | "draft" | "human_review" | "quarantine" | "ignore";
    effectiveRoute: "auto_reply" | "draft" | "human_review" | "quarantine" | "ignore";
    reasonCodes: string[];
    proposal?: { text: string; templateId: string; sourceIds: string[] };
  };
  /** Clasificación de IA en modo sombra; no cuenta en Reportes. */
  aiTriage?: {
    categoria: string;
    tonalidad: "positive" | "neutral" | "negative";
    esCasoSac: boolean;
    requiereDerivacion: boolean;
    sensible: boolean;
    motivoSensible?: string;
    /** Desde `sac-triage-v3`: ninguno, reaccion_social, etiquetas_concurso, spam_promocional o estafa_phishing. */
    ruido?: string;
    /** Desde `sac-triage-v4`: si la IA, leyendo el mensaje, lo ve crítico; confirma o descarta la palabra gatillo (ver `criticalReasonOf`). */
    critico?: boolean;
    /** Motivo breve cuando `critico` es true («amenaza de demanda»); puede ser el `criticalReason` de un crítico sin palabra gatillo. */
    motivoCritico?: string;
    confianza: number;
    clasificadoEn: string;
    proveedor: "byteplus" | "anthropic";
    modelo: string;
    promptVersion: string;
  };
  respondedAt?: string;
  metricoolRef?: {
    provider?: "FACEBOOK" | "INSTAGRAM" | "INSTAGRAMBUSINESS" | "TWITTER" | "TIKTOKBUSINESS" | "YOUTUBE" | "LINKEDIN" | "GMB";
    conversationId?: string;
    recipient?: string;
    objectId?: string;
    commentId?: string;
    postId?: string;
    actorId?: string;
    threadId?: string;
    parentCommentId?: string;
    contentContext?: {
      kind: "text" | "story_reply" | "story_mention" | "reaction" | "attachment" | "unsupported" | "deleted" | "unavailable";
      mediaUrls?: string[];
      permalink?: string;
      storyId?: string;
    };
    post?: {
      id: string;
      url?: string;
      text?: string;
      mediaUrl?: string;
      publishedAt?: string;
    };
  };
  audit: Array<{
    id: string;
    at: string;
    action: "ingested" | "classified" | "automation_evaluated" | "draft_created" | "delivery_reconciled" | "reply_sent" | "escalated" | "status_changed" | "assigned" | "unassigned" | "note_added";
    actor: "system" | "workflow" | "agent";
    detail: string;
    metadata?: Record<string, string | number | boolean>;
  }>;
};
```

`confidence` está entre 0 y 1. `version` comienza en 1 y aumenta con cada mutación del caso; las escrituras deben enviar `expectedVersion` para impedir que un agente sobrescriba trabajo más reciente. `internalNotes` es información interna de SAC Flow y nunca se envía a Metricool. Los payloads recién normalizados desde Metricool pueden comenzar con categoría `sin_clasificar`, sentimiento neutral y confianza 0, pero `/sync` los hace pasar inmediatamente por `sac-v1`. `automation.recommendedRoute` conserva la decisión ideal y `effectiveRoute` incorpora bloqueos operativos como el cortacorriente o la falta de infraestructura de entrega.

### Workflow

```ts
type Workflow = {
  id: string;
  name: string;
  enabled: boolean;
  pollIntervalMinutes: number;
  autoReplyEnabled: boolean;
  autoReplyAccountIds: string[];
  minimumConfidence: number;
  requireHumanFor: string[];
  businessHoursOnly: boolean;
  updatedAt: string;
  lastRunAt?: string;
  lastRunStatus?: "success" | "partial" | "failed";
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
};

type WorkflowConnectorType = "smoothstep" | "bezier" | "straight";

type WorkflowEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
  connectorType?: WorkflowConnectorType;
};
```

Tipos de nodo: `schedule`, `metricool`, `normalize`, `deduplicate`, `classify`, `guardrail`, `reply`, `excel`, `escalate`.

`connectorType` define el trazado visual por conexión: `smoothstep` es ortogonal suavizado y el valor compatible para datos antiguos, `bezier` es curvo y `straight` es recto. No modifica la semántica de ejecución del DAG.

El estado demo inicial es `autoReplyEnabled=false` y `autoReplyAccountIds=[]`. `confirmAutoReply` es un campo de confirmación del request PUT; no se persiste.

### WorkflowRun

```ts
type WorkflowRun = {
  id: string;
  kind: "simulation" | "sync";
  startedAt: string;
  finishedAt: string;
  status: "success" | "partial" | "failed";
  demoMode: boolean;
  accountIds: string[];
  totals: {
    fetched: number;
    created: number;
    duplicates: number;
    drafted: number;
    replied: number;
    escalated: number;
    errors: number;
  };
  auditTrail: Array<{
    id: string;
    node: string;
    status: "success" | "skipped" | "warning" | "failed";
    detail: string;
    count?: number;
    at: string;
  }>;
};
```

## Endpoints

### `GET /api/health`

No recibe parámetros. Desde internet (solicitud que llega por el proxy, con `X-Forwarded-For`) y sin sesión válida responde solo `{ status, service, timestamp }`; el detalle (modo, Metricool, cortacorrientes, seguridad, persistencia) queda para las sondas internas sin proxy y para personas con sesión. Lo mismo aplica a `GET /api/ready`, que sin sesión desde internet conserva su código 200/503 pero no incluye `checks`.

```json
{
  "status": "ok",
  "service": "sac-flow-api",
  "timestamp": "2026-08-11T20:00:00.000Z",
  "mode": "demo",
  "demoMode": true,
  "modeReason": "explicit_demo",
  "metricool": {
    "configured": false,
    "accountOverrides": 0,
    "fallbackAccountConfigured": false,
    "fallbackAccountActive": false
  },
  "operations": {
    "outboundSendsDisabled": false,
    "externalNodesDisabled": true,
    "metricoolMutationsDisabled": true,
    "autoReplyDispatchMode": "shadow",
    "autoReplyMaxPending": 1000
  },
  "security": {
    "apiKeyRequired": false,
    "cors": "any",
    "securityHeaders": false,
    "rateLimitEnabled": false,
    "actorContextRequired": false,
    "trustedActorHeaders": false,
    "defaultRole": "admin"
  },
  "persistence": {
    "ready": true,
    "driver": "json",
    "jsonLiveAllowed": true
  }
}
```

`modeReason` puede ser `explicit_demo` o `credentials_configured` en un arranque válido. Si se solicita `METRICOOL_MODE=live` sin token, el servidor falla al arrancar. Este endpoint indica liveness/configuración básica; no debe usarse como prueba de que el repositorio está consultable.

### `GET /api/ready`

No recibe parámetros. Devuelve 200 si el proceso puede leer su repositorio configurado (catálogo de marcas/workflow, últimas ejecuciones y conteos); devuelve 503 si la dependencia de persistencia no está lista. `brands`, `interactions` y `deliveries` son conteos (`count(*)` en PostgreSQL): el probe no materializa las interacciones, de modo que su costo no crece con el volumen de la bandeja, y `deliveries` informa el total real en vez de las primeras 500 filas.

```json
{
  "status": "ready",
  "service": "sac-flow-api",
  "timestamp": "2026-08-12T14:30:00.000Z",
  "checks": {
    "repository": {
      "status": "ok",
      "driver": "json",
      "brands": 20,
      "interactions": 60,
      "deliveries": 0
    },
    "metricool": {
      "status": "ok",
      "mode": "demo",
      "configured": false
    },
    "outboundSends": {
      "status": "enabled"
    },
    "inboxSync": {
      "enabled": true,
      "intervalMinutes": 5,
      "lastRunStatus": "success",
      "lastRunAt": "2026-08-12T14:25:00.000Z"
    }
  },
  "meta": { "demoMode": true, "mode": "demo" }
}
```

Readiness no hace llamadas externas a Metricool; solo confirma configuración local y disponibilidad del repositorio. En producción, Techlab debe ampliar el probe del adaptador PostgreSQL con timeout/pool y mantener checks externos separados para no bloquear despliegues por una caída temporal de Metricool.

### `GET /api/metrics`

Devuelve métricas agregadas en formato Prometheus `text/plain; version=0.0.4`. Requiere rol `supervisor` o superior; si `SAC_FLOW_REQUIRE_API_KEY=true`, también requiere API key. No incluye texto de conversaciones, nombres de clientes, handles, `userId`, `blogId` ni token.

Ejemplo abreviado:

```text
# HELP sac_flow_up Whether the SAC Flow API can produce metrics.
# TYPE sac_flow_up gauge
sac_flow_up 1
sac_flow_brands_total{active="true"} 20
sac_flow_pending_interactions_total 40
sac_flow_protocol_evaluated_total 20
sac_flow_protocol_routes_total{route="draft"} 14
sac_flow_protocol_knowledge_total{status="live_source_required"} 8
sac_flow_workflow_auto_reply_enabled 0
sac_flow_outbound_sends_disabled 1
sac_flow_jobs_total{status="dead"} 0
sac_flow_oldest_job_state_age_seconds{status="dead"} 0
sac_flow_jobs_overdue_total{status="retry"} 0
sac_flow_mode_info{mode="demo",repository="json"} 1
```

Métricas incluidas:

- marcas y cuentas por estado activo;
- interacciones por red, tipo, estado y fuente;
- pendientes operativos;
- cobertura del protocolo SAC por ruta efectiva y estado de conocimiento;
- estado global de auto-respuesta, allowlist y kill switch;
- modo runtime y driver de repositorio;
- estado de la última ejecución si existe;
- runs de sincronización por resultado y totales fetched/created/duplicate/error;
- jobs durables por estado, antigüedad del job más viejo en `retry`/`dead` y jobs `queued`/`retry` cuyo próximo intento ya venció;
- timestamp de la última sincronización exitosa;
- antigüedad del pendiente más viejo y número de casos asignados.

Techlab debe exponer esta ruta solo detrás del gateway/red de observabilidad y scrapearla con una identidad de servicio autorizada. Los umbrales iniciales y el protocolo de respuesta están en [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md).

### Inicio de sesión (`SAC_FLOW_AUTH_MODE=google` o `dev`)

- `GET /api/auth/config` (público): `{ data: { enabled, provider, requiredPermission } }`, con `provider` en `google`, `dev` o `null`. La UI muestra el inicio de sesión cuando `enabled` es `true`.
- `GET /api/auth/google/start` (público, solo `google`): genera `state`, `nonce` y verificador PKCE, los guarda en la cookie firmada `HttpOnly` `wiwo_nodes_session_oauth` (10 minutos, `Path=/api/auth/google`) y responde `302` hacia Google.
- `GET /api/auth/google/callback` (público, solo `google`): Google vuelve con `code` y `state`. La API comprueba el `state`, canjea el código con el client secret y el verificador, verifica firma, audiencia, emisor, vigencia y `nonce` del `id_token`, exige correo verificado y consulta la allowlist del backend (archivo `SAC_FLOW_AUTH_ALLOWED_USERS_FILE`, variables `SAC_FLOW_AUTH_ADMIN_EMAILS`/`SAC_FLOW_AUTH_SUPERVISOR_EMAILS`/`SAC_FLOW_AUTH_ALLOWED_EMAILS` y dominios opcionales). Si todo es válido emite la cookie `HttpOnly` `wiwo_nodes_session` (`SAC_FLOW_AUTH_COOKIE`) y responde `302` a `SAC_FLOW_AUTH_POST_LOGIN_REDIRECT`; si no, `302` al mismo destino con `?login_error=CODIGO` (`ACCOUNT_NOT_ALLOWED`, `PERMISSION_REQUIRED`, `EMAIL_NOT_VERIFIED`, `GOOGLE_CANCELLED`, `OAUTH_STATE_INVALID`, `GOOGLE_TOKEN_INVALID`). El navegador nunca recibe tokens de Google.
- `POST /api/auth/dev-session` (público, solo con `SAC_FLOW_AUTH_MODE=dev`, nunca en producción): recibe `{ "email", "password" }`, valida contra los usuarios ficticios de `SAC_FLOW_DEV_AUTH_USERS_FILE` , emite la misma cookie de sesión y responde con el actor (`userId`, `displayName`, `email`, `role`, `brandIds`, `source`). Errores: `401 INVALID_CREDENTIALS` (mismo mensaje exista o no el correo), `403 PERMISSION_REQUIRED`. Sin ese modo responde `404`.
- Procesos internos: Con inicio de sesión activo, `SAC_FLOW_API_KEY` deja de ser una credencial de navegador y pasa a ser solo interna: con `X-API-Key` o `Authorization: Bearer` abre únicamente `POST /api/sync` (worker) y `POST /api/interactions/:id/reply` (despachador de respuestas automáticas), con un actor de servicio `service:worker`, rol `agent` y todas las marcas. Una clave incorrecta en esas rutas responde `401 UNAUTHORIZED`; en cualquier otra ruta o método la clave no tiene efecto y se exige la cookie de una persona (`401 SESSION_REQUIRED`). Cada uso queda registrado como evento `service_actor`, sin la clave.
- `DELETE /api/auth/session`: responde `204` y expira la cookie. La UI lo usa en **Cerrar sesión**.
- Toda ruta protegida sin cookie válida responde `401 SESSION_REQUIRED`. La allowlist se relee en cada solicitud: quitar a alguien corta su sesión.
- Precedencia del rol, de mayor a menor: archivo `SAC_FLOW_AUTH_ALLOWED_USERS_FILE`; `SAC_FLOW_AUTH_ADMIN_EMAILS` (siempre admin); rol asignado desde **Usuarios y roles** (incluido `none`, sin acceso, que responde `403 ACCESS_REVOKED` y en el callback `?login_error=ACCESS_REVOKED`); `SAC_FLOW_AUTH_SUPERVISOR_EMAILS`; `SAC_FLOW_AUTH_ALLOWED_EMAILS`; dominios permitidos. Un rol asignado también deja entrar a un correo fuera de los dominios. Los roles asignados y el catálogo de roles se cachean hasta 15 segundos por proceso y la caché se descarta al cambiar una asignación o un rol, así que el cambio rige en la siguiente solicitud sin volver a iniciar sesión.

### Usuarios y roles (`admin`)

- `GET /api/admin/users`: `{ data: { users: UserAccessView[], roles: RoleView[], permissions: PermissionDefinition[], adminOnly: string[], masterOnlyPermissions: Permission[], viewer: { masterAdmin: boolean }, policy: { authEnabled, allowedDomains, defaultRole } } }`. `viewer.masterAdmin` es siempre `true`: todo admin (principal o asignado desde la app) tiene las funciones completas; `masterOnlyPermissions` lista los permisos que solo un admin puede otorgar (`brands.manage`, `automations.edit`, `workflow.publish`, `inbox.archive_expired`, `export.xlsx`). `RoleView` = `{ id, name, baseRole, permissions, builtIn, editable, customized, userCount, defaultPermissions?, updatedBy?, updatedAt? }`; `admin` aparece siempre con todos los permisos y `editable: false`. Lista a quienes están en el archivo o en las listas del entorno, tienen un rol asignado o ya iniciaron sesión. `UserAccessView` = `{ email, name, effectiveRole, assignedRole?, assignedBy?, assignedAt?, serverRole, serverSource, locked, lastSignInAt?, isSelf, rolePermissions, permissions, permissionsAdd, permissionsRemove, permissionsUpdatedBy?, permissionsUpdatedAt? }` (`permissions` = los del rol más los ajustes personales), con `effectiveRole`/`assignedRole` = id de un rol (`admin`, `viewer`, `agent`, `supervisor` o un rol propio `rol-…`) o `none` y `serverSource` en `allowlist_file | server_admin | server_supervisor | server_allowed | domain | null`.
- `PUT /api/admin/users/role` con `{ "email", "role" }`: asigna el rol; `role: null` quita la asignación y vuelve a la regla del servidor. El correo va en el cuerpo, nunca en la URL, para que no quede en registros de acceso. Responde el listado completo más `user`. `409 ACCESS_LOCKED` si el correo es el propio, está en `SAC_FLOW_AUTH_ADMIN_EMAILS` o en el archivo; `400 ROLE_NOT_FOUND` si el rol no existe; `400 VALIDATION_ERROR` con correo inválido. Un admin asignado recibe `403 MASTER_ADMIN_REQUIRED` si intenta dar el rol Admin o cambiar a otro admin, y `403 MASTER_ONLY_PERMISSION` si el rol nuevo agregaría a esa persona un permiso de `masterOnlyPermissions` que no tenía (bajar de rol o quitar permisos sí está permitido).
- `PUT /api/admin/users/permissions` con `{ "email", "permissions" }`: ajusta lo que puede hacer una persona en específico. La API guarda la diferencia con su rol como permisos agregados y quitados, así un cambio posterior del rol o de sus permisos se sigue aplicando con esos ajustes encima; `permissions: null` los quita. `409 ACCESS_LOCKED` (propio, admin del entorno o archivo), `409 ADMIN_HAS_ALL` si su rol es Admin, `409 ACCESS_REVOKED` si no tiene acceso, `404 USER_NOT_FOUND` si no está en la lista. Los permisos exclusivos de Admin nunca se pueden agregar. Un admin asignado recibe `403 MASTER_ONLY_PERMISSION` si el ajuste agrega un permiso de `masterOnlyPermissions` que la persona no tenía; quitarlo sí puede.
- Crear, editar, borrar o restablecer roles (`POST`, `PUT` y `DELETE /api/admin/roles…`) es de cualquier admin.
- **Todo admin tiene las funciones completas** (pedido del usuario, noviembre 2026): un admin asignado desde la app puede lo mismo que uno de `SAC_FLOW_AUTH_ADMIN_EMAILS`. Eso incluye dar el rol Admin, cambiar a otros admins, repartir permisos sensibles, editar roles, ocultar clientes (a todos o a una persona), marcar En SAC, WhatsApp por persona, números de WhatsApp y WiWO Talk. `GET /api/me` y `viewer.masterAdmin` responden `true` para todo admin. Esa lista solo protege a sus personas: su rol no se cambia desde la app (`409 ACCESS_LOCKED`), y nadie cambia su propio rol. `403 MASTER_ADMIN_REQUIRED` queda solo para quien no es admin.
- `POST /api/admin/roles` con `{ name, baseRole: viewer|agent|supervisor, permissions }`: crea un rol propio (id `rol-<nombre>`); los permisos desconocidos o de administración se descartan. `409 ROLE_NAME_TAKEN` si el nombre ya existe. Responde el listado más `roleId`.
- `PUT /api/admin/roles/:roleId` con `{ permissions, name? }`: cambia los permisos de un rol de base o propio (el nombre solo en los propios). `409 ROLE_LOCKED` para `admin`.
- `DELETE /api/admin/roles/:roleId`: borra un rol propio (`409 ROLE_IN_USE` si alguien lo tiene asignado) o restablece un rol de base a sus permisos por defecto.
- Un rol propio lleva un `baseRole` que da el nivel nominal (`role` en `/api/me`); los permisos efectivos salen siempre del rol. `GET /api/me` agrega `roleId`, `roleName` y `permissions` (ausente para Admin, que los tiene todos).
- Cada inicio de sesión exitoso (Google o `dev`) registra nombre y fecha en `user_access` (PostgreSQL, migración `0018_access_control.sql`, que también crea `access_roles` y guarda los ajustes personales en `user_access.permissions_add`/`permissions_remove`) o en `userAccess` del JSON local; un fallo al registrarlo no impide entrar. Los registros de la API anotan el cambio de rol sin el correo.

### `PUT /api/admin/users/whatsapp`

Solo admins (`403` para los demás). Body `{ email, enabled }`: activa o apaga WhatsApp para una persona de la lista (`404 USER_NOT_FOUND` si no está). Apagado, no ve DM WhatsApp y la API rechaza sus envíos por WhatsApp (`403 WHATSAPP_DISABLED_FOR_USER`); sus casos y el historial no cambian. Se guarda en `user_access.whatsapp_enabled` (migración `0025_user_whatsapp_enabled.sql`, `true` por defecto para todas las personas) con `whatsapp_updated_by/at`. Responde la lista de Usuarios con `user`; cada persona trae `whatsappEnabled` (y `whatsappUpdatedBy/At` cuando está apagado), y `GET /api/me` trae `whatsappEnabled` de quien inicia sesión.

### `GET /api/me`

Devuelve el contexto seguro que la UI usa para ajustar acciones de solo lectura, coordinación y supervisión. Requiere identidad de nivel `viewer` o superior.

```json
{
  "data": {
    "userId": "user-opaque",
    "displayName": "Agente SAC",
    "tenantId": "tenant-opaque",
    "role": "agent",
    "brandIds": ["brand-01"],
    "source": "google",
    "email": "agente@example.test",
    "masterAdmin": false,
    "whatsappEnabled": true,
    "notificationsSeenAt": "2026-11-25T12:00:00.000Z",
    "hasPicture": true
  },
  "meta": { "demoMode": false, "mode": "live" }
}
```

`brandIds` puede ser `"all"`. `source` indica el origen de la identidad (`local`, `trusted_headers`, `google` o `dev`); `email` solo aparece con sesión de Google o de prueba local y alimenta el menú de perfil. `masterAdmin` es `true` para todo admin (principal o asignado desde la app), y con él la web muestra las funciones de administración: ocultar o mostrar clientes, números de WhatsApp, WiWO Talk. Esta respuesta informa la experiencia visual, pero la autorización sigue aplicándose en cada endpoint servidor.

`whatsappEnabled` es el ajuste individual de WhatsApp (activado por defecto). `notificationsSeenAt` aparece cuando la persona ya marcó su campana como leída: los avisos posteriores cuentan como no leídos. `hasPicture` aparece cuando la sesión de Google trae foto de perfil.

### `GET /api/me/picture`

Foto de la cuenta de Google de quien pregunta (cualquier rol con sesión). El enlace (`picture` del id_token, solo `https://*.googleusercontent.com`) viaja en la cookie de sesión firmada y nunca llega al navegador: la API lo descarga sin credenciales ni redirecciones (solo bytes de imagen reconocibles, máximo 1 MB y 8 s), lo guarda en memoria 12 horas por persona y responde la imagen con `Cache-Control: private, max-age=3600`. Sin foto, o si Google no la entrega: `404 PROFILE_PICTURE_NOT_FOUND` (la web muestra la inicial). Las sesiones iniciadas antes de esta función la reciben al volver a iniciar sesión.

### `PUT /api/me/notifications`

Campana de notificaciones (cualquier rol con sesión). Body `{ seenAt }` (fecha ISO): guarda hasta cuándo leyó la persona sus avisos en `user_access.notifications_seen_at` (migración `0026_user_notifications_seen.sql`). Solo avanza (un valor anterior no retrocede lo guardado) y nunca queda en el futuro (se recorta a ahora). Respuesta `{ stored: true, notificationsSeenAt }`; sin correo de sesión (modo local sin inicio de sesión) responde `{ stored: false }` y la web lo recuerda en el navegador. Fecha inválida: `400 VALIDATION_ERROR`. Los avisos se arman en la web con las mismas filas en vivo de la bandeja (`GET /api/inbox/contacts` y sus cambios); no hay una ruta aparte de notificaciones.

### `PUT /api/me/my-accounts`

«Mis cuentas» de la persona (cualquier rol con sesión). Body `{ accountIds: string[] }` (estricto, hasta 500 ids): guarda la lista completa, sin repetidos, en `user_access.my_account_ids` (migración `0034_user_my_accounts.sql`); una lista vacía se guarda (distinto de «nunca eligió», que queda `NULL`). Es solo una preferencia de orden y filtro: nunca da acceso a nada, y se guardan también las cuentas que hoy no ve, para no perderlas si se las vuelven a mostrar. Respuesta `{ stored: true, myAccountIds }`; sin correo de sesión (modo local) responde `{ stored: false, myAccountIds }` y la web lo recuerda en el navegador. `GET /api/me` devuelve `myAccountIds` solo cuando la persona eligió alguna vez; si no viene y el navegador tenía una elección anterior, la web la sube una vez.

### `GET /api/brands`

Respuesta: `{ data: PublicBrand[], meta: { demoMode, mode, count } }`.

Un store nuevo devuelve 20 marcas demo cuando el actor tiene scope completo. Con contexto de actor, la lista se filtra por `X-SAC-Brand-Ids`. La API omite las referencias privadas de Metricool. Los clientes ocultos (`active: false` o `account.active: false`) solo se devuelven a los admins, para que pueda volver a mostrarlos; para el resto del equipo no existen.

### `POST /api/brands`

Crea una marca y su cuenta social interna. No contacta a Metricool, no crea páginas en Meta y no guarda token.

```json
{
  "id": "brand-21",
  "name": "Marca Nueva",
  "color": "#22c55e",
  "accountId": "account-21",
  "accountName": "Marca Nueva IG",
  "accountHandle": "@marca_nueva",
  "channels": ["instagram", "facebook"],
  "active": true,
  "accountActive": true
}
```

Reglas:

- `id` y `accountId` son opcionales; si faltan, la API genera slugs únicos desde `name`.
- `id`/`accountId`: minúsculas, números y guiones; no comienzan ni terminan con guion.
- `accountHandle`: se normaliza con `@` inicial si falta.
- `color`: hexadecimal `#RRGGBB`.
- `channels`: uno o más de `instagram`, `facebook`, `x`, `tiktok`, `youtube`, `linkedin`, `google_business`.
- Requiere rol `admin` y scope completo `X-SAC-Brand-Ids: *`.
- Duplicados de `brandId`, `accountId` o `accountHandle` responden `409`.

Respuesta: `{ data: PublicBrand, meta: { demoMode, mode, created: true, externalWrites: false } }`.

### `PATCH /api/brands/:brandId`

Actualiza metadatos operativos de una marca/cuenta. No cambia `brandId` ni `accountId`.

```json
{
  "name": "Marca Nueva Editada",
  "color": "#0ea5e9",
  "accountName": "Marca Nueva SAC",
  "accountHandle": "@marca_nueva_sac",
  "channels": ["facebook"],
  "active": true,
  "accountActive": true
}
```

Todos los campos son opcionales, pero debe enviarse al menos uno. Requiere `brands.manage` y acceso a la marca. Si el nuevo handle ya existe en otra cuenta, responde `409 ACCOUNT_HANDLE_ALREADY_EXISTS`. Cambiar `active` o `accountActive` (ocultar o mostrar) exige además admin: si no, `403 MASTER_ADMIN_REQUIRED`; enviarlos con el mismo valor que ya tienen no cuenta como cambio.

Respuesta: `{ data: PublicBrand, meta: { demoMode, mode, updated: true, externalWrites: false } }`.

### `PUT /api/brands/:brandId/visibility`

Oculta (`{ "hidden": true }`) o vuelve a mostrar (`{ "hidden": false }`) un cliente. Cualquier admin (principal o asignado) o supervisor (diciembre 2026); otro rol recibe `403 SAC_USAGE_FORBIDDEN`. Acepta también `whatsapp` (cuentas de WiWO Talk). No borra historial ni contacta a Metricool.

Un cliente oculto (`active` y `account.active` en `false`):

- deja de sincronizar con Metricool (la referencia se conserva, así que la vinculación automática no lo vuelve a crear);
- sale de la bandeja, Inicio, el resumen, Reportes y las rutas de integración de METRIQ (`sac-brands` lo omite; pedirlo por `brandId` responde `409 BRAND_INACTIVE`);
- deja de aparecer en `GET /api/brands` para todos salvo los admins;
- al ocultarlo se retira de `autoReplyAccountIds` y se apaga `autoReplyEnabled` si la allowlist queda vacía.

Al mostrarlo vuelve con todo su historial y la sincronización siguiente trae lo que llegó mientras estuvo oculto.

Respuesta: `{ data: PublicBrand, meta: { demoMode, mode, hidden, externalWrites: false } }`.

### `PUT /api/admin/users/hidden-brands`

Oculta clientes a una persona: `{ "email": string, "brandIds": string[] }`; lista vacía = ve todos. Cualquier admin (principal o asignado); quien no es admin recibe `403`. A un admin no se le pueden ocultar (`409 MASTER_ADMIN_SEES_ALL`); la persona debe estar en la lista (`404 USER_NOT_FOUND`) y cada cliente debe existir (`422 BRAND_NOT_FOUND`).

En cada solicitud de esa persona, la API quita esos clientes de su alcance de marcas: dejan de aparecer en `GET /api/brands`, la bandeja, Inicio, el resumen, Reportes, los exportes y `/api/stats/messages`, y pedirlos directo responde `403`. No se borra nada y cambiar su rol o sus permisos conserva la lista. Se guarda en `user_access.hidden_brand_ids` (migración `0022_user_hidden_brands.sql`); `GET /api/admin/users` devuelve por persona `masterAdmin`, `hiddenBrandIds`, `hiddenBrandsUpdatedBy` y `hiddenBrandsUpdatedAt`.

Respuesta: el listado de `GET /api/admin/users` más `user` con la persona actualizada.

### `GET /api/team/client-visibility` y `PUT /api/team/hidden-brands`

**Clientes por persona** (Supervisor o Admin): lo mismo que la ruta anterior, acotado. `GET` devuelve `{ people: [{ email, name, roleName, lastSignInAt?, hiddenBrandIds, hiddenBrandsUpdatedBy?, hiddenBrandsUpdatedAt? }], brands: [{ id, name, handle }], canManageAll }`: un admin ve a todas las personas con acceso que no son admin; un supervisor, solo a agentes y lectores (nunca a sí mismo, a otros supervisores ni a admins). `brands` son los clientes visibles que ve quien pregunta, y `hiddenBrandIds` se limita a ellos.

`PUT` recibe `{ "email": string, "brandIds": string[] }` (lista vacía = ve todos los que ve quien edita). Persona fuera de su alcance: `403 TEAM_MEMBER_REQUIRED`; cliente que quien edita no ve o no existe: `422 BRAND_NOT_FOUND`. Lo que estaba oculto fuera del alcance de quien edita (p. ej. ocultado por un admin) se conserva. El efecto es el de arriba: solo cambia lo que ve esa persona; la sincronización, los casos y los reportes del resto siguen igual. Respuesta: el mismo objeto del `GET`, actualizado.

### `PUT /api/brands/:brandId/sac-usage`

Marca qué redes de la cuenta usa hoy el equipo en SAC (marca «En SAC» de Clientes): `{ "channels": Channel[] }`; una lista vacía deja la cuenta como «no se usa en SAC». Cualquier admin (principal o asignado); quien no es admin recibe `403`. Se aceptan también redes aún no conectadas en la cuenta: quedan «pendientes» (la web las muestra atenuadas) y valen solas cuando se conecten en Metricool.

Para admins y supervisores es solo una etiqueta para filtrar Clientes y su tablero: no oculta, no deja de sincronizar y no cambia Reportes ni METRIQ. **Agentes** (diciembre 2026): mientras haya al menos una cuenta marcada, el `preHandler` reduce su alcance de marcas a las cuentas con alguna red En SAC, así que solo ven esas en la bandeja, Inicio, chats y `GET /api/brands`; sin ninguna marcada ven todas. Las cuentas sin marcar siguen visibles con todo su historial. Se guarda en `account.sacChannels` (PostgreSQL: `social_accounts.sac_channels`, migración `0021_account_sac_usage.sql`) y viaja en `PublicBrand.account.sacChannels`; ausente significa que nunca se marcó. Al editar los canales de una marca, las redes marcadas que ya no estén conectadas se quitan.

Precarga: al arrancar, la API marca una sola vez (solo si ninguna cuenta tiene el campo definido) las cuentas de la lista del equipo, calzando por nombre o usuario de la cuenta normalizado y por red, nunca por IDs de Metricool (`server/sac-usage.ts`). Lo que no calza queda en el registro `sac_usage_seeded` (`unmatched`). Las redes de la lista se marcan aunque todavía no estén conectadas, y una cuenta de la lista que se vincula después (p. ej. `picharaoficial`) se marca sola al arrancar o al vincularse, solo si nadie le definió la marca antes.

Respuesta: `{ data: PublicBrand, meta: { demoMode, mode, externalWrites: false } }`.

### `DELETE /api/brands/:brandId`

Equivale a `PUT /api/brands/:brandId/visibility` con `{ "hidden": true }` y se conserva por compatibilidad. Mismas reglas: solo admins, no borra historial ni contacta a Metricool.

Respuesta: `{ data: PublicBrand, meta: { demoMode, mode, deactivated: true, hidden: true, autoReplyRemoved: true, externalWrites: false } }`.

### `POST /api/brands/:brandId/manual-records`

Carga manual del Excel BD SAC de una marca, para lo de TikTok y LinkedIn que Metricool no trae (sus DMs y lo registrado en la planilla; los comentarios sí llegan por Metricool y no se duplican). Requiere el permiso `records.import` ("Cargar registros manuales"; por defecto Supervisor y Admin) y acceso a la marca. El cuerpo es el archivo `.xlsx` tal cual, con `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (máximo 8 MB y 20.000 filas); otro tipo responde `415 UNSUPPORTED_MEDIA_TYPE` y un archivo ilegible o sin las columnas de la planilla, `422 MANUAL_RECORDS_FORMAT_INVALID`. Una marca oculta responde `409 BRAND_INACTIVE`.

Query:

- `dryRun=true|false` (por defecto `true`): con `true` solo revisa y cuenta; con `false` guarda los casos nuevos.
- `red=tiktok|linkedin` (opcional): red para las filas sin "Plataforma".
- `archivo` (opcional): nombre del archivo, para la auditoría.

Lee la pestaña "Histórico" si existe (si no, la primera hoja cuyas primeras filas tengan los encabezados) con las columnas de la planilla: "Fecha comentario" y "Reclamo / Mensaje" obligatorias; "Nombre usuario cliente", "Plataforma / RRSS", "Canal" (DM o comentario), "Clasificación / Categoría comentario", "Tonalidad" y "Estado" opcionales. Las filas de otras redes se omiten (ya llegan por Metricool). Cada fila válida se guarda como interacción entrante `source: "planilla"`, marcada a mano como caso SAC (`sacTriage.modelo = "manual"`), con el estado de la planilla (Resuelto, Pendiente, En proceso, Derivado). No duplica: la misma fila ya cargada (huella por marca, fecha, usuario y texto en `externalId`) se cuenta como `yaCargadas`, y el mismo texto que Metricool ya trajo para esa red (mismo día, o hasta 3 días si es distintivo) como `yaEnNodes`.

Estos casos cuentan en Reportes, en el Excel de interacciones y en las rutas de METRIQ, pero no en la bandeja, Inicio ni `GET /api/stats/summary`: ya se atendieron fuera de wiwo.sac y no se responden desde aquí. No escribe en Metricool.

```json
{
  "data": {
    "dryRun": true, "hoja": "Histórico", "leidas": 120, "nuevas": 112, "creadas": 0,
    "yaCargadas": 0, "yaEnNodes": 3, "repetidasEnArchivo": 1, "otraRed": 2, "invalidas": 2,
    "problemas": [{ "fila": 14, "motivo": "Fecha vacía o con formato no reconocido (usa DD/MM/AAAA)." }],
    "porRed": { "tiktok": 98, "linkedin": 14 }, "porTipo": { "comment": 90, "dm": 22 },
    "desde": "2026-10-01", "hasta": "2026-10-31"
  },
  "meta": { "demoMode": false, "mode": "live", "externalWrites": false }
}
```

### `GET /api/manual-records/template`

Plantilla vacía del Excel BD SAC (pestaña "Histórico" más una hoja "Cómo llenar"). Requiere `records.import`.

### `GET /api/accounts/:accountId/metricool`

Devuelve el estado seguro de configuración Metricool de una cuenta. No devuelve `userId`, `blogId` ni token.

```ts
{
  data: {
    accountId: string;
    brandId: string;
    brandName: string;
    accountName: string;
    accountHandle: string;
    active: boolean;
    metricoolConfigured: boolean;
    metricool: {
      referenceStored: boolean;
      tokenConfigured: boolean;
      liveReady: boolean;
      source: "none" | "stored" | "env" | "fallback";
      configurationLocked: boolean;
    };
  };
  meta: { demoMode: boolean; mode: "demo" | "live" };
}
```

### `PUT /api/accounts/:accountId/metricool`

Guarda o reemplaza la referencia `userId`/`blogId` y la variante de conexión Instagram de una cuenta. No guarda el token Metricool y no contacta al proveedor. Exige `brands.manage` y alcance de todas las marcas (`403 FORBIDDEN` con alcance parcial), porque el token es compartido y vincular una marca permite leer sus mensajes. `409 METRICOOL_BRAND_ALREADY_LINKED` si ese `blogId` ya está vinculado a otra cuenta.

```json
{
  "userId": "123456",
  "blogId": "987654",
  "instagramProvider": "INSTAGRAMBUSINESS"
}
```

Reglas:

- `userId` y `blogId`: string o number, 1–120 caracteres después de normalizar.
- `instagramProvider`: `INSTAGRAMBUSINESS` (vía Facebook, default) o `INSTAGRAM` (conexión directa).
- La respuesta nunca incluye los valores recibidos.
- Si la cuenta se resuelve por `METRICOOL_ACCOUNTS_JSON` o fallback activo, la referencia queda guardada, pero la fuente efectiva puede seguir siendo `env` o `fallback`.

Respuesta: mismo `data` seguro de `GET /api/accounts/:accountId/metricool`, con `meta.credentialsStored=true` y `externalWrites=false`.

### `DELETE /api/accounts/:accountId/metricool`

Elimina la referencia `userId`/`blogId` guardada localmente y quita la cuenta de `autoReplyAccountIds`. Si era la única cuenta allowlisted, también apaga `autoReplyEnabled`.

No contacta a Metricool y no elimina credenciales configuradas por variables de entorno ni fallback servidor.

Respuesta: mismo `data` seguro de `GET /api/accounts/:accountId/metricool`, con `meta.credentialsStored=false`, `autoReplyRemoved=true` y `externalWrites=false`.

### `GET /api/interactions`

Filtros opcionales:

| Query | Valores/regla |
| --- | --- |
| `brandId` | string no vacío |
| `accountId` | string no vacío |
| `channel` | `instagram`, `facebook`, `x`, `tiktok`, `youtube`, `linkedin` o `google_business` |
| `type` | `dm`, `comment` o `review` |
| `status` | `new`, `pending`, `drafted`, `replied`, `escalated`, `resolved` |
| `sentiment` | `positive`, `neutral`, `negative` |
| `assignment` | `assigned` o `unassigned` |
| `assigneeId` | ID opaco del responsable; máximo 120 caracteres |
| `search` | 1–200 caracteres; busca texto, cliente, handle, categoría, respuesta y responsable |
| `from` / `to` | fecha ISO; `from` no puede superar `to` |
| `page` | entero ≥ 1; default 1 |
| `pageSize` | entero 1–200; default 50 |

Orden: `createdAt` descendente.

En cada sincronización live, la API intenta leer `GET /v2/settings/brands/{blogId}` para detectar las redes realmente conectadas. Si Metricool no permite esa lectura, continúa con `account.channels`; la detección es de solo lectura y no altera conexiones ni configuración remota.

```json
{
  "data": [],
  "pagination": {
    "page": 1,
    "pageSize": 50,
    "total": 0,
    "totalPages": 1
  },
  "meta": { "demoMode": true, "mode": "demo" }
}
```

### `GET /api/inbox/revision`

Rol `viewer`. Responde `{ data: { revision } }`, una cadena opaca que cambia con cada escritura exitosa en la API (sincronización, borrador, respuesta, asignación, estado, marcas…) y nunca con lecturas ni con rutas de sesión. El prefijo cambia en cada arranque de la API. La UI la usa como punto de partida para los cambios en vivo (abajo).

### `GET /api/inbox/changes?since=<revision>`

Rol `viewer`. Bandeja en vivo: responde `{ data: { revision, full, contacts } }` con solo los contactos (mismo formato que `/api/inbox/contacts`) de las personas cuyos casos cambiaron después de `since`, dentro del alcance de marcas del actor. Cada escritura de casos en la API (respuesta, borrador, estado, asignación, nota, marca para el reporte, sincronización con Metricool, archivado) queda anotada por revisión. `full: true` (sin contactos) pide descargar la bandeja completa: revisión de otro arranque o demasiado antigua (se recuerdan las últimas 1.000), más de 2.000 casos cambiados, o un cambio de catálogo (marcas, flujo) que no dice qué casos tocó. La lectura de origen se comparte entre todos los navegadores que piden la misma revisión.

### `GET /api/inbox/stream`

Rol `viewer` (exige sesión). Server-Sent Events (`text/event-stream`, sin caché, `X-Accel-Buffering: no`): al conectar envía `event: revision` con la revisión actual, luego un `event: revision` en cada cambio y un `event: ping` cada 25 s. Solo lleva el número de revisión; el navegador pide el detalle a `/api/inbox/changes` con su sesión, así nadie recibe casos fuera de su alcance. Máximo 300 conexiones simultáneas por proceso (`503 LIVE_CAPACITY_REACHED` por encima). La UI mantiene la conexión con la pestaña visible, en todas las vistas, y si no llegan avisos (proxy que retiene el stream) pregunta a `/api/inbox/changes` cada 10 s. Además hace una descarga completa cada 10 minutos para cubrir cambios hechos fuera de la API (despachador automático del worker).

### Plazos de respuesta y `POST /api/interactions/archive-expired`

Metricool informa 7 días para responder DMs y 24 horas para comentarios en Instagram y Facebook, contados desde el último mensaje del cliente (para DMs, el último entrante de la conversación). Las demás redes (LinkedIn, TikTok, YouTube, X, Google, también las reseñas) y WhatsApp no tienen plazo del proveedor: wiwo.sac les da un **plazo de gestión de 7 días** (`HANDLING_WINDOW_MS` en `server/reply-window.ts` y `src/lib/reply-window.ts`, que deben coincidir) para que un comentario de hace años no siga «por responder en plazo». La UI usa `latestInboundAt` de cada contacto para mostrar "Vence en…"/"Venció hace…", contar en Inicio solo lo que sigue **en plazo** y, en la Bandeja, ocultar por defecto lo vencido (filtro **Plazo**). Fuera de plazo igual se puede abrir, redactar e intentar una respuesta manual: Metricool/Meta deciden.

`POST /api/interactions/archive-expired` (permiso `inbox.archive_expired`) con `{ dryRun?: boolean = true, accountId?, accountIds?: string[], type?: "dm" | "comment" }` (`accountIds` acota a varias cuentas, p. ej. las «En SAC»; lo mismo acepta `POST /api/interactions/discard-noise`): cierra como `resolved` con motivo `reply_window_expired` ("Fuera de plazo de respuesta (histórico)") los casos entrantes abiertos (`new`, `pending`, `drafted`, `escalated`) cuyo plazo venció, dentro del alcance de marcas del actor. Usa la misma regla que la pestaña «Vencidos» de la Bandeja: el plazo corre desde el último mensaje de la persona en esa cuenta y red (`contactKeyFor`), y no cuentan las menciones en historias, reacciones y DMs sin contenido (`server/low-value.ts`) ni el spam detectado por reglas (se descarta con `discard-noise`). Nunca archiva casos sensibles (sentimiento negativo o riesgo `high`/`critical`), nunca escribe en Metricool y deja una entrada de auditoría por caso (`metadata.bulk: true`). Responde `{ data: { dryRun, archived, eligible, conversations, skippedSensitive } }`: `eligible`/`archived` cuentan mensajes y `conversations` personas, como la pestaña; con `dryRun` solo cuenta. Un caso archivado se reabre cambiando su estado.

### Nivel a mano: `PUT /api/interactions/:id/level`

Permiso `inbox.triage` y alcance de marcas. Body `{ level: "critical" | "high" | "normal" | null }` (estricto). Solo mensajes entrantes (`422 INBOUND_ONLY`). Guarda `metricoolRef.levelOverride` `{ level, at, byId, by }` con `updateMessageDetail` (no cambia estado, versión ni Metricool) y una entrada de auditoría `note_added` con `metadata.levelOverride`; `null` lo quita y vuelve a decidir la regla (palabras gatillo e IA). Gana sobre ambas: `critical` hace crítico el mensaje abierto (`criticalReason: "marcado por el equipo"`; alerta, Bandeja «Críticos», Smart Display), `high`/`normal` lo sacan de crítico, y la prioridad de la web sigue el nivel. Responde la interacción pública con `levelOverride: { level, by, at }`, `meta.externalWrites: false`.

### Etiquetas libres: `PUT /api/interactions/:id/tags` y `GET /api/brands/:brandId/tags`

Etiquetas que el equipo escribe en cada caso («cambio de talla», «pedido atrasado», «influencer») para contarlas y filtrar Reportes y el Excel (`server/case-tags.ts`).

`PUT /api/interactions/:id/tags`: permiso `inbox.triage` (agentes incluidos) y alcance de marcas. Body estricto `{ tags: string[] }`: la lista reemplaza a la anterior y `[]` las quita todas. Cada etiqueta se normaliza (minúsculas, sin `#` inicial ni espacios repetidos, hasta 40 caracteres) y las repetidas se unen; más de 8 distintas responde `422 TOO_MANY_TAGS`. Solo mensajes entrantes (`422 INBOUND_ONLY`). Guarda `metricoolRef.tags` `{ values, at, byId, by }` con `updateMessageDetail` (no cambia estado, versión ni Metricool) y una entrada de auditoría `note_added` («Etiquetas: agregó «x» y quitó «y».», `metadata.tags/added/removed`); la misma lista no audita de nuevo. El registro solo dice cuántas. Responde la interacción pública con `tags: string[]` (ausente si no tiene), `meta.externalWrites: false`. `tags` viaja también en `replyTarget`, `latestComment`, los comentarios por publicación y el detalle.

`GET /api/brands/:brandId/tags`: rol `viewer` y alcance de marcas. Etiquetas ya usadas en la marca, de más a menos usada (máximo 100), para sugerirlas al escribir: `{ data: [{ tag, count }] }`.

### Un comentario: `POST /api/interactions/:id/local-action`

Permiso `inbox.triage`. Cuerpo `{ action: "spam" | "hide" | "delete", expectedVersion }`. Solo comentarios y reseñas entrantes (un mensaje directo o algo saliente responde `422 COMMENTS_ONLY`); la versión vieja responde `409`. Cierra el caso como `resolved` sin responder y vale solo dentro de wiwo.sac: nunca escribe en Metricool ni en la red (el comentario sigue publicado) y responde `meta.externalWrites: false`. `hide` usa el motivo `hidden_local` («Ocultado en wiwo.sac») y sigue contando como mensaje recibido; `spam` usa `spam` y lo marca a mano como ruido (`sacTriage.esCasoSac = false`, `modelo = "manual"`); `delete` usa `deleted_local` («Eliminado de wiwo.sac»), también lo marca como no caso y además lo saca de las cifras (`isReceivedMessage`), Reportes, el Excel y METRIQ (`isLocallyDeleted`). El registro se conserva para que la sincronización no lo vuelva a traer y queda una entrada de auditoría `status_changed` con `metadata.localAction`. Estos dos motivos no están en `GET /api/status-reasons`.

### Spam y ruido y `POST /api/interactions/discard-noise`

`server/noise-detection.ts` señala posible spam o ruido sobre la lista que ya cargan la bandeja, los comentarios por publicación y Reportes (no agrega lecturas ni persiste nada). Reglas:

- `repetido`: la misma cuenta pega el mismo comentario (20+ caracteres, o con enlace o mención) 3 o más veces en 7 días.
- `coordinado`: el mismo comentario (25+ caracteres) desde 3 o más cuentas en 72 horas (bots o cadenas de concurso).
- `solo_menciones`: un comentario que solo etiqueta a otras cuentas.
- `promocional`: spam promocional o estafas que suplantan a Meta (inversiones, cripto, venta de seguidores, "tu página será desactivada", "verifica tu cuenta"), solo junto a un enlace, una cuenta, un teléfono o un "escríbeme por DM"; vale también en DMs.
- `ia_spam`: sin señal de reglas, la IA en sombra clasificó el mensaje como `spam_promocional` o `estafa_phishing` (`aiTriage.ruido`).

La repetición y la coordinación solo miran comentarios: un cliente que insiste en un DM no es spam. Cada señal es `{ kind, label, origen: "reglas" | "ia", veces? }` y viaja como `noise` en cada interacción pública (`replyTarget`, `latestComment`, comentarios por publicación). `GET /api/inbox/contacts` y `/api/inbox/changes` agregan `noiseCount` (mensajes abiertos de la persona señalados) y eligen como `replyTarget` un mensaje sin señal cuando lo hay; `GET /api/inbox/posts` agrega `noisePendingCount` y hace lo mismo con su `replyTarget`; `GET /api/inbox/posts/:postKey/comments?pendingOnly=true` deja el posible spam al final de la fila. En Reportes, lo señalado por reglas (no la IA) deja de contar como caso o mensaje gestionado salvo que alguien lo haya marcado a mano como caso, y `figures.clasificacion.spam` dice cuántos fueron.

`POST /api/interactions/discard-noise` (permisos `inbox.triage` e `inbox.assign_others`; un agente recibe `403`) con `{ dryRun?: boolean = true, accountId?, type?: "dm" | "comment", postKey?, includeAi?: boolean = true }`: cierra como `resolved` con motivo `spam` los casos abiertos señalados en ese alcance y los marca a mano como ruido para el reporte (`sacTriage.modelo = "manual"`, `marcadoPor` = quien confirmó), con una entrada de auditoría `status_changed` con `bulk`, `noiseKind` y `noiseOrigin`. Nunca toca casos sensibles (`isSensitiveCase`), ni lo que alguien marcó a mano como caso, ni Metricool: el comentario sigue publicado en la red y el caso se puede reabrir. Responde `{ dryRun, discarded, eligible, skippedSensitive, byKind, byOrigin }`; con `dryRun` solo cuenta.

### `GET /api/inbox/contacts`

Contrato optimizado de la bandeja. Cada contacto incluye `latestInboundAt` (último mensaje del cliente), usado para el plazo de respuesta. Aplica el scope de marca del actor antes de agrupar y pagina después de construir contactos. Si la persona no tiene nada pendiente y lo último lo escribió la cuenta, el contacto trae `latestInboundId` (el último mensaje del cliente), para que el chat se abra ahí y se pueda seguir la conversación. No incluye clientes ocultos ni los casos cargados a mano desde el Excel BD SAC (`source: "planilla"`); lo mismo vale para `/api/inbox/posts`, `/api/inbox/changes`, `/api/interactions`, `/api/stats/summary`, el marcado en lote y el archivado de vencidos. Una fila representa una persona dentro de la misma cuenta y plataforma; nunca fusiona marcas o redes. La identidad pública `contactKey` es un SHA-256 opaco y no revela el ID social.

Acepta `page` y `pageSize` como `/api/interactions`, salvo que aquí `pageSize` llega hasta 1000 (la web descarga la bandeja completa en páginas de 1000 para no hacer decenas de peticiones). Primero filtra interacciones y luego agrupa el subconjunto resultante; por eso los recuentos representan los mensajes que cumplen los filtros, no necesariamente todo el historial del contacto. La bandeja principal carga el conjunto autorizado sin filtros de servidor y aplica sus filtros sobre los contactos ya agregados.

Como el agrupado recorre todas las interacciones del alcance, las solicitudes con los mismos filtros comparten un único cálculo durante 10 segundos (incluido el que está en curso), de modo que pedir decenas de páginas cuesta un solo cálculo. Cualquier escritura exitosa (`POST`/`PUT`/`PATCH`/`DELETE` con respuesta < 400) y cada sincronización invalidan ese cálculo. El frontend pide como máximo 4 páginas en paralelo.

```ts
type InboxContact = {
  contactKey: string;
  brandId: string;
  accountId: string;
  channel: Interaction["channel"];
  customerName: string;
  customerHandle: string;
  replyTarget?: PublicInboxInteraction; // interacción exacta usada por borrador/respuesta
  latest: {
    id: string;
    text: string;
    direction: "inbound" | "outbound";
    createdAt: string;
    type: "dm" | "comment" | "review";
    status: Interaction["status"];
    contentContext: InteractionContentContext;
    postContext?: {
       postId: string;
       permalink?: string;
       caption?: string;
       thumbnailUrl?: string;
       publishedAt?: string;
    };
  };
  messageCount: number;
  pendingCount: number;       // abiertos que son trabajo: sin menciones en historias, reacciones ni DMs sin contenido
  dmCount: number;
  commentCount: number;
  reviewCount: number;
  threadCount: number;
  assignmentConflict: boolean;
};

type PublicInboxInteraction = Omit<Interaction, "metricoolRef" | "audit" | "internalNotes"> & {
  contentContext: InteractionContentContext;
  postContext?: {
     postId: string;
     permalink?: string;
     caption?: string;
     thumbnailUrl?: string;
     publishedAt?: string;
  };
};

type InteractionContentContext = {
  kind: "text" | "story_reply" | "story_mention" | "reaction" | "attachment" | "unsupported" | "deleted" | "unavailable";
  mediaUrls?: string[]; // HTTPS públicas, sin credenciales, deduplicadas, máximo 4
  permalink?: string;  // HTTPS pública, sin credenciales
  storyId?: string;
};
```

`replyTarget` es el caso inbound abierto más relevante. Si no existe uno, `latest.id` permite abrir el último mensaje en modo lectura. El DTO no expone `metricoolRef`, `audit`, `internalNotes`, `recipient` ni `actorId`; cualquier key conversacional incluida en la evaluación automática también sale hasheada. `contentContext` categoriza adjuntos, historias, reacciones, eliminados y formatos no disponibles sin exponer el payload bruto; sus enlaces se aceptan solo si son HTTPS públicas, sin credenciales ni destinos privados, y pueden expirar en Meta. El contexto público del comentario se entrega como `postContext?: { postId, permalink?, caption?, thumbnailUrl?, publishedAt? }`; no se generan permalink ni fecha cuando Metricool no los proporciona.

Respuesta: `{ data: InboxContact[], pagination: { page, pageSize, total, totalPages }, meta }`.

La ruta por mensaje `/api/interactions` se mantiene para protocolo, exportación y compatibilidad. Las mutaciones continúan dirigiéndose a `replyTarget.id`, nunca a `contactKey`.

### `GET /api/inbox/critical`

Alerta de críticos de la barra superior. Cualquier rol con sesión; aplica el alcance de marcas del actor y devuelve todas sus cuentas (la web cuenta solo las En SAC, o todas, según el alcance elegido por la persona) y omite WhatsApp para quien no lo tiene activado. Devuelve una fila por persona de la Bandeja con un crítico abierto: el campo `critical` de `/api/inbox/contacts` (su mensaje entrante `new`/`pending`/`drafted`/`escalated` más reciente con una palabra gatillo de `server/critical-triggers.ts`, aunque no sea el caso a responder ni esté en plazo; sin el spam detectado por reglas, `planilla`, historial importado ni cuentas ocultas), sin límite de antigüedad, del más reciente al más antiguo, sin el texto del mensaje. Es la misma regla de la pestaña Críticos de la Bandeja y del Smart Display:

```ts
type OpenCriticalCase = { id: string; brandId: string; brandName: string; accountId: string; channel: Channel; type: "dm" | "comment" | "review"; customerName: string; trigger: string; createdAt: string };
```

Respuesta: `{ data: OpenCriticalCase[], meta: { total, olderThan7Days, ... } }`. Un caso sale de la lista apenas se responde, resuelve o archiva; la web la vuelve a pedir con cada revisión de `/api/inbox/stream`.

Cada contacto de `/api/inbox/contacts` trae además `critical?: { id, reason, at, type }` con ese mensaje.

### `POST /api/inbox/critical/archive`

Archiva los críticos abiertos de más de 7 días desde la alerta. Permiso `inbox.archive_expired`; body `{ dryRun?: boolean, accountIds?: string[] }` (primero `dryRun: true` para contar; `accountIds` limita a esas cuentas, como la alerta en «En SAC»). Resuelve cada mensaje entrante abierto con palabra gatillo y `createdAt` de hace más de 7 días, en el alcance de marcas del actor (WhatsApp solo si lo tiene activado), con `statusReason.code: "critical_archived"`, auditoría y versión nueva; se puede reabrir y no escribe en Metricool ni WhatsApp. Lo más nuevo de la misma persona sigue abierto. Respuesta: `{ data: { dryRun, archived, eligible } }`.

### `GET /api/inbox/posts`

Lista publicaciones para Gestión manual. Requiere `accountId`; acepta `channel`, `pendingOnly`, `page` y `pageSize`. El scope de marca se aplica antes de agrupar. `postKey` es una clave SHA-256 opaca derivada de marca, cuenta, canal y publicación; no se usa para mutar interacciones.

```ts
type InboxPost = {
  postKey: string;
  brandId: string;
  accountId: string;
  channel: Interaction["channel"];
  postContext: PublicInboxInteraction["postContext"];
  publishedAt?: string;
  latestCommentAt: string;
  sortAt: string;
  sortSource: "published_at" | "latest_comment_at";
  commentCount: number;       // comentarios inbound
  pendingCount: number;       // inbound new/pending/drafted/escalated
  teamReplyCount: number;
  participantCount: number;
  latestComment: PublicInboxInteraction;
  replyTarget?: PublicInboxInteraction;
  noisePendingCount: number;     // abiertos con posible spam o ruido
  criticalPendingCount: number;  // abiertos con palabra gatillo (server/critical-triggers.ts)
  criticalReasons: string[];     // esas palabras, sin repetir
  highPendingCount: number;      // abiertos no críticos con reclamo o tono negativo
};
```

La criticidad usa las mismas reglas que los mensajes (`critical`/`criticalReason` y prioridad alta de cada interacción), así Comentarios marca y ordena cada publicación por «Prioridad» sin cargar sus comentarios.

Orden: `sortAt DESC`, usando `publishedAt` cuando existe. Si Metricool no entrega la fecha del post, `sortAt=latestCommentAt` y `sortSource="latest_comment_at"`; el cliente debe mostrarlo como actividad reciente, no como fecha de publicación.

Respuesta: `{ data: InboxPost[], pagination, meta: { ordering: "newest_first", primarySort: "published_at", fallbackSort: "latest_comment_at", pendingOnly, externalWrites: false } }`.

### `GET /api/inbox/posts/:postKey/comments`

Devuelve los comentarios exactos de una publicación autorizada. Acepta `pendingOnly` (por defecto `true`), `page` y `pageSize`.

- Con `pendingOnly=true`, incluye solo comentarios inbound en `new`, `pending`, `drafted` o `escalated`, ordenados del más antiguo al más reciente para priorizar SLA.
- Cada comentario trae `contactKey` (la misma persona que en la bandeja); la web los separa por persona con ella.
- Con `pendingOnly=false`, devuelve el contexto completo disponible de la publicación.
- Cada elemento es un `PublicInboxInteraction`; la respuesta nunca expone `metricoolRef`, actor IDs ni recipient IDs.
- Las acciones posteriores usan `data[i].id` y `data[i].version`, nunca `postKey`.
- Una clave inexistente o fuera del scope responde `404 INBOX_POST_NOT_FOUND` sin revelar su existencia a otro actor.

Respuesta: `{ data: PublicInboxInteraction[], pagination, meta: { post: InboxPost, pendingOnly, ordering: "oldest_first", externalWrites: false } }`.

### `GET /api/interactions/:id`

Devuelve el detalle operativo de un caso. Es la ruta que usa el panel lateral de la bandeja para revisar el mensaje original, editar el borrador, resolver, escalar y mostrar la línea de auditoría.

Respuesta:

```ts
{
  data: Interaction & {
    brandName: string;
    accountHandle: string;
    postContext?: {
       postId: string;
       permalink?: string;
       caption?: string;
       thumbnailUrl?: string;
       publishedAt?: string;
    };
  };
  meta: { demoMode: boolean; mode: "demo" | "live" };
}
```

Campos relevantes para la UI:

- `text`, `category`, `sentiment`, `confidence` y `source` describen el item normalizado.
- `responseText` contiene el último borrador o respuesta registrada, si existe.
- `audit` conserva eventos como ingesta, clasificación, borrador, envío y cambios de estado.
- `brandName` y `accountHandle` son contexto derivado; el cliente no debe usarlos como autorización.
- `postContext` contiene una vista minimizada de la publicación para comentarios cuando el proveedor la entregó. `permalink` y `thumbnailUrl` son opcionales y se validan como HTTPS; `publishedAt` solo existe si el proveedor entregó una fecha válida. Ninguno se reconstruye desde `postId`.
- `contentContext` conserva la categoría y, cuando Metricool la entregó, hasta cuatro URLs HTTPS públicas de medios. Rechaza credenciales, localhost y redes privadas. Un enlace presente no garantiza que Meta siga sirviendo el recurso; la UI debe conservar un fallback legible. Si el proveedor marca el mensaje como eliminado, se descartan texto y enlaces previos y se conserva solo el tombstone.
- El detalle público omite `metricoolRef`; los identificadores de actor, destinatario e hilo quedan exclusivamente del lado servidor.

Si el ID no existe, responde `404 INTERACTION_NOT_FOUND`.

### `GET /api/reports/sac`

Cifras del informe SAC de cada marca activa dentro del alcance del actor, en un mes o en un rango de fechas (permiso `metrics.read`; con los permisos por defecto, Supervisor y Admin). Solo lectura. Query: el período es `month=AAAA-MM` (el atajo de siempre) **o** `from=AAAA-MM-DD&to=AAAA-MM-DD` (días de Chile inclusive, hasta un año: 366 días contando ambos extremos, como `GET /api/stats/messages`; pedido del usuario, diciembre 2026), uno de los dos y nunca ambos; además `volumen=gestionado|bruto` (por defecto `gestionado`) y `etiqueta` opcional: con ella todas las cifras de cada marca (y la variación) se calculan solo con los mensajes que llevan esa etiqueta libre del equipo; las marcas siguen todas (las que no la usaron quedan en cero) y `data.etiqueta` devuelve la etiqueta normalizada. `data.etiquetas` (`[{ etiqueta, mensajes, casosSac }]`) suma las etiquetas del mes en todas las marcas visibles, sin el filtro, y cada `figures.etiquetas` trae la misma tabla de su marca: mensajes recibidos del mes con cada etiqueta y cuántos son casos SAC. Usa días de Chile (America/Santiago) y el mismo cálculo que `scripts/generate-sac-report.mjs` (`buildSacReport`), con el mes anterior para la variación. Con un rango, `data.month` no viene (salvo que el rango sea exactamente un mes calendario: entonces responde como ese mes), `label` dice las fechas (`1–15 dic 2026`, `20 nov – 5 dic 2026`) y `previous` es el período inmediatamente anterior de la misma cantidad de días, que es contra el que se calcula la variación y que nombran los avisos («contra los 15 días anteriores»). Las cifras y avisos cuentan exactamente los días del rango (`santiagoDate` de `createdAt`).

```json
{
  "data": {
    "month": "2026-10", "label": "Octubre 2026", "from": "2026-10-01", "to": "2026-10-31",
    "previous": { "from": "2026-09-01", "to": "2026-09-30" },
    "volumen": "gestionado",
    "brands": [{ "brandId": "...", "brandName": "...", "accountHandle": "@...", "figures": { "casosSac": 0, "volumenBruto": 0, "mensajesGestionados": 0, "ilegibles": 0, "derivados": 0, "respondidos": 0, "coberturaPct": 0, "canales": {}, "privados": 0, "publicos": 0, "motivos": [], "tono": { "positivo": 0, "neutro": 0, "negativo": 0 }, "variacion": { "anterior": 0, "deltaPct": 0, "comparable": true }, "advertencias": [] } }],
    "warnings": ["Cuentas con el mismo usuario: ..."],
    "generatedAt": "2026-11-16T..."
  }
}
```

`variacion` trae `revisar: true` cuando, siendo comparable, cambió ±200 % o más (casi siempre un mes anterior con pocos datos), con su advertencia. Lo decidido por reglas no se repite como advertencia de cada marca: viaja en `clasificacion`. Cada `figures` incluye `clasificacion: { manual, ia, reglas }`: cuántos mensajes entrantes del mes se decidieron como caso o ruido a mano, con IA o por reglas sin IA (reacciones, menciones en historias, emojis sueltos, textos de menos de cuatro palabras e ilegibles no son casos). `brands` viene ordenado por casos SAC de mayor a menor. `warnings` avisa de cuentas activas que apuntan al mismo usuario de red social (sus mensajes se contarían dos veces). `400 VALIDATION_ERROR` con un mes inválido, sin período, con mes y rango a la vez, con solo una de las dos fechas, una fecha que no existe (2026-02-30), `from` posterior a `to` o un rango de más de un año; `403` sin `metrics.read`. El Excel (`GET /api/export/xlsx`, también `/api/integrations/sac-export`) trae la columna *Etiquetas* en la hoja *Interacciones* y una hoja *Etiquetas* con Marca, Etiqueta y Mensajes (mensajes del cliente del período con cada etiqueta, sin historial importado de WhatsApp ni eliminados). El Excel del mes o del rango se descarga con `GET /api/export/xlsx` usando los límites exactos de los días de Chile de `data.from`..`data.to` (`chileDayRange` en la web, igual a `santiagoDayRange` del servidor; por ejemplo el día `2026-02-28` es `from=2026-02-28T03:00:00.000Z&to=2026-03-01T02:59:59.999Z`). Las rutas de METRIQ (`/api/integrations/sac-*`) siguen siendo por mes.

### Menciones e influencers (Reportes → Menciones)

Quién mencionó a cada marca en una **historia** en el mes, cuántas veces y cuándo (pedido del usuario, diciembre 2026; `server/brand-mentions.ts`). Solo lectura de lo que ya trajo Metricool; nunca escribe en Metricool. Una mención es un mensaje recibido (`isReceivedMessage`: sin salientes, planilla ni historial importado) cuyo contenido es `story_mention`; se cuenta por día de Chile. Metricool **no** entrega los seguidores de quien menciona ni las publicaciones donde etiquetan a la marca, así que el equipo marca a mano a los influencers y anota seguidores. Una persona es la misma red y el mismo usuario en todas las marcas; `personKey` es un hash de eso (el usuario nunca viaja en la URL ni se guarda en la marca manual).

**`GET /api/reports/automation?month=AAAA-MM[&brandIds=a,b]`** (permiso `metrics.read` u `operation.use`, alcance de marcas del actor, solo marcas activas): contador de automatización (Reportes → Automatización). Responde `{ month, label, brands: [{ brandId, brandName, assistant, commentDm, talkBot, total, practice }], totals, generatedAt }` por día de Chile (`server/automation-counts.ts`): `assistant` = entregas `sent` (o `demo_simulated`) con `approvedByHuman: false` (Asistente IA, sus avisos y la respuesta automática del flujo); `commentDm` = respuestas privadas a comentarios dejadas en WiWO Talk (`metricoolRef.aiAgent.commentDm.text` sin `practice`); `talkBot` = salientes de WiWO Talk sin persona (`sentBy` «Bot o automatización de WiWO Talk»), sin historial ni los que envió wiwo.sac (su `messageId` coincide con `providerResponseRef` de una entrega); `total` = las tres; `practice` = lo que la IA habría enviado en modo práctica (no suma). No incluye respuestas automáticas de Instagram o Facebook configuradas fuera de wiwo.sac: Metricool no las distingue.

**`GET /api/reports/mentions?month=AAAA-MM[&brandIds=a,b]`** (permiso `metrics.read` u `operation.use`, alcance de marcas del actor, solo marcas activas):

```json
{
  "data": {
    "month": "2026-11", "label": "Noviembre 2026", "from": "2026-11-01", "to": "2026-11-30",
    "totals": { "mentions": 4, "people": 3, "influencers": 1, "recurring": 1 },
    "byBrand": [{ "brandId": "...", "brandName": "...", "mentions": 3, "people": 2 }],
    "people": [{
      "personKey": "base64url-22", "name": "...", "handle": "...", "channel": "instagram", "avatarUrl": "/api/media/image/...",
      "count": 2, "firstAt": "...", "lastAt": "...", "historicCount": 5, "historicFirstAt": "...",
      "brands": [{ "brandId": "...", "brandName": "...", "count": 2 }],
      "influencer": true, "followers": 25000, "note": "...",
      "mentions": [{ "id": "...", "at": "...", "brandId": "...", "channel": "instagram", "storyUrl": "https://..." }]
    }],
    "generatedAt": "..."
  },
  "meta": { "source": "metricool_story_mentions", "followersFromProvider": false }
}
```

`people` va con los influencers primero y luego por menciones del mes y la más reciente; `mentions` trae las 10 más recientes del mes; `historicCount` cuenta toda la historia guardada. `storyUrl` es el enlace que entregó Metricool: Meta borra la historia a las 24 h. `followers` y `note` existen solo si el equipo los anotó. `recurring` = personas con más de una mención en el mes. Una marca de `brandIds` fuera del alcance devuelve `403`.

**`GET /api/reports/mentions/export?month=AAAA-MM[&brandIds=…]`** (permiso `export.xlsx`): Excel `menciones[-<marca>|-N-cuentas]-AAAA-MM.xlsx` con las hojas **Personas** (una fila por persona; «Sin dato» cuando no hay seguidores anotados), **Menciones** (todas las del mes) y **Resumen** (por marca). Textos que empiezan con `= + - @` se escapan.

**`PUT /api/reports/mentions/profiles`** (permiso `metrics.read`): `{ personKey, influencer: boolean, followers?: number | null, note?: string (≤ 200) }` guarda la marca manual (Postgres `mention_profiles`, migración `0033_mention_profiles.sql`; JSON `mentionProfiles`), que vale para esa persona en todas las marcas. Sin influencer, seguidores ni nota, se borra. `404 MENTION_PERSON_NOT_FOUND` si la persona no mencionó a ninguna marca del alcance de quien edita. Responde el registro guardado con `externalWrites: false`; el log solo dice si es influencer y si tiene seguidores.

### `PUT /api/interactions/:id/triage`

Marca a mano si un mensaje entrante cuenta como caso SAC en el reporte mensual (permiso `inbox.triage`, alcance de marca). Cuerpo `{ esCasoSac: boolean | null, requiereDerivacion?: boolean, expectedVersion }`; `null` quita la marca manual y vuelve a la decisión automática (IA si existe, si no reglas). La marca manual manda sobre la IA y las reglas, queda en `sacTriage` con `modelo: "manual"` y `marcadoPor` (en PostgreSQL, columna `interactions.sac_triage`, migración `0019_manual_records_and_triage.sql`; antes de esa migración la marca no se guardaba en PostgreSQL), y deja una entrada `classified` en la auditoría. No cambia el estado del caso ni escribe en Metricool. Responde el estado del caso más `reportTriage`. `GET /api/interactions/:id` también incluye `reportTriage: { esCasoSac, requiereDerivacion, source: "manual" | "ia" | "reglas", marcadoPor?, clasificadoEn? }`.

### `GET /api/ai/status`

Estado de la clasificación con IA en modo sombra (permiso `metrics.read`). Solo lectura; nunca devuelve la clave ni textos.

```json
{
  "data": {
    "enabled": false, "ready": false, "reason": "disabled", "mode": "shadow",
    "provider": "byteplus", "model": "deepseek-v4-1-flash-261017",
    "endpointHost": "ark.ap-southeast.bytepluses.com",
    "brandScope": "list", "authorizedBrands": [{ "brandId": "...", "brandName": "..." }],
    "intervalSeconds": 300, "maxPerRun": 100, "lookbackDays": 7
  }
}
```

`reason` es `disabled` (`SAC_FLOW_AI_ENABLED` apagado) o `missing_api_key`; no aparece cuando `ready` es `true`. `authorizedBrands` son las marcas activas, dentro del alcance del actor, cuyos mensajes pueden salir al proveedor (`SAC_FLOW_AI_BRAND_IDS`).

### `GET /api/ai/agreement`

Concordancia de la IA en sombra con las marcas manuales y con las reglas sin IA en un mes (permiso `metrics.read`, alcance de marcas, días de Chile como Reportes). Query: `month=AAAA-MM` (obligatorio) y `brandId` opcional. Solo cifras; excluye los registros `source: "planilla"`.

```json
{
  "data": {
    "month": "2026-11", "label": "Noviembre 2026",
    "inbound": 0, "aiClassified": 0, "aiSensitive": 0,
    "vsManual": { "compared": 0, "agree": 0, "pct": null, "aiCaseOtherNoise": 0, "aiNoiseOtherCase": 0 },
    "vsRules": { "compared": 0, "agree": 0, "pct": null, "aiCaseOtherNoise": 0, "aiNoiseOtherCase": 0 },
    "categories": [{ "categoria": "consulta_producto", "mensajes": 0 }],
    "models": [{ "proveedor": "byteplus", "modelo": "deepseek-v4-1-flash-261017", "promptVersion": "sac-triage-v2", "mensajes": 0 }],
    "generatedAt": "..."
  }
}
```

`vsManual` compara la decisión "¿es caso SAC?" de la IA con lo marcado a mano (la referencia para promover la IA); `vsRules`, con `esMensajeGestionado` en los mensajes sin marca manual. `400 VALIDATION_ERROR` con un mes inválido; `404 BRAND_NOT_FOUND` si la marca no está al alcance; `403` sin `metrics.read`.

La clasificación la escribe el worker (`SAC_FLOW_AI_INTERVAL_SECONDS`, hasta `SAC_FLOW_AI_MAX_PER_RUN` mensajes de los últimos `SAC_FLOW_AI_LOOKBACK_DAYS` días) o `scripts/classify-interactions.mjs --mes AAAA-MM`. Guarda solo `aiTriage` (columna `interactions.ai_triage`, migración `0020_ai_triage.sql`) y una entrada `classified` de actor `system` con `metadata.shadow: true`; no cambia `sacTriage`, categoría, tono, confianza, estado ni `version`, y nunca toca un mensaje marcado a mano. Si `aiTriage.sensible` es `true`, `sac-v1` recomienda `human_review` con `AI_SENSITIVE_SIGNAL` (riesgo al menos `high`) y el envío exige aprobación humana; un `sensible: false` nunca quita una revisión humana decidida por reglas o por el tono.

### `POST /api/client-errors`

Informe de un error de la interfaz desde la pantalla de recuperación (`src/components/AppErrorBoundary.tsx`), que reemplaza la página en blanco cuando una vista falla al dibujarse. Rol `viewer` o superior. Cuerpo `{ message (≤500), name?, stack? (≤2.000), componentStack? (≤2.000), view?, path? }`; responde `204` y solo deja un registro `client_error` (hasta 30 por persona cada 10 minutos). No guarda nada ni lleva datos de clientes. Si falla la carga de un archivo de una versión anterior (alguien tenía la página abierta durante un despliegue), la web recarga una vez por minuto como máximo en vez de informar.

### `POST /api/help/ask`

Asistente de ayuda de wiwo.sac (el orbe de la barra superior), para cualquier sesión (rol `viewer` o superior). Cuerpo `{ messages: Array<{ role: "user" | "assistant", content }>, view? }`: hasta 12 turnos de hasta 2.000 caracteres (12.000 en total), el último de la persona; `view` es el id de la sección abierta. Responde `{ data: { answer, source: "ia" | "guia", sections }, meta: { externalWrites: false } }`; `sections` son ids de secciones del menú que la respuesta ofrece abrir (el modelo escribe marcadores `[ir:<id>]`, el servidor los quita del texto y solo acepta ids del menú actual; la web dibuja `Ir a …` solo para las que la sesión puede abrir). La web usa la versión en streaming (abajo); esta queda para clientes simples.

SOLO ORIENTA: no ejecuta acciones, no navega y no ve casos, mensajes ni cifras. `server/help-assistant.ts` arma el prompt con la guía de uso (`SAC_GUIDE`), el rol, los permisos efectivos de la sesión (cada permiso del catálogo con SÍ/no), si es admin y la sección abierta; la conversación se enmascara (`redactPersonalData`) y sale al mismo proveedor de IA (`completeText`, texto libre), sin datos de clientes, por eso no depende de `SAC_FLOW_AI_BRAND_IDS`. Con la IA apagada, las cuatro preguntas sugeridas tienen respuestas escritas según los permisos (`source: "guia"`) y cualquier otra pregunta responde `503 AI_NOT_AVAILABLE`; si el proveedor falla, una sugerida cae a la guía y otra responde `503 AI_HELP_FAILED`. Límite: 30 preguntas por persona cada 10 minutos (`429 HELP_RATE_LIMITED`, en memoria de la API). `400 VALIDATION_ERROR` con una conversación inválida. El registro `help_assistant` lleva sección, turnos, tokens y latencia, nunca la pregunta ni la respuesta. `GET /api/ai/availability` incluye `helpAssistant: "ia" | "guia"`.

### `POST /api/help/stream`

La misma consulta en streaming (Server-Sent Events por POST, como el orbe de WiWO Ops); mismo cuerpo, permisos y límite que `/api/help/ask`. Los errores ANTES de abrir el stream vuelven como JSON con su código real (`400 VALIDATION_ERROR`, `401`, `429 HELP_RATE_LIMITED`, `503 AI_NOT_AVAILABLE` con la IA apagada y una pregunta sin respuesta escrita). Abierto el stream (`Content-Type: text/event-stream`, `retry: 15000`, comentario `: ping` cada 15 s), todo viaja como eventos:

- `inicio` `{ fuente: "ia" | "guia" }`
- `delta` `{ t }`: un trozo del texto (Markdown simple: párrafos, listas, **negrita**), ya sin marcadores `[ir:…]` (un marcador partido entre trozos se retiene hasta completarse).
- `fin` `{ fuente, secciones, uso? }`: `secciones` validadas como en `/ask`; `uso` = `{ entrada, salida }` tokens con IA.
- `error` `{ code, message }`: `AI_HELP_FAILED` o `INTERNAL_ERROR`; si el proveedor falla antes de escribir y la pregunta es una sugerida, en su lugar llega la respuesta de la guía.

Con la IA apagada la respuesta escrita llega en un solo `delta`. Si la persona detiene la respuesta o cierra el panel, la conexión se corta y la generación se cancela (registro `help_assistant_stopped`). La respuesta tiene un tope de 6.000 caracteres. Los registros solo llevan cifras, nunca la pregunta ni la respuesta.

### `POST /api/help/feedback`

Valoración de una respuesta del asistente («¿Te sirvió?»). Rol `viewer` o superior. Cuerpo `{ value: "up" | "down", source: "ia" | "guia", view? }`; responde `204` y solo deja el registro `help_feedback` con el voto, la fuente, la sección y la versión del prompt (`sac-help-v2`). No guarda el texto.

### `GET /api/ai/availability`

Si la recomendación de respuesta con IA está disponible para quien consulta (rol `viewer` o superior). Responde `{ replyDrafts, reason?, provider?, model?, brandIds, accountIds }`: `replyDrafts` es `true` solo con la IA lista, al menos una marca autorizada y el permiso `inbox.reply`; `reason` es `disabled`, `missing_api_key` o `no_brands`; `brandIds`/`accountIds` son las marcas activas del alcance del actor autorizadas en `SAC_FLOW_AI_BRAND_IDS`. Nunca incluye la clave. Con la IA apagada responde sin leer el almacén; encendida, las marcas se leen del catálogo guardado en memoria un minuto (lo mismo usa la ruta de sugerencias), para no sumar lecturas completas del repositorio JSON a la carga de la bandeja.

### Asistente IA por marca

Desde diciembre 2026 (pedido del usuario) también responde los DMs de WhatsApp que llegan por WiWO Talk (`metricoolRef.whatsapp.provider: "wiwo_talk"`), nunca los del número vinculado directo (Baileys) ni el historial importado. La ruta de respuesta acepta `aiAgent: true` en esas conversaciones (en lugar de `409 WHATSAPP_HUMAN_ONLY`) y, como WiWO Talk no pasa por Metricool, solo la frena `SAC_FLOW_DISABLE_OUTBOUND_SENDS` (`423 OUTBOUND_SENDS_DISABLED`, modo práctica); siguen aplicando el texto repetido (`WHATSAPP_REPEATED_TEXT`) y las reglas del asistente.

Admins, supervisores y quien tenga el permiso `operation.use` («Usar Operación SAC», de los agentes por defecto; `requireOperation`), siempre dentro de su alcance de marcas. Ver `server/ai-agent.ts`. `GET /api/reports/sac`, `GET /api/stats/smart-display` y `GET /api/stats/messages` también aceptan `operation.use` además de `metrics.read`.

- `GET /api/ai-agents` → `{ data: { aiReady, aiReason?, sendsAllowed, agents: [{ brandName, aiAllowed, channels, agent: BrandAiAgent }] } }`. Lista las marcas visibles con Instagram, Facebook o WhatsApp; `channels` son las redes de la cuenta donde el asistente puede responder y `sendsAllowed` por marca dice si esa marca envía de verdad (una cuenta solo de WhatsApp de WiWO Talk depende solo de `SAC_FLOW_DISABLE_OUTBOUND_SENDS`); una marca sin configurar trae los valores por defecto. `sendsAllowed: false` = modo práctica (el servidor bloquea envíos automáticos). `aiAllowed` dice si la marca está en `SAC_FLOW_AI_BRAND_IDS`.
- `PUT /api/brands/:brandId/ai-agent` con `{ enabled, channels: ("instagram"|"facebook"|"whatsapp")[], persona: { name, tone, formality: "tu"|"usted", emojis, greeting, signOff, knowledge, neverSay[] }, handoff: { keywords[], message, maxAiReplies (1-20) }, defaultMessages: [{ id, label, text }] }`. Encenderlo exige la IA configurada (`409 AI_DISABLED`) y la marca autorizada (`409 AI_BRAND_NOT_AUTHORIZED`); guarda `enabledAt` (no responde nada anterior), `updatedBy` y `updatedAt`. Respuesta: `{ data: { aiReady, sendsAllowed, agent } }`.
- `POST /api/brands/:brandId/ai-agent/preview` con `{ message, agent }` (los ajustes sin guardar): `{ action: "reply", text, reason? }` o `{ action: "handoff", reason, text, draft? }`. Nunca envía ni guarda.
- `POST /api/brands/:brandId/ai-agent/learn-files` con `{ agent, files: [{ name, contentBase64 }] }` (1 a 6 archivos de hasta 5 MB: `.docx`, `.xlsx`, `.csv`, `.txt`, `.md`; `.pdf`, `.doc` y `.xls` se informan como no admitidos) → `{ knowledge, persona: { tone, formality, emojis, greeting, signOff, neverSay, reasons, stats, basis }, files: [{ name, ok, chars, skipped, reason? }] }`. Extrae el texto sin suponer columnas (párrafos y tablas del Word, filas de cada hoja visible), salta hojas o CSV con columnas de clientes (RUT, correo, teléfono, pedido, usuario…; `skipped`), y la IA integra «Lo que puede contar» con lo que ya tenía y propone la personalidad. No guarda nada. Una lectura cada 20 s por persona (`429 LEARN_TOO_SOON`), `413 FILE_TOO_LARGE`, `422 NO_CONTENT`. El registro solo lleva conteos.
- Lectura diaria del sitio (`server/site-knowledge-refresh.ts`): cada día a las 23:59 de Chile el servidor vuelve a leer las direcciones de `persona.website` de cada asistente (marcas visibles y autorizadas para IA, nunca en demo) y guarda `agent.siteKnowledge` `{ text, readAt, pagesRead, pagesTotal, error?, failedAt? }`, que `GET /api/ai-agents` devuelve, el asistente usa junto a `persona.knowledge` y `PUT …/ai-agent` conserva (no se envía desde la web). Si falla, conserva el texto anterior y anota `error`.
- `POST /api/brands/:brandId/ai-agent/learn` con `{ urls: string[] }` (1 a 5 direcciones https públicas) → `{ knowledge, pages: [{ url, ok, reason? }] }`. Lee esas páginas y los enlaces útiles del mismo sitio (tiendas, despacho, cambios, preguntas frecuentes, contacto; como mucho 8 páginas), incluidos los datos de tiendas que el sitio trae dentro de scripts o JSON-LD, y la IA resume lo útil para atender. No guarda nada: el texto vuelve para revisarlo en «Lo que puede contar». Nunca descarga direcciones internas (localhost, IP privadas o link-local, también tras una redirección), sin credenciales, como mucho 2 MB y 10 s por página. Una lectura cada 30 s por persona (`429 LEARN_TOO_SOON`); errores de lectura `422` con el código (`HTTPS_ONLY`, `PRIVATE_ADDRESS`, `NO_CONTENT`…).
- `POST /api/brands/:brandId/ai-agent/comment-dm/suggest` con `{ postId }` → `{ instructions, links, keywords }`: «Sugerir con IA» para un post elegido. La IA lee el texto del post que trajo Metricool (no la imagen ni el video) y lo que la marca puede contar, y redacta la oferta o cómo responder, enlaces y palabras clave. Los enlaces se filtran para que aparezcan en esas fuentes (https). No guarda nada. Errores: post sin texto `422 POST_WITHOUT_TEXT`; IA sin configurar o marca no autorizada `409`; una sugerencia cada 5 s por persona `429 SUGGEST_TOO_SOON`.
- `GET /api/automations` (`operation.use`; alcance de marcas del actor) → `{ aiReady, brands: [{ brandId, brandName, channels, aiAllowed, sendsAllowed, commentSendsAllowed, commentDmConnected, assistantEnabled, automations: [{ id, name, active, activeSince?, surface: "dm" | "comment", channels, keywords, action: "ai" | "text", instruction, text, createdAt, createdBy?, updatedAt?, updatedBy?, stats: { sent, practice, lastAt? } }] }] }`: Operación SAC → Automatizaciones (`server/automations.ts`). `stats` sale de `metricoolRef.aiAgent.automationId` y `commentDm.automationId`.
- `PUT /api/brands/:brandId/automations` con `{ automations: [...] }` (hasta 30; `id`, `name`, `active`, `surface`, `channels`, `keywords`, `action`, `instruction`, `text`; hasta 30 `keywords` de 60 caracteres, que la web revisa antes de guardar): reemplaza la lista de la marca dentro de su Asistente IA (guardar el asistente con `PUT /api/brands/:brandId/ai-agent` las conserva). Texto fijo exige `text`; IA exige `instruction`; comentarios no aceptan `whatsapp`. Conserva `createdAt`/`createdBy`, pone `activeSince` al activar y `updatedAt`/`updatedBy` al cambiar. Una regla de IA activa sin IA disponible → `409 AI_DISABLED` / `AI_BRAND_NOT_AUTHORIZED`; ids repetidos → `422 AUTOMATION_DUPLICATED`. El registro lleva solo conteos. La respuesta (`POST /api/interactions/:id/reply`) acepta `aiAutomationId` junto a `aiAgent: true` (solo el actor de servicio): con una automatización de mensajes directos activa de esa marca y red, envía aunque el Asistente IA esté apagado.
- `POST /api/brands/:brandId/ai-agent/improve` con `{ text, instruction?, agent }` → `{ text }`: reescribe un texto con la personalidad, sin cambiar datos.
- `POST /api/brands/:brandId/ai-agent/persona-suggest` con `{ agent }` (el asistente como está en pantalla) → `{ tone, formality: "tu" | "usted", emojis, greeting, signOff, neverSay, reasons, stats: { replies, posts, emojiShare, usted, tu, medianWords } }`: «Ajustar con IA». La IA lee las últimas 40 respuestas del EQUIPO a los clientes de esa marca (las salientes de la cuenta y lo respondido desde wiwo.sac; nunca lo que escribió el Asistente IA ni su modo práctica, ni textos repetidos en 3 o más conversaciones, que son plantillas o bots, ni planillas ni historial importado de WhatsApp), los textos de sus últimas 6 publicaciones, «Lo que puede contar» y las respuestas aprobadas, y propone tono (con claridad y largo), trato, emojis, saludo, despedida y palabras a evitar. Todo sale enmascarado (`redactPersonalData`) y el nombre y usuario del cliente se cambian por `{nombre}`; un campo propuesto que trae datos personales se descarta (vacío). No guarda nada: la web la muestra al lado de lo actual y, con «Aplicar», la pasa al formulario para guardarla. Supervisor o Admin, IA lista y marca autorizada (`409 AI_DISABLED` / `AI_BRAND_NOT_AUTHORIZED`); sin respuestas ni información de la marca `422 PERSONA_NO_DATA`; una propuesta cada 20 s por persona (`429 PERSONA_TOO_SOON`); el registro `ai_agent_persona_suggested` lleva solo la marca y los conteos.

Mientras está encendido, el servidor revisa cada `SAC_FLOW_AI_AGENT_INTERVAL_SECONDS` los DMs nuevos de Instagram y Facebook (desde `enabledAt`, de las últimas 24 h, abiertos, sin responsable, el último de su conversación, sin traspaso previo ni respuesta de una persona en 24 h) y responde por `POST /api/interactions/:id/reply` con el actor de servicio y `aiAgent: true` (cualquier otro actor recibe `403 AI_AGENT_SERVICE_ONLY`; una marca o red sin asistente, `409 AI_AGENT_NOT_ENABLED`; un caso delicado, `409 HUMAN_REVIEW_REQUIRED`). Pasa la conversación al equipo (caso `escalated`, `statusReason.code: "ai_handoff"` y el motivo; si hay mensaje de traspaso, se lo envía al cliente) cuando el cliente pide una persona, el caso es delicado, no tiene una respuesta aprobada o conocimiento, mencionaría un dato no verificable o palabras prohibidas, o ya respondió `maxAiReplies` veces en 24 h. Con envíos automáticos bloqueados (modo práctica) solo guarda lo que habría respondido. En `GET /api/interactions/:id/conversation`, los mensajes del cliente traen `aiAgent: { repliedBy?, handoffReason?, practiceText? }`.

**Cuándo responde y pedido de datos (diciembre 2026).** `GET /api/ai-agents` trae también `accountId` por marca. El agente acepta, opcionales:

- `timing: { generalMinMinutes, generalMaxMinutes (0-120, mínimo ≤ máximo, si no 400), assignedFallbackMinutes (0-1440) }`, por defecto 4, 8 y 0. Lo urgente (reclamo por tema o por texto —reembolso, devolución, no llegó…—, sensible, social, riesgo crítico, IA en sombra sensible o quien pide una persona) se responde en la siguiente pasada; lo demás espera un tiempo al azar entre el mínimo y el máximo, fijo por mensaje. Con `assignedFallbackMinutes > 0`, un caso asignado que nadie respondió en ese tiempo y no es urgente entra como candidato.
- **Plazo prometido** (`server/promised-contact.ts`): si el texto que envía el asistente (respuesta o mensaje de traspaso) promete un plazo concreto («en 30 minutos», «dentro de 2 horas», «en las próximas 24 horas», «en 3 días hábiles», «te contactamos mañana»; «a la brevedad» no cuenta; máximo 14 días), se guarda `metricoolRef.aiAgent.promise: { at, dueAt, label, emailedAt? }`. En una respuesta, el caso vuelve a `escalated` con `statusReason.code = "ai_promised_contact"` y la conversación queda pasada a una persona (`handoffAt`). Las interacciones públicas abiertas (`new`, `pending`, `drafted`, `escalated`) traen `aiPromise: { at, dueAt, label }`; la web muestra cuánto queda o hace cuánto venció, y la campana pone primero los vencidos para el responsable y para supervisores y admins. Cada minuto, con SMTP configurado (`SAC_FLOW_SMTP_URL`, `SAC_FLOW_MAIL_FROM`, enlaces con `SAC_FLOW_PUBLIC_URL`), `server/promised-contact-alerts.ts` escribe una vez al responsable (reconocido por nombre o correo en Usuarios y roles) y a los supervisores que ven la marca, por plazos vencidos hace menos de 3 días; el correo no lleva el mensaje ni datos del cliente. Si el SMTP falla para todos, reintenta al minuto siguiente.

**Correo de casos críticos** (`server/critical-alerts.ts`, diciembre 2026): con el mismo SMTP, cada minuto toma los críticos abiertos de `openCriticalCases` (la regla de `GET /api/inbox/critical`) llegados en las últimas 24 h y sin `metricoolRef.criticalEmailedAt`, y manda a cada supervisor y admin un correo con los que ve (sin clientes ocultos para esa persona; sin WhatsApp si lo tiene apagado): marca, red, tipo, palabra gatillo y hora, nunca el texto ni el nombre del cliente. Marca `criticalEmailedAt` con `updateMessageDetail` (no cambia la versión del caso).
- `hours: { enabled, days, afterHoursMessage, aiAnswersAfterHours }` (**horario de atención**, diciembre 2026; `server/business-hours.ts`): `days` son siete tramos `{ open: "HH:MM", close: "HH:MM" }` o `null` (día sin atención), lunes primero, en hora de Chile, sin feriados ni otras zonas horarias; el cierre debe ser posterior a la apertura (`"24:00"` vale como medianoche), si no `400`. Sin definir o con `enabled: false`, la marca no tiene horario. Con horario:
  - Las interacciones públicas entrantes abiertas (`new`, `pending`, `drafted`, `escalated`) que llegaron fuera de horario traen `afterHours: { noticeAt?, practiceText? }` (la web muestra «Fuera de horario» o «Fuera de horario · avisado»).
  - Con el asistente encendido, `aiAnswersAfterHours: false` (por defecto) y la marca cerrada en ese momento, el asistente no llama a la IA: envía el aviso fijo (`afterHoursMessage` o, vacío, uno armado con el horario y el trato) una sola vez por conversación y por cierre (si entre un aviso y ahora no hubo horario de atención, no se repite), por la ruta de respuesta con `aiAgentNotice: true` (el aviso es uno de los textos fijos aceptados). Después el caso vuelve a `pending` sin `respondedAt` ni `responseText` (`statusReason.code: "after_hours_notice"`, auditoría `status_changed` con `metadata.reason: "AFTER_HOURS_NOTICE"`), guarda `metricoolRef.afterHours: { at, sent }` y sigue para el equipo; el eco del aviso que vuelve de Metricool o WiWO Talk no lo cierra como respondido. Cuando vuelve el horario, la IA puede atender el mensaje como cualquier otro (dentro de las 24 h). En modo práctica solo guarda `metricoolRef.afterHours: { at, practiceText }`. Sin el asistente encendido no se envía nada: solo se marca.
  - Con `aiAnswersAfterHours: true` responde como siempre a toda hora; la IA recibe `horario_de_atencion_del_equipo` para decir cuándo atiende el equipo.
  - `GET /api/stats/summary` agrega `byBrand[].businessMedianResponseMinutes`: la mediana del tiempo de respuesta contando solo los minutos en horario (null sin horario). La mediana real (`medianResponseMinutes`) no cambia; Rendimiento por marca muestra las dos.
- `dataRequest: { enabled, fields: ("nombre"|"correo"|"telefono"|"rut"|"pedido")[], message }`. Sin definir equivale a encendido con todos los datos. En un caso delicado el asistente no llama a la IA: envía este texto fijo (o el armado con los datos y el trato de la marca) y deja el caso `escalated` con `metricoolRef.aiAgent.askedData: true`. Ese aviso (y el mensaje de traspaso) va por la ruta de respuesta con `aiAgentNotice: true`, que solo acepta el actor del asistente y solo si el texto es exactamente uno de esos dos (`422 AI_AGENT_NOTICE_INVALID`); por eso puede salir aunque el caso sea delicado.
- `commentDm: { enabled, allPosts = false, allKeywords = [], posts: [{ postId, label, postUrl?, instructions, links (https)[], keywords[], startsAt?, endsAt?, active }] }` (hasta 30 posts): respuesta privada a comentarios (sección «Comentarios a DM»), ver abajo. Con `allPosts` responde en cualquier publicación con lo que la marca puede contar y el texto del post, filtrando por `allKeywords` (vacío = todos); los posts de `posts` usan su oferta propia y los que tienen `active: false` no se responden. Guarda `commentDm.enabledAt`.

### Respuesta privada a comentarios (WiWO Talk)

Ver `server/comment-dm/service.ts` y `docs/WIWO_TALK.md`. Supervisores y admins con acceso a la marca:

- `GET /api/comment-dm/connections` (solo admins, Configuración → Integraciones) → `{ sendsAllowed, brands: [{ brandId, brandName, connection | null }] }`: cada marca visible con Instagram o Facebook y su conexión (misma forma que abajo, con `webhookSecret`).
- `GET /api/brands/:brandId/comment-dm/connection` → `{ connection: { brandId, locationId, locationName?, tokenHint, status, fieldReady, fieldKey?, lastError?, lastErrorAt?, lastWebhookAt?, lastResult?: { at, outcome: "sent"|"practice"|"skipped", reason? }, updatedAt, webhookPath, webhookSecret? } | null, pending, sendsAllowed }`. `webhookSecret` solo para admins; `lastResult` dice qué pasó con el último aviso (sin texto del cliente).
- `PUT /api/brands/:brandId/comment-dm/connection` con `{ locationId, token }` (solo admins, `403 ADMIN_REQUIRED`): comprueba el token contra HighLevel y crea (o reutiliza) el campo de contacto `respuesta_ia`. Token y secreto del aviso van cifrados en `comment_dm_connections` (migración `0032`); el token nunca vuelve. Una subcuenta ya conectada a otra marca: `409 COMMENT_DM_LOCATION_TAKEN`.
- `POST /api/brands/:brandId/comment-dm/connection/webhook-secret` (admins): nueva clave del aviso.
- `DELETE /api/brands/:brandId/comment-dm/connection` (admins).
- `POST /api/webhooks/comment-dm/:brandId?key=…` (sin sesión; clave en la consulta o en `X-Wiwo-Talk-Key`, comparada en tiempo constante; clave o marca incorrecta → `404`). Cuerpo del workflow con `contact_id` y el comentario en `customData.comment` (también `comment`, `comment_body` o `message.body`) y el nombre en `full_name`. Responde 200 de inmediato; wiwo.sac calza el comentario con lo que trajo Metricool (mismo texto, ±15 min; pide una lectura en vivo y reintenta cada 30 s hasta 10 min), decide (post elegido y activo, vigencia, palabras clave, no anterior a `enabledAt`; lo delicado recibe el pedido de datos; lo demás lo redacta la IA con la oferta y los enlaces del post, respetando `timing`) y escribe el texto en el campo `respuesta_ia` del contacto (`PUT /contacts/:id` de HighLevel), o `-` para que el workflow no envíe nada. Como el DM sale por WiWO Talk y no por Metricool, el modo práctica depende solo de `SAC_FLOW_DISABLE_OUTBOUND_SENDS` (y demo), no de los interruptores de Metricool ni de `SAC_FLOW_API_KEY` (`sendsAllowed`). En práctica siempre escribe `-` y guarda lo que habría enviado. El resultado queda en `metricoolRef.aiAgent.commentDm: { at, text?, practice?, skippedReason?, quiet? }`; los comentarios públicos traen `commentDm: { at, text?, practice?, skippedReason? }` cuando hubo texto o cuando no respondió en un post elegido (motivos `quiet` como apagado, post no elegido o comentario anterior no se muestran). Los avisos pendientes viven en memoria.

### `GET /api/interactions/:id/approved-replies`

Respuestas aprobadas (QA de la marca) que aplican al caso, para insertarlas a mano desde el compositor (permiso `inbox.reply`, alcance de marca). Son las mismas que puede citar la IA: vigentes y del canal y tipo del caso. No usa IA ni depende de `SAC_FLOW_AI_ENABLED`/`SAC_FLOW_AI_BRAND_IDS`, y nunca escribe nada. Cada texto viene con `{brand}` reemplazado por el nombre de la marca y `{firstName}`/`{nombre}` por el primer nombre del cliente (o quitado si no se conoce):

```json
{
  "data": [
    { "id": "qa-horarios-v1", "intent": "horarios", "text": "¡Hola, Ana! Atendemos de lunes a jueves de 09:00 a 18:00.", "sourceLabel": "...", "verifiedAt": "2026-08-01T00:00:00.000Z", "expiresAt": "2026-12-31T23:59:59.000Z" }
  ],
  "meta": { "externalWrites": false }
}
```

### `POST /api/interactions/:id/ai/summary`

Resumen de la conversación con IA, solo a pedido (permiso `inbox.reply`, alcance de marca). Cuerpo opcional `{ regenerate?: boolean }`. Envía al proveedor hasta los últimos 40 mensajes del hilo del caso (antes y después de él), enmascarados y sin nombre ni usuario del cliente. Se guarda en caché en memoria por contexto exacto (mensajes, estado, modelo y hora) y nunca escribe el caso, su versión, un borrador ni Metricool. Responde:

```json
{
  "data": {
    "resumen": "El cliente pregunta por un pedido atrasado y la marca le pidió el número.",
    "puntos": ["Pedido [NUMERO]"],
    "pendiente": "Confirmar la fecha de entrega.",
    "tono": "negativo",
    "mensajes": 4,
    "proveedor": "byteplus",
    "modelo": "...",
    "promptVersion": "sac-summary-v1",
    "generadoEn": "2026-12-21T12:00:00.000Z",
    "cached": false
  },
  "meta": { "externalWrites": false }
}
```

Errores: `503 AI_NOT_AVAILABLE` (IA apagada o sin clave), `403 AI_BRAND_NOT_AUTHORIZED` (marca fuera de `SAC_FLOW_AI_BRAND_IDS`), `502 AI_SUMMARY_FAILED` (el proveedor falló o no hay texto que resumir). Los mensajes de error empiezan con «El resumen con IA no está disponible» cuando corresponde.

### `POST /api/interactions/:id/ai/draft`

Recomendación de respuesta con IA para un mensaje entrante (permiso `inbox.reply`, alcance de marca). Cuerpo opcional `{ regenerate?: boolean, instruction?: string, currentDraft?: string }`. `instruction` (1 a 600 caracteres) es lo que la persona le pide al orbe («respóndele que el envío llega el jueves», «más formal») y `currentDraft` (hasta 2000) lo que ya tiene escrito el compositor; ambos van enmascarados al proveedor, entran en la clave de caché, y los datos que trae la indicación no generan advertencias. Nunca se envía nada: el orbe deja el texto en el compositor. Envía al proveedor el tono y las respuestas QA aprobadas y vigentes de la marca para ese canal y tipo, los últimos mensajes del hilo y el texto de la publicación comentada, todo enmascarado y sin nombre ni usuario del cliente. Responde:

```json
{
  "data": {
    "texto": "¡Hola, Ana! Atendemos de lunes a jueves de 09:00 a 18:00.",
    "fuentes": [{ "id": "qa-horarios-v1", "intent": "horarios", "sourceLabel": "..." }],
    "sinRespuestaAprobada": false, "requiereHumano": false,
    "motivo": "Horario cubierto por el QA.", "advertencias": [],
    "proveedor": "byteplus", "modelo": "deepseek-v4-1-flash-261017", "promptVersion": "sac-draft-v1",
    "generadoEn": "...", "cached": false
  },
  "meta": { "externalWrites": false }
}
```

`fuentes` solo contiene ids del QA entregado; sin fuentes, `sinRespuestaAprobada` es `true` y el texto es de contención o derivación. `advertencias` lista cifras, enlaces, correos o cuentas del texto que no están en el QA citado ni en lo que escribió el cliente. `requiereHumano` también es `true` si `aiTriage.sensible` lo es. El servidor guarda la sugerencia en memoria 30 minutos por mensaje, QA vigente y modelo, y la consulta antes de leer el historial: repetir la consulta devuelve `cached: true` sin llamar al proveedor ni releer el almacén; `regenerate: true` pide otra. No guarda borradores, no cambia el caso ni su `version`, no escribe en Metricool y nunca envía. Errores: `503 AI_NOT_AVAILABLE` (IA apagada o sin clave), `403 AI_BRAND_NOT_AUTHORIZED`, `409 INVALID_DIRECTION` (saliente), `409 AI_NO_TEXT`, `502 AI_DRAFT_FAILED` (falla del proveedor o respuesta inválida). El registro `ai_reply_draft` lleva ids, tokens y latencia, nunca textos.

### `POST /api/interactions/triage`

Marca en lote, como caso o ruido, todos los mensajes entrantes de las conversaciones elegidas en la Bandeja: `{ contactKeys: string[] (1-200), esCasoSac: boolean }`, permiso `inbox.triage` y alcance de marcas del actor. Los mensajes que alguien ya marcó a mano no se cambian. Responde `{ data: { updated, contacts } }`.

### `GET /api/media/image/:key`

Foto de perfil de quien escribe, con las mismas reglas que las miniaturas (abajo). Metricool puede traer la foto de cada participante de una conversación (`imageProfileUrl`); solo se guarda en `metricoolRef.customerPictureUrl` si es un enlace HTTPS de una CDN permitida y sin credenciales (se descarta cualquier enlace con `access_token`, `appsecret_proof` u otro token, y de `graph.facebook.com` solo se acepta la foto pública de una página, `/<id>/picture`, sin token), y entonces cada contacto de `GET /api/inbox/contacts` entrega `customerAvatarUrl` (`/api/media/image/<key>`, clave opaca por cuenta + persona). Metricool no trae foto de la persona en Instagram y en Facebook solo la entrega como enlace de la Graph API con el token de la página, que se descarta. En Instagram la foto se toma de WiWO Talk (`profilePhoto`) en las marcas con la conexión «Instagram · Respuesta privada», solo de quien escribió por DM en los últimos 7 días (`server/instagram-avatars.ts`, lectura cada 5 minutos). `GET /api/comment-dm/connections` indica por marca `photoAccess`: `missing_permission` cuando al token le falta `conversations/message.readonly`. Los casos individuales (`GET /api/interactions/:id`, comentarios de una publicación) también traen `customerAvatarUrl` cuando hay foto registrada. El enlace de Meta nunca llega al navegador. Requiere sesión y acceso a la marca; `404 THUMBNAIL_NOT_FOUND` si no hay copia ni enlace vigente (la web muestra las iniciales).

### `GET /api/media/brand-picture/:brandId`

Foto de perfil de la cuenta (Clientes): el campo `picture` del catálogo de marcas de Metricool (`/admin/simpleProfiles`, solo lectura, leído como mucho una vez cada 6 horas; si es la foto pública de una página de Facebook, `graph.facebook.com/<id>/picture`, se pide en tamaño `type=large`; si ese enlace ya no responde y la cuenta tiene página de Facebook conectada, se usa de respaldo la foto pública de esa página, `graph.facebook.com/<facebookPageId>/picture?type=large`), guardada con las miniaturas y renovada cada 7 días; si la renovación falla se sirve la copia anterior. Requiere sesión y acceso a la marca. En modo demo, sin foto en Metricool o sin acceso responde `404 BRAND_PICTURE_NOT_FOUND` y la web muestra las iniciales. Respuesta: la imagen con `Cache-Control: private, max-age=86400` y `X-Content-Type-Options: nosniff`.

### `GET /api/media/post-thumbnail/:key`

Miniatura de una publicación comentada, desde la copia que guarda wiwo.sac. Meta firma los enlaces de imagen con vencimiento y Metricool solo trae uno nuevo cuando llegan comentarios, así que `postContext.thumbnailUrl` apunta a esta ruta (`/api/media/post-thumbnail/<key>`, clave opaca de cuenta + publicación) cuando la imagen viene de una CDN de redes sociales conocida (Instagram, Facebook, LinkedIn, YouTube, TikTok, X o Metricool). Los videos (reels) siguen llegando como enlace HTTPS directo.

La primera solicitud descarga la imagen del último enlace que trajo Metricool (solo HTTPS, sin credenciales, redirecciones solo hacia otra CDN permitida, `image/*`, máximo 4 MB y 8 s) y la guarda (PostgreSQL `post_thumbnails`, migración `0023_post_thumbnails.sql`; JSON en `data/post-thumbnails/`). Después se sirve la copia aunque el enlace haya vencido. Si el enlace ya había vencido antes de guardar la copia (Instagram o Facebook), la API busca uno fresco en la analítica de Metricool, solo lectura (`GET /v2/analytics/posts|reels/instagram|facebook`; el id del inbox es `businessId` en Instagram y `<pageId>_<postId>` o `<pageId>_<reelId>` en Facebook), lo descarga y guarda la copia con la misma clave; cada lista se lee como mucho una vez cada 6 horas por marca y red (10 minutos tras un error), los últimos 180 días o ±3 días alrededor de la fecha de publicaciones más antiguas (`server/post-image-recovery.ts`). Lo que Metricool ya no trae (publicaciones anteriores a su historial) sigue en 404. Requiere sesión y acceso a la marca de la publicación; si no hay copia ni enlace vigente, o la persona no ve esa marca, responde `404 THUMBNAIL_NOT_FOUND` y la web muestra el ícono de publicación. Respuesta: la imagen con su `Content-Type`, `Cache-Control: private, max-age=604800` y `X-Content-Type-Options: nosniff`.

Personas con DMs y comentarios (diciembre 2026): cada fila de `GET /api/inbox/contacts` sigue siendo una persona, pero cuando su caso a responder (o su último mensaje) es un comentario o una reseña y también tiene DMs, la fila trae `dm` con lo mismo limitado a sus DMs (`replyTarget`, `latestInboundId`, `latest`, `latestInboundAt`, `messageCount`, `pendingCount`, `noiseCount`). Mensajes directos usa ese `dm`; antes esas personas desaparecían de ahí. Lo simétrico viaja como `comment` (mismos campos) cuando la fila se rige por un DM y la persona también comentó: el selector de Comentarios cuenta con él a quien tiene comentarios por responder (revisión de diciembre 2026: antes solo contaba las filas cuyo caso principal era un comentario). No cambia ningún conteo de la Bandeja ni del Inicio. Las notas de voz de Instagram llegan como `video/mp4` (marca `isom`) con una sola pista de sonido y se transcriben; un MP4 con pista de video no.

Notas de voz (diciembre 2026, `server/transcription.ts`, runbook `TRANSCRIPCION_VOZ.md`): los mensajes del cliente con una nota de voz transcrita por Whisper traen `voiceTranscript` (texto) en las interacciones públicas y en `GET /api/interactions/:id/conversation`; `text` sigue siendo lo que trajo la red. Las palabras gatillo (`critical`), `theme` y la IA leen también lo transcrito.

**Menciones, reacciones y DMs sin contenido (diciembre 2026).** Los DMs entrantes de Instagram y Facebook cuyo `contentContext.kind` es `story_mention`, `reaction`, `unsupported`, `unavailable` o `deleted` (la persona borró el mensaje) traen `lowValue: true` (`server/low-value.ts`): no son trabajo. No suman a `pendingCount` ni `noiseCount` de `GET /api/inbox/contacts` (ni de su `dm`), solo son `replyTarget` cuando la persona no tiene nada más abierto, y `GET /api/stats/summary` no los cuenta en `pending` aunque sí en `received`. También lo trae el adjunto sin texto que acompaña a una mención (misma conversación, a menos de 24 h, sin nada escrito por la persona en ese lapso ni un mensaje de la cuenta en las 24 h previas) y el adjunto sin texto suelto, si la persona no escribió nada a menos de 72 h ni la cuenta le envió un texto en las 72 h previas (los saludos automáticos no cuentan); una nota de voz siempre es un caso; se calcula por contexto, solo en las rutas de contactos. Un contacto cuyos mensajes entrantes son todos así trae `onlyLowValue: true` (la Bandeja SAC no lo muestra), y `latest.lowValue: true` indica que su último mensaje es de este tipo. No cambian su estado ni escriben en Metricool; se pueden responder igual. `story_reply`, comentarios y WhatsApp quedan fuera.

Las interacciones públicas de la bandeja (contactos, detalle, comentarios de un post) traen además, en los mensajes del cliente, `theme` (`social | reclamo | sensible | general | positivo | menciones | otros`) y `critical: true` con `criticalReason` (la palabra que lo disparó: «demanda», «funa»…) cuando es un caso crítico abierto, con las mismas reglas del Smart Display. El tema `reclamo` (y la prioridad Alta de la web) considera además la clasificación de la IA en sombra (`aiTriage`) cuando existe: la agrega si la IA ve un reclamo o tono negativo (confianza ≥ 0,7) y la quita si está segura (≥ 0,85) de que es otra cosa; nunca en reseñas ni sobre los temas Social y Sensibles. También traen `respondedBy` (nombre) cuando una persona del equipo envió a mano la última respuesta desde wiwo.sac, y los mensajes del cliente de `GET /api/interactions/:id/conversation` traen el mismo `respondedBy`.

Al confirmarse un envío aprobado por una persona (`settleReplyDelivery`, Metricool, WhatsApp o WiWO Talk), la auditoría `reply_sent` guarda `metadata.respondedById` y `metadata.respondedBy`, y si el caso no tenía responsable queda asignado a quien respondió (`assignedTo`, auditoría `assigned` con `metadata.automatic: true`). Un caso ya asignado conserva su responsable. Los envíos automáticos y del Asistente IA no asignan.

### Reglas únicas de las cifras (diciembre 2026)

Para que las mismas cifras coincidan en todas las secciones, todo lo que cuenta mensajes usa `server/figures.ts` y todo lo pendiente de la web usa `src/lib/work-counts.ts` (pruebas en `tests/server/figures-consistency.test.ts`):

- **Recibido** (`isReceivedMessage`): mensaje entrante del cliente (DM, comentario o reseña), sin lo que envió la cuenta, sin `source: "planilla"` y sin historial importado de WhatsApp. Incluye spam y ruido. Lo usan `GET /api/stats/smart-display` (`totals`), `GET /api/stats/messages`, `GET /api/stats/summary` (`received`, `byBrand[].received`) y por tanto el Dashboard, el tablero y la columna «30 días» de Clientes y la tabla Rendimiento por marca. Reportes (`GET /api/reports/sac`) es la excepción documentada: suma también la planilla.
- **Abierto** (`isOpenReceived`): recibido con estado `new`, `pending`, `drafted` o `escalated`, de cualquier fecha (`pending` de `stats/summary`).
- **Respondido** (`isAnsweredReceived`): recibido con estado `replied`. Reportes cuenta además solo los casos SAC (sin ruido).
- **Por responder en plazo** (web, `isPendingInWindow`): fila de la bandeja (una por persona y cuenta) sin responder o en revisión humana, dentro del plazo (el de Meta en Instagram y Facebook; 7 días de gestión en las demás redes y WhatsApp) y que no sea spam detectado por reglas. Lo usan el Inicio, el contador del menú, la pestaña `Por responder` de la Bandeja, los conteos verdes del selector de cuentas, la columna «30 días» de Clientes y el pie de la campana. `Vencidos`, `Sin asignar` y `Mis casos` salen de la misma regla (`countWork`).
- **Períodos**: el Dashboard «SAC en vivo» usa `today` desde la medianoche de Chile (`santiagoDayStart`), 24 h o 7 días; el tablero de Mensajes recibidos, Reportes (`/api/reports/sac`), el Excel del mes y las rutas de METRIQ (`/api/integrations/sac-*`) usan días de Chile (America/Santiago, `santiagoDate`/`santiagoDayRange`; antes eran días UTC); la columna «30 días» de Clientes son los últimos 30 días corridos. La web lo dice en cada vista.
- **En SAC**: en el Dashboard los recibidos, respondidos y temas suman solo las redes marcadas de cada cuenta (como el tablero de Clientes); los críticos y lo pendiente van por cuenta, como el Inicio y la Bandeja.
- Quien tiene WhatsApp apagado no recibe chats de WhatsApp en `GET /api/inbox/contacts` ni en `GET /api/inbox/changes`, así que no cuentan en su Inicio, menú, Bandeja ni campana (como en `GET /api/inbox/critical`).

### `GET /api/stats/smart-display`

Smart Display del Dashboard (permiso `metrics.read`, alcance de marcas). Query: `scope` (`sac` por defecto: solo cuentas marcadas En SAC si hay alguna, y de ellas solo sus redes marcadas para `totals`, `answered` y `themes`; `all`) y `period` (`today` desde la medianoche de Chile, `24h` o `7d`). Respuesta: `{ data: { from, to, accounts: { active, inSac, total }, totals: { messages, dms, comments, reviews } (`comments` incluye las reseñas; `reviews` las separa), answered: { total, dms, comments }, themes: { comments: Record<Tema, number>, dms: Record<Tema, number> }, critical: { total, dms, comments, accounts: [{ brandId, accountId, name, dms, comments, triggers, latestAt }] }, generatedAt } }` con `Tema` = `social | reclamo | sensible | general | positivo | menciones | otros`. `answered` = mensajes recibidos en el período que ya están respondidos (`status: replied`); la web lo muestra en el mosaico «Mensajes respondidos», que reemplazó a «Cuentas activas» (diciembre 2026). Cuenta solo mensajes entrantes, nunca registros de planilla ni historial importado de WhatsApp. Crítico = mensaje del cliente abierto, sin límite de antigüedad (uno por conversación) que contiene una palabra gatillo de `server/critical-triggers.ts` (demanda, abogado, ley, legal, Sernac, derechos del consumidor, incumplimiento, funa, exponer/publicar, estafa, fraude, denuncia, querella, tribunales/fiscalía/carabineros/PDI, superintendencia, amenaza, boicot, discriminación, acoso, robo). `triggers` lista las palabras gatillo de los críticos abiertos de cada cuenta; lo respondido o resuelto deja de aparecer. Un mensaje con palabra gatillo cae en el tema Social (funa, exponer, boicot, discriminación, acoso, denuncia) o Sensibles (las demás) aunque el protocolo no lo haya clasificado así. La web recalcula el panel a los 3 s de cada aviso de `GET /api/inbox/stream` y cada minuto como respaldo. Desde diciembre 2026 ya no cuentan el riesgo del protocolo, la categoría ni la marca «sensible» de la IA en sombra. El tema Reclamo usa también la opinión de la IA en sombra cuando existe.

### `GET /api/stats/messages`

Mensajes recibidos del tablero de Clientes. Query obligatoria `from` y `to` (`AAAA-MM-DD`, días de Chile inclusive, `from <= to`, máximo un año; si no, `400`). Requiere `metrics.read` o `brands.manage` (el mismo acceso que la sección Clientes) y aplica el alcance de marcas del actor.

Regla: cuenta las interacciones **entrantes** (DMs, comentarios y reseñas) de clientes visibles cuya fecha `createdAt`, en día de Chile (America/Santiago) como Reportes, cae en el período. Excluye los registros cargados a mano desde el Excel BD SAC (`source: "planilla"`) y todo lo saliente. Es volumen recibido: incluye spam y ruido (los casos SAC están en `GET /api/reports/sac`).

Respuesta: `{ data: { from, to, generatedAt, rows: Array<{ date, brandId, accountId, channel, dms, comments, reviews, total }> }, meta: { demoMode, mode, excludedSources: ["planilla"] } }`. Una fila por día, cuenta y red con mensajes; el cliente filtra por «En SAC» (solo las redes de `account.sacChannels`) y por cuenta.

### `GET /api/stats/summary`

Acepta los mismos filtros de interacción salvo `page` y `pageSize`.

La respuesta `data` contiene:

- `generatedAt`, `total` (todas las interacciones, también lo enviado por la cuenta), `received` (mensajes recibidos, ver «Reglas únicas»), y sobre los recibidos `dms`, `comments`, `reviews`, `pending` (abiertos de cualquier fecha, también `escalated`), `replied` y `escalated`;
- `automatedResponses`, `automationEvaluated`, `automationScope`, `autoReplyCandidates`, `humanReviewRequired`, `knowledgeBlocked`, `responseRate` (porcentaje 0–100) y `averageResponseMinutes` (`null` sin datos). La cobertura usa `automationEvaluated / automationScope`, no el total histórico de respuestas ya cerradas.
- `byChannel` (recibidos por red), `byStatus` (todas) y `byBrand` (`total`, `received`, y sobre los recibidos `dms`, `comments`, `reviews`, `pending`, `replied` y tiempos de respuesta; ordenado por `received`). `responseRate` es `replied / received`.

Con contexto de actor, los recuentos se limitan al scope de marca permitido.

### `GET /api/workflow`

Respuesta: `{ data: Workflow, meta }`.

### `PUT /api/workflow`

Acepta uno o más campos:

```json
{
  "enabled": true,
  "pollIntervalMinutes": 5,
  "autoReplyEnabled": false,
  "autoReplyAccountIds": [],
  "minimumConfidence": 0.82,
  "requireHumanFor": ["reclamo", "crisis", "legal", "datos_personales"],
  "businessHoursOnly": false
}
```

Reglas:

- `pollIntervalMinutes`: entero 1–1440.
- `minimumConfidence`: 0–1. En la web se llama «Claridad del tema para enviar solo» y se elige entre dos opciones: «Solo alta» (0,90) o «Alta o media» (0,82). La clasificación por reglas solo produce 0,97/0,92 (calza con una regla: alta), 0,84 o más (por la categoría del caso: media) y 0,55 (tema no reconocido: baja).
- `autoReplyAccountIds`: máximo 20; cada ID debe pertenecer a una cuenta existente.
- `requireHumanFor`: máximo 30 strings de hasta 50 caracteres.
- `nodes`: 1–100; `edges`: máximo 200.
- Cada edge acepta `connectorType` con uno de estos valores: `smoothstep`, `bezier`, `straight`; si se omite se normaliza a `smoothstep`.
- Si se envían `nodes` y `edges` juntos, cada edge debe referenciar nodos existentes.
- En live, pasar `autoReplyEnabled=true` requiere `confirmAutoReply=true` y una allowlist no vacía; si no, `409 AUTO_REPLY_CONFIRMATION_REQUIRED`.

`confirmAutoReply` no aparece en la respuesta ni queda guardado.

### `POST /api/workflow/run`

Simula el workflow; no llama ni escribe en Metricool.

```json
{
  "accountIds": ["account-01"],
  "sampleSize": 25
}
```

- `accountIds`: opcional, máximo 20; sin valor selecciona todas las cuentas activas.
- `sampleSize`: entero 1–500, default 25.

Respuesta: `{ data: WorkflowRun, meta: { demoMode, mode, simulated: true, externalWrites: false } }`.

Los totales `replied` significan “serían enviados” dentro de esta simulación; el endpoint no los entrega externamente. Si `SAC_FLOW_DISABLE_OUTBOUND_SENDS=true`, los casos allowlisted se cuentan como borradores y el audit trail indica que el cortacorriente bloqueó auto-respuestas.

### `POST /api/sac/protocol/evaluate`

Evalúa casos existentes y persiste solo el resultado local del protocolo: intención/riesgo, contexto conversacional, estado de conocimiento, ventana, ruta, motivos y propuesta. No llama ni escribe en Metricool.

```json
{
  "accountIds": ["account-01"],
  "interactionIds": ["interaction-001"],
  "limit": 200,
  "force": false
}
```

- `accountIds`: opcional, máximo 20 y limitado al scope del actor.
- `interactionIds`: opcional, máximo 200; permite reevaluar una selección concreta.
- `limit`: 1–200, default 200.
- `force=false` omite casos que ya tienen assessment; `force=true` los recalcula con la política actual.
- Solo procesa interacciones inbound en estado `new`, `pending`, `drafted` o `escalated`.

Antes de evaluar, el endpoint reconcilia los hilos que ya tienen un mensaje saliente posterior. Respuesta: `{ data: { interactions, reconciledTeamResponses, evaluated, drafted, escalated, autoReplyCandidates, queuedAutoReplies, queueSkippedCapacity, quarantined }, meta: { externalWrites: false, localWrites, outboundSendsDisabled, autoReplyDispatchMode, queuedAutoReplies, queueSkippedCapacity, autoReplyMaxPending } }`. `reconciledTeamResponses` indica cuántos casos quedaron **Respondidos por el equipo** en esa ejecución. `queuedAutoReplies` informa inserciones realmente persistidas, no solo candidatas. Si la cola alcanza `SAC_FLOW_AUTO_REPLY_MAX_PENDING`, las nuevas candidatas se contabilizan en `queueSkippedCapacity`, permanecen como casos locales y no se envían. La comprobación e inserción del cupo ocurren dentro de la misma sección crítica/transacción; dos instancias no pueden consumir el último cupo a la vez, y una repetición idempotente se reconoce antes de evaluar capacidad. En live exige `Idempotency-Key`. En `shadow`, una candidata segura se conserva como borrador. En `live`, si ambos cortacorrientes permiten mutaciones, la evaluación crea una entrega `pending`; el worker la despacha después usando la misma clave idempotente.

### `POST /api/sync/live`

Lectura en vivo de una cuenta: `{ "accountId": "account-01", "surface": "conversations" | "comments" }`. Requiere `sync.run`. Lee en Metricool solo esa superficie de esa cuenta, con los canales ya conocidos (sin detectar plataformas) y probando primero el proveedor que entregó datos la última vez; guarda lo nuevo, reconcilia respuestas de esa cuenta y evalúa el protocolo SAC de lo nuevo, igual que la sincronización completa. Solo procesa mensajes de las últimas 6 horas (lo anterior lo cubre la sincronización completa del worker) y, si no entró nada nuevo, no reconcilia ni relee la base: una lectura sin novedades tarda lo que tarda Metricool en responder. No usa ni espera el candado de `POST /api/sync`, no exige `Idempotency-Key` (la ingesta es idempotente) y no deja un run en el historial. Corre como mucho una vez cada 10 s por cuenta y superficie aunque la pidan varias personas: dentro de ese lapso, o si ya hay una en curso, responde `skipped: true` con `reason: "recent" | "in_progress"` y `lastAt`. Si no trajo nada nuevo, no avanza la revisión de la bandeja.

Respuesta: `{ data: { skipped, created, replied, errors, checkedAt }, meta: { externalWrites: false } }`. Mensajes directos y Comentarios la llama cada 15 s mientras la vista está abierta y visible, y también al pulsar **Actualizar cuenta**.

### `POST /api/sync`

Lee y normaliza DMs/comentarios, deduplica por `(accountId, type, externalId)`, persiste los nuevos items y ejecuta obligatoriamente `sac-v1` antes de registrar el run. El protocolo crea borradores seguros o deriva revisión humana; el sync no envía respuestas a Metricool.

```json
{
  "accountIds": ["account-01"],
  "limit": 5000,
  "since": "2026-08-11T00:00:00.000Z"
}
```

- `accountIds`: opcional, máximo 20; default todas las activas. El worker programado no envía lista y cubre todo el portafolio activo.

En live, cuando el actor tiene alcance a todas las marcas, antes de leer la bandeja la API consulta el catálogo de Metricool (`SAC_FLOW_METRICOOL_AUTO_LINK`, activo por defecto): vincula las marcas nuevas con canales legibles, salvo las de `SAC_FLOW_METRICOOL_EXCLUDED_BLOG_IDS` o ya vinculadas aunque estén desactivadas, y desactiva las marcas de ejemplo del seed sin referencia (esto último también se hace al arrancar la API en live, sin depender del catálogo). Lo registra en el `auditTrail` del run como "Catálogo Metricool" y "Marcas de ejemplo". Si se envió `accountIds`, se quitan las cuentas de ejemplo retiradas (en este ciclo o antes) y se agregan las recién vinculadas. Un fallo del catálogo no detiene la sincronización.
- `limit`: opcional, entero 1–5000. Si se omite, SAC Flow conserva todas las interacciones que entregue la API; cuando se envía funciona como cortafuegos explícito por superficie.
- `since`: fecha ISO opcional.

Respuesta:

```ts
{
  data: {
    run: WorkflowRun;
    newInteractions: Interaction[];
  };
  meta: { demoMode: boolean; mode: "demo" | "live"; externalWrites: false };
}
```

En demo genera dos items ficticios estables por cuenta seleccionada, de modo que una segunda solicitud distinta prueba deduplicación real en vez de inflar el histórico. En live consulta conversaciones, comentarios y reseñas por marca, sigue `page.next` dentro del mismo origen autorizado y deduplica el resultado persistido. Los comentarios de Instagram usan `INSTAGRAM`; para DMs se prueba primero el proveedor configurado y, sólo si falla o viene vacío, el alias alternativo entre `INSTAGRAMBUSINESS` e `INSTAGRAM`. La interacción conserva el proveedor que realmente entregó el mensaje para responder por la misma ruta. Cuando un mensaje entrante tiene un mensaje saliente posterior en el mismo hilo, se reconcilia localmente como `replied`, registra `respondedAt`, elimina cualquier borrador obsoleto y queda fuera de los pendientes del protocolo; la interfaz lo presenta como **Respondido por el equipo**, no como respuesta automática. Un nuevo mensaje entrante posterior vuelve a quedar pendiente. Un **saludo automático** de la cuenta (respuesta instantánea de Meta, mensaje de ausencia o bot) no cierra el caso: cuenta como tal un mensaje saliente cuyo texto la cuenta ya mandó igual en al menos 3 conversaciones y que llegó dentro de los 60 segundos posteriores al mensaje del cliente; se busca la siguiente respuesta real. Si una persona devolvió el caso a pendiente a mano (por ejemplo, con el motivo `reopened`), las respuestas de la cuenta anteriores a ese momento ya no lo cierran, aunque después se guarde un borrador. Un fallo parcial se refleja en `run.status`, `totals.errors` y `auditTrail`; no elimina datos previos. `totals.drafted` y `totals.escalated` reflejan la ejecución local del protocolo.

En live requiere `Idempotency-Key`. Solo se ejecuta una sincronización por proceso API a la vez; otra solicitud concurrente recibe `409 SYNC_IN_PROGRESS` y puede reintentarse después sin perder el estado previo.

### `POST /api/interactions/:id/reply`

```json
{
  "text": "Respuesta revisada por el equipo.",
  "mode": "draft",
  "approvedByHuman": false,
  "confidence": 0.91,
  "expectedVersion": 1
}
```

Reglas de body:

- `text`: 1–1000 caracteres.
- `mode`: `draft` o `send`.
- `approvedByHuman`: default `false`.
- `confidence`: opcional 0–1; si falta, se usa la interacción.
- `expectedVersion`: entero ≥ 1 obligatorio; un valor antiguo devuelve `409 INTERACTION_VERSION_CONFLICT` sin guardar cambios.
- `followUp`: default `false`. Con `mode: "send"` y `approvedByHuman: true`, permite mandar otro mensaje en un **DM ya respondido o resuelto** (`status: "replied"` o `"resolved"`), como en un chat siempre abierto: va a la misma conversación, crea una entrega nueva, deja ese texto como `responseText` y el caso queda `replied`. No aplica a comentarios (una respuesta por comentario); sin `followUp` un caso respondido sigue respondiendo `409 CASE_ALREADY_CLOSED`. Una entrega en curso o incierta del caso o de la cuenta sigue bloqueando el envío.

Comportamiento:

- Solo admite interacciones `inbound`.
- `draft` guarda localmente y no llama a Metricool.
- Sentimiento negativo, categoría sensible o confianza bajo el umbral requieren `approvedByHuman=true` para `send`.
- En live, un envío no aprobado solo procede si auto-respuesta está activa, la cuenta está allowlisted, el workflow está publicado y el assessment recalculado justo antes de enviar conserva `recommendedRoute=auto_reply`. Conocimiento, ventana, confianza, riesgo y horario deben seguir válidos; no basta con una evaluación antigua.
- En demo, `send` se registra como simulación y no contacta a Metricool.
- En live, DMs usan conversaciones y comentarios usan post-comments en Metricool.
- En live, `mode: "send"` requiere `Idempotency-Key`, salvo que el cortacorriente bloquee el envío antes de cualquier llamada externa.
- Antes de contactar al proveedor se crea una entrega durable. Solo puede existir una entrega `pending`, `sending` o `uncertain` por interacción.
- Un rechazo HTTP 4xx inequívoco queda `failed`. Un timeout, 5xx o excepción ambigua queda `uncertain` y nunca se reintenta automáticamente. En ambos casos, el texto se conserva como borrador local para revisión o conciliación.
- Si `SAC_FLOW_DISABLE_OUTBOUND_SENDS=true`, cualquier `send` responde `423 OUTBOUND_SENDS_DISABLED`; `draft` sigue permitido.
- En live, un envío aprobado por una persona exige `SAC_FLOW_ENABLE_MANUAL_REPLIES=true` o que las mutaciones generales de Metricool estén habilitadas. Si no, responde `423 MANUAL_REPLIES_DISABLED`. La excepción manual no habilita nodos Metricool ni el dispatcher automático.
- Un envío manual aprobado no se bloquea localmente por antigüedad: la API crea la entrega e intenta enviarla a Metricool. Metricool/Meta conservan la autoridad final y un rechazo inequívoco queda registrado como entrega `failed`. La auto-respuesta sí exige que el assessment mantenga una ventana elegible.

- **WhatsApp** (`channel: "whatsapp"`, en live) se habilita **por persona** en la base (`user_access.whatsapp_enabled`, activado por defecto; ver `PUT /api/admin/users/whatsapp`): a quien lo tenga apagado responde `403 WHATSAPP_DISABLED_FOR_USER`. `SAC_FLOW_DISABLE_OUTBOUND_SENDS` / `SAC_FLOW_ENABLE_MANUAL_REPLIES` no lo afectan (siguen gobernando solo Metricool). `/api/health` informa el modo en `operations.whatsapp`.
- **WhatsApp** (`channel: "whatsapp"`, en live): `send` no contacta a Metricool. La API crea la entrega `pending` y responde `delivery: "queued"`; el worker de WhatsApp la envía cuando el número está conectado y cumplió su pausa (ver [WhatsApp](#whatsapp)). Solo con `approvedByHuman: true` de una persona (`409 WHATSAPP_HUMAN_ONLY`; nunca un actor de servicio). Además: `503 WHATSAPP_DISABLED` si el servidor no tiene WhatsApp habilitado, `422 WHATSAPP_LINE_NOT_FOUND`, `409 WHATSAPP_LINE_UNLINKED` y `409 WHATSAPP_REPEATED_TEXT` cuando el mismo texto exacto ya salió a `SAC_FLOW_WHATSAPP_REPEATED_TEXT_LIMIT` chats de la cuenta en 30 minutos. Una entrega incierta de WhatsApp no bloquea los envíos de Metricool de la misma cuenta, ni al revés. Repetir el `Idempotency-Key` mientras la entrega sigue en cola devuelve `queued` con el mismo `deliveryId`.

Respuesta: `{ data: Interaction, meta: { demoMode, mode, delivery, deliveryId? } }`, donde `delivery` es `draft_saved`, `demo_simulated`, `sent` o `queued` (WhatsApp).

El assessment automático usa `createdAt` del item normalizado para decidir si deriva a revisión humana. En un envío manual, Metricool conserva la autoridad final y puede rechazar la operación por antigüedad, políticas o estado externo.

### Entregas de respuestas

| Método | Ruta | Rol mínimo | Resultado |
|---|---|---|---|
| `GET` | `/api/deliveries?interactionId=&status=` | `agent` | Hasta 500 entregas del scope de marcas, ordenadas por creación descendente |
| `GET` | `/api/deliveries/:id` | `agent` | Estado, versión, intentos, timestamps y errores sanitizados |
| `POST` | `/api/deliveries/:id/reconcile` | `supervisor` | Concilia exclusivamente una entrega `uncertain` |

Estados: `pending`, `sending`, `sent`, `failed`, `uncertain`, `cancelled`, `demo_simulated`. Una entrega `pending` puede incluir `nextAttemptAt`: significa que Metricool respondió `429` de forma explícita y no puede volver a reservarse antes de esa fecha. El worker usa ese valor como cooldown para toda la cuenta sin detener otras marcas. Solo puede existir una entrega `sending` por cuenta; una entrega `uncertain` activa un breaker durable que bloquea nuevos envíos de esa cuenta hasta que un supervisor la concilie. La conciliación recibe `{ outcome: "sent" | "failed" | "cancelled", expectedVersion, note }`; `note` exige 10–2000 caracteres. Confirmar `sent` actualiza el caso como respondido. Las otras salidas conservan el caso sin afirmar que Metricool recibió el mensaje. Toda conciliación agrega auditoría `delivery_reconciled`.

Errores específicos: `DELIVERY_IN_PROGRESS`, `DELIVERY_ALREADY_ACTIVE`, `DELIVERY_DEFERRED`, `DELIVERY_UNCERTAIN`, `DELIVERY_RECONCILIATION_REQUIRED`, `ACCOUNT_DELIVERY_RECONCILIATION_REQUIRED`, `DELIVERY_NOT_RETRYABLE`, `DELIVERY_NOT_RECONCILABLE` y `DELIVERY_RECONCILE_CONFLICT`.

### WhatsApp

Números de WhatsApp vinculados por Baileys (WhatsApp Web, no oficial) detrás del adaptador `WhatsAppGateway`. Arquitectura, riesgos y operación: [WHATSAPP.md](WHATSAPP.md). Modo (`meta.whatsappMode`): `demo` (simulado, sin worker), `live` (con `SAC_FLOW_WHATSAPP_WORKER_KEY` o, sin ella, la clave derivada de `SAC_FLOW_API_KEY`) o `disabled` (sin ninguna de las dos). Quién lo usa se activa por persona en la base (`PUT /api/admin/users/whatsapp`).

**Números** (cualquier admin, principal o asignado; los demás reciben `403 MASTER_ADMIN_REQUIRED` o `403 FORBIDDEN`):

| Método | Ruta | Body | Resultado |
|---|---|---|---|
| `GET` | `/api/whatsapp/lines` | — | `{ lines: WhatsAppAdminLine[], worker: { mode, online, lastSeenAt? } }` |
| `POST` | `/api/whatsapp/lines` | `{ brandId, label, method: "qr" \| "code", phoneNumber?, importHistory? }` | `201`; crea el número y pide vincularlo. `meta.lineId`. `importHistory: true` pide al teléfono su historial completo al vincular |
| `POST` | `/api/whatsapp/lines/:id/link` | `{ method, phoneNumber?, importHistory? }` | Pide un QR o código nuevo (borra la sesión anterior). `409 WHATSAPP_ALREADY_LINKED` si ya está conectado |
| `POST` | `/api/whatsapp/lines/:id/unlink` | — | El worker cierra la sesión en WhatsApp y borra las credenciales; los chats se conservan |
| `DELETE` | `/api/whatsapp/lines/:id` | — | Quita un número ya desvinculado (`409 WHATSAPP_LINE_ACTIVE` si no) |
| `POST` | `/api/whatsapp/lines/:id/demo-message` | `{ text? }` | Solo demo: mensaje ficticio por el mismo camino que uno real |

`WhatsAppAdminLine`: `id`, `brandId`, `brandName`, `label`, `desiredState` (`linked`/`unlinked`), `generation`, `status` (`pending_link`, `connecting`, `connected`, `disconnected`, `logged_out`, `unlinked`, `error`), `linkMethod`, `phoneNumber?` (el de la marca), `displayName?`, `linkedAt?`, `lastConnectedAt?`, `lastError?`, `createdAt`, `updatedAt`, y mientras vencen `qrDataUrl?` (PNG, 60 s) o `pairingCode?` (3 min). El QR y el código solo viven en memoria de la API; nunca se guardan. `phoneNumber` con `method: "code"` exige 8 a 15 dígitos con código de país (`422 WHATSAPP_PHONE_INVALID`). Sin WhatsApp habilitado, crear o vincular responde `503 WHATSAPP_DISABLED`.

**Historial de un chat** (cualquier rol con acceso a la marca): `POST /api/whatsapp/history` con `{ interactionId }` pide al teléfono hasta 50 mensajes anteriores al más antiguo que wiwo.sac tiene de ese chat → `{ requested: true, before }`. Llegan en segundos por la bandeja en vivo, si WhatsApp los entrega. Errores: `422 NOT_WHATSAPP`, `409 WHATSAPP_NOT_CONNECTED`, `429 HISTORY_RECENTLY_REQUESTED` (20 s por chat). En demo responde `{ requested: false, reason: "demo" }`. El historial importado (`metricoolRef.whatsapp.history: true`) llega `resolved` con motivo `whatsapp_history`, no pasa por el protocolo SAC y no cuenta en `GET /api/reports/sac`, `GET /api/stats/messages` ni en las filas de `/api/integrations/*`. Al vincular, el último mensaje de cliente de cada chat de los últimos 7 días queda como caso normal.

**Estado para la bandeja** (cualquier rol con sesión): `GET /api/whatsapp/status` → `{ mode, lines: [{ id, brandId, label, status, phoneNumber?, displayName? }], talk: [{ id, brandId, label, status }] }`, solo de las marcas del actor, sin QR, código ni claves. `talk` son las conexiones de WiWO Talk (ver abajo).

**Chat completo.** Los mensajes de WhatsApp traen en el detalle de la conversación (`GET /api/interactions/:id/conversation`, `whatsapp`) los tics de los salientes (`status`: `sent`, `delivered`, `read`, `played`; solo avanzan), la cita (`quotedText`), las reacciones (`reactions: [{ emoji, fromMe }]`), `edited`, `deleted`, quién lo envió desde wiwo.sac (`sentBy`) y `provider: "wiwo_talk"` en los chats de WiWO Talk.
- **Archivos.** Las fotos, videos, audios, stickers y documentos se guardan en la API y se abren con `GET /api/media/whatsapp/:key` (sha256), solo para quien ve la marca. Los documentos se descargan y nunca se muestran en la página.
- **Adjuntar un archivo.** Para responder con uno: `POST /api/whatsapp/media?interactionId=…`, con el archivo crudo (`application/octet-stream`, `X-Media-Type`, `X-File-Name`; hasta 16 MB; `inbox.reply`). Devuelve `{ key, mimeType, kind, size, fileName? }`, y la respuesta lo usa con `attachmentKey`.
- **Citar.** `quote: true` en la respuesta cita el mensaje del cliente.
- **Solo WhatsApp.** En otra red, `attachmentKey` y `quote` responden `422 WHATSAPP_ONLY_OPTION`; por WiWO Talk, `422 WIWO_TALK_TEXT_ONLY`. Un archivo sin texto también es un mensaje.

**Lectura y presencia.**
- **`POST /api/whatsapp/read`** con `{ interactionId }` deja leídos los mensajes del cliente de ese chat: `metricoolRef.whatsapp.readAt`, sin cambiar la versión del caso. Responde `{ read, remote }`.
  - Con un número vinculado, si la persona puede responder (`inbox.reply` y WhatsApp activado), también marca leído en WhatsApp: el cliente ve los tics azules.
  - Con WiWO Talk deja la conversación sin no leídos allá.
  - Los contactos de `GET /api/inbox/contacts` de WhatsApp traen `unreadCount`: mensajes del cliente después de la última respuesta, sin abrir.
- **`GET /api/whatsapp/presence?interactionId=`** → `{ state: "composing" | "recording" | null }`: si el cliente escribe o graba un audio ahora (dura 8 s si WhatsApp no lo renueva).
- **`POST /api/whatsapp/typing`** con `{ interactionId, state: "composing" | "paused" }` (`inbox.reply`) muestra u oculta "escribiendo…" al cliente mientras la persona redacta.
  - Responde `{ queued }`: como mucho una señal cada 4 s por chat, y el worker la apaga sola a los 6 s.
  - Nunca pone el número "en línea".
  - Solo números vinculados.

**Worker** (`/api/internal/whatsapp/*`): no usan la sesión ni `SAC_FLOW_API_KEY`. Exigen la cabecera `X-WhatsApp-Worker-Key` igual a `SAC_FLOW_WHATSAPP_WORKER_KEY` (o, sin ella, a la clave derivada de `SAC_FLOW_API_KEY` con HMAC-SHA256; la clave del sitio en sí no sirve) (`401 WORKER_KEY_REQUIRED`) y solo existen en modo `live` (si no, `404`). No cuentan para el límite de solicitudes.

| Método | Ruta | Body | Resultado |
|---|---|---|---|
| `GET` | `lines` | — | `[{ id, brandId, desiredState, generation, status, importHistory, pairingPhone? }]`; cuenta como señal de vida del worker |
| `GET` | `history-requests` | — | Pedidos de "Cargar anteriores" `[{ lineId, chatId, anchor: { messageId, fromMe, timestamp }, count }]`; cada uno se entrega una sola vez |
| `GET` | `chat-commands` | — | Órdenes de chats abiertos, una sola vez: `{ kind: "read", lineId, chatId, messageIds }`, `{ kind: "watch", lineId, chatId }` (seguir la presencia) y `{ kind: "typing", lineId, chatId, state }` |
| `POST` | `lines/:id/presence` | `{ chatId, state: "composing" \| "recording" \| "paused" }` | El cliente escribe, graba o dejó de hacerlo (solo en memoria) |
| `POST` | `lines/:id/updates` | `{ updates: [{ type: "receipt" \| "reaction" \| "edit" \| "delete", messageId, … }] (1–500) }` | Tics, reacciones, ediciones y borrados sobre mensajes ya guardados, sin cambiar la versión del caso → `{ applied, unknown }` |
| `PUT` | `lines/:id/media` | archivo crudo con `X-Media-Type`, `X-File-Name` (hasta 16 MB) | Guarda un archivo recibido antes del mensaje que lo trae → `WhatsAppMediaRef` |
| `GET` | `media/:key` | — | Un adjunto subido por una persona, para enviarlo |
| `POST` | `lines/:id/state` | `{ generation, status, qr?, pairingCode?, phoneNumber?, displayName?, error? }` | `{ accepted }`; un informe de otra generación se ignora |
| `POST` | `lines/:id/messages` | `{ messages: [{ messageId, chatId, phoneNumber?, fromMe, timestamp, pushName?, text, kind }] (1–200), history?: "link" \| "on_demand" }` | `{ created, duplicates, ignored, history? }`. Con `history`, el lote se guarda como historial (ver arriba). Interacciones `whatsapp` con `externalId` `wa:<lineId>:<messageId>`; el eco de lo que envió wiwo.sac (`providerResponseRef` `whatsapp:<messageId>`) se ignora; un cliente oculto o un número desvinculado no guarda nada |
| `POST` | `deliveries/claim` | `{ lineIds }` | La entrega `pending` más antigua, aprobada por una persona, de un número conectado: `{ deliveryId, lineId, chatId, text, replyToMessageId, attachment?, quote?, leaseExpiresAt }` (lease de 2 min), o `null`. Una entrega con más de 24 h en cola se cierra `failed` con `WHATSAPP_QUEUE_EXPIRED` en vez de salir tarde |
| `POST` | `deliveries/:id/result` | `{ status: "sent" \| "failed" \| "uncertain", messageId?, errorCode? }` | Cierra la entrega (`sent` exige `messageId`); `409 DELIVERY_NOT_IN_PROGRESS` si no estaba en envío |

### WiWO Talk

Subcuentas de WiWO Talk (HighLevel con marca blanca) cuyo WhatsApp se atiende desde DM WhatsApp. Runbook: [WIWO_TALK.md](WIWO_TALK.md).
- **Claves en la base.** El token de integración privada y el secreto del webhook de cada conexión se guardan cifrados (`wiwo_talk_connections.encrypted_secrets`, migración `0028_wiwo_talk_connections.sql`), nunca en variables de entorno, y el token no vuelve al navegador.
- **Quién.** Cualquier admin, principal o asignado (`403 MASTER_ADMIN_REQUIRED` para los demás).

| Método | Ruta | Body | Resultado |
|---|---|---|---|
| `GET` | `/api/wiwo-talk/connections` | — | `{ connections: WiwoTalkConnectionView[], demo }` |
| `POST` | `/api/wiwo-talk/connections` | `{ label, locationId, token, addToSac? }` | `201`, `meta.connectionId`. Crea una cuenta nueva en wiwo.sac con el nombre `label` (marca `wt-<slug>`, canal `whatsapp`; con `addToSac: true` queda En SAC con `whatsapp`) después de comprobar el token y que la subcuenta no esté ya conectada. Comprueba el token con `GET /locations/:id` antes de guardar (`422 WIWO_TALK_TOKEN_INVALID`, `422 WIWO_TALK_SCOPE_MISSING`, `422 WIWO_TALK_NOT_FOUND`, `502 WIWO_TALK_UNREACHABLE`; `409 WIWO_TALK_LOCATION_TAKEN` si la subcuenta ya está conectada). Lanza de fondo la primera lectura |
| `PUT` | `/api/wiwo-talk/connections/:id/token` | `{ token }` | Cambia el token (comprobado); el webhook no cambia |
| `POST` | `/api/wiwo-talk/connections/:id/webhook-secret` | — | Nueva clave para el webhook; la anterior deja de valer |
| `POST` | `/api/wiwo-talk/connections/:id/pause` | `{ paused }` | Pausa o reanuda la lectura y los envíos |
| `POST` | `/api/wiwo-talk/connections/:id/sync` | — | Lee ahora las conversaciones recientes → `{ conversations, created, connections }` |
| `DELETE` | `/api/wiwo-talk/connections/:id` | — | Borra la conexión y su token; las conversaciones se conservan |
| `POST` | `/api/wiwo-talk/connections/:id/demo-message` | `{ text? }` | Solo demo: mensaje ficticio por el mismo camino que uno real |

**Subcuentas de la agencia:** un token de integración privada de la AGENCIA con solo `locations.readonly` permite listar las subcuentas para conectarlas una a una. No da acceso a conversaciones, porque los tokens de agencia no tienen permisos de conversaciones.
- Se guarda cifrado en la base (`wiwo_talk_agency`, migración `0029_wiwo_talk_agency.sql`) y nunca vuelve al navegador.
- Todas las rutas son solo para admins.

| Método | Ruta | Body | Resultado |
|---|---|---|---|
| `GET` | `/api/wiwo-talk/agency` | — | `{ agency: { companyId, tokenHint, updatedAt } | null }` |
| `PUT` | `/api/wiwo-talk/agency` | `{ companyId?, token }` | Sin `companyId` lo detecta de una subcuenta ya conectada (`GET /locations/:id` trae `companyId`; `422 WIWO_TALK_COMPANY_ID_UNKNOWN` si no hay ninguna). Comprueba con `GET /locations/search?companyId=` y lo guarda cifrado (`422 WIWO_TALK_*` si HighLevel lo rechaza) |
| `DELETE` | `/api/wiwo-talk/agency` | — | Quita el token; las conexiones siguen |
| `GET` | `/api/wiwo-talk/agency/locations` | — | `{ locations: [{ id, name, connectionId?, connectionLabel? }] }` ordenadas por nombre, hasta 1.000; `409 WIWO_TALK_AGENCY_MISSING` sin token |

`WiwoTalkConnectionView` tiene estos campos:
- `id`, `brandId`, `label`, `locationId`, `locationName?`
- `tokenHint`: los últimos 4 caracteres del token.
- `status`: `active`, `error` o `paused`.
- `lastError?`: un código, sin datos de clientes; `lastErrorAt?`.
- `lastSyncAt?`, `lastWebhookAt?`
- `webhookPath` y `webhookSecret`.

**Webhook:** `POST /api/webhooks/wiwo-talk/:id?key=<webhookSecret>` (o cabecera `X-WiWO-Talk-Key`).
- No usa sesión ni cuenta para el límite de solicitudes, y acepta hasta 256 KB.
- Responde `200 { received: true }` de inmediato. Con una clave incorrecta, o si la conexión no existe, responde `404`.
- Del cuerpo solo usa el id del contacto (`contact_id`, `contactId` o `contact.id`) y, si viene, `conversationId`. Luego lee esa conversación por la API.

**Conciliación:** cada `SAC_FLOW_WIWO_TALK_SYNC_MINUTES` minutos (10; `0` la apaga) se leen las conversaciones recientes de cada conexión activa.
- Solo entran mensajes `TYPE_WHATSAPP`, como interacciones `whatsapp` con `externalId` `wa:<connectionId>:<messageId>` y `metricoolRef.whatsapp.provider: "wiwo_talk"` (`chatId` = contacto, `talkConversationId`).
- La primera lectura llega como historial, salvo el último mensaje reciente del cliente de cada chat.

**Responder:** `POST /api/interactions/:id/reply` en un chat de WiWO Talk envía en la misma solicitud `POST /conversations/messages` con `{ type: "WhatsApp", contactId, message }`.
- Si sale, devuelve `delivery: "sent"` con `providerResponseRef` = id del mensaje.
- Un rechazo 4xx (token, permisos, ventana de 24 h) devuelve el código (`422 WIWO_TALK_REJECTED`…) y deja la entrega `failed`. Sin respuesta clara: `502 DELIVERY_UNCERTAIN`.
- Otros rechazos: `409 WIWO_TALK_PAUSED`, `422 WIWO_TALK_CONNECTION_NOT_FOUND`, `422 WIWO_TALK_TEXT_ONLY`.
- Valen las mismas reglas de WhatsApp: solo personas (`WHATSAPP_HUMAN_ONLY`) y el ajuste individual de WhatsApp.

### wiwo.me · Live

`/api/wiwo-me/connection` (solo admins, `403 ADMIN_REQUIRED`; `server/wiwo-me-live.ts`):

- `GET` responde `{ data: { connection, demo } }`. `connection` es `null` o `{ keyHint, connectedBy, connectedAt, lastResult: { checkedAt?, day?, replied?, goals?, error? } }`; `goals` son las metas de wiwo.me que recibieron ese día (0 = ninguna vinculada) y `error` es `invalid_key` o `unreachable`.
- `PUT { key }` (`wmcp_…`) comprueba la llave con `wiwo_whoami`, la guarda cifrada y envía de fondo los últimos 7 días cerrados. Errores: `422 WIWO_ME_KEY_INVALID`, `422 WIWO_ME_KEY_OTHER_APP` (la llave es de otra app), `502 WIWO_ME_UNREACHABLE`, `409 WIWO_ME_DEMO`.
- `DELETE` la quita y deja de enviar.

La llave nunca vuelve al navegador ni a los logs. Se guarda en `wiwo_me_connection` (migración `0035_wiwo_me_connection.sql`; JSON `wiwoMeConnection`). Qué se envía: `docs/WIWO_ME_LIVE.md`.

### `PATCH /api/interactions/:id/status`

```json
{
  "status": "resolved",
  "reasonCode": "answered",
  "reasonNote": "Caso cerrado desde la bandeja SAC.",
  "expectedVersion": 3,
  "wholeConversation": true,
  "throughAt": "2026-12-17T15:04:00.000Z"
}
```

Reglas:

- `status`: `pending`, `escalated` o `resolved`.
- `reasonCode`: obligatorio y debe pertenecer al catálogo del estado.
- `reasonNote`: opcional, 2–500 caracteres; obligatorio cuando el motivo es `other`.
- `wholeConversation` (opcional, solo con `resolved`): cierra también, con el mismo motivo y en una sola escritura, los demás mensajes entrantes abiertos de la misma conversación (`server/conversation-resolve.ts`): en mensajes directos (Instagram, Facebook, WhatsApp) y reseñas, todo lo abierto de esa persona en esa cuenta y red; en comentarios, lo abierto de esa persona en la misma publicación (no la publicación entera, donde comentan otras personas con otras consultas, ni sus comentarios en otras publicaciones). Excluye planillas e historial importado. El mensaje elegido respeta `expectedVersion` (`409 INTERACTION_VERSION_CONFLICT` y nada cambia si no coincide); los demás se vuelven a comprobar abiertos dentro de la transacción, suben su versión y reciben su propia auditoría `status_changed` con `metadata.conversation: true` y `resolvedWith: <id>`. `meta.resolvedTogether` dice cuántos se cerraron además del elegido (0 sin `wholeConversation`). La web lo envía siempre al resolver.
- `throughAt` (opcional, ISO 8601): lo último del cliente que la persona tenía en pantalla; solo se cierran mensajes recibidos hasta ese momento (o hasta el elegido, si es posterior), para no cerrar a ciegas uno que entró mientras decidía. Sin él, el límite es el momento de la petición.

Lo que el cliente escriba después entra como un caso nuevo (cada mensaje entrante es su propia interacción). Excepción: un mensaje de pura cortesía (`gracias`, `ok`, `👍`, «muchas gracias por la ayuda»; corto, sin preguntas ni palabras gatillo de críticos) que llega dentro de las 12 h siguientes a que una persona resolvió esa conversación, sin otro mensaje abierto en ella, queda resuelto solo al entrar (sincronización de Metricool, WhatsApp y WiWO Talk) con el motivo `courtesy_after_resolve` («Agradecimiento tras resolver»), actor sistema y auditoría con el mensaje cuyo cierre abrió la ventana; se puede reabrir. Nunca se cierran solos los casos sensibles (`isSensitiveCase`), los que tienen nivel puesto a mano ni los cerrados antes como spam, fuera de plazo o crítico archivado.

El endpoint actualiza el estado local, conserva `statusReason` con código, etiqueta, nota, fecha y actor, agrega auditoría `status_changed` y no llama a Metricool. La UI lo usa para resolver o escalar con razones reportables, y para **Reabrir caso**: `status: "pending"` con `reasonCode: "reopened"` sobre el último mensaje del cliente de un caso cerrado (respondido o resuelto). Desde ese momento el caso admite borrador y respuesta, y la sincronización no lo vuelve a cerrar por respuestas de la cuenta anteriores a la reapertura. Requiere `inbox.triage`.

### `GET /api/status-reasons`

Devuelve los catálogos permitidos para `pending`, `escalated` y `resolved`. Requiere rol `viewer` o superior. La UI consume este endpoint para evitar duplicar reglas operativas en el navegador.

### `PUT /api/interactions/:id/assignment`

Coordina ownership del caso y requiere rol `agent` o superior.

```json
{ "action": "claim", "expectedVersion": 3 }
```

- `claim`: asigna el caso al usuario de la sesión/gateway. Si pertenece a otra persona, devuelve `409 INTERACTION_ALREADY_ASSIGNED`.
- `release`: libera un caso. Un agente solo puede liberar uno asignado a sí mismo; supervisor/admin pueden liberar cualquiera.
- `assign`: requiere supervisor/admin y recibe además `userId` y `displayName` para transferirlo a otra persona.
- Todas las variantes requieren `expectedVersion` y respetan el scope de marca.
- Registra auditoría `assigned`/`unassigned` y no escribe en Metricool.

### `POST /api/interactions/:id/notes`

Agrega una nota visible solo dentro de SAC Flow. Requiere rol `agent` o superior y acceso a la marca.

```json
{
  "text": "Cliente solicita seguimiento del pedido.",
  "expectedVersion": 4
}
```

La nota admite 1–2000 caracteres, registra autor/fecha, aumenta `version` y agrega un evento `note_added` cuya auditoría no repite el texto. Nunca se envía a Metricool. El límite defensivo es 500 notas por caso.

### `GET /api/export/xlsx`

Genera el libro desde las interacciones guardadas por wiwo.sac. Acepta los mismos filtros que `/api/interactions` (`from`, `to`, `brandId`, `accountId`, `channel`, `type`, `status`…) y aplica el alcance de marcas del actor; sin filtros exporta todo el historial. Con `brandIds=a,b,c` (separadas por coma, hasta 200, cada una dentro del alcance; se ignora si viene `brandId`) exporta varias cuentas a la vez, como hace Reportes con el selector «Cuentas». El nombre del archivo refleja la marca y el rango (`sac-flow-<brandId>-<desde>_<hasta>.xlsx`, o `sac-flow-<N>-cuentas-…` con varias). En la web, **Exportar** (Bandeja SAC) abre un diálogo con período (mes pasado por defecto, este mes, últimos 30 días, rango personalizado o todo el historial; límites de mes en la zona horaria del navegador) y marca. Los períodos anteriores a la primera sincronización pueden estar incompletos: Metricool solo entrega lo que aún tiene en su bandeja y no permite consultar rangos pasados.

Headers:

```http
Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
Content-Disposition: attachment; filename="sac-flow-YYYY-MM-DD.xlsx"
Cache-Control: no-store
```

Hojas:

- `Interacciones`: una fila por item, 19 columnas, responsable y recuento de notas, autofiltro y fechas formateadas. El contenido de las notas internas no se exporta.
- `Resumen`: totales generales y recuentos por marca.

El endpoint actual no recibe filtros de query, pero sí respeta el scope de marca del actor. Techlab debe aplicar límites, auditoría y expiración si mueve los archivos a object storage.

## Versiones, validación y publicación del workflow

| Método | Ruta | Rol mínimo | Resultado |
|---|---|---|---|
| `GET` | `/api/workflow/versions` | `viewer` | Historial descendente de hasta 50 snapshots |
| `POST` | `/api/workflow/validate` | `viewer` | Errores/warnings de grafo y guardrails |
| `POST` | `/api/workflow/publish` | `admin` | Publica la versión borrador actual |
| `POST` | `/api/workflow/rollback` | `admin` | Crea un borrador nuevo desde un snapshot anterior |

Cada `PUT /api/workflow` incrementa `version` y conserva `publishedVersion`. El autoenvío no automatizado por un humano solo es elegible cuando ambas versiones coinciden. Publicar falla con `WORKFLOW_INVALID` si existe un ciclo, conexión huérfana, nodo/ruta obligatoria faltante, allowlist insegura o ausencia de revisión humana obligatoria.

```json
POST /api/workflow/publish
{ "changeNote": "UAT de cuenta piloto aprobado", "confirmAutoReply": false }

POST /api/workflow/rollback
{ "version": 2, "changeNote": "Restaurar configuración estable" }
```

## Ejecuciones y reintentos

| Método | Ruta | Rol mínimo | Resultado |
|---|---|---|---|
| `GET` | `/api/executions?kind=sync&status=failed&page=1&pageSize=25` | `viewer` | Lista paginada y filtrada dentro del scope de marcas |
| `GET` | `/api/executions/:id` | `viewer` | Totales, versión, cuentas y audit trail |
| `POST` | `/api/executions/:id/retry` | `agent` | Nueva ejecución con `retryOf` |

En live, el reintento exige `Idempotency-Key`. La sincronización reutiliza el pipeline real y conserva aislamiento por cuenta/proveedor. La simulación se ejecuta con la versión actual; ejecutar exactamente el snapshot histórico es una mejora P1 documentada.

## Operación de la cola durable

| Método | Ruta | Rol mínimo | Resultado |
|---|---|---|---|
| `GET` | `/api/jobs?status={status}` | `supervisor` | Lista hasta 250 jobs recientes por estado: `queued`, `running`, `retry`, `succeeded` o `dead` |
| `POST` | `/api/jobs/:id/retry` | `admin` | Reencola manualmente un job `dead` o `retry` |

El worker reclama jobs en PostgreSQL con lease y `FOR UPDATE SKIP LOCKED`, recupera leases vencidos y aplica backoff exponencial hasta el estado terminal `dead`. JSON y PostgreSQL ordenan el listado por creación descendente y aplican el mismo límite defensivo. Automation Studio consulta `dead` y `retry` desde `Ejecuciones`: supervisor puede inspeccionar y administrador puede confirmar un reintento. Su probe no público escucha `GET /health` en `SAC_FLOW_WORKER_HEALTH_PORT` (por defecto `8788`) y solo responde `200` después de inicializar el repositorio; Compose lo usa para declarar el proceso saludable. En live, el reintento manual exige `Idempotency-Key`.

## Auditoría de seguridad

`GET /api/security/audit` requiere `admin` y devuelve checks `pass|warning|fail`, score, readiness y remediaciones. No incluye claves, token Metricool, `userId`, `blogId`, texto de mensajes ni PII.

## Códigos de error conocidos

| HTTP | `code` | Cuándo |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Query/body/params/header inválidos |
| 400 | `UNKNOWN_ACCOUNTS` | Cuenta inexistente/inactiva o allowlist inválida |
| 400 | `INVALID_DATE_RANGE` | `from > to` |
| 400 | `INVALID_WORKFLOW_GRAPH` | Edge referencia nodo inexistente |
| 401 | `ACTOR_CONTEXT_REQUIRED` | Falta contexto `X-SAC-*` requerido por gateway |
| 403 | `FORBIDDEN` | Rol insuficiente o marca fuera del scope permitido |
| 409 | `BRAND_ALREADY_EXISTS` | Ya existe una marca con ese id |
| 409 | `ACCOUNT_ALREADY_EXISTS` | Ya existe una cuenta con ese id |
| 409 | `ACCOUNT_HANDLE_ALREADY_EXISTS` | Ya existe una cuenta con ese handle |
| 404 | `ACCOUNT_NOT_FOUND` | ID de cuenta no existe |
| 404 | `INTERACTION_NOT_FOUND` | ID de interacción no existe |
| 404 | `EXECUTION_NOT_FOUND` | ID de ejecución no existe |
| 404 | `WORKFLOW_VERSION_NOT_FOUND` | Versión solicitada no existe |
| 404 | `NOT_FOUND` | Ruta inexistente |
| 409 | `JOB_NOT_RETRYABLE` | Job inexistente o fuera de estado `dead`/`retry` |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Key reutilizada con payload diferente |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | La misma operación idempotente todavía está en curso |
| 409 | `SYNC_IN_PROGRESS` | Ya existe una sincronización de bandeja en curso |
| 409 | `INTERACTION_VERSION_CONFLICT` | El caso cambió desde la versión enviada |
| 409 | `INTERACTION_ALREADY_ASSIGNED` | Otro agente ya tomó el caso |
| 409 | `INTERACTION_NOT_ASSIGNED` | Se intentó liberar un caso sin responsable |
| 409 | `INTERNAL_NOTE_LIMIT_REACHED` | El caso alcanzó el límite defensivo de notas |
| 409 | `AUTO_REPLY_CONFIRMATION_REQUIRED` | Activación live sin confirmación/allowlist |
| 409 | `WORKFLOW_INVALID` | Publicación bloqueada por errores de validación |
| 409 | `INVALID_DIRECTION` | Intento de responder un item saliente |
| 409 | `CASE_ALREADY_CLOSED` | El caso ya fue respondido o resuelto (también al intentar guardar un borrador sobre él) |
| 403 | `HUMAN_APPROVAL_REQUIRED` | La clave interna de servicio intentó enviar con `approvedByHuman: true` |
| 403 | `ADMIN_REQUIRED` | Un cambio, publicación o vuelta a una versión anterior del flujo activa o amplía el envío automático (lo enciende, suma cuentas o baja la confianza mínima) sin ser admin |
| 403 | `HTTPS_REQUIRED` | Mutación recibida por HTTP detrás del proxy con `SAC_FLOW_FORCE_HTTPS` (las lecturas GET/HEAD se redirigen con 301) |
| 403 | `CROSS_SITE_WEBHOOK` | Webhook disparado desde otro sitio (`Sec-Fetch-Site: cross-site`) |
| 409 | `BRAND_NOT_FOUND` | Marca asociada ya no existe |
| 409 | `HUMAN_REVIEW_REQUIRED` | Caso sensible sin aprobación humana |
| 409 | `SEND_NOT_ALLOWED` | Live sin aprobación ni auto-send autorizado |
| 409 | `ACCOUNT_DELIVERY_RECONCILIATION_REQUIRED` | Breaker activo por una entrega incierta de la misma cuenta |
| 423 | `OUTBOUND_SENDS_DISABLED` | Cortacorriente de envíos activo; solo borradores |
| 423 | `MANUAL_REPLIES_DISABLED` | Respuestas reales aprobadas por una persona desactivadas en el entorno |
| 423 | `METRICOOL_MUTATIONS_DISABLED` | Mutaciones Metricool bloqueadas durante desarrollo/UAT |
| 428 | `IDEMPOTENCY_KEY_REQUIRED` | Operación live sin key idempotente |
| 422 | `ACCOUNT_NOT_CONFIGURED` | Faltan `userId`/`blogId` para la cuenta |
| 422 | `METRICOOL_RECIPIENT_MISSING` | DM histórico sin `recipient`; requiere resincronización |
| 400 | `INVALID_STATUS_REASON` | El motivo no corresponde al estado solicitado |
| 400 | `STATUS_REASON_NOTE_REQUIRED` | El motivo `other` requiere nota |
| 403 | `ORIGIN_NOT_ALLOWED` | Mutación originada en un sitio no autorizado |
| 403 | `MASTER_ADMIN_REQUIRED` | Acción solo de admins (principales o asignados): ocultar o mostrar clientes, dar el rol Admin, editar roles, números de WhatsApp, WiWO Talk |
| 409 | `BRAND_INACTIVE` | La marca está oculta (integración METRIQ, carga manual) |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | La carga manual no llegó como archivo `.xlsx` |
| 422 | `MANUAL_RECORDS_FORMAT_INVALID` | El Excel de la carga manual no se pudo leer o no tiene las columnas de la planilla BD SAC |
| 429 | `RATE_LIMITED` | Límite de solicitudes excedido |
| 429 | `DELIVERY_DEFERRED` | Entrega esperando su `nextAttemptAt` |
| 429 | `METRICOOL_RATE_LIMITED` | 429 explícito; entrega durable reprogramada según `Retry-After` |
| 429 | `METRICOOL_RATE_LIMIT_RETRIES_EXHAUSTED` | Cinco intentos 429 agotados; requiere revisión |
| 502 | `METRICOOL_ERROR` | Metricool rechaza la operación |
| 503 | `METRICOOL_NOT_CONFIGURED` | Live sin cliente/configuración disponible |
| 500 | `INTERNAL_ERROR` | Error no controlado |

## Contrato Metricool detrás de la API

El navegador nunca llama estos endpoints. El adaptador servidor usa la base `https://app.metricool.com/api`, cabecera `X-Mc-Auth`, query `userId`/`blogId` y:

- `GET /v2/inbox/conversations` con `provider` para DMs;
- `GET /v2/inbox/post-comments` con `provider` para comentarios;
- `POST /v2/inbox/conversations` con `conversationId`, `provider`, `recipient` y `text`;
- `POST /v2/inbox/post-comments` con `objectId`, `provider` y `text`.

El normalizador expande `Conversation.messages[]` y `PostCommentsThread.root/comments[]`. El formato externo pertenece a Metricool y puede evolucionar; el modelo `Interaction` es la frontera estable de SAC Flow. La evidencia, fecha y límites verificados están en [METRICOOL_API_VERIFICATION.md](./METRICOOL_API_VERIFICATION.md).

## Cambios necesarios en Techlab

Antes de declarar v1:

- agregar autenticación y autorización por tenant/marca;
- reemplazar cabeceras temporales `X-SAC-*` por sesión OIDC/BFF validada;
- versionar ruta o publicar OpenAPI generado y pruebas de contrato;
- conservar idempotencia obligatoria para envíos y validar sus garantías contra PostgreSQL real;
- propagar `X-Request-Id` desde gateway hacia workers/trazas sin incluir PII;
- separar readiness de liveness;
- migrar la referencia local `userId`/`blogId` a PostgreSQL/secret manager con auditoría administrativa;
- cubrir el guard local 24 h/7 días con pruebas de reloj/bordes y monitorear rechazos adicionales del proveedor;
- usar PostgreSQL administrado y validar la tabla durable de idempotencia/auditoría bajo fallos reales;
- limitar y auditar exportaciones;
- decidir política de paginación/cursor para volumen real.
