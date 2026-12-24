import { Dialog } from "../../design-system/components/Dialog";
import { formatMonth } from "./format";
import { GridSizeControl } from "./GridSizeControl";
import styles from "./photos.module.css";
import type { monthsOf } from "./useTimelineWindow";

/** Cómo se ve la línea temporal: tamaño de las miniaturas y saltar a un mes. */
export function ViewPanel({
  months,
  onMonth,
  onClose,
}: {
  months: ReturnType<typeof monthsOf>;
  onMonth: (first: number) => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="Vista y fechas" onClose={onClose} light>
      <GridSizeControl />
      {months.length > 1 && (
        <>
          <h3 className={styles.panelTitle}>Ir a</h3>
          <ul className={styles.months}>
            {months.map((m) => (
              <li key={`${m.year}-${m.month}`}>
                <button type="button" onClick={() => onMonth(m.first)}>
                  <span>{formatMonth(m.year, m.month)}</span>
                  <span className={styles.monthCount}>{m.count}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
