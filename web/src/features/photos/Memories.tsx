import type { Memories as MemoriesData } from "../../api/client";
import { cover, yearsAgo } from "./memories";
import styles from "./photos.module.css";

/** «Tal día como hoy»: una tarjeta por año. */
export function Memories({
  data,
  onOpen,
  onHide,
}: {
  data: MemoriesData;
  onOpen: (year: number) => void;
  onHide: () => void;
}) {
  return (
    <section className={styles.memories} aria-labelledby="recuerdos">
      <header className={styles.memoriesHead}>
        <h2 id="recuerdos" className={styles.dayTitle}>
          {data.exact ? "Tal día como hoy" : "Por estas fechas"}
        </h2>
        <button type="button" className={styles.dayAction} onClick={onHide}>
          Ocultar por hoy
        </button>
      </header>
      <ul className={styles.memoriesList}>
        {data.memories.map((m) => {
          const first = cover(m.items);
          return (
            <li key={m.year}>
              <button type="button" className={styles.memoryCard} onClick={() => onOpen(m.year)}>
                {first && <img src={`/api/v1/assets/${first.id}/preview`} alt="" draggable={false} />}
                <span className={styles.memoryCardText}>
                  <strong>{yearsAgo(m.year)}</strong>
                  <span>
                    {m.year} · {m.items.length} {m.items.length === 1 ? "foto" : "fotos"}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
