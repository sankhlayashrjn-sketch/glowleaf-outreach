import { describe, expect, it } from "vitest";
import { draftEmail, type DraftInput } from "@/lib/drafter";
import { decisionTerms } from "@/lib/manager";
import { parseReading } from "@/lib/reader";
import { decideReply, newInvite, withDateRequest, type Reading } from "@/lib/rules";

// Yash (INV-002): standard ₹12,000, max ₹15,000, post by 20 Dec; asked for 25 Dec and ₹16,000.
const yash = { postDeadline: "2026-12-20", currentOffer: 12000, requestedFee: 16000, requestedPostDate: "2026-12-25" };

describe("what the decision reply offers", () => {
  it("approve, fee above max (Yash): new date accepted, our maximum budget offered, not confirmed yet", () => {
    expect(decisionTerms(yash, 15000, "approve")).toEqual({ postDeadline: "2026-12-25", fee: 15000, feeIsMax: true, confirmNow: false, dateChanged: true });
  });
  it("approve, fee within max: new date and their fee, deal confirmed", () => {
    expect(decisionTerms({ ...yash, requestedFee: 14000 }, 15000, "approve"))
      .toEqual({ postDeadline: "2026-12-25", fee: 14000, feeIsMax: false, confirmNow: true, dateChanged: true });
  });
  it("refuse: date stays, fee still follows the rules, nothing confirmed", () => {
    expect(decisionTerms(yash, 15000, "refuse")).toEqual({ postDeadline: "2026-12-20", fee: 15000, feeIsMax: true, confirmNow: false, dateChanged: false });
  });
  it("approve with no fee asked: current offer stands with the new date", () => {
    expect(decisionTerms({ ...yash, requestedFee: null }, 15000, "approve"))
      .toEqual({ postDeadline: "2026-12-25", fee: 12000, feeIsMax: false, confirmNow: false, dateChanged: true });
  });
  it("never above the max, whatever was asked", () => {
    for (const asked of [15001, 20000, 1e9]) expect(decisionTerms({ ...yash, requestedFee: asked }, 15000, "approve").fee).toBe(15000);
  });
});

describe("the decision email states the approved terms", () => {
  const base: DraftInput = { kind: "decision", decision: "approve", creatorName: "Yash", optedOut: false, approvedChange: true, feeIsMax: true,
    invites: [{ inviteId: "INV-002", campaign: "Health Campaign", deliverables: "2 Reel & 2 stories", postDeadline: "2026-12-25", max: 15000, fee: 15000 }] };
  it("Yash's reply: later date accepted + our maximum budget", async () => {
    const r = await draftEmail(base, null);
    if (!r.ok) throw new Error();
    for (const s of ["move the posting date to the later date you asked for", "The updated terms:",
      "Post by: 25th December 2026 (the later date you asked for)", "Our maximum budget: ₹15,000", "highest fee we can offer", "reply to confirm"])
      expect(r.body).toContain(s);
    expect(r.body).not.toContain("₹12,000");
    expect(r.body).not.toContain("20 December");
  });
  it("approve and confirm: the confirmation mentions the later date", async () => {
    const r = await draftEmail({ ...base, kind: "confirm", creatorProposed: true, feeIsMax: false,
      invites: [{ ...base.invites[0], fee: 14000 }] }, null);
    if (!r.ok) throw new Error();
    expect(r.body).toContain("including the later posting date you asked for");
    expect(r.body).toContain("Agreed fee: ₹14,000");
    expect(r.body).toContain("Post by: 25th December 2026");
  });
});

describe("the escalation email tells the manager exactly what each decision sends", () => {
  it("Yash: asked date + fee above max", async () => {
    const r = await draftEmail({ kind: "escalation", creatorName: "Yash", optedOut: false, creatorRequest: "need till 25th December, 16,000",
      invites: [{ inviteId: "INV-002", campaign: "Health Campaign", deliverables: "2 Reel & 2 stories", postDeadline: "2026-12-20", max: 15000, fee: 12000 }],
      ask: { requestedFee: 16000, requestedPostDate: "2026-12-25", postDeadline: "2026-12-20", currentOffer: 12000, standard: 12000, max: 15000 } }, null);
    if (!r.ok) throw new Error();
    for (const s of [
      "A later posting date: 25th December 2026 (now 20th December 2026)",
      "A fee of ₹16,000 (standard ₹12,000, max ₹15,000), above the max",
      "Approve: we accept posting by 25th December 2026; we offer our maximum budget of ₹15,000, and the creator confirms.",
      "Refuse: the posting date stays 20th December 2026; we offer our maximum budget of ₹15,000, and the creator confirms.",
      "Nothing has been sent to the creator yet"]) expect(r.body).toContain(s);
    expect(r.subject).toBe("ESCALATION [INV-002]");
  });
});

describe("a new posting date always reaches the manager", () => {
  const r = (o: Partial<Reading>): Reading => ({ intent: "counter", fee: 16000, extraTerms: [], coveredByDeliverables: false, requestedPostDate: "2026-12-25", ...o });
  const s = newInvite(12000, 15000);
  it("even when the model labels it a plain counter", () => {
    expect(decideReply(s, withDateRequest(r({}), "2026-12-20")).status).toBe("ESCALATED");
  });
  it("even when labelled accept", () => {
    expect(decideReply(s, withDateRequest(r({ intent: "accept", fee: null }), "2026-12-20")).status).toBe("ESCALATED");
  });
  it("not when it is the same date, or the creator says no / stop", () => {
    expect(decideReply(s, withDateRequest(r({ requestedPostDate: "2026-12-20" }), "2026-12-20")).status).toBe("OPEN"); // plain counter
    expect(decideReply(s, withDateRequest(r({ intent: "decline" }), "2026-12-20")).status).toBe("DECLINED");
    expect(decideReply(s, withDateRequest(r({ intent: "stop" }), "2026-12-20")).status).toBe("DECLINED");
  });
});

describe("reading a requested posting date", () => {
  it("keeps a real date", () => {
    expect(parseReading({ intent: "extra_terms", fee: 16000, requested_post_date: "2026-12-25" })?.reading.requestedPostDate).toBe("2026-12-25");
  });
  it("ignores anything that is not a real date", () => {
    for (const v of ["25 Dec", "2026-02-30", "", null, 123]) expect(parseReading({ intent: "extra_terms", requested_post_date: v })?.reading.requestedPostDate).toBeNull();
  });
});
