import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api, type Album } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { Button } from "../../design-system/components/Button";
import { Alert } from "../../design-system/components/Card";
import { Dialog } from "../../design-system/components/Dialog";
import { albumNamed } from "./albumNames";
import type { FolderGroup, Picked } from "./folders";
import styles from "./upload.module.css";

/** Antes de subir carpetas: cada una a un álbum con su nombre, o todo sin álbum. */
export function FolderAlbums({
  spaceId,
  groups,
  albums,
  onUpload,
  onClose,
}: {
  spaceId: string;
  groups: FolderGroup[];
  albums: readonly Album[];
  onUpload: (files: Picked[], albumId: string | null) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const named = groups.filter((g) => g.name !== null);
  const loose = groups.find((g) => g.name === null)?.files.length ?? 0;
  const start = useMutation({
    mutationFn: async () => {
      // Primero todos los álbumes: si uno falla, no se queda la mitad subiendo.
      const known = [...albums];
      const targets: { files: Picked[]; album: string | null }[] = [];
      for (const { name, files } of groups) {
        let album = name === null ? null : albumNamed(known, name);
        if (name !== null && !album) {
          album = await api.createAlbum(spaceId, name);
          known.push(album);
        }
        targets.push({ files, album: album?.id ?? null });
      }
      return targets;
    },
    onSuccess: (targets) => {
      for (const { files, album } of targets) onUpload(files, album);
      onClose();
    },
    // También si falló a medias: los que sí se crearon ya existen, y al repetir se aprovechan.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["albums"] }),
  });
  return (
    <Dialog
      title={named.length === 1 ? "¿Un álbum con esta carpeta?" : "¿Un álbum por cada carpeta?"}
      onClose={onClose}
    >
      <div className={styles.tip}>
        <ul className={styles.folders}>
          {named.map(({ name, files }) => (
            <li key={name}>
              <span className={styles.folderName}>{name}</span>
              <span className={styles.pickHint}>
                {files.length}
                {albumNamed(albums, name ?? "") && " · se añaden al que ya hay"}
              </span>
            </li>
          ))}
          {loose > 0 && (
            <li>
              <span className={styles.folderName}>Sueltas</span>
              <span className={styles.pickHint}>{loose} · sin álbum</span>
            </li>
          )}
        </ul>
        {start.isError && <Alert tone="danger">{errorMessage(start.error)}</Alert>}
        <div className={styles.tipButtons}>
          <Button variant="primary" icon="albums" disabled={start.isPending} onClick={() => start.mutate()}>
            {named.length === 1 ? "Subir a su álbum" : `Subir a ${named.length} álbumes`}
          </Button>
          <Button
            disabled={start.isPending}
            onClick={() => {
              onUpload(
                groups.flatMap((g) => g.files),
                null,
              );
              onClose();
            }}
          >
            Subir sin álbum
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
