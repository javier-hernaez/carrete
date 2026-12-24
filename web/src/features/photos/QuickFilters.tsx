import { useSearchParams } from "react-router";

import { useSession } from "../../app/session";
import { cx } from "../../design-system/cx";
import tagStyles from "../tags/tags.module.css";
import { readFilters } from "./filters";

/**
 * Los dos filtros que más se usan al ordenar, siempre a la vista: lo que aún no está en ningún álbum
 * y lo que ha subido quien mira. Se combinan entre sí y con el resto de filtros.
 */
export function QuickFilters() {
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const mine = filters.persona === me.id;
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("ver");
    setParams(next, { replace: true });
  };
  return (
    <div className={tagStyles.filter} role="group" aria-label="Filtros rápidos">
      <button
        type="button"
        className={cx(tagStyles.chip, filters.sinAlbum && tagStyles.chipOn)}
        aria-pressed={filters.sinAlbum}
        onClick={() => set("sin-album", filters.sinAlbum ? "" : "1")}
      >
        Sin álbum
      </button>
      <button
        type="button"
        className={cx(tagStyles.chip, mine && tagStyles.chipOn)}
        aria-pressed={mine}
        onClick={() => set("persona", mine ? "" : me.id)}
      >
        Subidas por mí
      </button>
      {filters.zona && (
        <button
          type="button"
          className={cx(tagStyles.chip, tagStyles.chipOn)}
          aria-pressed="true"
          onClick={() => set("zona", "")}
        >
          Zona del mapa
        </button>
      )}
    </div>
  );
}
