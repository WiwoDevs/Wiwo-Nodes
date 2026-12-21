/** Lista de atajos de teclado: se abre con «?» o desde el menú de perfil. */
import { useEffect, useRef, useState } from "react";
import { Keyboard } from "@phosphor-icons/react";
import { isTypingTarget, modalIsOpen, onOpenShortcuts, SHORTCUT_GROUPS } from "../lib/shortcuts";

export function ShortcutsDialog() {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => onOpenShortcuts(() => setOpen(true)), []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "?" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || modalIsOpen()) return;
      event.preventDefault();
      setOpen(true);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      // Mientras la lista está abierta, ningún otro atajo actúa.
      event.stopPropagation();
      if (event.key === "Escape" || event.key === "?") {
        event.preventDefault();
        setOpen(false);
      } else if (event.key === "Tab") {
        event.preventDefault();
        closeRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      previousFocus?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="confirm-dialog-backdrop"
      role="presentation"
      onPointerDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
    >
      <section className="confirm-dialog shortcuts-dialog" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
        <span className="confirm-dialog__icon" aria-hidden="true"><Keyboard size={22} weight="fill" /></span>
        <div className="confirm-dialog__copy">
          <h2 id="shortcuts-title">Atajos de teclado</h2>
          <p>Funcionan cuando no estás escribiendo en un campo. En Mac usa Cmd en vez de Ctrl.</p>
          {SHORTCUT_GROUPS.map((group) => (
            <div className="shortcuts-dialog__group" key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.items.map((item) => (
                  <div className="shortcuts-dialog__row" key={item.label}>
                    <dt>{item.label}</dt>
                    <dd>
                      {item.keys.map((key, index) => (
                        <span key={key}>
                          {index ? <span aria-hidden="true"> + </span> : null}
                          <kbd>{key}</kbd>
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
        <footer className="confirm-dialog__actions">
          <button ref={closeRef} className="button button--primary" type="button" onClick={() => setOpen(false)}>
            Listo
          </button>
        </footer>
      </section>
    </div>
  );
}
