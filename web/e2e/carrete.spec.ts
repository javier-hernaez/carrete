import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { totp } from "./totp";

const PASSWORD = "una frase larga y segura de prueba";

interface PhotoSpec {
  name: string;
  seed: number;
  width?: number;
  height?: number;
  quality?: number;
}

/** Genera JPEG sintéticos en el propio navegador (nunca fotos reales). Misma semilla = misma imagen. */
async function syntheticPhotos(page: Page, specs: PhotoSpec[]) {
  const data = await page.evaluate(async (list) => {
    const out: { name: string; b64: string }[] = [];
    for (const spec of list) {
      const w = spec.width ?? 640;
      const h = spec.height ?? 480;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("sin canvas");
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, `hsl(${spec.seed * 70}, 70%, 55%)`);
      grad.addColorStop(1, `hsl(${spec.seed * 70 + 140}, 60%, 35%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(w * (0.2 + 0.15 * (spec.seed % 4)), h * 0.5, h * 0.25, 0, Math.PI * 2);
      ctx.fill();
      const blob = await new Promise<Blob>((ok) => {
        canvas.toBlob((b) => ok(b as Blob), "image/jpeg", spec.quality ?? 0.9);
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      bytes.forEach((b) => (bin += String.fromCharCode(b)));
      out.push({ name: spec.name, b64: btoa(bin) });
    }
    return out;
  }, specs);
  return data.map((d) => ({ name: d.name, mimeType: "image/jpeg", buffer: Buffer.from(d.b64, "base64") }));
}

/** Espera a que acaben las animaciones: a mitad de una, axe mide los colores medio transparentes. */
async function settled(page: Page) {
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
        .map((a) => a.finished),
    ),
  );
}

async function expectAccessible(page: Page) {
  await settled(page);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
    ),
  ).toEqual([]);
}

test("de la instalación a ordenar las fotos", async ({ page, browser }) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  // Asistente inicial
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Bienvenido a Carrete" })).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("Código de arranque").fill(process.env.E2E_SETUP_TOKEN ?? "");
  await page.getByLabel("Tu nombre").fill("Javier");
  await page.getByLabel("Usuario").fill("javier");
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByLabel("Primer espacio").fill("Pareja");
  await page.getByRole("button", { name: "Crear cuenta" }).click();

  // Segundo factor
  await expect(page.getByRole("heading", { name: "Protege tu cuenta" })).toBeVisible();
  await page.getByText("¿No puedes escanearlo?").click();
  const secret = (await page.locator("details p").innerText()).trim();
  await page.getByLabel("Código de 6 cifras").fill(totp(secret));
  await page.getByRole("button", { name: "Activar" }).click();
  await expect(page.getByLabel("Códigos de recuperación")).toBeVisible();
  await page.getByRole("button", { name: "Ya los he guardado" }).click();
  await expect(page.getByRole("heading", { name: "Todavía no hay fotos" })).toBeVisible();
  await expectAccessible(page);

  // Subir
  await page.getByRole("link", { name: "Subir" }).first().click();
  const files = await syntheticPhotos(page, [
    { name: "IMG-20230415-WA0001.jpg", seed: 1 },
    // Verticales: las que más fácil se salen de su sitio
    { name: "IMG-20230416-WA0002.jpg", seed: 2, height: 1280 },
    { name: "IMG-20230416-WA0003.jpg", seed: 3, height: 1280 },
  ]);
  // El consejo de juntarlas en una carpeta sale antes, y desde él se abre de verdad el selector
  await page.getByRole("button", { name: "Elegir fotos y vídeos" }).click();
  await expect(page.getByRole("dialog", { name: "¿Vas a subir muchas?" })).toBeVisible();
  await expectAccessible(page);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Seguir con fotos sueltas" }).click();
  await (await chooser).setFiles(files);
  await expect(page.getByText("3 subidas, 0 ya estaban, 0 errores")).toBeVisible({ timeout: 90_000 });
  // Volver a subir lo mismo no duplica nada
  await page.getByLabel("Elegir fotos y vídeos").setInputFiles(files.slice(0, 1));
  await expect(page.getByText("3 subidas, 1 ya estaban, 0 errores")).toBeVisible({ timeout: 60_000 });

  // Línea temporal: agrupada por días y con las miniaturas generadas
  await page.getByRole("link", { name: "Fotos" }).first().click();
  await expect(page.getByText("3 elementos")).toBeVisible();
  await expect(page.getByRole("heading", { name: /16 de abril de 2023/ })).toBeVisible();
  await expect(page.getByText("Procesando…")).toHaveCount(0, { timeout: 90_000 });
  const thumbs = page.getByRole("button", { name: /^Foto del/ });
  await expect(thumbs).toHaveCount(3);
  await expect(page.locator("img[src$='/thumb']").first()).toHaveJSProperty("complete", true);
  await expectAccessible(page);

  // Visor
  await thumbs.first().click();
  const viewer = page.getByRole("dialog", { name: "Visor de fotos" });
  await expect(viewer.getByText("1 de 3")).toBeVisible();
  await expect(viewer.locator("img").first()).toHaveJSProperty("naturalWidth", 640);

  // Girar: la foto, que es vertical, pasa a apaisada sin recargar nada, y se deshace
  await page.keyboard.press("r");
  await expect(viewer.locator("img").first()).toHaveJSProperty("naturalWidth", 1280);
  await page.getByRole("button", { name: "Deshacer" }).click();
  await expect(viewer.locator("img").first()).toHaveJSProperty("naturalWidth", 640);

  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByText("2 de 3")).toBeVisible();
  await page.keyboard.press("i");
  await expect(viewer.getByText("WhatsApp")).toBeVisible();
  await page.goBack();
  await expect(viewer).toBeHidden();

  // Repetidas: la misma foto reenviada «por WhatsApp», más pequeña y peor comprimida
  await page.getByRole("link", { name: "Subir" }).first().click();
  await page.getByRole("button", { name: "Limpiar la lista" }).click();
  const copy = await syntheticPhotos(page, [
    { name: "IMG-20230415-WA0004.jpg", seed: 1, width: 320, height: 240, quality: 0.4 },
  ]);
  await page.getByLabel("Elegir fotos y vídeos").setInputFiles(copy);
  await expect(page.getByText(/^1 subidas, 0 ya estaban, 0 errores$/)).toBeVisible({ timeout: 60_000 });
  const groups = page.getByRole("list", { name: "Grupos de repetidas" });
  // El worker tiene que procesar la copia antes de poder compararla.
  await expect(async () => {
    await page.goto("/repetidas");
    await expect(groups.getByRole("listitem")).toHaveCount(1, { timeout: 3_000 });
  }).toPass({ timeout: 90_000 });
  await expect(groups.getByText("640×480")).toBeVisible();
  await expectAccessible(page);
  await groups.getByRole("button", { name: "Quedarme con la mejor" }).click();
  await expect(page.getByText("Una a la papelera")).toBeVisible();
  await expect(page.getByRole("heading", { name: "No hay repetidas" })).toBeVisible();

  // Revisar en bloque (lo primero que se ve): marcar una y darle «Vale»
  await page.goto("/revisar");
  await expect(page.getByRole("heading", { name: "Revisar" })).toBeVisible();
  const pending = page.getByRole("button", { name: /^Seleccionar: / });
  await expect(pending).toHaveCount(3);
  await expectAccessible(page);
  await pending.nth(0).click();
  await page
    .getByRole("toolbar", { name: "Acciones sobre la selección" })
    .getByRole("button", { name: "Vale" })
    .click();
  await expect(pending).toHaveCount(2);

  // Revisar de una en una: etiqueta nueva con una sugerencia, y luego vale y no vale con el teclado
  await page.getByRole("button", { name: "Una a una" }).click();
  await expect(page.getByText("1 de 2")).toBeVisible();
  // La foto, aunque sea vertical, no tapa los botones
  for (const name of ["No vale", "Vale"])
    await page.getByRole("button", { name, exact: true }).click({ trial: true });
  await page.getByRole("button", { name: "+ Etiqueta" }).click();
  await page.getByRole("dialog", { name: "Etiquetas" }).getByRole("button", { name: "+ Humor" }).click();
  await expect(page.getByText("Etiqueta «Humor» puesta")).toBeVisible();
  await page.getByRole("dialog", { name: "Etiquetas" }).getByRole("button", { name: "Cerrar" }).click();
  await expect(page.getByRole("button", { name: "✓ Humor" })).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("2 de 2")).toBeVisible();
  await page.keyboard.press("x");
  await expect(page.getByRole("heading", { name: "¡Listo!" })).toBeVisible();
  await expect(page.getByText(/1 valen y 1 descartados/)).toBeVisible();

  // Poner la ubicación a mano y ver el lugar en el visor (geocodificación sin conexión)
  await page.goto("/");
  await expect(page.getByText("2 elementos")).toBeVisible();
  const boxes = page.getByRole("button", { name: /^Seleccionar: / });
  await boxes.nth(0).click({ force: true });
  await page.getByRole("button", { name: "Más", exact: true }).click();
  await page.getByRole("button", { name: "Poner el lugar" }).click();
  await page.getByLabel("Coordenadas").fill("37.3886, -5.9823");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Ubicación puesta")).toBeVisible();
  await page
    .getByRole("button", { name: /^Foto del/ })
    .first()
    .click();
  // Como arriba: las teclas, solo con el visor ya montado (si no, la «i» se pierde).
  const visor = page.getByRole("dialog", { name: "Visor de fotos" });
  await expect(visor.getByText("1 de 2")).toBeVisible();
  await page.keyboard.press("i");
  await expect(visor.getByText(/Sevilla.*España/)).toBeVisible();
  await page.goBack();

  // Un recuerdo al azar encima de la línea temporal; las fichas de etiquetas filtran
  await expect(page.getByText("2 elementos")).toBeVisible();
  await expect(page.getByRole("region", { name: "Un recuerdo al azar" })).toBeVisible();
  const tagChips = page.getByRole("group", { name: "Filtrar por etiqueta" });
  await tagChips.getByRole("button", { name: /Humor/ }).click();
  await expect(page.getByText("1 elemento", { exact: true })).toBeVisible();
  await tagChips.getByRole("button", { name: "Todas" }).click();
  await expect(page.getByText("2 elementos")).toBeVisible();

  // Filtros rápidos, siempre a la vista: lo que no está en ningún álbum y lo subido por quien mira
  const quick = page.getByRole("group", { name: "Filtros rápidos" });
  await quick.getByRole("button", { name: "Subidas por mí" }).click();
  await expect(page.getByText("2 elementos")).toBeVisible();
  await quick.getByRole("button", { name: "Sin álbum" }).click();
  await expect(page.getByText("2 elementos")).toBeVisible();
  await quick.getByRole("button", { name: "Sin álbum" }).click();
  await quick.getByRole("button", { name: "Subidas por mí" }).click();

  // Etiquetar la selección y crear un álbum con ella (antes, fuera el aviso, que tapa la primera casilla)
  await page.getByRole("button", { name: "Cerrar aviso" }).click();
  await boxes.nth(0).click({ force: true });
  await boxes.nth(1).click({ force: true });
  await expect(page.getByText("2 seleccionadas")).toBeVisible();
  await page.getByRole("button", { name: "Etiquetas", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Etiquetas de 2" })
    .getByRole("button", { name: "+ Personas" })
    .click();
  await expect(page.getByText("«Personas» puesta a 2")).toBeVisible();
  await page.getByRole("dialog", { name: "Etiquetas de 2" }).getByRole("button", { name: "Cerrar" }).click();
  await page.getByRole("button", { name: "Álbum", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Añadir 2 a un álbum" });
  await picker.getByLabel("Nuevo álbum").fill("Asturias 2025");
  await picker.getByRole("button", { name: "Crear y añadir" }).click();
  await expect(page.getByText("2 añadidas a «Asturias 2025»")).toBeVisible();
  await page.getByRole("link", { name: "Álbumes" }).first().click();
  await page.getByRole("link", { name: /Asturias 2025.*2 elementos/ }).click();
  // Dentro del álbum, solo sus etiquetas y su recuento allí
  const albumTags = page.getByRole("group", { name: "Filtrar el álbum por etiqueta" });
  await albumTags.getByRole("button", { name: /Humor\s*1/ }).click();
  await expect(page.getByRole("button", { name: /^Foto del/ })).toHaveCount(1);
  await expectAccessible(page);

  await albumTags.getByRole("button", { name: "Todas" }).click();

  // Enlace público del álbum: con contraseña, desde otro navegador y sin cuenta
  await page.getByRole("button", { name: "Compartir…" }).click();
  const shareDialog = page.getByRole("dialog", { name: "Compartir con un enlace" });
  await shareDialog.getByLabel("Contraseña (opcional)").fill("abuelos");
  await expectAccessible(page);
  await shareDialog.getByRole("button", { name: "Crear enlace" }).click();
  const shareUrl = await shareDialog.getByText(/\/compartido\//).innerText();
  const guest = await browser.newContext();
  const visitor = await guest.newPage();
  visitor.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  await visitor.goto(shareUrl);
  await visitor.getByLabel("Contraseña").fill("equivocada");
  await visitor.getByRole("button", { name: "Ver el álbum" }).click();
  await expect(visitor.getByLabel("Contraseña")).toHaveAttribute("aria-invalid", "true");
  await visitor.getByLabel("Contraseña").fill("abuelos");
  await visitor.getByRole("button", { name: "Ver el álbum" }).click();
  await expect(visitor.getByRole("heading", { name: "Asturias 2025" })).toBeVisible();
  await expectAccessible(visitor);
  await visitor.getByRole("button", { name: "Pase de fotos" }).click();
  const slides = visitor.getByRole("dialog", { name: "Visor de fotos" });
  await expect(slides.locator("img").first()).toHaveJSProperty("naturalWidth", 640);
  await expect(slides.getByText("2 de 2")).toBeAttached({ timeout: 10_000 });
  await visitor.keyboard.press("Escape");
  await expect(slides.getByRole("link", { name: "Descargar el original" })).toHaveCount(0);
  // La sesión del visitante no existe: el resto sigue cerrado
  expect((await visitor.request.get("/api/v1/spaces")).status()).toBe(401);
  await shareDialog.getByRole("button", { name: "Retirar" }).click();
  await expect(page.getByText("Enlace retirado: ya no se abre")).toBeVisible();
  await visitor.goto(shareUrl);
  await expect(visitor.getByRole("heading", { name: "No se puede abrir" })).toBeVisible();
  await guest.close();
  await shareDialog.getByRole("button", { name: "Cerrar" }).click();

  // Descripción y comentario desde el visor; el buscador encuentra la descripción sin tildes
  await page.goto("/");
  await page
    .getByRole("button", { name: /^Foto del/ })
    .first()
    .click();
  await expect(visor.getByText("1 de 2")).toBeVisible();
  await page.keyboard.press("i");
  await visor.getByLabel("Descripción").fill("Merienda en el jardín");
  await visor.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Descripción guardada")).toBeVisible();
  await visor.getByLabel("Escribe un comentario").fill("¡Qué bien lo pasamos!");
  await visor.getByRole("button", { name: "Comentar", exact: true }).click();
  await expect(visor.getByRole("listitem").filter({ hasText: "¡Qué bien lo pasamos!" })).toBeVisible();
  await expectAccessible(page);
  await page.goBack();
  await expect(visor).toBeHidden();
  await page.keyboard.press("/");
  await page.keyboard.type("merienda jardin");
  await expect(page.getByText("1 elemento", { exact: true })).toBeVisible();

  // Estadísticas
  await page.goto("/estadisticas");
  await expect(page.getByRole("link", { name: "Ver las fotos de 2023" })).toBeVisible();
  await expectAccessible(page);

  // Mapa: la foto de Sevilla aparece como una zona; al proveedor solo se le piden el estilo y las letras
  await page.context().route("https://teselas.example/**", (route) =>
    route.request().url().endsWith("/estilo.json")
      ? route.fulfill({
          json: {
            version: 8,
            glyphs: "https://teselas.example/fuentes/{fontstack}/{range}.pbf",
            sources: {},
            layers: [{ id: "fondo", type: "background", paint: { "background-color": "#e8e4dc" } }],
          },
        })
      : route.fulfill({ status: 404 }),
  );
  const clusters = page.waitForResponse(
    (r) => /\/map\?/.test(r.url()) && r.url().includes("zoom=12&south=") && r.ok(),
  );
  await page.getByRole("link", { name: "Mapa" }).first().click();
  await expect(page.getByRole("region", { name: "Mapa de las fotos" }).locator("canvas")).toBeVisible();
  const zones = (await (await clusters).json()) as { count: number; bounds: number[] }[];
  expect(zones.map((z) => z.count)).toEqual([1]);
  // Con el mapa ya quieto sobre la foto (zoom 12; pulsar antes corta el movimiento), se pulsa en el centro:
  // si MapLibre no puede pintar la zona, ahí no hay nada
  const canvas = page.getByRole("region", { name: "Mapa de las fotos" }).locator("canvas");
  await expect(async () => {
    await canvas.click({ timeout: 1000 });
    await expect(page).toHaveURL(/\/\?zona=/, { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Foto del/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Zona del mapa" })).toBeVisible();

  // Exportar todos los álbumes, solo con una etiqueta
  await page.goto("/exportar");
  await page.getByLabel("Qué exportar").selectOption("all-albums");
  await page.getByLabel(/Humor/).check();
  await page.getByRole("button", { name: "Preparar la exportación" }).click();
  await expect(page.getByText(/1 elementos/).first()).toBeVisible();
  await page.getByLabel(/Humor/).uncheck();
  await page.getByLabel("Qué exportar").selectOption("space");

  // Exportar el espacio entero y descargarlo
  await expectAccessible(page);
  await page.getByRole("button", { name: "Preparar la exportación" }).click();
  const zipLink = page.getByRole("link", { name: /\.zip$/ }).first();
  await expect(zipLink).toBeVisible({ timeout: 90_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), zipLink.click()]);
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toBe("Pareja.zip");

  // Subir directamente a un álbum: entra en él y no en Revisar, y la que ya estaba también
  await page.goto("/albumes");
  await page.getByRole("link", { name: /Asturias 2025.*2 elementos/ }).click();
  await page.getByRole("button", { name: "Subir fotos" }).click();
  await expect(page.getByText("Al álbum «Asturias 2025»")).toBeVisible();
  await expectAccessible(page);
  const straight = await syntheticPhotos(page, [{ name: "IMG-20230417-WA0009.jpg", seed: 9 }]);
  await page.getByLabel("Elegir fotos y vídeos").setInputFiles(straight);
  await expect(page.getByText("1 subidas, 0 ya estaban, 0 errores")).toBeVisible({ timeout: 60_000 });
  await page.getByLabel("Elegir fotos y vídeos").setInputFiles(straight);
  await expect(page.getByText("1 subidas, 1 ya estaban, 0 errores")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: "Ver el álbum" }).click();
  await expect(page.getByText("3 elementos")).toBeVisible();
  await expect(page.getByText("Procesando…")).toHaveCount(0, { timeout: 90_000 });
  await expectAccessible(page);
  await page.goto("/revisar");
  await expect(page.getByRole("heading", { name: "Nada que revisar" })).toBeVisible();

  // Otro álbum: con dos ya se puede filtrar; el primero se fija arriba y luego absorbe al segundo
  await page.goto("/albumes");
  await page.getByRole("button", { name: "Nuevo" }).click();
  await page.getByLabel("Nombre").fill("Sobras");
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByRole("heading", { name: "Este álbum está vacío" })).toBeVisible();
  const main = page.getByRole("main");
  await page.goto("/albumes");
  await main.getByRole("link", { name: /Asturias 2025/ }).click();
  await page.getByRole("button", { name: "Más opciones del álbum" }).click();
  await page.getByRole("button", { name: "Fijar arriba" }).click();
  await expect(page.getByText("Fijado arriba, en Álbumes")).toBeVisible();
  await page.goto("/albumes");
  await expect(main.getByRole("region", { name: "Fijados" }).getByRole("link")).toHaveCount(1);
  await expectAccessible(page);
  await main.getByRole("button", { name: /^Sin fotos/ }).click();
  await expect(main.getByText("1 de 2")).toBeVisible();
  await expect(main.getByRole("link", { name: /Asturias 2025/ })).toHaveCount(0);
  await main.getByRole("button", { name: "Todos", exact: true }).click();
  await main.getByRole("link", { name: /Asturias 2025/ }).click();
  await page.getByRole("button", { name: "Más opciones del álbum" }).click();
  await page.getByRole("button", { name: "Unir con otros álbumes…" }).click();
  const merge = page.getByRole("dialog", { name: "Unir a «Asturias 2025»" });
  await merge.getByRole("checkbox", { name: /Sobras/ }).check();
  await expectAccessible(page);
  await merge.getByRole("button", { name: "Unir", exact: true }).click();
  await expect(page.getByText("«Sobras» ya está en «Asturias 2025»")).toBeVisible();
  await expect(page.getByText("3 elementos")).toBeVisible();

  // Resumen del año: se encarga, el worker monta el vídeo y se puede descargar
  await page.goto("/estadisticas");
  await page.getByRole("link", { name: /^Resumen de/ }).click();
  await page.getByRole("button", { name: "Hacer el vídeo" }).click();
  await expect(page.getByRole("link", { name: "Descargar el vídeo" })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("region", { name: "Mes a mes" })).toBeVisible();
  await expectAccessible(page);
  const src = await page.locator("video").getAttribute("src");
  const video = await page.request.get(src ?? "");
  expect(video.headers()["content-type"]).toBe("video/mp4");
  expect((await video.body()).length).toBeGreaterThan(10_000);

  // PWA instalable: manifiesto e iconos, y el service worker registrado
  const manifest = (await (await page.request.get("/manifest.webmanifest")).json()) as {
    icons: { sizes: string }[];
  };
  expect(manifest.icons.map((i) => i.sizes)).toContain("512x512");
  const registered = await page.evaluate(async () => {
    const ready = navigator.serviceWorker.ready.then(() => true);
    return Promise.race([ready, new Promise((r) => setTimeout(() => r(false), 10_000))]);
  });
  expect(registered).toBe(true);

  // App Android: se descarga con sesión la publicada en la carpeta de datos (la pone deploy/scripts/e2e.sh)
  const android: unknown = await (await page.request.get("/api/v1/app/android")).json();
  expect(android).toMatchObject({ available: true, version_name: "de-prueba" });
  const apk = await page.request.get("/api/v1/app/android/apk");
  expect(apk.headers()["content-type"]).toBe("application/vnd.android.package-archive");

  expect(consoleErrors.filter((e) => /Content Security Policy|Refused/.test(e))).toEqual([]);
});
