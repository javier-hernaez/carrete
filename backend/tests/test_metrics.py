from __future__ import annotations

import json
import logging
import re
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.db.models import BackupRun, IntegrityRun, Job, Notice
from app.jobs.worker import Worker
from app.metrics import BUCKETS, HttpMetrics, render
from tests.conftest import make_client

TOKEN = "m" * 16 + "0123456789abcdef0123"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _value(text: str, sample: str) -> float:
    """Valor de una muestra exacta (nombre y etiquetas) del texto de /metrics."""
    match = re.search(rf"^{re.escape(sample)} (\S+)$", text, re.MULTILINE)
    assert match, f"no está {sample}"
    return float(match.group(1))


def test_histogram_is_cumulative_and_labels_are_escaped() -> None:
    metrics = HttpMetrics()
    metrics.observe("GET", '/raro"\\', 200, 0.02)
    metrics.observe("GET", '/raro"\\', 500, 3.0)
    text = render(metrics.families())
    route = 'route="/raro\\"\\\\"'
    assert f'carrete_http_requests_total{{method="GET",{route},status="200"}} 1' in text
    assert f'carrete_http_requests_total{{method="GET",{route},status="500"}} 1' in text
    assert f'carrete_http_request_duration_seconds_bucket{{method="GET",{route},le="0.01"}} 0' in text
    assert f'carrete_http_request_duration_seconds_bucket{{method="GET",{route},le="0.025"}} 1' in text
    assert f'carrete_http_request_duration_seconds_bucket{{method="GET",{route},le="5"}} 2' in text
    assert f'carrete_http_request_duration_seconds_bucket{{method="GET",{route},le="+Inf"}} 2' in text
    assert f'carrete_http_request_duration_seconds_count{{method="GET",{route}}} 2' in text
    assert len(BUCKETS) == text.count(f'_bucket{{method="GET",{route},le=') - 1


def test_metrics_do_not_exist_without_token(settings: Settings, engine: Engine) -> None:
    with make_client(settings, engine) as client:
        response = client.get("/metrics", headers=AUTH)
    assert response.status_code == 404


def test_metrics_token_must_be_long(make_settings) -> None:  # type: ignore[no-untyped-def]
    with pytest.raises(ValueError, match="32 caracteres"):
        make_settings(metrics_token="corto")
    assert make_settings(metrics_token="").metrics_token is None


def test_metrics_need_the_token(make_settings, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    with make_client(make_settings(metrics_token=TOKEN), engine) as client:
        assert client.get("/metrics").status_code == 401
        wrong = client.get("/metrics", headers={"Authorization": "Bearer " + "x" * 36})
        assert wrong.status_code == 401
        assert wrong.headers["www-authenticate"] == "Bearer"
        assert client.get("/metrics", headers=AUTH).status_code == 200


def test_metrics_count_requests_by_route_template(make_settings, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    with make_client(make_settings(metrics_token=TOKEN), engine) as client:
        client.get("/readyz")
        client.get(
            "/api/v1/spaces/0190b3a2-0000-7000-8000-000000000001/albums/0190b3a2-0000-7000-8000-000000000001"
        )
        client.get(
            "/api/v1/spaces/0190b3a2-0000-7000-8000-000000000002/albums/0190b3a2-0000-7000-8000-000000000002"
        )
        client.get("/healthz")  # silenciosa: ni registro ni métrica
        client.get("/metrics", headers=AUTH)
        response = client.get("/metrics", headers=AUTH)
    text = response.text
    assert response.headers["content-type"].startswith("text/plain; version=0.0.4")
    assert _value(text, 'carrete_http_requests_total{method="GET",route="/readyz",status="200"}') == 1
    route = "/api/v1/spaces/{space_id}/albums/{album_id}"
    album = f'carrete_http_requests_total{{method="GET",route="{route}",status="401"}}'
    assert _value(text, album) == 2
    assert "0190b3a2" not in text  # nunca los identificadores
    assert 'route="/healthz"' not in text
    assert 'route="/metrics"' not in text
    assert _value(text, "carrete_database_up") == 1
    assert re.search(r'^carrete_build_info\{version="[^"]+"\} 1$', text, re.MULTILINE)


def test_metrics_report_queue_worker_backups_and_notices(
    make_settings, engine: Engine, sessions: sessionmaker[Session], worker: Worker
) -> None:  # type: ignore[no-untyped-def]
    now = datetime.now(UTC)
    with sessions() as db:
        db.add_all(
            [
                Job(kind="process_asset", state="queued", run_after=now - timedelta(minutes=10)),
                Job(kind="process_asset", state="queued", run_after=now + timedelta(hours=1)),
                Job(kind="export", state="failed", finished_at=now),
                Job(kind="export", state="done", finished_at=now),
                BackupRun(
                    kind="database",
                    started_at=now - timedelta(hours=2),
                    finished_at=now - timedelta(hours=2),
                    ok=True,
                ),
                BackupRun(kind="database", started_at=now, finished_at=now, ok=False),
                IntegrityRun(
                    started_at=now, finished_at=now, ok=False, checked=3, problems=[{"type": "missing"}]
                ),
                Notice(kind="disk", severity="critical", message="Disco casi lleno"),
            ]
        )
        db.commit()
    worker.maintenance()  # deja el latido del worker en la base de datos

    with make_client(make_settings(metrics_token=TOKEN), engine) as client:
        text = client.get("/metrics", headers=AUTH).text

    # El mantenimiento del worker encola además las tareas periódicas que tocan.
    assert _value(text, 'carrete_jobs{state="queued",kind="process_asset"}') == 2
    assert _value(text, 'carrete_jobs{state="queued",kind="todas"}') >= 2
    assert _value(text, 'carrete_jobs{state="running",kind="todas"}') == 0
    assert _value(text, 'carrete_jobs{state="failed",kind="export"}') == 1
    assert 'state="done"' not in text
    assert 550 < _value(text, "carrete_jobs_oldest_ready_age_seconds") < 3600
    assert abs(_value(text, "carrete_worker_last_seen_timestamp_seconds") - now.timestamp()) < 60
    assert _value(text, 'carrete_backup_last_run_ok{kind="database"}') == 0
    last_ok = _value(text, 'carrete_backup_last_success_timestamp_seconds{kind="database"}')
    assert abs(last_ok - (now - timedelta(hours=2)).timestamp()) < 1
    assert _value(text, "carrete_integrity_last_run_ok") == 0
    assert _value(text, "carrete_integrity_problems") == 1
    assert _value(text, 'carrete_open_notices{severity="critical"}') == 1
    assert _value(text, 'carrete_open_notices{severity="info"}') == 0
    assert _value(text, "carrete_disk_free_bytes") > 0


def test_metrics_survive_a_database_outage(make_settings) -> None:  # type: ignore[no-untyped-def]
    from sqlalchemy import create_engine

    settings = make_settings(metrics_token=TOKEN)
    with make_client(settings, create_engine("postgresql+psycopg://x:y@127.0.0.1:1/nada")) as client:
        response = client.get("/metrics", headers=AUTH)
    assert response.status_code == 200
    assert _value(response.text, "carrete_database_up") == 0
    assert "carrete_build_info" in response.text


def test_access_log_carries_the_route_template(client, caplog: pytest.LogCaptureFixture) -> None:  # type: ignore[no-untyped-def]
    caplog.set_level(logging.INFO, logger="carrete.access")
    client.get(
        "/api/v1/spaces/0190b3a2-0000-7000-8000-000000000001/albums/0190b3a2-0000-7000-8000-000000000001"
    )
    record = next(r for r in caplog.records if r.name == "carrete.access")
    assert record.route == "/api/v1/spaces/{space_id}/albums/{album_id}"  # type: ignore[attr-defined]
    assert record.path.endswith("000000000001")  # type: ignore[attr-defined]
    assert json.dumps({"route": record.route})  # type: ignore[attr-defined]


def test_admin_status_shows_the_worker_heartbeat(sessions: sessionmaker[Session], worker: Worker) -> None:
    from app.services.status import worker_state

    with sessions() as db:
        assert worker_state(db) is None
    worker.maintenance()
    with sessions() as db:
        state = worker_state(db)
    assert state is not None
    assert state["version"]
    assert abs((state["seen_at"] - datetime.now(UTC)).total_seconds()) < 60
