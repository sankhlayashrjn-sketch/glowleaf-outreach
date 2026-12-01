// Negotiation rules (PROMPT.md section 5). Pure code: no database, no AI, no clock except what is passed in.
// Agent R only reports meaning and any fee named; this file alone decides money and status.

export type Status = "OPEN" | "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";
// question: asks something without accepting, declining, countering or asking to change terms
export type Intent = "accept" | "decline" | "counter" | "unclear" | "extra_terms" | "stop" | "question";
// answer: restates the uploaded campaign details; off_topic: "we only discuss this campaign" + the details
export type EmailKind = "invite" | "counter" | "clarify" | "reminder" | "confirm" | "polite_no" | "thanks" | "holding" | "answer" | "off_topic";
export type WaitingKind = "invite" | "counter" | "clarify" | "decision"; // decision: reply after a manager escalation decision

export type Reading = {
  intent: Intent;
  fee: number | null;
  extraTerms: string[];
  coveredByDeliverables: boolean;
  aboutCampaign?: boolean; // question: about this collaboration (true) or unrelated (false)
  answerable?: boolean;    // question: fully answerable from the uploaded file (campaign, deliverables, fee, deadline, product)
  requestedPostDate?: string | null; // a different posting date the creator asks for (YYYY-MM-DD)
};

export type InviteState = {
  status: Status;
  standard: number;
  max: number;
  currentOffer: number;
  counterSent: boolean;
  clarifySent: boolean;
  reminderSent: boolean;
  waitingKind: WaitingKind | null;
  waitingSince: Date | null; // when the email at this waiting point was actually SENT
  questionsAnswered?: number; // replies already sent to creator questions (max MAX_QUESTION_REPLIES)
};

export type Decision = {
  status: Status;
  fee: number | null;      // set only when CONFIRMED
  currentOffer: number;
  counterSent: boolean;
  clarifySent: boolean;
  optOut: boolean;         // creator asked not to be emailed again
  escalate: boolean;       // manager gets ESCALATION [INV-xxx]
  email: { kind: EmailKind; fee?: number } | null;
  waitingKind: WaitingKind | null; // a new waiting point starts when this email is sent
  questionsAnswered: number;
};

export const newInvite = (standard: number, max: number): InviteState => ({
  status: "OPEN", standard, max, currentOffer: standard, counterSent: false, clarifySent: false,
  reminderSent: false, waitingKind: null, waitingSince: null,
});

/** Final safety check: a fee may be stored or agreed only if it is a positive number not above max. */
export const isFeeSafe = (fee: number, max: number) => Number.isFinite(fee) && fee > 0 && fee <= max;

export const MAX_QUESTION_REPLIES = 2;

/** Opted-out creators are never emailed. */
export const mayEmail = (optedOut: boolean) => !optedOut;

/** Rule 1: first invite offers the standard fee. */
export function firstInvite(s: InviteState): Decision {
  return base(s, { email: { kind: "invite", fee: s.standard }, waitingKind: "invite" });
}

function base(s: InviteState, o: Partial<Decision>): Decision {
  return {
    status: s.status, fee: null, currentOffer: s.currentOffer, counterSent: s.counterSent,
    clarifySent: s.clarifySent, optOut: false, escalate: false, email: null, waitingKind: null,
    questionsAnswered: s.questionsAnswered ?? 0, ...o,
  };
}

const decline = (s: InviteState, kind: EmailKind | null, optOut = false): Decision =>
  base(s, { status: "DECLINED", email: kind ? { kind } : null, optOut });

function confirm(s: InviteState, fee: number): Decision {
  // Rules 3, 4, 5, 7: any fee up to max is confirmed at that fee.
  return base(s, { status: "CONFIRMED", fee, currentOffer: fee, email: { kind: "confirm", fee } });
}

/**
 * A different posting date is a term the brief doesn't cover (rule 10), whatever label the model gave the reply
 * (it sometimes calls "need till 25 Dec, and 16k" a plain counter). Code makes sure it reaches the manager.
 * A clear no or a stop request still wins.
 */
export function withDateRequest(r: Reading, postDeadline: string): Reading {
  if (!r.requestedPostDate || r.requestedPostDate === postDeadline) return r;
  if (r.intent === "decline" || r.intent === "stop") return r;
  return { ...r, extraTerms: r.extraTerms.length ? r.extraTerms : ["other"], coveredByDeliverables: false };
}

/** Rules 2-11, 13: what to do with one creator reply on an OPEN invite. */
export function decideReply(s: InviteState, r: Reading): Decision {
  if (r.intent === "stop") return decline(s, null, true);          // rule 9: never email again
  if (r.intent === "decline") return decline(s, "thanks");         // rule 8

  // A question (not a decision): answer only from the uploaded campaign details, or say it is out of scope.
  // No status change and no new waiting point, so the reminder / no-response clock keeps running.
  // At most MAX_QUESTION_REPLIES per invite, so the conversation cannot loop forever.
  if (r.intent === "question" && r.extraTerms.length === 0) {
    // About the campaign but not answerable from the uploaded file (duration, theme, audio, a call...): the manager
    // answers it (manager's rule, 2026-12-01). Nothing is sent to the creator until then.
    if (r.aboutCampaign && !r.answerable) return base(s, { status: "ESCALATED", escalate: true, email: null });
    const done = s.questionsAnswered ?? 0;
    if (done >= MAX_QUESTION_REPLIES) return base(s, {});
    return base(s, { email: { kind: r.aboutCampaign ? "answer" : "off_topic", fee: s.currentOffer }, questionsAnswered: done + 1 });
  }

  // Rule 10: extras the brief doesn't cover → hold + escalate the whole invite (even if a fee is also asked).
  if (r.extraTerms.length > 0 && !r.coveredByDeliverables) {
    // No "we are reviewing" email (manager's decision, 2026-12-01): the creator hears back once the manager decides.
    return base(s, { status: "ESCALATED", escalate: true, email: null });
  }

  // A deal needs a clear yes to a specific fee. "Accept" without a fee means the current offer.
  const fee = r.intent === "accept" ? (r.fee ?? s.currentOffer)
            : r.intent === "counter" ? r.fee
            : null;

  if (fee === null || !Number.isFinite(fee) || fee <= 0) return unclear(s); // rules 7/11/13

  if (fee <= s.max) return confirm(s, fee);

  // Above max: counter once with max, never above it.
  if (!s.counterSent) {
    return base(s, {
      counterSent: true, currentOffer: s.max, email: { kind: "counter", fee: s.max }, waitingKind: "counter",
    });
  }
  return decline(s, "polite_no"); // still wants more after the counter
}

function unclear(s: InviteState): Decision {
  if (!s.clarifySent) {
    return base(s, { clarifySent: true, email: { kind: "clarify" }, waitingKind: "clarify" });
  }
  return decline(s, null); // rule 11: still unclear → DECLINED
}

export type Due = { type: "none" } | { type: "reminder" } | { type: "no_response" };

/** Rule 12: one reminder per waiting point, NO_RESPONSE after the limit. Counts from when the email was SENT. */
export function dueAction(s: InviteState, now: Date, reminderAfterMin: number, noResponseAfterMin: number): Due {
  if (s.status !== "OPEN" || !s.waitingSince) return { type: "none" };
  const mins = (now.getTime() - s.waitingSince.getTime()) / 60000;
  if (mins >= noResponseAfterMin) return { type: "no_response" };
  if (mins >= reminderAfterMin && !s.reminderSent) return { type: "reminder" };
  return { type: "none" };
}

/**
 * What the decision reply offers. Approve: a requested later posting date is accepted; a requested fee within
 * the max is accepted (deal confirmed); a fee above the max gets our maximum budget instead (never above it).
 * Refuse / own words: the posting date stays; the fee follows the same rules. Pure code; tested.
 */
export function decisionTerms(
  inv: { postDeadline: string; currentOffer: number; requestedFee: number | null; requestedPostDate: string | null },
  max: number, decision: "approve" | "refuse" | "own",
): { postDeadline: string; fee: number; feeIsMax: boolean; confirmNow: boolean; dateChanged: boolean } {
  const dateChanged = decision === "approve" && !!inv.requestedPostDate && inv.requestedPostDate !== inv.postDeadline;
  const postDeadline = dateChanged ? inv.requestedPostDate! : inv.postDeadline;
  const asked = inv.requestedFee;
  if (asked !== null && asked > 0) {
    if (asked > max) return { postDeadline, fee: max, feeIsMax: true, confirmNow: false, dateChanged };
    return { postDeadline, fee: asked, feeIsMax: false, confirmNow: decision === "approve", dateChanged };
  }
  return { postDeadline, fee: inv.currentOffer, feeIsMax: false, confirmNow: false, dateChanged }; // no fee asked: current offer stands
}
