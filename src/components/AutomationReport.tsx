/**
 * Reportes → Automatización (pedido del usuario, diciembre 2026: «contador de automatización para
 * saber cuántos mensajes se envió por marca de manera automática (bot)»). Regla y fuentes en
 * server/automation-counts.ts; mes y marcas son los mismos de Reportes, por día de Chile.
 */
import { useCallback, useEffect, useState } from "react";
import { ChatCircleDots, ChatsCircle, Info, Robot, WarningCircle, WhatsappLogo } from "@phosphor-icons/react";
import { loadAutomationCounts, type AutomationCounts } from "../lib/api";

const formatCount = new Intl.NumberFormat("es-CL").format;

export function AutomationReport({ month, brandIds, reloadKey }: { month: string; brandIds: string[]; reloadKey: number }) {
  const [report, setReport] = useState<AutomationCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const brandKey = brandIds.join(",");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setReport(await loadAutomationCounts(month, brandKey ? brandKey.split(",") : []));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo leer el contador de automatización.");
    } finally {
      setLoading(false);
    }
  }, [month, brandKey]);
  useEffect(() => { void load(); }, [load, reloadKey]);

  const totals = report?.totals;
  const placeholder = loading && !report;
  const value = (count?: number) => (placeholder ? "—" : formatCount(count ?? 0));
  return (
    <div className="automation-report">
      {error ? <p className="reports-error" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{error}</p> : null}

      <div className="kpi-grid reports-kpis" aria-label={`Mensajes automáticos de ${report?.label ?? "el mes"}`}>
        <article className="kpi-card">
          <div className="kpi-card__topline"><span className="kpi-card__icon"><Robot size={21} weight="duotone" aria-hidden="true" /></span></div>
          <p className="kpi-card__value">{value(totals?.total)}</p>
          <h2 className="kpi-card__label">Mensajes automáticos enviados</h2>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__topline"><span className="kpi-card__icon"><ChatCircleDots size={21} weight="duotone" aria-hidden="true" /></span></div>
          <p className="kpi-card__value">{value(totals?.assistant)}</p>
          <h2 className="kpi-card__label">Asistente IA en mensajes directos</h2>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__topline"><span className="kpi-card__icon"><ChatsCircle size={21} weight="duotone" aria-hidden="true" /></span></div>
          <p className="kpi-card__value">{value(totals?.commentDm)}</p>
          <h2 className="kpi-card__label">Respuestas privadas a comentarios</h2>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__topline"><span className="kpi-card__icon"><WhatsappLogo size={21} weight="duotone" aria-hidden="true" /></span></div>
          <p className="kpi-card__value">{value(totals?.talkBot)}</p>
          <h2 className="kpi-card__label">Bot de WiWO Talk</h2>
        </article>
      </div>

      <article className="panel">
        <header className="panel__header">
          <div>
            <h2 className="panel__title">Mensajes automáticos por marca · {report?.label ?? "…"}</h2>
            <p className="panel__description mentions-report__note">
              <Info size={13} weight="bold" aria-hidden="true" />
              Cuenta lo que salió sin que una persona lo escribiera: el Asistente IA (respuestas y avisos), las respuestas privadas a comentarios y el bot de WiWO Talk. No incluye respuestas automáticas configuradas fuera de wiwo.sac en Instagram o Facebook: Metricool no distingue si las escribió una persona.
            </p>
          </div>
        </header>
        <div className="table-scroll">
          <table className="data-table automation-table">
            <thead>
              <tr>
                <th scope="col">Marca</th>
                <th scope="col" className="numeric">Asistente IA</th>
                <th scope="col" className="numeric">Privados a comentarios</th>
                <th scope="col" className="numeric">Bot WiWO Talk</th>
                <th scope="col" className="numeric">Total</th>
                <th scope="col" className="numeric" title="Lo que la IA habría enviado mientras el servidor no permite envíos automáticos. No suma al total.">En práctica</th>
              </tr>
            </thead>
            <tbody>
              {placeholder ? <tr><td colSpan={6} className="reports-muted">Contando mensajes automáticos…</td></tr> : null}
              {report && !report.brands.length ? <tr><td colSpan={6} className="reports-muted">No hay marcas para mostrar.</td></tr> : null}
              {report?.brands.map((row) => (
                <tr key={row.brandId} className={row.total || row.practice ? "" : "is-muted"}>
                  <td className="automation-table__brand">{row.brandName}</td>
                  <td className="numeric">{formatCount(row.assistant)}</td>
                  <td className="numeric">{formatCount(row.commentDm)}</td>
                  <td className="numeric">{formatCount(row.talkBot)}</td>
                  <td className="numeric"><strong>{formatCount(row.total)}</strong></td>
                  <td className="numeric reports-muted">{row.practice ? formatCount(row.practice) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {totals?.practice ? (
          <footer className="panel__footer reports-footnote">
            En práctica: {formatCount(totals.practice)} {totals.practice === 1 ? "mensaje que la IA habría enviado" : "mensajes que la IA habría enviado"} si el servidor permitiera envíos automáticos; no salieron y no suman al total. Días en hora de Chile.
          </footer>
        ) : <footer className="panel__footer reports-footnote">Días en hora de Chile.</footer>}
      </article>
    </div>
  );
}
