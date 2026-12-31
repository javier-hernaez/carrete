import type { DayCount } from "../../api/client";
import type { GridSize } from "./gridSize";

/** Un tramo de la cuadrícula con su cabecera: un día o, en un álbum, varios seguidos con pocas fotos. */
export interface GridGroup extends DayCount {
  /** Texto de la cabecera si no es el del día; ``null``, sin cabecera. */
  label?: string | null;
}

export type Row =
  | {
      type: "header";
      key: string;
      day: string;
      label: string;
      several: boolean;
      start: number;
      count: number;
    }
  | {
      type: "cells";
      key: string;
      day: string;
      start: number;
      count: number;
      height: number;
      columns: string;
    };

export const HEADER = 46;
export const GAP = 2;

/** Alto al que se acercan las filas del mosaico. */
const TARGET: Record<GridSize, { phone: number; desktop: number }> = {
  s: { phone: 96, desktop: 130 },
  m: { phone: 150, desktop: 210 },
  l: { phone: 240, desktop: 320 },
};

export const mosaicTarget = (width: number, size: GridSize) =>
  TARGET[size][width < 600 ? "phone" : "desktop"];

/** Una panorámica no puede dejar la fila en una línea, ni una captura muy larga comerse el alto. */
const MIN_RATIO = 0.5;
const MAX_RATIO = 2.8;

export function ratioOf(asset: { width: number | null; height: number | null } | undefined): number {
  if (!asset?.width || !asset.height) return 1;
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, asset.width / asset.height));
}

/** Lo que se estira como mucho la última fila si no se llena; a partir de ahí se deja el hueco. */
const STRETCH = 1.35;

/** Lo que pesa dejar un hueco al final: solo compensa cuando de verdad no hay con qué llenarlo. */
const HOLE = 0.5;

/**
 * Reparte las fotos en filas del mismo ancho sin recortarlas: cada fila sale tan alta como haga falta
 * para llenarla. Elige el reparto que, en conjunto, menos se aparta de ``target``; llenando filas de una
 * en una, la última foto se quedaba muchas veces sola con el hueco al lado.
 */
export function mosaic(
  ratios: readonly number[],
  width: number,
  target: number,
  gap = GAP,
): { count: number; height: number }[] {
  const n = ratios.length;
  // Para las primeras ``i`` fotos: lo que cuesta el mejor reparto, y dónde empieza y qué alto tiene su última fila.
  const best = [{ cost: 0, from: 0, height: 0 }];
  for (let i = 1; i <= n; i++) {
    let choice = { cost: Infinity, from: i - 1, height: target };
    let sum = 0;
    for (let from = i - 1; from >= 0; from--) {
      sum += ratios[from] ?? 1;
      const count = i - from;
      const full = (width - gap * (count - 1)) / sum;
      if (count > 1 && full < target / 2) break;
      const hole = i === n && full > target * STRETCH;
      const height = hole ? target : full;
      const cost = (best[from]?.cost ?? 0) + (hole ? HOLE + 1 - target / full : Math.log(full / target) ** 2);
      if (cost < choice.cost) choice = { cost, from, height };
    }
    best.push(choice);
  }
  const rows: { count: number; height: number }[] = [];
  for (let i = n; i > 0;) {
    const { from, height } = best[i] ?? { from: i - 1, height: target };
    rows.push({ count: i - from, height });
    i = from;
  }
  return rows.reverse();
}

export function headerRow(group: GridGroup, start: number, label: string): Row {
  return {
    type: "header",
    key: `h-${start}`,
    day: group.day,
    label,
    several: !!group.label,
    start,
    count: group.count,
  };
}

export function squareCells(group: GridGroup, start: number, columns: number, cell: number): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < group.count; i += columns)
    out.push({
      type: "cells",
      key: `c-${start + i}`,
      day: group.day,
      start: start + i,
      count: Math.min(columns, group.count - i),
      height: cell,
      columns: `repeat(${columns}, ${cell}px)`,
    });
  return out;
}

export function mosaicCells(
  group: GridGroup,
  start: number,
  ratios: readonly number[],
  width: number,
  target: number,
): Row[] {
  const out: Row[] = [];
  let at = 0;
  for (const { count, height } of mosaic(ratios, width, target)) {
    out.push({
      type: "cells",
      key: `c-${start + at}`,
      day: group.day,
      start: start + at,
      count,
      height,
      columns: ratios
        .slice(at, at + count)
        .map((r) => `${r * height}px`)
        .join(" "),
    });
    at += count;
  }
  return out;
}
