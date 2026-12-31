import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { YearReview } from "../../api/client";
import { makeMe, mockApi, renderAt, SPACE_A } from "../../test/render";
import { makeAsset } from "../photos/photos.test";
import { season } from "./year";

const URL_2026 = `/api/v1/spaces/${SPACE_A}/years/2026`;

function review(overrides: Partial<YearReview> = {}): YearReview {
  return {
    year: 2026,
    photos: 689,
    videos: 12,
    days: 9,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      count: i === 9 ? 542 : i === 10 ? 159 : 0,
    })),
    busiest: { day: "2026-10-24", count: 280 },
    albums: [{ id: "a1", name: "Viaje de octubre", count: 147 }],
    people: [{ name: "Javier", count: 701 }],
    picks: [makeAsset(1), makeAsset(2)],
    video: {
      state: "ready",
      available: true,
      built_at: "2026-12-31T17:00:00Z",
      duration_ms: 45_000,
      new_items: 0,
      excluded: 0,
    },
    ...overrides,
  };
}

const ready = review().video!;

afterEach(() => {
  vi.useRealTimers();
});

describe("resumen del año", () => {
  it("cuenta el año, enseña el vídeo y lleva a las fotos de cada mes", async () => {
    mockApi({ [URL_2026]: review() });
    const { container } = renderAt("/resumen/2026");
    expect(await screen.findByText("689 fotos y 12 vídeos en 9 días")).toBeInTheDocument();
    expect(container.querySelector("video")?.getAttribute("src")).toContain(`${URL_2026}/video?v=2026-12-31`);
    expect(screen.getByRole("link", { name: "Octubre: 542" })).toHaveAttribute(
      "href",
      "/?de=2026-10-01&a=2026-10-31",
    );
    expect(screen.getByRole("img", { name: "Enero: ninguna" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "24 de octubre" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Descargar el vídeo" })).toHaveAttribute("download");
  });

  it("se encarga, avisa mientras se hace y no deja pedirlo dos veces", async () => {
    let asked = false;
    mockApi({
      [URL_2026]: () =>
        review(
          asked
            ? { picks: [], video: { ...ready, state: "queued", available: false, built_at: null } }
            : { picks: [], video: null },
        ),
      [`POST ${URL_2026}/video`]: () => {
        asked = true;
        return { state: "queued" };
      },
    });
    renderAt("/resumen/2026");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Hacer el vídeo" }));
    expect(await screen.findByText(/Se está preparando el vídeo/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /vídeo/ })).not.toBeInTheDocument();
  });

  it("quita una foto del vídeo desde el visor", async () => {
    const bodies: unknown[] = [];
    mockApi({
      [URL_2026]: review(),
      [`POST ${URL_2026}/video`]: (init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return { state: "queued" };
      },
    });
    const user = userEvent.setup();
    renderAt("/resumen/2026");
    const card = await screen.findByRole("region", { name: "Lo elegido" });
    await user.click(within(card).getAllByRole("button")[0]!);
    await user.click(await screen.findByRole("button", { name: "Quitar del vídeo" }));
    await waitFor(() => expect(bodies).toEqual([{ exclude: [makeAsset(1).id], reset: false }]));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("dice qué pasa cuando el vídeo ya no vale o hay fotos nuevas", async () => {
    mockApi({ [URL_2026]: review({ video: { ...ready, available: false } }) });
    const first = renderAt("/resumen/2026");
    expect(await screen.findByText(/Se ha borrado o descartado/)).toBeInTheDocument();
    first.unmount();
    mockApi({ [URL_2026]: review({ video: { ...ready, new_items: 14, excluded: 2 } }) });
    renderAt("/resumen/2026");
    expect(await screen.findByText(/Han llegado 14 fotos de 2026/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Volver a contar con lo quitado (2)" })).toBeInTheDocument();
  });

  it("quien solo mira no puede rehacerlo", async () => {
    const me = makeMe({ spaces: [{ id: SPACE_A, name: "Pareja", role: "viewer", archived: false }] });
    mockApi({ [URL_2026]: review(), "GET /api/v1/me": me });
    renderAt("/resumen/2026");
    expect(await screen.findByRole("link", { name: "Descargar el vídeo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rehacer el vídeo" })).not.toBeInTheDocument();
  });

  it("un año sin fotos lo dice", async () => {
    mockApi({ [URL_2026]: review({ photos: 0, videos: 0, picks: [], video: null }) });
    renderAt("/resumen/2026");
    expect(await screen.findByText("No hay fotos de 2026")).toBeInTheDocument();
  });

  it("solo se anuncia a final de año, y con el vídeo hecho", async () => {
    expect(season(new Date(2026, 11, 14))).toBeNull();
    expect(season(new Date(2026, 11, 31))).toBe(2026);
    expect(season(new Date(2027, 0, 20))).toBe(2026);
    expect(season(new Date(2027, 1, 1))).toBeNull();

    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 18) });
    mockApi({ [URL_2026]: review() });
    renderAt("/");
    expect(await screen.findByRole("link", { name: /Tu 2026/ })).toHaveAttribute("href", "/resumen/2026");
  });
});
