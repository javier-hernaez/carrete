import { describe, expect, it } from "vitest";

import { movedBy } from "./anchor";
import { GAP, HEADER, headerRow, squareCells, type Row } from "./layout";
import { makeAsset } from "./photos.test";
import { joinTimeline } from "./timeline";

const on = (day: string, ...ids: string[]) =>
  ids.map((id) => ({ ...makeAsset(0), id, taken_at: `${day}T22:00:00` }));
const ids = (items: readonly ({ id: string } | undefined)[]) => Array.from(items, (i) => i?.id ?? "-");

describe("la línea temporal mientras entran fotos", () => {
  const MAY = "2026-05-29";
  const MARCH = "2026-03-02";
  const FEB = "2026-02-14";

  it("si todo es del mismo momento, lo deja como está", () => {
    const days = [
      { day: MAY, count: 2 },
      { day: MARCH, count: 1 },
      { day: FEB, count: 2 },
    ];
    const joined = joinTimeline(days, [{ from: 0, items: [...on(MAY, "a", "b"), ...on(MARCH, "c")] }]);
    expect(joined).toMatchObject({ days, stale: false });
    expect(ids(joined.items)).toEqual(["a", "b", "c", "-", "-"]);
  });

  it("con el recuento atrasado, cada foto sigue bajo su día y se vuelve a pedir", () => {
    // Se contaron 1 de mayo, 2 de marzo y 2 de febrero; luego entraron dos más de mayo.
    const joined = joinTimeline(
      [
        { day: MAY, count: 1 },
        { day: MARCH, count: 2 },
        { day: FEB, count: 2 },
      ],
      [{ from: 0, items: [...on(MAY, "a", "b", "c"), ...on(MARCH, "d", "e"), ...on(FEB, "f", "g")] }],
    );
    expect(joined.stale).toBe(true);
    expect(joined.days).toEqual([
      { day: MAY, count: 3 },
      { day: MARCH, count: 2 },
    ]);
    expect(ids(joined.items)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("dos páginas de momentos distintos no repiten fotos ni desordenan los días", () => {
    const joined = joinTimeline(
      [
        { day: MAY, count: 2 },
        { day: MARCH, count: 2 },
        { day: FEB, count: 2 },
      ],
      [
        { from: 3, items: [...on(MARCH, "c", "d"), ...on(FEB, "e")] },
        { from: 0, items: [...on(MAY, "a", "b"), ...on(MARCH, "c")] },
      ],
    );
    expect(joined.stale).toBe(true);
    expect(ids(joined.items)).toEqual(["a", "b", "c", "-", "d", "e"]);
    expect(joined.days).toEqual([
      { day: MAY, count: 2 },
      { day: MARCH, count: 3 },
      { day: FEB, count: 1 },
    ]);
  });

  it("lo que se está viendo no se mueve si entran fotos por encima", () => {
    const layout = (days: { day: string; count: number }[]): Row[] => {
      let start = 0;
      return days.flatMap((d) => {
        const rows = [headerRow(d, start, d.day), ...squareCells(d, start, 3, 100)];
        start += d.count;
        return rows;
      });
    };
    const before = {
      rows: layout([
        { day: MAY, count: 1 },
        { day: FEB, count: 3 },
      ]),
      items: [...on(MAY, "a"), ...on(FEB, "x", "y", "z")],
    };
    const after = {
      rows: layout([
        { day: MAY, count: 1 },
        { day: MARCH, count: 4 },
        { day: FEB, count: 3 },
      ]),
      items: [...on(MAY, "a"), ...on(MARCH, "1", "2", "3", "4"), ...on(FEB, "x", "y", "z")],
    };
    const row = 100 + GAP;
    expect(movedBy(before, after, HEADER + row + HEADER + 10)).toBe(HEADER + 2 * row);
    expect(movedBy(before, after, 0)).toBe(0); // arriba del todo se ve lo nuevo
    expect(movedBy(before, before, 300)).toBe(0);
  });
});
