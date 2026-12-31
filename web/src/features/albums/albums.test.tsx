import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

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
