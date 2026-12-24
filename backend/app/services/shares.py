"""Enlaces públicos: ver un álbum sin cuenta, solo lectura.

- El enlace lleva 256 bits aleatorios; en la base de datos solo se guarda su SHA-256.
- Puede caducar, llevar contraseña y se retira cuando se quiera. Solo lo gestiona el propietario.
- Quien lo abre ve lo mismo que un lector del álbum (ni papelera ni descartadas) y nada más: ni nombres
  de fichero, ni lugares, ni personas, ni otros álbumes.
- Las fotos se sirven desde la vista previa, que no lleva metadatos. Los vídeos, desde una copia sin
  metadatos (``public.*``) que prepara el worker: el original puede llevar las coordenadas dentro.
"""

from __future__ import annotations

import hashlib
import hmac
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import ColumnElement, Select, func, select, update
from sqlalchemy.orm import Session

from app.config import Settings
from app.db.models import Album, AlbumAsset, Asset, Blob, Job, ShareLink, User
from app.jobs import queue
from app.security import crypto, passwords, ratelimit
from app.services import albums, audit, spaces
from app.services.audit import RequestInfo
from app.services.errors import Forbidden, Invalid, NotFound, RateLimited, Unauthorized
from app.storage.files import Storage

MIN_PASSWORD = 6
MAX_DAYS = 365
UNLOCK_TTL = timedelta(hours=12)
MAX_ITEMS = 5000


@dataclass
class CreatedShare:
    link: ShareLink
    token: str

    def url(self, settings: Settings) -> str:
        return f"{settings.public_url}/compartido/{self.token}"


def create(
    db: Session,
    settings: Settings,
    storage: Storage,
    actor: User,
    space_id: uuid.UUID,
    album_id: uuid.UUID,
    *,
    days: int | None,
    password: str | None,
    allow_download: bool,
    request: RequestInfo,
) -> CreatedShare:
    spaces.access(db, actor, space_id, "owner")
    if not settings.public_links:
        raise Forbidden("Los enlaces públicos están desactivados en esta instalación", code="links_disabled")
    album = albums.get(db, space_id, album_id)
    password = (password or "").strip() or None
    if password is not None and not (MIN_PASSWORD <= len(password) <= passwords.MAX_LENGTH):
        raise Invalid(
            f"La contraseña del enlace debe tener al menos {MIN_PASSWORD} caracteres", code="weak_password"
        )
    token = crypto.new_token()
    link = ShareLink(
        album_id=album.id,
        token_hash=crypto.hash_token(token),
        password_hash=passwords.hash_password(password) if password else None,
        allow_download=allow_download,
        created_by=actor.id,
        expires_at=datetime.now(UTC) + timedelta(days=days) if days else None,
    )
    db.add(link)
    db.flush()
    audit.record(
        db,
        "share.created",
        actor_id=actor.id,
        space_id=space_id,
        target_type="share",
        target_id=link.id,
        request=request,
        detail={
            "album": album.name,
            "days": days,
            "password": password is not None,
            "download": allow_download,
        },
    )
    prepare_videos(db, storage, album.id)
    return CreatedShare(link, token)


def active(db: Session, album_id: uuid.UUID) -> list[ShareLink]:
    return list(
        db.scalars(
            select(ShareLink)
            .where(ShareLink.album_id == album_id, _alive())
            .order_by(ShareLink.created_at.desc())
        )
    )


def shared_albums(db: Session, space_id: uuid.UUID) -> set[uuid.UUID]:
    """Álbumes del espacio con algún enlace en vigor (para avisar a quien añade fotos)."""
    return set(
        db.scalars(
            select(ShareLink.album_id)
            .join(Album, Album.id == ShareLink.album_id)
            .where(Album.space_id == space_id, _alive())
        )
    )


def _alive() -> ColumnElement[bool]:
    return ShareLink.revoked_at.is_(None) & (
        ShareLink.expires_at.is_(None) | (ShareLink.expires_at > func.now())
    )


def revoke(
    db: Session,
    actor: User,
    space_id: uuid.UUID,
    album_id: uuid.UUID,
    link_id: uuid.UUID,
    request: RequestInfo,
) -> None:
    spaces.access(db, actor, space_id, "owner")
    album = albums.get(db, space_id, album_id)
    link = db.get(ShareLink, link_id)
    if link is None or link.album_id != album.id:
        raise NotFound("Ese enlace no existe")
    if link.revoked_at is None:
        link.revoked_at = datetime.now(UTC)
        audit.record(
            db,
            "share.revoked",
            actor_id=actor.id,
            space_id=space_id,
            target_type="share",
            target_id=link.id,
            request=request,
            detail={"album": album.name},
        )


# --- Quien abre el enlace --------------------------------------------------------------------------------


def resolve(db: Session, settings: Settings, token: str) -> tuple[ShareLink, Album]:
    row = None
    if settings.public_links:
        row = db.execute(
            select(ShareLink, Album)
            .join(Album, Album.id == ShareLink.album_id)
            .where(ShareLink.token_hash == crypto.hash_token(token), _alive())
        ).first()
    if row is None:
        raise NotFound("Este enlace no existe, ha caducado o lo han retirado.", code="invalid_link")
    link, album = row.tuple()
    return link, album


def cookie_name(link: ShareLink) -> str:
    return f"carrete-enlace-{link.id.hex}"


def _signature(settings: Settings, link: ShareLink, expires: int) -> str:
    key = crypto.derive_key(settings.secret_key.get_secret_value(), "share-unlock")
    message = f"{link.id}|{link.password_hash}|{expires}"
    return hmac.new(key, message.encode(), hashlib.sha256).hexdigest()


def unlock_cookie(settings: Settings, link: ShareLink) -> str:
    expires = int((datetime.now(UTC) + UNLOCK_TTL).timestamp())
    return f"{expires}.{_signature(settings, link, expires)}"


def require_unlocked(settings: Settings, link: ShareLink, cookie: str | None) -> None:
    if link.password_hash is None:
        return
    expires, _, signature = (cookie or "").partition(".")
    if (
        expires.isascii()
        and expires.isdigit()
        and int(expires) > datetime.now(UTC).timestamp()
        and crypto.tokens_equal(signature, _signature(settings, link, int(expires)))
    ):
        return
    raise Unauthorized("Este álbum tiene contraseña", code="share_password_required")


def check_password(db: Session, link: ShareLink, password: str, request: RequestInfo) -> None:
    """Comprueba la contraseña con el mismo límite de intentos que el acceso normal."""
    key = f"enlace:{link.id}"
    try:
        ratelimit.check(db, username=key, ip=request.ip)
    except ratelimit.TooManyAttempts as exc:
        raise RateLimited(
            f"Demasiados intentos. Espera {exc.retry_after} segundos.", retry_after=exc.retry_after
        ) from exc
    if not passwords.verify_password(link.password_hash, password.strip()):
        ratelimit.record_failure(db, username=key, ip=request.ip)
        db.commit()
        raise Unauthorized("Esa no es la contraseña", code="invalid_credentials")
    ratelimit.clear(db, username=key)


def _visible(album: Album) -> Select[Asset, Blob]:
    return (
        select(Asset, Blob)
        .join(Blob, Blob.id == Asset.blob_id)
        .join(AlbumAsset, AlbumAsset.asset_id == Asset.id)
        .where(
            AlbumAsset.album_id == album.id,
            Asset.space_id == album.space_id,
            Asset.trashed_at.is_(None),
            Asset.review_state != "discarded",
            Asset.processing_state == "ready",
        )
    )


def items(db: Session, album: Album) -> list[tuple[Asset, Blob]]:
    order = (
        (AlbumAsset.position, Asset.id)
        if album.sort_mode == "manual"
        else (Asset.taken_at_local.desc(), Asset.id.desc())
    )
    return [r.tuple() for r in db.execute(_visible(album).order_by(*order).limit(MAX_ITEMS))]


def item(db: Session, album: Album, asset_id: uuid.UUID) -> tuple[Asset, Blob]:
    row = db.execute(_visible(album).where(Asset.id == asset_id)).first()
    if row is None:
        raise NotFound("Esa foto no existe")
    asset, blob = row.tuple()
    return asset, blob


def count_view(db: Session, link: ShareLink) -> None:
    db.execute(
        update(ShareLink)
        .where(ShareLink.id == link.id)
        .values(views=ShareLink.views + 1, last_viewed_at=func.now())
    )


# --- Vídeos sin metadatos ----------------------------------------------------------------------------------


def public_video(storage: Storage, asset: Asset, blob: Blob) -> Path:
    ext = "webm" if blob.ext == "webm" and not asset.has_preview_video else "mp4"
    return storage.derivative_dir(blob.sha256) / f"public.{ext}"


def prepare_videos(db: Session, storage: Storage, album_id: uuid.UUID) -> int:
    """Encarga la copia sin metadatos de los vídeos del álbum que aún no la tengan."""
    album = db.get(Album, album_id)
    if album is None:
        return 0
    rows = [r.tuple() for r in db.execute(_visible(album).where(Asset.kind == "video"))]
    missing = {str(a.id) for a, b in rows if not public_video(storage, a, b).is_file()}
    if not missing:
        return 0
    asked = set(
        db.scalars(
            select(Job.payload["asset_id"].astext).where(
                Job.kind == "public_video",
                Job.state != "done",
                Job.payload["asset_id"].astext.in_(missing),
            )
        )
    )
    for asset_id in sorted(missing - asked):
        queue.enqueue(db, "public_video", {"asset_id": asset_id}, priority=60)
    return len(missing - asked)
