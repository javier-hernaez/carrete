"""Métricas en el formato de texto de Prometheus, para quien vigile la instancia desde fuera.

Dos fuentes:

- **Peticiones HTTP**, contadas en memoria por este proceso. Se reinician con el contenedor (para
  Prometheus es un reinicio de contador normal).
- **Estado**, leído de la base de datos y del disco al pedir ``/metrics``: cola de tareas, último latido
  del worker, copias, integridad, avisos abiertos y espacio libre.

Sin datos personales: las rutas van como plantilla (``/api/v1/assets/{asset_id}``), nunca con
identificadores, usuarios, nombres ni IP.
"""

from __future__ import annotations

import shutil
import threading
import time
from collections import Counter
from collections.abc import Iterable
from datetime import datetime
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import __version__
from app.db.models import AppState, BackupRun, Blob, IntegrityRun, Job, Notice

# Segundos. Cubre desde una miniatura servida de caché hasta una subida de un trozo grande.
BUCKETS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0)

# Ruta de lo que no encaja con ninguna (404 de cosas que no existen): una sola etiqueta para no crear
# una serie por cada dirección inventada.
UNMATCHED = "(sin ruta)"

JOB_STATES = ("queued", "running", "failed")
BACKUP_KINDS = ("database", "originals", "manifests", "config")


def _escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("\n", "\\n").replace('"', '\\"')


def _labels(**labels: str) -> str:
    if not labels:
        return ""
    return "{" + ",".join(f'{key}="{_escape(value)}"' for key, value in labels.items()) + "}"


def _number(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else repr(float(value))


class Family:
    """Una métrica con su ayuda y su tipo, y las muestras que se van añadiendo."""

    def __init__(self, name: str, kind: str, help_text: str) -> None:
        self.name = name
        self.lines = [f"# HELP {name} {help_text}", f"# TYPE {name} {kind}"]

    def add(self, value: float, suffix: str = "", **labels: str) -> Family:
        self.lines.append(f"{self.name}{suffix}{_labels(**labels)} {_number(value)}")
        return self


class HttpMetrics:
    """Contadores de peticiones y su duración por método, ruta (plantilla) y código."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._requests: Counter[tuple[str, str, str]] = Counter()
        self._buckets: dict[tuple[str, str], list[int]] = {}
        self._sums: dict[tuple[str, str], float] = {}
        self._counts: Counter[tuple[str, str]] = Counter()

    def observe(self, method: str, route: str, status: int, seconds: float) -> None:
        key = (method, route)
        with self._lock:
            self._requests[(method, route, str(status))] += 1
            buckets = self._buckets.setdefault(key, [0] * len(BUCKETS))
            for i, bound in enumerate(BUCKETS):
                if seconds <= bound:
                    buckets[i] += 1
            self._sums[key] = self._sums.get(key, 0.0) + seconds
            self._counts[key] += 1

    def families(self) -> list[Family]:
        with self._lock:
            requests = sorted(self._requests.items())
            histogram = sorted(
                (key, list(b), self._sums[key], self._counts[key]) for key, b in self._buckets.items()
            )
        total = Family(
            "carrete_http_requests_total", "counter", "Peticiones atendidas por método, ruta y código."
        )
        for (method, route, status), count in requests:
            total.add(count, method=method, route=route, status=status)
        duration = Family(
            "carrete_http_request_duration_seconds",
            "histogram",
            "Duración de las peticiones hasta el final de la respuesta.",
        )
        for (method, route), buckets, seconds, count in histogram:
            for bound, cumulative in zip(BUCKETS, buckets, strict=True):
                duration.add(cumulative, "_bucket", method=method, route=route, le=_number(bound))
            duration.add(count, "_bucket", method=method, route=route, le="+Inf")
            duration.add(seconds, "_sum", method=method, route=route)
            duration.add(count, "_count", method=method, route=route)
        return [total, duration]


def _timestamp(value: datetime | None) -> float | None:
    return value.timestamp() if value is not None else None


def state_families(db: Session, data_dir: Path, now: float | None = None) -> list[Family]:
    """Lo que dice la base de datos y el disco en este momento."""
    now = time.time() if now is None else now
    families: list[Family] = []

    jobs = Family(
        "carrete_jobs", "gauge", "Tareas en segundo plano por estado y tipo (las hechas no se cuentan)."
    )
    counts = {
        (state, kind): n
        for state, kind, n in db.execute(
            select(Job.state, Job.kind, func.count())
            .where(Job.state.in_(JOB_STATES))
            .group_by(Job.state, Job.kind)
        ).all()
    }
    for state in JOB_STATES:  # cada estado siempre presente, aunque sea a cero, para poder alertar
        jobs.add(sum(n for (s, _k), n in counts.items() if s == state), state=state, kind="todas")
    for (state, kind), n in sorted(counts.items()):
        jobs.add(n, state=state, kind=kind)
    families.append(jobs)

    oldest = db.scalar(
        select(func.min(Job.run_after)).where(Job.state == "queued", Job.run_after <= func.now())
    )
    families.append(
        Family(
            "carrete_jobs_oldest_ready_age_seconds",
            "gauge",
            "Espera de la tarea lista más antigua (0 si no hay). Si crece, el worker no da abasto.",
        ).add(max(0.0, now - oldest.timestamp()) if oldest else 0)
    )

    worker = db.get(AppState, "worker")
    if worker is not None:
        families.append(
            Family(
                "carrete_worker_last_seen_timestamp_seconds",
                "gauge",
                "Último latido del worker (cada minuto mientras está vivo).",
            ).add(worker.updated_at.timestamp())
        )

    last_ok = Family(
        "carrete_backup_last_success_timestamp_seconds",
        "gauge",
        "Final de la última copia correcta de cada tipo.",
    )
    last_result = Family(
        "carrete_backup_last_run_ok", "gauge", "1 si la última copia de cada tipo salió bien."
    )
    for kind in BACKUP_KINDS:
        latest = db.scalar(
            select(BackupRun).where(BackupRun.kind == kind).order_by(BackupRun.started_at.desc()).limit(1)
        )
        if latest is not None:
            last_result.add(1 if latest.ok else 0, kind=kind)
        good = db.scalar(
            select(func.max(BackupRun.finished_at)).where(BackupRun.kind == kind, BackupRun.ok.is_(True))
        )
        if (stamp := _timestamp(good)) is not None:
            last_ok.add(stamp, kind=kind)
    families += [last_ok, last_result]

    pending = (
        db.scalar(select(func.count()).where(Blob.backed_up_at.is_(None), Blob.purged_at.is_(None))) or 0
    )
    families.append(
        Family("carrete_backup_pending_originals", "gauge", "Originales que aún no tienen copia.").add(
            pending
        )
    )

    integrity = db.scalar(select(IntegrityRun).order_by(IntegrityRun.started_at.desc()).limit(1))
    if integrity is not None and integrity.finished_at is not None:
        families += [
            Family(
                "carrete_integrity_last_run_timestamp_seconds",
                "gauge",
                "Final de la última verificación de integridad.",
            ).add(integrity.finished_at.timestamp()),
            Family(
                "carrete_integrity_last_run_ok", "gauge", "1 si la última verificación no encontró problemas."
            ).add(1 if integrity.ok else 0),
            Family(
                "carrete_integrity_problems", "gauge", "Problemas de la última verificación de integridad."
            ).add(len(integrity.problems)),
        ]

    notices = db.execute(
        select(Notice.severity, func.count())
        .where(Notice.acknowledged_at.is_(None))
        .group_by(Notice.severity)
    ).all()
    open_notices = Family(
        "carrete_open_notices", "gauge", "Avisos al administrador sin atender, por gravedad."
    )
    by_severity = dict(notices)
    for severity in ("info", "warning", "critical"):
        open_notices.add(by_severity.get(severity, 0), severity=severity)
    families.append(open_notices)

    disk = shutil.disk_usage(data_dir)
    families += [
        Family("carrete_disk_total_bytes", "gauge", "Tamaño del disco de los datos.").add(disk.total),
        Family("carrete_disk_free_bytes", "gauge", "Espacio libre en el disco de los datos.").add(disk.free),
    ]
    return families


def process_families(started_at: float) -> list[Family]:
    return [
        Family("carrete_build_info", "gauge", "Versión en marcha.").add(1, version=__version__),
        Family("carrete_start_time_seconds", "gauge", "Momento en que arrancó este proceso.").add(started_at),
    ]


def render(families: Iterable[Family]) -> str:
    return "\n".join(line for family in families for line in family.lines) + "\n"
