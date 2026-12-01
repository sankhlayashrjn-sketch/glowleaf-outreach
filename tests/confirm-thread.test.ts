import { describe, expect, it } from "vitest";
import { draftEmail, niceDate, PAYMENT_TERMS, subjectFor, type DraftInput, type Writer } from "@/lib/drafter";
import { buildMime } from "@/lib/gmail";
import { deliver, type EmailRow, type Sender, type Store } from "@/lib/outbox";

const inv = (id = "INV-001", fee: number | null = 14000) => ({
  inviteId: id, campaign: "Glow Serum Launch", deliverables: "1 Reel & 5 stories", postDeadline: "2026-12-20", max: 14000, fee,
});
const confirm = (o: Partial<DraftInput> = {}): DraftInput => ({ kind: "confirm", creatorName: "Vishnu", optedOut: false, invites: [inv()], ...o });

describe("confirmation email", () => {
  it("states the agreed terms, payment and next steps (code-filled)", async () => {
    const r = await draftEmail(confirm(), null);
    if (!r.ok) throw new Error();
    for (const s of ["What we have agreed:", "• Campaign: Glow Serum Launch (INV-001)", "Deliverables: 1 Reel & 5 stories",
      "Agreed fee: ₹14,000", "Post by: 20th December 2026", `Payment: ${PAYMENT_TERMS}`, "Next steps:",
      "post it on or before 20th December 2026", "reply to this email with the post links and your invoice", "within 7 days of the content going live"])
      expect(r.body).toContain(s);
  });
  it("says we accept the creator's proposal when the fee was theirs", async () => {
    const r = await draftEmail(confirm({ creatorProposed: true }), null);
    if (!r.ok) throw new Error();
    expect(r.body).toContain("happy to go ahead on your terms");
  });
  it("thanks them for accepting when the fee was our offer", async () => {
    const r = await draftEmail(confirm({ creatorProposed: false }), null);
    if (!r.ok) throw new Error();
    expect(r.body).toContain("Thank you for accepting our offer");
  });
  it("Agent R's wording cannot change the fee or add a date", async () => {
    const w: Writer = { write: async () => ({ opening: "Deal at ₹15,000, post by 25 Dec.", closing: "Thanks." }) };
    const r = await draftEmail(confirm(), w);
    if (!r.ok) throw new Error();
    expect(r.usedTemplate).toBe(true);
    expect(r.body).not.toContain("15,000");
  });
  it("formats dates for people", () => {
    expect(niceDate("2026-12-20")).toBe("20th December 2026");
    expect(niceDate("someday")).toBe("someday");
  });
});

describe("asking above the approved max", () => {
  const above = (kind: "counter" | "polite_no") => ({ kind, creatorName: "Saurabh", optedOut: false,
    invites: [{ ...inv(), max: 12000, fee: kind === "counter" ? 12000 : null }] } as DraftInput);
  it("the counter states our maximum budget, the deliverables and the posting date", async () => {
    const r = await draftEmail(above("counter"), null);
    if (!r.ok) throw new Error();
    for (const s of ["Our maximum budget for this collaboration:", "Deliverables: 1 Reel & 5 stories", "Post by: 20th December 2026",
      "Our maximum budget: ₹12,000", "This is the highest fee we can offer", "would love to have you", "looking forward to working with you"])
      expect(r.body).toContain(s);
  });
  it("the polite no restates the maximum we could offer", async () => {
    const r = await draftEmail(above("polite_no"), null);
    if (!r.ok) throw new Error();
    expect(r.body).toContain("Our maximum budget was: ₹12,000");
    expect(r.body).toContain("budget for this campaign is fixed");
  });
  it("Agent R's wording still cannot add a number to the counter", async () => {
    const w: Writer = { write: async () => ({ opening: "We could stretch to 13k for you.", closing: "Thanks." }) };
    const r = await draftEmail(above("counter"), w);
    if (!r.ok) throw new Error();
    expect(r.usedTemplate).toBe(true);
    expect(r.body).not.toContain("13k");
  });
});

describe("one conversation per creator", () => {
  it("every creator email shares one subject", () => {
    for (const kind of ["invite", "counter", "clarify", "reminder", "confirm", "thanks", "polite_no", "holding", "decision"] as const)
      expect(subjectFor({ kind, creatorName: "V", optedOut: false, invites: [inv()] })).toBe("[INV-001] Glowleaf collaboration");
  });
  it("a follow-up about one invite in a combined thread keeps both IDs (PROMPT.md 4)", () => {
    expect(subjectFor({ kind: "confirm", creatorName: "V", optedOut: false, invites: [inv("INV-002")], threadTags: ["INV-002", "INV-013"] }))
      .toBe("[INV-002][INV-013] Glowleaf collaboration");
  });
  it("manager emails keep their exact subjects", () => {
    expect(subjectFor({ kind: "escalation", creatorName: "V", optedOut: false, invites: [inv("INV-004")] })).toBe("ESCALATION [INV-004]");
    expect(subjectFor({ kind: "summary", creatorName: "", optedOut: false, invites: [] })).toBe("Creator outreach summary");
  });
  it("a follow-up carries reply headers", () => {
    const raw = buildMime({ from: "a@x", to: "b@y", subject: "[INV-001] Glowleaf collaboration", text: "x", inReplyTo: "<abc@mail.gmail.com>" });
    expect(raw).toContain("In-Reply-To: <abc@mail.gmail.com>\r\n");
    expect(raw).toContain("References: <abc@mail.gmail.com>\r\n");
  });
  it("the outbox passes the earlier thread to the sender", async () => {
    const rows = new Map<number, EmailRow>();
    const store: Store = {
      getMode: async () => "auto",
      insertEmail: async (e) => { const id = rows.size + 1; rows.set(id, { ...e, id }); return id; },
      getEmail: async (id) => rows.get(id) ?? null,
      updateEmail: async (id, p) => { rows.set(id, { ...rows.get(id)!, ...p }); },
      audit: async () => {},
      findThread: async (_c, subject) => (subject === "[INV-001] Glowleaf collaboration" ? "thread-1" : null),
    };
    let got: string | undefined;
    const sender: Sender = { send: async (m) => { got = m.threadId; return { ok: true, threadId: m.threadId ?? "new" }; } };
    await deliver(store, sender, { from: "a", redirectTo: "me@x" },
      { campaignId: 1, inviteId: "INV-001", kind: "confirm", intendedTo: "v@x", subject: "[INV-001] Glowleaf collaboration", body: "b" });
    expect(got).toBe("thread-1");
  });
});
