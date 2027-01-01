import type { Album } from "../../api/client";
import { albumRange } from "./range";

/** Filtros de la lista de álbumes, en la URL: al volver de un álbum siguen puestos. */
export interface AlbumFilters {
  q: string;
  year: string;
  by: string; // quién subió algo de lo que hay dentro
  tags: string[]; // con fotos de todas ellas
  only: Only[];
}

/** Lo que se puede pedir de un álbum, en el orden en que salen las fichas. */
export const ONLY = {
  videos: { label: "Con vídeos", test: (a: Album) => a.videos > 0 },
  notas: { label: "Con notas", test: (a: Album) => !!a.notes },
  enlace: { label: "Con enlace público", test: (a: Album) => a.shared },
  vacio: { label: "Sin fotos", test: (a: Album) => a.count === 0 },
} as const;
export type Only = keyof typeof ONLY;
export const ONLY_KEYS = Object.keys(ONLY) as Only[];

const KEYS = ["q", "fecha", "persona", "etiqueta", ...ONLY_KEYS];

export function readAlbumFilters(params: URLSearchParams): AlbumFilters {
  return {
    q: params.get("q") ?? "",
    year: params.get("fecha") ?? "",
    by: params.get("persona") ?? "",
    tags: params.getAll("etiqueta"),
    only: ONLY_KEYS.filter((key) => params.get(key) === "1"),
  };
}

export const anyAlbumFilter = (f: AlbumFilters) =>
  !!(f.q || f.year || f.by || f.tags.length > 0 || f.only.length > 0);

export function withoutAlbumFilters(params: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(params);
  KEYS.forEach((key) => {
    out.delete(key);
  });
  return out;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");

/** Años que toca un álbum: el de Nochevieja sale en los dos. */
export function yearsOf(album: Album): string[] {
  if (!album.first || !album.last) return [];
  const from = Number(album.first.slice(0, 4));
  const to = Number(album.last.slice(0, 4));
  return Array.from({ length: to - from + 1 }, (_, i) => String(to - i));
}

/** Los que lo cumplen todo. Se busca en el nombre, la descripción, las notas y la fecha escrita. */
export function filterAlbums(albums: readonly Album[], f: AlbumFilters): Album[] {
  const words = plain(f.q).split(/\s+/).filter(Boolean);
  return albums.filter((a) => {
    if (f.year && !yearsOf(a).includes(f.year)) return false;
    if (f.by && !a.uploader_ids.includes(f.by)) return false;
    if (!f.tags.every((tag) => a.tag_ids.includes(tag))) return false;
    if (!f.only.every((key) => ONLY[key].test(a))) return false;
    if (words.length === 0) return true;
    const text = plain([a.name, a.description, a.notes, albumRange(a.first, a.last)].join(" "));
    return words.every((word) => text.includes(word));
  });
}
