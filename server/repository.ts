import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { StoredPostThumbnail } from "./post-thumbnails.js";
import { createDemoStore } from "./seed.js";
import { createDemoAutomationState } from "./automation-seed.js";
import type { SacFlowRepository, SetUserAccessRoleInput, SetUserHiddenBrandsInput, SetUserPermissionOverridesInput, SetUserWhatsAppInput } from "./repository-contract.js";
import type {
  Brand,
  CatalogStore,
  DataStore,
  DeferReplyDeliveryInput,
  Interaction,
  InteractionFilters,
  InteractionStats,
  PrepareReplyDeliveryInput,
  PublicBrand,
  PublicMetricoolAccountState,
  ReconcileReplyDeliveryInput,
  ReplyDelivery,
  ReplyDeliveryFilters,
  MetricoolAccountReference,
  SettleReplyDeliveryInput,
  StoreRecordCounts,
  StoredIdempotencyRecord,
  Workflow,
  WorkflowRun,
  WorkflowJob,
  WorkflowVersion,
} from "./types.js";
import { CHANNELS, isImportedHistory } from "./types.js";
import type { BrandAiAgent, CommentDmConnection, UserAccessRecord, WhatsAppLine, WiwoTalkAgency, WiwoTalkConnection } from "./types.js";
import type { StoredWhatsAppMedia, WhatsAppDeliveryOptions } from "./whatsapp/media.js";
import type { AccessRoleRecord } from "./permissions.js";
import { ensureMetricoolInboxCoverage } from "./workflow-coverage.js";
import { mergeMissingMetricoolRef } from "./workflow-service.js";
import {
  metricoolContentForDisplay,
  shouldReplaceMetricoolContent,
} from "./metricool-content.js";
import { summarizeResponseTimes } from "./response-time.js";
import { assertCatalogBrandsPreserved } from "./catalog-store.js";

const persistedStoreSchema = z.object({
  version: z.literal(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  brands: z.array(z.object({ id: z.string() }).passthrough()),
  interactions: z.array(z.object({ id: z.string(), externalId: z.string() }).passthrough()),
  deliveries: z.array(z.object({ id: z.string() }).passthrough()).optional(),
  workflow: z.object({ id: z.string() }).passthrough(),
  workflowVersions: z.array(z.object({ id: z.string(), version: z.number() }).passthrough()).optional(),
  runs: z.array(z.object({ id: z.string() }).passthrough()),
  jobs: z.array(z.object({ id: z.string(), scheduleKey: z.string() }).passthrough()).optional(),
  idempotency: z.array(z.object({ key: z.string(), scope: z.string() }).passthrough()),
  automation: z.object({
    projects: z.array(z.object({ id: z.string() }).passthrough()),
    folders: z.array(z.object({ id: z.string() }).passthrough()),
    tags: z.array(z.object({ id: z.string() }).passthrough()),
    credentials: z.array(z.object({ id: z.string() }).passthrough()),
    variables: z.array(z.object({ id: z.string() }).passthrough()),
    workflows: z.array(z.object({ id: z.string() }).passthrough()),
    workflowVersions: z.array(z.object({ id: z.string() }).passthrough()),
    executions: z.array(z.object({ id: z.string() }).passthrough()),
  }).passthrough().optional(),
}).passthrough();

function clone<T>(value: T): T {
  return structuredClone(value);
}

function normalizeInteractionState(interaction: Interaction): Interaction {
  interaction.version = Number.isInteger(interaction.version) && interaction.version > 0
    ? interaction.version
    : 1;
  interaction.internalNotes = Array.isArray(interaction.internalNotes) ? interaction.internalNotes : [];
  return interaction;
}

function normalizeWorkflowState(store: DataStore): void {
  ensureMetricoolInboxCoverage(store.workflow);
  store.workflow.version = Number.isInteger(store.workflow.version) && store.workflow.version > 0
    ? store.workflow.version
    : 1;
  store.workflow.publishedVersion = Number.isInteger(store.workflow.publishedVersion)
    && store.workflow.publishedVersion > 0
    ? store.workflow.publishedVersion
    : store.workflow.version;
  store.workflowVersions = Array.isArray(store.workflowVersions)
    ? store.workflowVersions
    : [];
  if (store.workflowVersions.length === 0) {
    const initial: WorkflowVersion = {
      id: `${store.workflow.id}-v${store.workflow.version}`,
      workflowId: store.workflow.id,
      version: store.workflow.version,
      status: store.workflow.version === store.workflow.publishedVersion ? "published" : "draft",
      snapshot: clone(store.workflow),
      createdAt: store.workflow.updatedAt,
      createdBy: "migration",
      changeNote: "Versión importada desde almacenamiento anterior.",
    };
    store.workflowVersions = [initial];
  }
}

function normalizeDemoSacPolicies(store: DataStore): void {
  const demoById = new Map(createDemoStore(new Date(store.createdAt)).brands.map((brand) => [brand.id, brand]));
  for (const brand of store.brands) {
    if (brand.sacPolicy) continue;
    const demo = demoById.get(brand.id);
    if (demo?.name === brand.name && demo.account.id === brand.account.id) {
      brand.sacPolicy = demo.sacPolicy;
    }
  }
}

/**
 * Marcas que participan de la operación diaria. Una marca desactivada deja de sincronizar,
 * y sus casos históricos tampoco deben aparecer en bandeja ni en métricas: lo contrario
 * haría que "desactivar" no significara nada para quien mira la pantalla. El registro se
 * conserva y sigue visible en la vista de Cuentas, de modo que reactivar la devuelve entera.
 */
function activeBrandIds(store: DataStore): Set<string> {
  return new Set(store.brands
    .filter((brand) => brand.active && brand.account.active)
    .map((brand) => brand.id));
}

function fromActiveBrands(interactions: Interaction[], store: DataStore): Interaction[] {
  const active = activeBrandIds(store);
  return interactions.filter((interaction) => active.has(interaction.brandId));
}

function matchesInteraction(interaction: Interaction, filters: InteractionFilters): boolean {
  if (filters.brandId && interaction.brandId !== filters.brandId) return false;
  if (filters.brandIds && !filters.brandIds.includes(interaction.brandId)) return false;
  if (filters.excludeSources?.includes(interaction.source)) return false;
  if (filters.accountId && interaction.accountId !== filters.accountId) return false;
  if (filters.channel && interaction.channel !== filters.channel) return false;
  if (filters.type && interaction.type !== filters.type) return false;
  if (filters.status && interaction.status !== filters.status) return false;
  if (filters.sentiment && interaction.sentiment !== filters.sentiment) return false;
  if (filters.assignment === "assigned" && !interaction.assignedTo) return false;
  if (filters.assignment === "unassigned" && interaction.assignedTo) return false;
  if (filters.assigneeId && interaction.assignedTo?.userId !== filters.assigneeId) return false;
  if (filters.from && Date.parse(interaction.createdAt) < Date.parse(filters.from)) return false;
  if (filters.to && Date.parse(interaction.createdAt) > Date.parse(filters.to)) return false;
  if (filters.search) {
    const needle = filters.search.toLocaleLowerCase("es-CL");
    const haystack = [
      interaction.text,
      interaction.customerName,
      interaction.customerHandle,
      interaction.category,
      interaction.responseText || "",
      interaction.assignedTo?.displayName || "",
    ].join(" ").toLocaleLowerCase("es-CL");
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

export class JsonRepository implements SacFlowRepository {
  readonly filePath: string;
  private tail: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation, operation);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  private async readUnlocked(): Promise<DataStore> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const decoded: unknown = JSON.parse(raw);
      const parsed = persistedStoreSchema.safeParse(decoded);
      if (!parsed.success) {
        throw new Error("El archivo de datos local tiene una estructura incompatible.");
      }
      const store = decoded as DataStore;
      store.interactions.forEach(normalizeInteractionState);
      normalizeWorkflowState(store);
      normalizeDemoSacPolicies(store);
      store.deliveries = Array.isArray(store.deliveries) ? store.deliveries : [];
      store.jobs = Array.isArray(store.jobs) ? store.jobs : [];
      store.automation = store.automation || createDemoAutomationState(new Date(store.createdAt));
      store.userAccess = Array.isArray(store.userAccess) ? store.userAccess : [];
      store.accessRoles = Array.isArray(store.accessRoles) ? store.accessRoles : [];
      store.whatsappLines = Array.isArray(store.whatsappLines) ? store.whatsappLines : [];
      store.wiwoTalkConnections = Array.isArray(store.wiwoTalkConnections) ? store.wiwoTalkConnections : [];
      return store;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw error;
      const initial = createDemoStore();
      await this.writeUnlocked(initial);
      return initial;
    }
  }

  private async writeUnlocked(store: DataStore): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temporary = path.join(
      path.dirname(this.filePath),
      `.${path.basename(this.filePath)}.${process.pid}.${randomUUID()}.tmp`,
    );
    try {
      await writeFile(temporary, `${JSON.stringify(store, null, 2)}\n`, {
        encoding: "utf8",
        flag: "wx",
      });
      await rename(temporary, this.filePath);
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  async initialize(): Promise<void> {
    await this.exclusive(async () => {
      await this.readUnlocked();
    });
  }

  async snapshot(): Promise<DataStore> {
    return this.exclusive(async () => {
      const snapshot = clone(await this.readUnlocked());
      for (const interaction of snapshot.interactions) {
        interaction.text = metricoolContentForDisplay(interaction.text);
      }
      return snapshot;
    });
  }

  async snapshotCatalog(): Promise<CatalogStore> {
    return this.exclusive(async () => {
      const store = await this.readUnlocked();
      // Solo se clona la configuración: las interacciones no salen de esta lectura.
      return clone({
        brands: store.brands,
        workflow: store.workflow,
        workflowVersions: store.workflowVersions,
      });
    });
  }

  async snapshotAutomation(): Promise<DataStore["automation"]> {
    return this.exclusive(async () => clone((await this.readUnlocked()).automation));
  }

  async mutate<T>(operation: (store: DataStore) => T | Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const store = await this.readUnlocked();
      const result = await operation(store);
      store.updatedAt = new Date().toISOString();
      await this.writeUnlocked(store);
      return clone(result);
    });
  }

  async mutateCatalog<T>(operation: (catalog: CatalogStore) => T | Promise<T>): Promise<T> {
    return this.mutate(async (store) => {
      const before = [...store.brands];
      const catalog: CatalogStore = {
        brands: store.brands,
        workflow: store.workflow,
        workflowVersions: store.workflowVersions,
      };
      const result = await operation(catalog);
      assertCatalogBrandsPreserved(before, catalog.brands);
      // La operación puede reasignar propiedades (p. ej. un workflow nuevo): se copian de vuelta.
      store.brands = catalog.brands;
      store.workflow = catalog.workflow;
      store.workflowVersions = catalog.workflowVersions;
      return result;
    });
  }

  async mutateAutomation<T>(operation: (state: DataStore["automation"]) => T | Promise<T>): Promise<T> {
    return this.mutate((store) => operation(store.automation));
  }

  async listBrands(
    metricoolState: (
      accountId: string,
      storedConfigured: boolean,
      stored?: MetricoolAccountReference,
    ) => PublicMetricoolAccountState,
  ): Promise<PublicBrand[]> {
    const store = await this.snapshotCatalog();
    return store.brands.map((brand) => {
      const { metricool, ...account } = brand.account;
      const state = metricoolState(
        account.id,
        Boolean(metricool?.userId && metricool?.blogId),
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
    });
  }

  async findBrandByAccountId(accountId: string): Promise<Brand | undefined> {
    const store = await this.snapshotCatalog();
    return store.brands.find((brand) => brand.account.id === accountId);
  }

  async updateAccountMetricool(
    accountId: string,
    metricool: MetricoolAccountReference,
  ): Promise<Brand | undefined> {
    return this.mutateCatalog((store) => {
      const brand = store.brands.find((item) => item.account.id === accountId);
      if (!brand) return undefined;
      brand.account.metricool = metricool;
      brand.account.active = true;
      brand.active = true;
      return brand;
    });
  }

  async clearAccountMetricool(accountId: string): Promise<Brand | undefined> {
    return this.mutateCatalog((store) => {
      const brand = store.brands.find((item) => item.account.id === accountId);
      if (!brand) return undefined;
      delete brand.account.metricool;
      store.workflow.autoReplyAccountIds = store.workflow.autoReplyAccountIds.filter((id) => id !== accountId);
      if (store.workflow.autoReplyEnabled && store.workflow.autoReplyAccountIds.length === 0) {
        store.workflow.autoReplyEnabled = false;
      }
      store.workflow.updatedAt = new Date().toISOString();
      return brand;
    });
  }

  async listInteractions(filters: InteractionFilters = {}): Promise<Interaction[]> {
    const store = await this.snapshot();
    return fromActiveBrands(store.interactions, store)
      .filter((interaction) => matchesInteraction(interaction, filters))
      .sort((left, right) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt)
        || right.id.localeCompare(left.id));
  }

  async findInteraction(id: string): Promise<Interaction | undefined> {
    const store = await this.snapshot();
    return store.interactions.find((interaction) => interaction.id === id);
  }

  async updateInteraction(
    id: string,
    update: (interaction: Interaction, catalog: CatalogStore) => void,
  ): Promise<Interaction | undefined> {
    const interaction = await this.mutate((store) => {
      const interaction = store.interactions.find((item) => item.id === id);
      if (!interaction) return undefined;
      normalizeInteractionState(interaction);
      update(interaction, store);
      interaction.updatedAt = new Date().toISOString();
      interaction.version += 1;
      return interaction;
    });
    if (interaction) interaction.text = metricoolContentForDisplay(interaction.text);
    return interaction;
  }

  async mutateInteractions<T>(
    _ids: string[],
    operation: (store: DataStore) => T | Promise<T>,
  ): Promise<T> {
    return this.mutate(operation);
  }

  async updateMessageDetail(id: string, update: (interaction: Interaction) => boolean): Promise<boolean> {
    return this.mutate((store) => {
      const interaction = store.interactions.find((item) => item.id === id);
      if (!interaction || !update(interaction)) return false;
      interaction.updatedAt = new Date().toISOString();
      return true;
    });
  }

  async insertInteractions(incoming: Interaction[]): Promise<{ created: Interaction[]; duplicates: number }> {
    return this.mutate((store) => {
      const existingByKey = new Map(
        store.interactions.map((item) => [`${item.accountId}:${item.type}:${item.externalId}`, item]),
      );
      const created: Interaction[] = [];
      let duplicates = 0;
      for (const interaction of incoming) {
        normalizeInteractionState(interaction);
        const key = `${interaction.accountId}:${interaction.type}:${interaction.externalId}`;
        const existing = existingByKey.get(key);
        if (existing) {
          const enriched = mergeMissingMetricoolRef(existing.metricoolRef, interaction.metricoolRef);
          if (enriched.changed) existing.metricoolRef = enriched.value;
          if (shouldReplaceMetricoolContent(existing.text, interaction.text)) {
            existing.text = interaction.text;
          }
          duplicates += 1;
          continue;
        }
        existingByKey.set(key, interaction);
        store.interactions.push(interaction);
        created.push(interaction);
      }
      return { created, duplicates };
    });
  }

  async prepareReplyDelivery(input: PrepareReplyDeliveryInput): Promise<{ delivery: ReplyDelivery; created: boolean }> {
    return this.mutate((store) => {
      const existing = store.deliveries.find((item) => item.idempotencyKey === input.idempotencyKey);
      if (existing) return { delivery: existing, created: false };
      const active = store.deliveries.find((item) =>
        item.interactionId === input.interactionId
        && ["pending", "sending", "uncertain"].includes(item.status));
      if (active) return { delivery: active, created: false };
      const delivery: ReplyDelivery = {
        ...input,
        status: "pending",
        version: 1,
        attemptCount: 0,
        updatedAt: input.createdAt,
      };
      store.deliveries.unshift(delivery);
      store.deliveries = store.deliveries.slice(0, 2_000);
      return { delivery, created: true };
    });
  }

  async prepareAutoReplyDelivery(
    input: PrepareReplyDeliveryInput,
    maxPending: number,
  ): Promise<{ delivery?: ReplyDelivery; created: boolean; capacityReached: boolean }> {
    return this.mutate((store) => {
      const existing = store.deliveries.find((item) => item.idempotencyKey === input.idempotencyKey);
      if (existing) return { delivery: existing, created: false, capacityReached: false };
      const active = store.deliveries.find((item) =>
        item.interactionId === input.interactionId
        && ["pending", "sending", "uncertain"].includes(item.status));
      if (active) return { delivery: active, created: false, capacityReached: false };
      const safeMaxPending = Math.min(2_000, Math.max(1, Math.trunc(maxPending)));
      const pendingAutomatic = store.deliveries.filter((item) =>
        item.status === "pending"
        && !item.approvedByHuman
        && item.idempotencyKey.startsWith("auto-reply:")).length;
      if (pendingAutomatic >= safeMaxPending) {
        return { created: false, capacityReached: true };
      }
      const delivery: ReplyDelivery = {
        ...input,
        status: "pending",
        version: 1,
        attemptCount: 0,
        updatedAt: input.createdAt,
      };
      store.deliveries.unshift(delivery);
      store.deliveries = store.deliveries.slice(0, 2_000);
      return { delivery, created: true, capacityReached: false };
    });
  }

  async claimReplyDelivery(id: string, leaseMs: number): Promise<ReplyDelivery | undefined> {
    return this.mutate((store) => {
      const delivery = store.deliveries.find((item) => item.id === id);
      if (!delivery || delivery.status !== "pending") return undefined;
      const now = new Date();
      if (delivery.nextAttemptAt && Date.parse(delivery.nextAttemptAt) > now.getTime()) return undefined;
      const accountBlocked = store.deliveries.some((item) =>
        item.id !== delivery.id
        && item.accountId === delivery.accountId
        && ["sending", "uncertain"].includes(item.status));
      if (accountBlocked) return undefined;
      delivery.status = "sending";
      delivery.attemptCount += 1;
      delivery.lastAttemptAt = now.toISOString();
      delivery.leaseExpiresAt = new Date(now.getTime() + leaseMs).toISOString();
      delivery.nextAttemptAt = undefined;
      delivery.updatedAt = now.toISOString();
      delivery.version += 1;
      return delivery;
    });
  }

  async settleReplyDelivery(
    id: string,
    input: SettleReplyDeliveryInput,
  ): Promise<{ delivery: ReplyDelivery; interaction?: Interaction } | undefined> {
    const settled = await this.mutate((store) => {
      const delivery = store.deliveries.find((item) => item.id === id);
      const allowedStatus = input.status === "demo_simulated" ? "pending" : "sending";
      if (!delivery || delivery.status !== allowedStatus) return undefined;
      delivery.status = input.status;
      delivery.updatedAt = input.at;
      delivery.leaseExpiresAt = undefined;
      delivery.nextAttemptAt = undefined;
      delivery.providerResponseRef = input.providerResponseRef;
      delivery.errorCode = input.errorCode;
      delivery.sentAt = input.status === "sent" || input.status === "demo_simulated" ? input.at : undefined;
      delivery.version += 1;
      const interaction = store.interactions.find((item) => item.id === delivery.interactionId);
      if (interaction && (input.status === "sent" || input.status === "demo_simulated")) {
        interaction.responseText = delivery.bodyText;
        interaction.status = "replied";
        interaction.respondedAt = input.at;
        interaction.updatedAt = input.at;
        interaction.version += 1;
        // Quien responde a mano queda registrado y, si el caso no tenía responsable, se le asigna
        // (pedido del usuario, noviembre 2026).
        const responder = delivery.approvedByHuman && delivery.requestedBy?.userId ? delivery.requestedBy : undefined;
        interaction.audit.push({
          id: randomUUID(),
          at: input.at,
          action: "reply_sent",
          actor: delivery.approvedByHuman ? "agent" : "workflow",
          detail: input.status === "demo_simulated"
            ? "Envío simulado; no se contactó a Metricool."
            : responder ? `Respuesta enviada por ${responder.displayName}.` : "Respuesta enviada mediante Metricool.",
          metadata: {
            deliveryId: delivery.id,
            demoMode: input.status === "demo_simulated",
            approvedByHuman: delivery.approvedByHuman,
            ...(responder ? { respondedById: responder.userId, respondedBy: responder.displayName } : {}),
          },
        });
        if (responder && !interaction.assignedTo) {
          interaction.assignedTo = { userId: responder.userId, displayName: responder.displayName };
          interaction.audit.push({
            id: randomUUID(),
            at: input.at,
            action: "assigned",
            actor: "agent",
            detail: `Caso asignado a ${responder.displayName} al responderlo.`,
            metadata: { actorId: responder.userId, assigneeUserId: responder.userId, automatic: true },
          });
        }
      } else if (interaction && (input.status === "failed" || input.status === "uncertain")
        && !["replied", "resolved"].includes(interaction.status)) {
        interaction.responseText = delivery.bodyText;
        if (["new", "pending", "drafted"].includes(interaction.status)) interaction.status = "drafted";
        interaction.updatedAt = input.at;
        interaction.version += 1;
        interaction.audit.push({
          id: randomUUID(),
          at: input.at,
          action: "draft_created",
          actor: delivery.approvedByHuman ? "agent" : "workflow",
          detail: "Texto conservado como borrador tras un envío no confirmado.",
          metadata: {
            deliveryId: delivery.id,
            deliveryStatus: input.status,
            ...(input.errorCode ? { errorCode: input.errorCode } : {}),
          },
        });
      }
      return { delivery, interaction };
    });
    if (settled?.interaction) {
      settled.interaction.text = metricoolContentForDisplay(settled.interaction.text);
    }
    return settled;
  }

  async deferReplyDelivery(id: string, input: DeferReplyDeliveryInput): Promise<ReplyDelivery | undefined> {
    return this.mutate((store) => {
      const delivery = store.deliveries.find((item) => item.id === id);
      if (!delivery || delivery.status !== "sending") return undefined;
      delivery.status = "pending";
      delivery.errorCode = input.errorCode;
      delivery.nextAttemptAt = input.nextAttemptAt;
      delivery.leaseExpiresAt = undefined;
      delivery.updatedAt = input.at;
      delivery.version += 1;
      return delivery;
    });
  }

  async reconcileReplyDelivery(
    id: string,
    input: ReconcileReplyDeliveryInput,
  ): Promise<{ delivery: ReplyDelivery; interaction?: Interaction } | undefined> {
    const reconciled = await this.mutate((store) => {
      const delivery = store.deliveries.find((item) => item.id === id);
      if (!delivery || delivery.status !== "uncertain" || delivery.version !== input.expectedVersion) return undefined;
      delivery.status = input.outcome;
      delivery.updatedAt = input.at;
      delivery.reconciledAt = input.at;
      delivery.reconciledBy = input.actor;
      delivery.reconciliationNote = input.note;
      delivery.nextAttemptAt = undefined;
      delivery.errorCode = input.outcome === "sent" ? undefined : delivery.errorCode;
      delivery.sentAt = input.outcome === "sent" ? input.at : delivery.sentAt;
      delivery.version += 1;
      const interaction = store.interactions.find((item) => item.id === delivery.interactionId);
      if (interaction) {
        if (input.outcome === "sent") {
          interaction.responseText = delivery.bodyText;
          interaction.status = "replied";
          interaction.respondedAt = input.at;
        }
        interaction.updatedAt = input.at;
        interaction.version += 1;
        interaction.audit.push({
          id: randomUUID(),
          at: input.at,
          action: "delivery_reconciled",
          actor: "agent",
          detail: `Entrega conciliada manualmente como ${input.outcome}.`,
          metadata: { deliveryId: delivery.id, outcome: input.outcome, reconciledBy: input.actor.userId },
        });
      }
      return { delivery, interaction };
    });
    if (reconciled?.interaction) {
      reconciled.interaction.text = metricoolContentForDisplay(reconciled.interaction.text);
    }
    return reconciled;
  }

  async recoverStaleReplyDeliveries(at = new Date().toISOString()): Promise<number> {
    return this.mutate((store) => {
      const cutoff = Date.parse(at);
      let recovered = 0;
      for (const delivery of store.deliveries) {
        if (delivery.status !== "sending" || !delivery.leaseExpiresAt) continue;
        if (Date.parse(delivery.leaseExpiresAt) > cutoff) continue;
        delivery.status = "uncertain";
        delivery.errorCode = "DELIVERY_LEASE_EXPIRED";
        delivery.leaseExpiresAt = undefined;
        delivery.nextAttemptAt = undefined;
        delivery.updatedAt = at;
        delivery.version += 1;
        recovered += 1;
      }
      return recovered;
    });
  }

  async findReplyDelivery(id: string): Promise<ReplyDelivery | undefined> {
    return (await this.snapshot()).deliveries.find((item) => item.id === id);
  }

  async listReplyDeliveries(filters: ReplyDeliveryFilters = {}): Promise<ReplyDelivery[]> {
    const limit = Math.min(2_000, Math.max(1, Math.trunc(filters.limit ?? 500)));
    return (await this.snapshot()).deliveries
      .filter((item) => !filters.interactionId || item.interactionId === filters.interactionId)
      .filter((item) => !filters.accountId || item.accountId === filters.accountId)
      .filter((item) => !filters.status || item.status === filters.status)
      .filter((item) => !filters.automaticOnly || (
        item.idempotencyKey.startsWith("auto-reply:") && !item.approvedByHuman
      ))
      .filter((item) => !filters.brandIds || filters.brandIds.includes(item.brandId))
      .sort((left, right) => filters.oldestFirst
        ? Date.parse(left.createdAt) - Date.parse(right.createdAt)
        : Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .slice(0, limit);
  }

  async getWorkflow(): Promise<Workflow> {
    return (await this.snapshotCatalog()).workflow;
  }

  async getSchedulerState(): Promise<{ workflowId: string; enabled: boolean; pollIntervalMinutes: number; accountIds: string[] }> {
    const store = await this.snapshotCatalog();
    return {
      workflowId: store.workflow.id,
      enabled: store.workflow.enabled,
      pollIntervalMinutes: Math.max(5, store.workflow.pollIntervalMinutes),
      accountIds: store.brands
        .filter((brand) => brand.active && brand.account.active)
        .map((brand) => brand.account.id),
    };
  }

  async updateWorkflow(patch: Partial<Workflow>): Promise<Workflow> {
    return this.mutateCatalog((store) => {
      store.workflow = {
        ...store.workflow,
        ...patch,
        id: store.workflow.id,
        updatedAt: new Date().toISOString(),
      };
      return store.workflow;
    });
  }

  async recordRun(run: WorkflowRun): Promise<WorkflowRun> {
    return this.mutate((store) => {
      store.runs.unshift(run);
      store.runs = store.runs.slice(0, 100);
      store.workflow.lastRunAt = run.finishedAt;
      store.workflow.lastRunStatus = run.status;
      store.workflow.updatedAt = run.finishedAt;
      return run;
    });
  }

  async listRuns(): Promise<WorkflowRun[]> {
    return this.exclusive(async () => clone((await this.readUnlocked()).runs.slice(0, 100)));
  }

  async countRecords(): Promise<StoreRecordCounts> {
    return this.exclusive(async () => {
      const store = await this.readUnlocked();
      return {
        brands: store.brands.length,
        interactions: store.interactions.length,
        deliveries: store.deliveries.length,
      };
    });
  }

  async enqueueJob(job: WorkflowJob): Promise<boolean> {
    return this.mutate((store) => {
      if (store.jobs.some((item) => item.scheduleKey === job.scheduleKey)) return false;
      store.jobs.unshift(job);
      store.jobs = store.jobs.slice(0, 250);
      return true;
    });
  }

  async claimNextJob(workerId: string, staleLeaseMs: number): Promise<WorkflowJob | undefined> {
    return this.mutate((store) => {
      const now = Date.now();
      for (const job of store.jobs) {
        if (job.status === "running" && job.lockedAt && Date.parse(job.lockedAt) < now - staleLeaseMs) {
          job.status = job.attempts >= job.maxAttempts ? "dead" : "retry";
          job.nextAttemptAt = new Date(now).toISOString();
          job.updatedAt = new Date(now).toISOString();
          job.lastError = "Lease del worker expirada; trabajo recuperado automáticamente.";
          delete job.lockedAt;
          delete job.lockedBy;
        }
      }
      const job = store.jobs.find((candidate) =>
        ["queued", "retry"].includes(candidate.status) && Date.parse(candidate.nextAttemptAt) <= now,
      );
      if (!job) return undefined;
      job.status = "running";
      job.attempts += 1;
      job.lockedAt = new Date(now).toISOString();
      job.lockedBy = workerId;
      job.updatedAt = new Date(now).toISOString();
      return job;
    });
  }

  async completeJob(jobId: string, workerId: string, runId?: string): Promise<boolean> {
    return this.mutate((store) => {
      const job = store.jobs.find((item) => item.id === jobId && item.lockedBy === workerId && item.status === "running");
      if (!job) return false;
      job.status = "succeeded";
      job.runId = runId;
      job.updatedAt = new Date().toISOString();
      delete job.lastError;
      delete job.lockedAt;
      delete job.lockedBy;
      return true;
    });
  }

  async failJob(jobId: string, workerId: string, error: string, backoffMs: number): Promise<boolean> {
    return this.mutate((store) => {
      const job = store.jobs.find((item) => item.id === jobId && item.lockedBy === workerId && item.status === "running");
      if (!job) return false;
      job.status = job.attempts >= job.maxAttempts ? "dead" : "retry";
      job.nextAttemptAt = new Date(Date.now() + backoffMs).toISOString();
      job.updatedAt = new Date().toISOString();
      job.lastError = error.slice(0, 1_000);
      delete job.lockedAt;
      delete job.lockedBy;
      return true;
    });
  }

  async listJobs(status?: WorkflowJob["status"]): Promise<WorkflowJob[]> {
    return (await this.snapshot()).jobs
      .filter((job) => !status || job.status === status)
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .slice(0, 250);
  }

  async retryJob(jobId: string): Promise<WorkflowJob | undefined> {
    return this.mutate((store) => {
      const job = store.jobs.find((item) => item.id === jobId);
      if (!job || !["dead", "retry"].includes(job.status)) return undefined;
      job.status = "queued";
      job.attempts = 0;
      job.nextAttemptAt = new Date().toISOString();
      job.updatedAt = new Date().toISOString();
      delete job.lastError;
      delete job.lockedAt;
      delete job.lockedBy;
      return job;
    });
  }

  async claimIdempotency(record: StoredIdempotencyRecord): Promise<StoredIdempotencyRecord | undefined> {
    return this.mutate((store) => {
      const existing = store.idempotency.find((item) => item.scope === record.scope && item.key === record.key);
      const age = existing ? Date.now() - Date.parse(existing.createdAt) : 0;
      const reusable = existing && (age >= 7 * 24 * 60 * 60_000 || existing.statusCode === 102 && age >= 5 * 60_000);
      if (existing && !reusable) return existing;
      store.idempotency = store.idempotency.filter((item) => !(item.scope === record.scope && item.key === record.key));
      store.idempotency.unshift(record);
      store.idempotency = store.idempotency.slice(0, 250);
      return undefined;
    });
  }

  async saveIdempotency(record: StoredIdempotencyRecord): Promise<void> {
    await this.mutate((store) => {
      store.idempotency = store.idempotency.filter(
        (item) => !(item.scope === record.scope && item.key === record.key),
      );
      store.idempotency.unshift(record);
      store.idempotency = store.idempotency.slice(0, 250);
    });
  }

  async listUserAccess(): Promise<UserAccessRecord[]> {
    return this.exclusive(async () => clone((await this.readUnlocked()).userAccess ?? [])
      .sort((left, right) => left.email.localeCompare(right.email)));
  }

  async setUserAccessRole(input: SetUserAccessRoleInput): Promise<UserAccessRecord | undefined> {
    return this.mutate((store) => {
      const records = store.userAccess ?? [];
      const index = records.findIndex((record) => record.email === input.email);
      const current = index >= 0 ? records[index] : undefined;
      const next: UserAccessRecord = {
        ...overridesOf(current),
        email: input.email,
        name: input.name ?? current?.name ?? null,
        ...(current?.lastSignInAt ? { lastSignInAt: current.lastSignInAt } : {}),
        ...(input.role ? { role: input.role, assignedBy: input.assignedBy, assignedAt: input.at } : {}),
      };
      const keep = keepUserAccess(next);
      if (index >= 0) {
        if (keep) records[index] = next;
        else records.splice(index, 1);
      } else if (keep) {
        records.push(next);
      }
      store.userAccess = records;
      return keep ? next : undefined;
    });
  }

  async setUserPermissionOverrides(input: SetUserPermissionOverridesInput): Promise<UserAccessRecord | undefined> {
    return this.mutate((store) => {
      const records = store.userAccess ?? [];
      const index = records.findIndex((record) => record.email === input.email);
      const current = index >= 0 ? records[index] : undefined;
      const hasOverrides = input.add.length > 0 || input.remove.length > 0;
      const next: UserAccessRecord = {
        email: input.email,
        name: input.name ?? current?.name ?? null,
        ...(current?.role ? { role: current.role, assignedBy: current.assignedBy, assignedAt: current.assignedAt } : {}),
        ...(current?.lastSignInAt ? { lastSignInAt: current.lastSignInAt } : {}),
        ...hiddenBrandsOf(current),
        ...(hasOverrides
          ? { permissionsAdd: input.add, permissionsRemove: input.remove, permissionsUpdatedBy: input.updatedBy, permissionsUpdatedAt: input.at }
          : {}),
      };
      const keep = keepUserAccess(next);
      if (index >= 0) {
        if (keep) records[index] = next;
        else records.splice(index, 1);
      } else if (keep) {
        records.push(next);
      }
      store.userAccess = records;
      return keep ? next : undefined;
    });
  }

  async setUserHiddenBrands(input: SetUserHiddenBrandsInput): Promise<UserAccessRecord | undefined> {
    return this.mutate((store) => {
      const records = store.userAccess ?? [];
      const index = records.findIndex((record) => record.email === input.email);
      const current = index >= 0 ? records[index] : undefined;
      const brandIds = [...new Set(input.brandIds)];
      const { hiddenBrandIds: _ids, hiddenBrandsUpdatedBy: _by, hiddenBrandsUpdatedAt: _at, ...rest } = current ?? { email: input.email, name: null };
      const next: UserAccessRecord = {
        ...rest,
        email: input.email,
        name: input.name ?? current?.name ?? null,
        ...(brandIds.length ? { hiddenBrandIds: brandIds, hiddenBrandsUpdatedBy: input.updatedBy, hiddenBrandsUpdatedAt: input.at } : {}),
      };
      const keep = keepUserAccess(next);
      if (index >= 0) {
        if (keep) records[index] = next;
        else records.splice(index, 1);
      } else if (keep) {
        records.push(next);
      }
      store.userAccess = records;
      return keep ? next : undefined;
    });
  }

  async setUserNotificationsSeen(input: { email: string; name?: string | null; seenAt: string }): Promise<string | undefined> {
    return this.mutate((store) => {
      const records = store.userAccess ?? [];
      let record = records.find((item) => item.email === input.email);
      if (!record) {
        // Quien inicia sesión ya tiene registro; esto cubre el caso raro de no tenerlo.
        record = { email: input.email, name: input.name ?? null, lastSignInAt: input.seenAt };
        records.push(record);
      }
      if (!record.notificationsSeenAt || Date.parse(input.seenAt) > Date.parse(record.notificationsSeenAt)) {
        record.notificationsSeenAt = input.seenAt;
      }
      store.userAccess = records;
      return record.notificationsSeenAt;
    });
  }

  async setUserWhatsApp(input: SetUserWhatsAppInput): Promise<UserAccessRecord | undefined> {
    return this.mutate((store) => {
      const records = store.userAccess ?? [];
      const index = records.findIndex((record) => record.email === input.email);
      const current = index >= 0 ? records[index] : undefined;
      const { whatsappEnabled: _enabled, whatsappUpdatedBy: _by, whatsappUpdatedAt: _at, ...rest } = current ?? { email: input.email, name: null };
      // Ausente = activado: solo se guarda cuando alguien lo apaga.
      const next: UserAccessRecord = {
        ...rest,
        email: input.email,
        name: input.name ?? current?.name ?? null,
        ...(input.enabled ? {} : { whatsappEnabled: false, whatsappUpdatedBy: input.updatedBy, whatsappUpdatedAt: input.at }),
      };
      const keep = keepUserAccess(next);
      if (index >= 0) {
        if (keep) records[index] = next;
        else records.splice(index, 1);
      } else if (keep) {
        records.push(next);
      }
      store.userAccess = records;
      return keep ? next : undefined;
    });
  }

  async recordUserSignIn(input: { email: string; name: string | null; at: string }): Promise<void> {
    await this.mutate((store) => {
      const records = store.userAccess ?? [];
      const current = records.find((record) => record.email === input.email);
      if (current) {
        current.lastSignInAt = input.at;
        if (input.name) current.name = input.name;
      } else {
        records.push({ email: input.email, name: input.name, lastSignInAt: input.at });
      }
      store.userAccess = records;
    });
  }

  /**
   * Miniaturas en archivos junto al JSON (carpeta post-thumbnails/), no dentro del store: son
   * binarios y no deben inflar ni volver lento el archivo de datos.
   */
  private thumbnailPath(key: string, extension: "bin" | "json"): string {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) throw new Error("Clave de miniatura inválida.");
    return path.join(path.dirname(this.filePath), "post-thumbnails", `${key}.${extension}`);
  }

  async getPostThumbnail(key: string): Promise<StoredPostThumbnail | undefined> {
    try {
      const meta = JSON.parse(await readFile(this.thumbnailPath(key, "json"), "utf8")) as Omit<StoredPostThumbnail, "data">;
      const data = await readFile(this.thumbnailPath(key, "bin"));
      return { ...meta, key, data };
    } catch {
      return undefined;
    }
  }

  async savePostThumbnail(thumbnail: StoredPostThumbnail): Promise<void> {
    const dataPath = this.thumbnailPath(thumbnail.key, "bin");
    await mkdir(path.dirname(dataPath), { recursive: true });
    const { data, ...meta } = thumbnail;
    for (const [target, content] of [[dataPath, data], [this.thumbnailPath(thumbnail.key, "json"), JSON.stringify(meta)]] as const) {
      const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, content);
      await rename(temporary, target);
    }
  }

  /** Archivos de WhatsApp en archivos junto al JSON (carpeta whatsapp-media/), como las miniaturas. */
  private whatsappMediaPath(key: string, extension: "bin" | "json"): string {
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("Clave de archivo inválida.");
    return path.join(path.dirname(this.filePath), "whatsapp-media", `${key}.${extension}`);
  }

  async getWhatsAppMedia(key: string): Promise<StoredWhatsAppMedia | undefined> {
    try {
      const meta = JSON.parse(await readFile(this.whatsappMediaPath(key, "json"), "utf8")) as Omit<StoredWhatsAppMedia, "data">;
      const data = await readFile(this.whatsappMediaPath(key, "bin"));
      return { ...meta, key, data };
    } catch {
      return undefined;
    }
  }

  async saveWhatsAppMedia(media: StoredWhatsAppMedia): Promise<void> {
    const dataPath = this.whatsappMediaPath(media.key, "bin");
    await mkdir(path.dirname(dataPath), { recursive: true });
    const { data, ...meta } = media;
    for (const [target, content] of [[dataPath, data], [this.whatsappMediaPath(media.key, "json"), JSON.stringify(meta)]] as const) {
      const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, content);
      await rename(temporary, target);
    }
  }

  async getWhatsAppDeliveryOptions(deliveryId: string): Promise<WhatsAppDeliveryOptions | undefined> {
    return this.exclusive(async () => {
      const found = ((await this.readUnlocked()).whatsappDeliveryOptions ?? []).find((item) => item.deliveryId === deliveryId);
      return found ? clone(found.options) : undefined;
    });
  }

  async saveWhatsAppDeliveryOptions(deliveryId: string, options: WhatsAppDeliveryOptions): Promise<void> {
    await this.mutate((store) => {
      const list = (store.whatsappDeliveryOptions ?? []).filter((item) => item.deliveryId !== deliveryId);
      list.unshift({ deliveryId, options });
      // Igual que las entregas, se conservan las 2000 más recientes.
      store.whatsappDeliveryOptions = list.slice(0, 2_000);
    });
  }

  async listAccessRoles(): Promise<AccessRoleRecord[]> {
    return this.exclusive(async () => clone((await this.readUnlocked()).accessRoles ?? []));
  }

  async saveAccessRole(record: AccessRoleRecord): Promise<AccessRoleRecord> {
    return this.mutate((store) => {
      const roles = store.accessRoles ?? [];
      const index = roles.findIndex((role) => role.id === record.id);
      if (index >= 0) roles[index] = record;
      else roles.push(record);
      store.accessRoles = roles;
      return record;
    });
  }

  async deleteAccessRole(id: string): Promise<boolean> {
    return this.mutate((store) => {
      const roles = store.accessRoles ?? [];
      const next = roles.filter((role) => role.id !== id);
      store.accessRoles = next;
      return next.length !== roles.length;
    });
  }

  async listWhatsAppLines(): Promise<WhatsAppLine[]> {
    return this.exclusive(async () => clone((await this.readUnlocked()).whatsappLines ?? [])
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt)));
  }

  async saveWhatsAppLine(line: WhatsAppLine): Promise<WhatsAppLine> {
    return this.mutate((store) => {
      const lines = store.whatsappLines ?? [];
      const index = lines.findIndex((item) => item.id === line.id);
      if (index >= 0) lines[index] = line;
      else lines.push(line);
      store.whatsappLines = lines;
      return line;
    });
  }

  async deleteWhatsAppLine(id: string): Promise<boolean> {
    return this.mutate((store) => {
      const lines = store.whatsappLines ?? [];
      const next = lines.filter((line) => line.id !== id);
      store.whatsappLines = next;
      return next.length !== lines.length;
    });
  }

  async listWiwoTalkConnections(): Promise<WiwoTalkConnection[]> {
    return this.exclusive(async () => clone((await this.readUnlocked()).wiwoTalkConnections ?? [])
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt)));
  }

  async saveWiwoTalkConnection(connection: WiwoTalkConnection): Promise<WiwoTalkConnection> {
    return this.mutate((store) => {
      const connections = store.wiwoTalkConnections ?? [];
      if (connections.some((item) => item.id !== connection.id && item.locationId === connection.locationId)) {
        throw new Error("WIWO_TALK_LOCATION_TAKEN");
      }
      const index = connections.findIndex((item) => item.id === connection.id);
      if (index >= 0) connections[index] = connection;
      else connections.push(connection);
      store.wiwoTalkConnections = connections;
      return clone(connection);
    });
  }

  async listBrandAiAgents(): Promise<BrandAiAgent[]> {
    return this.exclusive(async () => clone((await this.readUnlocked()).aiAgents ?? []));
  }

  async saveBrandAiAgent(agent: BrandAiAgent): Promise<void> {
    await this.mutate((store) => {
      store.aiAgents = [...(store.aiAgents ?? []).filter((item) => item.brandId !== agent.brandId), clone(agent)];
    });
  }

  async listCommentDmConnections(): Promise<CommentDmConnection[]> {
    return this.exclusive(async () => clone((await this.readUnlocked()).commentDmConnections ?? []));
  }

  async saveCommentDmConnection(connection: CommentDmConnection): Promise<CommentDmConnection> {
    return this.mutate((store) => {
      const connections = store.commentDmConnections ?? [];
      if (connections.some((item) => item.brandId !== connection.brandId && item.locationId === connection.locationId)) {
        throw new Error("COMMENT_DM_LOCATION_TAKEN");
      }
      store.commentDmConnections = [...connections.filter((item) => item.brandId !== connection.brandId), clone(connection)];
      return clone(connection);
    });
  }

  async deleteCommentDmConnection(brandId: string): Promise<boolean> {
    return this.mutate((store) => {
      const connections = store.commentDmConnections ?? [];
      const next = connections.filter((item) => item.brandId !== brandId);
      store.commentDmConnections = next;
      return next.length !== connections.length;
    });
  }

  async getWiwoTalkAgency(): Promise<WiwoTalkAgency | null> {
    return this.exclusive(async () => clone((await this.readUnlocked()).wiwoTalkAgency ?? null));
  }

  async saveWiwoTalkAgency(agency: WiwoTalkAgency | null): Promise<void> {
    await this.mutate((store) => {
      store.wiwoTalkAgency = agency ? clone(agency) : null;
    });
  }

  async deleteWiwoTalkConnection(id: string): Promise<boolean> {
    return this.mutate((store) => {
      const connections = store.wiwoTalkConnections ?? [];
      const next = connections.filter((connection) => connection.id !== id);
      store.wiwoTalkConnections = next;
      return next.length !== connections.length;
    });
  }

  async stats(filters: InteractionFilters = {}): Promise<InteractionStats> {
    const store = await this.snapshot();
    const items = fromActiveBrands(store.interactions, store)
      .filter((interaction) => matchesInteraction(interaction, filters))
      // El historial importado de WhatsApp es contexto, no trabajo: no infla el Resumen SAC.
      .filter((interaction) => !isImportedHistory(interaction));
    const inboundItems = items.filter((item) => item.direction === "inbound");
    const pendingStatuses = new Set(["new", "pending", "drafted"]);
    const replied = inboundItems.filter((item) => item.status === "replied").length;
    const responseTimes = summarizeResponseTimes(inboundItems);

    const byBrand = store.brands
      // Una marca desactivada no debe ocupar una fila con ceros en el rendimiento.
      .filter((brand) => brand.active && brand.account.active)
      .filter((brand) => !filters.brandId || brand.id === filters.brandId)
      .filter((brand) => !filters.brandIds || filters.brandIds.includes(brand.id))
      .map((brand) => {
        const brandItems = items.filter((item) => item.brandId === brand.id);
        return {
          brandId: brand.id,
          brandName: brand.name,
          total: brandItems.length,
          dms: brandItems.filter((item) => item.type === "dm").length,
          comments: brandItems.filter((item) => item.type === "comment").length,
          reviews: brandItems.filter((item) => item.type === "review").length,
          pending: brandItems.filter((item) => pendingStatuses.has(item.status)).length,
          replied: brandItems.filter((item) => item.direction === "inbound" && item.status === "replied").length,
          // Cada marca reporta su propio tiempo: antes la vista repetía el valor global en todas las filas.
          ...(({ medianMinutes, averageMinutes, sampleSize }) => ({
            medianResponseMinutes: medianMinutes,
            averageResponseMinutes: averageMinutes,
            responseSampleSize: sampleSize,
          }))(summarizeResponseTimes(brandItems)),
        };
      })
      .sort((left, right) => right.total - left.total || left.brandName.localeCompare(right.brandName));

    return {
      generatedAt: new Date().toISOString(),
      total: items.length,
      dms: items.filter((item) => item.type === "dm").length,
      comments: items.filter((item) => item.type === "comment").length,
      reviews: items.filter((item) => item.type === "review").length,
      pending: items.filter((item) => pendingStatuses.has(item.status)).length,
      replied,
      escalated: items.filter((item) => item.status === "escalated").length,
      automatedResponses: items.filter((item) =>
        item.audit.some((entry) => entry.action === "reply_sent" && entry.actor === "workflow"),
      ).length,
      automationEvaluated: items.filter((item) => Boolean(item.automation)).length,
      automationScope: items.filter((item) =>
        Boolean(item.automation)
        || (item.direction === "inbound" && ["new", "pending", "drafted", "escalated"].includes(item.status)),
      ).length,
      autoReplyCandidates: items.filter((item) => item.automation?.recommendedRoute === "auto_reply").length,
      humanReviewRequired: items.filter((item) => item.automation?.effectiveRoute === "human_review").length,
      knowledgeBlocked: items.filter((item) =>
        item.automation?.knowledge.status === "missing"
        || item.automation?.knowledge.status === "live_source_required",
      ).length,
      responseRate: inboundItems.length ? Math.round((replied / inboundItems.length) * 1000) / 10 : 0,
      averageResponseMinutes: responseTimes.averageMinutes,
      medianResponseMinutes: responseTimes.medianMinutes,
      responseSampleSize: responseTimes.sampleSize,
      byChannel: Object.fromEntries(
        CHANNELS.map((channel) => [channel, items.filter((item) => item.channel === channel).length]),
      ) as InteractionStats["byChannel"],
      byStatus: {
        new: items.filter((item) => item.status === "new").length,
        pending: items.filter((item) => item.status === "pending").length,
        drafted: items.filter((item) => item.status === "drafted").length,
        replied: items.filter((item) => item.status === "replied").length,
        escalated: items.filter((item) => item.status === "escalated").length,
        resolved: items.filter((item) => item.status === "resolved").length,
      },
      byBrand,
    };
  }
}

/** Ajustes personales de permisos de un registro, para conservarlos al cambiar su rol. */
/** Clientes ocultos guardados de una persona, para conservarlos al cambiar otra cosa. */
function hiddenBrandsOf(record: UserAccessRecord | undefined): Partial<UserAccessRecord> {
  // WhatsApp apagado y lo leído en la campana también se conservan al cambiar el rol o los permisos.
  const whatsapp: Partial<UserAccessRecord> = {
    ...(record?.whatsappEnabled === false
      ? {
        whatsappEnabled: false,
        ...(record.whatsappUpdatedBy ? { whatsappUpdatedBy: record.whatsappUpdatedBy } : {}),
        ...(record.whatsappUpdatedAt ? { whatsappUpdatedAt: record.whatsappUpdatedAt } : {}),
      }
      : {}),
    ...(record?.notificationsSeenAt ? { notificationsSeenAt: record.notificationsSeenAt } : {}),
  };
  if (!record?.hiddenBrandIds?.length) return whatsapp;
  return {
    ...whatsapp,
    hiddenBrandIds: record.hiddenBrandIds,
    ...(record.hiddenBrandsUpdatedBy ? { hiddenBrandsUpdatedBy: record.hiddenBrandsUpdatedBy } : {}),
    ...(record.hiddenBrandsUpdatedAt ? { hiddenBrandsUpdatedAt: record.hiddenBrandsUpdatedAt } : {}),
  };
}

function overridesOf(record: UserAccessRecord | undefined): Partial<UserAccessRecord> {
  if (!record?.permissionsAdd?.length && !record?.permissionsRemove?.length) return hiddenBrandsOf(record);
  return {
    ...hiddenBrandsOf(record),
    permissionsAdd: record.permissionsAdd ?? [],
    permissionsRemove: record.permissionsRemove ?? [],
    ...(record.permissionsUpdatedBy ? { permissionsUpdatedBy: record.permissionsUpdatedBy } : {}),
    ...(record.permissionsUpdatedAt ? { permissionsUpdatedAt: record.permissionsUpdatedAt } : {}),
  };
}

/** Un registro se conserva mientras tenga rol asignado, ingreso, ajustes personales o clientes ocultos. */
function keepUserAccess(record: UserAccessRecord): boolean {
  return Boolean(record.role || record.lastSignInAt || record.permissionsAdd?.length || record.permissionsRemove?.length || record.hiddenBrandIds?.length || record.whatsappEnabled === false);
}
