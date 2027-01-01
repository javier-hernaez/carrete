import { useEffect, useRef, useState, type PointerEvent } from "react";

import { formatMonth } from "./format";
import styles from "./photos.module.css";

const HANDLE = 44;
const HIDE_AFTER_MS = 1500;

interface ScrubberProps {
  /** Cuánto mide la cuadrícula. */
  height: number;
  /** Día de lo que hay en una posición de la página (para la etiqueta mientras se arrastra). */
  dayAt: (offset: number) => string | undefined;
  onDragging?: (dragging: boolean) => void;
  /** Cuántas pantallas hay que tener por recorrer para que salga. */
  screens?: number;
}

function maxScroll() {
  return Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
}

/**
 * Asa para desplazarse rápido, como en la galería del móvil: aparece al desplazar la página, se
 * arrastra arriba y abajo y enseña el mes por el que se va. Al soltar se carga lo que se ve.
 *
 * Es un atajo para el dedo o el ratón: la página se sigue desplazando con el teclado y el lector de
 * pantalla como siempre, así que se oculta a las tecnologías de apoyo.
 */
export function Scrubber({ height, dayAt, onDragging, screens = 3 }: ScrubberProps) {
  const track = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const grab = useRef<number | null>(null);
  const [visible, setVisible] = useState(false);
  const [label, setLabel] = useState<string | null>(null);
  const latest = useRef({ dayAt });
  useEffect(() => {
    latest.current = { dayAt };
  });

  const [dragging, setDragging] = useState(false);
  // Solo merece la pena con mucho que recorrer.
  const tall = height > window.innerHeight * screens;

  useEffect(() => {
    if (!tall) return;
    let frame: number | null = null;
    let timer: number | null = null;
    const place = () => {
      frame = null;
      if (grab.current !== null) {
        const day = latest.current.dayAt(window.scrollY + window.innerHeight * 0.25);
        setLabel(day ? formatMonth(Number(day.slice(0, 4)), Number(day.slice(5, 7))) : null);
      }
      const room = (track.current?.clientHeight ?? 0) - HANDLE;
      if (!handle.current || room <= 0) return;
      const fraction = Math.min(1, Math.max(0, window.scrollY / maxScroll()));
      handle.current.style.transform = `translateY(${fraction * room}px)`;
    };
    const onScroll = () => {
      if (frame === null) frame = window.requestAnimationFrame(place);
      // Arriba del todo taparía «Ir a…» y los filtros: sale al bajar un poco.
      if (window.scrollY < window.innerHeight / 2 && grab.current === null) {
        setVisible(false);
        return;
      }
      setVisible(true);
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (grab.current === null) setVisible(false);
      }, HIDE_AFTER_MS);
    };
    place();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame !== null) window.cancelAnimationFrame(frame);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [tall]);

  if (!tall) return null;

  const scrollTo = (clientY: number) => {
    const box = track.current?.getBoundingClientRect();
    if (!box || grab.current === null) return;
    const room = Math.max(1, box.height - HANDLE);
    const fraction = Math.min(1, Math.max(0, (clientY - box.top - grab.current) / room));
    window.scrollTo({ top: fraction * maxScroll() });
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = e.clientY - e.currentTarget.getBoundingClientRect().top;
    onDragging?.(true);
    setDragging(true);
    setVisible(true);
  };
  const end = () => {
    if (grab.current === null) return;
    grab.current = null;
    setLabel(null);
    setDragging(false);
    onDragging?.(false);
    window.setTimeout(() => {
      if (grab.current === null) setVisible(false);
    }, HIDE_AFTER_MS);
  };

  return (
    <div ref={track} className={styles.scrubber} data-visible={visible ? "" : undefined} aria-hidden="true">
      <div
        ref={handle}
        className={styles.scrubberHandle}
        data-dragging={dragging ? "" : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => scrollTo(e.clientY)}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M7 9l5-5 5 5M7 15l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {label && <span className={styles.scrubberLabel}>{label}</span>}
      </div>
    </div>
  );
}
