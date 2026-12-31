"""Rutas del resumen del año y de su vídeo."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter
from fastapi import Path as PathParam
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.api.assets import AssetOut, assets_out
from app.api.deps import DB, FullAuth
from app.api.uploads import StorageDep
from app.db.models import YearReview
from app.services import spaces, years
from app.services.errors import NotFound

router = APIRouter(prefix="/api/v1", tags=["resumen del año"])

Year = Annotated[int, PathParam(ge=1900, le=2200)]


class YearMonth(BaseModel):
    month: int
    count: int


class YearDay(BaseModel):
    day: date
    count: int


class YearAlbum(BaseModel):
    id: uuid.UUID
    name: str
    count: int


class YearPerson(BaseModel):
    name: str | None
    count: int


class YearVideo(BaseModel):
    state: Literal["queued", "running", "ready", "failed"]
    # Hay vídeo que ver. Falso si se ha borrado o descartado algo de lo que salía: hay que rehacerlo.
    available: bool
    built_at: datetime | None
    duration_ms: int | None
    new_items: int
    excluded: int


class YearOut(BaseModel):
    year: int
    photos: int
    videos: int
    days: int
    months: list[YearMonth]
    busiest: YearDay | None
    albums: list[YearAlbum]
    people: list[YearPerson]
    picks: list[AssetOut]
    video: YearVideo | None


class YearVideoIn(BaseModel):
    exclude: list[uuid.UUID] = Field(default_factory=list, max_length=200)
    reset: bool = False  # vuelve a contar con lo que se quitó


def _available(db: DB, storage: StorageDep, review: YearReview, shown: int) -> bool:
    return shown == len(review.picks) > 0 and years.video_path(storage, review).is_file()


@router.get("/spaces/{space_id}/years/{year}", response_model=YearOut)
def year_review(space_id: uuid.UUID, year: Year, current: FullAuth, db: DB, storage: StorageDep) -> YearOut:
    spaces.access(db, current.user, space_id)
    figs = years.figures(db, space_id, year)
    review = years.find(db, space_id, year)
    picks = years.picked(db, review) if review else []
    video = None
    if review is not None:
        total = figs["photos"] + figs["videos"]
        video = YearVideo(
            state=review.state,  # type: ignore[arg-type]
            available=_available(db, storage, review, len(picks)),
            built_at=review.built_at,
            duration_ms=review.duration_ms,
            new_items=max(0, total - review.total_items) if review.built_at else 0,
            excluded=len(review.excluded),
        )
    return YearOut(year=year, **figs, picks=assets_out(db, picks), video=video)


@router.post("/spaces/{space_id}/years/{year}/video", status_code=202)
def build_year_video(
    space_id: uuid.UUID, year: Year, body: YearVideoIn, current: FullAuth, db: DB
) -> dict[str, str]:
    spaces.access(db, current.user, space_id, "collaborator")
    review = years.request(db, space_id, year, exclude=body.exclude, reset=body.reset)
    db.commit()
    return {"state": review.state}


@router.get("/spaces/{space_id}/years/{year}/video", response_class=FileResponse)
def year_video(
    space_id: uuid.UUID,
    year: Year,
    current: FullAuth,
    db: DB,
    storage: StorageDep,
    download: bool = False,
) -> FileResponse:
    spaces.access(db, current.user, space_id)
    review = years.find(db, space_id, year)
    if review is None or not _available(db, storage, review, len(years.picked(db, review))):
        raise NotFound("Ese vídeo no está hecho", code="not_ready")
    kind = "attachment" if download else "inline"
    return FileResponse(
        years.video_path(storage, review),
        media_type="video/mp4",
        headers={
            "Content-Disposition": f'{kind}; filename="resumen-{year}.mp4"',
            "Cache-Control": "private, no-store",
        },
    )
