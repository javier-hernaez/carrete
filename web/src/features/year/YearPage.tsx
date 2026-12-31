import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";

import { api, type YearReview } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { PageTitle } from "../../app/PageTitle";
import { canEdit, useSession } from "../../app/session";
import { ActionButton, ActionRow } from "../../design-system/components/ActionButton";
import { Button } from "../../design-system/components/Button";
import { Alert, Card } from "../../design-system/components/Card";
import { EmptyState } from "../../design-system/components/EmptyState";
import { dayKey, formatDay } from "../photos/format";
import { Thumb } from "../photos/Thumb";
import { Viewer } from "../photos/Viewer";
import { isBuilding, MONTHS, season, useYear, videoUrl } from "./year";
import styles from "./year.module.css";

const number = (n: number) => n.toLocaleString("es");
const plural = (n: number, one: string, many: string) => `${number(n)} ${n === 1 ? one : many}`;
const longDay = new Intl.DateTimeFormat("es", { day: "numeric", month: "long", timeZone: "UTC" });

/** Resumen de un año: el vídeo, cuándo se hicieron las fotos y cuáles se han elegido. */
export function YearPage() {
  const { space } = useSession();
  const params = useParams();
  const asked = Number(params.year);
  const year = Number.isInteger(asked) && asked >= 1900 && asked <= 2200 ? asked : null;
  const shown = year ?? season() ?? new Date().getFullYear();
  if (!space) return <EmptyState title="Aún no tienes ningún espacio" />;
  return <Review key={`${space.id}-${shown}`} spaceId={space.id} year={shown} editor={canEdit(space)} />;
}

function Review({ spaceId, year, editor }: { spaceId: string; year: number; editor: boolean }) {
  const queryClient = useQueryClient();
  const review = useYear(spaceId, year);
  const [viewing, setViewing] = useState<number | null>(null);
  const build = useMutation({
    mutationFn: (body: { exclude?: string[]; reset?: boolean }) => api.buildYear(spaceId, year, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["year", spaceId, year] }),
  });
  const r = review.data;
  const total = r ? r.photos + r.videos : 0;
  const building = isBuilding(r?.video?.state);
  return (
    <div className={styles.page}>
      <PageTitle>Tu {year}</PageTitle>
      <nav className={styles.years} aria-label="Otros años">
        <Link to={`/resumen/${year - 1}`}>{year - 1}</Link>
        {year < new Date().getFullYear() && <Link to={`/resumen/${year + 1}`}>{year + 1}</Link>}
      </nav>
      {review.isError && <Alert tone="danger">{errorMessage(review.error)}</Alert>}
      {build.isError && <Alert tone="danger">{errorMessage(build.error)}</Alert>}
      {r && total === 0 && (
        <EmptyState title={`No hay fotos de ${year}`}>Sube alguna y vuelve por aquí.</EmptyState>
      )}
      {r && total > 0 && (
        <>
          <Video
            spaceId={spaceId}
            review={r}
            editor={editor}
            busy={building || build.isPending}
            onBuild={(body) => build.mutate(body)}
          />
          <Months review={r} />
          {r.picks.length > 0 && (
            <Card title="Lo elegido">
              <p className={styles.note}>
                Van primero las favoritas y lo que está en álbumes; después, las más nítidas de cada momento.
                {editor && " Marca una como favorita para que salga, o ábrela para quitarla del vídeo."}
              </p>
              <div className={styles.picks}>
                {r.picks.map((asset, i) => (
                  <Thumb
                    key={asset.id}
                    asset={asset}
                    index={i}
                    label={`${asset.kind === "video" ? "Vídeo" : "Foto"} del ${formatDay(dayKey(asset.taken_at))}`}
                    onActivate={() => setViewing(i)}
                  />
                ))}
              </div>
            </Card>
          )}
        </>
      )}
      {r && viewing !== null && r.picks[viewing] && (
        <Viewer
          items={r.picks}
          index={viewing}
          onIndex={setViewing}
          onClose={() => setViewing(null)}
          actions={(asset) =>
            editor ? (
              <ActionRow>
                <ActionButton
                  icon="remove"
                  label="Quitar del vídeo"
                  disabled={building || build.isPending}
                  onClick={() => {
                    setViewing(null);
                    build.mutate({ exclude: [asset.id] });
                  }}
                />
              </ActionRow>
            ) : null
          }
        />
      )}
    </div>
  );
}

function Video({
  spaceId,
  review,
  editor,
  busy,
  onBuild,
}: {
  spaceId: string;
  review: YearReview;
  editor: boolean;
  busy: boolean;
  onBuild: (body: { exclude?: string[]; reset?: boolean }) => void;
}) {
  const { video, year } = review;
  const url = videoUrl(spaceId, year, video?.built_at ?? null);
  const pending = video?.new_items ?? 0;
  return (
    <section className={styles.video} aria-label="El vídeo">
      {video?.available && (
        // No tiene pista de sonido: no hay nada que subtitular.
        <video key={url} src={url} muted controls playsInline preload="metadata" />
      )}
      <div className={styles.side}>
        <p className={styles.headline}>
          {plural(review.photos, "foto", "fotos")}
          {review.videos > 0 && ` y ${plural(review.videos, "vídeo", "vídeos")}`} en{" "}
          {plural(review.days, "día", "días")}
        </p>
        {review.busiest && review.days > 1 && (
          <p className={styles.note}>
            El día de más fotos fue el{" "}
            <Link to={`/?de=${review.busiest.day}&a=${review.busiest.day}`}>
              {longDay.format(new Date(`${review.busiest.day}T00:00:00Z`))}
            </Link>
            , con {number(review.busiest.count)}.
          </p>
        )}
        {review.albums.length > 0 && (
          <ul className={styles.albums} aria-label="Álbumes del año">
            {review.albums.map((a) => (
              <li key={a.id}>
                <Link to={`/albumes/${a.id}`}>{a.name}</Link> <span>{number(a.count)}</span>
              </li>
            ))}
          </ul>
        )}
        {busy && (
          <Alert>
            {video?.available ? "Se está rehaciendo el vídeo." : "Se está preparando el vídeo."} Tarda un par
            de minutos y puedes salir de aquí.
          </Alert>
        )}
        {!busy && video?.state === "failed" && (
          <Alert tone="danger">No se pudo hacer el vídeo. Prueba otra vez.</Alert>
        )}
        {!busy && video?.state === "ready" && !video.available && (
          <Alert tone="warning">
            Se ha borrado o descartado algo de lo que salía en el vídeo. Hay que volver a hacerlo.
          </Alert>
        )}
        {!busy && video?.available && pending > 0 && (
          <Alert>
            {pending === 1 ? "Ha llegado 1 foto" : `Han llegado ${number(pending)} fotos`} de {year} desde que
            se hizo.
          </Alert>
        )}
        <div className={styles.actions}>
          {video?.available && (
            <a className={styles.download} href={`${url}&download=true`} download={`resumen-${year}.mp4`}>
              Descargar el vídeo
            </a>
          )}
          {editor && !busy && (
            <Button variant={video?.available ? "secondary" : "primary"} onClick={() => onBuild({})}>
              {video ? "Rehacer el vídeo" : "Hacer el vídeo"}
            </Button>
          )}
          {editor && !busy && !!video?.excluded && (
            <Button variant="ghost" onClick={() => onBuild({ reset: true })}>
              Volver a contar con lo quitado ({video.excluded})
            </Button>
          )}
        </div>
        {video?.available && (
          <p className={styles.note}>
            Va sin música: ponla en la aplicación donde lo compartas. Los cortes van a 120 pulsaciones por
            minuto, así que una canción a ese ritmo cuadra sola.
          </p>
        )}
      </div>
    </section>
  );
}

/** Doce columnas, una por mes, con su número encima. Cada una lleva a las fotos de ese mes. */
function Months({ review }: { review: YearReview }) {
  const max = Math.max(1, ...review.months.map((m) => m.count));
  return (
    <Card title="Mes a mes">
      <ol className={styles.months}>
        {review.months.map(({ month, count }) => {
          const name = MONTHS[month - 1] ?? "";
          const two = String(month).padStart(2, "0");
          const last = new Date(Date.UTC(review.year, month, 0)).getUTCDate();
          const column = (
            <>
              <span className="visually-hidden">
                {name}: {count > 0 ? number(count) : "ninguna"}
              </span>
              <span className={styles.count} aria-hidden="true">
                {count > 0 ? number(count) : ""}
              </span>
              <span
                className={styles.column}
                style={{ height: count > 0 ? `${Math.max(3, (count / max) * 100)}px` : "1px" }}
              />
              <span className={styles.month} aria-hidden="true">
                {name.slice(0, 3).toLowerCase()}
              </span>
            </>
          );
          return (
            <li key={month}>
              {count > 0 ? (
                <Link
                  to={`/?de=${review.year}-${two}-01&a=${review.year}-${two}-${last}`}
                  title={`${name}: ${number(count)}`}
                >
                  {column}
                </Link>
              ) : (
                <span className={styles.none}>{column}</span>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
