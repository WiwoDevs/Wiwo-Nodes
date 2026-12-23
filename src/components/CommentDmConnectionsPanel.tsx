/**
 * Configuración → Integraciones → «Instagram · Respuesta privada»: cada marca de Instagram/Facebook
 * con su conexión a la subcuenta de WiWO Talk (Boost) para responder comentarios por privado
 * (pedido del usuario, diciembre 2026: la conexión también vive en Configuración). Solo admins.
 * Qué publicaciones y con qué oferta se elige en Operación SAC → Comentarios a DM.
 */
import { useEffect, useMemo, useState } from "react";
import { CaretDown, InstagramLogo, MagnifyingGlass, X } from "@phosphor-icons/react";
import { listCommentDmConnections, type CommentDmBrandConnection, type CommentDmConnectionView } from "../lib/api";
import { CommentDmConnectionCard } from "./CommentDmConnectionCard";
import { BusyOrb } from "./ThinkingOrb";

export function CommentDmConnectionsPanel({
  onClose,
  onChanged,
  onNotify,
}: {
  onClose: () => void;
  onChanged?: () => void;
  onNotify: (tone: "success" | "warning", title: string, detail?: string) => void;
}) {
  const [brands, setBrands] = useState<CommentDmBrandConnection[] | null>(null);
  const [sendsAllowed, setSendsAllowed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    listCommentDmConnections()
      .then((value) => { if (!cancelled) { setBrands(value.brands); setSendsAllowed(value.sendsAllowed); } })
      .catch((error: unknown) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : "No se pudieron leer las conexiones."); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("es-CL");
    const list = (brands ?? []).filter((brand) => !needle || brand.brandName.toLocaleLowerCase("es-CL").includes(needle));
    // Conectadas primero, luego por nombre.
    return list.sort((a, b) => Number(Boolean(b.connection)) - Number(Boolean(a.connection)) || a.brandName.localeCompare(b.brandName, "es"));
  }, [brands, query]);
  const connected = (brands ?? []).filter((brand) => brand.connection).length;

  function setConnection(brandId: string, connection: CommentDmConnectionView | null) {
    setBrands((current) => current?.map((brand) => (brand.brandId === brandId ? { ...brand, connection } : brand)) ?? current);
    onChanged?.();
  }

  return (
    <div className="account-credentials-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="account-credentials-panel whatsapp-lines comment-dm-connections" role="dialog" aria-modal="true" aria-labelledby="comment-dm-connections-title">
        <header>
          <span className="account-credentials-panel__icon">
            <InstagramLogo size={20} weight="fill" aria-hidden="true" />
          </span>
          <div>
            <p className="view-header__eyebrow">Solo admins</p>
            <h2 id="comment-dm-connections-title">Instagram · Respuesta privada a comentarios</h2>
            <p>Conecta la subcuenta de WiWO Talk (Boost) de cada marca para que la IA responda por mensaje privado a quien comenta. Las publicaciones y la oferta se eligen en Operación SAC → Comentarios a DM.</p>
          </div>
          <button className="icon-button" type="button" aria-label="Cerrar conexiones de Instagram" onClick={onClose}>
            <X size={16} weight="bold" aria-hidden="true" />
          </button>
        </header>

        {brands ? (
          <p className="comment-dm-connections__summary">
            {connected} de {brands.length} marcas conectadas · {sendsAllowed ? "el servidor permite el envío" : "modo práctica: el servidor tiene apagados los envíos automáticos"}
          </p>
        ) : null}
        {loadError ? <p className="metricool-import__notice metricool-import__notice--error" role="alert">{loadError}</p> : null}
        {!brands && !loadError ? <p className="metricool-import__loading"><BusyOrb /> Cargando marcas…</p> : null}

        {brands && brands.length > 6 ? (
          <label className="search-field comment-dm-connections__search">
            <MagnifyingGlass className="search-field__icon" size={16} aria-hidden="true" />
            <input className="search-field__input" type="search" value={query} placeholder="Buscar marca" aria-label="Buscar marca" onChange={(event) => setQuery(event.target.value)} />
          </label>
        ) : null}

        {brands ? (
          <ul className="comment-dm-connections__list">
            {visible.map((brand) => {
              const expanded = open === brand.brandId;
              const status = brand.connection
                ? brand.connection.status === "error" ? "Requiere atención" : brand.connection.lastWebhookAt ? "Conectada" : "Conectada · falta el workflow"
                : "Sin conectar";
              const tone = brand.connection ? (brand.connection.status === "error" || !brand.connection.lastWebhookAt ? "warn" : "ok") : "off";
              return (
                <li key={brand.brandId} className={`comment-dm-connections__item${expanded ? " is-open" : ""}`}>
                  <button type="button" className="comment-dm-connections__row" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : brand.brandId)}>
                    <strong>{brand.brandName}</strong>
                    <span className={`comment-dm-connections__status comment-dm-connections__status--${tone}`}>{status}</span>
                    <CaretDown size={14} weight="bold" aria-hidden="true" />
                  </button>
                  {expanded ? (
                    <div className="comment-dm-connections__body">
                      {brand.photoAccess === "missing_permission" ? (
                        <p className="metricool-import__notice">
                          <span>Faltan fotos de quienes escriben por Instagram. En Boost → Configuración → Integraciones privadas, edita la integración de esta marca y agrega el permiso <code>conversations/message.readonly</code>.</span>
                        </p>
                      ) : null}
                      <CommentDmConnectionCard
                        brandId={brand.brandId}
                        brandName={brand.brandName}
                        connection={brand.connection}
                        isAdmin
                        onConnection={(connection) => setConnection(brand.brandId, connection)}
                        onToast={(toast) => onNotify(toast.tone, toast.title, toast.detail)}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
            {!visible.length ? <li className="whatsapp-lines__empty">{brands.length ? "Ninguna marca coincide." : "No hay marcas con Instagram o Facebook."}</li> : null}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
