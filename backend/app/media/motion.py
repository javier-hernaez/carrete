"""Piezas para dibujar cuadro a cuadro: color, texto que se estira, curvas de movimiento.

Un cuadro es una imagen de libvips de 1080×1920 en RGB. Nada de esto sabe de fotos ni de años.
"""

from __future__ import annotations

import ctypes
import html
import math
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.media.process import _vips

WIDTH, HEIGHT, FPS = 1080, 1920, 30
MARGIN = 60
FONT = Path(__file__).parent.parent / "data" / "TikTokSans.ttf"

Color = tuple[int, int, int]

# Lo que da de sí la fuente: de estrecha a ancha y de fina a negra.
NARROW, WIDE = 75, 150
LIGHT, MEDIUM, BLACK_WEIGHT = 300, 500, 900


# --- Tiempo ----------------------------------------------------------------------------------------------


def phase(n: int, start: int, length: int) -> float:
    """Por dónde va, de 0 a 1, algo que empieza en el cuadro ``start`` y dura ``length``."""
    return min(1.0, max(0.0, (n - start) / length))


def arrive(t: float) -> float:
    """Entra rápido y se posa, sin rebotar."""
    return 1.0 if t >= 1 else 1 - math.pow(2, -10 * t)


def travel(t: float) -> float:
    """Arranca, corre y frena: para lo que va de un sitio a otro."""
    return 8 * t**4 if t < 0.5 else 1 - math.pow(-2 * t + 2, 4) / 2


# --- Lienzo ----------------------------------------------------------------------------------------------


def canvas(color: Color, width: int = WIDTH, height: int = HEIGHT) -> Any:
    black = _vips().Image.black(width, height, bands=3)
    return (black + list(color)).cast("uchar").copy(interpretation="srgb").copy_memory()


def paint(base: Any, mask: Any, fill: Color | Any, x: int, y: int) -> Any:
    """Pone ``fill`` (un color, o una imagen del tamaño de ``base``) donde diga ``mask``."""
    left, top = max(0, x), max(0, y)
    right, bottom = min(base.width, x + mask.width), min(base.height, y + mask.height)
    if right <= left or bottom <= top:
        return base
    size = (right - left, bottom - top)
    seen = mask.crop(left - x, top - y, *size)
    under = base.crop(left, top, *size)
    over = list(fill) if isinstance(fill, tuple) else fill.crop(left, top, *size)
    return base.insert(
        seen.ifthenelse(over, under, blend=True).cast("uchar").copy(interpretation="srgb"), left, top
    )


def block(base: Any, color: Color, x: int, y: int, width: int, height: int) -> Any:
    """Un rectángulo de color plano, recortado a lo que se ve."""
    left, top = max(0, x), max(0, y)
    right, bottom = min(base.width, x + width), min(base.height, y + height)
    if right <= left or bottom <= top:
        return base
    return base.insert(canvas(color, right - left, bottom - top), left, top)


def cover(path: Path, width: int, height: int) -> Any:
    """La foto llenando ese hueco, recortada."""
    return _rgb(
        _vips().Image.thumbnail(str(path), width, height=height, size="both", crop="centre")
    ).copy_memory()


def contain(path: Path, width: int, height: int) -> Any:
    """La foto entera, tan grande como quepa."""
    return _rgb(_vips().Image.thumbnail(str(path), width, height=height, size="both")).copy_memory()


def _rgb(image: Any) -> Any:
    if image.bands in (2, 4):
        image = image.flatten()
    return image if image.bands == 3 else image.colourspace("srgb")


def zoom(image: Any, scale: float, cx: float, cy: float) -> Any:
    """Acerca (o aleja) alrededor de un punto que no se mueve; lo de fuera repite el borde."""
    if scale == 1:
        return image
    return image.affine(
        [scale, 0, 0, scale],
        interpolate=_vips().Interpolate.new("bilinear"),
        oarea=[0, 0, image.width, image.height],
        odx=cx - scale * cx,
        ody=cy - scale * cy,
        extend="copy",
    )


def smear(image: Any, pixels: float) -> Any:
    """El rastro vertical de algo que en un cuadro recorre ``pixels``: sin él, lo rápido va a saltos."""
    length = min(120, int(pixels * 0.5)) // 2 * 2 + 1
    if length < 5:
        return image
    column = _vips().Image.new_from_array([[1]] * length, scale=length)
    return image.conv(column, precision="integer").cast("uchar")


# --- Texto -----------------------------------------------------------------------------------------------


@lru_cache(maxsize=48)
def text(content: str, size: int, weight: int = BLACK_WEIGHT, width: int = 100, room: int = 0) -> Any:
    """Máscara de un texto, ajustada a la tinta. Los nombres los escribe la gente: van sin marcado."""
    options = {"width": room, "wrap": "word-char"} if room else {}
    return (
        _vips()
        .Image.text(
            html.escape(content, quote=False),
            font=f"TikTok Sans {size} @wght={weight},wdth={width}",
            fontfile=str(FONT),
            dpi=72,
            **options,
        )
        .copy_memory()
    )


@lru_cache(maxsize=64)
def fit(content: str, room: int, tallest: int, weight: int = BLACK_WEIGHT) -> tuple[int, int]:
    """Tamaño y anchura de letra con los que ``content`` llena ``room`` sin pasar de ``tallest`` de alto.

    Primero se ensancha la letra, y solo si ni así llega se queda corta: «Mayo» sale muy ancha y
    «Septiembre» estrecha, pero todas ocupan lo mismo.
    """
    probe = 200
    narrow = text(content, probe, weight, NARROW)
    size = int(probe * min(room / narrow.width, tallest / narrow.height))
    wide = NARROW
    for candidate in range(NARROW, WIDE + 1, 5):
        if text(content, size, weight, candidate).width > room:
            break
        wide = candidate
    return size, wide


def forget() -> None:
    """Suelta los textos guardados y devuelve la memoria al sistema: el worker sigue vivo muchos días."""
    text.cache_clear()
    libc = ctypes.CDLL(None)
    if hasattr(libc, "malloc_trim"):  # solo en glibc
        libc.malloc_trim(0)


def number(n: int) -> str:
    """Como se escribe en español: el punto, a partir de cinco cifras."""
    return f"{n:,}".replace(",", ".") if n >= 10_000 else str(n)
