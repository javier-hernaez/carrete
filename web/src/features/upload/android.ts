import { useCallback, useEffect, useState } from "react";

/** Puente mínimo que expone la app Android: elegir fotos con el selector del sistema y
 * subirlas con su cola en segundo plano, que sigue aunque se apague la pantalla. */
interface CarreteAndroid {
  pickPhotos: (spaceId: string) => void;
  version: () => number;
  /** Desde la versión que corrige el cierre con más de 100 fotos; las anteriores no lo tienen. */
  pickLimit?: () => number;
  /** Carpeta entera con el selector de Android, sin límite y sin copiar (versiones nuevas). */
  pickFolder?: (spaceId: string) => void;
  /** Lo mismo, pero directas a un álbum (versiones nuevas). */
  pickTo?: (what: "photos" | "folder", spaceId: string, albumId: string) => void;
  /** Carpetas de la galería, cada una a un álbum con su nombre. La app pregunta antes de empezar. */
  uploadFolders?: (json: string) => void;
  /** Bloqueo con la huella o el PIN del móvil (versiones nuevas). El resultado de `setLock` llega
   * después, con el evento `carrete-lock`: activarlo pide antes la huella y se puede cancelar. */
  lockAvailable?: () => boolean;
  lockEnabled?: () => boolean;
  setLock?: (on: boolean) => void;
  /** Lo de aquí abajo llegó junto, con la copia automática. Las respuestas largas son JSON. */
  queue?: () => string;
  uploadNow?: () => void;
  clearFailures?: () => void;
  backup?: () => string;
  /** Los dos avisan al terminar con el evento `carrete-copia`: la app pregunta antes a la persona. */
  askGallery?: () => void;
  setBackup?: (json: string) => void;
  setWifiOnly?: (what: "backup" | "videos", on: boolean) => void;
  shareLink?: (title: string, url: string) => void;
  shareMedia?: (json: string) => void;
  setDark?: (dark: boolean) => void;
  update?: () => void;
  signedOut?: () => void;
  /** La sesión web ya no vale: la app abre otra o, si el móvil se ha desconectado, pide entrar. */
  reconnect?: () => void;
}

/** La cola de la app. ``waiting``: por qué no está subiendo ahora. */
export interface AppQueue {
  running: boolean;
  done?: number;
  total: number;
  name?: string;
  waiting?: "network" | "wifi" | "retry" | null;
  failures: { name: string; error: string }[];
}

export interface BackupState {
  /** ``some``: Android 14 deja elegir solo unas fotos, y con eso no se ven las nuevas. */
  access: "all" | "some" | "none";
  on: boolean;
  spaceId: string | null;
  folders: { id: string; name: string; count: number }[];
  chosen: string[];
  includeOld: boolean;
  left: number;
  wifiOnlyBackup: boolean;
  wifiOnlyVideos: boolean;
}

export function androidBridge(): CarreteAndroid | undefined {
  return (window as unknown as { CarreteAndroid?: CarreteAndroid }).CarreteAndroid;
}

/** Vuelve a preguntar a la app cada poco, solo con la pantalla a la vista. */
function useBridgeState<T>(read: () => string | undefined, everyMs: number): [T | null, () => void] {
  const [json, setJson] = useState(read);
  const refresh = useCallback(() => setJson(read()), [read]);
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = window.setInterval(tick, everyMs);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("carrete-copia", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("carrete-copia", refresh);
    };
  }, [refresh, everyMs]);
  // Vacío mientras la app no reconoce la página como suya (cargando).
  return [!json || json === "{}" ? null : (JSON.parse(json) as T), refresh];
}

const readQueue = () => androidBridge()?.queue?.();
const readBackup = () => androidBridge()?.backup?.();

export const useAppQueue = () => useBridgeState<AppQueue>(readQueue, 2000);
export const useBackup = () => useBridgeState<BackupState>(readBackup, 5000);

/** Navegador de un móvil o tableta (sin la app): ahí no se pueden elegir carpetas desde una web. */
export function isMobileBrowser(): boolean {
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
