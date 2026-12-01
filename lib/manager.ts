// What the manager does in the app (PROMPT.md 5.1, 5.2, 7.3, 9 and guardrails 8-14, 18-25).
import { draftEmail, type DraftInput } from "./drafter";
import { afterManualSend, dispatch, lessonsFor, loadCreators, loadInvites, maxOf, prepare, saveInvite, type Deps } from "./engine";
import { sendReviewed } from "./outbox";
import { decisionTerms } from "./rules";
export { decisionTerms }; // kept here too for existing imports
import { ensureSchema, sql } from "./schema";

export type Result = { ok: true; [k: string]: unknown } | { ok: false; error: string; status?: number };

// ---------- escalation decisions (5.1) ----------

export type Decision = "approve" | "refuse" | "own";

/**
 * Approve request / Refuse request / Write my own reply. Agent R drafts the reply from the decision,
 * code checks it, and the invite continues under the same fee rules (a deal still needs a clear yes to a fee).
 */
export async function decideEscalation(
  deps: Deps, o: { campaignId: number; inviteId: string; decision: Decision; text?: string; postDate?: string; feeCap?: number },
): Promise<Result> {
  await ensureSchema();
  if ((await sql()`SELECT 1 FROM campaigns WHERE id = ${o.campaignId} AND archived_at IS NOT NULL`).length)
    return { ok: false, error: `Campaign ${o.campaignId} is archived. Restore it first.`, status: 409 };
  const inv = (await loadInvites(o.campaignId)).find((i) => i.inviteId === o.inviteId);
  if (!inv) return { ok: false, error: `Invite ${o.inviteId} not found.`, status: 404 };
  if (inv.status !== "ESCALATED") return { ok: false, error: `${o.inviteId} is ${inv.status}, not waiting for an escalation decision.`, status: 409 };
  const c = (await loadCreators(o.campaignId)).get(inv.creatorId)!;
  if (c.optedOut) return { ok: false, error: `${c.name} asked not to be emailed again, so no reply can be sent.`, status: 409 };

  const last = await sql()`SELECT body FROM replies WHERE campaign_id = ${o.campaignId} AND invite_id = ${o.inviteId}
    AND list = 'processed' ORDER BY id DESC LIMIT 1`;
  const request = (last[0]?.body as string | undefined)?.slice(0, 300) ?? "the creator's request";

  // A question the uploaded file couldn't answer: the manager's own words are the answer, sent with the campaign details.
  if (inv.escalationKind === "question") {
    if (o.decision !== "own" || !o.text?.trim())
      return { ok: false, error: "This is a question the brief can't answer. Write your answer in your own words; Approve and Refuse don't apply.", status: 422 };
    const qp = await prepare(deps, "answer", c, [{ inv, fee: inv.currentOffer }], c.email, { ownText: o.text }, true);
    if (!qp) return { ok: false, error: "The reply could not be drafted." };
    if ("blocked" in qp) return { ok: false, error: qp.blocked, status: 422 };
    inv.status = "OPEN"; inv.waitingKind = "decision"; inv.waitingSince = null; inv.reminderSent = false; inv.escalationKind = null;
    await saveInvite(inv);
    await deps.store.audit("manager", "escalation_answer", inv.inviteId, request).catch(() => {});
    await dispatch(deps, qp);
    return { ok: true, inviteId: inv.inviteId, status: inv.status };
  }

  // The manager may approve a specific posting date (from their email reply). If it is not the date the creator
  // asked for, it is our firm date: the email must say so, and the creator still has to agree (no instant confirm).
  const firmDate = o.decision === "approve" && !!o.postDate && o.postDate !== inv.requestedPostDate;
  // Work out the real outcome from what the creator asked (saved at escalation), within the fee rules.
  // A hard cap from the manager can only LOWER what we may offer, never raise it above the creator's max.
  if (o.feeCap !== undefined) {
    if (!(o.feeCap > 0) || o.feeCap > c.max) return { ok: false, error: `A fee limit of ₹${o.feeCap.toLocaleString("en-IN")} is above the approved maximum of ₹${c.max.toLocaleString("en-IN")}. Fees can't go above the approved maximum.`, status: 422 };
    inv.feeCap = inv.feeCap === null ? o.feeCap : Math.min(inv.feeCap, o.feeCap);
  }
  const maxNow = maxOf(inv, c);
  const decided = decisionTerms(firmDate ? { ...inv, requestedPostDate: o.postDate! } : inv, maxNow, o.decision);
  // If the offer on the table is already above the cap (and no fee was asked), bring it down to the cap.
  const overCap = decided.fee > maxNow;
  const t = { ...decided, ...(overCap ? { fee: maxNow, feeIsMax: true, confirmNow: false } : {}), ...(firmDate ? { confirmNow: false } : {}) };
  const terms = { ...inv, postDeadline: t.postDeadline }; // the email states the approved posting date

  // Draft first: if the manager's own words fail the checks, nothing changes.
  const p = t.confirmNow
    ? await prepare(deps, "confirm", c, [{ inv: terms, fee: t.fee }], c.email, { creatorProposed: true, approvedChange: t.dateChanged })
    : await prepare(deps, "decision", c, [{ inv: terms, fee: t.fee }], c.email,
      { decision: o.decision, ownText: o.text, approvedChange: t.dateChanged && !firmDate, firmDate, feeIsMax: t.feeIsMax }, o.decision === "own");
  if (!p) return { ok: false, error: "The reply could not be drafted." };
  if ("blocked" in p) return { ok: false, error: p.blocked, status: 422 };

  if (t.dateChanged)
    await sql()`UPDATE invites SET post_deadline = ${t.postDeadline} WHERE campaign_id = ${o.campaignId} AND invite_id = ${inv.inviteId}`;
  inv.postDeadline = t.postDeadline;
  inv.currentOffer = t.fee;
  if (t.feeIsMax) inv.counterSent = true; // this is our one counter at the max (rule 6)
  if (t.confirmNow) {
    // They asked for a fee within the max and we approved their request: that is a clear yes to a fee (rule 4).
    inv.status = "CONFIRMED"; inv.fee = t.fee; inv.waitingKind = null; inv.waitingSince = null;
  } else {
    inv.status = "OPEN"; inv.waitingKind = "decision"; inv.waitingSince = null; inv.reminderSent = false;
  }
  if (o.decision === "approve") inv.approvedNote = request;
  await saveInvite(inv);
  await deps.store.audit("manager", `escalation_${o.decision}`, inv.inviteId, request).catch(() => {});
  await dispatch(deps, p);
  return { ok: true, inviteId: inv.inviteId, status: inv.status };
}

// ---------- status change (5.2) ----------

/** CONFIRMED → DECLINED when a creator backs out. No second summary is sent. */
export async function changeStatus(
  deps: Deps, o: { campaignId: number; inviteId: string; to: string },
): Promise<Result> {
  await ensureSchema();
  if (o.to !== "DECLINED") return { ok: false, error: "Only CONFIRMED → DECLINED is allowed.", status: 400 };
  if ((await sql()`SELECT 1 FROM campaigns WHERE id = ${o.campaignId} AND archived_at IS NOT NULL`).length)
    return { ok: false, error: `Campaign ${o.campaignId} is archived. Restore it first.`, status: 409 };
  const inv = (await loadInvites(o.campaignId)).find((i) => i.inviteId === o.inviteId);
  if (!inv) return { ok: false, error: `Invite ${o.inviteId} not found.`, status: 404 };
  if (inv.copyOf) return { ok: false, error: `${o.inviteId} copies ${inv.copyOf}. Change ${inv.copyOf} instead.`, status: 409 };
  if (inv.status !== "CONFIRMED") return { ok: false, error: `${o.inviteId} is ${inv.status}. Only a CONFIRMED invite can be changed to DECLINED.`, status: 409 };
  const oldFee = inv.fee;
  inv.status = "DECLINED"; inv.fee = null;
  await saveInvite(inv); // copies follow
  await deps.store.audit("manager", "status_change", inv.inviteId, `CONFIRMED (${oldFee}) → DECLINED`).catch(() => {});
  return { ok: true, inviteId: inv.inviteId, status: inv.status };
}

// ---------- archive (manager's decision, 2026-12-01) ----------

/**
 * Archive: the campaign stops completely (no emails, reminders, reply handling or summary) and is hidden from
 * every list. Drafts waiting for review go "on hold". Restore undoes it: on-hold drafts return to the review
 * queue, and waiting timers restart from now so nobody is marked "no response" for the time it was archived.
 */
export async function setArchived(deps: Deps, o: { campaignId: number; archived: boolean; editor?: string }): Promise<Result> {
  await ensureSchema();
  const db = sql();
  const c = (await db`SELECT id, archived_at FROM campaigns WHERE id = ${o.campaignId}`)[0];
  if (!c) return { ok: false, error: `Campaign ${o.campaignId} not found.`, status: 404 };
  if (!!c.archived_at === o.archived) return { ok: true, unchanged: true };
  if (o.archived) {
    await db.transaction([
      db`UPDATE campaigns SET archived_at = now() WHERE id = ${o.campaignId}`,
      db`UPDATE emails SET state = 'on_hold' WHERE campaign_id = ${o.campaignId} AND state = 'pending_review'`,
    ]);
  } else {
    await db.transaction([
      db`UPDATE campaigns SET archived_at = NULL WHERE id = ${o.campaignId}`,
      db`UPDATE emails SET state = 'pending_review' WHERE campaign_id = ${o.campaignId} AND state = 'on_hold'`,
      db`UPDATE invites SET waiting_since = now() WHERE campaign_id = ${o.campaignId} AND status = 'OPEN' AND waiting_since IS NOT NULL`,
    ]);
  }
  await deps.store.audit(o.editor ?? "manager", o.archived ? "campaign_archived" : "campaign_restored", null, `campaign ${o.campaignId}`).catch(() => {});
  return { ok: true, archived: o.archived };
}

// ---------- lessons (7.3, guardrails 8-14) ----------

const EXTRA = /\b(exclusiv\w*|fees?|prices?|rates?|budget|rupees?|inr|rs)\b|ad[\s-]?(usage|reuse|rights)|usage rights|whitelist|free products?|₹/i;

/** A lesson may only be about wording, tone and layout, and carry nobody's personal details. */
export function safeLesson(text: string, names: string[]): string | null {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t || t.length > 300) return null;
  if (/\d/.test(t) || /@/.test(t) || EXTRA.test(t)) return null;
  for (const n of names) for (const part of n.split(/\s+/)) if (part.length > 2 && new RegExp(`\\b${part}\\b`, "i").test(t)) return null;
  return t;
}

async function saveLesson(
  deps: Deps, o: { emailType: string; before: string; after: string; notes: string; editor: string; names: string[] },
): Promise<string> {
  let lesson: string | null = null;
  try { if (deps.lesson) lesson = safeLesson(await deps.lesson(o.emailType, o.before, o.after, o.notes), o.names); } catch { /* fall back */ }
  lesson ??= safeLesson(o.notes ? `When writing ${o.emailType} emails: ${o.notes}` : "", o.names)
    ?? `For ${o.emailType} emails, follow the wording and tone of the manager's edited version.`;
  await sql()`INSERT INTO lessons (email_type, before_text, after_text, lesson, editor)
    VALUES (${o.emailType}, ${o.before}, ${o.after}, ${lesson}, ${o.editor})`;
  await deps.store.audit(o.editor, "lesson_saved", null, `${o.emailType}: ${lesson}`).catch(() => {});
  return lesson;
}

async function namesFor(campaignId: number | null): Promise<string[]> {
  if (!campaignId) return [];
  return [...(await loadCreators(campaignId)).values()].map((c) => c.name);
}

export async function listLessons() {
  await ensureSchema();
  return sql()`SELECT id, email_type, lesson, before_text, after_text, editor, active, created_at FROM lessons ORDER BY id DESC`;
}

/** Guardrail 14: the manager can view, edit, switch off or delete any lesson. Edits pass the same safety check. */
export async function updateLesson(deps: Deps, id: number, p: { lesson?: string; active?: boolean }): Promise<Result> {
  await ensureSchema();
  const db = sql();
  if (p.lesson !== undefined) {
    const t = safeLesson(p.lesson, []);
    if (!t) return { ok: false, error: "A lesson can only be about wording, tone or layout: no numbers, fees, email addresses or extra terms.", status: 422 };
    await db`UPDATE lessons SET lesson = ${t} WHERE id = ${id}`;
  }
  if (p.active !== undefined) await db`UPDATE lessons SET active = ${p.active} WHERE id = ${id}`;
  await deps.store.audit("manager", "lesson_updated", null, `lesson ${id}`).catch(() => {});
  return { ok: true };
}

export async function deleteLesson(deps: Deps, id: number): Promise<Result> {
  await ensureSchema();
  await sql()`DELETE FROM lessons WHERE id = ${id}`;
  await deps.store.audit("manager", "lesson_deleted", null, `lesson ${id}`).catch(() => {});
  return { ok: true };
}

// ---------- review queue (9) ----------

export async function reviewQueue() {
  await ensureSchema();
  return sql()`SELECT id, campaign_id, invite_id, kind, intended_to, subject, body, created_at FROM emails
    WHERE state = 'pending_review' ORDER BY id`;
}

/** The manager presses Send, optionally after editing. "Remember this" turns the edit into a lesson. */
/** Emails the creator is meant to answer: without them the invite can never move on. */
const WAITING_KINDS = ["invite", "counter", "clarify", "decision"];

/**
 * The manager chooses not to send a draft. The email is kept, marked "discarded" (records are never erased).
 * If the creator was meant to answer it, the invite is closed as DECLINED (manager's decision, 2026-12-01),
 * so the campaign can still finish and send its summary.
 */
export async function discardFromReview(deps: Deps, o: { emailId: number; editor?: string }): Promise<Result> {
  const editor = o.editor ?? "manager";
  const row = await deps.store.getEmail(o.emailId);
  if (!row) return { ok: false, error: "Email not found.", status: 404 };
  if (row.state !== "pending_review") return { ok: false, error: "This email was already handled.", status: 409 };
  await deps.store.updateEmail(row.id, { state: "discarded", sendResult: "not sent: deleted by the manager" });
  await deps.store.audit(editor, "discarded", row.inviteId, `${row.kind}: ${row.subject}`).catch(() => {});

  const closed: string[] = [];
  if (WAITING_KINDS.includes(row.kind) && row.campaignId && row.inviteId) {
    const ids = row.inviteId.split(",");
    for (const inv of await loadInvites(row.campaignId)) {
      // only invites still waiting on this very email (its clock never started because it was never sent)
      // (an unsent first invite has no waiting kind recorded yet, so null means "invite")
      if (!ids.includes(inv.inviteId) || inv.status !== "OPEN" || (inv.waitingKind ?? "invite") !== row.kind || inv.waitingSince) continue;
      inv.status = "DECLINED"; inv.fee = null; inv.waitingKind = null;
      await saveInvite(inv); // true duplicates follow
      await deps.store.audit(editor, "status_change", inv.inviteId, `DECLINED (draft ${row.kind} deleted, not sent)`).catch(() => {});
      closed.push(inv.inviteId);
    }
  }
  return { ok: true, closed };
}

export async function sendFromReview(
  deps: Deps, o: { emailId: number; body?: string; remember?: boolean; editor?: string },
): Promise<Result> {
  const editor = o.editor ?? "manager";
  const row = await deps.store.getEmail(o.emailId);
  if (!row) return { ok: false, error: "Email not found.", status: 404 };
  if (row.state !== "pending_review") return { ok: false, error: "This email was already handled.", status: 409 };
  const edited = o.body !== undefined && o.body.trim() !== "" && o.body !== row.body;

  // An edited body is the manager's own wording, but it must still keep the fixed parts (guardrail 16).
  if (edited) {
    const input = row.draftInput as DraftInput | null;
    if (input) {
      const fees = input.invites.filter((v) => v.fee !== null).map((v) => `₹${v.fee!.toLocaleString("en-IN")}`);
      const missing = [...input.invites.map((v) => v.inviteId), ...(["invite", "counter", "confirm", "reminder", "decision"].includes(input.kind) ? fees : [])]
        .filter((s) => !o.body!.includes(s));
      if (missing.length) return { ok: false, error: `Please keep these fixed details in the email: ${missing.join(", ")}.`, status: 422 };
    }
  }

  const r = await sendReviewed(deps.store, deps.sender, deps.env, o.emailId, edited ? o.body : undefined, editor);
  await afterManualSend(o.emailId).catch(() => {});
  let lesson: string | undefined;
  if (o.remember && edited && row.mode === "review") // guardrails 12, 22
    lesson = await saveLesson(deps, { emailType: row.kind, before: row.body, after: o.body!, notes: "", editor, names: await namesFor(row.campaignId) });
  return r.state === "sent" ? { ok: true, state: r.state, lesson } : { ok: false, error: r.error ?? "Send failed.", status: 502 };
}

/** Redraft with notes: Agent R rewrites, the same checks run, and it goes back to review (guardrails 23-25). */
export async function redraft(
  deps: Deps, o: { emailId: number; notes: string; remember?: boolean; editor?: string },
): Promise<Result> {
  const editor = o.editor ?? "manager";
  const row = await deps.store.getEmail(o.emailId);
  if (!row) return { ok: false, error: "Email not found.", status: 404 };
  if (row.state !== "pending_review") return { ok: false, error: "Only emails waiting for review can be redrafted.", status: 409 };
  if (!o.notes.trim()) return { ok: false, error: "Please write what to change.", status: 400 };
  const input = row.draftInput as DraftInput | null;
  if (!input) return { ok: false, error: "This email can't be redrafted.", status: 409 };

  const d = await draftEmail({ ...input, notes: o.notes, lessons: await lessonsFor(input.kind) }, deps.writer, true);
  if (!d.ok) {
    await deps.store.audit(editor, "redraft_blocked", row.inviteId, d.reason).catch(() => {});
    return { ok: false, error: d.reason, status: 422 };
  }
  await deps.store.updateEmail(row.id, { subject: d.subject, body: d.body });
  await deps.store.audit(editor, "redraft", row.inviteId, o.notes.slice(0, 300)).catch(() => {});
  let lesson: string | undefined;
  if (o.remember && row.mode === "review")
    lesson = await saveLesson(deps, { emailType: row.kind, before: row.body, after: d.body, notes: o.notes, editor, names: await namesFor(row.campaignId) });
  return { ok: true, subject: d.subject, body: d.body, lesson };
}
