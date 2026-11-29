// Agent R, job 2: drafting (PROMPT.md 7.2 and guardrails 15-17).
// Code builds the subject and the fixed facts (invite IDs, fees, deliverables, deadline, summary lines).
// The model writes only an opening and a closing paragraph. Code then checks the whole draft; any failure,
// or any model error, falls back to a plain standard template.
import type { EmailKind } from "./rules";

// decision: reply to the creator after the manager decides on an escalation (PROMPT.md 5.1)
export type DraftKind = EmailKind | "decision" | "escalation" | "summary" | "roster_error";

export type InviteFacts = {
  inviteId: string;
  campaign: string;
  deliverables: string;
  postDeadline: string;
  max: number;
  fee: number | null; // the fee this email states, decided by rules.ts
};

export type DraftInput = {
  kind: DraftKind;
  creatorName: string;
  optedOut: boolean;
  invites: InviteFacts[];
  lessons?: string[];            // wording-only lessons for this email type
  creatorRequest?: string;       // escalation: what the creator asked for
  summaryLines?: string[];       // summary: exact lines
  errors?: string[];             // roster_error
  decision?: "approve" | "refuse" | "own"; // decision: what the manager chose
  ownText?: string;              // decision "own": the manager's own words
  notes?: string;                // redraft: the manager's notes (wording only)
};

export type Wording = { opening: string; closing: string };

/** Returns wording only. May throw. Tests use a fake. */
export interface Writer {
  write(req: {
    kind: DraftKind; audience: "creator" | "manager"; creatorName: string; lessons: string[];
    notes?: string; context?: string;
  }): Promise<unknown>;
}

export type Draft = { subject: string; body: string; usedTemplate: boolean };
export type DraftResult = ({ ok: true } & Draft) | { ok: false; reason: string };

const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const FEE_KINDS: DraftKind[] = ["invite", "counter", "confirm", "reminder", "decision"];
const isManager = (k: DraftKind) => k === "escalation" || k === "summary" || k === "roster_error";

export function subjectFor(i: DraftInput): string {
  if (i.kind === "summary") return "Creator outreach summary";
  if (i.kind === "roster_error") return "ROSTER ERROR: Creator outreach not started";
  if (i.kind === "escalation") return `ESCALATION [${i.invites[0].inviteId}]`;
  const tag = i.invites.map((v) => `[${v.inviteId}]`).join("");
  const text: Record<string, string> = {
    invite: "Collaboration invitation from Glowleaf", counter: "Our best offer", clarify: "Quick question about your reply",
    reminder: "Reminder: Glowleaf collaboration", confirm: "Confirmed: your Glowleaf collaboration",
    thanks: "Thank you", polite_no: "Thank you for your time", holding: "We have your request",
    decision: "Update on your request",
  };
  return `${tag} ${text[i.kind]}`;
}

/** The fixed part. Agent R cannot change it. */
function factsFor(i: DraftInput): string {
  if (i.kind === "summary") return (i.summaryLines ?? []).join("\n");
  if (i.kind === "roster_error") return (i.errors ?? []).map((e) => `- ${e}`).join("\n");
  if (i.kind === "escalation") {
    const v = i.invites[0];
    return [
      `Invite ID: ${v.inviteId}`, `Creator: ${i.creatorName}`, `Campaign: ${v.campaign}`,
      `Creator asked for: ${i.creatorRequest ?? ""}`, `Current offer: ${v.fee === null ? "-" : money(v.fee)}`,
    ].join("\n");
  }
  const showFee = FEE_KINDS.includes(i.kind);
  return i.invites
    .map((v) => {
      const lines = [`Invite ${v.inviteId}: ${v.campaign}`];
      if (showFee || i.kind === "holding" || i.kind === "clarify") lines.push(`Deliverables: ${v.deliverables}`);
      if (showFee) lines.push(`Fee: ${money(v.fee ?? 0)}`, `Post by: ${v.postDeadline}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

const TEMPLATES: Record<DraftKind, Wording> = {
  invite: { opening: "We would love to work with you on a Glowleaf collaboration. Here are the details.", closing: "Please reply to this email to let us know if this works for you." },
  counter: { opening: "Thank you for getting back to us. This is the best we can offer for this collaboration.", closing: "Please let us know if this works for you." },
  clarify: { opening: "Thanks for your reply. We were not completely sure what you meant.", closing: "Could you tell us in a line whether you would like to go ahead, and at what fee?" },
  reminder: { opening: "A gentle reminder about our collaboration offer.", closing: "Please reply when you can and let us know what you think." },
  confirm: { opening: "Wonderful, we are happy to confirm our collaboration.", closing: "We will be in touch with next steps. Thank you!" },
  thanks: { opening: "Thank you for letting us know. We understand.", closing: "We hope to work together another time." },
  polite_no: { opening: "Thank you for considering this. Unfortunately we cannot go beyond our last offer.", closing: "We appreciate your time and hope to work together another time." },
  holding: { opening: "Thank you for your reply. We have noted your request and passed it to our team.", closing: "We will get back to you soon." },
  escalation: { opening: "A creator has asked for something outside the brief. Please decide how to reply.", closing: "You can decide in the app." },
  summary: { opening: "All invitations are now closed or accounted for. Final status of each:", closing: "" },
  roster_error: { opening: "The uploaded file has problems, so no creator was contacted:", closing: "Please fix these and upload again." },
  decision: { opening: "Thank you for your patience while we looked at your request.", closing: "Please reply to confirm you are happy to go ahead at this fee." },
};

const DECISION_OPENING = {
  approve: "Good news: we are able to accommodate your request.",
  refuse: "Thank you for your request. Unfortunately we are not able to accommodate it, but we would still love to work with you on the terms below.",
};

function templateFor(i: DraftInput): Wording {
  if (i.kind === "decision" && i.decision && i.decision !== "own")
    return { opening: DECISION_OPENING[i.decision], closing: TEMPLATES.decision.closing };
  return TEMPLATES[i.kind];
}

function compose(i: DraftInput, w: Wording): string {
  const greet = isManager(i.kind) ? "Hi," : `Hi ${i.creatorName},`;
  const sign = isManager(i.kind) ? "Glowleaf Outreach Agent" : "Warm regards,\nTeam Glowleaf";
  return [greet, w.opening, factsFor(i), w.closing, sign].filter((p) => p.trim() !== "").join("\n\n");
}

/** Parse the model's answer; anything else → null. */
function parseWording(raw: unknown): Wording | null {
  let o = raw;
  if (typeof raw === "string") {
    try { o = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim()); } catch { return null; }
  }
  if (!o || typeof o !== "object") return null;
  const { opening, closing } = o as Record<string, unknown>;
  if (typeof opening !== "string" || typeof closing !== "string") return null;
  if (!opening.trim() || opening.length > 600 || closing.length > 600) return null;
  return { opening: opening.trim(), closing: closing.trim() };
}

const EXTRA = /exclusiv|ad[\s-]?(usage|reuse|rights)|usage rights|whitelist|free product/i;
const COMMIT = /\b(agree|accept|approve|approved|refuse|decline|declined|reject|cannot do|can't do|unable to|happy to do|yes|sure|of course|no problem)\b/i;

/** Money-like numbers in model-written text: every one must be an allowed fee. */
function badNumbers(text: string, allowed: number[]): boolean {
  for (const m of text.matchAll(/(₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/gi)) {
    const n = Number(m[2].replace(/,/g, "")) * (m[3] ? 1000 : 1);
    if ((m[1] || m[3] || n >= 100) && !allowed.includes(n)) return true;
  }
  return false;
}

/** Guardrail 16: the whole draft must pass. Returns a reason, or null when fine. */
export function checkDraft(i: DraftInput, d: { subject: string; body: string }, w: Wording): string | null {
  if (i.optedOut) return "creator opted out";
  if (d.subject !== subjectFor(i)) return "wrong subject";
  const fees = i.invites.map((v) => v.fee).filter((f): f is number => f !== null);
  if (i.invites.some((v) => v.fee !== null && v.fee > v.max)) return "fee above max";
  for (const v of i.invites) {
    if (!d.body.includes(v.inviteId)) return "missing invite ID";
    if (FEE_KINDS.includes(i.kind) && v.fee !== null && !d.body.includes(money(v.fee))) return "fee missing or changed";
  }
  if (i.kind === "summary" || i.kind === "roster_error") {
    if (!d.body.includes(factsFor(i))) return "fixed lines changed";
  }
  const written = `${w.opening}\n${w.closing}`;
  if (badNumbers(written, fees)) return "wording states a fee that is not the decided fee";
  // A decision reply states the manager's decision, so it may talk about the request. Nothing else may.
  if (!isManager(i.kind) && i.kind !== "decision" && EXTRA.test(written)) return "wording mentions extra terms";
  if (i.kind === "holding" && COMMIT.test(written)) return "holding reply must not say yes or no";
  return null;
}

/** Plain-words reason for the manager, or null if the redraft note is allowed (guardrail 24). */
export function checkNotes(i: DraftInput, notes: string): string | null {
  const fees = i.invites.map((v) => v.fee).filter((f): f is number => f !== null);
  const max = Math.min(...i.invites.map((v) => v.max));
  for (const m of notes.matchAll(/(₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/gi)) {
    const n = Number(m[2].replace(/,/g, "")) * (m[3] ? 1000 : 1);
    if (!(m[1] || m[3] || n >= 100) || fees.includes(n)) continue;
    if (Number.isFinite(max) && n > max)
      return `This note asks for ${money(n)}, but the most this creator can be offered is ${money(max)}. Fees are set by the rules, not by redraft notes.`;
    return `This note mentions ${money(n)}, but this email must state ${fees.length ? fees.map(money).join(" / ") : "no fee"}. Fees are set by the rules, not by redraft notes.`;
  }
  if (i.kind !== "decision" && EXTRA.test(notes))
    return "Agent R can't agree to or refuse extra requests (like exclusivity or ad use) in a redraft. Use the escalation decision buttons on the campaign page instead.";
  if (/\b(status|confirmed|declined|subject|max(imum)? fee|limit|rule)\b/i.test(notes))
    return "Redraft notes can only change wording, tone and layout. They can't change fees, limits, rules, statuses or the subject.";
  return null;
}

const PLAIN: Record<string, string> = {
  "wrong subject": "the subject was changed",
  "fee above max": "it would offer more than this creator's maximum fee",
  "missing invite ID": "an invite ID was left out",
  "fee missing or changed": "the fee was changed or left out",
  "fixed lines changed": "the fixed summary lines were changed",
  "wording states a fee that is not the decided fee": "the wording mentions a fee that is not the one the rules decided",
  "wording mentions extra terms": "the wording mentions extra terms like exclusivity or ad use",
  "holding reply must not say yes or no": "a holding reply must not say yes or no to the request",
};
export const plainReason = (r: string) => (PLAIN[r] ? `The draft was blocked because ${PLAIN[r]}.` : r);

/**
 * Drafts one email. Normally a failed check falls back to the standard template.
 * With `strict` (redraft) a failure is returned with a plain reason instead, and the previous draft stays.
 */
export async function draftEmail(i: DraftInput, writer: Writer | null, strict = false): Promise<DraftResult> {
  if (i.optedOut) return { ok: false, reason: "creator opted out" }; // never email opted-out creators
  if (i.invites.some((v) => v.fee !== null && v.fee > v.max)) return { ok: false, reason: "fee above max" };

  const subject = subjectFor(i);
  const useTemplate = (): DraftResult => ({ ok: true, subject, body: compose(i, templateFor(i)), usedTemplate: true });
  const failOr = (reason: string): DraftResult => (strict ? { ok: false, reason: plainReason(reason) } : useTemplate());

  if (i.notes) {
    const bad = checkNotes(i, i.notes);
    if (bad) return { ok: false, reason: bad };
  }
  if (i.kind === "decision" && i.decision === "own") {
    // The manager's own words still pass the same checks (guardrail 16).
    const w = { opening: (i.ownText ?? "").trim(), closing: TEMPLATES.decision.closing };
    if (!w.opening) return { ok: false, reason: "Please write the reply." };
    const body = compose(i, w);
    const bad = checkDraft(i, { subject, body }, w);
    return bad ? { ok: false, reason: plainReason(bad) } : { ok: true, subject, body, usedTemplate: false };
  }

  if (!writer) return strict ? { ok: false, reason: "Agent R is not available (Gemini is not set up)." } : useTemplate();
  try {
    const context = i.kind === "decision"
      ? `The manager ${i.decision === "approve" ? "APPROVED" : "REFUSED"} the creator's extra request. State that decision kindly. Do not mention any fee. In the closing, ask them to reply to confirm they are happy to go ahead at the fee shown.`
      : undefined;
    const w = parseWording(
      await writer.write({
        kind: i.kind, audience: isManager(i.kind) ? "manager" : "creator", creatorName: i.creatorName,
        lessons: i.lessons ?? [], notes: i.notes, context,
      }),
    );
    if (!w) return failOr("Agent R returned something unusable.");
    const body = compose(i, w);
    const bad = checkDraft(i, { subject, body }, w);
    if (bad) return failOr(bad);
    return { ok: true, subject, body, usedTemplate: false };
  } catch {
    return failOr("Agent R had an error. Please try again."); // guardrail 17: Gemini error → standard template
  }
}
