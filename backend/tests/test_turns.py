"""Muchas peticiones a la vez: la web no se para y nadie retiene la base mientras espera a la red."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.dependencies.models import Dependant
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.pool import QueuePool
from starlette.types import Message, Receive, Scope, Send

from app.api import turns
from app.api.deps import get_db
from app.config import Settings
from app.db import build_engine
from app.main import create_app
from tests.conftest import make_client
from tests.helpers import setup_admin
from tests.media_files import make_jpeg
from tests.test_uploads import upload


def test_a_burst_does_not_stop_the_web(media_settings: Settings, engine: Engine) -> None:
    """Más peticiones que hilos, con las conexiones que hay de verdad: antes se paraba todo medio minuto."""
    real = build_engine(media_settings.database_url)
    with make_client(media_settings, real) as client, ThreadPoolExecutor(150) as pool:
        owner = setup_admin(client, engine)
        inside = list(pool.map(lambda _: owner.get("/api/v1/me").status_code, range(300)))
        outside = list(pool.map(lambda _: client.get("/api/v1/setup").status_code, range(300)))
    real.dispose()
    assert inside == [200] * 300
    assert outside == [200] * 300


class Spy:
    """Envuelve la web, con un solo turno, y apunta qué retiene cada vez que habla con la red."""

    def __init__(self, app: FastAPI, engine: Engine) -> None:
        self.app = app
        self.state = app.state
        self.engine = engine
        self.seen: list[tuple[str, int, bool]] = []
        self.state.turns = asyncio.Semaphore(1)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def spied_receive() -> Message:
            self.note("receive")
            return await receive()

        async def spied_send(message: Message) -> None:
            self.note(message["type"])
            await send(message)

        await self.app(scope, spied_receive, spied_send)

    def note(self, what: str) -> None:
        pool = self.engine.pool
        assert isinstance(pool, QueuePool)
        self.seen.append((what, pool.checkedout(), self.state.turns.locked()))


def test_the_network_is_never_waited_for_with_the_database_taken(
    media_settings: Settings, engine: Engine, tmp_path: Path
) -> None:
    """Ni al recibir un trozo ni al enviar una descarga. Y con un solo turno se ve que siempre vuelve."""
    spy = Spy(create_app(media_settings, engine), engine)
    headers = {"Origin": media_settings.public_origin, "X-Carrete-Request": "1"}
    with TestClient(spy, base_url=media_settings.public_url, headers=headers) as client:
        owner = setup_admin(client, engine)
        space = owner.get("/api/v1/me").json()["spaces"][0]["id"]
        asset = upload(owner, space, make_jpeg(tmp_path / "foto.jpg"))
        assert owner.get(f"/api/v1/assets/{asset}/original").status_code == 200
        assert owner.get("/api/v1/assets/no-es-un-id/thumb").status_code == 422
        assert owner.get(f"/api/v1/assets/{space}/thumb").status_code == 404
        client.cookies.clear()
        assert client.get("/api/v1/me").status_code == 401
    assert {what for what, _, _ in spy.seen} >= {"receive", "http.response.start", "http.response.body"}
    assert [entry for entry in spy.seen if entry[1] or entry[2]] == []


def test_waiting_too_long_is_a_503(
    settings: Settings, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(turns, "WAIT", 0.05)
    with make_client(settings, engine) as client:
        client.app.state.turns = asyncio.Semaphore(0)  # type: ignore[attr-defined]
        response = client.get("/api/v1/setup")
        assert (response.status_code, response.json()["code"]) == (503, "busy")
        assert response.headers["retry-after"] == "5"
        # Las comprobaciones de salud no piden turno: Docker no reinicia la web por estar ocupada.
        assert client.get("/healthz").status_code == 200
        assert client.get("/readyz").status_code == 200


def test_every_route_closes_the_session_before_answering(settings: Settings, engine: Engine) -> None:
    def below(dependant: Dependant) -> Iterator[Dependant]:
        for child in dependant.dependencies:
            yield child
            yield from below(child)

    routes = iter_route_contexts(create_app(settings, engine).routes)
    dependants = [route.dependant for route in routes if hasattr(route, "dependant")]
    scopes = [d.scope for dependant in dependants for d in below(dependant) if d.call is get_db]
    assert len(scopes) > 50
    assert set(scopes) == {"function"}
