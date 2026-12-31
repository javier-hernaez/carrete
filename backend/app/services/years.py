"""Resumen de un año: cuánto se fotografió, cuándo, y un vídeo corto que lo cuenta con lo mejor.

«Lo mejor» se decide con lo que la gente ya ha dicho (favoritas, comentarios, álbumes, revisión) y, a
igualdad, con la nitidez y la luz de la foto. Se reparte por meses, días y horas para que un viaje con
quinientas fotos no se quede con todo el vídeo, y dos fotos casi iguales no salen juntas. Todo se calcula en
el propio equipo.
"""

from __future__ import annotations

import logging
import math
import uuid
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db.models import Album, AlbumAsset, Asset, AssetComment, Blob, Space, User, YearReview
from app.ids import uuid7
from app.jobs import queue
from app.media import reel
from app.media.motion import FPS, number
from app.media.process import _vips, hamming
from app.media.rotate import rotated
from app.services.assets import DOUBTFUL_SOURCES
from app.services.errors import Invalid
from app.storage.files import Storage

log = logging.getLogger(__name__)

PHOTOS = 20
PHOTOS_MAX = 28
CLIPS = 4
WALL = 144  # miniaturas del muro
SHEET = 28  # y de la hoja de contactos
CLIP_MIN_MS = 2000
CLIP_BEATS = 5
SAME_SCENE = 12  # distancia entre huellas: por debajo son casi la misma foto
OFFER_FROM = 30  # con menos fotos en el año no se prepara solo
# Con menos, la cifra no dice nada y se salta.
MONTHS_FROM = 3
HOURS_FROM = 30
BUSIEST_FROM = 8
ALBUMS_FROM = 2

MONTHS = (
    "Enero",
    "Febrero",
    "Marzo",
    "Abril",
    "Mayo",
    "Junio",
    "Julio",
    "Agosto",
    "Septiembre",
    "Octubre",
    "Noviembre",
    "Diciembre",
)


def _of_year(space_id: uuid.UUID, year: int) -> ColumnElement[bool]:
    return (
        (Asset.space_id == space_id)
        & Asset.trashed_at.is_(None)
        & (Asset.review_state != "discarded")
        & (Asset.taken_at_local >= datetime(year, 1, 1))  # noqa: DTZ001  # hora de pared, como la columna
        & (Asset.taken_at_local < datetime(year + 1, 1, 1))  # noqa: DTZ001
    )


# --- Cifras ----------------------------------------------------------------------------------------------


def figures(db: Session, space_id: uuid.UUID, year: int) -> dict[str, Any]:
    mine = _of_year(space_id, year)
    photos = func.count().filter(Asset.kind == "photo")
    videos = func.count().filter(Asset.kind == "video")
    day = func.date(Asset.taken_at_local)
    days = db.execute(select(day, photos, videos).where(mine).group_by(day).order_by(day)).all()
    months: Counter[int] = Counter()
    for when, p, v in days:
        months[when.month] += p + v
    busiest = max(days, key=lambda r: r[1] + r[2], default=None)
    albums = db.execute(
        select(Album.id, Album.name, func.count(), videos, func.min(Asset.taken_at_local))
        .join(AlbumAsset, AlbumAsset.album_id == Album.id)
        .join(Asset, Asset.id == AlbumAsset.asset_id)
        .where(mine, Album.space_id == space_id)
        .group_by(Album.id, Album.name)
        .order_by(func.min(Asset.taken_at_local))
    ).all()
    people = db.execute(
        select(User.display_name, func.count())
        .select_from(Asset)
        .outerjoin(User, User.id == Asset.uploaded_by)
        .where(mine)
        .group_by(User.id, User.display_name)
        .order_by(func.count().desc())
    ).all()
    return {
        "photos": sum(p for _, p, _ in days),
        "videos": sum(v for _, _, v in days),
        "days": len(days),
        "months": [{"month": m, "count": months[m]} for m in range(1, 13)],
        "busiest": {
            "day": busiest[0],
            "count": busiest[1] + busiest[2],
            "photos": busiest[1],
            "videos": busiest[2],
        }
        if busiest
        else None,
        "albums": [{"id": i, "name": n, "count": int(c), "videos": int(v)} for i, n, c, v, _ in albums],
        "people": [{"name": n, "count": int(c)} for n, c in people],
    }


def total_items(db: Session, space_id: uuid.UUID, year: int) -> int:
    return db.scalar(select(func.count()).select_from(Asset).where(_of_year(space_id, year))) or 0


# --- Encargar y consultar --------------------------------------------------------------------------------


def find(db: Session, space_id: uuid.UUID, year: int) -> YearReview | None:
    return db.scalar(select(YearReview).where(YearReview.space_id == space_id, YearReview.year == year))


def picked(db: Session, review: YearReview) -> list[Asset]:
    """Los elementos del vídeo, en su orden. Falta el que se haya borrado o descartado después."""
    ids = [uuid.UUID(i) for i in review.picks]
    found = {
        a.id: a
        for a in db.scalars(select(Asset).where(_of_year(review.space_id, review.year), Asset.id.in_(ids)))
    }
    return [found[i] for i in ids if i in found]


def video_path(storage: Storage, review: YearReview) -> Path:
    return storage.years / f"{review.id}.mp4"


def request(
    db: Session, space_id: uuid.UUID, year: int, *, exclude: Iterable[uuid.UUID] = (), reset: bool = False
) -> YearReview:
    """Encarga el vídeo, o que se rehaga. Si ya está en marcha, no se encarga otra vez."""
    if total_items(db, space_id, year) == 0:
        raise Invalid(f"No hay fotos de {year}", code="empty_year")
    db.execute(
        insert(YearReview)
        .values(id=uuid7(), space_id=space_id, year=year, state="failed")
        .on_conflict_do_nothing(index_elements=["space_id", "year"])
    )
    review = db.scalars(
        select(YearReview).where(YearReview.space_id == space_id, YearReview.year == year).with_for_update()
    ).one()
    before = [] if reset else review.excluded
    review.excluded = [*before, *(str(i) for i in exclude if str(i) not in before)]
    if review.state not in ("queued", "running"):
        review.state = "queued"
        review.error = None
        queue.enqueue(db, "build_year", {"review_id": str(review.id)}, priority=110, max_attempts=2)
    return review


def season(today: date) -> int | None:
    """El año del que toca hacer resumen: del 15 de diciembre al 31 de enero."""
    if today.month == 12 and today.day >= 15:
        return today.year
    return today.year - 1 if today.month == 1 else None


def offer(db: Session, today: date | None = None) -> int:
    """Prepara el del año que acaba en los espacios que aún no lo tienen, o donde ayer falló."""
    year = season(today or datetime.now().date())  # noqa: DTZ005  # el día de aquí
    if year is None:
        return 0
    started = 0
    for space_id in db.scalars(select(Space.id).where(Space.archived_at.is_(None))):
        review = find(db, space_id, year)
        if (review is None or review.state == "failed") and total_items(db, space_id, year) >= OFFER_FROM:
            request(db, space_id, year)
            started += 1
    return started


def drop_outdated(db: Session, storage: Storage) -> int:
    """Lo que se borra o se descarta tampoco se queda dentro de un vídeo."""
    dropped = 0
    for review in db.scalars(select(YearReview).where(YearReview.state == "ready")):
        path = video_path(storage, review)
        if path.is_file() and len(picked(db, review)) < len(review.picks):
            path.unlink(missing_ok=True)
            dropped += 1
    return dropped


# --- Elegir ----------------------------------------------------------------------------------------------


def shares(counts: Sequence[int], total: int) -> list[int]:
    """Reparte ``total`` según la raíz de cada cantidad: el que tiene más lleva más, pero no arrasa. Si hay
    para todos, a todos les toca al menos uno."""
    result = [0] * len(counts)
    everyone = total >= len(counts)
    for _ in range(min(total, sum(counts))):
        room = [i for i, n in enumerate(counts) if result[i] < n]
        # El siguiente es para el que peor servido está con lo que ya lleva.
        best = max(
            room, key=lambda i: (everyone and result[i] == 0, math.sqrt(counts[i]) / (result[i] + 0.5), -i)
        )
        result[best] += 1
    return result


def spread(items: Sequence[Asset], wanted: int, score: Callable[[Asset], float]) -> list[Asset]:
    """``wanted`` fotos repartidas por el rato que cubren: la mejor de cada tramo, sin repetir escena."""
    chosen: list[Asset] = []

    def is_new(asset: Asset) -> bool:
        return all(
            asset.phash is None or c.phash is None or hamming(asset.phash, c.phash) > SAME_SCENE
            for c in chosen
        )

    # Una favorita la ha elegido alguien: va antes que cualquier reparto.
    for asset in sorted((a for a in items if a.is_favorite), key=score, reverse=True):
        if len(chosen) < wanted and is_new(asset):
            chosen.append(asset)
    slots = wanted - len(chosen)
    for n in range(slots):
        part = items[n * len(items) // slots : (n + 1) * len(items) // slots]
        for asset in sorted(part, key=score, reverse=True):
            if asset not in chosen and is_new(asset):
                chosen.append(asset)
                break
    return sorted(chosen, key=lambda a: (a.taken_at_local, a.id))


def choose(assets: Sequence[Asset], wanted: int, score: Callable[[Asset], float]) -> list[Asset]:
    """Reparte primero por meses y luego por días."""
    months: dict[int, dict[date, list[Asset]]] = defaultdict(lambda: defaultdict(list))
    for asset in assets:
        months[asset.taken_at_local.month][asset.taken_at_local.date()].append(asset)
    result: list[Asset] = []
    order = sorted(months)
    per_month = shares([sum(map(len, months[m].values())) for m in order], wanted)
    for month, quota in zip(order, per_month, strict=True):
        days = sorted(months[month])
        for day, some in zip(days, shares([len(months[month][d]) for d in days], quota), strict=True):
            if some:
                result += spread(months[month][day], some, score)
    return result


def quality(path: Path) -> float:
    """De 0 a 1: nitidez y luz de la vista previa."""
    image = _vips().Image.thumbnail(str(path), 1024, height=1024, size="down")
    if image.bands in (2, 4):
        image = image.flatten()
    gray = image.colourspace("b-w").extract_band(0).copy_memory()
    edges = gray.cast("float").conv(_vips().Image.new_from_array([[0, 1, 0], [1, -4, 1], [0, 1, 0]]))
    sharp = min(1.0, math.log1p(edges.deviate()) / math.log1p(40))
    light = gray.avg() / 255
    fair = 1.0 if 0.2 <= light <= 0.8 else max(0.0, 1 - abs(light - 0.5) * 2) / 0.4
    return float(0.75 * sharp + 0.25 * min(1.0, fair))


# --- Montar ----------------------------------------------------------------------------------------------


def build(db: Session, storage: Storage, review_id: uuid.UUID) -> None:
    review = db.get(YearReview, review_id)
    if review is None:
        return  # se borró el espacio mientras esperaba
    review.state = "running"
    db.commit()

    rows = db.execute(
        select(Asset, Blob)
        .join(Blob, Blob.id == Asset.blob_id)
        .where(
            _of_year(review.space_id, review.year),
            Asset.processing_state == "ready",
            Asset.source != "screenshot",
        )
        .order_by(Asset.taken_at_local, Asset.id)
    ).tuples()
    excluded = set(review.excluded)
    usable = [(a, b) for a, b in rows if str(a.id) not in excluded]
    # Las de fecha dudosa pueden ser de otro año: solo si no hay ninguna segura.
    usable = [(a, b) for a, b in usable if a.taken_at_source not in DOUBTFUL_SOURCES] or usable
    ids = [a.id for a, _ in usable]
    in_album = set(db.scalars(select(AlbumAsset.asset_id).where(AlbumAsset.asset_id.in_(ids))))
    commented = set(db.scalars(select(AssetComment.asset_id).where(AssetComment.asset_id.in_(ids))))

    previews: dict[uuid.UUID, Path] = {}
    clips: dict[uuid.UUID, Path] = {}
    scores: dict[uuid.UUID, float] = {}
    for asset, blob in usable:
        folder = storage.derivative_dir(blob.sha256)
        said = 3.0 * asset.is_favorite + 1.5 * (asset.id in commented)
        said += 1.0 * (asset.id in in_album) + 0.5 * (asset.review_state == "kept")
        if asset.kind == "video":
            path = (
                folder / "video.mp4"
                if asset.has_preview_video
                else storage.original_path(blob.sha256, blob.ext)
            )
            if path.is_file() and (asset.duration_ms or 0) >= CLIP_MIN_MS:
                clips[asset.id], scores[asset.id] = path, said
            continue
        try:
            path = rotated(folder / "preview.webp", asset.rotation)
            scores[asset.id] = said + quality(path)
        except _vips().Error:  # falta o está a medias: el vídeo sale sin ella
            log.warning("Vista previa ilegible", extra={"asset_id": str(asset.id)})
            continue
        previews[asset.id] = path

    photos = [a for a, _ in usable if a.id in previews]
    videos = [a for a, _ in usable if a.id in clips]
    if not photos and not videos:
        raise Invalid("Ninguna foto de ese año sirve para el vídeo", code="empty_year")
    active = len({a.taken_at_local.month for a in photos})
    wanted = min(PHOTOS_MAX, max(PHOTOS, 3 * active))
    chosen = choose(photos, wanted, lambda a: scores[a.id]) + choose(videos, CLIPS, lambda a: scores[a.id])
    chosen.sort(key=lambda a: (a.taken_at_local, a.id))

    space = db.get(Space, review.space_id)
    assert space is not None
    figs = figures(db, review.space_id, review.year)
    thumbs = {a.id: rotated(storage.derivative_dir(b.sha256) / "thumb.webp", a.rotation) for a, b in usable}
    names, covers = _album_names(db, review, chosen)
    look = Look(
        thumbs={i: p for i, p in thumbs.items() if p.is_file()}, previews=previews, clips=clips, covers=covers
    )
    scenes = storyboard(review.year, space.name, figs, [a for a, _ in usable], chosen, look, names)
    picks, total = [str(a.id) for a in chosen], figs["photos"] + figs["videos"]
    db.commit()  # montar tarda: sin transacción abierta mientras tanto
    duration = reel.render(scenes, video_path(storage, review))

    review = db.get(YearReview, review_id)
    if review is None:
        return
    review.picks, review.total_items, review.duration_ms = picks, total, duration
    review.state, review.error, review.built_at = "ready", None, datetime.now(UTC)
    log.info("Resumen del año", extra={"year": review.year, "items": len(picks), "duration_ms": duration})


def _album_names(
    db: Session, review: YearReview, chosen: Sequence[Asset]
) -> tuple[dict[int, list[str]], dict[uuid.UUID, uuid.UUID]]:
    """Los álbumes de los que sale lo elegido de cada mes, y una foto elegida de cada álbum."""
    months = {a.id: a.taken_at_local.month for a in chosen}
    names: dict[int, list[str]] = defaultdict(list)
    covers: dict[uuid.UUID, uuid.UUID] = {}
    for asset_id, album_id, name in db.execute(
        select(AlbumAsset.asset_id, Album.id, Album.name)
        .join(Album, Album.id == AlbumAsset.album_id)
        .where(Album.space_id == review.space_id, AlbumAsset.asset_id.in_(list(months)))
        .order_by(Album.created_at, AlbumAsset.asset_id)
    ):
        covers.setdefault(album_id, asset_id)
        if name not in names[months[asset_id]]:
            names[months[asset_id]].append(name)
    return names, covers


# --- Guion -----------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Look:
    """Dónde está en el disco lo que se enseña."""

    thumbs: dict[uuid.UUID, Path]
    previews: dict[uuid.UUID, Path]
    clips: dict[uuid.UUID, Path]
    covers: dict[uuid.UUID, uuid.UUID]


def plural(n: int, one: str, many: str) -> str:
    return f"{number(n)} {one if n == 1 else many}"


def count_text(photos: int, videos: int) -> str:
    parts = [(photos, "foto", "fotos"), (videos, "vídeo", "vídeos")]
    return " y ".join(plural(*part) for part in parts if part[0])


def day_text(day: date) -> str:
    return f"{day.day} de {MONTHS[day.month - 1].lower()}"


def hour_text(hour: int) -> tuple[str, str]:
    """(«7», «de la tarde»)."""
    if hour < 6:
        part = "de la madrugada"
    elif hour < 12:
        part = "de la mañana"
    elif hour == 12:
        part = "del mediodía"
    else:
        part = "de la tarde" if hour < 21 else "de la noche"
    return str(hour % 12 or 12), part


def sample(items: Sequence[Any], wanted: int) -> list[Any]:
    """``wanted`` elementos repartidos por toda la lista, en su orden."""
    if len(items) <= wanted:
        return list(items)
    return [items[i * len(items) // wanted] for i in range(wanted)]


def storyboard(
    year: int,
    space: str,
    figs: dict[str, Any],
    everything: Sequence[Asset],
    chosen: Sequence[Asset],
    look: Look,
    albums: dict[int, list[str]],
) -> list[reel.Scene]:
    """Portada, cuántas, los meses con sus fotos y, entre medias, lo que dicen las cifras."""
    small = [look.thumbs[a.id] for a in everything if a.id in look.thumbs]
    big = [look.previews[a.id] for a in chosen if a.id in look.previews]
    inside = tuple(sample(big or small, 9))
    photos, videos, days = figs["photos"], figs["videos"], figs["days"]
    in_days = f"en {number(days)} días distintos" if days > 1 else "en un solo día"
    lines = (f"y {plural(videos, 'vídeo', 'vídeos')}", in_days) if photos and videos else (in_days,)
    noun = plural(photos or videos, *(("foto", "fotos") if photos else ("vídeo", "vídeos"))).split(" ", 1)[1]
    scenes: list[reel.Scene] = [
        reel.Opening(year, space, inside),
        reel.Count(photos or videos, noun, lines, tuple(sample(small, WALL))),
    ]
    counts = tuple(m["count"] for m in figs["months"])
    facts: list[tuple[str, str]] = []
    if sum(c > 0 for c in counts) >= MONTHS_FROM:
        scenes.append(reel.Months(counts, MONTHS))
        facts.append((MONTHS[counts.index(max(counts))], "el mes con más fotos"))

    busiest = figs["busiest"]
    if busiest and (busiest["count"] < BUSIEST_FROM or days < 2):
        busiest = None
    if busiest:
        facts.append((day_text(busiest["day"]), "el día con más fotos"))
    hours = _hours(everything)
    if hours:
        hour, part = hour_text(hours.index(max(hours)))
        facts.append((f"{'La' if hour == '1' else 'Las'} {hour} {part}", "la hora con más fotos"))

    months = sorted({a.taken_at_local.month for a in chosen})
    for n, month in enumerate(months):
        if hours and n == len(months) // 2:
            scenes.append(reel.Hours(tuple(hours), hour, part))
        scenes += _month(month, [a for a in chosen if a.taken_at_local.month == month], look, albums)
        if busiest and busiest["day"].month == month:
            scenes += _busiest(busiest, everything, chosen, look)

    top = sorted(figs["albums"], key=lambda a: a["count"], reverse=True)[:5]
    if len(top) >= ALBUMS_FROM:
        rows = [
            reel.Album(
                a["name"],
                count_text(a["count"] - a["videos"], a["videos"]),
                look.thumbs.get(look.covers.get(a["id"], a["id"])),
            )
            for a in top
        ]
        scenes.append(reel.Albums(tuple(rows)))
        facts.append((top[0]["name"], "el álbum más grande"))
    totals = [(photos, "foto", "fotos"), (videos, "vídeo", "vídeos"), (days, "día", "días")]
    shown = tuple((number(n), one if n == 1 else many) for n, one, many in totals if n)
    scenes.append(reel.Closing(year, space, shown, tuple(facts), inside))
    return scenes


def _hours(everything: Sequence[Asset]) -> list[int]:
    """Cuántas a cada hora, si hay bastantes con la hora segura."""
    sure = [a.taken_at_local.hour for a in everything if a.taken_at_source not in DOUBTFUL_SOURCES]
    counts = Counter(sure)
    return [counts[h] for h in range(24)] if len(sure) >= HOURS_FROM else []


def _month(month: int, chosen: Sequence[Asset], look: Look, albums: dict[int, list[str]]) -> list[reel.Scene]:
    """Las del mes, en orden: las verticales de una en una y las apaisadas de dos en dos."""
    shots: list[tuple[tuple[Path, ...] | reel.Clip, int, date, date]] = []
    waiting: Asset | None = None  # una apaisada que espera pareja
    for asset in chosen:
        day = asset.taken_at_local.date()
        if asset.id in look.clips:
            long = (asset.duration_ms or 0) / 1000
            beats = min(CLIP_BEATS, int(long * FPS / reel.BEAT))
            start = max(0.0, (long - beats * reel.BEAT / FPS) / 3)
            shots.append((reel.Clip(look.clips[asset.id], start), beats, day, day))
        elif (asset.width or 1) <= (asset.height or 1):
            shots.append(((look.previews[asset.id],), 2, day, day))
        elif waiting is None:
            waiting = asset
        else:
            pair = (look.previews[waiting.id], look.previews[asset.id])
            shots.append((pair, 3, waiting.taken_at_local.date(), day))
            waiting = None
    if waiting is not None:
        day = waiting.taken_at_local.date()
        shots.append(((look.previews[waiting.id],), 2, day, day))
    # Una apaisada que esperó no puede salir detrás de lo que vino después: se ven las fechas.
    shots.sort(key=lambda shot: shot[2])
    chapter = reel.Chapter(MONTHS[month - 1], tuple(albums.get(month, [])[:2]))
    return [
        reel.Shot(
            media,
            beats,
            day_text(first) if first == last else f"{first.day} y {day_text(last)}",
            chapter if n == 0 else None,
        )
        for n, (media, beats, first, last) in enumerate(shots)
    ]


def _busiest(
    busiest: dict[str, Any], everything: Sequence[Asset], chosen: Sequence[Asset], look: Look
) -> list[reel.Scene]:
    """La hoja de contactos de ese día, con la mejor rodeada (tiene que caber en la muestra)."""
    picked = {a.id for a in chosen}
    of_day = [a for a in everything if a.taken_at_local.date() == busiest["day"] and a.id in look.thumbs]
    shown = sample(of_day, SHEET)
    best = next((a for a in of_day if a.id in picked and a.kind == "photo"), None)
    if best is not None and best not in shown:
        near = min(range(len(shown)), key=lambda i: abs(shown[i].taken_at_local - best.taken_at_local))
        shown[near] = best
    if len(shown) < 4:  # el resto no se puede enseñar: capturas, o sin miniatura todavía
        return []
    count = count_text(busiest["photos"], busiest["videos"])
    marked = shown.index(best) if best is not None else len(shown) // 2
    paths = tuple(look.thumbs[a.id] for a in shown)
    return [reel.Busiest(day_text(busiest["day"]), count, paths, marked)]
