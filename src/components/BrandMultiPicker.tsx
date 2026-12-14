/**
 * Elegir varias cuentas a la vez (Reportes, pedido del usuario, diciembre 2026: «poder seleccionar
 * varias cuentas al cual sacar reportes simultáneos»). Sin elección cuenta como «todas».
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { CaretDown, Check, MagnifyingGlass, X } from "@phosphor-icons/react";

export interface BrandMultiOption {
  id: string;
  name: string;
  detail?: string;
}

export function BrandMultiPicker({
  options,
  value,
  onChange,
  label = "Cuentas",
  emptyMeansAll = true,
  emptySummary = "Todas las cuentas",
  clearLabel = "Todas",
  triggerIcon,
}: {
  options: BrandMultiOption[];
  /** Ids elegidos; vacío = todas (o ninguna con `emptyMeansAll={false}`). */
  value: string[];
  onChange: (next: string[]) => void;
  label?: string;
  /** Con `false` (Mis cuentas), elegirlas todas no se resume en «ninguna». */
  emptyMeansAll?: boolean;
  emptySummary?: string;
  clearLabel?: string;
  triggerIcon?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const chosen = useMemo(() => new Set(value), [value]);
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("es");
    return needle ? options.filter((option) => `${option.name} ${option.detail ?? ""}`.toLocaleLowerCase("es").includes(needle)) : options;
  }, [options, query]);

  useEffect(() => {
    if (!open) return undefined;
    searchRef.current?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    // Elegirlas todas es lo mismo que no filtrar.
    const ordered = options.filter((option) => next.has(option.id)).map((option) => option.id);
    onChange(emptyMeansAll && next.size === options.length ? [] : ordered);
  };

  const summary = !value.length
    ? emptySummary
    : value.length === 1
      ? options.find((option) => option.id === value[0])?.name ?? "1 cuenta"
      : `${value.length} cuentas`;

  return (
    <div
      className="brand-multi"
      ref={rootRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="brand-multi__trigger"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${label}: ${summary}`}
        onClick={() => setOpen((current) => !current)}
      >
        {triggerIcon}
        <span>{summary}</span>
        <CaretDown size={14} weight="bold" aria-hidden="true" />
      </button>
      {open ? (
        <div className="brand-multi__panel" id={panelId} role="group" aria-label={label}>
          <label className="brand-multi__search">
            <MagnifyingGlass size={15} aria-hidden="true" />
            <span className="sr-only">Buscar cuenta</span>
            <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar cuenta" />
            {query ? (
              <button type="button" className="icon-button" aria-label="Limpiar búsqueda" onClick={() => setQuery("")}>
                <X size={13} weight="bold" aria-hidden="true" />
              </button>
            ) : null}
          </label>
          <ul className="brand-multi__list">
            {visible.map((option) => {
              const checked = chosen.has(option.id);
              return (
                <li key={option.id}>
                  <label className={`brand-multi__option${checked ? " is-checked" : ""}`}>
                    <input type="checkbox" checked={checked} onChange={() => toggle(option.id)} />
                    <span className="brand-multi__box" aria-hidden="true">{checked ? <Check size={12} weight="bold" /> : null}</span>
                    <span className="brand-multi__name">{option.name}</span>
                    {option.detail ? <small>{option.detail}</small> : null}
                  </label>
                </li>
              );
            })}
            {!visible.length ? <li className="brand-multi__empty">{options.length ? "Ninguna cuenta coincide." : "Cargando cuentas…"}</li> : null}
          </ul>
          <footer className="brand-multi__foot">
            <button type="button" className="text-button" onClick={() => onChange([])} disabled={!value.length}>{clearLabel}</button>
            <button type="button" className="button button--secondary" onClick={() => { setOpen(false); triggerRef.current?.focus(); }}>Listo</button>
          </footer>
        </div>
      ) : null}
    </div>
  );
}
