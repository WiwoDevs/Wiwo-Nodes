/**
 * Etiquetas libres de un caso (pedido del usuario, diciembre 2026: «cambio de talla», «pedido
 * atrasado», «influencer»), para contarlas y filtrar Reportes y el Excel del mes. Las escribe quien
 * puede clasificar casos; al escribir se sugieren las que la marca ya usa para que no aparezcan
 * variantes. Se guardan al agregar o quitar una, sin cambiar el estado ni la versión del caso.
 */
import { Plus, Tag, X } from "@phosphor-icons/react";
import { useEffect, useId, useState } from "react";
import { fetchBrandTags } from "../lib/api";

export const MAX_CASE_TAGS = 8;
const MAX_TAG_LENGTH = 40;

/** La misma normalización del servidor (`server/case-tags.ts`). */
export function normalizeCaseTag(value: string): string {
  return value.normalize("NFC").replace(/^[\s#]+/, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("es-CL").slice(0, MAX_TAG_LENGTH).trim();
}

// Sugerencias por marca, leídas una vez por sesión de la página y completadas con lo que se agrega.
const suggestionCache = new Map<string, Promise<string[]>>();
function brandSuggestions(brandId: string): Promise<string[]> {
  let cached = suggestionCache.get(brandId);
  if (!cached) {
    cached = fetchBrandTags(brandId).then((rows) => rows.map((row) => row.tag)).catch(() => {
      suggestionCache.delete(brandId);
      return [];
    });
    suggestionCache.set(brandId, cached);
  }
  return cached;
}
function rememberSuggestions(brandId: string, tags: string[]) {
  const cached = suggestionCache.get(brandId);
  if (!cached) return;
  suggestionCache.set(brandId, cached.then((current) => [...current, ...tags.filter((tag) => !current.includes(tag))]));
}

export function CaseTags({ detail, disabled, onChange, compact }: {
  detail: { id: string; brandId?: string; tags?: string[] };
  disabled?: boolean;
  /** Sin él las etiquetas solo se muestran (quien no puede clasificar casos). */
  onChange?: (tags: string[]) => void | Promise<void>;
  /** Versión de una fila para el compositor de Mensajes y Comentarios. */
  compact?: boolean;
}) {
  const tags = detail.tags ?? [];
  const [draft, setDraft] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const listId = useId();

  // Cambiar de caso limpia lo que se estaba escribiendo.
  useEffect(() => setDraft(""), [detail.id]);

  if (!onChange && !tags.length) return null;

  const loadSuggestions = () => {
    if (detail.brandId) void brandSuggestions(detail.brandId).then(setSuggestions);
  };
  const add = (value: string) => {
    const tag = normalizeCaseTag(value);
    setDraft("");
    if (!tag || tags.includes(tag) || tags.length >= MAX_CASE_TAGS || !onChange) return;
    if (detail.brandId) rememberSuggestions(detail.brandId, [tag]);
    void onChange([...tags, tag]);
  };
  const remove = (tag: string) => {
    if (onChange) void onChange(tags.filter((item) => item !== tag));
  };
  const full = tags.length >= MAX_CASE_TAGS;
  const options = suggestions.filter((tag) => !tags.includes(tag)).slice(0, 30);

  return (
    <div className={`case-tags${compact ? " case-tags--compact" : ""}`} role="group" aria-label="Etiquetas del caso">
      <span className="case-tags__label" title="Etiquetas libres del equipo: se cuentan y filtran en Reportes y el Excel del mes.">
        <Tag size={13} weight="bold" aria-hidden="true" />
        {compact ? <span className="sr-only">Etiquetas</span> : "Etiquetas"}
      </span>
      <ul className="case-tags__list">
        {tags.map((tag) => (
          <li key={tag} className="case-tags__chip">
            <span>{tag}</span>
            {onChange ? (
              <button type="button" onClick={() => remove(tag)} disabled={disabled} aria-label={`Quitar etiqueta ${tag}`} title="Quitar">
                <X size={11} weight="bold" aria-hidden="true" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {onChange && !full ? (
        <form
          className="case-tags__form"
          onSubmit={(event) => {
            event.preventDefault();
            add(draft);
          }}
        >
          <input
            type="text"
            value={draft}
            list={listId}
            maxLength={MAX_TAG_LENGTH}
            placeholder={tags.length ? "Otra" : compact ? "Etiqueta" : "Agregar etiqueta"}
            aria-label="Agregar etiqueta"
            disabled={disabled}
            onFocus={loadSuggestions}
            onChange={(event) => {
              const value = event.target.value;
              // La coma también separa, como en la mayoría de los campos de etiquetas.
              if (value.includes(",")) {
                const [first] = value.split(",");
                add(first ?? "");
                return;
              }
              setDraft(value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && draft) {
                event.stopPropagation();
                setDraft("");
              }
            }}
          />
          <datalist id={listId}>
            {options.map((tag) => <option key={tag} value={tag} />)}
          </datalist>
          <button type="submit" className="case-tags__add" disabled={disabled || !normalizeCaseTag(draft)} aria-label="Agregar etiqueta" title="Agregar">
            <Plus size={12} weight="bold" aria-hidden="true" />
          </button>
        </form>
      ) : null}
    </div>
  );
}
