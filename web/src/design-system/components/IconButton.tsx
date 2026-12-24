import type { ButtonHTMLAttributes } from "react";

import { cx } from "../cx";
import { Icon, type IconName } from "./Icon";
import styles from "./IconButton.module.css";

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  /** Nombre del botón: no lleva texto a la vista. */
  label: string;
  /** Un número encima (filtros puestos, comentarios…). El nombre del botón ya tiene que decirlo. */
  badge?: number | undefined;
  filled?: boolean;
}

export function IconButton({ icon, label, badge, filled, className, type, ...rest }: IconButtonProps) {
  return (
    <button
      type={type ?? "button"}
      className={cx(styles.button, className)}
      aria-label={label}
      title={label}
      {...rest}
    >
      <Icon name={icon} fill={filled ? "currentColor" : "none"} />
      {!!badge && <span className={styles.badge} data-count={badge} aria-hidden="true" />}
    </button>
  );
}
