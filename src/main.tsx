// App shell: tiny history router, session, live region. No router or state library.
import { StrictMode, createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { ApiError, api, useApi, type SessionInfo } from "./api";
import { Landing } from "./Landing";
import { Login, NewOrder } from "./Pilot";
import { Pricing } from "./Pricing";
import { Work } from "./Work";
import { CustomerCopy, Report } from "./Report";
import { clearDevice } from "./sync";

/* ---------- routing ---------- */
const listen = (f: () => void) => { addEventListener("popstate", f); return () => removeEventListener("popstate", f); };
export const useUrl = () => new URL(useSyncExternalStore(listen, () => location.pathname + location.search), location.origin);
export function navigate(to: string, replace = false) {
  if (to === location.pathname + location.search) return;
  history[replace ? "replaceState" : "pushState"](null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
}
export function Link({ to, children, ...rest }: { to: string; children: ReactNode; className?: string; "aria-current"?: "page" }) {
  const go = (e: MouseEvent) => { if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate(to); };
  return <a href={to} onClick={go} {...rest}>{children}</a>;
}

/* ---------- session and announcements ---------- */
type Ctx = { session: SessionInfo | null; offline: boolean; loading: boolean; error: ApiError | null; reload: () => Promise<void>; start: () => Promise<boolean>; actAs: (member: string) => Promise<void>; say: (msg: string) => void };
const AppCtx = createContext<Ctx>(null as never);
export const useApp = () => useContext(AppCtx);

const cached = (): SessionInfo | null => { try { return JSON.parse(localStorage.getItem("fp.session") ?? "null") as SessionInfo | null; } catch { return null; } };
const NAV = [["/", "Sample"], ["/work", "Workspace"], ["/report", "Report"], ["/pricing", "Pricing"]] as const;
const TITLES: Record<string, string> = { "/": "FieldProof: finish the job before you leave the site", "/work": "Today's jobs and dispatch · FieldProof", "/pricing": "Pricing (planned, not on sale) · FieldProof",
  "/report": "Completion report · FieldProof", "/login": "Pilot sign-in · FieldProof", "/orders/new": "New work order · FieldProof" };
// /report opens the current job's report; /report/FP-1234 opens one by number.
const reportId = (path: string) => /^\/report\/(FP-\d{1,6})$/.exec(path)?.[1] ?? null;

function App() {
  const url = useUrl(), path = url.pathname;
  const isCustomer = path.startsWith("/r/");
  // The marketing pages and the customer copy ask nothing about a session: a first visit makes no failed request.
  const s = useApi<SessionInfo>(isCustomer || path === "/" || path === "/pricing" ? null : "/api/session");
  const pilot = s.data?.workspace.kind === "pilot";
  const [live, setLive] = useState("");
  const [busy, setBusy] = useState(false);
  const [topMsg, setTopMsg] = useState("");
  const say = useCallback((msg: string) => { setLive(""); requestAnimationFrame(() => setLive(msg)); }, []);
  // With no signal the phone keeps working from the session it last saw. The server still checks every request.
  const offline = s.error?.code === "offline";
  const session = s.data ?? (offline ? cached() : null);
  // When the signal returns (really, or the simulation is switched off) the session is checked again.
  useEffect(() => { const f = () => void s.reload(); addEventListener("online", f); addEventListener("fp-signal", f); return () => { removeEventListener("online", f); removeEventListener("fp-signal", f); }; }, [s.reload]);
  useEffect(() => { if (s.data) try { localStorage.setItem("fp.session", JSON.stringify(s.data)); } catch { /* private mode */ } }, [s.data]);

  const start = useCallback(async () => {
    try { await api("/api/demo/start", "POST", {}); await s.reload(); return true; }
    catch (e) { say((e as ApiError).message); return false; }
  }, [s.reload, say]);
  const actAs = useCallback(async (member: string) => {
    setBusy(true);
    try { await api("/api/demo/actor", "POST", { member_id: member }); location.reload(); }
    catch (e) { setTopMsg((e as ApiError).message); say((e as ApiError).message); setBusy(false); }
  }, [say]);
  const reset = async () => {
    setBusy(true);
    try {
      await api("/api/demo/reset", "POST");
      await clearDevice();   // the phone's queue belongs to the day that was just replaced
      location.reload();
    } catch (e) { setTopMsg((e as ApiError).message); say((e as ApiError).message); setBusy(false); }
  };

  // A second device opens /work?join=CODE once, and joins the first device's sample workspace.
  const join = url.searchParams.get("join");
  useEffect(() => {
    if (!join) return;
    void api("/api/demo/join", "POST", { code: join }).then(() => say("This device joined the sample job."), (e: ApiError) => { setTopMsg(e.message); say(e.message); })
      .finally(() => { navigate("/work", true); void s.reload(); });
  }, [join]);   // eslint-disable-line react-hooks/exhaustive-deps

  const known = path in TITLES || isCustomer || !!reportId(path);
  // Sign-out from the footer (supervisor or dispatcher). A technician signs out on the phone screen, which guards unsent work.
  const signOut = async () => {
    setBusy(true);
    await clearDevice();
    try { await api("/api/session/end", "POST"); } catch { /* the cookie expires on its own */ }
    location.assign("/login");
  };
  const first = useRef(true);
  useEffect(() => {
    document.title = TITLES[path] ?? (isCustomer ? "Your completion report · FieldProof" : reportId(path) ? `Completion report ${reportId(path)} · FieldProof` : "Page not found · FieldProof");
    if (first.current) { first.current = false; return; }
    scrollTo(0, 0);
    document.querySelector<HTMLElement>("main h1")?.focus();
  }, [path, isCustomer]);

  const ctx: Ctx = { session, offline, loading: s.loading, error: s.error && s.error.status !== 401 && !offline ? s.error : null, reload: s.reload, start, actAs, say };
  return (
    <AppCtx.Provider value={ctx}>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <div className="in">
          {isCustomer ? <span className="brand">FIELD<i>PROOF</i></span> : <Link className="brand" to="/">FIELD<i>PROOF</i></Link>}
          {!isCustomer && <nav aria-label="Main">
            {NAV.map(([to, label]) => <Link key={to} to={to} className={to === "/" ? "wide" : undefined} aria-current={path === to || (to === "/report" && !!reportId(path)) ? "page" : undefined}>{label}</Link>)}
          </nav>}
        </div>
      </header>
      <main id="main">
        {path === "/" ? <Landing />
          : path === "/work" ? <Work />
          : path === "/pricing" ? <Pricing />
          : path === "/report" || reportId(path) ? <Report id={reportId(path)} />
          : path === "/login" ? <Login />
          : path === "/orders/new" ? <NewOrder />
          : isCustomer ? <CustomerCopy token={path.slice(3)} />
          : <NotFound />}
      </main>
      {!isCustomer && (
        <footer className="foot">
          <div className="in">
            {pilot ? <p data-testid="pilot-foot"><b>Pilot workspace: {session!.workspace.name}.</b> Signed in as {session!.member.display_name}, {session!.member.role}. This is your own data, not the sample.
              {session!.member.role !== "technician" && <> <button className="btn sm" disabled={busy} onClick={() => void signOut()}>Sign out</button></>}</p>
              : <p><b>Everything here is fictional.</b> The people, sites and jobs are invented, and the pictures are illustrative drawings, not photographs. No customer has used FieldProof yet. <a href="/login">Pilot sign-in</a></p>}
            {session && known && !pilot && (
              <div className="sample" role="group" aria-label="Sample controls">
                <label htmlFor="actor">Acting as</label>
                <select id="actor" value={session.member.id} disabled={busy || offline} onChange={(e) => void actAs(e.target.value)}>
                  {session.members.map((m) => <option key={m.id} value={m.id}>{m.display_name} ({m.role})</option>)}
                </select>
                <button className="btn sm" disabled={busy || offline} onClick={() => void reset()}>Reset sample</button>
                <span className="note">{offline ? "No signal: switching and reset need a connection." : "Reset restores the starting day and clears this device."}</span>
                {topMsg && <span role="alert">{topMsg}</span>}
              </div>
            )}
          </div>
        </footer>
      )}
      <p className="vh" role="status" aria-live="polite">{live}</p>
    </AppCtx.Provider>
  );
}

// Workspace screens need a session. Without one the visitor gets a single explicit start control: nothing is created on page load.
export function Gate({ children, title = "Open the sample job" }: { children: ReactNode; title?: string }) {
  const { session, offline, loading, error, reload, start } = useApp();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  if (session) return <>{children}</>;
  if (loading) return <div className="panel"><p className="loading" aria-busy="true">Loading the workspace</p></div>;
  if (error) return <Failure error={error} retry={reload} />;
  return (
    <div className="panel">
      <p className="k">Sample workspace</p>
      <h1 tabIndex={-1}>{title}</h1>
      {offline
        ? <p>There is no signal and this device has no saved session. Connect once to open today's jobs; after that they stay on the device.</p>
        : <p>You get your own disposable copy of a fictional crew's day, with one job on site: a door hardware replacement. No sign-up. It is removed after 24 hours and you can reset it at any time.</p>}
      <button className="btn cap" disabled={busy || offline} onClick={async () => { setBusy(true); setMsg(""); if (!(await start())) { setMsg("The sample could not be started. Try again."); setBusy(false); } }}>
        {busy ? "Starting the sample" : "Start the sample"}
      </button>
      {offline && <button className="btn" onClick={() => void reload()}>Try again</button>}
      <p className="err" role="alert">{msg}</p>
      <p className="small">In a pilot? <a href="/login">Sign in with your invite code</a>.</p>
    </div>
  );
}

export function Failure({ error, retry }: { error: ApiError; retry: () => unknown }) {
  return (
    <div className="panel" role="alert">
      <h2>This did not load</h2>
      <p>{error.message}</p>
      <button className="btn" onClick={() => void retry()}>Try again</button>
    </div>
  );
}

function NotFound() {
  return (
    <div className="panel">
      <p className="k">404</p>
      <h1 tabIndex={-1}>There is no page here</h1>
      <p>The address may be mistyped, or the link may be from an older sample.</p>
      <Link className="btn" to="/">Go to the sample record</Link>
    </div>
  );
}

// The service worker caches the app shell so the phone opens with no signal. Not in dev builds.
if ("serviceWorker" in navigator && import.meta.env.PROD) addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined));
// A sign-out made with no signal could not end the server session then. Finish it now.
try { if (localStorage.getItem("fpx.endsession")) void api("/api/session/end", "POST").then(() => localStorage.removeItem("fpx.endsession"), () => undefined); } catch { /* private mode */ }

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
