/**
 * Piezas compartidas por «Asistente IA» y «Comentarios a DM» (rediseño «clean», pedido del usuario,
 * diciembre 2026): el selector de marca con búsqueda, con la misma anatomía que el de Mensajes
 * directos (`AccountFilter variant="detailed"`: foto, rótulo «MARCA», nombre y su estado, las
 * encendidas primero en su grupo), y el interruptor tipo píldora verde WiWO. También lo usa
 * «Automatizaciones» (con sus propios nombres de grupo y la opción «Todas las marcas» del filtro).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CaretDown, Check, MagnifyingGlass, Stack } from "@phosphor-icons/react";
import { ProfileAvatar } from "./ProfileAvatar";

export type AgentState = { text: string; tone: "on" | "practice" | "off" };
export type AgentBrandOption = { id: string; name: string; state: AgentState };

export const initialsOf = (name: string) => name.split(/[\s_.-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "?";
const normalize = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("es-CL");

export function BrandAvatar({ brandId, name }: { brandId: string; name: string }) {
  return (
    <span className="account-filter__avatar" aria-hidden="true">
      <ProfileAvatar url={`/api/media/brand-picture/${brandId}`} initials={initialsOf(name)} />
    </span>
  );
}

/** Opción «todas» del filtro: su id es la cadena vacía. */
const ALL_ID = "";

export function AgentBrandPicker({ options: raw, value, onChange, groupLabels = { on: "Encendidas", off: "Apagadas" }, allLabel, disabled = false, className = "" }: {
  options: AgentBrandOption[];
  value: string | null;
  onChange: (brandId: string) => void;
  /** Nombres de los grupos (las marcas con estado distinto de «off» van primero). */
  groupLabels?: { on: string; off: string };
  /** Agrega arriba una opción sin marca (id ""), p. ej. «Todas las marcas». */
  allLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const options = useMemo(() => [...raw]
    .sort((left, right) => Number(right.state.tone !== "off") - Number(left.state.tone !== "off") || left.name.localeCompare(right.name, "es")),
  [raw]);
  const visible = useMemo(() => {
    const term = normalize(query.trim());
    const found = term ? options.filter((option) => normalize(option.name).includes(term)) : options;
    return allLabel && !term ? [{ id: ALL_ID, name: allLabel, state: { text: "", tone: "off" as const } }, ...found] : found;
  }, [options, query, allLabel]);
  const grouped = options.some((option) => option.state.tone !== "off") && options.some((option) => option.state.tone === "off");
  const selected = options.find((option) => option.id === value) ?? (allLabel && value === ALL_ID ? { id: ALL_ID, name: allLabel, state: { text: "", tone: "off" as const } } : undefined);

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

  useEffect(() => {
    if (!open) return;
    const option = visible[active];
    if (option) listRef.current?.querySelector<HTMLElement>(`[data-option-id="${CSS.escape(option.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, visible]);

  function close(returnFocus = false) {
    setOpen(false);
    setQuery("");
    if (returnFocus) triggerRef.current?.focus();
  }
  function choose(id: string) {
    close(true);
    onChange(id);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((current) => Math.min(visible.length - 1, current + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((current) => Math.max(0, current - 1)); }
    else if (event.key === "Enter") { event.preventDefault(); const option = visible[active]; if (option) choose(option.id); }
    else if (event.key === "Escape") { event.preventDefault(); close(true); }
    else if (event.key === "Tab") close();
  }

  return (
    <div className={`account-filter account-filter--detailed cdm-brand-picker${className ? ` ${className}` : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="account-filter__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={selected ? `Marca: ${selected.name}${selected.state.text ? `. ${selected.state.text}` : ""}` : "Elegir marca"}
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {selected && selected.id !== ALL_ID ? <BrandAvatar brandId={selected.id} name={selected.name} /> : null}
        <span className="account-filter__trigger-copy">
          <small>Marca</small>
          <span>{selected?.name ?? "Elige una marca"}</span>
        </span>
        {selected?.state.text ? <span className={`ai-agent-state ai-agent-state--${selected.state.tone}`} aria-hidden="true">{selected.state.text}</span> : null}
        <CaretDown className="account-filter__caret" size={14} weight="bold" aria-hidden="true" />
      </button>
      {open ? (
        <div className="account-filter__popover">
          <label className="account-filter__search">
            <MagnifyingGlass size={15} aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setActive(0); }}
              onKeyDown={onKeyDown}
              placeholder="Buscar marca"
              aria-label="Buscar marca"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={visible[active] ? `${listId}-${visible[active]!.id}` : undefined}
            />
          </label>
          <ul id={listId} ref={listRef} role="listbox" aria-label="Marcas" className="account-filter__list">
            {visible.map((option, index) => {
              const isAll = option.id === ALL_ID;
              const on = option.state.tone !== "off";
              const previous = visible[index - 1];
              const startsGroup = !isAll && grouped && (!previous || previous.id === ALL_ID || (previous.state.tone !== "off") !== on);
              return [
                startsGroup ? (
                  <li key={`grupo-${on ? "on" : "off"}`} role="presentation" className="account-filter__group">
                    {on ? groupLabels.on : groupLabels.off} ({visible.filter((item) => item.id !== ALL_ID && (item.state.tone !== "off") === on).length})
                  </li>
                ) : null,
                <li
                  key={option.id}
                  id={`${listId}-${option.id}`}
                  data-option-id={option.id}
                  role="option"
                  aria-selected={option.id === value}
                  aria-label={option.state.text ? `${option.name}. ${option.state.text}` : option.name}
                  className={`account-filter__option${index === active ? " is-active" : ""}${option.id === value ? " is-selected" : ""}`}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => { event.preventDefault(); choose(option.id); }}
                >
                  {isAll ? <span className="account-filter__avatar account-filter__avatar--all" aria-hidden="true"><Stack size={16} /></span> : <BrandAvatar brandId={option.id} name={option.name} />}
                  <span className="account-filter__copy"><strong>{option.name}</strong></span>
                  {option.state.text ? <span className={`ai-agent-state ai-agent-state--${option.state.tone}`} aria-hidden="true">{option.state.text}</span> : <span aria-hidden="true" />}
                  {option.id === value ? <Check className="account-filter__check" size={15} weight="bold" aria-hidden="true" /> : <span aria-hidden="true" />}
                </li>,
              ];
            })}
            {query && !visible.length ? <li className="account-filter__empty">Ninguna marca coincide con «{query.trim()}».</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Interruptor tipo píldora (verde WiWO cuando está encendido). */
export function PillToggle({ checked, onChange, label, size = "md", disabled = false }: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  size?: "sm" | "md";
  disabled?: boolean;
}) {
  return (
    <label className={`cdm-toggle cdm-toggle--${size}${disabled ? " is-disabled" : ""}`}>
      <input type="checkbox" role="switch" checked={checked} aria-label={label} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="cdm-toggle__track" aria-hidden="true"><span className="cdm-toggle__knob" /></span>
    </label>
  );
}
