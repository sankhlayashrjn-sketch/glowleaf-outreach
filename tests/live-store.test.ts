// Real Neon round trip. Skipped unless DATABASE_URL is set. Run: node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/live-store
import { describe, expect, it } from "vitest";
import { neonStore, setMode } from "@/lib/store";
import { deliver, sendReviewed } from "@/lib/outbox";
import { sql } from "@/lib/schema";

describe.skipIf(!process.env.DATABASE_URL)("live Neon outbox", () => {
  it("defaults to auto, saves, reviews and sends (fake sender)", async () => {
    expect(await neonStore.getMode()).toBe("auto");
    await setMode("review");
    const sent: string[] = [];
    const env = { from: "a@b.c", replyTo: "r@b.c", redirectTo: "me@b.c" };
    const sender = { send: async (m: { subject: string }) => { sent.push(m.subject); return { ok: true }; } };
    try {
      const d = await deliver(neonStore, sender, env, { campaignId: null, inviteId: "TEST-1", kind: "invite", intendedTo: "x@y.z", subject: "[TEST-1] t", body: "b" });
      expect(d.state).toBe("pending_review");
      expect(sent).toHaveLength(0);
      expect((await sendReviewed(neonStore, sender, env, d.id, "edited")).state).toBe("sent");
      expect((await neonStore.getEmail(d.id))?.body).toBe("edited");
    } finally {
      await setMode("auto");
      await sql()`DELETE FROM emails WHERE invite_id = 'TEST-1'`;
      await sql()`DELETE FROM audit_log WHERE invite_id = 'TEST-1'`;
    }
    expect(await neonStore.getMode()).toBe("auto");
  }, 60000);
});
