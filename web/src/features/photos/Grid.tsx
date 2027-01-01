import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { AssetItem } from "../../api/client";
import { dayKey, formatDay } from "./format";
import { columnsFor, useGridSize } from "./gridSize";
import {
  GAP,
  HEADER,
  headerRow,
  mosaicCells,
  mosaicTarget,
  ratioOf,
  squareCells,
  type GridGroup,
  type Row,
} from "./layout";
import styles from "./photos.module.css";
import { movedBy } from "./anchor";
import { Scrubber } from "./Scrubber";
import { Thumb } from "./Thumb";
import { usePinchSize } from "./usePinchSize";
import { usePressSelect } from "./usePressSelect";

export interface GridController {
  /** Lleva la página a la cabecera del día del elemento ``index``. */
  scrollToItem: (index: number) => void;
}

interface GridProps {
  /** Puede tener huecos (``undefined``) donde aún no ha llegado el elemento: se ve un marcador. */
  items: ReadonlyArray<AssetItem | undefined>;
  /**
   * Cuántos hay cada día. Con esto la cuadrícula ocupa desde el principio su altura total y cada
   * cabecera está en su sitio aunque falte por cargar casi todo. Sin esto, se agrupa lo cargado.
   */
  days?: readonly GridGroup[] | undefined;
  /** ``mosaic``: cada foto con su forma, sin recortar. Pide todos los elementos cargados. */
  layout?: "squares" | "mosaic";
  /** Tramo visible (con margen), para cargar lo que falte en él. */
  onRange?: ((from: number, to: number) => void) | undefined;
  hasMore?: boolean;
  loadMore?: () => void;
  onOpen: (index: number) => void;
  selected?: ReadonlySet<string> | undefined;
  onToggle?: ((index: number, event: { shiftKey: boolean }) => void) | undefined;
  onSelectDay?: ((ids: string[]) => void) | undefined;
  /** Para seleccionar deslizando el dedo tras una pulsación larga. */
  onReplace?: ((next: Set<string>) => void) | undefined;
  /** «Seleccionar el día»: siempre, o solo cuando ya hay algo seleccionado. */
  dayActions?: "always" | "selecting";
  /** Casillas siempre visibles (en Revisar), no solo al pasar el ratón. */
  showChecks?: boolean;
  /** Barra lateral para arrastrar y llegar en un momento a cualquier fecha. */
  scrubber?: boolean;
  controllerRef?: RefObject<GridController | null>;
}

/** Margen alrededor de lo visible que se pide por adelantado: al bajar ya está cargado. */
const AHEAD = 120;
/** Desde este lado (en píxeles de la página) la miniatura de 320 se vería borrosa: se usa la vista previa. */
const LARGE = 340;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    setTop(el.getBoundingClientRect().top + window.scrollY);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setWidth(entry.contentRect.width);
        setTop(entry.target.getBoundingClientRect().top + window.scrollY);
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { ref, width: width || 960, top };
}

/** Días a partir de lo cargado (cuando no se conocen de antemano). */
function daysOf(items: ReadonlyArray<AssetItem | undefined>): GridGroup[] {
  const out: GridGroup[] = [];
  for (const asset of items) {
    if (!asset) continue;
    const day = dayKey(asset.taken_at);
    const last = out[out.length - 1];
    if (last?.day === day) last.count++;
    else out.push({ day, count: 1 });
  }
  return out;
}

/**
 * Cuadrícula agrupada por días y virtualizada: solo existen en el DOM las filas visibles,
 * así que se mueve con fluidez aunque el espacio tenga decenas de miles de elementos.
 */
export function Grid({
  items,
  days,
  layout = "squares",
  onRange,
  hasMore = false,
  loadMore,
  onOpen,
  selected,
  onToggle,
  onSelectDay,
  onReplace,
  dayActions = "always",
  showChecks = false,
  scrubber = false,
  controllerRef,
}: GridProps) {
  const selecting = (selected?.size ?? 0) > 0;
  const { ref, width, top: offsetTop } = useWidth();
  usePressSelect(ref, {
    enabled: !!onReplace,
    ids: () => items.map((i) => i?.id ?? ""),
    selected: () => selected ?? new Set(),
    replace: (next) => onReplace?.(next),
  });
  usePinchSize(ref);
  const size = useGridSize();

  const groups = useMemo(() => days ?? daysOf(items), [days, items]);
  // En cuadrados el alto no depende de las fotos: las filas no se rehacen al ir llegando.
  const shapes = layout === "mosaic" ? items : null;
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const columns = columnsFor(width, size);
    const cell = (width - GAP * (columns - 1)) / columns;
    let index = 0;
    for (const group of groups) {
      if (group.label !== null) out.push(headerRow(group, index, group.label ?? formatDay(group.day)));
      out.push(
        ...(shapes
          ? mosaicCells(
              group,
              index,
              shapes.slice(index, index + group.count).map(ratioOf),
              width,
              mosaicTarget(width, size),
            )
          : squareCells(group, index, columns, cell)),
      );
      index += group.count;
    }
    return out;
  }, [groups, shapes, width, size]);

  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: (i) => {
      const row = rows[i];
      return row?.type === "cells" ? row.height + GAP : HEADER;
    },
    overscan: 8,
    scrollMargin: offsetTop,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const first = virtualRows[0];
  const last = virtualRows[virtualRows.length - 1];
  const [dragging, setDragging] = useState(false);

  // Si entran fotos más arriba de lo que se está viendo, lo que se ve no se mueve de su sitio.
  const shown = useRef({ rows, items, width, size });
  useLayoutEffect(() => {
    virtualizer.measure();
    const before = shown.current;
    shown.current = { rows, items, width, size };
    if (before.rows === rows || before.width !== width || before.size !== size) return;
    const moved = movedBy(before, { rows, items }, window.scrollY - offsetTop);
    if (moved !== 0) window.scrollBy(0, moved);
  }, [rows, items, width, size, offsetTop, virtualizer]);

  useEffect(() => {
    if (loadMore && last && hasMore && last.index >= rows.length - 6) loadMore();
  }, [last, hasMore, rows.length, loadMore]);

  // Mientras se arrastra la barra no se pide nada: se pasaría por cientos de páginas que no se ven.
  const from = first ? rows[first.index]?.start : undefined;
  const lastRow = last ? rows[last.index] : undefined;
  const to = lastRow ? lastRow.start + lastRow.count : undefined;
  useEffect(() => {
    if (!onRange || dragging || from === undefined || to === undefined) return;
    onRange(Math.max(0, from - AHEAD), to + AHEAD);
  }, [onRange, dragging, from, to]);

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = {
      scrollToItem: (index) => {
        const row = rows.findIndex((r) => r.type === "header" && index < r.start + r.count);
        if (row >= 0) virtualizer.scrollToIndex(row, { align: "start" });
      },
    };
  }, [controllerRef, rows, virtualizer]);

  const total = virtualizer.getTotalSize();
  return (
    <>
      <div
        ref={ref}
        className={styles.grid}
        style={{ height: total }}
        data-selecting={selecting ? "" : undefined}
        data-checks={showChecks ? "" : undefined}
      >
        {virtualRows.map((v) => {
          const row = rows[v.index];
          if (!row) return null;
          const top = v.start - virtualizer.options.scrollMargin;
          if (row.type === "header") {
            const ids = onSelectDay ? dayIds(items, row.start, row.count) : [];
            return (
              <div
                key={row.key}
                className={styles.dayHeader}
                style={{ transform: `translateY(${top}px)`, height: HEADER }}
              >
                <h2 className={styles.dayTitle}>{row.label}</h2>
                {onSelectDay && ids.length > 0 && (dayActions === "always" || selecting) && (
                  <button type="button" className={styles.dayAction} onClick={() => onSelectDay(ids)}>
                    {ids.every((id) => selected?.has(id)) ? "Quitar" : "Seleccionar"}{" "}
                    <span className={styles.dayActionRest}>{row.several ? "estos días" : "el día"}</span>
                  </button>
                )}
              </div>
            );
          }
          const cells: number[] = [];
          for (let i = row.start; i < row.start + row.count; i++) cells.push(i);
          return (
            <div
              key={row.key}
              className={styles.row}
              style={{
                transform: `translateY(${top}px)`,
                gridTemplateColumns: row.columns,
                gap: GAP,
                height: row.height,
              }}
            >
              {cells.map((index) => {
                const asset = items[index];
                if (!asset) {
                  return <div key={`hueco-${index}`} className={styles.thumbPending} data-index={index} />;
                }
                return (
                  <Thumb
                    key={asset.id}
                    asset={asset}
                    label={`${asset.kind === "video" ? "Vídeo" : "Foto"} del ${formatDay(dayKey(asset.taken_at))}, ${asset.taken_at.slice(11, 16)}`}
                    selected={selected?.has(asset.id)}
                    selecting={selecting}
                    onActivate={() => onOpen(index)}
                    onSelect={onToggle ? (e) => onToggle(index, e) : undefined}
                    index={index}
                    large={!!shapes && row.height * Math.max(1, ratioOf(asset)) > LARGE}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
      {scrubber && (
        <Scrubber
          height={total}
          screens={layout === "mosaic" ? 2 : 3}
          dayAt={(offset) => {
            const v = virtualizer.getVirtualItemForOffset(offset);
            return v ? rows[v.index]?.day : undefined;
          }}
          onDragging={setDragging}
        />
      )}
    </>
  );
}

function dayIds(items: ReadonlyArray<AssetItem | undefined>, start: number, count: number): string[] {
  const out: string[] = [];
  for (let i = start; i < start + count; i++) {
    const id = items[i]?.id;
    if (id) out.push(id);
  }
  return out;
}
