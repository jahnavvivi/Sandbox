import asyncio
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from schemas import (
    CloseSessionResponse,
    CreateSessionRequest,
    SessionResponse,
    TelemetryEvent,
)

from app.telemetry_ws import router as telemetry_router

app = FastAPI(title="Detonate Sandbox Control Plane (Mock)")
app.include_router(telemetry_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # tighten in prod
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class HeartbeatResponse(BaseModel):
    session_id: str
    expires_at: datetime
    alive: bool = True


# In-memory mock store (swap for Docker/ECS SessionManager later)
SESSIONS: dict[str, dict] = {}
TTL_SECONDS = 600


def _now() -> datetime:
    return datetime.now(timezone.utc)

@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}

@app.post("/sessions", response_model=SessionResponse)
def create_session(req: CreateSessionRequest) -> SessionResponse:
    session_id = str(uuid4())
    expires_at = _now() + timedelta(seconds=TTL_SECONDS)

    SESSIONS[session_id] = {
        "target_url": req.target_url,
        "expires_at": expires_at,
        "status": "RUNNING",
        "artifacts": [
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        ],
    }

    return SessionResponse(
        session_id=session_id,
        stream_url=f"http://localhost:6080/vnc.html?session={session_id}",
        expires_at=expires_at,
    )


@app.post("/sessions/{session_id}/heartbeat", response_model=HeartbeatResponse)
def heartbeat(session_id: str) -> HeartbeatResponse:
    session = SESSIONS.get(session_id)
    if not session or session["status"] != "RUNNING":
        raise HTTPException(status_code=404, detail="Session not active")

    session["expires_at"] = _now() + timedelta(seconds=TTL_SECONDS)
    return HeartbeatResponse(session_id=session_id, expires_at=session["expires_at"])


def _teardown_session(session_id: str) -> CloseSessionResponse:
    session = SESSIONS.get(session_id)
    artifacts = session["artifacts"] if session else []
    if session:
        session["status"] = "DESTROYED"
    return CloseSessionResponse(
        session_id=session_id,
        sha256_artifacts=artifacts,
        status="DESTROYED",
    )


@app.delete("/sessions/{session_id}", response_model=CloseSessionResponse)
def delete_session(session_id: str) -> CloseSessionResponse:
    return _teardown_session(session_id)


@app.post("/sessions/{session_id}/close", response_model=CloseSessionResponse)
def close_session_beacon(session_id: str) -> CloseSessionResponse:
    # navigator.sendBeacon sends POST, so mirror DELETE here
    return _teardown_session(session_id)


@app.websocket("/ws/sessions/{session_id}")
async def telemetry_ws(websocket: WebSocket, session_id: str) -> None:
    await websocket.accept()
    target = SESSIONS.get(session_id, {}).get("target_url", "https://example.com")

    mock_events: list[TelemetryEvent] = [
        TelemetryEvent(
            type="dns",
            ts=_now(),
            payload={"query": "cdn-suspicious.example", "record": "A", "ip": "93.184.216.34"},
        ),
        TelemetryEvent(
            type="http",
            ts=_now(),
            payload={"method": "GET", "url": target, "status": 200},
        ),
        TelemetryEvent(
            type="quarantine",
            ts=_now(),
            payload={
                "filename": "invoice_preview.pdf",
                "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
                "mime": "application/pdf",
                "verdict": "QUARANTINED",
                "blocked_local_download": True,
            },
        ),
    ]

    try:
        for ev in mock_events:
            await asyncio.sleep(1.2)
            await websocket.send_text(ev.model_dump_json())

        # Keep socket open until client closes or session is destroyed
        while True:
            await asyncio.sleep(5)
            if SESSIONS.get(session_id, {}).get("status") == "DESTROYED":
                break
    except WebSocketDisconnect:
        pass