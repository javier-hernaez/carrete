"""Resumen del año: reparto, cifras, vídeo y qué pasa cuando se borra algo de lo que salía."""

from __future__ import annotations

import json
import subprocess
import uuid
from collections import Counter
from collections.abc import Iterator, Sequence
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.db.models import Asset, Blob, Job, YearReview
from app.jobs.worker import Worker
from app.media import motion, reel
from app.media.process import MediaError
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


def fake(n: int, *, phash: int | None = None, favorite: bool = False, day: int = 1, month: int = 5) -> Asset:
    when = datetime(2026, month, day, 10) + timedelta(minutes=n)
    # Huellas muy distintas entre sí salvo que se pida lo contrario.
    code = phash if phash is not None else (n * 0x9E3779B97F4A7C15) & 0x7FFFFFFFFFFFFFFF
    return Asset(
        id=uuid.UUID(int=1000 * month + n + 1),
        taken_at_local=when,
        taken_at_source="exif",
        phash=code,
        is_favorite=favorite,
        kind="photo",
    )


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


LONG = "Un álbum con un nombre larguísimo que no cabe en una sola línea <b> & «más»"


def every_scene(tmp_path: Path) -> list[reel.Scene]:
    tall = make_jpeg(tmp_path / "alta.jpg", size=(600, 800))
    wide = make_jpeg(tmp_path / "ancha.jpg", size=(800, 600))
    short = make_video(tmp_path / "corto.mp4", seconds=1.0)  # más corto que su plano: se completa
    broken = tmp_path / "vacia.webp"
    broken.write_bytes(b"")
    some = (tall, wide, broken)
    return [
        reel.Opening(2026, LONG, some),
        reel.Count(12345, "fotos", ("y 1 vídeo", "en 87 días distintos"), some),
        reel.Months((0, 0, 3, 0, 0, 0, 0, 0, 9, 0, 0, 1), years.MONTHS),
        reel.Shot((tall,), 2, "3 de septiembre", reel.Chapter("Septiembre", (LONG, LONG))),
        reel.Shot((wide, wide), 3, "4 de septiembre"),
        reel.Shot(reel.Clip(short, 0.0), 4, "5 de septiembre"),
        reel.Hours((0,) * 23 + (5,), "11", "de la noche"),
        reel.Busiest("30 de septiembre", "84 fotos y 11 vídeos", some * 3, 7),
        reel.Albums((reel.Album(LONG, "9 fotos", tall), reel.Album("Otro", "1 foto", broken))),
        reel.Closing(2026, LONG, (("12.345", "fotos"), ("1", "vídeo")), ((LONG, "el álbum más grande"),), ()),
    ]


def test_reel_plays_every_scene_and_leaves_nothing_behind(tmp_path: Path) -> None:
    scenes = every_scene(tmp_path)
    target = tmp_path / "videos" / "resumen.mp4"
    duration = reel.render(scenes, target)
    info = probe(target)
    (stream,) = info["streams"]  # type: ignore[misc]
    assert (stream["width"], stream["height"], stream["codec_name"]) == (1080, 1920, "h264")
    # Cada plano dura lo que dice: si no, los cortes no caerían en el pulso.
    assert int(stream["nb_read_frames"]) == sum(s.frames for s in scenes) == round(duration * reel.FPS / 1000)
    assert all(s.frames % reel.BEAT == 0 for s in scenes)
    decode = ["ffmpeg", "-v", "error", "-i", str(target), "-f", "null", "-"]
    assert subprocess.run(decode, capture_output=True, check=True).stderr == b""
    assert [p.name for p in target.parent.iterdir()] == ["resumen.mp4"]


def test_a_video_that_cannot_be_read_fails_with_its_reason(tmp_path: Path) -> None:
    broken = tmp_path / "roto.mp4"
    broken.write_bytes(b"nada")
    with pytest.raises(MediaError, match="ffmpeg falló"):
        reel.render([reel.Shot(reel.Clip(broken, 0.0))], tmp_path / "v.mp4")
    assert not (tmp_path / "v.mp4").exists()


def test_long_names_stay_inside_the_frame(tmp_path: Path) -> None:
    """Con el nombre más largo, los márgenes siguen del color del fondo en el último cuadro."""
    for scene in every_scene(tmp_path):
        if not isinstance(scene, reel.Months | reel.Hours | reel.Albums | reel.Closing):
            continue
        last = None
        for last in scene.play():  # noqa: B007
            pass
        assert (last.width, last.height, last.bands) == (reel.WIDTH, reel.HEIGHT, 3)
        edge = last.crop(reel.WIDTH - reel.MARGIN + 2, 0, reel.MARGIN - 2, 440)
        assert edge.hist_find().max() == edge.width * edge.height, type(scene).__name__


def test_the_name_of_every_month_fills_the_width() -> None:
    for month in years.MONTHS:
        size, wide = motion.fit(month, reel.ROOM, 330)
        width = motion.text(month, size, motion.BLACK_WEIGHT, wide).width
        assert reel.ROOM * 0.93 <= width <= reel.ROOM, month


def test_the_wheels_stop_at_the_figure() -> None:
    dial = reel._Dial(90)
    stopped = dial.over(motion.canvas(reel.YELLOW), 100, 1.0)
    zero = dial.wheel.crop(0, 0, dial.cell, dial.height)
    expected = motion.paint(motion.canvas(reel.YELLOW), zero, reel.INK, reel.MARGIN + dial.cell, 100)
    area = (reel.MARGIN + dial.cell, 100, dial.cell, dial.height)
    assert (stopped.crop(*area) - expected.crop(*area)).abs().max() == 0


# --- Guion -----------------------------------------------------------------------------------------------


def test_hours_are_said_as_people_say_them() -> None:
    said = {h: " ".join(years.hour_text(h)) for h in (0, 1, 7, 12, 13, 19, 21, 23)}
    assert said == {
        0: "12 de la madrugada",
        1: "1 de la madrugada",
        7: "7 de la mañana",
        12: "12 del mediodía",
        13: "1 de la tarde",
        19: "7 de la tarde",
        21: "9 de la noche",
        23: "11 de la noche",
    }


def story(assets: list[Asset], albums: int = 0) -> list[reel.Scene]:
    per_month, per_day = (
        Counter(a.taken_at_local.month for a in assets),
        Counter(a.taken_at_local.date() for a in assets),
    )
    day, most = per_day.most_common(1)[0]
    figs = {
        "photos": len(assets),
        "videos": 0,
        "days": len(per_day),
        "months": [{"month": m, "count": per_month[m]} for m in range(1, 13)],
        "busiest": {"day": day, "count": most, "photos": most, "videos": 0},
        "albums": [
            {"id": uuid.uuid4(), "name": f"Álbum {n}", "count": 5 + n, "videos": 1} for n in range(albums)
        ],
    }
    paths = {a.id: Path(f"/{a.id}") for a in assets}
    look = years.Look(thumbs=paths, previews=paths, clips={}, covers={})
    return years.storyboard(2026, "Pareja", figs, assets, assets[::5], look, {})


def kinds(scenes: list[reel.Scene]) -> list[str]:
    return [type(s).__name__ for s in scenes if not isinstance(s, reel.Shot)]


def test_figures_that_say_nothing_are_left_out() -> None:
    few = [fake(n) for n in range(6)]
    assert kinds(story(few)) == ["Opening", "Count", "Closing"]
    many = [fake(n, month=m, day=1 + n // 9) for m in (3, 5, 8) for n in range(20)]
    scenes = story(many, albums=2)
    assert kinds(scenes) == ["Opening", "Count", "Months", "Busiest", "Hours", "Albums", "Closing"]
    closing = scenes[-1]
    assert isinstance(closing, reel.Closing)
    assert closing.facts == (
        ("Marzo", "el mes con más fotos"),
        ("1 de marzo", "el día con más fotos"),
        ("Las 10 de la mañana", "la hora con más fotos"),
        ("Álbum 1", "el álbum más grande"),
    )
    sheet = next(s for s in scenes if isinstance(s, reel.Busiest))
    assert sheet.count == "9 fotos" and sheet.thumbs[sheet.marked] == Path(f"/{many[0].id}")


def test_photos_of_a_month_keep_their_order_and_say_their_days() -> None:
    def shape(asset: Asset, wide: int) -> Asset:
        asset.width, asset.height = (4, 3) if wide else (3, 4)
        return asset

    chosen = [shape(fake(n, day=d), w) for n, d, w in ((0, 2, 1), (1, 4, 0), (2, 5, 1), (3, 6, 1), (4, 9, 0))]
    paths = {a.id: Path(f"/{a.id}") for a in chosen}
    look = years.Look(thumbs=paths, previews=paths, clips={}, covers={})
    shots = [s for s in years._month(5, chosen, look, {}) if isinstance(s, reel.Shot)]
    assert [s.caption for s in shots] == ["2 y 5 de mayo", "4 de mayo", "6 de mayo", "9 de mayo"]
    assert [bool(s.chapter) for s in shots] == [True, False, False, False]


def test_a_full_year_stays_around_a_minute() -> None:
    year = [fake(n, month=m, day=1 + n) for m in range(1, 13) for n in range(12)]
    scenes = story(year, albums=5)
    assert len([s for s in scenes if isinstance(s, reel.Shot) and s.chapter]) == 12
    assert reel.seconds_of(scenes) < 75


# --- API -------------------------------------------------------------------------------------------------


@pytest.fixture
def quick(monkeypatch: pytest.MonkeyPatch) -> None:
    """Uno de cada diez cuadros: aquí se mira qué sale y cuándo, no cómo se mueve."""
    every = reel.frames_of

    def some(scenes: Sequence[reel.Scene]) -> Iterator[object]:
        return (frame for n, frame in enumerate(every(scenes)) if n % 10 == 0)

    monkeypatch.setattr(reel, "frames_of", some)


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


@pytest.mark.usefixtures("quick")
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


@pytest.mark.usefixtures("quick")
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


@pytest.mark.usefixtures("quick")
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
