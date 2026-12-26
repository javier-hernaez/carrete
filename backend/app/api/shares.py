"""Rutas de los enlaces públicos: gestión (propietario) y lo que ve quien abre el enlace, sin cuenta.

Todo lo de ``/api/v1/public`` es la única parte de la API con fotos que responde sin sesión. Cada
petición vuelve a comprobar el enlace: retirarlo o que caduque corta también las imágenes.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.api.assets import PRIVATE_CACHE
from app.api.deps import DB, FullAuth, ReqInfo, SettingsDep
from app.api.uploads import StorageDep
from app.db.models import Album, ShareLink
from app.media.rotate import rotated
from app.services import albums, shares, spaces
from app.services.errors import Forbidden, NotFound

router = APIRouter(prefix="/api/v1", tags=["enlaces públicos"])

PUBLIC_PATH = "/api/v1/public"


class ShareIn(BaseModel):
    days: int | None = Field(default=30, ge=1, le=shares.MAX_DAYS)
    password: str | None = Field(default=None, max_length=256)
    allow_download: bool = False


class ShareOut(BaseModel):
    id: uuid.UUID
    url: str | None = None  # solo al crearlo: después ya no se puede volver a ver
    has_password: bool
    allow_download: bool
    created_at: datetime
    expires_at: datetime | None
    views: int
    last_viewed_at: datetime | None


def _out(link: ShareLink, url: str | None = None) -> ShareOut:
    return ShareOut(
        id=link.id,
        url=url,
        has_password=link.password_hash is not None,
        allow_download=link.allow_download,
        created_at=link.created_at,
        expires_at=link.expires_at,
        views=link.views,
        last_viewed_at=link.last_viewed_at,
    )


@router.get("/spaces/{space_id}/albums/{album_id}/shares", response_model=list[ShareOut])
def list_shares(space_id: uuid.UUID, album_id: uuid.UUID, current: FullAuth, db: DB) -> list[ShareOut]:
    spaces.access(db, current.user, space_id, "owner")
    return [_out(link) for link in shares.active(db, albums.get(db, space_id, album_id).id)]


@router.post("/spaces/{space_id}/albums/{album_id}/shares", response_model=ShareOut, status_code=201)
def create_share(
    space_id: uuid.UUID,
    album_id: uuid.UUID,
    body: ShareIn,
    current: FullAuth,
    db: DB,
    settings: SettingsDep,
    storage: StorageDep,
    info: ReqInfo,
) -> ShareOut:
    created = shares.create(
        db,
        settings,
        storage,
        current.user,
        space_id,
        album_id,
        days=body.days,
        password=body.password,
        allow_download=body.allow_download,
        request=info,
    )
    db.commit()
    db.refresh(created.link)
    return _out(created.link, created.url(settings))


@router.delete("/spaces/{space_id}/albums/{album_id}/shares/{share_id}", status_code=204)
def revoke_share(
    space_id: uuid.UUID, album_id: uuid.UUID, share_id: uuid.UUID, current: FullAuth, db: DB, info: ReqInfo
) -> None:
    shares.revoke(db, current.user, space_id, album_id, share_id, info)
    db.commit()


# --- Sin sesión ------------------------------------------------------------------------------------------


def locked_link(token: str, db: DB, settings: SettingsDep) -> tuple[ShareLink, Album]:
    return shares.resolve(db, settings, token)


def open_link(
    found: Annotated[tuple[ShareLink, Album], Depends(locked_link)], request: Request, settings: SettingsDep
) -> tuple[ShareLink, Album]:
    shares.require_unlocked(settings, found[0], request.cookies.get(shares.cookie_name(found[0])))
    return found


LockedLink = Annotated[tuple[ShareLink, Album], Depends(locked_link)]
OpenLink = Annotated[tuple[ShareLink, Album], Depends(open_link)]


class PublicItem(BaseModel):
    id: uuid.UUID
    kind: Literal["photo", "video"]
    day: date
    width: int | None
    height: int | None
    rotation: int = 0
    duration_ms: int | None
    thumbhash: str | None
    video_ready: bool


class PublicAlbum(BaseModel):
    name: str
    description: str | None
    allow_download: bool
    expires_at: datetime | None
    items: list[PublicItem]


class UnlockIn(BaseModel):
    password: str = Field(max_length=256)


@router.post("/public/albums/{token}/unlock", status_code=204)
def unlock(
    found: LockedLink, body: UnlockIn, response: Response, db: DB, settings: SettingsDep, info: ReqInfo
) -> None:
    link, _ = found
    if link.password_hash is None:
        return
    shares.check_password(db, link, body.password, info)
    db.commit()
    response.set_cookie(
        shares.cookie_name(link),
        shares.unlock_cookie(settings, link),
        max_age=int(shares.UNLOCK_TTL.total_seconds()),
        httponly=True,
        secure=settings.is_https,
        samesite="lax",
        path=PUBLIC_PATH,
    )


@router.get("/public/albums/{token}", response_model=PublicAlbum)
def public_album(found: OpenLink, db: DB, storage: StorageDep) -> PublicAlbum:
    link, album = found
    rows = shares.items(db, album)
    shares.count_view(db, link)
    shares.prepare_videos(db, storage, album.id)  # vídeos añadidos después de crear el enlace
    db.commit()
    return PublicAlbum(
        name=album.name,
        description=album.description,
        allow_download=link.allow_download,
        expires_at=link.expires_at,
        items=[
            PublicItem(
                id=a.id,
                kind=a.kind,  # type: ignore[arg-type]
                day=a.taken_at_local.date(),
                width=a.width,
                height=a.height,
                rotation=a.rotation,
                duration_ms=a.duration_ms,
                thumbhash=a.thumbhash,
                video_ready=a.kind == "video" and shares.public_video(storage, a, b).is_file(),
            )
            for a, b in rows
        ],
    )


@router.get("/public/albums/{token}/items/{asset_id}/{size}", response_class=FileResponse)
def public_image(
    found: OpenLink, asset_id: uuid.UUID, size: Literal["thumb", "preview"], db: DB, storage: StorageDep
) -> FileResponse:
    asset, blob = shares.item(db, found[1], asset_id)
    path = rotated(storage.derivative_dir(blob.sha256) / f"{size}.webp", asset.rotation)
    if not path.is_file():
        raise NotFound("Aún se está procesando", code="not_ready")
    return FileResponse(path, media_type="image/webp", headers={"Cache-Control": PRIVATE_CACHE})


@router.get("/public/albums/{token}/video/{asset_id}", response_class=FileResponse)
def public_video(found: OpenLink, asset_id: uuid.UUID, db: DB, storage: StorageDep) -> FileResponse:
    asset, blob = shares.item(db, found[1], asset_id)
    path = shares.public_video(storage, asset, blob)
    if asset.kind != "video" or not path.is_file():
        raise NotFound("Aún se está preparando", code="not_ready")
    media_type = "video/webm" if path.suffix == ".webm" else "video/mp4"
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": PRIVATE_CACHE})


@router.get("/public/albums/{token}/original/{asset_id}", response_class=FileResponse)
def public_original(found: OpenLink, asset_id: uuid.UUID, db: DB, storage: StorageDep) -> FileResponse:
    """Descarga del original, solo si el propietario lo permitió. Con un nombre neutro."""
    link, album = found
    if not link.allow_download:
        raise Forbidden("Este enlace no permite descargar", code="download_disabled")
    asset, blob = shares.item(db, album, asset_id)
    path = storage.original_path(blob.sha256, blob.ext)
    if not path.is_file():
        raise NotFound("No se encuentra el original")
    name = f"{asset.taken_at_local:%Y-%m-%d}_{asset.id.hex[-8:]}.{blob.ext}"
    return FileResponse(
        path,
        media_type=blob.mime,
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "Cache-Control": "private, no-store",
        },
    )
