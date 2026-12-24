import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpError, makeMe, mockApi, renderAt, SPACE_A, unauthorized } from "../../test/render";
import { makeAsset } from "../photos/photos.test";

const TOKEN = "un-token";
const PUBLIC = `/api/v1/public/albums/${TOKEN}`;
const SHARES = `/api/v1/spaces/${SPACE_A}/albums/al1/shares`;

const ALBUM = {
  id: "al1",
  name: "Asturias",
  description: null,
  count: 1,
  cover_asset_id: null,
  sort_mode: "date",
  first: null,
  last: null,
  shared: false,
};

const item = (n: number, extra = {}) => ({
  id: `p${n}`,
  kind: "photo",
  day: "2025-08-12",
  width: 640,
  height: 480,
  duration_ms: null,
  thumbhash: null,
  video_ready: false,
  ...extra,
});

const publicAlbum = {
  name: "Asturias",
  description: "Verano",
  expires_at: null,
  allow_download: false,
  items: [item(1), item(2, { kind: "video", duration_ms: 65_000 })],
};

describe("compartir un álbum", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "share");
  });

  it("crea el enlace, lo comparte con el menú del móvil y lo retira", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    let list: unknown[] = [];
    const bodies: unknown[] = [];
    const created = {
      id: "s1",
      created_at: "2026-01-05T10:00:00Z",
      expires_at: null,
      last_viewed_at: null,
      has_password: true,
      allow_download: true,
      views: 0,
    };
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums/al1`]: ALBUM,
      [`/api/v1/spaces/${SPACE_A}/assets`]: { items: [makeAsset(0)], next_cursor: null },
      [SHARES]: () => list,
      [`POST ${SHARES}`]: (init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        list = [created];
        return { ...created, url: "https://fotos.example/compartido/abc" };
      },
      [`DELETE ${SHARES}/s1`]: () => {
        list = [];
      },
    });
    const user = userEvent.setup();
    renderAt("/albumes/al1");
    await user.click(await screen.findByRole("button", { name: "Compartir…" }));
    const dialog = await screen.findByRole("dialog", { name: "Compartir con un enlace" });
    await user.selectOptions(within(dialog).getByLabelText("Caduca en"), "No caduca");
    await user.type(within(dialog).getByLabelText("Contraseña (opcional)"), "secreto");
    await user.click(within(dialog).getByLabelText(/Dejar descargar los originales/));
    expect(within(dialog).getByText(/ubicación exacta/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Crear enlace" }));
    expect(await within(dialog).findByText("https://fotos.example/compartido/abc")).toBeInTheDocument();
    expect(bodies).toEqual([{ days: null, password: "secreto", allow_download: true }]);
    await user.click(within(dialog).getByRole("button", { name: "Compartir…" }));
    expect(share).toHaveBeenCalledWith({ title: "Asturias", url: "https://fotos.example/compartido/abc" });

    expect(await within(dialog).findByText(/no caduca · con contraseña · con descarga/)).toBeInTheDocument();
    expect(within(dialog).getByText("Nadie lo ha abierto")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Retirar" }));
    expect(await screen.findByText("Enlace retirado: ya no se abre")).toBeInTheDocument();
    expect(within(dialog).queryByText("https://fotos.example/compartido/abc")).not.toBeInTheDocument();
  });

  it("solo lo ofrece al propietario", async () => {
    mockApi({
      "/api/v1/me": makeMe({
        spaces: [{ id: SPACE_A, name: "Pareja", role: "collaborator", archived: false }],
      }),
      [`/api/v1/spaces/${SPACE_A}/albums/al1`]: ALBUM,
      [`/api/v1/spaces/${SPACE_A}/assets`]: { items: [makeAsset(0)], next_cursor: null },
    });
    renderAt("/albumes/al1");
    await screen.findByRole("button", { name: "Más opciones del álbum" });
    expect(screen.queryByRole("button", { name: "Compartir…" })).not.toBeInTheDocument();
  });
});

describe("abrir un enlace público", () => {
  it("sin cuenta: solo mirar, sin información ni descarga", async () => {
    const spy = mockApi({ "/api/v1/me": unauthorized, [PUBLIC]: publicAlbum });
    renderAt(`/compartido/${TOKEN}`);
    expect(await screen.findByRole("heading", { name: "Asturias" })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Foto del/ }));
    const viewer = await screen.findByRole("dialog", { name: "Visor de fotos" });
    expect(viewer.querySelector("img")).toHaveAttribute("src", `${PUBLIC}/items/p1/preview`);
    expect(within(viewer).queryByRole("link", { name: /Descargar/ })).not.toBeInTheDocument();
    expect(within(viewer).queryByRole("button", { name: /Información/ })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(viewer).getByText(/se está preparando/)).toBeInTheDocument();
    // Desde aquí no se pide nada que necesite sesión
    const paths = spy.mock.calls.map(([input]) => (typeof input === "string" ? input : ""));
    expect(paths.filter((p) => p.includes("/spaces/") || p.includes("/assets/"))).toEqual([]);
  });

  it("empieza el pase y deja descargar si se ha permitido", async () => {
    mockApi({
      "/api/v1/me": unauthorized,
      [PUBLIC]: { ...publicAlbum, allow_download: true, items: [item(1), item(2)] },
    });
    const user = userEvent.setup();
    renderAt(`/compartido/${TOKEN}`);
    await user.click(await screen.findByRole("button", { name: "Pase de fotos" }));
    const viewer = await screen.findByRole("dialog", { name: "Visor de fotos" });
    await user.click(within(viewer).getByRole("button", { name: "Parar el pase" }));
    expect(within(viewer).getByRole("link", { name: /Descargar/ })).toHaveAttribute(
      "href",
      `${PUBLIC}/original/p1`,
    );
    expect(document.title).toBe("Asturias");
  });

  it("pide la contraseña y dice si no es", async () => {
    let unlocked = false;
    mockApi({
      "/api/v1/me": unauthorized,
      [PUBLIC]: () =>
        unlocked
          ? publicAlbum
          : new HttpError(401, { detail: "Hace falta contraseña", code: "share_password_required" }),
      [`POST ${PUBLIC}/unlock`]: (init: RequestInit) => {
        if ((init.body as string).includes("buena")) unlocked = true;
        else return new HttpError(403, { detail: "Esa no es la contraseña", code: "wrong_password" });
        return undefined;
      },
    });
    const user = userEvent.setup();
    renderAt(`/compartido/${TOKEN}`);
    const field = await screen.findByLabelText("Contraseña");
    await user.type(field, "mala");
    await user.click(screen.getByRole("button", { name: "Ver el álbum" }));
    expect(await screen.findByText("Esa no es la contraseña")).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "buena");
    await user.click(screen.getByRole("button", { name: "Ver el álbum" }));
    expect(await screen.findByRole("heading", { name: "Asturias" })).toBeInTheDocument();
  });

  it("explica un enlace retirado o caducado", async () => {
    mockApi({
      "/api/v1/me": unauthorized,
      [PUBLIC]: new HttpError(404, { detail: "Este enlace ya no vale", code: "invalid_link" }),
    });
    renderAt(`/compartido/${TOKEN}`);
    expect(await screen.findByText("Este enlace ya no vale")).toBeInTheDocument();
    expect(screen.getByText(/Pídele un enlace nuevo/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reintentar" })).not.toBeInTheDocument());
  });
});
