"""Revisar, favoritas, álbumes, fechas, repetidas, contadores y actividad."""

from __future__ import annotations

import base64
import subprocess
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session, sessionmaker

from app.jobs.worker import Worker
from tests.helpers import Person, invite, join
from tests.media_files import make_jpeg, make_scene, make_video, sha256
from tests.test_uploads import TUS, drain, tus_patch, upload


def batch(person: Person, space: str, ids: list[str], action: str, **params: object):  # type: ignore[no-untyped-def]
    return person.post(f"/api/v1/spaces/{space}/assets/batch", json={"ids": ids, "action": action, **params})


def states(person: Person, space: str) -> dict[str, str]:
    items = person.get(
        f"/api/v1/spaces/{space}/assets", params={"review": ["pending", "kept", "discarded"]}
    ).json()["items"]
    return {a["id"]: a["review_state"] for a in items}


@pytest.fixture
def three(owner: Person, tmp_path: Path) -> list[str]:
    space = owner.spaces["Pareja"]
    return [
        upload(owner, space, make_jpeg(tmp_path / f"{i}.jpg", pattern=i, color=(40 * i, 90, 140)))
        for i in range(3)
    ]


def test_review_with_per_item_undo(owner: Person, three: list[str], engine: Engine, new_client) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    a, b, c = three
    assert batch(owner, space, [a], "review", state="kept").json()["count"] == 1
    assert batch(owner, space, [b], "review", state="discarded").json()["count"] == 1
    # Acción masiva sobre estados distintos… y deshacer devuelve a cada uno el suyo
    response = batch(owner, space, [a, b, c], "review", state="kept").json()
    assert response["count"] == 2
    assert states(owner, space) == {a: "kept", b: "kept", c: "kept"}
    undo = response["undo"]
    assert batch(owner, space, [a, b, c], **undo).json()["count"] == 3
    assert states(owner, space) == {a: "kept", b: "discarded", c: "pending"}
    # Lo descartado no aparece por defecto
    visible = [x["id"] for x in owner.get(f"/api/v1/spaces/{space}/assets").json()["items"]]
    assert b not in visible and a in visible
    assert owner.get(f"/api/v1/spaces/{space}/counters").json() == {
        "pending_review": 1,
        "duplicates": 0,
        "discarded": 1,
        "trash": 0,
    }

    lector = join(new_client(), engine, invite(owner, space, "viewer"), "lector")
    assert batch(lector, space, [a], "review", state="pending").status_code == 403
    assert batch(owner, space, [a], "review", state="regular").status_code == 422
    # Una instantánea manipulada no puede tocar campos fuera de la lista
    hack = batch(
        owner, space, [a], "revert", snapshot={a: {"space_id": "otro"}, b: {"review_state": "inventado"}}
    )
    assert hack.json()["count"] == 0


def test_favorites(owner: Person, three: list[str]) -> None:
    space = owner.spaces["Pareja"]
    response = batch(owner, space, three[:2], "favorite", value=True).json()
    favs = owner.get(f"/api/v1/spaces/{space}/assets", params={"favorite": "true"}).json()["items"]
    assert {x["id"] for x in favs} == set(three[:2])
    batch(owner, space, three[:2], **response["undo"])
    assert owner.get(f"/api/v1/spaces/{space}/assets", params={"favorite": "true"}).json()["items"] == []


def test_albums(owner: Person, three: list[str], worker: Worker, tmp_path: Path) -> None:
    space = owner.spaces["Pareja"]
    drain(worker)
    a, b, c = three
    album = owner.post(
        f"/api/v1/spaces/{space}/albums", json={"name": "  Asturias   2025 ", "asset_ids": [a]}
    ).json()
    assert album["name"] == "Asturias 2025" and album["count"] == 1 and album["cover_asset_id"] == a

    added = batch(owner, space, [a, b], "add_album", album_id=album["id"]).json()
    assert added["count"] == 1
    in_album = owner.get(f"/api/v1/spaces/{space}/assets", params={"album_id": album["id"]}).json()["items"]
    assert {x["id"] for x in in_album} == {a, b}
    no_album = owner.get(f"/api/v1/spaces/{space}/assets", params={"no_album": "true"}).json()["items"]
    assert [x["id"] for x in no_album] == [c]
    # Deshacer «añadir» solo quita lo que no estaba antes
    batch(owner, space, [a, b], **added["undo"])
    assert {
        x["id"]
        for x in owner.get(f"/api/v1/spaces/{space}/assets", params={"album_id": album["id"]}).json()["items"]
    } == {a}

    # En un álbum ya está colocada: no cuenta como pendiente de revisar, y al sacarla vuelve a contar.
    counters = f"/api/v1/spaces/{space}/counters"
    assert owner.get(counters).json()["pending_review"] == 2
    batch(owner, space, [a], "remove_album", album_id=album["id"])
    assert owner.get(counters).json()["pending_review"] == 3
    batch(owner, space, [a], "add_album", album_id=album["id"])

    batch(owner, space, [b, c], "add_album", album_id=album["id"])
    detail = owner.get(f"/api/v1/assets/{b}").json()
    assert detail["albums"] == [{"id": album["id"], "name": "Asturias 2025"}]

    # Orden manual: mover c entre a y b
    url = f"/api/v1/spaces/{space}/albums/{album['id']}"
    assert (
        owner.post(f"{url}/reorder", json={"asset_id": c, "after_id": a, "before_id": b}).status_code == 204
    )
    ordered = owner.get(
        f"/api/v1/spaces/{space}/assets", params={"album_id": album["id"], "order": "album"}
    ).json()["items"]
    assert [x["id"] for x in ordered] == [a, c, b]
    assert owner.get(url).json()["sort_mode"] == "manual"
    for _ in range(40):  # muchos movimientos seguidos en el mismo hueco no rompen el orden
        owner.post(f"{url}/reorder", json={"asset_id": c, "after_id": a, "before_id": b})
        owner.post(f"{url}/reorder", json={"asset_id": b, "after_id": a, "before_id": c})
    final = [
        x["id"]
        for x in owner.get(
            f"/api/v1/spaces/{space}/assets", params={"album_id": album["id"], "order": "album"}
        ).json()["items"]
    ]
    assert final[0] == a and set(final) == {a, b, c}

    # Portada, nombre, descripción; la portada debe ser del álbum
    assert owner.patch(url, json={"cover_asset_id": c, "description": "Verano"}).json()["cover_asset_id"] == c
    outsider = upload(owner, space, make_jpeg(tmp_path / "fuera.jpg", pattern=9))
    assert owner.patch(url, json={"cover_asset_id": outsider}).json()["code"] == "invalid_cover"
    listing = owner.get(f"/api/v1/spaces/{space}/albums").json()
    assert listing[0]["count"] == 3 and listing[0]["description"] == "Verano"

    # Eliminar el álbum no elimina las fotos
    assert owner.delete(url).status_code == 204
    assert owner.get(f"/api/v1/assets/{a}").status_code == 200
    assert owner.get(f"/api/v1/spaces/{space}/albums").json() == []


def test_upload_directly_into_album(owner: Person, tmp_path: Path) -> None:
    space = owner.spaces["Pareja"]
    album = owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Boda"}).json()
    photo = make_jpeg(tmp_path / "boda.jpg")
    meta = ",".join(
        f"{k} {base64.b64encode(v.encode()).decode()}"
        for k, v in {
            "filename": "boda.jpg",
            "sha256": sha256(photo),
            "space_id": space,
            "album_id": album["id"],
        }.items()
    )
    location = owner.post(
        "/api/v1/uploads",
        headers={**TUS, "Upload-Length": str(photo.stat().st_size), "Upload-Metadata": meta},
    ).headers["location"]
    asset = tus_patch(owner, location, photo.read_bytes(), 0).headers["carrete-asset-id"]
    detail = owner.get(f"/api/v1/assets/{asset}").json()
    assert detail["albums"][0]["name"] == "Boda" and detail["review_state"] == "pending"


def members(person: Person, space: str, album: str, **params: str) -> list[str]:
    url = f"/api/v1/spaces/{space}/assets"
    return [x["id"] for x in person.get(url, params={"album_id": album, **params}).json()["items"]]


def test_pinned_album(owner: Person, engine: Engine, new_client) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    album = owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Boda"}).json()
    url = f"/api/v1/spaces/{space}/albums/{album['id']}"
    assert album["pinned"] is False
    assert owner.patch(url, json={"pinned": True}).json()["pinned"] is True
    assert owner.patch(url, json={"name": "La boda"}).json()["pinned"] is True  # no se suelta al editar
    lector = join(new_client(), engine, invite(owner, space, "viewer"), "lector")
    assert lector.get(url).json()["pinned"] is True
    assert lector.patch(url, json={"pinned": False}).status_code == 403
    assert owner.patch(url, json={"pinned": False}).json()["pinned"] is False


def test_album_list_says_what_is_inside(
    owner: Person,
    three: list[str],
    tmp_path: Path,
    engine: Engine,
    new_client,  # type: ignore[no-untyped-def]
) -> None:
    space = owner.spaces["Pareja"]
    a, b, c = three
    other = join(new_client(), engine, invite(owner, space, "collaborator"), "lucia")
    theirs = upload(other, space, make_jpeg(tmp_path / "suya.jpg", pattern=21))
    clip = upload(owner, space, make_video(tmp_path / "clip.mp4"))
    people = owner.post(f"/api/v1/spaces/{space}/tags", json={"name": "Personas", "asset_ids": [a, b]}).json()
    trip = owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Viaje", "asset_ids": [a, b, clip]})
    owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Boda", "asset_ids": [theirs, c]})
    owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Por llenar"})
    listing = {x["name"]: x for x in owner.get(f"/api/v1/spaces/{space}/albums").json()}
    trip, wedding, empty = listing["Viaje"], listing["Boda"], listing["Por llenar"]
    assert (trip["count"], trip["videos"], trip["tag_ids"]) == (3, 1, [people["id"]])
    assert len(trip["uploader_ids"]) == 1 and len(wedding["uploader_ids"]) == 2
    assert (wedding["videos"], wedding["tag_ids"]) == (0, [])
    assert (empty["count"], empty["videos"], empty["uploader_ids"], empty["tag_ids"]) == (0, 0, [], [])
    # Lo que está en la papelera no cuenta
    batch(owner, space, [a, b], "review", state="discarded")
    trip = next(x for x in owner.get(f"/api/v1/spaces/{space}/albums").json() if x["name"] == "Viaje")
    assert (trip["count"], trip["tag_ids"]) == (1, [])


def test_default_cover_is_one_that_can_be_shown(
    owner: Person, three: list[str], sessions: sessionmaker[Session]
) -> None:
    space = owner.spaces["Pareja"]
    newest, older, _ = three
    with sessions() as db:
        db.execute(text("UPDATE assets SET taken_at_local = '2026-05-01' WHERE id = :i"), {"i": newest})
        db.execute(
            text("UPDATE assets SET taken_at_local = '2026-04-01', processing_state = 'ready' WHERE id = :i"),
            {"i": older},
        )
        db.commit()
    url = f"/api/v1/spaces/{space}/albums"
    owner.post(url, json={"name": "Feria", "asset_ids": [newest, older]})
    assert owner.get(url).json()[0]["cover_asset_id"] == older
    with sessions() as db:
        db.execute(text("UPDATE assets SET processing_state = 'ready' WHERE id = :i"), {"i": newest})
        db.commit()
    assert owner.get(url).json()[0]["cover_asset_id"] == newest


def test_merge_albums(owner: Person, three: list[str], engine: Engine, new_client) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    a, b, c = three
    albums = f"/api/v1/spaces/{space}/albums"

    def create(name: str, ids: list[str], **more: object) -> str:
        album = owner.post(albums, json={"name": name, "asset_ids": ids}).json()["id"]
        owner.patch(f"{albums}/{album}", json=more)
        return str(album)

    trip = create("Galicia", [b], description="Verano", notes="Volver en otoño", cover_asset_id=b)
    day = create("Galicia día 2", [a, b], description="Con Marta", notes="Hotel Mar", pinned=True)
    extra = create("Galicia móvil", [c, a])
    link = owner.post(f"{albums}/{day}/shares", json={}).json()

    lector = join(new_client(), engine, invite(owner, space, "viewer"), "lector")
    assert lector.post(f"{albums}/{trip}/merge", json={"album_ids": [day]}).status_code == 403
    assert owner.post(f"{albums}/{trip}/merge", json={"album_ids": [trip]}).json()["code"] == "same_album"
    # Si uno no existe no se une ninguno
    missing = owner.post(f"{albums}/{trip}/merge", json={"album_ids": [day, a]})
    assert missing.status_code == 404 and len(owner.get(albums).json()) == 3

    merged = owner.post(f"{albums}/{trip}/merge", json={"album_ids": [day, extra, day]})
    assert merged.status_code == 200, merged.text
    out = merged.json()
    assert (out["id"], out["name"], out["count"], out["cover_asset_id"]) == (trip, "Galicia", 3, b)
    assert out["pinned"] is True
    # La descripción del otro no acaba en la que enseña el enlace público
    assert out["description"] == "Verano"
    assert out["notes"] == "Volver en otoño\n\nGalicia día 2: Con Marta\nHotel Mar"
    assert [x["id"] for x in owner.get(albums).json()] == [trip]
    assert members(owner, space, trip, order="album") == [b, a, c]
    assert all(owner.get(f"/api/v1/assets/{i}").status_code == 200 for i in three)
    assert new_client().get(f"/api/v1/public/albums/{link['url'].rsplit('/', 1)[-1]}").status_code == 404
    event = owner.get(f"/api/v1/spaces/{space}/activity").json()[0]
    assert event["action"] == "album.merged"
    assert event["detail"] == {"album": "Galicia", "merged": ["Galicia día 2", "Galicia móvil"], "count": 2}


def test_merge_refuses_to_cut_notes(owner: Person) -> None:
    space = owner.spaces["Pareja"]
    albums = f"/api/v1/spaces/{space}/albums"
    ids = [owner.post(albums, json={"name": f"Álbum {i}"}).json()["id"] for i in range(2)]
    for i in ids:
        owner.patch(f"{albums}/{i}", json={"notes": "x" * 3000})
    response = owner.post(f"{albums}/{ids[0]}/merge", json={"album_ids": [ids[1]]})
    assert response.json()["code"] == "notes_too_long"
    assert len(owner.get(albums).json()) == 2


def test_uploads_follow_a_merged_album(owner: Person, three: list[str], tmp_path: Path) -> None:
    """El móvil puede llevar cientos de fotos en cola para un álbum que ya se ha unido a otro."""
    space = owner.spaces["Pareja"]
    albums = f"/api/v1/spaces/{space}/albums"
    first, second, last = (owner.post(albums, json={"name": n}).json()["id"] for n in ("Uno", "Dos", "Tres"))

    def start(photo: Path) -> Any:
        fields = {"filename": photo.name, "sha256": sha256(photo), "space_id": space, "album_id": first}
        meta = ",".join(f"{k} {base64.b64encode(v.encode()).decode()}" for k, v in fields.items())
        size = str(photo.stat().st_size)
        return owner.post("/api/v1/uploads", headers={**TUS, "Upload-Length": size, "Upload-Metadata": meta})

    halfway = make_jpeg(tmp_path / "a-medias.jpg", pattern=11)
    location = start(halfway).headers["location"]
    owner.post(f"{albums}/{second}/merge", json={"album_ids": [first]})
    owner.post(f"{albums}/{last}/merge", json={"album_ids": [second]})  # y ese, a otro más
    one = tus_patch(owner, location, halfway.read_bytes(), 0).headers["carrete-asset-id"]
    queued = make_jpeg(tmp_path / "en-cola.jpg", pattern=12)
    two = tus_patch(owner, start(queued).headers["location"], queued.read_bytes(), 0).headers[
        "carrete-asset-id"
    ]
    assert start(make_jpeg(tmp_path / "ya-estaba.jpg", pattern=0, color=(0, 90, 140))).status_code == 409
    assert set(members(owner, space, last)) == {one, two, three[0]}


def test_albums_are_isolated(owner: Person, three: list[str]) -> None:
    pareja = owner.spaces["Pareja"]
    familia = owner.post("/api/v1/spaces", json={"name": "Familia"}).json()["id"]
    foreign = owner.post(f"/api/v1/spaces/{familia}/albums", json={"name": "Suyo"}).json()["id"]
    assert batch(owner, pareja, three[:1], "add_album", album_id=foreign).status_code == 404
    assert owner.get(f"/api/v1/spaces/{pareja}/albums/{foreign}").status_code == 404
    assert owner.patch(f"/api/v1/spaces/{pareja}/albums/{foreign}", json={"name": "x"}).status_code == 404


def test_dates_manual_and_respected_by_processing(
    owner: Person, three: list[str], worker: Worker, sessions: sessionmaker[Session]
) -> None:
    space = owner.spaces["Pareja"]
    a, b, _ = three
    first = batch(owner, space, [a], "set_date", taken_at="2019-07-20T21:15:00", offset_minutes=120).json()
    detail = owner.get(f"/api/v1/assets/{a}").json()
    assert (detail["taken_at"], detail["taken_at_offset"], detail["taken_at_source"]) == (
        "2019-07-20T21:15:00",
        120,
        "manual",
    )
    drain(worker)  # el procesado no pisa una fecha corregida a mano
    assert owner.get(f"/api/v1/assets/{a}").json()["taken_at"] == "2019-07-20T21:15:00"
    before_b = owner.get(f"/api/v1/assets/{b}").json()["taken_at"]
    shifted = batch(owner, space, [a, b], "shift_date", minutes=-60 * 24).json()
    assert owner.get(f"/api/v1/assets/{a}").json()["taken_at"] == "2019-07-19T21:15:00"
    batch(owner, space, [a, b], **shifted["undo"])
    assert owner.get(f"/api/v1/assets/{b}").json()["taken_at"] == before_b
    batch(owner, space, [a], **first["undo"])
    assert owner.get(f"/api/v1/assets/{a}").json()["taken_at_source"] != "manual"
    assert batch(owner, space, [a], "set_date", taken_at="ayer").status_code == 422
    assert batch(owner, space, [a], "shift_date", minutes=0).status_code == 422


def test_description(owner: Person, three: list[str], engine: Engine, new_client) -> None:  # type: ignore[no-untyped-def]
    a = three[0]
    assert owner.patch(f"/api/v1/assets/{a}", json={"description": "  En la playa  "}).status_code == 204
    assert owner.get(f"/api/v1/assets/{a}").json()["description"] == "En la playa"
    found = owner.get(f"/api/v1/spaces/{owner.spaces['Pareja']}/assets", params={"q": "playa"}).json()[
        "items"
    ]
    assert [x["id"] for x in found] == [a]
    lector = join(new_client(), engine, invite(owner, owner.spaces["Pareja"], "viewer"), "lector")
    assert lector.patch(f"/api/v1/assets/{a}", json={"description": "x"}).status_code == 403


def _dated(path: Path, when: str) -> Path:
    subprocess.run(
        ["exiftool", "-q", "-overwrite_original", f"-DateTimeOriginal={when}", str(path)], check=True
    )
    return path


def _similar_set(tmp_path: Path) -> tuple[Path, Path, Path]:
    import pyvips

    base = _dated(make_scene(tmp_path / "IMG_20230415_183012.jpg", 1), "2023:04:15 18:30:12")
    whatsapp = tmp_path / "IMG-20230415-WA0001.jpg"
    pyvips.Image.thumbnail(str(base), 800).jpegsave(str(whatsapp), Q=40, strip=True)
    other = make_scene(tmp_path / "otra.jpg", 2)
    return base, whatsapp, other


def test_duplicates_detect_resolve_and_undo(owner: Person, worker: Worker, tmp_path: Path) -> None:
    space = owner.spaces["Pareja"]
    base, whatsapp, other = _similar_set(tmp_path)
    best = upload(owner, space, base, chunk=1 << 20)
    worse = upload(owner, space, whatsapp, chunk=1 << 20)
    upload(owner, space, other, chunk=1 << 20)
    album = owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Viaje", "asset_ids": [worse]}).json()[
        "id"
    ]
    batch(owner, space, [worse], "favorite", value=True)
    owner.patch(f"/api/v1/assets/{worse}", json={"description": "Atardecer"})
    drain(worker)

    groups = owner.get(f"/api/v1/spaces/{space}/duplicates").json()
    assert len(groups) == 1
    group = groups[0]
    assert [m["id"] for m in group["members"]] == [best, worse]
    assert group["members"][0]["best"] and group["members"][0]["has_exif_date"]
    assert group["members"][1]["source"] == "whatsapp"
    assert owner.get(f"/api/v1/spaces/{space}/counters").json()["duplicates"] == 1

    resolved = owner.post(
        f"/api/v1/spaces/{space}/duplicates/{group['id']}/resolve", json={"keep": [best]}
    ).json()
    assert resolved == {"trashed": [worse]}
    kept = owner.get(f"/api/v1/assets/{best}").json()
    assert kept["is_favorite"] and kept["description"] == "Atardecer"
    assert kept["albums"] == [{"id": album, "name": "Viaje"}]
    assert owner.get(f"/api/v1/spaces/{space}/duplicates").json() == []

    # Deshacer: recuperar la foto y volver a proponer el grupo
    batch(owner, space, resolved["trashed"], "restore")
    assert owner.post(f"/api/v1/spaces/{space}/duplicates/{group['id']}/reopen").status_code == 204
    assert len(owner.get(f"/api/v1/spaces/{space}/duplicates").json()) == 1
    assert (
        owner.post(
            f"/api/v1/spaces/{space}/duplicates/{group['id']}/resolve",
            json={"keep": ["00000000-0000-7000-8000-000000000000"]},
        ).status_code
        == 422
    )


def test_duplicates_dismiss_is_remembered(
    owner: Person, worker: Worker, tmp_path: Path, sessions: sessionmaker[Session]
) -> None:
    space = owner.spaces["Pareja"]
    base, whatsapp, _ = _similar_set(tmp_path)
    upload(owner, space, base, chunk=1 << 20)
    upload(owner, space, whatsapp, chunk=1 << 20)
    drain(worker)
    group = owner.get(f"/api/v1/spaces/{space}/duplicates").json()[0]
    assert owner.post(f"/api/v1/spaces/{space}/duplicates/{group['id']}/dismiss").status_code == 204
    # Reprocesar no las vuelve a proponer
    with sessions() as s:
        s.execute(
            text(
                "INSERT INTO jobs (id, kind, payload) SELECT gen_random_uuid(), 'process_asset', "
                "jsonb_build_object('asset_id', id::text) FROM assets"
            )
        )
        s.commit()
    drain(worker)
    assert owner.get(f"/api/v1/spaces/{space}/duplicates").json() == []


def _obvious(owner: Person, space: str, **params: str) -> dict[str, Any]:
    url = f"/api/v1/spaces/{space}/duplicates/resolve-obvious"
    result: dict[str, Any] = owner.post(url, params=params).json()
    return result


def test_resolve_obvious(owner: Person, worker: Worker, tmp_path: Path) -> None:
    space = owner.spaces["Pareja"]
    base, whatsapp, _ = _similar_set(tmp_path)
    keep = upload(owner, space, base, chunk=1 << 20)
    lose = upload(owner, space, whatsapp, chunk=1 << 20)
    drain(worker)
    assert _obvious(owner, space) == {"groups": 1, "keep": 1, "trash": 1, "trashed": [], "group_ids": []}
    assert _obvious(owner, space, apply="true")["trashed"] == [lose]
    assert owner.get(f"/api/v1/assets/{keep}").json()["trashed_at"] is None
    assert owner.get(f"/api/v1/spaces/{space}/duplicates").json() == []


def test_resolve_obvious_only_takes_copies_of_the_one_it_keeps(
    owner: Person, worker: Worker, tmp_path: Path
) -> None:
    """En un grupo caben una foto, su copia y otra que solo se le parece: esa se sigue proponiendo."""
    import pyvips

    from app.media.process import compute_dhash, hamming

    space = owner.spaces["Pareja"]
    base, whatsapp, _ = _similar_set(tmp_path)
    alike = make_scene(tmp_path / "parecida.jpg", 1, size=(1200, 900), changed=3)
    a, b = (compute_dhash(pyvips.Image.new_from_file(str(p))) for p in (base, alike))
    assert 2 < hamming(a, b) <= 6

    keep, copy, other = (upload(owner, space, p, chunk=1 << 20) for p in (base, whatsapp, alike))
    batch(owner, space, [copy], "favorite", value=True)
    drain(worker)
    groups = owner.get(f"/api/v1/spaces/{space}/duplicates").json()
    assert [len(g["members"]) for g in groups] == [3]
    applied = _obvious(owner, space, apply="true")
    assert applied["trashed"] == [copy] and applied["trash"] == 1
    left = owner.get(f"/api/v1/spaces/{space}/duplicates").json()
    assert [{m["id"] for m in g["members"]} for g in left] == [{keep, other}]
    assert left[0]["distance"] == hamming(a, b)
    # la favorita pasa a la que se conserva, no a la que solo se parece
    assert owner.get(f"/api/v1/assets/{keep}").json()["is_favorite"]
    assert not owner.get(f"/api/v1/assets/{other}").json()["is_favorite"]
    # y no hay nada más que quitar
    assert _obvious(owner, space)["groups"] == 0


def test_bursts_are_never_obvious(owner: Person, worker: Worker, tmp_path: Path) -> None:
    """Dos fotos seguidas dan la misma huella, pero las dos salieron de la cámara: decide una persona."""
    space = owner.spaces["Pareja"]
    for i, size in enumerate([(1600, 1200), (1200, 900)]):
        photo = _dated(make_scene(tmp_path / f"r{i}.jpg", 3, size=size), f"2023:04:15 18:30:1{i}")
        upload(owner, space, photo, chunk=1 << 20)
    drain(worker)
    assert len(owner.get(f"/api/v1/spaces/{space}/duplicates").json()) == 1
    assert _obvious(owner, space)["groups"] == 0


def test_plain_images_are_not_alike(owner: Person, worker: Worker, tmp_path: Path) -> None:
    """Un fondo liso no tiene huella: una captura en blanco y una foto del cielo no son la misma."""
    space = owner.spaces["Pareja"]
    for i in range(2):
        upload(owner, space, make_jpeg(tmp_path / f"liso{i}.jpg", pattern=0, color=(90 * i, 90, 140)))
    drain(worker)
    assert owner.get(f"/api/v1/spaces/{space}/duplicates").json() == []


def test_cover_in_the_trash_is_not_shown(owner: Person, three: list[str], worker: Worker) -> None:
    space = owner.spaces["Pareja"]
    drain(worker)
    url = f"/api/v1/spaces/{space}/albums"
    album = owner.post(url, json={"name": "Viaje", "asset_ids": three}).json()["id"]
    owner.patch(f"{url}/{album}", json={"cover_asset_id": three[0]})

    def cover() -> str:
        return str(next(a for a in owner.get(url).json() if a["id"] == album)["cover_asset_id"])

    assert cover() == three[0]
    batch(owner, space, [three[0]], "trash")
    assert cover() in three[1:]
    batch(owner, space, [three[0]], "restore")
    assert cover() == three[0]


def test_impossible_dates_do_not_break_the_timeline(owner: Person, three: list[str]) -> None:
    space = owner.spaces["Pareja"]
    for when in ("0001-01-01T00:00:00", "9999-12-31T23:59:59"):
        assert batch(owner, space, three, "set_date", taken_at=when).status_code == 422
    scanned = "1957-06-01T12:00:00"  # una de papel, escaneada
    assert batch(owner, space, three, "set_date", taken_at=scanned).status_code == 200
    century = 100 * 365 * 24 * 60
    assert batch(owner, space, three, "shift_date", minutes=-century).status_code == 200
    assert batch(owner, space, three, "shift_date", minutes=-century).status_code == 422
    assert owner.get(f"/api/v1/spaces/{space}/timeline").status_code == 200


def test_activity(owner: Person, three: list[str], engine: Engine, new_client) -> None:  # type: ignore[no-untyped-def]
    space = owner.spaces["Pareja"]
    owner.post(f"/api/v1/spaces/{space}/uploads/summary", json={"uploaded": 3, "duplicates": 0, "failed": 0})
    owner.post(f"/api/v1/spaces/{space}/albums", json={"name": "Asturias 2025"})
    lucia = join(new_client(), engine, invite(owner, space, "collaborator"), "lucia")
    items = lucia.get(f"/api/v1/spaces/{space}/activity").json()
    actions = [(i["actor"], i["action"]) for i in items]
    assert ("Javier", "album.created") in actions and ("Javier", "asset.uploaded") in actions
    assert ("Lucia", "invitation.accepted") in actions
    album = next(i for i in items if i["action"] == "album.created")
    assert album["detail"] == {"name": "Asturias 2025"}
    assert all("ip" not in i["detail"] for i in items)
    older = lucia.get(f"/api/v1/spaces/{space}/activity", params={"before": items[0]["id"]}).json()
    assert items[0]["id"] not in {i["id"] for i in older}
