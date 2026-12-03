import { useQueries, useQuery, type QueryObserverResult } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { api, type AssetItem, type AssetPage, type DayCount } from "../../api/client";
import { toApiParams, type PhotoFilters } from "./filters";

/** Elementos por petición. Con la cuadrícula del móvil son unas 60 filas: varias pantallas. */
export const WINDOW_PAGE = 240;
/** Páginas que se mantienen a la vez; las demás siguen en la caché un rato y vuelven al instante. */
const KEEP = 12;

/**
 * Línea temporal entera sin descargarla entera. Primero llega cuántos elementos hay cada día (poco
 * más que una lista de fechas): con eso la cuadrícula sabe su altura total y dónde va cada cabecera,
 * así que se puede bajar hasta el final de golpe. Después solo se piden las páginas del tramo que se
 * ve (``ensure``); mientras llegan, cada hueco se dibuja como un marcador y, en cuanto llegan, con el
 * ThumbHash difuminado de cada foto hasta que carga la miniatura.
 */
export function useTimelineWindow(spaceId: string, filters: PhotoFilters) {
  const key = `${spaceId}|${JSON.stringify(filters)}`;
  const days = useQuery({
    // Bajo «assets»: lo que invalida la lista (subir, mover, borrar) invalida también los días.
    queryKey: ["assets", spaceId, "days", filters],
    queryFn: () => api.days(spaceId, toApiParams(filters)),
  });
  const total = days.data?.total ?? 0;
  const [state, setState] = useState<{ key: string; pages: number[] }>({ key, pages: [0] });
  const pages = useMemo(() => (state.key === key ? state.pages : [0]), [state, key]);

  const ensure = useCallback(
    (from: number, to: number) => {
      const first = Math.max(0, Math.floor(from / WINDOW_PAGE));
      const last = Math.max(first, Math.floor(Math.max(from, to) / WINDOW_PAGE));
      setState((current) => {
        const known = current.key === key ? current.pages : [0];
        const needed: number[] = [];
        for (let p = first; p <= last; p++) needed.push(p);
        if (needed.every((p) => known.includes(p)))
          return current.key === key ? current : { key, pages: known };
        // Las recién pedidas van al final: al recortar se sueltan las más antiguas.
        const merged = [...known.filter((p) => !needed.includes(p)), ...needed];
        return { key, pages: merged.slice(-Math.max(KEEP, needed.length)) };
      });
    },
    [key],
  );

  const combine = useCallback(
    (results: QueryObserverResult<AssetPage>[]) => ({
      data: results.map((r) => r.data),
      error: results.find((r) => r.error)?.error ?? null,
      fetching: results.some((r) => r.isFetching),
    }),
    [],
  );
  const loaded = useQueries({
    queries: pages.map((page) => ({
      queryKey: ["assets", spaceId, "window", filters, page],
      queryFn: () =>
        api.assets(
          spaceId,
          toApiParams(filters, { limit: String(WINDOW_PAGE), offset: String(page * WINDOW_PAGE) }),
        ),
      enabled: days.isSuccess && page * WINDOW_PAGE < Math.max(total, 1),
      refetchInterval: (q: { state: { data?: AssetPage | undefined } }) =>
        q.state.data?.items.some((i) => i.processing_state === "pending") ? 4000 : false,
    })),
    combine,
  });

  const items = useMemo(() => {
    const out: (AssetItem | undefined)[] = new Array<AssetItem | undefined>(total);
    pages.forEach((page, i) => {
      loaded.data[i]?.items.forEach((asset, j) => {
        const at = page * WINDOW_PAGE + j;
        if (at < total) out[at] = asset;
      });
    });
    return out;
  }, [pages, loaded.data, total]);

  const list = useMemo<DayCount[]>(() => days.data?.days ?? [], [days.data]);
  return {
    days: list,
    total: days.data?.total,
    items,
    ensure,
    isSuccess: days.isSuccess,
    error: days.error ?? loaded.error,
  };
}

/** Meses con su número de elementos, para «Ir a…», a partir de los días. */
export function monthsOf(days: readonly DayCount[]) {
  const out: { year: number; month: number; count: number; first: number }[] = [];
  let index = 0;
  for (const { day, count } of days) {
    const year = Number(day.slice(0, 4));
    const month = Number(day.slice(5, 7));
    const last = out[out.length - 1];
    if (last?.year === year && last.month === month) last.count += count;
    else out.push({ year, month, count, first: index });
    index += count;
  }
  return out;
}
