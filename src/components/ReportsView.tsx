/**
 * Reportes: las cifras del informe SAC por marca en un mes o en un rango desde–hasta (días de
 * Chile), con las advertencias de datos a revisar antes de entregarlo y la descarga del Excel del
 * mismo período. Solo lectura: no cambia casos ni escribe en Metricool.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  ArrowsClockwise,
  ChatCircleText,
  CheckCircle,
  FileArrowUp,
  FileXls,
  Info,
  PresentationChart,
  ShareNetwork,
  Tag,
  X,
  WarningCircle,
} from "@phosphor-icons/react";
import { downloadExport, initials, loadSacMonthlyReport } from "../lib/api";
import { chileDate, chileDayRange, chileMonth } from "../lib/chile-day";
import { defaultReportRange, reportRangeError } from "../lib/report-range";
import type { InboxSyncStatus, SacMonthlyReport, SacReportBrand, SacReportTagRow } from "../types";
import { BrandMultiPicker } from "./BrandMultiPicker";
import { ManualRecordsDialog, type ManualRecordsBrandOption } from "./ManualRecordsDialog";
import { MentionsReport } from "./MentionsReport";
import { AutomationReport } from "./AutomationReport";
import { BusyOrb } from "./ThinkingOrb";
import { ProfileAvatar } from "./ProfileAvatar";

type ReportsViewProps = {
  canExport: boolean;
  /** Marcar influencers y anotar seguidores en Menciones (permiso «Ver métricas»). */
  canEditMentions?: boolean;
  /** Permiso "Cargar registros manuales": subir el Excel BD SAC de TikTok y LinkedIn. */
  canImportRecords?: boolean;
  /** Marcas visibles a las que se les puede cargar el Excel. */
  importBrands?: ManualRecordsBrandOption[];
  inboxSync?: InboxSyncStatus;
  onToast: (toast: { tone: "success" | "warning"; title: string; detail: string; sound?: boolean }) => void;
};

const formatCount = new Intl.NumberFormat("es-CL").format;
const formatPct = (value: number) => `${value.toLocaleString("es-CL", { maximumFractionDigits: 1 })}%`;
const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

const CHANNEL_LABEL: Record<string, string> = {
  ig_privado: "Instagram · mensajes",
  ig_publico: "Instagram · comentarios",
  fb_privado: "Facebook · mensajes",
  fb_publico: "Facebook · comentarios",
  tt_privado: "TikTok · mensajes",
  tt_publico: "TikTok · comentarios",
  linkedin_privado: "LinkedIn · mensajes",
  linkedin_publico: "LinkedIn · comentarios",
};

/** Cómo se nombra el período en los textos: «mes» con el atajo mensual, «período» con un rango. */
const PeriodWord = createContext<"mes" | "período">("mes");

/** Últimos 12 meses de Chile, del más reciente al más antiguo; por defecto el mes pasado (el que se reporta). */
function recentMonths(now = new Date()): Array<{ value: string; label: string }> {
  const [year, month] = chileMonth(now).split("-").map(Number) as [number, number];
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - index, 1));
    const value = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    return { value, label: `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}${index === 0 ? " (en curso)" : ""}` };
  });
}

/** "Caso o ruido": cuánto se decidió a mano, con IA o por reglas. */
function clasificacionTexto(counts: { manual: number; ia: number; reglas: number; spam?: number }): string {
  const total = counts.manual + counts.ia + counts.reglas;
  if (!total) return "";
  const parts = [
    counts.reglas ? `${formatCount(counts.reglas)} por las reglas automáticas` : null,
    counts.manual ? `${formatCount(counts.manual)} por una persona` : null,
    counts.ia ? `${formatCount(counts.ia)} con IA` : null,
  ].filter(Boolean);
  const spam = counts.spam
    ? ` De esos, ${formatCount(counts.spam)} se apartaron como spam (el mismo texto repetido, desde varias cuentas, solo etiquetas o publicidad).`
    : "";
  return `Quién decidió si cada mensaje es un caso o ruido: ${parts.join(", ")}.${spam} Si alguno quedó mal, márcalo a mano desde el caso o en lote desde la Bandeja; lo marcado a mano siempre manda.`;
}

type TipPosition = { top: number; left: number; above: boolean };

/**
 * Globo con el estilo de la web (no el del navegador): aparece al pasar el mouse o al enfocar
 * con el teclado, va en un portal con posición fija para que la tabla con desplazamiento no
 * lo recorte, y se cierra al salir o al desplazar la página.
 */
function useHoverTip<T extends HTMLElement>(width = 340) {
  const id = useId();
  const ref = useRef<T>(null);
  const [position, setPosition] = useState<TipPosition | null>(null);
  const show = () => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const above = window.innerHeight - rect.bottom < 220 && rect.top > 220;
    setPosition({
      top: above ? rect.top - 8 : rect.bottom + 8,
      left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
      above,
    });
  };
  const hide = () => setPosition(null);
  useEffect(() => {
    if (!position) return;
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [position]);
  const triggerProps = {
    ref,
    "aria-describedby": position ? id : undefined,
    onMouseEnter: show,
    onMouseLeave: hide,
    onFocus: show,
    onBlur: hide,
  };
  return { id, position, triggerProps };
}

function HoverTipBubble({ id, position, tone = "warning", children }: {
  id: string;
  position: TipPosition | null;
  tone?: "warning" | "info";
  children: ReactNode;
}) {
  if (!position) return null;
  return createPortal(
    <div
      id={id}
      role="tooltip"
      className={`reports-warnings-tip${position.above ? " is-above" : ""}${tone === "info" ? " is-info" : ""}`}
      style={{ top: position.top, left: position.left }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Texto con explicación al pasar el mouse (enfocable con el teclado). */
function HoverTip({ className, title, tone = "warning", tip, children }: {
  className: string;
  title: string;
  tone?: "warning" | "info";
  tip: ReactNode;
  children: ReactNode;
}) {
  const { id, position, triggerProps } = useHoverTip<HTMLSpanElement>(300);
  return (
    <>
      <span className={`${className} reports-tip-trigger`} tabIndex={0} {...triggerProps}>{children}</span>
      <HoverTipBubble id={id} position={position} tone={tone}>
        <strong>{title}</strong>
        <p>{tip}</p>
      </HoverTipBubble>
    </>
  );
}

/** Insignia de avisos: al pasar el mouse muestra qué avisos son; al hacer clic abre la marca. */
function WarningsBadge({ warnings, onOpen }: { warnings: string[]; onOpen: () => void }) {
  const { id, position, triggerProps } = useHoverTip<HTMLButtonElement>();
  return (
    <>
      <button
        type="button"
        className="reports-badge is-warning reports-badge--button"
        aria-label={`${warnings.length} avisos: ver detalle de la marca`}
        onClick={onOpen}
        {...triggerProps}
      >
        <WarningCircle size={13} weight="fill" aria-hidden="true" />{warnings.length}
      </button>
      <HoverTipBubble id={id} position={position}>
        <strong>{warnings.length === 1 ? "1 aviso" : `${warnings.length} avisos`}</strong>
        <ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        <small>Clic para ver el detalle de la marca.</small>
      </HoverTipBubble>
    </>
  );
}

function Variation({ figures }: { figures: SacReportBrand["figures"] }) {
  const word = useContext(PeriodWord);
  const variation = figures.variacion;
  if (!variation) return <span className="reports-muted">Sin {word} anterior</span>;
  if (!variation.comparable) {
    return (
      <HoverTip
        className="reports-muted"
        title="No comparable"
        tip={`El ${word} anterior está incompleto (Metricool no guarda DMs tan antiguos) o se clasificó distinto que este ${word}, así que la variación no sería real.`}
      >
        No comparable
      </HoverTip>
    );
  }
  const up = variation.deltaPct > 0;
  return (
    <span className="reports-variation">
      <HoverTip
        className={`trend trend--${variation.deltaPct === 0 ? "flat" : up ? "up" : "down"}`}
        title={word === "mes" ? "Contra el mes anterior" : "Contra el período anterior de la misma duración"}
        tone="info"
        tip={`El ${word} anterior tuvo ${formatCount(variation.anterior)} casos SAC y este ${word} ${formatCount(figures.casosSac)}.`}
      >
        {variation.deltaPct === 0 ? null : up ? <ArrowUpRight size={13} weight="bold" aria-hidden="true" /> : <ArrowDownRight size={13} weight="bold" aria-hidden="true" />}
        {variation.deltaPct > 0 ? "+" : ""}{formatPct(variation.deltaPct)}
      </HoverTip>
      {variation.revisar ? (
        <HoverTip
          className="reports-chip is-warning"
          title="Variación por revisar"
          tip={`De ${formatCount(variation.anterior)} a ${formatCount(figures.casosSac)} casos: suele ser un ${word} anterior con pocos datos. Revísalo antes de presentarlo.`}
        >
          Revisar
        </HoverTip>
      ) : null}
    </span>
  );
}

type SortKey = "marca" | "casos" | "recibidos" | "respondidos" | "cobertura" | "variacion" | "avisos";

const SORT_VALUE: Record<Exclude<SortKey, "marca">, (brand: SacReportBrand) => number> = {
  casos: (brand) => brand.figures.casosSac,
  recibidos: (brand) => brand.figures.volumenBruto,
  respondidos: (brand) => brand.figures.respondidos,
  cobertura: (brand) => brand.figures.coberturaPct,
  // Sin variación comparable va al final en cualquier dirección.
  variacion: (brand) => (brand.figures.variacion?.comparable ? brand.figures.variacion.deltaPct : Number.NaN),
  avisos: (brand) => brand.figures.advertencias.length,
};

/** Cobertura bajo 30 % en rojo y bajo 60 % en ámbar. */
function coverageTone(pct: number): string {
  return pct < 30 ? " is-low" : pct < 60 ? " is-mid" : "";
}

const REPORT_BRANDS_KEY = "wiwo-nodes-reports-brands";
const REPORT_TAB_KEY = "wiwo-nodes-reports-tab";

export function ReportsView({ canExport, canEditMentions = false, canImportRecords = false, importBrands = [], inboxSync, onToast }: ReportsViewProps) {
  const [importOpen, setImportOpen] = useState(false);
  // Informe SAC, Menciones o Automatización (pedidos del usuario, diciembre 2026); se recuerda por navegador.
  const [tab, setTab] = useState<"sac" | "menciones" | "automatizacion">(() => {
    try {
      const saved = window.localStorage.getItem(REPORT_TAB_KEY);
      return saved === "menciones" || saved === "automatizacion" ? saved : "sac";
    } catch { return "sac"; }
  });
  const chooseTab = (next: "sac" | "menciones" | "automatizacion") => {
    setTab(next);
    try { window.localStorage.setItem(REPORT_TAB_KEY, next); } catch { /* sin almacenamiento */ }
  };
  const [mentionsReload, setMentionsReload] = useState(0);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "casos", desc: true });
  const months = useMemo(() => recentMonths(), []);
  const [month, setMonth] = useState(months[1]?.value ?? months[0]!.value);
  // Rango libre «desde–hasta» (pedido del usuario, diciembre 2026); el mes sigue siendo el atajo por defecto.
  const [periodMode, setPeriodMode] = useState<"month" | "range">("month");
  const [range, setRange] = useState(() => defaultReportRange());
  const useRange = tab === "sac" && periodMode === "range";
  const rangeError = useRange ? reportRangeError(range.from, range.to) : null;
  const [volumen, setVolumen] = useState<"gestionado" | "bruto">("gestionado");
  // Etiqueta libre del equipo («cambio de talla», «influencer»…); vacía = todos los mensajes.
  const [etiqueta, setEtiqueta] = useState("");
  const [report, setReport] = useState<SacMonthlyReport | null>(null);
  const [selectedBrandId, setSelectedBrandId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  // Varias cuentas a la vez (pedido del usuario, diciembre 2026): se recuerda por navegador.
  const [chosenBrandIds, setChosenBrandIds] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(REPORT_BRANDS_KEY) ?? "[]");
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  const [showAllDetails, setShowAllDetails] = useState(false);
  const chooseBrands = (next: string[]) => {
    setChosenBrandIds(next);
    setShowAllDetails(false);
    try { window.localStorage.setItem(REPORT_BRANDS_KEY, JSON.stringify(next)); } catch { /* sin almacenamiento */ }
  };

  const load = useCallback(async () => {
    if (periodMode === "range" && reportRangeError(range.from, range.to)) return;
    setLoading(true);
    setError(null);
    try {
      const period = periodMode === "range" ? { from: range.from, to: range.to } : { month };
      setReport(await loadSacMonthlyReport(period, volumen, etiqueta || undefined));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo calcular el reporte.");
    } finally {
      setLoading(false);
    }
  }, [month, periodMode, range.from, range.to, volumen, etiqueta]);

  useEffect(() => { void load(); }, [load]);
  // Mientras se calcula (también al cambiar de mes) no se muestran ceros ni las cifras del período
  // anterior como si fueran las nuevas (revisión de diciembre 2026).
  const calculating = loading;

  // Las cuentas elegidas que ya no están en el reporte (ocultas, sin acceso) no filtran.
  const activeChoice = useMemo(
    () => chosenBrandIds.filter((id) => report?.brands.some((brand) => brand.brandId === id)),
    [chosenBrandIds, report],
  );
  const chosenBrands = useMemo(
    () => report?.brands.filter((brand) => !activeChoice.length || activeChoice.includes(brand.brandId)) ?? [],
    [activeChoice, report],
  );
  const withCases = useMemo(() => chosenBrands.filter((brand) => brand.figures.casosSac > 0), [chosenBrands]);
  // Tabla de etiquetas del mes: de todas las marcas visibles o, con cuentas elegidas, de esas.
  const tagRows = useMemo(
    () => (activeChoice.length ? sumTagRows(chosenBrands.map((brand) => brand.figures.etiquetas ?? [])) : report?.etiquetas ?? []),
    [activeChoice.length, chosenBrands, report],
  );
  const tagOptions = useMemo(() => {
    const rows = report?.etiquetas ?? [];
    return etiqueta && !rows.some((row) => row.etiqueta === etiqueta) ? [{ etiqueta, mensajes: 0, casosSac: 0 }, ...rows] : rows;
  }, [etiqueta, report]);
  const brandOptions = useMemo(
    () => [...(report?.brands ?? [])]
      .sort((left, right) => right.figures.casosSac - left.figures.casosSac || left.brandName.localeCompare(right.brandName, "es"))
      .map((brand) => ({ id: brand.brandId, name: brand.brandName, detail: `${brand.accountHandle ? `${brand.accountHandle} · ` : ""}${brand.figures.casosSac ? `${formatCount(brand.figures.casosSac)} casos` : "sin casos"}` })),
    [report],
  );
  const sortedBrands = useMemo(() => {
    const direction = sort.desc ? -1 : 1;
    return [...withCases].sort((left, right) => {
      if (sort.key === "marca") return direction * left.brandName.localeCompare(right.brandName, "es");
      const a = SORT_VALUE[sort.key](left);
      const b = SORT_VALUE[sort.key](right);
      if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) === Number.isNaN(b) ? 0 : Number.isNaN(a) ? 1 : -1;
      return direction * (a - b) || left.brandName.localeCompare(right.brandName, "es");
    });
  }, [sort, withCases]);
  const sortHeader = (key: SortKey, text: string, numeric = false, tip?: string) => {
    const active = sort.key === key;
    return (
      <th scope="col" className={numeric ? "numeric" : undefined} aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button
          type="button"
          className={`reports-sort${active ? " is-active" : ""}`}
          title={tip}
          onClick={() => setSort((current) => current.key === key ? { key, desc: !current.desc } : { key, desc: key !== "marca" })}
        >
          {text}
          <span aria-hidden="true">{active ? (sort.desc ? "↓" : "↑") : "↕"}</span>
        </button>
      </th>
    );
  };
  const totals = useMemo(() => withCases.reduce((sum, brand) => ({
    casos: sum.casos + brand.figures.casosSac,
    recibidos: sum.recibidos + brand.figures.volumenBruto,
    gestionados: sum.gestionados + brand.figures.mensajesGestionados,
    respondidos: sum.respondidos + brand.figures.respondidos,
    manual: sum.manual + (brand.figures.clasificacion?.manual ?? 0),
    reglas: sum.reglas + (brand.figures.clasificacion?.reglas ?? 0),
    ia: sum.ia + (brand.figures.clasificacion?.ia ?? 0),
    spam: sum.spam + (brand.figures.clasificacion?.spam ?? 0),
  }), { casos: 0, recibidos: 0, gestionados: 0, respondidos: 0, manual: 0, reglas: 0, ia: 0, spam: 0 }), [withCases]);
  const selected = report?.brands.find((brand) => brand.brandId === selectedBrandId) ?? null;
  // Los textos siguen al reporte que se muestra (un rango llega sin `month`).
  const periodWord: "mes" | "período" = report ? (report.month ? "mes" : "período") : useRange ? "período" : "mes";

  // Avisos que afectan a todo el período: cuentas duplicadas y una sincronización detenida.
  const syncStale = inboxSync?.lastRunAt ? Date.now() - Date.parse(inboxSync.lastRunAt) > 24 * 60 * 60_000 : false;
  const globalWarnings = [
    ...(report?.warnings ?? []),
    ...(syncStale ? ["La última sincronización con Metricool tiene más de 24 horas: puede faltar actividad reciente."] : []),
    ...(inboxSync?.lastRunStatus === "failed" ? ["La última sincronización con Metricool falló: revisa Ejecuciones antes de presentar."] : []),
  ];
  const brandsWithWarnings = withCases.filter((brand) => brand.figures.advertencias.length).length;

  async function exportMonth(brandId?: string) {
    if (!report) return;
    setExporting(true);
    try {
      // Mismos límites del reporte: días completos de Chile. Sin una marca abierta, las elegidas.
      const brandIds = !brandId && activeChoice.length ? activeChoice : undefined;
      await downloadExport({ ...chileDayRange(report.from, report.to), brandId, brandIds });
      const who = brandId
        ? selected?.brandName ?? "Marca"
        : brandIds ? (brandIds.length === 1 ? chosenBrands[0]?.brandName ?? "1 cuenta" : `${brandIds.length} cuentas`) : "Todas las marcas";
      onToast({ tone: "success", sound: true, title: "Excel descargado", detail: `${who} · ${report.label}` });
    } catch (cause) {
      onToast({ tone: "warning", title: "No se pudo generar el Excel", detail: cause instanceof Error ? cause.message : "Intenta nuevamente." });
    } finally {
      setExporting(false);
    }
  }

  return (
    <PeriodWord.Provider value={periodWord}>
    <section className="app-view reports-view" aria-labelledby="reports-title">
      <header className="view-header">
        <div className="view-header__copy">
          <h1 id="reports-title" className="view-header__title">Reportes</h1>
          <p className="view-header__description">
            {tab === "automatizacion"
              ? "Cuántos mensajes salieron solos, sin que una persona los escribiera, por marca."
              : tab === "menciones"
              ? "Quién mencionó a cada marca en una historia, cuántas veces y cuándo."
              : "Las cifras del informe SAC de cada marca: casos, respuestas, motivos y tono del mes o de las fechas que elijas, con lo que hay que revisar antes de presentar."}
          </p>
        </div>
        <div className="view-header__actions reports-controls">
          <label className="filter-field">
            <span className="filter-field__label">{tab === "sac" ? "Período" : "Mes"}</span>
            <select
              value={useRange ? "range" : month}
              onChange={(event) => {
                if (event.target.value === "range") { setPeriodMode("range"); return; }
                setPeriodMode("month");
                setMonth(event.target.value);
              }}
            >
              {months.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              {tab === "sac" ? <option value="range">Elegir fechas…</option> : null}
            </select>
          </label>
          {useRange ? (
            <div className="reports-range" role="group" aria-label="Fechas del reporte (días de Chile)">
              <label className="filter-field">
                <span className="filter-field__label">Desde</span>
                <input
                  type="date"
                  value={range.from}
                  max={range.to || chileDate()}
                  aria-invalid={rangeError ? true : undefined}
                  aria-describedby={rangeError ? "reports-range-error" : undefined}
                  onChange={(event) => setRange((current) => ({ ...current, from: event.target.value }))}
                />
              </label>
              <label className="filter-field">
                <span className="filter-field__label">Hasta</span>
                <input
                  type="date"
                  value={range.to}
                  min={range.from}
                  max={chileDate()}
                  aria-invalid={rangeError ? true : undefined}
                  aria-describedby={rangeError ? "reports-range-error" : undefined}
                  onChange={(event) => setRange((current) => ({ ...current, to: event.target.value }))}
                />
              </label>
              {rangeError ? <p id="reports-range-error" className="reports-range__error" role="alert">{rangeError}</p> : null}
            </div>
          ) : null}
          {tab === "sac" ? <label className="filter-field">
            <span className="filter-field__label">
              Volumen{" "}
              <HoverTip
                className="reports-help"
                title="Volumen de motivos, tono y canales"
                tone="info"
                tip="Gestionado descuenta menciones en historias, reacciones, emojis sueltos y textos muy cortos. Bruto usa todo lo recibido."
              >
                <Info size={12} weight="bold" aria-label="Qué es el volumen" />
              </HoverTip>
            </span>
            <select value={volumen} onChange={(event) => setVolumen(event.target.value as "gestionado" | "bruto")}>
              <option value="gestionado">Gestionado</option>
              <option value="bruto">Bruto</option>
            </select>
          </label> : null}
          {tab === "sac" && (tagOptions.length || etiqueta) ? (
            <label className="filter-field">
              <span className="filter-field__label">Etiqueta</span>
              <select value={etiqueta} onChange={(event) => setEtiqueta(event.target.value)}>
                <option value="">Todas</option>
                {tagOptions.map((row) => <option key={row.etiqueta} value={row.etiqueta}>{`${row.etiqueta} (${formatCount(row.mensajes)})`}</option>)}
              </select>
            </label>
          ) : null}
          <div className="filter-field">
            <span className="filter-field__label">Cuentas</span>
            <BrandMultiPicker options={brandOptions} value={activeChoice} onChange={chooseBrands} />
          </div>
          <button className="button button--secondary" type="button" onClick={() => { if (tab !== "sac") setMentionsReload((value) => value + 1); else void load(); }} disabled={loading || Boolean(rangeError)}>
            {loading ? <BusyOrb /> : <ArrowsClockwise size={16} weight="bold" aria-hidden="true" />}
            Recalcular
          </button>
          {tab === "sac" && canImportRecords && importBrands.length ? (
            <button
              className="button button--secondary"
              type="button"
              onClick={() => setImportOpen(true)}
              title="Subir el Excel BD SAC con los casos de TikTok y LinkedIn que Metricool no trae"
            >
              <FileArrowUp size={16} weight="bold" aria-hidden="true" />
              Cargar TikTok/LinkedIn
            </button>
          ) : null}
          {tab === "sac" && canExport ? (
            <button className="button button--primary" type="button" onClick={() => void exportMonth(selected?.brandId)} disabled={!report || exporting || Boolean(rangeError)}>
              <FileXls size={17} weight="bold" aria-hidden="true" />
              {exporting ? "Generando…" : selected ? "Excel de la marca" : activeChoice.length > 1 ? `Excel de ${activeChoice.length} cuentas` : activeChoice.length === 1 ? "Excel de la cuenta" : `Excel del ${periodWord}`}
            </button>
          ) : null}
        </div>
      </header>

      <div className="cdm-segmented reports-tabs" role="tablist" aria-label="Qué reporte ver">
        <button type="button" role="tab" aria-selected={tab === "sac"} className={tab === "sac" ? "is-active" : ""} onClick={() => chooseTab("sac")}>Informe SAC</button>
        <button type="button" role="tab" aria-selected={tab === "menciones"} className={tab === "menciones" ? "is-active" : ""} onClick={() => chooseTab("menciones")}>Menciones</button>
        <button type="button" role="tab" aria-selected={tab === "automatizacion"} className={tab === "automatizacion" ? "is-active" : ""} onClick={() => chooseTab("automatizacion")}>Automatización</button>
      </div>

      {tab === "automatizacion" ? (
        <AutomationReport month={month} brandIds={activeChoice} reloadKey={mentionsReload} />
      ) : tab === "menciones" ? (
        <MentionsReport
          month={month}
          brandIds={activeChoice}
          reloadKey={mentionsReload}
          canEdit={canEditMentions}
          canExport={canExport}
          onToast={onToast}
        />
      ) : <>
      {error ? <p className="reports-error" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{error}</p> : null}

      {etiqueta ? (
        <p className="reports-tag-filter" role="status">
          <Tag size={15} weight="bold" aria-hidden="true" />
          <span>Cifras solo de los mensajes con la etiqueta <strong>«{etiqueta}»</strong>.</span>
          <button className="text-button" type="button" onClick={() => setEtiqueta("")}>
            <X size={13} weight="bold" aria-hidden="true" /> Quitar filtro
          </button>
        </p>
      ) : null}

      {globalWarnings.length ? (
        <div className="reports-warnings" role="status">
          <WarningCircle size={18} weight="fill" aria-hidden="true" />
          <div>
            <strong>Revisa antes de presentar</strong>
            <ul>{globalWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </div>
        </div>
      ) : null}

      <details className="reports-glossary">
        <summary><Info size={15} weight="bold" aria-hidden="true" /> Cómo leer este reporte</summary>
        <dl>
          <div><dt>Período</dt><dd>Por defecto, un mes calendario. Con «Elegir fechas…» puedes pedir cualquier rango desde–hasta de hasta un año: las cifras, los avisos y el Excel corresponden exactamente a esos días de Chile, y la variación compara con los mismos días inmediatamente anteriores.</dd></div>
          <div><dt>Mensajes recibidos</dt><dd>Todo lo que llegó en el período (días de Chile): DMs y comentarios, incluido lo que no requiere respuesta, y también lo de TikTok y LinkedIn cargado a mano desde el Excel. Por eso puede superar a «Mensajes recibidos» de Clientes y del Dashboard, que no suman lo cargado a mano.</dd></div>
          <div><dt>Caso SAC</dt><dd>Un mensaje que el equipo tenía que gestionar: una pregunta, un pedido, un reclamo o una solicitud.</dd></div>
          <div><dt>Ruido</dt><dd>Lo que llegó pero no es un caso: saludos o textos de menos de cuatro palabras, emojis sueltos, reacciones, menciones en historias, mensajes ilegibles y spam (el mismo texto repetido o publicidad). No se borra; solo no cuenta como caso.</dd></div>
          <div><dt>Respondidos y cobertura</dt><dd>Respondidos son los casos SAC con respuesta (el ruido no cuenta); «Mensajes respondidos» del Dashboard cuenta todo lo recibido que tiene respuesta, por eso puede ser mayor. Cobertura es respondidos ÷ casos: bajo 30 % se marca en rojo y bajo 60 % en ámbar.</dd></div>
          <div><dt>Quién decide caso o ruido</dt><dd>Primero, reglas automáticas por el contenido del mensaje. Una persona puede corregirlo desde el caso o en lote desde la Bandeja, y lo marcado a mano siempre manda.</dd></div>
          <div><dt>Volumen gestionado o bruto</dt><dd>Para motivos, tono y canales: gestionado cuenta solo los casos; bruto cuenta todo lo recibido.</dd></div>
          <div><dt>Etiquetas</dt><dd>Palabras libres que el equipo pone en cada caso («cambio de talla», «pedido atrasado», «influencer»). La tabla cuenta los mensajes del período con cada una y cuántos son casos SAC; el filtro Etiqueta recalcula todas las cifras solo con esos mensajes. En el Excel van en la columna Etiquetas y en la hoja Etiquetas.</dd></div>
          <div><dt>Avisos</dt><dd>Datos que conviene revisar antes de presentar, por ejemplo una sincronización atrasada o mensajes sin texto.</dd></div>
        </dl>
      </details>

      {selected ? (
        <BrandDetail brand={selected} label={report?.label ?? ""} volumen={volumen} onBack={() => setSelectedBrandId(null)} />
      ) : showAllDetails ? (
        <div className="reports-detail-stack">
          {chosenBrands.map((brand) => (
            <BrandDetail key={brand.brandId} brand={brand} label={report?.label ?? ""} volumen={volumen} onBack={() => setShowAllDetails(false)} />
          ))}
        </div>
      ) : (
        <>
          <div className="kpi-grid reports-kpis" aria-label={`Totales de ${report?.label ?? `el ${periodWord}`}`}>
            <article className="kpi-card">
              <div className="kpi-card__topline"><span className="kpi-card__icon"><ChatCircleText size={21} weight="duotone" aria-hidden="true" /></span></div>
              <p className="kpi-card__value">{calculating ? "—" : formatCount(totals.casos)}</p>
              <h2 className="kpi-card__label">Casos SAC</h2>
              <p className="kpi-card__detail">{calculating ? "Calculando…" : `${withCases.length} marcas con casos en ${report?.label ?? `el ${periodWord}`}`}</p>
            </article>
            <article className="kpi-card">
              <div className="kpi-card__topline"><span className="kpi-card__icon"><ShareNetwork size={21} weight="duotone" aria-hidden="true" /></span></div>
              <p className="kpi-card__value">{calculating ? "—" : formatCount(totals.recibidos)}</p>
              <h2 className="kpi-card__label">Mensajes recibidos</h2>
              <p className="kpi-card__detail">{calculating ? "Calculando…" : `${formatCount(Math.max(0, totals.recibidos - totals.casos))} no son casos (ruido)`}</p>
            </article>
            <article className="kpi-card">
              <div className="kpi-card__topline"><span className="kpi-card__icon"><CheckCircle size={21} weight="duotone" aria-hidden="true" /></span></div>
              <p className="kpi-card__value">{calculating ? "—" : formatCount(totals.respondidos)}</p>
              <h2 className="kpi-card__label">Casos respondidos</h2>
              <p className="kpi-card__detail">{calculating ? "Calculando…" : totals.casos ? `${formatPct(Math.round(totals.respondidos / totals.casos * 1000) / 10)} de cobertura` : `Sin casos en el ${periodWord}`}</p>
            </article>
            <article className="kpi-card">
              <div className="kpi-card__topline"><span className="kpi-card__icon"><PresentationChart size={21} weight="duotone" aria-hidden="true" /></span></div>
              <p className="kpi-card__value">{calculating ? "—" : brandsWithWarnings}</p>
              <h2 className="kpi-card__label">Marcas con avisos</h2>
              <p className="kpi-card__detail">{calculating ? "Calculando…" : brandsWithWarnings ? "Ábrelas para ver qué revisar" : "Datos sin observaciones"}</p>
            </article>
          </div>

          <article className="panel reports-table-panel">
            <header className="panel__header">
              <div>
                <h2 className="panel__title">Marcas · {report?.label ?? "…"}</h2>
                <p className="panel__description">Elige una marca para ver su detalle. Ordena con un clic en cada columna; la cobertura bajo 30 % se marca en rojo y bajo 60 % en ámbar.</p>
              </div>
              {activeChoice.length > 1 ? (
                <button className="button button--secondary" type="button" onClick={() => setShowAllDetails(true)}>
                  Ver el detalle de las {activeChoice.length}
                </button>
              ) : null}
            </header>
            <div className="table-scroll">
              <table className="data-table reports-table">
                <thead>
                  <tr>
                    {sortHeader("marca", "Marca")}
                    {sortHeader("casos", "Casos SAC", true, "Mensajes que el equipo debía gestionar: preguntas, pedidos, reclamos…")}
                    {sortHeader("recibidos", "Recibidos", true, `Todo lo que llegó en el ${periodWord} (DMs y comentarios, también lo cargado a mano); debajo, cuánto fue ruido`)}
                    {sortHeader("respondidos", "Respondidos", true, "Casos SAC con respuesta (sin el ruido)")}
                    {sortHeader("cobertura", "Cobertura", true, "Respondidos ÷ casos SAC")}
                    {sortHeader("variacion", `vs. ${periodWord} anterior`, false, periodWord === "mes" ? "Cambio en casos SAC respecto del mes anterior" : "Cambio en casos SAC respecto de los mismos días inmediatamente anteriores")}
                    {sortHeader("avisos", "Avisos", false, "Datos que conviene revisar antes de presentar")}
                  </tr>
                </thead>
                <tbody>
                  {calculating && !report ? <tr><td colSpan={7} className="reports-muted">Calculando el reporte…</td></tr> : null}
                  {report && !calculating && !withCases.length ? <tr><td colSpan={7} className="reports-muted">Ninguna marca tuvo casos en {report.label}.</td></tr> : null}
                  {sortedBrands.map((brand) => (
                    <tr key={brand.brandId} className="data-table__row">
                      <td>
                        <button className="reports-brand reports-brand--with-avatar" type="button" onClick={() => setSelectedBrandId(brand.brandId)}>
                          <span className="brand-avatar brand-avatar--small" aria-hidden="true">
                            <ProfileAvatar url={`/api/media/brand-picture/${brand.brandId}`} initials={initials(brand.brandName)} />
                          </span>
                          <span className="reports-brand__copy">
                            <strong>{brand.brandName}</strong>
                            <small>{brand.accountHandle}</small>
                          </span>
                        </button>
                      </td>
                      <td className="numeric"><strong>{formatCount(brand.figures.casosSac)}</strong></td>
                      <td className="numeric">
                        {formatCount(brand.figures.volumenBruto)}
                        <small className="reports-noise">{formatCount(Math.max(0, brand.figures.volumenBruto - brand.figures.casosSac))} ruido</small>
                      </td>
                      <td className="numeric">{formatCount(brand.figures.respondidos)}</td>
                      <td className="numeric"><span className={`reports-coverage${coverageTone(brand.figures.coberturaPct)}`}>{formatPct(brand.figures.coberturaPct)}</span></td>
                      <td><Variation figures={brand.figures} /></td>
                      <td>
                        {brand.figures.advertencias.length
                          ? <WarningsBadge warnings={brand.figures.advertencias} onOpen={() => setSelectedBrandId(brand.brandId)} />
                          : <span className="reports-badge"><CheckCircle size={13} weight="fill" aria-hidden="true" />OK</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {report ? (
              <footer className="panel__footer reports-footnote">
                {report.brands.length - withCases.length ? `${report.brands.length - withCases.length} marcas activas sin casos en el ${periodWord} no se listan. ` : ""}
                Cifras calculadas por día en hora de Chile.
              </footer>
            ) : null}
          </article>

          {tagRows.length ? (
            <TagPanel rows={tagRows} label={report?.label ?? ""} active={etiqueta} onPick={(tag) => setEtiqueta(tag === etiqueta ? "" : tag)} />
          ) : null}
        </>
      )}
      </>}

      {importOpen ? (
        <ManualRecordsDialog
          brands={importBrands}
          onClose={() => setImportOpen(false)}
          onLoaded={(summary, brandName) => {
            setImportOpen(false);
            onToast({
              tone: "success", sound: true,
              title: `${summary.creadas.toLocaleString("es-CL")} caso(s) de ${brandName} cargados`,
              detail: "Ya cuentan en Reportes y llegan a MetriQ. No aparecen en la bandeja.",
            });
            void load();
          }}
        />
      ) : null}
    </section>
    </PeriodWord.Provider>
  );
}

function BrandDetail({ brand, label, volumen, onBack }: { brand: SacReportBrand; label: string; volumen: "gestionado" | "bruto"; onBack: () => void }) {
  const periodWord = useContext(PeriodWord);
  const figures = brand.figures;
  const toneTotal = figures.tono.positivo + figures.tono.neutro + figures.tono.negativo;
  const channels = Object.entries(figures.canales).filter(([, value]) => value > 0).sort((left, right) => right[1] - left[1]);
  const channelTotal = channels.reduce((sum, [, value]) => sum + value, 0);
  return (
    <div className="reports-detail">
      <div className="reports-detail__head">
        <button className="text-button" type="button" onClick={onBack}><ArrowLeft size={15} weight="bold" aria-hidden="true" /> Todas las marcas</button>
        <h2>{brand.brandName} <small>{brand.accountHandle} · {label}</small></h2>
      </div>

      {figures.advertencias.length ? (
        <div className="reports-warnings">
          <WarningCircle size={18} weight="fill" aria-hidden="true" />
          <div>
            <strong>Avisos de esta marca</strong>
            <ul>{figures.advertencias.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </div>
        </div>
      ) : null}

      <div className="kpi-grid reports-kpis">
        <article className="kpi-card">
          <p className="kpi-card__value">{formatCount(figures.casosSac)}</p>
          <h3 className="kpi-card__label">Casos SAC</h3>
          <p className="kpi-card__detail"><Variation figures={figures} /></p>
        </article>
        <article className="kpi-card">
          <p className="kpi-card__value">{formatCount(figures.volumenBruto)}</p>
          <h3 className="kpi-card__label">Mensajes recibidos</h3>
          <p className="kpi-card__detail">{formatCount(Math.max(0, figures.volumenBruto - figures.casosSac))} no son casos (ruido){figures.ilegibles ? ` · ${formatCount(figures.ilegibles)} ilegibles` : ""}</p>
        </article>
        <article className="kpi-card">
          <p className={`kpi-card__value reports-coverage${coverageTone(figures.coberturaPct)}`}>{formatPct(figures.coberturaPct)}</p>
          <h3 className="kpi-card__label">Cobertura</h3>
          <p className="kpi-card__detail">{formatCount(figures.respondidos)} de {formatCount(figures.casosSac)} casos respondidos</p>
        </article>
        <article className="kpi-card">
          <p className="kpi-card__value">{formatCount(figures.derivados)}</p>
          <h3 className="kpi-card__label">Derivados</h3>
          <p className="kpi-card__detail">{formatCount(figures.privados)} privados · {formatCount(figures.publicos)} públicos</p>
        </article>
      </div>
      {figures.clasificacion ? <p className="reports-footnote">{clasificacionTexto(figures.clasificacion)}</p> : null}

      <div className="reports-detail__grid">
        <article className="panel">
          <header className="panel__header"><div><h3 className="panel__title">Motivos</h3><p className="panel__description">De qué escribieron los clientes.</p></div></header>
          <ul className="reports-bars">
            {figures.motivos.length ? figures.motivos.map((item) => (
              <li key={item.motivo}>
                <span>{item.motivo}</span>
                <span className="reports-bars__track"><i style={{ width: `${Math.max(2, item.pct)}%` }} /></span>
                <strong>{formatCount(item.casos)} <small>{formatPct(item.pct)}</small></strong>
              </li>
            )) : <li className="reports-muted">Sin casos clasificados.</li>}
          </ul>
        </article>
        <article className="panel">
          <header className="panel__header"><div><h3 className="panel__title">Tono</h3><p className="panel__description">Sentimiento de los casos.</p></div></header>
          <ul className="reports-bars reports-bars--tone">
            {([["positivo", "Positivo"], ["neutro", "Neutro"], ["negativo", "Negativo"]] as const).map(([key, text]) => (
              <li key={key} className={`is-${key}`}>
                <span>{text}</span>
                <span className="reports-bars__track"><i style={{ width: `${toneTotal ? Math.max(2, figures.tono[key] / toneTotal * 100) : 0}%` }} /></span>
                <strong>{formatCount(figures.tono[key])}</strong>
              </li>
            ))}
          </ul>
          <header className="panel__header reports-subheader"><div><h3 className="panel__title">Canales</h3></div></header>
          <ul className="reports-bars">
            {channels.length ? channels.map(([key, value]) => (
              <li key={key}>
                <span>{CHANNEL_LABEL[key] ?? key}</span>
                <span className="reports-bars__track"><i style={{ width: `${channelTotal ? Math.max(2, value / channelTotal * 100) : 0}%` }} /></span>
                <strong>{formatCount(value)}</strong>
              </li>
            )) : <li className="reports-muted">Sin mensajes en el {periodWord}.</li>}
          </ul>
        </article>
      </div>
      {figures.etiquetas?.length ? <TagPanel rows={figures.etiquetas} label={label} /> : null}
    </div>
  );
}

function sumTagRows(lists: SacReportTagRow[][]): SacReportTagRow[] {
  const totals = new Map<string, SacReportTagRow>();
  for (const row of lists.flat()) {
    const current = totals.get(row.etiqueta) ?? { etiqueta: row.etiqueta, mensajes: 0, casosSac: 0 };
    current.mensajes += row.mensajes;
    current.casosSac += row.casosSac;
    totals.set(row.etiqueta, current);
  }
  return [...totals.values()].sort((left, right) => right.mensajes - left.mensajes || left.etiqueta.localeCompare(right.etiqueta, "es"));
}

/** Cuántos mensajes del mes llevan cada etiqueta del equipo; con `onPick`, un clic filtra el reporte. */
function TagPanel({ rows, label, active, onPick }: { rows: SacReportTagRow[]; label: string; active?: string; onPick?: (tag: string) => void }) {
  const periodWord = useContext(PeriodWord);
  const max = Math.max(1, ...rows.map((row) => row.mensajes));
  return (
    <article className="panel reports-tags-panel">
      <header className="panel__header">
        <div>
          <h3 className="panel__title">Etiquetas{label ? ` · ${label}` : ""}</h3>
          <p className="panel__description">
            Mensajes del {periodWord} con cada etiqueta del equipo y cuántos son casos SAC.{onPick ? " Elige una para ver el reporte solo con esos mensajes." : ""}
          </p>
        </div>
      </header>
      <ul className="reports-bars">
        {rows.map((row) => {
          const content = (
            <>
              <span>{row.etiqueta}</span>
              <span className="reports-bars__track"><i style={{ width: `${Math.max(2, row.mensajes / max * 100)}%` }} /></span>
              <strong>{formatCount(row.mensajes)} <small>{row.casosSac === 1 ? "1 caso" : `${formatCount(row.casosSac)} casos`}</small></strong>
            </>
          );
          return (
            <li key={row.etiqueta} className={active === row.etiqueta ? "is-active" : undefined}>
              {onPick ? (
                <button type="button" className="reports-tags-panel__pick" onClick={() => onPick(row.etiqueta)} aria-pressed={active === row.etiqueta}>
                  {content}
                </button>
              ) : content}
            </li>
          );
        })}
      </ul>
    </article>
  );
}
