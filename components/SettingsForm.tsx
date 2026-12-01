"use client";
import { useState } from "react";
import { call, Feedback, useAction } from "./actions";

export function SettingsForm({ mode, reminderAfterMin, noResponseAfterMin, dailyCap, sentToday, capMax }:
  { mode: "auto" | "review"; reminderAfterMin: number; noResponseAfterMin: number; dailyCap: number; sentToday: number | null; capMax: number }) {
  const m = useAction();
  const w = useAction();
  const c = useAction();
  const [cap, setCap] = useState(String(dailyCap));
  const [rem, setRem] = useState(String(reminderAfterMin));
  const [nr, setNr] = useState(String(noResponseAfterMin));

  return (
    <div className="grid2">
      <section className="card shine">
        <h2>Sending mode</h2>
        <p className="sub">Auto-send: Agent R drafts, code checks, and the email goes out. Review: every email waits in the review queue for you.</p>
        <div className="switch" role="group" aria-label="Sending mode">
          {(["auto", "review"] as const).map((x) => (
            <button key={x} aria-pressed={mode === x} disabled={m.busy}
              onClick={() => m.run(() => call("/api/settings", { mode: x }), () => (x === "auto" ? "Auto-send is on." : "Review mode is on."))}>
              {x === "auto" ? "Auto-send" : "Review"}
            </button>
          ))}
        </div>
        <Feedback error={m.error} note={m.note} />
      </section>

      <form className="card" onSubmit={(e) => {
        e.preventDefault();
        w.run(() => call("/api/settings", { reminderAfterMin: Number(rem), noResponseAfterMin: Number(nr) }), () => "Wait times saved.");
      }}>
        <h2>Wait times</h2>
        <p className="sub">Counted from when each email is actually sent.</p>
        <label className="field"><span>Send one reminder after (minutes)</span>
          <input className="input" type="number" min={1} value={rem} onChange={(e) => setRem(e.target.value)} required /></label>
        <label className="field"><span>Mark as no response after (minutes)</span>
          <input className="input" type="number" min={1} value={nr} onChange={(e) => setNr(e.target.value)} required /></label>
        <button className="btn primary" disabled={w.busy}>Save wait times</button>
        <Feedback error={w.error} note={w.note} />
      </form>

      <form className="card" onSubmit={(e) => {
        e.preventDefault();
        c.run(() => call("/api/settings", { dailyCap: Number(cap) }), () => `Daily limit set to ${Number(cap)} emails.`);
      }}>
        <h2>Daily email limit</h2>
        <p className="sub">
          At most this many emails are sent per day (India time), to creators and managers together. Past it, emails are not
          sent and show as failed with the reason. Gmail allows up to {capMax.toLocaleString("en-IN")} a day.
        </p>
        <label className="field"><span>Emails per day{sentToday !== null ? ` (sent today: ${sentToday})` : ""}</span>
          <input className="input" type="number" min={1} max={capMax} step={1} value={cap} onChange={(e) => setCap(e.target.value)} required /></label>
        <button className="btn primary" disabled={c.busy}>Save daily limit</button>
        <Feedback error={c.error} note={c.note} />
      </form>
    </div>
  );
}
