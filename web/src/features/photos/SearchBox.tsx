import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";

import { Icon } from "../../design-system/components/Icon";
import styles from "./photos.module.css";

const DELAY = 300;

/** Buscador siempre a la vista. «/» lleva a él desde el teclado. */
export function SearchBox({
  label = "Buscar fotos",
  placeholder = "Buscar «playa cádiz 2019»",
}: {
  label?: string;
  placeholder?: string;
}) {
  const [params, setParams] = useSearchParams();
  const applied = params.get("q") ?? "";
  const [text, setText] = useState(applied);
  const [seen, setSeen] = useState(applied);
  const input = useRef<HTMLInputElement>(null);
  // Si la búsqueda cambia por fuera («Quitar filtros», atrás), el campo la sigue.
  if (seen !== applied) {
    setSeen(applied);
    if (text.trim() !== applied) setText(applied);
  }

  // Se busca al dejar de escribir, no con cada letra.
  useEffect(() => {
    const value = text.trim();
    if (value === applied) return;
    const timer = window.setTimeout(() => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (value) next.set("q", value);
          else next.delete("q");
          next.delete("ver");
          return next;
        },
        { replace: true },
      );
    }, DELAY);
    return () => {
      window.clearTimeout(timer);
    };
  }, [text, applied, setParams]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, dialog")) return;
      if (document.querySelector("[data-fullscreen]")) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
    };
  }, []);

  return (
    <search className={styles.search}>
      <Icon name="search" size={20} />
      <input
        ref={input}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        enterKeyHint="search"
        autoComplete="off"
        maxLength={100}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // En el móvil, «Buscar» esconde el teclado para ver el resultado.
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
    </search>
  );
}
