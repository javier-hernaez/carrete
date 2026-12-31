import { describe, expect, it } from "vitest";

import { GAP, mosaic, ratioOf } from "./layout";

const WIDTH = 390;
const widthOf = (ratios: number[], height: number) =>
  ratios.reduce((sum, r) => sum + r * height, 0) + GAP * (ratios.length - 1);

describe("mosaico", () => {
  it("llena cada fila sin recortar y sin perder ninguna foto", () => {
    // Una mezcla fija de apaisadas, verticales, cuadradas y panorámicas
    const shapes = [4 / 3, 3 / 4, 1, 16 / 9, 9 / 16, 2.8, 3 / 4, 4 / 3];
    const ratios = Array.from({ length: 57 }, (_, i) => shapes[(i * 5 + (i % 3)) % shapes.length] ?? 1);
    const rows = mosaic(ratios, WIDTH, 150);
    expect(rows.reduce((sum, r) => sum + r.count, 0)).toBe(ratios.length);
    let at = 0;
    rows.forEach(({ count, height }, i) => {
      const width = widthOf(ratios.slice(at, at + count), height);
      if (i < rows.length - 1) expect(width).toBeCloseTo(WIDTH, 5);
      else expect(width).toBeLessThanOrEqual(WIDTH + 0.001);
      expect(height).toBeGreaterThan(75);
      expect(height).toBeLessThan(300);
      at += count;
    });
  });

  it("una sola foto no se estira hasta llenar la pantalla", () => {
    expect(mosaic([3 / 4], WIDTH, 150)).toEqual([{ count: 1, height: 150 }]);
    expect(mosaic([], WIDTH, 150)).toEqual([]);
  });

  it("la última no se queda sola si cabe repartirla con las anteriores", () => {
    // Dos apaisadas, una panorámica y una vertical: de una en una, la vertical quedaba con un hueco al lado
    const rows = mosaic([4 / 3, 1, 2.8, 3 / 4], WIDTH, 150);
    expect(rows.at(-1)?.count).toBeGreaterThan(1);
  });

  it("sin medidas aún, cuadrada; y las formas extremas se acotan", () => {
    expect(ratioOf(undefined)).toBe(1);
    expect(ratioOf({ width: null, height: null })).toBe(1);
    expect(ratioOf({ width: 12000, height: 1000 })).toBe(2.8);
    expect(ratioOf({ width: 500, height: 5000 })).toBe(0.5);
  });
});
