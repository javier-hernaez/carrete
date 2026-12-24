"""«Tal día como hoy»: fotos de este mismo día en años anteriores.

Si no hay ninguna de ese día exacto se mira la semana (tres días antes y tres después). Solo cuentan las
fotos con fecha fiable y se dejan fuera las capturas de pantalla: nadie quiere recordar un recibo.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import func, select, tuple_
from sqlalchemy.orm import Session

from app.db.models import Asset
from app.services.assets import DOUBTFUL_SOURCES

WINDOW = 3
PER_YEAR = 60


@dataclass
class Memory:
    year: int
    assets: list[Asset]


def _days(day: date, window: int) -> set[tuple[int, int]]:
    days = {(d.month, d.day) for d in (day + timedelta(days=n) for n in range(-window, window + 1))}
    if (2, 28) in days:  # quien hizo fotos un 29 de febrero las ve también los años sin bisiesto
        days.add((2, 29))
    return days


def on_this_day(db: Session, space_id: uuid.UUID, day: date) -> tuple[bool, list[Memory]]:
    """(si son del día exacto, recuerdos del año más reciente al más antiguo)."""
    for window in (0, WINDOW):
        found = _find(db, space_id, day, window)
        if found:
            return window == 0, found
    return True, []


def _find(db: Session, space_id: uuid.UUID, day: date, window: int) -> list[Memory]:
    month = func.extract("month", Asset.taken_at_local)
    day_of_month = func.extract("day", Asset.taken_at_local)
    rows = db.scalars(
        select(Asset)
        .where(
            Asset.space_id == space_id,
            Asset.trashed_at.is_(None),
            Asset.review_state != "discarded",
            Asset.processing_state == "ready",
            Asset.source != "screenshot",
            Asset.taken_at_source.not_in(DOUBTFUL_SOURCES),
            # Seis meses de margen: la semana de Nochevieja no trae las fotos de hace tres días.
            Asset.taken_at_local < day - timedelta(days=180),
            tuple_(month, day_of_month).in_(sorted(_days(day, window))),
        )
        .order_by(Asset.taken_at_local, Asset.id)
    )
    years: dict[int, list[Asset]] = {}
    for asset in rows:
        # El año del recuerdo es el de la fecha señalada, no el de la foto (cambia en Nochevieja).
        year = round((day - asset.taken_at_local.date()).days / 365.25)
        years.setdefault(day.year - year, []).append(asset)
    return [Memory(y, years[y][:PER_YEAR]) for y in sorted(years, reverse=True)]
