"use client";
import { useState } from "react";
import { call, Feedback, useAction } from "./actions";

type Email = { id: number; invite_id: string | null; kind: string; intended_to: string; subject: string; body: string };

/** One waiting email: edit and Send, or Redraft with notes. "Remember this" saves the change as a lesson. */
export function ReviewItem({ e, i }: { e: Email; i: number }) {
  const { busy, error, note, run } = useAction();
  const [body, setBody] = useState(e.body);
  const [notes, setNotes] = useState("");
  const [remember, setRemember] = useState(false);
  const [redrafting, setRedrafting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // drafts the creator is meant to answer: deleting one closes the invite as Declined
  const closesInvite = ["invite", "counter", "clarify", "decision"].includes(e.kind);

  return (
    <article id={`email-${e.id}`} className="card anchor" style={{ animation: "rise 520ms var(--ease) both", animationDelay: `${i * 50}ms` }}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <span className="chip pending_review">{e.kind.replace("_", " ")}</span>
        <h2 style={{ margin: 0, fontSize: 17 }}>{e.subject}</h2>
      </div>
      <p className="sub" style={{ marginBottom: 12 }}>To {e.intended_to}</p>

      <label className="field">
        <span>Email</span>
        <textarea className="input" style={{ minHeight: 260 }} value={body} onChange={(x) => setBody(x.target.value)} />
        <div className="hint">You can change the wording. Keep the invite ID and fee lines as they are.</div>
      </label>

      {redrafting && (
        <label className="field">
          <span>What should Agent R change?</span>
          <input className="input" value={notes} onChange={(x) => setNotes(x.target.value)}
            placeholder="e.g. shorter and warmer, mention we love their skincare routines" />
          <div className="hint">Notes change wording only. Fees, limits, rules and the subject stay fixed.</div>
        </label>
      )}

      <div className="row-actions">
        <button className="btn primary" disabled={busy}
          onClick={() => run(() => call(`/api/review/${e.id}/send`, { body, remember }), (r) => r.lesson ? `Sent. Lesson saved: “${r.lesson}”` : "Sent.")}>
          Send
        </button>
        {redrafting ? (
          <button className="btn" disabled={busy || !notes.trim()}
            onClick={() => run(() => call(`/api/review/${e.id}/redraft`, { notes, remember }), (r) => {
              setBody(String(r.body ?? body)); setNotes("");
              return r.lesson ? `Redrafted. Lesson saved: “${r.lesson}”` : "Redrafted. Check it, then Send.";
            })}>
            {busy ? "Agent R is rewriting…" : "Redraft"}
          </button>
        ) : (
          <button className="btn" onClick={() => setRedrafting(true)}>Redraft with notes</button>
        )}
        <label className="check"><input type="checkbox" checked={remember} onChange={(x) => setRemember(x.target.checked)} /> Remember this</label>
        {!deleting && <button className="btn ghost danger-text" style={{ marginLeft: "auto" }} onClick={() => setDeleting(true)}>Delete, don&apos;t send</button>}
      </div>
      {deleting && (
        <div className="alert err toast" role="alertdialog" aria-label="Delete this draft?">
          <strong>Delete this draft?</strong> It won&apos;t be sent and stays in the Outbox marked &ldquo;Not sent&rdquo;.{" "}
          {closesInvite
            ? <>The creator can&apos;t reply to an email they never got, so <b>{e.invite_id?.split(",").join(" and ")} will be closed as Declined</b>.</>
            : <>The invite&apos;s status stays as it is.</>}
          <div className="row-actions">
            <button className="btn danger" disabled={busy}
              onClick={() => run(() => call(`/api/review/${e.id}/discard`), (r) => {
                const closed = (r.closed as string[]) ?? [];
                return closed.length ? `Deleted. ${closed.join(", ")} closed as Declined.` : "Deleted. Nothing was sent.";
              })}>
              Yes, delete it
            </button>
            <button className="btn ghost" onClick={() => setDeleting(false)}>Keep it</button>
          </div>
        </div>
      )}
      <Feedback error={error} note={note} />
    </article>
  );
}
