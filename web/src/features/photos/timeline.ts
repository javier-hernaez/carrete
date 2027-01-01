import type { AssetItem, DayCount } from "../../api/client";
import { dayKey } from "./format";

export interface LoadedPage {
  /** Posición del primero en la línea temporal cuando se pidió. */
  from: number;
  items: readonly AssetItem[];
}

export interface Timeline {
  days: DayCount[];
  items: (AssetItem | undefined)[];
  /** Lo que se sabe de los días y las fotos cargadas no son del mismo momento: hay que volver a pedirlo. */
  stale: boolean;
}

/**
 * Junta cuántas hay cada día con las páginas que se han ido cargando. Se piden por separado, y si entre
 * medias entran fotos (una subida larga) ya no cuadran: las fotos se corren y quedarían bajo la cabecera
 * de otro día. Por eso manda la fecha de cada foto, y el recuento solo coloca los huecos sin cargar.
 */
export function joinTimeline(days: readonly DayCount[], pages: readonly LoadedPage[]): Timeline {
  const expected: string[] = [];
  for (const { day, count } of days) for (let i = 0; i < count; i++) expected.push(day);
  const items = new Array<AssetItem | undefined>(expected.length).fill(undefined);
  const seen = new Set<string>();
  let stale = false;

  let above = "9999-99-99";
  for (const page of [...pages].sort((a, b) => a.from - b.from)) {
    page.items.forEach((asset, j) => {
      const at = page.from + j;
      const day = dayKey(asset.taken_at);
      if (day !== expected[at]) stale = true;
      if (at >= expected.length) return;
      // Repetida entre dos páginas, o una página que se ha quedado vieja: ahí, un hueco hasta que llegue.
      if (seen.has(asset.id) || day > above) {
        stale = true;
        return;
      }
      seen.add(asset.id);
      items[at] = asset;
      above = day;
    });
  }

  // Cada hueco, en el día que le toca sin salirse de los de sus vecinas.
  const slots = [...expected];
  let below = "";
  for (let i = slots.length - 1; i >= 0; i--) {
    const asset = items[i];
    if (asset) below = dayKey(asset.taken_at);
    const own = asset ? below : (expected[i] ?? below);
    slots[i] = own < below ? below : own;
  }
  const out: DayCount[] = [];
  above = "9999-99-99";
  for (const slot of slots) {
    const day = slot > above ? above : slot;
    const last = out[out.length - 1];
    if (last?.day === day) last.count++;
    else out.push({ day, count: 1 });
    above = day;
  }
  return { days: out, items, stale };
}
