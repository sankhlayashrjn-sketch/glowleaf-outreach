"use client";
import { useState } from "react";
import { call, Feedback, useAction } from "./actions";

type L = { id: number; email_type: string; lesson: string; before_text: string; after_text: string; editor: string; active: boolean; created_at: string };

/** View, edit, switch off, delete (guardrail 14). */
export function LessonRow({ l, i }: { l: L; i: number }) {
  const { busy, error, note, run } = useAction();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(l.lesson);
  const [sure, setSure] = useState(false);
  const url = `/api/lessons/${l.id}`;

  return (
    <article className="card" style={{ opacity: l.active ? 1 : 0.6, animation: "rise 520ms var(--ease) both", animationDelay: `${i * 40}ms` }}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <span className="chip OPEN">{l.email_type.replace("_", " ")} emails</span>
        <span className={`chip ${l.active ? "CONFIRMED" : "NO_RESPONSE"}`}>{l.active ? "On" : "Off"}</span>
        <span className="muted" style={{ fontSize: 13 }}>
          by {l.editor} · {new Date(l.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}
        </span>
      </div>
      {editing ? (
        <label className="field"><span>Lesson</span><input className="input" value={text} onChange={(e) => setText(e.target.value)} /></label>
      ) : <p style={{ margin: "0 0 6px", fontWeight: 700, fontSize: 16 }}>{l.lesson}</p>}

      <details>
        <summary className="muted" style={{ cursor: "pointer", fontSize: 13 }}>Show the edit it came from</summary>
        <div className="grid2" style={{ marginTop: 10 }}>
          <div><div className="muted" style={{ fontSize: 12, fontWeight: 700 }}>BEFORE</div><div className="mail"><div className="body" style={{ margin: "6px 0 0" }}>{l.before_text}</div></div></div>
          <div><div className="muted" style={{ fontSize: 12, fontWeight: 700 }}>AFTER</div><div className="mail"><div className="body" style={{ margin: "6px 0 0" }}>{l.after_text}</div></div></div>
        </div>
      </details>

      <div className="row-actions">
        {editing ? (
          <>
            <button className="btn primary sm" disabled={busy} onClick={() => run(() => call(url, { lesson: text }, "PATCH"), () => { setEditing(false); return "Saved."; })}>Save</button>
            <button className="btn ghost sm" onClick={() => { setEditing(false); setText(l.lesson); }}>Cancel</button>
          </>
        ) : <button className="btn sm" onClick={() => setEditing(true)}>Edit</button>}
        <button className="btn sm" disabled={busy} onClick={() => run(() => call(url, { active: !l.active }, "PATCH"))}>{l.active ? "Switch off" : "Switch on"}</button>
        {sure ? (
          <>
            <button className="btn danger sm" disabled={busy} onClick={() => run(() => call(url, undefined, "DELETE"))}>Yes, delete</button>
            <button className="btn ghost sm" onClick={() => setSure(false)}>Cancel</button>
          </>
        ) : <button className="btn ghost sm" onClick={() => setSure(true)}>Delete</button>}
      </div>
      <Feedback error={error} note={note} />
    </article>
  );
}
