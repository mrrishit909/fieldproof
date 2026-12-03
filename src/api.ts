// The one network layer: every request the app makes goes through send(), so the "Simulate no signal" switch,
// the lost-reply switch and real offline all look the same to the rest of the app. Types come from the Worker.
import { useCallback, useEffect, useRef, useState } from "react";
export type { JobView, Revision, Job, ReportContent, SyncResult, Conflict, ItemValue } from "../worker/domain";
export type { Sections, Section, Checked } from "../worker/report";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
const OFFLINE = "No signal. The server could not be reached.";

const flag = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
// noSignal: nothing leaves the phone. dropReplies: the request arrives but the phone never hears back (weak signal).
export const net = { noSignal: flag("fp.nosignal"), dropReplies: false };
export function setNoSignal(on: boolean) { net.noSignal = on; try { on ? localStorage.setItem("fp.nosignal", "1") : localStorage.removeItem("fp.nosignal"); } catch { /* private mode */ } }

export async function send(path: string, init: RequestInit = {}): Promise<Response> {
  if (net.noSignal) throw new ApiError(0, "offline", OFFLINE);
  // Decided when the request leaves, not when the reply arrives: turning the switch off mid-flight does not rescue that reply.
  const drop = net.dropReplies && !!init.method && init.method !== "GET";
  let res: Response;
  try { res = await fetch(path, { credentials: "same-origin", ...init }); } catch { throw new ApiError(0, "offline", OFFLINE); }
  if (drop) throw new ApiError(0, "offline", OFFLINE);
  return res;
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const raw = body instanceof Blob;
  const res = await send(path, { method, headers: body === undefined ? undefined : { "Content-Type": raw ? "image/jpeg" : "application/json" }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const data = await res.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? `Request failed (${res.status}).`);
  return data as T;
}

export type Loaded<T> = { data: T | null; error: ApiError | null; loading: boolean; reload: () => Promise<void> };

// path null means "do not load". A reload keeps the previous data on screen while it runs.
export function useApi<T>(path: string | null): Loaded<T> {
  const [st, setSt] = useState<{ path: string | null; data: T | null; error: ApiError | null; loading: boolean }>({ path, data: null, error: null, loading: !!path });
  const want = useRef(path);
  want.current = path;
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const data = await api<T>(path);
      if (want.current === path) setSt({ path, data, error: null, loading: false });
    } catch (e) {
      if (want.current === path) setSt((s) => ({ ...s, path, error: e as ApiError, loading: false }));
    }
  }, [path]);
  useEffect(() => {
    setSt((s) => (s.path === path ? s : { path, data: null, error: null, loading: !!path }));
    void reload();
  }, [path, reload]);
  const fresh = st.path === path;
  return { data: fresh ? st.data : null, error: fresh ? st.error : null, loading: fresh ? st.loading : !!path, reload };
}

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(""));

export type Role = "technician" | "supervisor" | "dispatcher";
export type Member = { id: string; display_name: string; role: Role };
export type Live = { available: boolean; reason: string | null; message: string | null; model: string | null };
export type SessionInfo = { workspace: { id: string; kind: "demo" | "pilot"; name: string; expires_at: string | null }; member: Member; members: Member[]; analysis_mode: "recorded" | "live"; live: Live; recorded_label: string };
export type Order = { id: string; technician_id: string; technician: string; task: string; site: string; contact: string | null; start_min: number; end_min: number; status: string; live?: boolean; office_actions?: number };
// current: the job the technician screen and the report link open. now_min is null outside the sample's fixed day.
export type Day = { day: { start_min: number; end_min: number; now_min: number | null; sample: boolean }; orders: Order[]; current: string | null };

export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const fmtStamp = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
