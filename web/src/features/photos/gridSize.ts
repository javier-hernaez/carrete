import { useSyncExternalStore } from "react";

/** Tamaño de las miniaturas. Se recuerda en este dispositivo: en el móvil y en la tele no apetece igual. */
export const GRID_SIZES = ["s", "m", "l"] as const;
export type GridSize = (typeof GRID_SIZES)[number];

const KEY = "carrete:miniaturas";
const TARGET: Record<GridSize, { phone: number; desktop: number; min: number }> = {
  s: { phone: 72, desktop: 112, min: 4 },
  m: { phone: 104, desktop: 168, min: 3 },
  l: { phone: 170, desktop: 270, min: 2 },
};

function read(): GridSize {
  try {
    const value = localStorage.getItem(KEY) as GridSize | null;
    return value && GRID_SIZES.includes(value) ? value : "m";
  } catch {
    return "m";
  }
}

let current: GridSize | undefined;
const listeners = new Set<() => void>();

export function setGridSize(size: GridSize) {
  current = size;
  try {
    localStorage.setItem(KEY, size);
  } catch {
    // Sin almacenamiento local: vale hasta recargar.
  }
  listeners.forEach((l) => {
    l();
  });
}

/** Un paso más grande (+1) o más pequeña (−1). */
export function stepGridSize(delta: 1 | -1) {
  const next = GRID_SIZES[GRID_SIZES.indexOf((current ??= read())) + delta];
  if (next) setGridSize(next);
}

export function useGridSize(): GridSize {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (current ??= read()),
  );
}

/** Columnas que caben en ``width`` con ese tamaño. */
export function columnsFor(width: number, size: GridSize): number {
  const t = TARGET[size];
  return Math.max(t.min, Math.floor(width / (width < 600 ? t.phone : t.desktop)));
}
