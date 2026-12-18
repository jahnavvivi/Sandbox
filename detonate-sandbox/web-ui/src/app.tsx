import React, { useEffect, useRef, useState } from "react";
import type {
  SessionCloseResponse,
  SessionCreateResponse,
  TelemetryEvent,
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
const WS_BASE = import.meta.env.VITE_WS_BASE ?? "ws://127.0.0.1:8000";

export default function App() {
  const [targetUrl, setTargetUrl] = useState("https://example.com");
  const [session, setSession] = useState<SessionCreateResponse | null>(null);
  const [events, setEvents] = useState<TelemetryEvent[]>([]);
  const [closeReport, setCloseReport] = useState<SessionCloseResponse | null>(null);
  const [status, setStatus] = useState("IDLE");
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(null);

  const sendCloseBeacon = (id: string) => {
    const url = `${API_BASE}/sessions/${encodeURIComponent(id)}/close`;
    if (navigator.sendBeacon) {
      navigator.sendBeacon(url, new Blob([""], { type: "application/json" }));
    }
  };

  useEffect(() => {
    const onPageHide = () => {
      if (sessionIdRef.current) {
        sendCloseBeacon(sessionIdRef.current);
      }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  const connectTelemetry = (id: string) => {
    wsRef.current?.close();
    const ws = new WebSocket(`${WS_BASE}/ws/sessions/${encodeURIComponent(id)}/telemetry`);
    ws.onmessage = (msg) => {
      try {
        const parsed: TelemetryEvent = JSON.parse(msg.data);
        setEvents((prev) => [parsed, ...prev]);
      } catch {
        // ignore malformed frame
      }
    };
    wsRef.current = ws;
  };

  const startSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setCloseReport(null);
    setEvents([]);
    setStatus("PROVISIONING");

    const res = await fetch(`${API_BASE}/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_url: targetUrl }),
    });
    const data: SessionCreateResponse = await res.json();
    sessionIdRef.current = data.session_id;
    setSession(data);
    setStatus("RUNNING");
    connectTelemetry(data.session_id);
  };

  const destroySession = async () => {
    if (!session) return;
    setStatus("TEARING_DOWN");
    wsRef.current?.close();

    const res = await fetch(`${API_BASE}/sessions/${encodeURIComponent(session.session_id)}`, {
      method: "DELETE",
    });
    const report: SessionCloseResponse = await res.json();
    setCloseReport(report);
    sessionIdRef.current = null;
    setSession(null);
    setStatus("DESTROYED");
  };

  const quarantineEvents = events.filter((ev) => ev.type === "quarantine");

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", padding: 16, maxWidth: 1320, margin: "0 auto" }}>
      <h2>Detonate-on-Close Sandbox (Partner B)</h2>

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
        <button type="button" onClick={destroySession} disabled={!session}>
          Close &amp; Destroy
        </button>
        <span style={{ alignSelf: "center", fontWeight: 600 }}>Status: {status}</span>
      </form>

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
              quarantineEvents.map((q, idx) => (
                <div key={idx} style={{ borderTop: "1px solid #eee", paddingTop: 8, marginTop: 8 }}>
                  <strong>{String(q.payload.filename ?? "artifact")}</strong>
                  <div style={{ fontSize: 12, color: "#92400e" }}>
                    Quarantined: Safe to view report, blocked from local download
                  </div>
                  <code style={{ fontSize: 11, wordBreak: "break-all" }}>
                    SHA-256: {String(q.payload.sha256 ?? "")}
                  </code>
                </div>
              ))
            )}
          </div>

          <div style={{ border: "1px solid #ccc", borderRadius: 6, padding: 12, flex: 1, maxHeight: 340, overflow: "auto" }}>
            <h3 style={{ marginTop: 0 }}>Live Telemetry</h3>
            {events.map((ev, i) => (
              <div key={i} style={{ fontSize: 12, borderBottom: "1px solid #f0f0f0", padding: "6px 0" }}>
                <strong>[{ev.type.toUpperCase()}]</strong> {ev.ts}
                <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>
                  {JSON.stringify(ev.payload)}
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