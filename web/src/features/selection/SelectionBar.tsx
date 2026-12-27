import { useState } from "react";

import type { AssetItem } from "../../api/client";
import { useBackHandler } from "../../app/back";
import { Button } from "../../design-system/components/Button";
import { ActionButton, ActionRow } from "../../design-system/components/ActionButton";
import { Dialog } from "../../design-system/components/Dialog";
import { IconButton } from "../../design-system/components/IconButton";
import { Menu, MenuItem } from "../../design-system/components/Menu";
import { downloadSelection } from "../export/download";
import { useAssetActions } from "../photos/actions";
import { canShareMedia, shareMedia } from "../share/shareMedia";
import { TagPicker } from "../tags/TagPicker";
import { AlbumPicker } from "./AlbumPicker";
import { DateDialog } from "./DateDialog";
import { LocationDialog } from "./LocationDialog";
import styles from "./selection.module.css";

interface SelectionBarProps {
  spaceId: string;
  ids: string[];
  items: AssetItem[];
  onClear: () => void;
  onSelectAll: () => void;
  /** Dentro de un álbum se puede además quitar de él. */
  albumId?: string | undefined;
  /** Con ``hideStandard``, las acciones de la vista (p. ej. «Recuperar») en vez de las normales. */
  extra?: ((actions: ReturnType<typeof useAssetActions>, ids: string[]) => React.ReactNode) | undefined;
  hideStandard?: boolean | undefined;
}

/** Barra de acciones sobre la selección: vale, descartar, favorita, etiquetas, álbum, fecha, eliminar. */
export function SelectionBar({
  spaceId,
  ids,
  items,
  onClear,
  onSelectAll,
  albumId,
  extra,
  hideStandard,
}: SelectionBarProps) {
  const actions = useAssetActions(spaceId);
  useBackHandler(onClear);
  const [dialog, setDialog] = useState<"album" | "tags" | "date" | "place" | "more" | null>(null);
  const done = (promise: Promise<unknown>) => {
    void promise.then(onClear);
  };
  const run = (action: () => void) => () => {
    setDialog(null);
    action();
  };
  const allFavorite = ids.every((id) => items.find((i) => i.id === id)?.is_favorite);
  return (
    <>
      {/* Ocupa en la página lo mismo que la barra fija, para que no tape la última fila de fotos. */}
      <div className={styles.placeholder} aria-hidden="true" />
      <div
        className={styles.bar}
        role="toolbar"
        aria-label="Acciones sobre la selección"
        data-selection-bar=""
      >
        <div className={styles.top}>
          <IconButton icon="close" label="Cancelar" onClick={onClear} />
          <span className={styles.count} aria-live="polite">
            {ids.length} {ids.length === 1 ? "seleccionada" : "seleccionadas"}
          </span>
          <Button variant="ghost" onClick={onSelectAll}>
            Todas
          </Button>
        </div>
        {hideStandard ? (
          <div className={styles.own}>{extra?.(actions, ids)}</div>
        ) : (
          <ActionRow>
            <ActionButton icon="check" label="Vale" onClick={() => done(actions.review(ids, "kept"))} />
            <ActionButton
              icon="close"
              label="Descartar"
              onClick={() => done(actions.review(ids, "discarded"))}
            />
            <ActionButton icon="albums" label="Álbum" onClick={() => setDialog("album")} />
            <ActionButton icon="tag" label="Etiquetas" onClick={() => setDialog("tags")} />
            <ActionButton icon="trash" label="Eliminar" onClick={() => done(actions.trash(ids))} />
            <ActionButton icon="more" label="Más" onClick={() => setDialog("more")} />
          </ActionRow>
        )}
        {dialog === "more" && (
          <Dialog title="Más acciones" onClose={() => setDialog(null)} light>
            <Menu>
              <MenuItem icon="star" onClick={run(() => done(actions.favorite(ids, !allFavorite)))}>
                {allFavorite ? "Quitar de favoritas" : "Marcar como favoritas"}
              </MenuItem>
              {canShareMedia() && (
                <MenuItem
                  icon="share"
                  onClick={run(() => void shareMedia(items.filter((i) => ids.includes(i.id))))}
                >
                  Compartir con otra app
                </MenuItem>
              )}
              <MenuItem icon="export" onClick={run(() => done(downloadSelection(spaceId, ids)))}>
                Descargar
              </MenuItem>
              {items.some((i) => i.kind === "photo" && ids.includes(i.id)) && (
                <MenuItem icon="rotate" onClick={run(() => done(actions.rotate(ids)))}>
                  Girar
                </MenuItem>
              )}
              <MenuItem icon="calendar" onClick={() => setDialog("date")}>
                Cambiar la fecha
              </MenuItem>
              <MenuItem icon="map" onClick={() => setDialog("place")}>
                Poner el lugar
              </MenuItem>
              {albumId && (
                <MenuItem icon="remove" onClick={run(() => done(actions.removeFromAlbum(ids, albumId)))}>
                  Quitar del álbum
                </MenuItem>
              )}
            </Menu>
          </Dialog>
        )}
        {dialog === "album" && (
          <AlbumPicker
            spaceId={spaceId}
            count={ids.length}
            onClose={() => setDialog(null)}
            onPick={(album) => {
              setDialog(null);
              done(actions.addToAlbum(ids, album.id, album.name));
            }}
          />
        )}
        {dialog === "tags" && (
          <TagPicker
            spaceId={spaceId}
            ids={ids}
            tagsOf={(id) => items.find((i) => i.id === id)?.tag_ids ?? []}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "date" && (
          <DateDialog
            count={ids.length}
            initial={ids.length === 1 ? items.find((i) => i.id === ids[0])?.taken_at : undefined}
            onClose={() => setDialog(null)}
            onSet={(value) => {
              setDialog(null);
              done(actions.setDate(ids, value));
            }}
            onShift={(minutes) => {
              setDialog(null);
              done(actions.shiftDate(ids, minutes));
            }}
          />
        )}
        {dialog === "place" && (
          <LocationDialog
            count={ids.length}
            onClose={() => setDialog(null)}
            onSet={(coords) => {
              setDialog(null);
              done(actions.setLocation(ids, coords));
            }}
          />
        )}
      </div>
    </>
  );
}
