import { useState } from "react";

import type { Album } from "../../api/client";
import { Button } from "../../design-system/components/Button";
import { Dialog } from "../../design-system/components/Dialog";
import page from "../page.module.css";
import { albumNamed } from "./albumNames";
import { androidBridge, useBackup } from "./android";
import styles from "./upload.module.css";

const labelOf = (name: string) => (name === "Camera" ? "Cámara" : name);

/** En la app: varias carpetas de la galería de una vez, cada una a un álbum con su nombre. */
export function GalleryFolders({
  spaceId,
  albums,
  onClose,
}: {
  spaceId: string;
  albums: readonly Album[];
  onClose: () => void;
}) {
  const bridge = androidBridge();
  const [state] = useBackup();
  const [chosen, setChosen] = useState<string[]>([]);
  const folders = state?.folders ?? [];
  const total = folders.reduce((sum, f) => sum + (chosen.includes(f.id) ? f.count : 0), 0);
  return (
    <Dialog title="Carpetas a álbumes" onClose={onClose} light>
      {!state || state.access !== "all" ? (
        <div className={styles.tip}>
          <p>
            {state?.access === "some"
              ? "Ahora la app solo puede ver unas fotos concretas. Elige «Permitir todo» para que salgan tus carpetas."
              : "Para enseñarte las carpetas de tu galería, la app necesita permiso para ver las fotos."}
          </p>
          <div className={styles.tipButtons}>
            <Button variant="primary" onClick={() => bridge?.askGallery?.()}>
              Dar permiso a la galería
            </Button>
          </div>
        </div>
      ) : folders.length === 0 ? (
        <p>Aún no hay fotos en la galería de este móvil.</p>
      ) : (
        <div className={styles.tip}>
          <p>Marca las que quieras subir: cada una irá a un álbum con su nombre.</p>
          <fieldset className={page.choices}>
            <legend className="visually-hidden">Carpetas de la galería</legend>
            {folders.map((f) => (
              <label key={f.id} className={page.choice}>
                <input
                  type="checkbox"
                  checked={chosen.includes(f.id)}
                  onChange={(e) =>
                    setChosen((now) => (e.target.checked ? [...now, f.id] : now.filter((id) => id !== f.id)))
                  }
                />
                <span className={page.grow}>{labelOf(f.name)}</span>
                <span className={page.muted}>
                  {albumNamed(albums, labelOf(f.name)) && "ya hay álbum · "}
                  {f.count}
                </span>
              </label>
            ))}
          </fieldset>
          <div className={styles.tipButtons}>
            <Button
              variant="primary"
              icon="upload"
              disabled={chosen.length === 0}
              onClick={() => {
                bridge?.uploadFolders?.(JSON.stringify({ spaceId, folders: chosen }));
                onClose();
              }}
            >
              {chosen.length === 0
                ? "Subir"
                : `Subir ${chosen.length} ${chosen.length === 1 ? "carpeta" : "carpetas"} (${total})`}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
