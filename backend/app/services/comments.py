"""Comentarios en las fotos. Los escribe cualquier miembro del espacio, también quien solo puede ver:
comentar no cambia la foto. Los borra quien los escribió o el propietario del espacio."""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import AssetComment, User
from app.services import assets, audit
from app.services.audit import RequestInfo
from app.services.errors import Conflict, Forbidden, Invalid, NotFound

MAX_LENGTH = 1000


def of_asset(db: Session, asset_id: uuid.UUID) -> list[tuple[AssetComment, str | None]]:
    rows = db.execute(
        select(AssetComment, User.display_name)
        .outerjoin(User, User.id == AssetComment.user_id)
        .where(AssetComment.asset_id == asset_id)
        .order_by(AssetComment.id)
    )
    return [r.tuple() for r in rows]


def counts(db: Session, asset_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, int]:
    rows = db.execute(
        select(AssetComment.asset_id, func.count())
        .where(AssetComment.asset_id.in_(list(asset_ids)))
        .group_by(AssetComment.asset_id)
    )
    return {asset_id: int(count) for asset_id, count in rows}


def add(db: Session, user: User, asset_id: uuid.UUID, body: str, request: RequestInfo) -> AssetComment:
    asset, _, _ = assets.access_asset(db, user, asset_id)
    if asset.trashed_at is not None:
        raise Conflict("Está en la papelera: recupérala antes de comentar", code="trashed")
    body = body.strip()
    if not body or len(body) > MAX_LENGTH:
        raise Invalid(f"El comentario debe tener entre 1 y {MAX_LENGTH} caracteres", code="invalid_comment")
    comment = AssetComment(asset_id=asset.id, user_id=user.id, body=body)
    db.add(comment)
    db.flush()
    audit.record(
        db,
        "asset.commented",
        actor_id=user.id,
        space_id=asset.space_id,
        target_type="asset",
        target_id=asset.id,
        request=request,
    )
    return comment


def remove(db: Session, user: User, asset_id: uuid.UUID, comment_id: uuid.UUID, request: RequestInfo) -> None:
    asset, _, role = assets.access_asset(db, user, asset_id)
    comment = db.get(AssetComment, comment_id)
    if comment is None or comment.asset_id != asset.id:
        raise NotFound("Ese comentario no existe")
    if comment.user_id != user.id:
        if role != "owner":
            raise Forbidden("Solo puedes borrar tus comentarios")
        audit.record(
            db,
            "asset.comment_removed",
            actor_id=user.id,
            space_id=asset.space_id,
            target_type="asset",
            target_id=asset.id,
            request=request,
        )
    db.delete(comment)
