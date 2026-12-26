"""girar una foto sin tocar el original

Revisión: 0013
Anterior: 0012
Fecha: 2026-12-25

``assets.rotation``: grados que se gira al enseñarla, en el sentido del reloj. Solo añade una columna con
valor por defecto (expandir): la versión anterior sigue funcionando sobre este esquema.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("assets", sa.Column("rotation", sa.SmallInteger(), server_default="0", nullable=False))
    op.create_check_constraint(op.f("ck_assets_rotation_valid"), "assets", "rotation IN (0, 90, 180, 270)")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_assets_rotation_valid"), "assets", type_="check")
    op.drop_column("assets", "rotation")
