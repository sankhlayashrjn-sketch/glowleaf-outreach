// Questions through the real Neon database (fake classifier + sender): reply sent, status and clock unchanged.
// Skipped unless DATABASE_URL is set. Run: node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/live-questions
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaign } from "@/lib/campaigns";
import { loadInvites, processReply, startOutreach, type Deps } from "@/lib/engine";
import { sql } from "@/lib/schema";
import { neonStore, setMode } from "@/lib/store";
import { validateUpload } from "@/lib/validate";

const answers: Record<string, unknown> = {
  "what's the product?": { intent: "question", about_campaign: true, answerable: true },
  "how long should the reel be?": { intent: "question", about_campaign: true, answerable: false },
  "recommend a laptop?": { intent: "question", about_campaign: false },
};
const sent: { subject: string; text: string }[] = [];
const deps: Deps = {
  store: neonStore, sender: { send: async (m) => { sent.push(m); return { ok: true }; } },
  env: { from: "a@resend.dev", replyTo: "r@in.test", redirectTo: "me@sandbox.test" },
  classifier: { classify: async (t) => answers[t] ?? { intent: "unclear" } }, writer: null, now: () => new Date(), pauseMs: 0,
  waits: async () => ({ reminderAfterMin: 30, noResponseAfterMin: 60 }),
};
let cid = 0;
let modeBefore: "auto" | "review" = "auto";
const st = async (id: string) => (await loadInvites(cid)).find((i) => i.inviteId === id)!;
const kinds = async (id: string) => (await sql()`SELECT kind FROM emails WHERE campaign_id = ${cid} AND ${id} = ANY(string_to_array(invite_id, ',')) ORDER BY id`).map((r) => r.kind);

describe.skipIf(!process.env.DATABASE_URL)("creator questions end to end", () => {
  beforeAll(async () => {
    modeBefore = await neonStore.getMode();
    await setMode("auto");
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

  it("campaign question → answer email; status and reminder clock unchanged", async () => {
    const before = await st("INV-001");
    await processReply(deps, { inviteIds: ["INV-001"], text: "what's the product?", campaignId: cid });
    const after = await st("INV-001");
    expect(after.status).toBe("OPEN");
    expect(after.waitingSince?.getTime()).toBe(before.waitingSince?.getTime()); // clock not reset
    expect(await kinds("INV-001")).toEqual(["invite", "answer"]);
  }, 60000);

  it("a question the file can't answer → escalated to the manager; nothing goes to the creator", async () => {
    await processReply(deps, { inviteIds: ["INV-002"], text: "how long should the reel be?", campaignId: cid });
    const inv = await st("INV-002");
    expect([inv.status, inv.escalationKind]).toEqual(["ESCALATED", "question"]);
    expect(await kinds("INV-002")).toEqual(["invite", "escalation"]);
    const esc = (await sql()`SELECT body FROM emails WHERE campaign_id = ${cid} AND kind = 'escalation'`)[0].body as string;
    expect(esc).toContain("how long should the reel be?");
    expect(esc).toContain("can't answer");
    expect(esc).toContain("How to answer: reply to this email with the answer");
    expect(esc).not.toContain("Approve:");
  }, 60000);

  it("the manager's answer goes to the creator with the campaign details; Approve/Refuse don't apply", async () => {
    const { decideEscalation } = await import("@/lib/manager");
    expect(await decideEscalation(deps, { campaignId: cid, inviteId: "INV-002", decision: "approve" })).toMatchObject({ ok: false, status: 422 });
    expect((await st("INV-002")).status).toBe("ESCALATED");
    const r = await decideEscalation(deps, { campaignId: cid, inviteId: "INV-002", decision: "own", text: "The reel should be around 30 seconds, with normal audio." });
    expect(r).toMatchObject({ ok: true, status: "OPEN" });
    const mail = sent.at(-1)!;
    expect(mail.subject).toContain("Glowleaf collaboration");
    expect(mail.text).toContain("The reel should be around 30 seconds, with normal audio.");
    expect(mail.text).toContain("The collaboration details:");
    const inv = await st("INV-002");
    expect([inv.status, inv.escalationKind, inv.waitingKind]).toEqual(["OPEN", null, "decision"]);
  }, 90000);

  it("unrelated question → out-of-scope email in the same thread subject", async () => {
    await processReply(deps, { inviteIds: ["INV-001"], text: "recommend a laptop?", campaignId: cid });
    expect(await kinds("INV-001")).toEqual(["invite", "answer", "off_topic"]);
    expect(sent.at(-1)?.subject).toBe("[INV-001] Glowleaf collaboration");
    expect(sent.at(-1)?.text).toContain("outside the scope of this conversation");
  }, 60000);

  it("a third question gets no email (cap reached)", async () => {
    const n = sent.length;
    await processReply(deps, { inviteIds: ["INV-001"], text: "recommend a laptop?", campaignId: cid });
    expect(sent.length).toBe(n);
    expect((await st("INV-001")).status).toBe("OPEN");
  }, 60000);
});
