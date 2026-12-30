import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type {
  SessionCloseResponse,
  SessionCreateResponse,
  TelemetryEvent,
} from "./types/sandbox";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
const WS_BASE = import.meta.env.VITE_WS_BASE ?? "ws://127.0.0.1:8000";

type SessionStatus =
  | "IDLE"
  | "PROVISIONING"
  | "RUNNING"
  | "TEARING_DOWN"
  | "DESTROYED"
  | "ERROR";

export default function App() {
  const [targetUrl, setTargetUrl] = useState("https://example.com");
  const [session, setSession] = useState<SessionCreateResponse | null>(null);
  const [events, setEvents] = useState<TelemetryEvent[]>([]);
  const [closeReport, setCloseReport] = useState<SessionCloseResponse | null>(null);
  const [status, setStatus] = useState<SessionStatus>("IDLE");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const heartbeatRef = useRef<number | null>(null);

  const clearHeartbeat = useCallback(() => {
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
  }, []);

  const sendCloseBeacon = useCallback((id: string) => {
    const url = `${API_BASE}/sessions/${encodeURIComponent(id)}/close`;
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const payload = new Blob([JSON.stringify({ reason: "pagehide" })], {
        type: "application/json",
      });
      navigator.sendBeacon(url, payload);
    }
  }, []);

  useEffect(() => {
    const onPageHide = () => {
      if (sessionIdRef.current) {
        sendCloseBeacon(sessionIdRef.current);
      }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      clearHeartbeat();
      wsRef.current?.close();
    };
  }, [clearHeartbeat, sendCloseBeacon]);

  const connectTelemetry = useCallback((id: string) => {
    wsRef.current?.close();
    const ws = new WebSocket(`${WS_BASE}/ws/sessions/${encodeURIComponent(id)}/telemetry`);

    ws.onmessage = (msg: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(msg.data) as Partial<TelemetryEvent>;
        if (!parsed || !parsed.type) {
          return;
        }
        const normalized: TelemetryEvent = {
          type: parsed.type,
          ts: typeof parsed.ts === "string" ? parsed.ts : new Date().toISOString(),
          payload:
            parsed.payload && typeof parsed.payload === "object"
              ? (parsed.payload as TelemetryEvent["payload"])
              : {},
        };
        setEvents((prev) => [normalized, ...prev]);
      } catch {
        // Ignore malformed telemetry frames
      }
    };

    ws.onerror = () => {
      setErrorMsg("Telemetry WebSocket encountered an error.");
    };

    wsRef.current = ws;
  }, []);

  const startHeartbeat = useCallback(
    (id: string) => {
      clearHeartbeat();
      heartbeatRef.current = window.setInterval(() => {
        void fetch(`${API_BASE}/sessions/${encodeURIComponent(id)}/heartbeat`, {
          method: "POST",
        }).catch(() => {
          // Best-effort heartbeat; TTL reaper handles stale sessions
        });
      }, 15000);
    },
    [clearHeartbeat]
  );

  const startSession = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setCloseReport(null);
    setEvents([]);
    setStatus("PROVISIONING");

    try {
      const res = await fetch(`${API_BASE}/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target_url: targetUrl.trim() }),
      });

      if (!res.ok) {
        const detail = await res.text();
        throw new Error(detail || `HTTP ${res.status}`);
      }

      const data = (await res.json()) as SessionCreateResponse;
      sessionIdRef.current = data.session_id;
      setSession(data);
      setStatus("RUNNING");
      connectTelemetry(data.session_id);
      startHeartbeat(data.session_id);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to start sandbox session.";
      setErrorMsg(message);
      setStatus("ERROR");
    }
  };

  const destroySession = async () => {
    if (!session) return;
    setErrorMsg(null);
    setStatus("TEARING_DOWN");
    clearHeartbeat();
    wsRef.current?.close();
    wsRef.current = null;

    try {
      const res = await fetch(
        `${API_BASE}/sessions/${encodeURIComponent(session.session_id)}`,
        { method: "DELETE" }
      );

      if (!res.ok) {
        const detail = await res.text();
        throw new Error(detail || `HTTP ${res.status}`);
      }

      const report = (await res.json()) as SessionCloseResponse;
      setCloseReport(report);
      sessionIdRef.current = null;
      setSession(null);
      setStatus("DESTROYED");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to destroy sandbox session.";
      setErrorMsg(message);
      setStatus("ERROR");
    }
  };

  const quarantineEvents = events.filter((ev) => ev.type === "quarantine");

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", padding: 16, maxWidth: 1320, margin: "0 auto" }}>
      <h2>Detonate-on-Close Sandbox</h2>

      <form onSubmit={startSession} style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <input
          type="url"
          required
          value={targetUrl}
          onChange={(e) => setTargetUrl(e.target.value)}
          placeholder="https://example.com"
          style={{ flex: 1, padding: 8 }}
        />
        <button type="submit" disabled={status === "RUNNING" || status === "PROVISIONING"}>
          Detonate
        </button>
        <button type="button" onClick={destroySession} disabled={!session || status === "TEARING_DOWN"}>
          Close &amp; Destroy
        </button>
        <span style={{ alignSelf: "center", fontWeight: 600 }}>Status: {status}</span>
      </form>

      {errorMsg && (
        <div
          role="alert"
          style={{
            marginBottom: 12,
            padding: 10,
            border: "1px solid #dc2626",
            borderRadius: 6,
            color: "#991b1b",
            background: "#fef2f2",
          }}
        >
          {errorMsg}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 16 }}>
        <div style={{ border: "1px solid #ccc", borderRadius: 6, minHeight: 540, overflow: "hidden" }}>
          {session ? (
            <iframe
              title="Sandbox Live Stream"
              src={session.stream_url}
              style={{ width: "100%", height: 540, border: 0 }}
            />
          ) : (
            <div style={{ padding: 24, color: "#555" }}>
              No active sandbox stream. Start a session to view the live noVNC browser.
            </div>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ border: "1px solid #d97706", borderRadius: 6, padding: 12 }}>
            <h3 style={{ marginTop: 0 }}>Quarantined Files ({quarantineEvents.length})</h3>
            {quarantineEvents.length === 0 ? (
              <p style={{ color: "#666", margin: 0 }}>No blocked downloads yet.</p>
            ) : (
              quarantineEvents.map((q, idx) => {
                const payload: Record<string, unknown> = q.payload ?? {};
                return (
                  <div
                    key={`${q.ts}-${idx}`}
                    style={{ borderTop: "1px solid #eee", paddingTop: 8, marginTop: 8 }}
                  >
                    <strong>{String(payload.filename ?? "artifact")}</strong>
                    <div style={{ fontSize: 12, color: "#92400e" }}>
                      Quarantined: Safe to view report, blocked from local download
                    </div>
                    <code style={{ fontSize: 11, wordBreak: "break-all" }}>
                      SHA-256: {String(payload.sha256 ?? "")}
                    </code>
                  </div>
                );
              })
            )}
          </div>

          <div
            style={{
              border: "1px solid #ccc",
              borderRadius: 6,
              padding: 12,
              flex: 1,
              maxHeight: 340,
              overflow: "auto",
            }}
          >
            <h3 style={{ marginTop: 0 }}>Live Telemetry</h3>
            {events.map((ev, i) => (
              <div
                key={`${ev.ts}-${ev.type}-${i}`}
                style={{ fontSize: 12, borderBottom: "1px solid #f0f0f0", padding: "6px 0" }}
              >
                <strong>[{ev.type.toUpperCase()}]</strong> {ev.ts}
                <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>
                  {JSON.stringify(ev.payload ?? {})}
                </pre>
              </div>
            ))}
          </div>
        </div>
      </div>

      {closeReport && (
        <div style={{ marginTop: 16, border: "1px solid #16a34a", borderRadius: 6, padding: 12 }}>
          <strong>Session Destroyed:</strong> {closeReport.session_id} — Artifacts:{" "}
          {closeReport.sha256_artifacts.length ? closeReport.sha256_artifacts.join(", ") : "none"}
        </div>
      )}
    </div>
  );
}