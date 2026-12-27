import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";

import { api, type AssetItem, type PublicAlbum } from "../../api/client";
import { errorMessage, hasCode } from "../../app/errors";
import { Button } from "../../design-system/components/Button";
import { Alert } from "../../design-system/components/Card";
import { EmptyState } from "../../design-system/components/EmptyState";
import { TextField } from "../../design-system/components/Field";
import { Logo } from "../../design-system/components/Logo";
import { thumbHashToPlaceholder } from "../../media/thumbhash";
import { AuthLayout } from "../auth/AuthLayout";
import auth from "../auth/auth.module.css";
import { formatDay, formatDuration } from "../photos/format";
import { turned, type MediaSource } from "../photos/source";
import { Viewer } from "../photos/Viewer";
import styles from "./share.module.css";

/** Un álbum visto desde un enlace público, sin cuenta. */
export function SharedAlbumPage() {
  const { token = "" } = useParams();
  const album = useQuery({
    queryKey: ["public-album", token],
    queryFn: () => api.publicAlbum(token),
    staleTime: Infinity,
  });
  if (album.data) return <SharedAlbum token={token} album={album.data} />;
  if (hasCode(album.error, "share_password_required"))
    return <Unlock token={token} onDone={() => void album.refetch()} />;
  if (album.isError)
    return (
      <AuthLayout title="No se puede abrir" intro={errorMessage(album.error)}>
        {hasCode(album.error, "invalid_link") ? (
          <p className={auth.note}>Pídele un enlace nuevo a quien te lo mandó.</p>
        ) : (
          <Button onClick={() => void album.refetch()}>Reintentar</Button>
        )}
      </AuthLayout>
    );
  return <main className={auth.page} aria-busy="true" aria-label="Cargando" />;
}

function Unlock({ token, onDone }: { token: string; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const unlock = useMutation({ mutationFn: () => api.unlockAlbum(token, password), onSuccess: onDone });
  return (
    <AuthLayout title="Álbum con contraseña" intro="Te la tiene que dar quien te mandó el enlace.">
      <form
        className={auth.form}
        onSubmit={(e) => {
          e.preventDefault();
          unlock.mutate();
        }}
      >
        <TextField
          label="Contraseña"
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={unlock.isError ? errorMessage(unlock.error) : undefined}
          required
        />
        <Button type="submit" variant="primary" disabled={unlock.isPending}>
          Ver el álbum
        </Button>
      </form>
    </AuthLayout>
  );
}

type PublicItem = PublicAlbum["items"][number];

/** Lo justo para que el visor las trate como las demás. */
function toAsset(item: PublicItem): AssetItem {
  return {
    id: item.id,
    kind: item.kind,
    taken_at: `${item.day}T00:00:00`,
    taken_at_offset: null,
    date_doubtful: false,
    width: item.width,
    height: item.height,
    rotation: item.rotation,
    duration_ms: item.duration_ms,
    thumbhash: item.thumbhash,
    review_state: "kept",
    is_favorite: false,
    processing_state: "ready",
    source: "other",
    tag_ids: [],
    comments: 0,
  };
}

function SharedAlbum({ token, album }: { token: string; album: PublicAlbum }) {
  const base = `/api/v1/public/albums/${encodeURIComponent(token)}`;
  const [params, setParams] = useSearchParams();
  const items = useMemo(() => album.items.map(toAsset), [album.items]);
  const ready = useMemo(
    () => new Set(album.items.filter((i) => i.video_ready).map((i) => i.id)),
    [album.items],
  );
  const source = useMemo<MediaSource>(
    () => ({
      preview: (item) => turned(`${base}/items/${item.id}/preview`, item),
      video: (id) => `${base}/video/${id}`,
      original: album.allow_download ? (id) => `${base}/original/${id}` : null,
      videoReady: (id) => ready.has(id),
    }),
    [base, album.allow_download, ready],
  );
  useEffect(() => {
    const previous = document.title;
    document.title = album.name;
    return () => {
      document.title = previous;
    };
  }, [album.name]);

  const viewing = params.get("ver");
  const index = viewing ? items.findIndex((i) => i.id === viewing) : -1;
  const [autoPlay, setAutoPlay] = useState(false);
  const open = (i: number, play = false) => {
    const id = items[i]?.id;
    if (!id) return;
    setAutoPlay(play);
    setParams({ ver: id }, { replace: viewing !== null });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Logo />
      </header>
      <main>
        <h1 className={styles.title}>{album.name}</h1>
        {album.description && <p className={styles.description}>{album.description}</p>}
        <div className={styles.tools}>
          <p className={styles.muted}>
            {items.length} {items.length === 1 ? "elemento" : "elementos"}
          </p>
          {items.length > 1 && <Button onClick={() => open(0, true)}>Pase de fotos</Button>}
        </div>
        {items.length === 0 ? (
          <EmptyState title="Este álbum está vacío">Puede que añadan fotos más tarde.</EmptyState>
        ) : (
          <ul className={styles.grid} aria-label="Fotos del álbum">
            {items.map((item, i) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={styles.thumb}
                  style={{ backgroundColor: thumbHashToPlaceholder(item.thumbhash).color }}
                  onClick={() => open(i)}
                  aria-label={`${item.kind === "video" ? "Vídeo" : "Foto"} del ${formatDay(item.taken_at.slice(0, 10))}`}
                >
                  <img
                    src={turned(`${base}/items/${item.id}/thumb`, item)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                  {item.kind === "video" && (
                    <span className={styles.badge}>▶ {formatDuration(item.duration_ms)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {album.allow_download && items.length > 0 && (
          <Alert>Para guardar una foto, ábrela y pulsa el botón de descargar.</Alert>
        )}
      </main>
      {index >= 0 && (
        <Viewer
          items={items}
          index={index}
          onIndex={(i) => open(i, autoPlay)}
          onClose={() => setParams({}, { replace: true })}
          source={source}
          hideInfo
          autoPlay={autoPlay}
        />
      )}
    </div>
  );
}
