/**
 * Dashboard (pedido del usuario, diciembre 2026: «pasar lo del dashboard de Resumen SAC a algo
 * aparte, agregando lo que hay en Clientes de los mensajes recibidos, que vaya rotando tipo
 * desvanecerse»): sección propia en Operación SAC pensada para una pantalla. Alterna, con un fundido,
 * el Smart Display «SAC en vivo», el tablero «Mensajes recibidos» de Clientes y la tabla
 * «Rendimiento por marca» (que vino de Resumen SAC cuando se quitó del menú), cada 20 s. Se puede
 * pausar, elegir una vista, ver en pantalla completa y cambiar entre «En SAC» y «Todas» (vale para
 * las dos). Cada vista se actualiza sola mientras está abierta. «Mensajes recibidos» también se
 * puede ver de una sola cuenta (pedido del usuario, diciembre 2026): elegirla pausa la rotación para
 * que la vista no se vaya mientras se mira.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowsIn, ArrowsOut, Pause, Play } from "@phosphor-icons/react";
import type { BrandAccount, BrandPerformance } from "../types";
import { AccountFilter } from "./AccountFilter";
import { BrandPerformanceSlide } from "./BrandPerformanceSlide";
import { ClientsDashboard, type UsageScope } from "./ClientsDashboard";
import { SmartDisplay } from "./SmartDisplay";

const SLIDES = [
  { id: "live", label: "SAC en vivo" },
  { id: "received", label: "Mensajes recibidos" },
  { id: "brands", label: "Rendimiento por marca" },
] as const;

/** Segundos que se muestra cada vista antes de pasar a la siguiente. */
export const DASHBOARD_ROTATION_SECONDS = 20;

const isInactive = (account: BrandAccount) => account.brandActive === false || account.accountActive === false;

export function LiveDashboardView({
  accounts,
  scope,
  onScopeChange,
  brandPerformance = [],
  onOpenAccount,
  onSelectBrand,
}: {
  accounts: BrandAccount[];
  /** En SAC o Todas: el mismo alcance del Inicio, la Bandeja y la alerta de críticos. */
  scope: UsageScope;
  onScopeChange: (scope: UsageScope) => void;
  /** Totales por marca de todo el historial (`GET /api/stats`). */
  brandPerformance?: BrandPerformance[];
  /** Rendimiento por marca: abrir el cliente en Clientes. */
  onSelectBrand?: (accountId: string) => void;
  /** Smart Display: abrir los mensajes directos de una cuenta con casos críticos. */
  onOpenAccount?: (accountId: string) => void;
}) {
  const activeAccounts = useMemo(() => accounts.filter((account) => !isInactive(account)), [accounts]);
  const sacCount = activeAccounts.filter((account) => account.sacChannels?.length).length;
  const scopedAccounts = useMemo(
    () => activeAccounts.filter((account) => scope === "all" || Boolean(account.sacChannels?.length)),
    [activeAccounts, scope],
  );
  const [receivedAccountId, setReceivedAccountId] = useState("all");
  const [receivedTotals, setReceivedTotals] = useState<Record<string, number>>({});
  const onReceivedTotals = useCallback((totals: Record<string, number>) => setReceivedTotals(totals), []);
  // Si la cuenta elegida sale del alcance (por ejemplo, al pasar a «En SAC»), vuelve a todas.
  const receivedAccount = scopedAccounts.find((account) => account.id === receivedAccountId);
  const receivedAccounts = useMemo(
    () => (receivedAccount ? [receivedAccount] : scopedAccounts),
    [receivedAccount, scopedAccounts],
  );
  const scopedPerformance = useMemo(() => {
    const ids = new Set(scopedAccounts.flatMap((account) => [account.id, account.brandId].filter((id): id is string => Boolean(id))));
    return brandPerformance.filter((brand) => ids.has(brand.accountId) || ids.has(brand.brandId));
  }, [brandPerformance, scopedAccounts]);

  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const running = !paused;

  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setTimeout(() => setSlide((current) => (current + 1) % SLIDES.length), DASHBOARD_ROTATION_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [running, slide]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  return (
    <section
      ref={rootRef}
      className={`live-dashboard${fullscreen ? " is-fullscreen" : ""}`}
      aria-label="Dashboard"
    >
      <header className="live-dashboard__bar">
        <div className="work-scope-toggle" role="group" aria-label="Cuentas">
          <button type="button" aria-pressed={scope === "sac"} onClick={() => { if (scope !== "sac") onScopeChange("sac"); }} disabled={!sacCount}>
            En SAC <span className="live-dashboard__count">{sacCount}</span>
          </button>
          <button type="button" aria-pressed={scope === "all"} onClick={() => { if (scope !== "all") onScopeChange("all"); }}>
            Todas <span className="live-dashboard__count">{activeAccounts.length}</span>
          </button>
        </div>
        <div className="live-dashboard__slides" role="tablist" aria-label="Vista del dashboard">
          {SLIDES.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`live-dashboard-tab-${item.id}`}
              aria-selected={slide === index}
              aria-controls={`live-dashboard-slide-${item.id}`}
              className={slide === index ? "is-active" : undefined}
              onClick={() => setSlide(index)}
            >
              {item.label}
              {slide === index ? (
                <i
                  key={`${slide}-${running}`}
                  className={`live-dashboard__progress${running ? "" : " is-paused"}`}
                  style={{ animationDuration: `${DASHBOARD_ROTATION_SECONDS}s` }}
                  aria-hidden="true"
                />
              ) : null}
            </button>
          ))}
        </div>
        <div className="live-dashboard__actions">
          <button
            type="button"
            className="icon-button"
            onClick={() => setPaused((value) => !value)}
            aria-pressed={paused}
            aria-label={paused ? "Reanudar la rotación" : "Pausar la rotación"}
            title={paused ? "Reanudar la rotación" : `Pausar la rotación (cambia cada ${DASHBOARD_ROTATION_SECONDS} s)`}
          >
            {paused ? <Play size={18} weight="fill" aria-hidden="true" /> : <Pause size={18} weight="fill" aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
            title={fullscreen ? "Salir de pantalla completa" : "Pantalla completa (para un televisor)"}
          >
            {fullscreen ? <ArrowsIn size={18} weight="bold" aria-hidden="true" /> : <ArrowsOut size={18} weight="bold" aria-hidden="true" />}
          </button>
        </div>
      </header>

      <div className="live-dashboard__stage">
        <div
          className={`live-dashboard__slide${slide === 0 ? " is-active" : ""}`}
          id="live-dashboard-slide-live"
          role="tabpanel"
          aria-labelledby="live-dashboard-tab-live"
          aria-hidden={slide !== 0}
          inert={slide !== 0}
        >
          <SmartDisplay scope={scope} embedded onOpenAccount={onOpenAccount} />
        </div>
        <div
          className={`live-dashboard__slide${slide === 1 ? " is-active" : ""}`}
          id="live-dashboard-slide-received"
          role="tabpanel"
          aria-labelledby="live-dashboard-tab-received"
          aria-hidden={slide !== 1}
          inert={slide !== 1}
        >
          <div className="filter-field filter-field--compact live-dashboard__account">
            <span className="filter-field__label">Cuenta</span>
            <AccountFilter
              accounts={scopedAccounts}
              value={receivedAccount ? receivedAccount.id : "all"}
              onChange={(next) => {
                setReceivedAccountId(next);
                if (next !== "all") setPaused(true);
              }}
              inWindowCounts={receivedTotals}
              countLabel="Mensajes recibidos en el período"
              countCaption="mensajes"
              allLabel="Todas las cuentas"
              sortByCount
            />
          </div>
          <ClientsDashboard
            accounts={receivedAccounts}
            scope={scope}
            totalsAccounts={scopedAccounts}
            onTotalsChange={onReceivedTotals}
            refreshEveryMs={60_000}
          />
        </div>
        <div
          className={`live-dashboard__slide${slide === 2 ? " is-active" : ""}`}
          id="live-dashboard-slide-brands"
          role="tabpanel"
          aria-labelledby="live-dashboard-tab-brands"
          aria-hidden={slide !== 2}
          inert={slide !== 2}
        >
          <BrandPerformanceSlide brands={scopedPerformance} onSelectBrand={onSelectBrand} />
        </div>
      </div>
    </section>
  );
}
