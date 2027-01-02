"""Subida reanudable con el protocolo tus 1.0 (ADR 0007).

Extensiones: *creation*, *termination*, *checksum* (``sha256`` por trozo, opcional).

- Al crear, el cliente declara nombre, tamaño, SHA-256, fecha de modificación y espacio. Antes de
  aceptar un solo byte se comprueban permisos, tamaño máximo y espacio libre.
- Trozos de como mucho 50 MB por petición (el cliente usa 16 MB).
- Al completarse se recalcula el SHA-256: si no coincide con el declarado, se rechaza y el cliente
  repite. Solo después de guardar, verificar y registrar el original se responde «hecho».
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import logging
import uuid
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from pathlib import Path, PurePath
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import DB, FullAuth, SettingsDep, TurnDep
from app.config import Settings
from app.db.models import Upload, User
from app.media import dates, sniff
from app.services import assets, spaces
from app.services.errors import Conflict, Invalid, NotFound, ServiceError
from app.storage.files import Storage, sha256_file

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/uploads", tags=["subidas"])

TUS_VERSION = "1.0.0"
MAX_CHUNK = 50 * 1024 * 1024
UPLOAD_TTL = timedelta(hours=48)
TUS_HEADERS = {"Tus-Resumable": TUS_VERSION, "Cache-Control": "no-store"}
DISK_FULL = "No queda espacio libre suficiente en el servidor. Avisa al administrador."
FINISHING_WAIT = 60.0  # segundos


class PayloadTooLarge(ServiceError):
    status = 413
    code = "too_large"


class InsufficientStorage(ServiceError):
    status = 507
    code = "disk_full"


class ChecksumMismatch(ServiceError):
    status = 460  # código de la extensión checksum de tus
    code = "checksum_mismatch"


class UnsupportedType(ServiceError):
    status = 415
    code = "unsupported_type"


class Writer:
    """La petición que escribe en el fichero de una subida. Solo hay una, y manda la última en llegar.

    El móvil que no recibe respuesta a tiempo repite el trozo mientras la petición anterior sigue viva. Si la
    anterior aún estaba recibiendo, deja de escribir. Si ya lo tenía todo, está comprobándolo y guardándolo
    (con un vídeo largo tarda): el fichero no se toca y quien repite espera a que acabe.
    """

    def __init__(self) -> None:
        self.finishing = False
        self.ended = asyncio.Event()


def writers_dep(request: Request) -> dict[uuid.UUID, Writer]:
    writers: dict[uuid.UUID, Writer] = request.app.state.writers
    return writers


WritersDep = Annotated[dict[uuid.UUID, Writer], Depends(writers_dep)]


def storage_dep(settings: SettingsDep) -> Storage:
    return Storage(settings.data_dir)


StorageDep = Annotated[Storage, Depends(storage_dep)]


def _metadata(header: str | None) -> dict[str, str]:
    result: dict[str, str] = {}
    for raw_pair in (header or "").split(","):
        pair = raw_pair.strip()
        if not pair:
            continue
        key, _, value = pair.partition(" ")
        try:
            result[key] = base64.b64decode(value, validate=True).decode("utf-8") if value else ""
        except (binascii.Error, UnicodeDecodeError) as exc:
            raise Invalid(f"Metadato «{key}» mal codificado", code="bad_metadata") from exc
    return result


def _clean_filename(name: str) -> str:
    # El nombre del usuario nunca se usa como ruta en disco: solo se guarda como texto.
    name = PurePath(name.replace("\\", "/")).name.strip()
    name = "".join(ch for ch in name if ch.isprintable())
    return name[:255] or "sin-nombre"


def _mtime(value: str) -> int | None:
    """Milisegundos desde 1970. Una fecha imposible se ignora al empezar: si no, falla con todo ya subido."""
    if not (value.isascii() and value.isdigit()):
        return None
    if len(value) > 18:  # eso no lo manda ningún dispositivo
        raise Invalid("La fecha de modificación no es válida")
    return int(value) if dates.from_epoch(int(value) / 1000) is not None else None


@router.options("", include_in_schema=False)
def tus_options(settings: SettingsDep) -> Response:
    return Response(
        status_code=204,
        headers={
            **TUS_HEADERS,
            "Tus-Version": TUS_VERSION,
            "Tus-Extension": "creation,termination,checksum",
            "Tus-Max-Size": str(settings.max_upload_bytes),
            "Tus-Checksum-Algorithm": "sha256",
        },
    )


@router.post("", status_code=201)
def create_upload(
    current: FullAuth,
    db: DB,
    settings: SettingsDep,
    storage: StorageDep,
    upload_length: Annotated[int, Header(ge=1)],
    upload_metadata: Annotated[str | None, Header()] = None,
    tus_resumable: Annotated[str | None, Header()] = None,
) -> Response:
    if tus_resumable != TUS_VERSION:
        raise Invalid("Versión de tus no admitida", code="tus_version")
    meta = _metadata(upload_metadata)
    try:
        space_id = uuid.UUID(meta.get("space_id", ""))
    except ValueError as exc:
        raise Invalid("Falta el espacio de destino", code="no_space") from exc
    spaces.access(db, current.user, space_id, "collaborator")

    sha = meta.get("sha256", "").lower()
    if len(sha) != 64 or any(ch not in "0123456789abcdef" for ch in sha):
        raise Invalid("Falta el SHA-256 del fichero", code="no_checksum")
    if upload_length > settings.max_upload_bytes:
        raise PayloadTooLarge(
            f"El fichero supera el tamaño máximo ({settings.max_upload_bytes // 1024**3} GB)",
            max_bytes=settings.max_upload_bytes,
        )
    if storage.free_bytes() - upload_length < settings.min_free_bytes:
        raise InsufficientStorage(DISK_FULL)
    try:
        album_id = uuid.UUID(meta["album_id"]) if meta.get("album_id") else None
    except ValueError as exc:
        raise Invalid("Ese álbum no existe", code="bad_metadata") from exc
    present = assets.present_ids(db, space_id, [sha])
    if present:
        if album_id is not None:
            # No hace falta mandarla otra vez, pero sí tiene que aparecer en el álbum elegido.
            from app.services import albums

            for asset_id in present.values():
                albums.add_on_upload(db, space_id, album_id, asset_id)
            db.commit()
        raise Conflict("Ya estaba en este espacio", code="duplicate")

    upload = Upload(
        user_id=current.user.id,
        space_id=space_id,
        album_id=album_id,
        filename=_clean_filename(meta.get("filename", "")),
        relative_path=(meta.get("relative_path") or None),
        declared_size=upload_length,
        declared_sha256=sha,
        client_mtime_ms=_mtime(meta.get("mtime", "")),
        uploaded_via="android" if current.session.kind == "device" else "web",
        expires_at=datetime.now(UTC) + UPLOAD_TTL,
    )
    db.add(upload)
    db.flush()
    storage.uploads.mkdir(parents=True, exist_ok=True)
    storage.upload_path(upload.id).touch()
    db.commit()
    return Response(
        status_code=201,
        headers={**TUS_HEADERS, "Location": f"/api/v1/uploads/{upload.id}", "Upload-Offset": "0"},
    )


def _own_upload(db: Session, user: User, upload_id: uuid.UUID) -> Upload:
    upload = db.get(Upload, upload_id)
    if upload is None or upload.user_id != user.id or upload.state != "receiving":
        raise NotFound("Esa subida no existe o ya terminó", code="upload_gone")
    if upload.expires_at <= datetime.now(UTC):
        raise NotFound("La subida caducó; vuelve a empezar", code="upload_gone")
    return upload


@router.head("/{upload_id}")
def upload_status(upload_id: uuid.UUID, current: FullAuth, db: DB) -> Response:
    upload = _own_upload(db, current.user, upload_id)
    return Response(
        status_code=200,
        headers={
            **TUS_HEADERS,
            "Upload-Offset": str(upload.offset),
            "Upload-Length": str(upload.declared_size),
        },
    )


@router.patch("/{upload_id}", max_body_size=MAX_CHUNK)
async def upload_chunk(
    upload_id: uuid.UUID,
    request: Request,
    current: FullAuth,
    db: DB,
    turn: TurnDep,
    settings: SettingsDep,
    storage: StorageDep,
    writers: WritersDep,
    upload_offset: Annotated[int, Header(ge=0)],
    content_type: Annotated[str | None, Header()] = None,
    upload_checksum: Annotated[str | None, Header()] = None,
) -> Response:
    if content_type != "application/offset+octet-stream":
        raise UnsupportedType(
            "Content-Type debe ser application/offset+octet-stream", code="bad_content_type"
        )
    expected_digest = _expected_digest(upload_checksum)
    await run_in_threadpool(_own_upload, db, current.user, upload_id)

    before = writers.get(upload_id)
    if before is not None and before.finishing:
        await run_in_threadpool(db.commit)
        turn.leave()
        with suppress(TimeoutError):
            await asyncio.wait_for(before.ended.wait(), FINISHING_WAIT)
        raise Conflict("Ese trozo ya había llegado; consulta el estado y reanuda", code="offset_mismatch")
    writer = writers[upload_id] = Writer()
    try:
        # Se vuelve a leer: entre la primera lectura y ahora, la petición anterior ha podido acabar.
        db.expire_all()
        upload = await run_in_threadpool(_own_upload, db, current.user, upload_id)
        if upload_offset != upload.offset:
            raise Conflict(
                "El desplazamiento no coincide; consulta el estado y reanuda",
                code="offset_mismatch",
                offset=upload.offset,
            )

        # Al empezar solo se miró que cupiera esta: varias a la vez, juntas, podrían llenar el disco.
        if storage.free_bytes() < settings.min_free_bytes:
            raise InsufficientStorage(DISK_FULL)
        if not storage.upload_path(upload_id).exists():
            await run_in_threadpool(_give_up, db, upload)

        # El trozo llega a la velocidad del móvil: entretanto, la conexión y el turno son para los demás.
        await run_in_threadpool(db.commit)
        turn.leave()
        received = await _receive(request, storage, upload, expected_digest, writer, writers)
        await turn.take()
        upload.offset += received
        headers = {**TUS_HEADERS, "Upload-Offset": str(upload.offset)}
        if upload.offset < upload.declared_size:
            await run_in_threadpool(db.commit)
            return Response(status_code=204, headers=headers)
        try:
            asset_id, duplicate = await run_in_threadpool(_finalize, db, settings, storage, upload)
        except ImportQueued as queued:
            return Response(status_code=204, headers={**headers, "Carrete-Import-Id": queued.import_id})
        headers |= {"Carrete-Asset-Id": str(asset_id), "Carrete-Duplicate": "1" if duplicate else "0"}
        return Response(status_code=204, headers=headers)
    finally:
        if writers.get(upload_id) is writer:
            del writers[upload_id]
        writer.ended.set()


def _expected_digest(upload_checksum: str | None) -> bytes | None:
    if not upload_checksum:
        return None
    algorithm, _, value = upload_checksum.partition(" ")
    if algorithm != "sha256":
        raise Invalid("Algoritmo de suma de comprobación no admitido", code="bad_checksum_algorithm")
    try:
        return base64.b64decode(value, validate=True)
    except ValueError as exc:
        raise Invalid("Suma de comprobación mal codificada", code="bad_checksum") from exc


async def _receive(
    request: Request,
    storage: Storage,
    upload: Upload,
    expected_digest: bytes | None,
    writer: Writer,
    writers: dict[uuid.UUID, Writer],
) -> int:
    """Escribe el trozo a continuación de lo que ya había y dice cuántos bytes eran."""
    digest = hashlib.sha256()
    received = 0
    remaining = upload.declared_size - upload.offset
    # Sin búfer: lo que quedara en él se escribiría al cerrar, cuando quizá ya manda otra petición.
    with storage.upload_path(upload.id).open("r+b", buffering=0) as f:
        f.seek(upload.offset)
        f.truncate()
        async for chunk in request.stream():
            if writers.get(upload.id) is not writer:
                raise Conflict("El trozo se está enviando otra vez", code="offset_mismatch")
            if not chunk:
                continue
            received += len(chunk)
            if received > remaining:
                f.truncate(upload.offset)
                raise Invalid("Se han enviado más bytes de los declarados", code="too_many_bytes")
            pending = memoryview(chunk)
            while pending:
                pending = pending[f.write(pending) :]
            if expected_digest is not None:
                digest.update(chunk)
        if writers.get(upload.id) is not writer:
            raise Conflict("El trozo se está enviando otra vez", code="offset_mismatch")
        if expected_digest is not None and digest.digest() != expected_digest:
            f.truncate(upload.offset)
            raise ChecksumMismatch("El trozo llegó dañado; se repetirá")
        writer.finishing = True
    return received


def _give_up(db: Session, upload: Upload) -> None:
    """Un apagón entre guardar el original y apuntarlo deja la subida sin fichero: hay que empezar otra."""
    upload.state = "failed"
    db.commit()
    raise NotFound("Esa subida se quedó a medias; vuelve a empezar", code="upload_gone")


def _queue_zip_import(db: Session, storage: Storage, upload: Upload, path: Path) -> tuple[uuid.UUID, bool]:
    """Un ZIP (exportación de WhatsApp o de Google Takeout) se importa en segundo plano."""
    from app.db.models import Import
    from app.jobs import queue

    record = Import(
        space_id=upload.space_id,
        user_id=upload.user_id,
        album_id=upload.album_id,
        source="zip",
        name=upload.filename,
    )
    db.add(record)
    db.flush()
    target = storage.uploads / f"import-{record.id}.zip"
    path.replace(target)
    queue.enqueue(db, "import_zip", {"import_id": str(record.id)}, priority=110, max_attempts=1)
    upload.state = "done"
    db.commit()
    raise ImportQueued(str(record.id))


class ImportQueued(Exception):
    def __init__(self, import_id: str) -> None:
        self.import_id = import_id


def _finalize(db: Session, settings: Settings, storage: Storage, upload: Upload) -> tuple[uuid.UUID, bool]:
    """Comprueba el fichero completo y lo convierte en original. Invariante 3."""
    path = storage.upload_path(upload.id)
    if not path.exists():  # se canceló o caducó mientras llegaba el último trozo
        _give_up(db, upload)
    actual = sha256_file(path)
    if actual != upload.declared_sha256:
        upload.state = "failed"
        db.commit()
        path.unlink(missing_ok=True)
        raise ChecksumMismatch(
            "El fichero llegó distinto de como salió; vuelve a subirlo", code="file_mismatch"
        )
    with path.open("rb") as f:
        header = f.read(sniff.HEADER_BYTES)
    file_type = sniff.detect(header)
    if file_type is None and header.startswith(b"PK\x03\x04") and upload.filename.lower().endswith(".zip"):
        return _queue_zip_import(db, storage, upload, path)
    if file_type is None:
        upload.state = "failed"
        db.commit()
        path.unlink(missing_ok=True)
        raise UnsupportedType(
            f"«{upload.filename}» no es una foto ni un vídeo admitido "
            "(JPEG, PNG, WebP, GIF, HEIC, AVIF, MP4, MOV, 3GP, WebM, MKV)"
        )
    storage.commit_original(path, actual, file_type.ext)
    registered = assets.register(
        db,
        storage,
        space_id=upload.space_id,
        user_id=upload.user_id,
        sha256=actual,
        size=upload.declared_size,
        file_type=file_type,
        filename=upload.filename,
        relative_path=upload.relative_path,
        client_mtime_ms=upload.client_mtime_ms,
        uploaded_via=upload.uploaded_via,
    )
    if upload.album_id is not None:
        from app.services import albums

        albums.add_on_upload(db, upload.space_id, upload.album_id, registered.asset.id)
    upload.state = "done"
    upload.asset_id = registered.asset.id
    db.commit()
    return registered.asset.id, registered.duplicate


@router.delete("/{upload_id}", status_code=204)
def cancel_upload(
    upload_id: uuid.UUID, current: FullAuth, db: DB, storage: StorageDep, writers: WritersDep
) -> Response:
    upload = _own_upload(db, current.user, upload_id)
    writer = writers.get(upload_id)
    if writer is not None and writer.finishing:
        raise Conflict("La subida ya está terminando", code="upload_finishing")
    upload.state = "cancelled"
    storage.upload_path(upload.id).unlink(missing_ok=True)
    db.commit()
    return Response(status_code=204, headers=TUS_HEADERS)


def purge_expired(db: Session, storage: Storage) -> int:
    """Borra las subidas a medias abandonadas (más de 48 h). La llama el worker."""
    expired = list(
        db.scalars(select(Upload).where(Upload.state == "receiving", Upload.expires_at <= datetime.now(UTC)))
    )
    for upload in expired:
        upload.state = "cancelled"
        storage.upload_path(upload.id).unlink(missing_ok=True)
    db.commit()
    return len(expired)
