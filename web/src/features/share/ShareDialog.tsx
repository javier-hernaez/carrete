import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";

import { api, type Share } from "../../api/client";
import { errorMessage } from "../../app/errors";
import { Button } from "../../design-system/components/Button";
import { Alert } from "../../design-system/components/Card";
import { Dialog } from "../../design-system/components/Dialog";
import { SelectField, TextField } from "../../design-system/components/Field";
import page from "../page.module.css";
import { showToast } from "../toast/toast";
import { CopyLink } from "./CopyLink";

const DAYS = [
  { value: "7", label: "7 días" },
  { value: "30", label: "30 días" },
  { value: "90", label: "3 meses" },
  { value: "365", label: "1 año" },
  { value: "", label: "No caduca" },
];
const date = new Intl.DateTimeFormat("es", { dateStyle: "medium" });

/** Enlaces públicos de un álbum: crear, ver cuántas veces se han abierto y retirarlos. */
export function ShareDialog({
  spaceId,
  albumId,
  albumName,
  onClose,
}: {
  spaceId: string;
  albumId: string;
  albumName: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [days, setDays] = useState("30");
  const [password, setPassword] = useState("");
  const [download, setDownload] = useState(false);
  const shares = useQuery({
    queryKey: ["shares", albumId],
    queryFn: () => api.shares(spaceId, albumId),
  });
  const refresh = () => {
    for (const key of ["shares", "album", "albums"]) void queryClient.invalidateQueries({ queryKey: [key] });
  };
  const create = useMutation({
    mutationFn: () =>
      api.createShare(spaceId, albumId, {
        days: days ? Number(days) : null,
        password: password || null,
        allow_download: download,
      }),
    onSuccess: () => {
      setPassword("");
      refresh();
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeShare(spaceId, albumId, id),
    onSuccess: (_, id) => {
      showToast("Enlace retirado: ya no se abre");
      if (create.data?.id === id) create.reset();
      refresh();
    },
    onError: (e) => showToast(errorMessage(e), { tone: "danger" }),
  });
  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Dialog title="Compartir con un enlace" onClose={onClose}>
      <div className={page.form}>
        {create.data?.url ? (
          <>
            <Alert tone="success">Enlace creado. Cópialo ahora: no se vuelve a mostrar.</Alert>
            <CopyLink url={create.data.url} title={albumName} />
          </>
        ) : (
          <form className={page.form} onSubmit={submit}>
            <p className={page.muted}>
              Quien tenga el enlace verá las fotos de «{albumName}», y las que añadas después, sin necesidad
              de cuenta. No verá nombres, lugares ni nada más del espacio.
            </p>
            <SelectField
              label="Caduca en"
              value={days}
              options={DAYS}
              onChange={(e) => setDays(e.target.value)}
            />
            <TextField
              label="Contraseña (opcional)"
              autoComplete="off"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              hint="Al menos 6 caracteres. Mándala por otro sitio, no junto al enlace."
            />
            <label className={page.choice}>
              <input type="checkbox" checked={download} onChange={(e) => setDownload(e.target.checked)} />
              Dejar descargar los originales
            </label>
            {download && (
              <Alert tone="warning">
                Los originales llevan dentro la fecha, el móvil y, si estaba activada, la ubicación exacta.
              </Alert>
            )}
            {create.isError && <Alert tone="danger">{errorMessage(create.error)}</Alert>}
            <Button type="submit" variant="primary" disabled={create.isPending}>
              Crear enlace
            </Button>
          </form>
        )}
        {(shares.data?.length ?? 0) > 0 && (
          <section aria-labelledby="enlaces-activos">
            <h3 id="enlaces-activos">Enlaces en vigor</h3>
            <ul className={page.list}>
              {shares.data?.map((s) => (
                <li key={s.id} className={page.row}>
                  <div className={page.grow}>
                    {describe(s)}
                    <div className={page.muted}>
                      {s.views === 0
                        ? "Nadie lo ha abierto"
                        : `Abierto ${s.views} ${s.views === 1 ? "vez" : "veces"}, la última el ${date.format(new Date(s.last_viewed_at ?? s.created_at))}`}
                    </div>
                  </div>
                  <Button variant="ghost" onClick={() => revoke.mutate(s.id)} disabled={revoke.isPending}>
                    Retirar
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}

function describe(s: Share): string {
  return [
    `Creado el ${date.format(new Date(s.created_at))}`,
    s.expires_at ? `caduca el ${date.format(new Date(s.expires_at))}` : "no caduca",
    s.has_password && "con contraseña",
    s.allow_download && "con descarga",
  ]
    .filter(Boolean)
    .join(" · ");
}
