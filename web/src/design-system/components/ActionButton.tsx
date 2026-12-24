import type { ButtonHTMLAttributes } from "react";

import { cx } from "../cx";
import styles from "./ActionButton.module.css";
import { Icon, type IconName } from "./Icon";

interface ActionButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  label: string;
  /** Etiquetas puestas, por ejemplo: se ve encima del icono y se lee en el nombre. */
  count?: number | undefined;
}

/** Acción de una barra: el icono y, debajo, su nombre. Pulsada (``aria-pressed``) va rellena. */
export function ActionButton({ icon, label, count, className, type, ...rest }: ActionButtonProps) {
  return (
    <button
      type={type ?? "button"}
      className={cx(styles.action, className)}
      aria-label={count ? `${label} (${count})` : undefined}
      {...rest}
    >
      <span className={styles.icon}>
        <Icon name={icon} />
        {!!count && <span className={styles.count} data-count={count} aria-hidden="true" />}
      </span>
      <span className={styles.label}>{label}</span>
    </button>
  );
}

/** Reparte sus botones a partes iguales por todo el ancho. */
export function ActionRow({ children }: { children: React.ReactNode }) {
  return <div className={styles.row}>{children}</div>;
}
