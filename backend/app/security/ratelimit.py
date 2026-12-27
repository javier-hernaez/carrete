"""Límite de intentos de acceso.

Se cuentan los fallos de los últimos 15 minutos por cuenta y por red. A partir del quinto, cada nuevo
intento exige esperar el doble que el anterior (1 s, 2 s, 4 s… hasta 15 min). Nunca hay bloqueo
permanente: un atacante no puede dejar fuera al usuario legítimo más que un rato.
"""

from __future__ import annotations

import ipaddress
import math
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.db.models import AuthFailure
from app.services.errors import RateLimited

WINDOW = timedelta(minutes=15)
FREE_ATTEMPTS = 5
MAX_WAIT = 15 * 60  # segundos
MAX_WAITING = 8

_turn = threading.Lock()
_waiting = threading.BoundedSemaphore(MAX_WAITING)


def _too_many(seconds: int) -> RateLimited:
    return RateLimited(f"Demasiados intentos. Espera {seconds} segundos.", retry_after=seconds)


@contextmanager
def turn() -> Iterator[None]:
    """Contraseñas y códigos se comprueban de uno en uno: cada comprobación gasta 32 MB y, a la vez, varias
    pasarían el límite antes de contarse ninguna. Esperan pocas: cada una ocupa un hilo de los que sirven
    las fotos."""
    if not _waiting.acquire(blocking=False):
        raise _too_many(5)
    try:
        with _turn:
            yield
    finally:
        _waiting.release()


def network_of(ip: str) -> str:
    """En IPv6 cada casa tiene un /64 entero: contando por dirección, cada intento estrenaría una."""
    address = ipaddress.ip_address(ip)
    return str(ipaddress.ip_network((address, 64), strict=False)) if address.version == 6 else str(address)


def keys(ip: str | None, *own: str) -> tuple[str, ...]:
    """Lo que cuenta un intento: lo suyo (la cuenta, la sesión, el enlace…) y la red de la que viene."""
    return (*own, f"ip:{network_of(ip)}") if ip else own


def count(db: Session, key: str) -> int:
    since = datetime.now(UTC) - WINDOW
    return db.scalar(select(func.count()).where(AuthFailure.key == key, AuthFailure.at > since)) or 0


def check(db: Session, *keys: str, free: int = FREE_ATTEMPTS) -> None:
    now = datetime.now(UTC)
    wait = 0.0
    for key in keys:
        attempts, last = db.execute(
            select(func.count(), func.max(AuthFailure.at)).where(
                AuthFailure.key == key, AuthFailure.at > now - WINDOW
            )
        ).one()
        if attempts >= free and last is not None:
            required = min(2 ** min(attempts - free, 10), MAX_WAIT)
            wait = max(wait, required - (now - last).total_seconds())
    if wait > 0:
        raise _too_many(max(1, math.ceil(wait)))


def record(db: Session, *keys: str) -> None:
    db.add_all(AuthFailure(key=key) for key in keys)
    db.flush()


def clear(db: Session, *keys: str) -> None:
    db.execute(delete(AuthFailure).where(AuthFailure.key.in_(keys)))


def purge_old(db: Session) -> int:
    result = db.execute(delete(AuthFailure).where(AuthFailure.at < datetime.now(UTC) - timedelta(days=1)))
    return int(result.rowcount)  # type: ignore[attr-defined]
