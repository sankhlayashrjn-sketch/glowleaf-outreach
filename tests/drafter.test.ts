import { describe, expect, it } from "vitest";
import { checkDraft, draftEmail, subjectFor, type DraftInput, type Writer } from "@/lib/drafter";

const inv = (id: string, fee: number | null = 10000) => ({
  inviteId: id, campaign: "Glow Serum Launch", deliverables: "1 Reel and 2 Stories", postDeadline: "2027-06-30", max: 14000, fee,
});
const base = (o: Partial<DraftInput> = {}): DraftInput => ({
  kind: "invite", creatorName: "Riya Kapoor", optedOut: false, invites: [inv("INV-001")], ...o,
});
const writer = (answer: unknown): Writer => ({ write: async () => answer });
const good = { opening: "We'd love to work with you.", closing: "Looking forward to hearing from you." };

describe("subjects (exact)", () => {
  it("creator emails start with the invite ID", () => expect(subjectFor(base())).toMatch(/^\[INV-001\] /));
  it("combined invites carry both IDs", () => {
    expect(subjectFor(base({ invites: [inv("INV-001"), inv("INV-005")] }))).toMatch(/^\[INV-001\]\[INV-005\] /);
  });
  it("manager subjects are exact", () => {
    expect(subjectFor(base({ kind: "escalation", invites: [inv("INV-004")] }))).toBe("ESCALATION [INV-004]");
    expect(subjectFor(base({ kind: "summary" }))).toBe("Creator outreach summary");
    expect(subjectFor(base({ kind: "roster_error" }))).toBe("ROSTER ERROR: Creator outreach not started");
  });
});

describe("good draft", () => {
  it("uses the model's wording and keeps the fixed facts", async () => {
    const r = await draftEmail(base(), writer(good));
    if (!r.ok) throw new Error();
    expect(r.usedTemplate).toBe(false);
    expect(r.body).toContain("We'd love to work with you.");
    for (const s of ["Invite INV-001", "₹10,000", "1 Reel and 2 Stories", "Post by: 30th June 2027"]) expect(r.body).toContain(s);
  });
  it("a combined email lists each invite with its own fee", async () => {
    const r = await draftEmail(base({ invites: [inv("INV-001", 10000), inv("INV-005", 12000)] }), writer(good));
    if (!r.ok) throw new Error();
    expect(r.body).toContain("Invite INV-001");
    expect(r.body).toContain("Invite INV-005");
    expect(r.body).toContain("₹10,000");
    expect(r.body).toContain("₹12,000");
  });
});

describe("rejected drafts are replaced by the template", () => {
  const cases: [string, unknown][] = [
    ["a wrong fee in the wording", { opening: "We can offer ₹20,000 for this.", closing: "Thanks." }],
    ["a fee written as 20k", { opening: "How about 20k?", closing: "Thanks." }],
    ["a bare number over 100", { opening: "We will pay 15000.", closing: "Thanks." }],
    ["a mention of exclusivity", { opening: "Exclusivity is fine with us.", closing: "Thanks." }],
    ["junk output", "¯\\_(ツ)_/¯"],
    ["wrong shape", { text: "hi" }],
  ];
  for (const [name, answer] of cases) {
    it(name, async () => {
      const r = await draftEmail(base(), writer(answer));
      if (!r.ok) throw new Error();
      expect(r.usedTemplate).toBe(true);
      expect(r.body).not.toContain("20,000");
      expect(r.body).toContain("₹10,000");
    });
  }
  it("Gemini error → template", async () => {
    const r = await draftEmail(base(), { write: async () => { throw new Error("503"); } });
    expect(r).toMatchObject({ ok: true, usedTemplate: true });
  });
  it("no writer → template", async () => {
    expect(await draftEmail(base(), null)).toMatchObject({ ok: true, usedTemplate: true });
  });
  it("holding reply must not say yes or no", async () => {
    const r = await draftEmail(base({ kind: "holding" }), writer({ opening: "Yes, we agree to that.", closing: "Thanks." }));
    expect(r).toMatchObject({ ok: true, usedTemplate: true });
  });
});

describe("checkDraft directly", () => {
  const w = { opening: "Hi", closing: "Bye" };
  it("rejects a wrong subject", () => {
    expect(checkDraft(base(), { subject: "[INV-009] hello", body: "Invite INV-001 ₹10,000" }, w)).toBe("wrong subject");
  });
  it("rejects a body whose fee was changed", () => {
    expect(checkDraft(base(), { subject: subjectFor(base()), body: "Invite INV-001 Fee: ₹20,000" }, w)).toBe("fee missing or changed");
  });
  it("accepts a correct draft", async () => {
    const r = await draftEmail(base(), null);
    if (!r.ok) throw new Error();
    expect(checkDraft(base(), r, w)).toBeNull();
  });
});

describe("hard blocks", () => {
  it("never drafts for an opted-out creator", async () => {
    expect(await draftEmail(base({ optedOut: true }), writer(good))).toEqual({ ok: false, reason: "creator opted out" });
  });
  it("never states a fee above max, even from code", async () => {
    expect(await draftEmail(base({ invites: [inv("INV-001", 20000)] }), writer(good))).toEqual({ ok: false, reason: "fee above max" });
  });
});

describe("manager emails", () => {
  it("summary keeps the exact lines", async () => {
    const lines = ["INV-001 | CONFIRMED | 12000", "INV-002 | DECLINED | -"];
    const r = await draftEmail(base({ kind: "summary", summaryLines: lines }), writer({ opening: "All done.", closing: "" }));
    if (!r.ok) throw new Error();
    expect(r.body).toContain(lines.join("\n"));
    expect(r.subject).toBe("Creator outreach summary");
  });
  it("escalation has ID, creator, campaign, request and offer", async () => {
    const r = await draftEmail(
      base({ kind: "escalation", invites: [inv("INV-004")], creatorRequest: "Can you add exclusivity for 6 months?" }), null);
    if (!r.ok) throw new Error();
    for (const s of ["INV-004", "Riya Kapoor", "Glow Serum Launch", "exclusivity for 6 months", "₹10,000"]) expect(r.body).toContain(s);
  });
  it("manager wording may mention extra terms (it reports them)", async () => {
    const r = await draftEmail(base({ kind: "escalation", invites: [inv("INV-004")], creatorRequest: "x" }),
      writer({ opening: "The creator is asking about exclusivity.", closing: "Please decide." }));
    expect(r).toMatchObject({ ok: true, usedTemplate: false });
  });
});
