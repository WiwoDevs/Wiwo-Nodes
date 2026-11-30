import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react";
import {
  loadWiwoTalkAgency,
  loadWiwoTalkAgencyLocations,
  removeWiwoTalkAgency,
  saveWiwoTalkAgency,
  type WiwoTalkAgencyLocation,
  type WiwoTalkAgencyView,
} from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { BusyOrb } from "./ThinkingOrb";

export interface WiwoTalkAgencyListProps {
  /** Cambia cuando se crea o quita una conexión: la lista vuelve a marcar cuáles están conectadas. */
  refreshKey: number;
  /** Abre el formulario de conexión con el nombre y el Location ID de la subcuenta ya puestos. */
  onConnect: (location: WiwoTalkAgencyLocation) => void;
  onNotify: (tone: "success" | "warning", title: string, detail?: string) => void;
}

/**
 * Subcuentas de la agencia de WiWO Talk, para conectarlas una a una sin buscar cada Location ID.
 * Usa un token de integración privada de la AGENCIA con solo `locations.readonly`: lista nombres y
 * Location ID, pero no da acceso a conversaciones (cada subcuenta se conecta con su propio token).
 */
export function WiwoTalkAgencyList({ refreshKey, onConnect, onNotify }: WiwoTalkAgencyListProps) {
  const [agency, setAgency] = useState<WiwoTalkAgencyView | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [locations, setLocations] = useState<WiwoTalkAgencyLocation[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [onlyPending, setOnlyPending] = useState(true);
  // El aviso cambia en cada render del panel: se lee por referencia para no recargar en bucle.
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  useEffect(() => {
    void loadWiwoTalkAgency().then(setAgency).catch(() => setAgency(null));
  }, []);

  const loadLocations = useCallback(async () => {
    setLoading(true);
    try {
      setLocations(await loadWiwoTalkAgencyLocations());
    } catch (error) {
      notifyRef.current("warning", "No se pudieron leer las subcuentas", error instanceof Error ? error.message : undefined);
    } finally {
      setLoading(false);
    }
  }, []);

  // Con el token guardado, la lista se carga sola y se vuelve a marcar al conectar o quitar.
  useEffect(() => {
    if (agency) void loadLocations();
  }, [agency, refreshKey, loadLocations]);

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (!token.trim()) return;
    setSaving(true);
    try {
      setAgency(await saveWiwoTalkAgency({ ...(companyId.trim() ? { companyId: companyId.trim() } : {}), token: token.trim() }));
      setEditing(false);
      setToken("");
      onNotify("success", "Token de la agencia guardado", "Se guarda cifrado y solo sirve para listar las subcuentas.");
    } catch (error) {
      onNotify("warning", "No se pudo guardar el token de la agencia", error instanceof Error ? error.message : undefined);
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove() {
    const accepted = await confirmAction({
      title: "¿Quitar el token de la agencia?",
      message: "wiwo.sac deja de listar las subcuentas. Las subcuentas ya conectadas siguen funcionando.",
      confirmLabel: "Quitar",
      tone: "danger",
    });
    if (!accepted) return;
    await removeWiwoTalkAgency().catch(() => undefined);
    setAgency(null);
    setLocations(null);
  }

  const visible = useMemo(() => {
    const term = query.trim().toLocaleLowerCase("es-CL");
    return (locations ?? []).filter((location) =>
      (!onlyPending || !location.connectionId)
      && (!term || location.name.toLocaleLowerCase("es-CL").includes(term) || location.id.toLowerCase().includes(term)));
  }, [locations, onlyPending, query]);
  const connectedCount = (locations ?? []).filter((location) => location.connectionId).length;

  if (agency === undefined) return null;

  return (
    <section className="wiwo-talk-agency" aria-labelledby="wiwo-talk-agency-title">
      <header className="wiwo-talk-agency__head">
        <div>
          <h3 id="wiwo-talk-agency-title">Subcuentas de la agencia</h3>
          <p>
            Lista las subcuentas de Boost con su Location ID para conectarlas sin buscarlo. Cada una se conecta
            con su propio token: el de la agencia solo sirve para listarlas.
          </p>
        </div>
        {agency && !editing ? (
          <div className="wiwo-talk-agency__token">
            <small>Token de agencia …{agency.tokenHint}</small>
            <button className="button button--secondary" type="button" onClick={() => { setEditing(true); setCompanyId(agency.companyId); }}>Cambiar</button>
            <button className="button button--secondary" type="button" onClick={() => void handleRemove()}>Quitar</button>
          </div>
        ) : null}
      </header>

      {!agency || editing ? (
        <form className="wiwo-talk__token" onSubmit={(event) => void handleSave(event)} autoComplete="off">
          <label className="form-field">
            <span>Company ID de la agencia (opcional)</span>
            <input
              value={companyId}
              onChange={(event) => setCompanyId(event.target.value)}
              spellCheck={false}
              placeholder="Déjalo vacío: se detecta de una subcuenta ya conectada"
              disabled={saving}
            />
            <small>Boost no lo muestra en pantalla. Si ya conectaste una subcuenta (por ejemplo MG Motor), wiwo.sac lo obtiene solo.</small>
          </label>
          <label className="form-field">
            <span>Token de integración privada de la agencia</span>
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="pit-… (solo con el permiso View Locations)"
              required
              disabled={saving}
            />
            <small>Créalo en la vista de agencia → Settings → Private Integrations, marcando solo «View Locations». Se guarda cifrado.</small>
          </label>
          <div className="metricool-import__actions">
            {editing ? <button className="button button--secondary" type="button" onClick={() => setEditing(false)} disabled={saving}>Cancelar</button> : null}
            <button className="button button--primary" type="submit" disabled={saving || !token.trim()}>
              {saving ? <BusyOrb /> : null} {saving ? "Comprobando…" : "Guardar y listar subcuentas"}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="wiwo-talk-agency__tools">
            <label className="wiwo-talk-agency__search">
              <MagnifyingGlass size={15} aria-hidden="true" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar subcuenta o Location ID" aria-label="Buscar subcuenta" />
            </label>
            <label className="wiwo-talk-agency__check">
              <input type="checkbox" checked={onlyPending} onChange={(event) => setOnlyPending(event.target.checked)} />
              Solo sin conectar
            </label>
            <small>{locations ? `${locations.length} subcuentas · ${connectedCount} conectadas` : ""}</small>
          </div>
          {loading && !locations ? <p className="metricool-import__loading"><BusyOrb /> Leyendo subcuentas…</p> : null}
          {locations ? (
            <ul className="wiwo-talk-agency__list">
              {visible.length === 0 ? <li className="whatsapp-lines__empty">No hay subcuentas que coincidan.</li> : visible.map((location) => (
                <li key={location.id}>
                  <span className="wiwo-talk-agency__name">
                    <strong>{location.name}</strong>
                    <small>{location.id}</small>
                  </span>
                  {location.connectionId ? (
                    <span className="whatsapp-line__status whatsapp-line__status--ok">Conectada · {location.connectionLabel}</span>
                  ) : (
                    <button className="button button--secondary" type="button" onClick={() => onConnect(location)}>Conectar</button>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
