import type { Album } from "../../api/client";
import { dayKey, formatDay, formatDays } from "../photos/format";

const plain = (day: string) => formatDay(day).replace(/^[^,]+, /, "");

export function albumRange(first: string | null, last: string | null): string {
  if (!first || !last) return "";
  const from = dayKey(first);
  const to = dayKey(last);
  if (from === to) return plain(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return formatDays(from, to);
  // El mismo año no se dice dos veces
  const year = from.slice(0, 4) === to.slice(0, 4) ? / de \d{4}$/ : "";
  return `${plain(from).replace(year, "")} – ${plain(to)}`;
}

/** En el orden de la línea temporal (lo último, primero) y por años; sin fotos aún, al principio. */
export function byYear(albums: readonly Album[]): { year: string; albums: Album[] }[] {
  const out: { year: string; albums: Album[] }[] = [];
  const at = (a: Album) => a.last ?? "9999";
  for (const album of [...albums].sort((a, b) => at(b).localeCompare(at(a)))) {
    const year = album.last?.slice(0, 4) ?? "Sin fotos aún";
    const group = out[out.length - 1];
    if (group?.year === year) group.albums.push(album);
    else out.push({ year, albums: [album] });
  }
  return out;
}

/** Los fijados van arriba y no se repiten en su año. */
export function splitPinned(albums: readonly Album[]): { pinned: Album[]; rest: Album[] } {
  return { pinned: albums.filter((a) => a.pinned), rest: albums.filter((a) => !a.pinned) };
}
