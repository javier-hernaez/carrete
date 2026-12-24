import { useId, type ReactNode } from "react";

import styles from "./Card.module.css";
import { Icon } from "./Icon";

export function Card({
  title,
  children,
  actions,
}: {
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.card} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <header className={styles.header}>
          {title && (
            <h2 id={id} className={styles.title}>
              {title}
            </h2>
          )}
          {actions}
        </header>
      )}
      <div className={styles.body}>{children}</div>
    </section>
  );
}

/** Tarjeta que empieza plegada: lo que se toca de vez en cuando no alarga la página. */
export function FoldCard({
  title,
  summary,
  open,
  children,
}: {
  title: string;
  summary?: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className={`${styles.card ?? ""} ${styles.fold ?? ""}`} open={open}>
      <summary>
        <span className={styles.foldText}>
          <h2 className={styles.title}>{title}</h2>
          {summary && <span className={styles.foldSummary}>{summary}</span>}
        </span>
        <Icon name="chevron" size={20} />
      </summary>
      <div className={styles.body}>{children}</div>
    </details>
  );
}

export function Alert({
  tone = "info",
  children,
}: {
  tone?: "info" | "danger" | "success" | "warning";
  children: ReactNode;
}) {
  return (
    <div
      className={`${styles.alert ?? ""} ${styles[tone] ?? ""}`}
      role={tone === "danger" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}
