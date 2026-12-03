// What a pilot customer needs that the sample does not: signing in with an invite code, and entering one work order.
import { useRef, useState, type FormEvent } from "react";
import { ApiError, api, type JobView } from "./api";
import { Gate, Link, navigate, useApp } from "./main";
import { reloadDevice } from "./sync";

export function Login() {
  const { reload } = useApp();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setMsg("");
    try {
      await api("/api/login", "POST", { workspace_id: String(f.get("workspace") ?? ""), invite_code: String(f.get("code") ?? "") });
      await reload();
      void reloadDevice();
      navigate("/work");
    } catch (err) { setMsg((err as ApiError).status === 400 ? "Enter the workspace ID and the invite code you were sent." : (err as ApiError).message); setBusy(false); }
  };
  return (
    <div className="panel wide">
      <p className="k">Pilot workspace</p>
      <h1 tabIndex={-1}>Sign in with your invite code</h1>
      <p>Pilot workspaces are set up by hand for crews trying FieldProof on their own jobs. Each person has their own code. The public sample needs no sign-in.</p>
      <form className="form" onSubmit={(e) => void send(e)}>
        <div><label htmlFor="li-ws">Workspace ID</label><input id="li-ws" name="workspace" type="text" required maxLength={64} autoComplete="username" autoCapitalize="none" spellCheck={false} /></div>
        <div><label htmlFor="li-code">Invite code</label><input id="li-code" name="code" type="password" required minLength={8} maxLength={128} autoComplete="current-password" /></div>
        <button className="btn cap" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
        <p className="err" role="alert">{msg}</p>
      </form>
      <p className="small"><Link to="/pricing">Ask about a pilot</Link> · <Link to="/work">Open the public sample instead</Link></p>
    </div>
  );
}

type Row = { label: string; type: "tick" | "photo" | "note" | "hand"; safety: boolean };
const TYPES: [Row["type"], string][] = [["tick", "Tick when done"], ["photo", "Photo required"], ["note", "Written note"], ["hand", "Handover to a named person"]];
const START: Row[] = [{ label: "", type: "photo", safety: false }, { label: "", type: "tick", safety: false }, { label: "", type: "photo", safety: false }, { label: "", type: "note", safety: false }];

// One work order with its checklist. Supervisor or dispatcher, pilot workspaces only (the server enforces both).
export function NewOrder() {
  return <Gate title="Sign in to create a work order"><NewOrderForm /></Gate>;
}
function NewOrderForm() {
  const { session, say } = useApp();
  const techs = session!.members.filter((m) => m.role === "technician");
  const [task, setTask] = useState(""), [site, setSite] = useState(""), [contact, setContact] = useState("");
  const [tech, setTech] = useState(techs[0]?.id ?? "");
  const [rows, setRows] = useState<Row[]>(START);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const taskRef = useRef<HTMLInputElement>(null);
  const allowed = session!.workspace.kind === "pilot" && session!.member.role !== "technician";
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const items = rows.map((r) => ({ ...r, label: r.label.trim() })).filter((r) => r.label);
    if (task.trim().length < 3 || site.trim().length < 3) { setMsg("Enter what the job is and where it is."); taskRef.current?.focus(); return; }
    if (!items.length) { setMsg("Add at least one checklist line."); return; }
    if (items.some((r) => r.label.length < 2)) { setMsg("Each checklist line needs at least two characters."); return; }
    setBusy(true); setMsg("");
    try {
      const d = new Date();
      const r = await api<{ job: JobView }>("/api/work-orders", "POST", { task: task.trim(), site: site.trim(), contact: contact.trim() || undefined, technician_id: tech, start_min: d.getHours() * 60 + d.getMinutes(), items });
      say(`Work order ${r.job.id} created.`);
      void reloadDevice();
      navigate("/work");
    } catch (err) { setMsg((err as ApiError).message); setBusy(false); }
  };
  if (!allowed) return (
    <div className="panel wide">
      <h1 tabIndex={-1}>Work orders are created by a supervisor</h1>
      <p>{session!.workspace.kind !== "pilot" ? "The public sample has a fixed day, so that every visitor sees the same thing. A pilot workspace starts empty and takes your own work order."
        : `${session!.member.display_name} is signed in as ${session!.member.role}. A supervisor or dispatcher creates the work order; it then appears on the technician's screen.`}</p>
      <Link className="btn" to="/work">Back to the workspace</Link>
    </div>
  );
  return (
    <form className="panel wide order" onSubmit={(e) => void send(e)} noValidate>
      <p className="k">{session!.workspace.name}</p>
      <h1 tabIndex={-1}>New work order</h1>
      <div><label htmlFor="o-task">What is the job</label><input id="o-task" ref={taskRef} type="text" maxLength={120} value={task} onChange={(e) => setTask(e.target.value)} /></div>
      <div><label htmlFor="o-site">Where</label><input id="o-site" type="text" maxLength={160} value={site} onChange={(e) => setSite(e.target.value)} /></div>
      <div><label htmlFor="o-contact">Site contact (optional)</label><input id="o-contact" type="text" maxLength={80} value={contact} onChange={(e) => setContact(e.target.value)} /></div>
      <div><label htmlFor="o-tech">Technician</label>
        <select id="o-tech" value={tech} onChange={(e) => setTech(e.target.value)}>{techs.map((t) => <option key={t.id} value={t.id}>{t.display_name}</option>)}</select></div>
      <fieldset className="lines">
        <legend>Checklist, in the order the technician will work</legend>
        <p className="small">Mark a line safety-relevant when a claim that it was done must not rest on a note alone: the report will hold such a claim as uncertain unless a photo supports it.</p>
        <ol>
          {rows.map((r, i) => (
            <li key={i}>
              <div><label htmlFor={`o-l-${i}`}>Line {i + 1}</label><input id={`o-l-${i}`} type="text" maxLength={120} value={r.label} onChange={(e) => set(i, { label: e.target.value })} /></div>
              <div><label htmlFor={`o-t-${i}`}>Kind of line {i + 1}</label>
                <select id={`o-t-${i}`} value={r.type} onChange={(e) => set(i, { type: e.target.value as Row["type"] })}>{TYPES.map(([v, w]) => <option key={v} value={v}>{w}</option>)}</select></div>
              <label className="ck"><input type="checkbox" checked={r.safety} onChange={(e) => set(i, { safety: e.target.checked })} /><span>Line {i + 1} is safety-relevant</span></label>
              <button type="button" className="btn sm" disabled={rows.length === 1} onClick={() => setRows((x) => x.filter((_, k) => k !== i))}>Remove line {i + 1}</button>
            </li>
          ))}
        </ol>
        <button type="button" className="btn sm" disabled={rows.length >= 20} onClick={() => setRows((x) => [...x, { label: "", type: "tick", safety: false }])}>Add a line</button>
        {rows.length >= 20 && <p className="small">A checklist holds at most 20 lines.</p>}
      </fieldset>
      <button className="btn cap" disabled={busy || !tech}>{busy ? "Creating" : "Create work order"}</button>
      {!tech && <p className="small">This workspace has no technician to assign the job to.</p>}
      <p className="err" role="alert">{msg}</p>
    </form>
  );
}
