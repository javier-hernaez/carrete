import { androidBridge } from "../features/upload/android";

/** Aplica el tema elegido en Ajustes; «system» deja que mande prefers-color-scheme. */
export function applyTheme(theme: string | undefined) {
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  const systemDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  // En la app, las barras del sistema van del mismo color que la web.
  androidBridge()?.setDark?.(theme === "dark" || (theme !== "light" && systemDark));
}
