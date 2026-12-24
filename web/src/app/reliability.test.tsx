import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { mockApi, renderAt, SPACE_A } from "../test/render";
import { ErrorPage } from "./ErrorPage";

describe("fiabilidad", () => {
  it("avisa cuando no hay conexión y se calla al volver", async () => {
    mockApi();
    renderAt("/mas");
    await screen.findByRole("heading", { name: "Más" });
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(screen.getByText(/Sin conexión/)).toBeInTheDocument();
    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(screen.queryByText(/Sin conexión/)).not.toBeInTheDocument();
  });

  it("ofrece actualizar si el servidor cambia de versión", async () => {
    let version = "1";
    mockApi({ "/api/v1/info": () => ({ name: "Carrete", version, map_enabled: false }) });
    const { queryClient } = renderAt("/mas");
    await screen.findByText(/^Versión 1\./);
    expect(screen.queryByText(/versión nueva/)).not.toBeInTheDocument();
    version = "2";
    await act(() => queryClient.invalidateQueries({ queryKey: ["info"] }));
    expect(await screen.findByText("Hay una versión nueva de Carrete.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actualizar" })).toBeInTheDocument();
  });

  it("un fallo al pintar no deja la pantalla en blanco", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Broken = () => {
      throw new Error("roto");
    };
    const router = createMemoryRouter([{ path: "/", element: <Broken />, errorElement: <ErrorPage /> }]);
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole("heading", { name: "Esta pantalla ha fallado" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recargar" })).toBeInTheDocument();
  });

  it("«?» abre los atajos de teclado", async () => {
    mockApi();
    renderAt("/mas");
    await screen.findByRole("heading", { name: "Más" });
    fireEvent.keyDown(window, { key: "?" });
    const dialog = await screen.findByRole("dialog", { name: "Atajos de teclado" });
    expect(within(dialog).getByText("Pase de fotos")).toBeInTheDocument();
  });
});

describe("estadísticas", () => {
  const empty = {
    photos: 0,
    videos: 0,
    video_ms: 0,
    favorites: 0,
    bytes: 0,
    located: 0,
    first: null,
    last: null,
    years: [],
    people: [],
    cameras: [],
  };

  it("resume el espacio y enlaza cada año con sus fotos", async () => {
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/stats`]: {
        ...empty,
        photos: 1200,
        videos: 1,
        video_ms: 65_000,
        bytes: 3_400_000,
        first: "2019-05-01T10:00:00",
        last: "2025-08-15T10:00:00",
        years: [
          { year: 2025, photos: 1, videos: 1 },
          { year: 2019, photos: 1199, videos: 0 },
        ],
        people: [{ name: null, count: 1201, bytes: 3_400_000 }],
        cameras: [{ name: "Pixel", count: 900 }],
      },
    });
    renderAt("/estadisticas");
    expect(await screen.findByText("1:05 en total")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver las fotos de 2019" })).toHaveAttribute(
      "href",
      "/?de=2019-01-01&a=2019-12-31",
    );
    expect(screen.getByText("1 foto, 1 vídeo")).toBeInTheDocument();
    expect(screen.getByText("Cuentas borradas")).toBeInTheDocument();
    expect(screen.getByText("Pixel")).toBeInTheDocument();
  });

  it("con el espacio vacío lo dice", async () => {
    mockApi({ [`/api/v1/spaces/${SPACE_A}/stats`]: empty });
    renderAt("/estadisticas");
    expect(
      await screen.findByRole("heading", { name: "Todavía no hay nada que contar" }),
    ).toBeInTheDocument();
  });
});
