"""fijar y unir álbumes

Revisión: 0016
Anterior: 0015
Fecha: 2027-01-01

``albums.pinned``: los fijados salen arriba en la lista. ``albums.absorbed``: los álbumes que se unieron a
este, para que lo que aún se estaba subiendo a ellos no se quede sin álbum. Solo añade columnas con valor
por defecto: la versión anterior sigue funcionando sobre este esquema.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "albums", sa.Column("pinned", sa.Boolean(), server_default=sa.text("false"), nullable=False)
    )
    op.add_column(
        "albums",
        sa.Column(
            "absorbed",
            postgresql.ARRAY(postgresql.UUID(as_uuid=True)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("albums", "absorbed")
    op.drop_column("albums", "pinned")
