"""Búsqueda de la línea temporal: varias palabras, sin importar tildes ni mayúsculas.

Cada palabra tiene que aparecer en algún sitio (nombre de fichero, descripción, lugar, cámara, álbum,
etiqueta o comentario), así que «playa cadiz 2019» encuentra las de la playa de Cádiz de ese año. Los
años y los meses («agosto») también se comparan con la fecha, y «vídeos» deja solo los vídeos.
"""

from __future__ import annotations

import re
import uuid
from typing import Any

from sqlalchemy import ColumnElement, func, or_, select

from app.db.models import Album, AlbumAsset, Asset, AssetComment, AssetTag, Tag

ACCENTED = "áàäâãåéèëêíìïîóòöôõúùüûñç"
PLAIN = "aaaaaaeeeeiiiiooooouuuunc"
MAX_WORDS = 8

_TABLE = str.maketrans(ACCENTED, PLAIN)
_NOISE = frozenset(
    {"a", "al", "con", "de", "del", "el", "en", "foto", "fotos", "la", "las", "los", "un", "una", "y"}
)
_MONTHS = {
    "enero": 1,
    "febrero": 2,
    "marzo": 3,
    "abril": 4,
    "mayo": 5,
    "junio": 6,
    "julio": 7,
    "agosto": 8,
    "septiembre": 9,
    "octubre": 10,
    "noviembre": 11,
    "diciembre": 12,
}
_YEAR = re.compile(r"(19|20)\d\d")


def fold(value: str) -> str:
    return value.lower().translate(_TABLE)


def words(query: str) -> list[str]:
    found = list(dict.fromkeys(fold(query).split()))
    return ([w for w in found if w not in _NOISE] or found)[:MAX_WORDS]


def _contains(column: Any, word: str) -> ColumnElement[bool]:
    return func.translate(func.lower(column), ACCENTED, PLAIN).contains(word, autoescape=True)


def condition(space_id: uuid.UUID, word: str) -> ColumnElement[bool]:
    options: list[ColumnElement[bool]] = [
        _contains(column, word)
        for column in (
            Asset.original_filename,
            Asset.description,
            Asset.place_name,
            Asset.place_region,
            Asset.camera,
        )
    ]
    options.append(
        Asset.id.in_(
            select(AlbumAsset.asset_id)
            .join(Album, Album.id == AlbumAsset.album_id)
            .where(Album.space_id == space_id, _contains(Album.name, word))
        )
    )
    options.append(
        Asset.id.in_(
            select(AssetTag.asset_id)
            .join(Tag, Tag.id == AssetTag.tag_id)
            .where(Tag.space_id == space_id, _contains(Tag.name, word))
        )
    )
    options.append(Asset.id.in_(select(AssetComment.asset_id).where(_contains(AssetComment.body, word))))
    if _YEAR.fullmatch(word):
        options.append(func.extract("year", Asset.taken_at_local) == int(word))
    if word in ("video", "videos"):
        options.append(Asset.kind == "video")
    if word in _MONTHS:
        options.append(func.extract("month", Asset.taken_at_local) == _MONTHS[word])
    return or_(*options)
