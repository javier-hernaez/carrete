import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { makeMe, mockApi, renderAt, SPACE_A, SPACE_B } from "../test/render";

describe("armazón de la aplicación", () => {
  it("abre en la línea temporal del último espacio", async () => {
    mockApi();
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "Todavía no hay fotos" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Secciones" });
    expect(within(nav).getByRole("link", { name: "Fotos" })).toHaveAttribute("aria-current", "page");
    // En la cabecera (escritorio) y como título de Fotos (móvil)
    for (const picker of screen.getAllByLabelText("Espacio"))
      expect(picker).toHaveValue(makeMe().current_space_id);
  });

  it("oculta el mapa si el servidor no tiene proveedor de teselas", async () => {
    mockApi();
    renderAt("/");
    const nav = await screen.findByRole("navigation", { name: "Secciones" });
    expect(within(nav).queryByRole("link", { name: "Mapa" })).not.toBeInTheDocument();
  });

  it("muestra el mapa si está configurado", async () => {
    mockApi({ "/api/v1/info": { name: "Carrete", version: "1", map_enabled: true } });
    renderAt("/");
    const nav = await screen.findByRole("navigation", { name: "Secciones" });
    expect(await within(nav).findByRole("link", { name: "Mapa" })).toBeInTheDocument();
  });

  it("navega entre secciones", async () => {
    mockApi({
      "/api/v1/info": {
        name: "Carrete",
        version: "1",
        map_enabled: true,
        map_style_url: "https://teselas.example/style.json",
      },
      [`/api/v1/spaces/${SPACE_A}/map`]: [],
    });
    const user = userEvent.setup();
    renderAt("/");
    const nav = await screen.findByRole("navigation", { name: "Secciones" });
    await user.click(within(nav).getByRole("link", { name: "Revisar" }));
    expect(screen.getByRole("heading", { name: "Nada que revisar" })).toBeInTheDocument();
    await user.click(within(nav).getByRole("link", { name: "Álbumes" }));
    expect(screen.getByRole("heading", { name: "Aún no hay álbumes" })).toBeInTheDocument();
    await user.click(await within(nav).findByRole("link", { name: "Mapa" }));
    expect(screen.getByRole("heading", { name: "Mapa" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Mapa de las fotos" })).toBeInTheDocument();
    await user.click(screen.getAllByRole("link", { name: "Subir" })[0]!);
    expect(screen.getByRole("heading", { name: "Subir a «Pareja»" })).toBeInTheDocument();
  });

  it("muestra el resto de secciones y la versión en «Más»", async () => {
    mockApi({ "/api/v1/info": { name: "Carrete", version: "abc1234", map_enabled: false } });
    renderAt("/mas");
    expect(await screen.findByRole("heading", { name: "Más" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/admin");
    expect(screen.getByRole("link", { name: "Ajustes" })).toHaveAttribute("href", "/ajustes");
    expect(await screen.findByText(/^Versión abc1234\./)).toBeInTheDocument();
  });

  it("no enseña Administración a quien no es administrador", async () => {
    mockApi({ "/api/v1/me": makeMe({ is_admin: false }) });
    renderAt("/mas");
    await screen.findByRole("heading", { name: "Más" });
    expect(screen.queryByRole("link", { name: "Administración" })).not.toBeInTheDocument();
  });

  it("cambia de espacio desde el título de Fotos", async () => {
    const calls: string[] = [];
    mockApi({
      "PATCH /api/v1/me": (init: RequestInit) => {
        calls.push(init.body as string);
      },
    });
    const user = userEvent.setup();
    renderAt("/");
    const title = await screen.findByRole("heading", { level: 1 });
    await user.selectOptions(within(title).getByLabelText("Espacio"), SPACE_B);
    for (const picker of screen.getAllByLabelText("Espacio")) expect(picker).toHaveValue(SPACE_B);
    expect(calls).toEqual([JSON.stringify({ last_space_id: SPACE_B })]);
  });

  it("con un solo espacio no muestra selector", async () => {
    mockApi({
      "/api/v1/me": makeMe({
        spaces: [{ id: makeMe().current_space_id ?? "", name: "Pareja", role: "owner", archived: false }],
      }),
    });
    renderAt("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Fotos de Pareja" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Espacio")).not.toBeInTheDocument();
  });

  it("«Volver» sale en lo que no está en la barra de abajo y lleva a su sección", async () => {
    mockApi();
    const user = userEvent.setup();
    const { router } = renderAt("/papelera");
    // Abierta directamente (un aviso, un enlace): no hay página anterior
    await user.click(await screen.findByRole("button", { name: "Volver" }));
    expect(router.state.location.pathname).toBe("/mas");
    expect(await screen.findByRole("heading", { name: "Más" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Volver" })).not.toBeInTheDocument();
  });

  it("tiene enlace para saltar al contenido", async () => {
    mockApi();
    renderAt("/");
    expect(await screen.findByRole("link", { name: "Saltar al contenido" })).toHaveAttribute(
      "href",
      "#contenido",
    );
  });

  it("responde a rutas inexistentes", async () => {
    mockApi();
    const user = userEvent.setup();
    renderAt("/no-existe");
    expect(await screen.findByRole("heading", { name: "Esta página no existe" })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Volver a las fotos" }));
    expect(screen.getByRole("heading", { name: "Todavía no hay fotos" })).toBeInTheDocument();
  });
});
