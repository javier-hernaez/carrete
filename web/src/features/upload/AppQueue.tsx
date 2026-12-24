import { Link } from "react-router";

import { Button } from "../../design-system/components/Button";
import { Alert } from "../../design-system/components/Card";
import { androidBridge, useAppQueue, useBackup, type AppQueue as Queue } from "./android";
import styles from "./upload.module.css";

const photos = (n: number) => (n === 1 ? "1 pendiente" : `${n} pendientes`);

function describe(queue: Queue): string | null {
  if (queue.running) return `Subiendo ${(queue.done ?? 0) + 1} de ${queue.total}`;
  if (queue.total === 0) return null;
  if (queue.waiting === "network") return `${photos(queue.total)}: sin conexión, se subirán al volver`;
  if (queue.waiting === "wifi") return `${photos(queue.total)}: se subirán con wifi`;
  return `${photos(queue.total)}: se volverá a intentar en unos minutos`;
}

/** Lo que la app Android tiene en su cola, que es distinta de la del navegador. */
export function AppQueue() {
  const [queue, refresh] = useAppQueue();
  const [backup] = useBackup();
  const bridge = androidBridge();
  if (!queue || !bridge) return null;
  const text = describe(queue);
  return (
    <>
      {backup && !backup.on && (
        <p className={styles.hint}>
          ¿Quieres que se suban solas? Activa la{" "}
          <Link to="/ajustes#copia-automatica">copia automática en Ajustes</Link>.
        </p>
      )}
      {(text !== null || queue.failures.length > 0) && (
        <section aria-label="Cola de la app" className={styles.queue}>
          {text !== null && (
            <div className={styles.appQueue}>
              <div className={styles.appQueueText}>
                <div className={styles.summary} role="status">
                  {text}
                </div>
                {queue.running && <div className={styles.itemName}>{queue.name}</div>}
              </div>
              {!queue.running && queue.waiting === "retry" && (
                <Button
                  onClick={() => {
                    bridge.uploadNow?.();
                    refresh();
                  }}
                >
                  Intentar ahora
                </Button>
              )}
              {queue.running && (
                <progress
                  className={styles.progress}
                  max={queue.total}
                  value={queue.done ?? 0}
                  aria-label="Progreso de la cola de la app"
                />
              )}
            </div>
          )}
          {queue.failures.length > 0 && (
            <Alert tone="warning">
              <p>
                {queue.failures.length === 1
                  ? "Un fichero no se pudo subir desde la app:"
                  : `${queue.failures.length} ficheros no se pudieron subir desde la app:`}
              </p>
              <ul className={styles.failures}>
                {queue.failures.map((f, i) => (
                  <li key={i}>
                    {f.name}: {f.error}
                  </li>
                ))}
              </ul>
              <Button
                variant="ghost"
                onClick={() => {
                  bridge.clearFailures?.();
                  // La app lo hace en su hilo: se vuelve a mirar un poco después.
                  window.setTimeout(refresh, 300);
                }}
              >
                Entendido
              </Button>
            </Alert>
          )}
        </section>
      )}
    </>
  );
}
