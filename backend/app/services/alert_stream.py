from __future__ import annotations

import asyncio
from typing import Any, Protocol

class AlertWebSocket(Protocol):
    async def accept(self) -> None: ...

    async def send_json(self, data: Any) -> None: ...


class AlertConnectionManager:
    def __init__(self) -> None:
        self._connections: list[AlertWebSocket] = []

    async def connect(self, websocket: AlertWebSocket) -> None:
        await websocket.accept()
        self._connections.append(websocket)

    def disconnect(self, websocket: AlertWebSocket) -> None:
        if websocket in self._connections:
            self._connections.remove(websocket)

    async def publish_created(
        self,
        alert: dict[str, Any],
    ) -> None:
        await self.publish_changed(occurred_at=alert.get("created_at"))

    async def publish_changed(self, *, occurred_at: str | None = None) -> None:
        # The stream is an invalidation signal. Alert rows are always loaded
        # through the actor-scoped REST endpoint so a socket cannot bypass
        # team and assignment visibility rules.
        await self._broadcast({"type": "alerts.changed", "occurred_at": occurred_at})

    async def publish_transactions_changed(self) -> None:
        # Payload-free invalidation: clients reload through authorized REST.
        await self._broadcast({"type": "transactions.changed"})

    async def publish_cases_changed(self) -> None:
        # Payload-free: no case id, author or text. An open case page reloads
        # its own bundle through the authorized REST endpoint.
        await self._broadcast({"type": "cases.changed"})

    async def _broadcast(self, event: dict[str, Any]) -> None:

        connections = list(self._connections)

        if not connections:
            return

        results = await asyncio.gather(
            *(
                websocket.send_json(event)
                for websocket in connections
            ),
            return_exceptions=True,
        )

        for websocket, result in zip(
            connections,
            results,
            strict=True,
        ):
            if isinstance(result, BaseException):
                self.disconnect(websocket)


alert_manager = AlertConnectionManager()
