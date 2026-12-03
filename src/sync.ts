// The device side of sync. Every action is written to IndexedDB first, under a mutation ID made on this phone,
// and only then sent. The office applies each ID at most once, so sending again is always safe.
// iOS Safari has no Background Sync: this runs in the foreground only (on open, on the `online` event,
// when the page becomes visible again, and from "Sync now").
import { useSyncExternalStore } from "react";
import { ApiError, api, net, newKey, setNoSignal, type Day, type JobView, type SyncResult } from "./api";
import { kvGet, kvPut, queueAll, queuePut, wipeDevice } from "./idb";

export type QState = "device" | "syncing" | "synced" | "failed" | "conflict";
export type QKind = "tick" | "photo" | "note" | "handover" | "followup";
export type QItem = {
  id: string; at: number; job_id: string; item_n: number; kind: QKind; label: string; base_version: number;
  text?: string; received_by?: string; reason?: string;
  image?: ArrayBuffer; sample?: boolean; demoExpired?: boolean;
  state: QState; acked: boolean; uploaded?: boolean; conflicted?: boolean; final?: boolean;
  photo_id?: string; note_id?: string; error?: string; info?: string; tries: number;
};
export const STATE_WORD: Record<QState, string> = { device: "Saved on this device", syncing: "Synchronizing", synced: "Synchronized", failed: "Sync failed", conflict: "Conflict, needs a decision" };

type Snap = { ready: boolean; items: QItem[]; job: JobView | null; day: Day | null; draining: boolean; noSignal: boolean; dropReplies: boolean; browserOffline: boolean;
  lastSync: string | null; storeError: string | null; loadError: string | null };
const blank = (): Snap => ({ ready: false, items: [], job: null, day: null, draining: false, noSignal: net.noSignal, dropReplies: false, browserOffline: typeof navigator !== "undefined" && !navigator.onLine,
  lastSync: null, storeError: null, loadError: null });
let snap = blank();
const subs = new Set<() => void>();
const set = (p: Partial<Snap>) => { snap = { ...snap, ...p }; subs.forEach((f) => f()); };
export const useDevice = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => snap);
export const device = () => snap;

const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
export function deviceId(): string {
  let id = ls.get("fp.device");
  if (!id) { id = `dev-${newKey().replace(/-/g, "").slice(0, 16)}`; ls.set("fp.device", id); }
  return id;
}

// What still has to reach the office. A refused action is not waiting: the office answered.
export const waiting = (items: QItem[]) => items.filter((i) => (i.state === "device" || i.state === "syncing" || i.state === "failed") && !i.final);

async function save(item: QItem): Promise<QItem> {
  await queuePut(item);
  set({ items: snap.items.some((i) => i.id === item.id) ? snap.items.map((i) => (i.id === item.id ? item : i)) : [...snap.items, item] });
  return item;
}
const cur = (id: string) => snap.items.find((i) => i.id === id)!;

let started = false;
export async function initDevice(): Promise<void> {
  if (started) return;
  started = true;
  addEventListener("online", () => { set({ browserOffline: false }); void syncNow(); });
  addEventListener("offline", () => set({ browserOffline: true }));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void syncNow(); });
  await loadDevice();
}
async function loadDevice() {
  try {
    // Anything caught mid-send by a reload goes back to "saved on this device" and is sent again under the same ID.
    const items = (await queueAll<QItem>()).sort((a, b) => a.at - b.at).map((i) => (i.state === "syncing" ? { ...i, state: "device" as const } : i));
    set({ ready: true, items, job: (await kvGet<JobView>("job")) ?? null, day: (await kvGet<Day>("day")) ?? null, lastSync: ls.get("fp.lastsync") });
  } catch {
    set({ ready: true, storeError: "This browser will not let FieldProof store work on the device, so nothing can be kept without signal." });
  }
  await syncNow();
}

// Loads the day, then the job this person works on (the server says which). A workspace with no work order yet has none.
export async function refresh(): Promise<void> {
  try {
    const day = await api<Day>("/api/work-orders");
    const job = day.current ? (await api<{ job: JobView }>(`/api/work-orders/${day.current}`)).job : null;
    set({ job, day, loadError: null });
    await Promise.all([kvPut("job", job), kvPut("day", day)]).catch(() => undefined);
  } catch (e) {
    if ((e as ApiError).code !== "offline") set({ loadError: (e as ApiError).message });
  }
}

export async function enqueue(a: { item_n: number; kind: QKind; label: string; text?: string; received_by?: string; reason?: string; image?: ArrayBuffer; sample?: boolean }, demo: boolean): Promise<QItem> {
  const base = snap.job?.items.find((i) => i.n === a.item_n)?.version ?? 1;
  // Sample only: the second photo from this phone is first sent with an out-of-date upload link, to show the refresh.
  const demoExpired = demo && a.kind === "photo" && snap.items.filter((i) => i.kind === "photo").length === 1;
  const item = await save({ ...a, id: newKey(), at: Date.now(), job_id: snap.job!.id, base_version: base, state: "device", acked: false, tries: 0, demoExpired });
  void drain();
  return item;
}

const wire = (i: QItem) => ({ id: i.id, job_id: i.job_id, item_n: i.item_n, base_version: i.base_version, kind: i.kind, client_at: new Date(i.at).toISOString(),
  ...(i.kind === "photo" ? { bytes: i.image?.byteLength ?? 1 } : i.kind === "note" ? { text: i.text } : i.kind === "handover" ? { received_by: i.received_by } : i.kind === "followup" ? { reason: i.reason } : {}) });

let again = false;
// Single flight: a second trigger while one drain runs just asks for one more pass.
export async function drain(): Promise<void> {
  if (!snap.ready) return;
  if (snap.draining) { again = true; return; }
  set({ draining: true });
  let touched = false;
  try {
    // 1. Actions the office has not acknowledged, oldest first.
    for (;;) {
      const batch = snap.items.filter((i) => i.state === "device" && !i.acked).slice(0, 10);
      if (!batch.length) break;
      for (const i of batch) await save({ ...i, state: "syncing" });
      let results: SyncResult[];
      try {
        results = (await api<{ results: SyncResult[] }>("/api/sync", "POST", { device_id: deviceId(), mutations: batch.map(wire) })).results;
      } catch (e) {
        const off = (e as ApiError).code === "offline";
        for (const i of batch) await save({ ...cur(i.id), state: off ? "device" : "failed", tries: i.tries + 1, error: off ? undefined : (e as ApiError).message });
        if (off) return;
        continue;
      }
      touched = true;
      for (const r of results) {
        const i = { ...cur(r.id), acked: true, tries: cur(r.id).tries + 1, photo_id: r.photo_id, note_id: r.note_id, error: undefined, info: r.detail ?? undefined };
        if (r.result === "rejected") await save({ ...i, state: "failed", final: true, error: r.detail ?? "The office refused this action." });
        else if (i.kind === "photo") await save({ ...i, state: "device", conflicted: r.result === "conflict" });
        else await save({ ...i, state: r.result === "conflict" ? "conflict" : "synced" });
      }
    }
    // 2. Photo bytes. Each upload needs a short-lived token; an expired one is replaced and the upload sent again.
    for (const first of snap.items.filter((x) => x.kind === "photo" && x.acked && !x.uploaded && x.state === "device")) {
      let i = await save({ ...first, state: "syncing", demoExpired: false });
      const put = async (expired: boolean) => {
        const t = await api<{ token: string }>(`/api/photos/${i.photo_id}/upload-token`, "POST", expired ? { demo_expired: true } : {});
        await api(`/api/photos/${i.photo_id}/blob?token=${encodeURIComponent(t.token)}`, "PUT", new Blob([i.image!], { type: "image/jpeg" }));
      };
      try {
        try { await put(!!first.demoExpired); }
        catch (e) {
          if ((e as ApiError).code !== "upload_token_expired") throw e;
          i = await save({ ...i, info: "The upload link had expired. Sent again with a fresh link." });
          await put(false);
        }
        await save({ ...i, uploaded: true, state: i.conflicted ? "conflict" : "synced", error: undefined });
        touched = true;
      } catch (e) {
        if ((e as ApiError).code === "offline") { await save({ ...i, state: "device" }); return; }
        await save({ ...i, state: "failed", error: (e as ApiError).message });
      }
    }
  } catch {
    set({ storeError: "The device store stopped accepting writes. Keep this page open and try Sync now." });
  } finally {
    if (touched) {
      const t = new Date().toTimeString().slice(0, 5);
      ls.set("fp.lastsync", t);
      set({ lastSync: t });
    }
    // The queue is released before the job view is reloaded: a slow or hung reload must not hold back the next send.
    set({ draining: false });
    if (again) { again = false; void drain(); }
    if (touched) await refresh();
  }
}

export async function syncNow(): Promise<void> { await drain(); await refresh(); }

export async function retry(id: string): Promise<void> {
  const i = cur(id);
  if (!i || i.final) return;
  await save({ ...i, state: "device", error: undefined });
  await drain();
}

export function setSignal(noSignal: boolean) { setNoSignal(noSignal); set({ noSignal }); if (!noSignal) { dispatchEvent(new Event("fp-signal")); void syncNow(); } }
export function setDropReplies(on: boolean) { net.dropReplies = on; set({ dropReplies: on }); if (!on) void syncNow(); }

// Sign-out: everything this app stored on the phone goes, including unsent work. The caller has already asked.
export async function clearDevice(): Promise<void> {
  await wipeDevice();
  try { for (const k of Object.keys(localStorage)) if (k.startsWith("fp.")) localStorage.removeItem(k); } catch { /* private mode */ }
  net.noSignal = false; net.dropReplies = false;
  for (const u of thumbs.values()) URL.revokeObjectURL(u);
  thumbs.clear();
  snap = { ...blank(), noSignal: false };
  subs.forEach((f) => f());
}
export const reloadDevice = () => loadDevice();

const thumbs = new Map<string, string>();
export function thumbUrl(i: QItem): string | null {
  if (!i.image) return null;
  if (!thumbs.has(i.id)) thumbs.set(i.id, URL.createObjectURL(new Blob([i.image], { type: "image/jpeg" })));
  return thumbs.get(i.id)!;
}

/* ---------- what the technician sees: the office's last answer plus what is still only on this phone ---------- */
export type ViewItem = JobView["items"][number] & { done: boolean; chip: { cls: string; word: string }; local: QItem | null; detail: string | null };
export function viewItems(job: JobView, items: QItem[]): ViewItem[] {
  return job.items.map((it) => {
    const mine = items.filter((q) => q.item_n === it.n && !q.final);
    const local = [...mine].reverse().find((q) => q.state === "device" || q.state === "syncing" || q.state === "failed")
      ?? (it.state === "todo" || it.state === "open" ? [...mine].reverse().find((q) => q.state === "synced") ?? null : null);
    const serverDone = it.state === "done" || it.state === "followup";
    const detail = local ? local.text ?? (local.received_by ? `Received by ${local.received_by}` : local.reason ? `Follow-up: ${local.reason}` : null)
      : it.value?.text ?? (it.value?.received_by ? `Received by ${it.value.received_by}` : it.value?.reason ? `Follow-up: ${it.value.reason}` : it.value?.photo_id ?? null);
    const chip = local ? { cls: `s-${local.state}`, word: STATE_WORD[local.state] }
      : it.conflict ? { cls: "s-open", word: "Conflict" }
      : it.state === "followup" ? { cls: "s-open", word: "Follow-up raised" }
      : serverDone ? { cls: "s-synced", word: "Synchronized" }
      : it.state === "open" ? { cls: "s-open", word: "Unresolved" } : { cls: "s-todo", word: "To do" };
    return { ...it, done: !!local || serverDone, chip, local, detail };
  });
}
