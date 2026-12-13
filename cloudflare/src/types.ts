export interface Env {
  DB: Hyperdrive;
  ROOMS?: DurableObjectNamespace;
  SOURCES: Fetcher;
  ASSETS: Fetcher;
  SESSION_DAYS?: string;
  PERSONAL_ONLY?: string;
}
export type Row = Record<string, any>;
export type Account = { id: string; email: string; name: string; profile_id: string; password_hash?: string };
export class ApiError extends Error {
  upstreamStatus?: number; // Private service metadata, never forwarded as a public header.
  upstreamReason?: string;
  code?: string;
  constructor(public status: number, message: string, public headers: Record<string, string> = {}) { super(message); }
}
