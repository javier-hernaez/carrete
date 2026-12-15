"""``/metrics``: métricas para Prometheus, Uptime Kuma o cualquier monitor que lea ese formato.

Solo existe si se define ``CARRETE_METRICS_TOKEN`` y se pide con ``Authorization: Bearer <token>``.
No lleva datos personales (ver ``app.metrics``), pero sí dice cuánto se usa la instancia: por eso no
es pública. Fuera de la especificación OpenAPI: no es parte de la API de la web.
"""

from __future__ import annotations

import hmac
import logging

from fastapi import APIRouter, Request
from fastapi.responses import Response

from app.api.errors import problem
from app.config import Settings
from app.metrics import Family, HttpMetrics, process_families, render, state_families

log = logging.getLogger(__name__)

router = APIRouter()

CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8"


@router.get("/metrics", include_in_schema=False)
def metrics(request: Request) -> Response:
    settings: Settings = request.app.state.settings
    if settings.metrics_token is None:
        return problem(404, "No existe")
    expected = f"Bearer {settings.metrics_token.get_secret_value()}".encode()
    given = request.headers.get("authorization", "").encode("latin-1", "replace")
    if not hmac.compare_digest(given, expected):
        return problem(401, "Falta el token de métricas", headers={"WWW-Authenticate": "Bearer"})

    http: HttpMetrics = request.app.state.http_metrics
    families = process_families(request.app.state.started_at) + http.families()
    up = Family("carrete_database_up", "gauge", "1 si se ha podido leer el estado de la base de datos.")
    try:
        with request.app.state.sessions() as db:
            families += state_families(db, settings.data_dir)
        up.add(1)
    except Exception:  # la base de datos caída también es una métrica: se sirve el resto
        log.warning("metrics: no se pudo leer el estado", exc_info=True)
        up.add(0)
    families.append(up)
    return Response(render(families), media_type=CONTENT_TYPE)
