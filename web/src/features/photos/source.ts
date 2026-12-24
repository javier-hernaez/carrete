/** De dónde salen las fotos del visor: la API con sesión o un enlace público. */
export interface MediaSource {
  preview: (id: string) => string;
  video: (id: string) => string;
  /** ``null`` si no se puede descargar el original. */
  original: ((id: string) => string) | null;
  videoReady?: (id: string) => boolean;
}

export const privateSource: MediaSource = {
  preview: (id) => `/api/v1/assets/${id}/preview`,
  video: (id) => `/api/v1/assets/${id}/video`,
  original: (id) => `/api/v1/assets/${id}/original`,
};
