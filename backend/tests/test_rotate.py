"""Girar una foto: cambia cómo se ve y nunca el original."""

from __future__ import annotations

import os
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app.config import Settings
from app.jobs.worker import Worker
from app.media import rotate
from tests.conftest import make_client
from tests.helpers import Person, invite, join
from tests.media_files import make_jpeg, make_video, sha256
from tests.test_organize import batch
from tests.test_shares import make_album, share
from tests.test_uploads import drain, upload


def half_red(path: Path) -> Path:
    """La mitad de arriba roja y la de abajo azul: se ve hacia dónde está girada."""
    import pyvips

    top = pyvips.Image.black(400, 100, bands=3).linear(1, [255, 0, 0])
    bottom = pyvips.Image.black(400, 100, bands=3).linear(1, [0, 0, 255])
    top.join(bottom, "vertical").cast("uchar").copy(interpretation="srgb").jpegsave(str(path), Q=95)
    return path


def look(client: Person | TestClient, url: str) -> tuple[tuple[int, int], str]:
    """Tamaño de la imagen y qué lado es el rojo."""
    import pyvips

    response = client.get(url)
    assert response.status_code == 200, response.text
    image = pyvips.Image.new_from_buffer(response.content, "")
    w, h = image.width, image.height
    sides = {
        "arriba": (w // 2, h // 8),
        "derecha": (w - w // 8, h // 2),
        "abajo": (w // 2, h - h // 8),
        "izquierda": (w // 8, h // 2),
    }
    red = [name for name, at in sides.items() if image(*at)[0] > 200 and image(*at)[2] < 60]
    assert len(red) == 1, red
    return (w, h), red[0]


@pytest.fixture
def photo(owner: Person, worker: Worker, tmp_path: Path) -> str:
    asset = upload(owner, owner.spaces["Pareja"], half_red(tmp_path / "foto.jpg"))
    drain(worker)
    return asset


def test_turns_what_is_shown_and_can_be_undone(owner: Person, photo: str, tmp_path: Path) -> None:
    space, url = owner.spaces["Pareja"], f"/api/v1/assets/{photo}"
    before = owner.get(url).json()
    assert (before["width"], before["height"], before["rotation"]) == (400, 200, 0)
    assert look(owner, f"{url}/preview") == ((400, 200), "arriba")

    done = batch(owner, space, [photo], "rotate", degrees=90).json()
    assert done == {"count": 1, "undo": {"action": "rotate", "degrees": 270}}
    after = owner.get(url).json()
    assert (after["width"], after["height"], after["rotation"]) == (200, 400, 90)
    assert after["thumbhash"] != before["thumbhash"]
    assert look(owner, f"{url}/preview") == ((200, 400), "derecha")
    assert look(owner, f"{url}/thumb") == ((160, 320), "derecha")
    # El original que se descarga es el mismo, byte a byte.
    copy = tmp_path / "copia.jpg"
    copy.write_bytes(owner.get(f"{url}/original").content)
    assert sha256(copy) == before["sha256"]

    batch(owner, space, [photo], "rotate", degrees=90)
    assert look(owner, f"{url}/preview") == ((400, 200), "abajo")
    batch(owner, space, [photo], "rotate", degrees=270)
    assert batch(owner, space, [photo], **done["undo"]).json()["count"] == 1
    # La mancha de colores se vuelve a calcular y puede variar un poco; lo demás queda como estaba.
    assert owner.get(url).json() == {**before, "thumbhash": owner.get(url).json()["thumbhash"]}
    assert look(owner, f"{url}/preview")[1] == "arriba"


def test_only_photos_in_quarter_turns_by_who_can_edit(  # type: ignore[no-untyped-def]
    owner: Person, photo: str, worker: Worker, tmp_path: Path, engine: Engine, new_client
) -> None:
    space = owner.spaces["Pareja"]
    video = upload(owner, space, make_video(tmp_path / "video.mp4"))
    drain(worker)
    sin_procesar = upload(owner, space, make_jpeg(tmp_path / "nueva.jpg", pattern=3))
    assert batch(owner, space, [video, sin_procesar], "rotate", degrees=90).json() == {
        "count": 0,
        "undo": None,
    }
    assert batch(owner, space, [photo], "rotate", degrees=45).status_code == 422
    assert batch(owner, space, [photo], "rotate").status_code == 422
    lector = join(new_client(), engine, invite(owner, space, "viewer"), "lector")
    assert batch(lector, space, [photo], "rotate", degrees=90).status_code == 403
    assert owner.get(f"/api/v1/assets/{photo}").json()["rotation"] == 0


def test_too_many_at_once(owner: Person, photo: str, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services import batch as service

    monkeypatch.setattr(service, "MAX_ROTATE", 0)
    response = batch(owner, owner.spaces["Pareja"], [photo], "rotate", degrees=90)
    assert response.status_code == 422 and response.json()["code"] == "too_many"


def test_stays_turned_when_processed_again(
    owner: Person, photo: str, worker: Worker, engine: Engine, media_settings: Settings
) -> None:
    from app.media.process import process_asset
    from app.storage.files import Storage

    url = f"/api/v1/assets/{photo}"
    batch(owner, owner.spaces["Pareja"], [photo], "rotate", degrees=90)
    before = owner.get(url).json()
    with worker.sessions() as db:
        process_asset(db, Storage(media_settings.data_dir), uuid.UUID(photo))
        db.commit()
    assert owner.get(url).json() == before
    assert look(owner, f"{url}/preview") == ((200, 400), "derecha")


def test_each_space_keeps_its_own_turn(owner: Person, worker: Worker, tmp_path: Path) -> None:
    file = half_red(tmp_path / "foto.jpg")
    other = owner.post("/api/v1/spaces", json={"name": "Familia"}).json()["id"]
    here, there = upload(owner, owner.spaces["Pareja"], file), upload(owner, other, file)
    drain(worker)
    batch(owner, owner.spaces["Pareja"], [here], "rotate", degrees=180)
    assert look(owner, f"/api/v1/assets/{here}/thumb")[1] == "abajo"
    assert look(owner, f"/api/v1/assets/{there}/thumb")[1] == "arriba"


def test_public_links_show_it_turned(
    owner: Person, photo: str, media_settings: Settings, engine: Engine
) -> None:
    space = owner.spaces["Pareja"]
    batch(owner, space, [photo], "rotate", degrees=270)
    _, url = share(owner, space, make_album(owner, space, [photo]))
    with make_client(media_settings, engine) as guest:
        item = guest.get(url).json()["items"][0]
        assert (item["width"], item["height"], item["rotation"]) == (200, 400, 270)
        assert look(guest, f"{url}/items/{photo}/preview") == ((200, 400), "izquierda")


def test_the_turned_copy_follows_its_source(tmp_path: Path) -> None:
    base = tmp_path / "thumb.webp"
    assert rotate.rotated(base, 90) == base  # sin derivado no hay nada que girar

    import pyvips

    pyvips.Image.new_from_file(str(half_red(tmp_path / "a.jpg"))).webpsave(str(base))
    turned = rotate.rotated(base, 90)
    first = turned.stat().st_mtime_ns
    assert rotate.rotated(base, 90).stat().st_mtime_ns == first
    os.utime(base, ns=(first + 10, first + 10))
    assert rotate.rotated(base, 90).stat().st_mtime_ns != first
    assert sorted(p.name for p in tmp_path.glob("*.webp")) == ["thumb-90.webp", "thumb.webp"]
