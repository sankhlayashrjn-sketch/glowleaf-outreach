// Archive / restore through the real Neon database (fake sender + classifier; nothing is sent).
// Skipped unless DATABASE_URL is set. Run: node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/live-archive
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaign } from "@/lib/campaigns";
import { advanceOverdue, loadInvites, processReply, startOutreach, type Deps } from "@/lib/engine";
import { changeStatus, decideEscalation, reviewQueue, setArchived } from "@/lib/manager";
import { campaignsBrief, listCampaigns, outbox, replyCounts } from "@/lib/queries";
import { sql } from "@/lib/schema";
import { neonStore, setMode } from "@/lib/store";
import { validateUpload } from "@/lib/validate";

const sent: string[] = [];
const deps: Deps = {
  store: neonStore, sender: { send: async (m) => { sent.push(m.subject); return { ok: true }; } },
  env: { from: "a@resend.dev", replyTo: "r@in.test", redirectTo: "me@sandbox.test" },
  classifier: { classify: async () => ({ intent: "accept" }) }, writer: null, now: () => new Date(), pauseMs: 0,
  waits: async () => ({ reminderAfterMin: 30, noResponseAfterMin: 60 }),
};
let cid = 0;
let modeBefore: "auto" | "review" = "auto";

describe.skipIf(!process.env.DATABASE_URL)("archive a campaign", () => {
  beforeAll(async () => {
    modeBefore = await neonStore.getMode();
    await setMode("review"); // first invites wait as drafts
    const r = validateUpload(new Uint8Array(readFileSync("samples/valid.xlsx")));
    if (!r.ok) throw new Error();
    cid = await createCampaign(r, null);
    await startOutreach(deps, cid);
  }, 120000);

  afterAll(async () => {
    await setMode(modeBefore);
    const db = sql();
    for (const t of ["emails", "replies", "invites", "creators"]) await db.query(`DELETE FROM ${t} WHERE campaign_id = $1`, [cid]);
    await db`DELETE FROM campaigns WHERE id = ${cid}`;
    await db`SELECT setval('campaigns_id_seq', (SELECT COALESCE(MAX(id), 0) + 1 FROM campaigns), false)`; // keep numbering tidy
  }, 60000);

  it("archiving puts waiting drafts on hold and hides the campaign everywhere", async () => {
    expect((await reviewQueue()).some((e) => e.campaign_id === cid)).toBe(true);
    expect(await setArchived(deps, { campaignId: cid, archived: true })).toMatchObject({ ok: true, archived: true });
    expect((await reviewQueue()).some((e) => e.campaign_id === cid)).toBe(false);
    expect((await sql()`SELECT COUNT(*)::int n FROM emails WHERE campaign_id = ${cid} AND state = 'on_hold'`)[0].n).toBe(12);
    expect((await listCampaigns()).some((c) => c.id === cid)).toBe(false);
    expect((await listCampaigns(true)).some((c) => c.id === cid)).toBe(true);
    expect((await campaignsBrief()).some((c) => c.id === cid)).toBe(false);
    expect((await outbox()).some((e) => e.campaign_id === cid)).toBe(false);
    expect((await outbox(cid)).length).toBe(12); // still readable from the archive folder
  }, 60000);

  it("while archived: replies are not handled, manager actions are blocked, nothing is sent", async () => {
    const r = await processReply(deps, { inviteIds: ["INV-001"], text: "yes", campaignId: cid });
    expect(r).toMatchObject({ ok: false });
    expect((await loadInvites(cid)).find((i) => i.inviteId === "INV-001")!.status).toBe("OPEN");
    expect(await changeStatus(deps, { campaignId: cid, inviteId: "INV-001", to: "DECLINED" })).toMatchObject({ ok: false, status: 409 });
    expect(await decideEscalation(deps, { campaignId: cid, inviteId: "INV-001", decision: "approve" })).toMatchObject({ ok: false, status: 409 });
    await advanceOverdue(deps, cid);
    expect(sent).toHaveLength(0);
    expect((await replyCounts()).all ?? 0).toBeGreaterThanOrEqual(0);
  }, 60000);

  it("restore brings drafts back to review and the campaign back to the lists", async () => {
    expect(await setArchived(deps, { campaignId: cid, archived: false })).toMatchObject({ ok: true, archived: false });
    expect((await reviewQueue()).filter((e) => e.campaign_id === cid)).toHaveLength(12);
    expect((await listCampaigns()).some((c) => c.id === cid)).toBe(true);
    const r = await processReply(deps, { inviteIds: ["INV-001"], text: "yes", campaignId: cid });
    expect(r.ok).toBe(true);
  }, 60000);
});
