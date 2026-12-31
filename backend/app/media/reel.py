"""Vídeo vertical (1080×1920) del resumen del año.

Cada pantalla es un trozo de vídeo aparte, todos con los mismos ajustes, y al final se unen sin volver a
codificar: así la memoria no crece con la duración. Las fotos se enseñan enteras: las verticales, de una en
una; las apaisadas, de dos en dos. Sin sonido: la música la pone cada cual donde lo comparta.
"""

from __future__ import annotations

import html
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.media.process import ONLY_VIDEO, MediaError, _run, _tool, _vips

WIDTH, HEIGHT, FPS = 1080, 1920, 30
STILL_SECONDS = 1.6
CARD_SECONDS = 1.6
CLIP_SECONDS = 3.0
MARGIN = 84
GAP = 12
FONT = Path(__file__).parent.parent / "data" / "TikTokSans.ttf"

INK = (21, 21, 23)
YELLOW = (255, 194, 26)
WHITE = (245, 245, 246)
BLACK = (0, 0, 0)

Color = tuple[int, int, int]


@dataclass(frozen=True)
class Card:
    """Pantalla de texto: un titular grande y, debajo, líneas pequeñas."""

    title: str
    lines: tuple[str, ...] = ()
    accent: bool = False


@dataclass(frozen=True)
class Stills:
    """Una foto vertical o hasta dos apaisadas, una encima de otra."""

    images: tuple[Path, ...]


@dataclass(frozen=True)
class Clip:
    video: Path
    start: float
    seconds: float


Scene = Card | Stills | Clip


def seconds_of(scene: Scene) -> float:
    if isinstance(scene, Clip):
        return scene.seconds
    return CARD_SECONDS if isinstance(scene, Card) else STILL_SECONDS


def render(scenes: list[Scene], target: Path) -> int:
    """Monta el vídeo y devuelve lo que dura, en milisegundos."""
    if not scenes:
        raise MediaError("No hay nada con lo que hacer el vídeo")
    target.parent.mkdir(parents=True, exist_ok=True)
    # Junto al destino y no en /tmp, que en producción es memoria.
    with tempfile.TemporaryDirectory(prefix=".montaje-", dir=target.parent) as folder:
        work = Path(folder)
        parts = []
        for number, scene in enumerate(scenes):
            part = work / f"{number:03d}.mp4"
            if isinstance(scene, Clip):
                _encode_clip(scene, part)
            else:
                frame = work / "frame.png"
                image = _card(scene) if isinstance(scene, Card) else _stills(scene)
                image.pngsave(str(frame), compression=1)
                _encode_still(frame, seconds_of(scene), part)
            parts.append(part)
        joined = work / "joined.mp4"
        listing = work / "parts.txt"
        listing.write_text("".join(f"file '{p.name}'\n" for p in parts))
        source = ["-protocol_whitelist", "file", "-f", "concat", "-i", str(listing)]
        _run([_tool("ffmpeg"), "-v", "error", *source, "-c", "copy", "-movflags", "+faststart", str(joined)])
        joined.replace(target)
    return round(sum(seconds_of(s) for s in scenes) * 1000)


# --- Pantallas -----------------------------------------------------------------------------------------


def _canvas(color: Color) -> Any:
    vips = _vips()
    return (vips.Image.black(WIDTH, HEIGHT, bands=3) + list(color)).cast("uchar").copy(interpretation="srgb")


def _text(content: str, size: int, color: Color, *, heavy: bool = False) -> Any:
    """Texto como imagen con transparencia. Los nombres los escribe la gente: van sin marcado."""
    vips = _vips()
    mask = vips.Image.text(
        html.escape(content, quote=False),
        font=f"TikTok Sans {'ExtraBold' if heavy else 'Medium'} {size}",
        fontfile=str(FONT),
        width=WIDTH - 2 * MARGIN,
        dpi=72,
        wrap="word-char",
    )
    return mask.new_from_image(list(color)).copy(interpretation="srgb").bandjoin(mask).cast("uchar")


def _card(card: Card) -> Any:
    canvas = _canvas(YELLOW if card.accent else BLACK)
    ink, soft = (INK, INK) if card.accent else (WHITE, (178, 178, 185))
    size = 300 if len(card.title) <= 5 else 170 if len(card.title) <= 11 else 110
    blocks = [_text(card.title, size, ink, heavy=True)]
    blocks += [_text(line, 52, soft) for line in card.lines if line.strip()]
    gaps = [48 if n == 0 else 26 for n in range(len(blocks) - 1)]
    y = (HEIGHT - sum(b.height for b in blocks) - sum(gaps)) // 2
    for block, gap in zip(blocks, [*gaps, 0], strict=True):
        canvas = canvas.composite2(block, "over", x=MARGIN, y=max(0, y)).flatten()
        y += block.height + gap
    return canvas


def _stills(scene: Stills) -> Any:
    vips = _vips()
    room = (HEIGHT - GAP * (len(scene.images) - 1)) // len(scene.images)
    images = []
    for path in scene.images:
        image = vips.Image.thumbnail(str(path), WIDTH, height=room, size="both")
        if image.bands in (2, 4):
            image = image.flatten()
        images.append(image if image.bands == 3 else image.colourspace("srgb"))
    canvas = _canvas(BLACK)
    y = (HEIGHT - sum(i.height for i in images) - GAP * (len(images) - 1)) // 2
    for image in images:
        canvas = canvas.insert(image, (WIDTH - image.width) // 2, y)
        y += image.height + GAP
    return canvas


# --- Codificación --------------------------------------------------------------------------------------

# Los mismos en todos los trozos: si cambiara uno, al unirlos sin recodificar no se vería bien.
_ENCODE = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20"]
_ENCODE += ["-profile:v", "high", "-level", "4.1"]
_ENCODE += ["-pix_fmt", "yuv420p", "-r", str(FPS), "-g", str(FPS), "-video_track_timescale", "30000"]
_ENCODE += ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
_ENCODE += ["-map_metadata", "-1", "-threads", "2", "-y"]


def _encode_still(frame: Path, seconds: float, target: Path) -> None:
    source = ["-protocol_whitelist", "file", "-loop", "1", "-framerate", str(FPS), "-f", "image2"]
    look = "scale=out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p"
    cut = ["-frames:v", str(round(seconds * FPS))]
    _run(
        [_tool("ffmpeg"), "-v", "error", *source, "-i", str(frame), "-vf", look, *cut, *_ENCODE, str(target)]
    )


def _encode_clip(clip: Clip, target: Path) -> None:
    source = ["-ss", f"{clip.start:.2f}", *ONLY_VIDEO, "-i", str(clip.video), "-map", "0:v:0"]
    look = (
        f"fps={FPS},scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease:out_color_matrix=bt709:out_range=tv,"
        f"pad={WIDTH}:{HEIGHT}:(ow-iw)/2:(oh-ih)/2,setsar=1,"
        # Si el vídeo se acaba antes, se queda en su última imagen: el trozo dura siempre lo previsto.
        f"tpad=stop_mode=clone:stop_duration={clip.seconds:.2f},format=yuv420p"
    )
    cut = ["-frames:v", str(round(clip.seconds * FPS))]
    _run([_tool("ffmpeg"), "-v", "error", *source, "-vf", look, *cut, *_ENCODE, str(target)])
