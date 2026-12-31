import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { api } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { PageTitle } from "../../app/PageTitle";
import { useSession } from "../../app/session";
import { Alert, Card } from "../../design-system/components/Card";
import { EmptyState } from "../../design-system/components/EmptyState";
import { formatBytes, formatDuration } from "../photos/format";
import styles from "./stats.module.css";

const number = (n: number) => n.toLocaleString("es");
const longDate = new Intl.DateTimeFormat("es", { dateStyle: "long", timeZone: "UTC" });

/** Cuántas fotos hay, de cuándo y de quién. */
export function StatsPage() {
  const { space } = useSession();
  const stats = useQuery({
    queryKey: ["stats", space?.id],
    queryFn: () => api.stats(space?.id ?? ""),
    enabled: !!space,
  });
  if (!space) return <EmptyState title="Aún no tienes ningún espacio" />;
  const s = stats.data;
  return (
    <div className={styles.page}>
      <PageTitle>Estadísticas de «{space.name}»</PageTitle>
      {stats.isError && <Alert tone="danger">{errorMessage(stats.error)}</Alert>}
      {s && s.photos + s.videos === 0 && (
        <EmptyState title="Todavía no hay nada que contar">Sube fotos y vuelve por aquí.</EmptyState>
      )}
      {s && s.photos + s.videos > 0 && (
        <>
          <dl className={styles.figures}>
            <Figure label="Fotos" value={number(s.photos)} />
            <Figure
              label="Vídeos"
              value={number(s.videos)}
              note={s.video_ms ? `${formatDuration(s.video_ms)} en total` : undefined}
            />
            <Figure label="Favoritas" value={number(s.favorites)} />
            <Figure label="Ocupan" value={formatBytes(s.bytes)} />
          </dl>
          {s.first && s.last && (
            <p className={styles.note}>
              Del {longDate.format(new Date(`${s.first.slice(0, 10)}T00:00:00Z`))} al{" "}
              {longDate.format(new Date(`${s.last.slice(0, 10)}T00:00:00Z`))}. {number(s.located)} con
              ubicación.
            </p>
          )}
          <Card title="Por año">
            <Bars
              rows={s.years.map((y) => ({
                key: String(y.year),
                label: (
                  <Link
                    to={`/?de=${y.year}-01-01&a=${y.year}-12-31`}
                    aria-label={`Ver las fotos de ${y.year}`}
                  >
                    {y.year}
                  </Link>
                ),
                value: y.photos + y.videos,
                text: `${number(y.photos)} ${y.photos === 1 ? "foto" : "fotos"}${
                  y.videos ? `, ${number(y.videos)} ${y.videos === 1 ? "vídeo" : "vídeos"}` : ""
                }`,
              }))}
            />
            <p className={styles.note}>
              <Link to={`/resumen/${s.years[s.years.length - 1]?.year ?? ""}`}>
                Resumen de {s.years[s.years.length - 1]?.year}, con su vídeo
              </Link>
            </p>
          </Card>
          <Card title="Quién las ha subido">
            <Bars
              rows={s.people.map((p, i) => ({
                key: `${p.name ?? ""}-${i}`,
                label: p.name ?? "Cuentas borradas",
                value: p.count,
                text: `${number(p.count)} · ${formatBytes(p.bytes)}`,
              }))}
            />
          </Card>
          {s.cameras.length > 0 && (
            <Card title="Con qué se hicieron">
              <Bars
                rows={s.cameras.map((c) => ({
                  key: c.name,
                  label: c.name,
                  value: c.count,
                  text: number(c.count),
                }))}
              />
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note?: string | undefined }) {
  return (
    <div className={styles.figure}>
      <dt>{label}</dt>
      <dd>
        {value}
        {note && <small>{note}</small>}
      </dd>
    </div>
  );
}

/** Barras con su dato escrito al lado: se leen sin pasar el ratón y valen para lectores de pantalla. */
function Bars({ rows }: { rows: { key: string; label: ReactNode; value: number; text: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className={styles.bars}>
      {rows.map((r) => (
        <li key={r.key} className={styles.barRow}>
          <span className={styles.barLabel}>{r.label}</span>
          <span className={styles.barTrack} aria-hidden="true">
            <span className={styles.bar} style={{ width: `${Math.max(0.5, (r.value / max) * 100)}%` }} />
          </span>
          <span className={styles.barValue}>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}
