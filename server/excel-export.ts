import ExcelJS from "exceljs";
import type { SacFlowRepository } from "./repository-contract.js";
import type { InteractionFilters } from "./types.js";
import { isImportedHistory, isLocallyDeleted } from "./types.js";
import { tagsOf } from "./case-tags.js";

const HEADER_FILL = "FF1E293B";
const ACCENT_FILL = "FF2563EB";

function styleHeader(row: ExcelJS.Row, fill = HEADER_FILL): void {
  row.height = 22;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
    cell.alignment = { vertical: "middle" };
  });
}

function safeExcelText(value: string | undefined): string {
  const text = value ?? "";
  return /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
}

export async function buildInteractionsWorkbook(
  repository: SacFlowRepository,
  filters: InteractionFilters = {},
): Promise<Buffer> {
  const [store, stats, interactions] = await Promise.all([
    repository.snapshotCatalog(),
    repository.stats(filters),
    repository.listInteractions(filters),
  ]);
  const brands = new Map(store.brands.map((brand) => [brand.id, brand]));
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SAC Flow";
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.subject = "Interacciones de SAC provenientes de Metricool";

  const interactionsSheet = workbook.addWorksheet("Interacciones", {
    views: [{ state: "frozen", ySplit: 1 }],
    properties: { defaultRowHeight: 18 },
  });
  interactionsSheet.columns = [
    { header: "ID", key: "id", width: 23 },
    { header: "Fecha", key: "createdAt", width: 21 },
    { header: "Marca", key: "brand", width: 22 },
    { header: "Cuenta", key: "account", width: 22 },
    { header: "Canal", key: "channel", width: 13 },
    { header: "Tipo", key: "type", width: 12 },
    { header: "Dirección", key: "direction", width: 12 },
    { header: "Cliente", key: "customer", width: 22 },
    { header: "Usuario", key: "handle", width: 20 },
    { header: "Mensaje", key: "text", width: 55 },
    { header: "Categoría", key: "category", width: 18 },
    { header: "Sentimiento", key: "sentiment", width: 15 },
    { header: "Claridad del tema (%)", key: "confidence", width: 18 },
    { header: "Estado", key: "status", width: 14 },
    { header: "Responsable", key: "assignee", width: 22 },
    { header: "Notas internas", key: "internalNoteCount", width: 15 },
    { header: "Respuesta", key: "response", width: 55 },
    { header: "Respondido", key: "respondedAt", width: 21 },
    { header: "Fuente", key: "source", width: 12 },
    { header: "Riesgo SAC", key: "automationRisk", width: 14 },
    { header: "Ruta SAC", key: "automationRoute", width: 18 },
    { header: "Conocimiento", key: "knowledgeStatus", width: 20 },
    { header: "Bloqueos / motivos", key: "automationReasons", width: 34 },
    { header: "Etiquetas", key: "tags", width: 28 },
  ];
  styleHeader(interactionsSheet.getRow(1));

  for (const interaction of [...interactions].sort(
    (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt),
  )) {
    const brand = brands.get(interaction.brandId);
    interactionsSheet.addRow({
      id: interaction.id,
      createdAt: new Date(interaction.createdAt),
      brand: safeExcelText(brand?.name || interaction.brandId),
      account: safeExcelText(brand?.account.handle || interaction.accountId),
      channel: interaction.channel,
      type: interaction.type,
      direction: interaction.direction,
      customer: safeExcelText(interaction.customerName),
      handle: safeExcelText(interaction.customerHandle),
      text: safeExcelText(interaction.text),
      category: interaction.category,
      sentiment: interaction.sentiment,
      confidence: interaction.confidence,
      automationRisk: interaction.automation?.risk ?? "sin evaluar",
      automationRoute: interaction.automation?.effectiveRoute ?? "sin evaluar",
      knowledgeStatus: interaction.automation?.knowledge.status ?? "sin evaluar",
      automationReasons: safeExcelText(interaction.automation?.reasonCodes.join(", ")),
      status: interaction.status,
      assignee: safeExcelText(interaction.assignedTo?.displayName),
      internalNoteCount: interaction.internalNotes?.length ?? 0,
      response: safeExcelText(interaction.responseText),
      respondedAt: interaction.respondedAt ? new Date(interaction.respondedAt) : "",
      source: interaction.source,
      tags: safeExcelText(tagsOf(interaction).join(", ")),
    });
  }
  interactionsSheet.getColumn("createdAt").numFmt = "yyyy-mm-dd hh:mm";
  interactionsSheet.getColumn("respondedAt").numFmt = "yyyy-mm-dd hh:mm";
  interactionsSheet.getColumn("confidence").numFmt = "0%";
  interactionsSheet.autoFilter = { from: "A1", to: "X1" };
  interactionsSheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) row.alignment = { vertical: "top", wrapText: true };
  });

  const summarySheet = workbook.addWorksheet("Resumen", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  summarySheet.columns = [
    { header: "Métrica", key: "metric", width: 32 },
    { header: "Valor", key: "value", width: 18 },
    { header: "DMs", key: "dms", width: 12 },
    { header: "Comentarios", key: "comments", width: 15 },
    { header: "Reseñas", key: "reviews", width: 12 },
    { header: "Pendientes", key: "pending", width: 14 },
    { header: "Respondidos", key: "replied", width: 14 },
  ];
  styleHeader(summarySheet.getRow(1), ACCENT_FILL);
  summarySheet.addRow({ metric: "Total de interacciones", value: stats.total });
  summarySheet.addRow({ metric: "Mensajes directos", value: stats.dms });
  summarySheet.addRow({ metric: "Comentarios", value: stats.comments });
  summarySheet.addRow({ metric: "Reseñas", value: stats.reviews });
  summarySheet.addRow({ metric: "Pendientes", value: stats.pending });
  summarySheet.addRow({ metric: "Respondidos", value: stats.replied });
  summarySheet.addRow({ metric: "Escalados", value: stats.escalated });
  summarySheet.addRow({ metric: "Respuestas automatizadas", value: stats.automatedResponses });
  summarySheet.addRow({ metric: "Evaluadas por protocolo SAC", value: stats.automationEvaluated });
  summarySheet.addRow({ metric: "Candidatas a auto-respuesta", value: stats.autoReplyCandidates });
  summarySheet.addRow({ metric: "Revisión humana obligatoria", value: stats.humanReviewRequired });
  summarySheet.addRow({ metric: "Bloqueadas por conocimiento", value: stats.knowledgeBlocked });
  const rateRow = summarySheet.addRow({ metric: "Tasa de respuesta", value: stats.responseRate / 100 });
  rateRow.getCell("value").numFmt = "0.0%";
  summarySheet.addRow({
    metric: "Tiempo medio de respuesta (min)",
    value: stats.averageResponseMinutes ?? "Sin datos",
  });
  summarySheet.addRow({});
  const brandHeader = summarySheet.addRow({
    metric: "Marca",
    value: "Total",
    dms: "DMs",
    comments: "Comentarios",
    reviews: "Reseñas",
    pending: "Pendientes",
    replied: "Respondidos",
  });
  styleHeader(brandHeader);
  for (const brand of stats.byBrand) {
    summarySheet.addRow({
      metric: safeExcelText(brand.brandName),
      value: brand.total,
      dms: brand.dms,
      comments: brand.comments,
      reviews: brand.reviews,
      pending: brand.pending,
      replied: brand.replied,
    });
  }

  // Etiquetas libres del equipo (server/case-tags.ts): cuántos mensajes del cliente llevan cada
  // una, por marca. Igual que Reportes, sin historial importado de WhatsApp ni eliminados.
  const tagCounts = new Map<string, { brand: string; tag: string; messages: number }>();
  for (const interaction of interactions) {
    if (isImportedHistory(interaction) || isLocallyDeleted(interaction)) continue;
    const brandName = brands.get(interaction.brandId)?.name || interaction.brandId;
    for (const tag of tagsOf(interaction)) {
      const key = `${interaction.brandId}\u0000${tag}`;
      const row = tagCounts.get(key) ?? { brand: brandName, tag, messages: 0 };
      row.messages += 1;
      tagCounts.set(key, row);
    }
  }
  const tagsSheet = workbook.addWorksheet("Etiquetas", { views: [{ state: "frozen", ySplit: 1 }] });
  tagsSheet.columns = [
    { header: "Marca", key: "brand", width: 28 },
    { header: "Etiqueta", key: "tag", width: 30 },
    { header: "Mensajes", key: "messages", width: 12 },
  ];
  styleHeader(tagsSheet.getRow(1), ACCENT_FILL);
  const tagRows = [...tagCounts.values()].sort((left, right) =>
    left.brand.localeCompare(right.brand, "es") || right.messages - left.messages || left.tag.localeCompare(right.tag, "es"));
  for (const row of tagRows) {
    tagsSheet.addRow({ brand: safeExcelText(row.brand), tag: safeExcelText(row.tag), messages: row.messages });
  }
  if (!tagRows.length) tagsSheet.addRow({ brand: "Sin etiquetas en este período" });
  tagsSheet.autoFilter = { from: "A1", to: "C1" };

  const data = await workbook.xlsx.writeBuffer();
  return Buffer.from(data);
}

const CHANNEL_NAMES: Record<string, string> = { instagram: "Instagram", facebook: "Facebook" };

/**
 * Excel de menciones en historias (Reportes → Menciones): una hoja por persona y otra con cada
 * mención. Mismo recorte que la vista (mes y cuentas elegidas, días de Chile).
 */
export async function buildMentionsWorkbook(
  report: import("./brand-mentions.js").BrandMentionsReport,
  label: string,
  brandNames: Map<string, string>,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "wiwo.sac";
  workbook.created = new Date();
  workbook.subject = `Menciones en historias · ${label}`;
  const date = (value: string) => new Date(value);

  const people = workbook.addWorksheet("Personas", { views: [{ state: "frozen", ySplit: 1 }] });
  people.columns = [
    { header: "Nombre", key: "name", width: 26 },
    { header: "Usuario", key: "handle", width: 24 },
    { header: "Red", key: "channel", width: 12 },
    { header: "Marcas", key: "brands", width: 34 },
    { header: `Menciones (${label})`, key: "count", width: 18 },
    { header: "Primera del periodo", key: "firstAt", width: 20 },
    { header: "Última", key: "lastAt", width: 20 },
    { header: "Menciones en total", key: "historicCount", width: 18 },
    { header: "Desde", key: "historicFirstAt", width: 20 },
    { header: "Influencer", key: "influencer", width: 12 },
    { header: "Seguidores (a mano)", key: "followers", width: 18 },
    { header: "Nota", key: "note", width: 36 },
  ];
  styleHeader(people.getRow(1), ACCENT_FILL);
  for (const person of report.people) {
    people.addRow({
      name: safeExcelText(person.name),
      handle: safeExcelText(person.handle ? `@${person.handle}` : ""),
      channel: CHANNEL_NAMES[person.channel] ?? person.channel,
      brands: safeExcelText(person.brands.map((brand) => `${brand.brandName} (${brand.count})`).join(", ")),
      count: person.count,
      firstAt: date(person.firstAt),
      lastAt: date(person.lastAt),
      historicCount: person.historicCount,
      historicFirstAt: date(person.historicFirstAt),
      influencer: person.influencer ? "Sí" : "No",
      followers: person.followers ?? "Sin dato",
      note: safeExcelText(person.note),
    });
  }
  for (const key of ["firstAt", "lastAt", "historicFirstAt"]) people.getColumn(key).numFmt = "dd-mm-yyyy hh:mm";

  const items = workbook.addWorksheet("Menciones", { views: [{ state: "frozen", ySplit: 1 }] });
  items.columns = [
    { header: "Fecha", key: "at", width: 20 },
    { header: "Marca", key: "brand", width: 26 },
    { header: "Red", key: "channel", width: 12 },
    { header: "Nombre", key: "name", width: 26 },
    { header: "Usuario", key: "handle", width: 24 },
    { header: "Influencer", key: "influencer", width: 12 },
  ];
  styleHeader(items.getRow(1), ACCENT_FILL);
  const rows = report.people.flatMap((person) => person.mentions.map((item) => ({ person, item })))
    .sort((left, right) => Date.parse(right.item.at) - Date.parse(left.item.at));
  for (const { person, item } of rows) {
    items.addRow({
      at: date(item.at),
      brand: safeExcelText(brandNames.get(item.brandId) ?? item.brandId),
      channel: CHANNEL_NAMES[item.channel] ?? item.channel,
      name: safeExcelText(person.name),
      handle: safeExcelText(person.handle ? `@${person.handle}` : ""),
      influencer: person.influencer ? "Sí" : "No",
    });
  }
  items.getColumn("at").numFmt = "dd-mm-yyyy hh:mm";

  const summary = workbook.addWorksheet("Resumen");
  summary.columns = [{ header: "Marca", key: "brand", width: 30 }, { header: "Menciones", key: "mentions", width: 14 }, { header: "Personas", key: "people", width: 14 }];
  styleHeader(summary.getRow(1));
  for (const brand of report.byBrand) summary.addRow({ brand: safeExcelText(brand.brandName), mentions: brand.mentions, people: brand.people });
  summary.addRow({});
  summary.addRow({ brand: "Nota: Metricool solo entrega menciones en historias; no trae seguidores ni etiquetas en publicaciones. Los seguidores son los anotados por el equipo." });

  const data = await workbook.xlsx.writeBuffer();
  return Buffer.from(data);
}
