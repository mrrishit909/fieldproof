// The technician's phone: save-state banner, the current job, one capture card for the next unfinished item,
// the report gate, the checklist and everything this phone has sent. On desktop the same component is the live panel.
import { useEffect, useRef, useState } from "react";
import { ApiError, api, hhmm, newKey, plural, type JobView, type SessionInfo } from "./api";
import { draftFailure } from "../worker/messages";
import { doorSvg, type DrawingKind } from "../worker/fixture";
import { Link, useApp } from "./main";
import { compressPhoto, frameFromVideo } from "./photo";
import { STATE_WORD, clearDevice, device, enqueue, refresh, retry, setDropReplies, setSignal, syncNow, thumbUrl, useDevice, viewItems, waiting, type QItem, type ViewItem } from "./sync";

const KIND_WORD: Record<string, string> = { tick: "Tick", photo: "Photo", note: "Note", handover: "Handover", followup: "Follow-up" };
const THUMB_WORD: Record<string, string> = { tick: "TICK", note: "NOTE", handover: "KEYS", followup: "F-UP", photo: "PHOTO" };

export function Device({ session, onSignedOut }: { session: SessionInfo; onSignedOut: (lost: number) => void }) {
  const d = useDevice(), { say, offline } = useApp();
  const job = d.job;
  const [chosen, setChosen] = useState<number | null>(null);
  const capTitle = useRef<HTMLHeadingElement>(null);
  const focusCap = useRef(false);
  const dlg = useRef<HTMLDialogElement>(null), signOutBtn = useRef<HTMLButtonElement>(null);

  const doSignOutEmpty = async () => { await clearDevice(); try { await api("/api/session/end", "POST"); } catch { /* offline: nothing on the device anyway */ } onSignedOut(0); };
  const w = waiting(d.items), failed = w.filter((i) => i.state === "failed").length, syncing = w.some((i) => i.state === "syncing");
  const noSignal = d.noSignal || d.browserOffline;
  const items = job ? viewItems(job, d.items) : [];
  const next = items.find((i) => !i.done) ?? null;
  const active = (chosen != null ? items.find((i) => i.n === chosen && !i.done) : null) ?? next;
  useEffect(() => { if (focusCap.current) { focusCap.current = false; capTitle.current?.focus(); } });

  // Announce when the queue empties.
  const wasWaiting = useRef(0);
  useEffect(() => { if (wasWaiting.current && !w.length) say("Synchronized. 0 items waiting."); wasWaiting.current = w.length; }, [w.length, say]);

  if (!job) return (
    <div className="device">
      <p className="devcap">Technician's phone</p>
      <div className="panel in-device">
        {d.loadError ? <><p role="alert">{d.loadError}</p><button className="btn" onClick={() => void refresh()}>Try again</button></>
          // The workspace has loaded and holds no work order for this person: an empty state, not a spinner.
          : d.day && !d.day.current ? <>
            <h2 tabIndex={-1}>No job yet</h2>
            <p>{session.member.role === "technician" ? "No work order is assigned to you. Your supervisor creates it; then it appears here." : "This workspace has no work order with a checklist yet."}</p>
            {session.member.role !== "technician" && session.workspace.kind === "pilot" && <Link className="btn cap" to="/orders/new">Create a work order</Link>}
            <button className="btn" onClick={() => void refresh()}>Check again</button>
            <button className="btn" type="button" onClick={() => void doSignOutEmpty()}>Sign out</button>
          </>
          : d.ready && noSignal ? <><p>No signal, and today's jobs are not on this device yet. Connect once to load them.</p><button className="btn" onClick={() => void refresh()}>Try again</button></>
          : <p className="loading" aria-busy="true">Loading today's jobs</p>}
        {d.noSignal && <button className="btn" onClick={() => setSignal(false)}>Turn off "Simulate no signal"</button>}
      </div>
    </div>
  );

  const isTech = session.member.role === "technician";
  const demo = session.workspace.kind === "demo";
  const add = async (a: Parameters<typeof enqueue>[0]) => {
    void navigator.storage?.persist?.();   // ask the browser not to evict the queue; iOS decides by its own heuristic
    await enqueue(a, demo);
    setChosen(null);
    focusCap.current = true;
    const n = waiting(device().items).length;
    say(`${a.label}: saved on this device. ${noSignal ? `${plural(n, "item")} waiting for signal.` : "Synchronizing."}`);
  };
  const go = (n: number) => { setChosen(n); focusCap.current = true; };

  const doSignOut = async () => {
    const lost = waiting(device().items).length;
    await clearDevice();
    try { await api("/api/session/end", "POST"); } catch { try { localStorage.setItem("fpx.endsession", "1"); } catch { /* private mode */ } }
    onSignedOut(lost);
  };
  const askSignOut = () => { if (w.length) dlg.current?.showModal(); else void doSignOut(); };

  const handover = job.items.find((i) => i.type === "hand")?.value?.received_by ?? d.items.find((i) => i.kind === "handover" && !i.final)?.received_by;
  return (
    <div className="device">
      <p className="devcap">Technician's phone, live: {job.id}</p>
      <div className={`banner ${failed ? "is-failed" : w.length ? "is-device" : "is-synced"}`} data-testid="banner">
        <div className="w">
          <span className="state">{!w.length ? "Synchronized" : syncing ? "Synchronizing" : "Saved on this device"}</span>
          <span className="count">{!w.length ? `0 items waiting.${d.lastSync ? ` Last sync ${d.lastSync}.` : ""}`
            : `${plural(w.length, "item")} waiting to synchronize.${failed ? ` ${failed} failed, retry below.` : noSignal ? " No signal." : ""}`}</span>
        </div>
        <button className="btn sm" type="button" onClick={() => {
          const n = w.filter((i) => i.state !== "failed").length;
          say(noSignal ? `No signal. ${plural(w.length, "item")} stay saved on this device.` : n ? `Synchronizing ${plural(n, "item")}.` : w.length ? "Failed items need Retry." : "Checking with the office.");
          void syncNow();
        }}>Sync now</button>
      </div>
      <div className="signal">
        <button className="sw" type="button" role="switch" aria-checked={d.noSignal} onClick={() => {
          const on = !d.noSignal; setSignal(on);
          say(on ? "No signal. New work will be saved on this device." : w.length ? `Signal back. Synchronizing ${plural(w.length, "item")}.` : "Signal back. Nothing waiting.");
        }}><span className="t" aria-hidden="true" />Simulate no signal</button>
        <span>{d.noSignal ? "Signal: none (simulated)" : d.browserOffline ? "Signal: none" : "Signal: connected"}</span>
        <span className="who"><span className="vh">Signed in as </span>{session.member.display_name.split(" ")[0]} <button className="btn sm" type="button" ref={signOutBtn} onClick={askSignOut}>Sign out</button></span>
      </div>
      {d.storeError && <p className="store-err" role="alert">{d.storeError}</p>}

      <div className="job">
        <div className="row"><span className="id">{job.id}</span><span className="chip s-synced">{job.status === "On site" ? `On site since ${hhmm(job.start_min)}` : job.status}</span></div>
        <h2>{job.task}</h2>
        <p>{job.site}. Site contact: {handover ?? job.contact ?? <span className="miss">not recorded</span>}.</p>
      </div>

      <div className="colA">
        <div className="capture">
          {!isTech ? <>
            <p className="k">Read only</p>
            <h3 ref={capTitle} tabIndex={-1}>This phone belongs to the technician</h3>
            <p className="why">{session.member.display_name} is signed in as {session.member.role}. Capture is done by the technician assigned to the job.</p>
            {demo && <ActAs member="t0" label="Act as Imre Vasquez-Lindqvist (technician)" />}
          </> : active ? <Capture key={active.n} item={active} total={items.length} titleRef={capTitle} add={add} demo={demo} />
            : <><p className="k">Checklist</p><h3 ref={capTitle} tabIndex={-1}>All {items.length} items done</h3><p>Check the report status below.</p></>}
        </div>
        <ReportGate job={job} items={items} queue={d.items} session={session} go={go} offline={noSignal || offline} />
      </div>

      <div className="colB">
        <div className="sec">
          <h3 id="ck-h">Checklist</h3>
          <ol className="check" aria-labelledby="ck-h">
            {items.map((i) => (
              <li key={i.n} className={i.done ? "done" : ""} aria-current={active?.n === i.n ? "step" : undefined}>
                <span className="n">{i.n}</span>
                <span className="lbl">{i.done && <span className="vh">Done: </span>}{i.label}{i.detail && i.done && <small>{i.detail}</small>}</span>
                <span className="meta">
                  <span className={`chip ${i.chip.cls}`}>{i.chip.word}</span>
                  {!i.done && active?.n !== i.n && isTech && <button type="button" className="btn sm" onClick={() => go(i.n)}>Do this now<span className="vh">: {i.label}</span></button>}
                </span>
                {i.conflict && <ConflictChoice job={job} item={i} canDecide={isTech || session.member.role === "supervisor"} />}
              </li>
            ))}
          </ol>
        </div>

        <div className="sec">
          <h3 id="q-h">Sent from this phone</h3>
          {d.items.length === 0 && <p className="empty">Nothing has been captured on this phone yet.{demo && " The first two items were synchronized earlier today."}</p>}
          <ul className="queue" aria-labelledby="q-h">
            {[...d.items].reverse().map((a) => <QueueRow key={a.id} a={a} noSignal={noSignal} />)}
          </ul>
          <p className="office" data-testid="office">Office has {plural(job.office.actions, "action")}, each recorded once. Repeat sends ignored: {job.office.repeats}.</p>
          {demo && isTech && <DemoTools dropReplies={d.dropReplies} />}
          <p className="small hint">On iPhone, add FieldProof to the Home Screen (Share, then Add to Home Screen) and reopen it to finish synchronizing. It cannot send in the background.</p>
        </div>
      </div>

      <dialog ref={dlg} aria-labelledby="so-t" aria-describedby="so-d" onClose={() => signOutBtn.current?.focus()}>
        <h2 id="so-t">{plural(w.length, "item")} only on this device</h2>
        <p id="so-d">Signing out clears this phone. Anything not synchronized would be lost, and the office would never receive it.</p>
        <div className="acts">
          <button className="btn cap" type="button" autoFocus onClick={() => dlg.current?.close()}>Stay signed in</button>
          <button className="btn" type="button" onClick={() => { dlg.current?.close(); void doSignOut(); }}>Sign out and lose {plural(w.length, "item")}</button>
        </div>
      </dialog>
    </div>
  );
}

export function ActAs({ member, label }: { member: string; label: string }) {
  const { actAs, offline } = useApp();
  return <button className="btn" type="button" disabled={offline} onClick={() => void actAs(member)}>{label}</button>;
}

/* ---------- one capture card ---------- */
function Capture({ item, total, titleRef, add, demo }: { item: ViewItem; total: number; titleRef: React.RefObject<HTMLHeadingElement | null>; add: (a: Parameters<typeof enqueue>[0]) => Promise<void>; demo: boolean }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [followup, setFollowup] = useState(false);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const base = { item_n: item.n, label: item.label };
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr("");
    try { await f(); } catch (e) { setErr(e instanceof Error ? e.message : "That could not be saved on this device."); setBusy(false); }
  };
  const needText = (msg: string, f: (v: string) => Promise<void>) => { const v = text.trim(); if (!v) { setErr(msg); field.current?.focus(); return; } void run(() => f(v)); };
  const photo = (source: Blob, sample = false) => run(async () => add({ ...base, kind: "photo", image: await compressPhoto(source), sample }));
  const art: DrawingKind = item.n === 5 ? "after" : item.n === 6 ? "edge" : "before";

  return (
    <>
      <p className="k">Next unfinished, item {item.n} of {total}</p>
      <h3 ref={titleRef} tabIndex={-1}>{item.label}</h3>
      {item.why && <p className="why">{item.why}</p>}
      <div className="acts">
        {item.type === "tick" && <button type="button" className="btn cap" disabled={busy} onClick={() => void run(() => add({ ...base, kind: "tick" }))}>Mark done</button>}
        {item.type === "photo" && <PhotoActs label={item.label} busy={busy} onPhoto={photo} onSample={demo ? () => photo(new Blob([doorSvg(art)], { type: "image/svg+xml" }), true) : null} />}
        {item.type === "note" && <>
          <div><label htmlFor="act-note">Note</label><textarea id="act-note" ref={field} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} /></div>
          <button type="button" className="btn cap" disabled={busy} onClick={() => needText("Write a short note first.", (v) => add({ ...base, kind: "note", text: v }))}>Save note</button>
        </>}
        {item.type === "hand" && !followup && <>
          <div><label htmlFor="act-name">{demo ? "Name of the person who received the keys" : "Name of the person who took the handover"}</label><input type="text" id="act-name" ref={field} autoComplete="off" maxLength={80} value={text} onChange={(e) => setText(e.target.value)} /></div>
          <button type="button" className="btn cap" disabled={busy} onClick={() => needText(demo ? "Enter the name of the person who took the keys." : "Enter the name of the person who took the handover.", (v) => add({ ...base, kind: "handover", received_by: v }))}>Record handover</button>
          <button type="button" className="btn" disabled={busy} onClick={() => { setFollowup(true); setText(""); setErr(""); }}>Nobody to hand over to: raise a follow-up</button>
        </>}
        {item.type === "hand" && followup && <>
          <div><label htmlFor="act-fu">What the office needs to follow up</label><input type="text" id="act-fu" ref={field} autoComplete="off" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} /></div>
          <button type="button" className="btn cap" disabled={busy} onClick={() => needText("Say what needs following up.", (v) => add({ ...base, kind: "followup", reason: v }))}>Raise follow-up</button>
          <button type="button" className="btn" disabled={busy} onClick={() => { setFollowup(false); setText(""); setErr(""); }}>Back to handover</button>
        </>}
      </div>
      <p className="err" role="alert">{err}</p>
    </>
  );
}

// Three ways in: the live camera, a file picker (which on a phone also offers the camera roll), and a sample drawing.
// A denied or missing camera is said in words and the file picker takes focus.
function PhotoActs({ label, busy, onPhoto, onSample }: { label: string; busy: boolean; onPhoto: (b: Blob) => unknown; onSample: (() => unknown) | null }) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [camErr, setCamErr] = useState("");
  const [live, setLive] = useState(false);   // the preview has a frame to capture
  const video = useRef<HTMLVideoElement>(null), file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (video.current && stream) video.current.srcObject = stream; return () => stream?.getTracks().forEach((t) => t.stop()); }, [stream]);
  const openCamera = async () => {
    setCamErr("");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("no camera api", "NotFoundError");
      setStream(await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }));
    } catch (e) {
      const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
      setCamErr(denied ? "Camera permission was denied. Choose a photo file instead, or allow the camera in your browser settings."
        : "No camera is available here. Choose a photo file instead.");
      file.current?.focus();
    }
  };
  if (stream) return (
    <>
      <video ref={video} className="viewfinder" autoPlay playsInline muted aria-label="Camera preview" onLoadedData={() => setLive(true)} />
      <button type="button" className="btn cap" disabled={busy || !live} onClick={async () => {
        try { const b = await frameFromVideo(video.current!); setStream(null); setLive(false); onPhoto(b); }
        catch (e) { setCamErr(e instanceof Error ? e.message : "The camera gave no picture."); setStream(null); setLive(false); }
      }}>{live ? "Capture this photo" : "Starting the camera"}</button>
      <button type="button" className="btn" onClick={() => { setStream(null); setLive(false); }}>Close camera</button>
    </>
  );
  return (
    <>
      <button type="button" className="btn cap" disabled={busy} onClick={() => void openCamera()}>{busy ? "Saving photo" : "Take photo"}</button>
      {camErr && <p className="why" role="alert">{camErr}</p>}
      <label className="btn">Choose a photo file
        <input type="file" ref={file} accept="image/*" disabled={busy} aria-label={`Choose a photo file for: ${label}`}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPhoto(f); }} />
      </label>
      {/* The sample offers a drawing so the journey works with no camera. A real job never does. */}
      {onSample && <button type="button" className="btn" disabled={busy} onClick={() => onSample()}>Use sample drawing (illustrative)</button>}
    </>
  );
}

function QueueRow({ a, noSignal }: { a: QItem; noSignal: boolean }) {
  const { say } = useApp();
  const src = thumbUrl(a);
  const detail = a.text ? (a.text.length > 60 ? a.text.slice(0, 57) + "..." : a.text) : a.received_by ? `received by ${a.received_by}` : a.reason ?? (a.sample ? "sample drawing" : a.photo_id ?? null);
  return (
    <li data-state={a.state}>
      <span className="th">{src ? <img alt="" src={src} /> : THUMB_WORD[a.kind]}</span>
      <span><span className="lbl">{a.label}</span><br /><span className="mid">{a.id.slice(0, 8)} · {KIND_WORD[a.kind]}{a.photo_id ? ` ${a.photo_id}` : a.note_id ? ` ${a.note_id}` : ""}{detail ? ` · ${detail}` : ""}</span></span>
      <span className="st">
        <span className={`chip s-${a.state}`}>{a.final ? "Refused by the office" : STATE_WORD[a.state]}</span>
        {a.state === "failed" && <span>{a.error}</span>}
        {a.state === "failed" && !a.final && <button type="button" className="btn sm cap" onClick={() => { say(noSignal ? "No signal. It stays saved on this device." : `Retrying ${a.label}.`); void retry(a.id); }}>Retry<span className="vh"> {a.label}</span></button>}
        {a.state !== "failed" && a.info && <span className="info">{a.info}</span>}
      </span>
      {a.state === "syncing" && <span className="prog" aria-hidden="true"><i /></span>}
    </li>
  );
}

function ConflictChoice({ job, item, canDecide }: { job: JobView; item: ViewItem; canDecide: boolean }) {
  const { say } = useApp();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const c = item.conflict!;
  const text = (v: typeof c.value) => v.text ?? (v.received_by ? `Received by ${v.received_by}` : v.reason ? `Follow-up: ${v.reason}` : v.photo_id ? `Photo ${v.photo_id}` : "Marked done");
  const keep = async (which: "current" | "incoming") => {
    setBusy(true); setErr("");
    try { await api(`/api/work-orders/${job.id}/items/${item.n}/reconcile`, "POST", { version: item.version, keep: which }); say(`Item ${item.n} reconciled.`); }
    catch (e) { setErr((e as ApiError).message); }
    await refresh(); setBusy(false);
  };
  return (
    <div className="conflict" role="group" aria-label={`Conflict on item ${item.n}`}>
      <p><b>Two devices changed this item.</b> Both versions are kept until one is chosen. A report cannot be approved before that.</p>
      <ul>
        <li><span className="k">Recorded first</span><span className="v">{text(item.value ?? {})}</span>
          <button type="button" className="btn sm" disabled={busy || !canDecide} onClick={() => void keep("current")}>Keep this one</button></li>
        <li><span className="k">Arrived later</span><span className="v">{text(c.value)}</span>
          <button type="button" className="btn sm" disabled={busy || !canDecide} onClick={() => void keep("incoming")}>Keep this one instead</button></li>
      </ul>
      {!canDecide && <p className="small">Only a technician or supervisor can choose.</p>}
      <p className="err" role="alert">{err}</p>
    </div>
  );
}

function DemoTools({ dropReplies }: { dropReplies: boolean }) {
  const { say } = useApp();
  const [link, setLink] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="demo-tools" role="group" aria-label="Sample tools">
      <p className="small">Sample tools. The second photo from this phone is first sent with an out-of-date upload link, so you can see it replaced.</p>
      <button className="sw" type="button" role="switch" aria-checked={dropReplies} onClick={() => { setDropReplies(!dropReplies); say(!dropReplies ? "Weak signal: actions reach the office but the phone hears nothing back, so it will send them again." : "Replies are getting through again."); }}>
        <span className="t" aria-hidden="true" />Simulate lost replies (weak signal)</button>
      <button className="btn sm" type="button" onClick={async () => {
        setErr("");
        try { const r = await api<{ code: string }>("/api/demo/device-code", "POST"); setLink(`${location.origin}/work?join=${r.code}`); }
        catch (e) { setErr((e as ApiError).message); }
      }}>Add a second device</button>
      {link && <p className="small">Open this once in another browser or a private window. It joins this same job as a second phone:<br /><a className="joinlink" href={link}>{link}</a></p>}
      <p className="err" role="alert">{err}</p>
    </div>
  );
}

/* ---------- report gate ---------- */
function ReportGate({ job, items, queue, session, go, offline }: { job: JobView; items: ViewItem[]; queue: QItem[]; session: SessionInfo; go: (n: number) => void; offline: boolean }) {
  const { say } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [skip, setSkip] = useState<string[]>([]);
  const key = useRef(newKey());
  const rj = job.report_job, running = rj?.status === "queued" || rj?.status === "running";
  // Refreshing the screen resumes the job: its status comes from the server, and polling restarts here.
  useEffect(() => {
    if (!running || !rj) return;
    const t = setInterval(() => { void api(`/api/jobs/${rj.id}`).then(() => refresh(), () => undefined); }, 1500);
    return () => clearInterval(t);
  }, [running, rj?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  const undone = items.filter((i) => !i.done);
  const unacked = queue.filter((q) => !q.acked && !q.final && q.state !== "synced").length;
  const uploads = queue.filter((q) => q.kind === "photo" && q.acked && !q.uploaded && !q.final).length;
  const conflicts = items.filter((i) => i.conflict);
  const attached = new Set(job.items.map((i) => i.value?.photo_id).filter(Boolean));
  const photos = job.photos.filter((p) => attached.has(p.id));
  const canDraft = session.member.role !== "dispatcher";
  const live = session.analysis_mode === "live";   // a pilot workspace: the draft is a real, paid model call or nothing
  const waitingFor = rj?.status === "queued" && rj.result ? (JSON.parse(rj.result) as { waiting_for?: string[] }).waiting_for ?? [] : [];

  const draft = async () => {
    setBusy(true); setErr("");
    try {
      await api(`/api/work-orders/${job.id}/report`, "POST", { idempotency_key: key.current, photo_ids: photos.map((p) => p.id).filter((p) => !skip.includes(p)), data_version: job.data_version });
      key.current = newKey();
      say("Report requested.");
    } catch (e) { setErr((e as ApiError).message); }
    await refresh(); setBusy(false);
  };
  const cancel = async () => { try { await api(`/api/jobs/${rj!.id}/cancel`, "POST"); } catch (e) { setErr((e as ApiError).message); } await refresh(); };

  const blocked = undone.length > 0 || unacked > 0;
  // The photo list and the draft request come from the office's view of the job, not from this phone's own queue.
  // After a sync that view is reloaded; until the reload has arrived it can lack actions the office already holds,
  // so drafting waits for it. (The server also refuses a request made from an older view: 409 stale_view.)
  const catchingUp = !blocked && (job.items.some((i) => i.state === "todo" || i.state === "open")
    || queue.some((q) => q.kind === "photo" && q.photo_id && !q.final && !q.conflicted && !job.photos.some((p) => p.id === q.photo_id)));
  const head = running ? "in progress" : job.report && !job.report.stale ? (job.report.status === "approved" ? "approved" : job.report.status === "superseded" ? "being revised" : "with supervisor") : blocked ? "blocked" : "ready";
  return (
    <div className={`report ${blocked ? "blocked" : "ready"}`} data-testid="report-gate">
      <h3>Completion report: {head}</h3>
      {blocked && <ul>
        {undone.filter((i) => i.state === "open").map((i) => <li key={i.n}><span className="chip s-open">Unresolved</span> <button type="button" className="lnk" onClick={() => go(i.n)}>{i.label}</button></li>)}
        {undone.filter((i) => i.state !== "open").length > 0 && <li>{plural(undone.filter((i) => i.state !== "open").length, "checklist item")} still to do.</li>}
        {unacked > 0 && <li>{plural(unacked, "item")} not yet synchronized. The office drafts the report only from what it has received.</li>}
      </ul>}
      {conflicts.length > 0 && <p><span className="chip s-open">Conflict</span> Item {conflicts.map((i) => i.n).join(", ")} was changed on two devices. Choose a version in the checklist before the report can be approved.</p>}

      {!blocked && running && <>
        <p role="status">{waitingFor.length ? `Waiting for ${plural(waitingFor.length, "photo upload")}: ${waitingFor.join(", ")}. The report starts when every photo it refers to has arrived.` : "Drafting the report."}</p>
        <button type="button" className="btn" onClick={() => void cancel()}>Cancel this draft</button>
      </>}
      {!blocked && !running && rj?.status === "failed" && <p role="alert" data-testid="draft-failed">{draftFailure(rj.error)} Nothing was written to the report.</p>}

      {!blocked && !running && job.report && <>
        <p>Revision {job.report.rev}: {job.report.status === "approved" ? "approved by the supervisor." : job.report.status === "superseded" ? "replaced by an edit, waiting for a new approval." : "draft, waiting for supervisor review."}
          {job.report.stale && " The checklist changed after it was written, so it must be drafted again."}</p>
        {job.report.returned != null && job.report.status === "draft" && <p className="flag">Sent back by the supervisor: {job.report.returned} Open the report and edit it, or draft it again.</p>}
        {session.analysis_mode === "recorded" ? <p className="recorded">{session.recorded_label}</p>
          : <p className="recorded" data-testid="live-label">Live draft, written by the model from this job's notes, checklist and photos. It is a draft until a supervisor approves it.</p>}
        <Link className="btn blue" to={`/report/${job.id}`}>Open the report</Link>
      </>}

      {!blocked && !running && (!job.report || job.report.stale || (job.report.returned != null && job.report.status === "draft") || rj?.status === "failed" || rj?.status === "cancelled") && <>
        {!job.report && <p>{items.length} of {items.length} items finished and received by the office.{uploads > 0 && ` ${plural(uploads, "photo")} still uploading: the report waits for them.`}</p>}
        <fieldset className="pick">
          <legend>Photos to include</legend>
          {photos.map((p) => <label key={p.id} className="ck"><input type="checkbox" checked={!skip.includes(p.id)} onChange={(e) => setSkip(e.target.checked ? skip.filter((x) => x !== p.id) : [...skip, p.id])} /><span><b>{p.id}</b> {p.label}{p.status !== "uploaded" && " (uploading)"}</span></label>)}
        </fieldset>
        {live && <p className="small" data-testid="live-state">{session.live.available
          ? `Live draft: the notes, the checklist and up to four of the selected photos are sent to ${session.live.model}. This is a paid call, made once each time you press the button.`
          : session.live.message}</p>}
        <button type="button" className="btn blue" disabled={busy || offline || !canDraft || catchingUp || (live && !session.live.available)} onClick={() => void draft()}>
          {busy ? "Requesting the draft" : live ? (job.report ? "Draft the report again with the live model" : "Draft the report with the live model") : job.report ? "Draft the report again" : "Draft completion report"}</button>
        {catchingUp && !offline && <p className="small" role="status">Confirming with the office what it has received. The report can be drafted in a moment.</p>}
        {offline && <p className="small">No signal: the report is drafted by the office, so this needs a connection.</p>}
        {!canDraft && <p className="small">A dispatcher can read the report but not draft it.</p>}
      </>}
      <p className="err" role="alert">{err}</p>
    </div>
  );
}
