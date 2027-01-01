import type { AssetItem } from "../../api/client";
import { GAP, HEADER, type Row } from "./layout";

interface Layout {
  rows: readonly Row[];
  items: ReadonlyArray<AssetItem | undefined>;
}

const heightOf = (row: Row) => (row.type === "cells" ? row.height + GAP : HEADER);

/**
 * Cuánto ha bajado (o subido) la primera foto que se veía al cambiar la cuadrícula. ``scrolled`` es lo
 * que queda de ella por encima de la pantalla; arriba del todo es 0: ahí lo nuevo tiene que verse.
 */
export function movedBy(before: Layout, after: Layout, scrolled: number): number {
  if (scrolled <= 0) return 0;
  let top = 0;
  let id: string | undefined;
  for (const row of before.rows) {
    if (row.type === "cells" && top + heightOf(row) > scrolled) {
      id = before.items.slice(row.start, row.start + row.count).find((i) => i)?.id;
      if (id) break;
    }
    top += heightOf(row);
  }
  if (!id) return 0;
  const index = after.items.findIndex((i) => i?.id === id);
  if (index < 0) return 0;
  let now = 0;
  for (const row of after.rows) {
    if (row.type === "cells" && index < row.start + row.count) return now - top;
    now += heightOf(row);
  }
  return 0;
}
