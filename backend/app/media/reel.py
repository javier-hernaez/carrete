"""Vídeo vertical (1080×1920) del resumen del año.

Se dibuja cuadro a cuadro y cada uno se manda a ``ffmpeg`` según sale: la memoria no crece con la duración.
Los planos van uno detrás de otro como al pasar la película en una cámara, y todos duran un número entero de
pulsos a 120 por minuto, para que cuadren con la música que cada cual le ponga. No lleva sonido.

Las fotos se enseñan enteras; solo se recortan donde son textura (el muro, la hoja de contactos y lo que se
ve por dentro de las cifras).
"""

from __future__ import annotations

import math
import subprocess
import tempfile
import threading
from abc import ABC, abstractmethod
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from app.media.motion import (
    BLACK_WEIGHT,
    FPS,
    HEIGHT,
    LIGHT,
    MARGIN,
    MEDIUM,
    NARROW,
    WIDTH,
    Color,
    arrive,
    block,
    canvas,
    contain,
    cover,
    fit,
    forget,
    number,
    paint,
    phase,
    smear,
    text,
    travel,
    zoom,
)
from app.media.process import ONLY_VIDEO, MediaError, _run, _tool, _vips

BEAT = 15  # cuadros por pulso: 120 por minuto
WIND = 11  # lo que tarda en pasar la película
GAP = 12
TIMEOUT = 20 * 60

INK: Color = (21, 21, 23)
WHITE: Color = (245, 245, 246)
BLACK: Color = (0, 0, 0)
YELLOW: Color = (255, 194, 26)  # la caja
RED: Color = (206, 38, 26)  # la luz del cuarto oscuro
GREEN: Color = (10, 92, 62)
LEAF: Color = (92, 158, 124)
PAPER: Color = (244, 244, 245)
SMOKE: Color = (120, 120, 126)

ROOM = WIDTH - 2 * MARGIN


class Scene(ABC):
    """Un plano. ``play`` da tantos cuadros como ``frames``."""

    frames: int
    winds = True  # entra empujando al anterior; si no, por corte

    @abstractmethod
    def play(self) -> Iterator[Any]: ...


# --- Fotos y vídeos --------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Clip:
    video: Path
    start: float


@dataclass(frozen=True)
class Footage:
    """Los cuadros de un trozo de vídeo, ya sacados y a su tamaño."""

    files: tuple[Path, ...]


@dataclass(frozen=True)
class Chapter:
    """El mes que empieza y los álbumes de los que sale lo que se va a ver."""

    month: str
    albums: tuple[str, ...] = ()


@dataclass(frozen=True)
class Shot(Scene):
    """Una foto, dos apaisadas (una encima de otra) o un trozo de vídeo."""

    media: tuple[Path, ...] | Clip | Footage
    beats: int = 2
    caption: str = ""
    chapter: Chapter | None = None

    @property
    def frames(self) -> int:  # type: ignore[override]
        # El rótulo del mes tapa la foto un momento: se le devuelve ese tiempo.
        return (self.beats + (1 if self.chapter else 0)) * BEAT

    def play(self) -> Iterator[Any]:
        sheet = _Sheet(self.chapter) if self.chapter else None
        room = HEIGHT - (sheet.folded if sheet else 0)
        source = self._photos(room) if isinstance(self.media, tuple) else self._video(room)
        caption = None if sheet or not self.caption else text(self.caption, 48, 600)
        for n in range(self.frames):
            frame = next(source)
            if caption is not None:
                frame = _label(frame, caption)
            yield sheet.over(frame, n) if sheet else frame

    def _photos(self, room: int) -> Iterator[Any]:
        assert isinstance(self.media, tuple)
        each = (room - GAP * (len(self.media) - 1)) // len(self.media)
        images = [contain(path, WIDTH, each) for path in self.media]
        top = (room - sum(i.height for i in images) - GAP * (len(images) - 1)) // 2
        spots = []
        for image in images:
            spots.append(((WIDTH - image.width) // 2, top))
            top += image.height + GAP
        base = canvas(BLACK).insert(images[0], *spots[0])
        full = base.insert(images[1], *spots[1]).copy_memory() if len(images) > 1 else base.copy_memory()
        base = base.copy_memory()
        for n in range(self.frames):
            frame = full
            second = arrive(phase(n, BEAT // 2, BEAT)) if len(images) > 1 else 1
            if second < 1:
                x, y = spots[1]
                frame = base.insert(images[1], x, y + round((HEIGHT - y) * (1 - second)))
            # Se acerca despacio y acaba justo entera: nunca se corta por los lados.
            yield zoom(frame, 0.965 + 0.035 * n / max(1, self.frames - 1), WIDTH / 2, room / 2)

    def _video(self, room: int) -> Iterator[Any]:
        assert isinstance(self.media, Footage)  # ``render`` saca antes los cuadros
        black = canvas(BLACK)
        for n in range(self.frames):
            # Si el vídeo se acaba antes, se queda en su última imagen.
            image = contain(self.media.files[min(n, len(self.media.files) - 1)], WIDTH, room)
            yield black.insert(image, (WIDTH - image.width) // 2, (room - image.height) // 2)


def _label(frame: Any, mask: Any) -> Any:
    """La fecha, abajo a la izquierda y con su caja, para que se lea sobre cualquier foto."""
    pad = 18
    height = 48 + 2 * pad
    y = HEIGHT - 190
    frame = block(frame, BLACK, MARGIN - pad, y, mask.width + 2 * pad, height)
    return paint(frame, mask, WHITE, MARGIN, y + (height - mask.height) // 2)


class _Sheet:
    """El mes: ocupa la pantalla, su nombre se estira hasta llenar el ancho y se pliega abajo."""

    def __init__(self, chapter: Chapter) -> None:
        self.month = chapter.month
        self.size, self.wide = fit(chapter.month, ROOM, 330)
        self.name = text(chapter.month, self.size, BLACK_WEIGHT, self.wide)
        names = list(chapter.albums)
        self.albums = text(", ".join(names), 44, 600) if names else None
        while self.albums is not None and self.albums.width > ROOM and len(names) > 1:
            names.pop()
            self.albums = text(", ".join(names), 44, 600)
        if self.albums is not None and self.albums.width > ROOM:
            self.albums = self.albums.crop(0, 0, ROOM, self.albums.height)
        self.folded = 56 + self.name.height + (32 + self.albums.height if self.albums else 0) + 64

    def over(self, frame: Any, n: int) -> Any:
        fold = travel(phase(n, 20, 14))
        top = round((HEIGHT - self.folded) * fold)
        frame = block(frame, YELLOW, 0, top, WIDTH, HEIGHT - top)
        grown = arrive(phase(n, 2, 14))
        name = self.name
        if grown < 1:
            weight = LIGHT + round((BLACK_WEIGHT - LIGHT) * grown)
            name = text(self.month, self.size, weight, NARROW + round((self.wide - NARROW) * grown))
        middle = top + (HEIGHT - top - self.folded) // 2 + 56
        # Las letras crecen desde la línea de abajo, no desde el centro.
        frame = paint(frame, name, INK, MARGIN, middle + self.name.height - name.height)
        if self.albums is not None and fold > 0:
            under = middle + self.name.height + 32
            frame = paint(frame, self.albums, INK, MARGIN, under + round(80 * (1 - fold)))
        return frame


# --- Cifras ----------------------------------------------------------------------------------------------


class _Windows:
    """Un texto enorme por el que se ven pasar las fotos, como por la ventanilla de una cámara."""

    def __init__(self, rows: Sequence[Any], tops: Sequence[int], photos: Sequence[Path]) -> None:
        self.rows, self.tops = rows, tops
        frames = [f for f in (_try_cover(p, WIDTH, 720) for p in photos) if f is not None]
        self.strip = _vips().Image.arrayjoin(frames, across=1).copy_memory() if frames else canvas(INK)
        while self.strip.height < HEIGHT + 720:
            self.strip = self.strip.join(self.strip, "vertical").copy_memory()
        mask = _vips().Image.black(WIDTH, HEIGHT)
        for row, top in zip(rows, tops, strict=True):
            mask = mask.insert(row, MARGIN, top)
        self.mask = mask.copy_memory()
        # El punto más metido en un trazo: por ahí se entra sin que asome el borde.
        soft = self.mask.shrink(20, 20).gaussblur(2.5)
        _, x, y = soft.maxpos()
        self.spot = (x * 20 + 10, y * 20 + 10)

    def through(self, offset: float) -> Any:
        """La tira de fotos, bajando ``offset`` píxeles; al acabarse, vuelve a empezar."""
        y = round(offset) % (self.strip.height - HEIGHT)
        return self.strip.crop(0, y, WIDTH, HEIGHT)


def _try_cover(path: Path, width: int, height: int) -> Any:
    try:
        return cover(path, width, height)
    except _vips().Error:  # una miniatura ilegible no para el vídeo
        return None


@dataclass(frozen=True)
class Opening(Scene):
    """El año, con las fotos pasando por dentro de las cifras; al final se entra por una de ellas.

    Ya empieza entero: el primer cuadro es la miniatura con la que se comparte.
    """

    year: int
    space: str
    photos: tuple[Path, ...]
    frames = 6 * BEAT
    winds = False

    def play(self) -> Iterator[Any]:
        halves = [str(self.year)[:2], str(self.year)[2:]]
        rows = []
        for half in halves:
            size, wide = fit(half, ROOM, 740)
            rows.append(text(half, size, BLACK_WEIGHT, wide))
        tops = [150, 150 + rows[0].height + 50]
        windows = _Windows(rows, tops, self.photos)
        back = canvas(YELLOW)
        name = _one_line(self.space, 64)
        back = paint(back, name, INK, MARGIN, tops[1] + rows[1].height + 70).copy_memory()
        leave = self.frames - 20
        for n in range(self.frames):
            strip = windows.through(1500 * arrive(n / self.frames) + 5 * n)
            yield _look_through(windows, back, strip, phase(n, leave, 20))


def _look_through(windows: _Windows, back: Any, strip: Any, t: float) -> Any:
    if t >= 1:
        return strip
    scale = 60 ** (t**1.7)
    mask = zoom(windows.mask, scale, *windows.spot)
    return mask.ifthenelse(strip, zoom(back, scale, *windows.spot), blend=True).cast("uchar")


def _one_line(content: str, size: int, weight: int = 600, room: int = ROOM) -> Any:
    """Un nombre en una línea: si no cabe, más pequeño y, si aun así no, cortado con puntos suspensivos."""
    mask = text(content, size, weight)
    if mask.width > room:
        mask = _cut(content, max(size * 2 // 3, size * room // mask.width), weight, room)
    return mask


def _cut(content: str, size: int, weight: int, room: int, width: int = 100) -> Any:
    while text(content, size, weight, width).width > room and len(content) > 2:
        content = content[:-2].rstrip(" …") + "…"
    return text(content, size, weight, width)


@dataclass(frozen=True)
class Count(Scene):
    """Cuántas: las propias fotos van llenando la pantalla mientras rueda el contador."""

    total: int
    noun: str
    lines: tuple[str, ...]
    thumbs: tuple[Path, ...]
    frames = 7 * BEAT
    winds = False

    def play(self) -> Iterator[Any]:
        across = next((c for c in (9, 8, 7, 6, 5, 4) if c * -(-HEIGHT * c // WIDTH) <= len(self.thumbs)), 3)
        side = -(-WIDTH // across)
        cells = [c for c in (_try_cover(p, side - 3, side - 3) for p in self.thumbs) if c is not None]
        spots = [(x * side, y * side) for y in range(-(-HEIGHT // side)) for x in range(across)]
        dial = _Dial(self.total)
        lines = [_one_line(self.noun, 120, 800), *(_one_line(line, 72) for line in self.lines)]
        tall = 90 + dial.height + 56 + sum(line.height + 26 for line in lines) + 60
        top = (HEIGHT - tall) // 2
        wall, placed, filled = canvas(YELLOW), 0, 3 * BEAT + 5
        for n in range(self.frames):
            wanted = round(len(spots) * travel(phase(n, 0, filled))) if cells else 0
            for spot in range(placed, wanted):
                wall = wall.insert(cells[spot % len(cells)], *spots[spot])
            if wanted > placed:
                wall, placed = wall.copy_memory(), wanted
            frame = dial.over(block(wall, YELLOW, 0, top, WIDTH, tall), top + 90, phase(n, 0, filled + 6))
            y = top + 90 + dial.height + 56
            for i, line in enumerate(lines):
                shown = arrive(phase(n, 8 if i == 0 else filled + 3 * i, 12))
                if shown > 0:
                    frame = _reveal(frame, line, INK, y, shown)
                y += line.height + 26
            yield frame


def _reveal(frame: Any, line: Any, color: Color, y: int, shown: float) -> Any:
    """Una línea que se descubre de izquierda a derecha."""
    return paint(frame, line.crop(0, 0, max(1, round(line.width * shown)), line.height), color, MARGIN, y)


class _Dial:
    """Contador de ruedas, como el que dice cuántas fotos quedan en el carrete."""

    def __init__(self, total: int) -> None:
        self.shown = number(total)
        size, wide = fit("0" * len(self.shown), ROOM, 330)
        digits = [text(d, size, BLACK_WEIGHT, wide) for d in "0123456789"]
        self.height = max(d.height for d in digits)
        self.cell = max(d.width for d in digits) + 8
        self.step = self.height + 60
        wheel = _vips().Image.black(self.cell, self.step * 11)
        for i in range(11):
            digit = digits[i % 10]
            wheel = wheel.insert(digit, (self.cell - digit.width) // 2, i * self.step)
        self.wheel = wheel.copy_memory()
        self.dot = text(".", size, BLACK_WEIGHT, wide)

    def over(self, frame: Any, y: int, t: float) -> Any:
        x = MARGIN
        last = len(self.shown) - 1
        for i, char in enumerate(self.shown):
            if char == ".":
                frame = paint(frame, self.dot, INK, x, y + self.height - self.dot.height)
                x += self.dot.width + 8
                continue
            # Las unidades dan más vueltas y paran las últimas.
            turns = 10 * (1 + 2 * i) + int(char)
            done = 1 - (1 - min(1.0, t / (0.7 + 0.3 * i / max(1, last)))) ** 3
            at = turns * done % 10
            window = self.wheel.crop(0, round(at * self.step), self.cell, self.height)
            speed = turns * 3 * (1 - done) ** 0.66 / 50 * self.step
            frame = paint(frame, smear(window, speed), INK, x, y)
            x += self.cell
        return frame


@dataclass(frozen=True)
class Months(Scene):
    """Doce columnas; cuando han crecido, se dice cuál ha ganado."""

    counts: tuple[int, ...]
    names: tuple[str, ...]
    frames = 7 * BEAT

    def play(self) -> Iterator[Any]:
        top_month = max(range(12), key=lambda m: self.counts[m])
        most = self.counts[top_month]
        size, wide = fit(self.names[top_month], ROOM, 260)
        ask = _one_line("El mes con más fotos", 72)
        value = text(number(most), 56, 800)
        letters = [text(name[0], 44, 700) for name in self.names]
        gap, floor, tallest = 14, HEIGHT - 190, 1000
        width = (ROOM - 11 * gap) // 12
        back = canvas(GREEN)
        for m, letter in enumerate(letters):
            x = MARGIN + m * (width + gap)
            back = paint(back, letter, WHITE, x + (width - letter.width) // 2, floor + 36)
        back = paint(back, ask, WHITE, MARGIN, 170).copy_memory()
        reveal = 3 * BEAT
        for n in range(self.frames):
            frame = back
            for m, count in enumerate(self.counts):
                tall = round(max(6, tallest * count / most) * arrive(phase(n, 8 + 2 * m, 18)))
                lit = m == top_month and n >= reveal
                x = MARGIN + m * (width + gap)
                frame = block(frame, YELLOW if lit else LEAF, x, floor - tall, width, tall)
            grown = arrive(phase(n, reveal, 14))
            if n >= reveal:
                weight = LIGHT + round((BLACK_WEIGHT - LIGHT) * grown)
                name = text(self.names[top_month], size, weight, NARROW + round((wide - NARROW) * grown))
                frame = paint(frame, name, YELLOW, MARGIN, 270)
                x = MARGIN + top_month * (width + gap) + (width - value.width) // 2
                x = min(max(MARGIN, x), WIDTH - MARGIN - value.width)
                frame = paint(frame, value, YELLOW, x, floor - tallest - 24 - value.height)
            yield frame


@dataclass(frozen=True)
class Hours(Scene):
    """Las veinticuatro horas en redondo, como la rueda de velocidades de una cámara."""

    counts: tuple[int, ...]
    hour: str  # «7»
    part: str  # «de la tarde»
    frames = 6 * BEAT

    def play(self) -> Iterator[Any]:
        vips = _vips()
        side, inner, longest = WIDTH, 285, 240
        best = max(range(24), key=lambda h: self.counts[h])
        # Cada punto sabe a qué distancia y a qué hora está; crecer es comparar con su largo.
        xy = vips.Image.xyz(side, side) - [side / 2 - 0.5, side / 2 - 0.5]
        x, y = xy[0].cast("float"), xy[1].cast("float")
        radius = ((x * x + y * y) ** 0.5).copy_memory()
        # Las 0 arriba y en el sentido del reloj; cada hora ocupa 15 grados.
        turn = ((y.atan2(x) + 90 + 7.5 + 360) % 360).copy_memory()
        hour = (turn / 15).floor().cast("uchar").copy_memory()
        off = ((turn / 15 - hour - 0.5) * math.radians(15) * radius).abs()
        bar = ((radius * math.radians(15) * 0.32 - off + 0.5) * 255).cast("uchar").copy_memory()
        most = max(self.counts)
        lengths = [max(8.0, longest * c / most) for c in self.counts]
        ask = _one_line("La hora con más fotos", 72)
        size, wide = fit(self.hour, 360, 230)
        big, part = text(self.hour, size, BLACK_WEIGHT, wide), text(self.part, 54, 600)
        marks = [(text(str(h), 40, 600), h) for h in (0, 6, 12, 18)]
        top = 480
        back = paint(canvas(BLACK), ask, WHITE, MARGIN, 170)
        for mask, h in marks:
            angle = math.radians(15 * h - 90)
            mx = side / 2 + (inner - 42) * math.cos(angle) - mask.width / 2
            my = top + side / 2 + (inner - 42) * math.sin(angle) - mask.height / 2
            back = paint(back, mask, SMOKE, round(mx), round(my))
        back = back.copy_memory()
        reveal = 3 * BEAT
        for n in range(self.frames):
            grown = [inner + lengths[h] * arrive(phase(n, 6 + h, 14)) for h in range(24)]
            table = vips.Image.new_from_array([[*grown, *[0.0] * 232]]).cast("float")
            reach = hour.maplut(table)
            ring = ((reach - radius + 0.5) * 255).cast("uchar") & ((radius - inner + 0.5) * 255).cast("uchar")
            mask = (ring & bar).copy_memory()
            frame = paint(back, mask, WHITE, 0, top)
            if n >= reveal:
                frame = paint(frame, mask & (hour == best), YELLOW, 0, top)
                shown = arrive(phase(n, reveal, 12))
                left, middle = (WIDTH - big.width) // 2, top + side // 2
                drop = round(40 * (1 - shown))
                visible = (big * shown).cast("uchar")
                frame = paint(frame, visible, YELLOW, left, middle - big.height // 2 - 26 + drop)
                under = middle + big.height // 2 + 4 + drop
                frame = paint(frame, (part * shown).cast("uchar"), WHITE, (WIDTH - part.width) // 2, under)
            yield frame


@dataclass(frozen=True)
class Busiest(Scene):
    """El día con más: su hoja de contactos, con la elegida rodeada a lápiz."""

    day: str  # «15 de agosto»
    count: str  # «84 fotos»
    thumbs: tuple[Path, ...]
    marked: int
    frames = 8 * BEAT

    def play(self) -> Iterator[Any]:
        across, gap = 4, 10
        side = (WIDTH - gap * (across + 1)) // across
        rows = -(-len(self.thumbs) // across)
        sheet = canvas(BLACK, WIDTH, max(1, rows) * (side + gap) + gap)
        for i, path in enumerate(self.thumbs):
            cell = _try_cover(path, side, side)
            if cell is not None:
                sheet = sheet.insert(cell, gap + i % across * (side + gap), gap + i // across * (side + gap))
        sheet = sheet.copy_memory()
        size, wide = fit(self.day, ROOM, 230)
        day, ask = text(self.day, size, BLACK_WEIGHT, wide), _one_line("El día con más fotos", 72)
        count = _one_line(self.count, 72)
        head = 270 + day.height + 44 + count.height + 80
        back = paint(canvas(RED), ask, WHITE, MARGIN, 170)
        back = paint(back, day, WHITE, MARGIN, 270)
        back = paint(back, count, WHITE, MARGIN, 270 + day.height + 44).copy_memory()
        window = HEIGHT - head
        mx = gap + self.marked % across * (side + gap) + side // 2
        my = gap + self.marked // across * (side + gap) + side // 2
        # La hoja pasa hasta dejar la elegida a media altura.
        rest = min(max(0, my - window // 2), max(0, sheet.height - window))
        began, stop = min(0, rest - 700), 4 * BEAT
        pencil = _Pencil(side)
        for n in range(self.frames):
            at = round(began + (rest - began) * travel(phase(n, 0, stop)))
            frame = block(back, BLACK, 0, head, WIDTH, window)
            top = max(0, at)
            tall = min(window + min(0, at), sheet.height - top)
            if tall > 0:
                frame = frame.insert(sheet.crop(0, top, WIDTH, tall), 0, head + max(0, -at))
            if n > stop:
                # Lo demás se apaga para que se vea cuál es
                dim = 0.55 * arrive(phase(n, stop, 16))
                lit = frame.crop(0, head, WIDTH, window)
                left, over = mx - side // 2, my - at - side // 2
                kept = lit.crop(left, max(0, over), side, min(side, window - max(0, over)))
                frame = frame.insert((lit * (1 - dim)).cast("uchar"), 0, head)
                frame = frame.insert(kept, left, head + max(0, over)).copy(interpretation="srgb")
            if n > stop + 4:
                ring = pencil.drawn(travel(phase(n, stop + 4, 16)))
                frame = paint(frame, ring, YELLOW, mx - ring.width // 2, head + my - at - ring.height // 2)
            yield frame


class _Pencil:
    """Una vuelta a mano alzada: no cierra donde empezó ni es redonda del todo."""

    def __init__(self, side: int) -> None:
        self.size = round(side * 1.35)
        self.dots = []
        for i in range(260):
            t = i / 259
            angle = -2.2 + t * 2 * math.pi * 1.13
            reach = side * (0.53 + 0.055 * t + 0.022 * math.sin(3 * angle + 1))
            x = self.size / 2 + reach * 1.05 * math.cos(angle)
            y = self.size / 2 + reach * 0.97 * math.sin(angle)
            self.dots.append((round(x * 2), round(y * 2), 15 + round(4 * math.sin(5 * t + 0.6))))
        self.mask = _vips().Image.black(self.size * 2, self.size * 2).copy_memory()
        self.done = 0

    def drawn(self, t: float) -> Any:
        upto = max(1, round(len(self.dots) * t))
        if upto > self.done:
            # Al doble de tamaño y reducido: así el borde sale limpio.
            for x, y, radius in self.dots[self.done : upto]:
                self.mask = self.mask.draw_circle(255, x, y, radius, fill=True)
            self.done = upto
        return self.mask.shrink(2, 2).cast("uchar")


@dataclass(frozen=True)
class Album:
    name: str
    count: str
    thumb: Path | None


@dataclass(frozen=True)
class Albums(Scene):
    albums: tuple[Album, ...]
    title: str = "Los álbumes"
    frames = 7 * BEAT

    def play(self) -> Iterator[Any]:
        size, wide = fit(self.title, ROOM, 170)
        title = text(self.title, size, BLACK_WEIGHT, wide)
        back = paint(canvas(PAPER), title, INK, MARGIN, 170).copy_memory()
        top = 170 + title.height + 110
        tall = min(330, (HEIGHT - 150 - top) // len(self.albums))
        side = tall - 44
        rows = []
        room = ROOM - side - 40
        # Todos igual: si alguno no cabe, letra más pequeña y más estrecha antes que cortar el nombre.
        looks = ((76, 100), (68, 90), (64, NARROW))
        size, wide = next(
            (o for o in looks if all(text(a.name, o[0], 800, o[1]).width <= room for a in self.albums)),
            looks[-1],
        )
        for album in self.albums:
            row = canvas(PAPER, WIDTH, side)
            thumb = _try_cover(album.thumb, side, side) if album.thumb else None
            row = row.insert(thumb if thumb is not None else canvas(SMOKE, side, side), MARGIN, 0)
            x = MARGIN + side + 40
            name, count = _cut(album.name, size, 800, room, wide), text(album.count, 50, MEDIUM)
            y = (side - name.height - 30 - count.height) // 2
            row = paint(paint(row, name, INK, x, y), count, SMOKE, x, y + name.height + 30)
            rows.append(row.copy_memory())
        for n in range(self.frames):
            frame = back
            for i, row in enumerate(rows):
                y = top + i * tall
                shown = arrive(phase(n, 8 + 4 * i, 16))
                if shown > 0:
                    frame = frame.insert(row, 0, y + round((HEIGHT - y) * (1 - shown)))
            yield frame


@dataclass(frozen=True)
class Closing(Scene):
    """Se sale por donde se entró, y queda el año en una ficha: cada dato, con lo que es debajo."""

    year: int
    space: str
    counts: tuple[tuple[str, str], ...]  # («1234», «fotos»), en una fila
    facts: tuple[tuple[str, str], ...]  # («Agosto», «el mes con más fotos»), una debajo de otra
    photos: tuple[Path, ...]
    frames = 10 * BEAT
    winds = False

    def play(self) -> Iterator[Any]:
        size, wide = fit(str(self.year), ROOM, 560)
        row = text(str(self.year), size, BLACK_WEIGHT, wide)
        windows = _Windows([row], [150], self.photos)
        name = _one_line(self.space, 64)
        still = paint(canvas(YELLOW), name, INK, MARGIN, HEIGHT - 130 - name.height).copy_memory()
        y = 150 + row.height + 90
        column = ROOM // max(1, len(self.counts))
        size = 130
        while size > 60 and any(text(v, size, BLACK_WEIGHT).width > column - 60 for v, _ in self.counts):
            size -= 6
        steps: list[list[tuple[Any, int, int]]] = [[]]
        for i, (value, what) in enumerate(self.counts):
            big, small = text(value, size, BLACK_WEIGHT), text(what, 48, 600)
            steps[0] += [(big, MARGIN + i * column, y), (small, MARGIN + i * column, y + round(size * 0.95))]
        y += size + 130
        pitch = min(215, (HEIGHT - 170 - name.height - y) // max(1, len(self.facts)))
        for value, what in self.facts:
            big, small = _one_line(value, 104, 800), text(what, 48, 600)
            steps.append([(big, MARGIN, y), (small, MARGIN, y + 106)])
            y += pitch
        for n in range(self.frames):
            strip = windows.through(500 + 3 * n)
            frame = _look_through(windows, still, strip, 1 - phase(n, 6, 22))
            for i, step in enumerate(steps):
                shown = arrive(phase(n, 28 + 7 * i, 14))
                for mask, x, top in step if shown > 0 else []:
                    seen = mask.crop(0, 0, max(1, round(mask.width * shown)), mask.height)
                    frame = paint(frame, seen, INK, x, top)
            yield frame


# --- Montaje ---------------------------------------------------------------------------------------------


def seconds_of(scenes: Sequence[Scene]) -> float:
    return sum(scene.frames for scene in scenes) / FPS


def frames_of(scenes: Sequence[Scene]) -> Iterator[Any]:
    """Todos los cuadros seguidos, con el paso de la película entre plano y plano."""
    last = None
    for scene in scenes:
        image = None
        for n, image in enumerate(scene.play()):
            if scene.winds and last is not None and n < WIND:
                image = _wind(last, image, n)  # noqa: PLW2901
            yield image
        last = image.copy_memory() if image is not None else None


def _wind(last: Any, coming: Any, n: int) -> Any:
    way = HEIGHT + GAP
    at, before = (round(way * travel((n + k) / WIND)) for k in (1, 0))
    frame = canvas(BLACK).insert(last, 0, -at).insert(coming, 0, way - at)
    return smear(frame.copy_memory(), at - before)


_ENCODE = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20"]
_ENCODE += ["-profile:v", "high", "-level", "4.1"]
# Mirar menos cuadros por delante: cada uno en espera son 3 MB, y el worker tiene 1 GB para todo.
_ENCODE += ["-rc-lookahead", "10"]
_ENCODE += ["-pix_fmt", "yuv420p", "-g", str(2 * FPS), "-colorspace", "bt709", "-color_primaries", "bt709"]
_ENCODE += ["-color_trc", "bt709", "-color_range", "tv", "-threads", "2", "-movflags", "+faststart"]


def _unroll(scene: Scene, folder: Path) -> Scene:
    """Saca los cuadros de un trozo de vídeo antes de montar: descodificar 4K mientras se codifica el
    resultado no cabe en la memoria del worker."""
    if not isinstance(scene, Shot) or not isinstance(scene.media, Clip):
        return scene
    folder.mkdir()
    source = ["-ss", f"{scene.media.start:.2f}", "-threads", "2", *ONLY_VIDEO, "-i", str(scene.media.video)]
    look = f"fps={FPS},scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease:out_range=full"
    out = ["-map", "0:v:0", "-an", "-vf", look, "-frames:v", str(scene.frames), "-pix_fmt", "yuvj420p"]
    out += ["-q:v", "2", "-threads", "2", "-f", "image2", str(folder / "%04d.jpg")]
    _run([_tool("ffmpeg"), "-v", "error", "-filter_threads", "1", *source, *out])
    files = tuple(sorted(folder.iterdir()))
    if not files:
        raise MediaError("El vídeo no tiene imágenes en ese trozo")
    return replace(scene, media=Footage(files))


def render(scenes: Sequence[Scene], target: Path) -> int:
    """Monta el vídeo y devuelve lo que dura, en milisegundos."""
    if not scenes:
        raise MediaError("No hay nada con lo que hacer el vídeo")
    target.parent.mkdir(parents=True, exist_ok=True)
    # Junto al destino y no en /tmp, que en producción es memoria.
    with tempfile.TemporaryDirectory(prefix=".montaje-", dir=target.parent) as folder:
        draft = Path(folder) / "video.mp4"
        scenes = [_unroll(scene, Path(folder) / str(n)) for n, scene in enumerate(scenes)]
        source = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "-"]
        look = ["-vf", "scale=out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p"]
        args = [
            _tool("ffmpeg"),
            "-v",
            "error",
            "-filter_threads",
            "1",
            *source,
            *look,
            *_ENCODE,
            "-y",
            str(draft),
        ]
        with (
            tempfile.TemporaryFile() as errors,
            subprocess.Popen(  # noqa: S603  # argumentos sin shell; la ruta del fichero es nuestra
                [_tool("nice"), "-n", "10", *args], stdin=subprocess.PIPE, stderr=errors
            ) as process,
        ):
            watchdog = threading.Timer(TIMEOUT, process.kill)
            watchdog.start()
            try:
                assert process.stdin is not None
                for frame in frames_of(scenes):
                    process.stdin.write(frame.write_to_memory())
                process.stdin.close()
                broken = process.wait() != 0
            except BrokenPipeError:
                broken = True
            finally:
                watchdog.cancel()
                process.kill()
                forget()
            if broken:
                errors.seek(0)
                raise MediaError(f"ffmpeg falló: {errors.read().decode(errors='replace')[-300:]}")
        draft.replace(target)
    return round(seconds_of(scenes) * 1000)
