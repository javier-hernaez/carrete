import { useEffect, type RefObject } from "react";

import { stepGridSize } from "./gridSize";

/** Cuánto hay que separar o juntar los dedos para pasar al tamaño siguiente. */
const STEP = 1.3;

/** Pellizcar la cuadrícula cambia el tamaño de las miniaturas, como en la galería del móvil. */
export function usePinchSize(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let start = 0;
    const spread = ({ touches: [a, b] }: TouchEvent) =>
      a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
    const onStart = (e: TouchEvent) => {
      start = e.touches.length === 2 ? spread(e) : 0;
    };
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      // Si no, el navegador ampliaría la página entera.
      if (e.cancelable) e.preventDefault();
      const now = spread(e);
      if (now > start * STEP) stepGridSize(1);
      else if (now < start / STEP) stepGridSize(-1);
      else return;
      start = now;
    };
    const onEnd = () => {
      start = 0;
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [ref]);
}
