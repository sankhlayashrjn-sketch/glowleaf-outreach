// What stage each invite is at, in plain words, plus a link to the next step (campaign page).
import type { Status } from "./rules";

export type StageInvite = {
  inviteId: string; status: Status; copyOf: string | null; currentOffer: number;
  waitingKind: "invite" | "counter" | "clarify" | "decision" | null; waitingSince: Date | null; reminderSent: boolean;
  escalationKind?: "question" | null;
};
export type StageEmail = { id: number; kind: string; state: string };
export type Stage = { text: string; tone: "wait" | "action" | "problem" | "done"; link?: { href: string; label: string } };

const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const time = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
const WHAT: Record<string, string> = {
  invite: "invite", counter: "counter offer", clarify: "clarifying question", reminder: "reminder", confirm: "confirmation",
  thanks: "thank-you", polite_no: "polite no", holding: "holding reply", decision: "reply with your decision",
  answer: "answer to their question", off_topic: "out-of-scope reply",
};

/** `last` is the newest email to this creator about this invite (any state), if any. */
export function stageOf(
  i: StageInvite, last: StageEmail | undefined, campaignId: number, waits: { reminderAfterMin: number; noResponseAfterMin: number },
): Stage {
  const outbox = { href: `/outbox?campaign=${campaignId}`, label: "Open outbox" };
  if (i.copyOf) return { text: `Same creator and brief as ${i.copyOf}; follows its result`, tone: "done" };

  // An email waiting for the manager comes first, whatever the status.
  if (last?.state === "pending_review")
    return { text: `${cap(WHAT[last.kind] ?? last.kind)} drafted, waiting for your review`, tone: "action", link: { href: `/review#email-${last.id}`, label: "Review & send" } };
  if (last?.state === "failed")
    return { text: `The ${WHAT[last.kind] ?? last.kind} failed to send`, tone: "problem", link: outbox };
  if (last?.state === "discarded")
    return { text: `You deleted the ${WHAT[last.kind] ?? last.kind} draft, so it was not sent${i.status === "DECLINED" ? "; closed as declined" : ""}`, tone: "done", link: outbox };

  switch (i.status) {
    case "ESCALATED":
      return { text: i.escalationKind === "question" ? "Creator asked a question the brief can't answer; needs your answer" : "Creator asked for something outside the brief; needs your decision",
        tone: "action", link: { href: `#decide-${i.inviteId}`, label: i.escalationKind === "question" ? "Answer" : "Decide" } };
    case "CONFIRMED":
      return { text: last?.kind === "confirm" ? "Deal agreed; confirmation sent" : "Deal agreed", tone: "done", link: outbox };
    case "DECLINED":
      return { text: "Closed", tone: "done" };
    case "NO_RESPONSE":
      return { text: "No reply after the reminder; closed", tone: "done" };
  }

  // OPEN
  if (!i.waitingSince) return { text: "Sending…", tone: "wait", link: outbox };
  const sentWhat =
    i.waitingKind === "counter" ? `Counter offer (${money(i.currentOffer)}) sent`
    : i.waitingKind === "clarify" ? "Clarifying question sent"
    : i.waitingKind === "decision" ? "Your decision sent to the creator"
    : `Invite (${money(i.currentOffer)}) sent`;
  const at = (min: number) => new Date(i.waitingSince!.getTime() + min * 60000);
  const next = i.reminderSent
    ? `reminder sent; closes as no response at ${time(at(waits.noResponseAfterMin))}`
    : `reminder at ${time(at(waits.reminderAfterMin))}`;
  return { text: `${sentWhat}; waiting for the creator's reply (${next})`, tone: "wait", link: { href: outbox.href, label: "See what was sent" } };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
