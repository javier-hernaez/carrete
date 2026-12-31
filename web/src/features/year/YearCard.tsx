import { Link } from "react-router";

import { previewUrl } from "../photos/source";
import { season, useYear } from "./year";
import styles from "./year.module.css";

/** A final de año, el resumen encima de las fotos. Solo cuando su vídeo ya se puede ver. */
export function YearCard({ spaceId }: { spaceId: string }) {
  const year = season();
  const review = useYear(spaceId, year ?? 0, year !== null);
  if (year === null || !review.data?.video?.available) return null;
  const picks = review.data.picks.filter((a) => a.kind === "photo");
  const cover = picks.find((a) => a.is_favorite) ?? picks[Math.floor(picks.length / 2)];
  return (
    <Link to={`/resumen/${year}`} className={styles.card}>
      {cover && <img src={previewUrl(cover)} alt="" draggable={false} />}
      <span className={styles.cardText}>
        <strong>Tu {year}</strong>
        <span>El año en un vídeo corto</span>
      </span>
    </Link>
  );
}
