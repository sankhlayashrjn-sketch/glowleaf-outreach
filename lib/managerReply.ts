// The manager answers an escalation by replying to the ESCALATION email (manager's request, 2026-12-01).
// Agent R reads the reply, and the same decision path as the app's buttons drafts and sends the creator's email,
// so every fee rule and draft check still applies. Only replies from the invite's manager email are acted on.
import { draftEmail, escalationLines, type EscalationAsk } from "./drafter";
import { loadCreators, loadInvites, type Deps } from "./engine";
import { threadMessages } from "./gmail";
import { decideEscalation } from "./manager";
import { deliver } from "./outbox";
import { stripQuoted } from "./reader";
import { sql } from "./schema";

export type ManagerDecision = "approve" | "refuse" | "own" | "unclear";
export type ManagerReading = { decision: ManagerDecision; postDate: string | null; maxFee: number | null; message: string; note: string };

export type ManagerContext = {
  creatorName: string; inviteId: string; asked: string[]; approve: string; refuse: string; postDeadline: string; today: string;
  question?: string; // set when the creator asked a question the file can't answer: the manager's reply is the answer
};
/** Returns the model's raw answer. May throw. Tests use a fake. */
export interface ManagerReader { read(text: string, ctx: ManagerContext): Promise<unknown> }

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Validates the model's JSON; anything invalid is "unclear" (never a guess). */
export function parseManagerReading(raw: unknown): ManagerReading | null {
  let o = raw;
  if (typeof raw === "string") {
    try { o = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim()); } catch { return null; }
  }
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const decision = (["approve", "refuse", "own", "unclear"] as const).find((d) => d === r.decision);
  if (!decision) return null;
  const postDate = typeof r.post_date === "string" && ISO.test(r.post_date) && !Number.isNaN(Date.parse(r.post_date)) ? r.post_date : null;
  const maxFee = typeof r.max_fee === "number" && Number.isFinite(r.max_fee) && r.max_fee > 0 ? Math.round(r.max_fee) : null;
  const message = typeof r.message_to_creator === "string" ? r.message_to_creator.trim().slice(0, 800) : "";
  const note = typeof r.note === "string" ? r.note.trim().slice(0, 300) : "";
  if (decision === "own" && !message) return { decision: "unclear", postDate: null, maxFee: null, message: "", note };
  return { decision, postDate, maxFee, message, note };
}

/** Plain fallback when Gemini is not available: only a short, clear yes or no is acted on. */
export function keywordReading(text: string): ManagerReading {
  const t = text.trim().toLowerCase();
  const short = t.length <= 200;
  // Agent R is down: a reply that mentions an amount (a fee cap) can't be read safely, so ask rather than ignore it.
  if (/(₹|\brs\.?\s*\d|\binr\b|\d{1,3}(,\d{3})+|(?<!\d)(?!20\d\d\b)\d{4,}|\d\s*k\b)/.test(t))
    return { decision: "unclear", postDate: null, maxFee: null, message: "", note: "The reply mentions an amount and Agent R is unavailable to read it." };
  if (short && /\b(refuse[sd]?|reject(ed)?|decline[sd]?|not approved|don'?t approve|do not approve|cannot|can'?t|no)\b/.test(t))
    return { decision: "refuse", postDate: null, maxFee: null, message: "", note: "Read as Refuse (simple reading, Agent R unavailable)." };
  if (short && /\b(approved?|yes|ok(ay)?|go ahead|agreed?|fine|can be extended|sounds good)\b/.test(t))
    return { decision: "approve", postDate: null, maxFee: null, message: "", note: "Read as Approve (simple reading, Agent R unavailable)." };
  return { decision: "unclear", postDate: null, maxFee: null, message: "", note: "Could not tell what was decided." };
}

async function lastQuestion(campaignId: number, inviteId: string): Promise<string> {
  const r = await sql()`SELECT body FROM replies WHERE campaign_id = ${campaignId} AND invite_id = ${inviteId} AND list = 'processed' ORDER BY id DESC LIMIT 1`;
  return ((r[0]?.body as string | undefined) ?? "").slice(0, 600);
}

/** Tells the manager, in the escalation thread, why their reply was not acted on. */
async function askManagerAgain(deps: Deps, campaignId: number, inviteId: string, to: string, problems: string[]) {
  const d = await draftEmail({
    kind: "escalation_help", creatorName: "", optedOut: false, errors: problems,
    invites: [{ inviteId, campaign: "", deliverables: "", postDeadline: "", max: 0, fee: null }],
  }, null);
  if (!d.ok) return;
  await deliver(deps.store, deps.sender, deps.env, {
    campaignId, inviteId, kind: "escalation_help", intendedTo: to, subject: d.subject, body: d.body,
  }).catch(() => {});
}

/**
 * Acts on one email reply to an escalation. Each Gmail message is handled once (claimed by its id first).
 * Returns what happened, in plain words (also stored as the reply's note).
 */
export async function handleManagerReply(
  deps: Deps, o: { campaignId: number; inviteId: string; from: string; text: string; at: Date; key: string },
): Promise<string> {
  const db = sql();
  const text = stripQuoted(o.text).trim();
  const claimed = await db`INSERT INTO replies (campaign_id, invite_id, list, body, note, received_at, dedupe_key)
    VALUES (${o.campaignId}, ${o.inviteId}, 'manager', ${text}, '', ${o.at}, ${o.key}) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`;
  if (!claimed.length) return "already handled";
  const id = claimed[0].id as number;
  const done = async (note: string) => {
    await db`UPDATE replies SET note = ${note} WHERE id = ${id}`;
    await deps.store.audit("manager", "escalation_email_reply", o.inviteId, note).catch(() => {});
    return note;
  };

  const inv = (await loadInvites(o.campaignId)).find((i) => i.inviteId === o.inviteId);
  if (!inv) return done("Invite not found.");
  const managers = inv.managerEmail.toLowerCase().split(/[,;\s]+/).filter(Boolean);
  // Only the campaign's manager can decide; anyone else replying in the thread is ignored.
  if (!managers.includes(o.from)) return done(`Not acted on: sent by ${o.from || "an unknown sender"}, not by this invite's manager.`);
  if (inv.status !== "ESCALATED") return done(`Not acted on: ${o.inviteId} is ${inv.status}, no decision was waiting.`);
  if (!text) return done("Empty reply, nothing to act on.");

  const c = (await loadCreators(o.campaignId)).get(inv.creatorId)!;
  const ask: EscalationAsk = { requestedFee: inv.requestedFee, requestedPostDate: inv.requestedPostDate, postDeadline: inv.postDeadline,
    currentOffer: inv.currentOffer, standard: c.standard, max: c.max };
  const lines = escalationLines(ask);
  let reading: ManagerReading = keywordReading(text);
  if (deps.managerReader) {
    try {
      reading = parseManagerReading(await deps.managerReader.read(text, {
        creatorName: c.name, inviteId: o.inviteId, asked: lines.asked, approve: lines.approve, refuse: lines.refuse,
        postDeadline: inv.postDeadline, today: deps.now().toISOString().slice(0, 10),
        question: ask.isQuestion ? await lastQuestion(o.campaignId, o.inviteId) : undefined,
      })) ?? { decision: "unclear", postDate: null, maxFee: null, message: "", note: "Agent R's reading was not usable." };
    } catch { /* Gemini error: keep the simple reading */ }
  }

  if (reading.decision === "unclear") {
    await askManagerAgain(deps, o.campaignId, o.inviteId, o.from, [`We could not tell what you decided${reading.note ? ` (${reading.note})` : ""}.`]);
    return done(`Unclear, asked the manager again. ${reading.note}`.trim());
  }
  const r = await decideEscalation(deps, {
    campaignId: o.campaignId, inviteId: o.inviteId, decision: reading.decision,
    text: reading.decision === "own" ? reading.message : undefined, postDate: reading.postDate ?? undefined,
    feeCap: reading.maxFee ?? undefined,
  });
  if (!r.ok) {
    await askManagerAgain(deps, o.campaignId, o.inviteId, o.from, [`Your reply could not be sent to the creator: ${r.error}`]);
    return done(`Not sent: ${r.error}`);
  }
  const what = reading.decision === "approve" ? "Approved" : reading.decision === "refuse" ? "Refused" : "Own reply";
  const cap = reading.maxFee ? ` Fee limit ₹${reading.maxFee.toLocaleString("en-IN")} applied.` : "";
  return done(`${what} by email; reply sent to the creator (${r.status}).${cap} ${reading.note}`.trim());
}

/**
 * Looks for the manager's replies in the escalation threads of invites still waiting for a decision.
 * Our own emails (known Gmail message ids) are skipped, so this works even when the manager is the connected account.
 */
export async function pollManagerReplies(deps: Deps): Promise<number> {
  const db = sql();
  const threads = await db`SELECT DISTINCT e.gmail_thread_id AS t, e.campaign_id, e.invite_id, e.sent_at
    FROM emails e JOIN invites i ON i.campaign_id = e.campaign_id AND i.invite_id = e.invite_id
    JOIN campaigns c ON c.id = e.campaign_id
    WHERE e.kind = 'escalation' AND e.state = 'sent' AND e.gmail_thread_id IS NOT NULL
      AND i.status = 'ESCALATED' AND c.archived_at IS NULL`;
  if (!threads.length) return 0;
  const ours = new Set((await db`SELECT gmail_message_id AS m FROM emails WHERE gmail_message_id IS NOT NULL`).map((r) => r.m as string));
  let handled = 0;
  for (const th of threads) {
    const since = new Date(th.sent_at as string).getTime();
    const msgs = await threadMessages(th.t as string).catch(() => []);
    for (const m of msgs) {
      if (ours.has(m.id) || m.at.getTime() <= since || !m.text) continue;
      if ((await db`SELECT 1 FROM replies WHERE dedupe_key = ${"gmail:" + m.id} OR dedupe_key LIKE ${"gmail:" + m.id + ":%"}`).length) continue;
      await handleManagerReply(deps, {
        campaignId: th.campaign_id as number, inviteId: th.invite_id as string, from: m.from, text: m.text, at: m.at, key: `gmail:${m.id}`,
      }).catch(() => {});
      handled++;
    }
  }
  return handled;
}
