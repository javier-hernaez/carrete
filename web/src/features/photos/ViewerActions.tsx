import { useEffect, useEffectEvent, useState } from "react";

import type { AssetItem } from "../../api/client";
import { ActionButton, ActionRow } from "../../design-system/components/ActionButton";
import { Dialog } from "../../design-system/components/Dialog";
import type { IconName } from "../../design-system/components/Icon";
import { Menu, MenuItem } from "../../design-system/components/Menu";
import { AlbumPicker } from "../selection/AlbumPicker";
import { DateDialog } from "../selection/DateDialog";
import { TagPicker } from "../tags/TagPicker";
import { useAssetActions } from "./actions";

/** Botones de organizar dentro del visor. */
export function ViewerActions({
  spaceId,
  asset,
  onRemoved,
  extra = [],
}: {
  spaceId: string;
  asset: AssetItem;
  onRemoved: () => void;
  /** Lo propio de la vista (portada, quitar del álbum), dentro de «Más». */
  extra?: { icon: IconName; label: string; run: () => void }[];
}) {
  const actions = useAssetActions(spaceId);
  const [dialog, setDialog] = useState<"album" | "tags" | "date" | "more" | null>(null);
  const ids = [asset.id];
  const tagIds = asset.tag_ids ?? [];
  const keep = () => void actions.review(ids, asset.review_state === "kept" ? "pending" : "kept");
  const discard = () => {
    if (asset.review_state !== "discarded") onRemoved();
    void actions.review(ids, asset.review_state === "discarded" ? "pending" : "discarded");
  };
  const favorite = () => void actions.favorite(ids, !asset.is_favorite);
  const isPhoto = asset.kind === "photo";
  const rotate = () => void actions.rotate(ids);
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
    else if (key === "r" && isPhoto) rotate();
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
  const run = (action: () => void) => () => {
    setDialog(null);
    action();
  };
  return (
    <>
      <ActionRow>
        <ActionButton
          icon="check"
          label="Vale"
          aria-pressed={asset.review_state === "kept"}
          onClick={keep}
          title="Vale (V)"
        />
        <ActionButton
          icon="close"
          label="No vale"
          aria-pressed={asset.review_state === "discarded"}
          onClick={discard}
          title="No vale (X)"
        />
        <ActionButton
          icon="star"
          label="Favorita"
          aria-pressed={asset.is_favorite}
          onClick={favorite}
          title="Favorita (F)"
        />
        <ActionButton icon="albums" label="Álbum" onClick={() => setDialog("album")} title="Álbum (A)" />
        <ActionButton
          icon="tag"
          label="Etiquetas"
          count={tagIds.length}
          onClick={() => setDialog("tags")}
          title="Etiquetas (E)"
        />
        <ActionButton icon="more" label="Más" onClick={() => setDialog("more")} />
      </ActionRow>
      {dialog === "more" && (
        <Dialog title="Más acciones" onClose={() => setDialog(null)} light>
          <Menu>
            {isPhoto && (
              <MenuItem icon="rotate" onClick={run(rotate)}>
                Girar
              </MenuItem>
            )}
            <MenuItem icon="calendar" onClick={() => setDialog("date")}>
              Cambiar la fecha
            </MenuItem>
            {extra.map((e) => (
              <MenuItem key={e.label} icon={e.icon} onClick={run(e.run)}>
                {e.label}
              </MenuItem>
            ))}
            <MenuItem icon="trash" danger onClick={run(trash)}>
              Eliminar
            </MenuItem>
          </Menu>
        </Dialog>
      )}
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
