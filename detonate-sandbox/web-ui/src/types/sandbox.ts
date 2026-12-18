// web-ui/src/types/sandbox.ts
export interface CreateSessionRequest {
  target_url: string;
}

export interface SessionResponse {
  session_id: string;
  stream_url: string;
  expires_at: string;
}

export type TelemetryType = "dns" | "http" | "quarantine";

export interface TelemetryEvent {
  type: TelemetryType;
  ts: string;
  payload: Record<string, unknown>;
}

export interface CloseSessionResponse {
  session_id: string;
  sha256_artifacts: string[];
  status: "DESTROYED";
}