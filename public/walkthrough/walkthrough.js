// FieldProof walkthrough. A simulation of the product's rules that runs entirely in this page: no requests, no storage.
"use strict";
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var ACTIONS = [
    { key: "tick", label: "Tick: old lever set removed, new set fitted", ref: null },
    { key: "p2", label: "Photo P-02: after, corridor side", ref: "P-02" },
    { key: "p3", label: "Photo P-03: after, latch edge", ref: "P-03" },
    { key: "n2", label: "Note N-02: \"New latch and lever set fitted. Door latches by itself.\"", ref: "N-02" },
    { key: "keys", label: "Key handover: received by M. Oyelaran-Hughes", ref: null },
  ];
  var DRAFT = [
    { sec: "Claimed work", text: "New latch and lever set fitted.", refs: ["N-02"] },
    { sec: "Observed evidence", text: "After fitting, the lever sits level.", refs: ["P-02"] },
    { sec: "Observed evidence", text: "The latch faceplate sits flush with the door edge.", refs: ["P-03"] },
    { sec: "Observed evidence", text: "The new lock case is fire rated and safely fixed inside the door.", refs: ["P-02"], certifies: true },
    { sec: "Observed evidence", text: "The strike plate is aligned on the frame.", refs: ["P-09"] },
  ];
  var s;
  function fresh() { s = { signal: true, seq: 0, phone: [], office: [], repeats: 0, approved: false, accepted: false, rev: 1, voided: false }; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function say(m) { $("live").textContent = ""; setTimeout(function () { $("live").textContent = m; }, 30); }
  function waiting() { return s.phone.filter(function (a) { return !a.synced; }); }
  // The office keeps one copy per mutation ID. A second arrival of the same ID is counted and ignored.
  function officeReceive(a) { if (s.office.some(function (o) { return o.id === a.id; })) s.repeats++; else s.office.push(a); }
  function sync() { if (!s.signal) return; waiting().forEach(function (a) { officeReceive(a); a.synced = true; }); }
  function has(ref) { return ref === "N-01" || ref === "P-01" || s.office.some(function (o) { return o.ref === ref; }); }
  function verdict(d) {
    var missing = d.refs.filter(function (r) { return !has(r); });
    if (missing.length) return { cls: "rejected", word: "Rejected", why: "Cites " + missing.join(", ") + ", which the office does not have." };
    if (d.certifies) return { cls: "moved", word: "Moved to uncertain", why: "A photo cannot certify hidden repair quality or safety." };
    return { cls: "ok", word: "Stands", why: "" };
  }
  function blocker() {
    var left = ACTIONS.filter(function (a) { return !s.office.some(function (o) { return o.key === a.key; }); });
    if (left.length) return left.length + " of 5 checklist actions have not reached the office yet. The report waits for them.";
    return "";
  }
  function render() {
    $("signal").setAttribute("aria-checked", String(s.signal));
    var w = waiting().length, b = $("banner");
    b.className = "banner " + (w ? "device" : "synced");
    b.textContent = w ? "Saved on this device. " + w + (w === 1 ? " item" : " items") + " waiting." + (s.signal ? "" : " No signal.") : "Synchronized. 0 items waiting.";
    var cap = $("capture"); cap.replaceChildren();
    ACTIONS.forEach(function (a) {
      var done = s.phone.some(function (p) { return p.key === a.key; });
      var btn = el("button", "btn" + (done ? "" : " cap"), done ? "Recorded: " + a.label : "Record: " + a.label);
      btn.type = "button"; btn.disabled = done;
      btn.addEventListener("click", function () {
        s.phone.push({ id: "m-" + String(++s.seq).padStart(3, "0"), key: a.key, label: a.label, ref: a.ref, synced: false });
        sync(); render(); say(a.label + ". " + (s.signal ? "Synchronized." : "Saved on this device, waiting for signal."));
      });
      cap.appendChild(btn);
    });
    var ph = $("phone"); ph.replaceChildren();
    s.phone.forEach(function (a) { var li = el("li"); li.append(el("span", "ref", a.id), el("span", "t", a.label), el("span", "chip " + (a.synced ? "synced" : "device"), a.synced ? "Synchronized" : "Saved on this device")); ph.appendChild(li); });
    var of = $("office"); of.replaceChildren();
    s.office.forEach(function (a) { var li = el("li"); li.append(el("span", "ref", a.id), el("span", "t", a.label), el("span", "chip synced", "Recorded once")); of.appendChild(li); });
    $("repeats").textContent = "Office has " + s.office.length + (s.office.length === 1 ? " action" : " actions") + ". Repeat sends ignored: " + s.repeats + ".";
    $("resend").disabled = !s.signal || !s.phone.length;
    var dr = $("draft"); dr.replaceChildren();
    DRAFT.forEach(function (d) {
      var v = verdict(d), li = el("li");
      li.append(el("span", "chip", d.sec), el("span", "t", d.text));
      d.refs.forEach(function (r) { li.appendChild(el("span", "ref", r)); });
      li.appendChild(el("span", "chip " + v.cls, v.word));
      if (v.why) li.appendChild(el("span", "verdict", v.why));
      dr.appendChild(li);
    });
    var why = blocker();
    $("why").textContent = s.approved ? "" : why || "Every action is at the office. The supervisor can approve.";
    $("approve").textContent = "Supervisor: approve revision " + s.rev;
    $("approve").disabled = !!why || s.approved;
    $("accept").disabled = !s.approved || s.accepted;
    $("edit").disabled = !s.approved;
    $("record").textContent = s.approved
      ? "Revision " + s.rev + " approved by the supervisor. " + (s.accepted ? "Accepted by the customer, for revision " + s.rev + " only." : "Not yet accepted by the customer.")
      : s.voided ? "Revision " + s.rev + " is a new draft. Revision " + (s.rev - 1) + " is kept unchanged, its approval is superseded and the customer's acceptance of it no longer applies." : "";
  }
  $("signal").addEventListener("click", function () { s.signal = !s.signal; sync(); render(); say(s.signal ? "Signal back. Everything waiting was sent." : "No signal. New work stays on the phone."); });
  $("resend").addEventListener("click", function () { s.phone.forEach(officeReceive); render(); say("Sent again. The office ignored " + s.phone.length + " repeats and still has one copy of each."); });
  $("approve").addEventListener("click", function () { s.approved = true; s.voided = false; render(); say("Revision " + s.rev + " approved."); $("accept").focus(); });
  $("accept").addEventListener("click", function () { s.accepted = true; render(); say("Accepted for revision " + s.rev + " only."); $("edit").focus(); });
  $("edit").addEventListener("click", function () { s.rev++; s.approved = false; s.accepted = false; s.voided = true; render(); say("Edit saved as revision " + s.rev + ". The earlier acceptance no longer applies."); $("approve").focus(); });
  $("reset").addEventListener("click", function () { fresh(); render(); say("Started again."); $("signal").focus(); });
  fresh(); render();
})();
