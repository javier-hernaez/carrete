import type { ReactNode } from "react";

import { cx } from "../cx";
import { Icon, type IconName } from "./Icon";
import styles from "./Menu.module.css";

/** Lista de acciones con icono y nombre, para un panel de «Más». */
export function Menu({ children }: { children: ReactNode }) {
  return <ul className={styles.menu}>{children}</ul>;
}

export function MenuItem({
  icon,
  children,
  onClick,
  danger = false,
  disabled = false,
}: {
  icon: IconName;
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <li>
      <button
        type="button"
        className={cx(styles.item, danger && styles.danger)}
        onClick={onClick}
        disabled={disabled}
      >
        <Icon name={icon} />
        <span>{children}</span>
      </button>
    </li>
  );
}
