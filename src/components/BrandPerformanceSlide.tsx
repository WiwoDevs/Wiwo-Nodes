/**
 * «Rendimiento por marca» como vista del Dashboard (pedido del usuario, diciembre 2026: se quitó
 * Resumen SAC del menú «para reducir cantidad de cosas» y su tabla pasó al Dashboard). Muestra, por
 * cliente y sobre todo el historial (`GET /api/stats`), los mensajes, los pendientes, cuántos
 * respondió el equipo y su tiempo de respuesta habitual, con la foto de cada cliente.
 */
import { formatMinutes } from "../lib/duration";
import type { BrandPerformance } from "../types";
import { ProfileAvatar } from "./ProfileAvatar";

const formatInteger = new Intl.NumberFormat("es-CL");

export function BrandPerformanceSlide({
  brands,
  onSelectBrand,
}: {
  brands: BrandPerformance[];
  /** Abre el cliente en Clientes (solo si la persona puede verlo). */
  onSelectBrand?: (accountId: string) => void;
}) {
  const rows = [...brands].sort((a, b) => b.totalInteractions - a.totalInteractions || a.brandName.localeCompare(b.brandName, "es"));

  return (
    <section className="panel brand-performance-slide" aria-labelledby="brand-performance-title">
      <header className="brand-performance-slide__header">
        <p className="brand-performance-slide__eyebrow">Todo el historial</p>
        <h2 id="brand-performance-title">Rendimiento por marca</h2>
      </header>
      {rows.length ? (
        <div className="table-scroll brand-performance-slide__scroll" tabIndex={0} aria-label="Tabla de rendimiento por marca">
          <table className="data-table performance-table">
            <caption className="sr-only">Mensajes recibidos, sin responder, respondidas y tiempo de respuesta por marca</caption>
            <thead>
              <tr>
                <th scope="col">Marca</th>
                <th scope="col" title="Mensajes recibidos de clientes en todo el historial (sin lo que envió la cuenta ni lo cargado a mano), como en Clientes">Recibidos</th>
                <th scope="col" title="Mensajes sin responder de cualquier fecha, también fuera de plazo y en revisión humana; por eso es mayor que «Por responder» del Inicio">Sin responder</th>
                <th scope="col" title="Mensajes recibidos que ya tienen respuesta">Respondidas</th>
                <th scope="col" title="Mediana entre el mensaje del cliente y la respuesta del equipo">Tiempo de respuesta</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((brand) => {
                const identity = (
                  <>
                    <span className="brand-avatar" aria-hidden="true">
                      <ProfileAvatar url={`/api/media/brand-picture/${brand.brandId}`} initials={brand.initials} />
                    </span>
                    <span className="brand-cell__copy">
                      <strong>{brand.brandName}</strong>
                      <small>{brand.handle}</small>
                    </span>
                  </>
                );
                return (
                  <tr key={brand.accountId}>
                    <td>
                      {onSelectBrand ? (
                        <button
                          className="brand-cell brand-cell--button"
                          type="button"
                          onClick={() => onSelectBrand(brand.accountId)}
                          aria-label={`Abrir cliente ${brand.brandName}`}
                        >
                          {identity}
                        </button>
                      ) : (
                        <span className="brand-cell">{identity}</span>
                      )}
                    </td>
                    <td>
                      <strong className="numeric-value">{formatInteger.format(brand.totalInteractions)}</strong>
                      <small className="cell-detail">
                        {[
                          brand.directMessages ? `${formatInteger.format(brand.directMessages)} DMs` : null,
                          brand.comments ? `${formatInteger.format(brand.comments)} comentarios` : null,
                          brand.reviews ? `${formatInteger.format(brand.reviews)} reseñas` : null,
                        ].filter(Boolean).join(", ") || "Sin mensajes"}
                      </small>
                    </td>
                    <td>
                      <span className={brand.pending > 30 ? "numeric-value numeric-value--warning" : "numeric-value"}>
                        {formatInteger.format(brand.pending)}
                      </span>
                    </td>
                    <td>
                      {brand.totalInteractions ? (
                        <span className="numeric-value">{brand.automaticResponseRate}%</span>
                      ) : (
                        <span className="cell-detail">Sin datos</span>
                      )}
                    </td>
                    <td>
                      {brand.medianResponseMinutes === null ? (
                        <span className="cell-detail">Sin respuestas</span>
                      ) : (
                        <>
                          <span className="numeric-value">{formatMinutes(brand.medianResponseMinutes)}</span>
                          {brand.businessMedianResponseMinutes !== null && brand.businessMedianResponseMinutes !== undefined ? (
                            <small className="cell-detail" title="Mediana contando solo el horario de atención de la marca (Asistente IA → Horario de atención)">
                              {formatMinutes(brand.businessMedianResponseMinutes)} en horario
                            </small>
                          ) : null}
                          <small className="cell-detail">
                            sobre {formatInteger.format(brand.responseSampleSize)} {brand.responseSampleSize === 1 ? "caso" : "casos"}
                          </small>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="brand-performance-slide__empty">Todavía no hay mensajes de estos clientes.</p>
      )}
    </section>
  );
}
