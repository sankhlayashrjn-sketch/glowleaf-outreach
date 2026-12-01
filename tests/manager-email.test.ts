import { describe, expect, it } from "vitest";
import { draftEmail, niceDate } from "@/lib/drafter";
import { keywordReading, parseManagerReading } from "@/lib/managerReply";
import { parseGmailMessage } from "@/lib/gmail";

describe("dates in emails", () => {
  it("are written like 12th December 2026", () => {
    expect(["2026-12-12", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-11", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-31"].map(niceDate))
      .toEqual(["12th December 2026", "1st December 2026", "2nd December 2026", "3rd December 2026", "11th December 2026",
        "21st December 2026", "22nd December 2026", "23rd December 2026", "31st December 2026"]);
    expect(niceDate("2027-01-13")).toBe("13th January 2027");
    expect(niceDate("someday")).toBe("someday");
  });
  it("the first invite email uses it too", async () => {
    const r = await draftEmail({ kind: "invite", creatorName: "Riya", optedOut: false,
      invites: [{ inviteId: "INV-001", campaign: "Glow", deliverables: "1 Reel", postDeadline: "2026-12-12", max: 15000, fee: 10000 }] }, null);
    if (!r.ok) throw new Error();
    expect(r.body).toContain("Post by: 12th December 2026");
    expect(r.body).not.toContain("2026-12-12");
  });
});

describe("reading the manager's email reply", () => {
  it("accepts valid JSON and rejects anything else", () => {
    expect(parseManagerReading('{"decision":"approve","post_date":"2026-12-25","message_to_creator":"","note":"ok"}'))
      .toEqual({ decision: "approve", postDate: "2026-12-25", maxFee: null, message: "", note: "ok" });
    expect(parseManagerReading('{"decision":"yes please"}')).toBeNull();
    expect(parseManagerReading("not json")).toBeNull();
    expect(parseManagerReading('{"decision":"approve","post_date":"25/12"}')?.postDate).toBeNull();
    expect(parseManagerReading('{"decision":"approve","max_fee":12000}')?.maxFee).toBe(12000);
    expect(parseManagerReading('{"decision":"approve","max_fee":-5}')?.maxFee).toBeNull();
    expect(parseManagerReading('{"decision":"approve","max_fee":"lots"}')?.maxFee).toBeNull();
    // "own" without a message cannot be sent: treated as unclear
    expect(parseManagerReading('{"decision":"own","message_to_creator":""}')?.decision).toBe("unclear");
  });
  it("simple reading when Agent R is unavailable: only a short clear yes or no", () => {
    expect(keywordReading("Approved.").decision).toBe("approve");
    expect(keywordReading("The posting deadline can be extended.").decision).toBe("approve");
    expect(keywordReading("No, we can't extend it.").decision).toBe("refuse");
    expect(keywordReading("Let me think about it and come back").decision).toBe("unclear");
    // an amount can't be read safely without Agent R: ask, never silently ignore it
    expect(keywordReading("Go ahead, but hard cut off of 12,000").decision).toBe("unclear");
    expect(keywordReading("Approved, max 12k").decision).toBe("unclear");
    expect(keywordReading("Approved till 30th December 2026.").decision).toBe("approve");
  });
  it("the sender's address is taken from the From header", () => {
    const m = parseGmailMessage({ id: "1", threadId: "t", payload: { headers: [{ name: "From", value: "Yash S <Manager@Glowleaf.co>" }, { name: "Subject", value: "Re: ESCALATION [INV-001]" }] } });
    expect([m.from, m.subject]).toEqual(["manager@glowleaf.co", "Re: ESCALATION [INV-001]"]);
  });
  it("the escalation email says the manager can reply by email", async () => {
    const r = await draftEmail({ kind: "escalation", creatorName: "Riya", optedOut: false, creatorRequest: "later date",
      ask: { requestedFee: null, requestedPostDate: "2026-12-25", postDeadline: "2026-12-20", currentOffer: 10000, standard: 10000, max: 15000 },
      invites: [{ inviteId: "INV-001", campaign: "Glow", deliverables: "1 Reel", postDeadline: "2026-12-20", max: 15000, fee: 10000 }] }, null);
    if (!r.ok) throw new Error();
    expect(r.body).toContain("reply to this email with Approve or Refuse");
    expect(r.body).toContain("A later posting date: 25th December 2026 (now 20th December 2026)");
  });
  it("a firm date: Agent R may not call it the creator's date (falls back to the template)", async () => {
    const input = { kind: "decision" as const, decision: "approve" as const, firmDate: true, creatorName: "Yashu", optedOut: false,
      invites: [{ inviteId: "INV-011", campaign: "Test Campaign 1", deliverables: "1 Reel & 5 stories", postDeadline: "2026-12-30", max: 15000, fee: 10000 }] };
    const writer = { write: async () => ({ opening: "We are happy to move the posting date to the date you asked for, so we are aligned.", closing: "Reply to confirm." }) };
    const r = await draftEmail(input, writer);
    if (!r.ok) throw new Error();
    expect(r.usedTemplate).toBe(true);
    expect(r.body).toContain("We have extended the posting date as far as we can.");
    expect(r.body).toContain("we could not move the posting date as late as you proposed");
    expect(r.body).toContain("30th December 2026 is the latest date we can accept, and it is a firm deadline");
    expect(r.body).not.toMatch(/WHAT|UPDATED|\n\n\n/); // no capital headings, no double gaps
  });
  it("if a reply can't be acted on, the manager is told in the same thread", async () => {
    const r = await draftEmail({ kind: "escalation_help", creatorName: "", optedOut: false, errors: ["We could not tell what you decided."],
      invites: [{ inviteId: "INV-001", campaign: "", deliverables: "", postDeadline: "", max: 0, fee: null }] }, null);
    if (!r.ok) throw new Error();
    expect(r.subject).toBe("ESCALATION [INV-001]");
    expect(r.body).toContain("nothing has been sent to the creator");
    expect(r.body).toContain("- We could not tell what you decided.");
  });
});
