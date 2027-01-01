"""Ficheros como los que entrega Android a una app con y sin permiso para ver la ubicación."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from tests.media_files import make_video


def without_gps(source: Path, target: Path) -> Path:
    """Lo que lee de ese JPEG una app sin permiso para la ubicación: los datos del GPS, a cero."""
    data = bytearray(source.read_bytes())
    tiff = data.index(b"Exif\0\0") + 6
    order: Literal["little", "big"] = "little" if data[tiff : tiff + 2] == b"II" else "big"

    def number(at: int, size: int) -> int:
        return int.from_bytes(data[at : at + size], order)

    def entries(ifd: int) -> list[int]:
        return [ifd + 2 + 12 * i for i in range(number(ifd, 2))]

    main = entries(tiff + number(tiff + 4, 4))
    gps = next(tiff + number(e + 8, 4) for e in main if number(e, 2) == 0x8825)
    sizes = {1: 1, 2: 1, 5: 8}  # BYTE, ASCII y RATIONAL
    for entry in entries(gps):
        length = sizes[number(entry + 2, 2)] * number(entry + 4, 4)
        at = entry + 8 if length <= 4 else tiff + number(entry + 8, 4)
        data[at : at + length] = bytes(length)
    target.write_bytes(data)
    return target


def android_video(path: Path, position: str, *, allowed: bool) -> Path:
    """Como los graba Android: un borrador de la cabecera al principio y la buena detrás. Sin permiso
    (``allowed``), la ubicación de la buena llega a cero."""
    data = make_video(path).read_bytes()
    place = b"\xa9xyz" + len(position).to_bytes(2, "big") + b"\x15\xc7" + position.encode()
    place = (len(place) + 4).to_bytes(4, "big") + place
    udta = (len(place) + 8).to_bytes(4, "big") + b"udta" + place
    draft = b"\0\0\0lmvhd" + bytes(100) + udta
    draft = (len(draft) + 8).to_bytes(4, "big") + b"free" + draft
    start, moov = int.from_bytes(data[:4], "big"), data.index(b"moov") - 4
    body = bytearray(data[moov:])
    at = 0
    while (at := body.find(b"stco", at)) != -1:  # lo que hay detrás del borrador se ha movido
        for i in range(int.from_bytes(body[at + 8 : at + 12], "big")):
            entry = slice(at + 12 + 4 * i, at + 16 + 4 * i)
            body[entry] = (int.from_bytes(body[entry], "big") + len(draft)).to_bytes(4, "big")
        at += 4
    body += udta if allowed else udta[:8] + bytes(len(place))
    body[:4] = len(body).to_bytes(4, "big")
    path.write_bytes(data[:start] + draft + data[start:moov] + body)
    return path
