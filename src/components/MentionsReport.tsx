/**
 * Reportes → Menciones (pedido del usuario, diciembre 2026): quién mencionó a cada marca en una
 * historia en el mes, cuántas veces y cuándo, para el equipo de marketing. Metricool solo entrega
 * las menciones en historias (sin seguidores ni etiquetas en publicaciones), así que el equipo marca
 * a mano a los influencers y, si quiere, anota sus seguidores. Solo lectura de Metricool.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  At,
  CaretDown,
  FacebookLogo,
  FileXls,
  InstagramLogo,
  MagnifyingGlass,
  PencilSimple,
  Star,
  UsersThree,
  Repeat,
  Info,
  WarningCircle,
} from "@phosphor-icons/react";
import { downloadMentionsExport, initials, loadBrandMentions, saveMentionProfile } from "../lib/api";
import type { BrandMentionPerson, BrandMentionsReport } from "../types";
import { ProfileAvatar } from "./ProfileAvatar";
import { BusyOrb } from "./ThinkingOrb";

type MentionsReportProps = {
  month: string;
  brandIds: string[];
  /** Vuelve a leer cuando cambia (botón Recalcular de Reportes). */
  reloadKey: number;
  canEdit: boolean;
  canExport: boolean;
  onToast: (toast: { tone: "success" | "warning"; title: string; detail: string; sound?: boolean }) => void;
};

const formatCount = new Intl.NumberFormat("es-CL").format;
const formatDate = (value: string) => new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Santiago" }).format(new Date(value));
const formatShortDate = (value: string) => new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", timeZone: "America/Santiago" }).format(new Date(value));
const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;

function relative(value: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60_000));
  if (minutes < 60) return minutes < 1 ? "ahora" : `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return days < 31 ? `hace ${days} días` : formatShortDate(value);
}

function NetworkIcon({ channel }: { channel: string }) {
  const props = { size: 14, weight: "fill" as const, "aria-hidden": true };
  if (channel === "instagram") return <InstagramLogo {...props} />;
  if (channel === "facebook") return <FacebookLogo {...props} />;
  return <At {...props} />;
}

const NETWORK_NAME: Record<string, string> = { instagram: "Instagram", facebook: "Facebook" };

export function MentionsReport({ month, brandIds, reloadKey, canEdit, canExport, onToast }: MentionsReportProps) {
  const [report, setReport] = useState<BrandMentionsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyInfluencers, setOnlyInfluencers] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const brandKey = brandIds.join(",");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setReport(await loadBrandMentions(month, brandKey ? brandKey.split(",") : []));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron leer las menciones.");
    } finally {
      setLoading(false);
    }
  }, [month, brandKey]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const people = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("es-CL").replace(/^@/, "");
    return (report?.people ?? []).filter((person) => (!onlyInfluencers || person.influencer)
      && (!needle || person.name.toLocaleLowerCase("es-CL").includes(needle) || person.handle.toLocaleLowerCase("es-CL").includes(needle)
        || person.brands.some((brand) => brand.brandName.toLocaleLowerCase("es-CL").includes(needle))));
  }, [report, query, onlyInfluencers]);

  async function exportExcel() {
    setExporting(true);
    try {
      await downloadMentionsExport(month, brandKey ? brandKey.split(",") : []);
      onToast({ tone: "success", sound: true, title: "Excel de menciones descargado", detail: report?.label ?? month });
    } catch (cause) {
      onToast({ tone: "warning", title: "No se pudo generar el Excel", detail: cause instanceof Error ? cause.message : "Intenta nuevamente." });
    } finally {
      setExporting(false);
    }
  }

  const totals = report?.totals;
  const placeholder = loading && !report;
  return (
    <div className="mentions-report">
      {error ? <p className="reports-error" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{error}</p> : null}

      <div className="kpi-grid reports-kpis" aria-label={`Menciones de ${report?.label ?? "el mes"}`}>
        <article className="kpi-card">
          <div className="kpi-card__topline"><span className="kpi-card__icon"><At size={21} weight="duotone" aria-hidden="true" /></span></div>
          <p className="kpi-card__value">{placeholder ? "—" : formatCount(totals?.mentions ?? 0)}</p>
          <h2 className="kpi-card__label">Menciones en historias</h2>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__topline"><span className="kpi-card__icon"><UsersThree size={21} weight="duotone" aria-hidden="true" /></span></div>
          <p className="kpi-card__value">{placeholder ? "—" : formatCount(totals?.people ?? 0)}</p>
          <h2 className="kpi-card__label">Personas que mencionan</h2>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__topline"><span className="kpi-card__icon"><Repeat size={21} weight="duotone" aria-hidden="true" /></span></div>
          <p className="kpi-card__value">{placeholder ? "—" : formatCount(totals?.recurring ?? 0)}</p>
          <h2 className="kpi-card__label">Mencionan más de una vez</h2>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__topline"><span className="kpi-card__icon"><Star size={21} weight="duotone" aria-hidden="true" /></span></div>
          <p className="kpi-card__value">{placeholder ? "—" : formatCount(totals?.influencers ?? 0)}</p>
          <h2 className="kpi-card__label">Influencers marcados</h2>
        </article>
      </div>

      <article className="panel">
        <header className="panel__header mentions-report__header">
          <div>
            <h2 className="panel__title">Quién mencionó a las marcas · {report?.label ?? "…"}</h2>
            <p className="panel__description mentions-report__note">
              <Info size={13} weight="bold" aria-hidden="true" />
              Metricool entrega solo las menciones en historias de Instagram y Facebook: no trae seguidores ni etiquetas en publicaciones. {canEdit ? "Marca a los influencers y anota sus seguidores a mano." : ""}
            </p>
          </div>
          <div className="mentions-report__tools">
            <label className="search-field">
              <span className="sr-only">Buscar persona o marca</span>
              <MagnifyingGlass className="search-field__icon" size={18} aria-hidden="true" />
              <input className="search-field__input" type="search" value={query} placeholder="Buscar persona o marca" onChange={(event) => setQuery(event.target.value)} />
            </label>
            <div className="cdm-segmented cdm-segmented--small" role="radiogroup" aria-label="Personas">
              <button type="button" role="radio" aria-checked={!onlyInfluencers} className={!onlyInfluencers ? "is-active" : ""} onClick={() => setOnlyInfluencers(false)}>Todas</button>
              <button type="button" role="radio" aria-checked={onlyInfluencers} className={onlyInfluencers ? "is-active" : ""} onClick={() => setOnlyInfluencers(true)}>
                Influencers <small>{formatCount(totals?.influencers ?? 0)}</small>
              </button>
            </div>
            {canExport ? (
              <button className="button button--primary" type="button" onClick={() => void exportExcel()} disabled={!report || exporting}>
                {exporting ? <BusyOrb /> : <FileXls size={17} weight="bold" aria-hidden="true" />}
                {exporting ? "Generando…" : "Excel de menciones"}
              </button>
            ) : null}
          </div>
        </header>
        <div className="table-scroll">
          <table className="data-table mentions-table">
            <thead>
              <tr>
                <th scope="col">Persona</th>
                <th scope="col">Marcas</th>
                <th scope="col" className="numeric">Menciones</th>
                <th scope="col">Última</th>
                <th scope="col" className="numeric">Seguidores</th>
                <th scope="col"><span className="sr-only">Detalle</span></th>
              </tr>
            </thead>
            <tbody>
              {placeholder ? <tr><td colSpan={6} className="reports-muted">Leyendo las menciones…</td></tr> : null}
              {report && !people.length ? (
                <tr><td colSpan={6} className="reports-muted">
                  {report.people.length ? "Nadie coincide con la búsqueda." : `Nadie mencionó a estas marcas en una historia en ${report.label}.`}
                </td></tr>
              ) : null}
              {people.map((person) => (
                <MentionRow
                  key={person.personKey}
                  person={person}
                  open={openKey === person.personKey}
                  onToggle={() => setOpenKey((current) => current === person.personKey ? null : person.personKey)}
                  canEdit={canEdit}
                  onSaved={(message) => { onToast({ tone: "success", title: "Guardado", detail: message }); void load(); }}
                  onError={(message) => onToast({ tone: "warning", title: "No se pudo guardar", detail: message })}
                />
              ))}
            </tbody>
          </table>
        </div>
        {report?.byBrand.length ? (
          <footer className="panel__footer reports-footnote">
            {report.byBrand.map((brand) => `${brand.brandName}: ${formatCount(brand.mentions)} ${brand.mentions === 1 ? "mención" : "menciones"} de ${formatCount(brand.people)} ${brand.people === 1 ? "persona" : "personas"}`).join(" · ")}. Días en hora de Chile.
          </footer>
        ) : null}
      </article>
    </div>
  );
}

function MentionRow({ person, open, onToggle, canEdit, onSaved, onError }: {
  person: BrandMentionPerson;
  open: boolean;
  onToggle: () => void;
  canEdit: boolean;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [influencer, setInfluencer] = useState(person.influencer);
  const [followers, setFollowers] = useState(person.followers !== undefined ? String(person.followers) : "");
  const [note, setNote] = useState(person.note ?? "");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setInfluencer(person.influencer);
    setFollowers(person.followers !== undefined ? String(person.followers) : "");
    setNote(person.note ?? "");
  }, [person]);
  const followersValue = followers.replace(/[.\s]/g, "");
  const followersValid = !followersValue || /^\d{1,10}$/.test(followersValue);
  const dirty = influencer !== person.influencer
    || (followersValue ? Number(followersValue) : undefined) !== person.followers
    || note.trim() !== (person.note ?? "");
  const detailId = `mention-detail-${person.personKey}`;

  async function save() {
    if (!followersValid) return;
    setSaving(true);
    try {
      await saveMentionProfile({
        personKey: person.personKey,
        influencer,
        followers: followersValue ? Number(followersValue) : null,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onSaved(influencer ? `${person.name} quedó marcado como influencer.` : `Datos de ${person.name} actualizados.`);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Intenta nuevamente.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <tr className={`data-table__row mentions-row${open ? " is-open" : ""}`}>
        <td>
          <button className="reports-brand reports-brand--with-avatar" type="button" onClick={onToggle} aria-expanded={open} aria-controls={detailId}>
            <span className="brand-avatar brand-avatar--small" aria-hidden="true">
              <ProfileAvatar url={person.avatarUrl} initials={initials(person.name)} />
            </span>
            <span className="reports-brand__copy">
              <strong>
                {person.name}
                {person.influencer ? <span className="mentions-badge" title="Marcado como influencer por el equipo"><Star size={11} weight="fill" aria-hidden="true" />Influencer</span> : null}
              </strong>
              <small><NetworkIcon channel={person.channel} /> {person.handle && person.handle !== person.name ? `@${person.handle}` : NETWORK_NAME[person.channel] ?? person.channel}</small>
            </span>
          </button>
        </td>
        <td>
          <span className="mentions-brands">
            {person.brands.map((brand) => <span key={brand.brandId} className="mentions-chip">{brand.brandName}{person.brands.length > 1 ? ` · ${brand.count}` : ""}</span>)}
          </span>
        </td>
        <td className="numeric">
          <strong>{formatCount(person.count)}</strong>
          <small className="reports-noise" title={`Primera mención guardada: ${formatDate(person.historicFirstAt)}`}>
            {person.historicCount > person.count ? `${formatCount(person.historicCount)} en total` : "todas este mes"}
          </small>
        </td>
        <td><span title={formatDate(person.lastAt)}>{relative(person.lastAt)}</span></td>
        <td className="numeric">{person.followers !== undefined ? formatCount(person.followers) : <span className="reports-muted" title="Metricool no entrega los seguidores; el equipo puede anotarlos.">Sin dato</span>}</td>
        <td className="mentions-row__action">
          <button className="icon-button" type="button" onClick={onToggle} aria-expanded={open} aria-controls={detailId} aria-label={open ? `Cerrar detalle de ${person.name}` : canEdit ? `Ver y editar ${person.name}` : `Ver menciones de ${person.name}`} title={canEdit ? "Ver menciones y marcar influencer" : "Ver menciones"}>
            {canEdit && !open ? <PencilSimple size={16} weight="bold" aria-hidden="true" /> : <CaretDown size={16} weight="bold" aria-hidden="true" className={open ? "is-flipped" : undefined} />}
          </button>
        </td>
      </tr>
      {open ? (
        <tr className="mentions-detail-row" id={detailId}>
          <td colSpan={6}>
            <div className="mentions-detail">
              <section aria-label={`Menciones de ${person.name}`}>
                <h3 className="panel-kicker">Menciones del mes</h3>
                <ul className="mentions-list">
                  {person.mentions.map((item) => {
                    const fresh = Date.now() - Date.parse(item.at) < STORY_LIFETIME_MS;
                    const brandName = person.brands.find((brand) => brand.brandId === item.brandId)?.brandName ?? "";
                    return (
                      <li key={item.id}>
                        <span>{formatDate(item.at)}</span>
                        <span className="reports-muted">{brandName}</span>
                        {item.storyUrl && fresh
                          ? <a href={item.storyUrl} target="_blank" rel="noreferrer noopener">Ver historia</a>
                          : <span className="reports-muted" title="Meta borra las historias a las 24 horas.">Historia vencida</span>}
                      </li>
                    );
                  })}
                </ul>
                {person.count > person.mentions.length ? <p className="reports-footnote">Se muestran las {person.mentions.length} más recientes; el Excel trae todas.</p> : null}
              </section>
              {canEdit ? (
                <section className="mentions-editor" aria-label={`Marca de ${person.name}`}>
                  <h3 className="panel-kicker">Para marketing</h3>
                  <label className="mentions-editor__check">
                    <input type="checkbox" checked={influencer} onChange={(event) => setInfluencer(event.target.checked)} />
                    Es influencer
                  </label>
                  <label className="filter-field">
                    <span className="filter-field__label">Seguidores (a mano)</span>
                    <input inputMode="numeric" value={followers} placeholder="Sin dato" aria-invalid={!followersValid} onChange={(event) => setFollowers(event.target.value)} />
                  </label>
                  <label className="filter-field">
                    <span className="filter-field__label">Nota</span>
                    <input value={note} maxLength={200} placeholder="Ej.: colaboró en la campaña de verano" onChange={(event) => setNote(event.target.value)} />
                  </label>
                  {!followersValid ? <p className="reports-error" role="alert">Escribe solo números en seguidores.</p> : null}
                  <div className="mentions-editor__actions">
                    <button className="button button--primary" type="button" onClick={() => void save()} disabled={!dirty || saving || !followersValid}>
                      {saving ? <BusyOrb /> : null}
                      {saving ? "Guardando…" : "Guardar"}
                    </button>
                  </div>
                </section>
              ) : null}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
