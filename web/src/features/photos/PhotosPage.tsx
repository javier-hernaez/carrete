import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";

import type { AssetItem } from "../../api/client";
import { PageTitle } from "../../app/PageTitle";
import { canEdit, useSession } from "../../app/session";
import { SpaceSwitcher } from "../../app/SpaceSwitcher";
import { Button } from "../../design-system/components/Button";
import { Alert } from "../../design-system/components/Card";
import { EmptyState } from "../../design-system/components/EmptyState";
import { IconButton } from "../../design-system/components/IconButton";
import { errorMessage } from "../../app/errors";
import { t } from "../../i18n";
import { activeCount, quickCount, readFilters, tagCount, withoutFilters, withTags } from "./filters";
import { FiltersPanel } from "./FiltersPanel";
import { Grid, type GridController } from "./Grid";
import { Memories } from "./Memories";
import { hideToday, readHiddenDay, today, useMemories } from "./memories";
import styles from "./photos.module.css";
import { SearchBox } from "./SearchBox";
import { QuickFilters } from "./QuickFilters";
import { monthsOf, useTimelineWindow } from "./useTimelineWindow";
import { SelectionBar } from "../selection/SelectionBar";
import { useSelection } from "../selection/useSelection";
import { Viewer } from "./Viewer";
import { ViewerActions } from "./ViewerActions";
import { ViewPanel } from "./ViewPanel";
import { RandomPick } from "./RandomPick";
import { useRandomPick } from "./random";
import { YearCard } from "../year/YearCard";
import { TagFilter } from "../tags/TagFilter";
import { useTags } from "../tags/tags";

/** Línea temporal del espacio con filtros y visor. */
export function PhotosPage() {
  const { space } = useSession();
  if (!space)
    return (
      <EmptyState title="Aún no tienes ningún espacio">
        Ve a «Más → Espacio y miembros» para crear uno.
      </EmptyState>
    );
  return <SpaceTimeline spaceId={space.id} editor={canEdit(space)} />;
}

function SpaceTimeline({ spaceId, editor }: { spaceId: string; editor: boolean }) {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const assets = useTimelineWindow(spaceId, filters);
  const months = useMemo(() => monthsOf(assets.days), [assets.days]);
  const grid = useRef<GridController | null>(null);
  const viewing = params.get("ver");
  const ids = useMemo(() => assets.items.map((a) => a?.id ?? ""), [assets.items]);
  const loaded = useMemo(() => assets.items.filter((a): a is AssetItem => !!a), [assets.items]);
  const selection = useSelection(ids);
  const index = viewing ? ids.indexOf(viewing) : -1;
  const tags = useTags(spaceId);
  const random = useRandomPick(spaceId);
  // El recuerdo al azar puede no estar entre lo cargado de la lista: se abre en un visor propio.
  const randomOpen = index < 0 && !!viewing && random.data?.id === viewing ? random.data : null;
  const unfiltered = activeCount(filters) === 0;
  const memories = useMemories(spaceId, unfiltered || params.has("recuerdo"));
  const [hiddenDay, setHiddenDay] = useState(readHiddenDay);
  // Un recuerdo se abre con sus fotos, no con toda la línea temporal: se pasa solo por las de ese año.
  const memory = memories.data?.memories.find((m) => String(m.year) === params.get("recuerdo"));
  const memoryIndex = memory ? memory.items.findIndex((a) => a.id === viewing) : -1;
  const hasMemories = (memories.data?.memories.length ?? 0) > 0 && hiddenDay !== today();
  const [panel, setPanel] = useState<"view" | "filters" | null>(null);
  const { me } = useSession();
  const { ensure } = assets;

  // Con el visor abierto, las vecinas ya cargadas: pasar de foto no se queda en un hueco.
  useEffect(() => {
    if (index >= 0) ensure(Math.max(0, index - 40), index + 40);
  }, [index, ensure]);

  const open = (i: number) => {
    const next = new URLSearchParams(params);
    const id = assets.items[i]?.id;
    if (!id) {
      ensure(i, i);
      return;
    }
    next.set("ver", id);
    // La primera apertura añade una entrada al historial: «atrás» cierra el visor.
    setParams(next, { replace: viewing !== null });
  };
  const close = () => {
    const next = new URLSearchParams(params);
    next.delete("ver");
    next.delete("recuerdo");
    setParams(next, { replace: true });
  };
  const openMemory = (year: number, id: string | undefined) => {
    if (!id) return;
    const next = new URLSearchParams(params);
    next.set("recuerdo", String(year));
    next.set("ver", id);
    setParams(next, { replace: viewing !== null });
  };

  const total = assets.total;
  // Las etiquetas, los filtros rápidos y el buscador ya se ven puestos en la propia página.
  const extra = activeCount(filters) - tagCount(filters) - quickCount(filters, me.id) - (filters.q ? 1 : 0);
  return (
    <div className={styles.page}>
      <PageTitle
        sub={
          <span aria-live="polite">
            {total === undefined
              ? "\u00a0"
              : `${total.toLocaleString("es")} ${total === 1 ? "elemento" : "elementos"}`}
          </span>
        }
        actions={
          <>
            <IconButton icon="view" label="Vista y fechas" onClick={() => setPanel("view")} />
            <IconButton
              icon="filter"
              label={extra > 0 ? `Filtros (${extra})` : "Filtros"}
              badge={extra}
              onClick={() => setPanel("filters")}
            />
          </>
        }
      >
        <span className="visually-hidden">Fotos de</span> <SpaceSwitcher title />
      </PageTitle>
      <SearchBox />
      <div className={styles.chips}>
        <QuickFilters />
        <TagFilter
          tags={tags.data ?? []}
          selected={filters.etiquetas}
          untagged={filters.sinEtiqueta}
          onChange={(next) => setParams(withTags(params, next), { replace: true })}
        />
      </div>
      {unfiltered && <YearCard spaceId={spaceId} />}
      {unfiltered && memories.data && hasMemories && (
        <Memories
          data={memories.data}
          onOpen={(year) =>
            openMemory(year, memories.data.memories.find((m) => m.year === year)?.items[0]?.id)
          }
          onHide={() => {
            hideToday();
            setHiddenDay(today());
          }}
        />
      )}
      {unfiltered && !memories.isPending && !hasMemories && (
        <RandomPick
          query={random}
          onOpen={(asset) => {
            const next = new URLSearchParams(params);
            next.set("ver", asset.id);
            setParams(next);
          }}
        />
      )}
      {assets.error && <Alert tone="danger">{errorMessage(assets.error)}</Alert>}
      {assets.isSuccess && total === 0 ? (
        activeCount(filters) > 0 ? (
          <EmptyState
            title="Nada con estos filtros"
            action={
              <Button onClick={() => setParams(withoutFilters(params), { replace: true })}>
                Quitar los filtros
              </Button>
            }
          />
        ) : (
          <EmptyState
            title={t("photos.empty.title")}
            action={
              editor && (
                <Link to="/subir" className={styles.cta}>
                  Subir las primeras
                </Link>
              )
            }
          >
            {t("photos.empty.text")}
          </EmptyState>
        )
      ) : (
        <Grid
          items={assets.items}
          days={assets.days}
          onRange={ensure}
          onOpen={open}
          selected={editor ? selection.selected : undefined}
          onToggle={editor ? selection.toggle : undefined}
          onSelectDay={editor ? selection.toggleMany : undefined}
          onReplace={editor ? selection.replace : undefined}
          dayActions="selecting"
          scrubber
          controllerRef={grid}
        />
      )}
      {panel === "view" && (
        <ViewPanel
          months={months}
          onMonth={(first) => {
            setPanel(null);
            // Al cerrarse el panel la página recupera su sitio: el salto, después.
            window.setTimeout(() => grid.current?.scrollToItem(first), 0);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "filters" && <FiltersPanel total={total} onClose={() => setPanel(null)} />}
      {selection.selected.size > 0 && (
        <SelectionBar
          spaceId={spaceId}
          ids={[...selection.selected]}
          items={loaded}
          onClear={selection.clear}
          onSelectAll={selection.selectAll}
        />
      )}
      {memory && memoryIndex >= 0 && (
        <Viewer
          items={memory.items}
          index={memoryIndex}
          onIndex={(i) => openMemory(memory.year, memory.items[i]?.id)}
          onClose={close}
          actions={(asset) =>
            editor ? <ViewerActions spaceId={spaceId} asset={asset} onRemoved={close} /> : null
          }
        />
      )}
      {memoryIndex < 0 && randomOpen && (
        <Viewer
          items={[randomOpen]}
          index={0}
          onIndex={() => undefined}
          onClose={close}
          hideNav
          actions={(asset) =>
            editor ? <ViewerActions spaceId={spaceId} asset={asset} onRemoved={close} /> : null
          }
        />
      )}
      {memoryIndex < 0 && index >= 0 && (
        <Viewer
          items={assets.items}
          index={index}
          onIndex={open}
          onClose={close}
          actions={(asset) =>
            editor ? (
              <ViewerActions
                spaceId={spaceId}
                asset={asset}
                onRemoved={() => {
                  const next = assets.items[index + 1] ?? assets.items[index - 1];
                  if (next) open(assets.items.indexOf(next));
                  else close();
                }}
              />
            ) : null
          }
        />
      )}
    </div>
  );
}
