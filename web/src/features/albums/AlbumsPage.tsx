import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import { api, type Album } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { PageTitle } from "../../app/PageTitle";
import { canEdit, useSession } from "../../app/session";
import { Button } from "../../design-system/components/Button";
import { Dialog } from "../../design-system/components/Dialog";
import { EmptyState } from "../../design-system/components/EmptyState";
import { TextField } from "../../design-system/components/Field";
import { Icon } from "../../design-system/components/Icon";
import { t } from "../../i18n";
import { dayKey } from "../photos/format";
import { Scrubber } from "../photos/Scrubber";
import { useAlbums } from "../selection/albums";
import { AlbumFilterBar } from "./AlbumFilterBar";
import styles from "./albums.module.css";
import { anyAlbumFilter, filterAlbums, readAlbumFilters, withoutAlbumFilters } from "./filters";
import { albumRange, byYear, splitPinned } from "./range";
import { Suggestions } from "./Suggestions";

export function AlbumsPage() {
  const { me, space } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const albums = useAlbums(space?.id ?? "");
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api.createAlbum(space?.id ?? "", name),
    onSuccess: async (album) => {
      await queryClient.invalidateQueries({ queryKey: ["albums"] });
      await navigate(`/albumes/${album.id}`);
    },
  });
  if (!space) return null;
  const editor = canEdit(space);
  const all = albums.data ?? [];
  const filters = readAlbumFilters(params);
  const filtered = anyAlbumFilter(filters);
  const found = filterAlbums(all, filters);
  const { pinned, rest } = splitPinned(found);
  const years = byYear(rest);
  const sections = [...(pinned.length > 0 ? [{ year: "Fijados", albums: pinned }] : []), ...years];
  return (
    <div>
      <PageTitle
        sub={filtered ? `${found.length} de ${all.length}` : me.spaces.length > 1 ? space.name : undefined}
        actions={
          editor && (
            <Button icon="plus" onClick={() => setCreating(true)}>
              Nuevo
            </Button>
          )
        }
      >
        Álbumes
      </PageTitle>
      {creating && (
        <Dialog title="Nuevo álbum" onClose={() => setCreating(false)}>
          <form
            className={styles.create}
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <TextField
              label="Nombre"
              placeholder="Asturias 2025"
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={create.isError ? errorMessage(create.error) : undefined}
              // Se ha abierto justo para escribirlo.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
            />
            <Button type="submit" variant="primary" disabled={!name.trim() || create.isPending}>
              Crear
            </Button>
          </form>
        </Dialog>
      )}
      {all.length > 1 && <AlbumFilterBar spaceId={space.id} albums={all} />}
      {editor && !filtered && <Suggestions spaceId={space.id} />}
      {albums.isSuccess && albums.data.length === 0 ? (
        <EmptyState title={t("albums.empty.title")}>{t("albums.empty.text")}</EmptyState>
      ) : filtered && found.length === 0 ? (
        <EmptyState
          title="Ningún álbum cumple todo eso"
          action={
            <Button onClick={() => setParams(withoutAlbumFilters(params), { replace: true })}>
              Ver todos los álbumes
            </Button>
          }
        />
      ) : (
        <Years>
          {sections.map(({ year, albums: list }) => (
            <section key={year} aria-label={year} className={styles.year}>
              {/* Un solo año no necesita rótulo: la fecha de cada álbum ya lo dice. */}
              {sections.length > 1 && <h2 className={styles.yearTitle}>{year}</h2>}
              <ul className={styles.grid}>
                {list.map((album) => (
                  <li key={album.id} data-day={album.last && !album.pinned ? dayKey(album.last) : undefined}>
                    <AlbumCard album={album} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Years>
      )}
    </div>
  );
}

/** La lista con el asa de Fotos para recorrerla rápido: al arrastrarla dice por qué mes se va. */
function Years({ children }: { children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!list.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry && setHeight(entry.contentRect.height));
    observer.observe(list.current);
    return () => observer.disconnect();
  }, []);
  const dayAt = (offset: number) => {
    // Los fijados y los que no tienen fotos no siguen el orden: por ellos no se dice ningún mes.
    const cards = [...(list.current?.querySelectorAll("li") ?? [])];
    const passed = cards.findLast((c) => c.getBoundingClientRect().top + window.scrollY <= offset);
    return (passed ?? cards[0])?.dataset.day;
  };
  return (
    <>
      <div ref={list}>{children}</div>
      <Scrubber height={height} dayAt={dayAt} screens={1.5} />
    </>
  );
}

const RETRY_MS = 5000;

/** La portada de un álbum recién subido puede no estar lista: se deja el hueco y se vuelve a probar. */
function Cover({ id }: { id: string }) {
  const [tries, setTries] = useState(0);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting || tries >= 60) return;
    const timer = window.setTimeout(() => {
      setTries((n) => n + 1);
      setWaiting(false);
    }, RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, tries]);
  if (waiting) return <Icon name="image" size={32} />;
  const again = tries > 0 ? `?intento=${tries}` : "";
  return (
    <img
      src={`/api/v1/assets/${id}/preview${again}`}
      alt=""
      loading="lazy"
      onError={() => setWaiting(true)}
    />
  );
}

function AlbumCard({ album }: { album: Album }) {
  return (
    <Link to={`/albumes/${album.id}`} className={styles.card}>
      <div className={styles.cover}>
        {album.cover_asset_id ? (
          <Cover key={album.cover_asset_id} id={album.cover_asset_id} />
        ) : (
          <Icon name="image" size={32} />
        )}
      </div>
      <div className={styles.cardText}>
        <strong className={styles.cardName}>{album.name}</strong>
        <span className={styles.muted}>
          {album.first && `${albumRange(album.first, album.last)} · `}
          {album.count} {album.count === 1 ? "elemento" : "elementos"}
        </span>
        {album.notes && <span className={styles.cardNotes}>{album.notes}</span>}
      </div>
    </Link>
  );
}
