"""Límite de intentos: que frene a quien prueba contraseñas sin dejar fuera a quien ya está dentro."""

from __future__ import annotations

import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.db.models import User
from app.security import ratelimit
from app.services import auth
from app.services.audit import RequestInfo
from app.services.errors import RateLimited
from tests.conftest import make_client
from tests.helpers import PASSWORD, Person, login, setup_admin, totp_code

HOME = "203.0.113.7"
WRONG = "otra contraseña larga"


@pytest.fixture
def from_ip(settings: Settings, engine: Engine):  # type: ignore[no-untyped-def]
    """Un navegador que llega desde la dirección que se diga."""
    clients: list[TestClient] = []

    def factory(ip: str) -> TestClient:
        clients.append(make_client(settings, engine, ip=ip))
        clients[-1].__enter__()
        return clients[-1]

    yield factory
    for client in clients:
        client.__exit__(None, None, None)


def guess(client: TestClient, password: str = WRONG) -> int:
    response = client.post("/api/v1/auth/login", json={"username": "javier", "password": password})
    return response.status_code


def notices(admin: Person) -> dict[str, str]:
    return {n["message"]: n["severity"] for n in admin.get("/api/v1/admin/notices").json()}


def nine_minutes_later(engine: Engine) -> None:
    """La espera ha terminado, pero los fallos siguen contando."""
    with engine.begin() as conn:
        conn.execute(text("UPDATE auth_failures SET at = now() - interval '9 minutes'"))


def test_each_home_counts_once() -> None:
    assert ratelimit.network_of("203.0.113.7") == "203.0.113.7"
    assert ratelimit.network_of("2001:db8:1:2:3::4") == ratelimit.network_of("2001:db8:1:2:ffff::1")
    assert ratelimit.network_of("2001:db8:1:2::1") != ratelimit.network_of("2001:db8:1:3::1")
    assert ratelimit.keys(None, "user:ana") == ("user:ana",)


def test_strangers_cannot_lock_the_owner_out(from_ip, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(from_ip(HOME), engine)
    for n in range(5):
        assert guess(from_ip(f"198.51.100.{n}")) == 401
    # La cuenta queda frenada para cualquiera que venga de otra parte, aunque estrene red…
    assert guess(from_ip("192.0.2.1"), PASSWORD) == 429
    # …pero no donde su dueño ya tiene una sesión, ni para lo que haga dentro de ella.
    other_browser = Person(from_ip(HOME), "javier", totp_secret=admin.totp_secret)
    assert login(other_browser, engine) == "full"
    code = totp_code(str(admin.totp_secret), engine, "javier")
    assert admin.post("/api/v1/auth/reauth", json={"password": PASSWORD, "code": code}).status_code == 204
    # Cerradas las sesiones, esa red vuelve a ser una más.
    for n in range(5):
        guess(from_ip(f"198.51.100.{n + 50}"))
    for browser in (admin, other_browser):
        browser.post("/api/v1/auth/logout")
    assert guess(from_ip(HOME), PASSWORD) == 429


def test_the_home_network_has_its_own_limit(from_ip, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    setup_admin(from_ip(HOME), engine)
    neighbour = from_ip(HOME)
    assert [guess(neighbour) for _ in range(6)] == [401] * 5 + [429]


def test_failed_passwords_do_not_block_passkeys(from_ip, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    setup_admin(from_ip(HOME), engine)
    visitor = from_ip("198.51.100.1")
    while guess(visitor) != 429:
        pass
    options = "/api/v1/auth/passkeys/login/options"
    assert visitor.post(options).status_code == 200
    # Lo que se cuenta ahí son los retos, que se guardan antes de saber quién pregunta.
    codes = Counter(visitor.post(options).status_code for _ in range(40))
    assert codes[200] == 29 and codes[429] == 11
    assert from_ip("198.51.100.2").post(options).status_code == 200


def test_guessing_codes_means_the_password_is_known(from_ip, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(from_ip(HOME), engine)
    thief = from_ip("198.51.100.1")
    assert guess(thief, PASSWORD) == 200
    for _ in range(4):
        assert thief.post("/api/v1/auth/totp", json={"code": "000000"}).status_code == 401
    assert notices(admin) == {}
    assert thief.post("/api/v1/auth/totp", json={"code": "000000"}).status_code == 401
    assert thief.post("/api/v1/auth/totp", json={"code": "000000"}).status_code == 429
    [(message, severity)] = notices(admin).items()
    assert "sabe la contraseña de «javier»" in message and severity == "critical"


def test_bursts_reach_the_administrator(from_ip, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(from_ip(HOME), engine)
    for n in range(10):
        assert guess(from_ip(f"198.51.100.{n}")) == 401
        nine_minutes_later(engine)
    assert [m for m in notices(admin) if "con la cuenta «javier»" in m]
    # De una cuenta que no existe no se avisa: el nombre lo pone quien ataca.
    stranger = {"username": "compra aquí", "password": WRONG}
    for n in range(12):
        from_ip(f"192.0.2.{n}").post("/api/v1/auth/login", json=stranger)
        nine_minutes_later(engine)
    assert not [m for m in notices(admin) if "compra aquí" in m]


def test_guesses_sent_together_are_counted_one_by_one(from_ip, engine: Engine) -> None:  # type: ignore[no-untyped-def]
    setup_admin(from_ip(HOME), engine)
    browsers = [from_ip("198.51.100.1") for _ in range(8)]
    with ThreadPoolExecutor(len(browsers)) as pool:
        codes = Counter(pool.map(guess, browsers))
    assert codes == {401: 5, 429: 3}


def test_only_a_few_wait_their_turn(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ratelimit, "_waiting", threading.BoundedSemaphore(1))
    with ratelimit.turn(), pytest.raises(RateLimited), ratelimit.turn():
        raise AssertionError("no debería llegar aquí")
    with ratelimit.turn():  # y al terminar, el sitio queda libre
        pass


def test_a_code_sent_twice_at_once_is_worth_one_entry(
    client: TestClient, engine: Engine, settings: Settings, sessions: sessionmaker[Session]
) -> None:
    admin = setup_admin(client, engine)
    code = totp_code(str(admin.totp_secret), engine, "javier")
    with sessions() as first, sessions() as second, ThreadPoolExecutor(1) as pool:
        # Las dos peticiones leen la cuenta antes de que ninguna haya gastado el código.
        mine, theirs = (db.scalars(select(User)).one() for db in (first, second))
        assert auth._check_code(first, settings, mine, code, RequestInfo())
        late = pool.submit(auth._check_code, second, settings, theirs, code, RequestInfo())
        first.commit()
        assert late.result(timeout=20) is False
