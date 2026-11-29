"use client";
import { useState } from "react";
import { call, Feedback, useAction } from "./actions";

type Route = { inviteId: string; route: string; status: string };
const WHERE: Record<string, string> = { processed: "handled by the rules", review: "added to Replies to review", late: "added to Late replies" };

/** Simulate creator reply: posts to /api/reply, the same path real replies take. */
export function SimulateReply({ campaignId, inviteIds }: { campaignId?: number; inviteIds?: string[] }) {
  const { busy, error, note, run } = useAction();
  const [inviteId, setInviteId] = useState(inviteIds?.[0] ?? "");
  const [text, setText] = useState("");
  const examples = ["Yes, happy to do it!", "Could we do 12k?", "I'd need category exclusivity.", "Not for me, thanks.", "Please stop emailing me."];

  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault();
      run(() => call("/api/reply", { inviteId, text, campaignId }), (r) => {
        if (r.duplicate) return "Already received; ignored.";
        const routes = (r.routes as Route[]) ?? [];
        return routes.map((x) => `${x.inviteId}: ${WHERE[x.route] ?? x.route}, now ${x.status}.`).join(" ");
      });
    }}>
      <h2>Simulate a creator reply</h2>
      <p className="sub">Goes through exactly the same path as a real email reply: Agent R reads it, the rules decide.</p>
      <div className="grid2" style={{ gridTemplateColumns: "220px 1fr" }}>
        <label className="field">
          <span>Invite ID</span>
          {inviteIds?.length ? (
            <select className="input" value={inviteId} onChange={(e) => setInviteId(e.target.value)}>
              {inviteIds.map((id) => <option key={id}>{id}</option>)}
            </select>
          ) : (
            <input className="input" value={inviteId} onChange={(e) => setInviteId(e.target.value)} placeholder="INV-001" required />
          )}
        </label>
        <label className="field">
          <span>Reply text</span>
          <textarea className="input" style={{ minHeight: 88 }} value={text} onChange={(e) => setText(e.target.value)} required
            placeholder="Type what the creator wrote…" />
        </label>
      </div>
      <div className="row-actions" style={{ marginTop: 0 }}>
        {examples.map((x) => <button key={x} type="button" className="btn ghost sm" onClick={() => setText(x)}>{x}</button>)}
      </div>
      <div className="row-actions">
        <button className="btn primary" disabled={busy || !inviteId.trim() || !text.trim()}>{busy ? "Agent R is reading…" : "Send reply"}</button>
      </div>
      <Feedback error={error} note={note} />
    </form>
  );
}
