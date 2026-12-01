"use client";
import { useState } from "react";
import { call, Feedback, useAction } from "./actions";

/** Escalation decision: Approve request / Refuse request / Write my own reply (PROMPT.md 5.1). */
export function EscalationDecision({ campaignId, inviteId, request, note, outcome }: {
  campaignId: number; inviteId: string; request?: string; note?: string;
  outcome?: { asked: string[]; approve: string; refuse: string; isQuestion?: boolean };
}) {
  const { busy, error, note: done, run } = useAction();
  const isQuestion = !!outcome?.isQuestion; // a question the brief can't answer: only your own answer applies
  const [own, setOwn] = useState(isQuestion);
  const [text, setText] = useState("");
  const url = `/api/campaigns/${campaignId}/invites/${encodeURIComponent(inviteId)}/decision`;
  const decide = (decision: string, t?: string) =>
    run(() => call(url, { decision, text: t }), () => "Reply drafted. The invite is open again and waits for the creator.");

  return (
    <div className="escalation" style={{ gridColumn: "1 / -1", padding: "4px 0 14px" }}>
      {(note || request) && (
        <div className="alert warn" style={{ marginBottom: 12 }}>
          <strong>{isQuestion ? "What the creator asked (not covered by the brief):" : "What the creator asked for:"}</strong> {note || ""}
          {request && <div className="prewrap muted" style={{ marginTop: 6 }}>“{request}”</div>}
        </div>
      )}
      {outcome && !isQuestion && (
        <div className="decision-preview">
          {outcome.asked.length > 0 && <><b>They asked for</b><ul>{outcome.asked.map((a) => <li key={a}>{a}</li>)}</ul></>}
          <b>What each decision sends</b>
          <ul>
            <li><b>Approve:</b> {outcome.approve}</li>
            <li><b>Refuse:</b> {outcome.refuse}</li>
            <li><b>Write my own reply:</b> your words, with the current terms.</li>
          </ul>
          <span className="muted">Nothing has been sent to the creator yet.</span>
        </div>
      )}
      {isQuestion ? (
        <p className="muted" style={{ margin: "0 0 4px" }}>The uploaded file can't answer this, so nothing has been sent to the creator. Write the answer below. It is sent with the campaign details. You can also reply to the escalation email.</p>
      ) : (
        <div className="row-actions" style={{ marginTop: 0 }}>
          <button className="btn primary sm" disabled={busy} onClick={() => decide("approve")}>Approve request</button>
          <button className="btn sm" disabled={busy} onClick={() => decide("refuse")}>Refuse request</button>
          <button className="btn ghost sm" disabled={busy} onClick={() => setOwn((v) => !v)} aria-expanded={own}>Write my own reply</button>
        </div>
      )}
      {own && (
        <div style={{ marginTop: 12 }}>
          <label className="field">
            <span>{isQuestion ? "Your answer to the creator" : "Your reply to the creator"}</span>
            <textarea className="input" value={text} onChange={(e) => setText(e.target.value)}
              placeholder={isQuestion ? "Write your answer. The campaign details are added for you." : "Write the reply. The invite ID, fee and deadline are added for you."} />
          </label>
          <button className="btn primary sm" disabled={busy || !text.trim()} onClick={() => decide("own", text)}>{isQuestion ? "Send my answer" : "Send my reply"}</button>
        </div>
      )}
      <Feedback error={error} note={done} />
    </div>
  );
}

/** Archive (stop + hide) or restore a campaign. Two clicks for archive, so it isn't done by accident. */
export function ArchiveButton({ campaignId, archived }: { campaignId: number; archived: boolean }) {
  const { busy, error, run } = useAction();
  const [sure, setSure] = useState(false);
  const url = `/api/campaigns/${campaignId}/archive`;
  if (archived)
    return <button className="btn primary" disabled={busy} onClick={() => run(() => call(url, { archived: false }))}>Restore campaign</button>;
  return (
    <>
      {sure ? (
        <span className="row-actions" style={{ marginTop: 0 }}>
          <span className="muted" style={{ fontSize: 13, maxWidth: 260 }}>Stops all emails, reminders and replies for this campaign and hides it.</span>
          <button className="btn danger" disabled={busy} onClick={() => run(() => call(url, { archived: true }))}>Yes, archive</button>
          <button className="btn ghost" onClick={() => setSure(false)}>Cancel</button>
        </span>
      ) : (
        <button className="btn" onClick={() => setSure(true)}>Archive</button>
      )}
      {error && <span className="muted" role="alert">{error}</span>}
    </>
  );
}

/** Manager status change: CONFIRMED → DECLINED (creator backed out). Two clicks, so it isn't done by accident. */
export function MarkDeclined({ campaignId, inviteId }: { campaignId: number; inviteId: string }) {
  const { busy, error, run } = useAction();
  const [sure, setSure] = useState(false);
  const url = `/api/campaigns/${campaignId}/invites/${encodeURIComponent(inviteId)}/status`;
  return (
    <>
      {sure ? (
        <>
          <button className="btn danger sm" disabled={busy} onClick={() => run(() => call(url, { status: "DECLINED" }))}>Yes, mark declined</button>
          <button className="btn ghost sm" onClick={() => setSure(false)}>Cancel</button>
        </>
      ) : (
        <button className="btn ghost sm" onClick={() => setSure(true)}>Creator backed out</button>
      )}
      {error && <span className="muted" role="alert">{error}</span>}
    </>
  );
}
