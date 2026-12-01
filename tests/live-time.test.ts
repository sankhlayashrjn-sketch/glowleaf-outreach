// Reminders, NO_RESPONSE and the summary, through the real Neon database (fake classifier and sender).
// Skipped unless DATABASE_URL is set. Run: node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/live-time
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaign } from "@/lib/campaigns";
import { advanceOverdue, loadInvites, processReply, startOutreach, type Deps } from "@/lib/engine";
import type { Classifier } from "@/lib/reader";
import { sql } from "@/lib/schema";
import { neonStore, setMode } from "@/lib/store";
import { validateUpload } from "@/lib/validate";

const answers: Record<string, unknown> = {
  yes: { intent: "accept" }, no: { intent: "decline" }, ask99: { intent: "counter", fee: 99000 },
  excl: { intent: "extra_terms", extra_terms: ["exclusivity"] }, ask8: { intent: "counter", fee: 8000 },
};
const classifier: Classifier = { classify: async (t) => answers[t] ?? { intent: "unclear" } };
const sent: { subject: string; text: string }[] = [];
let base = new Date(); // reset after setup, so offsets count from the last email sent
let offsetMin = 0;
const deps: Deps = {
  store: neonStore, sender: { send: async (m) => { sent.push(m); return { ok: true }; } },
  env: { from: "a@resend.dev", replyTo: "r@in.test", redirectTo: "me@sandbox.test" },
  classifier, writer: null, now: () => new Date(base.getTime() + offsetMin * 60000), pauseMs: 0,
  waits: async () => ({ reminderAfterMin: 30, noResponseAfterMin: 60 }),
};
let cid = 0;
const st = async (id: string) => (await loadInvites(cid)).find((i) => i.inviteId === id)!;
const tick = (min: number) => { offsetMin = min; return advanceOverdue(deps, cid); };
const count = (s: string) => sent.filter((m) => m.subject.includes(s)).length;
// Emails of one kind for one invite, from the outbox (all creator emails now share one subject).
const mails = async (id: string, kind: string) =>
  (await sql()`SELECT body FROM emails WHERE campaign_id = ${cid} AND kind = ${kind} AND ${id} = ANY(string_to_array(invite_id, ','))`) as { body: string }[];


describe.skipIf(!process.env.DATABASE_URL)("live time", () => {
  beforeAll(async () => {
    await setMode("auto");
    const r = validateUpload(new Uint8Array(readFileSync("samples/valid.xlsx")));
    if (!r.ok) throw new Error(r.errors.join("; "));
    cid = await createCampaign(r, null);
    await startOutreach(deps, cid);
    const plan: [string, string][] = [
      ["INV-001", "yes"], ["INV-002", "yes"], ["INV-013", "no"], ["INV-003", "no"], ["INV-004", "ask8"],
      ["INV-005", "excl"], ["INV-006", "no"], ["INV-008", "ask99"], ["INV-009", "yes"], ["INV-010", "no"],
      ["INV-011", "yes"], ["INV-014", "no"],
    ];
    for (const [id, t] of plan) await processReply(deps, { inviteIds: [id], text: t, campaignId: cid });
    // left silent: INV-007 (after first invite) and INV-008 (after the counter)
    base = new Date();
  }, 240000);

  afterAll(async () => {
    const db = sql();
    await db`DELETE FROM emails WHERE campaign_id = ${cid}`;
    await db`DELETE FROM replies WHERE campaign_id = ${cid}`;
    await db`DELETE FROM invites WHERE campaign_id = ${cid}`;
    await db`DELETE FROM creators WHERE campaign_id = ${cid}`;
    await db`DELETE FROM campaigns WHERE id = ${cid}`;
  }, 60000);

  it("nothing before the reminder time", async () => {
    const n = sent.length;
    await tick(20); // setup itself takes a few minutes, so stay well clear of 30
    expect(sent.length).toBe(n);
  }, 60000);

  it("one reminder per waiting point, never twice", async () => {
    await tick(31);
    expect(await mails("INV-007", "reminder")).toHaveLength(1);
    expect(await mails("INV-008", "reminder")).toHaveLength(1);
    expect((await mails("INV-008", "reminder"))[0].body).toContain("₹13,000"); // reminds the counter (max)
    await tick(45);
    await Promise.all([tick(46), tick(46)]); // two requests at once
    expect((await sql()`SELECT 1 FROM emails WHERE campaign_id = ${cid} AND kind = 'reminder'`).length).toBe(2);
  }, 120000);

  it("no summary while invites are still open", async () => {
    expect(count("Creator outreach summary")).toBe(0);
  });

  it("NO_RESPONSE at the limit, then the summary is sent exactly once with exact lines", async () => {
    await tick(61);
    expect((await st("INV-007")).status).toBe("NO_RESPONSE");
    expect((await st("INV-008")).status).toBe("NO_RESPONSE");
    expect(count("Creator outreach summary")).toBe(1);
    const body = sent.find((m) => m.subject === "Creator outreach summary")!.text;
    const expected = [
      "INV-001 | CONFIRMED | 10000", "INV-002 | CONFIRMED | 8000", "INV-003 | DECLINED | -", "INV-004 | CONFIRMED | 8000",
      "INV-005 | ESCALATED | -", "INV-006 | DECLINED | -", "INV-007 | NO_RESPONSE | -", "INV-008 | NO_RESPONSE | -",
      "INV-009 | CONFIRMED | 9500", "INV-010 | DECLINED | -", "INV-011 | CONFIRMED | 7500", "INV-012 | CONFIRMED | 10000",
      "INV-013 | DECLINED | -", "INV-014 | DECLINED | -",
    ].join("\n");
    expect(body).toContain(expected);
    await tick(200);
    await Promise.all([tick(300), tick(300)]);
    expect(count("Creator outreach summary")).toBe(1);
    expect(count("[INV-007]")).toBe(2); // invite + one reminder: never contacted again
  }, 120000);
});
