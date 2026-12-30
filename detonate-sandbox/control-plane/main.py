import asyncio
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.telemetry_ws import router as telemetry_router
from docker_manager import DockerSessionManager
from schemas import (
    CloseSessionResponse,
    CreateSessionRequest,
    SessionResponse,
)

TTL_SECONDS = int(os.getenv("SANDBOX_TTL_SECONDS", "300"))
REAPER_INTERVAL_SECONDS = int(os.getenv("REAPER_INTERVAL_SECONDS", "15"))
QUARANTINE_ROOT = Path(os.getenv("QUARANTINE_ROOT", "/tmp/sandbox-quarantine"))
SANDBOX_IMAGE = os.getenv("SANDBOX_IMAGE", "detonate-sandbox:dev")
STREAM_HOST = os.getenv("STREAM_HOST", "127.0.0.1")

ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "ALLOWED_ORIGINS",
        "http://127.0.0.1:5173,http://localhost:5173",
    ).split(",")
    if origin.strip()
]

manager = DockerSessionManager(
    quarantine_root=QUARANTINE_ROOT,
    image_name=SANDBOX_IMAGE,
    ttl_seconds=TTL_SECONDS,
    stream_host=STREAM_HOST,
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def _ttl_reaper_loop() -> None:
    while True:
        await asyncio.sleep(REAPER_INTERVAL_SECONDS)
        await asyncio.to_thread(manager.reap_expired)


@asynccontextmanager
async def lifespan(_: FastAPI):
    reaper_task = asyncio.create_task(_ttl_reaper_loop())
    try:
        yield
    finally:
        reaper_task.cancel()
        try:
            await reaper_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="Detonate Sandbox Control Plane", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(telemetry_router)


class HeartbeatResponse(BaseModel):
    session_id: str
    expires_at: datetime
    alive: bool = True


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/sessions", response_model=SessionResponse)
async def create_session(req: CreateSessionRequest) -> SessionResponse:
    session_id = str(uuid4())
    try:
        record = await asyncio.to_thread(
            manager.create_session,
            session_id,
            str(req.target_url),
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to launch sandbox: {exc}") from exc

    return SessionResponse(
        session_id=record.session_id,
        stream_url=record.stream_url,
        expires_at=record.expires_at,
    )


@app.post("/sessions/{session_id}/heartbeat", response_model=HeartbeatResponse)
def heartbeat(session_id: str) -> HeartbeatResponse:
    record = manager.heartbeat(session_id)
    if not record:
        raise HTTPException(status_code=404, detail="Session not active")
    return HeartbeatResponse(session_id=record.session_id, expires_at=record.expires_at)


async def _teardown_session(session_id: str) -> CloseSessionResponse:
    hashes = await asyncio.to_thread(manager.destroy_session, session_id)
    return CloseSessionResponse(
        session_id=session_id,
        sha256_artifacts=hashes,
        status="DESTROYED",
    )


@app.delete("/sessions/{session_id}", response_model=CloseSessionResponse)
async def delete_session(session_id: str) -> CloseSessionResponse:
    return await _teardown_session(session_id)


@app.post("/sessions/{session_id}/close", response_model=CloseSessionResponse)
async def close_session_beacon(session_id: str) -> CloseSessionResponse:
    return await _teardown_session(session_id)
