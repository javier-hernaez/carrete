import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";

import { api, type Album } from "../../api/client";
import { cx } from "../../design-system/cx";
import { SearchBox } from "../photos/SearchBox";
import photos from "../photos/photos.module.css";
import tagStyles from "../tags/tags.module.css";
import { peopleFirst, useTags } from "../tags/tags";
import styles from "./albums.module.css";
import {
  anyAlbumFilter,
  filterAlbums,
  ONLY,
  ONLY_KEYS,
  readAlbumFilters,
  withoutAlbumFilters,
  yearsOf,
  type AlbumFilters,
} from "./filters";

/**
 * Buscador y fichas para dar con un álbum. Solo sale lo que sirve para separar unos de otros: si nadie
 * más ha subido fotos no se pregunta de quién son, y una ficha que no cumple ninguno no aparece.
 */
export function AlbumFilterBar({ spaceId, albums }: { spaceId: string; albums: readonly Album[] }) {
  const [params, setParams] = useSearchParams();
  const filters = readAlbumFilters(params);
  const tags = useTags(spaceId);
  const members = useQuery({
    queryKey: ["members", spaceId],
    queryFn: () => api.members(spaceId),
    staleTime: 60_000,
  });
  const change = (edit: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(params);
    edit(next);
    setParams(next, { replace: true });
  };
  const set = (key: string, value: string) =>
    change((next) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
  // Cuántos quedarían al añadir esa ficha a lo que ya hay puesto.
  const left = (more: Partial<AlbumFilters>) => filterAlbums(albums, { ...filters, ...more }).length;

  const years = [...new Set(albums.flatMap(yearsOf))].sort().reverse();
  const people = (members.data ?? []).filter((m) => albums.some((a) => a.uploader_ids.includes(m.user_id)));
  const usedTags = peopleFirst(tags.data ?? []).filter(
    (t) => filters.tags.includes(t.id) || albums.some((a) => a.tag_ids.includes(t.id)),
  );
  const chip = (on: boolean) => cx(tagStyles.chip, on && tagStyles.chipOn);
  return (
    <>
      <SearchBox label="Buscar álbumes" placeholder="Buscar álbumes" />
      <div className={cx(photos.chips, styles.filters)}>
        <div role="group" aria-label="Filtrar álbumes">
          {anyAlbumFilter(filters) && (
            <button
              type="button"
              className={tagStyles.chip}
              onClick={() => setParams(withoutAlbumFilters(params), { replace: true })}
            >
              Todos
            </button>
          )}
          {years.length > 1 && (
            <select
              aria-label="Año"
              className={cx(chip(!!filters.year), styles.chipSelect)}
              value={filters.year}
              onChange={(e) => set("fecha", e.target.value)}
            >
              <option value="">Año</option>
              {years.map((year) => (
                <option key={year}>{year}</option>
              ))}
            </select>
          )}
          {people.length > 1 && (
            <select
              aria-label="Con fotos de"
              className={cx(chip(!!filters.by), styles.chipSelect)}
              value={filters.by}
              onChange={(e) => set("persona", e.target.value)}
            >
              <option value="">Subidas por</option>
              {people.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.display_name}
                </option>
              ))}
            </select>
          )}
          {usedTags.map((tag) => {
            const on = filters.tags.includes(tag.id);
            const next = on ? filters.tags.filter((id) => id !== tag.id) : [...filters.tags, tag.id];
            return (
              <button
                key={tag.id}
                type="button"
                className={chip(on)}
                aria-pressed={on}
                onClick={() =>
                  change((p) => {
                    p.delete("etiqueta");
                    next.forEach((id) => {
                      p.append("etiqueta", id);
                    });
                  })
                }
              >
                {tag.name}
                <span className={tagStyles.chipCount}>{left({ tags: on ? filters.tags : next })}</span>
              </button>
            );
          })}
          {ONLY_KEYS.filter((key) => filters.only.includes(key) || albums.some(ONLY[key].test)).map((key) => {
            const on = filters.only.includes(key);
            return (
              <button
                key={key}
                type="button"
                className={chip(on)}
                aria-pressed={on}
                onClick={() => set(key, on ? "" : "1")}
              >
                {ONLY[key].label}
                <span className={tagStyles.chipCount}>
                  {left({ only: on ? filters.only : [...filters.only, key] })}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
