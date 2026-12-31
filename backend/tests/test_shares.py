"""Enlaces públicos: qué ve quien no tiene cuenta, contraseña, caducidad, retirada y que no se escape nada."""

from __future__ import annotations

import json
import logging
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from app.config import Settings
from app.jobs.worker import Worker
from tests.conftest import make_client
from tests.helpers import Person, invite, join
from tests.media_files import make_jpeg, make_video
from tests.test_organize import batch
from tests.test_uploads import drain, upload

GPS = (36.5297, -6.2925)


@pytest.fixture
def guest(media_settings: Settings, engine: Engine):  # type: ignore[no-untyped-def]
    """Navegador sin ninguna cuenta."""
    with make_client(media_settings, engine) as client:
        yield client


def share(person: Person, space: str, album: str, **options: object) -> tuple[dict, str]:  # type: ignore[type-arg]
    response = person.post(f"/api/v1/spaces/{space}/albums/{album}/shares", json=options)
    assert response.status_code == 201, response.text
    link = response.json()
    return link, "/api/v1/public/albums/" + link["url"].rsplit("/", 1)[1]


def make_album(person: Person, space: str, ids: list[str], name: str = "Cádiz") -> str:
    body = {"name": name, "description": "Verano", "asset_ids": ids}
    return str(person.post(f"/api/v1/spaces/{space}/albums", json=body).json()["id"])


def test_guest_sees_only_the_album(
    owner: Person, worker: Worker, tmp_path: Path, guest: TestClient, engine: Engine
) -> None:
    space = owner.spaces["Pareja"]
    foto = upload(
        owner, space, make_jpeg(tmp_path / "IMG_secreta.jpg", exif_date="2023:08:02 12:00:00", gps=GPS)
    )
    otra = upload(owner, space, make_jpeg(tmp_path / "otra.jpg", pattern=1))
    tirada = upload(owner, space, make_jpeg(tmp_path / "tirada.jpg", pattern=2, color=(1, 90, 200)))
    fuera = upload(owner, space, make_jpeg(tmp_path / "fuera.jpg", pattern=3, color=(9, 200, 20)))
    drain(worker)
    album = make_album(owner, space, [foto, otra, tirada])
    batch(owner, space, [otra], "review", state="discarded")
    batch(owner, space, [tirada], "trash")
    link, url = share(owner, space, album)
    assert link["url"].startswith("https://carrete.example.ts.net:10000/compartido/")
    assert owner.get(f"/api/v1/spaces/{space}/albums/{album}").json()["shared"] is True

    page = guest.get(url)
    assert page.status_code == 200, page.text
    body = page.json()
    assert body["name"] == "Cádiz" and body["allow_download"] is False
    assert [i["id"] for i in body["items"]] == [foto]
    # Ni nombre de fichero, ni lugar, ni personas, ni espacio
    assert set(body["items"][0]) == {
        "id", "kind", "day", "width", "height", "rotation", "duration_ms", "thumbhash", "video_ready",
    }  # fmt: skip
    for secret in ("secreta", "36.5", "Javier", "Pareja", space):
        assert secret not in page.text

    for size in ("thumb", "preview"):
        image = guest.get(f"{url}/items/{foto}/{size}")
        assert image.status_code == 200 and image.headers["content-type"] == "image/webp"
        assert image.headers["cache-control"].startswith("private")
        assert image.headers["x-robots-tag"] == "noindex, nofollow"
        path = tmp_path / f"{size}.webp"
        path.write_bytes(image.content)
        meta = json.loads(subprocess.check_output(["exiftool", "-j", "-G1", str(path)]))[0]
        assert not [k for k in meta if "GPS" in k or k.startswith(("ExifIFD", "IFD0", "XMP"))]
    # Lo que no está en el álbum (o ya no se ve) no se puede pedir adivinando su id
    for hidden in (otra, tirada, fuera):
        assert guest.get(f"{url}/items/{hidden}/preview").status_code == 404
    # Sin permiso no se descarga el original, y el enlace no abre nada más de la API
    assert guest.get(f"{url}/original/{foto}").json()["code"] == "download_disabled"
    assert guest.get(f"/api/v1/assets/{foto}/preview").status_code == 401
    assert guest.get(f"/api/v1/spaces/{space}/assets").status_code == 401
    assert guest.get(url[:-1] + ("A" if url[-1] != "A" else "B")).status_code == 404

    listing = owner.get(f"/api/v1/spaces/{space}/albums/{album}/shares").json()
    assert listing[0]["views"] == 1 and listing[0]["url"] is None
    with engine.connect() as conn:  # el enlace no se guarda en ningún sitio
        stored = conn.execute(text("SELECT token_hash FROM share_links")).scalar_one()
    assert stored not in url and url.rsplit("/", 1)[1] not in stored


def test_revoked_expired_or_disabled(
    owner: Person, worker: Worker, tmp_path: Path, guest: TestClient, engine: Engine, make_settings
) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    foto = upload(owner, space, make_jpeg(tmp_path / "a.jpg"))
    drain(worker)
    album = make_album(owner, space, [foto])
    shares_url = f"/api/v1/spaces/{space}/albums/{album}/shares"
    link, url = share(owner, space, album, days=None)
    assert link["expires_at"] is None
    assert guest.get(url).status_code == 200
    assert owner.delete(f"{shares_url}/{link['id']}").status_code == 204
    # Retirarlo corta también las imágenes, no solo la página
    assert guest.get(url).json()["code"] == "invalid_link"
    assert guest.get(f"{url}/items/{foto}/thumb").status_code == 404
    assert owner.get(shares_url).json() == []
    assert owner.get(f"/api/v1/spaces/{space}/albums/{album}").json()["shared"] is False

    _, url = share(owner, space, album, days=1)
    assert guest.get(url).status_code == 200
    with engine.begin() as conn:
        conn.execute(text("UPDATE share_links SET expires_at = now() - interval '1 second'"))
    assert guest.get(url).status_code == 404

    _, url = share(owner, space, album)
    with make_client(make_settings_again(make_settings, public_links=False), engine) as off:
        assert off.get(url).status_code == 404
    assert owner.post(shares_url, json={"days": 0}).status_code == 422
    assert owner.post(shares_url, json={"days": 9999}).status_code == 422

    # Borrar el álbum se lleva el enlace; las fotos siguen
    owner.delete(f"/api/v1/spaces/{space}/albums/{album}")
    assert guest.get(url).status_code == 404
    actions = [a["action"] for a in owner.get(f"/api/v1/spaces/{space}/activity").json()]
    assert "share.created" in actions and "share.revoked" in actions


def make_settings_again(make_settings, **overrides: object) -> Settings:  # type: ignore[no-untyped-def]
    """La fábrica crea la carpeta de datos una vez; aquí solo cambia la configuración."""
    return make_settings(require_2fa=False, **overrides)  # type: ignore[no-any-return]


def test_password(owner: Person, worker: Worker, tmp_path: Path, guest: TestClient, engine: Engine) -> None:
    space = owner.spaces["Pareja"]
    foto = upload(owner, space, make_jpeg(tmp_path / "a.jpg"))
    drain(worker)
    album = make_album(owner, space, [foto], name="Boda privada")
    shares_url = f"/api/v1/spaces/{space}/albums/{album}/shares"
    assert owner.post(shares_url, json={"password": "corta"}).json()["code"] == "weak_password"
    link, url = share(owner, space, album, password="verano azul")
    assert link["has_password"] is True

    locked = guest.get(url)
    assert locked.status_code == 401 and locked.json()["code"] == "share_password_required"
    assert "Boda" not in locked.text
    assert guest.get(f"{url}/items/{foto}/thumb").status_code == 401
    assert guest.post(f"{url}/unlock", json={"password": "otra cosa"}).status_code == 401
    ok = guest.post(f"{url}/unlock", json={"password": "verano azul"})
    assert ok.status_code == 204
    cookie = ok.headers["set-cookie"]
    assert "HttpOnly" in cookie and "Secure" in cookie and "Path=/api/v1/public" in cookie
    assert "verano" not in cookie
    assert guest.get(url).json()["name"] == "Boda privada"
    assert guest.get(f"{url}/items/{foto}/thumb").status_code == 200

    # La cookie de un enlace no abre otro, ni vale si se manipula la caducidad
    _, other = share(owner, space, album, password="otra clave")
    assert guest.get(other).status_code == 401
    name, value = next((c.name, c.value) for c in guest.cookies.jar if c.name.startswith("carrete-enlace"))
    guest.cookies.clear()
    expires, signature = str(value).split(".")
    for forged in (f"{int(expires) + 1}.{signature}", "x.y", ""):
        headers = {"Cookie": f"{name}={forged}"}
        assert guest.get(url, headers=headers).status_code == 401
    assert guest.get(url, headers={"Cookie": f"{name}={value}"}).status_code == 200


def test_password_attempts_are_limited(
    owner: Person, worker: Worker, tmp_path: Path, guest: TestClient
) -> None:
    space = owner.spaces["Pareja"]
    album = make_album(owner, space, [upload(owner, space, make_jpeg(tmp_path / "a.jpg"))])
    _, url = share(owner, space, album, password="verano azul")
    codes = [guest.post(f"{url}/unlock", json={"password": f"mal {i}"}).status_code for i in range(7)]
    assert codes[:5] == [401] * 5 and 429 in codes[5:]
    assert guest.post(f"{url}/unlock", json={"password": "verano azul"}).status_code == 429


def test_download_and_videos_without_metadata(
    owner: Person, worker: Worker, tmp_path: Path, guest: TestClient
) -> None:
    space = owner.spaces["Pareja"]
    foto = upload(owner, space, make_jpeg(tmp_path / "IMG_1.jpg", exif_date="2023:08:02 12:00:00"))
    clip = make_video(tmp_path / "clip.mp4")
    subprocess.run(
        ["exiftool", "-q", "-overwrite_original", "-Keys:Model=Movil",
         *(f"-{group}:GPSCoordinates=36.5 -6.29" for group in ("Keys", "UserData")), str(clip)],
        check=True,
    )  # fmt: skip
    assert "GPSCoordinates" in subprocess.check_output(["exiftool", "-s", str(clip)], text=True)
    video = upload(owner, space, clip)
    hevc = upload(owner, space, make_video(tmp_path / "hevc.mp4", codec="libx265"))
    drain(worker)
    album = make_album(owner, space, [foto, video])
    _, url = share(owner, space, album, allow_download=True)
    # Hasta que el worker prepara la copia limpia no se sirve nada (nunca el original en su lugar)
    before = {i["id"]: i for i in guest.get(url).json()["items"]}
    assert before[video]["video_ready"] is False
    assert guest.get(f"{url}/video/{video}").json()["code"] == "not_ready"
    # Un vídeo añadido después se prepara cuando alguien abre el álbum, sin encargos repetidos
    batch(owner, space, [hevc], "add_album", album_id=album)
    guest.get(url)
    guest.get(url)
    drain(worker)
    after = {i["id"]: i for i in guest.get(url).json()["items"]}
    assert after[video]["video_ready"] and after[hevc]["video_ready"]
    for n, ident in enumerate((video, hevc)):
        served = guest.get(f"{url}/video/{ident}")
        assert served.status_code == 200 and served.headers["content-type"] == "video/mp4"
        path = tmp_path / f"servido{n}.mp4"
        path.write_bytes(served.content)
        info = subprocess.check_output(["exiftool", "-s", str(path)], text=True)
        assert "GPS" not in info and "Movil" not in info
    assert guest.get(f"{url}/video/{foto}").status_code == 404

    original = guest.get(f"{url}/original/{foto}")
    assert original.content == (tmp_path / "IMG_1.jpg").read_bytes()
    assert original.headers["content-disposition"].startswith('attachment; filename="2023-08-02_')
    assert "IMG_1" not in original.headers["content-disposition"]


def test_notes_stay_inside(
    owner: Person,
    tmp_path: Path,
    guest: TestClient,
    engine: Engine,
    new_client,  # type: ignore[no-untyped-def]
) -> None:
    space = owner.spaces["Pareja"]
    album = make_album(owner, space, [])
    url = f"/api/v1/spaces/{space}/albums/{album}"
    note = "Hotel La Pasera, habitación 4\nVolver en otoño"
    assert owner.patch(url, json={"notes": f"  {note} "}).json()["notes"] == note
    assert owner.get(f"/api/v1/spaces/{space}/albums").json()[0]["notes"] == note
    # Quien abre el enlace público ve la descripción, pero no las notas
    _, public = share(owner, space, album)
    page = guest.get(public)
    assert page.json()["description"] == "Verano"
    assert "notes" not in page.json() and "Pasera" not in page.text
    # Un lector las lee y no las cambia; vacías, desaparecen
    lector = join(new_client(), engine, invite(owner, space, "viewer"), "lector")
    assert lector.get(url).json()["notes"] == note
    assert lector.patch(url, json={"notes": "x"}).status_code == 403
    assert owner.patch(url, json={"notes": " "}).json()["notes"] is None


def test_only_owners_manage_links(owner: Person, tmp_path: Path, engine: Engine, new_client) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    album = make_album(owner, space, [])
    link, _ = share(owner, space, album)
    ana = join(new_client(), engine, invite(owner, space), "ana")
    url = f"/api/v1/spaces/{space}/albums/{album}/shares"
    assert ana.get(url).status_code == 403
    assert ana.post(url, json={}).status_code == 403
    assert ana.delete(f"{url}/{link['id']}").status_code == 403
    # Pero sabe que el álbum lo ve gente de fuera
    assert ana.get(f"/api/v1/spaces/{space}/albums").json()[0]["shared"] is True
    otro = make_album(owner, space, [], name="Otro")
    wrong = f"/api/v1/spaces/{space}/albums/{otro}/shares/{link['id']}"
    assert owner.delete(wrong).status_code == 404


def test_tokens_never_reach_the_log(client: TestClient, caplog: pytest.LogCaptureFixture) -> None:
    secret = "un-token-que-no-debe-salir"
    paths = (
        f"/api/v1/public/albums/{secret}",
        f"/api/v1/public/albums/{secret}/items/{'0' * 8}-0000-0000-0000-{'0' * 12}/thumb",
        f"/api/v1/invitations/by-token/{secret}",
        f"/api/v1/password-resets/{secret}",
        f"/compartido/{secret}",
        f"/invitacion/{secret}",
        f"/restablecer/{secret}",
    )
    with caplog.at_level(logging.INFO, logger="carrete.access"):
        for path in paths:
            client.get(path)
    records = [r for r in caplog.records if r.name == "carrete.access"]
    assert len(records) == len(paths)
    for record in records:
        assert secret not in json.dumps({k: str(v) for k, v in vars(record).items()}), record.path
