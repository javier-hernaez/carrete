import { useState } from "react";

import { Button } from "../../design-system/components/Button";
import { Dialog } from "../../design-system/components/Dialog";
import page from "../page.module.css";
import { hideFolderTip } from "./tip";
import styles from "./upload.module.css";

/** Antes de elegir fotos sueltas: juntarlas en una carpeta y subirla entera. */
export function FolderTip({
  app,
  limit,
  onFolder,
  onPhotos,
  onClose,
}: {
  /** En la app de Android; si no, en el navegador de un ordenador. */
  app: boolean;
  limit: number | undefined;
  onFolder: () => void;
  onPhotos: () => void;
  onClose: () => void;
}) {
  const [hide, setHide] = useState(false);
  const leave = (then?: () => void) => {
    if (hide) hideFolderTip();
    onClose();
    then?.();
  };
  return (
    <Dialog title="¿Vas a subir muchas?" onClose={() => leave()} light>
      <div className={styles.tip}>
        <p>
          Júntalas antes en una carpeta y súbela entera.{" "}
          {app
            ? `Así van todas de una vez: sueltas, Android solo deja elegir ${limit ?? "unas cuantas"} de cada vez.`
            : "Así no se te queda ninguna atrás y, al terminar, puedes crear un álbum con su nombre."}
        </p>
        <ol>
          <li>
            {app
              ? "En la galería o en la app de archivos del móvil, marca las fotos y cópialas a una carpeta nueva, dentro de DCIM o de Pictures."
              : "Crea una carpeta en el ordenador y mete dentro todo lo que quieras subir."}
          </li>
          <li>
            {app
              ? "Vuelve aquí y elige esa carpeta."
              : "Elige aquí esa carpeta, o arrástrala a esta pantalla."}
          </li>
        </ol>
        {app && (
          <p className={styles.pickHint}>Un álbum de Google Fotos no es una carpeta del móvil: no sirve.</p>
        )}
        <div className={styles.tipButtons}>
          <Button variant="primary" icon="albums" onClick={() => leave(onFolder)}>
            Elegir la carpeta
          </Button>
          <Button onClick={() => leave(onPhotos)}>Seguir con fotos sueltas</Button>
        </div>
        <label className={page.choice}>
          <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
          No volver a mostrar este consejo
        </label>
      </div>
    </Dialog>
  );
}
