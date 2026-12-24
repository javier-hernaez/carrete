import { useEffect } from "react";

import { androidBridge } from "../features/upload/android";

let dark = false;
/** Pantallas siempre oscuras (visor, revisar una a una) que hay ahora mismo delante. */
let darkScreens = 0;

/** En la app, las barras del sistema van del mismo color que la web. */
const paintBars = () => androidBridge()?.setDark?.(dark || darkScreens > 0);

/** Aplica el tema elegido en Ajustes; «system» deja que mande prefers-color-scheme. */
export function applyTheme(theme: string | undefined) {
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  const systemDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  dark = theme === "dark" || (theme !== "light" && systemDark);
  paintBars();
}

/** Mientras se vea esta pantalla, barras del sistema oscuras aunque el tema sea claro. */
export function useDarkBars(active = true) {
  useEffect(() => {
    if (!active) return;
    darkScreens += 1;
    paintBars();
    return () => {
      darkScreens -= 1;
      paintBars();
    };
  }, [active]);
}
