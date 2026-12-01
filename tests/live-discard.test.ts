// Deleting a draft from the review queue, through the real Neon database (fake sender, nothing is sent).
// Skipped unless DATABASE_URL is set. Run: node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/live-discard
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaign } from "@/lib/campaigns";
import { loadInvites, processReply, startOutreach, type Deps } from "@/lib/engine";
import { discardFromReview, reviewQueue } from "@/lib/manager";
import { sql } from "@/lib/schema";
import { neonStore, setMode } from "@/lib/store";
import { validateUpload } from "@/lib/validate";

const sent: string[] = [];
const deps: Deps = {
  store: neonStore, sender: { send: async (m) => { sent.push(m.subject); return { ok: true }; } },
  env: { from: "a@resend.dev", replyTo: "r@in.test", redirectTo: "me@sandbox.test" },
  classifier: { classify: async () => ({ intent: "counter", fee: 99000 }) }, writer: null, now: () => new Date(), pauseMs: 0,
  waits: async () => ({ reminderAfterMin: 30, noResponseAfterMin: 60 }),
};
let cid = 0;
let modeBefore: "auto" | "review" = "auto";
const st = async (id: string) => (await loadInvites(cid)).find((i) => i.inviteId === id)!;
const draftFor = async (id: string, kind: string) =>
  (await reviewQueue()).find((e) => e.campaign_id === cid && e.kind === kind && String(e.invite_id).split(",").includes(id))!;

describe.skipIf(!process.env.DATABASE_URL)("delete a draft from the review queue", () => {
  beforeAll(async () => {
    modeBefore = await neonStore.getMode();
    await setMode("review");
    const r = validateUpload(new Uint8Array(readFileSync("samples/valid.xlsx")));
    if (!r.ok) throw new Error();
    cid = await createCampaign(r, null);
    await startOutreach(deps, cid); // review mode: 12 invite drafts wait, nothing sent
  }, 120000);

  afterAll(async () => {
    await setMode(modeBefore);
    const db = sql();
    for (const t of ["emails", "replies", "invites", "creators"]) await db.query(`DELETE FROM ${t} WHERE campaign_id = $1`, [cid]);
    await db`DELETE FROM campaigns WHERE id = ${cid}`;
    const m = (await db`SELECT COALESCE(MAX(id), 1)::int AS m FROM campaigns`)[0].m;
    await db`SELECT setval('campaigns_id_seq', ${m})`; // keep the user's campaign numbers tidy
  }, 60000);

  it("deleting a first invite closes it as Declined, and its true duplicate follows; nothing is sent", async () => {
    const d = await draftFor("INV-001", "invite");
    expect(await discardFromReview(deps, { emailId: d.id as number })).toMatchObject({ ok: true, closed: ["INV-001"] });
    expect((await st("INV-001")).status).toBe("DECLINED");
    expect((await st("INV-012")).status).toBe("DECLINED");
    expect((await neonStore.getEmail(d.id as number))?.state).toBe("discarded");
    expect(sent).toHaveLength(0);
  }, 60000);

  it("a combined email closes both invites", async () => {
    const d = await draftFor("INV-002", "invite");
    expect(await discardFromReview(deps, { emailId: d.id as number })).toMatchObject({ ok: true, closed: ["INV-002", "INV-013"] });
  }, 60000);

  it("cannot delete twice", async () => {
    const d = (await sql()`SELECT id FROM emails WHERE campaign_id = ${cid} AND state = 'discarded' LIMIT 1`)[0];
    expect(await discardFromReview(deps, { emailId: d.id as number })).toMatchObject({ ok: false, status: 409 });
  }, 60000);

  it("deleting a counter after the creator replied also closes the invite", async () => {
    const inv = await draftFor("INV-003", "invite");
    await neonStore.updateEmail(inv.id as number, { state: "sent", sentAt: new Date() }); // pretend the invite went out
    await sql()`UPDATE invites SET waiting_since = now() WHERE campaign_id = ${cid} AND invite_id = 'INV-003'`;
    await processReply(deps, { inviteIds: ["INV-003"], text: "I want 99k", campaignId: cid }); // counter drafted, waits
    const counter = await draftFor("INV-003", "counter");
    expect(await discardFromReview(deps, { emailId: counter.id as number })).toMatchObject({ ok: true, closed: ["INV-003"] });
    expect((await st("INV-003")).status).toBe("DECLINED");
  }, 120000);
});
