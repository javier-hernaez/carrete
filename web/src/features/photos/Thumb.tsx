import { memo, useMemo, useState } from "react";

import type { AssetItem } from "../../api/client";
import { thumbHashToPlaceholder } from "../../media/thumbhash";
import { formatDuration } from "./format";
import styles from "./photos.module.css";
import { previewUrl, thumbUrl } from "./source";

interface ThumbProps {
  asset: AssetItem;
  label: string;
  selected?: boolean | undefined;
  selecting?: boolean | undefined;
  onActivate: (event: { shiftKey: boolean }) => void;
  onSelect?: ((event: { shiftKey: boolean }) => void) | undefined;
  /** Posición en la cuadrícula: la usa la pulsación larga (que gestiona la cuadrícula) para saber qué foto es. */
  index: number;
  /** Se ve grande: con la vista previa en vez de la miniatura. */
  large?: boolean;
}

/**
 * Miniatura con marcador ThumbHash. Se selecciona con la casilla, con Mayús+clic o manteniendo pulsado
 * (eso lo gestiona la cuadrícula); con la selección en marcha, un toque añade o quita.
 */
export const Thumb = memo(function Thumb({
  asset,
  label,
  selected,
  selecting,
  onActivate,
  onSelect,
  index,
  large = false,
}: ThumbProps) {
  const placeholder = useMemo(() => thumbHashToPlaceholder(asset.thumbhash), [asset.thumbhash]);
  const [loaded, setLoaded] = useState(false);
  const ready = asset.processing_state === "ready";
  const comments = asset.comments
    ? `${asset.comments} ${asset.comments === 1 ? "comentario" : "comentarios"}`
    : null;
  const state =
    asset.processing_state === "pending"
      ? "Procesando…"
      : asset.processing_state === "failed"
        ? "No se pudo procesar"
        : null;
  const duration = asset.kind === "video" ? formatDuration(asset.duration_ms) : null;

  return (
    <div className={styles.thumbWrap} data-selected={selected ? "" : undefined} data-index={index}>
      <button
        type="button"
        className={styles.thumb}
        style={{
          backgroundColor: placeholder.color,
          backgroundImage: placeholder.url ? `url(${placeholder.url})` : undefined,
        }}
        onClick={(e) => {
          if ((e.shiftKey || selecting) && onSelect) onSelect({ shiftKey: e.shiftKey });
          else onActivate({ shiftKey: e.shiftKey });
        }}
        draggable={false}
        // Todo lo que se lee encima de la miniatura va también en su nombre.
        aria-label={[label, state, duration, comments].filter(Boolean).join(", ")}
      >
        {ready && (
          <img
            src={large ? previewUrl(asset) : thumbUrl(asset)}
            alt=""
            loading="lazy"
            decoding="async"
            className={styles.thumbImg}
            data-loaded={loaded ? "" : undefined}
            onLoad={() => setLoaded(true)}
            draggable={false}
          />
        )}
        {state && (
          <span className={asset.processing_state === "failed" ? styles.badgeFailed : styles.badgeProcessing}>
            {state}
          </span>
        )}
        {asset.kind === "video" && <span className={styles.badgeVideo}>▶ {duration}</span>}
        {comments && (
          <span className={styles.badgeComments} aria-hidden="true">
            {comments}
          </span>
        )}
        {asset.is_favorite && (
          <span className={styles.badgeFav} aria-hidden="true">
            ★
          </span>
        )}
      </button>
      {onSelect && (
        <button
          type="button"
          className={styles.selectBox}
          aria-pressed={!!selected}
          aria-label={`Seleccionar: ${label}`}
          onClick={(e) => onSelect({ shiftKey: e.shiftKey })}
        >
          ✓
        </button>
      )}
    </div>
  );
});
