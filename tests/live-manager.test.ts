// Escalation decisions, status change, review mode, redraft and lessons through the real Neon database.
// Fake classifier, writer and sender. Skipped unless DATABASE_URL is set.
// Run: node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/live-manager
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaign } from "@/lib/campaigns";
import { loadInvites, processReply, startOutreach, type Deps } from "@/lib/engine";
import { changeStatus, decideEscalation, listLessons, redraft, reviewQueue, sendFromReview } from "@/lib/manager";
import type { Writer } from "@/lib/drafter";
import type { Classifier } from "@/lib/reader";
import { sql } from "@/lib/schema";
import { neonStore, setMode } from "@/lib/store";
import { validateUpload } from "@/lib/validate";

const LESSON = "Open with a warm thank-you and keep it short.";
const classifier: Classifier = {
  classify: async (text, ctx) => {
    if (text === "excl") return { intent: "extra_terms", extra_terms: ["exclusivity"] };
    if (text === "later-date-16k") return { intent: "extra_terms", extra_terms: ["other"], fee: 16000, requested_post_date: "2027-07-10" };
    if (text === "later-date-15k") return { intent: "extra_terms", extra_terms: ["other"], fee: 15000, requested_post_date: "2027-07-10" };
    if (text === "yes-with-excl") // after approval, exclusivity is part of the brief
      return { intent: "accept", extra_terms: ["exclusivity"], extra_terms_covered_by_deliverables: ctx.deliverables.includes("Also agreed by the brand") };
    if (text === "yes") return { intent: "accept" };
    if (text === "ask20") return { intent: "counter", fee: 20000 };
    return { intent: "unclear" };
  },
};
const writerCalls: { kind: string; lessons: string[]; notes?: string }[] = [];
const writer: Writer = {
  write: async (req) => {
    writerCalls.push({ kind: req.kind, lessons: req.lessons, notes: req.notes });
    return { opening: req.notes ? "Thank you so much for your reply, we really appreciate it." : "Thanks for getting back to us.", closing: "Speak soon." };
  },
};
const sent: { subject: string; text: string }[] = [];
const deps: Deps = {
  store: neonStore, sender: { send: async (m) => { sent.push(m); return { ok: true }; } },
  env: { from: "a@resend.dev", replyTo: "r@in.test", redirectTo: "me@sandbox.test" },
  classifier, writer, now: () => new Date(), pauseMs: 0,
  waits: async () => ({ reminderAfterMin: 30, noResponseAfterMin: 60 }),
  lesson: async () => LESSON,
};
let cid = 0;
const st = async (id: string) => (await loadInvites(cid)).find((i) => i.inviteId === id)!;
// Emails of one kind for one invite, from the outbox (all creator emails now share one subject).
const mails = async (id: string, kind: string) =>
  (await sql()`SELECT body FROM emails WHERE campaign_id = ${cid} AND kind = ${kind} AND ${id} = ANY(string_to_array(invite_id, ','))`) as { body: string }[];
const reply = (id: string, text: string) => processReply(deps, { inviteIds: [id], text, campaignId: cid });

describe.skipIf(!process.env.DATABASE_URL)("live manager actions", () => {
  beforeAll(async () => {
    await setMode("auto");
    const r = validateUpload(new Uint8Array(readFileSync("samples/valid.xlsx")));
    if (!r.ok) throw new Error(r.errors.join("; "));
    cid = await createCampaign(r, null);
    await startOutreach(deps, cid);
  }, 240000);

  afterAll(async () => {
    await setMode("auto");
    const db = sql();
    await db`DELETE FROM lessons WHERE lesson = ${LESSON}`;
    await db`DELETE FROM emails WHERE campaign_id = ${cid}`;
    await db`DELETE FROM replies WHERE campaign_id = ${cid}`;
    await db`DELETE FROM invites WHERE campaign_id = ${cid}`;
    await db`DELETE FROM creators WHERE campaign_id = ${cid}`;
    await db`DELETE FROM campaigns WHERE id = ${cid}`;
  }, 60000);

  it("approve: reply sent, invite continues, a clear yes confirms at the current offer", async () => {
    await reply("INV-005", "excl");
    expect((await st("INV-005")).status).toBe("ESCALATED");
    const r = await decideEscalation(deps, { campaignId: cid, inviteId: "INV-005", decision: "approve" });
    expect(r).toMatchObject({ ok: true, status: "OPEN" });
    const mail = (await mails("INV-005", "decision"))[0];
    expect(mail?.body).toContain("₹7,000");
    const s = await st("INV-005");
    expect(s).toMatchObject({ waitingKind: "decision" });
    expect(s.waitingSince).toBeInstanceOf(Date);
    await reply("INV-005", "yes-with-excl"); // approved term no longer escalates
    expect(await st("INV-005")).toMatchObject({ status: "CONFIRMED", fee: 7000 });
  }, 120000);

  it("Yash's case: later date + fee above max → no holding email; approve accepts the date and offers the max", async () => {
    // INV-008: standard 10,000, max 13,000, post by 30 Jun 2027
    await reply("INV-008", "later-date-16k");
    expect((await st("INV-008")).status).toBe("ESCALATED");
    expect(await mails("INV-008", "holding")).toHaveLength(0);
    expect(await decideEscalation(deps, { campaignId: cid, inviteId: "INV-008", decision: "approve" })).toMatchObject({ ok: true, status: "OPEN" });
    const s = await st("INV-008");
    expect(s).toMatchObject({ postDeadline: "2027-07-10", currentOffer: 13000, counterSent: true, waitingKind: "decision" });
    const body = (await mails("INV-008", "decision"))[0].body;
    expect(body).toContain("Post by: 10th July 2027 (the later date you asked for)");
    expect(body).toContain("Our maximum budget: ₹13,000");
    expect(body).not.toContain("₹10,000");
  }, 120000);

  it("later date + fee within max → approve confirms the deal on their terms", async () => {
    // INV-014: standard 13,000, max 16,000
    await reply("INV-014", "later-date-15k");
    expect(await decideEscalation(deps, { campaignId: cid, inviteId: "INV-014", decision: "approve" })).toMatchObject({ ok: true, status: "CONFIRMED" });
    expect(await st("INV-014")).toMatchObject({ status: "CONFIRMED", fee: 15000, postDeadline: "2027-07-10" });
    const body = (await mails("INV-014", "confirm"))[0].body;
    expect(body).toContain("Agreed fee: ₹15,000");
    expect(body).toContain("Post by: 10th July 2027");
  }, 120000);

  it("refuse: the creator can still say yes at the offer", async () => {
    await reply("INV-007", "excl");
    expect(await decideEscalation(deps, { campaignId: cid, inviteId: "INV-007", decision: "refuse" })).toMatchObject({ ok: true });
    await reply("INV-007", "yes");
    expect(await st("INV-007")).toMatchObject({ status: "CONFIRMED", fee: 11000 });
  }, 120000);

  it("own words that break the rules are blocked; nothing changes", async () => {
    await reply("INV-003", "excl");
    const r = await decideEscalation(deps, { campaignId: cid, inviteId: "INV-003", decision: "own", text: "Deal at ₹99,000 with exclusivity!" });
    expect(r).toMatchObject({ ok: false, status: 422 });
    expect((await st("INV-003")).status).toBe("ESCALATED");
    expect(await decideEscalation(deps, { campaignId: cid, inviteId: "INV-001", decision: "approve" })).toMatchObject({ ok: false, status: 409 });
  }, 120000);

  it("manager changes CONFIRMED → DECLINED; the duplicate follows; nothing else allowed", async () => {
    await reply("INV-001", "yes");
    expect(await changeStatus(deps, { campaignId: cid, inviteId: "INV-001", to: "DECLINED" })).toMatchObject({ ok: true });
    expect(await st("INV-001")).toMatchObject({ status: "DECLINED", fee: null });
    expect((await st("INV-012")).status).toBe("DECLINED");
    expect(await changeStatus(deps, { campaignId: cid, inviteId: "INV-001", to: "DECLINED" })).toMatchObject({ ok: false, status: 409 });
    expect(await changeStatus(deps, { campaignId: cid, inviteId: "INV-009", to: "CONFIRMED" })).toMatchObject({ ok: false, status: 400 });
  }, 120000);

  it("review mode: nothing sent until Send; redraft rules; edit + Remember this makes a lesson used for the same type only", async () => {
    await setMode("review");
    const before = sent.length;
    await reply("INV-009", "ask20"); // counter at max 12500, waits in review
    expect(sent.length).toBe(before);
    expect((await st("INV-009")).waitingSince).toBeNull(); // clock not started: not sent yet
    const q = (await reviewQueue()).filter((e) => e.campaign_id === cid);
    expect(q).toHaveLength(1);
    const id = q[0].id as number;

    const blocked = await redraft(deps, { emailId: id, notes: "offer ₹20,000 instead" });
    expect(blocked).toMatchObject({ ok: false, status: 422 });
    expect((blocked as { error: string }).error).toContain("the most this creator can be offered is ₹12,500");

    const rd = await redraft(deps, { emailId: id, notes: "warmer please" });
    expect(rd).toMatchObject({ ok: true });
    expect((rd as unknown as { body: string }).body).toContain("₹12,500");

    const row = await neonStore.getEmail(id);
    const missing = await sendFromReview(deps, { emailId: id, body: "Hi, edited with no details", remember: true });
    expect(missing).toMatchObject({ ok: false, status: 422 });

    const edited = row!.body.replace("Speak soon.", "Thank you, and speak soon!");
    const ok = await sendFromReview(deps, { emailId: id, body: edited, remember: true });
    expect(ok).toMatchObject({ ok: true, lesson: LESSON });
    expect(sent.at(-1)!.text).toContain("Thank you, and speak soon!");
    expect((await st("INV-009")).waitingSince).toBeInstanceOf(Date); // clock starts on the real send
    expect((await listLessons()).some((l) => l.lesson === LESSON && l.email_type === "counter")).toBe(true);

    writerCalls.length = 0;
    await reply("INV-010", "ask20"); // another counter: lesson used
    await reply("INV-011", "huh");   // a clarification: lesson not used
    expect(writerCalls.find((c) => c.kind === "counter")?.lessons).toContain(LESSON);
    expect(writerCalls.find((c) => c.kind === "clarify")?.lessons).not.toContain(LESSON);
  }, 240000);
});
