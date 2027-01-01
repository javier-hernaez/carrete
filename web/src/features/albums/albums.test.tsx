import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { mockApi, renderAt, SPACE_A } from "../../test/render";
import { makeAsset } from "../photos/photos.test";
import { chaptersOf } from "./chapters";
import { albumRange } from "./range";

const ALBUM = {
  id: "al1",
  name: "Asturias",
  description: "Verano",
  count: 2,
  cover_asset_id: makeAsset(0).id,
  sort_mode: "date",
  first: "2025-08-12T10:00:00",
  last: "2025-08-15T20:00:00",
  notes: null as string | null,
  pinned: false,
  shared: false,
  videos: 0,
  uploader_ids: [] as string[],
  tag_ids: [] as string[],
};

describe("álbumes", () => {
  it("lista, crea y abre", async () => {
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums`]: [ALBUM],
      [`POST /api/v1/spaces/${SPACE_A}/albums`]: { ...ALBUM, id: "al2", name: "Boda", count: 0 },
      [`/api/v1/spaces/${SPACE_A}/albums/al2`]: { ...ALBUM, id: "al2", name: "Boda", count: 0 },
    });
    const user = userEvent.setup();
    renderAt("/albumes");
    expect(
      await screen.findByRole("link", {
        name: /Asturias\s*12 – 15 de agosto de 2025 · 2 elementos/,
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Nuevo" }));
    await user.type(await screen.findByLabelText("Nombre"), "Boda");
    await user.click(screen.getByRole("button", { name: "Crear" }));
    expect(await screen.findByRole("heading", { name: "Este álbum está vacío" })).toBeInTheDocument();
  });

  it("los ordena por la línea temporal, con el año delante, y enseña sus notas", async () => {
    const on = (id: string, name: string, last: string | null, notes: string | null = null) => ({
      ...ALBUM,
      id,
      name,
      notes,
      first: last,
      last,
    });
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums`]: [
        on("a", "Lisboa", "2024-03-02T10:00:00"),
        on("b", "Asturias", "2025-08-15T20:00:00", "Volver en otoño"),
        on("c", "Navidad", "2025-12-25T20:00:00"),
        on("d", "Por llenar", null),
      ],
    });
    renderAt("/albumes");
    const main = await screen.findByRole("main");
    await within(main).findByRole("heading", { name: "2025" });
    expect(
      within(main)
        .getAllByRole("heading", { level: 2 })
        .map((h) => h.textContent),
    ).toEqual(["Sin fotos aún", "2025", "2024"]);
    expect(
      within(main)
        .getAllByRole("link")
        .map((l) => l.getAttribute("href")),
    ).toEqual(["/albumes/d", "/albumes/c", "/albumes/b", "/albumes/a"]);
    expect(within(main).getByRole("link", { name: /Volver en otoño/ })).toBeInTheDocument();
  });

  it("con muchos, sale el asa al deslizar y dice por qué mes se va", async () => {
    let resized: (height: number) => void = () => undefined;
    class Observer {
      constructor(notify: (entries: unknown[]) => void) {
        resized = (height) => notify([{ contentRect: { height, width: 390 }, target: document.body }]);
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", Observer);
    vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    let frame: FrameRequestCallback = () => undefined;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((fn) => ((frame = fn), 1));
    const scroll = () => {
      fireEvent.scroll(window);
      act(() => frame(0));
    };
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums`]: [
        ALBUM,
        { ...ALBUM, id: "viejo", name: "Lisboa", first: "2024-03-01T10:00:00", last: "2024-03-02T10:00:00" },
      ],
    });
    renderAt("/albumes");
    const main = await screen.findByRole("main");
    const old = (await within(main).findByRole("link", { name: /Lisboa/ })).closest("li") as HTMLElement;
    const handle = () => document.querySelector<HTMLElement>("[aria-hidden] > [class*=scrubberHandle]");
    act(() => resized(600));
    expect(handle()).toBeNull(); // caben casi todos: no hace falta

    act(() => resized(5000));
    vi.spyOn(old, "getBoundingClientRect").mockReturnValue({ top: -100 } as DOMRect);
    window.scrollY = 1200;
    scroll();
    expect(handle()?.parentElement).toHaveAttribute("data-visible");
    fireEvent.pointerDown(handle() as HTMLElement, { pointerId: 1, clientY: 10 });
    scroll();
    expect(screen.getByText("marzo 2024")).toBeInTheDocument();
    fireEvent.pointerUp(handle() as HTMLElement, { pointerId: 1 });
    window.scrollY = 0;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("busca y filtra la lista, y los filtros se combinan", async () => {
    const [me, lucia] = ["00000000-0000-7000-8000-000000000001", "u2"];
    const albums = [
      { ...ALBUM, id: "a", name: "Nochevieja", first: "2024-12-31T20:00:00", last: "2025-01-01T03:00:00" },
      { ...ALBUM, id: "b", name: "Cádiz", videos: 3, tag_ids: ["t1"], uploader_ids: [me, lucia] },
      { ...ALBUM, id: "c", name: "Lisboa", last: "2023-05-02T10:00:00", first: "2023-05-01T10:00:00" },
      { ...ALBUM, id: "d", name: "Boda", notes: "En la playa", tag_ids: ["t1"], uploader_ids: [me] },
    ];
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums`]: albums,
      [`/api/v1/spaces/${SPACE_A}/tags`]: [
        { id: "t2", name: "Humor", count: 4 },
        { id: "t1", name: "Personas", count: 7 },
      ],
      [`/api/v1/spaces/${SPACE_A}/members`]: [
        { user_id: me, display_name: "Javier", role: "owner" },
        { user_id: lucia, display_name: "Lucía", role: "owner" },
      ],
    });
    const user = userEvent.setup();
    renderAt("/albumes");
    const main = await screen.findByRole("main");
    const shown = () =>
      within(main)
        .queryAllByRole("link")
        .map((l) => l.getAttribute("href")?.split("/").pop());
    const group = await within(main).findByRole("group", { name: "Filtrar álbumes" });
    const people = await within(group).findByRole("button", { name: /Personas/ });
    expect(people).toHaveTextContent("Personas2");
    expect(within(group).queryByRole("button", { name: /Humor/ })).not.toBeInTheDocument(); // en ninguno
    expect(within(group).queryByRole("button", { name: /enlace/ })).not.toBeInTheDocument();

    await user.click(people);
    expect(shown()).toEqual(["b", "d"]);
    expect(within(main).getByText("2 de 4")).toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: /Con vídeos/ }));
    expect(shown()).toEqual(["b"]);
    await user.click(within(group).getByRole("button", { name: /Con notas/ }));
    await user.click(await within(main).findByRole("button", { name: "Ver todos los álbumes" }));
    expect(shown()).toHaveLength(4);

    await user.selectOptions(within(group).getByLabelText("Año"), "2024");
    expect(shown()).toEqual(["a"]); // empezó en 2024, aunque acabe en 2025
    await user.click(within(group).getByRole("button", { name: "Todos" }));
    await user.selectOptions(await within(group).findByLabelText("Con fotos de"), "Lucía");
    expect(shown()).toEqual(["b"]);
    await user.click(within(group).getByRole("button", { name: "Todos" }));

    const box = within(main).getByRole("searchbox", { name: "Buscar álbumes" });
    await user.type(box, "cadiz agosto");
    await waitFor(() => expect(shown()).toEqual(["b"]));
    await user.clear(box);
    await user.type(box, "PLAYA");
    await waitFor(() => expect(shown()).toEqual(["d"]));
  });

  it("si la portada aún se está procesando deja el hueco y vuelve a probar", async () => {
    mockApi({ [`/api/v1/spaces/${SPACE_A}/albums`]: [ALBUM] });
    renderAt("/albumes");
    const main = await screen.findByRole("main");
    await within(main).findByRole("link", { name: /Asturias/ });
    const cover = () => main.querySelector("li img");
    vi.useFakeTimers();
    try {
      fireEvent.error(cover() as Element);
      expect(cover()).toBeNull(); // nada de imagen rota
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(cover()).toHaveAttribute("src", expect.stringMatching(/preview\?intento=1$/));
    } finally {
      vi.useRealTimers();
    }
  });

  it("los fijados van arriba, sin repetirse en su año", async () => {
    let pinned = false;
    const lisbon = { ...ALBUM, id: "viejo", name: "Lisboa", last: "2024-03-02T10:00:00" };
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums`]: () => [ALBUM, { ...lisbon, pinned }],
      [`/api/v1/spaces/${SPACE_A}/albums/viejo`]: () => ({ ...lisbon, pinned }),
      [`PATCH /api/v1/spaces/${SPACE_A}/albums/viejo`]: (init: RequestInit) => {
        pinned = (JSON.parse(init.body as string) as { pinned: boolean }).pinned;
        return { ...lisbon, pinned };
      },
      [`/api/v1/spaces/${SPACE_A}/assets`]: { items: [makeAsset(0), makeAsset(1)], next_cursor: null },
    });
    const user = userEvent.setup();
    renderAt("/albumes/viejo");
    await user.click(await screen.findByRole("button", { name: "Más opciones del álbum" }));
    await user.click(screen.getByRole("button", { name: "Fijar arriba" }));
    expect(await screen.findByText("Fijado arriba, en Álbumes")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Más opciones del álbum" }));
    expect(await screen.findByRole("button", { name: "Dejar de fijar" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getAllByRole("link", { name: "Álbumes" })[0]!);
    const top = await screen.findByRole("region", { name: "Fijados" });
    expect(within(top).getByRole("link", { name: /Lisboa/ })).toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(within(main).getAllByRole("link", { name: /Lisboa/ })).toHaveLength(1);
    expect(
      within(main)
        .getAllByRole("heading", { level: 2 })
        .map((h) => h.textContent),
    ).toEqual(["Fijados", "2025"]);
  });

  it("une otros álbumes a este y avisa de los enlaces públicos", async () => {
    const sent: unknown[] = [];
    let merged = false;
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums`]: () =>
        merged
          ? [{ ...ALBUM, count: 9 }]
          : [
              ALBUM,
              { ...ALBUM, id: "b", name: "Móvil", shared: true },
              { ...ALBUM, id: "c", name: "Cámara" },
            ],
      [`/api/v1/spaces/${SPACE_A}/albums/al1`]: () => ({ ...ALBUM, count: merged ? 9 : 2 }),
      [`POST /api/v1/spaces/${SPACE_A}/albums/al1/merge`]: (init: RequestInit) => {
        sent.push(JSON.parse(init.body as string));
        merged = true;
        return { ...ALBUM, count: 9 };
      },
      [`/api/v1/spaces/${SPACE_A}/assets`]: { items: [makeAsset(0), makeAsset(1)], next_cursor: null },
    });
    const user = userEvent.setup();
    renderAt("/albumes/al1");
    await user.click(await screen.findByRole("button", { name: "Más opciones del álbum" }));
    await user.click(screen.getByRole("button", { name: "Unir con otros álbumes…" }));
    const dialog = await screen.findByRole("dialog", { name: "Unir a «Asturias»" });
    expect(within(dialog).getByText(/No se borra ninguna foto/)).toBeInTheDocument();
    const boxes = await within(dialog).findAllByRole("checkbox");
    expect(boxes).toHaveLength(2); // él mismo no sale
    expect(within(dialog).getByRole("button", { name: "Unir" })).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: /Cámara/ }));
    expect(within(dialog).queryByText(/dejará de funcionar/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: /Móvil/ }));
    expect(within(dialog).getByText(/enlace público de «Móvil» dejará/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Unir 2 álbumes" }));
    expect(await screen.findByText("2 álbumes unidos a «Asturias»")).toBeInTheDocument();
    expect(sent).toEqual([{ album_ids: ["b", "c"] }]);
    expect(await screen.findByText("9 elementos")).toBeInTheDocument();
  });

  it("guarda notas y las enseña en el álbum", async () => {
    let notes: string | null = null;
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums/al1`]: () => ({ ...ALBUM, notes }),
      [`PATCH /api/v1/spaces/${SPACE_A}/albums/al1`]: (init: RequestInit) => {
        notes = (JSON.parse(init.body as string) as { notes: string }).notes || null;
        return { ...ALBUM, notes };
      },
      [`/api/v1/spaces/${SPACE_A}/assets`]: { items: [makeAsset(0), makeAsset(1)], next_cursor: null },
    });
    const user = userEvent.setup();
    renderAt("/albumes/al1");
    await user.click(await screen.findByRole("button", { name: "Añadir notas" }));
    const dialog = await screen.findByRole("dialog", { name: "Notas del álbum" });
    expect(within(dialog).getByText(/No salen en el enlace público/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Notas"), "Hotel junto al río");
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("Hotel junto al río")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Añadir notas" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Editar las notas" }));
    await user.clear(await screen.findByLabelText("Notas", { selector: "textarea" }));
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByRole("button", { name: "Añadir notas" })).toBeInTheDocument();
  });

  it("edita, cambia el orden, quita fotos y se elimina sin borrar fotos", async () => {
    const patches: string[] = [];
    const batches: Record<string, unknown>[] = [];
    let deleted = false;
    let mode = "date";
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums/al1`]: () => ({ ...ALBUM, sort_mode: mode }),
      [`PATCH /api/v1/spaces/${SPACE_A}/albums/al1`]: (init: RequestInit) => {
        patches.push(init.body as string);
        const body = JSON.parse(init.body as string) as { sort_mode?: string };
        if (body.sort_mode) mode = body.sort_mode;
        return { ...ALBUM, sort_mode: mode };
      },
      [`DELETE /api/v1/spaces/${SPACE_A}/albums/al1`]: () => {
        deleted = true;
      },
      [`/api/v1/spaces/${SPACE_A}/assets`]: (_: RequestInit, url: URL) => {
        expect(url.searchParams.get("album_id")).toBe("al1");
        return { items: [makeAsset(0), makeAsset(1)], next_cursor: null };
      },
      [`POST /api/v1/spaces/${SPACE_A}/assets/batch`]: (init: RequestInit) => {
        batches.push(JSON.parse(init.body as string) as Record<string, unknown>);
        return { count: 1, undo: null };
      },
    });
    const user = userEvent.setup();
    renderAt("/albumes/al1");
    const more = await screen.findByRole("button", { name: "Más opciones del álbum" });
    // Editar y eliminar quedan apartados en «Más opciones»
    expect(screen.queryByRole("button", { name: /Eliminar/ })).not.toBeInTheDocument();
    await user.click(more);
    await user.click(screen.getByRole("button", { name: "Cambiar el nombre o la descripción" }));
    const name = await screen.findByLabelText("Nombre del álbum");
    await user.clear(name);
    await user.type(name, "Asturias 2025");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(JSON.parse(patches[0] ?? "{}")).toMatchObject({ name: "Asturias 2025" }));

    await user.click((await screen.findAllByRole("button", { name: /^Seleccionar: / }))[0]!);
    await user.click(screen.getByRole("button", { name: "Más" }));
    await user.click(screen.getByRole("button", { name: "Quitar del álbum" }));
    await waitFor(() => expect(batches[0]).toMatchObject({ action: "remove_album", album_id: "al1" }));

    await user.click(more);
    await user.click(screen.getByLabelText("A mano"));
    await waitFor(() => expect(patches).toContain(JSON.stringify({ sort_mode: "manual" })));
    expect(await screen.findByRole("list", { name: "Fotos del álbum en orden manual" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Eliminar el álbum…" }));
    const dialog = await screen.findByRole("dialog", { name: "Eliminar el álbum" });
    expect(within(dialog).getByText(/Sus fotos no se borran/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Eliminar álbum" }));
    await waitFor(() => expect(deleted).toBe(true));
  });

  it("filtra dentro del álbum por sus etiquetas", async () => {
    const calls: URL[] = [];
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums/al1`]: ALBUM,
      [`/api/v1/spaces/${SPACE_A}/tags`]: (_: RequestInit, url: URL) => {
        const inside = url.searchParams.get("album_id") === "al1";
        return [{ id: "t1", name: "Personas", count: inside ? 1 : 7 }];
      },
      [`/api/v1/spaces/${SPACE_A}/assets`]: (_: RequestInit, url: URL) => {
        calls.push(url);
        return { items: [makeAsset(0)], next_cursor: null };
      },
    });
    const user = userEvent.setup();
    renderAt("/albumes/al1");
    const group = await screen.findByRole("group", { name: "Filtrar el álbum por etiqueta" });
    await user.click(await within(group).findByRole("button", { name: /Personas/ }));
    await waitFor(() =>
      expect(
        calls.some((u) => u.searchParams.get("album_id") === "al1" && u.searchParams.get("tag_id") === "t1"),
      ).toBe(true),
    );
  });

  it("«Personas» está siempre, y si no hay ninguna explica cómo marcarlas", async () => {
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums/al1`]: ALBUM,
      [`/api/v1/spaces/${SPACE_A}/tags`]: (_: RequestInit, url: URL) =>
        url.searchParams.get("album_id")
          ? [{ id: "t2", name: "Humor", count: 1 }]
          : [
              { id: "t2", name: "Humor", count: 4 },
              { id: "t1", name: "Personas", count: 7 },
              { id: "t3", name: "Paisajes", count: 2 },
            ],
      [`/api/v1/spaces/${SPACE_A}/assets`]: (_: RequestInit, url: URL) => ({
        items: url.searchParams.get("tag_id") ? [] : [makeAsset(0)],
        next_cursor: null,
      }),
    });
    const user = userEvent.setup();
    renderAt("/albumes/al1");
    const group = await screen.findByRole("group", { name: "Filtrar el álbum por etiqueta" });
    const people = await within(group).findByRole("button", { name: /Personas/ });
    expect(within(group).getAllByRole("button")[0]).toBe(people);
    expect(people).toHaveTextContent("Personas0");
    expect(within(group).queryByRole("button", { name: /Paisajes/ })).not.toBeInTheDocument();
    await user.click(people);
    expect(await screen.findByRole("heading", { name: "Aún no hay fotos con «Personas»" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ver todo el álbum" }));
    expect(await screen.findByRole("button", { name: /^Foto del/ })).toBeInTheDocument();
  });

  it("junta en un tramo los días con pocas fotos y respeta los grandes", () => {
    const on = (day: string, count: number) =>
      Array.from({ length: count }, () => ({ ...makeAsset(0), taken_at: `${day}T10:00:00` }));
    const items = [
      ...on("2025-08-15", 8),
      ...on("2025-08-14", 2),
      ...on("2025-08-12", 5),
      ...on("2025-07-30", 1),
    ];
    expect(chaptersOf(items, false)).toEqual([
      { day: "2025-08-15", count: 8 },
      { day: "2025-08-14", count: 7, label: "12 – 14 de agosto de 2025" },
      { day: "2025-07-30", count: 1 },
    ]);
    expect(chaptersOf(items, true)).toEqual([{ day: "2025-08-15", count: 16, label: null }]);
    expect(chaptersOf([], false)).toEqual([]);
  });

  it("formatea el rango de fechas", () => {
    expect(albumRange("2025-08-12T10:00:00", "2025-08-12T23:00:00")).toBe("12 de agosto de 2025");
    expect(albumRange("2025-08-12T10:00:00", "2025-09-03T23:00:00")).toBe(
      "12 de agosto – 3 de septiembre de 2025",
    );
    expect(albumRange("2024-12-30T10:00:00", "2025-01-02T23:00:00")).toBe(
      "30 de diciembre de 2024 – 2 de enero de 2025",
    );
    expect(albumRange(null, null)).toBe("");
  });
});
