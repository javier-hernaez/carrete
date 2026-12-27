import type { AssetItem } from "../../api/client";

type Turnable = Pick<AssetItem, "id" | "rotation">;

/**
 * El navegador guarda un día cada imagen: una foto girada necesita otra dirección para que se vea el giro.
 * El servidor no mira el parámetro; el giro lo sabe él.
 */
export const turned = (url: string, asset: Turnable) =>
  asset.rotation ? `${url}?giro=${asset.rotation}` : url;

export const thumbUrl = (asset: Turnable) => turned(`/api/v1/assets/${asset.id}/thumb`, asset);
export const previewUrl = (asset: Turnable) => turned(`/api/v1/assets/${asset.id}/preview`, asset);

/** De dónde salen las fotos del visor: la API con sesión o un enlace público. */
export interface MediaSource {
  preview: (asset: Turnable) => string;
  video: (id: string) => string;
  /** ``null`` si no se puede descargar el original. */
  original: ((id: string) => string) | null;
  videoReady?: (id: string) => boolean;
}

export const privateSource: MediaSource = {
  preview: previewUrl,
  video: (id) => `/api/v1/assets/${id}/video`,
  original: (id) => `/api/v1/assets/${id}/original`,
};
