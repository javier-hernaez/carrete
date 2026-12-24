import { useEffect, useEffectEvent } from "react";

const BACK = "carrete-atras";
const open: (() => void)[] = [];

/**
 * El «atrás» de Android dentro de la app: antes de cambiar de página se cierra lo que haya abierto encima
 * (un menú, la selección…), empezando por lo último. La app lanza el evento y, si nadie lo atiende, vuelve.
 */
window.addEventListener(BACK, (e) => {
  const close = open.at(-1);
  if (!close) return;
  e.preventDefault();
  close();
});

export function useBackHandler(close: () => void, active = true) {
  const onBack = useEffectEvent(close);
  useEffect(() => {
    if (!active) return;
    const entry = () => onBack();
    open.push(entry);
    return () => {
      open.splice(open.indexOf(entry), 1);
    };
  }, [active]);
}
