import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, renderAt, SPACE_A } from "../../test/render";
import { makeAsset } from "./photos.test";
import { previewUrl, thumbUrl } from "./source";

const src = (element: HTMLElement | null) => element?.querySelector("img")?.getAttribute("src");

describe("girar", () => {
  it("cambia la dirección de la imagen, porque el navegador guarda la de antes", () => {
    expect(thumbUrl({ id: "a", rotation: 0 })).toBe("/api/v1/assets/a/thumb");
    expect(previewUrl({ id: "a", rotation: 90 })).toBe("/api/v1/assets/a/preview?giro=90");
  });

  function api(calls: Record<string, unknown>[]) {
    const items = [makeAsset(0), makeAsset(1, { kind: "video", duration_ms: 12_000 })];
    return mockApi({
      [`/api/v1/spaces/${SPACE_A}/assets`]: () => ({ items, next_cursor: null }),
      [`POST /api/v1/spaces/${SPACE_A}/assets/batch`]: (init: RequestInit) => {
        const body = JSON.parse(init.body as string) as { ids: string[]; degrees: number };
        calls.push(body);
        items[0] = makeAsset(0, { rotation: ((items[0]?.rotation ?? 0) + body.degrees) % 360 });
        return { count: 1, undo: { action: "rotate", degrees: 360 - body.degrees } };
      },
    });
  }

  it("gira la foto abierta con el menú o con la R, y se deshace", async () => {
    const calls: Record<string, unknown>[] = [];
    api(calls);
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: /^Foto del/ }));
    const viewer = await screen.findByRole("dialog", { name: "Visor de fotos" });
    await user.click(within(viewer).getByRole("button", { name: "Más" }));
    await user.click(screen.getByRole("button", { name: "Girar" }));
    await waitFor(() => expect(src(viewer)).toMatch(/preview\?giro=90$/));
    expect(calls).toEqual([{ ids: [makeAsset(0).id], action: "rotate", degrees: 90 }]);

    await user.keyboard("r");
    await waitFor(() => expect(src(viewer)).toMatch(/preview\?giro=180$/));
    await user.click(screen.getAllByRole("button", { name: "Deshacer" }).at(-1)!);
    await waitFor(() => expect(src(viewer)).toMatch(/preview\?giro=90$/));
  });

  it("no se ofrece en un vídeo", async () => {
    const calls: Record<string, unknown>[] = [];
    api(calls);
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: /^Vídeo del/ }));
    const viewer = await screen.findByRole("dialog", { name: "Visor de fotos" });
    await user.keyboard("r");
    await user.click(within(viewer).getByRole("button", { name: "Más" }));
    expect(screen.queryByRole("button", { name: "Girar" })).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });
});
