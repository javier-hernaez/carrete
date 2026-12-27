import { useEffect, useState } from "react";

import { Dialog } from "../design-system/components/Dialog";
import styles from "./pages.module.css";

const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: "En cualquier sitio",
    keys: [
      ["/", "Buscar (en Fotos)"],
      ["?", "Esta ayuda"],
    ],
  },
  {
    title: "Con una foto abierta",
    keys: [
      ["← →", "Anterior y siguiente"],
      ["Espacio", "Pase de fotos"],
      ["F", "Favorita"],
      ["V", "Vale"],
      ["X", "No vale"],
      ["E", "Etiquetas"],
      ["A", "Añadir a un álbum"],
      ["R", "Girar"],
      ["I", "Información y comentarios"],
      ["D", "Descargar el original"],
      ["Supr", "Eliminar"],
      ["Esc", "Cerrar"],
    ],
  },
  {
    title: "En Revisar, de una en una",
    keys: [
      ["→ o V", "Vale"],
      ["← o X", "No vale"],
      ["Espacio", "Saltar"],
      ["1 a 9", "Añadir a un álbum reciente"],
      ["Z", "Deshacer"],
    ],
  },
];

/** Ayuda de atajos: se abre con «?». */
export function Shortcuts() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.ctrlKey || e.metaKey) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, dialog")) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
    };
  }, []);
  return open ? <ShortcutsDialog onClose={() => setOpen(false)} /> : null;
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Atajos de teclado" onClose={onClose}>
      {GROUPS.map((g) => (
        <section key={g.title}>
          <h3 className={styles.keysTitle}>{g.title}</h3>
          <dl className={styles.keys}>
            {g.keys.map(([key, what]) => (
              <div key={key}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </Dialog>
  );
}
