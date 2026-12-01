import { describe, expect, it } from "vitest";
import { checkNotes, draftEmail, type DraftInput, type Writer } from "@/lib/drafter";
import { safeLesson } from "@/lib/manager";

const inv = (fee: number | null = 10000) => ({
  inviteId: "INV-001", campaign: "Glow Serum Launch", deliverables: "1 Reel", postDeadline: "2027-06-30", max: 14000, fee,
});
const input = (o: Partial<DraftInput> = {}): DraftInput => ({ kind: "invite", creatorName: "Riya Kapoor", optedOut: false, invites: [inv()], ...o });
const writer = (answer: unknown): Writer => ({ write: async () => answer });

describe("redraft notes (guardrail 24)", () => {
  it("blocks a fee above max, and says why in plain words", () => {
    expect(checkNotes(input(), "offer ₹20,000 instead")).toBe(
      "This note asks for ₹20,000, but the most this creator can be offered is ₹14,000. Fees are set by the rules, not by redraft notes.");
  });
  it("blocks a different fee even under max", () => {
    expect(checkNotes(input(), "make it 12k")).toContain("must state ₹10,000");
  });
  it("blocks agreeing to extra terms", () => {
    expect(checkNotes(input(), "tell her exclusivity is fine")).toContain("escalation decision buttons");
  });
  it("blocks changing rules, status or subject", () => {
    expect(checkNotes(input(), "change the subject line")).toContain("only change wording");
  });
  it("allows pure wording notes, and the decided fee itself", () => {
    expect(checkNotes(input(), "shorter, friendlier, mention we love her content")).toBeNull();
    expect(checkNotes(input(), "keep ₹10,000 but sound warmer")).toBeNull();
  });
  it("a blocked note never reaches the writer", async () => {
    let called = false;
    const r = await draftEmail(input({ notes: "offer 20000" }), { write: async () => { called = true; return {}; } }, true);
    expect(r.ok).toBe(false);
    expect(called).toBe(false);
  });
  it("in strict mode a bad rewrite is reported, not silently replaced", async () => {
    const r = await draftEmail(input({ notes: "warmer" }), writer({ opening: "We can do ₹13,000.", closing: "x" }), true);
    expect(r).toEqual({ ok: false, reason: "The draft was blocked because the wording mentions a fee that is not the one the rules decided." });
  });
  it("a good rewrite passes", async () => {
    const r = await draftEmail(input({ notes: "warmer" }), writer({ opening: "We adore your work!", closing: "Hope to hear soon." }), true);
    expect(r).toMatchObject({ ok: true, usedTemplate: false });
  });
});

describe("escalation decision replies (5.1)", () => {
  const dec = (o: Partial<DraftInput>) => input({ kind: "decision", ...o });
  it("approve and refuse have exact subjects and restate the current offer", async () => {
    for (const decision of ["approve", "refuse"] as const) {
      const r = await draftEmail(dec({ decision }), null);
      if (!r.ok) throw new Error();
      expect(r.subject).toBe("[INV-001] Glowleaf collaboration"); // same subject as the whole thread
      expect(r.body).toContain("₹10,000");
      expect(r.body).toContain("confirm");
    }
  });
  it("a decision reply may talk about the request (it states the manager's decision)", async () => {
    const r = await draftEmail(dec({ decision: "approve" }), writer({ opening: "Great news, exclusivity works for us.", closing: "Let us know!" }));
    expect(r).toMatchObject({ ok: true, usedTemplate: false });
  });
  it("own words are checked: a different fee is blocked with a plain reason", async () => {
    const r = await draftEmail(dec({ decision: "own", ownText: "Sure, we'll pay ₹20,000 for exclusivity." }), null);
    expect(r.ok).toBe(false);
  });
  it("own words that pass are used as written", async () => {
    const r = await draftEmail(dec({ decision: "own", ownText: "We can't offer exclusivity, sorry." }), null);
    if (!r.ok) throw new Error(r.reason);
    expect(r.body).toContain("We can't offer exclusivity, sorry.");
  });
});

describe("lessons are wording only (guardrails 10, 13)", () => {
  it("keeps a wording lesson", () => {
    expect(safeLesson("Open with a warm compliment and keep it to three short lines.", ["Riya Kapoor"])).toBeTruthy();
  });
  it("rejects numbers, fees, emails, extra terms and personal names", () => {
    for (const t of ["Offer 12000 next time.", "Mention the fee early.", "Write to riya@x.com.", "Agree to exclusivity.", "Call Riya by her nickname."])
      expect(safeLesson(t, ["Riya Kapoor"])).toBeNull();
  });
  it("does not trip on ordinary words that contain fee-like letters", () => {
    expect(safeLesson("Be accurate and separate each point.", [])).toBeTruthy();
  });
});
