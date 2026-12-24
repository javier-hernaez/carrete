import { useQuery } from "@tanstack/react-query";

import { api, type AssetItem } from "../../api/client";

/** El día de hoy donde está la persona («2026-08-15»). */
export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export function useMemories(spaceId: string, enabled: boolean) {
  const day = today();
  return useQuery({
    queryKey: ["memories", spaceId, day],
    queryFn: () => api.memories(spaceId, day),
    enabled,
    staleTime: 60 * 60_000,
  });
}

export function yearsAgo(year: number, now = new Date()): string {
  const n = now.getFullYear() - year;
  return n === 1 ? "Hace 1 año" : `Hace ${n} años`;
}

/** Portada del recuerdo: mejor una favorita, y mejor una foto que un vídeo. */
export function cover(items: readonly AssetItem[]): AssetItem | undefined {
  return items.find((i) => i.is_favorite) ?? items.find((i) => i.kind === "photo") ?? items[0];
}

const HIDDEN = "carrete:recuerdos-ocultos";

/** Se ocultan solo por hoy: mañana son otros. */
export function readHiddenDay(): string | null {
  try {
    return localStorage.getItem(HIDDEN);
  } catch {
    return null;
  }
}

export function hideToday() {
  try {
    localStorage.setItem(HIDDEN, today());
  } catch {
    // Sin almacenamiento local: vuelven al recargar.
  }
}
