import type { AssetItem } from "../../api/client";
import { privateSource } from "../photos/source";
import { showToast } from "../toast/toast";
import { androidBridge } from "../upload/android";

/** Lo que admite el menú de compartir de una vez; con más, mejor descargar. */
export const MAX_SHARED = 50;

/** Solo donde hay un menú de compartir que admita ficheros: la app y los navegadores de móvil. */
export function canShareMedia(): boolean {
  if (androidBridge()?.shareMedia) return true;
  if (typeof navigator.canShare !== "function") return false;
  return navigator.canShare({ files: [new File([""], "foto.jpg", { type: "image/jpeg" })] });
}

/**
 * Manda fotos a otra app como JPEG de hasta 2048 px, hechos desde la vista previa: sin la ubicación ni los
 * demás datos que lleva dentro el original.
 */
export async function shareMedia(items: Pick<AssetItem, "id" | "kind" | "rotation" | "processing_state">[]) {
  const ready = items.filter((i) => i.processing_state === "ready");
  if (ready.length === 0) {
    showToast("Todavía se está preparando. Prueba en un momento.");
    return;
  }
  if (ready.length > MAX_SHARED) {
    showToast(`Se pueden compartir hasta ${MAX_SHARED} a la vez`, { tone: "danger" });
    return;
  }
  const bridge = androidBridge();
  if (bridge?.shareMedia) {
    bridge.shareMedia(JSON.stringify(ready.map(({ id, kind }) => ({ id, kind }))));
    return;
  }
  let files: File[];
  try {
    if (ready.length > 3) showToast("Preparando para compartir…");
    files = [];
    for (const [i, item] of ready.entries()) files.push(await fileOf(item, i + 1));
  } catch {
    showToast("No se pudo preparar. Comprueba la conexión.", { tone: "danger" });
    return;
  }
  await send(files);
}

async function send(files: File[]) {
  try {
    await navigator.share({ files });
  } catch (e) {
    // Si prepararlas ha tardado, el navegador ya no lo une al toque y pide otro.
    if (e instanceof DOMException && e.name === "NotAllowedError")
      showToast("Ya están listas", { action: { label: "Compartir", run: () => send(files) }, ms: 15000 });
    // Cerrar el menú sin elegir nada no es un error.
    else if (!(e instanceof DOMException && e.name === "AbortError"))
      showToast("Este navegador no ha podido compartirlas", { tone: "danger" });
  }
}

async function fileOf(item: Pick<AssetItem, "id" | "kind" | "rotation">, number: number): Promise<File> {
  const video = item.kind === "video";
  const response = await fetch(video ? privateSource.video(item.id) : privateSource.preview(item));
  if (!response.ok) throw new Error(`Error ${response.status}`);
  const blob = await response.blob();
  if (video) return new File([blob], `carrete-${number}.mp4`, { type: "video/mp4" });
  return new File([await toJpeg(blob)], `carrete-${number}.jpg`, { type: "image/jpeg" });
}

/** Las vistas previas son WebP, que algunas apps no aceptan. */
async function toJpeg(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((out) => (out ? resolve(out) : reject(new Error("Sin imagen"))), "image/jpeg", 0.92);
  });
}
