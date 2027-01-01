import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { api, type AssetItem } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { PageTitle } from "../../app/PageTitle";
import { canEdit, isOwner, useSession } from "../../app/session";
import { Button } from "../../design-system/components/Button";
import { Alert } from "../../design-system/components/Card";
import { Dialog } from "../../design-system/components/Dialog";
import { EmptyState } from "../../design-system/components/EmptyState";
import { TextField } from "../../design-system/components/Field";
import { IconButton } from "../../design-system/components/IconButton";
import { Menu, MenuItem } from "../../design-system/components/Menu";
import { cx } from "../../design-system/cx";
import { useAssetActions } from "../photos/actions";
import { readFilters, tagCount, toApiParams, withTags } from "../photos/filters";
import { Grid } from "../photos/Grid";
import { GridSizeControl } from "../photos/GridSizeControl";
import { thumbHashToPlaceholder } from "../../media/thumbhash";
import { thumbUrl } from "../photos/source";
import { Viewer } from "../photos/Viewer";
import { ViewerActions } from "../photos/ViewerActions";
import { SelectionBar } from "../selection/SelectionBar";
import { useSelection } from "../selection/useSelection";
import { ShareDialog } from "../share/ShareDialog";
import { TagFilter } from "../tags/TagFilter";
import { isPeople, useTags, withPeople } from "../tags/tags";
import { showToast } from "../toast/toast";
import page from "../page.module.css";
import { chaptersOf } from "./chapters";
import { MergeDialog } from "./MergeDialog";
import { albumRange } from "./range";
import styles from "./albums.module.css";

export function AlbumPage() {
  const { space } = useSession();
  const { albumId = "" } = useParams();
  if (!space) return null;
  return <AlbumDetail spaceId={space.id} albumId={albumId} editor={canEdit(space)} owner={isOwner(space)} />;
}

function AlbumDetail({
  spaceId,
  albumId,
  editor,
  owner,
}: {
  spaceId: string;
  albumId: string;
  editor: boolean;
  owner: boolean;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const album = useQuery({
    queryKey: ["album", spaceId, albumId],
    queryFn: () => api.album(spaceId, albumId),
  });
  const manual = album.data?.sort_mode === "manual";
  // Dentro del álbum solo se filtra por etiquetas (y van en la URL, como en Fotos).
  const fromUrl = readFilters(params);
  const filters = {
    ...readFilters(new URLSearchParams()),
    album: albumId,
    etiquetas: fromUrl.etiquetas,
    sinEtiqueta: fromUrl.sinEtiqueta,
  };
  const filtered = tagCount(filters) > 0;
  const albumTags = useTags(spaceId, albumId);
  const spaceTags = useTags(spaceId);
  const tags = useMemo(
    () => withPeople(albumTags.data ?? [], spaceTags.data ?? []),
    [albumTags.data, spaceTags.data],
  );
  const onlyPeople =
    filters.etiquetas.length === 1 && isPeople(tags.find((t) => t.id === filters.etiquetas[0]));
  const assets = useInfiniteQuery({
    queryKey: ["assets", spaceId, "album", albumId, manual, filters.etiquetas, filters.sinEtiqueta],
    queryFn: ({ pageParam }) =>
      api.assets(
        spaceId,
        toApiParams(filters, {
          limit: "500",
          ...(manual ? { order: "album" } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    // Recién subidas: se vuelve a mirar hasta que estén todas las miniaturas.
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) => p.items.some((i) => i.processing_state === "pending")) ? 4000 : false,
    enabled: album.isSuccess,
  });
  const items = useMemo(() => assets.data?.pages.flatMap((p) => p.items) ?? [], [assets.data]);
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  const chapters = useMemo(() => chaptersOf(items, manual), [items, manual]);
  const selection = useSelection(ids);
  const actions = useAssetActions(spaceId);
  const [panel, setPanel] = useState<"share" | "more" | "edit" | "notes" | "merge" | "delete" | null>(null);
  const [autoPlay, setAutoPlay] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["album"] }),
      queryClient.invalidateQueries({ queryKey: ["albums"] }),
    ]);
  const update = useMutation({
    mutationFn: (body: Parameters<typeof api.updateAlbum>[2]) => api.updateAlbum(spaceId, albumId, body),
    onSuccess: refresh,
    onError: (e) => showToast(errorMessage(e), { tone: "danger" }),
  });
  const viewing = params.get("ver");
  const index = viewing ? items.findIndex((a) => a.id === viewing) : -1;
  const open = (i: number, play = autoPlay && viewing !== null) => {
    const next = new URLSearchParams(params);
    const id = items[i]?.id;
    if (!id) return;
    setAutoPlay(play);
    next.set("ver", id);
    setParams(next, { replace: viewing !== null });
  };
  const close = () => {
    const next = new URLSearchParams(params);
    next.delete("ver");
    setParams(next, { replace: true });
  };

  if (album.isError) return <EmptyState title="Este álbum no existe" />;
  const a = album.data;
  if (!a) return null;
  // Al filtrar, lo que importa es el resultado: la portada deja sitio.
  const cover = a.count >= 4 && !filtered && a.cover_asset_id !== broken ? a.cover_asset_id : null;
  const dated = (!cover && !!a.first) || a.shared;
  return (
    <div className={styles.detail}>
      <PageTitle
        sub={`${a.count} ${a.count === 1 ? "elemento" : "elementos"}`}
        actions={
          <>
            {owner && <IconButton icon="share" label="Compartir…" onClick={() => setPanel("share")} />}
            <IconButton icon="more" label="Más opciones del álbum" onClick={() => setPanel("more")} />
          </>
        }
      >
        {a.name}
      </PageTitle>
      {cover && (
        <div className={styles.hero}>
          <img src={`/api/v1/assets/${cover}/preview`} alt="" onError={() => setBroken(cover)} />
          {a.first && <p className={styles.heroText}>{albumRange(a.first, a.last)}</p>}
        </div>
      )}
      {(dated || a.description) && (
        <div className={styles.head}>
          {dated && (
            <p className={styles.muted}>
              {!cover && a.first && albumRange(a.first, a.last)}
              {a.shared && <span className={page.badge}>Con enlace público</span>}
            </p>
          )}
          {a.description && <p className={styles.description}>{a.description}</p>}
        </div>
      )}
      {a.notes && (
        <section className={styles.notes} aria-labelledby="notas">
          <div className={styles.notesHead}>
            <h2 id="notas" className={styles.notesTitle}>
              Notas
            </h2>
            {editor && <IconButton icon="edit" label="Editar las notas" onClick={() => setPanel("notes")} />}
          </div>
          <p>{a.notes}</p>
        </section>
      )}
      {(items.length > 1 || (editor && a.count > 0)) && (
        <div className={styles.toolbar}>
          {editor && (
            <Button icon="upload" onClick={() => void navigate(`/subir?album=${albumId}`)}>
              Subir fotos
            </Button>
          )}
          {items.length > 1 && (
            <Button icon="play" onClick={() => open(0, true)}>
              Pase de fotos
            </Button>
          )}
          {editor && !a.notes && (
            <Button icon="edit" onClick={() => setPanel("notes")}>
              Añadir notas
            </Button>
          )}
        </div>
      )}
      {manual && editor && !filtered && items.length > 0 && (
        <Alert>
          Arrastra las fotos para ordenarlas (con teclado: Espacio para coger, flechas para mover, Espacio
          para soltar).
        </Alert>
      )}

      <TagFilter
        label="Filtrar el álbum por etiqueta"
        tags={tags}
        selected={filters.etiquetas}
        untagged={filters.sinEtiqueta}
        onChange={(next) => setParams(withTags(params, next), { replace: true })}
      />
      {assets.isSuccess && items.length === 0 ? (
        filtered ? (
          <EmptyState
            title={onlyPeople ? "Aún no hay fotos con «Personas»" : "Nada con estas etiquetas en este álbum"}
            action={
              <Button
                onClick={() =>
                  setParams(withTags(params, { selected: [], untagged: false }), { replace: true })
                }
              >
                Ver todo el álbum
              </Button>
            }
          >
            {onlyPeople && editor
              ? "Vuelve al álbum, mantén pulsada una foto en la que salga gente y desliza para marcar más. Luego, «Etiquetas» y «Personas»."
              : "Prueba a quitar alguna."}
          </EmptyState>
        ) : (
          <EmptyState
            title="Este álbum está vacío"
            action={
              editor && (
                <div className={styles.toolbar}>
                  <Link to={`/subir?album=${albumId}`} className={styles.cta}>
                    Subir fotos
                  </Link>
                  <Link to="/" className={cx(styles.cta, styles.ctaQuiet)}>
                    Elegir de las que ya hay
                  </Link>
                </div>
              )
            }
          >
            Súbelas directas aquí o, en Fotos, mantén pulsada una, desliza para marcar varias y pulsa «Álbum».
          </EmptyState>
        )
      ) : manual && editor && !filtered ? (
        <SortableAlbum
          items={items}
          onOpen={open}
          onMove={(assetId, afterId, beforeId) => {
            api
              .reorderAlbum(spaceId, albumId, { asset_id: assetId, after_id: afterId, before_id: beforeId })
              .catch((e: unknown) => showToast(errorMessage(e), { tone: "danger" }))
              .finally(
                () => void queryClient.invalidateQueries({ queryKey: ["assets", spaceId, "album", albumId] }),
              );
          }}
        />
      ) : (
        <Grid
          items={items}
          days={chapters}
          layout="mosaic"
          scrubber
          hasMore={assets.hasNextPage}
          loadMore={() => void assets.fetchNextPage()}
          onOpen={open}
          selected={editor ? selection.selected : undefined}
          onToggle={editor ? selection.toggle : undefined}
          onSelectDay={editor ? selection.toggleMany : undefined}
          onReplace={editor ? selection.replace : undefined}
          dayActions="selecting"
        />
      )}

      {selection.selected.size > 0 && (
        <SelectionBar
          spaceId={spaceId}
          ids={[...selection.selected]}
          items={items}
          onClear={selection.clear}
          onSelectAll={selection.selectAll}
          albumId={albumId}
        />
      )}
      {index >= 0 && (
        <Viewer
          items={items}
          index={index}
          onIndex={open}
          onClose={close}
          autoPlay={autoPlay}
          actions={(asset) =>
            editor ? (
              <ViewerActions
                spaceId={spaceId}
                asset={asset}
                onRemoved={close}
                extra={[
                  {
                    icon: "image",
                    label: "Usar de portada",
                    run: () =>
                      update.mutate(
                        { cover_asset_id: asset.id },
                        { onSuccess: () => showToast("Portada cambiada") },
                      ),
                  },
                  {
                    icon: "remove",
                    label: "Quitar del álbum",
                    run: () => {
                      close();
                      void actions.removeFromAlbum([asset.id], albumId);
                    },
                  },
                ]}
              />
            ) : null
          }
        />
      )}
      {panel === "share" && (
        <ShareDialog spaceId={spaceId} albumId={albumId} albumName={a.name} onClose={() => setPanel(null)} />
      )}
      {panel === "more" && (
        <Dialog title={a.name} onClose={() => setPanel(null)} light>
          <h3 className={styles.panelTitle}>Miniaturas</h3>
          <GridSizeControl />
          {editor && (
            <>
              <h3 className={styles.panelTitle}>Orden</h3>
              <div className={styles.segmented} role="radiogroup" aria-label="Orden">
                {ORDERS.map(({ mode, label }) => (
                  <label key={mode}>
                    <input
                      type="radio"
                      name="orden"
                      checked={a.sort_mode === mode}
                      onChange={() => update.mutate({ sort_mode: mode })}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <div className={styles.panelMenu}>
                <Menu>
                  <MenuItem
                    icon="pin"
                    onClick={() => {
                      setPanel(null);
                      update.mutate(
                        { pinned: !a.pinned },
                        {
                          onSuccess: () =>
                            showToast(a.pinned ? "Ya no está fijado" : "Fijado arriba, en Álbumes"),
                        },
                      );
                    }}
                  >
                    {a.pinned ? "Dejar de fijar" : "Fijar arriba"}
                  </MenuItem>
                  <MenuItem icon="edit" onClick={() => setPanel("edit")}>
                    Cambiar el nombre o la descripción
                  </MenuItem>
                  <MenuItem icon="edit" onClick={() => setPanel("notes")}>
                    {a.notes ? "Editar las notas" : "Añadir notas"}
                  </MenuItem>
                  <MenuItem icon="albums" onClick={() => setPanel("merge")}>
                    Unir con otros álbumes…
                  </MenuItem>
                  <MenuItem icon="trash" danger onClick={() => setPanel("delete")}>
                    Eliminar el álbum…
                  </MenuItem>
                </Menu>
              </div>
            </>
          )}
        </Dialog>
      )}
      {panel === "edit" && (
        <EditDialog
          name={a.name}
          description={a.description ?? ""}
          onClose={() => setPanel(null)}
          onSave={(body) => {
            setPanel(null);
            update.mutate(body);
          }}
        />
      )}
      {panel === "notes" && (
        <NotesDialog
          notes={a.notes ?? ""}
          onClose={() => setPanel(null)}
          onSave={(notes) => {
            setPanel(null);
            update.mutate({ notes });
          }}
        />
      )}
      {panel === "merge" && <MergeDialog spaceId={spaceId} into={a} onClose={() => setPanel(null)} />}
      {panel === "delete" && (
        <Dialog title="Eliminar el álbum" onClose={() => setPanel(null)}>
          <p>Se elimina el álbum «{a.name}». Sus fotos no se borran: siguen en la línea temporal.</p>
          <div className={styles.dialogButtons}>
            <Button variant="secondary" onClick={() => setPanel(null)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              onClick={() =>
                void api.deleteAlbum(spaceId, albumId).then(async () => {
                  await refresh();
                  showToast("Álbum eliminado");
                  await navigate("/albumes");
                })
              }
            >
              Eliminar álbum
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

const ORDERS = [
  { mode: "date", label: "Por fecha" },
  { mode: "manual", label: "A mano" },
] as const;

function EditDialog({
  name,
  description,
  onSave,
  onClose,
}: {
  name: string;
  description: string;
  onSave: (body: { name: string; description: string }) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState({ name, description });
  return (
    <Dialog title="Editar el álbum" onClose={onClose}>
      <form
        className={styles.create}
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ name: draft.name.trim(), description: draft.description.trim() });
        }}
      >
        <TextField
          label="Nombre del álbum"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          required
        />
        <label className={styles.descriptionField}>
          Descripción (se ve también con el enlace público)
          <textarea
            rows={3}
            value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          />
        </label>
        <Button type="submit" variant="primary" disabled={!draft.name.trim()}>
          Guardar
        </Button>
      </form>
    </Dialog>
  );
}

function NotesDialog({
  notes,
  onSave,
  onClose,
}: {
  notes: string;
  onSave: (notes: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(notes);
  return (
    <Dialog title="Notas del álbum" onClose={onClose}>
      <form
        className={styles.create}
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft.trim());
        }}
      >
        <label className={styles.descriptionField}>
          Notas
          <textarea
            rows={7}
            maxLength={5000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            // Se ha abierto justo para escribirlas.
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
          />
        </label>
        <p className={styles.hint}>Las ven los miembros del espacio. No salen en el enlace público.</p>
        <Button type="submit" variant="primary">
          Guardar
        </Button>
      </form>
    </Dialog>
  );
}

/** Orden manual con dnd-kit: ratón, táctil y teclado. Sin virtualizar (los álbumes son pequeños). */
function SortableAlbum({
  items,
  onOpen,
  onMove,
}: {
  items: AssetItem[];
  onOpen: (i: number) => void;
  onMove: (id: string, after: string | null, before: string | null) => void;
}) {
  const [order, setOrder] = useState(() => items.map((i) => i.id));
  const [synced, setSynced] = useState(items);
  if (synced !== items) {
    setSynced(items);
    setOrder(items.map((i) => i.id));
  }
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = order.indexOf(String(active.id));
    const to = order.indexOf(String(over.id));
    const next = arrayMove(order, from, to);
    setOrder(next);
    const position = next.indexOf(String(active.id));
    onMove(String(active.id), next[position - 1] ?? null, next[position + 1] ?? null);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={order} strategy={rectSortingStrategy}>
        <ul className={styles.sortable} aria-label="Fotos del álbum en orden manual">
          {order.map((id) => {
            const asset = byId.get(id);
            return asset ? (
              <SortableThumb
                key={id}
                asset={asset}
                onOpen={() => onOpen(items.findIndex((i) => i.id === id))}
              />
            ) : null;
          })}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableThumb({ asset, onOpen }: { asset: AssetItem; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: asset.id,
  });
  const placeholder = thumbHashToPlaceholder(asset.thumbhash);
  return (
    <li
      ref={setNodeRef}
      className={styles.sortItem}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 2 : undefined,
        backgroundColor: placeholder.color,
      }}
      {...attributes}
      {...listeners}
      aria-roledescription="foto ordenable"
      aria-label={`Foto del ${asset.taken_at.slice(0, 10)}`}
    >
      {asset.processing_state === "ready" && <img src={thumbUrl(asset)} alt="" draggable={false} />}
      <button type="button" className={styles.openButton} onClick={onOpen} aria-label="Abrir">
        ⤢
      </button>
    </li>
  );
}
