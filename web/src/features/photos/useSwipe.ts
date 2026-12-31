import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

/** Separación entre una foto y la de al lado mientras se desliza. */
export const SLIDE_GAP = 16;
/** Lo que se mueve el dedo antes de decidir si va de lado o hacia abajo. */
const SLOP = 8;
/** Muelle sin rebote: rápido al soltar y suave al llegar (unos 250 ms). */
const STIFFNESS = 20;
/** Un gesto corto pero rápido (px/ms) también pasa de foto. */
const FLICK = 0.2;
const PASS = 0.3;
const CLOSE = 110;

interface Options {
  index: number;
  /** Hay foto (ya cargada) en esa dirección. */
  canGo: (delta: 1 | -1) => boolean;
  onGo: (delta: 1 | -1) => void;
  onClose: () => void;
}

interface State {
  /** Dónde está la tira ahora mismo. */
  x: number;
  y: number;
  /** Dónde estaba al cogerla. */
  grabbedAt: number;
  axis: "x" | "y" | null;
  held: boolean;
  frame: number;
  /** Hacia dónde va mientras el muelle termina (aún no se ha avisado del cambio). */
  going: 0 | 1 | -1;
  /** Cambio ya avisado que React todavía no ha pintado. */
  told: 0 | 1 | -1;
  /** El primer punto del gesto y los últimos, para la velocidad. */
  trail: { x: number; y: number; t: number }[];
}

/** Un tirón muy brusco no lanza la foto varias pantallas más allá antes de volver. */
const limited = (v: number) => Math.min(3, Math.max(-3, v));

const stillness = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Pasar de foto con el dedo, como en la galería del móvil: la foto va pegada al dedo con la vecina
 * asomando, y al soltar sigue con la velocidad que llevaba. Hacia abajo se aparta y se cierra.
 *
 * Se mueve escribiendo el estilo directamente: volver a pintar React en cada movimiento daría tirones.
 */
export function useSwipe({ index, canGo, onGo, onClose }: Options) {
  const root = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const state = useRef<State>({
    x: 0,
    y: 0,
    grabbedAt: 0,
    axis: null,
    held: false,
    frame: 0,
    going: 0,
    told: 0,
    trail: [],
  });
  const latest = useRef({ canGo, onGo, onClose });
  useLayoutEffect(() => {
    latest.current = { canGo, onGo, onClose };
  });

  const step = () => (strip.current?.clientWidth ?? 0) + SLIDE_GAP;

  const paint = useCallback(() => {
    const s = state.current;
    if (!strip.current || !root.current) return;
    const away = Math.min(1, Math.max(0, s.y) / 500);
    const moved = s.x !== 0 || s.y !== 0;
    strip.current.style.transform = moved
      ? `translate3d(${s.x}px, ${s.y}px, 0) scale(${1 - away * 0.25})`
      : "";
    root.current.style.setProperty("--solid", String(1 - away * 0.9));
    root.current.toggleAttribute("data-away", away > 0);
  }, []);

  const stop = () => {
    window.cancelAnimationFrame(state.current.frame);
    state.current.frame = 0;
  };

  /** Lleva la tira a (toX, toY) y avisa al llegar. */
  const settle = useCallback(
    (toX: number, toY: number, vx: number, vy: number, then?: () => void) => {
      const s = state.current;
      stop();
      const finish = () => {
        s.x = toX;
        s.y = toY;
        paint();
        then?.();
      };
      if (stillness()) {
        finish();
        return;
      }
      let began: number | null = null;
      const a = { x: s.x - toX, y: s.y - toY };
      const b = { x: vx * 1000 + STIFFNESS * a.x, y: vy * 1000 + STIFFNESS * a.y };
      const tick = (now: number) => {
        began ??= now;
        const t = (now - began) / 1000;
        const fade = Math.exp(-STIFFNESS * t);
        const dx = (a.x + b.x * t) * fade;
        const dy = (a.y + b.y * t) * fade;
        if (t > 0.05 && Math.abs(dx) < 1 && Math.abs(dy) < 1) {
          s.frame = 0;
          finish();
          return;
        }
        s.x = toX + dx;
        s.y = toY + dy;
        paint();
        s.frame = window.requestAnimationFrame(tick);
      };
      s.frame = window.requestAnimationFrame(tick);
    },
    [paint],
  );

  const tell = useCallback(() => {
    const s = state.current;
    const delta = s.going;
    if (!delta) return;
    s.going = 0;
    s.told = delta;
    latest.current.onGo(delta);
  }, []);

  // La foto ya es otra: la tira se recoloca antes de pintar, sin que se note.
  useLayoutEffect(() => {
    const s = state.current;
    if (s.told && s.held) s.x += s.told * step();
    else {
      stop();
      s.x = 0;
      s.y = 0;
      s.going = 0;
    }
    s.told = 0;
    paint();
  }, [index, paint]);
  useEffect(() => stop, []);

  return {
    root,
    strip,
    /** Se puede coger a medio camino: sigue desde donde está. */
    grab: (x: number, y: number) => {
      const s = state.current;
      stop();
      s.held = true;
      s.axis = s.x !== 0 ? "x" : null;
      s.grabbedAt = s.x;
      s.trail = [{ x, y, t: performance.now() }];
      const { going } = s;
      if (going) {
        tell();
        s.grabbedAt += going * step();
      }
    },
    drag: (x: number, y: number, down: boolean) => {
      const s = state.current;
      const from = s.trail[0];
      if (!s.held || !from) return;
      const dx = x - from.x;
      const dy = y - from.y;
      if (!s.axis) {
        if (Math.hypot(dx, dy) < SLOP) return;
        s.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      }
      s.trail.push({ x, y, t: performance.now() });
      if (s.trail.length > 8) s.trail.splice(1, 1);
      if (s.axis === "x") {
        const offset = s.grabbedAt + dx;
        // Sin nada más en esa dirección cede un poco y vuelve: se nota que es el final.
        const free = offset === 0 || latest.current.canGo(offset < 0 ? 1 : -1);
        // Mientras React no pinte la foto nueva, la tira aún está una posición por detrás.
        s.x = (free ? offset : offset / 3) - s.told * step();
        s.y = 0;
      } else if (down) {
        s.y = Math.max(0, dy);
        s.x = s.y ? dx : 0;
      }
      paint();
    },
    /** Al levantar el dedo. ``true`` si ha sido un arrastre y no un toque. */
    release: (x: number, y: number, down: boolean): boolean => {
      const s = state.current;
      const from = s.trail[0];
      if (!s.held || !from) return false;
      s.held = false;
      const now = performance.now();
      const recent = s.trail.find((p) => now - p.t < 100) ?? { x, y, t: now };
      const lapse = Math.max(16, now - recent.t);
      const vx = limited((x - recent.x) / lapse);
      const vy = limited((y - recent.y) / lapse);
      const dx = s.grabbedAt + x - from.x;
      const dy = y - from.y;
      const axis = s.axis ?? (Math.hypot(dx, dy) < SLOP ? null : Math.abs(dx) > Math.abs(dy) ? "x" : "y");
      if (!axis) return false;
      if (axis === "y") {
        if (down && (dy > CLOSE || (dy > 30 && vy > 0.6))) latest.current.onClose();
        else settle(0, 0, vx, vy);
        return true;
      }
      const width = strip.current?.clientWidth ?? 0;
      const enough = Math.abs(dx) > Math.max(60, width * PASS);
      const flicked = Math.abs(vx) > FLICK && Math.abs(dx) > 20 && Math.sign(vx) === Math.sign(dx);
      const against = Math.abs(vx) > FLICK && Math.sign(vx) !== Math.sign(dx);
      const delta = dx < 0 ? 1 : -1;
      if ((flicked || (enough && !against)) && latest.current.canGo(delta)) {
        s.going = delta;
        settle(-delta * step(), 0, vx, 0, tell);
      } else settle(0, 0, vx, 0);
      return true;
    },
    /** Entra un segundo dedo o el sistema se queda con el gesto: todo a su sitio. */
    cancel: () => {
      const s = state.current;
      if (!s.held) return;
      s.held = false;
      s.axis = null;
      settle(0, 0, 0, 0);
    },
  };
}
