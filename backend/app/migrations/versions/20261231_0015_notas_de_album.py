"""notas de los álbumes

Revisión: 0015
Anterior: 0014
Fecha: 2026-12-31

``albums.notes``: solo para los miembros del espacio (la descripción sí se ve con el enlace público). Solo
añade una columna: la versión anterior sigue funcionando sobre este esquema.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("albums", sa.Column("notes", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("albums", "notes")
