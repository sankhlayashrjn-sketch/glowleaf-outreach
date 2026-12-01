// Agent R, job 2: drafting (PROMPT.md 7.2 and guardrails 15-17).
// Code builds the subject and the fixed facts (invite IDs, fees, deliverables, deadline, summary lines).
// The model writes only an opening and a closing paragraph. Code then checks the whole draft; any failure,
// or any model error, falls back to a plain standard template.
import { decisionTerms, type EmailKind } from "./rules";

// decision: reply to the creator after the manager decides on an escalation (PROMPT.md 5.1)
// progress: 2-hour progress summary to the manager (its own subject; the final summary is still sent once)
// escalation_help: tells the manager, in the escalation thread, why their email reply was not acted on
export type DraftKind = EmailKind | "decision" | "escalation" | "escalation_help" | "summary" | "roster_error" | "progress";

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
  ask?: EscalationAsk;           // escalation: structured ask, to say exactly what each decision sends
  summaryLines?: string[];       // summary: exact lines
  errors?: string[];             // roster_error
  decision?: "approve" | "refuse" | "own"; // decision: what the manager chose
  ownText?: string;              // decision "own": the manager's own words
  notes?: string;                // redraft: the manager's notes (wording only)
  threadTags?: string[];         // creator emails: every invite ID of this creator's thread, so all emails share one subject
  creatorProposed?: boolean;     // confirm: the agreed fee is the one the creator asked for
  approvedChange?: boolean;      // decision / confirm: the creator's later posting date was approved
  feeIsMax?: boolean;            // decision: the creator asked above the max, so we offer the max
  firmDate?: boolean;            // decision: the manager set a posting date that is NOT the one the creator asked for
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
const FEE_KINDS: DraftKind[] = ["invite", "counter", "confirm", "reminder", "decision", "answer", "off_topic"];
const isManager = (k: DraftKind) => k === "escalation" || k === "escalation_help" || k === "summary" || k === "roster_error" || k === "progress";

export function subjectFor(i: DraftInput): string {
  if (i.kind === "summary") return "Creator outreach summary";
  if (i.kind === "progress") return "Creator outreach progress (2 hours)";
  if (i.kind === "roster_error") return "ROSTER ERROR: Creator outreach not started";
  if (i.kind === "escalation" || i.kind === "escalation_help") return `ESCALATION [${i.invites[0].inviteId}]`; // same thread
  // Every email to a creator uses the same subject, starting with all invite IDs of their thread,
  // so the whole negotiation stays in one email conversation (PROMPT.md 4: follow-ups keep both IDs).
  const ids = i.threadTags?.length ? i.threadTags : i.invites.map((v) => v.inviteId);
  return `${ids.map((id) => `[${id}]`).join("")} Glowleaf collaboration`;
}

/** What the creator asked, for an escalation (saved at escalation time). */
export type EscalationAsk = {
  requestedFee: number | null; requestedPostDate: string | null;
  postDeadline: string; currentOffer: number; standard: number; max: number;
  isQuestion?: boolean; // the creator asked a question the uploaded file can't answer: the manager answers it
};

/** One line saying what a decision will send. Uses the same rules as the real reply (decisionTerms). */
function outcome(a: EscalationAsk, d: "approve" | "refuse"): string {
  const t = decisionTerms(a, a.max, d);
  const date = t.dateChanged ? `we accept posting by ${niceDate(t.postDeadline)}` : `the posting date stays ${niceDate(t.postDeadline)}`;
  const fee = t.confirmNow ? `the deal is confirmed at ${money(t.fee)}`
    : t.feeIsMax ? `we offer our maximum budget of ${money(t.fee)}, and the creator confirms`
    : `we offer ${money(t.fee)}, and the creator confirms`;
  return `${date}; ${fee}.`;
}

/** Plain-words lines: what the creator asked, and exactly what Approve / Refuse will send. */
export function escalationLines(a: EscalationAsk): { asked: string[]; approve: string; refuse: string; isQuestion: boolean } {
  const asked: string[] = [];
  if (a.isQuestion)
    return { asked: ["A question about the collaboration that the uploaded file can't answer (see their message)"], approve: "", refuse: "", isQuestion: true };
  if (a.requestedPostDate && a.requestedPostDate !== a.postDeadline)
    asked.push(`A later posting date: ${niceDate(a.requestedPostDate)} (now ${niceDate(a.postDeadline)})`);
  if (a.requestedFee !== null)
    asked.push(`A fee of ${money(a.requestedFee)} (standard ${money(a.standard)}, max ${money(a.max)})${a.requestedFee > a.max ? ", above the max" : ""}`);
  return { asked, approve: outcome(a, "approve"), refuse: outcome(a, "refuse"), isQuestion: false };
}

/** Agreed payment terms (decided by the manager, 2026-12-01). Code-filled; Agent R cannot change them. */
export const PAYMENT_TERMS = "100% of the agreed fee within 7 days of the content going live, against your invoice.";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** "2026-12-12" → "12th December 2026" (manager's format, 2026-12-01). Unparseable dates are shown as given. */
export function niceDate(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m || +m[2] < 1 || +m[2] > 12) return d;
  return `${ordinal(+m[3])} ${MONTHS[+m[2] - 1]} ${m[1]}`;
}

/** One invite's terms as a short bulleted block (sentence case, no capital-letter headings). */
function termLines(v: InviteFacts, fee: string | null, dateNote = ""): string {
  return [
    `• Campaign: ${v.campaign} (${v.inviteId})`,
    `• Deliverables: ${v.deliverables}`,
    ...(fee ? [`• ${fee}`] : []),
    `• Post by: ${niceDate(v.postDeadline)}${dateNote}`,
  ].join("\n");
}
/** A heading line followed directly by its items; blocks for several invites are separated by one blank line. */
const section = (heading: string, blocks: string[]) => `${heading}\n${blocks.join("\n\n")}`;

/** The fixed part. Agent R cannot change it. */
function factsFor(i: DraftInput): string {
  if (i.kind === "summary" || i.kind === "progress") return (i.summaryLines ?? []).join("\n");
  if (i.kind === "roster_error") return (i.errors ?? []).map((e) => `- ${e}`).join("\n");
  if (i.kind === "escalation_help") return [`Invite ID: ${i.invites[0].inviteId}`, ...(i.errors ?? []).map((e) => `- ${e}`)].join("\n");
  if (i.kind === "escalation") {
    const v = i.invites[0];
    const parts = [[
      `Invite ID: ${v.inviteId}`, `Creator: ${i.creatorName}`, `Campaign: ${v.campaign}`,
      `Creator asked for: ${i.creatorRequest ?? ""}`, `Current offer: ${v.fee === null ? "-" : money(v.fee)}`,
    ].join("\n")];
    if (i.ask) {
      const e = escalationLines(i.ask);
      if (e.asked.length) parts.push(section("What they asked:", [e.asked.map((x) => `• ${x}`).join("\n")]));
      if (e.isQuestion) parts.push(
        "This is not covered by the brief we hold, so we have not answered it. Nothing has been sent to the creator yet.",
        "How to answer: reply to this email with the answer you want the creator to get, in your own words. We pass it on to them together with the campaign details. You can also answer on the campaign page in the app.");
      else parts.push(section("What each decision sends:", [[`• Approve: ${e.approve}`, `• Refuse: ${e.refuse}`,
        "• Your own reply: your words, with the current terms."].join("\n")]),
        "Nothing has been sent to the creator yet; they hear back once you decide.",
        "How to decide: reply to this email with Approve or Refuse, or tell us what to say to the creator (for example a different posting date, or a hard limit on the fee). You can also use the buttons on the campaign page in the app.");
    }
    return parts.join("\n\n");
  }
  if (i.kind === "counter") {
    // The creator asked for more than the approved max: state our maximum budget plainly, with what it covers.
    return [
      section("Our maximum budget for this collaboration:", i.invites.map((v) => termLines(v, `Our maximum budget: ${money(v.fee ?? 0)}`))),
      i.invites.length > 1 ? "These are the highest fees we can offer for these deliverables." : "This is the highest fee we can offer for these deliverables.",
    ].join("\n\n");
  }
  if (i.kind === "decision") {
    // The terms that now apply after the manager's decision: approved posting date and the fee the rules allow.
    const note = i.firmDate ? " (firm deadline)" : i.approvedChange ? " (the later date you asked for)" : "";
    const v0 = i.invites[0];
    return [
      section(i.decision === "approve" ? "The updated terms:" : "Our offer:",
        i.invites.map((v) => termLines(v, i.feeIsMax ? `Our maximum budget: ${money(v.fee ?? 0)}` : `Fee: ${money(v.fee ?? 0)}`, note))),
      ...(i.firmDate ? [`Please note: we could not move the posting date as late as you proposed. ${niceDate(v0.postDeadline)} is the latest date we can accept, and it is a firm deadline, so the content needs to go live on or before it.`] : []),
      ...(i.feeIsMax ? ["This is the highest fee we can offer for these deliverables."] : []),
    ].join("\n\n");
  }
  if (i.kind === "answer" || i.kind === "off_topic") {
    // Only the uploaded campaign data, nothing else: this is the whole answer to any question.
    return section("The collaboration details:", i.invites.map((v) => termLines(v, `Fee: ${money(v.fee ?? 0)}`)));
  }
  if (i.kind === "polite_no") {
    // Still above the max after our counter: close politely, restating what we could offer.
    return i.invites.map((v) => [
      `• Campaign: ${v.campaign} (${v.inviteId})`,
      `• Deliverables: ${v.deliverables}`,
      `• Our maximum budget was: ${money(v.max)}`,
    ].join("\n")).join("\n\n");
  }
  if (i.kind === "confirm") {
    const last = [...i.invites].sort((a, b) => a.postDeadline.localeCompare(b.postDeadline)).at(-1)!;
    return [
      section("What we have agreed:", i.invites.map((v) => termLines(v, `Agreed fee: ${money(v.fee ?? 0)}`))),
      `Payment: ${PAYMENT_TERMS}`,
      section("Next steps:", [[
        `1. Create the content and post it on or before ${niceDate(last.postDeadline)}.`,
        "2. Once it is live, reply to this email with the post links and your invoice.",
        "3. We will pay within 7 days of the content going live.",
      ].join("\n")]),
    ].join("\n\n");
  }
  const showFee = FEE_KINDS.includes(i.kind);
  return i.invites
    .map((v) => {
      const lines = [`• Campaign: ${v.campaign} (${v.inviteId})`];
      if (showFee || i.kind === "holding" || i.kind === "clarify") lines.push(`• Deliverables: ${v.deliverables}`);
      if (showFee) lines.push(`• Fee: ${money(v.fee ?? 0)}`, `• Post by: ${niceDate(v.postDeadline)}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

const TEMPLATES: Record<DraftKind, Wording> = {
  invite: { opening: "We would love to work with you on a Glowleaf collaboration. Here are the details.", closing: "Please reply to this email to let us know if this works for you." },
  counter: {
    opening: "Thank you for getting back to us and sharing your rate. We really like your work and would love to have you on this campaign. We have looked at our budget carefully, and below is the most we can offer for this collaboration.",
    closing: "If this works for you, just reply to this email and we will confirm everything straight away. We are really looking forward to working with you.",
  },
  clarify: { opening: "Thanks for your reply. We were not completely sure what you meant.", closing: "Could you tell us in a line whether you would like to go ahead, and at what fee?" },
  reminder: { opening: "A gentle reminder about our collaboration offer.", closing: "Please reply when you can and let us know what you think." },
  confirm: {
    opening: "Thank you for accepting our offer. We are delighted to confirm our collaboration on this campaign. Here is a summary of everything we have agreed, so we are both on the same page.",
    closing: "We are really looking forward to working with you and seeing what you create. If anything is unclear, or if anything changes on your side, just reply to this email and we will sort it out.",
  },
  thanks: { opening: "Thank you for letting us know. We understand.", closing: "We hope to work together another time." },
  polite_no: {
    opening: "Thank you for considering our offer and for being open with us about your rate. Unfortunately our budget for this campaign is fixed, and we cannot go beyond the amount below.",
    closing: "We really appreciate your time and would love to work with you on a future campaign.",
  },
  holding: { opening: "Thank you for your reply. We have noted your request and passed it to our team.", closing: "We will get back to you soon." },
  escalation: { opening: "A creator has asked for something outside the brief. Please decide how to reply.", closing: "" },
  escalation_help: {
    opening: "We could not act on your reply to this escalation, so nothing has been sent to the creator.",
    closing: "Please reply to this email with Approve or Refuse, or tell us what to say to the creator. You can also decide on the campaign page in the app.",
  },
  summary: { opening: "All invitations are now closed or accounted for. Final status of each:", closing: "" },
  roster_error: { opening: "The uploaded file has problems, so no creator was contacted:", closing: "Please fix these and upload again." },
  progress: {
    opening: "It has been 2 hours since this roster was uploaded. Here is where every invitation stands right now (OPEN means still in progress):",
    closing: "You will get the final summary once every invitation is finished.",
  },
  decision: { opening: "Thank you for your patience while we looked at your request.", closing: "Please reply to confirm you are happy to go ahead at this fee." },
  answer: {
    opening: "Thank you for your question. Here are the details of the collaboration we are offering.",
    closing: "If you are happy to go ahead, just reply to confirm. If anything about these details is unclear, reply and let us know.",
  },
  off_topic: {
    opening: "Thank you for your message. We would like to keep this conversation to the Glowleaf campaign we invited you to; anything else is outside the scope of this conversation. Here are the details of the collaboration.",
    closing: "If you would like to go ahead, or have a question about these details, just reply to this email.",
  },
};

const DECISION_OPENING = {
  approve: "Good news: we are able to accommodate your request.",
  refuse: "Thank you for your request. Unfortunately we are not able to accommodate it, but we would still love to work with you on the terms below.",
};

function templateFor(i: DraftInput): Wording {
  if (i.kind === "decision" && i.decision && i.decision !== "own") {
    const closing = "If this works for you, just reply to confirm and we will finalise everything straight away.";
    if (i.decision === "approve") {
      const date = i.firmDate
        ? "We have extended the posting date as far as we can. "
        : i.approvedChange ? "We are happy to move the posting date to the later date you asked for. " : "We are able to accommodate your request. ";
      const fee = i.feeIsMax
        ? "On the fee, we have looked at our budget carefully, and the most we can offer for these deliverables is below."
        : "Here are the updated terms.";
      return { opening: `Thank you for your patience while we looked at your request. ${date}${fee}`, closing };
    }
    const fee = i.feeIsMax ? " On the fee, the most we can offer for these deliverables is below." : "";
    return { opening: `${DECISION_OPENING.refuse}${fee}`, closing };
  }
  if (i.kind === "confirm" && i.creatorProposed)
    return {
      opening: i.approvedChange
        ? "Thank you for your patience while we looked at your request. We are happy to go ahead on your terms, including the later posting date you asked for. Here is a summary of everything we have agreed, so we are both on the same page."
        : "Thank you for coming back to us with your proposal. We have reviewed it and are happy to go ahead on your terms. Here is a summary of everything we have agreed, so we are both on the same page.",
      closing: TEMPLATES.confirm.closing,
    };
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
function badNumbers(text: string, allowed: number[], plainOk = false): boolean {
  for (const m of text.matchAll(/(₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/gi)) {
    const n = Number(m[2].replace(/,/g, "")) * (m[3] ? 1000 : 1);
    // plainOk: a manager's answer may state plain numbers ("30 seconds", "1080p"); anything written as money is still checked
    if ((m[1] || m[3] || (!plainOk && n >= 100)) && !allowed.includes(n)) return true;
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
  if (i.kind === "summary" || i.kind === "progress" || i.kind === "roster_error" || i.kind === "escalation_help") {
    if (!d.body.includes(factsFor(i))) return "fixed lines changed";
  }
  const written = `${w.opening}\n${w.closing}`;
  const managerAnswer = i.kind === "answer" && !!i.ownText;
  if (badNumbers(written, fees, managerAnswer)) return "wording states a fee that is not the decided fee";
  // A decision reply or the manager's own answer states what the manager decided, so it may talk about the request. Nothing else may.
  if (!isManager(i.kind) && i.kind !== "decision" && !managerAnswer && EXTRA.test(written)) return "wording mentions extra terms";
  if (i.kind === "holding" && COMMIT.test(written)) return "holding reply must not say yes or no";
  // A firm date we set must never be presented as the creator's own date (manager's rule, 2026-12-01).
  if (i.firmDate && /(date|deadline) (that )?you (asked|requested|wanted|suggested)|(your|the) requested (date|deadline)|aligned|as you (asked|requested)/i.test(written))
    return "wording presents our firm date as the creator's own";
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
  if ((i.kind === "decision" && i.decision === "own") || (i.kind === "answer" && i.ownText)) {
    // The manager's own words still pass the same checks (guardrail 16). An "answer" is the manager's answer to a
    // creator's question, sent together with the campaign details.
    const w = { opening: (i.ownText ?? "").trim(), closing: i.kind === "answer" ? TEMPLATES.answer.closing : TEMPLATES.decision.closing };
    if (!w.opening) return { ok: false, reason: "Please write the reply." };
    const body = compose(i, w);
    const bad = checkDraft(i, { subject, body }, w);
    return bad ? { ok: false, reason: plainReason(bad) } : { ok: true, subject, body, usedTemplate: false };
  }

  if (!writer) return strict ? { ok: false, reason: "Agent R is not available (Gemini is not set up)." } : useTemplate();
  try {
    const context = i.kind === "decision"
      ? `The manager ${i.decision === "approve" ? "APPROVED" : "REFUSED"} the creator's request. ` +
        (i.decision === "approve" && i.firmDate
          ? "IMPORTANT: the manager did NOT accept the date the creator asked for. We extended the posting deadline, but to an earlier date than they wanted. " +
            "Say only that we have extended the posting date as far as we can (the app adds a note that it is a firm deadline and earlier than they proposed; do not repeat it). " +
            "Never say or suggest it is the date they asked for, and never say we are aligned. "
          : i.decision === "approve" && i.approvedChange ? "Say clearly that we are happy to move the posting date to the later date they asked for. " : "") +
        (i.decision === "refuse" ? "Say kindly that we cannot change the terms they asked about, but would still love to work with them. " : "") +
        (i.feeIsMax ? "Their fee is above our budget: say respectfully that below is the most we can offer for these deliverables. " : "Say the updated terms follow below. ") +
        "Do not mention any number or date (the app adds them). In the closing, ask them to reply to confirm and we will finalise everything."
      : i.kind === "confirm"
        ? `This confirms the deal. ${i.creatorProposed ? "The creator proposed a different fee and we have reviewed it and are happy to go ahead with their proposal." : "The creator accepted our offer."} ` +
          (i.approvedChange ? "We also approved the later posting date they asked for; say so. " : "") +
          "Opening (2 sentences): sound warm, professional and decisive, like we thought it through and are glad to go ahead; say a summary of what we agreed follows. " +
          "Closing (1-2 sentences): say we look forward to working with them, and that they can reply to this email with any questions. " +
          "The agreed terms, payment terms and next steps are added by the app; do not restate them or mention any number or date."
        : i.kind === "counter"
          ? "The creator asked for more than our budget allows. Opening (2-3 sentences): thank them for sharing their rate and respect it without repeating it, " +
            "say we really like their work and would love to have them on the campaign, and say that below is the most we can offer for these deliverables " +
            "(the app adds our maximum budget, the deliverables and the posting date; do not mention any number or date). " +
            "Closing (1-2 sentences): if it works for them, they can simply reply to confirm; say we are looking forward to working with them. " +
            "Do not apologise excessively and do not promise anything else."
          : i.kind === "polite_no"
            ? "After our best offer the creator still wants more than our budget. Opening (2 sentences): thank them warmly for their time and honesty, " +
              "and say kindly that our budget for this campaign is fixed and we cannot go beyond the amount shown below (the app adds it; do not mention any number). " +
              "Closing (1 sentence): we would love to work together on a future campaign. Do not leave the door open on this campaign's fee."
            : i.kind === "answer"
              ? "The creator asked a question about this collaboration. Do NOT answer it from your own knowledge and do not add any fact. " +
                "Opening (1-2 sentences): thank them and say the details of the collaboration follow. " +
                "Closing (1 sentence): if they are happy to go ahead they can reply to confirm, or ask about these details. No numbers or dates."
              : i.kind === "off_topic"
                ? "The creator asked about something unrelated to this campaign. Do NOT answer it or comment on it. " +
                  "Opening (2 sentences): thank them, and say politely that we would like to keep this conversation to the Glowleaf campaign we invited them to " +
                  "and that anything else is outside the scope of this conversation; say the details of the collaboration follow. " +
                  "Closing (1 sentence): they can reply to go ahead or with a question about these details. No numbers or dates."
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
