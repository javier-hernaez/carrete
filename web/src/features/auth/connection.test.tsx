import { act, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { HttpError, makeMe, mockApi, renderAt } from "../../test/render";

afterEach(() => {
  vi.useRealTimers();
});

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
