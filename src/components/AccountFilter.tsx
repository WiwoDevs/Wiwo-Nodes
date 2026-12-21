/**
 * Filtro de cuenta con búsqueda: usuario y redes de cada cuenta (para distinguir marcas con el
 * mismo nombre, p. ej. dos "FlixBus") y los casos de cada una.
 *
 * `variant="detailed"` (Mensajes directos, Comentarios, DM WhatsApp): foto de la cuenta, íconos de
 * sus redes, el número con su significado en palabras («por responder»), los vencidos aparte, «Al
 * día» cuando no queda nada, una línea que explica el número y la ayuda de teclado al pie.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  CaretDown,
  Check,
  FacebookLogo,
  GoogleLogo,
  InstagramLogo,
  LinkedinLogo,
  MagnifyingGlass,
  TiktokLogo,
  WhatsappLogo,
  XLogo,
  YoutubeLogo,
} from "@phosphor-icons/react";
import type { BrandAccount } from "../types";
import { ProfileAvatar } from "./ProfileAvatar";
import { useMyAccounts } from "../lib/my-accounts";

type AccountFilterProps = {
  accounts: BrandAccount[];
  value: string;
  onChange: (value: string) => void;
  /** Casos por atender en plazo por cuenta (o lo que diga `countLabel`). */
  inWindowCounts: Record<string, number>;
  /** Qué cuenta el número de cada opción; por defecto, los casos en plazo de la Bandeja. */
  countLabel?: string;
  /** Texto de la opción que no filtra. */
  allLabel?: string;
  /** Agrega «Solo cuentas En SAC» (valor "sac") cuando hay cuentas marcadas en Clientes. */
  sacOption?: boolean;
  /** Sin la opción «Todas las cuentas» (Mensajes directos/Comentarios, que siempre trabajan una cuenta). */
  hideAll?: boolean;
  /** Ordena cada grupo por el número (más casos primero) en vez de por nombre. */
  sortByCount?: boolean;
  /** Texto extra por cuenta bajo el nombre (variante compacta). */
  extraDetail?: Record<string, string>;
  /** Variante detallada: casos vencidos (fuera de plazo) por cuenta, mostrados aparte del número. */
  expiredCounts?: Record<string, number>;
  /** Variante detallada: palabras bajo el número (p. ej. «por responder»). */
  countCaption?: string;
  /** Variante detallada: línea al abrir que explica qué significa el número. */
  intro?: ReactNode;
  /** `compact` (Bandeja SAC, Clientes) o `detailed` (Mensajes directos, Comentarios, DM WhatsApp). */
  variant?: "compact" | "detailed";
  /** Texto del botón cuando no hay cuenta elegida. */
  placeholder?: string;
  disabled?: boolean;
  /** Nombre accesible del botón. */
  label?: string;
  /**
   * Casilla en cada cuenta para dejarla en «Mis cuentas» (pedido del usuario, diciembre 2026: «elegir
   * las cuentas dentro de las cuentas que hay ahí, y al lado cajas que se puedan seleccionar»).
   */
  pickMine?: boolean;
  /**
   * Opción «Mis cuentas (N)» arriba de todo (valor "mine"): Mensajes y comentarios y DM WhatsApp unen
   * en una lista los chats de las cuentas marcadas (pedido del usuario, diciembre 2026).
   */
  mineOption?: boolean;
  /**
   * Cuántas cuentas marcó la persona en total (el mismo N que el Inicio). Una vista que muestra solo
   * parte de ellas (p. ej. Mensajes directos sin las de solo WhatsApp) dice «k de N».
   */
  mineTotal?: number;
};

type Option = {
  id: string;
  name: string;
  /** Texto de búsqueda y de la variante compacta. */
  detail: string;
  count?: number;
  group?: "mine" | "sac" | "other";
  account?: BrandAccount;
  /** Usuario solo cuando aporta (distinto del nombre). */
  handle?: string;
  platforms?: string[];
};

function normalize(value: string): string {
  return value.toLocaleLowerCase("es-CL").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

const PLATFORM_LABEL: Record<string, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X",
  tiktok: "TikTok",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  google_business: "Google",
  whatsapp: "WhatsApp",
};

function PlatformIcon({ platform }: { platform: string }) {
  const props = { size: 13, weight: "fill" as const, "aria-hidden": true };
  if (platform === "instagram") return <InstagramLogo {...props} />;
  if (platform === "facebook") return <FacebookLogo {...props} />;
  if (platform === "tiktok") return <TiktokLogo {...props} />;
  if (platform === "youtube") return <YoutubeLogo {...props} />;
  if (platform === "linkedin") return <LinkedinLogo {...props} />;
  if (platform === "x") return <XLogo {...props} />;
  if (platform === "google_business") return <GoogleLogo {...props} />;
  if (platform === "whatsapp") return <WhatsappLogo {...props} />;
  return null;
}

function initialsOf(account: BrandAccount): string {
  if (account.initials) return account.initials;
  return account.name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "?";
}

function AccountAvatar({ account }: { account?: BrandAccount }) {
  if (!account) return null;
  return (
    <span className="account-filter__avatar" aria-hidden="true">
      <ProfileAvatar url={`/api/media/brand-picture/${account.brandId ?? account.id}`} initials={initialsOf(account)} />
    </span>
  );
}

export function AccountFilter({
  accounts,
  value,
  onChange,
  inWindowCounts,
  countLabel = "Casos por atender en plazo",
  allLabel = "Todas las cuentas",
  sacOption = false,
  hideAll = false,
  sortByCount = false,
  extraDetail,
  expiredCounts,
  countCaption = "por responder",
  intro,
  variant = "compact",
  placeholder = "Selecciona una cuenta",
  disabled = false,
  label,
  pickMine = false,
  mineOption = false,
  mineTotal,
}: AccountFilterProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [myAccountIds, setMyAccountIds] = useMyAccounts();
  const toggleMine = (id: string) => setMyAccountIds(myAccountIds.includes(id) ? myAccountIds.filter((item) => item !== id) : [...myAccountIds, id]);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const detailed = variant === "detailed";

  const options = useMemo<Option[]>(() => {
    // «Mis cuentas» (las que la persona eligió atender) van primero; luego las marcadas «En SAC»
    // (Clientes) en su propio grupo, y al final las demás.
    const mine = new Set(myAccountIds.filter((id) => accounts.some((account) => account.id === id)));
    const grouped = accounts.some((account) => account.sacChannels?.length) && accounts.some((account) => !account.sacChannels?.length);
    const groupOf = (account: BrandAccount): Option["group"] => mine.has(account.id)
      ? "mine"
      : grouped ? (account.sacChannels?.length ? "sac" : "other") : mine.size ? "other" : undefined;
    const rank = (account: BrandAccount) => ({ mine: 0, sac: 1, other: 2 })[groupOf(account) ?? "other"];
    const sorted = [...accounts].sort((left, right) =>
      rank(left) - rank(right)
      || (sortByCount ? (inWindowCounts[right.id] ?? 0) - (inWindowCounts[left.id] ?? 0) : 0)
      || (sortByCount ? (expiredCounts?.[right.id] ?? 0) - (expiredCounts?.[left.id] ?? 0) : 0)
      || left.name.localeCompare(right.name, "es"));
    return [
      ...(hideAll ? [] : [{ id: "all", name: allLabel, detail: `${accounts.length} cuentas` }]),
      ...(mineOption && mine.size ? [{
        id: "mine",
        name: `Mis cuentas (${Math.max(mineTotal ?? 0, mine.size)})`,
        detail: (mineTotal ?? 0) > mine.size
          ? `${mine.size} de tus ${mineTotal} cuentas tienen chats en esta vista; aquí se ven juntos`
          : mine.size === 1 ? "La cuenta que marcaste" : `Los chats de las ${mine.size} cuentas que marcaste, juntos`,
        count: [...mine].reduce((sum, id) => sum + (inWindowCounts[id] ?? 0), 0),
      }] : []),
      ...(sacOption && mine.size ? [{
        id: "mine",
        name: "Solo mis cuentas",
        detail: `${mine.size} ${mine.size === 1 ? "cuenta que elegiste" : "cuentas que elegiste"} atender`,
        count: [...mine].reduce((sum, id) => sum + (inWindowCounts[id] ?? 0), 0),
      }] : []),
      ...(sacOption && grouped ? [{
        id: "sac",
        name: "Solo cuentas En SAC",
        detail: `${accounts.filter((account) => account.sacChannels?.length).length} cuentas que el equipo atiende hoy`,
        count: accounts.filter((account) => account.sacChannels?.length).reduce((sum, account) => sum + (inWindowCounts[account.id] ?? 0), 0),
      }] : []),
      ...sorted.map((account) => {
        const rawHandle = (account.accountHandle || account.channels[0]?.username || "").replace(/^@/, "");
        const platforms = [...new Set(account.channels.map((channel) => channel.platform))];
        const networks = platforms.map((platform) => PLATFORM_LABEL[platform] ?? platform).join(" · ");
        // El usuario solo se muestra cuando dice algo que el nombre no dice (p. ej. «@energiacolbun»).
        const handleAdds = rawHandle && normalize(rawHandle).replace(/[^a-z0-9]/g, "") !== normalize(account.name).replace(/[^a-z0-9]/g, "");
        return {
          id: account.id,
          name: account.name,
          detail: [rawHandle ? `@${rawHandle}` : null, networks || null, extraDetail?.[account.id] || null].filter(Boolean).join(" · "),
          count: inWindowCounts[account.id] ?? 0,
          account,
          handle: handleAdds ? `@${rawHandle}` : undefined,
          platforms,
          ...(groupOf(account) ? { group: groupOf(account) } : {}),
        };
      }),
    ];
  }, [accounts, allLabel, expiredCounts, extraDetail, hideAll, inWindowCounts, mineOption, mineTotal, myAccountIds, sacOption, sortByCount]);

  const visible = useMemo(() => {
    const term = normalize(query.trim());
    if (!term) return options;
    return options.filter((option) => option.id === "all" || option.id === "sac" || (mineOption && option.id === "mine") || normalize(`${option.name} ${option.detail}`).includes(term));
  }, [mineOption, options, query]);
  const matches = visible.filter((option) => option.account).length;

  const selected = options.find((option) => option.id === value) ?? (hideAll ? { id: "", name: placeholder, detail: "" } as Option : options[0]!);

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, visible.findIndex((option) => option.id === value)));
    inputRef.current?.focus();
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
    // Solo al abrir: la posición activa luego la mueve el teclado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // La opción activa (teclado) siempre queda a la vista dentro de la lista.
  useEffect(() => {
    if (!open) return;
    const option = visible[active];
    if (!option) return;
    listRef.current?.querySelector<HTMLElement>(`[data-option-id="${CSS.escape(option.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, visible]);

  function close(returnFocus = false) {
    setOpen(false);
    setQuery("");
    if (returnFocus) triggerRef.current?.focus();
  }

  function choose(id: string) {
    onChange(id);
    close(true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => Math.min(visible.length - 1, current + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => Math.max(0, current - 1));
    } else if (event.key === "Home" && detailed) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End" && detailed) {
      event.preventDefault();
      setActive(visible.length - 1);
    } else if (pickMine && event.key === " " && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      const option = visible[active];
      if (option?.account) toggleMine(option.id);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = visible[active];
      if (option) choose(option.id);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab") {
      close();
    }
  }

  /** Lo que dice cada cuenta en palabras (lector de pantalla y título del botón). */
  function describe(option: Option): string {
    if (!option.account) return option.detail;
    const count = option.count ?? 0;
    const expired = expiredCounts?.[option.id] ?? 0;
    return [
      option.handle,
      option.platforms?.map((platform) => PLATFORM_LABEL[platform] ?? platform).join(", "),
      count ? `${count} ${countCaption}` : expired ? null : "al día",
      expired ? `${expired} ${expired === 1 ? "vencido" : "vencidos"}` : null,
    ].filter(Boolean).join(". ");
  }

  function renderStatus(option: Option) {
    const count = option.count ?? 0;
    if (!detailed) {
      return count ? <em className="account-filter__count" title={countLabel}>{count}</em> : null;
    }
    if (!option.account) {
      return count ? (
        <span className="account-filter__status">
          <em className="account-filter__count" title={countLabel}>{count}</em>
          <small>{countCaption}</small>
        </span>
      ) : null;
    }
    const expired = expiredCounts?.[option.id] ?? 0;
    return (
      <span className="account-filter__status" aria-hidden="true">
        {count ? (
          <>
            <em className="account-filter__count" title={countLabel}>{count}</em>
            <small>{countCaption}</small>
          </>
        ) : expired ? null : <small className="account-filter__calm">Al día</small>}
        {expired ? (
          <small className="account-filter__expired" title="Fuera del plazo de respuesta de Meta">
            {expired} {expired === 1 ? "vencido" : "vencidos"}
          </small>
        ) : null}
      </span>
    );
  }

  const selectedCount = selected.count ?? 0;

  return (
    <div className={`account-filter${detailed ? " account-filter--detailed" : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="account-filter__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label ? `${label}: ${selected.name}${detailed && selected.account ? `. ${describe(selected)}` : ""}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
        title={selected.id === "all" ? allLabel : `${selected.name} · ${detailed ? describe(selected) : selected.detail}`}
      >
        {detailed ? <AccountAvatar account={selected.account} /> : null}
        <span className="account-filter__trigger-copy">
          {detailed && label ? <small>{label}</small> : null}
          <span>{selected.name}</span>
        </span>
        {detailed && selectedCount ? <em className="account-filter__count" aria-hidden="true">{selectedCount}</em> : null}
        <CaretDown className="account-filter__caret" size={14} weight="bold" aria-hidden="true" />
      </button>
      {open ? (
        <div className="account-filter__popover">
          {detailed && intro ? <p className="account-filter__intro">{intro}</p> : null}
          {pickMine ? <p className="account-filter__mine-hint">Marca la casilla de las cuentas que atiendes: quedan arriba, en «Mis cuentas».</p> : null}
          <label className="account-filter__search">
            <MagnifyingGlass size={15} aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setActive(0); }}
              onKeyDown={onKeyDown}
              placeholder={detailed ? "Buscar por nombre, @usuario o red" : "Buscar cuenta"}
              aria-label="Buscar cuenta"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={visible[active] ? `${listId}-${visible[active]!.id}` : undefined}
            />
          </label>
          <ul id={listId} ref={listRef} role="listbox" aria-label="Cuentas" className="account-filter__list">
            {visible.map((option, index) => [
              option.group && option.group !== visible[index - 1]?.group ? (
                <li key={`grupo-${option.group}`} role="presentation" className="account-filter__group">
                  {option.group === "mine"
                    ? `Mis cuentas (${visible.filter((item) => item.group === "mine").length})`
                    : option.group === "sac"
                      ? `${detailed ? "Cuentas En SAC" : "En SAC"} (${visible.filter((item) => item.group === "sac").length})`
                      : `Otras cuentas (${visible.filter((item) => item.group === "other").length})`}
                </li>
              ) : null,
              <li
                key={option.id}
                id={`${listId}-${option.id}`}
                data-option-id={option.id}
                role="option"
                aria-selected={option.id === value}
                aria-label={detailed ? `${option.name}. ${describe(option)}${pickMine && option.group === "mine" ? " En Mis cuentas." : ""}` : undefined}
                className={`account-filter__option${index === active ? " is-active" : ""}${option.id === value ? " is-selected" : ""}`}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => { event.preventDefault(); choose(option.id); }}
              >
                {pickMine ? (
                  option.account ? (
                    <span
                      className={`account-filter__mine${option.group === "mine" ? " is-on" : ""}`}
                      title={option.group === "mine" ? "Quitar de Mis cuentas" : "Agregar a Mis cuentas"}
                      aria-hidden="true"
                      onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); toggleMine(option.id); }}
                    >
                      {option.group === "mine" ? <Check size={11} weight="bold" /> : null}
                    </span>
                  ) : <span className="account-filter__mine account-filter__mine--blank" aria-hidden="true" />
                ) : null}
                {detailed ? <AccountAvatar account={option.account} /> : null}
                <span className="account-filter__copy">
                  <strong>{option.name}</strong>
                  {detailed ? (
                    option.account ? (
                      <span className="account-filter__meta" aria-hidden="true">
                        {option.platforms?.length ? (
                          <span className="account-filter__networks">
                            {option.platforms.map((platform) => (
                              <span key={platform} className="account-filter__network" title={PLATFORM_LABEL[platform] ?? platform}>
                                <PlatformIcon platform={platform} />
                              </span>
                            ))}
                          </span>
                        ) : null}
                        {option.handle ? <small>{option.handle}</small> : null}
                      </span>
                    ) : option.detail ? <small>{option.detail}</small> : null
                  ) : option.detail ? <small>{option.detail}</small> : null}
                </span>
                {renderStatus(option)}
                {detailed && option.id === value ? <Check className="account-filter__check" size={15} weight="bold" aria-hidden="true" /> : null}
              </li>,
            ])}
            {query && matches === 0 ? <li className="account-filter__empty">Ninguna cuenta coincide con «{query.trim()}».</li> : null}
          </ul>
          {detailed ? (
            <p className="account-filter__keys" aria-hidden="true">
              <kbd>↑</kbd><kbd>↓</kbd> moverse · <kbd>Enter</kbd> elegir{pickMine ? <> · <kbd>Ctrl</kbd>+<kbd>Espacio</kbd> mis cuentas</> : null} · <kbd>Esc</kbd> cerrar
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
