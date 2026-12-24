import { Button } from "../../design-system/components/Button";
import page from "../page.module.css";
import { showToast } from "../toast/toast";

/** Un enlace recién creado, con copiar y (donde exista) el menú de compartir del móvil. */
export function CopyLink({ url, title }: { url: string; title: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      showToast("Enlace copiado");
    } catch {
      showToast("No se pudo copiar: mantén pulsado el enlace para copiarlo", { tone: "danger" });
    }
  };
  const canShare = typeof navigator.share === "function";
  return (
    <>
      <p className={page.link}>{url}</p>
      <div className={page.inline}>
        <Button variant={canShare ? "secondary" : "primary"} onClick={() => void copy()}>
          Copiar enlace
        </Button>
        {canShare && (
          <Button
            variant="primary"
            // Cerrar el menú sin elegir nada también rechaza la promesa: no es un error.
            onClick={() => void navigator.share({ title, url }).catch(() => undefined)}
          >
            Compartir…
          </Button>
        )}
      </div>
    </>
  );
}
