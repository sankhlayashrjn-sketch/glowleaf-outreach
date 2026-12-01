import { describe, expect, it } from "vitest";
import { stageOf, type StageInvite } from "@/lib/stage";

const waits = { reminderAfterMin: 30, noResponseAfterMin: 60 };
const sent = new Date("2026-12-01T07:00:00Z"); // 12:30 IST
const open = (o: Partial<StageInvite> = {}): StageInvite => ({
  inviteId: "INV-001", status: "OPEN", copyOf: null, currentOffer: 10000, waitingKind: "invite", waitingSince: sent, reminderSent: false, ...o,
});

describe("stage of an invite", () => {
  it("draft waiting in review mode → link to that draft", () => {
    const s = stageOf(open({ waitingSince: null }), { id: 42, kind: "invite", state: "pending_review" }, 2, waits);
    expect(s.text).toBe("Invite drafted, waiting for your review");
    expect(s.link).toEqual({ href: "/review#email-42", label: "Review & send" });
    expect(s.tone).toBe("action");
  });
  it("a confirmation waiting for review shows even though the deal is confirmed", () => {
    expect(stageOf(open({ status: "CONFIRMED" }), { id: 7, kind: "confirm", state: "pending_review" }, 2, waits).text)
      .toBe("Confirmation drafted, waiting for your review");
  });
  it("invite sent → waiting, with the reminder time", () => {
    const s = stageOf(open(), { id: 1, kind: "invite", state: "sent" }, 2, waits);
    expect(s.text).toBe("Invite (₹10,000) sent; waiting for the creator's reply (reminder at 01:00 pm)");
    expect(s.link).toEqual({ href: "/outbox?campaign=2", label: "See what was sent" });
  });
  it("after the reminder → shows when it closes", () => {
    expect(stageOf(open({ reminderSent: true }), { id: 2, kind: "reminder", state: "sent" }, 2, waits).text)
      .toContain("reminder sent; closes as no response at 01:30 pm");
  });
  it("counter and clarification say what was sent", () => {
    expect(stageOf(open({ waitingKind: "counter", currentOffer: 14000 }), undefined, 2, waits).text).toMatch(/^Counter offer \(₹14,000\) sent/);
    expect(stageOf(open({ waitingKind: "clarify" }), undefined, 2, waits).text).toMatch(/^Clarifying question sent/);
  });
  it("failed send → outbox", () => {
    const s = stageOf(open(), { id: 3, kind: "counter", state: "failed" }, 2, waits);
    expect(s).toMatchObject({ tone: "problem", text: "The counter offer failed to send", link: { href: "/outbox?campaign=2" } });
  });
  it("deleted draft → says it was not sent and the invite closed", () => {
    expect(stageOf(open({ status: "DECLINED" }), { id: 9, kind: "counter", state: "discarded" }, 2, waits).text)
      .toBe("You deleted the counter offer draft, so it was not sent; closed as declined");
  });
  it("escalated → needs a decision, jumps to the decision panel", () => {
    expect(stageOf(open({ status: "ESCALATED" }), { id: 4, kind: "holding", state: "sent" }, 2, waits))
      .toMatchObject({ tone: "action", link: { href: "#decide-INV-001", label: "Decide" } });
  });
  it("finished and duplicate invites", () => {
    expect(stageOf(open({ status: "CONFIRMED" }), { id: 5, kind: "confirm", state: "sent" }, 2, waits).text).toBe("Deal agreed; confirmation sent");
    expect(stageOf(open({ status: "NO_RESPONSE" }), undefined, 2, waits).text).toBe("No reply after the reminder; closed");
    expect(stageOf(open({ copyOf: "INV-001", inviteId: "INV-012" }), undefined, 2, waits).text).toMatch(/follows its result/);
  });
});
