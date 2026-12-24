import { useQuery } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";

import { api } from "../api/client";
import { Button } from "../design-system/components/Button";
import styles from "./AppShell.module.css";

const CHECK_MS = 10 * 60_000;

function useOnline() {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener("online", listener);
      window.addEventListener("offline", listener);
      return () => {
        window.removeEventListener("online", listener);
        window.removeEventListener("offline", listener);
      };
    },
    () => navigator.onLine,
  );
}

/** Franja bajo la cabecera: sin conexión, o hay una versión más nueva que la que está abierta. */
export function StatusBanner() {
  const online = useOnline();
  const info = useQuery({
    queryKey: ["info"],
    queryFn: api.info,
    staleTime: CHECK_MS,
    refetchInterval: CHECK_MS,
    refetchOnWindowFocus: true,
  });
  // La versión con la que se abrió esta pestaña es la primera que contestó el servidor.
  const [opened, setOpened] = useState<string>();
  const version = info.data?.version;
  if (version && !opened) setOpened(version);

  if (!online)
    return (
      <p className={styles.banner} role="status">
        Sin conexión. Lo que cambies ahora no se guardará.
      </p>
    );
  if (opened && version && version !== opened)
    return (
      <div className={styles.banner} role="status">
        <span>Hay una versión nueva de Carrete.</span>
        <Button variant="ghost" onClick={() => window.location.reload()}>
          Actualizar
        </Button>
      </div>
    );
  return null;
}
