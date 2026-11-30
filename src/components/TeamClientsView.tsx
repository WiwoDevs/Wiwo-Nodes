/**
 * Clientes por persona (supervisores; pedido del usuario, noviembre 2026): ocultar a alguien del
 * equipo los chats de ciertos clientes. Solo cambia lo que esa persona ve: la sincronización, los
 * casos y los reportes siguen igual para el resto. Un supervisor edita a agentes y lectores, y solo
 * los clientes que él mismo ve. Los admins lo hacen desde Usuarios y roles → persona.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowClockwise, EyeSlash, MagnifyingGlass, WarningCircle } from "@phosphor-icons/react";
import { getTeamClientVisibility, setTeamHiddenBrands, type TeamClientPerson, type TeamClientVisibility } from "../lib/api";
import { BusyOrb } from "./ThinkingOrb";
import { confirmAction } from "../lib/confirm";

type Toast = { tone: "success" | "warning"; title: string; detail: string; sound?: boolean };

function sameSet(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}

function initials(person: TeamClientPerson): string {
  const source = person.name || person.email;
  return source.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("");
}

function when(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" });
}

export function TeamClientsView({ onToast }: { onToast: (toast: Toast) => void }) {
  const [data, setData] = useState<TeamClientVisibility | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  const [personQuery, setPersonQuery] = useState("");
  const [brandQuery, setBrandQuery] = useState("");
  const [draft, setDraft] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setData(await getTeamClientVisibility());
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "No se pudo cargar el equipo.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const people = data?.people ?? [];
  const brands = data?.brands ?? [];
  const selected = people.find((person) => person.email === selectedEmail) ?? null;
  const saved = useMemo(() => selected?.hiddenBrandIds ?? [], [selected]);
  useEffect(() => { setDraft(saved); }, [saved]);

  const visiblePeople = useMemo(() => {
    const term = personQuery.trim().toLocaleLowerCase("es-CL");
    return term ? people.filter((person) => `${person.name ?? ""} ${person.email}`.toLocaleLowerCase("es-CL").includes(term)) : people;
  }, [people, personQuery]);
  const visibleBrands = useMemo(() => {
    const term = brandQuery.trim().toLocaleLowerCase("es-CL");
    return term ? brands.filter((brand) => `${brand.name} ${brand.handle ?? ""}`.toLocaleLowerCase("es-CL").includes(term)) : brands;
  }, [brandQuery, brands]);
  const dirty = Boolean(selected) && !sameSet(draft, saved);

  async function choose(email: string) {
    if (email === selectedEmail) return;
    if (dirty && !(await confirmAction({
      title: "¿Descartar los cambios sin guardar?",
      message: `Los clientes que marcaste para ${selected?.name || selected?.email} no se guardaron.`,
      confirmLabel: "Descartar",
      tone: "danger",
    }))) return;
    setSelectedEmail(email);
    setBrandQuery("");
  }

  async function save() {
    if (!selected) return;
    setSaving(true);
    try {
      setData(await setTeamHiddenBrands(selected.email, draft));
      const who = selected.name || selected.email;
      onToast({
        tone: "success",
        title: draft.length ? "Clientes ocultos actualizados" : "Ve todos los clientes",
        detail: draft.length
          ? `${who} deja de ver ${draft.length} cliente${draft.length === 1 ? "" : "s"} en su siguiente acción. Sus datos siguen contando en los reportes.`
          : `${who} vuelve a ver todos tus clientes en su siguiente acción.`,
      });
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo guardar", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="app-view users-roles-view team-clients-view" aria-labelledby="team-clients-title">
      <header className="view-header">
        <div className="view-header__copy">
          <p className="view-header__eyebrow">Sistema</p>
          <h1 id="team-clients-title" className="view-header__title">Clientes por persona</h1>
          <p className="view-header__description">
            Oculta a alguien de tu equipo los chats de ciertos clientes. Esos clientes desaparecen de su bandeja, Inicio, Clientes y Reportes; la sincronización sigue y sus datos cuentan igual en los reportes. No se borra nada.
          </p>
        </div>
        <div className="view-header__actions">
          <button className="button button--secondary" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? <BusyOrb /> : <ArrowClockwise size={16} aria-hidden="true" />}
            Actualizar
          </button>
        </div>
      </header>

      {loadError ? <p className="users-roles-notice" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{loadError}</p> : null}

      <div className="team-clients-layout">
        <article className="panel users-roles-panel" aria-labelledby="team-clients-people-title">
          <header className="panel__header">
            <div>
              <h2 id="team-clients-people-title" className="panel__title">Equipo</h2>
              <p className="panel__description">
                {data?.canManageAll ? "Todas las personas que no son admin." : "Agentes y lectores. Los supervisores y admins los ajusta un admin."}
              </p>
            </div>
            <label className="users-roles-search">
              <MagnifyingGlass size={15} aria-hidden="true" />
              <input type="search" value={personQuery} onChange={(event) => setPersonQuery(event.target.value)} placeholder="Buscar por nombre o correo" aria-label="Buscar personas" />
            </label>
          </header>
          {loading && !people.length ? <p className="users-roles-empty">Cargando equipo…</p> : null}
          {!loading && !visiblePeople.length ? (
            <p className="users-roles-empty">{personQuery ? "Nadie coincide con la búsqueda." : "No hay personas a las que puedas ocultar clientes."}</p>
          ) : null}
          <ul className="users-roles-list" aria-label="Personas">
            {visiblePeople.map((person) => {
              const lastSignIn = when(person.lastSignInAt);
              return (
                <li key={person.email} className={`users-roles-row${person.email === selectedEmail ? " is-selected" : ""}`}>
                  <span className="users-roles-avatar users-roles-avatar--agent" aria-hidden="true">{initials(person)}</span>
                  <button
                    type="button"
                    className="users-roles-person"
                    aria-pressed={person.email === selectedEmail}
                    onClick={() => void choose(person.email)}
                    disabled={saving}
                  >
                    <strong>{person.name || person.email}</strong>
                    {person.name ? <span className="users-roles-email">{person.email}</span> : null}
                    <span className="users-roles-meta">
                      <span className="users-roles-chip">{person.roleName}</span>
                      {person.hiddenBrandIds.length ? (
                        <span className="users-roles-chip users-roles-chip--personal">
                          <EyeSlash size={11} weight="bold" aria-hidden="true" /> {person.hiddenBrandIds.length} cliente{person.hiddenBrandIds.length === 1 ? "" : "s"} oculto{person.hiddenBrandIds.length === 1 ? "" : "s"}
                        </span>
                      ) : <span className="users-roles-last">Ve todos tus clientes</span>}
                      <span className="users-roles-last">{lastSignIn ? `Último ingreso ${lastSignIn}` : "Aún no ingresa"}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </article>

        <article className="panel team-clients-editor" aria-labelledby="team-clients-editor-title">
          {selected ? (
            <section className="users-roles-brands" aria-labelledby="team-clients-editor-title">
              <h2 id="team-clients-editor-title" className="panel__title">Clientes que ve {selected.name || selected.email}</h2>
              <p className="users-roles-drawer__hint">
                Desmarca los clientes que no debe ver. Rige en su siguiente acción.
                {selected.hiddenBrandsUpdatedBy ? ` Último cambio por ${selected.hiddenBrandsUpdatedBy}${when(selected.hiddenBrandsUpdatedAt) ? ` (${when(selected.hiddenBrandsUpdatedAt)})` : ""}.` : ""}
              </p>
              <div className="users-roles-brands__tools">
                <label className="users-roles-brands__search">
                  <span className="sr-only">Buscar cliente</span>
                  <input type="search" value={brandQuery} onChange={(event) => setBrandQuery(event.target.value)} placeholder="Buscar cliente" disabled={saving} />
                </label>
                <span className="users-roles-brands__count">Ve {brands.length - draft.length} de {brands.length}</span>
                <button type="button" className="users-roles-reset" disabled={saving || !draft.length} onClick={() => setDraft([])}>Todos</button>
              </div>
              <div className="users-roles-brands__list" role="group" aria-label={`Clientes visibles para ${selected.name || selected.email}`}>
                {visibleBrands.map((brand) => {
                  const visible = !draft.includes(brand.id);
                  return (
                    <label key={brand.id} className={`users-roles-brand${visible ? " is-on" : ""}`}>
                      <input
                        type="checkbox"
                        checked={visible}
                        disabled={saving}
                        onChange={() => setDraft((current) => current.includes(brand.id) ? current.filter((id) => id !== brand.id) : [...current, brand.id])}
                      />
                      <span><strong>{brand.name}</strong>{brand.handle ? <small>{brand.handle}</small> : null}</span>
                    </label>
                  );
                })}
                {!visibleBrands.length ? <p className="users-roles-drawer__hint">Ningún cliente coincide.</p> : null}
              </div>
              {dirty ? (
                <div className="users-roles-brands__actions">
                  <button className="button button--secondary" type="button" disabled={saving} onClick={() => setDraft(saved)}>Descartar</button>
                  <button className="button button--primary" type="button" disabled={saving} onClick={() => void save()}>
                    {saving ? <BusyOrb /> : null}
                    {saving ? "Guardando…" : "Guardar clientes"}
                  </button>
                </div>
              ) : null}
            </section>
          ) : (
            <div className="team-clients-empty">
              <EyeSlash size={28} aria-hidden="true" />
              <h2 id="team-clients-editor-title" className="panel__title">Elige una persona</h2>
              <p className="users-roles-drawer__hint">Verás la lista de clientes y podrás desmarcar los que no debe ver.</p>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}
