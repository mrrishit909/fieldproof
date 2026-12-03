// One screen, two compositions. Phone and tablet: the technician's day with the current job on top.
// Desktop: the dispatcher's schedule (technicians against hours), the job ledger, and the phone as a live panel.
import { useEffect, useMemo, useRef, useState } from "react";
import { hhmm, plural, type Order } from "./api";
import { Device } from "./Device";
import { Gate, Link, useApp } from "./main";
import { initDevice, reloadDevice, useDevice, waiting } from "./sync";

const BLK: Record<string, string> = { "On site": "on", Scheduled: "sch", "Follow-up raised": "fu" };
const CHIP: Record<string, string> = { "Follow-up raised": "s-open", "On site": "s-synced", Scheduled: "s-todo" };

export function Work() {
  const { session, start } = useApp();
  const [out, setOut] = useState<{ lost: number; pilot: boolean } | null>(null);
  const outH = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (out) outH.current?.focus(); }, [out]);
  if (out) return (
    <div className="panel">
      <h1 ref={outH} tabIndex={-1}>Signed out</h1>
      <p>{out.lost ? `This phone was cleared. ${plural(out.lost, "item")} that had not synchronized ${out.lost === 1 ? "was" : "were"} discarded.` : "This phone was cleared. Everything had already synchronized."}</p>
      {out.pilot ? <a className="btn blue" href="/login">Sign in again</a>
        : <button className="btn blue" type="button" onClick={async () => { if (await start()) { setOut(null); void reloadDevice(); } }}>Sign in again (restarts the sample)</button>}
    </div>
  );
  return <Gate title="Open today's jobs">{session && <Workspace onSignedOut={(lost) => setOut({ lost, pilot: session.workspace.kind === "pilot" })} />}</Gate>;
}

const today = () => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

function Workspace({ onSignedOut }: { onSignedOut: (lost: number) => void }) {
  const { session, say } = useApp();
  const d = useDevice();
  useEffect(() => { void initDevice(); }, []);
  const [picked, setPicked] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const rows = useRef<HTMLTableSectionElement>(null);

  const orders = d.day?.orders ?? [], day = d.day?.day;
  const techs = useMemo(() => [...new Map(orders.map((o) => [o.technician_id, o.technician])).entries()].sort(([a], [b]) => a.localeCompare(b)), [orders]);
  // "Your day": the signed-in technician's jobs. In the sample a supervisor looks over Imre's shoulder; in a pilot they see every job.
  const mine = session!.member.role === "technician" ? orders.filter((o) => o.technician_id === session!.member.id)
    : session!.workspace.kind === "pilot" ? orders : orders.filter((o) => o.technician_id === "t0");
  const pending = waiting(d.items).length;
  const shown = orders.filter((o) => (!status || o.status === status) && (!q.trim() || `${o.id} ${o.task} ${o.site} ${o.technician} ${o.contact ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())));
  const pct = (min: number) => (day ? `${(((min - day.start_min) / (day.end_min - day.start_min)) * 100).toFixed(3)}%` : "0%");
  const pick = (o: Order) => {
    setPicked(o.id); setQ(""); setStatus("");
    say(`${o.id} selected. ${o.task}, ${o.technician}, ${o.status}.`);
    requestAnimationFrame(() => rows.current?.querySelector(`[data-id="${o.id}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  const sel = orders.find((o) => o.id === picked);
  const done = mine.filter((o) => o.status === "Report approved" || o.status === "Awaiting review").length, onSite = mine.filter((o) => o.status === "On site").length;

  return (
    <section id="workspace" aria-labelledby="w-h1">
      <div className="wrap">
        <header className="ws-head">
          <h1 id="w-h1" tabIndex={-1}><span className="mob">Today, {plural(mine.length, "job")}</span><span className="desk">Dispatch, {day?.sample === false ? today() : "Sunday 29 November"}</span></h1>
          <p className="mob">{day?.sample === false ? today() : "Sun 29 Nov"}. {done} done, {onSite} on site, {mine.length - done - onSite} to go.</p>
          <p className="desk">{plural(orders.length, "job")}, {plural(techs.length, "technician")}. {pending ? `This phone holds ${plural(pending, "item")} the office has not received.` : "Nothing is waiting on this device."}</p>
          {session!.workspace.kind === "pilot" && session!.member.role !== "technician" && <Link className="btn sm cap" to="/orders/new">Create a work order</Link>}
        </header>

        {day && <div className="board" role="group" aria-label={`Schedule by technician, ${hhmm(day.start_min)} to ${hhmm(day.end_min)}`}>
          <div className="gantt">
            <div className="corner">Technician</div>
            <div className="hrs" aria-hidden="true">
              {Array.from({ length: (day.end_min - day.start_min) / 60 }, (_, i) => day.start_min + i * 60).map((m) => <span key={m} style={{ left: pct(m) }}>{hhmm(m)}</span>)}
            </div>
            {techs.map(([id, name]) => (
              <div className="lane" key={id}>
                <div className="tech">{name}</div>
                <div className="trk">
                  {day.now_min != null && <span className="now" style={{ left: pct(day.now_min) }} />}
                  {orders.filter((o) => o.technician_id === id).map((o) => (
                    <button type="button" key={o.id} className={`blk ${BLK[o.status] ?? ""}`} aria-pressed={picked === o.id} onClick={() => pick(o)}
                      style={{ left: pct(o.start_min), width: `calc(${pct(o.end_min - o.start_min + day.start_min)} - 4px)` }}
                      aria-label={`${o.id}, ${o.task}, ${o.technician}, ${hhmm(o.start_min)} to ${hhmm(o.end_min)}, ${o.status}`}>{o.id}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="legend">
            <span><i />Report done</span><span><i className="on" />On site</span><span><i className="sch" />Scheduled</span><span><i className="fu" />Follow-up raised</span>{day.now_min != null && <span><i className="nw" />Now, {hhmm(day.now_min)} (sample day)</span>}
            <span className="picked">{sel ? `${sel.id}: ${sel.status}, ${hhmm(sel.start_min)} to ${hhmm(sel.end_min)}` : "Select a job to find it in the list."}</span>
          </div>
        </div>}

        <div className="lower">
          <div className="ledger">
            <div className="filters">
              <div><label htmlFor="q">Find a job, site or person</label><input type="search" id="q" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} /></div>
              <div><label htmlFor="fs">Status</label>
                <select id="fs" value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">All statuses</option>
                  {[...new Set(orders.map((o) => o.status))].map((s) => <option key={s}>{s}</option>)}
                </select></div>
              <p className="shown" role="status">Showing {shown.length} of {plural(orders.length, "job")}{(q || status) && <> <button type="button" className="lnk" onClick={() => { setQ(""); setStatus(""); }}>Clear filters</button></>}</p>
            </div>
            <div className="tablewrap">
              <table>
                <caption className="vh">All jobs today. Select a job to highlight it in the schedule.</caption>
                <thead><tr><th scope="col">Job</th><th scope="col">Window</th><th scope="col">Site and work</th><th scope="col">Technician</th><th scope="col">Status</th></tr></thead>
                <tbody ref={rows}>
                  {shown.map((o) => (
                    <tr key={o.id} data-id={o.id} className={`${picked === o.id ? "sel" : ""} ${o.live ? "live" : ""}`} onClick={() => setPicked(o.id)}>
                      <td className="jid"><button type="button" aria-pressed={picked === o.id} onClick={() => setPicked(o.id)}><span className="vh">Select </span>{o.id}</button></td>
                      <td className="win">{hhmm(o.start_min)} to {hhmm(o.end_min)}</td>
                      <td><b>{o.task}</b><small>{o.site}</small><small>Contact: {o.contact ?? <span className="miss">not recorded</span>}</small><small className="tech-inline">Technician: {o.technician}</small></td>
                      <td>{o.technician}</td>
                      <td><span className={`chip ${CHIP[o.status] ?? ""}`}>{o.status}</span>
                        {o.live && <small>{pending ? `Saved on device: ${pending} waiting` : `Office has ${plural(o.office_actions ?? 0, "action")}`}</small>}</td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={5}>{orders.length ? `No job matches. Clear the filters to see all ${orders.length}.` : "No work orders yet."}</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <Device session={session!} onSignedOut={onSignedOut} />
        </div>

        <div className="mine">
          <h2>Rest of your day</h2>
          <ul>
            {[...mine.filter((o) => o.status === "Scheduled"), ...mine.filter((o) => o.status !== "Scheduled")].filter((o) => !o.live).map((o) => (
              <li key={o.id}>
                <span className="id">{o.id}</span>
                <span className="t">{hhmm(o.start_min)} to {hhmm(o.end_min)} <span className={`chip ${o.status === "Scheduled" ? "s-todo" : ""}`}>{o.status === "Scheduled" ? "To go" : "Done"}</span></span>
                <span />
                <span className="d"><b>{o.task}</b>{o.site}. Contact: {o.contact ?? <span className="miss">not recorded</span>}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
