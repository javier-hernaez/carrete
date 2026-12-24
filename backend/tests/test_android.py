"""Acceso de la app Android con token de dispositivo, sesión de la WebView y distribución del APK."""

from __future__ import annotations

import io
import json
import struct
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from tests.conftest import make_client
from tests.helpers import PASSWORD, setup_admin, totp_code


def test_device_login_and_webview_session(client: TestClient, engine: Engine, settings, new_client) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(client, engine)
    app = TestClient(client.app, base_url=settings.public_url)  # la app no envía Origin ni cookies
    login = app.post(
        "/api/v1/auth/device/login",
        json={"username": "javier", "password": PASSWORD, "device_name": "Pixel 8"},
    )
    assert login.status_code == 200 and login.json()["stage"] == "totp"
    assert "set-cookie" not in login.headers  # el token va en la respuesta, no en una cookie
    token = login.json()["token"]
    bearer = {"Authorization": f"Bearer {token}"}
    assert app.get("/api/v1/spaces", headers=bearer).json()["code"] == "totp_required"
    code = totp_code(admin.totp_secret or "", engine, "javier")
    assert app.post("/api/v1/auth/totp", json={"code": code}, headers=bearer).json() == {"stage": "full"}
    me = app.get("/api/v1/me", headers=bearer).json()
    assert me["stage"] == "full" and me["spaces"][0]["name"] == "Pareja"

    # Código de un solo uso para la WebView: se canjea por una cookie de sesión web
    web_code = app.post("/api/v1/auth/device/web-code", headers=bearer).json()["code"]
    webview = TestClient(client.app, base_url=settings.public_url, follow_redirects=False)
    exchanged = webview.get("/api/v1/auth/device/web", params={"code": web_code})
    assert exchanged.status_code == 303 and exchanged.headers["location"] == "/"
    assert exchanged.headers["set-cookie"].startswith("__Host-carrete=")
    assert webview.get("/api/v1/me").json()["username"] == "javier"
    again = TestClient(client.app, base_url=settings.public_url, follow_redirects=False).get(
        "/api/v1/auth/device/web", params={"code": web_code}
    )
    assert "set-cookie" not in again.headers  # un solo uso

    # Una sesión web normal no puede pedir códigos; el dispositivo aparece en la lista y se revoca
    assert admin.post("/api/v1/auth/device/web-code").status_code == 404
    sessions = admin.get("/api/v1/auth/sessions").json()
    device = next(s for s in sessions if s["kind"] == "device")
    assert device["device_name"] == "Pixel 8"
    # Un móvil, una línea: la sesión web de su app va con él.
    assert len(sessions) == 2 and not device["current"]
    from_app = webview.get("/api/v1/auth/sessions").json()
    assert next(s for s in from_app if s["current"])["id"] == device["id"]
    admin.delete(f"/api/v1/auth/sessions/{device['id']}")
    assert app.get("/api/v1/me", headers=bearer).status_code == 401
    assert webview.get("/api/v1/me").status_code == 401  # un móvil perdido no sigue viendo las fotos


class Phone:
    """La app en un móvil: su token y la WebView con su cookie."""

    def __init__(self, client: TestClient, admin, engine: Engine, settings, name: str) -> None:  # type: ignore[no-untyped-def]
        self.client, self.settings = client, settings
        self.app = TestClient(client.app, base_url=settings.public_url)
        login = {"username": "javier", "password": PASSWORD, "device_name": name}
        token = self.app.post("/api/v1/auth/device/login", json=login).json()["token"]
        self.app.headers["Authorization"] = f"Bearer {token}"
        code = totp_code(admin.totp_secret or "", engine, "javier")
        assert self.app.post("/api/v1/auth/totp", json={"code": code}).status_code == 200
        self.web = self.open()

    def open(self) -> TestClient:
        web = TestClient(
            self.client.app,
            base_url=self.settings.public_url,
            headers={"Origin": self.settings.public_url, "X-Carrete-Request": "1"},
            follow_redirects=False,
        )
        code = self.app.post("/api/v1/auth/device/web-code").json()["code"]
        web.get("/api/v1/auth/device/web", params={"code": code})
        self.web = web
        return web

    def works(self) -> tuple[bool, bool]:
        return tuple(c.get("/api/v1/me").status_code == 200 for c in (self.app, self.web))  # type: ignore[return-value]


def test_each_app_start_replaces_its_web_session(client: TestClient, engine: Engine, settings) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(client, engine)
    phone = Phone(client, admin, engine, settings, "Pixel 8")
    first = phone.web
    with engine.begin() as conn:  # una de antes de enlazarlas: solo se reconoce por el nombre
        conn.execute(text("UPDATE sessions SET device_id = NULL WHERE kind = 'web'"))
    second = phone.open()
    phone.open()
    assert first.get("/api/v1/me").status_code == second.get("/api/v1/me").status_code == 401
    assert phone.works() == (True, True)
    assert len(admin.get("/api/v1/auth/sessions").json()) == 2


def test_a_code_without_phone_is_refused(client: TestClient, engine: Engine, settings) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(client, engine)
    phone = Phone(client, admin, engine, settings, "Pixel 8")
    code = phone.app.post("/api/v1/auth/device/web-code").json()["code"]
    with engine.begin() as conn:
        conn.execute(text("UPDATE sessions SET device_id = NULL WHERE kind = 'exchange'"))
    TestClient(client.app, base_url=settings.public_url, follow_redirects=False).get(
        "/api/v1/auth/device/web", params={"code": code}
    )
    assert phone.works() == (True, True)
    assert admin.get("/api/v1/me").status_code == 200


def test_closing_the_others_from_the_app_keeps_the_phone(
    client: TestClient, engine: Engine, settings
) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(client, engine)
    phone = Phone(client, admin, engine, settings, "Pixel 8")
    closed = phone.web.post("/api/v1/auth/sessions/revoke-others").json()
    assert closed == {"sessions_closed": 1}  # la del ordenador
    assert phone.works() == (True, True)
    assert admin.get("/api/v1/me").status_code == 401


def test_closing_the_others_elsewhere_closes_the_whole_phone(
    client: TestClient, engine: Engine, settings
) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(client, engine)
    phone = Phone(client, admin, engine, settings, "Pixel 8")
    assert admin.post("/api/v1/auth/sessions/revoke-others").json() == {"sessions_closed": 1}
    assert phone.works() == (False, False)


def test_logout_in_the_app_disconnects_the_phone(client: TestClient, engine: Engine, settings) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(client, engine)
    phone = Phone(client, admin, engine, settings, "Pixel 8")
    assert phone.web.post("/api/v1/auth/logout").status_code == 204
    assert phone.works() == (False, False)
    assert admin.get("/api/v1/me").status_code == 200


def test_device_login_rejects_bad_password(client: TestClient, engine: Engine, settings) -> None:  # type: ignore[no-untyped-def]
    setup_admin(client, engine)
    app = TestClient(client.app, base_url=settings.public_url)
    bad = app.post(
        "/api/v1/auth/device/login",
        json={"username": "javier", "password": "no es la buena", "device_name": "X"},
    )
    assert bad.status_code == 401
    with engine.connect() as conn:
        assert (
            conn.execute(
                text("SELECT count(*) FROM audit_log WHERE action = 'auth.login_failed'")
            ).scalar_one()
            == 1
        )


def test_exchange_codes_expire(client: TestClient, engine: Engine, settings, make_settings) -> None:  # type: ignore[no-untyped-def]
    admin = setup_admin(client, engine)
    app = TestClient(client.app, base_url=settings.public_url)
    token = app.post(
        "/api/v1/auth/device/login", json={"username": "javier", "password": PASSWORD, "device_name": "X"}
    ).json()["token"]
    bearer = {"Authorization": f"Bearer {token}"}
    app.post(
        "/api/v1/auth/totp",
        json={"code": totp_code(admin.totp_secret or "", engine, "javier")},
        headers=bearer,
    )
    web_code = app.post("/api/v1/auth/device/web-code", headers=bearer).json()["code"]
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE kind = 'exchange'")
        )
    late = TestClient(client.app, base_url=settings.public_url, follow_redirects=False).get(
        "/api/v1/auth/device/web", params={"code": web_code}
    )
    assert "set-cookie" not in late.headers


def fake_apk(content: bytes, signed: bool = True) -> bytes:
    """ZIP mínimo; firmado, con la marca del bloque de firma justo antes del índice, como un APK."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        z.writestr("classes.dex", content)
    raw = buffer.getvalue()
    if not signed:
        return raw
    end = raw.rfind(b"PK\x05\x06")
    index = struct.unpack("<I", raw[end + 16 : end + 20])[0]
    block = b"APK Sig Block 42"
    moved = struct.pack("<I", index + len(block))
    return raw[:index] + block + raw[index : end + 16] + moved + raw[end + 20 :]


def test_apk_distribution(make_settings, engine: Engine, tmp_path: Path) -> None:  # type: ignore[no-untyped-def]
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("<!doctype html>")
    apk_dir = tmp_path / "apk"
    apk_dir.mkdir()
    settings = make_settings(static_dir=static, apk_dir=apk_dir)
    with make_client(settings, engine) as client:
        setup_admin(client, engine)
        assert client.get("/api/v1/app/android").json() == {
            "available": False,
            "version_name": None,
            "version_code": None,
            "size_bytes": None,
        }
        assert client.get("/api/v1/app/android/apk").status_code == 404
        # Sin firma, el móvil no lo instalaría: es como si no hubiera.
        for broken in (fake_apk(b"dex", signed=False), b"PK apk", b""):
            (apk_dir / "carrete.apk").write_bytes(broken)
            assert client.get("/api/v1/app/android").json()["available"] is False
            assert client.get("/api/v1/app/android/apk").status_code == 404
        baked = fake_apk(b"de la imagen")
        (apk_dir / "carrete.apk").write_bytes(baked)
        (apk_dir / "carrete-apk.json").write_text(
            json.dumps({"version_code": 29123456, "version_name": "1.2.0"})
        )
        info = client.get("/api/v1/app/android").json()
        assert info == {
            "available": True,
            "version_name": "1.2.0",
            "version_code": 29123456,
            "size_bytes": len(baked),
        }
        apk = client.get("/api/v1/app/android/apk")
        assert (
            apk.content == baked and apk.headers["content-type"] == "application/vnd.android.package-archive"
        )
        qr = client.get("/api/v1/app/android/setup-qr")
        assert qr.headers["content-type"].startswith("image/svg+xml") and "<svg" in qr.text
        anonymous = TestClient(client.app, base_url=settings.public_url)
        assert anonymous.get("/api/v1/app/android/apk").status_code == 401
        # Ni siquiera adivinando una ruta de la web se llega al APK sin sesión
        assert baked not in anonymous.get("/carrete.apk").content
        # El publicado en la carpeta de datos manda sobre el de la imagen.
        published = Path(settings.data_dir) / "app-android"
        published.mkdir(parents=True)
        (published / "carrete.apk").write_bytes(fake_apk(b"publicado"))
        (published / "carrete-apk.json").write_text('{"version_code": 29999999, "version_name": "0.3.0"}')
        assert client.get("/api/v1/app/android").json()["version_code"] == 29999999
        assert client.get("/api/v1/app/android/apk").content == fake_apk(b"publicado")
