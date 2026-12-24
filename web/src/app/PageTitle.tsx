import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";

import { IconButton } from "../design-system/components/IconButton";
import { cx } from "../design-system/cx";
import styles from "./PageTitle.module.css";

/** Las secciones de la barra de abajo: a ellas no se «vuelve». */
const ROOTS = ["/", "/revisar", "/albumes", "/mas"];

function parentOf(pathname: string) {
  if (pathname.startsWith("/albumes/")) return "/albumes";
  return pathname === "/subir" ? "/" : "/mas";
}

/**
 * Título de una pantalla con sus acciones. En el móvil es la barra de arriba: se queda fija y lleva
 * «volver» en todo lo que no está en la barra de abajo.
 */
export function PageTitle({
  children,
  sub,
  actions,
}: {
  children: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const back = !ROOTS.includes(pathname);
  const goBack = () => {
    // Abierta desde una notificación o un enlace no hay página anterior: se va a su sección.
    const { idx = 0 } = (window.history.state ?? {}) as { idx?: number };
    void (idx > 0 ? navigate(-1) : navigate(parentOf(pathname)));
  };
  return (
    <div className={cx(styles.bar, back && styles.withBack)}>
      {back && (
        <span className={styles.back}>
          <IconButton icon="back" label="Volver" onClick={goBack} />
        </span>
      )}
      <div className={styles.text}>
        <h1 className={styles.title}>{children}</h1>
        {sub && <p className={styles.sub}>{sub}</p>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
