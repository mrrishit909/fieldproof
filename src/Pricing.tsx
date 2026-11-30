// A price hypothesis, said as one. Nothing is on sale. The form writes to a private table and nothing reads it back.
import { useRef, useState } from "react";
import { ApiError, api } from "./api";
import { Link } from "./main";

export function Pricing() {
  const [f, setF] = useState({ email: "", organisation: "", note: "", consent: false });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const email = useRef<HTMLInputElement>(null), org = useRef<HTMLInputElement>(null), done = useRef<HTMLHeadingElement>(null);
  const submit = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) { setErr("Enter an email address we can reply to."); email.current?.focus(); return; }
    if (f.organisation.trim().length < 2) { setErr("Enter the name of your company."); org.current?.focus(); return; }
    if (!f.consent) { setErr("Tick the box so we may keep these details and reply."); return; }
    setBusy(true); setErr("");
    try {
      await api("/api/pilot-interest", "POST", { email: f.email.trim(), organisation: f.organisation.trim(), note: f.note.trim() || undefined, consent: true });
      setSent(true); requestAnimationFrame(() => done.current?.focus());
    } catch (e) { setErr((e as ApiError).code === "offline" ? "No connection. Nothing was sent. Try again." : (e as ApiError).message); }
    setBusy(false);
  };
  return (
    <section className="pricing" aria-labelledby="p-h1">
      <header className="pr-head">
        <p className="what">Planned price, not on sale</p>
        <h1 id="p-h1" tabIndex={-1}>$79 a month per crew</h1>
        <p>This is a hypothesis we want to test with a few maintenance companies. Nobody has paid it and you cannot buy it yet.</p>
      </header>
      <div className="pr-grid">
        <div className="pr-plan">
          <h2>What one crew gets</h2>
          <ul>
            <li><b>Up to five technicians</b> on their own phones, with or without signal.</li>
            <li><b>Every job that crew does:</b> checklist, photos with location data removed, notes, follow-ups.</li>
            <li><b>A supervisor seat</b> to review, send back or approve each completion report.</li>
            <li><b>A customer link per job</b> so the customer can read and accept the exact revision you approved.</li>
            <li><b>Job history kept</b> while you subscribe, with every revision as it was signed.</li>
          </ul>
          <h2>When the price goes up</h2>
          <ul>
            <li><b>A sixth technician:</b> $12 a month for each technician beyond five.</li>
            <li><b>A second crew</b> with its own supervisor is a second $79.</li>
            <li>The price does not change with the number of jobs, photos or reports.</li>
          </ul>
          <h2>Pilot offer (proposed)</h2>
          <p>One crew, 30 days, no charge and no card. We set it up with you on your own jobs. At the end you keep your reports as PDFs whether or not you continue. Places are limited because we do the setup by hand.</p>
          <p className="small">Until a pilot starts, the <Link to="/work">sample job</Link> is the whole product you can touch, and it uses fictional data.</p>
        </div>
        <div className="pr-form">
          {sent ? <>
            <h2 ref={done} tabIndex={-1}>Thank you. We have your details.</h2>
            <p>We will reply by email. Nothing else happens automatically: you are not subscribed to anything.</p>
            <Link className="btn" to="/work">Try the technician screen</Link>
          </> : <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <h2>Ask about a pilot</h2>
            <div><label htmlFor="pi-email">Work email</label><input id="pi-email" ref={email} type="text" inputMode="email" autoComplete="email" maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
            <div><label htmlFor="pi-org">Company</label><input id="pi-org" ref={org} type="text" autoComplete="organization" maxLength={120} value={f.organisation} onChange={(e) => setF({ ...f, organisation: e.target.value })} /></div>
            <div><label htmlFor="pi-note">How many technicians, and what kind of work? (optional)</label><textarea id="pi-note" maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
            <label className="ck"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} /><span>You may store these details and email me about a FieldProof pilot.</span></label>
            <button className="btn cap" type="submit" disabled={busy}>{busy ? "Sending" : "Send"}</button>
            <p className="err" role="alert">{err}</p>
            <p className="small">We keep only what you type here, privately, to reply to you. Reply to our email at any time and we delete it.</p>
          </form>}
        </div>
      </div>
    </section>
  );
}
