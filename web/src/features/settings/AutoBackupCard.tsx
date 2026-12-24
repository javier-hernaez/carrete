import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";

import { canEdit, useSession } from "../../app/session";
import { Button } from "../../design-system/components/Button";
import { Alert, Card } from "../../design-system/components/Card";
import { SelectField } from "../../design-system/components/Field";
import page from "../page.module.css";
import { androidBridge, useBackup, type BackupState } from "../upload/android";

/** Solo dentro de la app Android: subir solo lo que aparece en la galería del móvil. */
export function AutoBackupCard() {
  const [state, refresh] = useBackup();
  const bridge = androidBridge();
  // «Subir» enlaza directamente aquí, y la tarjeta queda lejos del principio.
  const card = useRef<HTMLDivElement>(null);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === "#copia-automatica") card.current?.scrollIntoView({ block: "center" });
  }, [hash]);
  if (!state || !bridge?.setBackup) return null;
  const wifiOnly = (what: "backup" | "videos", on: boolean) => {
    bridge.setWifiOnly?.(what, on);
    window.setTimeout(refresh, 300);
  };
  return (
    <div id="copia-automatica" ref={card}>
      <Card title="Copia automática">
        <p className={page.muted}>
          Las fotos y vídeos de las carpetas que elijas se suben solos, también con la app cerrada. Los
          originales del móvil no se tocan.
        </p>
        {state.access === "all" ? (
          // Al confirmar en la app cambia la clave y el formulario parte de lo que ha quedado guardado.
          <BackupForm key={[state.on, state.spaceId, ...state.chosen].join()} state={state} />
        ) : (
          <>
            {state.on && (
              <Alert tone="warning">
                Está parada: a la app le falta el permiso para ver las fotos nuevas del móvil.
              </Alert>
            )}
            {state.access === "some" && (
              <p>
                Ahora solo tiene permiso para unas fotos concretas. Elige «Permitir todo» para que vea las
                nuevas.
              </p>
            )}
            <div className={page.inline}>
              <Button variant="primary" onClick={() => bridge.askGallery?.()}>
                Dar permiso a la galería
              </Button>
              {state.on && <Button onClick={() => bridge.setBackup?.("")}>Desactivar</Button>}
            </div>
          </>
        )}
        <label className={page.toggle}>
          <input
            type="checkbox"
            checked={state.wifiOnlyBackup}
            onChange={(e) => wifiOnly("backup", e.target.checked)}
          />
          Copia automática solo con wifi
        </label>
        <label className={page.toggle}>
          <input
            type="checkbox"
            checked={state.wifiOnlyVideos}
            onChange={(e) => wifiOnly("videos", e.target.checked)}
          />
          Vídeos solo con wifi, también los que elijas tú
        </label>
      </Card>
    </div>
  );
}

function BackupForm({ state }: { state: BackupState }) {
  const { me, space } = useSession();
  const bridge = androidBridge();
  const spaces = me.spaces.filter((s) => canEdit(s) && !s.archived);
  const [spaceId, setSpaceId] = useState(
    state.spaceId ?? spaces.find((s) => s.id === space?.id)?.id ?? spaces[0]?.id ?? "",
  );
  // La carpeta de la cámara viene la primera y es la que casi todo el mundo quiere.
  const [chosen, setChosen] = useState<string[]>(() =>
    state.on ? state.chosen : state.folders.slice(0, 1).map((f) => f.id),
  );
  const [includeOld, setIncludeOld] = useState(state.includeOld);
  if (spaces.length === 0) return <p>Necesitas un espacio en el que puedas subir fotos.</p>;
  if (state.folders.length === 0) return <p>Aún no hay fotos en la galería de este móvil.</p>;
  const changed =
    !state.on ||
    spaceId !== state.spaceId ||
    includeOld !== state.includeOld ||
    [...chosen].sort().join() !== [...state.chosen].sort().join();
  const save = () => bridge?.setBackup?.(JSON.stringify({ spaceId, folders: chosen, includeOld }));
  return (
    <div className={page.form}>
      {state.on && (
        <Alert tone="success">
          Activada.{" "}
          {state.left > 0
            ? `Faltan ${state.left} por subir.`
            : "Está todo subido; lo nuevo se subirá al poco de hacer la foto."}
        </Alert>
      )}
      <SelectField
        label="Espacio de destino"
        value={spaceId}
        onChange={(e) => setSpaceId(e.target.value)}
        options={spaces.map((s) => ({ value: s.id, label: s.name }))}
      />
      <p className={page.muted}>Lo que se suba lo verán todos los miembros del espacio.</p>
      <fieldset className={page.choices}>
        <legend>Carpetas del móvil</legend>
        {state.folders.map((f) => (
          <label key={f.id} className={page.choice}>
            <input
              type="checkbox"
              checked={chosen.includes(f.id)}
              onChange={(e) =>
                setChosen((now) => (e.target.checked ? [...now, f.id] : now.filter((id) => id !== f.id)))
              }
            />
            <span className={page.grow}>{f.name === "Camera" ? "Cámara" : f.name}</span>
            <span className={page.muted}>{f.count}</span>
          </label>
        ))}
      </fieldset>
      <label className={page.choice}>
        <input type="checkbox" checked={includeOld} onChange={(e) => setIncludeOld(e.target.checked)} />
        Subir también las que ya hay, no solo las nuevas
      </label>
      <div className={page.inline}>
        <Button variant="primary" disabled={!changed || chosen.length === 0} onClick={save}>
          {state.on ? "Guardar los cambios" : "Activar"}
        </Button>
        {state.on && <Button onClick={() => bridge?.setBackup?.("")}>Desactivar</Button>}
      </div>
    </div>
  );
}
