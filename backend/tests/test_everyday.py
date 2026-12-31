"""Uso diario: recuerdos, búsqueda, comentarios, estadísticas y reintentar lo que falló."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import Job, Notice
from app.jobs import queue
from app.jobs.worker import Worker
from app.services import search
from tests.helpers import Person, invite, join
from tests.media_files import make_jpeg
from tests.test_organize import batch
from tests.test_tags import ids_of
from tests.test_uploads import drain, upload


def photo(person: Person, space: str, tmp_path: Path, n: int, when: str | None, **extra: object) -> str:
    path = make_jpeg(tmp_path / f"foto{n}.jpg", exif_date=when, pattern=n, color=(10 * n, 90, 140), **extra)  # type: ignore[arg-type]
    return upload(person, space, path)


# --- Recuerdos -------------------------------------------------------------------------------------------


def test_on_this_day(owner: Person, worker: Worker, tmp_path: Path) -> None:
    space = owner.spaces["Pareja"]
    same_2022 = photo(owner, space, tmp_path, 1, "2022:08:15 10:00:00")
    same_2020 = photo(owner, space, tmp_path, 2, "2020:08:15 10:00:00")
    photo(owner, space, tmp_path, 3, "2021:08:17 10:00:00")
    photo(owner, space, tmp_path, 4, "2026:08:15 09:00:00")  # la de hoy no es un recuerdo
    gone = photo(owner, space, tmp_path, 5, "2019:08:15 10:00:00")
    photo(owner, space, tmp_path, 6, None)  # sin fecha fiable
    drain(worker)
    batch(owner, space, [gone], "trash")
    url = f"/api/v1/spaces/{space}/memories"

    found = owner.get(url, params={"day": "2026-08-15"}).json()
    assert found["exact"] is True
    assert [(m["year"], [i["id"] for i in m["items"]]) for m in found["memories"]] == [
        (2022, [same_2022]),
        (2020, [same_2020]),
    ]
    # Si no hay de ese día, las de esa semana
    near = owner.get(url, params={"day": "2026-08-18"}).json()
    assert near["exact"] is False
    assert [m["year"] for m in near["memories"]] == [2022, 2021, 2020]
    assert owner.get(url, params={"day": "2026-03-01"}).json()["memories"] == []


def test_memories_around_new_year_and_leap_day(owner: Person, worker: Worker, tmp_path: Path) -> None:
    space = owner.spaces["Pareja"]
    photo(owner, space, tmp_path, 1, "2024:12:30 23:00:00")
    photo(owner, space, tmp_path, 2, "2025:12:31 23:00:00")
    photo(owner, space, tmp_path, 3, "2024:02:29 12:00:00")
    drain(worker)
    url = f"/api/v1/spaces/{space}/memories"
    # El 1 de enero de 2026, la Nochevieja de hace un día no es un recuerdo; la de hace un año, sí
    found = owner.get(url, params={"day": "2026-01-01"}).json()
    assert [(m["year"], len(m["items"])) for m in found["memories"]] == [(2025, 1)]
    leap = owner.get(url, params={"day": "2026-02-28"}).json()
    assert leap["exact"] is True and [m["year"] for m in leap["memories"]] == [2024]


# --- Búsqueda --------------------------------------------------------------------------------------------


def test_words() -> None:
    assert search.words("Fotos de la PLAYA en Cádiz") == ["playa", "cadiz"]
    assert search.words("la la") == ["la"]  # si solo hay palabras vacías, se buscan
    assert len(search.words(" ".join(f"p{i}" for i in range(50)))) == search.MAX_WORDS


def test_search_ignores_accents_and_matches_every_word(owner: Person, worker: Worker, tmp_path: Path) -> None:
    space = owner.spaces["Pareja"]
    a = photo(owner, space, tmp_path, 1, "2019:08:02 10:00:00")
    b = photo(owner, space, tmp_path, 2, "2021:01:02 10:00:00")
    drain(worker)
    owner.patch(f"/api/v1/assets/{a}", json={"description": "Playa con la abuela Begoña, 100% feliz"})
    owner.patch(f"/api/v1/assets/{b}", json={"description": "Playa en invierno"})
    owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Cádiz", "asset_ids": [a]})
    owner.post(f"/api/v1/assets/{b}/comments", json={"body": "¡Qué frío hacía!"})

    assert ids_of(owner, space, q="playa") == {a, b}
    assert ids_of(owner, space, q="CADIZ playa") == {a}  # álbum y descripción, sin tilde
    assert ids_of(owner, space, q="begona") == {a}
    assert ids_of(owner, space, q="playa de 2021") == {b}
    assert ids_of(owner, space, q="agosto") == {a}
    assert ids_of(owner, space, q="frio") == {b}
    assert ids_of(owner, space, q="playa cadiz 2021") == set()
    assert ids_of(owner, space, q="vídeos playa") == set()
    # Los comodines de SQL se buscan tal cual, no como comodines
    assert ids_of(owner, space, q="100%") == {a}
    assert ids_of(owner, space, q="%") == {a}
    assert ids_of(owner, space, q="_") == set()


# --- Comentarios -----------------------------------------------------------------------------------------


def test_comments(owner: Person, worker: Worker, tmp_path: Path, engine: Engine, new_client) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    foto = photo(owner, space, tmp_path, 1, None)
    abuela = join(new_client(), engine, invite(owner, space, "viewer"), "abuela")
    ana = join(new_client(), engine, invite(owner, space), "ana")
    url = f"/api/v1/assets/{foto}/comments"

    # Quien solo puede ver también comenta
    first = abuela.post(url, json={"body": "  ¡Qué guapos!  "})
    assert first.status_code == 201 and first.json()["body"] == "¡Qué guapos!"
    second = owner.post(url, json={"body": "Gracias"}).json()
    assert [(c["author"], c["mine"]) for c in owner.get(url).json()] == [("Abuela", False), ("Javier", True)]
    assert owner.get(f"/api/v1/assets/{foto}").json()["comments"] == 2
    assert owner.get(f"/api/v1/spaces/{space}/assets").json()["items"][0]["comments"] == 2
    assert owner.post(url, json={"body": "   "}).status_code == 422
    assert owner.post(url, json={"body": "x" * 1001}).status_code == 422

    # Cada cual borra los suyos; el propietario, cualquiera
    assert ana.delete(f"{url}/{second['id']}").status_code == 403
    assert abuela.delete(f"{url}/{second['id']}").status_code == 403
    assert owner.delete(f"{url}/{first.json()['id']}").status_code == 204
    assert owner.delete(f"{url}/{first.json()['id']}").status_code == 404
    assert len(owner.get(url).json()) == 1
    # La actividad dice que se comentó, sin copiar el texto
    activity = owner.get(f"/api/v1/spaces/{space}/activity").json()
    commented = [a for a in activity if a["action"] == "asset.commented"]
    assert len(commented) == 2 and "guapos" not in str(activity)

    batch(owner, space, [foto], "trash")
    assert owner.post(url, json={"body": "tarde"}).json()["code"] == "trashed"


# --- Estadísticas ----------------------------------------------------------------------------------------


def test_stats(owner: Person, worker: Worker, tmp_path: Path, engine: Engine, new_client) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    empty = owner.get(f"/api/v1/spaces/{space}/stats").json()
    assert empty["photos"] == 0 and empty["years"] == [] and empty["first"] is None
    ana = join(new_client(), engine, invite(owner, space), "ana")
    a = photo(owner, space, tmp_path, 1, "2020:05:01 10:00:00", make="Canon")
    photo(owner, space, tmp_path, 2, "2022:05:01 10:00:00", gps=(40.4, -3.7))
    photo(ana, space, tmp_path, 3, "2022:06:01 10:00:00")
    drain(worker)
    batch(owner, space, [a], "favorite", value=True)
    stats = owner.get(f"/api/v1/spaces/{space}/stats").json()
    assert (stats["photos"], stats["videos"], stats["favorites"], stats["located"]) == (3, 0, 1, 1)
    assert stats["years"] == [
        {"year": 2020, "photos": 1, "videos": 0},
        {"year": 2022, "photos": 2, "videos": 0},
    ]
    assert [(p["name"], p["count"]) for p in stats["people"]] == [("Javier", 2), ("Ana", 1)]
    assert sum(p["bytes"] for p in stats["people"]) == stats["bytes"] > 0
    assert stats["cameras"] == [{"name": "Canon Prueba", "count": 1}]


# --- Reintentar lo que falló -----------------------------------------------------------------------------


def broken(
    owner: Person, worker: Worker, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, engine: Engine
) -> str:
    """Una foto cuyo procesado agota los reintentos."""

    def explode(*_args: object) -> None:
        raise RuntimeError("disco lleno")

    with monkeypatch.context() as patch:
        patch.setattr("app.media.process.process_asset", explode)
        foto = photo(owner, owner.spaces["Pareja"], tmp_path, 1, "2020:05:01 10:00:00")
        for _ in range(3):
            with engine.begin() as conn:
                conn.execute(text("UPDATE jobs SET run_after = now() - interval '1 second'"))
            assert worker.run_once()
    assert owner.get(f"/api/v1/assets/{foto}").json()["processing_state"] == "failed"
    return foto


def test_retry_failed_jobs_from_admin(
    owner: Person, worker: Worker, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, engine: Engine, new_client
) -> None:  # type: ignore[no-untyped-def]
    foto = broken(owner, worker, tmp_path, monkeypatch, engine)
    failed = owner.get("/api/v1/admin/status").json()["failed_jobs"]
    assert [j["kind"] for j in failed] == ["process_asset"] and "disco lleno" in failed[0]["error"]
    ana = join(new_client(), engine, invite(owner, owner.spaces["Pareja"]), "ana")
    assert ana.post("/api/v1/admin/jobs/retry").status_code == 403

    assert owner.post(f"/api/v1/admin/jobs/retry?job_id={failed[0]['id']}").json() == {"count": 1}
    assert owner.get(f"/api/v1/assets/{foto}").json()["processing_state"] == "pending"
    drain(worker)
    assert owner.get(f"/api/v1/assets/{foto}").json()["processing_state"] == "ready"
    assert owner.get("/api/v1/admin/status").json()["failed_jobs"] == []
    assert owner.post("/api/v1/admin/jobs/retry").json() == {"count": 0}


def test_a_failure_solved_later_is_not_listed(
    owner: Person, worker: Worker, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, engine: Engine
) -> None:
    broken(owner, worker, tmp_path, monkeypatch, engine)
    assert len(owner.get("/api/v1/admin/status").json()["failed_jobs"]) == 1
    # La misma tarea, encargada otra vez, sale bien: el aviso viejo ya no dice nada útil.
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO jobs (id, kind, payload, state, finished_at)"
                " SELECT gen_random_uuid(), kind, payload, 'done', finished_at + interval '1 minute'"
                " FROM jobs WHERE state = 'failed'"
            )
        )
    assert owner.get("/api/v1/admin/status").json()["failed_jobs"] == []


def test_retry_one_photo_from_the_viewer(
    owner: Person, worker: Worker, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, engine: Engine
) -> None:
    foto = broken(owner, worker, tmp_path, monkeypatch, engine)
    assert owner.post(f"/api/v1/assets/{foto}/reprocess").status_code == 204
    # El fallo antiguo se olvida: no queda como pendiente de atender
    assert owner.get("/api/v1/admin/status").json()["failed_jobs"] == []
    drain(worker)
    assert owner.get(f"/api/v1/assets/{foto}").json()["processing_state"] == "ready"
    assert owner.post(f"/api/v1/assets/{foto}/reprocess").json()["code"] == "not_failed"


def test_discard_failed_job(owner: Person, sessions: sessionmaker[Session]) -> None:
    with sessions() as s:
        failed = queue.enqueue(s, "noop")
        alive = queue.enqueue(s, "noop")
        s.execute(text("UPDATE jobs SET state = 'failed' WHERE id = :i"), {"i": failed})
        s.commit()
    assert owner.delete(f"/api/v1/admin/jobs/{failed}").status_code == 204
    assert owner.delete(f"/api/v1/admin/jobs/{alive}").status_code == 404


def test_retry_drops_jobs_that_no_longer_make_sense(sessions: sessionmaker[Session], media_settings) -> None:  # type: ignore[no-untyped-def]
    ghost = "00000000-0000-0000-0000-000000000001"
    with sessions() as s:
        for kind, key in (
            ("process_asset", "asset_id"),
            ("build_export", "export_id"),
            ("import_zip", "import_id"),
        ):
            queue.enqueue(s, kind, {key: ghost})
        s.execute(text("UPDATE jobs SET state = 'failed'"))
        assert queue.retry_failed(s) == 0
        s.commit()
        assert s.scalars(select(Job)).all() == []


def test_interrupted_import_can_be_resumed(
    owner: Person, sessions: sessionmaker[Session], media_settings, engine: Engine
) -> None:  # type: ignore[no-untyped-def]
    from app.db.models import Import
    from app.jobs.tasks import import_zip_failed

    with sessions() as s:
        record = Import(space_id=owner.spaces["Pareja"], source="zip", name="fotos.zip", state="running")
        s.add(record)
        s.flush()
        payload = {"import_id": str(record.id)}
        job = queue.enqueue(s, "import_zip", payload, max_attempts=1)
        s.execute(text("UPDATE jobs SET state = 'failed' WHERE id = :i"), {"i": job})
        import_zip_failed(s, payload, "sin espacio")
        s.commit()
        assert record.state == "failed" and record.error == "sin espacio"
        uploads = media_settings.data_dir / "uploads"
        uploads.mkdir(exist_ok=True)
        (uploads / f"import-{record.id}.zip").write_bytes(b"zip")
        assert queue.retry_failed(s) == 1
        assert record.state == "queued" and record.error is None


def test_a_job_that_keeps_killing_the_worker_ends_as_failed(sessions: sessionmaker[Session]) -> None:
    with sessions() as s:
        job_id = queue.enqueue(s, "noop", max_attempts=1)
        s.commit()
        rounds = 0
        while queue.claim(s, "w") is not None:  # el proceso muere siempre antes de anotar nada
            rounds += 1
            s.execute(text("UPDATE jobs SET locked_at = now() - interval '2 hours'"))
            s.commit()
            assert queue.requeue_stale(s, timedelta(minutes=30)) == 1
            assert rounds < 10
        job = s.get(Job, job_id)
        assert job is not None and job.state == "failed" and "murió" in (job.last_error or "")
        assert rounds == 1 + queue.CRASH_MARGIN


def test_finished_jobs_are_purged_but_failed_ones_stay(sessions: sessionmaker[Session]) -> None:
    with sessions() as s:
        for state in ("done", "failed"):
            job = queue.enqueue(s, "noop")
            s.execute(
                text("UPDATE jobs SET state = :s, finished_at = now() - interval '30 days' WHERE id = :i"),
                {"s": state, "i": job},
            )
        assert queue.purge_done(s, timedelta(days=14)) == 1
        assert [j.state for j in s.scalars(select(Job))] == ["failed"]


def test_notices_for_failed_jobs_and_late_integrity(
    owner: Person,
    worker: Worker,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    engine: Engine,
    sessions: sessionmaker[Session],
    media_settings,
) -> None:  # type: ignore[no-untyped-def]
    from app.services.status import health_checks
    from app.storage.files import Storage

    broken(owner, worker, tmp_path, monkeypatch, engine)
    storage = Storage(media_settings.data_dir)
    with sessions() as s:
        assert "jobs_failed" in health_checks(s, storage)
        assert "integrity_late" not in health_checks(s, storage)
        s.execute(text("UPDATE notices SET acknowledged_at = now()"))
        # Ya leído y sin fallos nuevos: no se vuelve a avisar
        assert "jobs_failed" not in health_checks(s, storage)
        s.execute(text("UPDATE blobs SET created_at = now() - interval '20 days'"))
        assert "integrity_late" in health_checks(s, storage)
        messages = [n.message for n in s.scalars(select(Notice).where(Notice.kind == "jobs_failed"))]
        assert messages == ["Hay 1 tarea que ha fallado. Se puede reintentar desde el estado."]


def test_long_jobs_keep_the_heartbeat(
    sessions: sessionmaker[Session], monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import time

    beat = tmp_path / "latido"
    monkeypatch.setattr("app.jobs.worker.HEARTBEAT", beat)
    monkeypatch.setattr("app.jobs.worker.HEARTBEAT_SECONDS", 0.01)
    with Worker(sessions).beating():
        deadline = time.monotonic() + 5
        while not beat.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
    assert beat.exists()


def test_comments_travel_in_the_export_manifest(
    owner: Person, worker: Worker, tmp_path: Path, engine: Engine
) -> None:
    import io
    import json
    import zipfile

    space = owner.spaces["Pareja"]
    foto = photo(owner, space, tmp_path, 1, "2020:05:01 10:00:00")
    drain(worker)
    owner.post(f"/api/v1/assets/{foto}/comments", json={"body": "En casa"})
    export = owner.post(f"/api/v1/spaces/{space}/exports", json={"ids": [foto]}).json()["id"]
    drain(worker)
    content = owner.get(f"/api/v1/spaces/{space}/exports/{export}/files/1").content
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        name = next(n for n in z.namelist() if n.endswith(".json"))
        item = json.loads(z.read(name))["items"][0]
    assert [(c["author"], c["text"]) for c in item["comments"]] == [("Javier", "En casa")]
