"""Estadísticas de un espacio: cuántas fotos, de cuándo, de quién y qué ocupan."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import Asset, Blob, User

TOP_CAMERAS = 8


def of_space(db: Session, space_id: uuid.UUID) -> dict[str, Any]:
    alive = (Asset.space_id == space_id) & Asset.trashed_at.is_(None)
    photos = func.count().filter(Asset.kind == "photo")
    videos = func.count().filter(Asset.kind == "video")
    size = func.coalesce(func.sum(Blob.size_bytes), 0)

    totals = db.execute(
        select(
            photos,
            videos,
            size,
            func.count().filter(Asset.is_favorite),
            func.count().filter(Asset.lat.is_not(None)),
            func.coalesce(func.sum(Asset.duration_ms).filter(Asset.kind == "video"), 0),
            func.min(Asset.taken_at_local),
            func.max(Asset.taken_at_local),
        )
        .join(Blob, Blob.id == Asset.blob_id)
        .where(alive)
    ).one()

    year = func.extract("year", Asset.taken_at_local)
    years = db.execute(select(year, photos, videos).where(alive).group_by(year).order_by(year)).all()
    people = db.execute(
        select(User.display_name, func.count(), size)
        .select_from(Asset)
        .join(Blob, Blob.id == Asset.blob_id)
        .outerjoin(User, User.id == Asset.uploaded_by)
        .where(alive)
        .group_by(User.id, User.display_name)
        .order_by(func.count().desc())
    ).all()
    cameras = db.execute(
        select(Asset.camera, func.count())
        .where(alive, Asset.camera.is_not(None))
        .group_by(Asset.camera)
        .order_by(func.count().desc(), Asset.camera)
        .limit(TOP_CAMERAS)
    ).all()
    return {
        "photos": int(totals[0]),
        "videos": int(totals[1]),
        "bytes": int(totals[2]),
        "favorites": int(totals[3]),
        "located": int(totals[4]),
        "video_ms": int(totals[5] or 0),
        "first": totals[6],
        "last": totals[7],
        "years": [{"year": int(y), "photos": int(p), "videos": int(v)} for y, p, v in years],
        "people": [{"name": n, "count": int(c), "bytes": int(b)} for n, c, b in people],
        "cameras": [{"name": n, "count": int(c)} for n, c in cameras],
    }
