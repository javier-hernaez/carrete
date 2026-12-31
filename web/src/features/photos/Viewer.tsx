import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

import type { AssetItem } from "../../api/client";
import { useBackHandler } from "../../app/back";
import { useDarkBars } from "../../app/theme";
import { useWakeLock } from "../../app/useWakeLock";
import { Icon } from "../../design-system/components/Icon";
import { IconButton } from "../../design-system/components/IconButton";
import { canShareMedia, shareMedia } from "../share/shareMedia";
import { dayKey, formatDay } from "./format";
import { InfoPanel } from "./InfoPanel";
import { privateSource, type MediaSource } from "./source";
import { useSwipe } from "./useSwipe";
import styles from "./viewer.module.css";

interface ViewerProps {
  /** Puede tener huecos aún sin cargar (la línea temporal entera): ahí no se avanza. */
  items: ReadonlyArray<AssetItem | undefined>;
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Botones extra (vale, descartar, álbum…) que añaden Revisar y la selección. */
  actions?: (asset: AssetItem) => ReactNode;
  onKey?: (e: KeyboardEvent, asset: AssetItem) => boolean;
  hideNav?: boolean;
  source?: MediaSource;
  /** Sin panel de información ni comentarios (enlaces públicos). */
  hideInfo?: boolean;
  /** Empezar directamente con el pase de fotos. */
  autoPlay?: boolean;
}

/** Lo que dura cada foto en el pase. */
const SLIDE_MS = 5000;

const MAX_ZOOM = 6;

/**
 * Espacio sobre un botón, un enlace o un vídeo con el foco es suyo. Menos en el de cerrar, que lo tiene
 * nada más abrir: ahí se espera el pase, no que se cierre la foto.
 */
function ownsSpace(target: EventTarget | null, close: Element | null) {
  return target instanceof Element && target !== close && !!target.closest("button, a, video");
}

/** Visor a pantalla completa. Siempre oscuro. */
export function Viewer({
  items,
  index,
  onIndex,
  onClose,
  actions,
  onKey,
  hideNav,
  source = privateSource,
  hideInfo = false,
  autoPlay = false,
}: ViewerProps) {
  const asset = items[index];
  const [info, setInfo] = useState(false);
  const [playing, setPlaying] = useState(autoPlay);
  // Un toque deja solo la foto y otro devuelve los botones, como en la galería del móvil.
  const [bare, setBare] = useState(false);
  const tapTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(tapTimer.current), []);
  useWakeLock(playing);
  useDarkBars();
  useBackHandler(() => (playing ? setPlaying(false) : setInfo(false)), playing || info);
  // El zoom pertenece a una foto concreta: al cambiar de foto vuelve a 1 sin efectos extra.
  const [zoomState, setZoomState] = useState({ index, scale: 1, x: 0, y: 0 });
  const zoom = zoomState.index === index ? zoomState : { index, scale: 1, x: 0, y: 0 };
  const setZoom = (
    next:
      | { scale: number; x: number; y: number }
      | ((z: { scale: number; x: number; y: number }) => { scale: number; x: number; y: number }),
  ) => {
    setZoomState((current) => {
      const base = current.index === index ? current : { index, scale: 1, x: 0, y: 0 };
      const value = typeof next === "function" ? next(base) : next;
      return { index, scale: value.scale, x: value.x, y: value.y };
    });
  };
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startX: number;
    startY: number;
    dist: number;
    scale: number;
    panX: number;
    panY: number;
    /** Ha habido dos dedos: al levantarlos no se toma por un arrastre ni por un toque. */
    pinched: boolean;
  } | null>(null);
  const [moving, setMoving] = useState(false);
  const media = useRef<HTMLImageElement>(null);
  const lastTap = useRef(0);
  const closeRef = useRef<HTMLButtonElement>(null);

  const go = useCallback(
    (delta: number) => {
      const next = index + delta;
      if (next >= 0 && next < items.length) onIndex(next);
    },
    [index, items.length, onIndex],
  );

  const canGo = (delta: number) => !hideNav && !!items[index + delta];
  const { root, strip, ...swipe } = useSwipe({
    index,
    canGo,
    onGo: go,
    onClose: () => (playing ? setPlaying(false) : onClose()),
  });

  useEffect(() => {
    closeRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Al empezar el pase se esconden los botones: el foco va al de pararlo, y al parar vuelve.
  const stopRef = useRef<HTMLButtonElement>(null);
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (playing) stopRef.current?.focus();
    else if (wasPlaying.current) closeRef.current?.focus();
    wasPlaying.current = playing;
  }, [playing]);

  const last = index >= items.length - 1;
  const advance = useCallback(() => {
    if (last) setPlaying(false);
    else go(1);
  }, [last, go]);

  // Pase de fotos: pantalla completa si el navegador deja, y al salir de ella se para.
  useEffect(() => {
    if (!playing) return;
    if (document.fullscreenEnabled && !document.fullscreenElement)
      void document.documentElement.requestFullscreen().catch(() => undefined);
    const onChange = () => {
      if (!document.fullscreenElement) setPlaying(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [playing]);

  const isVideo = asset?.kind === "video" && (source.videoReady?.(asset.id) ?? true);
  // Los vídeos pasan al terminar. Con intervalo y no con un solo aviso: si la siguiente aún no ha
  // llegado, se vuelve a intentar.
  useEffect(() => {
    if (!playing || isVideo) return;
    const timer = window.setInterval(advance, SLIDE_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [playing, isVideo, advance]);

  // Precarga las vistas previas vecinas para que pasar de foto no tenga esperas.
  useEffect(() => {
    for (const d of [1, -1, 2]) {
      const n = items[index + d];
      if (n && n.processing_state === "ready") new Image().src = source.preview(n);
    }
  }, [index, items, source]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        !asset ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        // Con un diálogo encima (álbum, etiquetas, atajos), las teclas son suyas.
        (e.target instanceof Element && e.target.closest("input, textarea, select, dialog"))
      )
        return;
      if (onKey?.(e, asset)) {
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        if (playing) setPlaying(false);
        else onClose();
      } else if (e.key === " " && !hideNav && (playing || !ownsSpace(e.target, closeRef.current))) {
        setPlaying((v) => !v);
      } else if (e.key === "ArrowRight" && !hideNav) go(1);
      else if (e.key === "ArrowLeft" && !hideNav) go(-1);
      else if (e.key.toLowerCase() === "i" && !hideInfo) setInfo((v) => !v);
      else if (e.key.toLowerCase() === "d")
        document.querySelector<HTMLAnchorElement>("[data-download]")?.click();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
    };
  }, [asset, go, onClose, onKey, hideNav, hideInfo, playing]);

  if (!asset) return null;

  /** Con zoom, la foto no se puede sacar de la pantalla: como mucho, hasta su borde. */
  const within = (scale: number, x: number, y: number) => {
    const image = media.current;
    const stage = strip.current;
    if (scale === 1 || !image || !stage) return { scale, x: 0, y: 0 };
    const limitX = Math.max(0, (image.offsetWidth * scale - stage.clientWidth) / 2);
    const limitY = Math.max(0, (image.offsetHeight * scale - stage.clientHeight) / 2);
    return {
      scale,
      x: Math.min(limitX, Math.max(-limitX, x)),
      y: Math.min(limitY, Math.max(-limitY, y)),
    };
  };
  /** Amplía dejando quieto lo que hay bajo el dedo (o el ratón), que es lo que se quiere ver. */
  const zoomAt = (scale: number, clientX: number, clientY: number) => {
    const box = strip.current?.getBoundingClientRect();
    const px = box ? clientX - box.left - box.width / 2 : 0;
    const py = box ? clientY - box.top - box.height / 2 : 0;
    const ratio = scale / zoom.scale;
    setZoom(within(scale, px - (px - zoom.x) * ratio, py - (py - zoom.y) * ratio));
  };

  const onPointerDown = (e: PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [one, two] = [...pointers.current.values()];
    const pinched = !!one && !!two;
    gesture.current = {
      startX: pinched ? (one.x + two.x) / 2 : e.clientX,
      startY: pinched ? (one.y + two.y) / 2 : e.clientY,
      dist: pinched ? Math.hypot(one.x - two.x, one.y - two.y) : 0,
      scale: zoom.scale,
      panX: zoom.x,
      panY: zoom.y,
      pinched,
    };
    if (pinched) swipe.cancel();
    else if (zoom.scale === 1) swipe.grab(e.clientX, e.clientY);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [one, two] = [...pointers.current.values()];
    const g = gesture.current;
    if (one && two && g.dist && asset.kind !== "video") {
      const scale = Math.min(
        MAX_ZOOM,
        Math.max(1, (g.scale * Math.hypot(one.x - two.x, one.y - two.y)) / g.dist),
      );
      const box = strip.current?.getBoundingClientRect();
      const centre = {
        x: (box?.left ?? 0) + (box?.width ?? 0) / 2,
        y: (box?.top ?? 0) + (box?.height ?? 0) / 2,
      };
      const ratio = scale / g.scale;
      // El punto que había entre los dos dedos sigue entre ellos.
      setZoom(
        within(
          scale,
          (one.x + two.x) / 2 - centre.x - (g.startX - centre.x - g.panX) * ratio,
          (one.y + two.y) / 2 - centre.y - (g.startY - centre.y - g.panY) * ratio,
        ),
      );
      setMoving(true);
    } else if (g.pinched) {
      return;
    } else if (zoom.scale > 1) {
      setZoom(within(zoom.scale, g.panX + e.clientX - g.startX, g.panY + e.clientY - g.startY));
      setMoving(true);
    } else swipe.drag(e.clientX, e.clientY, e.pointerType === "touch");
  };
  const onPointerCancel = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size > 0) return;
    gesture.current = null;
    setMoving(false);
    swipe.cancel();
  };
  const onPointerUp = (e: PointerEvent) => {
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (!g) return;
    const [rest] = [...pointers.current.values()];
    if (rest) {
      // Queda un dedo tras pellizcar: con él se sigue moviendo la foto ampliada.
      gesture.current = {
        ...g,
        startX: rest.x,
        startY: rest.y,
        dist: 0,
        panX: zoom.x,
        panY: zoom.y,
        pinched: zoom.scale === 1,
      };
      return;
    }
    gesture.current = null;
    setMoving(false);
    // Arrastrar hacia abajo cierra, como en la galería del móvil. Con el ratón no: ahí se arrastra sin
    // querer al hacer clic.
    if (zoom.scale === 1 && swipe.release(e.clientX, e.clientY, e.pointerType === "touch")) return;
    if (g.pinched) return;
    if (Math.abs(e.clientX - g.startX) < 10 && Math.abs(e.clientY - g.startY) < 10) {
      if (playing) {
        setPlaying(false);
        return;
      }
      const now = Date.now();
      window.clearTimeout(tapTimer.current);
      if (now - lastTap.current < 300 && asset.kind !== "video") {
        if (zoom.scale > 1) setZoom({ scale: 1, x: 0, y: 0 });
        else zoomAt(2.5, e.clientX, e.clientY);
        lastTap.current = 0;
      } else {
        lastTap.current = now;
        // Se espera por si es un doble toque. En un vídeo el toque es de sus mandos.
        if (e.pointerType === "touch" && asset.kind !== "video")
          tapTimer.current = window.setTimeout(() => setBare((v) => !v), 300);
      }
    }
  };
  // Las de los lados asoman al deslizar. En el pase no hacen falta.
  const beside = playing ? [] : ([-1, 1] as const).filter(canGo);

  return (
    <div
      ref={root}
      className={styles.viewer}
      role="dialog"
      aria-modal="true"
      aria-label="Visor de fotos"
      data-fullscreen=""
      data-playing={playing ? "" : undefined}
      data-info={info && !hideInfo && !playing ? "" : undefined}
      data-bare={bare && !info ? "" : undefined}
    >
      <div className={styles.toolbar}>
        <button
          ref={closeRef}
          type="button"
          className={styles.tool}
          onClick={onClose}
          aria-label="Cerrar (Esc)"
        >
          <Icon name="back" className={styles.backIcon} />
          <Icon name="close" className={styles.closeIcon} />
        </button>
        <div className={styles.position}>
          <span className={styles.when}>{formatDay(dayKey(asset.taken_at))}</span>
          <span>
            {index + 1} de {items.length}
          </span>
        </div>
        <div className={styles.toolGroup}>
          {!hideNav && items.length > 1 && (
            <IconButton icon="play" label="Pase de fotos (Espacio)" onClick={() => setPlaying(true)} />
          )}
          {source === privateSource && canShareMedia() && (
            <IconButton
              icon="share"
              label="Compartir con otra app"
              onClick={() => void shareMedia([asset])}
            />
          )}
          {source.original && (
            <a
              className={styles.tool}
              href={source.original(asset.id)}
              download
              aria-label="Descargar el original"
              title="Descargar el original (D)"
              data-download=""
            >
              <Icon name="export" />
            </a>
          )}
          {!hideInfo && (
            <IconButton
              icon="info"
              onClick={() => setInfo((v) => !v)}
              aria-pressed={info}
              label={
                asset.comments
                  ? `Información y ${asset.comments} ${asset.comments === 1 ? "comentario" : "comentarios"} (I)`
                  : "Información (I)"
              }
              badge={asset.comments}
            />
          )}
        </div>
      </div>

      <div
        className={styles.stage}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onWheel={(e) => {
          if (asset.kind === "video") return;
          const scale = Math.min(MAX_ZOOM, Math.max(1, zoom.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
          zoomAt(scale, e.clientX, e.clientY);
        }}
      >
        <div ref={strip} className={styles.strip}>
          <div key={asset.id} className={styles.slide}>
            {asset.kind === "video" && !isVideo ? (
              <p className={styles.processing}>Este vídeo se está preparando. Vuelve en unos minutos.</p>
            ) : asset.kind === "video" ? (
              // Vídeos personales: no existen subtítulos que ofrecer.
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <video
                className={styles.media}
                src={source.video(asset.id)}
                poster={asset.processing_state === "ready" ? source.preview(asset) : undefined}
                autoPlay={playing}
                onEnded={() => {
                  if (playing) advance();
                }}
                onError={() => {
                  if (playing) advance();
                }}
                controls
                playsInline
                preload="metadata"
              />
            ) : asset.processing_state === "ready" ? (
              <img
                ref={media}
                className={styles.media}
                src={source.preview(asset)}
                alt=""
                draggable={false}
                data-moving={moving ? "" : undefined}
                style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` }}
              />
            ) : (
              <p className={styles.processing}>
                {asset.processing_state === "failed"
                  ? "No se pudo procesar esta foto. El original está guardado y se puede descargar."
                  : "Procesando…"}
              </p>
            )}
          </div>
          {beside.map((d) => {
            const near = items[index + d];
            return near ? (
              <div key={near.id} className={styles.slide} data-side={d < 0 ? "before" : "after"} aria-hidden>
                {near.processing_state === "ready" && (
                  <img className={styles.media} src={source.preview(near)} alt="" draggable={false} />
                )}
              </div>
            ) : null;
          })}
        </div>
        {!hideNav && index > 0 && (
          <button
            type="button"
            className={`${styles.nav ?? ""} ${styles.prev ?? ""}`}
            onClick={() => go(-1)}
            aria-label="Anterior (←)"
          >
            <Icon name="chevron" size={28} />
          </button>
        )}
        {!hideNav && index < items.length - 1 && (
          <button
            type="button"
            className={`${styles.nav ?? ""} ${styles.next ?? ""}`}
            onClick={() => go(1)}
            aria-label="Siguiente (→)"
          >
            <Icon name="chevron" size={28} />
          </button>
        )}
      </div>

      {actions && !playing && <div className={styles.actions}>{actions(asset)}</div>}
      {info && !hideInfo && !playing && <InfoPanel key={asset.id} asset={asset} />}
      {playing && (
        <button ref={stopRef} type="button" className={styles.stop} onClick={() => setPlaying(false)}>
          Parar el pase
        </button>
      )}
    </div>
  );
}
