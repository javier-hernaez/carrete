"""Entrar desde Timón con un pase firmado: qué abre, qué se rechaza y qué se sigue pidiendo."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from collections.abc import Iterator

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from app.config import Settings
from app.security.timon import HEADER, InvalidPass, PassChecker
from tests.conftest import make_client
from tests.helpers import PASSWORD, setup_admin

SECRET = "prueba" * 8
HERE = "https://carrete.example.ts.net:10000"
PATH = "/api/v1/auth/timon"
# Lo que manda un navegador que envía el formulario desde Timón: otro origen y sin la cabecera de la web.
FROM_TIMON = {"Origin": "https://timon.example.com", "X-Carrete-Request": ""}


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def sign(aud: str = HERE, secret: str = SECRET, header: str = HEADER, **changes: object) -> str:
    """Un pase como los de Timón."""
    now = int(time.time())
    data = {"iss": "timon", "aud": aud, "iat": now, "exp": now + 60, "jti": str(time.time_ns()), **changes}
    signed = f"{header}.{_b64(json.dumps(data).encode())}"
    return f"{signed}.{_b64(hmac.new(secret.encode(), signed.encode(), hashlib.sha256).digest())}"


@pytest.fixture
def settings(make_settings) -> Settings:  # type: ignore[no-untyped-def]
    return make_settings(timon_secret=SECRET, timon_user="Javier")  # type: ignore[no-any-return]


@pytest.fixture
def visitor(client: TestClient, engine: Engine) -> Iterator[TestClient]:
    """Un navegador sin sesión en un Carrete con su cuenta y su segundo factor."""
    setup_admin(client, engine)
    client.cookies.clear()
    yield client


def bring(client: TestClient, token: str) -> httpx.Response:
    return client.post(PATH, data={"pase": token}, headers=FROM_TIMON, follow_redirects=False)


def log_in(client: TestClient, password: str) -> int:
    body = {"username": "javier", "password": password}
    headers = {"Origin": HERE, "X-Carrete-Request": "1"}
    return client.post("/api/v1/auth/login", json=body, headers=headers).status_code


def sessions(engine: Engine) -> int:
    with engine.connect() as conn:
        return int(conn.execute(text("SELECT count(*) FROM sessions")).scalar_one())


def reasons(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.reason for r in caplog.records if r.getMessage() == "Pase de Timón rechazado"]  # type: ignore[attr-defined]


def test_a_good_pass_opens_a_session(visitor: TestClient, engine: Engine) -> None:
    response = bring(visitor, sign())
    assert (response.status_code, response.headers["location"]) == (303, "/")
    assert response.headers["set-cookie"].startswith("__Host-carrete=")
    me = visitor.get("/api/v1/me").json()
    assert (me["username"], me["stage"]) == ("javier", "full")
    with engine.connect() as conn:
        query = "SELECT detail->>'via' FROM audit_log WHERE action = 'auth.login' ORDER BY id DESC LIMIT 1"
        assert conn.execute(text(query)).scalar_one() == "timon"


def test_sensitive_actions_still_ask_for_the_password(visitor: TestClient, engine: Engine) -> None:
    bring(visitor, sign())
    refused = visitor.post("/api/v1/auth/recovery-codes")
    assert refused.status_code == 403 and refused.json()["code"] == "reauth_required"


def test_an_open_session_is_kept(visitor: TestClient, engine: Engine) -> None:
    bring(visitor, sign())
    before = sessions(engine)
    for token in (sign(), "caducado"):
        response = bring(visitor, token)
        assert response.status_code == 303 and "set-cookie" not in response.headers
    assert sessions(engine) == before


def test_a_half_finished_login_is_completed(visitor: TestClient) -> None:
    visitor.post("/api/v1/auth/login", json={"username": "javier", "password": PASSWORD})
    assert visitor.get("/api/v1/spaces").json()["code"] == "totp_required"
    assert bring(visitor, sign()).status_code == 303
    assert visitor.get("/api/v1/spaces").status_code == 200


def test_refused_passes_leave_no_session(
    visitor: TestClient, engine: Engine, caplog: pytest.LogCaptureFixture
) -> None:
    before = sessions(engine)
    for token in ("", "basura", sign(secret="otro" * 10), "x" * 5000):
        response = bring(visitor, token)
        assert response.status_code == 403 and "set-cookie" not in response.headers
        assert "Este pase ya no vale" in response.text
    assert sessions(engine) == before
    assert reasons(caplog) == ["signature"] * 4


def test_bad_passes_shut_nobody_out(visitor: TestClient, engine: Engine) -> None:
    """Otra web puede mandar pases malos desde el navegador de quien la visita: no deben costarle nada."""
    from_internet = TestClient(visitor.app, base_url=HERE, client=("203.0.113.7", 50000))
    assert {bring(from_internet, "basura").status_code for _ in range(30)} == {403}
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM auth_failures")).scalar_one() == 0
        query = "SELECT count(*) FROM audit_log WHERE action = 'auth.login_failed'"
        assert conn.execute(text(query)).scalar_one() == 0
    assert log_in(from_internet, PASSWORD) == 200


def test_a_good_pass_does_not_wait_for_failed_passwords(visitor: TestClient) -> None:
    from_internet = TestClient(visitor.app, base_url=HERE, client=("203.0.113.7", 50000))
    assert [log_in(from_internet, "otra contraseña cualquiera") for _ in range(8)][-1] == 429
    assert bring(from_internet, sign()).status_code == 303


@pytest.mark.parametrize("change", ["username = 'otra'", "is_active = false"])
def test_only_for_that_account_while_it_is_active(
    visitor: TestClient, engine: Engine, change: str, caplog: pytest.LogCaptureFixture
) -> None:
    with engine.begin() as conn:
        conn.execute(text(f"UPDATE users SET {change}"))
    assert bring(visitor, sign()).status_code == 403
    assert reasons(caplog) == ["user"]


def test_without_a_secret_there_is_no_way_in(make_settings, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    with make_client(make_settings(timon_secret="", timon_user="javier"), engine) as client:
        setup_admin(client, engine)
        client.cookies.clear()
        assert bring(client, sign(secret="")).status_code == 404


def test_other_routes_still_refuse_foreign_forms(visitor: TestClient) -> None:
    body = {"username": "javier", "password": PASSWORD}
    refused = visitor.post("/api/v1/auth/login", json=body, headers=FROM_TIMON)
    assert refused.status_code == 403 and refused.json()["code"] == "csrf"


# --- Las comprobaciones, sin base de datos -------------------------------------------------------------


def _expect(passes: PassChecker, token: str, why: str) -> None:
    with pytest.raises(InvalidPass, match=f"^{why}$"):
        passes.redeem(token)


def test_a_pass_is_good_only_once() -> None:
    passes, token = PassChecker(SECRET, HERE), sign()
    passes.redeem(token)
    _expect(passes, token, "used")
    passes.redeem(sign())


def test_what_is_refused() -> None:
    passes, now = PassChecker(SECRET, HERE), int(time.time())
    unsigned = sign().rpartition(".")[0]
    for token in ("", "ñ.ñ.ñ", unsigned, unsigned + ".", sign(secret="otro" * 10)):
        _expect(passes, token, "signature")
    _expect(passes, sign("https://otra.example.com"), "not_for_us")
    _expect(passes, sign(iss="otro"), "not_for_us")
    _expect(passes, sign(header=_b64(b'{"alg":"none"}')), "not_for_us")
    _expect(passes, sign(iat=now - 90, exp=now - 30), "expired")
    _expect(passes, sign(exp=now + 3600), "expired")
    _expect(passes, sign(iat=now + 300, exp=now + 360), "expired")
    _expect(passes, sign(iat=now - 50, exp=now + 10), "expired")  # firmado antes de arrancar


def test_expired_ones_are_forgotten(monkeypatch: pytest.MonkeyPatch) -> None:
    passes = PassChecker(SECRET, HERE)
    passes.redeem(sign())
    later = time.time() + 300
    monkeypatch.setattr(time, "time", lambda: later)
    passes.redeem(sign())
    assert len(passes._used) == 1
