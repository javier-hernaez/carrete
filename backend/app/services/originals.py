"""La misma foto con y sin su ubicación.

Una copia a la que Android le ha quitado la ubicación tiene otro SHA-256 y entraría como una foto distinta.
Aquí se reconocen las dos como la misma: se queda la entera, en el sitio de la que ya había.
"""

from __future__ import annotations

import logging
import shutil
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, literal, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, aliased

from app.db.models import Album, AlbumAsset, Asset, AssetComment, AssetTag, Blob, YearReview
from app.jobs import queue
from app.media import redacted
from app.services import audit
from app.services.geo import assign_place
from app.storage.files import Storage
from app.storage.purge import TRASH_DAYS

log = logging.getLogger(__name__)


@dataclass
class Twin:
    asset: Asset
    blob: Blob
    complete: bool  # la que ya estaba es la entera


def find_twin(db: Session, storage: Storage, space_id: uuid.UUID, blob: Blob) -> Twin | None:
    """La misma foto que ``blob`` en este espacio, con más o menos datos. Antes las que están a la vista."""
    rows = db.execute(
        select(Asset, Blob)
        .join(Blob, Blob.id == Asset.blob_id)
        .where(
            Asset.space_id == space_id,
            Blob.id != blob.id,
            Blob.size_bytes == blob.size_bytes,
            Blob.ext == blob.ext,
        )
        .order_by(Asset.trashed_at.is_not(None), Asset.id)
        .with_for_update(of=Asset)
    ).tuples()
    new = storage.original_path(blob.sha256, blob.ext)
    for asset, other in rows:
        path = storage.original_path(other.sha256, other.ext)
        if not path.is_file():
            continue
        entire = redacted.fuller(new, path)
        if entire is not None:
            return Twin(asset, other, complete=entire == path)
    return None


def complete(db: Session, storage: Storage, asset: Asset, old: Blob, new: Blob) -> None:
    """Cambia el original de ``asset`` por el entero. La ficha es la misma: álbumes, comentarios, fecha…"""
    asset.blob_id = new.id
    new.ref_count += 1
    db.flush()
    db.execute(update(Blob).where(Blob.id == old.id).values(ref_count=Blob.ref_count - 1))
    # El de antes espera lo mismo que la papelera, por si hubiera que volver a él.
    db.execute(
        update(Blob)
        .where(Blob.id == old.id, Blob.ref_count <= 0)
        .values(purge_after=datetime.now(UTC) + timedelta(days=TRASH_DAYS))
    )
    _copy_derivatives(storage, old, new)
    queue.enqueue(db, "process_asset", {"asset_id": str(asset.id)}, priority=50)
    log.info("Original completado", extra={"asset": str(asset.id)})


def _copy_derivatives(storage: Storage, old: Blob, new: Blob) -> None:
    """La imagen es la misma: con esto la foto no desaparece de la pantalla mientras se vuelve a procesar."""
    source, target = storage.derivative_dir(old.sha256), storage.derivative_dir(new.sha256)
    if target.exists() or not source.is_dir():
        return
    draft = target.with_name(f".{uuid.uuid4().hex}")
    try:
        shutil.copytree(source, draft)
        draft.replace(target)
    except OSError:  # se harán desde el original
        log.warning("No se pudieron copiar los derivados", exc_info=True)
        shutil.rmtree(draft, ignore_errors=True)


def absorb(db: Session, storage: Storage, keep: Asset, drop: Asset) -> None:
    """Dos fichas de la misma foto: lo que alguien hizo con ``drop`` pasa a ``keep`` y ``drop`` va a la
    papelera."""
    keep.is_favorite = keep.is_favorite or drop.is_favorite
    keep.description = keep.description or drop.description
    if drop.review_state == "kept" and keep.review_state == "pending":
        keep.review_state = "kept"
    if drop.taken_at_source == "manual" and keep.taken_at_source != "manual":
        keep.taken_at_local, keep.taken_at_offset = drop.taken_at_local, drop.taken_at_offset
        keep.taken_at_source = "manual"
    if drop.rotation and not keep.rotation:
        _turn(db, storage, keep, drop.rotation)
    for table, columns in (
        (AlbumAsset, ("album_id", "position", "added_at", "added_by")),
        (AssetTag, ("tag_id", "added_at", "added_by")),
    ):
        own = select(literal(keep.id), *(getattr(table, c) for c in columns)).where(table.asset_id == drop.id)
        db.execute(insert(table).from_select(["asset_id", *columns], own).on_conflict_do_nothing())
    db.execute(update(AssetComment).where(AssetComment.asset_id == drop.id).values(asset_id=keep.id))
    db.execute(update(Album).where(Album.cover_asset_id == drop.id).values(cover_asset_id=keep.id))
    for review in db.scalars(select(YearReview).where(YearReview.space_id == keep.space_id)):
        # Es la misma imagen: el vídeo del año sigue valiendo.
        review.picks = _renamed(review.picks, drop, keep)
        review.excluded = _renamed(review.excluded, drop, keep)
    drop.trashed_at = datetime.now(UTC)
    drop.trashed_by = None


def _renamed(ids: list[str], old: Asset, new: Asset) -> list[str]:
    return list(dict.fromkeys(str(new.id) if i == str(old.id) else i for i in ids))


def _turn(db: Session, storage: Storage, asset: Asset, degrees: int) -> None:
    blob = db.get(Blob, asset.blob_id)
    assert blob is not None
    folder = storage.derivative_dir(blob.sha256)
    if asset.processing_state == "ready" and (folder / "thumb.webp").is_file():
        from app.media import rotate

        rotate.turn(asset, folder, degrees)
    else:
        asset.rotation = degrees  # se aplica al procesarla


# --- Lo que ya había ---------------------------------------------------------------------------------------


@dataclass
class Recovered:
    merged: int = 0
    videos: int = 0
    missing: int = 0  # fotos a las que se les quitó y de las que no ha llegado otra copia


def recover(db: Session, storage: Storage) -> Recovered:
    """Arregla lo que entró antes de que se reconocieran al subir. Quien llama decide si se guarda."""
    result = Recovered()
    merged: dict[uuid.UUID, int] = {}
    for keep, drop in _pairs(db, storage):
        absorb(db, storage, keep, drop)
        merged[keep.space_id] = merged.get(keep.space_id, 0) + 1
    for space_id, count in merged.items():
        audit.record(
            db,
            "duplicates.resolved",
            actor_id=None,
            space_id=space_id,
            detail={"kept": count, "trashed": count},
        )
    result.merged = sum(merged.values())

    unplaced = select(Asset, Blob).join(Blob, Blob.id == Asset.blob_id).where(Asset.lat.is_(None))
    for asset, blob in db.execute(unplaced.where(Asset.kind == "video")).tuples().all():
        path = storage.original_path(blob.sha256, blob.ext)
        position = redacted.draft_position(path) if path.is_file() else None
        if position is not None:
            asset.lat, asset.lon = position
            assign_place(asset)
            result.videos += 1
    db.flush()
    result.missing = int(
        db.scalar(
            select(func.count()).where(
                Asset.lat.is_(None),
                Asset.trashed_at.is_(None),
                Asset.metadata_json.has_key("GPS:GPSLatitude"),
            )
        )
        or 0
    )
    return result


def _pairs(db: Session, storage: Storage) -> list[tuple[Asset, Asset]]:
    """(la que tiene ubicación, la misma sin ella), las dos a la vista en el mismo espacio."""
    whole, bare = aliased(Asset), aliased(Asset)
    whole_blob, bare_blob = aliased(Blob), aliased(Blob)
    rows = db.execute(
        select(whole, whole_blob, bare, bare_blob)
        .join(whole_blob, whole_blob.id == whole.blob_id)
        .join(bare_blob, (bare_blob.size_bytes == whole_blob.size_bytes) & (bare_blob.ext == whole_blob.ext))
        .join(bare, (bare.blob_id == bare_blob.id) & (bare.space_id == whole.space_id))
        .where(
            whole.lat.is_not(None), bare.lat.is_(None), whole.trashed_at.is_(None), bare.trashed_at.is_(None)
        )
        .order_by(bare.id)
    ).tuples()
    pairs: dict[uuid.UUID, tuple[Asset, Asset]] = {}
    for keep, keep_blob, drop, drop_blob in rows:
        entire = storage.original_path(keep_blob.sha256, keep_blob.ext)
        other = storage.original_path(drop_blob.sha256, drop_blob.ext)
        if drop.id in pairs or not (entire.is_file() and other.is_file()):
            continue
        if redacted.fuller(entire, other) == entire:
            pairs[drop.id] = (keep, drop)
    return list(pairs.values())
