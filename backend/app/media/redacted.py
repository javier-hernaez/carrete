"""Lo que Android borra de una foto o un vídeo cuando la app no tiene permiso para ver dónde se hizo.

No quita los datos: pone a cero esos bytes al leer el fichero. El tamaño y todo lo demás quedan igual, así
que la copia sin ubicación se reconoce con certeza comparándola con la entera.
"""

from __future__ import annotations

import re
from pathlib import Path

CHUNK = 64 * 1024
DRAFT_BYTES = 4096  # las coordenadas van justo después de la cabecera

_POSITION = re.compile(rb"\xa9xyz.{4}([+-]\d{1,2}\.\d+)([+-]\d{1,3}\.\d+)", re.DOTALL)


def fuller(a: Path, b: Path) -> Path | None:
    """Si uno de los dos es el otro con bytes puestos a cero, devuelve el entero. Si no, None."""
    a_has_more = b_has_more = False
    with a.open("rb") as fa, b.open("rb") as fb:
        while True:
            left, right = fa.read(CHUNK), fb.read(CHUNK)
            if len(left) != len(right):
                return None
            if not left:
                break
            if left == right:
                continue
            for x, y in zip(left, right, strict=True):
                if x == y:
                    continue
                a_has_more = a_has_more or y == 0
                b_has_more = b_has_more or x == 0
                if (x and y) or (a_has_more and b_has_more):
                    return None
    if a_has_more:
        return a
    return b if b_has_more else None


def draft_position(video: Path) -> tuple[float, float] | None:
    """Coordenadas que quedan en el borrador de la cabecera de un vídeo.

    El grabador de Android reserva sitio al principio para la cabecera y, si al final no cabe, la escribe
    detrás y deja el borrador marcado como espacio libre. Al quitar la ubicación solo se mira la buena.
    """
    with video.open("rb") as f:
        end = f.seek(0, 2)
        start = 0
        while start + 8 <= end:
            f.seek(start)
            head = f.read(8)
            size, kind = int.from_bytes(head[:4], "big"), head[4:]
            if kind not in (b"ftyp", b"free") or size < 8:
                return None
            if kind == b"free":
                draft = f.read(min(size - 8, DRAFT_BYTES))
                found = _POSITION.search(draft) if b"mvhd" in draft[:16] else None
                if found:
                    lat, lon = float(found[1]), float(found[2])
                    valid = abs(lat) <= 90 and abs(lon) <= 180 and (lat, lon) != (0, 0)
                    return (lat, lon) if valid else None
            start += size
    return None
