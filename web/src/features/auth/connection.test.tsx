import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { HttpError, makeMe, mockApi, renderAt } from "../../test/render";

afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  delete (window as unknown as { CarreteAndroid?: unknown }).CarreteAndroid;
});

const signedOut = () => new HttpError(401, { code: "unauthenticated" });

/** La sesión se cierra desde otro dispositivo con la página ya abierta. */
async function closedElsewhere() {
  let open = true;
  mockApi({
    "/api/v1/me": () => (open ? makeMe() : signedOut()),
    "/api/v1/setup": { needed: false },
    "/api/v1/info": () => (open ? { name: "Carrete", version: "1", map_enabled: false } : signedOut()),
  });
  const { queryClient } = renderAt("/mas");
  await screen.findByText(/^Versión 1\./);
  open = false;
  await act(() => queryClient.invalidateQueries({ queryKey: ["info"] }));
}

it("con el servidor caído lo explica y entra solo cuando vuelve", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let up = false;
  mockApi({ "/api/v1/me": () => (up ? makeMe() : new HttpError(502, {})) });
  renderAt("/ajustes");
  expect(await screen.findByRole("heading", { name: "No se puede abrir Carrete" })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("El servidor no responde");
  up = true;
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(await screen.findByRole("heading", { name: "Perfil" })).toBeInTheDocument();
});

it("si cierran la sesión desde otro sitio, no se queda enseñando lo que ya tenía", async () => {
  await closedElsewhere();
  expect(await screen.findByRole("button", { name: "Entrar" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Más" })).not.toBeInTheDocument();
});

it("dentro de la app no se entra por la web: se le pide a la app que vuelva a conectar", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const reconnect = vi.fn();
  (window as unknown as { CarreteAndroid: unknown }).CarreteAndroid = { version: () => 3, reconnect };
  await closedElsewhere();
  await vi.waitFor(() => expect(reconnect).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("button", { name: "Entrar" })).not.toBeInTheDocument();
  // Si la app no puede, no se queda esperando para siempre
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(await screen.findByRole("button", { name: "Entrar" })).toBeInTheDocument();
  expect(reconnect).toHaveBeenCalledTimes(1);
});

it("cerrar sesión dentro de la app avisa a la app, que tiene su propia sesión", async () => {
  const bridge = { version: () => 3, signedOut: vi.fn() };
  (window as unknown as { CarreteAndroid: unknown }).CarreteAndroid = bridge;
  mockApi({ "POST /api/v1/auth/logout": undefined });
  const user = userEvent.setup();
  renderAt("/ajustes");
  await user.click(await screen.findByRole("button", { name: "Cerrar sesión" }));
  await vi.waitFor(() => expect(bridge.signedOut).toHaveBeenCalledTimes(1));
});
