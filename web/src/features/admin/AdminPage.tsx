import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, type AdminStatus, type AdminUser } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { PageTitle } from "../../app/PageTitle";
import { useSession } from "../../app/session";
import { Button } from "../../design-system/components/Button";
import { Alert, Card } from "../../design-system/components/Card";
import { TextField } from "../../design-system/components/Field";
import { formatBytes } from "../photos/format";
import { showToast } from "../toast/toast";
import { CopyLink } from "../share/CopyLink";
import styles from "../page.module.css";

const dateTime = new Intl.DateTimeFormat("es", { dateStyle: "short", timeStyle: "short" });

export function AdminPage() {
  const { me } = useSession();
  if (!me.is_admin) return <Alert tone="danger">Solo el administrador puede ver esta página.</Alert>;
  return (
    <div>
      <PageTitle>Administración</PageTitle>
      <StatusCard />
      <NoticesCard />
      <PeopleCard />
      <AuditCard />
    </div>
  );
}

function NoticesCard() {
  const queryClient = useQueryClient();
  const notices = useQuery({ queryKey: ["admin", "notices"], queryFn: api.adminNotices });
  const ack = useMutation({
    mutationFn: api.adminAckNotice,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "notices"] }),
  });
  return (
    <Card title="Avisos">
      {notices.data?.length === 0 && <p className={styles.muted}>No hay avisos pendientes.</p>}
      <ul className={styles.list}>
        {notices.data?.map((n) => (
          <li key={n.id} className={styles.row}>
            <div className={styles.grow}>
              <Alert
                tone={n.severity === "critical" ? "danger" : n.severity === "warning" ? "warning" : "info"}
              >
                {n.message}
              </Alert>
              <div className={styles.muted}>{dateTime.format(new Date(n.created_at))}</div>
            </div>
            <Button variant="ghost" onClick={() => ack.mutate(n.id)}>
              Entendido
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function PeopleCard() {
  const { me, withReauth } = useSession();
  const queryClient = useQueryClient();
  const users = useQuery({ queryKey: ["admin", "users"], queryFn: api.adminUsers });
  const [link, setLink] = useState<string>();
  const [error, setError] = useState<string>();
  const run = async (action: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await withReauth(action);
      await queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const reset = (u: AdminUser, totp: boolean) =>
    run(async () => {
      setLink((await api.adminReset(u.id, totp)).url);
    });
  return (
    <Card
      title="Personas"
      actions={
        <Button onClick={() => void run(async () => setLink((await api.adminInvite()).url))}>
          Invitar sin espacio
        </Button>
      }
    >
      {error && <Alert tone="danger">{error}</Alert>}
      {link && (
        <>
          <p className={styles.muted}>Enlace de un solo uso. Envíaselo por un canal de confianza:</p>
          <CopyLink url={link} title="Acceso a Carrete" />
        </>
      )}
      <ul className={styles.list}>
        {users.data?.map((u) => (
          <li key={u.id} className={styles.row}>
            <div className={styles.grow}>
              <strong>{u.display_name}</strong> <span className={styles.muted}>@{u.username}</span>
              {u.is_admin && <span className={styles.badge}>Admin</span>}
              {!u.is_active && <span className={styles.badge}>Desactivada</span>}
              <div className={styles.muted}>
                {u.spaces} espacios · {u.has_totp ? "2FA activada" : "sin 2FA"} · último acceso{" "}
                {u.last_login_at ? dateTime.format(new Date(u.last_login_at)) : "nunca"}
              </div>
            </div>
            <details>
              <summary>Acciones</summary>
              <div className={styles.form}>
                <Button variant="ghost" onClick={() => void reset(u, false)}>
                  Enlace para nueva contraseña
                </Button>
                <Button variant="ghost" onClick={() => void reset(u, true)}>
                  Restablecer contraseña y 2FA
                </Button>
                <Button variant="ghost" onClick={() => void run(() => api.adminRevokeSessions(u.id))}>
                  Cerrar sus sesiones
                </Button>
                {u.id !== me.id && (
                  <Button
                    variant="ghost"
                    onClick={() => void run(() => api.adminSetActive(u.id, !u.is_active))}
                  >
                    {u.is_active ? "Desactivar cuenta" : "Reactivar cuenta"}
                  </Button>
                )}
                {u.id !== me.id && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      if (
                        window.confirm(
                          `¿Borrar la cuenta de ${u.display_name}? Sus fotos seguirán en los espacios, sin su nombre.`,
                        )
                      )
                        void run(() => api.adminDeleteUser(u.id));
                    }}
                  >
                    Borrar la cuenta
                  </Button>
                )}
              </div>
            </details>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function AuditCard() {
  const [action, setAction] = useState("");
  const [cursor, setCursor] = useState<string | undefined>();
  const params: Record<string, string> = { limit: "50" };
  if (action) params.action = action;
  if (cursor) params.cursor = cursor;
  const audit = useQuery({
    queryKey: ["admin", "audit", action, cursor],
    queryFn: () => api.adminAudit(params),
  });
  return (
    <Card title="Registro de auditoría">
      <TextField
        label="Filtrar por acción"
        placeholder="auth.login_failed, space., export.…"
        value={action}
        onChange={(e) => {
          setAction(e.target.value);
          setCursor(undefined);
        }}
      />
      <div className={styles.tableWrap}>
        <table className={`${styles.table ?? ""} ${styles.stackTable ?? ""}`}>
          <thead>
            <tr>
              <th scope="col">Cuándo</th>
              <th scope="col">Quién</th>
              <th scope="col">Acción</th>
              <th scope="col">IP</th>
              <th scope="col">Detalle</th>
            </tr>
          </thead>
          <tbody>
            {audit.data?.items.map((e) => (
              <tr key={e.id}>
                <td data-label="Cuándo">{dateTime.format(new Date(e.occurred_at))}</td>
                <td data-label="Quién">{e.actor_name ?? "—"}</td>
                <td data-label="Acción">{e.action}</td>
                <td data-label="IP">{e.ip ?? ""}</td>
                <td data-label="Detalle">{Object.keys(e.detail).length ? JSON.stringify(e.detail) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.inline}>
        {cursor && <Button onClick={() => setCursor(undefined)}>Más recientes</Button>}
        {audit.data?.next_cursor && (
          <Button onClick={() => setCursor(audit.data.next_cursor ?? undefined)}>Más antiguos</Button>
        )}
      </div>
    </Card>
  );
}

function age(iso: string | null | undefined): string {
  if (!iso) return "nunca";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "hace un momento";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `hace ${hours} h` : `hace ${Math.round(hours / 24)} días`;
}

/** Sin latido en 5 minutos (late cada uno), el worker está parado o colgado. */
const QUEUE_STATES: Record<string, string> = {
  queued: "en espera",
  running: "en marcha",
  done: "hechas",
  failed: "fallidas",
};
const WORKER_SILENT_MS = 5 * 60_000;

function StatusCard() {
  const status = useQuery({
    queryKey: ["admin", "status"],
    queryFn: api.adminStatus,
    refetchInterval: 60_000,
  });
  const s = status.data;
  if (!s)
    return (
      <Card title="Estado">
        {status.isError ? <Alert tone="danger">{errorMessage(status.error)}</Alert> : <p>Cargando…</p>}
      </Card>
    );
  const used = s.disk.total ? s.disk.used / s.disk.total : 0;
  const db = s.backup.database;
  // Respecto a cuándo llegó el estado (se pide cada minuto), no a «ahora»: así el render es puro.
  const workerSilent = s.worker
    ? status.dataUpdatedAt - new Date(s.worker.seen_at).getTime() > WORKER_SILENT_MS
    : false;
  return (
    <Card title="Estado">
      {workerSilent && (
        <Alert tone="danger">
          El proceso de tareas no da señales desde {age(s.worker?.seen_at)}: no se procesan fotos nuevas,
          copias ni exportaciones. Revisa «docker compose logs worker».
        </Alert>
      )}
      {s.backup.agent.same_disk !== false && (
        <Alert tone="warning">
          Las copias están en el mismo disco que las fotos: protegen de errores y borrados, no de la rotura
          del disco, el robo o un incendio.
        </Alert>
      )}
      <div>
        <strong>Disco:</strong> {formatBytes(s.disk.used)} de {formatBytes(s.disk.total)} (
        {Math.round(used * 100)} %) · libres {formatBytes(s.disk.free)}
        <progress
          className={styles.grow}
          max={1}
          value={used}
          aria-label="Uso del disco"
          style={{ width: "100%" }}
        />
      </div>
      {s.storage.originals !== undefined && (
        <p className={styles.muted}>
          Originales {formatBytes(s.storage.originals)} · derivados {formatBytes(s.storage.derivatives ?? 0)}{" "}
          · exportaciones {formatBytes(s.storage.exports ?? 0)}
        </p>
      )}
      {(s.storage.spaces?.length ?? 0) > 0 && (
        <ul className={styles.list} aria-label="Espacio por espacio">
          {s.storage.spaces?.map((sp) => (
            <li key={sp.id} className={styles.row}>
              <span className={styles.grow}>{sp.name}</span>
              <span className={styles.muted}>
                {sp.count.toLocaleString("es")} elementos · {formatBytes(sp.bytes)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <dl className={styles.facts}>
        <div>
          <dt>Copia de la base de datos</dt>
          <dd>{db ? `${db.ok ? "correcta" : "FALLIDA"}, ${age(db.finished_at)}` : "aún ninguna"}</dd>
        </div>
        <div>
          <dt>Originales sin copia</dt>
          <dd>{s.backup.pending_originals}</dd>
        </div>
        <div>
          <dt>Integridad</dt>
          <dd>
            {s.integrity
              ? `${s.integrity.ok ? "todo bien" : `${s.integrity.problems.length} problemas`} (${s.integrity.checked} revisados, ${age(s.integrity.finished_at)})`
              : "aún no verificada"}
          </dd>
        </div>
        <div>
          <dt>Cola de tareas</dt>
          <dd>
            {Object.entries(s.queue)
              .map(([state, count]) => `${count} ${QUEUE_STATES[state] ?? state}`)
              .join(", ") || "vacía"}
          </dd>
        </div>
        <div>
          <dt>Proceso de tareas</dt>
          <dd>
            {s.worker
              ? `${workerSilent ? "SIN SEÑALES" : "en marcha"}, último latido ${age(s.worker.seen_at)}`
              : "aún sin latido"}
          </dd>
        </div>
        <div>
          <dt>Biblioteca en disco</dt>
          <dd>
            {s.library.built_at
              ? `${s.library.files ?? 0} ficheros, ${age(s.library.built_at)}`
              : "aún no generada"}{" "}
            <button
              type="button"
              className={styles.inlineButton}
              onClick={() =>
                void api.rebuildLibrary().then(() => showToast("Se está regenerando la biblioteca en disco"))
              }
            >
              Regenerar ahora
            </button>
          </dd>
        </div>
        <div>
          <dt>Versión</dt>
          <dd>{s.version}</dd>
        </div>
      </dl>
      {s.failed_jobs.length > 0 && <FailedJobs jobs={s.failed_jobs} />}
    </Card>
  );
}

const JOB_LABEL: Record<string, string> = {
  process_asset: "Procesar una foto o un vídeo",
  public_video: "Preparar un vídeo para un enlace público",
  build_export: "Preparar una exportación",
  import_zip: "Importar un ZIP",
  build_library: "Regenerar la biblioteca en disco",
  purge_trash: "Vaciar lo caducado de la papelera",
  storage_report: "Calcular el espacio ocupado",
  health_checks: "Comprobaciones de salud",
  expire_exports: "Borrar exportaciones caducadas",
  backfill_places: "Poner nombre a los lugares",
  purge_jobs: "Limpiar el historial de tareas",
};

function FailedJobs({ jobs }: { jobs: AdminStatus["failed_jobs"] }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin", "status"] });
  const onError = (e: unknown) => showToast(errorMessage(e), { tone: "danger" });
  const retry = useMutation({
    mutationFn: (id?: string) => api.adminRetryJobs(id),
    onSuccess: ({ count }) => {
      showToast(
        count === 0
          ? "Ya no había nada que reintentar"
          : count === 1
            ? "Se vuelve a intentar"
            : `Se vuelven a intentar ${count}`,
      );
      return refresh();
    },
    onError,
  });
  const discard = useMutation({ mutationFn: api.adminDiscardJob, onSuccess: refresh, onError });
  return (
    <section aria-labelledby="fallidas">
      <div className={styles.row}>
        <h3 id="fallidas" className={styles.grow}>
          Tareas fallidas
        </h3>
        <Button onClick={() => retry.mutate(undefined)} disabled={retry.isPending}>
          Reintentar todas
        </Button>
      </div>
      <ul className={styles.list}>
        {jobs.map((j) => (
          <li key={j.id} className={styles.row}>
            <div className={styles.grow}>
              {JOB_LABEL[j.kind] ?? j.kind}
              <div className={styles.muted}>
                {age(j.at)} · {j.error}
              </div>
            </div>
            <Button variant="ghost" onClick={() => retry.mutate(j.id)} disabled={retry.isPending}>
              Reintentar
            </Button>
            <Button variant="ghost" onClick={() => discard.mutate(j.id)} disabled={discard.isPending}>
              Descartar
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
