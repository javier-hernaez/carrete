"""la sesión web de la app, unida a la del móvil

Revisión: 0012
Anterior: 0011
Fecha: 2026-12-24

``sessions.device_id``: de qué móvil es la sesión web que abre la app, para cerrarlas juntas. Solo añade una
columna que puede ir vacía (expandir): la versión anterior sigue funcionando sobre este esquema.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("sessions", sa.Column("device_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        op.f("fk_sessions_device_id_sessions"),
        "sessions",
        "sessions",
        ["device_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_index(op.f("ix_sessions_device_id"), "sessions", ["device_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_sessions_device_id"), table_name="sessions")
    op.drop_constraint(op.f("fk_sessions_device_id_sessions"), "sessions", type_="foreignkey")
    op.drop_column("sessions", "device_id")
