import type { AssetItem } from "../../api/client";
import { dayKey, formatDays } from "../photos/format";
import type { GridGroup } from "../photos/layout";

/** Con menos fotos, un día no merece cabecera propia: se junta con el siguiente del mismo mes. */
const SMALL = 6;

/**
 * Tramos de un álbum: por días, pero sin una cabecera para cada día con dos fotos. Ordenado a mano, las
 * fechas van salteadas y las cabeceras estorbarían: va todo seguido.
 */
export function chaptersOf(items: readonly AssetItem[], manual: boolean): GridGroup[] {
  const first = items[0];
  if (!first) return [];
  if (manual) return [{ day: dayKey(first.taken_at), count: items.length, label: null }];
  const chapters: { from: string; to: string; count: number }[] = [];
  for (const item of items) {
    const day = dayKey(item.taken_at);
    const last = chapters[chapters.length - 1];
    const joins =
      last && (last.to === day || (last.count < SMALL && last.to.slice(0, 7) === day.slice(0, 7)));
    if (joins) {
      last.to = day;
      last.count++;
    } else chapters.push({ from: day, to: day, count: 1 });
  }
  return chapters.map(({ from, to, count }) =>
    from === to
      ? { day: from, count }
      : { day: from, count, label: from < to ? formatDays(from, to) : formatDays(to, from) },
  );
}
