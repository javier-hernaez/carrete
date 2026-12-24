"""Distribución de la app Android sin tiendas.

El APK firmado sale de ``datos/app-android`` (``make app-publish``) o, si no hay, del que lleve la imagen.
"""

from __future__ import annotations

import json
import struct
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel

from app.api.deps import FullAuth, SettingsDep
from app.security.totp import qr_svg
from app.services.errors import NotFound

router = APIRouter(prefix="/api/v1/app/android", tags=["app"])


class AndroidApp(BaseModel):
    available: bool
    version_name: str | None = None
    version_code: int | None = None
    size_bytes: int | None = None


def is_signed(apk: Path) -> bool:
    """Lleva bloque de firma (v2 o posterior), que va justo antes del índice del ZIP.

    No comprueba de quién es la firma, eso ya lo hace Android. Evita ofrecer un APK compilado sin clave,
    que el móvil se niega a instalar.
    """
    with apk.open("rb") as f:
        f.seek(0, 2)
        size = f.tell()
        f.seek(max(0, size - 65557))  # el final del ZIP puede llevar un comentario de hasta 64 KB
        tail = f.read()
        end = tail.rfind(b"PK\x05\x06")
        if end < 0 or len(tail) < end + 22:
            return False
        index = struct.unpack("<I", tail[end + 16 : end + 20])[0]
        if index < 16 or index > size:
            return False
        f.seek(index - 16)
        return f.read(16) == b"APK Sig Block 42"


def _apk(request: Request) -> tuple[Path, dict[str, object]] | None:
    settings = request.app.state.settings
    folders = [Path(settings.data_dir) / "app-android"]
    if settings.apk_dir is not None:
        folders.append(Path(settings.apk_dir))
    for folder in folders:
        apk, meta = folder / "carrete.apk", folder / "carrete-apk.json"
        if apk.is_file() and is_signed(apk):
            return apk, json.loads(meta.read_text()) if meta.is_file() else {}
    return None


@router.get("", response_model=AndroidApp)
def latest(request: Request, current: FullAuth) -> AndroidApp:
    """Versión disponible (la app la consulta para avisar de actualizaciones)."""
    found = _apk(request)
    if found is None:
        return AndroidApp(available=False)
    apk, meta = found
    code = meta.get("version_code")
    return AndroidApp(
        available=True,
        version_name=str(meta.get("version_name")) if meta.get("version_name") else None,
        version_code=int(code) if isinstance(code, int) else None,
        size_bytes=apk.stat().st_size,
    )


@router.get("/apk", response_class=FileResponse)
def download(request: Request, current: FullAuth) -> FileResponse:
    found = _apk(request)
    if found is None:
        raise NotFound("Esta instalación no incluye la app Android")
    return FileResponse(
        found[0],
        media_type="application/vnd.android.package-archive",
        headers={
            "Content-Disposition": 'attachment; filename="carrete.apk"',
            "Cache-Control": "private, no-store",
        },
    )


@router.get("/setup-qr")
def setup_qr(current: FullAuth, settings: SettingsDep) -> Response:
    """Código QR con la dirección del servidor, para configurar la app sin teclearla."""
    return Response(
        qr_svg(f"carrete:{settings.public_url}"),
        media_type="image/svg+xml",
        headers={"Cache-Control": "private, no-store"},
    )
