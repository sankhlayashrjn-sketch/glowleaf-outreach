import { describe, expect, it } from "vitest";
import { draftEmail, type DraftInput, type Writer } from "@/lib/drafter";
import { parseReading } from "@/lib/reader";
import { decideReply, MAX_QUESTION_REPLIES, newInvite, type Reading } from "@/lib/rules";

const q = (aboutCampaign: boolean, o: Partial<Reading> = {}): Reading =>
  ({ intent: "question", fee: null, extraTerms: [], coveredByDeliverables: false, aboutCampaign, answerable: aboutCampaign, ...o });

describe("creator questions (rules)", () => {
  const s = newInvite(10000, 14000);
  it("a question about the campaign → answer with the campaign details; nothing else changes", () => {
    const d = decideReply(s, q(true));
    expect(d).toMatchObject({ status: "OPEN", fee: null, email: { kind: "answer", fee: 10000 }, waitingKind: null, questionsAnswered: 1 });
  });
  it("a question about the campaign that the uploaded file can't answer → escalated, no email to the creator", () => {
    const d = decideReply(s, q(true, { answerable: false }));
    expect(d).toMatchObject({ status: "ESCALATED", escalate: true, email: null, questionsAnswered: 0 });
    expect(decideReply(s, q(true, { answerable: undefined })).status).toBe("ESCALATED"); // not sure = the manager sees it
  });
  it("an unrelated question → out-of-scope reply", () => {
    expect(decideReply(s, q(false)).email).toEqual({ kind: "off_topic", fee: 10000 });
  });
  it("after the counter, the details restate the current offer (the max)", () => {
    expect(decideReply({ ...s, currentOffer: 14000, counterSent: true }, q(true)).email?.fee).toBe(14000);
  });
  it(`at most ${MAX_QUESTION_REPLIES} replies to questions per invite, then no more emails`, () => {
    const d = decideReply({ ...s, questionsAnswered: MAX_QUESTION_REPLIES }, q(false));
    expect(d).toMatchObject({ status: "OPEN", email: null, waitingKind: null });
  });
  it("asking to change terms is still an escalation, not a question", () => {
    expect(decideReply(s, q(true, { extraTerms: ["other"] })).status).toBe("ESCALATED");
  });
});

describe("reading a question", () => {
  it("keeps whether it is about the campaign", () => {
    expect(parseReading({ intent: "question", about_campaign: false })?.reading).toMatchObject({ intent: "question", aboutCampaign: false });
    expect(parseReading({ intent: "question", about_campaign: true })?.reading.aboutCampaign).toBe(true);
    expect(parseReading({ intent: "question", about_campaign: true, answerable: true })?.reading.answerable).toBe(true);
    expect(parseReading({ intent: "question", about_campaign: true })?.reading.answerable).toBe(false); // missing = not answerable
  });
});

describe("the reply emails", () => {
  const input = (kind: "answer" | "off_topic"): DraftInput => ({ kind, creatorName: "Saurabh", optedOut: false,
    invites: [{ inviteId: "INV-001", campaign: "Glow Serum Launch", deliverables: "1 Reel & 5 stories", postDeadline: "2026-12-20", max: 14000, fee: 10000 }] });
  it("out of scope: says so, and gives only the uploaded campaign details", async () => {
    const r = await draftEmail(input("off_topic"), null);
    if (!r.ok) throw new Error();
    for (const s of ["outside the scope of this conversation", "The collaboration details:", "Deliverables: 1 Reel & 5 stories", "Fee: ₹10,000", "Post by: 20th December 2026"])
      expect(r.body).toContain(s);
    expect(r.subject).toBe("[INV-001] Glowleaf collaboration");
  });
  it("answer: the campaign details only", async () => {
    const r = await draftEmail(input("answer"), null);
    if (!r.ok) throw new Error();
    expect(r.body).toContain("Here are the details of the collaboration");
  });
  it("Agent R cannot slip in an answer with a number or date", async () => {
    const w: Writer = { write: async () => ({ opening: "Sure, the product launches on 5 Jan and costs 999.", closing: "Thanks." }) };
    const r = await draftEmail(input("off_topic"), w);
    if (!r.ok) throw new Error();
    expect(r.usedTemplate).toBe(true);
  });
});
