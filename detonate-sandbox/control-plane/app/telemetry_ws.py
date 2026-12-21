from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

router = APIRouter()


class TelemetryEvent(BaseModel):
    type: Literal["dns", "http", "quarantine"]
    ts: str
    payload: dict


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def tail_jsonl(path: Path, websocket: WebSocket) -> None:
    """Streams new JSONL quarantine/telemetry lines written by the sandbox watcher."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.touch(exist_ok=True)

    with path.open("r", encoding="utf-8") as handle:
        handle.seek(0, 2)  # start at EOF for live events
        while True:
            line = handle.readline()
            if not line:
                await asyncio.sleep(0.4)
                continue
            line = line.strip()
            if not line:
                continue
            try:
                parsed = json.loads(line)
                event = TelemetryEvent(
                    type=parsed.get("type", "quarantine"),
                    ts=parsed.get("ts", _utc_now()),
                    payload=parsed.get("payload", parsed),
                )
                await websocket.send_text(event.model_dump_json())
            except Exception:
                continue


@router.websocket("/ws/sessions/{session_id}/telemetry")
async def session_telemetry_ws(websocket: WebSocket, session_id: str) -> None:
    await websocket.accept()
    # In Partner A + B integration, map session_id -> mounted quarantine dir
    events_path = Path(f"/tmp/sandbox-quarantine/{session_id}/events.jsonl")

    try:
        await websocket.send_text(
            TelemetryEvent(
                type="http",
                ts=_utc_now(),
                payload={"session_id": session_id, "status": "telemetry_connected"},
            ).model_dump_json()
        )
        await tail_jsonl(events_path, websocket)
    except WebSocketDisconnect:
        return