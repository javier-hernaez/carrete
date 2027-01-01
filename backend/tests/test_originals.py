"""La misma foto con y sin ubicación es una sola, y se queda con el original que la tiene."""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.db.models import Asset, Blob
from app.jobs.worker import Worker
from app.media import redacted
from app.services.originals import Recovered, recover
from app.storage.files import Storage
from app.storage.purge import purge_unreferenced_blobs
from tests.android_files import android_video, without_gps
from tests.helpers import Person
from tests.media_files import make_jpeg, sha256
from tests.test_uploads import drain, tus_create, tus_patch, upload

PRAGUE = (50.087, 14.421)


@pytest.fixture
def whole(tmp_path: Path) -> Path:
    return make_jpeg(tmp_path / "IMG_1.jpg", exif_date="2026:10:24 15:50:02", gps=PRAGUE, make="Xiaomi")


@pytest.fixture
def bare(whole: Path, tmp_path: Path) -> Path:
    return without_gps(whole, tmp_path / "1000113497.jpg")


def _items(person: Person, **params: str) -> list[dict]:  # type: ignore[type-arg]
    return person.get(f"/api/v1/spaces/{person.spaces['Pareja']}/assets", params=params).json()["items"]


def _album(person: Person, name: str = "Praga") -> str:
    return person.post(f"/api/v1/spaces/{person.spaces['Pareja']}/albums", json={"name": name}).json()["id"]


def _batch(person: Person, action: str, ids: list[str], **params: object) -> None:
    body = {"action": action, "ids": ids, **params}
    response = person.post(f"/api/v1/spaces/{person.spaces['Pareja']}/assets/batch", json=body)
    assert response.status_code == 200, response.text


def _force_second(sessions: sessionmaker[Session], settings: Settings, source: Path, like: str) -> str:
    """Otra ficha con la misma foto, como las que entraban antes."""
    storage = Storage(settings.data_dir)
    sha = sha256(source)
    temp = storage.uploads / "x.part"
    temp.parent.mkdir(parents=True, exist_ok=True)
    temp.write_bytes(source.read_bytes())
    storage.commit_original(temp, sha, "jpg")
    with sessions() as db:
        first = db.scalars(select(Asset).where(Asset.id == like)).one()
        blob = Blob(sha256=sha, size_bytes=source.stat().st_size, mime="image/jpeg", ext="jpg", ref_count=1)
        db.add(blob)
        db.flush()
        second = Asset(
            space_id=first.space_id,
            blob_id=blob.id,
            kind="photo",
            original_filename=source.name,
            taken_at_local=first.taken_at_local,
        )
        db.add(second)
        db.flush()
        from app.jobs import queue

        queue.enqueue(db, "process_asset", {"asset_id": str(second.id)})
        db.commit()
        return str(second.id)


def test_fuller_only_accepts_zeroed_bytes(tmp_path: Path) -> None:
    def write(name: str, data: bytes) -> Path:
        path = tmp_path / name
        path.write_bytes(data)
        return path

    far = bytes([7]) * redacted.CHUNK
    entire, zeroed = write("a", far + b"abcdef"), write("b", far + b"ab\0\0ef")
    assert redacted.fuller(entire, zeroed) == entire and redacted.fuller(zeroed, entire) == entire
    assert redacted.fuller(entire, write("c", far + b"abXdef")) is None  # otra foto
    assert redacted.fuller(entire, write("d", far + b"ab\0\0e")) is None  # otro tamaño
    assert redacted.fuller(zeroed, write("e", far + b"\0bcdef")) is None  # a cada una le falta algo
    assert redacted.fuller(zeroed, write("g", far + b"ab\0d\0f")) is None
    assert redacted.fuller(entire, write("f", entire.read_bytes())) is None  # idénticas


def test_uploading_again_fills_in_the_location(
    owner: Person, worker: Worker, whole: Path, bare: Path, media_settings: Settings, engine: Engine
) -> None:
    space = owner.spaces["Pareja"]
    asset = upload(owner, space, bare)
    drain(worker)
    assert owner.get(f"/api/v1/assets/{asset}").json()["lat"] is None
    album = _album(owner)
    _batch(owner, "add_album", [asset], album_id=album)
    _batch(owner, "favorite", [asset], value=True)
    assert owner.post(f"/api/v1/assets/{asset}/comments", json={"body": "¡Qué frío!"}).status_code == 201

    created = tus_create(owner, space, whole, album=album)
    done = tus_patch(owner, created.headers["location"], whole.read_bytes(), 0)
    assert done.headers["carrete-asset-id"] == asset and done.headers["carrete-duplicate"] == "1"
    # Sigue a la vista mientras se vuelve a procesar
    assert owner.get(f"/api/v1/assets/{asset}/thumb").status_code == 200
    drain(worker)

    (only,) = _items(owner)
    detail = owner.get(f"/api/v1/assets/{asset}").json()
    assert only["id"] == asset and only["is_favorite"]
    assert (detail["lat"], detail["lon"]) == pytest.approx(PRAGUE, abs=1e-3)
    assert detail["sha256"] == sha256(whole) and detail["processing_state"] == "ready"
    assert len(_items(owner, album_id=album)) == 1
    assert len(owner.get(f"/api/v1/assets/{asset}/comments").json()) == 1
    assert owner.get(f"/api/v1/assets/{asset}/original").content == whole.read_bytes()

    # El original de antes se guarda 30 días y entonces se borra
    storage = Storage(media_settings.data_dir)
    old = storage.original_path(sha256(bare), "jpg")
    with Session(engine) as db:
        assert purge_unreferenced_blobs(db, storage) == 0 and old.exists()
        db.execute(text("UPDATE blobs SET purge_after = now() WHERE purge_after IS NOT NULL"))
        assert purge_unreferenced_blobs(db, storage) == 1 and not old.exists()
        db.commit()
        assert db.execute(text("SELECT ref_count FROM blobs ORDER BY ref_count")).scalars().all() == [0, 1]
    assert owner.get(f"/api/v1/assets/{asset}/thumb").status_code == 200
    # Y otra vez más no hace falta ni mandarla
    assert tus_create(owner, space, whole).status_code == 409


def test_copy_without_location_adds_nothing(
    owner: Person, worker: Worker, whole: Path, bare: Path, media_settings: Settings, engine: Engine
) -> None:
    asset = upload(owner, owner.spaces["Pareja"], whole)
    drain(worker)
    assert upload(owner, owner.spaces["Pareja"], bare) == asset
    drain(worker)
    assert len(_items(owner)) == 1
    detail = owner.get(f"/api/v1/assets/{asset}").json()
    assert detail["sha256"] == sha256(whole) and detail["lat"] is not None
    storage = Storage(media_settings.data_dir)
    with Session(engine) as db:
        assert purge_unreferenced_blobs(db, storage) == 1
        db.commit()
    assert not storage.original_path(sha256(bare), "jpg").exists()
    assert storage.original_path(sha256(whole), "jpg").exists()


def test_location_set_by_hand_wins(
    owner: Person, worker: Worker, whole: Path, bare: Path, sessions: sessionmaker[Session]
) -> None:
    asset = upload(owner, owner.spaces["Pareja"], bare)
    drain(worker)
    _batch(owner, "set_location", [asset], lat=48.2, lon=16.37)
    assert upload(owner, owner.spaces["Pareja"], whole) == asset
    drain(worker)
    detail = owner.get(f"/api/v1/assets/{asset}").json()
    assert (detail["lat"], detail["lon"]) == (48.2, 16.37) and detail["sha256"] == sha256(whole)


def test_trash_and_copies(
    owner: Person,
    worker: Worker,
    whole: Path,
    bare: Path,
    sessions: sessionmaker[Session],
    media_settings: Settings,
) -> None:
    space = owner.spaces["Pareja"]
    # La que no tiene ubicación, en la papelera: subir la entera la recupera ya completa
    first = upload(owner, space, bare)
    drain(worker)
    _batch(owner, "trash", [first])
    assert upload(owner, space, whole) == first
    drain(worker)
    assert [a["id"] for a in _items(owner)] == [first]

    # Con la entera a la vista y la otra en la papelera, subir otra vez la otra no la saca de ahí
    second = _force_second(sessions, media_settings, _another(bare), first)
    drain(worker)
    _batch(owner, "trash", [second])
    assert upload(owner, space, _another(bare)) == first
    assert [a["id"] for a in _items(owner)] == [first]

    # Al revés: la entera en la papelera vuelve y recoge lo de la que estaba a la vista
    _batch(owner, "restore", [second])
    _batch(owner, "favorite", [second], value=True)
    _batch(owner, "trash", [first])
    assert upload(owner, space, whole) == first
    (only,) = _items(owner)
    assert only["id"] == first and only["is_favorite"]


def _another(bare: Path) -> Path:
    """La misma foto sin ubicación, borrada de otra manera: también falta la marca de la cámara."""
    target = bare.with_name("otra.jpg")
    target.write_bytes(bare.read_bytes().replace(b"Xiaomi", bytes(6)))
    return target


def test_recover_merges_what_was_already_there(
    owner: Person,
    worker: Worker,
    whole: Path,
    bare: Path,
    tmp_path: Path,
    sessions: sessionmaker[Session],
    media_settings: Settings,
) -> None:
    space = owner.spaces["Pareja"]
    old = upload(owner, space, bare)
    drain(worker)
    album = _album(owner)
    tag = owner.post(f"/api/v1/spaces/{space}/tags", json={"name": "Ana"}).json()["id"]
    _batch(owner, "add_album", [old], album_id=album)
    _batch(owner, "add_tag", [old], tag_id=tag)
    _batch(owner, "rotate", [old], degrees=90)
    _batch(owner, "set_date", [old], taken_at="2026-10-24T16:00:00")
    _batch(owner, "review", [old], state="kept")
    owner.patch(f"/api/v1/spaces/{space}/albums/{album}", json={"cover_asset_id": old})
    owner.post(f"/api/v1/assets/{old}/comments", json={"body": "Puente de Carlos"})
    new = _force_second(sessions, media_settings, whole, old)
    alone = upload(
        owner, space, without_gps(make_jpeg(tmp_path / "b.jpg", gps=PRAGUE, pattern=1), tmp_path / "c.jpg")
    )
    drain(worker)
    with sessions() as db:
        db.execute(
            text(
                "INSERT INTO year_reviews (id, space_id, year, picks) "
                "SELECT id, space_id, 2026, :p FROM assets LIMIT 1"
            ),
            {"p": f'["{alone}", "{old}"]'},
        )
        db.commit()
    assert len(_items(owner)) == 3

    storage = Storage(media_settings.data_dir)
    with sessions() as db:
        assert recover(db, storage) == Recovered(merged=1, videos=0, missing=1)
        db.commit()
    assert {a["id"] for a in _items(owner)} == {new, alone}
    detail = owner.get(f"/api/v1/assets/{new}").json()
    assert detail["taken_at"] == "2026-10-24T16:00:00" and detail["review_state"] == "kept"
    assert detail["lat"] == pytest.approx(PRAGUE[0], abs=1e-3)
    assert (detail["width"], detail["height"]) == (480, 640)
    assert [a["id"] for a in _items(owner, album_id=album)] == [new]
    assert [a["id"] for a in _items(owner, tag_id=tag)] == [new]
    assert len(owner.get(f"/api/v1/assets/{new}/comments").json()) == 1
    (shown,) = owner.get(f"/api/v1/spaces/{space}/albums").json()
    assert shown["cover_asset_id"] == new
    assert [a["id"] for a in _items(owner, trashed="true")] == [old]
    with sessions() as db:
        assert db.execute(text("SELECT picks FROM year_reviews")).scalar_one() == [alone, new]
        assert recover(db, storage) == Recovered(merged=0, videos=0, missing=1)  # otra vez no hace nada


def test_video_keeps_its_place_in_the_draft(
    owner: Person,
    worker: Worker,
    tmp_path: Path,
    sessions: sessionmaker[Session],
    media_settings: Settings,
) -> None:
    space = owner.spaces["Pareja"]
    clip = android_video(tmp_path / "v.mp4", "+48.1986+016.3755/", allowed=False)
    assert redacted.draft_position(clip) == (48.1986, 16.3755)
    assert redacted.draft_position(make_jpeg(tmp_path / "no.jpg")) is None
    asset = upload(owner, space, clip, chunk=1 << 20)
    drain(worker)
    detail = owner.get(f"/api/v1/assets/{asset}").json()
    assert detail["processing_state"] == "ready" and detail["lat"] == pytest.approx(48.1986)

    # Uno que se procesó antes de mirar ahí
    with sessions() as db:
        db.execute(text("UPDATE assets SET lat = NULL, lon = NULL, place_id = NULL, place_name = NULL"))
        db.commit()
        assert recover(db, Storage(media_settings.data_dir)).videos == 1
        db.commit()
    detail = owner.get(f"/api/v1/assets/{asset}").json()
    assert detail["lon"] == pytest.approx(16.3755) and detail["place_name"]
    # Y el vídeo entero, cuando llega, ocupa su sitio
    entire = android_video(tmp_path / "w.mp4", "+48.1986+016.3755/", allowed=True)
    assert upload(owner, space, entire, chunk=1 << 20) == asset


def test_locations_command(
    owner: Person,
    worker: Worker,
    whole: Path,
    bare: Path,
    sessions: sessionmaker[Session],
    media_settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    from app import cli

    old = upload(owner, owner.spaces["Pareja"], bare)
    _force_second(sessions, media_settings, whole, old)
    drain(worker)
    monkeypatch.setattr(cli, "_load_settings", lambda: media_settings)
    monkeypatch.setattr("app.db.get_sessionmaker", lambda: sessions)
    cli.main(["locations"])
    assert "No se ha cambiado nada" in capsys.readouterr().out and len(_items(owner)) == 2
    cli.main(["locations", "--apply"])
    assert "a la papelera: 1" in capsys.readouterr().out and len(_items(owner)) == 1
