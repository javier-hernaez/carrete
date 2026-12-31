import { useQuery } from "@tanstack/react-query";

import { api } from "../../api/client";

export const MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

/** El año que toca resumir: del 15 de diciembre al 31 de enero. Fuera de esas fechas, ninguno. */
export function season(now = new Date()): number | null {
  if (now.getMonth() === 11 && now.getDate() >= 15) return now.getFullYear();
  return now.getMonth() === 0 ? now.getFullYear() - 1 : null;
}

export function useYear(spaceId: string, year: number, enabled = true) {
  return useQuery({
    queryKey: ["year", spaceId, year],
    queryFn: () => api.year(spaceId, year),
    enabled: enabled && spaceId !== "",
    // Mientras se monta el vídeo, se pregunta cómo va.
    refetchInterval: (q) => (isBuilding(q.state.data?.video?.state) ? 3000 : false),
  });
}

export const isBuilding = (state: string | undefined) => state === "queued" || state === "running";

/** La fecha de montaje en la dirección: al rehacerlo, el navegador pide el nuevo. */
export const videoUrl = (spaceId: string, year: number, builtAt: string | null) =>
  `/api/v1/spaces/${spaceId}/years/${year}/video?v=${encodeURIComponent(builtAt ?? "")}`;
