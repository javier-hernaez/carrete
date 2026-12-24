import { GRID_SIZES, setGridSize, useGridSize } from "./gridSize";
import styles from "./photos.module.css";

/** Miniaturas más pequeñas o más grandes. */
export function GridSizeControl() {
  const size = useGridSize();
  const i = GRID_SIZES.indexOf(size);
  const step = (delta: number) => {
    const next = GRID_SIZES[i + delta];
    if (next) setGridSize(next);
  };
  return (
    <div className={styles.sizes} role="group" aria-label="Tamaño de las miniaturas">
      <button
        type="button"
        className={styles.sizeButton}
        onClick={() => step(-1)}
        disabled={i === 0}
        aria-label="Miniaturas más pequeñas"
      >
        −
      </button>
      <button
        type="button"
        className={styles.sizeButton}
        onClick={() => step(1)}
        disabled={i === GRID_SIZES.length - 1}
        aria-label="Miniaturas más grandes"
      >
        +
      </button>
    </div>
  );
}
