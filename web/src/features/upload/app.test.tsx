import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyTheme } from "../../app/theme";
import { makeMe, mockApi, renderAt, SPACE_A } from "../../test/render";
import { canShareMedia, shareMedia } from "../share/shareMedia";
import { toastStore } from "../toast/toast";
import type { AppQueue, BackupState } from "./android";

const holder = window as unknown as { CarreteAndroid?: unknown };

/** Como el puente de la WebView: sus métodos fallan si se llaman sueltos. */
function fakeApp(queue: Partial<AppQueue> = {}, backup: Partial<BackupState> = {}) {
  const calls: [string, ...unknown[]][] = [];
  const state = {
    queue: { running: false, total: 0, waiting: null, failures: [], ...queue },
    backup: {
      access: "all",
      on: false,
      spaceId: null,
      folders: [
        { id: "5", name: "Camera", count: 120 },
        { id: "9", name: "WhatsApp Images", count: 40 },
      ],
      chosen: [],
      includeOld: false,
      left: 0,
      wifiOnlyBackup: true,
      wifiOnlyVideos: true,
      ...backup,
    },
  };
  const bridge: Record<string, unknown> = {};
  const method = (name: string, run: (...args: unknown[]) => unknown) => {
    bridge[name] = function (this: unknown, ...args: unknown[]) {
      if (this !== bridge) throw new Error("Java bridge method can't be invoked on a non-injected object");
      return run(...args);
    };
  };
  method("version", () => 7);
  method("pickLimit", () => 100);
  method("queue", () => JSON.stringify(state.queue));
  method("backup", () => JSON.stringify(state.backup));
  for (const name of [
    "pickPhotos",
    "pickFolder",
    "uploadNow",
    "clearFailures",
    "askGallery",
    "setBackup",
    "setWifiOnly",
    "shareLink",
    "shareMedia",
    "setDark",
    "update",
  ])
    method(name, (...args) => {
      calls.push([name, ...args]);
    });
  holder.CarreteAndroid = bridge;
  return { calls, state };
}

const appSays = () =>
  act(() => {
    window.dispatchEvent(new CustomEvent("carrete-copia"));
  });

afterEach(() => {
  delete holder.CarreteAndroid;
});

describe("cola de la app", () => {
  it("dice por qué espera, deja reintentar y enseña lo que falló", async () => {
    const { calls, state } = fakeApp({
      total: 3,
      waiting: "retry",
      failures: [{ name: "raro.xyz", error: "Tipo de fichero no admitido" }],
    });
    mockApi();
    const user = userEvent.setup();
    renderAt("/subir");
    const region = await screen.findByRole("region", { name: "Cola de la app" });
    const status = () => within(region).getAllByRole("status")[0];
    expect(status()).toHaveTextContent("3 pendientes: se volverá a intentar");
    expect(within(region).getByText("raro.xyz: Tipo de fichero no admitido")).toBeInTheDocument();
    await user.click(within(region).getByRole("button", { name: "Intentar ahora" }));
    expect(calls).toContainEqual(["uploadNow"]);

    state.queue = { ...state.queue, waiting: "wifi" };
    appSays();
    expect(status()).toHaveTextContent("3 pendientes: se subirán con wifi");
    expect(within(region).queryByRole("button", { name: "Intentar ahora" })).not.toBeInTheDocument();

    state.queue = { ...state.queue, running: true, done: 1, name: "IMG_2.jpg" };
    appSays();
    expect(status()).toHaveTextContent("Subiendo 2 de 3");
    expect(within(region).getByRole("progressbar")).toHaveAttribute("value", "1");
  });

  it("sin nada en cola solo recuerda que existe la copia automática", async () => {
    fakeApp();
    mockApi();
    renderAt("/subir");
    expect(await screen.findByRole("link", { name: "copia automática en Ajustes" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Cola de la app" })).not.toBeInTheDocument();
  });
});

describe("copia automática en Ajustes", () => {
  const settings = { "/api/v1/auth/sessions": [] };

  it("propone la cámara y manda a la app lo elegido", async () => {
    const { calls, state } = fakeApp();
    mockApi(settings);
    const user = userEvent.setup();
    renderAt("/ajustes");
    expect(await screen.findByRole("checkbox", { name: /Cámara/ })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: /WhatsApp Images/ }));
    await user.click(screen.getByRole("button", { name: "Activar" }));
    expect(calls).toContainEqual([
      "setBackup",
      JSON.stringify({ spaceId: SPACE_A, folders: ["5", "9"], includeOld: false }),
    ]);

    // La app ha preguntado y la persona ha dicho que sí.
    state.backup = { ...state.backup, on: true, spaceId: SPACE_A, chosen: ["5", "9"], left: 4 };
    appSays();
    expect(screen.getByText(/Faltan 4 por subir/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar los cambios" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Desactivar" }));
    expect(calls).toContainEqual(["setBackup", ""]);
  });

  it("si falta el permiso, avisa de que está parada y lo pide", async () => {
    const { calls } = fakeApp({}, { access: "some", on: true, spaceId: SPACE_A, folders: [] });
    mockApi(settings);
    const user = userEvent.setup();
    renderAt("/ajustes");
    expect(await screen.findByText(/Está parada/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dar permiso a la galería" }));
    expect(calls).toContainEqual(["askGallery"]);
    await user.click(screen.getByRole("checkbox", { name: "Copia automática solo con wifi" }));
    expect(calls).toContainEqual(["setWifiOnly", "backup", false]);
  });

  it("solo ofrece espacios en los que se puede subir", async () => {
    fakeApp();
    mockApi({
      ...settings,
      "/api/v1/me": makeMe({ spaces: [{ id: SPACE_A, name: "Pareja", role: "viewer", archived: false }] }),
    });
    renderAt("/ajustes");
    expect(await screen.findByText(/Necesitas un espacio/)).toBeInTheDocument();
  });

  it("no aparece en el navegador ni con una app antigua", async () => {
    holder.CarreteAndroid = { pickPhotos: () => undefined, version: () => 1 };
    mockApi(settings);
    renderAt("/ajustes");
    expect(await screen.findByRole("heading", { name: "Perfil" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Copia automática" })).not.toBeInTheDocument();
  });

  it("dentro de la app, la actualización se hace desde ella", async () => {
    const { calls } = fakeApp();
    mockApi({
      ...settings,
      "/api/v1/app/android": { available: true, version_name: "1.3.0", version_code: 8, size_bytes: 6e6 },
    });
    const user = userEvent.setup();
    renderAt("/ajustes");
    await user.click(await screen.findByRole("button", { name: "Actualizar" }));
    expect(calls).toContainEqual(["update"]);
    expect(screen.queryByRole("link", { name: "Descargar la app (APK)" })).not.toBeInTheDocument();
  });
});

describe("compartir fotos con otra app", () => {
  const photo = { id: "a1", kind: "photo", rotation: 0, processing_state: "ready" } as const;
  const video = { id: "a2", kind: "video", rotation: 0, processing_state: "ready" } as const;

  it("en la app lo prepara la propia app", async () => {
    const { calls } = fakeApp();
    expect(canShareMedia()).toBe(true);
    await shareMedia([photo, video, { ...photo, id: "a3", processing_state: "pending" }]);
    expect(calls).toEqual([
      [
        "shareMedia",
        JSON.stringify([
          { id: "a1", kind: "photo" },
          { id: "a2", kind: "video" },
        ]),
      ],
    ]);
  });

  it("no se ofrece donde el navegador no comparte ficheros", () => {
    expect(canShareMedia()).toBe(false);
  });

  describe("en el navegador del móvil", () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>();
    beforeEach(() => {
      share.mockReset();
      Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
      Object.defineProperty(navigator, "share", { value: share, configurable: true });
    });
    afterEach(() => {
      Reflect.deleteProperty(navigator, "canShare");
      Reflect.deleteProperty(navigator, "share");
      vi.unstubAllGlobals();
    });

    it("si tarda en prepararse, pide otro toque en vez de fallar", async () => {
      vi.stubGlobal("fetch", () => Promise.resolve(new Response("vídeo")));
      share.mockRejectedValueOnce(new DOMException("", "NotAllowedError")).mockResolvedValueOnce();
      await shareMedia([video]);
      const toast = toastStore.get().at(-1);
      expect(toast?.message).toBe("Ya están listas");
      await toast?.action?.run();
      expect(share).toHaveBeenCalledTimes(2);
      expect(share.mock.lastCall?.[0].files?.[0]?.name).toBe("carrete-1.mp4");
    });

    it("sin conexión lo dice", async () => {
      vi.stubGlobal("fetch", () => Promise.reject(new TypeError("red")));
      await shareMedia([video]);
      expect(toastStore.get().at(-1)?.message).toMatch(/No se pudo preparar/);
      expect(share).not.toHaveBeenCalled();
    });
  });
});

it("las barras del sistema siguen al tema de la web", () => {
  const { calls } = fakeApp();
  applyTheme("dark");
  applyTheme("light");
  applyTheme("system");
  expect(calls).toEqual([
    ["setDark", true],
    ["setDark", false],
    ["setDark", false],
  ]);
});
