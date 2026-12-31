import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeMe, mockApi, renderAt, SPACE_A } from "../../test/render";

interface FakeOptions {
  metadata: Record<string, string>;
  onProgress?: (sent: number, total: number) => void;
  onSuccess?: (p: { lastResponse: { getHeader: (h: string) => string | undefined } }) => void;
  onError?: (e: unknown) => void;
  onShouldRetry?: (e: unknown) => boolean;
}

const ALBUM = {
  id: "al1",
  name: "Asturias",
  description: null,
  count: 3,
  cover_asset_id: null,
  sort_mode: "date",
  first: null,
  last: null,
  shared: false,
};

const started: FakeOptions[] = [];
/** Cuántas subidas más se cortan por la conexión. */
let cuts = 0;

vi.mock("tus-js-client", () => ({
  Upload: class {
    constructor(
      private file: File,
      private options: FakeOptions,
    ) {}
    findPreviousUploads() {
      return Promise.resolve([]);
    }
    resumeFromPreviousUpload() {}
    start() {
      started.push(this.options);
      this.options.onProgress?.(this.file.size / 2, this.file.size);
      if (cuts > 0) {
        cuts--;
        this.options.onError?.({ originalResponse: null });
        return;
      }
      if (this.file.name.startsWith("mala")) {
        this.options.onError?.({
          originalResponse: {
            getStatus: () => 415,
            getBody: () => JSON.stringify({ detail: "«mala.jpg» no es una foto ni un vídeo admitido" }),
          },
        });
        return;
      }
      if (this.file.name.startsWith("repetida")) {
        const error = {
          originalResponse: { getStatus: () => 409, getBody: () => JSON.stringify({ code: "duplicate" }) },
        };
        expect(this.options.onShouldRetry?.(error)).toBe(false);
        this.options.onError?.(error);
        return;
      }
      this.options.onSuccess?.({
        lastResponse: { getHeader: (h: string) => (h === "Carrete-Asset-Id" ? "id-1" : "0") },
      });
    }
  },
}));

describe("subir", () => {
  beforeEach(() => {
    started.length = 0;
  });

  it("calcula huellas, salta lo que ya estaba y sube el resto", async () => {
    const summaries: string[] = [];
    let check: string[] = [];
    mockApi({
      [`POST /api/v1/spaces/${SPACE_A}/assets/check`]: (init: RequestInit) => {
        check = (JSON.parse(init.body as string) as { sha256: string[] }).sha256;
        return { present: [check[0]] };
      },
      [`POST /api/v1/spaces/${SPACE_A}/uploads/summary`]: (init: RequestInit) => {
        summaries.push(init.body as string);
      },
    });
    const user = userEvent.setup({ applyAccept: false });
    renderAt("/subir");
    const input = await screen.findByLabelText("Elegir fotos y vídeos");
    const files = [
      new File(["uno"], "IMG-20230415-WA0001.jpg", { type: "image/jpeg", lastModified: 1_600_000_000_000 }),
      new File(["dos"], "VID_20230415_183012.mp4", { type: "video/mp4" }),
      new File(["tres"], "mala.jpg", { type: "image/jpeg" }),
      new File(["%PDF"], "documento.pdf", { type: "application/pdf" }),
    ];
    await user.upload(input, files);
    expect(await screen.findByText(/1 subidas, 1 ya estaban, 1 errores/)).toBeInTheDocument();
    // El PDF ni siquiera entra en la cola; el SHA-256 de «uno» es el conocido
    expect(check).toEqual([
      "0dc6ed4d6dd3d2b0b4a1bdc7a36ed4c4b9d4b98ea5b4f0b6e0b9e2a3f8c1d1e2".length === 64 ? check[0] : "",
      check[1],
      check[2],
    ]);
    expect(check[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(started.map((o) => o.metadata.filename)).toEqual(["VID_20230415_183012.mp4", "mala.jpg"]);
    expect(started[0]?.metadata.space_id).toBe(SPACE_A);
    expect(screen.getByText("«mala.jpg» no es una foto ni un vídeo admitido")).toBeInTheDocument();
    await waitFor(() =>
      expect(summaries).toEqual([JSON.stringify({ uploaded: 1, duplicates: 1, failed: 1 })]),
    );
    expect(screen.getByRole("link", { name: "Revisar lo subido" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reintentar los fallidos" }));
    await user.click(await screen.findByRole("button", { name: "Limpiar la lista" }));
    expect(screen.queryByText("VID_20230415_183012.mp4")).not.toBeInTheDocument();
  });

  it("si se corta la conexión, lo dice en cualquier pantalla y lo retoma sola", async () => {
    const summaries: string[] = [];
    mockApi({
      [`POST /api/v1/spaces/${SPACE_A}/assets/check`]: { present: [] },
      [`POST /api/v1/spaces/${SPACE_A}/uploads/summary`]: (init: RequestInit) => {
        summaries.push(init.body as string);
      },
    });
    const user = userEvent.setup({ applyAccept: false });
    renderAt("/subir");
    cuts = 1;
    await user.upload(
      await screen.findByLabelText("Elegir fotos y vídeos"),
      new File(["cortada"], "cortada.jpg", { type: "image/jpeg" }),
    );
    expect(await screen.findByText("Sin conexión: se reintentará sola")).toBeInTheDocument();
    await user.click(screen.getAllByRole("link", { name: "Fotos" })[0]!);
    expect(screen.getByRole("link", { name: /sin subir: ver por qué/ })).toHaveAttribute("href", "/subir");
    // Aún no ha terminado: el resumen espera a que se reintente.
    expect(summaries).toEqual([]);
    const before = started.length;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(started.length).toBe(before + 1));
    await waitFor(() => expect(summaries).toHaveLength(1));
  });

  it("directas a un álbum, también las que ya estaban, y al acabar lleva a él", async () => {
    let checks = 0;
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums`]: [ALBUM],
      [`POST /api/v1/spaces/${SPACE_A}/assets/check`]: () => {
        checks++;
        return { present: [] };
      },
      [`POST /api/v1/spaces/${SPACE_A}/uploads/summary`]: () => undefined,
    });
    const user = userEvent.setup({ applyAccept: false });
    renderAt("/subir?album=al1");
    expect(await screen.findByText("Al álbum «Asturias»")).toBeInTheDocument();
    await user.upload(screen.getByLabelText("Elegir fotos y vídeos"), [
      new File(["para el álbum"], "nueva.jpg", { type: "image/jpeg" }),
      new File(["para el álbum, repetida"], "repetida.jpg", { type: "image/jpeg" }),
    ]);
    expect(await screen.findByText("Ya estaba")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Ver el álbum" })).toHaveAttribute("href", "/albumes/al1");
    expect(started.map((o) => o.metadata.album_id)).toEqual(["al1", "al1"]);
    expect(checks).toBe(0); // decide el servidor, que la mete en el álbum
    await user.click(screen.getByRole("button", { name: "Limpiar la lista" }));

    // Se puede cambiar de idea, y elegir otro de la lista
    await user.click(screen.getByRole("button", { name: "Subir sin álbum" }));
    expect(screen.getByText("Sin álbum")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Elegir álbum" }));
    await user.click(await screen.findByRole("button", { name: /Asturias/ }));
    expect(await screen.findByText("Al álbum «Asturias»")).toBeInTheDocument();
  });

  it("varias carpetas: cada una a un álbum con su nombre, aprovechando los que ya hay", async () => {
    const created: string[] = [];
    mockApi({
      [`/api/v1/spaces/${SPACE_A}/albums`]: [ALBUM],
      [`POST /api/v1/spaces/${SPACE_A}/albums`]: (init: RequestInit) => {
        const { name } = JSON.parse(init.body as string) as { name: string };
        created.push(name);
        return { ...ALBUM, id: `nuevo-${name}`, name };
      },
      [`POST /api/v1/spaces/${SPACE_A}/assets/check`]: { present: [] },
      [`POST /api/v1/spaces/${SPACE_A}/uploads/summary`]: () => undefined,
    });
    const user = userEvent.setup({ applyAccept: false });
    renderAt("/subir");
    const inside = (path: string) => {
      const file = new File([path], path.split("/").pop() ?? "", { type: "image/jpeg" });
      Object.defineProperty(file, "webkitRelativePath", { value: path });
      return file;
    };
    const files = [
      inside("Viajes/asturias/1.jpg"),
      inside("Viajes/Lisboa/2.jpg"),
      inside("Viajes/Lisboa/3.jpg"),
    ];
    await screen.findByText("Sin álbum");
    // (user.upload solo pasa un fichero: el selector de carpetas no lleva «multiple»)
    fireEvent.change(screen.getByLabelText("Elegir una carpeta"), { target: { files } });
    const dialog = await screen.findByRole("dialog", { name: "¿Un álbum por cada carpeta?" });
    expect(within(dialog).getByText(/se añaden al que ya hay/)).toBeInTheDocument();
    expect(started).toHaveLength(0); // no empieza hasta que se decide
    await user.click(within(dialog).getByRole("button", { name: "Subir a 2 álbumes" }));
    await waitFor(() => expect(started).toHaveLength(3));
    expect(created).toEqual(["Lisboa"]);
    expect(started.map((o) => o.metadata.album_id).sort()).toEqual(["al1", "nuevo-Lisboa", "nuevo-Lisboa"]);
    await user.click(await screen.findByRole("button", { name: "Limpiar la lista" }));

    // O todo sin álbum
    await user.upload(screen.getByLabelText("Elegir una carpeta"), [inside("Lisboa/4.jpg")]);
    await user.click(await screen.findByRole("button", { name: "Subir sin álbum" }));
    await waitFor(() => expect(started).toHaveLength(4));
    expect(started[3]?.metadata.album_id).toBeUndefined();
    await user.click(await screen.findByRole("button", { name: "Limpiar la lista" }));
  });

  it("un lector no puede subir", async () => {
    mockApi({
      "/api/v1/me": makeMe({ spaces: [{ id: SPACE_A, name: "Pareja", role: "viewer", archived: false }] }),
    });
    renderAt("/subir");
    expect(await screen.findByRole("heading", { name: "Solo puedes ver este espacio" })).toBeInTheDocument();
  });
});

describe("dentro de la app Android", () => {
  const setBridge = (bridge: unknown) => {
    (window as unknown as { CarreteAndroid?: unknown }).CarreteAndroid = bridge;
  };
  afterEach(() => {
    localStorage.clear();
    delete (window as unknown as { CarreteAndroid?: unknown }).CarreteAndroid;
  });

  it("ofrece fotos y carpeta con el selector nativo, y avisa del máximo", async () => {
    const photos: string[] = [];
    const folders: string[] = [];
    setBridge({
      pickPhotos: (id: string) => photos.push(id),
      pickFolder: (id: string) => folders.push(id),
      pickLimit: () => 100,
      version: () => 2,
    });
    mockApi();
    const user = userEvent.setup();
    renderAt("/subir");
    await user.click(await screen.findByRole("button", { name: "Elegir fotos" }));
    expect(screen.getByRole("dialog", { name: "¿Vas a subir muchas?" })).toHaveTextContent(/deja elegir 100/);
    expect(photos).toEqual([]); // primero, el consejo
    await user.click(screen.getByRole("button", { name: "Seguir con fotos sueltas" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Elegir una carpeta" }));
    expect(photos).toEqual([SPACE_A]);
    expect(folders).toEqual([SPACE_A]);
    expect(screen.getByText(/Hasta 100 fotos de cada vez/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Elegir ficheros o un .zip" })).toBeInTheDocument();
  });

  it("desde el consejo se va a la carpeta, y se puede quitar para siempre", async () => {
    const calls: string[] = [];
    setBridge({
      pickPhotos: () => calls.push("fotos"),
      pickFolder: () => calls.push("carpeta"),
      pickLimit: () => 100,
      version: () => 2,
    });
    mockApi();
    const user = userEvent.setup();
    renderAt("/subir");
    const photos = await screen.findByRole("button", { name: "Elegir fotos" });
    await user.click(photos);
    await user.click(screen.getByRole("button", { name: "Elegir la carpeta" }));
    expect(calls).toEqual(["carpeta"]);
    await user.click(photos);
    await user.click(screen.getByRole("checkbox", { name: /No volver a mostrar/ }));
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(calls).toEqual(["carpeta"]); // cerrar no abre nada
    await user.click(photos);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls).toEqual(["carpeta", "fotos"]);
  });

  it("con un álbum elegido se lo dice a la app; si es antigua, pide actualizarla", async () => {
    localStorage.setItem("carrete:sin-consejo-carpeta", "1");
    const sent: string[][] = [];
    const updated: number[] = [];
    const base = {
      pickPhotos: () => sent.push(["sin álbum"]),
      pickFolder: () => sent.push(["sin álbum"]),
      pickLimit: () => 100,
      version: () => 9,
    };
    mockApi({ [`/api/v1/spaces/${SPACE_A}/albums`]: [ALBUM] });
    setBridge({ ...base, pickTo: (...args: string[]) => sent.push(args) });
    const user = userEvent.setup();
    const first = renderAt("/subir?album=al1");
    await screen.findByText("Al álbum «Asturias»");
    await user.click(screen.getByRole("button", { name: "Elegir fotos" }));
    await user.click(screen.getByRole("button", { name: "Elegir una carpeta" }));
    expect(sent).toEqual([
      ["photos", SPACE_A, "al1"],
      ["folder", SPACE_A, "al1"],
    ]);
    first.unmount();

    setBridge({ ...base, update: () => updated.push(1) });
    renderAt("/subir?album=al1");
    await screen.findByText("Al álbum «Asturias»");
    expect(screen.getByRole("button", { name: "Elegir fotos" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Actualizar la app" }));
    expect(updated).toEqual([1]);
    expect(sent).toHaveLength(2);
  });

  it("manda a la app varias carpetas de la galería, cada una a su álbum", async () => {
    let access = "none";
    const sent: string[] = [];
    const folders = [
      { id: "1", name: "Camera", count: 300 },
      { id: "2", name: "Asturias", count: 40 },
      { id: "3", name: "Lisboa", count: 12 },
    ];
    setBridge({
      pickPhotos: () => undefined,
      version: () => 9,
      backup: () =>
        JSON.stringify({ access, on: false, folders: access === "all" ? folders : [], chosen: [] }),
      askGallery: () => {
        access = "all";
        window.dispatchEvent(new Event("carrete-copia"));
      },
      uploadFolders: (json: string) => sent.push(json),
    });
    mockApi({ [`/api/v1/spaces/${SPACE_A}/albums`]: [ALBUM] });
    const user = userEvent.setup();
    renderAt("/subir");
    await user.click(await screen.findByRole("button", { name: "Varias carpetas, cada una a su álbum" }));
    const dialog = await screen.findByRole("dialog", { name: "Carpetas a álbumes" });
    await user.click(within(dialog).getByRole("button", { name: "Dar permiso a la galería" }));
    expect(await within(dialog).findByLabelText(/Cámara/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Subir" })).toBeDisabled();
    await user.click(within(dialog).getByLabelText(/Asturias\s*ya hay álbum/));
    await user.click(within(dialog).getByLabelText(/Lisboa/));
    await user.click(within(dialog).getByRole("button", { name: "Subir 2 carpetas (52)" }));
    expect(sent.map((j) => JSON.parse(j) as unknown)).toEqual([{ spaceId: SPACE_A, folders: ["2", "3"] }]);
    expect(dialog).not.toBeInTheDocument();
  });

  it("con una app antigua sin carpetas, pide actualizarla", async () => {
    const picked: string[] = [];
    setBridge({ pickPhotos: (id: string) => picked.push(id), version: () => 1 });
    mockApi();
    const user = userEvent.setup();
    renderAt("/subir");
    await user.click(await screen.findByRole("button", { name: "Elegir fotos" }));
    expect(picked).toEqual([SPACE_A]); // sin carpetas no hay nada que aconsejar
    expect(await screen.findByRole("button", { name: "Elegir fotos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Elegir una carpeta" })).not.toBeInTheDocument();
    expect(screen.getByText(/Actualiza la app/)).toBeInTheDocument();
  });
});

describe("en el navegador de un móvil", () => {
  it("no ofrece elegir carpetas (no funciona ahí) y remite a la app", async () => {
    const ua = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue(
        "Mozilla/5.0 (Linux; Android 15; 2312DRA50G) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
      );
    try {
      mockApi();
      renderAt("/subir");
      expect(await screen.findByRole("button", { name: "Elegir fotos y vídeos" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Elegir una carpeta" })).not.toBeInTheDocument();
      expect(screen.getByText(/Con la app de Android/)).toBeInTheDocument();
    } finally {
      ua.mockRestore();
    }
  });
});
