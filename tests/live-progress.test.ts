// 2-hour progress summary through a real database (TEST_DATABASE_URL only; fake sender, nothing is sent).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaign } from "@/lib/campaigns";
import { advanceOverdue, startOutreach, type Deps } from "@/lib/engine";
import { sql } from "@/lib/schema";
import { neonStore, setMode } from "@/lib/store";
import { validateUpload } from "@/lib/validate";

const sent: { subject: string; text: string }[] = [];
let offsetMin = 0;
const deps: Deps = {
  store: neonStore, sender: { send: async (m) => { sent.push(m); return { ok: true }; } },
  env: { from: "a@resend.dev", replyTo: "r@in.test", redirectTo: "me@sandbox.test" },
  classifier: { classify: async () => ({ intent: "unclear" }) }, writer: null,
  now: () => new Date(Date.now() + offsetMin * 60000), pauseMs: 0,
  // long waits, so nothing becomes NO_RESPONSE before the 2-hour mark
  waits: async () => ({ reminderAfterMin: 1000, noResponseAfterMin: 2000 }),
};
let cid = 0;
let modeBefore: "auto" | "review" = "auto";
const count = (s: string) => sent.filter((m) => m.subject === s).length;

describe.skipIf(!process.env.DATABASE_URL)("progress summary 2 hours after upload", () => {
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
    await db`SELECT setval('campaigns_id_seq', (SELECT COALESCE(MAX(id), 0) + 1 FROM campaigns), false)`;
  }, 60000);

  it("nothing before 2 hours", async () => {
    offsetMin = 119;
    await advanceOverdue(deps, cid);
    expect(count("Creator outreach progress (2 hours)")).toBe(0);
  }, 60000);

  it("one progress summary at 2 hours, with every invite still OPEN; no final summary", async () => {
    offsetMin = 121;
    await advanceOverdue(deps, cid);
    await Promise.all([advanceOverdue(deps, cid), advanceOverdue(deps, cid)]); // no duplicates
    expect(count("Creator outreach progress (2 hours)")).toBe(1);
    expect(count("Creator outreach summary")).toBe(0);
    expect(sent.find((m) => m.subject === "Creator outreach progress (2 hours)")!.text).toContain("INV-001 | OPEN | -");
  }, 60000);
});
