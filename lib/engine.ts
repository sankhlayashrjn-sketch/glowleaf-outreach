// Ties the pieces together: database + rules + Agent R + outbox. (PROMPT.md sections 5, 6, 11)
import { draftEmail, type DraftInput, type DraftKind, type InviteFacts, type Writer } from "./drafter";
import { geminiClassifier, geminiLesson, geminiManagerReader, geminiWriter } from "./gemini";
import type { ManagerReader } from "./managerReply";
import { deliver, envFromProcess, resendSender, type Env, type Sender, type Store } from "./outbox";
import { readReply, stripQuoted, type Classifier } from "./reader";
import { decideReply, dueAction, firstInvite, withDateRequest, type Decision, type Reading, type EmailKind, type InviteState, type Status } from "./rules";
import { ensureSchema, sql } from "./schema";
import { claimPoll, gmailStatus, recentReplies, smartSender } from "./gmail";
import { getWaits, neonStore, type Waits } from "./store";
import { todayIST } from "./validate";

export type Deps = {
  store: Store; sender: Sender; env: Env; classifier: Classifier; writer: Writer | null;
  now: () => Date; pauseMs: number; // pause between sends (Resend allows ~2 per second)
  waits: () => Promise<Waits>;
  lesson?: (emailType: string, before: string, after: string, notes: string) => Promise<string>; // Agent R, job 3
  managerReader?: ManagerReader; // reads the manager's email replies to escalations
};

export const defaultDeps = (): Deps => {
  const env = envFromProcess();
  return {
  store: neonStore, sender: smartSender(resendSender(), !env.real), env, classifier: geminiClassifier(),
  writer: process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL ? geminiWriter() : null,
  now: () => new Date(), pauseMs: 600, waits: getWaits,
  lesson: process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL ? geminiLesson : undefined,
  managerReader: process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL ? geminiManagerReader() : undefined,
  };
};

export type Inv = {
  campaignId: number; inviteId: string; creatorId: string; campaignName: string; deliverables: string;
  postDeadline: string; managerEmail: string; position: number; copyOf: string | null;
  status: Status; fee: number | null; currentOffer: number; counterSent: boolean; clarifySent: boolean;
  reminderSent: boolean; waitingKind: InviteState["waitingKind"]; waitingSince: Date | null;
  approvedNote: string | null; // extra request the manager approved; counts as covered by the brief from then on
  questionsAnswered: number;   // replies already sent to creator questions
  requestedFee: number | null;       // escalation: the fee the creator asked for, if any
  feeCap: number | null;             // the manager's hard cap for this invite (never above the creator's max)
  escalationKind: "question" | null;  // why it is escalated: a question the file can't answer (else a request)
  requestedPostDate: string | null;  // escalation: the posting date the creator asked for, if any
};
export type Cre = { creatorId: string; name: string; email: string; standard: number; max: number; optedOut: boolean };

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const toInv = (r: Row, standard: number): Inv => ({
  campaignId: r.campaign_id as number, inviteId: r.invite_id as string, creatorId: r.creator_id as string,
  campaignName: (r.campaign_name as string) ?? "", deliverables: (r.deliverables as string) ?? "",
  postDeadline: r.post_deadline as string, managerEmail: (r.manager_email as string) ?? "", position: r.position as number,
  copyOf: (r.copy_of as string) ?? null, status: r.status as Status, fee: num(r.fee),
  currentOffer: num(r.current_offer) ?? standard, counterSent: r.counter_sent as boolean, clarifySent: r.clarify_sent as boolean,
  reminderSent: r.reminder_sent as boolean, waitingKind: (r.waiting_kind as Inv["waitingKind"]) ?? null,
  waitingSince: r.waiting_since ? new Date(r.waiting_since as string) : null,
  approvedNote: (r.approved_note as string) ?? null,
  questionsAnswered: Number(r.questions_answered ?? 0),
  requestedFee: num(r.requested_fee),
  feeCap: num(r.fee_cap),
  escalationKind: r.escalation_kind === "question" ? "question" : null,
  requestedPostDate: (r.requested_post_date as string | null) ?? null,
});

export async function loadCreators(campaignId: number): Promise<Map<string, Cre>> {
  const rows = await sql()`SELECT creator_id, name, email, standard_fee, max_fee, opted_out FROM creators WHERE campaign_id = ${campaignId}`;
  return new Map(rows.map((r) => [r.creator_id as string, {
    creatorId: r.creator_id as string, name: r.name as string, email: r.email as string,
    standard: Number(r.standard_fee), max: Number(r.max_fee), optedOut: r.opted_out as boolean,
  }]));
}

export async function loadInvites(campaignId: number): Promise<Inv[]> {
  const cres = await loadCreators(campaignId);
  const rows = await sql()`SELECT *, post_deadline::text AS post_deadline, requested_post_date::text AS requested_post_date
    FROM invites WHERE campaign_id = ${campaignId} ORDER BY position`;
  return rows.map((r) => toInv(r, cres.get(r.creator_id as string)?.standard ?? 0));
}

export async function saveInvite(i: Inv): Promise<void> {
  const db = sql();
  await db`UPDATE invites SET status = ${i.status}, fee = ${i.fee}, current_offer = ${i.currentOffer},
    counter_sent = ${i.counterSent}, clarify_sent = ${i.clarifySent}, reminder_sent = ${i.reminderSent},
    waiting_kind = ${i.waitingKind}, waiting_since = ${i.waitingSince}, approved_note = ${i.approvedNote}, questions_answered = ${i.questionsAnswered},
    requested_fee = ${i.requestedFee}, fee_cap = ${i.feeCap}, escalation_kind = ${i.escalationKind}, requested_post_date = ${i.requestedPostDate} WHERE campaign_id = ${i.campaignId} AND invite_id = ${i.inviteId}`;
  // true duplicates copy the first invite's result
  await db`UPDATE invites SET status = ${i.status}, fee = ${i.fee} WHERE campaign_id = ${i.campaignId} AND copy_of = ${i.inviteId}`;
}

/** The most this invite can be offered: the creator's max, or the manager's lower hard cap if they set one. */
export const maxOf = (i: { feeCap: number | null }, c: { max: number }) => (i.feeCap !== null ? Math.min(c.max, i.feeCap) : c.max);

export const toState = (i: Inv, c: Cre): InviteState => ({
  status: i.status, standard: c.standard, max: maxOf(i, c), currentOffer: i.currentOffer, counterSent: i.counterSent,
  clarifySent: i.clarifySent, reminderSent: i.reminderSent, waitingKind: i.waitingKind, waitingSince: i.waitingSince,
  questionsAnswered: i.questionsAnswered,
});

export const FINAL: Status[] = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];
/** A progress summary goes to the manager this long after upload, if the campaign is not finished yet. */
export const PROGRESS_AFTER_MIN = 120;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- sending ----------

const isManagerKind = (k: DraftKind) => k === "escalation" || k === "summary" || k === "roster_error" || k === "progress";

export type Item = { inv: Inv; fee: number | null };
export const facts = (it: Item, c: Cre): InviteFacts => ({
  inviteId: it.inv.inviteId, campaign: it.inv.campaignName, deliverables: it.inv.deliverables,
  postDeadline: it.inv.postDeadline, max: maxOf(it.inv, c), fee: it.fee,
});

export type Prepared = {
  kind: DraftKind; to: string; campaignId: number; ids: string; subject: string; body: string; optedOut: boolean;
  input: DraftInput;
};

/** Active lessons for one email type (guardrail 11: a lesson applies only to the same type). */
export async function lessonsFor(kind: string): Promise<string[]> {
  try {
    const r = await sql()`SELECT lesson FROM lessons WHERE active AND email_type = ${kind} ORDER BY id DESC LIMIT 5`;
    return r.map((x) => x.lesson as string);
  } catch { return []; }
}

/** All invite IDs in this creator's thread (their non-duplicate invites, in file order): the shared subject tags. */
async function threadTagsFor(campaignId: number, creatorId: string): Promise<string[]> {
  const r = await sql()`SELECT invite_id FROM invites WHERE campaign_id = ${campaignId} AND creator_id = ${creatorId}
    AND copy_of IS NULL ORDER BY position`;
  return r.map((x) => x.invite_id as string);
}

/** Agent R drafts (code checks it). Returns null if the draft is blocked; with `strict`, the reason. */
export async function prepare(
  deps: Deps, kind: DraftKind, c: Cre, items: Item[], to: string,
  extra: Partial<Pick<DraftInput, "creatorRequest" | "ask" | "decision" | "ownText" | "creatorProposed" | "approvedChange" | "feeIsMax" | "firmDate">> = {}, strict = false,
): Promise<Prepared | { blocked: string } | null> {
  const input: DraftInput = {
    kind, creatorName: c.name, optedOut: isManagerKind(kind) ? false : c.optedOut,
    invites: items.map((it) => facts(it, c)), ...extra,
    threadTags: isManagerKind(kind) ? undefined : await threadTagsFor(items[0].inv.campaignId, c.creatorId),
  };
  const d = await draftEmail({ ...input, lessons: await lessonsFor(kind) }, deps.writer, strict);
  if (!d.ok) {
    await deps.store.audit("system", "draft_blocked", items[0].inv.inviteId, d.reason).catch(() => {});
    return strict ? { blocked: d.reason } : null;
  }
  return {
    kind, to, campaignId: items[0].inv.campaignId, ids: items.map((x) => x.inv.inviteId).join(","),
    subject: d.subject, body: d.body, optedOut: input.optedOut, input,
  };
}

const isPrepared = (p: Prepared | { blocked: string } | null): p is Prepared => !!p && !("blocked" in p);

/** Saves and (in auto mode) sends. Starts the waiting clock only when really sent. */
export async function dispatch(deps: Deps, p: Prepared | { blocked: string } | null): Promise<void> {
  if (!isPrepared(p)) return;
  const r = await deliver(deps.store, deps.sender, deps.env, {
    campaignId: p.campaignId, inviteId: p.ids, kind: p.kind, intendedTo: p.to, subject: p.subject, body: p.body,
    optedOut: p.optedOut, draftInput: p.input,
  });
  if (r.state === "sent" && r.sentAt) await startClock(p.campaignId, p.kind, p.ids.split(","), r.sentAt);
}

/** Guardrail 21: the clock for a waiting point starts when its email was actually sent. */
export async function startClock(campaignId: number, kind: string, ids: string[], sentAt: Date): Promise<void> {
  if (kind !== "invite" && kind !== "counter" && kind !== "clarify" && kind !== "decision") return;
  await sql()`UPDATE invites SET waiting_since = ${sentAt}, waiting_kind = ${kind}
    WHERE campaign_id = ${campaignId} AND invite_id = ANY(${ids}) AND status = 'OPEN' AND COALESCE(waiting_kind, 'invite') = ${kind}`;
}

/** Call after a review-mode email is sent by the manager. */
export async function afterManualSend(emailId: number): Promise<void> {
  const r = await sql()`SELECT campaign_id, invite_id, kind, state, sent_at FROM emails WHERE id = ${emailId}`;
  const e = r[0];
  if (e && e.state === "sent" && e.sent_at && e.invite_id)
    await startClock(e.campaign_id as number, e.kind as string, (e.invite_id as string).split(","), new Date(e.sent_at as string));
}

/** What the creator is being asked for, plus any extra the manager already approved. */
export const briefOf = (i: Inv) => (i.approvedNote ? `${i.deliverables}. Also agreed by the brand: ${i.approvedNote}` : i.deliverables);

const emailsByKind = (d: Decision): EmailKind | null => d.email?.kind ?? null;

// ---------- start ----------

/** Rule 1: one first invite per creator (true duplicates get none; they copy the first invite). */
export async function startOutreach(deps: Deps, campaignId: number): Promise<void> {
  await ensureSchema();
  const invs = (await loadInvites(campaignId)).filter((i) => !i.copyOf);
  const cres = await loadCreators(campaignId);
  const groups = new Map<string, Inv[]>();
  for (const i of invs) groups.set(i.creatorId, [...(groups.get(i.creatorId) ?? []), i]);

  const prepared = await Promise.all(
    [...groups.values()].map(async (g) => {
      const c = cres.get(g[0].creatorId)!;
      const d = firstInvite({ ...toState(g[0], c) });
      // each invite is offered its own standard fee
      return prepare(deps, "invite", c, g.map((inv) => ({ inv, fee: d.email!.fee ?? c.standard })), c.email);
    }),
  );
  for (const p of prepared) {
    if (!isPrepared(p)) continue;
    await dispatch(deps, p).catch(() => {});
    if (deps.pauseMs) await sleep(deps.pauseMs);
  }
}

// ---------- replies ----------

export type ReplyOutcome =
  | { ok: true; duplicate: true }
  | { ok: false; error: string }
  | { ok: true; duplicate?: false; routes: { inviteId: string; route: "late" | "review" | "processed"; status: Status }[] };

const isoDay = (d: Date) => todayIST(d);

async function storeReply(campaignId: number | null, inviteId: string | null, list: string, body: string, note: string, at: Date, key: string | null) {
  await sql()`INSERT INTO replies (campaign_id, invite_id, list, body, note, received_at, dedupe_key)
    VALUES (${campaignId}, ${inviteId}, ${list}, ${body}, ${note}, ${at}, ${key}) ON CONFLICT (dedupe_key) DO NOTHING`;
}

/** Emails that could not be matched to an invite are kept, never read by AI (guardrail 2). */
export async function recordUnmatched(subject: string, body: string, at: Date, key: string | null) {
  await ensureSchema();
  await storeReply(null, null, "unmatched", `Subject: ${subject}\n\n${body}`, "", at, key);
}

export async function processReply(
  deps: Deps,
  o: { inviteIds: string[]; text: string; receivedAt?: Date; campaignId?: number; dedupeKey?: string | null },
): Promise<ReplyOutcome> {
  await ensureSchema();
  const at = o.receivedAt ?? deps.now();
  const key = o.dedupeKey ?? null;
  const db = sql();

  if (key && (await db`SELECT 1 FROM replies WHERE dedupe_key = ${key} OR dedupe_key LIKE ${key + ":%"}`).length) return { ok: true, duplicate: true };

  // Which campaign? An explicit one, else the latest that has any of these invite IDs.
  let campaignId = o.campaignId ?? null;
  if (campaignId === null) { // latest campaign with these IDs, ignoring archived (stopped) ones
    const r = await db`SELECT i.campaign_id FROM invites i JOIN campaigns c ON c.id = i.campaign_id
      WHERE i.invite_id = ANY(${o.inviteIds}) AND c.archived_at IS NULL ORDER BY i.campaign_id DESC LIMIT 1`;
    campaignId = (r[0]?.campaign_id as number) ?? null;
  }
  if (campaignId === null) return { ok: false, error: `Unknown invite ID: ${o.inviteIds.join(", ")}` };
  if ((await db`SELECT 1 FROM campaigns WHERE id = ${campaignId} AND archived_at IS NOT NULL`).length)
    return { ok: false, error: `Campaign ${campaignId} is archived, so its replies are not handled. Restore it to continue.` };

  const text = stripQuoted(o.text);
  const all = await loadInvites(campaignId);
  const cres = await loadCreators(campaignId);
  const camp = (await db`SELECT campaign_date::text AS d FROM campaigns WHERE id = ${campaignId}`)[0];
  const byId = new Map(all.map((i) => [i.inviteId, i]));
  // a reply to a true duplicate belongs to the first invite
  const named = [...new Set(o.inviteIds.map((id) => byId.get(id)).filter((x): x is Inv => !!x).map((i) => (i.copyOf ? byId.get(i.copyOf)! : i)))];
  if (!named.length) return { ok: false, error: `Unknown invite ID: ${o.inviteIds.join(", ")} in campaign ${campaignId}` };

  const routes: { inviteId: string; route: "late" | "review" | "processed"; status: Status }[] = [];
  const open: Inv[] = [];
  for (const inv of named) {
    const cutoff = (camp?.d as string | null) || inv.postDeadline;
    const c = cres.get(inv.creatorId)!;
    const lateOrDone = isoDay(at) > cutoff ? "late" : FINAL.includes(inv.status) ? "review" : null;
    if (!lateOrDone) { open.push(inv); continue; }
    // No automatic reply (guardrail 26). Agent R only writes a one-line note for the manager.
    const rd = await readReply(deps.classifier, text, { deliverables: briefOf(inv), currentOffer: inv.currentOffer, inviteId: inv.inviteId });
    if (rd.reading.intent === "stop") await db`UPDATE creators SET opted_out = true WHERE campaign_id = ${campaignId} AND creator_id = ${c.creatorId}`;
    await storeReply(campaignId, inv.inviteId, lateOrDone, text, rd.note, at, key ? `${key}:${inv.inviteId}` : null);
    routes.push({ inviteId: inv.inviteId, route: lateOrDone, status: inv.status });
  }

  // Open invites: rules decide. Read each invite separately (several can share one email).
  const decided: { inv: Inv; c: Cre; d: Decision; offered: number; reading: Reading }[] = [];
  const thread = open.length > 1 ? open.map((i) => ({ inviteId: i.inviteId, deliverables: i.deliverables })) : undefined;
  for (const inv of open) {
    const c = cres.get(inv.creatorId)!;
    const rd = await readReply(deps.classifier, text, { deliverables: briefOf(inv), currentOffer: inv.currentOffer, inviteId: inv.inviteId, thread, postDeadline: inv.postDeadline });
    const reading = withDateRequest(rd.reading, inv.postDeadline); // a new posting date always goes to the manager
    const d = decideReply(toState(inv, c), reading);
    decided.push({ inv, c, d, offered: inv.currentOffer, reading }); // the offer on the table before this reply
    await storeReply(campaignId, inv.inviteId, "processed", text, rd.note, at, key ? `${key}:${inv.inviteId}` : null);
  }

  // Save every decision first, then send.
  for (const { inv, c, d, reading } of decided) {
    if (d.escalate) { // remember exactly what was asked, so the manager's decision reply can act on it
      inv.requestedFee = reading.fee;
      inv.requestedPostDate = reading.requestedPostDate ?? null;
      inv.escalationKind = reading.intent === "question" ? "question" : null;
    }
    inv.status = d.status; inv.fee = d.fee; inv.currentOffer = d.currentOffer;
    inv.counterSent = d.counterSent; inv.clarifySent = d.clarifySent;
    inv.questionsAnswered = d.questionsAnswered;
    if (d.waitingKind) { // a new waiting point: its clock starts when that email is really sent
      inv.waitingKind = d.waitingKind; inv.waitingSince = null; inv.reminderSent = false;
    } else if (d.status !== "OPEN") { // finished: nothing to wait for
      inv.waitingKind = null; inv.waitingSince = null;
    } // still open with no new waiting point (a question was answered): keep the current clock running
    await saveInvite(inv);
    if (d.optOut) {
      await db`UPDATE creators SET opted_out = true WHERE campaign_id = ${campaignId} AND creator_id = ${c.creatorId}`;
      c.optedOut = true;
    }
    routes.push({ inviteId: inv.inviteId, route: "processed", status: d.status });
    await deps.store.audit("system", "status_change", inv.inviteId, `${d.status}${d.fee !== null ? ` ${d.fee}` : ""}`).catch(() => {});
  }

  // One email per kind, listing the invites it applies to.
  const kinds = new Map<EmailKind, { c: Cre; items: Item[]; proposed: boolean }>();
  for (const { inv, c, d, offered } of decided) {
    const k = emailsByKind(d);
    if (!k) continue;
    const g = kinds.get(k) ?? { c, items: [], proposed: false };
    g.items.push({ inv, fee: d.email?.fee ?? null });
    if (k === "confirm" && d.fee !== offered) g.proposed = true; // we are agreeing to the creator's own fee
    kinds.set(k, g);
  }
  for (const [kind, g] of kinds) {
    const p = await prepare(deps, kind, g.c, g.items, g.c.email, kind === "confirm" ? { creatorProposed: g.proposed } : {});
    if (p) await dispatch(deps, p).catch(() => {});
  }
  // Escalations: tell the manager. The creator hears back once the manager decides.
  for (const { inv, c, d } of decided) {
    if (!d.escalate) continue;
    const ask = { requestedFee: inv.requestedFee, requestedPostDate: inv.requestedPostDate, postDeadline: inv.postDeadline,
      currentOffer: inv.currentOffer, standard: c.standard, max: maxOf(inv, c), isQuestion: inv.escalationKind === "question" };
    const p = await prepare(deps, "escalation", c, [{ inv, fee: inv.currentOffer }], inv.managerEmail, { creatorRequest: text, ask });
    if (p) await dispatch(deps, p).catch(() => {});
  }
  return { ok: true, routes };
}

/** Roster errors go to every valid manager email in the file (PROMPT.md section 4). */
export async function sendRosterErrors(deps: Deps, errors: string[], managerEmails: string[]): Promise<void> {
  for (const to of managerEmails) {
    const d = await draftEmail({ kind: "roster_error", creatorName: "", optedOut: false, invites: [], errors }, deps.writer);
    if (!d.ok) continue;
    await deliver(deps.store, deps.sender, deps.env, {
      campaignId: null, inviteId: null, kind: "roster_error", intendedTo: to, subject: d.subject, body: d.body,
    }).catch(() => {});
    if (deps.pauseMs) await sleep(deps.pauseMs);
  }
}

// ---------- time (PROMPT.md section 12: no background timers) ----------

/** Summary lines in file order: "INV-001 | CONFIRMED | 12000". Copies already mirror the first invite. */
export function summaryLines(invs: Inv[]): string[] {
  return [...invs].sort((a, b) => a.position - b.position)
    .map((i) => `${i.inviteId} | ${i.status} | ${i.status === "CONFIRMED" && i.fee !== null ? String(i.fee) : "-"}`);
}

/**
 * Sends due reminders, marks NO_RESPONSE, and sends the summary once every invite is final.
 * Safe to call on every request: reminders and the summary are claimed with one atomic UPDATE each,
 * so two requests at the same moment cannot both send them.
 */
export async function advanceOverdue(deps: Deps, onlyCampaignId?: number): Promise<void> {
  await ensureSchema();
  const db = sql();
  const now = deps.now();
  const w = await deps.waits();
  const dueBefore = new Date(now.getTime() - w.reminderAfterMin * 60000);
  const progressBefore = new Date(now.getTime() - PROGRESS_AFTER_MIN * 60000);

  // Campaigns that may need work: summary not sent, and something is due, nothing is open,
  // or the 2-hour progress summary is due.
  const cands = await db`
    SELECT c.id FROM campaigns c WHERE NOT c.summary_sent AND c.archived_at IS NULL
      AND (${onlyCampaignId ?? null}::int IS NULL OR c.id = ${onlyCampaignId ?? null})
      AND (EXISTS (SELECT 1 FROM invites i WHERE i.campaign_id = c.id AND i.status = 'OPEN' AND i.copy_of IS NULL
                     AND i.waiting_since IS NOT NULL AND i.waiting_since <= ${dueBefore})
           OR NOT EXISTS (SELECT 1 FROM invites i WHERE i.campaign_id = c.id AND i.status = 'OPEN')
           OR (NOT c.progress_sent AND c.created_at <= ${progressBefore}))`;

  for (const { id } of cands as { id: number }[]) {
    try { await advanceCampaign(deps, id, now, w); } catch { /* one bad campaign must not stop the others */ }
  }
}

async function advanceCampaign(deps: Deps, campaignId: number, now: Date, w: Waits): Promise<void> {
  const db = sql();
  const invs = await loadInvites(campaignId);
  const cres = await loadCreators(campaignId);
  const reminders = new Map<string, { c: Cre; items: Item[] }>(); // one reminder email per creator + waiting point

  for (const inv of invs.filter((i) => !i.copyOf && i.status === "OPEN")) {
    const c = cres.get(inv.creatorId)!;
    const due = dueAction(toState(inv, c), now, w.reminderAfterMin, w.noResponseAfterMin);
    if (due.type === "no_response") {
      inv.status = "NO_RESPONSE"; inv.waitingSince = null; inv.waitingKind = null;
      await saveInvite(inv); // never contacted again
      await deps.store.audit("system", "status_change", inv.inviteId, "NO_RESPONSE").catch(() => {});
    } else if (due.type === "reminder") {
      // claim it: only one caller wins
      const won = await db`UPDATE invites SET reminder_sent = true
        WHERE campaign_id = ${campaignId} AND invite_id = ${inv.inviteId} AND reminder_sent = false AND status = 'OPEN' RETURNING 1`;
      if (!won.length) continue;
      const key = `${inv.creatorId}|${inv.waitingKind}`;
      const g = reminders.get(key) ?? { c, items: [] };
      g.items.push({ inv, fee: inv.currentOffer });
      reminders.set(key, g);
    }
  }
  // Draft all reminders at once (Gemini is the slow part), then send one by one (Resend rate limit).
  // Keeps a request well inside the serverless time limit even when many reminders fall due together.
  const drafts = await Promise.all([...reminders.values()].map((g) => prepare(deps, "reminder", g.c, g.items, g.c.email).catch(() => null)));
  for (const p of drafts) {
    if (!p) continue;
    await dispatch(deps, p).catch(() => {});
    if (deps.pauseMs) await sleep(deps.pauseMs);
  }

  // Summary: once, when every invite is final (ESCALATED counts as final).
  const after = await loadInvites(campaignId);
  if (after.some((i) => !FINAL.includes(i.status))) {
    // Not finished yet: a one-time progress summary 2 hours after upload (manager's decision, 2026-12-01).
    // Its own subject, so the final "Creator outreach summary" is still sent exactly once.
    const created = (await db`SELECT created_at FROM campaigns WHERE id = ${campaignId}`)[0]?.created_at;
    if (!created || now.getTime() - new Date(created as string).getTime() < PROGRESS_AFTER_MIN * 60000) return;
    const won = await db`UPDATE campaigns SET progress_sent = true WHERE id = ${campaignId} AND NOT progress_sent AND NOT summary_sent RETURNING id`;
    if (!won.length) return;
    const lines = summaryLines(after);
    for (const to of [...new Set(after.map((i) => i.managerEmail).filter(Boolean))]) {
      const d = await draftEmail({ kind: "progress", creatorName: "", optedOut: false, invites: [], summaryLines: lines }, deps.writer);
      if (!d.ok) continue;
      await deliver(deps.store, deps.sender, deps.env, {
        campaignId, inviteId: null, kind: "progress", intendedTo: to, subject: d.subject, body: d.body,
      }).catch(() => {});
    }
    return;
  }
  const claimed = await db`UPDATE campaigns SET summary_sent = true WHERE id = ${campaignId} AND NOT summary_sent RETURNING id`;
  if (!claimed.length) return;
  const lines = summaryLines(after);
  for (const to of [...new Set(after.map((i) => i.managerEmail).filter(Boolean))]) {
    const d = await draftEmail({ kind: "summary", creatorName: "", optedOut: false, invites: [], summaryLines: lines }, deps.writer);
    if (!d.ok) continue;
    await deliver(deps.store, deps.sender, deps.env, {
      campaignId, inviteId: null, kind: "summary", intendedTo: to, subject: d.subject, body: d.body,
    }).catch(() => {});
  }
}

/** Runs advanceOverdue and never throws (used at the start of every request and page load). */
/**
 * Which invites a Gmail reply is about: the [ID] tags in its subject that belong to this thread,
 * else the invites of the last email we sent in the thread. Tags from other threads are ignored.
 */
export function invitesForReply(subject: string, sentInThread: string[][]): string[] {
  const all = new Set(sentInThread.flat());
  const tags = [...subject.matchAll(/\[([^\[\]]+)\]/g)].map((t) => t[1].trim()).filter((t) => all.has(t));
  return tags.length ? [...new Set(tags)] : sentInThread[sentInThread.length - 1] ?? [];
}

/**
 * Reads replies from Gmail, but only in threads this app started (never the rest of the inbox).
 * Runs at most every 15 seconds. Each message is handled once (its Gmail id is the de-duplication key).
 */
export async function pollGmail(deps: Deps): Promise<number> {
  if (!(await gmailStatus()).connected) return 0;
  if (!(await claimPoll())) return 0;
  const db = sql();
  // The manager's replies to escalations first: they are decisions, not creator replies.
  const { pollManagerReplies } = await import("./managerReply"); // loaded here to avoid an import cycle
  let handled = await pollManagerReplies(deps).catch(() => 0);
  // Creator threads only: an escalation thread (to the manager) is never read as a creator reply.
  const rows = await db`SELECT e.gmail_thread_id AS t, e.invite_id, e.id FROM emails e JOIN campaigns c ON c.id = e.campaign_id
    WHERE e.gmail_thread_id IS NOT NULL AND c.archived_at IS NULL
      AND e.gmail_thread_id NOT IN (SELECT gmail_thread_id FROM emails WHERE kind IN ('escalation', 'escalation_help') AND gmail_thread_id IS NOT NULL)
    ORDER BY e.id`;
  const byThread = new Map<string, string[][]>(); // thread → invite lists of the emails we sent in it
  for (const r of rows) {
    const k = r.t as string;
    byThread.set(k, [...(byThread.get(k) ?? []), r.invite_id ? (r.invite_id as string).split(",") : []]);
  }
  if (!byThread.size) return handled;
  const msgs = await recentReplies(new Set(byThread.keys()), async (id) =>
    (await db`SELECT 1 FROM replies WHERE dedupe_key = ${"gmail:" + id} OR dedupe_key LIKE ${"gmail:" + id + ":%"}`).length > 0);
  for (const m of msgs) {
    const ids = invitesForReply(m.subject, byThread.get(m.threadId) ?? []);
    if (!ids.length || !m.text) continue;
    const r = await processReply(deps, { inviteIds: ids, text: m.text, receivedAt: m.at, dedupeKey: `gmail:${m.id}` }).catch(() => null);
    if (r?.ok) handled++;
  }
  return handled;
}

export async function tick(campaignId?: number): Promise<void> {
  try { await advanceOverdue(defaultDeps(), campaignId); } catch { /* never block the request */ }
  try { await pollGmail(defaultDeps()); } catch { /* a Gmail problem must never break a page */ }
}
