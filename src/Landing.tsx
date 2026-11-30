// The landing page is the artefact: one completion record with a before and after pair. The pitch sits beside it.
import { useState } from "react";
import { Drawing } from "./Drawing";
import { Link } from "./main";

const Ref = ({ id, unc }: { id: string; unc?: boolean }) => <span className={unc ? "ref unc" : "ref"}>{id}</span>;

export function Landing() {
  const [cut, setCut] = useState(50);
  return (
    <section id="landing" aria-labelledby="l-h1">
      <div className="wrap">
        <div className="pitch ph">
          <h1 id="l-h1" tabIndex={-1}>Finish the job before you leave the site.</h1>
          <Link className="btn cap mob" to="/work">Try the technician screen</Link>
        </div>
        <div className="pitch pr">
          <p>This is a sample completion record for one door. A technician builds it on a phone with no signal, a supervisor checks it, and the customer accepts one exact revision.</p>
          <p className="more">Each line says where it came from: a note or a photo. Anything a photo cannot show is listed as uncertain, not claimed.</p>
          <Link className="btn cap desk" to="/work">Try the technician screen</Link>
          <p className="small"><a href="/walkthrough/">Two-minute walkthrough, no sign-in</a> · <Link to="/pricing">Planned pricing</Link></p>
          <div className="price">
            <b>$79 a month</b>
            One crew, up to five technicians. $12 for each extra technician. Planned price, not yet on sale.
          </div>
          <ul className="states" aria-label="What the save states mean">
            <li><span className="chip s-device">Saved on this device</span><span>Safe on the phone. The office cannot see it yet.</span></li>
            <li><span className="chip s-synced">Synchronized</span><span>The office has it, recorded once.</span></li>
            <li><span className="chip s-failed">Sync failed</span><span>Still on the phone. Retry that one item.</span></li>
          </ul>
          <p className="more small">On iPhone, FieldProof synchronizes while it is open, not in the background. Add it to the Home Screen so the phone keeps unsent photos.</p>
        </div>

        <article className="record" aria-labelledby="r-id">
          <header className="rec-head">
            <div>
              <p className="what">Sample completion record</p>
              <p className="id" id="r-id">FP-2262</p>
            </div>
            <dl>
              <dt>Work</dt><dd>Door hardware replacement, door D-14</dd>
              <dt>Site</dt><dd>Wexcombe Court Sheltered Housing, Block C</dd>
              <dt>Technician</dt><dd>Imre Vasquez-Lindqvist</dd>
              <dt>Reviewed by</dt><dd>Odalys Brennan-Whitcombe, supervisor</dd>
            </dl>
            <span className="chip rev">Revision 2, approved 29 Nov 2026</span>
          </header>

          <div className="cmp-wrap">
            <div>
              <div className="cmp" style={{ "--cut": `${100 - cut}%` } as React.CSSProperties}>
                <div><Drawing kind="before" /></div>
                <div className="aft"><Drawing kind="after" /></div>
                <span className="bar" aria-hidden="true" />
                <span className="chip tag b">Before</span>
                <span className="chip tag a s-synced">After</span>
              </div>
              <div className="cmp-ctl">
                <label htmlFor="cut">Slide to compare before and after</label>
                <input type="range" id="cut" min={0} max={100} value={cut} onChange={(e) => setCut(Number(e.target.value))}
                  aria-valuetext={cut === 0 ? "Before only" : cut === 100 ? "After only" : `${cut} percent after`} />
              </div>
            </div>
            <div className="cmp-side">
              <div className="caps">
                <p><b>Before</b> <Ref id="P-01" /><br />09:42. Lever droops, one fixing screw missing, backplate worn.</p>
                <p><b>After</b> <Ref id="P-03" /><br />11:18. New lever set and backplate fitted, lever sits level.</p>
              </div>
              <p className="illus">Illustrative drawings, not photographs. A real record shows the technician's own photos with location data removed.</p>
            </div>
          </div>

          <div className="find">
            <section>
              <h2>Work the technician reports</h2>
              <ul>
                <li>Old lever set and latch removed. <Ref id="N-01" /></li>
                <li>New latch, lever set and strike plate fitted. <Ref id="N-01" /></li>
                <li>Two keys handed to the site contact. <Ref id="N-01" /></li>
              </ul>
            </section>
            <section>
              <h2>What the photos show</h2>
              <ul>
                <li>Lever level after fitting, drooping before. <Ref id="P-01" /> <Ref id="P-03" /></li>
                <li>Latch faceplate flush with the door edge. <Ref id="P-04" /></li>
              </ul>
            </section>
            <section>
              <h2>Uncertain</h2>
              <ul>
                <li><Ref id="No photo" unc /> Whether the door latches by itself when released. Reported in the note only. <Ref id="N-01" /></li>
                <li>A photo cannot confirm hidden fixings or fire rating.</li>
              </ul>
            </section>
            <section>
              <h2>Checklist</h2>
              <ul>
                <li>8 of 8 items done. 0 left open.</li>
                <li>Hinge-side photo: not required for this job type.</li>
              </ul>
            </section>
          </div>

          <footer className="ack">
            <strong>Accepted by Marguerite Oyelaran-Hughes, facilities coordinator</strong>
            For revision 2 only, 29 Nov 2026 at 12:06. Any later edit creates revision 3 and this acceptance no longer applies.
          </footer>
        </article>
      </div>
    </section>
  );
}
