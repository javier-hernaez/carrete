import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useLocation } from "react-router";

import { useWakeLock } from "../../app/useWakeLock";
import styles from "./upload.module.css";
import { useUploadQueue } from "./useUploadQueue";

/**
 * Cómo va la subida, desde cualquier pantalla. También refresca las fotos al terminar y evita que el
 * móvil se duerma a mitad (el navegador para las subidas con la pantalla apagada).
 */
export function UploadStatus() {
  const queryClient = useQueryClient();
  const { items, running } = useUploadQueue();
  const { pathname } = useLocation();
  useWakeLock(running);

  // Una que ya estaba también cambia algo si se subía a un álbum: ha entrado en él.
  const finished = items.filter((i) => i.status === "done" || (i.status === "duplicate" && i.albumId)).length;
  useEffect(() => {
    if (running || finished === 0) return;
    for (const key of ["assets", "counters", "albums", "album", "tags"])
      void queryClient.invalidateQueries({ queryKey: [key] });
  }, [running, finished, queryClient]);

  // La app acaba de crear álbumes con las carpetas elegidas.
  useEffect(() => {
    const onAlbums = () => void queryClient.invalidateQueries({ queryKey: ["albums"] });
    window.addEventListener("carrete-albumes", onAlbums);
    return () => {
      window.removeEventListener("carrete-albumes", onAlbums);
    };
  }, [queryClient]);

  if (pathname === "/subir") return null;
  const failed = items.filter((i) => i.status === "error").length;
  if (!running && failed === 0) return null;
  const settled = items.filter((i) => ["done", "duplicate", "error"].includes(i.status)).length;
  const progress = items.reduce((sum, i) => sum + (i.status === "error" ? 1 : i.progress), 0) / items.length;
  return (
    <Link to="/subir" className={styles.pill}>
      {running ? (
        <>
          <progress max={1} value={progress} aria-hidden="true" />
          Subiendo {settled} de {items.length}
        </>
      ) : (
        `${failed} sin subir: ver por qué`
      )}
    </Link>
  );
}
