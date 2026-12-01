// End-to-end through the real Neon database with a fake classifier and fake sender (no Gemini, no real email).
// Skipped unless DATABASE_URL is set. Run: node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/live-engine
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaign } from "@/lib/campaigns";
import { loadInvites, processReply, startOutreach, type Deps } from "@/lib/engine";
import type { Classifier } from "@/lib/reader";
import { sql } from "@/lib/schema";
import { neonStore, setMode } from "@/lib/store";
import { validateUpload } from "@/lib/validate";

const answers: Record<string, unknown | ((inviteId?: string) => unknown)> = {
  yes: { intent: "accept", fee: null, note: "says yes" },
  ask20: { intent: "counter", fee: 20000, note: "wants 20000" },
  ask12: { intent: "counter", fee: "12k", note: "wants 12k" },
  huh: { intent: "unclear", fee: null, note: "unclear" },
  excl: { intent: "extra_terms", extra_terms: ["exclusivity"], note: "wants exclusivity" },
  stop: { intent: "stop", fee: null, note: "opt out" },
  no: { intent: "decline", fee: null, note: "no" },
  mixed: (id?: string) => (id === "INV-002" ? { intent: "accept", fee: 9000, note: "yes to 002 at 9000" } : { intent: "decline", note: "no to 013" }),
};
const classifier: Classifier = {
  classify: async (text, ctx) => {
    const a = answers[text];
    return typeof a === "function" ? a(ctx.inviteId) : a ?? { intent: "unclear" };
  },
};
const sentMail: { to: string; subject: string; text: string }[] = [];
const deps: Deps = {
  store: neonStore, sender: { send: async (m) => { sentMail.push(m); return { ok: true }; } },
  env: { from: "Glowleaf <a@resend.dev>", replyTo: "reply@in.test", redirectTo: "me@sandbox.test" },
  classifier, writer: null, now: () => new Date("2026-12-01T10:00:00+05:30"), pauseMs: 0,
  waits: async () => ({ reminderAfterMin: 30, noResponseAfterMin: 60 }),
};

let cid = 0;
const reply = (id: string, text: string, extra: Record<string, unknown> = {}) => processReply(deps, { inviteIds: [id], text, campaignId: cid, ...extra });
const status = async (id: string) => (await loadInvites(cid)).find((i) => i.inviteId === id)!;
const mailFor = (tag: string) => sentMail.filter((m) => m.subject.includes(tag));
// Emails of one kind for one invite, from the outbox (all creator emails now share one subject).
const mails = async (id: string, kind: string) =>
  (await sql()`SELECT body FROM emails WHERE campaign_id = ${cid} AND kind = ${kind} AND ${id} = ANY(string_to_array(invite_id, ','))`) as { body: string }[];


describe.skipIf(!process.env.DATABASE_URL)("live engine", () => {
  beforeAll(async () => {
    await setMode("auto");
    const r = validateUpload(new Uint8Array(readFileSync("samples/valid.xlsx")), undefined, new Date("2026-12-01T10:00:00+05:30"));
    if (!r.ok) throw new Error(r.errors.join("; "));
    cid = await createCampaign(r, null);
  }, 60000);

  afterAll(async () => {
    const db = sql();
    await db`DELETE FROM emails WHERE campaign_id = ${cid}`;
    await db`DELETE FROM replies WHERE campaign_id = ${cid}`;
    await db`DELETE FROM audit_log WHERE invite_id LIKE 'INV-%' AND at > now() - interval '1 hour'`;
    await db`DELETE FROM invites WHERE campaign_id = ${cid}`;
    await db`DELETE FROM creators WHERE campaign_id = ${cid}`;
    await db`DELETE FROM campaigns WHERE id = ${cid}`;
  }, 60000);

  it("sends one first invite per creator; the duplicate gets none; a double invite is one email", async () => {
    await startOutreach(deps, cid);
    expect(sentMail).toHaveLength(12);
    expect(sentMail.every((m) => m.to === "me@sandbox.test" && m.text.startsWith("Intended for: "))).toBe(true);
    expect(mailFor("[INV-012]")).toHaveLength(0);
    const combined = mailFor("[INV-002][INV-013]");
    expect(combined).toHaveLength(1);
    expect(combined[0].text).toContain("Invite INV-002");
    expect(combined[0].text).toContain("Invite INV-013");
    expect((await status("INV-001")).waitingSince).toBeInstanceOf(Date); // clock starts when sent
  }, 120000);

  it("accepts at standard and the duplicate copies the result", async () => {
    await reply("INV-001", "yes");
    expect(await status("INV-001")).toMatchObject({ status: "CONFIRMED", fee: 10000 });
    expect(await status("INV-012")).toMatchObject({ status: "CONFIRMED", fee: 10000 });
  }, 60000);

  it("counters once at max, then confirms at max; never above", async () => {
    await reply("INV-003", "ask20");
    expect(await status("INV-003")).toMatchObject({ status: "OPEN", counterSent: true });
    expect((await mails("INV-003", "counter"))[0].body).toContain("₹15,000");
    await reply("INV-003", "yes");
    expect(await status("INV-003")).toMatchObject({ status: "CONFIRMED", fee: 15000 });
  }, 60000);

  it("unclear twice → one clarification then DECLINED", async () => {
    await reply("INV-004", "huh");
    expect(await mails("INV-004", "clarify")).toHaveLength(1);
    await reply("INV-004", "huh");
    expect((await status("INV-004")).status).toBe("DECLINED");
    expect(mailFor("[INV-004]").length).toBe(2); // invite + clarify, nothing more
  }, 60000);

  it("exclusivity → holding reply to the creator and ESCALATION to the manager", async () => {
    await reply("INV-005", "excl");
    expect((await status("INV-005")).status).toBe("ESCALATED");
    expect(await mails("INV-005", "holding")).toHaveLength(0); // no "under review" email any more
    const esc = mailFor("ESCALATION [INV-005]");
    expect(esc).toHaveLength(1);
    expect(esc[0].text).toContain("Meera Nair");
  }, 60000);

  it("stop → DECLINED, opted out, no email, and later replies get no email either", async () => {
    const before = sentMail.length;
    await reply("INV-006", "stop");
    expect((await status("INV-006")).status).toBe("DECLINED");
    expect(sentMail.length).toBe(before);
    await reply("INV-006", "yes");
    expect(sentMail.length).toBe(before);
    expect((await status("INV-006")).status).toBe("DECLINED");
  }, 60000);

  it("one email covering two invites: each is decided separately", async () => {
    await processReply(deps, { inviteIds: ["INV-002", "INV-013"], text: "mixed", campaignId: cid });
    expect(await status("INV-002")).toMatchObject({ status: "CONFIRMED", fee: 9000 });
    expect((await status("INV-013")).status).toBe("DECLINED");
  }, 60000);

  it("a reply to a finished invite goes to Replies to review, status unchanged, no email", async () => {
    const before = sentMail.length;
    const r = await reply("INV-001", "ask12");
    expect(r).toMatchObject({ ok: true, routes: [{ inviteId: "INV-001", route: "review" }] });
    expect((await status("INV-001")).fee).toBe(10000);
    expect(sentMail.length).toBe(before);
    const rows = await sql()`SELECT list, note FROM replies WHERE campaign_id = ${cid} AND invite_id = 'INV-001' AND list = 'review'`;
    expect(rows[0].note).toBe("wants 12k");
  }, 60000);

  it("a reply after the cut-off goes to Late replies, even mid-negotiation", async () => {
    const before = sentMail.length;
    const r = await reply("INV-007", "yes", { receivedAt: new Date("2027-07-02T10:00:00+05:30") });
    expect(r).toMatchObject({ ok: true, routes: [{ route: "late" }] });
    expect((await status("INV-007")).status).toBe("OPEN");
    expect(sentMail.length).toBe(before);
  }, 60000);

  it("ignores an exact duplicate delivery and rejects unknown invites", async () => {
    await reply("INV-008", "no", { dedupeKey: "msg-1" });
    expect(await reply("INV-008", "no", { dedupeKey: "msg-1" })).toEqual({ ok: true, duplicate: true });
    expect(await processReply(deps, { inviteIds: ["NOPE-1"], text: "hi" })).toMatchObject({ ok: false });
  }, 60000);

  it("quoted earlier text is ignored", async () => {
    await reply("INV-009", "yes\n\nOn Mon, 1 Dec 2026 at 10:00, Glowleaf <a@b.co> wrote:\n> Our fee is 9500");
    expect(await status("INV-009")).toMatchObject({ status: "CONFIRMED", fee: 9500 });
  }, 60000);
});
