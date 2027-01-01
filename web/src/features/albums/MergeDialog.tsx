import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, type Album } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { Button } from "../../design-system/components/Button";
import { Alert } from "../../design-system/components/Card";
import { Dialog } from "../../design-system/components/Dialog";
import { useAlbums } from "../selection/albums";
import { showToast } from "../toast/toast";
import { albumRange } from "./range";
import styles from "./albums.module.css";

/** Traer a este álbum las fotos de otros, que dejan de existir. */
export function MergeDialog({
  spaceId,
  into,
  onClose,
}: {
  spaceId: string;
  into: Album;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const albums = useAlbums(spaceId);
  const [chosen, setChosen] = useState<string[]>([]);
  const others = (albums.data ?? []).filter((a) => a.id !== into.id);
  const picked = others.filter((a) => chosen.includes(a.id));
  const losingLink = picked.filter((a) => a.shared).map((a) => `«${a.name}»`);
  const merge = useMutation({
    mutationFn: () =>
      api.mergeAlbums(
        spaceId,
        into.id,
        picked.map((a) => a.id),
      ),
    onSuccess: async () => {
      onClose();
      showToast(
        picked.length === 1
          ? `«${picked[0]?.name}» ya está en «${into.name}»`
          : `${picked.length} álbumes unidos a «${into.name}»`,
      );
      await Promise.all(
        ["albums", "album", "assets", "asset", "tags"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });
  return (
    <Dialog title={`Unir a «${into.name}»`} onClose={onClose}>
      {albums.isSuccess && others.length === 0 ? (
        <p>No hay más álbumes en este espacio.</p>
      ) : (
        <>
          <p className={styles.hint}>
            Las fotos de los que marques pasan a «{into.name}» y esos álbumes desaparecen. No se borra ninguna
            foto, y las que estén en varios salen una sola vez.
          </p>
          <ul className={styles.mergeList}>
            {others.map((album) => (
              <li key={album.id}>
                <label className={styles.mergeItem}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(album.id)}
                    onChange={(e) =>
                      setChosen((now) =>
                        e.target.checked ? [...now, album.id] : now.filter((id) => id !== album.id),
                      )
                    }
                  />
                  <span className={styles.mergeName}>
                    {album.name}
                    <span className={styles.muted}>
                      {album.first && `${albumRange(album.first, album.last)} · `}
                      {album.count} {album.count === 1 ? "elemento" : "elementos"}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {picked.length > 0 && into.shared && (
            <Alert>«{into.name}» tiene un enlace público: quien lo tenga verá también estas fotos.</Alert>
          )}
          {losingLink.length > 0 && (
            <Alert>El enlace público de {losingLink.join(", ")} dejará de funcionar.</Alert>
          )}
          {merge.isError && <Alert tone="danger">{errorMessage(merge.error)}</Alert>}
          <div className={styles.dialogButtons}>
            <Button onClick={onClose}>Cancelar</Button>
            <Button
              variant="primary"
              disabled={picked.length === 0 || merge.isPending}
              onClick={() => merge.mutate()}
            >
              {picked.length > 1 ? `Unir ${picked.length} álbumes` : "Unir"}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
