"""Manejadores de tareas (procesado de medios, purga, exportaciones…)."""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy.orm import Session

from app.jobs.queue import before_retry, handler, on_final_failure

log = logging.getLogger(__name__)


@handler("noop")
def noop(_session: Session, payload: dict[str, Any]) -> None:
    """Tarea vacía: sirve para comprobar de punta a punta que la cola y el worker funcionan."""
    if payload.get("fail"):
        raise RuntimeError("Fallo pedido en la tarea de prueba")
    log.info("noop", extra={"echo": payload.get("echo")})


@handler("process_asset")
def process_asset(session: Session, payload: dict[str, Any]) -> None:
    """Procesa un elemento recién subido. Si agota los reintentos, queda marcado y se conserva."""
    import uuid

    from app.config import get_settings
    from app.media.process import process_asset as run
    from app.storage.files import Storage

    run(session, Storage(get_settings().data_dir), uuid.UUID(payload["asset_id"]))


@on_final_failure("process_asset")
def process_asset_failed(session: Session, payload: dict[str, Any], error: str) -> None:
    import uuid

    from app.services.assets import mark_processing_failed

    mark_processing_failed(session, uuid.UUID(payload["asset_id"]), error)


@before_retry("process_asset")
def process_asset_retry(session: Session, payload: dict[str, Any]) -> bool:
    import uuid

    from app.db.models import Asset

    asset = session.get(Asset, uuid.UUID(payload["asset_id"]))
    if asset is None:
        return False
    if asset.processing_state == "failed":
        asset.processing_state = "pending"
        asset.processing_error = None
    return True


@handler("public_video")
def public_video(session: Session, payload: dict[str, Any]) -> None:
    """Copia sin metadatos de un vídeo de un álbum con enlace público."""
    import uuid

    from app.db.models import Asset, Blob
    from app.media.process import strip_video
    from app.services.shares import public_video as target
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    asset = session.get(Asset, uuid.UUID(payload["asset_id"]))
    blob = session.get(Blob, asset.blob_id) if asset is not None else None
    if asset is None or blob is None:
        return
    source = (
        storage.derivative_dir(blob.sha256) / "video.mp4"
        if asset.has_preview_video
        else storage.original_path(blob.sha256, blob.ext)
    )
    strip_video(source, target(storage, asset, blob))


@handler("purge_jobs")
def purge_jobs(session: Session, payload: dict[str, Any]) -> None:
    """Limpia el historial de tareas terminadas: sin esto la tabla crece para siempre."""
    from datetime import timedelta

    from app.jobs.queue import purge_done

    purge_done(session, timedelta(days=14))


def _storage() -> object:
    from app.config import get_settings
    from app.storage.files import Storage

    return Storage(get_settings().data_dir)


@handler("purge_trash")
def purge_trash(session: Session, payload: dict[str, Any]) -> None:
    """Purga nocturna: elementos con más de 30 días en la papelera."""
    from app.storage.files import Storage
    from app.storage.purge import purge_expired_trash, purge_unreferenced_blobs

    storage = _storage()
    assert isinstance(storage, Storage)
    while purge_expired_trash(session, storage):
        session.flush()
    purge_unreferenced_blobs(session, storage)
    from app.services.years import drop_outdated

    drop_outdated(session, storage)


@handler("storage_report")
def storage_report(session: Session, payload: dict[str, Any]) -> None:
    from app.services.status import storage_report as run
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    run(session, storage)


@handler("health_checks")
def health_checks(session: Session, payload: dict[str, Any]) -> None:
    from app.services.status import health_checks as run
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    run(session, storage)


@handler("build_export")
def build_export(session: Session, payload: dict[str, Any]) -> None:
    import uuid

    from app.services.exports import build
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    build(session, storage, uuid.UUID(payload["export_id"]))


@on_final_failure("build_export")
def build_export_failed(session: Session, payload: dict[str, Any], error: str) -> None:
    import uuid

    from app.db.models import Export

    export = session.get(Export, uuid.UUID(payload["export_id"]))
    if export is not None and export.state != "ready":
        export.state = "failed"
        export.error = error[:1000]


@before_retry("build_export")
def build_export_retry(session: Session, payload: dict[str, Any]) -> bool:
    import uuid

    from app.db.models import Export

    export = session.get(Export, uuid.UUID(payload["export_id"]))
    if export is None or export.state != "failed":
        return False
    export.state = "queued"
    export.error = None
    export.finished_at = None
    return True


@handler("expire_exports")
def expire_exports(session: Session, payload: dict[str, Any]) -> None:
    from app.services.exports import expire
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    expire(session, storage)


@handler("backfill_places")
def backfill_places(session: Session, payload: dict[str, Any]) -> None:
    """Lugar de las fotos con GPS procesadas antes de tener mapa, por tandas."""
    from app.services.geo import backfill_places as backfill

    if done := backfill(session):
        log.info("Lugares asignados", extra={"assets": done})


@handler("build_library")
def build_library(session: Session, payload: dict[str, Any]) -> None:
    """Biblioteca en disco: cada noche y con el botón de Administración."""
    from datetime import UTC, datetime

    from app.config import get_settings
    from app.services.status import put_state
    from app.storage.files import Storage
    from app.storage.library import build

    if not get_settings().library_enabled:
        return
    storage = _storage()
    assert isinstance(storage, Storage)
    result = build(session, storage)
    put_state(
        session,
        "library",
        {
            "built_at": datetime.now(UTC).isoformat(),
            "spaces": result.spaces,
            "files": result.files,
            "missing": result.missing,
        },
    )


@handler("import_zip")
def import_zip(session: Session, payload: dict[str, Any]) -> None:
    import uuid

    from app.config import get_settings
    from app.services.imports import run_import
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    settings = get_settings()
    import_id = uuid.UUID(payload["import_id"])
    run_import(
        session,
        storage,
        import_id,
        storage.uploads / f"import-{import_id}.zip",
        settings.max_upload_bytes,
        settings.min_free_bytes,
    )


@on_final_failure("import_zip")
def import_zip_failed(session: Session, payload: dict[str, Any], error: str) -> None:
    """Sin esto, una importación cortada por un error inesperado se quedaría «en curso» para siempre."""
    import uuid
    from datetime import UTC, datetime

    from app.db.models import Import

    record = session.get(Import, uuid.UUID(payload["import_id"]))
    if record is not None and record.state != "done":
        record.state = "failed"
        record.error = error[:500]
        record.finished_at = datetime.now(UTC)


@before_retry("import_zip")
def import_zip_retry(session: Session, payload: dict[str, Any]) -> bool:
    """Solo si el ZIP sigue en disco; si no, hay que volver a subirlo."""
    import uuid

    from app.db.models import Import
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    record = session.get(Import, uuid.UUID(payload["import_id"]))
    if record is None or not (storage.uploads / f"import-{record.id}.zip").is_file():
        return False
    record.state = "queued"
    record.error = None
    record.finished_at = None
    return True


@handler("build_year")
def build_year(session: Session, payload: dict[str, Any]) -> None:
    """Elige las fotos de un año y monta su vídeo."""
    import uuid

    from app.services.years import build
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    build(session, storage, uuid.UUID(payload["review_id"]))


@on_final_failure("build_year")
def build_year_failed(session: Session, payload: dict[str, Any], error: str) -> None:
    import uuid

    from app.db.models import YearReview

    review = session.get(YearReview, uuid.UUID(payload["review_id"]))
    if review is not None and review.state != "ready":
        review.state = "failed"
        review.error = error[:500]


@before_retry("build_year")
def build_year_retry(session: Session, payload: dict[str, Any]) -> bool:
    import uuid

    from app.db.models import YearReview

    review = session.get(YearReview, uuid.UUID(payload["review_id"]))
    if review is None or review.state != "failed":
        return False
    review.state = "queued"
    review.error = None
    return True


@handler("repair_derivatives")
def repair_derivatives(session: Session, payload: dict[str, Any]) -> None:
    """Miniaturas y vistas previas que un apagón dejó vacías: se rehacen desde el original."""
    from app.media.process import repair
    from app.storage.files import Storage

    storage = _storage()
    assert isinstance(storage, Storage)
    repair(session, storage)


@handler("offer_years")
def offer_years(session: Session, payload: dict[str, Any]) -> None:
    """A final de año, el resumen ya está hecho cuando alguien entra a mirarlo."""
    from app.services.years import offer

    offer(session)
