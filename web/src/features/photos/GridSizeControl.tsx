import { GRID_SIZES, setGridSize, useGridSize, type GridSize } from "./gridSize";
import styles from "./photos.module.css";

const LABEL: Record<GridSize, string> = { s: "Pequeñas", m: "Medianas", l: "Grandes" };

/** Tamaño de las miniaturas. En el móvil también se cambia pellizcando la cuadrícula. */
export function GridSizeControl() {
  const size = useGridSize();
  return (
    <div className={styles.sizes} role="group" aria-label="Tamaño de las miniaturas">
      {GRID_SIZES.map((s) => (
        <button key={s} type="button" aria-pressed={s === size} onClick={() => setGridSize(s)}>
          {LABEL[s]}
        </button>
      ))}
    </div>
  );
}
