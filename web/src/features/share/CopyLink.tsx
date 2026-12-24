import { Button } from "../../design-system/components/Button";
import page from "../page.module.css";
import { showToast } from "../toast/toast";
import { androidBridge } from "../upload/android";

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
  // La WebView de la app no tiene navigator.share: el menú lo abre la propia app.
  const bridge = androidBridge();
  const canShare = !!bridge?.shareLink || typeof navigator.share === "function";
  const share = () => {
    if (bridge?.shareLink) bridge.shareLink(title, url);
    // Cerrar el menú sin elegir nada también rechaza la promesa: no es un error.
    else void navigator.share({ title, url }).catch(() => undefined);
  };
  return (
    <>
      <p className={page.link}>{url}</p>
      <div className={page.inline}>
        <Button variant={canShare ? "secondary" : "primary"} onClick={() => void copy()}>
          Copiar enlace
        </Button>
        {canShare && (
          <Button variant="primary" onClick={share}>
            Compartir…
          </Button>
        )}
      </div>
    </>
  );
}
