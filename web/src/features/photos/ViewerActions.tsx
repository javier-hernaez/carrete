import { useEffect, useEffectEvent, useState } from "react";

import type { AssetItem } from "../../api/client";
import { AlbumPicker } from "../selection/AlbumPicker";
import { DateDialog } from "../selection/DateDialog";
import { TagPicker } from "../tags/TagPicker";
import { useAssetActions } from "./actions";
import styles from "./viewer.module.css";

/** Botones de organizar dentro del visor. */
export function ViewerActions({
  spaceId,
  asset,
  onRemoved,
  extra,
}: {
  spaceId: string;
  asset: AssetItem;
  onRemoved: () => void;
  extra?: React.ReactNode;
}) {
  const actions = useAssetActions(spaceId);
  const [dialog, setDialog] = useState<"album" | "tags" | "date" | null>(null);
  const ids = [asset.id];
  const tagIds = asset.tag_ids ?? [];
  const keep = () => void actions.review(ids, asset.review_state === "kept" ? "pending" : "kept");
  const discard = () => {
    if (asset.review_state !== "discarded") onRemoved();
    void actions.review(ids, asset.review_state === "discarded" ? "pending" : "discarded");
  };
  const favorite = () => void actions.favorite(ids, !asset.is_favorite);
  const trash = () => {
    onRemoved();
    void actions.trash(ids);
  };

  // Los mismos atajos que en Revisar. Todo se puede deshacer desde el aviso.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest("input, textarea, select, dialog")) return;
    const key = e.key.toLowerCase();
    if (key === "f") favorite();
    else if (key === "v") keep();
    else if (key === "x") discard();
    else if (key === "delete") trash();
    else if (key === "e") setDialog("tags");
    else if (key === "a") setDialog("album");
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      onKey(e);
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
    };
  }, []);
  return (
    <>
      <button
        type="button"
        className={styles.action}
        aria-pressed={asset.review_state === "kept"}
        onClick={keep}
        title="Vale (V)"
      >
        ✓ Vale
      </button>
      <button
        type="button"
        className={styles.action}
        aria-pressed={asset.review_state === "discarded"}
        onClick={discard}
        title="No vale (X)"
      >
        ✕ No vale
      </button>
      <button
        type="button"
        className={styles.action}
        aria-pressed={asset.is_favorite}
        onClick={favorite}
        title="Favorita (F)"
      >
        ★ Favorita
      </button>
      <button
        type="button"
        className={styles.action}
        aria-pressed={tagIds.length > 0}
        onClick={() => setDialog("tags")}
      >
        {tagIds.length > 0 ? `Etiquetas (${tagIds.length})` : "Etiquetas…"}
      </button>
      <button type="button" className={styles.action} onClick={() => setDialog("album")}>
        Álbum…
      </button>
      <button type="button" className={styles.action} onClick={() => setDialog("date")}>
        Fecha…
      </button>
      {extra}
      <button type="button" className={styles.action} onClick={trash} title="Eliminar (Supr)">
        Eliminar
      </button>
      {dialog === "album" && (
        <AlbumPicker
          spaceId={spaceId}
          count={1}
          onClose={() => setDialog(null)}
          onPick={(album) => {
            setDialog(null);
            void actions.addToAlbum(ids, album.id, album.name);
          }}
        />
      )}
      {dialog === "tags" && (
        <TagPicker spaceId={spaceId} ids={ids} tagsOf={() => tagIds} onClose={() => setDialog(null)} />
      )}
      {dialog === "date" && (
        <DateDialog
          count={1}
          initial={asset.taken_at}
          onClose={() => setDialog(null)}
          onSet={(value) => {
            setDialog(null);
            void actions.setDate(ids, value);
          }}
          onShift={(minutes) => {
            setDialog(null);
            void actions.shiftDate(ids, minutes);
          }}
        />
      )}
    </>
  );
}
