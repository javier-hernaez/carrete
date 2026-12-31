"""Resumen del año: reparto, cifras, vídeo y qué pasa cuando se borra algo de lo que salía."""

from __future__ import annotations

import json
import subprocess
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.db.models import Asset, Blob, Job, YearReview
from app.jobs.worker import Worker
from app.media import reel
from app.services import years
from app.storage.files import Storage
from tests.helpers import Person, invite, join
from tests.media_files import make_jpeg, make_video
from tests.test_organize import batch
from tests.test_uploads import drain, upload

# --- Reparto ---------------------------------------------------------------------------------------------


def test_shares_favours_the_big_ones_without_starving_the_rest() -> None:
    assert sum(years.shares([540, 155], 24)) == 24
    big, small = years.shares([540, 155], 24)
    assert big > small >= 7
    assert years.shares([1, 1, 500], 10) == [1, 1, 8]
    assert years.shares([2, 1], 10) == [2, 1]
    assert years.shares([], 5) == []


def fake(n: int, *, phash: int | None = None, favorite: bool = False, day: int = 1) -> Asset:
    when = datetime(2026, 5, day, 10) + timedelta(minutes=n)
    # Huellas muy distintas entre sí salvo que se pida lo contrario.
    code = phash if phash is not None else (n * 0x9E3779B97F4A7C15) & 0x7FFFFFFFFFFFFFFF
    return Asset(id=uuid.UUID(int=n + 1), taken_at_local=when, phash=code, is_favorite=favorite, kind="photo")


def test_spread_covers_the_day_and_skips_near_duplicates() -> None:
    assets = [fake(n) for n in range(40)]
    chosen = years.spread(assets, 4, lambda a: 1.0)
    minutes = [(a.taken_at_local - assets[0].taken_at_local).seconds // 60 for a in chosen]
    assert [m // 10 for m in minutes] == [0, 1, 2, 3]

    burst = [fake(n, phash=7) for n in range(10)]
    assert len(years.spread(burst, 5, lambda a: 1.0)) == 1


def test_favorites_go_first() -> None:
    assets = [fake(n, favorite=n in (3, 4)) for n in range(40)]
    assert {assets[3].id, assets[4].id} <= {a.id for a in years.spread(assets, 3, lambda a: 0.0)}


def test_season() -> None:
    assert years.season(date(2026, 12, 14)) is None
    assert years.season(date(2026, 12, 31)) == 2026
    assert years.season(date(2027, 1, 31)) == 2026
    assert years.season(date(2027, 2, 1)) is None


def test_quality_prefers_sharp_photos(tmp_path: Path) -> None:
    import pyvips

    noise = pyvips.Image.gaussnoise(800, 600, sigma=60, mean=128).cast("uchar")
    noise.pngsave(str(tmp_path / "nitida.png"))
    noise.gaussblur(6).cast("uchar").pngsave(str(tmp_path / "movida.png"))
    pyvips.Image.black(800, 600).pngsave(str(tmp_path / "negra.png"))
    sharp, blurred, black = (years.quality(tmp_path / f"{n}.png") for n in ("nitida", "movida", "negra"))
    assert sharp > blurred > black


# --- Vídeo -----------------------------------------------------------------------------------------------


def probe(path: Path) -> dict[str, object]:
    args = [
        "ffprobe",
        "-v",
        "error",
        "-count_frames",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        str(path),
    ]
    return json.loads(subprocess.run(args, capture_output=True, check=True).stdout)


def test_reel_joins_cards_photos_and_clips(tmp_path: Path) -> None:
    tall = make_jpeg(tmp_path / "alta.jpg", size=(600, 800))
    wide = make_jpeg(tmp_path / "ancha.jpg", size=(800, 600))
    short = make_video(tmp_path / "corto.mp4", seconds=1.0)  # más corto que su trozo: se completa
    scenes: list[reel.Scene] = [
        reel.Card("2026", ("Tú & yo <b>",), accent=True),
        reel.Stills((tall,)),
        reel.Stills((wide, wide)),
        reel.Clip(short, 0.0, 2.0),
    ]
    target = tmp_path / "videos" / "resumen.mp4"
    duration = reel.render(scenes, target)
    info = probe(target)
    (stream,) = info["streams"]  # type: ignore[misc]
    assert (stream["width"], stream["height"], stream["codec_name"]) == (1080, 1920, "h264")
    assert int(stream["nb_read_frames"]) == round(duration / 1000 * reel.FPS)
    assert abs(float(info["format"]["duration"]) * 1000 - duration) < 100  # type: ignore[index]
    # Se ve entero sin un solo error y no quedan trozos sueltos.
    decode = ["ffmpeg", "-v", "error", "-i", str(target), "-f", "null", "-"]
    assert subprocess.run(decode, capture_output=True, check=True).stderr == b""
    assert [p.name for p in target.parent.iterdir()] == ["resumen.mp4"]


def test_long_names_stay_inside_the_frame() -> None:
    card = reel.Card("Septiembre", ("Un álbum con un nombre larguísimo que no cabe en una sola línea " * 3,))
    image = reel._card(card)
    assert (image.width, image.height) == (reel.WIDTH, reel.HEIGHT)
    border = image.crop(reel.WIDTH - reel.MARGIN + 2, 0, reel.MARGIN - 2, reel.HEIGHT)
    assert border.max() == 0


# --- API -------------------------------------------------------------------------------------------------


def fill(owner: Person, space: str, tmp_path: Path) -> list[str]:
    ids = []
    plan = [("05:01 10", 1), ("05:01 12", 2), ("05:03 09", 3), ("11:20 18", 4)]
    for when, n in plan:
        path = make_jpeg(
            tmp_path / f"f{n}.jpg",
            exif_date=f"2026:{when}:00:00",
            pattern=n,
            color=(50 * n, 200 - 40 * n, 90),
        )
        ids.append(upload(owner, space, path))
    return ids


def test_year_review_from_upload_to_video(
    owner: Person, worker: Worker, tmp_path: Path, media_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    space = owner.spaces["Pareja"]
    url = f"/api/v1/spaces/{space}/years/2026"
    assert owner.post(f"{url}/video", json={}).json()["code"] == "empty_year"
    ids = fill(owner, space, tmp_path)
    upload(owner, space, make_video(tmp_path / "v.mp4", seconds=2.5, creation="2026-05-03T09:30:00Z"))
    upload(owner, space, make_jpeg(tmp_path / "vieja.jpg", exif_date="2025:12:31 23:59:00"))
    drain(worker)
    album = owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Mayo en el río"}).json()["id"]
    batch(owner, space, ids[:3], "add_album", album_id=album)

    before = owner.get(url).json()
    assert (before["photos"], before["videos"], before["days"]) == (4, 1, 3)
    assert {m["month"]: m["count"] for m in before["months"] if m["count"]} == {5: 4, 11: 1}
    assert before["busiest"]["count"] == 2
    assert [(a["name"], a["count"]) for a in before["albums"]] == [("Mayo en el río", 3)]
    assert before["video"] is None and before["picks"] == []
    assert owner.get(f"{url}/video").status_code == 404

    assert owner.post(f"{url}/video", json={}).json() == {"state": "queued"}
    owner.post(f"{url}/video", json={})  # pulsar dos veces no lo encarga dos veces
    with sessions() as db:
        assert len(list(db.scalars(select(Job).where(Job.kind == "build_year", Job.state == "queued")))) == 1
    drain(worker)

    done = owner.get(url).json()
    assert done["video"]["state"] == "ready" and done["video"]["available"] is True, done["video"]
    times = [p["taken_at"] for p in done["picks"]]
    assert times == sorted(times) and "video" in {p["kind"] for p in done["picks"]}
    video = owner.get(f"{url}/video", headers={"Range": "bytes=0-99"})
    assert video.status_code == 206 and video.headers["content-type"] == "video/mp4"
    assert "attachment" in owner.get(f"{url}/video?download=true").headers["content-disposition"]

    # Quitar una y rehacerlo; y volver a contar con ella
    gone = next(p["id"] for p in done["picks"] if p["kind"] == "photo")
    owner.post(f"{url}/video", json={"exclude": [gone]})
    drain(worker)
    without = owner.get(url).json()
    assert gone not in {p["id"] for p in without["picks"]} and without["video"]["excluded"] == 1
    owner.post(f"{url}/video", json={"reset": True})
    drain(worker)
    again = owner.get(url).json()
    assert gone in {p["id"] for p in again["picks"]} and again["video"]["excluded"] == 0

    # Una foto nueva se anuncia, pero no cambia el vídeo por su cuenta
    upload(owner, space, make_jpeg(tmp_path / "n.jpg", exif_date="2026:12:31 20:00:00", color=(9, 9, 200)))
    drain(worker)
    assert owner.get(url).json()["video"]["new_items"] == 1

    # Lo que se borra no se puede seguir viendo en el vídeo, y la purga lo quita del disco
    batch(owner, space, [gone], "trash")
    after = owner.get(url).json()
    assert after["video"]["available"] is False
    assert owner.get(f"{url}/video").status_code == 404
    storage = Storage(media_settings.data_dir)
    assert len(list(storage.years.iterdir())) == 1
    with sessions() as db:
        assert years.drop_outdated(db, storage) == 1
        db.commit()
    assert list(storage.years.iterdir()) == []


def test_doubtful_dates_only_when_there_is_nothing_better(
    owner: Person, worker: Worker, tmp_path: Path
) -> None:
    space, year = owner.spaces["Pareja"], datetime.now().year
    url = f"/api/v1/spaces/{space}/years/{year}"
    doubtful = upload(owner, space, make_jpeg(tmp_path / "sin.jpg", pattern=1))
    drain(worker)
    owner.post(f"{url}/video", json={})
    drain(worker)
    assert [p["id"] for p in owner.get(url).json()["picks"]] == [doubtful]
    sure = upload(
        owner, space, make_jpeg(tmp_path / "con.jpg", exif_date=f"{year}:01:02 10:00:00", pattern=2)
    )
    drain(worker)
    owner.post(f"{url}/video", json={})
    drain(worker)
    assert [p["id"] for p in owner.get(url).json()["picks"]] == [sure]


def test_viewer_can_watch_but_not_build(
    owner: Person, worker: Worker, tmp_path: Path, engine: Engine, new_client
) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    fill(owner, space, tmp_path)
    drain(worker)
    guest = join(new_client(), engine, invite(owner, space, "viewer"), "ana")
    url = f"/api/v1/spaces/{space}/years/2026"
    assert guest.get(url).status_code == 200
    assert guest.post(f"{url}/video", json={}).status_code == 403


def test_a_broken_build_is_marked_and_can_be_retried(
    owner: Person,
    worker: Worker,
    tmp_path: Path,
    sessions: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.jobs import tasks

    space = owner.spaces["Pareja"]
    fill(owner, space, tmp_path)
    drain(worker)
    with sessions() as db:
        review = years.request(db, uuid.UUID(space), 2026)
        payload = {"review_id": str(review.id)}
        review.state = "running"
        tasks.build_year_failed(db, payload, "ffmpeg falló")
        assert (review.state, review.error) == ("failed", "ffmpeg falló")
        assert tasks.build_year_retry(db, payload) is True and review.state == "queued"
        assert tasks.build_year_retry(db, payload) is False


def test_an_empty_preview_does_not_stop_the_video_and_gets_repaired(
    owner: Person, worker: Worker, tmp_path: Path, media_settings: Settings, sessions: sessionmaker[Session]
) -> None:
    from app.media.process import repair

    space = owner.spaces["Pareja"]
    ids = fill(owner, space, tmp_path)
    clip = upload(owner, space, make_video(tmp_path / "clip.mp4", codec="mpeg4"))
    drain(worker)
    storage = Storage(media_settings.data_dir)
    with sessions() as db:
        folders = {
            str(asset): storage.derivative_dir(sha)
            for asset, sha in db.execute(select(Asset.id, Blob.sha256).join(Blob, Blob.id == Asset.blob_id))
        }
    for folder in (folders[ids[0]], folders[clip]):  # como los deja un apagón
        for path in folder.iterdir():
            path.write_bytes(b"")

    url = f"/api/v1/spaces/{space}/years/2026"
    owner.post(f"{url}/video", json={})
    drain(worker)
    body = owner.get(url).json()
    assert body["video"]["state"] == "ready"
    assert ids[0] not in [p["id"] for p in body["picks"]]

    with sessions() as db:
        before = db.get(Asset, uuid.UUID(ids[0])).updated_at  # type: ignore[union-attr]
        assert repair(db, storage) == 2
        assert repair(db, storage) == 0
        assert db.get(Asset, uuid.UUID(ids[0])).updated_at == before  # type: ignore[union-attr]
    assert (folders[ids[0]] / "thumb.webp").read_bytes()[:4] == b"RIFF"
    assert (folders[clip] / "video.mp4").stat().st_size > 0


def test_offered_at_the_end_of_the_year(
    owner: Person,
    worker: Worker,
    tmp_path: Path,
    sessions: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fill(owner, owner.spaces["Pareja"], tmp_path)
    drain(worker)
    with sessions() as db:
        assert years.offer(db, date(2026, 12, 20)) == 0  # cuatro fotos no dan para tanto
        monkeypatch.setattr(years, "OFFER_FROM", 4)
        assert years.offer(db, date(2026, 11, 20)) == 0
        assert years.offer(db, date(2026, 12, 20)) == 1
        assert years.offer(db, date(2026, 12, 21)) == 0
        db.scalars(select(YearReview)).one().state = "failed"
        assert years.offer(db, date(2026, 12, 21)) == 1  # si falló, al día siguiente se intenta otra vez
        assert db.scalars(select(YearReview)).one().year == 2026
