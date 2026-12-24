import { useEffect } from "react";

/** Mantiene la pantalla encendida mientras ``active`` (pase de fotos, subidas desde el navegador). */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let finished = false;
    const request = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((sentinel) => {
          if (finished) void sentinel.release();
          else lock = sentinel;
        })
        // Con poca batería el navegador lo niega: no pasa nada, solo se apagará la pantalla.
        .catch(() => undefined);
    };
    // El sistema lo suelta al cambiar de pestaña: se vuelve a pedir al regresar.
    document.addEventListener("visibilitychange", request);
    request();
    return () => {
      finished = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, [active]);
}
