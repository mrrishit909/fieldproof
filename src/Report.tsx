// Two readings of one revision. Report: the crew's working view, where every edit becomes a new revision.
// CustomerCopy: the public document behind an unguessable link, led by what was done and whether it was accepted.
import { useEffect, useRef, useState } from "react";
import { ApiError, api, fmtStamp, useApi, type Checked, type Day, type JobView, type ReportContent, type Revision, type Section, type Sections } from "./api";
import { ActAs } from "./Device";
import { Failure, Gate, Link, useApp } from "./main";

const SECTION_NAMES: Record<Section, string> = { claimed: "Claimed work", observed: "Observed evidence", uncertain: "Uncertain", missing: "Missing photos" };
const SECTION_ORDER: Section[] = ["claimed", "observed", "uncertain", "missing"];
const STATUS_WORD: Record<string, string> = { draft: "Draft, not approved", returned: "Sent back", approved: "Approved", superseded: "Replaced by a later revision" };
type Link_ = { id: string; created_at: string; expires_at: string; revoked_at: string | null };

const Refs = ({ refs }: { refs: string[] }) => <>{refs.map((r) => <span className="ref" key={r}>{r}</span>)}</>;

function SectionsView({ sections, names = SECTION_NAMES, level = 3 }: { sections: Sections; names?: Record<Section, string>; level?: 2 | 3 }) {
  const H = `h${level}` as "h2";
  return (
    <div className="find">
      {SECTION_ORDER.map((s) => (
        <section key={s}>
          <H>{names[s]}</H>
          {sections[s].length === 0 ? <p className="none">Nothing listed.</p> : <ul>
            {sections[s].map((e, i) => <li key={i}>{e.text} <Refs refs={e.refs} />{e.flag && <small className="flag">{e.flag}</small>}</li>)}
          </ul>}
        </section>
      ))}
    </div>
  );
}

function ChecklistSummary({ c }: { c: ReportContent["checklist"] }) {
  return (
    <ul className="cksum">
      <li><b>{c.done} of {c.total} items done.</b> {c.total - c.done} raised as a follow-up.</li>
      {c.items.filter((i) => i.state === "followup").map((i) => <li key={i.n}><span className="chip s-open">Follow-up</span> {i.label}. {i.detail}</li>)}
      {c.items.filter((i) => i.detail && /^Received by/.test(i.detail)).map((i) => <li key={i.n}>{i.label}. {i.detail}.</li>)}
      {c.photo_items_without_photo.length > 0 && <li>No photo in this report for checklist item {c.photo_items_without_photo.join(", ")}.</li>}
    </ul>
  );
}

/* ================= crew view ================= */
export function Report({ id }: { id: string | null }) {
  return <Gate title="Open the sample report">{id ? <ReportInner id={id} /> : <CurrentReport />}</Gate>;
}

// /report with no number: the report of the job this person is working on. An empty workspace has none.
function CurrentReport() {
  const day = useApi<Day>("/api/work-orders");
  if (day.error && !day.data) return <Failure error={day.error} retry={day.reload} />;
  if (!day.data) return <div className="panel"><p className="loading" aria-busy="true">Loading the report</p></div>;
  if (day.data.current) return <ReportInner id={day.data.current} />;
  return (
    <div className="panel">
      <h1 tabIndex={-1}>No work order yet</h1>
      <p>A report belongs to a work order. This workspace has none with a checklist yet.</p>
      <Link className="btn cap" to="/work">Go to the workspace</Link>
    </div>
  );
}

function ReportInner({ id }: { id: string }) {
  const { session, say, offline } = useApp();
  const revs = useApi<{ revisions: Revision[]; links: Link_[] }>(`/api/work-orders/${id}/revisions`);
  const job = useApi<{ job: JobView }>(`/api/work-orders/${id}`);
  const latest = revs.data?.revisions[0] ?? null;
  const [draft, setDraft] = useState<Sections | null>(null);
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ path: string; expires_at: string } | null>(null);
  const [backNote, setBackNote] = useState("");
  const [backErr, setBackErr] = useState("");
  const backDlg = useRef<HTMLDialogElement>(null);
  useEffect(() => { setDraft(latest ? structuredClone(latest.content.sections) : null); }, [latest?.rev]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (revs.error && !revs.data) return <Failure error={revs.error} retry={revs.reload} />;
  if (!revs.data || !job.data) return job.error ? <Failure error={job.error} retry={job.reload} /> : <div className="panel"><p className="loading" aria-busy="true">Loading the report</p></div>;
  const j = job.data.job;
  if (!latest || !draft) return (
    <div className="panel">
      <p className="k">{id}</p>
      <h1 tabIndex={-1}>No report draft yet</h1>
      <p>The report is drafted from the technician's screen once every checklist item is finished and has reached the office.</p>
      <Link className="btn cap" to="/work">Go to the technician screen</Link>
    </div>
  );

  const role = session!.member.role, canEdit = role !== "dispatcher", isSup = role === "supervisor";
  const dirty = JSON.stringify(draft) !== JSON.stringify(latest.content.sections);
  const conflicts = j.items.filter((i) => i.conflict).map((i) => i.n);
  const stale = latest.source_version !== j.data_version;
  const reload = async () => { await Promise.all([revs.reload(), job.reload()]); };
  const act = async (f: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { const text = await f(); setMsg({ bad: false, text }); say(text); await reload(); }
    catch (e) { const text = (e as ApiError).message; setMsg({ bad: true, text }); say(text); }
    setBusy(false);
  };
  const edit = (s: Section, i: number, patch: Partial<Checked> | null, to?: Section) => setDraft((d0) => {
    const d = structuredClone(d0!), e = d[s][i]!;
    if (patch === null) d[s].splice(i, 1);
    else if (to && to !== s) { d[s].splice(i, 1); d[to].push({ text: e.text, refs: e.refs }); }
    else d[s][i] = { ...e, ...patch };
    return d;
  });
  const approveWhy = !isSup ? null : latest.status !== "draft" ? null : dirty ? "Save your edits as a new revision first."
    : conflicts.length ? `Checklist item ${conflicts.join(", ")} was changed on two devices. Choose a version on the technician screen first.`
    : stale ? "The checklist changed after this draft was written. Draft the report again from the technician screen." : null;
  const c = latest.content;
  const state = latest.status === "draft" && latest.returned ? "returned" : latest.status;
  const canDecide = isSup && state === "draft";
  const save = () => act(async () => { const r = await api<{ rev: number }>(`/api/work-orders/${id}/revisions`, "POST", { base_rev: latest.rev, sections: draft }); return `Saved as revision ${r.rev}. Revision ${latest.rev} is kept unchanged.`; });
  const approve = () => act(async () => { await api(`/api/work-orders/${id}/revisions/${latest.rev}/approve`, "POST"); return `Revision ${latest.rev} approved.`; });
  const sendBack = () => {
    if (backNote.trim().length < 3) { setBackErr("Say what needs changing."); return; }
    backDlg.current?.close();
    void act(async () => { await api(`/api/work-orders/${id}/revisions/${latest.rev}/return`, "POST", { note: backNote.trim() }); setBackNote(""); return `Revision ${latest.rev} sent back to the technician.`; });
  };
  const jump = (sec: Section) => { const h = document.getElementById(`sec-${sec}`); h?.scrollIntoView({ block: "start" }); h?.focus(); };
  // The same decisions, offered twice: in the side column on a desktop and in a bar fixed to the bottom of a phone.
  const decide = (where: "side" | "bar") => (
    <>
      {canEdit && dirty && <button type="button" className="btn" disabled={busy || offline} onClick={() => void save()}>Save edits as revision {latest.rev + 1}</button>}
      {canDecide && <>
        <button type="button" className="btn blue" disabled={busy || offline || !!approveWhy} aria-describedby={`ap-why-${where}`} onClick={() => void approve()}>Approve revision {latest.rev}</button>
        <button type="button" className="btn" disabled={busy || offline || dirty} onClick={() => { setBackErr(""); backDlg.current?.showModal(); }}>Send back</button>
        <p className="why" id={`ap-why-${where}`}>{approveWhy}</p>
      </>}
      {state !== "approved" && !isSup && session!.workspace.kind === "demo" && !dirty && <ActAs member="sup" label={where === "bar" ? "Act as supervisor to approve" : "Act as Odalys Brennan-Whitcombe (supervisor)"} />}
    </>
  );

  return (
    <section className="rep" aria-labelledby="rep-h1">
      <header className="rep-head">
        <div><p className="what">Completion report, crew view</p><h1 id="rep-h1" tabIndex={-1}>{c.job.id}</h1></div>
        <dl>
          <dt>Work</dt><dd>{c.job.task}</dd>
          <dt>Site</dt><dd>{c.job.site}</dd>
          <dt>Technician</dt><dd>{c.job.technician}</dd>
          <dt>Revision</dt><dd>{latest.rev}, {latest.source === "model" ? "drafted by the report step" : `edited by ${latest.created_by}`}, {fmtStamp(latest.created_at)}</dd>
        </dl>
        <span className={`chip rev ${state === "approved" ? "s-synced" : ""}`}>Revision {latest.rev}: {STATUS_WORD[state]}{latest.approved_by ? ` by ${latest.approved_by}` : latest.returned ? ` by ${latest.returned.by}` : ""}</span>
      </header>

      <div className="rep-grid">
        <div className="rep-main">
          {c.generated.label && <p className="recorded" data-testid="recorded">{c.generated.label}. This draft was assembled by fixed templates from the checklist ticks, note and photo IDs on this job, and passed through the same checks as a live draft. No model read the notes or looked at the photos.</p>}
          {latest.returned && state === "returned" && <p className="flag sentback" data-testid="sentback">Sent back by {latest.returned.by}, {fmtStamp(latest.returned.at)}: {latest.returned.note}</p>}
          <nav className="jump" aria-label="Report sections">
            {SECTION_ORDER.map((sec) => <button type="button" key={sec} onClick={() => jump(sec)}>{SECTION_NAMES[sec]} <b>{draft[sec].length}</b></button>)}
          </nav>
          {c.generated.mode === "live" && <p className="recorded" data-testid="live-label">Live draft by {c.generated.model}, prompt {c.generated.prompt_version}. It was written by the model from this job's notes, checklist and the photos it was shown, then checked by code. It is not approved until a supervisor approves it.</p>}
          {offline && <p className="recorded">No signal. You are reading the last copy this page loaded; changes need a connection.</p>}

          {SECTION_ORDER.map((s) => (
            <section className="edit" key={s} aria-labelledby={`sec-${s}`}>
              <h2 id={`sec-${s}`} tabIndex={-1}>{SECTION_NAMES[s]} <span className="count">{draft[s].length}</span></h2>
              {draft[s].length === 0 && <p className="none">Nothing listed.</p>}
              <ul>
                {draft[s].map((e, i) => (
                  <li key={`${s}-${i}-${draft[s].length}`}>
                    <label className="vh" htmlFor={`e-${s}-${i}`}>{SECTION_NAMES[s]}, entry {i + 1}</label>
                    <textarea id={`e-${s}-${i}`} rows={2} maxLength={400} value={e.text} disabled={!canEdit || busy} onChange={(ev) => edit(s, i, { text: ev.target.value })} />
                    <div className="row">
                      <span className="from">From <Refs refs={e.refs} /></span>
                      <label className="vh" htmlFor={`m-${s}-${i}`}>Section for entry {i + 1} of {SECTION_NAMES[s]}</label>
                      <select id={`m-${s}-${i}`} value={s} disabled={!canEdit || busy} onChange={(ev) => edit(s, i, {}, ev.target.value as Section)}>
                        {SECTION_ORDER.map((o) => <option key={o} value={o}>{SECTION_NAMES[o]}</option>)}
                      </select>
                      <button type="button" className="btn sm" disabled={!canEdit || busy} onClick={() => edit(s, i, null)}>Remove<span className="vh"> entry {i + 1} of {SECTION_NAMES[s]}</span></button>
                    </div>
                    {e.flag && <p className="flag">{e.flag}</p>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {canEdit && <AddEntry content={c} disabled={busy} add={(s, e) => setDraft((d0) => ({ ...d0!, [s]: [...d0![s], e] }))} />}

          {c.rejected.length > 0 && <section className="rejected" aria-labelledby="rej-h">
            <h2 id="rej-h">Rejected by code, not in the report</h2>
            <ul>{c.rejected.map((r, i) => <li key={i}><del>{r.text}</del> <Refs refs={r.refs} /><small className="flag">{r.reason}</small></li>)}</ul>
          </section>}

          <section aria-labelledby="ck-sum"><h2 id="ck-sum">Checklist, computed from the job</h2><ChecklistSummary c={c.checklist} /></section>

          <section aria-labelledby="src-h" className="sources">
            <h2 id="src-h">Sources this revision may cite</h2>
            <ul className="notes">{c.notes.map((n) => <li key={n.id}><span className="ref">{n.id}</span> <span className="quote">{n.text}</span></li>)}</ul>
            <ul className="notes items">{c.checklist.items.map((i) => <li key={i.n}><span className="ref">C-{String(i.n).padStart(2, "0")}</span> {i.label}{i.type === "photo" && " (photo required)"}{i.safety && <b> Safety-relevant: a claim needs a photo, not a note alone.</b>}</li>)}</ul>
            <ul className="shots">{c.photos.map((p) => <li key={p.id}><img src={`/api/photos/${p.id}/blob`} alt={`${p.id}: ${p.label}`} /><span><span className="ref">{p.id}</span> {p.label}</span></li>)}</ul>
          </section>
        </div>

        <aside className="rep-side" aria-label="Review and sign-off">
          <div className="box">
            <h2>Review</h2>
            <p role="status" className={msg?.bad ? "err" : "ok"}>{msg?.text}</p>
            {!canEdit && <p className="why">{session!.member.display_name} is a dispatcher and can read this report but not change it.</p>}
            {canEdit && !dirty && <p className="small">Nothing edited yet. Any edit is saved as a new revision; earlier revisions never change.</p>}
            {canEdit && dirty && latest.status === "approved" && <p className="why">Saving will replace the approval{latest.acknowledgement && !latest.acknowledgement.voided_at ? " and void the customer's acceptance" : ""}: both belong to revision {latest.rev} only.</p>}
            <div className="acts desk-only">{decide("side")}</div>
            {canEdit && dirty && <button type="button" className="btn sm" disabled={busy} onClick={() => setDraft(structuredClone(latest.content.sections))}>Discard edits</button>}
            {state !== "approved" && !isSup && <p className="why">Only a supervisor can approve or send back. You are {session!.member.display_name}, {role}.</p>}
            {state === "returned" && <p className="why">This revision was sent back. Edit it and save, or draft the report again from the technician screen.</p>}
          </div>

          {latest.status === "approved" && <div className="box">
            <h2>Customer copy</h2>
            <p>{latest.acknowledgement && !latest.acknowledgement.voided_at
              ? <><b>Accepted by {latest.acknowledgement.name}</b>, {fmtStamp(latest.acknowledgement.at)}, for revision {latest.rev} only.</>
              : "Not yet accepted by the customer."}</p>
            {isSup && <button type="button" className="btn cap" disabled={busy || offline}
              onClick={() => void act(async () => { const r = await api<{ path: string; expires_at: string }>(`/api/work-orders/${id}/share`, "POST", {}); setFresh(r); return "Customer link created. It shows revision " + latest.rev + " of this job and nothing else."; })}>Create customer link</button>}
            {!isSup && <p className="small">Only a supervisor can create or withdraw a customer link.</p>}
            {fresh && <p className="newlink">Shown once, valid until {fmtStamp(fresh.expires_at)}:<br /><a href={fresh.path}>Open the customer copy</a><br /><code>{location.origin}{fresh.path}</code></p>}
            {revs.data.links.length > 0 && <ul className="links">
              {revs.data.links.map((l) => <li key={l.id}>Link made {fmtStamp(l.created_at)}. {l.revoked_at ? "Withdrawn." : l.expires_at < new Date().toISOString() ? "Expired." : `Valid until ${fmtStamp(l.expires_at)}.`}
                {isSup && !l.revoked_at && <button type="button" className="btn sm" disabled={busy} onClick={() => void act(async () => { await api(`/api/share/${l.id}`, "DELETE"); setFresh(null); return "Link withdrawn. It no longer opens."; })}>Withdraw link</button>}</li>)}
            </ul>}
          </div>}

          <div className="box">
            <h2>Revisions</h2>
            <ol className="revs">
              {revs.data.revisions.map((r) => (
                <li key={r.rev}>
                  <b>Revision {r.rev}</b> <span className={`chip ${r.status === "approved" ? "s-synced" : r.status === "draft" ? "s-device" : "s-todo"}`}>{STATUS_WORD[r.status]}</span>
                  <small>{r.source === "model" ? "Report step" : r.created_by}, {fmtStamp(r.created_at)}.{r.approved_by ? ` Approved by ${r.approved_by}.` : ""}
                    {r.acknowledgement ? (r.acknowledgement.voided_at ? ` Acceptance by ${r.acknowledgement.name} voided by a later edit.` : ` Accepted by ${r.acknowledgement.name}.`) : ""}</small>
                  {r.rev !== latest.rev && <details><summary>Read revision {r.rev} as it was</summary><SectionsView sections={r.content.sections} /></details>}
                </li>
              ))}
            </ol>
          </div>
        </aside>
      </div>

      <div className="actbar" role="region" aria-label="Review state and actions" data-testid="actbar">
        <p className="st"><span className={`chip ${state === "approved" ? "s-synced" : state === "draft" ? "s-device" : state === "returned" ? "s-open" : "s-todo"}`}>Rev {latest.rev}: {STATUS_WORD[state]}</span>
          {dirty && <span> Unsaved edits.</span>}{conflicts.length > 0 && <span> Conflict on item {conflicts.join(", ")}.</span>}</p>
        <div className="acts">{decide("bar")}</div>
      </div>

      <dialog ref={backDlg} aria-labelledby="sb-t">
        <h2 id="sb-t">Send revision {latest.rev} back</h2>
        <label htmlFor="sb-note">What needs changing before you can approve it</label>
        <textarea id="sb-note" maxLength={300} value={backNote} onChange={(e) => setBackNote(e.target.value)} />
        <p className="err" role="alert">{backErr}</p>
        <div className="acts">
          <button type="button" className="btn cap" onClick={sendBack}>Send back to the technician</button>
          <button type="button" className="btn" onClick={() => backDlg.current?.close()}>Cancel</button>
        </div>
      </dialog>
    </section>
  );
}

function AddEntry({ content, add, disabled }: { content: ReportContent; add: (s: Section, e: Checked) => void; disabled: boolean }) {
  const [text, setText] = useState("");
  const [section, setSection] = useState<Section>("uncertain");
  const [refs, setRefs] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const ids = [...content.notes.map((n) => n.id), ...content.photos.map((p) => p.id), ...content.checklist.items.map((c) => `C-${String(c.n).padStart(2, "0")}`)];
  return (
    <fieldset className="add">
      <legend>Add an entry</legend>
      <label htmlFor="add-text">What to say</label>
      <textarea id="add-text" rows={2} maxLength={400} value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} />
      <label htmlFor="add-sec">Section</label>
      <select id="add-sec" value={section} disabled={disabled} onChange={(e) => setSection(e.target.value as Section)}>{SECTION_ORDER.map((o) => <option key={o} value={o}>{SECTION_NAMES[o]}</option>)}</select>
      <div className="refpick" role="group" aria-label="Which note, photo or checklist item it rests on">
        {ids.map((r) => <label key={r} className="ck"><input type="checkbox" disabled={disabled} checked={refs.includes(r)} onChange={(e) => setRefs(e.target.checked ? [...refs, r] : refs.filter((x) => x !== r))} /><span>{r}</span></label>)}
      </div>
      <button type="button" className="btn sm" disabled={disabled} onClick={() => {
        if (!text.trim()) return setErr("Write the entry first.");
        if (!refs.length) return setErr("Choose at least one note, photo or checklist item the entry rests on.");
        add(section, { text: text.trim(), refs }); setText(""); setRefs([]); setErr("");
      }}>Add entry</button>
      <p className="err" role="alert">{err}</p>
    </fieldset>
  );
}

/* ================= customer copy: public, token only ================= */
type Public =
  | { state: "in_revision"; job_id: string; expires_at: string }
  | { state: "approved"; job_id: string; expires_at: string; rev: number; content: ReportContent; approved_by: string | null; approved_at: string | null; acknowledgement: { name: string; at: string } | null };
const CUSTOMER_NAMES: Record<Section, string> = { claimed: "What was done", observed: "What the photos show", uncertain: "What we could not confirm", missing: "Not photographed" };

export function CustomerCopy({ token }: { token: string }) {
  const r = useApi<Public>(`/api/public/report/${token}`);
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null), ackH = useRef<HTMLHeadingElement>(null);

  if (r.error && !r.data) return (
    <div className="panel" role="alert">
      <h1 tabIndex={-1}>{r.error.status === 410 ? "This link no longer opens" : r.error.code === "offline" ? "No connection" : "This link is not valid"}</h1>
      <p>{r.error.message}</p>
      {r.error.code === "offline" && <button className="btn" onClick={() => void r.reload()}>Try again</button>}
    </div>
  );
  if (!r.data) return <div className="panel"><p className="loading" aria-busy="true">Loading the report</p></div>;
  if (r.data.state === "in_revision") return (
    <div className="panel">
      <p className="k">{r.data.job_id}</p>
      <h1 tabIndex={-1}>This report is being revised</h1>
      <p>The company changed the report after it was approved. The new revision will appear here once a supervisor has approved it. Nothing you accepted earlier applies to the new text.</p>
      <button className="btn" onClick={() => void r.reload()}>Check again</button>
    </div>
  );
  const d = r.data, c = d.content;
  // The pair at the top: the first photo labelled "before" and the first labelled "after". A job without both shows no pair.
  const labelled = (word: RegExp) => c.photos.find((p) => word.test(p.label));
  const before = labelled(/\bbefore\b/i), after = labelled(/\bafter\b/i);
  const pair = before && after ? [{ p: before, word: "Before" }, { p: after, word: "After" }] : [];
  const others = c.photos.filter((p) => !pair.some((x) => x.p.id === p.id));
  const accept = async () => {
    if (name.trim().length < 2) { setErr("Enter your full name."); nameRef.current?.focus(); return; }
    if (!agree) { setErr(`Tick the box to accept revision ${d.rev}.`); return; }
    setBusy(true); setErr("");
    try { await api(`/api/public/report/${token}/ack`, "POST", { rev: d.rev, name: name.trim(), accept: true }); await r.reload(); ackH.current?.focus(); }
    catch (e) { setErr((e as ApiError).message); if ((e as ApiError).status === 409) await r.reload(); }
    setBusy(false);
  };

  return (
    <article className="cust" aria-labelledby="cust-h1">
      {/* A table only so that print repeats the running heading on every page. */}
      <table className="doc" role="presentation">
        <thead><tr><td><div className="runhead" aria-hidden="true">Completion report {c.job.id} · Revision {d.rev} · {c.job.task}</div></td></tr></thead>
        <tbody>
          <tr><td>
            <header className="cust-head">
              <p className="kicker">Completion report · Revision {d.rev} · approved {d.approved_at ? fmtStamp(d.approved_at) : ""}</p>
              <h1 id="cust-h1" tabIndex={-1}>{c.job.task}</h1>
              <p className="site">{c.job.site}</p>
              <dl>
                <dt>Job number</dt><dd>{c.job.id}</dd>
                <dt>Technician</dt><dd>{c.job.technician}</dd>
                <dt>Checked by</dt><dd>{d.approved_by}, supervisor</dd>
              </dl>
            </header>
          </td></tr>
          <tr><td>
            <section className="accept" aria-labelledby="acc-h">
              <h2 id="acc-h" ref={ackH} tabIndex={-1}>{d.acknowledgement ? "Accepted" : "Your acceptance"}</h2>
              {d.acknowledgement ? <p><b>Accepted by {d.acknowledgement.name}</b> on {fmtStamp(d.acknowledgement.at)}. This acceptance is for revision {d.rev} only. If the company edits the report, a new revision is made and it will need accepting again.</p>
                : <form className="noprint" onSubmit={(e) => { e.preventDefault(); void accept(); }}>
                  <p>Read the report below. Accepting confirms you have received revision {d.rev}. It does not waive any warranty.</p>
                  <label htmlFor="ack-name">Your full name</label>
                  <input id="ack-name" ref={nameRef} type="text" autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
                  <label className="ck"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /><span>I accept revision {d.rev} of this report</span></label>
                  <button className="btn cap" type="submit" disabled={busy}>Accept revision {d.rev}</button>
                  <p className="err" role="alert">{err}</p>
                </form>}
              {!d.acknowledgement && <p className="printonly">Not yet accepted.</p>}
            </section>
          </td></tr>
          {pair.length > 0 && <tr><td>
            <section aria-labelledby="pair-h">
              <h2 id="pair-h">Before and after</h2>
              <div className="pair">
                {pair.map(({ p, word }) => <figure key={p.id}><img src={`/api/public/report/${token}/photos/${p.id}`} alt={`${word}: ${p.label}`} /><figcaption><b>{word}</b> <span className="ref">{p.id}</span> {p.label}</figcaption></figure>)}
              </div>
            </section>
          </td></tr>}
          <tr><td><div>
            {c.generated.label && <p className="recorded lead">{c.generated.label}. This is a sample with fictional people and places; pictures marked "illustrative drawing" are not photographs.</p>}
            <SectionsView sections={c.sections} names={CUSTOMER_NAMES} level={2} />
          </div></td></tr>
          <tr><td>
            <section aria-labelledby="cck-h"><h2 id="cck-h">Checklist</h2><ChecklistSummary c={c.checklist} /></section>
          </td></tr>
          {others.length > 0 && <tr><td>
            <section aria-labelledby="more-h">
              <h2 id="more-h">{pair.length ? "Other photos" : "Photos"}</h2>
              <div className="pair">{others.map((p) => <figure key={p.id}><img src={`/api/public/report/${token}/photos/${p.id}`} alt={p.label} /><figcaption><span className="ref">{p.id}</span> {p.label}</figcaption></figure>)}</div>
            </section>
          </td></tr>}
          <tr><td>
            <footer className="cust-foot">
              <p>Codes such as <span className="ref">N-02</span>, <span className="ref">P-03</span> and <span className="ref">C-04</span> name the technician's note, the photo or the checklist line each entry rests on. A photograph cannot confirm hidden fixings, safety or fire rating; anything of that kind is listed under "What we could not confirm".</p>
              {c.generated.mode === "live" && <p className="recorded">The wording of this report was drafted by an AI model ({c.generated.model}) from the technician's notes, checklist and photos, checked by code, and approved by {d.approved_by}.</p>}
              <p>Location data is removed from every photo before it leaves the technician's phone. This link shows this one job only and stops working on {fmtStamp(d.expires_at)}.</p>
              <button type="button" className="btn noprint" onClick={() => print()}>Print or save as PDF</button>
            </footer>
          </td></tr>
        </tbody>
      </table>
    </article>
  );
}
