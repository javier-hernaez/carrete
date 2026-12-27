"""Turnos para usar la base de datos.

Las rutas corren en un grupo de 40 hilos y hay 10 conexiones. Una petición coge la suya al comprobar la
sesión y la conserva hasta acabar, pero entre un paso y el siguiente deja libre el hilo. Con muchas a la vez,
las que esperan conexión ocupaban todos los hilos y las que ya la tenían no encontraban uno para terminar: la
web entera se paraba hasta que vencía el plazo. Por eso se espera aquí, sin gastar un hilo, y solo pasan a la
vez las que tienen conexión segura (``app.db.MAX_REQUESTS``).
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

from fastapi import Request

from app.services.errors import Busy

WAIT = 20.0  # segundos


class Turn:
    """El turno de una petición. Quien vaya a esperar a la red puede cederlo y volver a pedirlo."""

    def __init__(self, turns: asyncio.Semaphore) -> None:
        self._turns = turns
        self._mine = False

    async def take(self) -> None:
        try:
            async with asyncio.timeout(WAIT):
                await self._turns.acquire()
        except TimeoutError:
            raise Busy(
                "Hay demasiadas peticiones a la vez. Prueba en unos segundos.", retry_after=5
            ) from None
        self._mine = True

    def leave(self) -> None:
        if self._mine:
            self._mine = False
            self._turns.release()


async def take_turn(request: Request) -> AsyncIterator[Turn]:
    turn = Turn(request.app.state.turns)
    await turn.take()
    try:
        yield turn
    finally:
        turn.leave()
