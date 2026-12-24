import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

import { api } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { PageTitle } from "../../app/PageTitle";
import { canEdit, useSession } from "../../app/session";
import { Button } from "../../design-system/components/Button";
import { Dialog } from "../../design-system/components/Dialog";
import { EmptyState } from "../../design-system/components/EmptyState";
import { TextField } from "../../design-system/components/Field";
import { Icon } from "../../design-system/components/Icon";
import { t } from "../../i18n";
import { useAlbums } from "../selection/albums";
import styles from "./albums.module.css";
import { albumRange } from "./range";
import { Suggestions } from "./Suggestions";

export function AlbumsPage() {
  const { me, space } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const albums = useAlbums(space?.id ?? "");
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
  const list = [...(albums.data ?? [])];
  return (
    <div>
      <PageTitle
        sub={me.spaces.length > 1 ? space.name : undefined}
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
      {editor && <Suggestions spaceId={space.id} />}
      {albums.isSuccess && list.length === 0 ? (
        <EmptyState title={t("albums.empty.title")}>{t("albums.empty.text")}</EmptyState>
      ) : (
        <ul className={styles.grid}>
          {list.map((album) => (
            <li key={album.id}>
              <Link to={`/albumes/${album.id}`} className={styles.card}>
                <div className={styles.cover}>
                  {album.cover_asset_id ? (
                    <img src={`/api/v1/assets/${album.cover_asset_id}/thumb`} alt="" loading="lazy" />
                  ) : (
                    <Icon name="image" size={32} />
                  )}
                </div>
                <div className={styles.cardText}>
                  <strong>{album.name}</strong>
                  <span className={styles.muted}>
                    {album.count} {album.count === 1 ? "elemento" : "elementos"}
                  </span>
                  {album.first && <span className={styles.muted}>{albumRange(album.first, album.last)}</span>}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
