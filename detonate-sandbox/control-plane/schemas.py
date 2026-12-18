# control-plane/schemas.py
from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel

class CreateSessionRequest(BaseModel):
    target_url: str

class SessionResponse(BaseModel):
    session_id: str
    stream_url: str
    expires_at: datetime

class TelemetryEvent(BaseModel):
    type: Literal["dns", "http", "quarantine"]
    ts: datetime
    payload: dict[str, Any]

class CloseSessionResponse(BaseModel):
    session_id: str
    sha256_artifacts: list[str]
    status: Literal["DESTROYED"]