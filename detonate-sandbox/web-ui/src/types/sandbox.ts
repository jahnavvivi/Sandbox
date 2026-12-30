export type TelemetryType = "dns" | "http" | "quarantine";

export interface QuarantinePayload {
  session_id?: string;
  filename: string;
  sha256: string;
  size_bytes?: number;
  verdict?: string;
  blocked_local_download?: boolean;
}

export interface TelemetryEvent {
  type: TelemetryType;
  ts: string;
  payload: Record<string, unknown> & Partial<QuarantinePayload>;
}

export interface SessionCreateResponse {
  session_id: string;
  stream_url: string;
  expires_at: string;
}

export interface SessionCloseResponse {
  session_id: string;
  sha256_artifacts: string[];
  status: "DESTROYED";
}
