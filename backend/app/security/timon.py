"""Pases de Timón: entrar desde el panel del servidor sin volver a escribir la contraseña (ADR 0012).

Un pase es un JWT con HS256 que vale para una sola aplicación, una sola vez y durante un minuto. El
navegador lo trae en un formulario desde otra web, así que su ruta queda fuera de la defensa CSRF: es la
firma, con el secreto que comparten los dos, la que dice de dónde viene. Qué lleva y por qué se comprueba
cada cosa: https://github.com/javier-hernaez/timon/blob/main/docs/pases.md
"""

from __future__ import annotations

import base64
import hmac
import json
import threading
import time
from urllib.parse import parse_qs

from starlette.requests import Request

HEADER = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"  # {"alg":"HS256","typ":"JWT"}
MAX_BODY = 4096
CLOCK_SKEW, MAX_LIFETIME = 30, 120  # segundos

# Sin estilos: la política de contenido no los permite en línea.
REJECTED = """<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Carrete</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"></head>
<body><p>Este pase ya no vale. Vuelve a abrir Carrete desde Timón o
<a href="/">entra con tu contraseña</a>.</p></body></html>
"""


class InvalidPass(Exception):
    """El motivo va a la auditoría; a quien lo trae solo se le dice que no vale."""


class PassChecker:
    """Comprueba los pases y recuerda los gastados: en memoria, porque la app es un solo proceso."""

    def __init__(self, secret: str, audience: str) -> None:
        self._secret = secret.encode()
        self._audience = audience
        self._since = int(time.time())  # de los firmados antes de arrancar no se sabe si ya se usaron
        self._used: dict[str, int] = {}
        self._lock = threading.Lock()

    def redeem(self, token: str) -> None:
        """Gasta el pase si es bueno; si no, lanza ``InvalidPass``."""
        signed, _, signature = token.rpartition(".")
        good = base64.urlsafe_b64encode(hmac.digest(self._secret, signed.encode(), "sha256")).rstrip(b"=")
        if not hmac.compare_digest(good, signature.encode()):
            raise InvalidPass("signature")
        header, _, body = signed.partition(".")
        data = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        if header != HEADER or data["iss"] != "timon" or data["aud"] != self._audience:
            raise InvalidPass("not_for_us")
        now = time.time()
        fresh = self._since <= data["iat"] <= now + CLOCK_SKEW
        if not fresh or not now < data["exp"] <= data["iat"] + MAX_LIFETIME:
            raise InvalidPass("expired")
        with self._lock:
            self._used = {jti: exp for jti, exp in self._used.items() if exp > now}
            if data["jti"] in self._used:
                raise InvalidPass("used")
            self._used[data["jti"]] = data["exp"]


async def read_pass(request: Request) -> str:
    """El campo ``pase`` del formulario. Se corta pronto: aquí aún no se sabe quién escribe."""
    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY:
            return ""
    return parse_qs(body.decode("ascii", "replace")).get("pase", [""])[0]
