"""Acceso a PostgreSQL: motor y sesiones de SQLAlchemy."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings

POOL_SIZE = 5
MAX_OVERFLOW = 5
# Peticiones de la web que usan la base a la vez (ver app.api.turns). Menos que conexiones: la que tiene turno
# nunca espera por una, y quedan dos para /readyz y /metrics, que van sin turno.
MAX_REQUESTS = POOL_SIZE + MAX_OVERFLOW - 2


def build_engine(database_url: str) -> Engine:
    return create_engine(
        database_url,
        pool_size=POOL_SIZE,
        max_overflow=MAX_OVERFLOW,
        pool_pre_ping=True,
        pool_recycle=1800,
        connect_args={"connect_timeout": 5, "application_name": "carrete"},
    )


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    return build_engine(get_settings().database_url)


@lru_cache(maxsize=1)
def get_sessionmaker() -> sessionmaker[Session]:
    return sessionmaker(bind=get_engine(), expire_on_commit=False)


@contextmanager
def session_scope() -> Iterator[Session]:
    """Sesión con transacción: confirma al salir bien y deshace ante cualquier error."""
    session = get_sessionmaker()()
    try:
        yield session
        session.commit()
    except BaseException:
        session.rollback()
        raise
    finally:
        session.close()
