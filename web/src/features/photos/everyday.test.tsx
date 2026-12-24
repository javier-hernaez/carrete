import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeMe, mockApi, renderAt, SPACE_A, type Routes } from "../../test/render";
import { columnsFor, setGridSize } from "./gridSize";
import { cover, today, yearsAgo } from "./memories";
import { makeAsset } from "./photos.test";

const items = [makeAsset(0), makeAsset(1), makeAsset(4)];
const LIST = `/api/v1/spaces/${SPACE_A}/assets`;
const key = (value: string, target: Element | Window = window) => fireEvent.keyDown(target, { key: value });

beforeEach(() => {
  localStorage.clear();
  setGridSize("m");
});
afterEach(() => {
  vi.useRealTimers();
});

const api = (extra: Routes = {}) => mockApi({ [LIST]: { items, next_cursor: null }, ...extra });
const open = async (path = `/?ver=${items[0]!.id}`) => {
  const view = renderAt(path);
  return { ...view, viewer: await screen.findByRole("dialog", { name: "Visor de fotos" }) };
};

describe("buscador", () => {
  it("«/» lleva a él, busca al dejar de escribir y se vacía con los filtros", async () => {
    const searches: string[] = [];
    api({
      [LIST]: (_: RequestInit, url: URL) => {
        searches.push(url.searchParams.get("q") ?? "");
        return { items, next_cursor: null };
      },
    });
    const user = userEvent.setup();
    const { router } = renderAt("/");
    const box = await screen.findByRole("searchbox", { name: "Buscar fotos" });
    key("/");
    expect(box).toHaveFocus();
    await user.type(box, "playa 2019");
    await waitFor(() => expect(router.state.location.search).toBe("?q=playa+2019"));
    // Sin una petición por letra
    expect(searches.filter(Boolean).every((q) => q === "playa 2019")).toBe(true);
    await act(() => router.navigate("/"));
    expect(box).toHaveValue("");
  });
});

describe("recuerdos", () => {
  const year = new Date().getFullYear() - 2;
  const memories = { exact: true, memories: [{ year, items: [makeAsset(20), makeAsset(21)] }] };

  it("enseña los de hoy, se pasan solo los de ese año y se ocultan hasta mañana", async () => {
    api({
      [`/api/v1/spaces/${SPACE_A}/memories`]: (_: RequestInit, url: URL) => {
        expect(url.searchParams.get("day")).toBe(today());
        return memories;
      },
    });
    const user = userEvent.setup();
    renderAt("/");
    const region = await screen.findByRole("region", { name: "Tal día como hoy" });
    await user.click(within(region).getByRole("button", { name: /Hace 2 años/ }));
    const viewer = await screen.findByRole("dialog", { name: "Visor de fotos" });
    expect(within(viewer).getByText("1 de 2")).toBeInTheDocument();
    key("ArrowRight");
    expect(within(viewer).getByText("2 de 2")).toBeInTheDocument();
    key("Escape");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ocultar por hoy" }));
    expect(screen.queryByRole("region", { name: "Tal día como hoy" })).not.toBeInTheDocument();
    expect(localStorage.getItem("carrete:recuerdos-ocultos")).toBe(today());
  });

  it("elige portada y cuenta los años", () => {
    const video = makeAsset(1, { kind: "video" });
    const photo = makeAsset(2);
    const favorite = makeAsset(3, { is_favorite: true });
    expect(cover([video, photo, favorite])).toBe(favorite);
    expect(cover([video, photo])).toBe(photo);
    expect(cover([video])).toBe(video);
    const now = new Date(2026, 0, 5);
    expect(today(now)).toBe("2026-01-05");
    expect(yearsAgo(2025, now)).toBe("Hace 1 año");
  });
});

describe("tamaño de las miniaturas", () => {
  it("se cambia y se recuerda en el dispositivo", async () => {
    api();
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Vista y fechas" }));
    const sizes = screen.getByRole("group", { name: "Tamaño de las miniaturas" });
    await user.click(within(sizes).getByRole("button", { name: "Grandes" }));
    expect(localStorage.getItem("carrete:miniaturas")).toBe("l");
    expect(within(sizes).getByRole("button", { name: "Grandes" })).toHaveAttribute("aria-pressed", "true");
    expect(columnsFor(390, "s")).toBeGreaterThan(columnsFor(390, "m"));
    expect(columnsFor(390, "l")).toBe(2);
    expect(columnsFor(1400, "l")).toBeLessThan(columnsFor(1400, "m"));
  });

  it("también se cambia pellizcando la cuadrícula", async () => {
    api();
    renderAt("/");
    const thumb = (await screen.findAllByRole("button", { name: /^Foto del/ }))[0]!;
    const fingers = (gap: number) => ({
      touches: [
        { clientX: 100, clientY: 100 },
        { clientX: 100 + gap, clientY: 100 },
      ],
    });
    fireEvent.touchStart(thumb, fingers(100));
    fireEvent.touchMove(thumb, fingers(110));
    expect(localStorage.getItem("carrete:miniaturas")).not.toBe("l");
    fireEvent.touchMove(thumb, fingers(140));
    expect(localStorage.getItem("carrete:miniaturas")).toBe("l");
    fireEvent.touchMove(thumb, fingers(60));
    expect(localStorage.getItem("carrete:miniaturas")).toBe("m");
  });
});

describe("visor en el móvil", () => {
  it("«atrás» cierra lo último que se ha abierto, y las barras del sistema acompañan al visor", async () => {
    const setDark = vi.fn();
    (window as unknown as { CarreteAndroid: unknown }).CarreteAndroid = { version: () => 3, setDark };
    // Como la app: si la web lo atiende, no se cambia de página
    const back = () => {
      let handled = false;
      act(() => {
        handled = !window.dispatchEvent(new Event("carrete-atras", { cancelable: true }));
      });
      return handled;
    };
    try {
      api();
      const { viewer, unmount } = await open();
      expect(setDark).toHaveBeenLastCalledWith(true);
      const user = userEvent.setup();
      await user.click(within(viewer).getByRole("button", { name: "Más" }));
      expect(screen.getByRole("dialog", { name: "Más acciones" })).toBeInTheDocument();
      expect(back()).toBe(true);
      expect(screen.queryByRole("dialog", { name: "Más acciones" })).not.toBeInTheDocument();
      expect(viewer).toBeInTheDocument();
      expect(back()).toBe(false);
      key("Escape");
      await waitFor(() => expect(viewer).not.toBeInTheDocument());
      expect(setDark).toHaveBeenLastCalledWith(false);
      await user.click((await screen.findAllByRole("button", { name: /^Seleccionar: / }))[0]!);
      expect(back()).toBe(true);
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
      unmount();
    } finally {
      delete (window as unknown as { CarreteAndroid?: unknown }).CarreteAndroid;
    }
  });

  it("un toque deja solo la foto y otro devuelve los botones", async () => {
    api();
    const { viewer } = await open();
    const stage = viewer.querySelector("img")!.parentElement!;
    const tap = () => {
      fireEvent.pointerDown(stage, { pointerId: 1, pointerType: "touch", clientX: 200, clientY: 300 });
      fireEvent.pointerUp(stage, { pointerId: 1, pointerType: "touch", clientX: 200, clientY: 300 });
      act(() => void vi.advanceTimersByTime(400));
    };
    vi.useFakeTimers();
    tap();
    expect(viewer).toHaveAttribute("data-bare");
    tap();
    expect(viewer).not.toHaveAttribute("data-bare");
  });
});

describe("pase de fotos", () => {
  it("avanza solo, para al final y Escape lo para sin cerrar la foto", async () => {
    api();
    const { viewer } = await open();
    await within(viewer).findByText("1 de 3");
    vi.useFakeTimers();
    // Nada más abrir, el foco está en «Cerrar»: Espacio empieza el pase, no cierra
    key(" ", within(viewer).getByRole("button", { name: "Cerrar (Esc)" }));
    expect(within(viewer).getByRole("button", { name: "Parar el pase" })).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(5000));
    expect(within(viewer).getByText("2 de 3")).toBeInTheDocument();
    key("Escape");
    expect(within(viewer).queryByRole("button", { name: "Parar el pase" })).not.toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(20_000));
    expect(within(viewer).getByText("2 de 3")).toBeInTheDocument();
    key(" ");
    act(() => void vi.advanceTimersByTime(5000));
    expect(within(viewer).getByText("3 de 3")).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(5000));
    expect(within(viewer).queryByRole("button", { name: "Parar el pase" })).not.toBeInTheDocument();
  });

  it("Espacio sobre otro botón es de ese botón", async () => {
    api();
    const { viewer } = await open();
    key(" ", within(viewer).getByRole("button", { name: /Favorita/ }));
    expect(within(viewer).queryByRole("button", { name: "Parar el pase" })).not.toBeInTheDocument();
  });
});

describe("teclas del visor", () => {
  it("favorita, vale y etiquetas; con un diálogo encima no hacen nada", async () => {
    const batches: unknown[] = [];
    api({
      [`POST /api/v1/spaces/${SPACE_A}/assets/batch`]: (init: RequestInit) => {
        batches.push(JSON.parse(init.body as string));
        return { count: 1, undo: null };
      },
    });
    await open();
    key("f");
    await waitFor(() => expect(batches).toHaveLength(1));
    key("v");
    await waitFor(() => expect(batches).toHaveLength(2));
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    key("e");
    const dialog = await screen.findByRole("dialog", { name: "Etiquetas" });
    key("x", within(dialog).getAllByRole("button")[0]);
    expect(batches).toHaveLength(2);
  });
});

describe("información", () => {
  const detail = {
    ...items[0]!,
    description: "La playa",
    trashed_at: null,
    uploaded_by: "Javier",
    contributors: ["Javier"],
    tags: [],
    albums: [{ id: "al1", name: "Asturias" }],
    original_filename: "a.jpg",
    size_bytes: 1000,
    camera: null,
    lat: null,
    lon: null,
    processing_state: "failed",
  };
  const id = items[0]!.id;
  const comment = (n: string, mine: boolean) => ({
    id: n,
    body: `Comentario ${n}`,
    author: mine ? "Javier" : null,
    created_at: "2026-01-05T10:00:00Z",
    mine,
  });

  it("guarda la descripción, reintenta el procesado y comenta", async () => {
    let list = [comment("c1", false)];
    const sent: string[] = [];
    api({
      [`/api/v1/assets/${id}`]: detail,
      [`PATCH /api/v1/assets/${id}`]: (init: RequestInit) => {
        sent.push(init.body as string);
        return detail;
      },
      [`POST /api/v1/assets/${id}/reprocess`]: () => {
        sent.push("reprocess");
      },
      [`/api/v1/assets/${id}/comments`]: () => list,
      [`POST /api/v1/assets/${id}/comments`]: (init: RequestInit) => {
        sent.push(init.body as string);
        list = [...list, comment("c2", true)];
        return list[1];
      },
      [`DELETE /api/v1/assets/${id}/comments/c2`]: () => {
        list = list.slice(0, 1);
      },
    });
    const user = userEvent.setup();
    await open();
    key("i");
    const panel = await screen.findByRole("complementary", { name: "Información" });
    expect(await within(panel).findByRole("link", { name: "Asturias" })).toHaveAttribute(
      "href",
      "/albumes/al1",
    );
    expect(await within(panel).findByText("Alguien que ya no está")).toBeInTheDocument();

    const description = within(panel).getByLabelText("Descripción");
    expect(description).toHaveValue("La playa");
    expect(within(panel).queryByRole("button", { name: "Guardar" })).not.toBeInTheDocument();
    // Escribir «f», «x» o un espacio aquí no toca la foto
    await user.type(description, " fx");
    await user.click(within(panel).getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("Descripción guardada")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Volver a intentarlo" }));
    expect(await screen.findByText(/Se vuelve a intentar/)).toBeInTheDocument();

    await user.type(within(panel).getByLabelText("Escribe un comentario"), "Qué día");
    await user.click(within(panel).getByRole("button", { name: "Comentar" }));
    expect(await within(panel).findByText("Comentario c2")).toBeInTheDocument();
    expect(sent).toEqual([
      JSON.stringify({ description: "La playa fx" }),
      "reprocess",
      JSON.stringify({ body: "Qué día" }),
    ]);
    await user.click(within(panel).getByRole("button", { name: "Borrar el comentario de Javier" }));
    await waitFor(() => expect(within(panel).queryByText("Comentario c2")).not.toBeInTheDocument());
  });

  it("no borra lo que se escribe mientras se envía el comentario anterior", async () => {
    let finish: (value: Response) => void = () => undefined;
    const spy = api({
      [`/api/v1/assets/${id}`]: detail,
    });
    const answer = spy.getMockImplementation()!;
    spy.mockImplementation((input, init) =>
      init?.method === "POST" ? new Promise((resolve) => (finish = resolve)) : answer(input, init),
    );
    const user = userEvent.setup();
    await open();
    key("i");
    const field = await screen.findByLabelText("Escribe un comentario");
    await user.type(field, "Uno");
    await user.click(screen.getByRole("button", { name: "Comentar" }));
    await user.clear(field);
    await user.type(field, "Dos");
    await act(async () => {
      finish(new Response(JSON.stringify(comment("c1", true)), { status: 201 }));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Comentar" })).toBeEnabled());
    expect(field).toHaveValue("Dos");
  });

  it("quien solo mira comenta, pero no edita ni borra lo de otros", async () => {
    api({
      "/api/v1/me": makeMe({ spaces: [{ id: SPACE_A, name: "Pareja", role: "viewer", archived: false }] }),
      [`/api/v1/assets/${id}`]: detail,
      [`/api/v1/assets/${id}/comments`]: [comment("c1", false)],
    });
    await open();
    key("i");
    const panel = await screen.findByRole("complementary", { name: "Información" });
    expect(await within(panel).findByText("Comentario c1")).toBeInTheDocument();
    expect(within(panel).getByText("La playa")).toBeInTheDocument();
    expect(within(panel).queryByLabelText("Descripción")).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: /Borrar/ })).not.toBeInTheDocument();
    expect(within(panel).getByLabelText("Escribe un comentario")).toBeInTheDocument();
  });
});
