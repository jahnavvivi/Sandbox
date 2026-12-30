from __future__ import annotations

import os
import socket
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional

import docker
from docker.errors import DockerException, NotFound


@dataclass
class SandboxSession:
    session_id: str
    container_id: str
    container_name: str
    target_url: str
    host_port: int
    stream_url: str
    quarantine_dir: Path
    expires_at: datetime
    status: str = "RUNNING"


class DockerSessionManager:
    def __init__(
        self,
        quarantine_root: Path,
        image_name: str = "detonate-sandbox:dev",
        ttl_seconds: int = 600,
        stream_host: str = "127.0.0.1",
    ) -> None:
        self.quarantine_root = quarantine_root
        self.image_name = image_name
        self.ttl_seconds = ttl_seconds
        self.stream_host = stream_host
        self.client = docker.from_env()
        self.sessions: Dict[str, SandboxSession] = {}

    @staticmethod
    def _now() -> datetime:
        return datetime.now(timezone.utc)

    @staticmethod
    def _reserve_free_port() -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(("127.0.0.1", 0))
            return int(sock.getsockname()[1])

    def create_session(self, session_id: str, target_url: str) -> SandboxSession:
        session_dir = self.quarantine_root / session_id
        session_dir.mkdir(parents=True, exist_ok=True)
        (session_dir / "downloads").mkdir(parents=True, exist_ok=True)
        (session_dir / "hashes.log").touch(exist_ok=True)
        (session_dir / "events.jsonl").touch(exist_ok=True)

        # Ensure host-mounted quarantine dir is writable by sandboxuser (uid 10001)
        try:
            os.chmod(session_dir, 0o777)
            os.chmod(session_dir / "downloads", 0o777)
        except OSError:
            pass

        host_port = self._reserve_free_port()
        container_name = f"sb-{session_id[:12]}"
        expires_at = self._now() + timedelta(seconds=self.ttl_seconds)

        container = self.client.containers.run(
            image=self.image_name,
            name=container_name,
            detach=True,
            auto_remove=False,  # explicit rm -f guarantees artifact read before cleanup
            user="10001:10001",
            read_only=True,
            cap_drop=["ALL"],
            security_opt=["no-new-privileges:true"],
            pids_limit=256,
            mem_limit="1g",
            memswap_limit="1g",
            environment={
                "TARGET_URL": target_url,
                "SESSION_ID": session_id,
                "QUARANTINE_DIR": "/quarantine",
            },
            ports={"6080/tcp": ("127.0.0.1", host_port)},
            volumes={
                str(session_dir): {"bind": "/quarantine", "mode": "rw"},
            },
            tmpfs={
                "/tmp": "rw,noexec,nosuid,size=256m",
                "/run": "rw,noexec,nosuid,size=32m",
            },
        )

        stream_url = (
            f"http://{self.stream_host}:{host_port}/vnc.html"
            f"?autoconnect=1&resize=scale&session={session_id}"
        )

        record = SandboxSession(
            session_id=session_id,
            container_id=container.id,
            container_name=container_name,
            target_url=target_url,
            host_port=host_port,
            stream_url=stream_url,
            quarantine_dir=session_dir,
            expires_at=expires_at,
            status="RUNNING",
        )
        self.sessions[session_id] = record
        return record

    def heartbeat(self, session_id: str) -> Optional[SandboxSession]:
        record = self.sessions.get(session_id)
        if not record or record.status != "RUNNING":
            return None
        record.expires_at = self._now() + timedelta(seconds=self.ttl_seconds)
        return record

    def read_hashes(self, session_id: str) -> List[str]:
        hashes_file = self.quarantine_root / session_id / "hashes.log"
        if not hashes_file.exists():
            return []
        hashes: List[str] = []
        for line in hashes_file.read_text(encoding="utf-8").splitlines():
            parts = line.strip().split()
            if parts and parts[0] not in hashes:
                hashes.append(parts[0])
        return hashes

    def destroy_session(self, session_id: str) -> List[str]:
        record = self.sessions.get(session_id)
        container_name = record.container_name if record else f"sb-{session_id[:12]}"

        try:
            container = self.client.containers.get(container_name)
            container.remove(force=True)
        except NotFound:
            pass
        except DockerException:
            pass

        hashes = self.read_hashes(session_id)
        if record:
            record.status = "DESTROYED"
        return hashes

    def reap_expired(self) -> List[str]:
        now = self._now()
        reaped: List[str] = []
        for session_id, record in list(self.sessions.items()):
            if record.status == "RUNNING" and record.expires_at <= now:
                self.destroy_session(session_id)
                reaped.append(session_id)
        return reaped
