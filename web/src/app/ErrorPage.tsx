import { useRouteError } from "react-router";

import { Button } from "../design-system/components/Button";
import { EmptyState } from "../design-system/components/EmptyState";

/** Un fallo inesperado al pintar una pantalla. Sin esto, la aplicación se quedaba en blanco. */
export function ErrorPage() {
  const error = useRouteError();
  console.error(error);
  return (
    <EmptyState
      title="Esta pantalla ha fallado"
      action={
        <>
          <Button variant="primary" onClick={() => window.location.reload()}>
            Recargar
          </Button>
          <Button onClick={() => window.location.assign("/")}>Ir a las fotos</Button>
        </>
      }
    >
      Tus fotos están a salvo: es solo un error al mostrarlas. Si se repite, avisa al administrador.
    </EmptyState>
  );
}
