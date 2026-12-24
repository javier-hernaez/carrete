import { useEffect, useId, useRef, type ReactNode } from "react";

import { useBackHandler } from "../../app/back";
import { IconButton } from "./IconButton";
import styles from "./Dialog.module.css";

/** El fondo es parte del propio diálogo: se distingue por dónde ha caído el toque. */
function inside(dialog: HTMLElement, { clientX: x, clientY: y }: { clientX: number; clientY: number }) {
  const box = dialog.getBoundingClientRect();
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/** Diálogo modal nativo (<dialog>): foco atrapado, Escape para cerrar y fondo inerte de serie. */
export function Dialog({
  title,
  children,
  onClose,
  light = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** Se cierra también al tocar fuera. Solo donde no hay nada escrito que se pueda perder. */
  light?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useBackHandler(onClose);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open && typeof dialog.showModal === "function") dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    // Tocar fuera es un atajo: con teclado están Escape y el botón de cerrar.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (light && e.target === ref.current && !inside(ref.current, e)) onClose();
      }}
    >
      <header className={styles.header}>
        <h2 id={id} className={styles.title}>
          {title}
        </h2>
        <IconButton icon="close" label="Cerrar" onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}
