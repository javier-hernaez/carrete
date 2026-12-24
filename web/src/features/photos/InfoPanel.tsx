import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api, type AssetDetail, type AssetItem } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { canEdit, isOwner, useSession } from "../../app/session";
import { showToast } from "../toast/toast";
import { formatBytes, formatDateTime, placeLabel, SOURCE_LABEL } from "./format";
import styles from "./viewer.module.css";

/** Datos de la foto, su descripción y los comentarios. */
export function InfoPanel({ asset }: { asset: AssetItem }) {
  const { space } = useSession();
  const detail = useQuery({ queryKey: ["asset", asset.id], queryFn: () => api.asset(asset.id) });
  const d = detail.data;
  if (!d)
    return (
      <aside className={styles.info} aria-label="Información">
        <p>{detail.isError ? errorMessage(detail.error) : "Cargando…"}</p>
      </aside>
    );
  const editable = canEdit(space) && d.trashed_at === null;
  return (
    <aside className={styles.info} aria-label="Información">
      {d.processing_state === "failed" && editable && <RetryProcessing detail={d} />}
      {editable ? <DescriptionForm detail={d} /> : d.description && <p>{d.description}</p>}
      <dl className={styles.infoList}>
        <dt>Fecha</dt>
        <dd>
          {formatDateTime(d.taken_at, d.taken_at_offset)}
          {d.date_doubtful && <span className={styles.warn}> · fecha dudosa</span>}
        </dd>
        <dt>Origen</dt>
        <dd>{SOURCE_LABEL[d.source] ?? d.source}</dd>
        <dt>Subida por</dt>
        <dd>
          {d.uploaded_by ?? "—"}
          {d.contributors.length > 1 && ` (y ${d.contributors.length - 1} más)`}
        </dd>
        {d.tags.length > 0 && (
          <>
            <dt>Etiquetas</dt>
            <dd>{d.tags.map((t) => t.name).join(", ")}</dd>
          </>
        )}
        {d.albums.length > 0 && (
          <>
            <dt>Álbumes</dt>
            <dd className={styles.links}>
              {d.albums.map((a) => (
                <Link key={a.id} to={`/albumes/${a.id ?? ""}`}>
                  {a.name}
                </Link>
              ))}
            </dd>
          </>
        )}
        <dt>Fichero</dt>
        <dd>
          {d.original_filename} · {formatBytes(d.size_bytes)}
          {d.width && d.height ? ` · ${d.width}×${d.height}` : ""}
        </dd>
        {d.camera && (
          <>
            <dt>Cámara</dt>
            <dd>{d.camera}</dd>
          </>
        )}
        {d.lat !== null && d.lon !== null && (
          <>
            <dt>Ubicación</dt>
            <dd>
              {placeLabel(d) && (
                <>
                  {placeLabel(d)}
                  <br />
                </>
              )}
              <span className={styles.coords}>
                {d.lat.toFixed(5)}, {d.lon.toFixed(5)}
              </span>
            </dd>
          </>
        )}
      </dl>
      <Comments assetId={d.id} readOnly={d.trashed_at !== null} owner={isOwner(space)} />
    </aside>
  );
}

function RetryProcessing({ detail }: { detail: AssetDetail }) {
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: () => api.reprocess(detail.id),
    onSuccess: () => {
      showToast("Se vuelve a intentar. Tardará unos segundos.");
      void queryClient.invalidateQueries({ queryKey: ["asset", detail.id] });
      void queryClient.invalidateQueries({ queryKey: ["assets"] });
    },
    onError: (e) => showToast(errorMessage(e), { tone: "danger" }),
  });
  return (
    <div className={styles.block}>
      <p className={styles.warn}>No se pudo procesar. El original está a salvo.</p>
      <button
        type="button"
        className={styles.action}
        disabled={retry.isPending}
        onClick={() => retry.mutate()}
      >
        Volver a intentarlo
      </button>
    </div>
  );
}

function DescriptionForm({ detail }: { detail: AssetDetail }) {
  const queryClient = useQueryClient();
  const saved = detail.description ?? "";
  const [text, setText] = useState(saved);
  const save = useMutation({
    mutationFn: () => api.updateAsset(detail.id, { description: text }),
    onSuccess: () => {
      showToast("Descripción guardada");
      return queryClient.invalidateQueries({ queryKey: ["asset", detail.id] });
    },
    onError: (e) => showToast(errorMessage(e), { tone: "danger" }),
  });
  return (
    <form
      className={styles.block}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <textarea
        className={styles.description}
        aria-label="Descripción"
        placeholder="Añade una descripción: quién sale, qué pasó… Luego se puede buscar."
        maxLength={2000}
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {text.trim() !== saved && (
        <button type="submit" className={styles.action} disabled={save.isPending}>
          Guardar
        </button>
      )}
    </form>
  );
}

const when = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" });

function Comments({ assetId, readOnly, owner }: { assetId: string; readOnly: boolean; owner: boolean }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const comments = useQuery({ queryKey: ["comments", assetId], queryFn: () => api.comments(assetId) });
  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: ["comments", assetId] });
    void queryClient.invalidateQueries({ queryKey: ["assets"] }); // el número en la miniatura
  };
  const onError = (e: unknown) => showToast(errorMessage(e), { tone: "danger" });
  const add = useMutation({
    mutationFn: (body: string) => api.addComment(assetId, body),
    onSuccess: (_, sent) => {
      // Si mientras se enviaba se ha escrito otra cosa, no se borra.
      setText((current) => (current === sent ? "" : current));
      changed();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteComment(assetId, id),
    onSuccess: changed,
    onError,
  });
  return (
    <section className={styles.comments} aria-label="Comentarios">
      <h2 className={styles.commentsTitle}>Comentarios</h2>
      {comments.isError && <p>{errorMessage(comments.error)}</p>}
      <ul className={styles.commentList}>
        {comments.data?.map((c) => (
          <li key={c.id}>
            <p className={styles.commentHead}>
              <strong>{c.author ?? "Alguien que ya no está"}</strong>{" "}
              <time dateTime={c.created_at}>{when.format(new Date(c.created_at))}</time>
              {(c.mine || owner) && (
                <button
                  type="button"
                  className={styles.commentRemove}
                  onClick={() => remove.mutate(c.id)}
                  aria-label={`Borrar el comentario de ${c.author ?? "alguien"}`}
                >
                  Borrar
                </button>
              )}
            </p>
            <p className={styles.commentBody}>{c.body}</p>
          </li>
        ))}
      </ul>
      {!readOnly && (
        <form
          className={styles.block}
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) add.mutate(text);
          }}
        >
          <textarea
            className={styles.description}
            aria-label="Escribe un comentario"
            placeholder="Escribe un comentario"
            maxLength={1000}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {text.trim() && (
            <button type="submit" className={styles.action} disabled={add.isPending}>
              Comentar
            </button>
          )}
        </form>
      )}
    </section>
  );
}
