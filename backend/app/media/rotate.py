"""Girar una foto sin tocar el original.

Se gira lo que se enseña (la vista previa y la miniatura, que ya son nuestras), no el fichero que subió
nadie. Cada giro se guarda junto al derivado del que sale, porque el mismo original puede estar en dos
espacios y girado solo en uno.
"""

from __future__ import annotations

import uuid
from pathlib import Path

from app.db.models import Asset
from app.media.process import _vips, compute_thumbhash


def rotated(base: Path, degrees: int) -> Path:
    """El derivado con ese giro; se crea la primera vez que hace falta."""
    if degrees == 0 or not base.is_file():
        return base
    target = base.with_name(f"{base.stem}-{degrees}{base.suffix}")
    # Si el derivado se ha vuelto a generar, el giro que había ya no vale.
    if target.is_file() and target.stat().st_mtime_ns >= base.stat().st_mtime_ns:
        return target
    tmp = base.with_name(f".{uuid.uuid4().hex}{base.suffix}")  # dos peticiones a la vez no se pisan
    try:
        image = _vips().Image.new_from_file(str(base)).rot(f"d{degrees}")
        image.webpsave(str(tmp), Q=85, strip=True)
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)
    return target


def turn(asset: Asset, out_dir: Path, degrees: int) -> None:
    """Suma un giro al que ya tenía la foto."""
    asset.rotation = ((asset.rotation or 0) + degrees) % 360
    if degrees in (90, 270):
        asset.width, asset.height = asset.height, asset.width
    asset.thumbhash = compute_thumbhash(
        _vips().Image.new_from_file(str(rotated(out_dir / "thumb.webp", asset.rotation)))
    )
