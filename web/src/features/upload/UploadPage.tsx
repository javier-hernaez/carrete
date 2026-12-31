import { useRef, useState, type DragEvent } from "react";
import { Link, useSearchParams } from "react-router";

import { PageTitle } from "../../app/PageTitle";
import { canEdit, useSession } from "../../app/session";
import { Button } from "../../design-system/components/Button";
import { Alert } from "../../design-system/components/Card";
import { EmptyState } from "../../design-system/components/EmptyState";
import { Icon } from "../../design-system/components/Icon";
import { IconButton } from "../../design-system/components/IconButton";
import { cx } from "../../design-system/cx";
import { AlbumPicker } from "../selection/AlbumPicker";
import { useAlbums } from "../selection/albums";
import { androidBridge, isMobileBrowser } from "./android";
import { AppQueue } from "./AppQueue";
import { byFolder, filesFromDataTransfer, filesFromInput, type FolderGroup, type Picked } from "./folders";
import { isMedia, uploadQueue, type QueueItem } from "./queue";
import { FolderAlbums } from "./FolderAlbums";
import { GalleryFolders } from "./GalleryFolders";
import { Imports } from "./Imports";
import { FolderTip } from "./FolderTip";
import { folderTipHidden } from "./tip";
import { useUploadQueue } from "./useUploadQueue";
import styles from "./upload.module.css";

const STATUS: Record<QueueItem["status"], string> = {
  waiting: "En cola",
  hashing: "Preparando",
  uploading: "Subiendo",
  done: "Subida",
  duplicate: "Ya estaba",
  error: "Error",
};

export function UploadPage() {
  const { space } = useSession();
  const { items, running } = useUploadQueue();
  const [dragging, setDragging] = useState(false);
  const [tip, setTip] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [groups, setGroups] = useState<FolderGroup[] | null>(null);
  const [gallery, setGallery] = useState(false);
  const [params, setParams] = useSearchParams();
  const albums = useAlbums(space?.id ?? "");
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const bridge = androidBridge();
  const mobile = isMobileBrowser();
  const phone = mobile || !!bridge;

  if (!space)
    return <EmptyState title="Primero crea un espacio">Ve a «Más → Espacio y miembros».</EmptyState>;
  if (!canEdit(space))
    return (
      <EmptyState title="Solo puedes ver este espacio">
        Con el rol de lector no se pueden subir fotos.
      </EmptyState>
    );

  // El álbum va en la dirección: así llega desde el propio álbum y «atrás» no lo pierde.
  const wanted = params.get("album");
  const album = albums.data?.find((a) => a.id === wanted) ?? null;
  const setAlbum = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("album", id);
    else next.delete("album");
    setParams(next, { replace: true });
  };
  const add = (list: Picked[]) => {
    const media = list.filter((p) => isMedia(p.file));
    const found = album ? [] : byFolder(media);
    if (found.some((g) => g.name !== null)) setGroups(found);
    else uploadQueue.add(media, space.id, album?.id ?? null);
  };
  const viaApp = (what: "photos" | "folder") => {
    if (album) bridge?.pickTo?.(what, space.id, album.id);
    else if (what === "photos") bridge?.pickPhotos(space.id);
    else bridge?.pickFolder?.(space.id);
  };
  const pickPhotos = () => (bridge ? viaApp("photos") : files.current?.click());
  const pickFolder = () => (bridge ? viaApp("folder") : folder.current?.click());
  // Una app antigua las subiría sin álbum: mejor no empezar que dejarlas donde no se esperan.
  const oldApp = !!album && !!bridge && !bridge.pickTo;
  // Aún no se sabe cuál es el álbum de la dirección: elegir ya las mandaría sin él.
  const unsure = !!wanted && albums.isPending;
  // Solo donde se pueden elegir carpetas: en el navegador de un móvil el consejo no serviría de nada.
  const folders = bridge ? !!bridge.pickFolder : !mobile;
  const startPhotos = () => (folders && !folderTipHidden() ? setTip(true) : pickPhotos());
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    add(await filesFromDataTransfer(e.dataTransfer));
  };

  const done = items.filter((i) => i.status === "done").length;
  const dup = items.filter((i) => i.status === "duplicate").length;
  const failed = items.filter((i) => i.status === "error").length;
  const total = items.length;
  // Al terminar, el paso siguiente: ver el álbum en el que han entrado y revisar lo que no tiene.
  const into = items.findLast((i) => i.albumId && (i.status === "done" || i.status === "duplicate"))?.albumId;
  const loose = items.some((i) => i.status === "done" && !i.albumId);

  return (
    <div>
      <PageTitle>Subir a «{space.name}»</PageTitle>
      <div className={styles.target}>
        <Icon name="albums" />
        <div className={styles.targetText}>
          <strong>{album ? `Al álbum «${album.name}»` : "Sin álbum"}</strong>
          <span>
            {album ? "Van directas a él y no pasan por Revisar." : "Esperarán en Revisar, o elige un álbum."}
          </span>
        </div>
        <Button onClick={() => setChoosing(true)}>{album ? "Cambiar" : "Elegir álbum"}</Button>
        {album && <IconButton icon="close" label="Subir sin álbum" onClick={() => setAlbum(null)} />}
      </div>
      {choosing && (
        <AlbumPicker
          spaceId={space.id}
          count={0}
          title="¿A qué álbum?"
          createLabel="Crear y elegir"
          onClose={() => setChoosing(false)}
          onPick={(picked) => {
            setChoosing(false);
            setAlbum(picked.id);
          }}
        />
      )}
      {oldApp && (
        <Alert tone="warning">
          <p>Para subir directas a un álbum hay que actualizar la app.</p>
          {bridge.update && <Button onClick={() => bridge.update?.()}>Actualizar la app</Button>}
        </Alert>
      )}
      {/* Soltar ficheros es un atajo de escritorio; los dos botones de dentro son el equivalente accesible. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className={cx(phone ? styles.pick : styles.drop, dragging && styles.dragging)}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => void onDrop(e)}
      >
        {!phone && (
          <>
            <Icon name="upload" size={40} />
            <p className={styles.dropText}>
              Arrastra aquí fotos, vídeos o carpetas (cada una puede ser un álbum)
            </p>
          </>
        )}
        <div className={styles.buttons}>
          {bridge ? (
            <>
              <Button variant="primary" icon="photos" onClick={startPhotos} disabled={oldApp || unsure}>
                Elegir fotos
              </Button>
              {folders && (
                <Button icon="albums" onClick={pickFolder} disabled={oldApp || unsure}>
                  Elegir una carpeta
                </Button>
              )}
              {bridge.uploadFolders && !album && (
                <Button icon="albums" onClick={() => setGallery(true)}>
                  Varias carpetas, cada una a su álbum
                </Button>
              )}
              <Button icon="export" onClick={() => files.current?.click()}>
                Elegir ficheros o un .zip
              </Button>
            </>
          ) : (
            <>
              <Button variant="primary" icon="photos" onClick={startPhotos} disabled={unsure}>
                Elegir fotos y vídeos
              </Button>
              {folders && (
                <Button icon="albums" onClick={pickFolder} disabled={oldApp || unsure}>
                  Elegir una carpeta
                </Button>
              )}
            </>
          )}
        </div>
        <p className={styles.pickHint}>
          {bridge
            ? `${
                bridge.pickLimit
                  ? `Hasta ${bridge.pickLimit()} fotos de cada vez; una carpeta, entera. `
                  : "Las fotos sueltas tienen un máximo por vez. "
              }${
                bridge.pickFolder
                  ? "Sigue en segundo plano aunque apagues la pantalla."
                  : "Actualiza la app en Ajustes para poder elegir carpetas enteras."
              }`
            : mobile
              ? "Deja esta pantalla abierta hasta que termine. Con la app de Android (Ajustes → App para el móvil) se suben en segundo plano."
              : "También un .zip exportado de WhatsApp o de Google Fotos (Takeout): se importa con sus fechas."}
        </p>
        <input
          ref={files}
          type="file"
          multiple
          accept="image/*,video/*,.heic,.heif,.zip,application/zip"
          hidden
          aria-label="Elegir fotos y vídeos"
          onChange={(e) => {
            add(filesFromInput(e.target.files));
            e.target.value = "";
          }}
        />
        <input
          ref={folder}
          type="file"
          hidden
          aria-label="Elegir una carpeta"
          {...{ webkitdirectory: "" }}
          onChange={(e) => {
            add(filesFromInput(e.target.files));
            e.target.value = "";
          }}
        />
      </div>

      {tip && (
        <FolderTip
          app={!!bridge}
          limit={bridge?.pickLimit?.()}
          onFolder={pickFolder}
          onPhotos={pickPhotos}
          onClose={() => setTip(false)}
        />
      )}
      {groups && (
        <FolderAlbums
          spaceId={space.id}
          groups={groups}
          albums={albums.data ?? []}
          onUpload={(list, albumId) => uploadQueue.add(list, space.id, albumId)}
          onClose={() => setGroups(null)}
        />
      )}
      {gallery && (
        <GalleryFolders spaceId={space.id} albums={albums.data ?? []} onClose={() => setGallery(false)} />
      )}
      <AppQueue />
      <Imports spaceId={space.id} />
      {total > 0 && (
        <section aria-label="Cola de subida" className={styles.queue}>
          <div className={styles.summary} role="status" aria-live="polite">
            {running
              ? `Subiendo… ${done + dup} de ${total}`
              : `${done} subidas, ${dup} ya estaban, ${failed} errores`}
          </div>
          {!running && (
            <div className={styles.buttons}>
              {failed > 0 && (
                <Button onClick={() => uploadQueue.retryFailed()}>Reintentar los fallidos</Button>
              )}
              <Button variant="ghost" onClick={() => uploadQueue.clearFinished()}>
                Limpiar la lista
              </Button>
              {into && (
                <Link to={`/albumes/${into}`} className={styles.link}>
                  Ver el álbum
                </Link>
              )}
              {loose && (
                <Link to="/revisar" className={styles.link}>
                  Revisar lo subido
                </Link>
              )}
            </div>
          )}
          {failed > 0 && !running && (
            <Alert tone="warning">Algunos ficheros no se pudieron subir. Mira el motivo en la lista.</Alert>
          )}
          <ul className={styles.list}>
            {items.map((item) => (
              <li key={item.id} className={styles.item}>
                <div className={styles.itemName} title={item.relativePath ?? item.name}>
                  {item.name}
                </div>
                <div className={cx(styles.status, styles[item.status])}>
                  {item.error ?? STATUS[item.status]}
                </div>
                <progress
                  className={styles.progress}
                  max={1}
                  value={item.progress}
                  aria-label={`Progreso de ${item.name}`}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
