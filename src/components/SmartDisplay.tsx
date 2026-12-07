/**
 * Smart Display de SAC (pedido del usuario, noviembre 2026): panel para pantalla (hoy en el Dashboard) con
 * los mensajes respondidos, los mensajes del período agrupados por tema (social, reclamos, sensibles,
 * generales, positivos, otros) y los casos críticos abiertos por cuenta, con un aviso que parpadea
 * cuando hay críticos. Se actualiza solo cada minuto y se puede ver en pantalla completa.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowsOut, ArrowsIn, ChatCircleText, ChatsCircle, Siren, CheckCircle } from "@phosphor-icons/react";
import { getSmartDisplay, INBOX_STREAM_URL, type SmartDisplayData, type SmartTheme } from "../lib/api";
import { ProfileAvatar } from "./ProfileAvatar";

const THEMES: Array<{ id: SmartTheme; label: string; hint: string }> = [
  { id: "social", label: "Social", hint: "Funas, boicots, denuncias públicas, discriminación" },
  { id: "reclamo", label: "Reclamos", hint: "Quejas y mensajes negativos" },
  { id: "sensible", label: "Sensibles", hint: "Demandas, Sernac, estafas, amenazas, pagos, salud" },
  { id: "general", label: "Generales", hint: "Producto, precios, stock, despacho, tiendas" },
  { id: "positivo", label: "Positivos", hint: "Saludos y agradecimientos" },
  { id: "menciones", label: "Menciones y archivos", hint: "Menciones en historias, reacciones, fotos sin texto" },
  { id: "otros", label: "Otros", hint: "Respuestas cortas («sí», «quedo atenta») y lo que no calza" },
];

const PERIODS = [
  { id: "today", label: "Hoy", hint: "Desde la medianoche de hoy, hora de Chile" },
  { id: "24h", label: "24 h", hint: "Las últimas 24 horas" },
  { id: "7d", label: "7 días", hint: "Los últimos 7 días" },
] as const;

/** «N DMs · N comentarios» (y reseñas aparte cuando hay), como el tablero de Mensajes recibidos. */
function receivedDetail(totals: SmartDisplayData["totals"]): string {
  const reviews = totals.reviews ?? 0;
  return [
    `${formatCount(totals.dms)} DMs`,
    `${formatCount(totals.comments - reviews)} comentarios`,
    reviews ? `${formatCount(reviews)} reseñas` : null,
  ].filter(Boolean).join(" · ");
}

const formatCount = (value: number) => new Intl.NumberFormat("es-CL").format(value);


/** Detalle del mosaico «Mensajes respondidos»: qué parte de lo recibido ya tiene respuesta. */
function answeredDetail(data: SmartDisplayData): string {
  const share = data.totals.messages ? Math.round((data.answered.total / data.totals.messages) * 100) : 0;
  return `${share} % de los recibidos · ${formatCount(data.answered.dms)} DMs · ${formatCount(data.answered.comments)} comentarios`;
}
const initialsOf = (name: string) => name.split(/[\s_.-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "?";

function age(at: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `hace ${hours} h` : `hace ${Math.round(hours / 24)} días`;
}

export function SmartDisplay({
  onOpenAccount,
  scope: scopeProp,
  embedded = false,
}: {
  onOpenAccount?: (accountId: string) => void;
  /** Alcance fijado desde fuera (Dashboard); sin valor, el panel muestra su propio selector. */
  scope?: "sac" | "all";
  /** Dentro del Dashboard: sin su propio botón de pantalla completa (lo tiene el Dashboard). */
  embedded?: boolean;
}) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("today");
  const [scopeChoice, setScope] = useState<"sac" | "all">("sac");
  const scope = scopeProp ?? scopeChoice;
  const [data, setData] = useState<SmartDisplayData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const rootRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await getSmartDisplay(scope, period));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo cargar el Smart Display.");
    }
  }, [period, scope]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  // Cada cambio de la bandeja (mensaje nuevo, respuesta, resolución) llega por el aviso en vivo del
  // servidor (solo la revisión, nunca datos de casos): se recalcula a los pocos segundos.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let source: EventSource | null = null;
    let pending: number | undefined;
    const schedule = () => {
      window.clearTimeout(pending);
      pending = window.setTimeout(() => void loadRef.current(), 3_000);
    };
    const open = () => {
      if (source || document.visibilityState !== "visible") return;
      source = new EventSource(INBOX_STREAM_URL);
      source.addEventListener("revision", schedule);
    };
    const close = () => {
      source?.close();
      source = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        open();
        void loadRef.current();
      } else close();
    };
    open();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(pending);
      document.removeEventListener("visibilitychange", onVisibility);
      close();
    };
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  const now = data ? Date.parse(data.generatedAt) : Date.now();
  const maxTheme = data ? Math.max(1, ...THEMES.map((theme) => data.themes.comments[theme.id] + data.themes.dms[theme.id])) : 1;
  const critical = data?.critical.total ?? 0;

  return (
    <section ref={rootRef} className={`panel smart-display${fullscreen ? " is-fullscreen" : ""}`} aria-labelledby="smart-display-title">
      <header className="smart-display__header">
        <div>
          <p className="smart-display__eyebrow">Smart Display</p>
          <h2 id="smart-display-title">SAC en vivo</h2>
        </div>
        <div className="smart-display__controls">
          <div className="work-scope-toggle" role="group" aria-label="Período">
            {PERIODS.map((option) => (
              <button key={option.id} type="button" aria-pressed={period === option.id} title={option.hint} onClick={() => setPeriod(option.id)}>{option.label}</button>
            ))}
          </div>
          {scopeProp ? null : <div className="work-scope-toggle" role="group" aria-label="Cuentas">
            <button type="button" aria-pressed={scope === "sac"} onClick={() => setScope("sac")}>En SAC</button>
            <button type="button" aria-pressed={scope === "all"} onClick={() => setScope("all")}>Todas</button>
          </div>}
          {embedded ? null : <button type="button" className="icon-button" onClick={toggleFullscreen} aria-label={fullscreen ? "Salir de pantalla completa" : "Pantalla completa"} title={fullscreen ? "Salir de pantalla completa" : "Pantalla completa (para un televisor)"}>
            {fullscreen ? <ArrowsIn size={18} weight="bold" aria-hidden="true" /> : <ArrowsOut size={18} weight="bold" aria-hidden="true" />}
          </button>}
        </div>
      </header>

      {error ? <p className="smart-display__error" role="alert">{error}</p> : null}

      <div className="smart-display__kpis">
        <article className="smart-display__kpi">
          <span><CheckCircle size={18} weight="duotone" aria-hidden="true" /> Mensajes respondidos</span>
          <strong>{data ? formatCount(data.answered.total) : "—"}</strong>
          <small>{data ? answeredDetail(data) : "Cargando…"}</small>
        </article>
        <article className="smart-display__kpi">
          <span><ChatsCircle size={18} weight="duotone" aria-hidden="true" /> Mensajes recibidos</span>
          <strong>{data ? formatCount(data.totals.messages) : "—"}</strong>
          <small>{data ? receivedDetail(data.totals) : "Cargando…"}</small>
        </article>
        <article className={`smart-display__kpi smart-display__critical${critical ? " is-alert" : ""}`} aria-live="polite" title="Conversaciones con una palabra de alerta (demanda, funa, estafa…) sin responder, de cualquier fecha, en las cuentas de esta vista. La alerta roja de la barra superior cuenta todas las cuentas que puedes ver.">
          <span><Siren size={18} weight="fill" aria-hidden="true" /> Casos críticos abiertos</span>
          <strong>{data ? formatCount(critical) : "—"}</strong>
          <small>{data ? (critical ? `${formatCount(data.critical.dms)} DMs · ${formatCount(data.critical.comments)} comentarios` : "Sin casos críticos") : "Cargando…"}</small>
        </article>
      </div>

      <div className="smart-display__grid">
        <article className="smart-display__themes" aria-labelledby="smart-display-themes">
          <h3 id="smart-display-themes">Por tema</h3>
          <div className="smart-display__legend" aria-hidden="true">
            <span><i className="is-comments" /> Comentarios</span>
            <span><i className="is-dms" /> DMs</span>
          </div>
          <ul>
            {THEMES.map((theme) => {
              const comments = data?.themes.comments[theme.id] ?? 0;
              const dms = data?.themes.dms[theme.id] ?? 0;
              return (
                <li key={theme.id} className={`smart-display__theme smart-display__theme--${theme.id}`}>
                  <div className="smart-display__theme-copy">
                    <strong>{theme.label}</strong>
                    <small>{theme.hint}</small>
                  </div>
                  <div className="smart-display__bar" aria-hidden="true">
                    <i className="is-comments" style={{ width: `${(comments / maxTheme) * 100}%` }} />
                    <i className="is-dms" style={{ width: `${(dms / maxTheme) * 100}%` }} />
                  </div>
                  <span className="smart-display__theme-count" aria-label={`${comments} comentarios y ${dms} DMs`}>
                    {formatCount(comments + dms)}
                    <small>{formatCount(comments)} · {formatCount(dms)}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        </article>

        <article className="smart-display__accounts" aria-labelledby="smart-display-accounts">
          <h3 id="smart-display-accounts">Cuentas con casos críticos</h3>
          {data && !data.critical.accounts.length ? <p className="smart-display__empty">Ninguna cuenta tiene casos críticos abiertos.</p> : null}
          <ul>
            {data?.critical.accounts.map((row) => (
              <li key={row.accountId}>
                <button type="button" onClick={() => onOpenAccount?.(row.accountId)} title="Abrir sus mensajes directos">
                  <span className="smart-display__avatar" aria-hidden="true">
                    <ProfileAvatar url={`/api/media/brand-picture/${row.brandId}`} initials={initialsOf(row.name)} />
                  </span>
                  <span className="smart-display__account-copy">
                    <strong>{row.name}</strong>
                    <small>{row.triggers.join(", ")} · último {age(row.latestAt, now)}</small>
                  </span>
                  <span className="smart-display__account-counts">
                    {row.dms ? <em><ChatsCircle size={14} weight="bold" aria-hidden="true" /> {row.dms} DM{row.dms === 1 ? "" : "s"}</em> : null}
                    {row.comments ? <em><ChatCircleText size={14} weight="bold" aria-hidden="true" /> {row.comments} coment.</em> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}
