"""El móvil repite un trozo mientras la petición anterior sigue viva: el original nunca queda a medias."""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from starlette.types import Message, Receive, Scope, Send

from app.api import uploads
from app.config import Settings
from app.main import create_app
from tests.helpers import Person, setup_admin
from tests.media_files import make_jpeg
from tests.test_uploads import TUS, tus_create, tus_patch

WAIT = 10


class SlowNetwork:
    """Parte en dos el cuerpo de la petición marcada y guarda la segunda mitad hasta que se le diga."""

    def __init__(self, app) -> None:  # type: ignore[no-untyped-def]
        self.app = app
        self.state = app.state
        self.halfway = threading.Event()
        self.rest = threading.Event()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or (b"x-slow", b"1") not in scope["headers"]:
            await self.app(scope, receive, send)
            return
        body = (await receive())["body"]
        parts = iter((body[: len(body) // 2], body[len(body) // 2 :]))

        async def slow_receive() -> Message:
            part = next(parts, None)
            if part is None:
                return await receive()
            if part is not body[: len(body) // 2] and not self.halfway.is_set():
                self.halfway.set()
                await asyncio.to_thread(self.rest.wait, WAIT)
                return {"type": "http.request", "body": part, "more_body": False}
            return {"type": "http.request", "body": part, "more_body": True}

        await self.app(scope, slow_receive, send)


@pytest.fixture
def network(media_settings: Settings, engine: Engine) -> SlowNetwork:
    return SlowNetwork(create_app(media_settings, engine))


@pytest.fixture
def owner(network: SlowNetwork, media_settings: Settings, engine: Engine) -> Iterator[Person]:
    headers = {"Origin": media_settings.public_origin, "X-Carrete-Request": "1"}
    with TestClient(network, base_url=media_settings.public_url, headers=headers) as client:
        yield setup_admin(client, engine)


def _originals(settings: Settings) -> list[Path]:
    return [path for path in (settings.data_dir / "originals").rglob("*") if path.is_file()]


def test_repeated_while_the_file_is_being_checked(
    owner: Person, tmp_path: Path, media_settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    photo = make_jpeg(tmp_path / "foto.jpg")
    data = photo.read_bytes()
    checked, go_on = threading.Event(), threading.Event()
    real = uploads.sha256_file

    def slow_check(path: Path) -> str:
        result = real(path)
        checked.set()
        go_on.wait(WAIT)
        return result

    monkeypatch.setattr(uploads, "sha256_file", slow_check)
    location = tus_create(owner, owner.spaces["Pareja"], photo).headers["location"]
    assert tus_patch(owner, location, data[:5000], 0).status_code == 204
    with ThreadPoolExecutor(2) as pool:
        first = pool.submit(tus_patch, owner, location, data[5000:], 5000)
        assert checked.wait(WAIT)
        # Repite solo un pedazo: si llegara a abrir el fichero, lo dejaría recortado.
        again = pool.submit(tus_patch, owner, location, data[5000:5100], 5000)
        cancelled = owner.client.delete(location, headers=TUS)
        assert (cancelled.status_code, cancelled.json()["code"]) == (409, "upload_finishing")
        assert not again.done()
        go_on.set()
        assert first.result(WAIT).status_code == 204
        repeated = again.result(WAIT)
    assert (repeated.status_code, repeated.json()["code"]) == (409, "offset_mismatch")
    assert owner.client.head(location, headers=TUS).status_code == 404  # terminó: no hay nada que reanudar
    assert [path.read_bytes() for path in _originals(media_settings)] == [data]


def test_repeated_while_still_arriving(
    owner: Person, network: SlowNetwork, tmp_path: Path, media_settings: Settings
) -> None:
    """Gana la última: la que se quedó colgada no vuelve a escribir, ni siquiera en el original."""
    photo = make_jpeg(tmp_path / "foto.jpg")
    data = photo.read_bytes()
    location = tus_create(owner, owner.spaces["Pareja"], photo).headers["location"]
    hung = {
        **TUS,
        "Upload-Offset": "0",
        "Content-Type": "application/offset+octet-stream",
        "X-Slow": "1",
    }
    with ThreadPoolExecutor(1) as pool:
        first = pool.submit(owner.patch, location, content=b"x" * len(data), headers=hung)
        assert network.halfway.wait(WAIT)
        assert tus_patch(owner, location, data, 0).headers["carrete-asset-id"]
        network.rest.set()
        late = first.result(WAIT)
    assert (late.status_code, late.json()["code"]) == (409, "offset_mismatch")
    assert [path.read_bytes() for path in _originals(media_settings)] == [data]


def test_an_upload_without_its_file_starts_again(
    owner: Person, tmp_path: Path, media_settings: Settings
) -> None:
    """Como tras un apagón entre guardar el original y apuntarlo."""
    photo = make_jpeg(tmp_path / "foto.jpg")
    location = tus_create(owner, owner.spaces["Pareja"], photo).headers["location"]
    for path in (media_settings.data_dir / "uploads").glob("*.part"):
        path.unlink()
    response = tus_patch(owner, location, photo.read_bytes(), 0)
    assert (response.status_code, response.json()["code"]) == (404, "upload_gone")
    assert owner.client.head(location, headers=TUS).status_code == 404
    assert tus_create(owner, owner.spaces["Pareja"], photo).status_code == 201
